import type { PendingWechatState } from '../core/config.js';
import { assertAuthResponse } from '../core/response.js';
import { AppError } from '../core/errors.js';
import { isLoopbackHost, type SafeHttpClient } from '../core/http.js';
import { redactUrl } from '../core/redact.js';
import { IDAS_AUTH_BASE, REAUTH_REFERER } from './reauth.js';

export const WECHAT_OPEN_BASE = 'https://open.weixin.qq.com';
export const WECHAT_LP_BASE = 'https://lp.open.weixin.qq.com';

export interface WechatOAuthParams {
  appid: string;
  redirectUri: string;
  state: string;
}

export type WechatScanStatus =
  | { state: 'waiting' }
  | { state: 'scanned' }
  | { state: 'confirmed'; wxCode: string }
  | { state: 'expired' }
  | { state: 'unknown'; code: number };

export function assertSafeWechatRedirectUri(
  redirectUri: string,
  authBase = IDAS_AUTH_BASE
): URL {
  let target: URL;
  let expected: URL;
  try {
    target = new URL(redirectUri);
    expected = new URL(authBase);
  } catch {
    throw new AppError('security', '微信回调 redirect_uri 格式非法');
  }
  if (target.username || target.password) {
    throw new AppError('security', '微信回调 redirect_uri 禁止包含 userinfo');
  }
  const loopback = isLoopbackHost(expected.hostname);
  if (!loopback && target.protocol !== 'https:') {
    throw new AppError('security', `微信回调 redirect_uri 必须使用 HTTPS：${redactUrl(redirectUri)}`);
  }
  if (target.origin !== expected.origin) {
    throw new AppError(
      'security',
      `拦截跨源微信回调 redirect_uri：期望 ${expected.origin}，收到 ${target.origin}`
    );
  }
  return target;
}

export function parseWechatAuthParams(
  rawUrl: string,
  authBase = IDAS_AUTH_BASE
): WechatOAuthParams {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new AppError('login', '微信授权跳转 URL 格式非法');
  }
  const appid = parsed.searchParams.get('appid');
  const redirectUri = parsed.searchParams.get('redirect_uri');
  const state = parsed.searchParams.get('state');
  if (!appid || !redirectUri || !state) {
    throw new AppError('schema_changed', '微信授权 URL 缺少 appid / redirect_uri / state 参数');
  }
  assertSafeWechatRedirectUri(redirectUri, authBase);
  return { appid, redirectUri, state };
}

export function buildWechatQrXmlUrl(params: WechatOAuthParams, openBase = WECHAT_OPEN_BASE): string {
  const q = new URLSearchParams({
    appid: params.appid,
    redirect_uri: params.redirectUri,
    state: params.state,
    response_type: 'code',
    scope: 'snsapi_login',
    f: 'xml',
    stylelite: '1',
    fast_login: '1',
  });
  return `${openBase}/connect/qrconnect?${q.toString()}`;
}

export function buildWechatQrHtmlUrl(params: WechatOAuthParams, openBase = WECHAT_OPEN_BASE): string {
  const q = new URLSearchParams({
    appid: params.appid,
    redirect_uri: params.redirectUri,
    state: params.state,
    response_type: 'code',
    scope: 'snsapi_login',
    stylelite: '1',
    fast_login: '1',
  });
  return `${openBase}/connect/qrconnect?${q.toString()}`;
}

export function parseWechatUuidFromXml(xml: string): string | undefined {
  const m = /<uuid>\s*(?:<!\[CDATA\[)?([0-9A-Za-z_-]{8,})(?:\]\]>)?\s*<\/uuid>/i.exec(xml);
  return m?.[1];
}

export function parseWechatUuidFromHtml(html: string): string | undefined {
  const m = /\/connect\/qrcode\/([0-9A-Za-z_-]{8,})/.exec(html);
  return m?.[1];
}

export function buildWechatConfirmUrl(uuid: string, openBase = WECHAT_OPEN_BASE): string {
  return `${openBase}/connect/confirm?uuid=${encodeURIComponent(uuid)}`;
}

export function buildWechatPollUrl(
  uuid: string,
  lastCode?: string,
  lpBase = WECHAT_LP_BASE
): string {
  const q = new URLSearchParams({
    uuid,
    _: String(Date.now()),
  });
  if (lastCode) {
    q.set('last', lastCode);
  }
  return `${lpBase}/connect/l/qrconnect?${q.toString()}`;
}

export function parseWechatScanStatus(body: string): WechatScanStatus {
  const errMatch = /window\.wx_errcode\s*=\s*(\d+)/.exec(body);
  if (!errMatch?.[1]) {
    return { state: 'unknown', code: 0 };
  }
  const code = Number.parseInt(errMatch[1], 10);
  if (code === 408) return { state: 'waiting' };
  if (code === 404) return { state: 'scanned' };
  if (code === 402) return { state: 'expired' };
  if (code === 405) {
    const codeMatch = /window\.wx_code\s*=\s*['"]([^'"]+)['"]/.exec(body);
    if (!codeMatch?.[1]) {
      throw new AppError('schema_changed', '微信扫码确认（405）响应缺少 wx_code');
    }
    return { state: 'confirmed', wxCode: codeMatch[1] };
  }
  return { state: 'unknown', code };
}

export function buildWechatCallbackUrl(
  state: Pick<PendingWechatState, 'redirectUri' | 'state'>,
  wxCode: string,
  authBase = IDAS_AUTH_BASE
): string {
  const cb = assertSafeWechatRedirectUri(state.redirectUri, authBase);
  cb.hash = '';
  cb.searchParams.set('code', wxCode);
  cb.searchParams.set('state', state.state);
  return cb.toString();
}

export interface WechatEndpoints {
  authBase?: string;
  openBase?: string;
  lpBase?: string;
}

export async function startWechatSession(
  http: SafeHttpClient,
  options: {
    mode: 'login' | 'reauth';
    reauthService?: string;
    skipTmpReauth?: boolean;
    endpoints?: WechatEndpoints;
  }
): Promise<{ pending: PendingWechatState; qrUrl: string }> {
  const authBase = options.endpoints?.authBase ?? IDAS_AUTH_BASE;
  const openBase = options.endpoints?.openBase ?? WECHAT_OPEN_BASE;

  const entryUrl =
    options.mode === 'reauth'
      ? `${authBase}/combinedLogin.do?type=weixin&reAuth=2&success=${encodeURIComponent(options.reauthService ?? '')}&skipTmpReAuth=${options.skipTmpReauth ? 'true' : 'false'}`
      : `${authBase}/combinedLogin.do?type=weixin`;

  const resp = await http.get(entryUrl, {
    channel: 'wechat',
    ...(options.mode === 'reauth' ? { headers: { Referer: REAUTH_REFERER } } : {}),
  });

  if (options.mode === 'reauth' && new URL(resp.url).origin === new URL(authBase).origin &&
      new URL(authBase).origin !== new URL(openBase).origin) {
    assertAuthResponse(resp, authBase);
    throw new AppError('login', '学校未返回微信二次扫码页面，请检查可用的验证方式。');
  }
  assertAuthResponse(resp, openBase);
  const params = parseWechatAuthParams(resp.url, authBase);
  const xmlResp = await http.get(buildWechatQrXmlUrl(params, openBase), { channel: 'wechat' });
  assertAuthResponse(xmlResp, openBase);
  let uuid = parseWechatUuidFromXml(xmlResp.body);
  if (!uuid) {
    const htmlResp = await http.get(buildWechatQrHtmlUrl(params, openBase), { channel: 'wechat' });
    assertAuthResponse(htmlResp, openBase);
    uuid = parseWechatUuidFromHtml(htmlResp.body);
  }
  if (!uuid) {
    throw new AppError('schema_changed', '无法从微信 qrconnect 响应中提取二维码 uuid');
  }

  const pending: PendingWechatState = {
    createdAt: Date.now(),
    mode: options.mode,
    appid: params.appid,
    redirectUri: params.redirectUri,
    state: params.state,
    uuid,
    ...(options.skipTmpReauth !== undefined ? { skipTmpReauth: options.skipTmpReauth } : {}),
    ...(options.reauthService !== undefined ? { reauthService: options.reauthService } : {}),
  };

  return {
    pending,
    qrUrl: buildWechatConfirmUrl(uuid, openBase),
  };
}

export async function pollWechatOnce(
  http: SafeHttpClient,
  pending: PendingWechatState,
  lpBase = WECHAT_LP_BASE
): Promise<WechatScanStatus> {
  const pollUrl = buildWechatPollUrl(pending.uuid, pending.lastCode, lpBase);
  const resp = await http.get(pollUrl, {
    channel: 'wechat',
    timeoutMs: 30_000,
    followRedirects: false,
  });
  assertAuthResponse(resp, lpBase);
  return parseWechatScanStatus(resp.body);
}
