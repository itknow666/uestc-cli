import { syncDav, davLimit } from './webdav.js';
import { readPlans } from '../modules/semester-plans.js';
import { createSchoolSync } from './schoolSync.js';
import { createAcademicSync } from './academicSync.js';
import { desktopChannel } from './desktopService.js';
import { askLocalModel, createAssistant } from './assistant.js';
import { beginDesktopChecks } from './desktopSync.js';
import { demoQuery } from './demo.js';
import { academicQueue, profileFingerprint, trayPayload, type TraySink } from './tray.js';
import { currentAcademic, calendarEntry, labelOf } from '../modules/terms.js';
import { studentMailSession } from './mail-session.js';
import { academicService, createAcademicAccess } from './academicAccess.js';
import { importAcademic, IMPORT_LIMIT } from './academicImport.js';
import { saveScheduleTerm, scheduleLibrary } from './termSchedules.js';
import { campusQuery } from './queries.js';
import { studentNotice } from '../modules/news.js';
import { localSessions, readSessionToken } from './localSessions.js';
import { publicWeather, appAsset } from './appShell.js';
import { dashboardLogin, sessionHealth } from './login.js';
import { renderCalendarCsv } from '../core/calendar-table.js';
import { renderCalendarXlsx } from '../core/calendar-xlsx.js';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createInterface } from 'node:readline';
import type { UestcAuth } from '../auth/idas.js';
import type { AcademicCacheStore } from '../core/config.js';
import { AppError, http202Outcome, isAppError } from '../core/errors.js';
import { parseIsoDate, renderIcs, writeIcsFile } from '../core/ics.js';
import { sanitizeJsonValue, writeDiag } from '../core/output.js';
import { maskIdentifier } from '../core/redact.js';
import {
  buildExamIcsEvents,
  buildScheduleIcsEvents,
  type EamsService,
} from '../modules/eams.js';
import {
  fetchCampusMapTile,
  fetchChargerOutlets,
  fetchChargerStations,
  parseChargerCampus,
} from '../modules/charger.js';
import { getJwcNoticeDetail } from '../modules/jwc.js';
import { CampusLifeService, UESTC_CALENDAR_REFERENCE } from '../modules/life.js';
import type { MoocService } from '../modules/mooc.js';
import { getCampusNewsDetail, getGradSchoolNoticeDetail } from '../modules/public-feeds.js';
import type { PowerService } from '../modules/power.js';
import type { TodayService } from '../modules/today.js';
import { sendWebAsset, sendWebPage } from './webAssets.js';
import { renderDashboardHtml, type StaticDashboardSnapshot } from './dashboard.js';

export interface UiServerDeps {
  auth: UestcAuth;
  eams: EamsService;
  grad?: import('../modules/grad.js').GradService;
  power: PowerService;
  life: CampusLifeService;
  mooc?: MoocService;
  today: TodayService;
  eamsBase?: string;
  directEams?: boolean;
  preferEamsVpn?: boolean;
  academicAccess?: ReturnType<typeof createAcademicAccess>;
}

export interface StartedUiServer {
  server: http.Server;
  port: number;
  token: string;
  baseUrl: string;
  launchUrl: string;
  renewLaunchUrl: () => string;
  close: () => Promise<void>;
}

const MAX_POST_BODY_BYTES = 16 * 1024;
const UNSAFE_BROWSER_URL_CHARS = /[\s\u0000-\u001f\u007f&|^%<>!"'`]/;

function isAllowedLocalHostHeader(hostHeader: string | undefined, port: number): boolean {
  if (!hostHeader) return false;
  const lower = hostHeader.trim().toLowerCase();
  if (lower === `127.0.0.1:${port}` || lower === `localhost:${port}`) {
    return true;
  }
  if (port === 80 && (lower === '127.0.0.1' || lower === 'localhost')) {
    return true;
  }
  return false;
}

function isSameLocalOrigin(req: http.IncomingMessage): boolean {
  const host = req.headers.host?.toLowerCase();
  return !!host && req.headers.origin?.toLowerCase() === new URL('http://' + host).origin;
}

function applySecurityHeaders(res: http.ServerResponse, nonce?: string): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Cache-Control', 'no-store');
  if (nonce) {
    res.setHeader(
      'Content-Security-Policy',
      `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; img-src 'self' data:; connect-src 'self'; worker-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`
    );
  }
}

function collectRuntimeSecrets(deps: UiServerDeps, tokens: readonly string[]): string[] {
  const out = [...tokens];
  const savedPwd = deps.auth.getState().savedPassword;
  if (savedPwd) out.push(savedPwd);
  return out;
}

function sendJson(
  res: http.ServerResponse,
  status: number,
  payload: unknown,
  extraSecrets?: readonly string[]
): void {
  if (res.headersSent || res.writableEnded) return;
  applySecurityHeaders(res);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  const safePayload = sanitizeJsonValue(payload, extraSecrets);
  res.end(JSON.stringify(safePayload));
}

function sendError(
  res: http.ServerResponse,
  status: number,
  err: unknown,
  extraSecrets?: readonly string[]
): void {
  if (res.headersSent || res.writableEnded) return;
  const appErr = isAppError(err)
    ? err
    : new AppError('service', err instanceof Error ? err.message : String(err));
  sendJson(
    res,
    status,
    {
      ok: false,
      error: {
        kind: appErr.kind,
        message: appErr.message,
        http202: http202Outcome(appErr),
        ...(appErr.kind === 'unauthenticated' && appErr.details?.authScope === 'webvpn' ? {
          authScope: 'webvpn', requiresMfa: appErr.details.requiresMfa === true,
        } : {}),
        ...(appErr.hint ? { hint: appErr.hint } : {}),
      },
    },
    extraSecrets
  );
}

function loadOwnAcademicCache(deps: UiServerDeps): AcademicCacheStore {
  const raw = deps.auth.store.loadAcademicCache();
  const principal = deps.auth.getPrincipal();
  if (principal && raw.principal && raw.principal !== principal) {
    return { v: 1 };
  }
  const cal = deps.life.getCalendar({overrides: raw.calendar ?? []});
  return currentAcademic(raw, cal.currentTerm, deps.auth.getCachedSemesters()?.items);
}

async function limitedRequestBody(req: http.IncomingMessage, limit = MAX_POST_BODY_BYTES): Promise<Buffer> {
  const chunks: Buffer[] = [];
  const cl = req.headers['content-length'];
  if (cl !== undefined) {
    const parsed = Number.parseInt(Array.isArray(cl) ? (cl[0] ?? '') : cl, 10);
    if (!Number.isFinite(parsed) || parsed < 0 || parsed > limit) {
      throw new AppError('input', `请求体过大或 Content-Length 非法（上限 ${limit} 字节）`);
    }
  }
  let received = 0;
  try {
    for await (const chunk of req) {
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      chunks.push(bytes);
      received += bytes.byteLength;
      if (received > limit) {
        throw new AppError('input', `请求体超过大小上限（${limit} 字节）`);
      }
    }
    return Buffer.concat(chunks, received);
  } finally {
    for (const part of chunks) part.fill(0);
  }
}

function scheduleFromCache(deps: UiServerDeps, explicitStartDate?: string) {
  const cache = loadOwnAcademicCache(deps);
  if (!cache.schedule || cache.schedule.courses.length === 0) {
    throw new AppError('input', '尚无本地课表缓存，请先点击「同步教务」');
  }
  const semId = cache.schedule.semesterId;
  let startDate: string | undefined;
  if (explicitStartDate) {
    parseIsoDate(explicitStartDate);
    startDate = explicitStartDate;
  } else {
    const cachedSem = deps.auth.getCachedSemesters()?.items.find((s) => s.id === semId);
    const label = cachedSem?.label ?? cache.schedule.semesterLabel ?? '';
    const lm = /^(\d{4}-\d{4})-([12])$/.exec(label.trim());
    if (lm) {
      const termNum = lm[2] === '1' ? '第1学期' : '第2学期';
      startDate = [...(cache.calendar || []), ...UESTC_CALENDAR_REFERENCE].find(
        (t) => t.academicYear === lm[1] && t.semester.includes(termNum)
      )?.startDate;
    }
    if (!startDate && !label) {
      const cal = deps.life.getCalendar();
      startDate = cal.currentTerm?.startDate;
    }
  }
  if (!startDate) {
    throw new AppError(
      'input',
      `未能根据本地校历自动匹配学期 ${semId} 的第 1 周周一日期，请通过 ?startDate=YYYY-MM-DD 或命令行 --start-date 显式指定`
    );
  }
  const events = buildScheduleIcsEvents(cache.schedule.courses, startDate);
  return { name: `UESTC 课表 (${semId})`, events, skipped: 0 };
}

function examsFromCache(deps: UiServerDeps) {
  const cache = loadOwnAcademicCache(deps);
  if (!cache.exams || cache.exams.exams.length === 0) {
    throw new AppError('input', '尚无本地考表缓存，请先点击「同步教务」');
  }
  const built = buildExamIcsEvents(cache.exams.exams);
  return { name: `UESTC 考表 (${cache.exams.semesterId})`, events: built.events, skipped: built.skippedUnparseable };
}

export async function exportStaticDashboardHtml(
  deps: UiServerDeps,
  outputPath: string,
  offline = false
): Promise<{ file: string; generatedAt: number }> {
  writeDiag(offline ? '正在基于本地缓存生成离线静态 HTML 快照...' : '正在采集实时校园数据并生成静态 HTML 快照...');
  const rawBrief = await deps.today.buildBrief({ offline, includeJwcNotices: true });
  const rawCache = loadOwnAcademicCache(deps);
  let powerTrend = null;
  let powerHistory: StaticDashboardSnapshot['powerHistory'] = [];
  try {
    powerTrend = deps.power.getTrend(rawBrief.power?.roomName, 30);
    powerHistory = deps.power.getHistory(rawBrief.power?.roomName, 30).snapshots;
  } catch {
    // 尚无本地电费快照
  }

  // 静态快照默认对明文学号和一卡通卡号脱敏，避免离线文件意外外泄完整个人标识
  const maskedBrief = {
    ...rawBrief,
    principal: rawBrief.principal ? maskIdentifier(rawBrief.principal) : null,
    ...(rawBrief.ecard
      ? {
          ecard: {
            ...rawBrief.ecard,
            ...(rawBrief.ecard.cardNo ? { cardNo: maskIdentifier(rawBrief.ecard.cardNo) } : {}),
          },
        }
      : {}),
  };
  const maskedCache: AcademicCacheStore = {
    v: 1,
    ...(rawCache.schedule ? { schedule: rawCache.schedule } : {}),
    ...(rawCache.exams ? { exams: rawCache.exams } : {}),
    ...(rawCache.principal ? { principal: maskIdentifier(rawCache.principal) } : {}),
  };
  const extraSecrets = collectRuntimeSecrets(deps, []);
  const sanitizedSnapshot = sanitizeJsonValue(
    {
      mode: 'static',
      brief: maskedBrief,
      cache: maskedCache,
      powerTrend,
      powerHistory,
    },
    extraSecrets
  ) as StaticDashboardSnapshot;

  const nonce = crypto.randomBytes(16).toString('base64');
  const html = renderDashboardHtml({
    nonce,
    staticSnapshot: sanitizedSnapshot,
  });
  // 私有文件 0600 权限 + 祖先符号链接检查 + O_EXCL 原子写入
  const saved = writeIcsFile(outputPath, html, 0o600);
  return { file: saved, generatedAt: rawBrief.generatedAt };
}

export function openUrlInDefaultBrowser(url: string): void {
  if (UNSAFE_BROWSER_URL_CHARS.test(url)) {
    return;
  }
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return;
  }
  const host = parsed.hostname.toLowerCase();
  if (host !== '127.0.0.1' && host !== 'localhost') {
    return;
  }
  const safeUrl = parsed.toString();
  try {
    let cmd: string;
    let args: string[];
    if (process.platform === 'darwin') {
      cmd = 'open';
      args = [safeUrl];
    } else if (process.platform === 'win32') {
      // 不经过 cmd.exe，杜绝 Windows shell 元字符注入
      cmd = 'rundll32.exe';
      args = ['url.dll,FileProtocolHandler', safeUrl];
    } else {
      cmd = 'xdg-open';
      args = [safeUrl];
    }
    const env = { ...process.env };
    for (const key of Object.keys(env)) {
      if (/^(?:UESTC_|CAMPUS_)/i.test(key)) delete env[key];
    }
    const child = spawn(cmd, args, { stdio: 'ignore', detached: true, env });
    child.once('error', () => writeDiag('无法打开浏览器，请用 uestc ui --no-open 重新启动以获取一次性链接'));
    child.unref();
  } catch {
    writeDiag('无法打开浏览器，请用 uestc ui --no-open 重新启动以获取一次性链接');
  }
}

export async function startUiServer(
  deps: UiServerDeps,
  options: { port?: number; desktop?: ReturnType<typeof desktopChannel>; tray?: TraySink; mode?: 'demo' | 'offline'; android?: boolean; ios?: boolean; harmony?: boolean; mobileVault?: ReturnType<typeof import('./mobileVault.js').createMobileVault> } = {}
): Promise<StartedUiServer> {
  let syncInFlight = false;
  let backgroundBusy = false;
  const mobile = options.android || options.ios || options.harmony;
  const sessions = localSessions(!!mobile);
  const device = options.desktop || desktopChannel(options.android ? 'android' : options.ios ? 'ios' : options.harmony ? 'harmony' : 'web');
  // HarmonyOS 4.x also runs the Android APK. Saved and explicit routes take precedence.
  const academicAccess = createAcademicAccess(deps, !options.ios);
  deps = { ...deps, academicAccess };
  const login = dashboardLogin(deps);
  const assistant = createAssistant();
  let selectionEpoch = crypto.randomUUID();
  const reportIdentity = options.tray && !options.mode ? (number: string, name: string) => {
    const principal = deps.auth.getPrincipal();
    if (!principal) return;
    options.tray?.({
      identity: profileFingerprint(number, name) || '',
      owner: 'uestc-campus-v1-' + crypto.createHash('sha256').update(principal).digest('base64'),
    });
  } : undefined;
  const selectionKey = (principal: string) =>
    crypto.createHmac('sha256', selectionEpoch).update(principal).digest('hex');

  const mailbox = studentMailSession(deps.auth);
  let requests = 0;
  let unconfirmedLogin = false;
  const storageError = () => new AppError('config', '未能确认本机已保存本次登录，已暂停同步。请检查磁盘空间、写入权限和其他窗口的登录状态，再重试。');
  const idle = () => !unconfirmedLogin && !requests && !syncInFlight && !login.busy() && !login.verifyingVpn();
  const setBackgroundBusy = (busy: boolean) => { backgroundBusy = syncInFlight = busy; };
  let backgroundRevision = 0;
  const academicSync = createAcademicSync(deps, idle, setBackgroundBusy, (before, after, start, tables) => {
    backgroundRevision++;
    if (options.tray) options.tray(academicQueue(before, after, start, tables));
  });
  const schoolSync = mobile && !options.mode ? createSchoolSync(deps) : null;
  // Different messages may be read in parallel, but a bulk update must run alone.
  const inboxWrites = new Set<string>();
  let boundPort = options.port ?? 3721;

  const requestSecrets = (req: http.IncomingMessage): string[] => {
    const bearer = readSessionToken(req.headers.cookie);
    return collectRuntimeSecrets(deps, bearer ? [bearer] : []);
  };

  const handleRequest = async (req: http.IncomingMessage, res: http.ServerResponse): Promise<void> => {
    const extraSecrets = () => requestSecrets(req);
    // Only serve HTTP origin-form requests directed to this loopback port.
    if (!isAllowedLocalHostHeader(req.headers.host, boundPort)) {
      sendJson(res, 403, { ok: false, error: { kind: 'security', message: '拒绝非法 Host 头访问' } }, extraSecrets());
      return;
    }

    let url: URL;
    try {
      const base = new URL('http://' + req.headers.host);
      url = new URL(req.url ?? '/', base);
      if (!req.url?.startsWith('/') || url.origin !== base.origin) throw new Error();
    } catch {
      sendJson(res, 400, { ok: false, error: { kind: 'input', message: '请求 URL 格式非法' } }, extraSecrets());
      return;
    }

    if (!mobile && req.method === 'GET' && !url.search && url.pathname.startsWith('/campus-')) {
      const file = appAsset(url.pathname);
      if (file) {
        applySecurityHeaders(res);
        res.setHeader('Content-Type', file.type);
        if (url.pathname === '/campus-worker.js') res.setHeader('Content-Security-Policy', "default-src 'none'; connect-src 'self'");
        res.end(file.data);
        return;
      }
    }
    const token = readSessionToken(req.headers.cookie);
    const client = sessions.authenticate(token, url.pathname !== '/api/desktop/poll');
    if (req.method === 'GET' && url.pathname === '/' && url.searchParams.has('token')) {
      const cookie = sessions.exchange(url.searchParams.getAll('token'), client);
      if (!cookie) {
        sendJson(res, 401, { ok: false, error: { kind: 'security', message: '启动链接已失效，请用桌面快捷方式或终端重新打开控制台' } }, extraSecrets());
        return;
      }
      applySecurityHeaders(res);
      res.writeHead(302, { 'Set-Cookie': cookie, Location: '/' });
      res.end();
      return;
    }

    if (!client) {
      sendJson(res, 401, { ok: false, error: { kind: 'security',
        message: mobile ? '本机会话已失效，请重新启动应用' : '本机会话已失效，请用桌面快捷方式或终端重新打开控制台' } }, extraSecrets());
      return;
    }
    if (url.pathname.startsWith('/api/') && (
      (req.headers.origin !== undefined && !isSameLocalOrigin(req)) ||
      ['same-site', 'cross-site'].includes(req.headers['sec-fetch-site'] ?? '')
    )) {
      sendJson(res, 403, { ok: false, error: { kind: 'security', message: '拒绝跨来源访问控制台' } }, extraSecrets());
      return;
    }

    if (req.method === 'GET' && url.pathname.startsWith('/assets/ui/')) {
      applySecurityHeaders(res);
      if (sendWebAsset(url.pathname, req.headers['accept-encoding'], res)) return;
      res.writeHead(404);
      res.end();
      return;
    }

    // 4. 写操作（POST）强制校验非空同源 Origin、自定义头 X-Uestc-Ui 与请求体大小上限
    let postBody: Buffer | undefined;
    if (req.method === 'POST') {
      if (!isSameLocalOrigin(req) || req.headers['x-uestc-ui'] !== '1') {
        sendJson(
          res,
          403,
          {
            ok: false,
            error: { kind: 'security', message: '拦截跨站写请求（缺少同源 Origin 或安全请求头）' },
          },
          extraSecrets()
        );
        return;
      }
      postBody = await limitedRequestBody(req, url.pathname === '/api/device-archive' ? 21 * 1024 * 1024 : url.pathname === '/api/devices' ? davLimit : url.pathname === '/api/desktop/vault' || url.pathname === '/api/archive' ? 1500000 : ['/api/selection','/api/local-planner'].includes(url.pathname) ? 1100000 : ['/api/academic/import','/api/academic/school'].includes(url.pathname) ? IMPORT_LIMIT : MAX_POST_BODY_BYTES);
    }

    try {
      if (postBody && sessions.authenticate(token) !== client)
        throw new AppError('security', '会话已变更，请重新打开控制台');
      await dispatch(req, res, url, client, postBody);
    } finally {
      postBody?.fill(0);
    }
  };

  const dispatch = async (req: http.IncomingMessage, res: http.ServerResponse, url: URL,
    client: string, postBody?: Buffer): Promise<void> => {
    const extraSecrets = () => requestSecrets(req);
    if (req.method === 'GET' && url.pathname === '/') {
      const nonce = crypto.randomBytes(16).toString('base64');
      const html = renderDashboardHtml({ nonce, splitAssets: true, mobile: !!mobile, progressive: !options.mode, offlinePlanner: options.mode === 'offline', demo: options.mode === 'demo' });
      applySecurityHeaders(res, nonce);
      sendWebPage(html, req.headers['accept-encoding'], res);
      return;
    }

    if (options.mode === 'offline' && url.pathname === '/api/local-planner' && postBody) {
      let value;
      try { value = JSON.parse(postBody.toString()); }
      catch { throw new AppError('input', '无法读取本地方案'); }
      if (!value || !['create','open','save'].includes(value.action))
        throw new AppError('input', '无效的本地操作');
      if (value.action === 'save' && value.draft !== null) readPlans(value.draft);
      const draft = deps.auth.store.localPlanner(value.action, value.name, value.passphrase, value.draft);
      sendJson(res, 200, { ok: true, data: { draft } }, extraSecrets());
      return;
    }

    if (options.mode && url.pathname.startsWith('/api/')) {
      if (req.method !== 'GET') throw new AppError('input', '当前模式仅可查看本地数据');
      if (options.mode === 'demo') {
        sendJson(res, 200, { ok: true, data: demoQuery(url, deps) }, extraSecrets());
      } else if (url.pathname === '/api/dashboard') {
        const local = await campusQuery(deps, new URL('/api/campus/local', url));
        if (!('brief' in local)) throw new AppError('service', '本地缓存不可用');
        const data = { ...local, mode: 'offline', health: 'offline', powerHistory: local.history, powerTrend: local.trend };
        sendJson(res, 200, { ok: true, data }, extraSecrets());
      } else if (url.pathname === '/api/session') {
        sendJson(res, 200, { ok: true, data: { health: 'offline' } }, extraSecrets());
      } else {
        throw new AppError('input', '离线模式仅显示本地课表、考试、电量和日程');
      }
      return;
    }

    if (url.pathname.startsWith('/api/')) {
      const isLogin = req.method === 'POST' && (
        (mobile && ['/api/login/account','/api/login/webvpn','/api/login/cancel-vpn'].includes(url.pathname)) ||
        ['/api/login/start','/api/login/poll','/api/login/send','/api/login/verify','/api/login/wechat'].includes(url.pathname)
      );
      if (unconfirmedLogin && !isLogin) throw storageError();
      if ((backgroundBusy && isLogin) || login.busy() || (isLogin && requests > 1)) {
        throw new AppError('service', '有请求尚未完成，请稍后重试');
      }
      if (req.method === 'POST' && url.pathname.startsWith('/api/mail/') && postBody) {
        const data = await mailbox.request(url.pathname.slice('/api/mail/'.length), postBody, client);
        sendJson(res, 200, { ok: true, data }, extraSecrets());
        return;
      }
      if (isLogin) {
        if (url.pathname === '/api/login/webvpn' && (unconfirmedLogin || options.mode ||
            academicAccess.info().selected !== 'webvpn'))
          throw new AppError('input','请先选择学校 WebVPN 并登录');
        if (url.pathname.endsWith('/start') || url.pathname.endsWith('/account') ||
            (!login.verifyingVpn() && !url.pathname.endsWith('/webvpn') && !url.pathname.endsWith('/cancel-vpn'))) {
          assistant.clear();
          schoolSync?.cancel();
          selectionEpoch = crypto.randomUUID();
          options.tray?.({reset:true});
          mailbox.close();
        }
        const id = req.headers['x-uestc-attempt'];
        const data = await login.request(url.pathname.endsWith('/start'), typeof id === 'string' ? id : undefined,
          url.pathname.slice('/api/login/'.length), postBody, client).catch(err => {
          if (isAppError(err) && err.kind === 'config') return undefined;
          throw err;
        });
        if (!data || ('status' in data && data.status === 'authenticated')) {
          // Always revoke pre-login clients, even when storage cannot confirm the new account.
          res.setHeader('Set-Cookie', sessions.rotate());
          unconfirmedLogin = !data || !deps.auth.hasSavedLogin();
          if (unconfirmedLogin) throw storageError();
          academicSync.restore();
        }
        sendJson(res, 200, { ok: true, data }, extraSecrets());
        return;
      }
      if (schoolSync && req.method === 'POST' && url.pathname === '/api/academic/school' && postBody) {
        if (syncInFlight) throw new AppError('service', '已有教务同步正在进行，请稍后再试');
        const data = schoolSync.request(postBody);
        if (data.saved) academicSync.restore();
        sendJson(res, 200, { ok: true, data }, extraSecrets());
        return;
      }
      if (url.pathname === '/api/academic/route' && (req.method === 'GET' || req.method === 'POST')) {
        if (req.method === 'POST') {
          const mode = url.searchParams.get('mode');
          let setting;
          try { setting = JSON.parse(postBody?.toString() || '{}'); }
          catch { throw new AppError('input', '无法读取教务设置'); }
          if (mode === 'reconnect') {
            academicSync.reconnect(setting?.owner);
            sendJson(res, 200, { ok: true, data: academicSync.info() }, extraSecrets());
            return;
          }
          if (syncInFlight || requests > 1) throw new AppError('service', '请等当前查询完成后切换教务连接');
          schoolSync?.cancel();
          if (typeof setting?.autoSync === 'boolean') academicSync.configure(mode, setting.autoSync, setting.owner);
          else academicAccess.set(mode);
        }
        sendJson(res, 200, { ok: true, data: academicSync.info() }, extraSecrets());
        return;
      }
      if (url.pathname === '/api/selection') {
        const principal = deps.auth.getPrincipal();
        if (!principal || !deps.auth.cookies.hasCookie('CASTGC'))
          throw new AppError('unauthenticated', '请登录后打开选课规划');
        const owner = selectionKey(principal);
        const op = url.searchParams.get('op');
        if (op !== 'open' && req.headers['x-selection-owner'] !== owner)
          throw new AppError('unauthenticated', '账号已切换，请重新打开选课规划');
        const verify = () => {
          if (principal !== deps.auth.getPrincipal() || owner !== selectionKey(principal) ||
              !deps.auth.cookies.hasCookie('CASTGC'))
            throw new AppError('unauthenticated', '登录状态已变化，请重新打开');
        };
        let data: unknown;
        if (op === 'check' && req.method === 'GET') {
          data = { owner };
        } else {
          if (await sessionHealth(deps) !== 'active')
            throw new AppError('unauthenticated', '无法验证登录，请检查网络或重新登录');
          verify();
          if (op === 'open' && req.method === 'GET') {
            data = { owner, draft: deps.auth.store.readSelection(principal) };
          } else if (op === 'save' && postBody && req.method === 'POST') {
            let draft;
            try { draft = JSON.parse(postBody.toString()); }
            catch { throw new AppError('input', '无法解析方案'); }
            if (draft !== null) readPlans(draft);
            const expected = req.headers['x-selection-base'];
            if (expected && expected !== crypto.createHash('sha256')
              .update(JSON.stringify(deps.auth.store.readSelection(principal) ?? null)).digest('base64'))
              throw new AppError('input','本机草稿已变化，请重新对比');
            deps.auth.store.writeSelection(principal, draft);
            data = { owner };
          } else if (req.method === 'GET' && ['terms','plan','compare','courses'].includes(op ?? '')) {
            const target = new URL('/api/campus/' + op, url);
            for (const key of ['term','keyword','page']) {
              const value = url.searchParams.get(key);
              if (value) target.searchParams.set(key, value);
            }
            data = await campusQuery(deps, target);
            verify();
          } else throw new AppError('input','不支持的选课操作');
        }
        sendJson(res, 200, {ok:true,data}, extraSecrets());
        return;
      }
      if (req.method === 'GET' && url.pathname === '/api/session') {
        const health = await sessionHealth(deps);
        sendJson(res, 200, { ok: true, data: { health } }, extraSecrets());
        return;
      }
    }

    if (req.method === 'POST' && url.pathname === '/api/device-archive' && postBody && !options.mode) {
      if (syncInFlight || backgroundBusy) throw new AppError('service','教务同步中，请完成后再对比档案');
      const data = device.deviceArchive(deps.auth.store, deps.auth.getPrincipal() || '', postBody,
        deps.auth.getCachedSemesters(Infinity)?.items || []);
      sendJson(res,200,{ok:true,data},extraSecrets());
      return;
    }
    if (req.method === 'POST' && url.pathname === '/api/devices' && postBody) {
      const principal = deps.auth.getPrincipal();
      if (!principal) throw new AppError('unauthenticated','请先登录校园账号');
      const owner = 'uestc-campus-v1-' + crypto.createHash('sha256').update(principal).digest('base64');
      const abort = new AbortController();
      res.once('close', () => abort.abort());
      const data = await syncDav(postBody, owner, abort.signal);
      if (principal !== deps.auth.getPrincipal()) throw new AppError('security','账号已切换');
      sendJson(res,200,{ok:true,data},extraSecrets());
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/weather' && !options.mode) {
      const data = await publicWeather(url.searchParams.get('campus') === 'sh' ? 'sh' : 'qsh');
      sendJson(res,200,{ok:true,data},extraSecrets());
      return;
    }
    if (req.method === 'POST' && url.pathname === '/api/mobile-vault' && postBody && mobile && !options.mode) {
      const principal = deps.auth.getPrincipal();
      if (!principal) throw new AppError('security','请先登录');
      const owner = 'uestc-campus-v1-' + crypto.createHash('sha256').update(principal).digest('base64');
      const data = await options.mobileVault?.preference(owner, postBody) ?? {available:false, enabled:false};
      if (principal !== deps.auth.getPrincipal()) throw new AppError('security','账号已切换');
      if (JSON.parse(postBody.toString('utf8')).op==='disable') assistant.clear();
      sendJson(res,200,{ok:true,data},extraSecrets());
      return;
    }
    if (req.method === 'POST' && url.pathname === '/api/ollama' && postBody && !options.mode && !mobile) {
      const principal=deps.auth.getPrincipal();
      if(!principal)throw new AppError('security','请先登录');
      const owner='uestc-campus-v1-'+crypto.createHash('sha256').update(principal).digest('base64');
      const data=await askLocalModel(postBody,owner);
      if(principal!==deps.auth.getPrincipal() || sessions.authenticate(readSessionToken(req.headers.cookie),false)!==client)
        throw new AppError('security','会话已变化');
      sendJson(res,200,{ok:true,data},extraSecrets());
      return;
    }
    if (req.method === 'POST' && url.pathname === '/api/assistant' && postBody) {
      const principal = deps.auth.getPrincipal();
      const owner = principal ? 'uestc-campus-v1-' + crypto.createHash('sha256').update(principal).digest('base64') : '';
      const storage = options.desktop?.assistantStorage(deps.auth.store, principal || '') ?? (mobile && owner && !options.mode ? options.mobileVault?.storage(owner) : undefined);
      const streamed = req.headers['x-campus-stream']==='1';
      const sendFrame=(frame:unknown)=>{
        if (res.destroyed || principal!==deps.auth.getPrincipal() || sessions.authenticate(readSessionToken(req.headers.cookie),false)!==client)
          throw new AppError('security','会话已变化');
        if (!res.headersSent) {
          applySecurityHeaders(res);
          res.writeHead(200,{'Content-Type':'application/x-ndjson; charset=utf-8'});
        }
        res.write(JSON.stringify(sanitizeJsonValue(frame,extraSecrets()))+'\n');
      };
      const disconnect = new AbortController();
      const stop = () => disconnect.abort();
      res.once('close',stop);
      const data = await assistant.request(client, owner, postBody, storage,
        streamed ? preview=>sendFrame({preview}) : undefined, disconnect.signal)
        .finally(()=>res.off('close',stop));
      if(res.destroyed)return;
      if (streamed && res.headersSent) {
        try {sendFrame({data});} finally {res.end();}
        return;
      }
      if (principal !== deps.auth.getPrincipal()) throw new AppError('security','账号已切换');
      sendJson(res,200,{ok:true,data},extraSecrets());
      return;
    }
    if (req.method === 'GET' && (url.pathname === '/api/desktop/about' || (options.desktop && url.pathname === '/api/desktop/poll'))) {
      sendJson(res, 200, {ok:true,data:url.pathname.endsWith('/poll') ? {...device.poll(deps.auth.getPrincipal()),backgroundRevision} : device.about()},extraSecrets());
      return;
    }
    if (req.method === 'POST' && url.pathname === '/api/desktop/vault' && postBody) {
      const data = device.vault(deps.auth.store, deps.auth.getPrincipal() || '', postBody);
      sendJson(res,200,{ok:true,data},extraSecrets());
      return;
    }
    if (req.method === 'POST' && url.pathname === '/api/archive' && postBody) {
      const principal = deps.auth.getPrincipal();
      let request;
      try { request = JSON.parse(postBody.toString()); } catch { throw new AppError('input','请求格式有误'); }
      if (!principal || request?.owner !== 'uestc-campus-v1-'+crypto.createHash('sha256').update(principal).digest('base64'))
        throw new AppError('security','请先确认当前账号');
      const grades: Array<{term:string;at:number;rows:string[][]}> = deps.auth.store.desktopRecord(principal,'history') || [];
      if (request.save) {
        if (!Array.isArray(request.save) || request.save.length > 60) throw new AppError('input','学期数据有误');
        for (const term of request.save) {
          if (typeof term?.term !== 'string' || !term.term || term.term.length > 60 || !Array.isArray(term.rows) ||
            !term.rows.length || term.rows.length > 500 || term.rows.some((r:unknown)=> !Array.isArray(r) || r.length!==4 ||
            r.some(s=>typeof s!=='string'||s.length>150))) throw new AppError('input','成绩格式有误');
          const i=grades.findIndex(g=>g.term===term.term);
          if(i>=0) grades.splice(i,1);
          grades.push({term:term.term,at:Date.now(),rows:term.rows});
        }
        deps.auth.store.desktopRecord(principal,'history',grades.slice(-60));
        sendJson(res,200,{ok:true,data:{saved:true}},extraSecrets());
        return;
      }
      const raw = deps.auth.store.loadAcademicCache();
      const mine = raw.principal === principal ? raw : undefined;
      const schedules = [mine?.schedule,...(mine?.schedules || [])].filter(Boolean);
      const exams = [mine?.exams,...(mine?.papers || [])].filter(Boolean);
      sendJson(res,200,{ok:true,data:{schedules,exams,grades}},extraSecrets());
      return;
    }
    if(req.method==='POST' && url.pathname==='/api/tray' && postBody && options.tray){
      const principal=deps.auth.getPrincipal();
      const owner=principal?'uestc-campus-v1-'+crypto.createHash('sha256').update(principal).digest('base64'):'';
      options.tray(trayPayload(postBody,owner));
      sendJson(res,200,{ok:true,data:{ready:true}});
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/data/clear' && postBody) {
      const principal = deps.auth.getPrincipal();
      let action;
      try { action = JSON.parse(postBody.toString()); } catch { throw new AppError('input','操作无效'); }
      if (!principal || syncInFlight || requests > 1 || action?.owner !== 'uestc-campus-v1-'+crypto.createHash('sha256').update(principal).digest('base64'))
        throw new AppError('input','请核对登录账号并等待其他请求完成');
      if (action.area==='academic') {
        const cache=deps.auth.store.loadAcademicCache();
        if (cache.principal!==principal) throw new AppError('input','当前账号没有匹配的缓存');
        deps.auth.store.clearAcademicCache();
        academicSync.restore();
      } else if (action.area==='power') deps.auth.store.clearPowerHistory();
      else throw new AppError('input','清理范围无效');
      sendJson(res,200,{ok:true,data:{cleared:true}});
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/calendar' && postBody) {
      const principal=deps.auth.getPrincipal();
      if(!principal || syncInFlight) throw new AppError('input','请先登录或等待同步结束');
      const cache=deps.auth.store.loadAcademicCache();
      if(cache.principal && cache.principal!==principal) throw new AppError('unauthenticated','账号已切换');
      let data;
      try {data=JSON.parse(postBody.toString());}catch{throw new AppError('input','无效的校历');}
      const entry=calendarEntry(String(data?.label),String(data?.startDate),data?.weeks);
      const calendar=(cache.calendar||[]).filter(t=>labelOf(t)!==labelOf(entry));
      if(!data.reset) calendar.unshift(entry);
      if(calendar.length>30) throw new AppError('input','校正的学期过多');
      deps.auth.store.saveAcademicCache({...cache,principal,calendar});
      sendJson(res,200,{ok:true,data:{saved:true}});
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/dashboard') {
      // Keep names and message bodies exclusive to authenticated, live dashboards.
      const account = deps.auth.getPrincipal();
      const [brief, displayName] = await Promise.all([
        deps.today.buildBrief({ offline: false, includeInboxDetails: true, includeJwcNotices: true }),
        deps.life.getPortalDisplayName(reportIdentity).catch(() => undefined),
      ]);
      if (account !== deps.auth.getPrincipal()) {
        throw new AppError('unauthenticated', '校园账号已切换，请刷新控制台');
      }
      const stored = deps.auth.store.loadAcademicCache();
      const raw = stored.principal && stored.principal !== account ? { v: 1 as const } : stored;
      const terms = deps.auth.getCachedSemesters(Infinity)?.items;
      const cache = currentAcademic(raw, brief.term, terms);
      let powerTrend = null;
      let powerHistory: StaticDashboardSnapshot['powerHistory'] = [];
      try {
        powerTrend = deps.power.getTrend(brief.power?.roomName, 30);
        powerHistory = deps.power.getHistory(brief.power?.roomName, 30).snapshots;
      } catch {
        // ignore
      }
      sendJson(
        res,
        200,
        {
          ok: true,
          data: {
            health: await sessionHealth(deps),
            brief: { ...brief, displayName },
            ...(mobile || options.tray ? { academic: academicSync.info() } : {}),
            calendar: deps.life.getCalendar({ overrides: raw.calendar ?? [] }).terms,
            scheduleTerms: scheduleLibrary(raw, terms),
            courses: cache.schedule?.courses ?? [],
            exams: cache.exams?.exams ?? [],
            examScope: cache.exams ? { term: cache.exams.semesterId, type: cache.exams.examType } : null,
            tray: !!options.tray,
            powerTrend,
            powerHistory,
          },
        },
        extraSecrets()
      );
      return;
    }

    if (req.method === 'GET' && url.pathname.startsWith('/api/campus/')) {
      const owner = deps.auth.getPrincipal();
      const search = ['/api/campus/courses', '/api/campus/elect-results'].includes(url.pathname)
        ? new AbortController() : undefined;
      if (search) res.once('close', () => {
        if (!res.writableEnded) search.abort();
      });
      const result = await campusQuery(deps, url, search?.signal, reportIdentity);
      if (res.destroyed) return;
      const data = url.pathname === '/api/campus/local'
        ? { ...result, tray: !!options.tray, academic: academicSync.info() } : result;
      if (owner && deps.auth.getPrincipal() !== owner) throw new AppError('unauthenticated', '账号已切换，请刷新页面');
      if (Buffer.isBuffer(data)) {
        applySecurityHeaders(res);
        res.writeHead(200, {
          'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'Content-Disposition': url.pathname.endsWith('/bills.xlsx') ? 'attachment; filename="uestc-bills.xlsx"' : 'attachment; filename="uestc-grades.xlsx"',
        });
        res.end(data);
      } else sendJson(res, 200, { ok: true, data }, extraSecrets());
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/notice/detail') {
      const id = url.searchParams.get('id') ?? '';
      if (id.length > 64) throw new AppError('input', '公告编号过长');
      const data = id.startsWith('xgb:')
        ? await studentNotice(deps.auth.http, id)
        : id.startsWith('jwc:')
          ? await getJwcNoticeDetail(deps.auth.http, id)
          : id.startsWith('gr:')
            ? await getGradSchoolNoticeDetail(deps.auth.http, id)
            : id.startsWith('news:')
              ? await getCampusNewsDetail(deps.auth.http, id)
              : id.startsWith('pnews:')
                ? await deps.life.getPortalNewsDetail(id.slice('pnews:'.length))
                : await deps.life.getPortalNoticeDetail(id);
      sendJson(res, 200, { ok: true, data }, extraSecrets());
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/lib/search') {
      const q = url.searchParams.get('q') ?? '';
      const rawLimit = Number.parseInt(url.searchParams.get('limit') ?? '10', 10);
      const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(50, rawLimit)) : 10;
      const data = await deps.life.searchLibrary(q, limit);
      sendJson(res, 200, { ok: true, data }, extraSecrets());
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/lib/detail') {
      const id = url.searchParams.get('id') ?? '';
      const data = await deps.life.getLibraryBookDetail(id);
      sendJson(res, 200, { ok: true, data }, extraSecrets());
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/teacher/search') {
      const q = url.searchParams.get('q') ?? '';
      const rawLimit = Number.parseInt(url.searchParams.get('limit') ?? '15', 10);
      const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(50, rawLimit)) : 15;
      const data = await deps.life.searchTeachers(q, limit);
      sendJson(res, 200, { ok: true, data }, extraSecrets());
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/charger/stations') {
      const data = await fetchChargerStations(fetch, parseChargerCampus(url.searchParams.get('campus')));
      sendJson(res, 200, { ok: true, data }, extraSecrets());
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/charger/outlets') {
      const stationId = Number.parseInt(url.searchParams.get('stationId') ?? '', 10);
      const data = await fetchChargerOutlets(stationId);
      sendJson(res, 200, { ok: true, data }, extraSecrets());
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/charger/tile') {
      const z = Number.parseInt(url.searchParams.get('z') ?? '', 10);
      const x = Number.parseInt(url.searchParams.get('x') ?? '', 10);
      const y = Number.parseInt(url.searchParams.get('y') ?? '', 10);
      const tile = await fetchCampusMapTile(z, x, y);
      applySecurityHeaders(res);
      res.setHeader('Cache-Control', 'private, max-age=3600');
      res.writeHead(200, { 'Content-Type': tile.contentType });
      res.end(tile.data);
      return;
    }

    const download = /^\/api\/(ics|xlsx|csv)\/(schedule|exams)$/.exec(url.pathname);
    if (req.method === 'GET' && download) {
      const [, format, kind] = download;
      const { name, events, skipped } = kind === 'schedule'
        ? scheduleFromCache(deps, url.searchParams.get('startDate') ?? undefined)
        : examsFromCache(deps);
      if (!events.length) throw new AppError('input', '没有可导出的日程，请检查日期和时间');
      const [mime, content]: [string, string | Buffer] = format === 'xlsx'
        ? ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', renderCalendarXlsx(events)]
        : format === 'csv'
          ? ['text/csv; charset=utf-8', renderCalendarCsv(events)]
          : ['text/calendar; charset=utf-8', renderIcs(name, events)];
      applySecurityHeaders(res);
      res.writeHead(200, {
        'Content-Type': mime,
        'Content-Disposition': `attachment; filename="uestc-${kind}.${format}"`,
        'X-Skipped-Events': skipped,
      });
      res.end(content);
      return;
    }

    if (req.method === 'POST' && (url.pathname === '/api/inbox/read' || url.pathname === '/api/inbox/read-all')) {
      const all = url.pathname === '/api/inbox/read-all';
      const id = url.searchParams.get('id') ?? '';
      const key = all ? 'all' : 'message:' + id;
      if (inboxWrites.has('all') || inboxWrites.has(key) || (all && inboxWrites.size > 0)) {
        sendJson(res, 409, { ok: false, error: { kind: 'service', message: '正在同步已读状态，请稍后刷新核对' } }, extraSecrets());
        return;
      }
      inboxWrites.add(key);
      try {
        if (all) await deps.life.markAllPortalMessagesRead();
        else await deps.life.markPortalMessageRead(id);
        sendJson(res, 200, { ok: true, data: { marked: true } }, extraSecrets());
      } finally {
        inboxWrites.delete(key);
      }
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/academic/import' && postBody) {
      if (syncInFlight) throw new AppError('service', '正在同步教务数据，请稍后导入');
      sendJson(res, 200, { ok: true, data: importAcademic(deps, postBody) }, extraSecrets());
      return;
    }

    if (req.method === 'POST' && ['/api/academic/schedule', '/api/academic/exams'].includes(url.pathname)) {
      if (syncInFlight) throw new AppError('service', '正在同步教务数据');
      syncInFlight = true;
      try {
        const examType = url.searchParams.get('type') || 'all';
        if (examType !== 'all' && examType !== '1' && examType !== '2' && examType !== '3' && examType !== '4') {
          throw new AppError('input', '考试类型无效');
        }
        const semesterId = url.searchParams.get('term');
        if (semesterId && !/^\d{1,10}$/.test(semesterId)) throw new AppError('input', '学期编号无效');
        if (semesterId && url.pathname.endsWith('/schedule')) {
          const data = await saveScheduleTerm(deps, semesterId);
          sendJson(res, 200, { ok: true, data }, extraSecrets());
          return;
        }
        const service = await academicService(deps);
        const result = url.pathname.endsWith('/exams')
          ? await service.getExams({ examType, refresh: true, requireResults: true, ...(semesterId ? { semesterId } : {}) })
          : await service.getSchedule({ refresh: true, requireResults: true });
        sendJson(res, 200, { ok: true, data: { count: result.count } }, extraSecrets());
      } finally { syncInFlight = false; }
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/eams/sync') {
      if (syncInFlight) {
        sendJson(
          res,
          409,
          { ok: false, error: { kind: 'service', message: '已有教务同步任务正在执行，请稍候完成' } },
          extraSecrets()
        );
        return;
      }
      syncInFlight = true;
      try {
        const type = url.searchParams.get('type') || 'all';
        if (type !== 'all' && type !== '1' && type !== '2' && type !== '3' && type !== '4') throw new AppError('input', '考试类型无效');
        const service = await academicService(deps);
        const data = await service.syncAcademicCache(undefined, type);
        sendJson(res, 200, { ok: true, data }, extraSecrets());
      } finally {
        syncInFlight = false;
      }
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/power/query') {
      const data = await deps.power.query();
      sendJson(res, 200, { ok: true, data }, extraSecrets());
      return;
    }

    sendJson(res, 404, { ok: false, error: { kind: 'input', message: '未找到请求的接口路径' } }, extraSecrets());
  };

  const server = http.createServer((req, res) => {
    // Public feeds use isolated cookie jars; their background load should not delay signing in.
    const reqPath = req.url?.split('?')[0] ?? '';
    const usesSession = !(
      req.method === 'GET' &&
      ['/api/campus/news', '/api/campus/jwc', '/api/campus/grad-notices', '/api/campus/lectures'].includes(reqPath)
    );
    if (usesSession) requests++;
    void handleRequest(req, res).finally(() => {
      if (usesSession) requests--;
    }).catch((err) => {
      if (res.destroyed) return;
      const status =
        isAppError(err) && err.kind === 'input'
          ? 400
          : isAppError(err) && err.kind === 'security'
            ? 403
            : isAppError(err) && err.kind === 'unauthenticated'
              ? 401
              : 500;
      try {
        sendError(res, status, err, requestSecrets(req));
      } catch {
        if (!res.writableEnded) res.destroy();
      }
    });
  });

  server.headersTimeout = 10_000;
  server.requestTimeout = 60_000;

  // A system-assigned port can fall in the Fetch bad-port list on Windows.
  // Retry only automatic assignments, before issuing a link or starting sync.
  const blocked = new Set([1719,1720,1723,2049,3659,4045,4190,5060,5061,6000,6566,6665,6666,6667,6668,6669,6679,6697,10080]);
  for (let attempt = 0; ; attempt++) {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      const onListening = () => {
        server.off('error', reject);
        resolve();
      };
      server.listen(boundPort, '127.0.0.1', onListening);
    });
    const { port } = server.address() as AddressInfo;
    if (boundPort !== 0 || (port >= 1024 && !blocked.has(port))) {
      boundPort = port;
      break;
    }
    await new Promise<void>(resolve => server.close(() => resolve()));
    if (attempt >= 15) throw new Error('无法分配浏览器可用的本机端口，请指定端口后重试');
  }
  const baseUrl = `http://127.0.0.1:${boundPort}`;
  // Only the local owner can renew a link. No HTTP route issues tokens.
  const renewLaunchUrl = () => `${baseUrl}/?token=${sessions.issueLink()}`;
  const launchUrl = renewLaunchUrl();
  if (!options.mode) academicSync.start();
  const stopChecks = !options.mode && options.tray && process.env.UESTC_DESKTOP_SYNC === '1'
    ? beginDesktopChecks(deps, options.tray, idle, setBackgroundBusy, () => academicSync.info().autoSync, options.desktop?.gradeNotice)
    : undefined;

  return {
    server,
    port: boundPort,
    token: new URL(launchUrl).searchParams.get('token')!,
    baseUrl,
    launchUrl,
    renewLaunchUrl,
    close: () =>
      new Promise<void>((resolve) => {
        sessions.clear();
        assistant.clear();
        academicSync.stop();
        stopChecks?.();
        mailbox.close();
        server.close(() => resolve());
        if (typeof server.closeAllConnections === 'function') {
          server.closeAllConnections();
        }
      }),
  };
}

export async function runUiCommand(
  deps: UiServerDeps,
  options: { port?: number; noOpen?: boolean; reopenOnStdin?: boolean; exportHtmlPath?: string; offline?: boolean; demo?: boolean }
): Promise<unknown> {
  if (options.exportHtmlPath) {
    return exportStaticDashboardHtml(deps, options.exportHtmlPath, Boolean(options.offline));
  }

  const mode = options.demo ? 'demo' : options.offline ? 'offline' : undefined;
  const tray: TraySink | undefined = !mode && options.reopenOnStdin && process.env.UESTC_CAMPUS_TRAY === '1'
    ? payload => {
        // The launcher can remain on 0.3 while npm upgrades only the CLI.
        if (process.env.UESTC_CAMPUS_TRAY_VERSION !== '2' && 'events' in payload && Array.isArray(payload.events)) {
          payload = { ...payload, events: payload.events.map(row => row.slice(0, 4)) };
        }
        process.stderr.write('[campus-tray]' + JSON.stringify(payload) + '\n');
      } : undefined;
  const desktop = tray && process.platform === 'win32' ? desktopChannel() : undefined;
  const started = await startUiServer(deps, {
    ...(desktop ? {desktop} : {}),
    ...(tray?{tray}:{}),
    ...(mode ? { mode } : {}),
    ...(options.port !== undefined ? { port: options.port } : {}),
  });

  writeDiag(`电子科技大学本地可视化控制台已启动（仅监听 127.0.0.1，按 Ctrl+C 退出）：`);
  // Only explicit terminal and desktop launcher modes need the short-lived URL.
  const open = (url: string): void => {
    if (options.noOpen || options.reopenOnStdin) process.stderr.write(`[uestc] 访问地址：${url}\n`);
    if (!options.noOpen) openUrlInDefaultBrowser(url);
  };
  open(started.launchUrl);
  if (tray) {
    const principal = deps.auth.getPrincipal();
    void sessionHealth(deps).then(health => {
      if (principal !== deps.auth.getPrincipal()) return;
      const owner = principal ? 'uestc-campus-v1-' + crypto.createHash('sha256').update(principal).digest('base64') : '';
      tray({startup:true,health,owner});
    }, () => tray({startup:true,health:'unknown'}));
  }

  await new Promise<void>((resolve) => {
    const input = options.reopenOnStdin ? createInterface({ input: process.stdin, terminal: false }) : undefined;
    const shutdown = (): void => {
      input?.off('close', shutdown);
      input?.close();
      process.off('SIGINT', shutdown);
      process.off('SIGTERM', shutdown);
      void started.close().then(() => resolve());
    };
    input?.on('line', (line) => {
      if (line.trim() === 'open') open(started.renewLaunchUrl());
      else desktop?.receive(line);
    });
    input?.once('close', shutdown);
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
  });

  return {
    stopped: true,
    port: started.port,
  };
}
