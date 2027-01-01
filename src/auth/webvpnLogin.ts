import { AppError } from '../core/errors.js';
import { decodeHtmlEntities } from '../core/html.js';
import type { SafeHttpClient, SafeResponse } from '../core/http.js';
import { assertNotAntiBotChallenge } from '../core/response.js';

const direct = { channel: 'campus', followRedirects: false, useWebVpn: false } as const;
const vpnOrigin = 'https://webvpn.uestc.edu.cn';
const reauthPath = /^\/authserver\/(?:reAuthCheck(?:\/reAuthLoginView)?|reAuthLoginView)(?:\.do)?$/i;

// Compare declarations as data only. Never execute school page scripts,
// accept unrelated services or use a response-provided destination.
export function matchesService(value: string, expected: string) {
  if (!value || value.length > 1024) return false;
  const literal = decodeHtmlEntities(value.replace(/\\(?:x([0-9a-f]{2})|u([0-9a-f]{4})|(\/))/gi,
    (_, byte, unit, slash) => slash || String.fromCharCode(parseInt(byte || unit, 16))));
  try { return literal === expected || decodeURIComponent(literal) === expected; }
  catch { return false; }
}

function pathOf(url: URL) {
  return url.pathname.replace(/;jsessionid=[a-z0-9._~-]+$/i, '');
}

function redirect(response: SafeResponse) {
  const location = response.headers.get('location');
  if (!location || ![301, 302, 303, 307, 308].includes(response.status)) return;
  let url: URL;
  try { url = new URL(location, response.url); }
  catch { throw new AppError('security', '学校验证地址无效'); }
  if (url.protocol !== 'https:' || url.username || url.password) return;
  url.hash = '';
  return url;
}

async function read(http: SafeHttpClient, url: URL) {
  const response = await http.get(url.href, direct);
  assertNotAntiBotChallenge(response, '校园 WebVPN');
  if (response.status === 403)
    throw new AppError('security', '校园 WebVPN 拒绝了本次访问（403），请在学校页面核实访问权限。');
  return response;
}

// Only walk known school login paths. In passive mode stop before requesting an MFA page.
// Never follow a portal destination, or save a redirect URL in diagnostics.
export async function webVpnSignIn(http: SafeHttpClient, entry: URL, interactive: boolean) {
  const service = entry.searchParams.get('service');
  const declared: string[] = [];
  const seen = new Set<string>();
  let current = entry;
  for (let hop = 0; hop <= 3 && !seen.has(current.href); hop++) {
    seen.add(current.href);
    const response = await read(http, current);
    if (response.status === 200) {
      if (reauthPath.test(pathOf(current)) || /\breAuthParams\b|reauth-tab-item/.test(response.body))
        return { kind: 'challenge', response, declared } as const;
      if (response.body.includes('pwdEncryptSalt') && response.body.includes('authserver'))
        throw new AppError('unauthenticated', '统一身份认证会话已过期，请重新登录。');
      break;
    }
    const next = redirect(response);
    if (!next) break;
    const path = pathOf(next);
    if (next.origin === vpnOrigin && path === '/login' && !interactive)
      return { kind: 'callback', url: next } as const;
    if (next.origin !== entry.origin) break;
    const challenge = reauthPath.test(path);
    if (!challenge && !/^\/authserver\/(?:login|index)(?:\.do)?$/.test(path)) break;
    const targets = next.searchParams.getAll('service');
    if (targets.length > 1 || targets.some(value => !service || !matchesService(value, service)))
      throw new AppError('security', '学校验证地址与 WebVPN 不一致，已停止。');
    if (challenge && !interactive) return { kind: 'required' } as const;
    if (challenge) declared.push(...targets);
    current = next;
  }
  return { kind: 'unknown' } as const;
}

export async function completeWebVpnLogin(http: SafeHttpClient, callback: URL) {
  if (callback.origin !== vpnOrigin || callback.username || callback.password || pathOf(callback) !== '/login')
    throw new AppError('security', '学校 WebVPN 登录地址不符，已停止。');
  // A new mobile profile can lack the school's login session. Let the standard
  // cookie jar accept the school's response before presenting the CAS ticket.
  if (callback.searchParams.has('ticket') &&
      !http.cookies.hasCookie('wengine_vpn_ticketwebvpn_uestc_edu_cn', 'webvpn.uestc.edu.cn'))
    await read(http, new URL('/login', vpnOrigin));
  let current = callback;
  const seen = new Set<string>();
  for (let hop = 0; hop < 3 && !seen.has(current.href); hop++) {
    seen.add(current.href);
    const next = redirect(await read(http, current));
    if (!next || next.origin !== vpnOrigin ||
        !/^\/(?:auth|wengine-auth|wengine-vpn|cas)\/[a-zA-Z0-9_./-]+$/.test(pathOf(next)) ||
        /logout|signout/i.test(next.pathname)) break;
    current = next;
  }
}
