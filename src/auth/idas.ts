import {
  ConfigStore,
  type PendingReauthState,
  type PendingWechatState,
  type PersistedSessionData,
} from '../core/config.js';
import { CookieJar } from '../core/cookies.js';
import { encryptIdasPassword } from '../core/crypto.js';
import { AppError, http202Outcome } from '../core/errors.js';
import { SUBSYSTEM_REGISTRY } from './subsystem.js';
import { assertAuthResponse } from '../core/response.js';
import { matchesService, webVpnSignIn } from './webvpnLogin.js';
import { extractElementById, extractInputs, stripHtmlTags } from '../core/html.js';
import { SafeHttpClient, type SafeHttpClientConfig } from '../core/http.js';
import { writeDiag } from '../core/output.js';
import { renderQrToTerminal } from '../core/qr.js';
import { redactUrl, sanitizeExternalText } from '../core/redact.js';
import {
  changeReauthType,
  classifyReauthMethod,
  finishReauthToService,
  IDAS_AUTH_BASE,
  isReauthUrl,
  parseReauthPage,
  sendReauthDynamicCode,
  submitReauthVerification,
} from './reauth.js';
import {
  buildWechatCallbackUrl,
  pollWechatOnce,
  startWechatSession,
  WECHAT_LP_BASE,
  WECHAT_OPEN_BASE,
  type WechatEndpoints,
} from './wechat.js';

export const IDAS_PERSON_CENTER = 'https://idas.uestc.edu.cn/personalInfo/personCenter/index.html';
export const IDAS_USER_CONF_URL = 'https://idas.uestc.edu.cn/personalInfo/common/getUserConf';

export interface LoginPageParsed {
  pwdEncryptSalt: string;
  formData: Record<string, string>;
}

export function parseIdasLoginPage(html: string): LoginPageParsed {
  const pwdBlock = extractElementById(html, 'pwdLoginDiv') ?? html;
  const inputs = extractInputs(pwdBlock);
  const formData: Record<string, string> = {};
  let salt: string | undefined;

  for (const attrs of inputs) {
    const id = attrs.id ?? '';
    const name = attrs.name ?? '';
    const value = attrs.value ?? '';
    if (id === 'pwdEncryptSalt' || id === 'pwdDefaultEncryptSalt') {
      if (value) salt = value;
    }
    const key = name || id;
    if (
      key &&
      key !== 'pwdEncryptSalt' &&
      key !== 'pwdDefaultEncryptSalt' &&
      key !== 'username' &&
      key !== 'password' &&
      value !== undefined
    ) {
      formData[key] = value;
    }
  }

  if (!salt) {
    const fallbackSalt =
      /id=["'](?:pwdEncryptSalt|pwdDefaultEncryptSalt)["'][^>]*value=["']([^"']+)["']/i.exec(html)?.[1] ??
      /value=["']([^"']+)["'][^>]*id=["'](?:pwdEncryptSalt|pwdDefaultEncryptSalt)["']/i.exec(html)?.[1];
    if (fallbackSalt) salt = fallbackSalt;
  }

  if (!salt) {
    throw new AppError('schema_changed', '统一身份认证登录页未找到 pwdEncryptSalt 加密盐');
  }

  return { pwdEncryptSalt: salt, formData };
}

export function extractIdasErrorTip(html: string): string | undefined {
  const span = extractElementById(html, 'showErrorTip');
  if (!span) return undefined;
  const text = stripHtmlTags(span);
  return text.length > 0 ? text : undefined;
}

export interface UestcAuthOptions {
  store: ConfigStore;
  httpConfig?: Omit<SafeHttpClientConfig, 'cookies'>;
  authBase?: string;
  personCenterUrl?: string;
  wechatEndpoints?: WechatEndpoints;
}

export class UestcAuth {
  readonly store: ConfigStore;
  readonly cookies: CookieJar;
  readonly http: SafeHttpClient;
  readonly authBase: string;
  readonly personCenterUrl: string;
  readonly wechatEndpoints: WechatEndpoints;
  private state: PersistedSessionData;
  private verifyingVpn = false;

  constructor(options: UestcAuthOptions) {
    this.store = options.store;
    this.state = this.store.loadSession();
    this.cookies = new CookieJar();
    this.cookies.load(this.state.cookies);
    this.http = new SafeHttpClient({
      ...options.httpConfig,
      cookies: this.cookies,
    });
    this.authBase = options.authBase ?? IDAS_AUTH_BASE;
    this.personCenterUrl = options.personCenterUrl ?? IDAS_PERSON_CENTER;
    this.wechatEndpoints = options.wechatEndpoints ?? {
      authBase: this.authBase,
      openBase: WECHAT_OPEN_BASE,
      lpBase: WECHAT_LP_BASE,
    };
  }

  getState(): Readonly<PersistedSessionData> {
    return this.state;
  }

  getPrincipal(): string | undefined {
    return this.state.principal;
  }

  // A different account or a stale file must not confirm the just-completed login.
  hasSavedLogin(): boolean {
    try {
      const host = new URL(this.authBase).hostname;
      const ticket = this.cookies.getCookieValue('CASTGC', host);
      if (!ticket || this.state.pendingWechat || this.state.pendingReauth) return false;
      const saved = this.store.loadSession();
      if (saved.principal !== this.state.principal || saved.pendingWechat || saved.pendingReauth ||
          !Number.isFinite(saved.updatedAt) || saved.updatedAt < this.state.updatedAt) return false;
      const cookies = new CookieJar();
      cookies.load(saved.cookies);
      return cookies.getCookieValue('CASTGC', host) === ticket;
    } catch {
      return false;
    }
  }

  private resetAccountLocalCaches({ saveSession = false } = {}): void {
    delete this.state.readySubsystems;
    delete this.state.cachedSemesters;
    // If saving the replacement login fails, the previous account still owns its files.
    if (saveSession) this.persist();
    this.store.clearAcademicCache();
    this.store.clearPowerHistory();
  }

  setPrincipal(principal: string): void {
    const clean = principal.trim();
    if (!clean || this.state.principal === clean) return;
    if (this.state.principal && this.state.principal !== clean) {
      this.resetAccountLocalCaches();
    }
    this.state.principal = clean;
    this.persist();
  }

  markSubsystemReady(name: string, nowMs = Date.now()): void {
    if (!this.state.readySubsystems) {
      this.state.readySubsystems = {};
    }
    this.state.readySubsystems[name] = nowMs;
  }

  clearSubsystemReady(name?: string): void {
    if (!this.state.readySubsystems) return;
    if (!name) {
      delete this.state.readySubsystems;
      return;
    }
    delete this.state.readySubsystems[name];
  }

  isSubsystemRecentlyReady(name: string, ttlMs = 20 * 60 * 1000, nowMs = Date.now()): boolean {
    const ts = this.state.readySubsystems?.[name];
    return typeof ts === 'number' && nowMs - ts >= 0 && nowMs - ts < ttlMs;
  }

  getCachedSemesters(ttlMs = 24 * 3600 * 1000, nowMs = Date.now()): PersistedSessionData['cachedSemesters'] {
    const c = this.state.cachedSemesters;
    if (!c || !Array.isArray(c.items) || c.items.length === 0) return undefined;
    if (nowMs - c.fetchedAt < 0 || nowMs - c.fetchedAt >= ttlMs) return undefined;
    return c;
  }

  setCachedSemesters(items: Array<{ id: string; schoolYear: string; termName: string; label: string }>): void {
    this.state.cachedSemesters = {
      fetchedAt: Date.now(),
      items,
    };
    this.persist();
  }

  persist(): void {
    this.state = {
      ...this.state,
      cookies: this.cookies.serialize(),
      updatedAt: Date.now(),
    };
    try {
      // The interactive WebVPN challenge belongs to this window only.
      const saved = { ...this.state };
      if (this.verifyingVpn) {
        delete saved.pendingWechat;
        delete saved.pendingReauth;
      }
      this.store.saveSession(saved);
    } catch (err) {
      if (err instanceof AppError && err.kind === 'security') throw err;
      throw new AppError('config', '本机登录状态保存失败，请检查配置目录的写入权限和磁盘空间。');
    }
  }

  private async reportBfp(): Promise<void> {
    try {
      await this.http.get(`${this.authBase}/bfp/info?bfp=${encodeURIComponent(this.state.bfp)}`, {
        channel: 'campus',
        timeoutMs: 8_000,
      });
    } catch {
      // bfp 上报失败不阻断登录
    }
  }

  async isSessionActive(): Promise<boolean> {
    if (this.cookies.size() === 0) return false;
    try {
      const resp = await this.http.get(`${this.authBase}/login`, { channel: 'campus' });
      const active = resp.status === 200 && resp.url.startsWith(this.personCenterUrl) &&
        this.cookies.hasCookie('CASTGC', new URL(this.authBase).hostname);
      if (active) {
        this.persist();
      }
      return active;
    } catch {
      return false;
    }
  }

  async loginWithPassword(
    username: string,
    password: string,
    options: { rememberPassword?: boolean; force?: boolean } = {}
  ): Promise<{ principal: string; reusedSession: boolean }> {
    const cleanUser = username.trim();
    if (!cleanUser || !password) {
      throw new AppError('input', '学号/工号和密码不能为空');
    }

    if (!options.force && this.state.principal === cleanUser && (await this.isSessionActive())) {
      return { principal: cleanUser, reusedSession: true };
    }

    if (options.force) {
      this.cookies.clear(true);
      delete this.state.pendingReauth;
      delete this.state.pendingWechat;
      delete this.state.readySubsystems;
      delete this.state.cachedSemesters;
    }

    if (this.state.principal && this.state.principal !== cleanUser) {
      this.cookies.clear(true);
      delete this.state.principal;
      delete this.state.savedPassword;
      delete this.state.pendingReauth;
      delete this.state.pendingWechat;
      this.resetAccountLocalCaches();
    }

    if (!options.rememberPassword) delete this.state.savedPassword;
    const loginUrl = `${this.authBase}/login`;
    let pageResp = await this.http.get(loginUrl, { channel: 'campus' });
    assertAuthResponse(pageResp, this.authBase);

    if (isReauthUrl(pageResp.url)) {
      const ctx = parseReauthPage(pageResp.body, cleanUser);
      if (ctx.reAuthUserId === cleanUser) {
        this.state.pendingReauth = ctx;
        this.persist();
        throw new AppError('mfa_required', '当前会话处于待多因子二次验证（MFA）状态', {
          hint: '请运行 `uestc auth mfa send --type <id>` 与 `uestc auth mfa verify` 完成验证',
          details: {
            currentType: Number.parseInt(ctx.reAuthType, 10),
            methods: ctx.availableMethods,
          },
        });
      }
      this.cookies.clear(true);
      pageResp = await this.http.get(loginUrl, { channel: 'campus' });
      assertAuthResponse(pageResp, this.authBase);
      if (isReauthUrl(pageResp.url)) {
        throw new AppError('login', '清理本地会话后仍跳转到 MFA 页面');
      }
    }

    await this.reportBfp();

    const parsed = parseIdasLoginPage(pageResp.body);
    const encryptedPassword = encryptIdasPassword(password, parsed.pwdEncryptSalt);

    const form: Record<string, string> = {
      ...parsed.formData,
      username: cleanUser,
      password: encryptedPassword,
      _eventId: parsed.formData._eventId || 'submit',
      cllt: parsed.formData.cllt || 'userNameLogin',
      dllt: parsed.formData.dllt || 'generalLogin',
    };

    const postResp = await this.http.postForm(loginUrl, form, { channel: 'campus' });
    assertAuthResponse(postResp, this.authBase);

    if (isReauthUrl(postResp.url)) {
      const ctx = parseReauthPage(postResp.body, cleanUser);
      this.state.pendingReauth = ctx;
      if (options.rememberPassword) {
        this.state.savedPassword = password;
      }
      this.persist();
      throw new AppError('mfa_required', '账号密码已通过，需完成多因子二次认证（MFA）', {
        hint: '请先调用 `uestc auth mfa send --type <id>` 发送动态码，再调用 `uestc auth mfa verify --type <id>`；或直接 `uestc auth mfa verify --wechat`',
        details: {
          currentType: Number.parseInt(ctx.reAuthType, 10),
          methods: ctx.availableMethods,
        },
      });
    }

    if (
      this.cookies.hasCookie('CASTGC', new URL(this.authBase).hostname) &&
      !postResp.url.includes('/authserver/login') &&
      !postResp.url.includes('webvpn.uestc.edu.cn/login')
    ) {
      this.state.principal = cleanUser;
      delete this.state.pendingReauth;
      delete this.state.pendingWechat;
      if (options.rememberPassword) {
        this.state.savedPassword = password;
      } else {
        delete this.state.savedPassword;
      }
      this.persist();
      return { principal: cleanUser, reusedSession: false };
    }

    const tip = extractIdasErrorTip(postResp.body);
    if (tip && /(图形|验证码|滑块|captcha)/i.test(tip)) {
      throw new AppError('captcha', '统一身份认证要求人机验证，请在学校官方页面完成验证', {
        hint: '建议改用微信扫码登录 `uestc auth login-wechat`，或在浏览器手动登录一次解除风控',
      });
    }

    throw new AppError(
      'login',
      '统一身份认证未建立有效会话，请确认账号、密码和学校验证状态'
    );
  }

  async trySilentRelogin(): Promise<boolean> {
    if (!this.state.principal || !this.state.savedPassword) {
      return false;
    }
    try {
      await this.loginWithPassword(this.state.principal, this.state.savedPassword, {
        rememberPassword: true,
        force: true,
      });
      return true;
    } catch {
      return false;
    }
  }

  getPendingReauth(): PendingReauthState {
    if (!this.state.pendingReauth) {
      throw new AppError('input', '当前没有待完成的 MFA 二次认证会话', {
        hint: '请先执行 `uestc auth login` 触发登录',
      });
    }
    return this.state.pendingReauth;
  }

  async mfaSendCode(methodId: number): Promise<{ methodId: number; methodName: string; res: string }> {
    let ctx = this.getPendingReauth();
    const method = ctx.availableMethods.find((m) => m.id === methodId);
    if (ctx.availableMethods.length > 0 && !method) {
      throw new AppError('input', `当前账号未开通 MFA 方式 ${methodId}`, {
        details: { methods: ctx.availableMethods },
      });
    }
    if (classifyReauthMethod(methodId) !== 'dynamic_code') {
      throw new AppError('input', `方式 ${methodId} 不是动态码类型，无需发码`);
    }
    if (ctx.reAuthType !== String(methodId)) {
      ctx = await changeReauthType(this.http, ctx, methodId, this.authBase);
      this.state.pendingReauth = ctx;
      this.persist();
    }
    const sent = await sendReauthDynamicCode(this.http, ctx, methodId, this.authBase);
    return {
      methodId,
      methodName: method?.name ?? String(methodId),
      res: sent.res,
    };
  }

  async beginWebVpnReauth() {
    const principal = this.getPrincipal();
    if (!principal || this.state.pendingWechat || this.state.pendingReauth || this.authBase !== IDAS_AUTH_BASE)
      throw new AppError('login', '请先完成校园账号登录');
    const entry = new URL(SUBSYSTEM_REGISTRY.webvpn.ssoUrl);
    const service = entry.searchParams.get('service');
    const result = await webVpnSignIn(this.http, entry, true);
    if (result.kind !== 'challenge' || principal !== this.getPrincipal())
      throw new AppError('login', '无法确认当前账号的 WebVPN 验证请求');
    const { response, declared } = result;
    assertAuthResponse(response, this.authBase);
    const pending = parseReauthPage(response.body, undefined, new URL(response.url));
    if (pending.reAuthUserId !== principal)
      throw new AppError('security', '学校验证账号与当前校园账号不一致，已停止。');
    if (pending.service) declared.push(pending.service);
    if (!declared.length)
      throw new AppError('security', '学校验证页未指定服务，无法确认是 WebVPN。');
    if (!service || !declared.every(value => matchesService(value, service)))
      throw new AppError('security', '二次验证的服务与学校 WebVPN 不一致，已停止。');
    this.verifyingVpn = true;
    this.state.pendingReauth = { ...pending, service };
  }

  endWebVpnReauth() {
    if (!this.verifyingVpn) return;
    this.verifyingVpn = false;
    delete this.state.pendingReauth;
    delete this.state.pendingWechat;
  }

  async startDashboardReauth() {
    const ctx = this.getPendingReauth();
    if (!ctx.availableMethods.some(m => m.kind === 'wechat')) throw new AppError('input', '未开放微信二次认证');
    const started = await startWechatSession(this.http, {
      mode: 'reauth', reauthService: ctx.service, skipTmpReauth: false, endpoints: this.wechatEndpoints,
    });
    this.state.pendingWechat = started.pending;
    this.persist();
    return started.qrUrl;
  }

  finishDashboardReauth(): void {
    this.cookies.keepOnlyDomains(new Set([new URL(this.authBase).hostname.toLowerCase()]), true);
    delete this.state.principal;
    delete this.state.savedPassword;
    delete this.state.pendingReauth;
    delete this.state.pendingWechat;
    this.resetAccountLocalCaches({ saveSession: true });
  }

  async mfaVerify(options: {
    methodId?: number;
    code?: string;
    password?: string;
    wechat?: boolean;
    trustDevice: boolean;
    waitSec?: number;
  }): Promise<{ principal?: string; trustDevice: boolean }> {
    let ctx = this.getPendingReauth();
    if (options.wechat) {
      const started = await startWechatSession(this.http, {
        mode: 'reauth',
        reauthService: ctx.service,
        skipTmpReauth: options.trustDevice,
        endpoints: this.wechatEndpoints,
      });
      this.state.pendingWechat = started.pending;
      this.persist();

      if (!process.stderr.isTTY) {
        throw new AppError('mfa_required', '已生成微信扫码 MFA 会话（非 TTY 模式不阻塞）', {
          hint: '请用户用微信打开 qrUrl 扫码确认后，运行 `uestc auth login-wechat --poll` 完成验证',
          details: {
            mode: 'reauth',
            qrUrl: started.qrUrl,
          },
        });
      }

      writeDiag('请使用微信扫描下方二维码完成二次认证：');
      process.stderr.write(`${renderQrToTerminal(started.qrUrl)}\n`);
      await this.pollWechatUntilDone(started.pending, options.waitSec ?? 300);
      return {
        ...(this.state.principal ? { principal: this.state.principal } : {}),
        trustDevice: options.trustDevice,
      };
    }

    const targetId = options.methodId ?? Number.parseInt(ctx.reAuthType, 10);
    if (!Number.isFinite(targetId)) {
      throw new AppError('input', '请通过 --type 指定要提交的 MFA 方式编号');
    }
    if (ctx.reAuthType !== String(targetId)) {
      ctx = await changeReauthType(this.http, ctx, targetId, this.authBase);
      this.state.pendingReauth = ctx;
      this.persist();
    }

    await submitReauthVerification(this.http, ctx, {
      methodId: targetId,
      ...(options.code !== undefined ? { code: options.code } : {}),
      ...(options.password !== undefined ? { password: options.password } : {}),
      trustDevice: options.trustDevice,
      authBase: this.authBase,
    });

    if (!this.cookies.hasCookie('CASTGC', new URL(this.authBase).hostname))
      throw new AppError('login', '二次验证未建立有效的校园登录');
    if (ctx.principal) {
      this.state.principal = ctx.principal;
    }
    delete this.state.pendingReauth;
    this.persist();
    return {
      ...(this.state.principal ? { principal: this.state.principal } : {}),
      trustDevice: options.trustDevice,
    };
  }

  async startWechatLogin(): Promise<{ qrUrl: string; qrAscii: string; mode: 'login' }> {
    const started = await startWechatSession(this.http, {
      mode: 'login',
      endpoints: this.wechatEndpoints,
    });
    this.state.pendingWechat = started.pending;
    this.persist();
    return {
      qrUrl: started.qrUrl,
      qrAscii: renderQrToTerminal(started.qrUrl),
      mode: 'login',
    };
  }

  async pollWechatOnceAndFinish(): Promise<
    | { status: 'waiting' | 'scanned' }
    | { status: 'authenticated'; principal?: string }
  > {
    const pending = this.state.pendingWechat;
    if (!pending) {
      throw new AppError('input', '当前没有待扫码的微信登录会话', {
        hint: '请先执行 `uestc auth login-wechat --start` 生成二维码',
      });
    }
    const scan = await pollWechatOnce(this.http, pending, this.wechatEndpoints.lpBase);
    if (scan.state === 'waiting') {
      return { status: 'waiting' };
    }
    if (scan.state === 'scanned') {
      pending.lastCode = '404';
      this.state.pendingWechat = pending;
      this.persist();
      return { status: 'scanned' };
    }
    if (scan.state === 'expired') {
      delete this.state.pendingWechat;
      this.persist();
      throw new AppError('login', '微信二维码已过期，请重新生成');
    }
    if (scan.state === 'unknown') {
      throw new AppError('service', `收到未知微信扫码状态码：${scan.code}`);
    }

    await this.completeWechatCallback(pending, scan.wxCode);
    return {
      status: 'authenticated',
      ...(this.state.principal ? { principal: this.state.principal } : {}),
    };
  }

  private async completeWechatCallback(pending: PendingWechatState, wxCode: string): Promise<void> {
    const callbackUrl = buildWechatCallbackUrl(pending, wxCode, this.authBase);
    // Only a primary login needs a new ticket. Keep the school's existing MFA context intact.
    let callback = this.http;
    if (pending.mode !== 'reauth') {
      const cookies = new CookieJar();
      cookies.load(this.cookies.serialize().filter(c => c.name !== 'CASTGC'));
      callback = this.http.clone({ cookies });
    }
    const resp = await callback.get(callbackUrl, { channel: 'wechat' });
    // A service-specific scan may finish on the registered service itself.
    // Primary sign-in and unrelated challenges must always return to IDAS.
    const ctx = this.state.pendingReauth;
    const service = new URL(SUBSYSTEM_REGISTRY.webvpn.ssoUrl).searchParams.get('service');
    const landing = new URL(resp.url);
    const vpnReturn = this.verifyingVpn && pending.mode === 'reauth' && !!service &&
      pending.reauthService === service && ctx?.service === service &&
      ctx.reAuthUserId === this.getPrincipal() && landing.origin === new URL(service).origin &&
      !landing.username && !landing.password;
    assertAuthResponse(resp, vpnReturn ? service : this.authBase);

    if (pending.mode === 'reauth') {
      if (!vpnReturn && (isReauthUrl(resp.url) || resp.url.includes('/authserver/login')) && ctx) {
        await finishReauthToService(this.http, ctx, this.authBase);
      } else if (vpnReturn && (landing.pathname === '/login' || landing.pathname.startsWith('/login/'))) {
        throw new AppError('login', '微信 MFA 回调落在 WebVPN 登录页，未能完成认证');
      }
      if (!this.cookies.hasCookie('CASTGC', new URL(this.authBase).hostname))
        throw new AppError('login', '微信二次验证未建立有效的校园登录');
      if (ctx?.principal) {
        this.state.principal = ctx.principal;
      }
      delete this.state.pendingReauth;
      delete this.state.pendingWechat;
      this.persist();
      return;
    }

    if (isReauthUrl(resp.url)) {
      const ctx = parseReauthPage(resp.body);
      this.cookies.load(callback.cookies.serialize());
      this.state.pendingReauth = ctx;
      delete this.state.pendingWechat;
      this.persist();
      throw new AppError('mfa_required', '微信扫码后仍需完成多因子二次认证（MFA）', {
        details: {
          currentType: Number.parseInt(ctx.reAuthType, 10),
          methods: ctx.availableMethods,
        },
      });
    }

    if (resp.url.includes('/authserver/login') || resp.url.includes('webvpn.uestc.edu.cn/login')) {
      delete this.state.pendingWechat;
      this.persist();
      throw new AppError('login', '微信扫码回调后仍停留在登录页，请确认微信已绑定统一身份认证');
    }

    if (!callback.cookies.getCookieValue('CASTGC', new URL(this.authBase).hostname)) {
      const bodyPreview = sanitizeExternalText(stripHtmlTags(resp.body), 160);
      const isUnboundWechat =
        bodyPreview.includes('首次使用微信联合登录') || bodyPreview.includes('进行绑定校验');
      delete this.state.pendingWechat;
      this.persist();
      throw new AppError(
        'login',
        isUnboundWechat
          ? '该微信号尚未与成电统一身份认证账号绑定，请先在浏览器扫码完成首次绑定，或改用学号密码登录'
          : '微信扫码回调未建立有效校园登录，请确认微信绑定与二维码状态',
        {
          hint: isUnboundWechat
            ? '在浏览器访问 https://idas.uestc.edu.cn/authserver/login 点微信扫码绑定一次后即可免密登录；或先在终端运行 `uestc auth login -u <学号>` 登录'
            : '若微信未绑定成电统一身份认证，请改用账号密码登录（在终端中通过 --password-stdin 或交互输入，不要把密码发进聊天）',
          details: { status: resp.status },
        }
      );
    }

    // 微信换号登录成功后清除旧账号遗留的子系统 Cookie（仅保留认证主机与受信任 BFP）及本地缓存
    this.cookies.load(callback.cookies.serialize());
    this.finishDashboardReauth();
  }

  async pollWechatUntilDone(pending: PendingWechatState, maxWaitSec = 300): Promise<void> {
    const deadline = Date.now() + Math.max(5, Math.min(300, maxWaitSec)) * 1000;
    let consecutiveFailures = 0;
    let consecutiveUnknown = 0;

    while (Date.now() < deadline) {
      try {
        const res = await pollWechatOnce(this.http, pending, this.wechatEndpoints.lpBase);
        consecutiveFailures = 0;
        if (res.state === 'confirmed') {
          await this.completeWechatCallback(pending, res.wxCode);
          return;
        }
        if (res.state === 'scanned') {
          consecutiveUnknown = 0;
          if (pending.lastCode !== '404') {
            pending.lastCode = '404';
            writeDiag('已扫码，请在手机微信上点击确认登录');
          }
        } else if (res.state === 'expired') {
          delete this.state.pendingWechat;
          this.persist();
          throw new AppError('login', '微信二维码已过期，请重新运行登录命令');
        } else if (res.state === 'waiting') {
          consecutiveUnknown = 0;
        } else {
          consecutiveUnknown++;
          if (consecutiveUnknown >= 10) {
            throw new AppError('service', `微信扫码连续 ${consecutiveUnknown} 次返回未知状态码（${res.code}）`);
          }
        }
      } catch (err) {
        if (http202Outcome(err) || (err instanceof AppError &&
          ['login', 'mfa_required', 'captcha', 'security'].includes(err.kind))) {
          throw err;
        }
        consecutiveFailures++;
        if (consecutiveFailures >= 5) {
          throw err instanceof AppError
            ? err
            : new AppError('service', `微信扫码轮询连续失败：${sanitizeExternalText(String(err), 120)}`);
        }
      }
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    throw new AppError('login', `等待微信扫码超时（>${maxWaitSec}s）`);
  }

  async loginWithWechatInteractive(maxWaitSec = 300): Promise<{ status: string; principal?: string }> {
    if (await this.isSessionActive()) {
      return {
        status: 'reused',
        ...(this.state.principal ? { principal: this.state.principal } : {}),
      };
    }
    const { qrUrl } = await this.startWechatLogin();
    const pending = this.state.pendingWechat!;
    if (!process.stderr.isTTY) {
      throw new AppError('input', '非交互终端下请使用分步模式：`--start` 获取二维码，再 `--poll` 轮询确认', {
        hint: '执行 `uestc auth login-wechat --start` 获取二维码链接后让用户扫码，再执行 `uestc auth login-wechat --poll`',
        details: { qrUrl },
      });
    }
    writeDiag('请使用微信扫描下方二维码登录电子科技大学统一身份认证：');
    process.stderr.write(`${renderQrToTerminal(qrUrl)}\n`);
    await this.pollWechatUntilDone(pending, maxWaitSec);
    return {
      status: 'authenticated',
      ...(this.state.principal ? { principal: this.state.principal } : {}),
    };
  }

  async logout(forgetDevice = false): Promise<{ serverLogoutOk: boolean; keptDeviceFingerprint: boolean }> {
    let serverLogoutOk = false;
    try {
      const resp = await this.http.get(`${this.authBase}/logout`, { channel: 'campus', timeoutMs: 10_000 });
      serverLogoutOk = resp.status >= 200 && resp.status < 400;
    } catch {
      serverLogoutOk = false;
    } finally {
      // 无论远端是否成功，本地一律先清除凭据，杜绝残留
      this.cookies.clear(!forgetDevice);
      delete this.state.principal;
      delete this.state.savedPassword;
      delete this.state.pendingReauth;
      delete this.state.pendingWechat;
      delete this.state.readySubsystems;
      delete this.state.cachedSemesters;
      this.store.clearSession(!forgetDevice);
      this.store.clearAcademicCache();
      this.store.clearPowerHistory();
      this.state = this.store.loadSession();
    }
    return {
      serverLogoutOk,
      keptDeviceFingerprint: !forgetDevice,
    };
  }
}
