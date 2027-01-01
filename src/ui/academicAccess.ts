import { assertNotAntiBotChallenge, SubsystemManager } from '../auth/subsystem.js';
import { CookieJar } from '../core/cookies.js';
import { AppError } from '../core/errors.js';
import { EAMS_BASE, EamsService } from '../modules/eams.js';
import type { UiServerDeps } from './server.js';

type Route = 'auto' | 'direct' | 'webvpn';

// No credentials, redirects or business requests during route selection. A response
// from a gateway, including 202/403, must not trigger a replay over another route.
async function detectRoute(deps: UiServerDeps, vpnFirst: boolean): Promise<'direct' | 'webvpn'> {
  const client = deps.auth.http.clone({ useWebVpn: vpnFirst, cookies: new CookieJar(), timeoutMs: 3500 });
  try {
    const result = await client.get(EAMS_BASE + '/login.action', { channel: 'campus', followRedirects: false });
    assertNotAntiBotChallenge(result, '本科教务系统 (EAMS)');
    if (result.status === 403)
      throw new AppError('security', '教务系统拒绝了本次访问（403），请在学校页面核实访问权限。');
    return vpnFirst ? 'webvpn' : 'direct';
  } catch (err) {
    if (err instanceof AppError && err.kind === 'service' && err.cause instanceof Error) {
      const code = (err.cause.cause as { code?: string } | undefined)?.code ?? '';
      if (
        err.cause.name === 'AbortError' ||
        [
          'ENOTFOUND',
          'EAI_AGAIN',
          'ETIMEDOUT',
          'ENETUNREACH',
          'EHOSTUNREACH',
          'ECONNREFUSED',
          'UND_ERR_CONNECT_TIMEOUT',
        ].includes(code)
      )
        return vpnFirst ? 'direct' : 'webvpn';
    }
    throw err;
  }
}

export function createAcademicAccess(deps: UiServerDeps, vpnFirst = true) {
  // An explicit CLI option, configured VPN or custom test server takes precedence.
  const fixed = deps.auth.http?.useWebVpn ? 'webvpn' : deps.directEams || deps.eamsBase ? 'direct' : deps.preferEamsVpn ? 'webvpn' : undefined;
  let mode: Route = fixed ?? 'auto';
  let vpn: EamsService | undefined;
  let selection: Promise<'direct' | 'webvpn'> | undefined;
  let expires = 0;
  let selected: Route = mode;
  const reset = () => {
    selection = undefined;
    selected = mode;
  };

  return {
    preferred: vpnFirst ? 'webvpn' : 'direct',
    info: () => ({ mode, selected, fixed: !!fixed }),
    reset,
    set(value: string | null) {
      if (fixed || (value !== 'auto' && value !== 'direct' && value !== 'webvpn'))
        throw new AppError('input', '教务连接方式不可用');
      mode = value;
      reset();
    },
    async service() {
      if (fixed && (fixed === 'direct' || deps.auth.http.useWebVpn)) return deps.eams;
      let route: Route = mode;
      if (mode === 'auto') {
        if (!selection || Date.now() >= expires) {
          expires = Date.now() + 5 * 60000;
          const check = detectRoute(deps, vpnFirst);
          selection = check;
          // Keep concurrent semester/grade reads on one probe. Do not hold an error indefinitely.
          check.catch(err => {
            if (selection !== check) return;
            // Report which route returned the pending response without replaying it.
            if (err instanceof AppError && (err.details?.status === 202 || err.kind === 'captcha' || err.kind === 'security'))
              selected = vpnFirst ? 'webvpn' : 'direct';
            expires = Date.now() + 60000;
          });
        }
        const current = selection;
        route = await current;
        if (current !== selection) throw new AppError('input', '教务连接已更改，请重新查询');
        selected = route;
      }
      if (route === 'direct') return deps.eams;
      if (!vpn) {
        const http = deps.auth.http.clone({ useWebVpn: true });
        vpn = new EamsService(deps.auth, new SubsystemManager(deps.auth, http), undefined, http);
      }
      return vpn;
    },
  };
}

export async function academicService(deps: UiServerDeps) {
  return deps.academicAccess ? deps.academicAccess.service() : deps.eams;
}
