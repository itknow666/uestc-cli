import { createHash } from 'node:crypto';
import type { AcademicCacheStore } from '../core/config.js';
import { AppError, http202Outcome, type Http202Outcome } from '../core/errors.js';
import { updateAcademic, stopsAcademicBatch } from '../modules/eams.js';
import { labelOf } from '../modules/terms.js';
import type { UiServerDeps } from './server.js';
import { sessionHealth } from './login.js';

const SIX_HOURS = 6 * 3600000;
type Settings = NonNullable<AcademicCacheStore['academicSync']>;

// One timer per online server, independent of the number of dashboard tabs.
// A failed read never replaces that table. Authentication, verification, unknown
// terms and concurrent edits invalidate the entire batch, including partial reads.
const transient = (e: unknown) => e instanceof TypeError || (e instanceof AppError &&
  e.kind === 'service' && !http202Outcome(e) && (!e.details?.status || Number(e.details.status) >= 500));
export function createAcademicSync(deps: UiServerDeps, idle: () => boolean, setBusy: (busy: boolean) => void,
  onSaved?: (before: AcademicCacheStore, after: AcademicCacheStore, monday: string, tables: string[]) => void) {
  const access = deps.academicAccess!;
  let owner: string | undefined;
  let settings: Settings = { route: 'auto', enabled: false };
  let http202: Http202Outcome | undefined;
  let timer: NodeJS.Timeout | undefined;
  let stopped = false,
    running = false,
    next = 0,
    message = '';

  let failures = 0, attemptedAt = 0, step = '', scheduleAt = 0, examsAt = 0;
  let awaitingNetwork = false;
  function retry(now: number) {
    awaitingNetwork = true;
    next = now + [2, 5, 15, 30, 60][Math.min(failures++, 4)]! * 60000;
  }
  function restore() {
    owner = deps.auth.getPrincipal();
    const cache = owner ? deps.auth.store.loadAcademicCache() : undefined;
    settings = (owner && cache?.principal === owner && cache.academicSync) || { route: 'auto', enabled: false };
    failures = attemptedAt = 0;
    awaitingNetwork = false;
    step = '';
    scheduleAt = cache?.principal === owner ? cache?.schedule?.syncedAt || 0 : 0;
    examsAt = cache?.principal === owner ? cache?.exams?.syncedAt || 0 : 0;
    if (access.info().fixed) access.reset();
    else access.set(settings.route);
    next = settings.completedAt ? settings.completedAt + SIX_HOURS : 0;
    message = '';
    http202 = undefined;
  }

  function configure(mode: string | null, enabled: boolean, account: string) {
    const principal = deps.auth.getPrincipal();
    if (!principal || account !== 'uestc-campus-v1-' + createHash('sha256').update(principal).digest('base64'))
      throw new AppError('input', '账号已切换，请刷新后再设置教务同步');
    if (running || (mode !== 'direct' && mode !== 'webvpn' && mode !== 'auto'))
      throw new AppError('input', '请检查连接方式或等待当前同步完成');
    const cache = deps.auth.store.loadAcademicCache();
    if (cache.principal && cache.principal !== principal) throw new AppError('input', '当前缓存属于其他账号');
    const route = access.info().fixed ? (cache.academicSync?.route ?? 'auto') : mode;
    const academicSync: Settings = { route, enabled };
    if (cache.academicSync?.completedAt && !cache.academicSync.schoolWeb && route === cache.academicSync.route)
      academicSync.completedAt = cache.academicSync.completedAt;
    deps.auth.store.saveAcademicCache({ ...cache, principal, academicSync });
    restore();
  }

  const active = () => !stopped && !!owner && owner === deps.auth.getPrincipal() && settings.enabled;
  const info = () => ({
    ...access.info(),
    preferred: access.preferred,
    autoSync: active(),
    ...(active() && settings.schoolWeb ? { schoolWeb: true } : {}),
    running, step, attemptedAt, scheduleAt, examsAt,
    nextAt: active() && !settings.schoolWeb ? next : 0,
    completedAt: settings.completedAt || 0,
    message,
    ...(http202 ? { http202 } : {}),
  });

  async function check(now = Date.now()) {
    if (stopped || running || !idle()) return;
    if (deps.auth.getPrincipal() !== owner) restore();
    // The phone's foreground WebView owns this schedule, never race it over a separate connection.
    if (!active() || settings.schoolWeb || now < next) return;
    const session = deps.auth.getState();
    if (session.pendingWechat && now - session.updatedAt < 6 * 60000) return;
    running = true;
    awaitingNetwork = false;
    attemptedAt = now;
    step = '检查本机缓存';
    http202 = undefined;
    message = '';
    setBusy(true);
    next = now + SIX_HOURS;
    try {
      const before = deps.auth.store.loadAcademicCache();
      if (
        before.principal !== owner ||
        !before.academicSync?.enabled ||
        before.academicSync.route !== settings.route ||
        before.academicSync.completedAt !== settings.completedAt
      )
        return restore();
      const term = deps.life.getCalendar({ overrides: before.calendar ?? [] }).currentTerm;
      if (!term) {
        message = '当前不在教学周，已保留原课表和考表';
        return;
      }
      step = '校园登录';
      const health = await sessionHealth(deps);
      if (health !== 'active' || !active()) {
        if (health === 'unknown' && active()) retry(now);
        message = health === 'expired' || health === 'signed-out'
          ? '校园登录已失效，请在本机控制台重新登录。已保留原课表和考表'
          : '无法确认登录状态，已保留原课表和考表';
        return;
      }
      step = '教务连接';
      const service = await access.service();
      if (!active()) return;
      const semesterLabel = labelOf(term);
      const options = { refresh: true, preview: true, requireResults: true };
      const lookup = () => deps.auth.getCachedSemesters()?.items.find(item => item.label === semesterLabel)?.id;
      let delayed = false;
      async function read<T>(query: () => Promise<T>) {
        try { return await query(); }
        catch (e) {
          if (stopsAcademicBatch(e) || !transient(e)) throw e;
          if (!(e instanceof AppError && /^未返回(考试|课程)/.test(e.message))) delayed = true;
          return undefined;
        }
      }
      step = '读取课表';
      const schedule = await read(() => service.getSchedule({ ...options, semesterId: semesterLabel }));
      if (!active()) return;
      const semesterId = lookup();
      if (!semesterId || (schedule && (schedule.fromCache || schedule.semesterId !== semesterId)))
        throw new AppError('service', '学期不匹配');
      step = '读取考表';
      const exams = await read(() => service.getExams({ ...options, semesterId, examType: 'all' }));
      if (!active()) return;
      if (lookup() !== semesterId || (exams && (exams.fromCache || exams.semesterId !== semesterId)))
        throw new AppError('service', '学期不匹配');
      const current = deps.auth.store.loadAcademicCache();
      if (JSON.stringify(current) !== JSON.stringify(before)) {
        restore();
        next = now + SIX_HOURS;
        message = '同步期间本地数据已变更，未覆盖原记录';
        return;
      }
      const syncedAt = Date.now();
      const gotSchedule = !!schedule?.courses.length, gotExams = !!exams?.exams.length;
      const full = gotSchedule && gotExams;
      const patch: AcademicCacheStore = { v: 1 };
      if (gotSchedule && (full || before.schedule?.semesterId !== semesterId ||
          JSON.stringify(before.schedule.courses) !== JSON.stringify(schedule.courses)))
        patch.schedule = { semesterLabel, semesterId, syncedAt, courses: schedule.courses };
      if (gotExams && (full || before.exams?.semesterId !== semesterId || before.exams.examType !== 'all' ||
          JSON.stringify(before.exams.exams) !== JSON.stringify(exams.exams)))
        patch.exams = { semesterId, syncedAt, examType: 'all', exams: exams.exams };
      if (full) patch.academicSync = { ...settings, completedAt: syncedAt };
      if (patch.schedule || patch.exams) {
        step = '保存到本机';
        const saved = updateAcademic(current, patch);
        // Keep the previous term in history, never pair it with the new term.
        if (saved.schedule && saved.schedule.semesterId !== semesterId) {
          saved.schedules = [saved.schedule, ...(saved.schedules || [])];
          delete saved.schedule;
        }
        if (saved.exams && saved.exams.semesterId !== semesterId) {
          saved.papers = [saved.exams, ...(saved.papers || [])];
          delete saved.exams;
        }
        deps.auth.store.saveAcademicCache(saved);
        settings = saved.academicSync!;
        scheduleAt = saved.schedule?.syncedAt || 0;
        examsAt = saved.exams?.syncedAt || 0;
        try { onSaved?.(current, saved, term.startDate, [patch.schedule ? '上课' : '', patch.exams ? '考试' : ''].filter(Boolean)); }
        catch { message = '教务已保存，桌面提醒待刷新'; }
      }
      if (delayed) retry(now);
      else { failures = 0; next = now + SIX_HOURS; }
      step = full ? '同步完成' : '分项核对';
      if (!full) message = (gotSchedule ? '课表已核对' : '课表未取得有效记录') + '，' +
        (gotExams ? '考表已核对' : '考表未取得有效记录') + '。未更新的记录已保留';
    } catch (error) {
      http202 = http202Outcome(error);
      if (error instanceof AppError && error.kind === 'captcha') {
        message = '学校要求安全验证，自动同步已暂停至下一周期，原记录未更改';
      } else if (error instanceof AppError && error.details?.authScope === 'webvpn') {
        message = '校园 WebVPN 未连接，请核实 WebVPN 访问权限或验证要求。原课表和考表已保留。';
      } else if (http202 === 'incomplete') {
        message = '教务系统暂未返回完整数据（HTTP 202），已保留原课表和考表，将在下一周期再试。';
      } else {
        if (transient(error) && step === '教务连接') retry(now);
        message = '自动同步未完成，已保留原课表和考表';
      }
    } finally {
      running = false;
      setBusy(false);
    }
  }

  // A network change can bring forward one transient retry. Keep the ordinary
  // scheduler in charge of session/idle checks, even with several windows open.
  function reconnect(account: string, now = Date.now()) {
    if (!owner || !active() || settings.schoolWeb || running || !awaitingNetwork ||
        account !== 'uestc-campus-v1-' + createHash('sha256').update(owner).digest('base64')) return;
    awaitingNetwork = false;
    next = Math.min(next, Math.max(now, attemptedAt + 30000));
  }

  function start() {
    restore();
    const tick = async () => {
      try {
        await check();
      } catch {
        /* A local configuration error must not stop the UI. */
      }
      if (!stopped) timer = setTimeout(tick, 60000);
    };
    timer = setTimeout(tick, 15000);
  }
  return {
    restore,
    configure,
    reconnect,
    info,
    check,
    start,
    stop() {
      stopped = true;
      clearTimeout(timer);
    },
  };
}
