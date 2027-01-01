import { assertNotAntiBotChallenge } from '../core/response.js';
export { assertNotAntiBotChallenge, looksAntiBotChallenge } from '../core/response.js';
import { AppError } from '../core/errors.js';
import type { SafeHttpClient, SafeResponse } from '../core/http.js';
import { parseAttributes, stripHtmlTags } from '../core/html.js';
import { toWebVpnUrl } from '../core/webvpn.js';
import { redactUrl } from '../core/redact.js';
import type { UestcAuth } from './idas.js';
import { isReauthUrl } from './reauth.js';
import { completeWebVpnLogin, webVpnSignIn } from './webvpnLogin.js';

export type SubsystemName =
  | 'online'
  | 'eams'
  | 'yjsjy'
  | 'webvpn'
  | 'ecard'
  | 'mooc'
  | 'seek'
  | 'jzsz';

export interface SubsystemEntry {
  name: SubsystemName;
  label: string;
  ssoUrl: string;
  verifyUrl?: string;
}

export const SUBSYSTEM_REGISTRY: Record<SubsystemName, SubsystemEntry> = {
  online: {
    name: 'online',
    label: '网上服务大厅 / 融合门户',
    ssoUrl: 'https://online.uestc.edu.cn/common/actionCasLogin?redirect_url=https://online.uestc.edu.cn/page/',
    verifyUrl: 'https://online.uestc.edu.cn/site/user_info',
  },
  eams: {
    name: 'eams',
    label: '本科教务系统 (EAMS)',
    ssoUrl: 'https://idas.uestc.edu.cn/authserver/login?service=https%3A%2F%2Feams.uestc.edu.cn%2Feams%2Flogin.action',
  },
  yjsjy: {
    name: 'yjsjy',
    label: '研究生培养管理系统',
    ssoUrl: 'https://idas.uestc.edu.cn/authserver/login?service=https%3A%2F%2Fyjsjy.uestc.edu.cn%2Fpyxx%2Fjzsso%2Flogin',
  },
  webvpn: {
    name: 'webvpn',
    label: '校园 WebVPN',
    ssoUrl: 'https://idas.uestc.edu.cn/authserver/login?service=https%3A%2F%2Fwebvpn.uestc.edu.cn%2Flogin%3Fcas_login%3Dtrue',
  },
  ecard: {
    name: 'ecard',
    label: '校园一卡通门户',
    ssoUrl: 'https://idas.uestc.edu.cn/authserver/login?service=https%3A%2F%2Fecard.uestc.edu.cn%2Fcaslogin.jsp',
  },
  mooc: {
    name: 'mooc',
    label: '成电学堂 (MOOC)',
    ssoUrl: 'https://mooc2.uestc.edu.cn:8643/auth/realms/uestc/protocol/openid-connect/auth?client_id=menu&response_type=code&redirect_uri=https://mooc.uestc.edu.cn/api/callback&state=1&login=true&scope=openid&realms=uestc',
  },
  seek: {
    name: 'seek',
    label: '成电 Seek (AI 助手)',
    ssoUrl: 'https://idas.uestc.edu.cn/authserver/login?service=https%3A%2F%2Fchat.uestc.edu.cn%2Funifiedlogin%2Fv1%2Fcas%2Flogin%3Fredirect_url%3D%2Fterminator%2Fagent%2Fhome',
  },
  jzsz: {
    name: 'jzsz',
    label: '智慧学工 / 精准思政',
    ssoUrl: 'https://idas.uestc.edu.cn/authserver/login?service=https%3A%2F%2Fjzsz.uestc.edu.cn%2F',
  },
};

export function looksUnauthenticated(resp: SafeResponse): boolean {
  if (resp.status === 401) return true;
  if (resp.url.includes('/authserver/login')) return true;
  if (resp.url.includes('webvpn.uestc.edu.cn/login')) return true;
  if (isReauthUrl(resp.url)) return true;
  if (resp.body.includes('pwdEncryptSalt') && resp.body.includes('authserver')) return true;
  return false;
}

// EAMS sometimes returns a successful HTTP response containing only a
// duplicate-login notice. It has already closed the previous login at this point.
const EAMS_LOGIN = 'https://eams.uestc.edu.cn/eams/login.action';

function isDuplicateLogin(resp: SafeResponse): boolean {
  if (resp.status !== 200 || !resp.body.includes('重复登录')) return false;
  const text = stripHtmlTags(resp.body);
  return text.includes('重复登录') && text.includes('已将之前的登录踢出');
}

function canContinueEams(resp: SafeResponse, vpn: boolean): boolean {
  const route = (url: string) => vpn ? toWebVpnUrl(url) : url;
  const source = new URL(resp.url);
  if (source.origin + source.pathname !== route(EAMS_LOGIN)) return false;
  const links = [...resp.body.matchAll(/(<a\b[^>]*>)([\s\S]*?)<\/a>/gi)];
  if (links.length !== 1 || !/^(点击此处|继续|点击此处继续)$/.test(stripHtmlTags(links[0]![2]!))) return false;
  const href = parseAttributes(links[0]![1]!).href;
  if (!href) return false;
  try {
    // Some notices still spell the link as HTTP. Never request it verbatim,
    // forward a query string, or use a proxy destination supplied by the page.
    const target = new URL(href, source).href;
    const legacy = EAMS_LOGIN.replace('https:', 'http:');
    return [EAMS_LOGIN, legacy, route(EAMS_LOGIN), route(legacy)].includes(target);
  } catch {
    return false;
  }
}

export class SubsystemManager {
  private readonly http: SafeHttpClient;
  private readonly inFlightReady = new Map<string, Promise<{ url: string; status: number }>>();
  private inFlightRelogin: Promise<boolean> | null = null;

  constructor(private readonly auth: UestcAuth, httpClient?: SafeHttpClient) {
    this.http = httpClient ?? auth.http;
  }

  invalidateAll(): void {
    this.auth.clearSubsystemReady();
  }

  invalidate(name: SubsystemName): void {
    this.auth.clearSubsystemReady(name);
    this.auth.clearSubsystemReady(`${name}:webvpn`);
  }

  private async ensureWebVpnReady(): Promise<{ url: string; status: number }> {
    const entry = SUBSYSTEM_REGISTRY.webvpn;
    const result = await webVpnSignIn(this.http, new URL(entry.ssoUrl), false);
    const requiresMfa = result.kind === 'challenge' || result.kind === 'required';
    let stage = requiresMfa ? '学校要求额外身份验证' : '统一认证尚未返回 WebVPN 登录结果';
    if (result.kind === 'callback') {
      await completeWebVpnLogin(this.http, result.url);
      stage = 'WebVPN 尚未确认登录';
    }
    return this.confirmWebVpn(stage, requiresMfa);
  }

  // Confirm a completed service challenge without initiating another sign-in.
  async confirmWebVpn(stage = 'WebVPN 尚未确认登录', requiresMfa = false) {
    const entry = SUBSYSTEM_REGISTRY.webvpn;
    const verify = await this.http.get('https://webvpn.uestc.edu.cn/user/portal_groups', {
      channel: 'campus',
      followRedirects: false,
      useWebVpn: false,
    });
    assertNotAntiBotChallenge(verify, entry.label);
    if (verify.status < 200 || verify.status >= 300 || looksUnauthenticated(verify)) {
      throw new AppError(
        'unauthenticated',
        `校园 WebVPN 未连接（HTTP ${verify.status}）。${stage}。`,
        {
          details: { authScope: 'webvpn', status: verify.status, requiresMfa },
          hint: '请在学校 WebVPN 页面确认访问权限和验证要求。校园账号和 WebVPN 的登录状态可能不同。',
        }
      );
    }
    // WebVPN 票据刷新后，清理依赖旧 VPN 隧道的 *:webvpn 子系统就绪缓存
    const readyMap = this.auth.getState().readySubsystems;
    if (readyMap) {
      for (const k of Object.keys(readyMap)) {
        if (k.endsWith(':webvpn')) {
          this.auth.clearSubsystemReady(k);
        }
      }
    }
    this.auth.markSubsystemReady('webvpn');
    this.auth.persist();
    return { url: 'https://webvpn.uestc.edu.cn/', status: verify.status };
  }

  private async ensureReadyInternal(
    name: SubsystemName,
    cacheKey: string
  ): Promise<{ url: string; status: number }> {
    // 开启 --webvpn 访问任意校内子系统前，若尚无 WebVPN 会话票据则自动先预热 WebVPN 隧道
    if (
      this.http.useWebVpn &&
      name !== 'webvpn' &&
      (!this.auth.isSubsystemRecentlyReady('webvpn') ||
        !this.auth.cookies.hasCookie('wengine_vpn_ticketwebvpn_uestc_edu_cn', 'webvpn.uestc.edu.cn'))
    ) {
      await this.ensureReady('webvpn', false);
    }
    if (name === 'webvpn') {
      return this.ensureWebVpnReady();
    }
    const entry = SUBSYSTEM_REGISTRY[name];
    let resp = await this.http.get(entry.ssoUrl, { channel: 'campus' });
    assertNotAntiBotChallenge(resp, entry.label);
    if (name === 'eams' && isDuplicateLogin(resp)) {
      if (!canContinueEams(resp, this.http.useWebVpn))
        throw new AppError('security', '教务系统提示重复登录，无法确认继续链接，请在官方页面核实。');
      resp = await this.http.get(EAMS_LOGIN, { channel: 'campus' });
      assertNotAntiBotChallenge(resp, entry.label);
      if (isDuplicateLogin(resp))
        throw new AppError('service', '教务系统仍提示重复登录，请结束其他教务会话后重试。');
    }
    if (name === 'eams' && resp.status !== 200 && !looksUnauthenticated(resp)) {
      throw new AppError(resp.status === 403 ? 'security' : 'service', '教务登录未完成（HTTP ' + resp.status + '）');
    }
    if (looksUnauthenticated(resp)) {
      throw new AppError(
        'unauthenticated',
        `子系统「${entry.label}」未建立有效认证会话（重定向至 ${redactUrl(resp.url)}）`,
        { hint: '请先执行 `uestc auth login` 或 `uestc auth login-wechat` 登录统一身份认证' }
      );
    }
    if (entry.verifyUrl) {
      const check = await this.http.get(entry.verifyUrl, { channel: 'campus' });
      assertNotAntiBotChallenge(check, entry.label);
      if (looksUnauthenticated(check)) {
        throw new AppError('unauthenticated', `子系统「${entry.label}」会话校验未通过`, {
          hint: '请重新登录后重试',
        });
      }
      if (name === 'online') {
        try {
          const parsed = JSON.parse(check.body) as { e?: number };
          if (parsed.e !== 0) {
            throw new AppError('unauthenticated', '融合门户会话状态异常（e != 0）');
          }
        } catch (err) {
          if (err instanceof AppError) throw err;
          throw new AppError('unauthenticated', '融合门户会话探测返回非 JSON 响应');
        }
      }
    }
    this.auth.markSubsystemReady(cacheKey);
    this.auth.persist();
    return { url: redactUrl(resp.url), status: resp.status };
  }

  async ensureReady(name: SubsystemName, force = false): Promise<{ url: string; status: number }> {
    const cacheKey = this.http.useWebVpn && name !== 'webvpn' ? `${name}:webvpn` : name;
    if (!force && this.auth.isSubsystemRecentlyReady(cacheKey)) {
      // 若走 WebVPN 但本地缺少 VPN 票据，不能跳过预热
      const vpnOk =
        (!this.http.useWebVpn && name !== 'webvpn') ||
        this.auth.cookies.hasCookie('wengine_vpn_ticketwebvpn_uestc_edu_cn', 'webvpn.uestc.edu.cn');
      if (vpnOk) {
        return { url: SUBSYSTEM_REGISTRY[name].ssoUrl, status: 200 };
      }
    }
    const inflightKey = force ? `${cacheKey}:force` : cacheKey;
    const existing = this.inFlightReady.get(inflightKey) ?? (!force ? this.inFlightReady.get(`${cacheKey}:force`) : undefined);
    if (existing) {
      return existing;
    }
    const p = this.ensureReadyInternal(name, cacheKey).finally(() => {
      this.inFlightReady.delete(inflightKey);
    });
    this.inFlightReady.set(inflightKey, p);
    return p;
  }

  private async runSingleFlightRelogin(): Promise<boolean> {
    if (!this.inFlightRelogin) {
      this.inFlightRelogin = this.auth.trySilentRelogin().finally(() => {
        this.inFlightRelogin = null;
      });
    }
    return this.inFlightRelogin;
  }

  /**
   * 只读查询的统一认证恢复边界：
   * 若首次执行返回 unauthenticated，尝试静默重登（若保存了凭据）并重建子系统 SSO，最多重放一次。
   * 写操作严禁走此方法，必须直接单次执行（doOnce）。
   */
  async withReadRetry<T>(subsystem: SubsystemName, fn: () => Promise<T>): Promise<T> {
    try {
      await this.ensureReady(subsystem, false);
      return await fn();
    } catch (err) {
      // Repeating the campus login cannot confirm a separate VPN login.
      if (!(err instanceof AppError) || err.kind !== 'unauthenticated' || err.details?.authScope === 'webvpn') {
        throw err;
      }
      this.invalidate(subsystem);
      const relogged = await this.runSingleFlightRelogin();
      if (!relogged && !(await this.auth.isSessionActive())) {
        throw err;
      }
      await this.ensureReady(subsystem, true);
      return await fn();
    }
  }
}
