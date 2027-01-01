import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { promisify } from 'node:util';
import { demoQuery } from '../src/ui/demo.js';
import { startUiServer, type UiServerDeps } from '../src/ui/server.js';
import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { it } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Script } from 'node:vm';
import { renderDashboardHtml, type StaticDashboardSnapshot } from '../src/ui/dashboard.js';

const nonce = 'dashboardTestNonce';

function course(courseId: string, dayOfWeek: number, startSection: number, endSection: number) {
  return {
    courseId,
    courseName: '课程 ' + courseId,
    teacher: '任课教师',
    room: '示例教室',
    weeks: [1, 2],
    weeksText: '1-2',
    slots: [{ dayOfWeek, startSection, endSection }],
  };
}

const courses = [
  course('A', 1, 1, 1),
  course('B', 3, 9, 11),
  course('C', 7, 9, 12),
  course('D', 2, 3, 4),
  course('E', 2, 4, 5),
  course('F', 2, 5, 6),
  course('G', 4, 3, 4),
  course('H', 4, 3, 4),
];

const snapshot: StaticDashboardSnapshot = {
  mode: 'static',
  brief: {
    generatedAt: 0,
    beijingDate: '2026-09-07',
    beijingTime: '08:00',
    dayOfWeek: 1,
    weekdayLabel: '星期一',
    principal: null,
    term: {
      academicYear: '2026-2027',
      semester: '第1学期',
      startDate: '2026-09-07',
      totalWeeks: 20,
      currentWeek: 1,
    },
    todayClasses: [],
    tomorrowClasses: [],
    upcomingExams: [],
    cacheStatus: { hasSchedule: true, scheduleCourseCount: courses.length, hasExams: false, examsCount: 0 },
    nextBus: { nowBeijing: '08:00', dayType: 'weekday', departures: [] },
    notices: [],
    alerts: [],
    degraded: [],
  },
  cache: { v: 1, schedule: { semesterId: 'example', syncedAt: 0, courses } },
  powerTrend: null,
  powerHistory: [],
};

it('keeps live and exported dashboard scripts self-contained and nonce protected', () => {
  for (const staticSnapshot of [snapshot, null]) {
    const html = renderDashboardHtml({ nonce, ...(staticSnapshot ? { staticSnapshot } : {}) });
    const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)];
    assert.ok(scripts.length > 0);
    for (const [, attributes, source] of scripts) {
      assert.equal(attributes?.trim(), 'nonce="' + nonce + '"');
      assert.doesNotThrow(() => new Script(source!));
    }
    // These are user-initiated navigations, never remote resources loaded with the dashboard.
    const sites = [...html.matchAll(/<a\b[^>]*\bhref="(https?:[^"]+)"[^>]*>/g)];
    assert.deepEqual(sites.map(([, href]) => href), [
      'https://www.uestc.edu.cn/',
      'https://www.jwc.uestc.edu.cn/',
      'https://xgb.uestc.edu.cn/',
      'https://eportal.uestc.edu.cn/new/index.html?browser=no',
      'https://ms.uestc.edu.cn/',
      'https://cxxl.uestc.edu.cn/System/Home/Default',
      'https://dyjbpx.uestc.edu.cn/dyuser/#/home/index',
    ]);
    assert.match(sites.at(-2)![0], /aria-label="大创（在新标签页打开）"/);
    assert.match(sites.at(-1)![0], /aria-label="成电党员培训系统（在新标签页打开）"/);
    let resources = html;
    for (const [anchor, href] of sites) {
      assert.match(anchor, /target="_blank"/);
      assert.match(anchor, /rel="noopener noreferrer"/);
      resources = resources.replace(anchor, anchor.replace(' href="' + href + '"', ''));
    }
    assert.doesNotMatch(resources, /\sstyle=|<link[^>]+rel="stylesheet"|\s(?:href|src)="https?:/);
    assert.equal(html.includes('http-equiv="Content-Security-Policy"'), Boolean(staticSnapshot));
  }
});

// Auto-detect a Chromium-based browser locally when UESTC_TEST_BROWSER is unset.
// Set UESTC_TEST_BROWSER=none (or 0/false) to explicitly skip browser tests.
function isExecutableFile(filePath: string): boolean {
  try {
    if (!fs.statSync(filePath).isFile()) return false;
    if (process.platform !== 'win32') {
      fs.accessSync(filePath, fs.constants.X_OK);
    }
    return true;
  } catch {
    return false;
  }
}

function probeHeadlessBrowser(executable: string): boolean {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'uestc-browser-probe-'));
  try {
    execFileSync(
      executable,
      [
        '--headless=new',
        '--disable-gpu',
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-background-networking',
        '--user-data-dir=' + profile,
        '--dump-dom',
        'about:blank',
      ],
      { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], timeout: 30000 }
    );
    return true;
  } catch {
    return false;
  } finally {
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

function detectTestBrowser(): string | undefined {
  const raw = process.env.UESTC_TEST_BROWSER?.trim();
  if (raw) {
    if (/^(?:0|false|none|off)$/i.test(raw)) return undefined;
    if (!isExecutableFile(raw) || !probeHeadlessBrowser(raw)) {
      throw new Error(`UESTC_TEST_BROWSER is not a usable headless browser executable: ${raw}`);
    }
    return raw;
  }
  const candidates: string[] = [];
  if (process.platform === 'darwin') {
    candidates.push(
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
      '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser'
    );
  } else if (process.platform === 'win32') {
    const roots = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA].filter(
      (v): v is string => Boolean(v)
    );
    for (const root of roots) {
      candidates.push(
        path.join(root, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
        path.join(root, 'Google', 'Chrome', 'Application', 'chrome.exe')
      );
    }
  } else {
    candidates.push(
      '/usr/bin/google-chrome',
      '/usr/bin/google-chrome-stable',
      '/usr/bin/chromium',
      '/usr/bin/chromium-browser',
      '/usr/bin/microsoft-edge'
    );
  }
  return candidates.find((p) => isExecutableFile(p) && probeHeadlessBrowser(p));
}

const browser = detectTestBrowser();
it('clears mobile credentials before MFA and checks local session health before refresh', { skip: !browser }, () => {
  assert.ok(!renderDashboardHtml({ nonce }).includes('id="phonePassword"'));
  const html = renderDashboardHtml({ nonce, android: true });
  const mock = `<script nonce="${nonce}">
    const delay = window.setTimeout;
    window.setTimeout = (fn, ms, ...args) => delay(fn, ms === 45000 ? 5 : ms, ...args);
    let submissions = 0;
    window.fetch = async (url, opts) => {
      let data = {};
      if (url === '/api/dashboard') data = { health:'signed-out', brief:${JSON.stringify(snapshot.brief)} };
      if (url === '/api/login/account') {
        const form = JSON.parse(opts.body);
        if (form.username !== 'example' || form.password !== 'fixture' || opts.headers['X-Uestc-Ui'] !== '1' ||
            opts.mode !== 'same-origin' || opts.redirect !== 'error' || opts.cache !== 'no-store')
          throw Error('invalid account request');
        if (++submissions === 1) return new Promise((_, reject) => {
          opts.signal.addEventListener('abort', () => reject(new Error('aborted')), {once:true});
        });
        data = {status:'challenge', id:'verification', methods:[{id:1, kind:'dynamic_code', name:'动态码'}]};
      }
      if (url === '/api/login/verify' && opts.headers['X-Uestc-Attempt'] === 'verification')
        data = {status:'authenticated'};
      if (url === '/api/session') data = {health:'expired'};
      return {ok:true, json:async()=>({ok:true,data})};
    };
  </script>`;
  const probe = `<script nonce="${nonce}">
    window.addEventListener('load', async () => {
      const field = id => document.getElementById(id);
      try {
        field('loginButton').click();
        if (field('phoneLogin').contains(document.activeElement)) throw Error('mobile login should not focus a field');
        if (field('phoneLogin').hidden || field('phonePassword').type !== 'password') throw Error('missing form');
        field('phoneAccount').value = 'example';
        field('phonePassword').value = 'fixture';
        field('phoneSubmit').click();
        await new Promise(resolve => setTimeout(resolve, 40));
        if (submissions !== 1 || field('phonePassword').value || field('retryLogin').hidden ||
            !field('loginStatus').textContent.includes('超时')) throw Error('login timeout');
        field('retryLogin').click();
        if (field('phoneLogin').hidden || field('phoneAccount').value) throw Error('retry form');
        field('phoneAccount').value = 'example';
        field('phonePassword').value = 'fixture';
        field('phoneSubmit').click();
        await new Promise(resolve => setTimeout(resolve, 40));
        if (field('phonePassword').value || field('phoneAccount').value ||
            !field('loginChallenge').querySelector('input')) throw Error('MFA transition');
        const code = field('loginChallenge').querySelector('input');
        code.value = '876543';
        field('loginChallenge').querySelectorAll('button')[1].click();
        await new Promise(resolve => setTimeout(resolve, 50));
        if (code.value || field('retryLogin').hidden || !field('loginStatus').textContent.includes('尚未取得有效登录'))
          throw Error('missing local session check');
        field('cancelLogin').click();
        if (field('loginDialog').open || field('loginChallenge').childElementCount) throw Error('cancel');
        document.body.textContent = 'mobile login passed';
      } catch (e) { document.body.textContent = e.message; }
    });
  </script>`;
  checkInBrowser(html.replace('</head>', mock + '</head>').replace('</body>', probe + '</body>'),
    'mobile login passed', ['--virtual-time-budget=2000']);
});

it('offers QR sign-in on expiry and retries failed QR requests', { skip: !browser }, () => {
  const html = renderDashboardHtml({ nonce });
  const mock = `<script nonce="${nonce}">
    let starts = 0;
    window.fetch = async (url, opts) => {
      if (url === '/api/dashboard') return {ok:true, json:async()=>({ok:true,data:{ health:'expired', brief:${JSON.stringify(snapshot.brief)} }})};
      if (url !== '/api/login/start' || opts.headers['X-Uestc-Ui'] !== '1') throw Error('unexpected request');
      if (++starts === 1) throw Error('offline');
      return {ok:true,json:async()=>({ok:true,data:{id:'test',modules:[[true,false],[false,true]]}})};
    };
  </script>`;
  const probe = `<script nonce="${nonce}">
    window.addEventListener('load', async () => {
      const el = id => document.getElementById(id);
      const next = () => new Promise(resolve => setTimeout(resolve, 30));
      try {
        if (el('loginBar').hidden || el('loginButton').textContent !== '重新登录') throw Error('missing banner');
        el('loginButton').click();
        await next();
        if (!el('loginDialog').open || el('retryLogin').hidden) throw Error('missing retry');
        el('retryLogin').click();
        await next();
        if (el('loginQr').hidden || el('loginQr').width !== 60) throw Error('missing QR');
        el('cancelLogin').click();
        await next();
        if (el('loginDialog').open || el('loginQr').width) throw Error('QR left visible');
        document.body.textContent = 'login passed';
      } catch (err) { document.body.textContent = err.message; }
    });
  </script>`;
  checkInBrowser(html.replace('</head>', mock + '</head>').replace('</body>', probe + '</body>'),
    'login passed', ['--virtual-time-budget=2000']);
});
it('greets the live account by name and clears it on refresh when unavailable', { skip: !browser }, () => {
  const html = renderDashboardHtml({ nonce });
  const mock = `<script nonce="${nonce}">
    let displayName = '林同学';
    window.fetch = async () => ({
      ok: true,
      json: async () => ({ ok: true, data: {
        brief: { ...${JSON.stringify(snapshot.brief)}, principal: 'demo-account', displayName }
      } })
    });
  </script>`;
  const probe = `<script nonce="${nonce}">
    window.addEventListener('load', async () => {
      const byId = id => document.getElementById(id);
      const title = byId('heroTitle');
      async function refresh(name) {
        displayName = name;
        byId('btnRefresh').click();
        while (byId('btnRefresh').disabled) await new Promise(resolve => setTimeout(resolve, 10));
      }
      try {
        if (title.textContent !== '早上好，林同学') throw Error('missing name');
        byId('nav-schedule').click();
        if (title.textContent !== '课表与考试') throw Error('wrong page title');
        const ink = document.querySelector('#nav-schedule .nav-ink');
        if (!ink || !ink.getBoundingClientRect().width) throw Error('missing active indicator');
        byId('nav-search').click();
        if (ink.parentElement !== byId('nav-search')) throw Error('stale indicator');
        if (document.querySelectorAll('#mainNav .nav-ink').length !== 1) throw Error('duplicate indicator');
        byId('nav-today').click();
        if (title.textContent !== '早上好，林同学') throw Error('lost name');
        await refresh('<b>示例</b>');
        if (title.children.length || title.textContent !== '早上好，<b>示例</b>') throw Error('expected plain text');
        await refresh(undefined);
        if (title.textContent !== '早上好，成电人') throw Error('stale name');
        document.body.textContent = 'greeting passed';
      } catch (err) { document.body.textContent = err.message; }
    });
  </script>`;
  checkInBrowser(html.replace('</head>', mock + '</head>').replace('</body>', probe + '</body>'), 'greeting passed', [
    '--virtual-time-budget=2000',
  ]);
});

it('fits all twelve periods on screen and fills each course interval including overlaps', { skip: !browser }, () => {
  const html = renderDashboardHtml({ nonce, staticSnapshot: snapshot });
  const probe = `<script nonce="${nonce}">
    const byId = id => document.getElementById(id);
    const rect = node => node.getBoundingClientRect();
    const aligned = (a, b) => Math.abs(a - b) < 1;
    function check() {
      const rows = Array.from(document.querySelectorAll('tbody .tt-period'), rect);
      const wrap = byId('ttContainer'), nav = byId('mainNav');
      const edge = getComputedStyle(nav).position === 'fixed' ? rect(nav).top : innerHeight;
      if (rows.length !== 12 || wrap.scrollHeight > wrap.clientHeight + 1 ||
          rows[0].top < rect(document.querySelector('.topbar')).bottom - 1 || rows[11].bottom > edge + 1)
        throw Error('twelve periods must fit without scrolling');
      const columns = Array.from(document.querySelectorAll('thead th'), rect);
      const cells = Array.from(document.querySelectorAll('.tt-block'));
      const expected = window.__UESTC_STATIC__.cache.schedule.courses;
      if (cells.length !== expected.length) throw Error('missing courses');
      for (const course of expected) {
        const { dayOfWeek, startSection, endSection } = course.slots[0];
        const button = cells.find(cell => cell.querySelector('.tt-name').textContent === course.courseName);
        const box = rect(button);
        const column = columns[dayOfWeek];
        if (!aligned(box.top, rows[startSection - 1].top) || !aligned(box.bottom, rows[endSection - 1].bottom))
          throw Error('incorrect period for ' + course.courseName);
        if (box.left < column.left - 1 || box.right > column.right + 1 || box.width === 0)
          throw Error('incorrect day for ' + course.courseName);
        for (const other of cells) {
          if (other === button) continue;
          const b = rect(other);
          if (Math.min(b.right, box.right) > Math.max(b.left, box.left) &&
              Math.min(b.bottom, box.bottom) > Math.max(b.top, box.top))
            throw Error('obscured course ' + course.courseName);
        }
      }
    }
    try {
      byId('nav-schedule').click();
      check();
      window.__UESTC_STATIC__.cache.schedule.courses[0].slots.push({dayOfWeek: 1.5, startSection: 2, endSection: 3});
      byId('btnNextWeek').click();
      check();
      byId('btnThisWeek').click();
      check();
      const exports = document.querySelectorAll('[data-export]');
      if (!byId('btnReadInbox').disabled) throw Error('offline inbox write');
      if (!byId('btnSync').disabled || exports.length !== 3 || [...exports].some(button => !button.disabled))
        throw Error('offline controls');
      if (byId('busNowMeta').textContent !== '截至 08:00') throw Error('snapshot time changed');
      document.body.textContent = 'layout passed';
    } catch (err) {
      document.body.textContent = err.message;
    }
  </script>`;
  const screen = html.replace('</body>', probe + '</body>');
  for (const size of ['1366,768', '390,844']) {
    checkInBrowser(screen, 'layout passed', ['--window-size=' + size, '--force-device-scale-factor=1']);
  }
});

it('filters semester exams at the Beijing end minute without narrowing exports', { skip: !browser }, () => {
  const html = renderDashboardHtml({ nonce });
  const mock = `<script nonce="${nonce}">
    let now = Date.parse('2026-12-31T11:59:40+08:00'), tick, requests = 0;
    Date.now = () => now;
    window.setTimeout = (fn, ms) => { tick = () => { now += ms; fn(); }; return 1; };
    const brief = ${JSON.stringify(snapshot.brief)};
    const exam = (courseName, date, timeRange) => ({ courseName, date, timeRange, status: '正常' });
    const exams = [
      exam('A', '2026/12/9', '10:00-12:00'),
      exam('B', '2026-12-31', '第17周 星期四 10：00–12：00'),
      exam('C', '2026-12-31', '待定'),
      exam('D', '2027-1-1', '8:00 至 9:30'),
    ];
    brief.upcomingExams = [{ ...exams[1], daysLeft: 0 }];
    window.fetch = async () => {
      requests++;
      return { ok: true, json: async () => ({ ok: true, data: { brief, exams } }) };
    };
  </script>`;
  const probe = `<script nonce="${nonce}">
    window.addEventListener('load', () => {
      const byId = id => document.getElementById(id);
      const [all, finished, pending] = byId('examFilter').querySelectorAll('input');
      function check(courses, count) {
        const rows = [...byId('allExamsList').querySelectorAll('.exam')];
        if (rows.map(row => row.querySelector('.row-title').textContent).join('') !== courses)
          throw Error('wrong list for ' + courses);
        const counts = [...byId('examFilter').querySelectorAll('span')].map(n => n.textContent).join(',');
        if (counts !== [4, count, 4 - count].join(',')) throw Error('wrong counts ' + counts);
        for (const row of rows) {
          const done = 'ABCD'.indexOf(row.querySelector('.row-title').textContent) < count;
          if (row.querySelector('.tag').textContent !== (done ? '已考完' : '未考完')) throw Error('wrong badge');
        }
      }
      try {
        byId('nav-schedule').click();
        check('ABCD', 1);
        finished.click();
        check('A', 1);
        tick();
        check('AB', 2);
        pending.click();
        check('CD', 2);
        document.querySelector('#termExams [data-export]').click();
        if (!byId('exportScope').textContent.includes('4 场')) throw Error('filtered export');
        byId('exportDialog').close();
        now = Date.parse('2027-01-01T00:00:00+08:00');
        document.dispatchEvent(new Event('visibilitychange'));
        check('D', 3);
        now = Date.parse('2027-01-01T09:30:00+08:00');
        document.dispatchEvent(new Event('visibilitychange'));
        check('', 4);
        if (!byId('allExamsList').textContent.includes('全部结束')) throw Error('no empty state');
        all.click();
        check('ABCD', 4);
        if (requests !== 1 || !byId('todayExamsList').textContent.includes('今天')) throw Error('side effect');
        document.body.textContent = 'semester passed';
      } catch (err) { document.body.textContent = err.message; }
    });
  </script>`;
  checkInBrowser(html.replace('</head>', mock + '</head>').replace('</body>', probe + '</body>'), 'semester passed');
});

it('switches semester exams in place across months, dates and filters', { skip: !browser }, () => {
  const html = renderDashboardHtml({ nonce });
  const mock = `<script nonce="${nonce}">
    let now = Date.parse('2027-12-31T09:59:00+08:00'), requests = 0;
    Date.now = () => now;
    const exam = (courseName, date, timeRange) => ({ courseName, date, timeRange, address: 'A101', seat: '7' });
    const exams = [
      exam('Leap', '2028/2/29', '待定'),
      exam('Late', '2027-12-31', '第17周 星期五 14:00-16:00'),
      exam('Early', '2027.12.31', '8：00 至 10：00'),
      exam('New year', '2028-1-1', '09:00-11:00'),
      exam('TBD', '2028-02-30', ''),
    ];
    window.fetch = async () => {
      requests++;
      return { ok: true, json: async () => ({ ok: true, data: { brief: ${JSON.stringify(snapshot.brief)}, exams } }) };
    };
  </script>`;
  const probe = `<script nonce="${nonce}">
    window.addEventListener('load', () => {
      const byId = id => document.getElementById(id);
      const toggle = byId('btnExamView'), box = byId('allExamsList');
      const day = date => box.querySelector('[data-date="' + date + '"]');
      const filter = mode => byId('examFilter').querySelector('[value="' + mode + '"]').click();
      try {
        byId('nav-schedule').click();
        if (box.querySelector('table') || !toggle.textContent.includes('切换为日历显示')) throw Error('initial mode');
        toggle.click();
        const prev = byId('btnPrevExamMonth'), next = byId('btnNextExamMonth'), nav = byId('examMonthNav');
        const thisMonth = byId('btnThisExamMonth');
        const checkMonth = (label, dates, count) => {
          if (nav.hidden || box.querySelectorAll('.exam-calendar').length !== 1 ||
              box.querySelectorAll('.exam-calendar time').length !== dates ||
              byId('examMonthLabel').textContent !== label || byId('examMonthCount').textContent !== count + ' 场考试')
            throw Error('wrong month: ' + label);
        };
        checkMonth('2027 年 12 月', 31, 2);
        if (!prev.disabled || next.disabled || !thisMonth.disabled || !toggle.textContent.includes('切换为列表显示'))
          throw Error('first month');
        next.click();
        checkMonth('2028 年 1 月', 31, 1);
        if (prev.disabled || next.disabled || day('2028-01-01').cellIndex !== 5 || day('2027-12-31'))
          throw Error('year boundary');
        toggle.click();
        if (!nav.hidden || box.querySelectorAll('.exam').length !== 5) throw Error('back to list');
        toggle.click();
        checkMonth('2028 年 1 月', 31, 1);
        next.click();
        checkMonth('2028 年 2 月', 29, 1);
        if (!next.disabled || prev.disabled || day('2028-02-29').cellIndex !== 1) throw Error('last month');
        if (thisMonth.disabled || thisMonth.textContent !== '本月') throw Error('missing current month jump');
        thisMonth.click();
        checkMonth('2027 年 12 月', 31, 2);
        if (!thisMonth.disabled || document.activeElement !== next) throw Error('current month focus');
        const today = day('2027-12-31');
        const labels = [...today.querySelectorAll('.exam-event strong')].map(n => n.textContent);
        if (labels.join() !== 'Early,Late' || today.getAttribute('aria-current') !== 'date') throw Error('same day');
        if (!today.textContent.includes('A101 · 座位 7') || !today.textContent.includes('08:00–10:00'))
          throw Error('missing exam details');
        if (day('2028-02-30') || !box.lastElementChild.textContent.includes('TBD')) throw Error('undated exam');
        next.click();
        filter('finished');
        if (!nav.hidden || !box.textContent.includes('暂无已考完')) throw Error('empty calendar');
        now += 60000;
        document.dispatchEvent(new Event('visibilitychange'));
        checkMonth('2027 年 12 月', 31, 1);
        if (!prev.disabled || !next.disabled || !day('2027-12-31').querySelector('.exam-done'))
          throw Error('end time or filter');
        document.querySelector('#termExams [data-export]').click();
        if (!byId('exportScope').textContent.includes('5 场')) throw Error('export scope');
        byId('exportDialog').close();
        filter('pending');
        if (day('2027-12-31').textContent.includes('Early')) throw Error('stale event');
        now = Date.parse('2028-01-01T00:00:00+08:00');
        document.dispatchEvent(new Event('visibilitychange'));
        if (day('2027-12-31') || day('2028-01-01').getAttribute('aria-current') !== 'date') throw Error('new day');
        filter('finished');
        checkMonth('2027 年 12 月', 31, 2);
        thisMonth.click();
        checkMonth('2028 年 1 月', 31, 0);
        if (!thisMonth.disabled || prev.disabled || !next.disabled || !day('2028-01-01') ||
            !byId('examFilter').querySelector('[value="finished"]').checked || box.querySelector('.exam-event'))
          throw Error('empty current month or lost filter');
        prev.click();
        checkMonth('2027 年 12 月', 31, 2);
        filter('pending');
        toggle.click();
        if (box.querySelector('table') || box.querySelectorAll('.exam').length !== 3 || requests !== 1)
          throw Error('list filter or refetch');
        document.body.textContent = 'calendar passed';
      } catch (err) { document.body.textContent = err.message; }
    });
  </script>`;
  checkInBrowser(html.replace('</head>', mock + '</head>').replace('</body>', probe + '</body>'), 'calendar passed');
});

it('filters semester exams using the snapshot clock when offline', { skip: !browser }, () => {
  const exam = {
    courseName: 'A', examType: 1, examTypeName: '期末考试', date: '2026-09-07',
    timeRange: '08:00-10:00', address: '', seat: '', status: '正常',
  };
  const exams = {
    semesterId: 'example', examType: '1', syncedAt: 0,
    exams: [exam, { ...exam, date: '2026-11-10' }, { ...exam, date: '待定' }],
  };
  const staticSnapshot = { ...snapshot, cache: { ...snapshot.cache, exams } };
  const html = renderDashboardHtml({ nonce, staticSnapshot });
  const probe = `<script nonce="${nonce}">
    window.addEventListener('load', () => {
      document.querySelector('#examFilter [value="finished"]').click();
      const empty = document.getElementById('allExamsList').textContent.includes('暂无已考完');
      document.querySelector('#examFilter [value="pending"]').click();
      const rows = document.querySelectorAll('#allExamsList .exam').length;
      document.getElementById('nav-schedule').click();
      document.getElementById('btnExamView').click();
      const next = document.getElementById('btnNextExamMonth'), prev = document.getElementById('btnPrevExamMonth');
      next.click();
      const november = document.querySelector('.exam-calendar [data-date="2026-11-10"]');
      const moved = november && next.disabled && prev.offsetHeight >= 44 && document.activeElement === prev;
      const thisMonth = document.getElementById('btnThisExamMonth');
      thisMonth.click();
      if (!thisMonth.disabled || thisMonth.offsetHeight < 44) throw Error('snapshot current month');
      const current = document.querySelector('.exam-calendar [aria-current="date"]');
      const jump = current?.querySelector('.exam-jump');
      jump?.click();
      if (empty && rows === 3 && moved && current?.dataset.date === '2026-09-07' && !current.querySelector('.exam-done')
          && jump.offsetHeight >= 44 && document.activeElement.id === jump.getAttribute('aria-controls')
          && document.activeElement.textContent.includes('08:00-10:00'))
        document.body.textContent = 'snapshot passed';
    });
  </script>`;
  checkInBrowser(html.replace('</head>', '<script nonce="' + nonce + '">Date.now = () => 1893456000000</script></head>')
    .replace('</body>', probe + '</body>'), 'snapshot passed', ['--window-size=390,844']);
});

it('updates both shuttle panels at minute boundaries without refetching the dashboard', { skip: !browser }, () => {
  const html = renderDashboardHtml({ nonce });
  const mock = `<script nonce="${nonce}">
    let now = Date.parse('2026-09-11T13:28:45+08:00'), requests = 0;
    const timers = new Map();
    Date.now = () => now;
    window.setTimeout = (fn, ms) => { timers.set(fn, ms); return fn; };
    window.clearTimeout = id => timers.delete(id);
    const brief = ${JSON.stringify(snapshot.brief)};
    brief.beijingDate = '2026-09-11';
    brief.nextBus.departures = [{ direction: 'qsh-sh' }, { direction: 'sh-qsh' }];
    window.fetch = async () => {
      requests++;
      return { ok: true, json: async () => ({ ok: true, data: { brief } }) };
    };
  </script>`;
  const probe = `<script nonce="${nonce}">
    window.addEventListener('load', () => {
      const byId = id => document.getElementById(id);
      function check(time, outbound, inbound) {
        for (const id of ['busNowMeta', 'routeClock']) {
          if (!byId(id).textContent.includes(time)) throw Error(id + ' clock mismatch at ' + time);
        }
        for (const id of ['todayBusList', 'fullBusList']) {
          const routes = byId(id).querySelectorAll('.route');
          if (!routes[0].textContent.includes(outbound) || !routes[1].textContent.includes(inbound))
            throw Error(id + ' departures mismatch at ' + time);
        }
        if (requests !== 1 || timers.size !== 1) throw Error('unexpected requests or timers');
      }
      function tick(delay) {
        const [[fn, ms]] = timers;
        if (ms !== delay) throw Error('timer not aligned to the minute');
        timers.delete(fn);
        now += ms;
        fn();
      }
      try {
        check('13:28', '2 分钟后', '2 分钟后');
        const board = byId('fullBusList'), toggle = byId('showShuttleTable');
        const highlighted = () => [...byId('shuttleTimes').querySelectorAll('.next')].map(n => n.textContent).join();
        if (board.querySelector('.later').textContent.includes('13:30')) throw Error('duplicate next time');
        toggle.click();
        if (byId('shuttleTable').hidden || highlighted() !== '下一班 13:30,下一班 13:30') throw Error('weekday schedule');
        const weekend = byId('shuttleDays').querySelector('[data-kind=weekend]');
        weekend.click();
        if (highlighted() || !byId('shuttleTimes').textContent.includes('09:30')) throw Error('weekend preview');
        tick(15000);
        if (weekend.getAttribute('aria-pressed') !== 'true') throw Error('lost preview');
        byId('shuttleDays').querySelector('[data-kind=weekday]').click();
        check('13:29', '1 分钟后', '1 分钟后');
        tick(60000);
        check('13:30', '16:40', '15:30');
        if (highlighted() !== '下一班 16:40,下一班 15:30') throw Error('stale highlights');
        if (byId('fullBusList').querySelector('.later').textContent.includes('13:30')) throw Error('stale departure');
        let hidden = true;
        Object.defineProperty(document, 'hidden', { get: () => hidden });
        document.dispatchEvent(new Event('visibilitychange'));
        if (timers.size) throw Error('hidden tab kept its timer');
        now = Date.parse('2026-09-11T23:59:30+08:00');
        hidden = false;
        document.dispatchEvent(new Event('visibilitychange'));
        check('23:59', '明日首班 08:00', '明日首班 08:00');
        if (!byId('dayChanged').hidden) throw Error('premature day warning');
        if (!byId('view-schedule').querySelector('[data-export]').disabled) throw Error('empty export');
        tick(30000);
        if (byId('dayChanged').hidden) throw Error('missing day warning');
        check('00:00', '08:00', '08:00');
        if (weekend.getAttribute('aria-pressed') !== 'true' || highlighted() !== '下一班 08:00,下一班 08:00')
          throw Error('stale day selection');
        toggle.click();
        if (!byId('shuttleTable').hidden || toggle.getAttribute('aria-expanded') !== 'false') throw Error('fold');
        if (!byId('busDay').textContent.includes('周末')) throw Error('wrong day type');
        document.body.textContent = 'shuttle passed';
      } catch (err) { document.body.textContent = err.message; }
    });
  </script>`;
  checkInBrowser(html.replace('</head>', mock + '</head>').replace('</body>', probe + '</body>'), 'shuttle passed');
});

it('opens the selected inbox message and marks only that ID after portal confirmation', { skip: !browser }, () => {
  const html = renderDashboardHtml({ nonce });
  const mock = `<script nonce="${nonce}">
    const brief = ${JSON.stringify(snapshot.brief)};
    const message = (id, hasRead) => ({
      id, title: '预览' + id, sourceName: '示例来源', time: '09:30', hasRead,
      detail: {title: '标题' + id, parts: [{text:'正文' + id}, {text:'<img>', href:'javascript:void(0)'}]},
    });
    const a = message('11', true), b = message('12', false), older = message('13', false);
    b.detail.originalUrl = 'https://www.uestc.edu.cn/';
    older.detail.originalUrl = 'https://outside.example/';
    brief.inbox = {messages:[a,b], unreadPreview:[b,older], unreadMessages:2, messageTotal:30, unreadEmails:1, todoCount:3};
    const calls = [];
    let finish;
    window.fetch = async (url, options) => {
      const ok = data => ({ok:true, json:async () => ({ok:true,data})});
      if (url === '/api/dashboard') return ok({brief});
      calls.push(url);
      if (options.method !== 'POST' || options.headers['X-Uestc-Ui'] !== '1') throw Error('wrong method');
      if (url.endsWith('=12')) return new Promise(resolve => { finish = () => resolve(ok({marked:true})); });
      throw Error('offline');
    };
  </script>`;
  const probe = `<script nonce="${nonce}">
    window.addEventListener('load', async () => {
      const find = s => document.querySelector(s);
      const rows = () => document.querySelectorAll('#inboxMessagesList button.inbox-message');
      const tick = () => new Promise(resolve => setTimeout(resolve, 10));
      const count = () => find('#kpiStrip [data-go=inbox] .kpi-val').textContent;
      const close = () => find('#closeNotice').click();
      try {
        while (find('#btnRefresh').disabled) await tick();
        find('#nav-inbox').click();
        find('.feed-channels [aria-controls=campusInbox]').click();
        rows()[0].click();
        if (!find('#noticeDialog').open || !find('#noticeBody').textContent.includes('正文11') ||
            !find('#messageOriginal').hidden || calls.length) throw Error('already read');
        close();
        find('[data-filter=unread]').click();
        rows()[0].click();
        if (!find('#noticeDate').textContent.includes('示例来源 · 09:30') || find('#noticeTitle').textContent !== '标题12' ||
            find('#messageOriginal').hidden || find('#messageOriginal').hostname !== 'www.uestc.edu.cn' ||
            find('#noticeBody a, #noticeBody img') || count() !== '2条') throw Error('wrong detail');
        close();
        rows()[0].click();
        if (calls.length !== 1) throw Error('duplicate mark');
        close();
        rows()[1].click();
        await tick();
        finish();
        await tick();
        if (find('#noticeTitle').textContent !== '标题13' || !find('#noticeBody').textContent.includes('正文13') ||
            !find('#messageOriginal').hidden || !find('#messageStatus').textContent.includes('未确认'))
          throw Error('lost body or stale result');
        close();
        if (rows().length !== 1 || window.__uestcState.brief.inbox.unreadMessages !== 1 ||
            count() !== '1条' || document.activeElement !== rows()[0] ||
            calls.join() !== '/api/inbox/read?id=12,/api/inbox/read?id=13') throw Error('incorrect read state');
        find('[data-filter=all]').click();
        if (!rows()[1].textContent.includes('已读')) throw Error('incorrect badge');
        document.body.textContent = 'messages passed';
      } catch (err) { document.body.textContent = err.message; }
    });
  </script>`;
  checkInBrowser(html.replace('</head>', mock + '</head>').replace('</body>', probe + '</body>'), 'messages passed', [
    // Assert the confirmed count, not an intermediate frame of the 500 ms KPI animation.
    '--force-prefers-reduced-motion',
    '--virtual-time-budget=2000',
  ]);
});

it('marks all inbox broadcasts after portal success, leaving mail, tasks and notices unchanged', { skip: !browser }, () => {
  const html = renderDashboardHtml({ nonce });
  const mock = `<script nonce="${nonce}">
    const brief = ${JSON.stringify(snapshot.brief)};
    brief.notices = [{id: '9', title: '校内公告'}];
    brief.inbox = {
      unreadEmails: 3, todoCount: 2, messageTotal: 40, unreadMessages: 12,
      messages: [{title: '最近消息', hasRead: false}, {title: '已读消息', hasRead: true}],
      unreadPreview: [{title: '最近消息', hasRead: false}, {title: '较早消息', hasRead: false}]
    };
    let writes = 0, finish;
    window.fetch = async (url, options) => {
      if (url === '/api/dashboard') return {ok: true, json: async () => ({ok: true, data: {brief}})};
      if (url !== '/api/inbox/read-all' || options.method !== 'POST' || options.headers['X-Uestc-Ui'] !== '1')
        throw Error('wrong request');
      writes++;
      if (writes === 1) return {ok: false, json: async () => ({ok: false, error: {message: '标记失败'}})};
      return new Promise(resolve => { finish = () => resolve({
        ok: true, json: async () => ({ok: true, data: {marked: true}})
      }); });
    };
  </script>`;
  const probe = `<script nonce="${nonce}">
    window.addEventListener('load', async () => {
      const find = selector => document.querySelector(selector);
      const tick = () => new Promise(resolve => setTimeout(resolve, 10));
      const button = find('#btnReadInbox');
      const box = find('#inboxMessagesList');
      const count = () => find('#kpiStrip [data-go=inbox] .kpi-val').textContent;
      try {
        while (find('#btnRefresh').disabled) await tick();
        find('#nav-inbox').click();
        find('.feed-channels [aria-controls=campusInbox]').click();
        find('[data-filter=unread]').click();
        if (writes || button.disabled || !box.textContent.includes('较早消息') || count() !== '12条')
          throw Error('missing older unread messages');
        button.click();
        await tick();
        if (button.disabled || !box.querySelector('.tag-accent') || count() !== '12条' ||
            !find('#toast').textContent.includes('标记失败')) throw Error('failed call lost unread state');
        button.click();
        button.click();
        if (writes !== 2 || !button.disabled || count() !== '12条') throw Error('duplicate or early update');
        finish();
        await tick();
        if (!button.disabled || count() !== '0条' || !box.textContent.includes('没有未读群发消息'))
          throw Error('wrong unread filter');
        find('[data-filter=all]').click();
        if (box.querySelector('.tag-accent') || box.querySelectorAll('.row').length !== 2 ||
            !find('#inboxSummaryMeta').textContent.includes('未读邮件 3 · 待办 2 · 群发 40') ||
            !find('#inboxNoticesList .notice-dot')) throw Error('unrelated state changed');
        document.body.textContent = 'inbox passed';
      } catch (err) { document.body.textContent = err.message; }
    });
  </script>`;
  checkInBrowser(html.replace('</head>', mock + '</head>').replace('</body>', probe + '</body>'), 'inbox passed', [
    // The unread state is committed immediately. Don't sample the 500 ms KPI tween mid-frame.
    '--force-prefers-reduced-motion=reduce',
    '--virtual-time-budget=2000',
  ]);
});

it('marks all loaded notices read in both panels without changing inbox messages', { skip: !browser }, () => {
  const html = renderDashboardHtml({ nonce });
  const mock = `<script nonce="${nonce}">
    const brief = ${JSON.stringify(snapshot.brief)};
    brief.principal = 'demo-account';
    brief.notices = Array.from({length: 6}, (_, i) => ({
      id: i ? String(i) : '', title: '示例通知' + i, publishTime: '2026-09-07', isTop: !i
    }));
    brief.inbox = {messages: [{title: '群发消息', hasRead: false}], unreadMessages: 1};
    let requests = 0;
    window.fetch = async url => {
      if (url !== '/api/dashboard') throw Error('unexpected request');
      requests++;
      return {ok: true, json: async () => ({ok: true, data: {brief}})};
    };
  </script>`;
  const probe = `<script nonce="${nonce}">
    const find = selector => document.querySelector(selector);
    const today = find('#view-today [data-read-notices]');
    const all = find('#allNotices [data-read-notices]');
    function check(count, total) {
      if (document.querySelectorAll('#todayNoticesList .notice-dot').length !== count ||
          document.querySelectorAll('#inboxNoticesList .notice-dot').length !== Math.min(5, total) ||
          today.disabled !== !total || all.disabled !== !total) throw Error('incorrect read state ' + total);
    }
    async function loaded() {
      while (find('#btnRefresh').disabled) await new Promise(resolve => setTimeout(resolve, 10));
    }
    window.addEventListener('load', async () => {
      try {
        await loaded();
        check(5, 6);
        today.click();
        check(0, 0);
        if (requests !== 1 || !find('#inboxMessagesList').textContent.includes('未读'))
          throw Error('unexpected side effect');
        const saved = localStorage.getItem('uestc-ui-read-notices-v1');
        if (JSON.parse(saved).length !== 6 || /demo-account|示例通知/.test(saved)) throw Error('stored notice data');
        brief.notices.unshift({id:'new', title:'新增通知'});
        find('#btnRefresh').click();
        await loaded();
        check(1, 1);
        find('#nav-inbox').click();
        find('.feed-channels [aria-controls=allNotices]').click();
        all.click();
        check(0, 0);
        brief.principal = null;
        find('#btnRefresh').click();
        await loaded();
        check(5, 7);
        all.click();
        check(0, 0);
        if (localStorage.getItem('uestc-ui-read-notices-v1').includes('session:'))
          throw Error('stored anonymous notices');
        if (!find('#toast').textContent.includes('仅本页')) throw Error('missing page-only notice');
        brief.principal = 'second-account';
        find('#btnRefresh').click();
        await loaded();
        check(5, 7);
        Storage.prototype.setItem = () => { throw Error('blocked'); };
        all.click();
        check(0, 0);
        if (!find('#toast').textContent.includes('仅本页')) throw Error('storage fallback');
        brief.notices = [];
        find('#btnRefresh').click();
        await loaded();
        check(0, 0);
        document.body.textContent = 'notices passed';
      } catch (err) { document.body.textContent = err.message; }
    });
  </script>`;
  checkInBrowser(html.replace('</head>', mock + '</head>').replace('</body>', probe + '</body>'), 'notices passed', [
    '--virtual-time-budget=2000',
  ]);
});

it('filters academic notices across both panels and marks only the selected source read', { skip: !browser }, () => {
  const html = renderDashboardHtml({ nonce });
  const mock = `<script nonce="${nonce}">
    const brief = ${JSON.stringify(snapshot.brief)};
    brief.principal = 'demo';
    brief.notices = [
      {id:'12', title:'校内公告'},
      {id:'jwc:1128:12', title:'教学安排', source:'教师事务公告'},
      {id:'jwc:1126:12', title:'课程安排', source:'学生事务公告', originalUrl:'https://www.jwc.uestc.edu.cn/info/1126/12.htm'},
      {id:'jwc:1127:13', title:'学生通知', source:'学生事务公告'}
    ];
    window.fetch = async url => {
      const ok = data => ({ok:true, json:async () => ({ok:true, data})});
      if (url === '/api/dashboard') return ok({brief});
      if (url !== '/api/notice/detail?id=jwc%3A1126%3A12') throw Error('wrong article');
      return ok({id:'jwc:1126:12', parts:[{text:'课程正文'}]});
    };
  </script>`;
  const probe = `<script nonce="${nonce}">
    window.addEventListener('load', async () => {
      const find = selector => document.querySelector(selector);
      const tick = () => new Promise(resolve => setTimeout(resolve, 10));
      const unread = () => document.querySelectorAll('#inboxNoticesList .notice-dot').length;
      try {
        while (find('#btnRefresh').disabled) await tick();
        find('#view-today [data-notice-source="学生事务公告"]').click();
        if (unread() !== 2 || !find('#allNotices [data-notice-source="学生事务公告"][aria-pressed="true"]'))
          throw Error('source selection');
        find('#todayNoticesList button.notice').click();
        await tick();
        if (unread() !== 1 || find('#messageOriginal').hidden || find('#messageOriginal').href !== brief.notices[2].originalUrl ||
            !find('#noticeDate').textContent.includes('教务处 · 学生事务公告') || find('#noticeBody').textContent !== '课程正文')
          throw Error('academic notice detail');
        find('#closeNotice').click();
        find('#view-today [data-read-notices]').click();
        if (unread() !== 0) throw Error('source bulk read');
        find('#allNotices [data-notice-source=""]').click();
        if (unread() !== 2 || !find('#todayNoticesList .notice:first-child .notice-dot') ||
            !find('#todayNoticesList .notice:nth-child(2) .notice-dot')) throw Error('unrelated items marked');
        document.body.textContent = 'academic notices passed';
      } catch (err) { document.body.textContent = err.message; }
    });
  </script>`;
  checkInBrowser(html.replace('</head>', mock + '</head>').replace('</body>', probe + '</body>'), 'academic notices passed', [
    '--virtual-time-budget=2000', '--window-size=390,844',
  ]);
});

it('opens the selected notice, retries failed loads and ignores late responses', { skip: !browser }, () => {
  const html = renderDashboardHtml({ nonce });
  const mock = `<script nonce="${nonce}">
    const brief = ${JSON.stringify(snapshot.brief)};
    brief.notices = ['31', '32', '33'].map(id => ({id, title: '通知' + id, publishTime: '2026-11-01'}));
    const calls = [];
    let slow;
    window.fetch = async (url, options) => {
      const ok = data => ({ok: true, json: async () => ({ok: true, data})});
      if (url === '/api/dashboard') return ok({brief});
      calls.push(url);
      const id = url.split('=')[1];
      const detail = ok({id, title: '标题' + id, parts: [
        {text:'正文' + id}, {text:'校内链接', href:'https://www.uestc.edu.cn/'},
        {text:'<img>', href:'javascript:void(0)'}
      ]});
      if (id === '31') return new Promise(resolve => {
        slow = {finish: () => resolve(detail), signal: options.signal};
      });
      if (id === '32' && calls.length === 2) throw Error('请求超时');
      return detail;
    };
  </script>`;
  const probe = `<script nonce="${nonce}">
    window.addEventListener('load', async () => {
      const find = selector => document.querySelector(selector);
      const tick = () => new Promise(resolve => setTimeout(resolve, 10));
      const dialog = find('#noticeDialog');
      const retry = find('#retryNotice');
      const close = find('#closeNotice');
      try {
        while (find('#btnRefresh').disabled) await tick();
        const rows = document.querySelectorAll('#todayNoticesList button.notice');
        if (rows.length !== 3 || calls.length) throw Error('list should not prefetch');
        rows[0].click();
        if (!dialog.open || !slow) throw Error('missing dialog');
        close.click();
        if (!slow.signal.aborted) throw Error('request not cancelled');
        rows[1].focus();
        rows[1].click();
        await tick();
        if (retry.hidden || !rows[1].querySelector('.notice-dot')) throw Error('failed load marked as read');
        retry.click();
        await tick();
        slow.finish();
        await tick();
        if (find('#noticeTitle').textContent !== '标题32' || !find('#noticeBody').textContent.includes('正文32'))
          throw Error('wrong notice');
        if (document.querySelectorAll('#noticeBody a').length !== 1 || find('#noticeBody img'))
          throw Error('unsafe content');
        close.click();
        if (document.activeElement !== rows[1]) throw Error('lost focus');
        if (rows[1].querySelector('.notice-dot') || !rows[0].querySelector('.notice-dot'))
          throw Error('incorrect read state');
        find('#nav-inbox').click();
        find('.feed-channels [aria-controls=allNotices]').click();
        const all = document.querySelectorAll('#inboxNoticesList button.notice');
        if (all[1].querySelector('.notice-dot')) throw Error('stale read state');
        all[2].click();
        await tick();
        if (!dialog.open || find('#noticeTitle').textContent !== '标题33' ||
            calls.join() !== ['31','32','32','33'].map(id => '/api/notice/detail?id=' + id).join())
          throw Error('wrong request');
        document.body.textContent = 'details passed';
      } catch (err) { document.body.textContent = err.message; }
    });
  </script>`;
  checkInBrowser(html.replace('</head>', mock + '</head>').replace('</body>', probe + '</body>'), 'details passed', [
    '--virtual-time-budget=2000',
  ]);
});

it('switches the header emblem and tab icon together in an offline snapshot', { skip: !browser }, () => {
  const html = renderDashboardHtml({ nonce, staticSnapshot: snapshot });
  const probe = `<script nonce="${nonce}">
    window.addEventListener('load', () => {
      try {
        const byId = id => document.getElementById(id);
        const initial = document.documentElement.dataset.theme;
        for (const theme of [initial, initial === 'dark' ? 'light' : 'dark', initial]) {
          if (document.documentElement.dataset.theme !== theme) byId('btnTheme').click();
          const emblem = byId('emblem-' + theme);
          const other = byId('emblem-' + (theme === 'dark' ? 'light' : 'dark'));
          if (!emblem.naturalWidth || !emblem.offsetWidth || other.offsetWidth || emblem.src === other.src)
            throw Error('incorrect emblem for ' + theme);
          if (byId('campusIcon').href !== emblem.src) throw Error('incorrect tab icon for ' + theme);
        }
        document.body.textContent = 'emblems passed';
      } catch (err) { document.body.textContent = err.message; }
    });
  </script>`;
  checkInBrowser(html.replace('</body>', probe + '</body>'), 'emblems passed');
});

it('exports schedules and exams only after confirming the selected format', { skip: !browser }, () => {
  const html = renderDashboardHtml({ nonce });
  const mock = `<script nonce="${nonce}">
    const downloads = [];
    const requests = [];
    const data = { brief: ${JSON.stringify(snapshot.brief)}, courses: ${JSON.stringify(courses)}, exams: [{courseName:'测试'}] };
    HTMLAnchorElement.prototype.click = function () { downloads.push(this.download); };
    window.fetch = async url => {
      if (url === '/api/dashboard') return { ok: true, json: async () => ({ ok: true, data }) };
      requests.push(url);
      const type = url.includes('/csv/') ? 'text/csv; charset=utf-8' : url.includes('/xlsx/')
        ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : 'text/calendar';
      return { ok: true, headers: new Headers({ 'Content-Type': type }), blob: async () => new Blob(['test']) };
    };
  </script>`;
  const probe = `<script nonce="${nonce}">
    window.addEventListener('load', async () => {
      const byId = id => document.getElementById(id);
      const dialog = byId('exportDialog');
      try {
        const buttons = document.querySelectorAll('[data-export]');
        if (buttons.length !== 3) throw Error('missing export button');
        for (const button of buttons) {
          const kind = button.dataset.export;
          byId(button.closest('#view-today') ? 'nav-today' : 'nav-schedule').click();
          button.click();
          if (!dialog.open || !dialog.querySelector('input[value=xlsx]').checked) throw Error('default format');
          byId('cancelExport').click();
          if (dialog.open || requests.length) throw Error('unexpected request after cancel');
          for (const format of ['xlsx', 'csv', 'ics']) {
            button.click();
            dialog.querySelector('input[value=' + format + ']').click();
            if (requests.length) throw Error('request before confirmation');
            byId('downloadExport').click();
            await Promise.resolve();
            await Promise.resolve();
            if (requests.shift() !== '/api/' + format + '/' + kind ||
                downloads.shift() !== 'uestc-' + kind + '.' + format || dialog.open)
              throw Error('incorrect export ' + kind + ' ' + format);
          }
        }
        document.body.textContent = 'exports passed';
      } catch (err) { document.body.textContent = err.message; }
    });
  </script>`;
  checkInBrowser(html.replace('</head>', mock + '</head>').replace('</body>', probe + '</body>'), 'exports passed');
});

it('uses the campus tools for private schedules, spending, grades and classroom filters', {skip:!browser},()=>{
  const html=renderDashboardHtml({nonce});
  const mock=`<script nonce="${nonce}">
    Date.now=()=>Date.parse('2026-09-07T09:00:00+08:00');
    const replies={
      '/api/dashboard':{brief:{...${JSON.stringify(snapshot.brief)},principal:'demo'},courses:${JSON.stringify(courses)}},
      '/api/campus/grades':{items:[{courseName:'A',credit:'4',finalScore:'80',gpa:'3'},{courseName:'B',credit:'2',finalScore:'95',gpa:'4'}]},
      '/api/campus/gpa':{items:[]},
      '/api/campus/bills':{bills:[{'交易日期':'2026-09-07','交易金额':'-15.20','交易类型':'消费'},{'交易日期':'2026-09-07','交易金额':'120','交易类型':'充值'}]},
      '/api/campus/rooms':{note:'全校开课表 · 请现场核实',rooms:[
        {'教室名称':'A102','校区':'清水河','状态':'未排课','有课节次':'3,4','考试节次':'5,6','借用节次':'9,10','考区节次':'7'},
        {'教室名称':'B103','校区':'沙河','状态':'未排课','有课节次':''},
        ...Array.from({length:9},(_,i)=>({'教室名称':'C20'+i,'校区':'清水河','状态':'未排课','有课节次':''}))
      ]}
    };
    window.fetch=async u=>({ok:true,json:async()=>({ok:true,data:replies[u.split('?')[0]]})});
  </script>`;
  const probe=`<script nonce="${nonce}">
    window.addEventListener('load',async()=>{
      const find=q=>document.querySelector(q), root=find('#deskContent');
      const wait=()=>new Promise(resolve=>setTimeout(resolve,40));
      const tab=id=>find('[data-desk="'+id+'"]').click();
      const click=t=>Array.from(root.querySelectorAll('button')).find(b=>b.textContent===t).click();
      const check=(str)=>{if(!root.textContent.includes(str))throw Error('Missing '+str)};
      try{
        await wait();
        tab('plan');click('＋ 添加日程');
        find('#taskForm input').value='模拟作业';click('保存日程');check('模拟作业');
        click('完成');check('已完成');click('月');check('模拟作业');
        const planDate=find('.agenda-picker input');
        planDate.value='2028-02-29';planDate.dispatchEvent(new Event('change'));
        if(!find('[data-plan-day="2028-02-29"][aria-pressed=true]')||!find('.agenda-empty')||
          !find('.agenda-export').disabled)throw Error('empty leap day');
        click('周');
        if(find('#agendaRows').dataset.start!=='2028-02-28'||find('#agendaRows').dataset.end!=='2028-03-06'||
          root.querySelectorAll('.agenda-week button').length!==7)throw Error('cross month week');
        find('.agenda-week button:nth-child(3)').click();
        if(find('#agendaRows').dataset.start!=='2028-03-01')throw Error('drill down');
        click('今天');check('模拟作业');
        tab('grade');await wait();check('85.00');check('87.50');check('3.33');
        tab('room');await wait();check('当前条件下没有匹配的教室');click('查看全部教室');click('查当前或下一节');await wait();check('A102');check('B103');check('请现场核实');
        if(root.querySelectorAll('.desk-room').length!==10||root.querySelector('.desk-room').textContent!=='未排课')
          throw Error('room status');
        const track=root.querySelector('.room-track');
        if(track.children.length!==12||track.querySelectorAll('.occupied').length!==7||!track.querySelector('.selected'))
          throw Error('room timeline');
        for(const text of ['考试','借用','考区'])if(!track.textContent.includes(text))throw Error('slot '+text);
        click('标记占用');check('本机已标记');
        if(root.querySelector('.rf-card-head strong')?.textContent==='A102')throw Error('room still visible');
        Array.from(root.querySelectorAll('button')).find(b=>b.textContent.includes('A102')&&b.textContent.includes('撤销')).click();
        check('A102');
        click('下一页');check('C208');
        const campus=root.querySelector('select[aria-label="校区"]');campus.value='沙河';campus.dispatchEvent(new Event('change'));
        check('B103');if(root.textContent.includes('A102'))throw Error('campus mismatch');
        const fetchOk=window.fetch;
        window.fetch=async()=>({ok:false,json:async()=>({ok:false,error:{kind:'unauthenticated',message:'https://example.invalid/login'}})});
        click('查询空教室');await wait();check('登录校园账号');
        if(root.textContent.includes('example.invalid')||root.querySelector('.rf-card'))throw Error('stale unauthenticated rooms');
        window.fetch=fetchOk;
        tab('bill');click('查询流水');await wait();
        if(!root.querySelector('.desk-stats').textContent.includes('15.20'))throw Error('expense mismatch');
        tab('settings');click('开启隐私模式');
        if(!document.documentElement.classList.contains('private'))throw Error('privacy mode');
        const tiles = [...document.querySelectorAll('#kpiStrip .tile')].slice(0,2);
        if (tiles.length !== 2 || tiles.some(t => !t.querySelector('.privacy-note') ||
          t.querySelectorAll('.privacy-dots i').length !== 5 || !t.title.includes('已隐藏') ||
          t.querySelector('.kpi-val,.kpi-sub,.mini-trend'))) throw Error('masked tiles');
        if (getComputedStyle(find('#examFocus')).display !== 'none') throw Error('hidden exam spacing');
        find('#deskPrivate').click();
        if (!find('#kpiStrip .kpi-val') || find('.privacy-dots')) throw Error('restore tiles');
        document.body.textContent='tools passed';
      }catch(e){document.body.textContent=e.message}
    });
  </script>`;
  checkInBrowser(html.replace('</head>',mock+'</head>').replace('</body>',probe+'</body>'),'tools passed',['--virtual-time-budget=4000']);
});

it('checks personal election results, filters sections and refreshes the selected semester', { skip: !browser }, () => {
  const html = renderDashboardHtml({nonce});
  const fixture = demoQuery(new URL('https://example.org/api/campus/elect-results'), {} as UiServerDeps);
  const mock = `<script nonce="${nonce}">
    let lastTerm = '';
    window.fetch = async path => {
      const url = new URL(path,'https://example.org');
      let data = {};
      if (url.pathname === '/api/dashboard') data={brief:{...${JSON.stringify(snapshot.brief)},principal:'demo'},courses:[]};
      if (url.pathname === '/api/campus/terms') data=[{id:'1',label:'2026-2027-1'},{id:'2',label:'2026-2027-2'}];
      if (url.pathname === '/api/campus/elect-results') {
        data = ${JSON.stringify(fixture)};
        data.semesterId = url.searchParams.get('term') || '1';
        if (lastTerm === '2' && data.semesterId === '2') data.items[2].status='selected';
        lastTerm = data.semesterId;
      }
      return {ok:true, json:async()=>({ok:true,data})};
    };
  </script>`;
  const probe = `<script nonce="${nonce}">
    window.addEventListener('load', async () => {
      const wait = () => new Promise(resolve => setTimeout(resolve,120));
      const pick = selector => document.querySelector(selector);
      try {
        await wait(); pick('#electResults').click(); await wait();
        pick('[data-status=dropped]').click();
        if(document.querySelectorAll('.election-row').length!==1) throw Error('filter');
        pick('.election-row summary').click();
        if(!pick('.election-event').textContent.includes('系统')) throw Error('history');
        const term=pick('.election-bar select'); term.value='2'; term.dispatchEvent(new Event('change')); await wait();
        pick('.election-refresh').click(); await wait();
        if(lastTerm!=='2'||!pick('.election-changed'))throw Error('refresh');
        const box=pick('.election-bar input'); box.value='DEMO104'; box.dispatchEvent(new Event('input'));
        if(document.querySelectorAll('.election-row').length!==1)throw Error('course number');
        document.body.textContent='election checks passed';
      } catch(e) { document.body.textContent=e.message; }
    });
  </script>`;
  checkInBrowser(html.replace('</head>',mock+'</head>').replace('</body>',probe+'</body>'),'election checks passed',['--virtual-time-budget=3000']);
});

it('separates unassigned election logs, shows missing schedules and locates a section in another term', {skip:!browser}, () => {
  exerciseWorkspace(`
    field('electResults').click();
    await ready(()=>q('.election-groups button') && q('.election-row'),'elections loaded');
    const scope = q('.election-bar select');
    expect(q('.election-coverage summary').textContent.includes('2 / 3'),'coverage');
    expect(q('[data-status=all] b').textContent==='1','unassigned records excluded');
    q('.election-groups button:last-child').click();
    q('[data-status=unavailable]').click();
    expect(q('.election-row .election-status').textContent==='课表未获取','missing badge');
    q('.election-groups button:first-child').click();
    const search = q('.election-bar input');
    search.value='DEMO.07'; search.dispatchEvent(new Event('input'));
    expect(!q('.election-row') && q('.election-elsewhere button'),'no false pending status');
    q('.election-elsewhere button').click();
    await ready(()=>!scope.disabled && scope.value==='2','other term');
    expect(search.value==='DEMO.07' && q('.election-status')?.textContent==='已选中','located section');
    expect(window.electionRequest.searchParams.get('reuse')==='1','reused schedule checks');
    q('.election-refresh').click();
    await ready(()=>!scope.disabled,'manual refresh');
    expect(!window.electionRequest.searchParams.has('reuse'),'refresh reads new schedules');
  `,390,`
    dashboard.brief.cacheStatus={...dashboard.brief.cacheStatus,semesterId:'1'};
    const mockFetch=window.fetch;
    const schedules=['1','2','3'].map((id,i)=>({semesterId:id,label:'202'+i+'-202'+(i+1)+'-1',read:i<2,count:1}));
    window.fetch=async (path,options)=>{
      const req=new URL(path,'http://localhost/');
      if (req.pathname==='/api/campus/terms') return ok(schedules.map(t=>({id:t.semesterId,label:t.label})));
      if (req.pathname!=='/api/campus/elect-results') return mockFetch(path,options);
      window.electionRequest=req;
      const semesterId=req.searchParams.get('term');
      const row={courseNo:'DEMO.07',courseName:'测试班',teachers:[],rooms:[],history:[],status:'selected',reason:'已核对'};
      return ok({semesterId,schedules,scheduleRead:true,logsComplete:true,logsRead:true,logCount:2,checkedAt:Date.now(),
        items:[semesterId==='2'?row:{...row,courseNo:'DEMO.01'}],
        unassigned:[{...row,courseNo:'EXAMPLE.02',status:'unavailable'}],
        otherCourses:[{...row,semesterId:'2'}].filter(t=>t.semesterId!==semesterId)});
    };
  `);
});

it('renders live planner meetings on add, repair, week change and removal', { skip: !browser }, () => {
  const html = renderDashboardHtml({ nonce });
  const mock = `<script nonce="${nonce}">
    let draft = { courses: [{ id:'X.01', name:'甲课', teacher:'甲', platform:'A', credits:2, slots:[], weight:15 }] };
    const items = [
      {courseNo:'X.01', courseName:'甲课', teacher:'甲 简介', credits:'2', schedule:'星期五 11-11 [1-3,6-12] | 星期五 9-10 [1-3,6-13] |'},
      {courseNo:'Y.01', courseName:'乙课', teacher:'乙 简介', credits:'1', schedule:'星期五 10-11 [2-6双]', room:'教室甲'},
      {courseNo:'Z.01', courseName:'丙课', teacher:'丙', credits:'1', schedule:'待定'},
    ];
    window.fetch = async (path, options) => {
      const url = new URL(path, 'http://localhost');
      let data = {};
      if (url.pathname === '/api/dashboard') data = {brief: ${JSON.stringify(snapshot.brief)}, health:'active', courses:[]};
      if (url.pathname === '/api/campus/terms') data = [];
      if (url.pathname === '/api/selection') {
        const op = url.searchParams.get('op');
        if (op === 'save') draft = JSON.parse(options.body);
        data = op === 'terms' ? [{id:'1',label:'示例学期'}] : op === 'courses' ? {items} : {owner:'fixture', draft};
      }
      return {ok:true, json:async () => ({ok:true,data})};
    };
  </script>`;
  const probe = `<script nonce="${nonce}">
    window.addEventListener('load', async () => {
      const wait = () => new Promise(resolve => setTimeout(resolve, 50));
      try {
        await wait();
        document.getElementById('nav-schedule').click();
        const open = document.getElementById('openSelection');
        if (!open.querySelector('svg')?.getBoundingClientRect().width || !open.textContent.includes('选课规划'))
          throw Error('empty mobile planner button');
        open.click();
        await wait();
        const dialog = document.querySelector('#selectionDialog');
        const btn = label => [...dialog.querySelectorAll('button')].find(b => b.textContent === label);
        const week = dialog.querySelector('[aria-label="教学周"]');
        const change = w => { week.value = w; week.dispatchEvent(new Event('change')); };
        const lesson = () => dialog.querySelector('.selection-week .lesson');
        dialog.querySelector('[aria-label="教务学期"]').value = '1';
        dialog.querySelector('input[placeholder="课程名称"]').value = '课';
        btn('查全校开课').click();
        await wait();
        if (lesson()) throw Error('unexpected initial lesson');
        btn('补全时间').click();
        const cell = lesson();
        if (cell.rowSpan !== 3 || cell.cellIndex !== 5 || cell.parentElement.sectionRowIndex !== 8 ||
            !cell.textContent.includes('甲课') || !cell.getBoundingClientRect().height) throw Error('week 1');
        btn('定位课程').click();
        if (dialog.querySelectorAll('output').length !== 1 || dialog.querySelector('output').textContent !== '15')
          throw Error('duplicate or changed weight');
        change(13);
        if (lesson().rowSpan !== 2) throw Error('week 13');
        change(4);
        if (lesson()) throw Error('week 4');
        change(1);
        dialog.querySelector('[aria-label="Y.01 选课平台"]').value = 'B';
        btn('加入草稿').click();
        const clash = dialog.querySelector('.selection-week .clash');
        if (week.value !== '2' || lesson().rowSpan !== 1 || clash.rowSpan !== 2 ||
            !['甲课','乙课','教室甲','时间冲突'].every(s => clash.textContent.includes(s)) ||
            clash.textContent.includes('简介') || !dialog.textContent.includes('上课冲突')) throw Error('overlap');
        btn('保存到本账号').click();
        await wait();
        if (draft.courses.length !== 2 || draft.courses[0].weight !== 15 || draft.courses[0].slots.length !== 2 ||
            draft.courses[1].platform !== 'B') throw Error('save');
        btn('移除').click();
        if (dialog.querySelector('.clash') || !lesson().textContent.includes('乙课')) throw Error('stale conflict');
        btn('移除').click();
        if (lesson()) throw Error('last removal');
        const z = dialog.querySelector('[aria-label="Z.01 选课平台"]');
        z.value = 'fixed';
        z.closest('tr').querySelector('button').click();
        if (lesson() || !dialog.textContent.includes('待排时间 · 丙课')) throw Error('unverified schedule');
        btn('还原').click();
        if (!lesson() || week.value !== '1') throw Error('restore');
        document.body.textContent = 'planner passed';
      } catch (e) { document.body.textContent = 'planner failed ' + e.message; }
    });
  </script>`;
  checkInBrowser(html.replace('</head>', mock + '</head>').replace('</body>', probe + '</body>'),
    'planner passed', ['--window-size=390,844', '--virtual-time-budget=4000']);
});

it('keeps the agenda, MOOC results, workflow pages and monthly annotations separate', { skip: !browser }, () => {
  const mock = `<script nonce="${nonce}">
    let failTodos = false;
    const months = [];
    window.fetch = async (url) => {
      const {pathname, searchParams} = new URL(url, 'http://localhost');
      let data = {};
      const page = searchParams.get('page');
      if (pathname === '/api/dashboard') data = {brief: ${JSON.stringify(snapshot.brief)}, health:'active', courses:[]};
      if (pathname === '/api/campus/terms') data = [];
      if (pathname === '/api/campus/mooc-courses') {
        data = {courses: Array.from({length: page === '1' ? 20 : 1}, (_, i) =>
          ({id:page+'-'+i, name:'课程'+i, instructors:['示例教师'+i]}))};
      }
      if (pathname === '/api/campus/mooc-todos') {
        data = failTodos ? {} : {todos: Array(7).fill({title:'课堂练习'})};
      }
      if (pathname === '/api/campus/flows') {
        data = {total:11, items:[{title:'申请'+page, statusCode:page === '2' ? 1 : 0}]};
      }
      if (pathname === '/api/campus/calendar-holidays') {
        const month = searchParams.get('start').slice(0, 7);
        months.push(month);
        data = {items:[{date:month+'-01', isHoliday:false},
          {date:month+'-04', shortDesc:'考试周'}, {date:month+'-03', shortDesc:'考试周'},
          {date:'2000-01-01', shortDesc:'其他月份'}]};
      }
      return {ok:true, json:async () => ({ok:true,data})};
    };
  </script>`;
  const probe = `<script nonce="${nonce}">
    window.addEventListener('load', async () => {
      const wait = () => new Promise(resolve => setTimeout(resolve, 60));
      const root = document.getElementById('view-plan');
      const q = selector => root.querySelector(selector);
      const count = selector => root.querySelectorAll(selector).length;
      const check = (ok, detail) => { if (!ok) throw Error(detail); };
      const choose = id => q('[aria-controls="plan-'+id+'"]').click();
      const load = async id => {
        choose(id);
        q('#plan-'+id+' .service-cover button').click();
        await wait();
      };
      try {
        await wait();
        document.querySelector('[data-view=plan]').click();
        await wait();
        const agenda = q('#plan-agenda #deskContent');
        check(agenda && count('.plan-nav button') === 4, 'agenda');
        await load('mooc');
        check(count('.mooc-course') === 6 && q('#plan-agenda').hidden, 'course preview');
        q('.mooc-toggle').click();
        check(count('.mooc-course') === 20, 'expand courses');
        q('.mooc-results button:last-child').click();
        await wait();
        check(count('.mooc-course') === 21, 'next course page');
        const query = q('.mooc-query input');
        query.value = '教师19';
        query.dispatchEvent(new Event('input'));
        check(count('.mooc-course') === 1, 'teacher search');
        q('.mooc-tabs button:last-of-type').click();
        check(!q('.mooc-tasks').hidden && count('.mooc-tasks article') === 7, 'todos');
        await load('flows');
        q('.flow-bar button:last-child').click();
        await wait();
        check(q('.flow-list .is-done').textContent.includes('申请2'), 'workflow page');
        await load('official');
        check(count('.official-entry') === 2 && !q('.official-list').textContent.includes('上班'), 'group by day');
        q('[data-date$="-04"]').click();
        check(count('.official-entry:not([hidden])') === 1 && q('.official-entry:not([hidden])').textContent.includes('考试周'), 'day selection');
        q('.official-nav button:nth-of-type(2)').click();
        await wait();
        q('.official-nav button:last-child').click();
        await wait();
        check(months.length === 3 && months[0] !== months[1] && months[0] === months[2], 'month navigation');
        choose('mooc');
        check(query.value === '教师19' && !q('.mooc-tasks').hidden, 'return to MOOC');
        failTodos = true;
        await load('mooc');
        check(q('.mooc-warning').textContent && !q('.mooc-results').hidden && count('.mooc-course') === 1, 'partial failure');
        choose('agenda');
        check(!q('#plan-agenda').hidden && q('#deskContent') === agenda, 'return to agenda');
        document.body.textContent = 'plan passed';
      } catch (e) { document.body.textContent = e.message; }
    });
  </script>`;
  checkInBrowser(renderDashboardHtml({ nonce }).replace('</head>', mock + '</head>').replace('</body>', probe + '</body>'),
    'plan passed', ['--virtual-time-budget=5000', '--window-size=390,844']);
});

it('keeps learning panels mounted and pages the last submitted course query', { skip: !browser }, () => {
  const mock = `<script nonce="${nonce}">
    const learningCalls = [];
    window.fetch = async (url) => {
      const {pathname, searchParams} = new URL(url, 'http://localhost');
      let data = {};
      if (pathname === '/api/dashboard') data = {brief: ${JSON.stringify(snapshot.brief)}, health:'active', courses:[]};
      if (pathname === '/api/campus/terms') data = [];
      if (pathname === '/api/lib/search') {
        learningCalls.push(searchParams.get('q'));
        data = {results:[{title:'数据结构与算法',recordId:'test',physicalCount:3}]};
      }
      if (pathname === '/api/campus/courses') {
        const page = searchParams.get('page');
        learningCalls.push([searchParams.get('keyword'), searchParams.get('teacher'), page].join('/'));
        const item = {courseName:'课程第'+page+'页', teacher:'教师 简介', credits:'2', campus:'清水河',
          schedule:'星期二 1-2 [1-12] | 星期四 3-4 [1-8双] |',room:'教学楼 301 | 教学楼 301 |'};
        data = {items:Array(page==='1' ? 15 : 1).fill(item), total:16, pageSize:15};
      }
      return {ok:true, json:async () => ({ok:true,data})};
    };
  </script>`;
  const probe = `<script nonce="${nonce}">
    window.addEventListener('load', async () => {
      const wait = () => new Promise(resolve => setTimeout(resolve, 60));
      const root = document.getElementById('view-search');
      const q = selector => root.querySelector(selector);
      const check = (ok, detail) => { if (!ok) throw Error(detail); };
      const choose = id => q('[aria-controls="learn-'+id+'"]').click();
      try {
        await wait();
        document.querySelector('[data-view=search]').click();
        await wait();
        const tabs = root.querySelectorAll('.learn-nav button');
        check(tabs.length === 6, 'resource navigation');
        for (const tab of tabs) {
          tab.click();
          const open = root.querySelectorAll('.learn-panel:not([hidden])');
          check(open.length===1 && open[0].id===tab.getAttribute('aria-controls') &&
            tab.getAttribute('aria-pressed')==='true', 'section mismatch');
        }
        choose('catalog');
        check(!learningCalls.length, 'unexpected search');
        q('[data-book-topic]').click();
        await wait();
        check(q('#libResults').textContent.includes('数据结构与算法'), 'quick topic');
        choose('classes');
        q('#learnTeacher').value = '教师';
        q('[data-example]').click();
        await wait();
        const first = q('.learn-course');
        first.querySelector('summary').click();
        check(first.querySelector('details').open && first.textContent.includes('星期四') &&
          first.textContent.split('教学楼 301').length === 2 && !first.textContent.includes('简介'), 'course content');
        choose('catalog');
        check(q('#libQuery').value === '数据结构' && q('#libResults .row'), 'lost book results');
        choose('classes');
        check(q('.learn-course details').open && q('#learnTeacher').value==='教师', 'lost course state');
        q('#learnKeyword').value = '未提交内容';
        q('.desk-body > .learn-pager button:last-child').click();
        await wait();
        check(q('.learn-course').textContent.includes('课程第2页') &&
          q('.learn-pager button:last-child').disabled, 'last page');
        check(learningCalls.join(',') === '数据结构,人工智能/教师/1,人工智能/教师/2', 'query changed');
        document.body.textContent = 'learning passed';
      } catch (e) { document.body.textContent = e.message; }
    });
  </script>`;
  checkInBrowser(renderDashboardHtml({ nonce }).replace('</head>', mock + '</head>').replace('</body>', probe + '</body>'),
    'learning passed', ['--virtual-time-budget=4000', '--window-size=390,844']);
});

it('cancels course searches immediately and ignores stale successes and errors', { skip: !browser }, () => {
  const html = renderDashboardHtml({ nonce });
  const mock = `<script nonce="${nonce}">
    const pendingCourses = [];
    window.fetch = async (url, options) => {
      const path = new URL(url, 'http://localhost').pathname;
      if (path === '/api/campus/courses') {
        // Deliberately deliver a late response even after aborting.
        return new Promise((resolve, reject) => pendingCourses.push({
          signal: options.signal, reject,
          finish: courseName => resolve({ok:true, json:async () => ({ok:true,data:{items:[{courseName}]}})})
        }));
      }
      let data = {};
      if (path === '/api/dashboard') data = {brief: ${JSON.stringify(snapshot.brief)}, health:'active', courses:[]};
      if (path === '/api/campus/terms') data = [];
      return {ok:true, json:async () => ({ok:true,data})};
    };
  </script>`;
  const probe = `<script nonce="${nonce}">
    window.addEventListener('load', async () => {
      const wait = () => new Promise(resolve => setTimeout(resolve, 50));
      try {
        await wait();
        const btn = [...document.querySelectorAll('#view-search button')].find(b => b.textContent === '搜索课程');
        const card = btn.closest('.desk-card');
        const [keyword, teacher] = card.querySelectorAll('input');
        keyword.value = '数学';
        teacher.value = '示例教师';
        const check = (condition, detail) => { if (!condition) throw Error(detail); };
        btn.click();
        check(!btn.disabled && btn.textContent === '取消检索', 'cancel unavailable');
        btn.click();
        check(pendingCourses[0].signal.aborted && btn.textContent === '搜索课程' &&
          card.textContent.includes('已取消检索'), 'cancel did not reset');
        check(keyword.value === '数学' && teacher.value === '示例教师', 'inputs cleared');
        btn.click();
        pendingCourses[0].finish('过期结果');
        await wait();
        check(btn.textContent === '取消检索' && !card.textContent.includes('过期结果'), 'late success');
        const esc = new KeyboardEvent('keydown', {key:'Escape', bubbles:true, cancelable:true});
        teacher.dispatchEvent(esc);
        check(esc.defaultPrevented && pendingCourses[1].signal.aborted, 'escape failed');
        btn.click();
        pendingCourses[2].finish('当前结果');
        await wait();
        pendingCourses[1].reject(Error('过期错误'));
        await wait();
        check(btn.textContent === '搜索课程' && card.textContent.includes('当前结果') &&
          !card.textContent.includes('过期错误'), 'late error');
        btn.click();
        pendingCourses[3].reject(Error('查询出错'));
        await wait();
        check(btn.textContent === '搜索课程' && card.textContent.includes('查询出错'), 'error recovery');
        document.body.textContent = 'cancel passed';
      } catch (e) { document.body.textContent = e.message; }
    });
  </script>`;
  checkInBrowser(html.replace('</head>', mock + '</head>').replace('</body>', probe + '</body>'),
    'cancel passed', ['--virtual-time-budget=4000', '--window-size=390,844']);
});

it('opens portal apps and campus resources using only safe desktop or mobile links', { skip: !browser }, () => {
  const html = renderDashboardHtml({ nonce });
  const mock = `<script nonce="${nonce}">
    window.fetch = async (url) => {
      const path = new URL(url, 'http://localhost').pathname;
      let data = {};
      if (path === '/api/dashboard') data = {brief: ${JSON.stringify(snapshot.brief)}, health:'active', courses:[]};
      if (path === '/api/campus/terms') data = [];
      if (path === '/api/campus/apps') data = {items:[
        {name:'教务系统（移动端）', mobileUrl:'https://eams.uestc.edu.cn/eams/', clicks:5, tip:'请使用手机浏览器'},
        {name:'学生邮箱', pcUrl:'https://edu.icoremail.net/', mobileUrl:'https://edu.icoremail.net/'},
        {name:'微教务', pcUrl:'http://example.org/', mobileUrl:'https://eamsapp.uestc.edu.cn/'},
        {name:'双端', pcUrl:'https://example.org/pc', mobileUrl:'https://example.org/mobile'},
        {name:'不可用', pcUrl:'javascript:alert(1)', mobileUrl:'https://user@example.org/'}
      ]};
      if (path === '/api/campus/resources') data = {items:[
        {name:'校园图库', url:'https://www.photo.uestc.edu.cn/home'},
        {name:'普通 HTTP', url:'http://example.org/'}
      ]};
      return {ok:true, json:async () => ({ok:true,data})};
    };
  </script>`;
  const probe = `<script nonce="${nonce}">
    window.addEventListener('load', async () => {
      const wait = () => new Promise(resolve => setTimeout(resolve, 60));
      const root = document.getElementById('view-search');
      try {
        await wait();
        for (const label of ['检索应用','加载资源']) {
          [...root.querySelectorAll('button')].find(b=>b.textContent === label).click();
          await wait();
        }
        const links = [...root.querySelectorAll('.desk-item a')];
        const expected = [
          ['教务系统（移动端）','https://eams.uestc.edu.cn/eams/'], ['学校 WebVPN','https://webvpn.uestc.edu.cn/'],
          ['学生邮箱','https://edu.icoremail.net/'], ['微教务','https://eamsapp.uestc.edu.cn/'],
          ['双端','https://example.org/pc'], ['移动端','https://example.org/mobile'],
          ['校园图库','https://www.photo.uestc.edu.cn/home']
        ];
        if (links.length !== expected.length) throw Error('unexpected links: ' + links.length);
        for (const [title, href] of expected) {
          const a = links.find(link => link.textContent === title && link.href === href);
          if (!a || a.target !== '_blank' || !a.relList.contains('noopener') || !a.relList.contains('noreferrer'))
            throw Error('bad link: ' + title);
        }
        if (!root.textContent.includes('请使用手机浏览器') || !root.textContent.includes('热度 5') ||
            !root.textContent.includes('暂无 HTTPS 入口')) throw Error('missing portal information');
        document.body.textContent = 'portal links passed';
      } catch (e) { document.body.textContent = e.message; }
    });
  </script>`;
  checkInBrowser(html.replace('</head>', mock + '</head>').replace('</body>', probe + '</body>'),
    'portal links passed', ['--virtual-time-budget=4000', '--window-size=390,844']);
});

it('distinguishes EAMS verification from expired login and exposes route preferences', { skip: !browser }, () => {
  const html = renderDashboardHtml({ nonce });
  const mock = `<script nonce="${nonce}">
    let route = 'auto', autoSync = false, expired = false, attempts = 0;
    const brief = {...${JSON.stringify(snapshot.brief)},principal:'fixture'};
    window.fetch = async (url, options) => {
      const {pathname, searchParams} = new URL(url, 'http://localhost');
      let data = {};
      if (pathname === '/api/dashboard') data = {brief, health:'active', courses:[]};
      if (pathname === '/api/campus/terms') data = [];
      if (pathname === '/api/academic/route') {
        if (options.method === 'POST') {
          route = searchParams.get('mode');
          const request = JSON.parse(options.body);
          autoSync = request.autoSync && !!request.owner;
        }
        data = {mode:route, selected:route, fixed:false,autoSync};
      }
      if (pathname === '/api/eams/sync' || pathname === '/api/campus/grades') {
        attempts++;
        const error = expired ? {kind:'unauthenticated', message:'请重新登录'} : {kind:'captcha',message:'WebVPN 安全验证 HTTP 202'};
        return {ok:false, json: async () => ({ok:false,error})};
      }
      return {ok:true, json: async () => ({ok:true, data})};
    };
  </script>`;
  const probe = `<script nonce="${nonce}">
    window.addEventListener('load', async () => {
      const find = (s) => document.querySelector(s);
      const wait = () => new Promise(resolve => setTimeout(resolve, 60));
      try {
        await wait();
        find('#btnSync').click(); await wait();
        if (find('#problem a')?.hostname !== 'webvpn.uestc.edu.cn' || attempts !== 1) throw Error('unhandled challenge');
        find('[data-desk=settings]').click(); await wait();
        find('[aria-controls=pref-academic]').click();
        if (!find('.pref-sync').offsetWidth || find('.sync-steps').children.length !== 4)
          throw Error('missing login and sync summary');
        const option = find('select[aria-label="本科教务连接"]');
        if (option.disabled || option.value !== 'auto') throw Error('missing route');
        option.value = 'direct'; option.dispatchEvent(new Event('change')); await wait();
        if (route !== 'direct' || option.disabled) throw Error('route not applied');
        const sync = find('[aria-label="自动同步课表和考表"]');
        sync.click(); await wait();
        if (!autoSync || !sync.checked || sync.disabled) throw Error('auto sync not applied');
        expired = true;
        find('[data-desk=grade]').click(); await wait();
        if (find('#deskContent [role=status] button')?.textContent !== '重新登录') throw Error('missing login button');
        document.body.textContent = 'EAMS help passed';
      } catch (e) { document.body.textContent = e.message; }
    });
  </script>`;
  checkInBrowser(html.replace('</head>', mock + '</head>').replace('</body>', probe + '</body>'),
    'EAMS help passed', ['--virtual-time-budget=3000']);
});

it('refreshes an open dashboard from the local automatic sync without another EAMS request', { skip: !browser }, () => {
  const html = renderDashboardHtml({nonce});
  const mock = `<script nonce="${nonce}">
    const brief = {...${JSON.stringify(snapshot.brief)},principal:'fixture'};
    const old = {autoSync:true,completedAt:0}, updated = {autoSync:true,completedAt:2000};
    let reads=0, school=0;
    window.fetch=async url=>{
      const path = new URL(url,'http://localhost').pathname;
      let data={};
      if(path==='/api/dashboard') data={brief,health:'active',courses:[],academic:old};
      if(path==='/api/academic/route') data=updated;
      if(path==='/api/campus/local') {
        reads++;
        const cacheStatus={...brief.cacheStatus,scheduleSyncedAt:2000,examsSyncedAt:2000};
        data={brief:{...brief,cacheStatus},courses:${JSON.stringify(courses)},exams:[],academic:updated};
      }
      if(path==='/api/eams/sync'||path==='/api/campus/compare'||path==='/api/campus/exam-check')school++;
      return {ok:true,json:async()=>({ok:true,data})};
    };
  </script>`;
  const probe=`<script nonce="${nonce}">
    window.addEventListener('load',async()=>{
      const wait=()=>new Promise(done=>setTimeout(done,100));
      try{
        await wait();
        for(let i=0;i<2;i++){
          document.dispatchEvent(new Event('visibilitychange'));
          await wait();
        }
        const status=document.getElementById('deskUpdates').textContent;
        if(reads!==1 || school || !status.includes('自动同步 ·') ||
          !document.getElementById('ttContainer').textContent.includes('课程 A'))
          throw Error('auto refresh failed '+reads+' '+school+' '+status);
        document.body.textContent='local auto refresh passed';
      }catch(err){document.body.textContent=err.message}
    });
  </script>`;
  checkInBrowser(html.replace('</head>',mock+'</head>').replace('</body>',probe+'</body>'),
    'local auto refresh passed',['--virtual-time-budget=3000']);
});

for (const pending of [true, false]) it('switches routes only on click for ' + (pending ? 'mobile pending 202' : 'desktop challenge'), {skip: !browser},()=>{
  const html=renderDashboardHtml({nonce, mobile:pending});
  const mock=`<script nonce="${nonce}">
    const brief={...${JSON.stringify(snapshot.brief)},principal:'fixture'};
    let syncs=0,changes=0;
    window.fetch=async(url,opts)=>{
      const path=new URL(url,'http://localhost').pathname;
      let data;
      if(path==='/api/dashboard')data={brief,health:'active',courses:[]};
      if(path==='/api/eams/sync'){
        syncs++;
        return {ok:false,json:async()=>({ok:false,error:${pending} && !changes ? {kind:'service',http202:'incomplete',message:'直连 HTTP 202'} :
          {kind:'captcha',message:changes?'WebVPN HTTP 202':'直连 HTTP 202'}})};
      }

      if(path==='/api/academic/route'){
        if(opts?.method==='POST'){
          const body=JSON.parse(opts.body);
          if(!body.owner || body.autoSync!==true || !String(url).includes('mode=webvpn')) throw Error('wrong settings');
          changes++;
        }
        data={selected:changes?'webvpn':'direct',autoSync:true};
      }
      return {ok:true,json:async()=>({ok:true,data})};
    }
  </script>`;
  const probe=`<script nonce="${nonce}">
    window.addEventListener('load',async()=>{
      const wait=()=>new Promise(done=>setTimeout(done,100));
      try{
        await wait();
        document.querySelector('#btnSync').click(); await wait();
        if(syncs!==1 || changes) throw Error('automatic retry');
        const button=document.querySelector('#problem button');
        if (!button?.textContent.includes('WebVPN')) throw Error('missing switch action');
        button.click(); await wait();
        const box=document.querySelector('#problem');
        if(syncs!==2 || changes!==1 || !box.textContent.includes('打开学校 WebVPN') || box.textContent.includes('切换教务'))
          throw Error('switch failed '+box.textContent);
        document.body.textContent='route change passed';
      }catch(e){document.body.textContent=e.message}
    });
  </script>`;
  checkInBrowser(html.replace('</head>',mock+'</head>').replace('</body>',probe+'</body>'),'route change passed',['--virtual-time-budget=3000']);
});

it('offers local import after HTTP 202, previews pasted data and only commits on confirmation', {skip: !browser},()=>{
  const html=renderDashboardHtml({nonce});
  const mock=`<script nonce="${nonce}">
    const brief={...${JSON.stringify(snapshot.brief)},principal:'fixture'};
    let syncs=0,previewed=0,committed=0;
    window.fetch=async(url,opts)=>{
      const path=new URL(url,'http://localhost').pathname;
      let data;
      if(path==='/api/dashboard')data={brief,health:'active',courses:[]};
      if(path==='/api/eams/sync'){
        syncs++;
        return {ok:false,json:async()=>({ok:false,error:{kind:'captcha',message:'直连 HTTP 202'}})};
      }
      if(path==='/api/academic/import'){
        const r=JSON.parse(opts.body);
        if(!r.owner || !(r.html.includes('TD12_0') || r.html.startsWith('activity = new TaskActivity(')) ||
           r.html.includes('discard')) throw Error('unexpected data');
        if(!r.confirm) {
          previewed++;
          data={preview:'preview',semesterLabel:'2026-2027-1',previous:2,retained:0,rows:[['测试课程','1-3周','周二','教室']]};
        }else if(r.confirm==='preview'){
          committed++;
          data={saved:true};
        }
      }
      if(path==='/api/campus/local')data={brief:{...brief,cacheStatus:{...brief.cacheStatus,scheduleImported:true,scheduleSyncedAt:1}},exams:[],courses:${JSON.stringify(courses)}};
      return {ok:true,json:async()=>({ok:true,data})};
    }
  </script>`;
  const probe=`<script nonce="${nonce}">
    window.addEventListener('load',async()=>{
      const find=s=>document.querySelector(s), wait=()=>new Promise(done=>setTimeout(done,80));
      try{
        await wait();
        find('#btnSync').click(); await wait();
        [...document.querySelectorAll('#problem button')].find(b=>b.textContent.includes('导入')).click();
        const dialog=find('#academicImport');
        if(!dialog?.open)throw Error('no import');
        const save=find('#academicImport .primary');
        if(!save.disabled) throw Error('missing preview guard');
        const paste=html=>{
          const data=new DataTransfer();
          data.setData('text/html',html);
          find('#academicImport textarea').dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,cancelable:true}));
        };
        paste('discard<td id="TD12_0" title="测试课程">'); await wait();
        if(save.disabled || previewed!==1 || committed || !dialog.innerText.includes('测试课程'))throw Error('bad preview '+dialog.innerText);
        paste('<p>login</p>');await wait();
        if(!save.disabled || previewed!==1)throw Error('stale preview');
        paste('<script>discard; activity = new TaskActivity("a");table0.marshalTable();</scr'+'ipt>');await wait();
        if(previewed!==2 || save.disabled) throw Error('missing first activity');
        save.click();await wait();
        if(dialog.open || committed!==1 || syncs!==1 || !find('#deskUpdates').innerText.includes('导入')) throw Error('save failed '+dialog.textContent);
        document.body.textContent='academic import passed';
      }catch(e){document.body.textContent=e.message}
    });
  </script>`;
  checkInBrowser(html.replace('</head>',mock+'</head>').replace('</body>',probe+'</body>'),'academic import passed',['--virtual-time-budget=3000']);
});

it('groups all semesters, searches locally and keeps the query across grade views', { skip: !browser }, () => {
  const html = renderDashboardHtml({ nonce });
  const mock = `<script nonce="${nonce}">
    const brief = ${JSON.stringify(snapshot.brief)};
    const old = {semester:'2024-2025 2',courseCode:'M01',courseSerial:'M01.05',courseName:'高等数学 A',finalScore:'合格'};
    const recent = {...old,semester:'2025-2026 1',courseSerial:'M01.06',finalScore:'85'};
    const terms = [{id:'10',label:'2024-2025-2'},{id:'11',label:'2025-2026-1'}];
    const summary = [{schoolYear:'2025-2026',semester:'1',totalCredits:'7',gpa:'3.60'}];
    let loads = 0;
    window.fetch = async url => {
      const {pathname,searchParams:params} = new URL(url,'http://localhost');
      let data = {};
      if (pathname==='/api/dashboard') data = {brief,courses:[]};
      if (pathname==='/api/campus/terms') data = terms;
      if (pathname==='/api/campus/grades') {
        loads++;
        if (params.get('mode')==='all') {
          data = {summary,items:[old,{...recent,courseName:'物理',courseCode:'P02',courseSerial:'P02.01'},recent]};
        } else if (params.get('term')==='11') {
          data = {items:[params.get('mode')==='usual' ? {...recent,usualScore:'良好'} :
            {...recent,examScore:'79',resit:'--',overall:'84',gpa:'3.40'}]};
        } else data = {items:[]};
      }
      return {ok:true,json:async()=>({ok:true,data})};
    };
  </script>`;
  const probe = `<script nonce="${nonce}">
    window.addEventListener('load',async()=>{
      const root=document.getElementById('deskContent');
      const get=s=>root.querySelector(s);
      const wait=()=>new Promise(resolve=>setTimeout(resolve,40));
      const input=value=>{const q=get('input[type=search]');q.value=value;q.dispatchEvent(new Event('input'))};
      const count=n=>{if(root.querySelectorAll('tbody tr').length!==n)throw Error('expected '+n+' grade rows')};
      const check=text=>{if(!root.textContent.includes(text))throw Error('missing '+text)};
      try {
        await wait();
        document.querySelector('[data-desk=grade]').click();await wait();
        count(3);check('平均绩点 3.60');check('合格');
        if (!get('.grade-heading').textContent.includes('2025-2026')) throw Error('term order');
        input(' 高 等数学Ａ ');count(2);
        input('m01.06');count(1);
        input('不存在');count(0);check('没有匹配的课程');
        input('Ｍ０１');count(2);
        if(loads!==1)throw Error('unnecessary network search');
        get('.grade-heading button').click();await wait();
        count(1);check('期末成绩');check('79');check('3.40');
        const mode=get('[aria-label=成绩类型]');
        mode.value='usual';mode.dispatchEvent(new Event('change'));await wait();
        check('良好');
        if(get('input[type=search]').value!=='Ｍ０１')throw Error('lost search');
        const term=get('[aria-label=选择学期]');
        term.value='10';term.dispatchEvent(new Event('change'));await wait();
        check('教务系统未返回成绩');
        get('.grade-empty button').click();await wait();count(2);
        document.querySelector('[data-desk=find]').click();
        input('高等数学成绩');
        get('[aria-label=全局搜索]').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));
        await wait();
        count(2);check('合格');check('85');
        document.querySelector('[data-desk=find]').click();
        input('P02');get('.finder-input .primary').click();await wait();
        count(1);check('物理');
        document.body.textContent='grades passed';
      } catch(e){document.body.textContent=e.message}
    });
  </script>`;
  checkInBrowser(html.replace('</head>', mock+'</head>').replace('</body>', probe+'</body>'),
    'grades passed', ['--virtual-time-budget=4000']);
});

it('pages notices and broadcasts and marks mail only after visible preview and server confirmation', { skip: !browser }, () => {
  const html = renderDashboardHtml({ nonce });
  const mock = `<script nonce="${nonce}">
    const brief = ${JSON.stringify(snapshot.brief)};
    brief.principal='demo';
    brief.notices=Array.from({length:7},(_,i)=>({id:String(i+1),title:'公告 '+(i+1)}));
    brief.inbox={messages:[{id:'1',title:'头条'}],unreadEmails:1,unreadMessages:0,messageTotal:7,todoCount:0};
    let marks=0;
    window.fetch=async(url,opts)=>{
      const ok=data=>({ok:true,json:async()=>({ok:true,data})});
      if(url==='/api/dashboard')return ok({brief});
      if(url.startsWith('/api/campus/inbox?page=2'))return ok({...brief.inbox,messages:[{id:'7',title:'历史群发'}]});
      if(url==='/api/mail/connect')return ok({items:[{uid:'3',subject:'校内来信',from:'示例'}],page:1,total:1});
      if(url==='/api/mail/preview')return ok({text:'正文 <img src=x>'});
      if(url==='/api/mail/seen'){
        if(JSON.parse(opts.body).uid!=='3'||!document.querySelector('#noticeBody').textContent.includes('正文'))throw Error('wrong mail');
        if(++marks===1)throw Error('network');
        return ok({marked:true});
      }
      if(url==='/api/mail/list')return ok({items:[],page:1,total:0});
      throw Error('unexpected request');
    };
  </script>`;
  const probe = `<script nonce="${nonce}">
    window.addEventListener('load',async()=>{
      const find=q=>document.querySelector(q),click=q=>find(q).click();
      const wait=()=>new Promise(resolve=>setTimeout(resolve,60));
      try{
        await wait();click('#nav-inbox');click('.feed-channels [aria-controls=allNotices]');
        if(document.querySelectorAll('#inboxNoticesList .notice').length!==5)throw Error('page size');
        click('#newsPager button:last-child');await wait();
        if(!find('#inboxNoticesList').textContent.includes('公告 6'))throw Error('notice page');
        click('.feed-channels [aria-controls=campusInbox]');
        click('#messagePager button:last-child');await wait();
        if(!find('#inboxMessagesList').textContent.includes('历史群发'))throw Error('inbox page');
        click('#mailPanel button');find('#mailPanel input[type=password]').value='example';
        click('#mailPanel .primary');await wait();
        if(marks||!find('.email-row'))throw Error('letter list');
        // Chromium --dump-dom can advance virtual timers without delivering a compositor frame.
        window.requestAnimationFrame=cb=>setTimeout(()=>cb(performance.now()),8);
        click('.email-row');await wait();
        if(marks!==1||!find('.email-row')||find('#noticeBody img'))throw Error('unexpected confirmation: '+marks+' '+find('#messageStatus').textContent);
        click('#closeNotice');click('.email-row');await wait();
        if(marks!==2||find('.email-row')||!find('#messageStatus').textContent.includes('已同步'))throw Error('not confirmed');
        document.body.textContent='mail and paging passed';
      }catch(e){document.body.textContent=e.message}
    });
  </script>`;
  checkInBrowser(html.replace('</head>',mock+'</head>').replace('</body>',probe+'</body>'),'mail and paging passed',['--virtual-time-budget=4000']);
});

it('visually restores the timetable after a week round trip', {skip:!browser}, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'uestc-ui-compare-'));
  const file = path.join(dir,'dashboard.html');
  const shot = path.join(dir,'week.png');
  const html = renderDashboardHtml({nonce,staticSnapshot:snapshot});
  function capture(actions:string[]) {
    const probe='<script nonce="'+nonce+'">addEventListener("load",()=>{'+
      ['nav-schedule', ...actions].map(id=>'document.getElementById("'+id+'").click();').join('')+
      'document.activeElement.blur();scrollTo(0,0);});</script>';
    // Keep the live layout, but exclude unrelated header art, buttons and focus rings.
    const freeze = '<style nonce="' + nonce + '">' +
      '*,*::before,*::after{transition:none!important;animation:none!important;scroll-behavior:auto!important}' +
      'body{visibility:hidden!important}#ttContainer,#ttContainer *{visibility:visible!important}</style>';
    fs.writeFileSync(file,html.replace('</head>',freeze+'</head>').replace('</body>',probe+'</body>'));
    fs.rmSync(shot,{force:true});
    execFileSync(browser!,['--headless=new','--disable-background-networking','--no-first-run',
      '--disable-gpu','--hide-scrollbars','--run-all-compositor-stages-before-draw',
      '--force-color-profile=srgb','--force-device-scale-factor=1','--window-size=1320,920',
      '--user-data-dir='+path.join(dir,'browser'),'--virtual-time-budget=2500','--screenshot='+shot,pathToFileURL(file).href],
      {windowsHide:true,timeout:60000,stdio:'pipe'});
    return fs.readFileSync(shot);
  }
  try {
    // Decode screenshots with the same browser that produced them. PNG encoders,
    // compression and metadata can differ even if the rendered pixels match.
    const screenshots = [capture([]), capture(['btnNextWeek','btnNextWeek']), capture(['btnNextWeek','btnThisWeek'])];
    const images = screenshots.map(buffer => '<img src="data:image/png;base64,' + buffer.toString('base64') + '">');
    const comparison = '<!doctype html><body>' + images.join('') + `<script>
      addEventListener('load', () => {
        const canvas=document.createElement('canvas');
        const [first,other,back]=document.images;
        canvas.width=first.naturalWidth;
        canvas.height=first.naturalHeight;
        if(canvas.width<1000||canvas.height<700)throw Error('invalid screenshot dimensions');
        const ctx=canvas.getContext('2d',{willReadFrequently:true});
        const pixels=image=>{
          if(image.naturalWidth!==canvas.width||image.naturalHeight!==canvas.height)throw Error('dimension change');
          ctx.drawImage(image,0,0);
          return ctx.getImageData(0,0,canvas.width,canvas.height).data;
        };
        const baseline=pixels(first);
        function differences(image){
          const values=pixels(image);
          let changed=0;
          for(let i=0;i<values.length;i+=4){
            if(Math.abs(baseline[i]-values[i])>8 || Math.abs(baseline[i+1]-values[i+1])>8 ||
              Math.abs(baseline[i+2]-values[i+2])>8)changed++;
          }
          return changed/(canvas.width*canvas.height);
        }
        const alternate=differences(other), restored=differences(back);
        // Require a meaningful change for an empty week, then allow at most 0.1%
        // antialiasing noise on return. Exact course geometry is tested separately.
        document.body.textContent=alternate>0.02 && restored<0.001
          ? 'visual comparison passed' : 'changed='+alternate+' restored='+restored;
      });
    </script>`;
    checkInBrowser(comparison,'visual comparison passed');
  } finally {
    fs.rmSync(dir,{recursive:true,force:true,maxRetries:5});
  }
});

it('shows local data first and clears stale low-balance alerts on isolated refresh', {skip:!browser}, () => {
  const html = renderDashboardHtml({nonce,progressive:true});
  const brief={...snapshot.brief,principal:'fixture'};
  const mock=`<script nonce="${nonce}">
    Date.now=()=>Date.parse('2026-09-07T08:00:00+08:00');
    window.calls=[];window.accountBalance=5;
    window.hold = () => { window.responseGate = new Promise(r => { window.release = r; }); };
    window.hold();
    const brief=${JSON.stringify(brief)};
    window.fetch=async path=>{
      const route=path.split('?')[0];
      window.calls.push(route);
      const data={
        '/api/campus/local':{brief,connected:true,courses:${JSON.stringify(courses)},history:[]},
        '/api/campus/profile':{displayName:'示例'},
        '/api/campus/loans':{currentLoanCount:0},
        '/api/campus/notices':{notices:[],total:0},
        '/api/campus/jwc':{notices:[]},
        '/api/campus/news':{notices:[]},
        '/api/campus/card':{balanceCny:window.accountBalance},
        '/api/power/query':{remainingEnergyKwh:100,remainingMoneyCny:40},
        '/api/campus/inbox':{messages:[],unreadMessages:0,unreadEmails:0,todoCount:0}
      }[route];
      if(route==='/api/campus/card'||route==='/api/campus/inbox') await window.responseGate;
      return {ok:true,json:async()=>({ok:true,data})};
    };
  </script>`;
  const probe=`<script nonce="${nonce}">
   addEventListener('load',async()=>{
     const wait=ms=>new Promise(r=>setTimeout(r,ms));
     const warning=()=>document.body.innerText.includes('一卡通余额偏低');
     try{
       const until = async (ready) => {
         for (let n=0; n<60; n++) { if (ready()) return; await wait(10); }
         throw Error('tile refresh timed out');
       };
       const card = () => document.querySelector('#kpiStrip [data-target="wallet"]');
       const inbox = () => document.querySelector('#kpiStrip [data-go="inbox"]');
       await until(() => card()?.classList.contains('updating') && inbox()?.classList.contains('updating'));
       if(!document.querySelector('.tt-block')) throw Error('local render');
       const heights = [card(),inbox()].map(tile => {
         const dots = tile.querySelector('.kpi-wait');
         if (!dots || dots.textContent || dots.children.length !== 3 ||
             dots.offsetHeight > 1.25 * parseFloat(getComputedStyle(dots).fontSize))
           throw Error('oversized loading placeholder');
         return dots.offsetHeight;
       });
       window.release();
       await until(() => !document.querySelector('.tile.updating') && !document.querySelector('#btnRefresh').disabled);
       if(!warning())throw Error('no initial alert');
       if (inbox().querySelector('.kpi-val').textContent !== '0条' ||
           [card(),inbox()].some((tile,i) => Math.abs(tile.querySelector('.kpi-val').offsetHeight-heights[i])>1))
         throw Error('loading changed number line height');
       window.calls.length=0;
       window.accountBalance=100;
       window.hold();
       document.querySelector('#deskUpdates [title="单独刷新校园卡"]').click();
       await until(() => card().classList.contains('updating'));
       if (card().querySelector('.kpi-wait') || !card().querySelector('.kpi-val').textContent.includes('5.00'))
         throw Error('refresh hid cached balance');
       window.release();
       await until(() => !card().classList.contains('updating'));
       if(warning()||window.calls.join(',')!=='/api/campus/card')throw Error('isolated refresh '+window.calls);
       document.body.textContent='progressive passed';
     }catch(e){document.body.textContent=e.message}
   });
  </script>`;
  checkInBrowser(html.replace('</head>',mock+'</head>').replace('</body>',probe+'</body>'),'progressive passed',['--virtual-time-budget=2200']);
});

it('skips auth-only live requests and blocks manual auth retries when session is already expired', { skip: !browser }, () => {
  const html = renderDashboardHtml({ nonce, progressive: true });
  const brief = { ...snapshot.brief, principal: 'fixture' };
  const mock = `<script nonce="${nonce}">
    window.calls = [];
    const brief = ${JSON.stringify(brief)};
    window.fetch = async (path) => {
      const route = path.split('?')[0];
      window.calls.push(route);
      if (route === '/api/campus/local') {
        return { ok: true, json: async () => ({ ok: true, data: { brief, connected: true, courses: ${JSON.stringify(courses)}, history: [] } }) };
      }
      if (route === '/api/session') {
        return { ok: true, json: async () => ({ ok: true, data: { health: 'expired' } }) };
      }
      if (route === '/api/campus/jwc' || route === '/api/campus/news') {
        return { ok: true, json: async () => ({ ok: true, data: { notices: [] } }) };
      }
      return { ok: false, status: 401, json: async () => ({ ok: false, error: { kind: 'unauthenticated', message: 'unauthorized' } }) };
    };
  </script>`;
  const probe = `<script nonce="${nonce}">
    addEventListener('load', async () => {
      await new Promise((r) => setTimeout(r, 350));
      try {
        const forbidden = ['/api/campus/card', '/api/campus/inbox', '/api/power/query', '/api/campus/profile', '/api/campus/loans', '/api/campus/notices'];
        const hit = forbidden.filter((u) => window.calls.includes(u));
        if (hit.length) throw Error('unexpected auth calls: ' + hit.join(','));
        if (!window.calls.includes('/api/session') || !window.calls.includes('/api/campus/jwc')) {
          throw Error('missing expected calls: ' + window.calls.join(','));
        }
        const bar = document.getElementById('loginBar');
        if (!bar || bar.hidden) throw Error('loginBar hidden');
        const retryErrs = document.querySelectorAll('#deskUpdates .desk-error');
        if (retryErrs.length) throw Error('unexpected error pills: ' + retryErrs.length);
        // Manual auth-only retry must also be blocked without firing a 401 request
        const cardBtn = document.querySelector('#deskUpdates [title="单独刷新校园卡"]');
        if (cardBtn) cardBtn.click();
        await new Promise((r) => setTimeout(r, 150));
        if (window.calls.includes('/api/campus/card')) throw Error('manual card retry fired while expired');
        // Mailbox connect toggle must be disabled once session is expired
        const mailToggle = document.querySelector('#mailPanel button');
        if (mailToggle && !mailToggle.disabled) throw Error('mail connect button remained enabled while expired');
        document.body.textContent = 'expired guard passed';
      } catch (e) {
        document.body.textContent = e.message;
      }
    });
  </script>`;
  checkInBrowser(
    html.replace('</head>', mock + '</head>').replace('</body>', probe + '</body>'),
    'expired guard passed',
    ['--virtual-time-budget=1800']
  );
});

it('check-ui-bundle rejects unsafe sinks, Node globals, misspelled names, and uppercase inline style', async () => {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
  const checkerUrl = pathToFileURL(path.join(repoRoot, 'scripts', 'check-ui-bundle.mjs')).href;
  const { verifyDashboardHtml } = (await import(checkerUrl)) as {
    verifyDashboardHtml: (label: string, html: string) => void;
  };
  const validHtml = renderDashboardHtml({ nonce, progressive: true });
  assert.doesNotThrow(() => verifyDashboardHtml('valid', validHtml));

  assert.throws(
    () => verifyDashboardHtml('bad-style', '<!doctype html><html><body><div STYLE="color:red">x</div><script>const a = 1;</script></body></html>'),
    /行内 style/
  );
  assert.throws(
    () => verifyDashboardHtml('bad-innerhtml', '<!doctype html><html><body><script>document.body.innerHTML = "x";</script></body></html>'),
    /innerHTML/
  );
  assert.throws(
    () => verifyDashboardHtml('bad-eval', '<!doctype html><html><body><script>eval("1");</script></body></html>'),
    /eval/
  );
  assert.throws(
    () => verifyDashboardHtml('bad-node-global', '<!doctype html><html><body><script>const x = process.env.HOME;</script></body></html>'),
    /TS(?:2304|2580|2591)/
  );
  assert.throws(
    () => verifyDashboardHtml('bad-init-script', '<!doctype html><html><body><script>missingInitFn();</script><script>const ok = 1;</script></body></html>'),
    /TS2304/
  );
  assert.throws(
    () => verifyDashboardHtml('bad-typo', '<!doctype html><html><body><script>const localVar = 1; console.log(localVra);</script></body></html>'),
    /TS2552/
  );
});

it('keeps zero runtime npm dependencies and synchronized package-lock version', () => {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
  const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8')) as {
    version: string;
    dependencies?: Record<string, string>;
    optionalDependencies?: Record<string, string>;
    peerDependencies?: Record<string, string>;
  };
  const lock = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package-lock.json'), 'utf8')) as {
    version: string;
    packages?: Record<string, { version?: string }>;
  };
  assert.equal(Object.keys(pkg.dependencies ?? {}).length, 0, 'dependencies must stay empty');
  assert.equal(pkg.optionalDependencies, undefined, 'optionalDependencies must not be set');
  assert.equal(pkg.peerDependencies, undefined, 'peerDependencies must not be set');
  assert.equal(lock.version, pkg.version, 'package-lock.json root version must match package.json');
  assert.equal(lock.packages?.['']?.version, pkg.version, 'package-lock.json root package version must match package.json');
});

const demoDeps = {
  auth: {
    getState: () => ({}),
    http: { useWebVpn: true },
    getCachedSemesters: () => null,
    store: { loadAcademicCache: () => ({}) },
    cookies: { hasCookie: () => false },
  },
  life: { getNextBusSchedule: () => ({ nowBeijing:'08:00', dayType:'weekday', departures:[] }) },
} as unknown as UiServerDeps;

it('opens a split desktop session under strict CSP and requests only the selected features', {skip: !browser}, async () => {
  const ui = await startUiServer(demoDeps, {port:0, mode:'demo'});
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'uestc-web-client-'));
  try {
    const paths: string[] = [];
    ui.server.on('request', req => paths.push(new URL(req.url!, ui.baseUrl).pathname));
    const {stdout} = await promisify(execFile)(browser!, [
      '--headless=new', '--disable-gpu', '--disable-background-networking', '--no-first-run',
      '--no-default-browser-check', '--user-data-dir=' + dir, '--window-size=1024,768',
      '--virtual-time-budget=5000', '--dump-dom', ui.launchUrl + '#/grade',
    ], {encoding:'utf8', windowsHide:true, timeout:60000, maxBuffer: 4 * 1024 * 1024});
    assert.equal(stdout.split('<section class="grade-term">').length - 1, 2);
    assert.ok(stdout.includes('class="grade-analysis"'));
    assert.ok(stdout.includes('data-ext-mounted="1"'));
    assert.ok(stdout.indexOf('class="grade-controls"') < stdout.indexOf('培养方案完成度审计'));
    const loaded = paths.filter(p => p.startsWith('/assets/ui/')).map(p => p.split('/').at(-1)?.split('.')[0]);
    assert.deepEqual(loaded.sort(), ['campus','campusExtensions','degree']);
  } finally {
    await ui.close();
    fs.rmSync(dir, {recursive:true,force:true,maxRetries:5});
  }
});

function exerciseWorkspace(code: string, width = 1440, setup = '', useFrame = false) {
  const now = new Date('2026-12-23T00:00:00Z');
  const fixtures = Object.fromEntries(['dashboard', 'session', 'campus/terms', 'campus/grades',
    'campus/plan', 'campus/courses', 'campus/bills'].map(path => [
      '/api/' + path, demoQuery(new URL('http://localhost/api/' + path), demoDeps, now)
    ]));
  const html = renderDashboardHtml({nonce, demo:true});
  const mock = `<script nonce="${nonce}">
    const RealClock = Date;
    window.Date = class extends RealClock {
      static now() { return ${+now}; }
      constructor(...args) { super(...(args.length ? args : [Date.now()])); }
    };
    const pages = ${JSON.stringify(fixtures)};
    const dashboard = pages['/api/dashboard'];
    const ok = data => new Response(JSON.stringify({ok:true, data}));
    const requests = [];
    window.fetch = async (url, options) => {
      const req = new URL(url, 'http://localhost/');
      requests.push(req.pathname);
      if (req.pathname === '/api/selection') {
        const op = req.searchParams.get('op');
        return ok(op === 'open' || op === 'check' ? {owner:'demo'} : pages['/api/campus/' + op]);
      }
      return ok(pages[req.pathname] || {});
    };
    ${setup}
  </script>`;
  const probe = `<script nonce="${nonce}">
    window.addEventListener('load', async () => {
      const field = id => document.getElementById(id);
      const q = (selector, parent=document) => parent.querySelector(selector);
      const button = (name, parent=document) => [...parent.querySelectorAll('button')].find(b => b.textContent.trim()===name);
      const delay = ms => new Promise(done=>setTimeout(done,ms));
      const expect = (ok, msg) => { if (!ok) throw Error(msg); };
      const ready = async (test, msg) => {
        for (let n=0;n<100;n++) { if(test()) return; await delay(15); }
        throw Error(msg);
      };
      try {
        await ready(()=>window.__uestcState?.brief && !field('btnRefresh').disabled,'dashboard not ready');
        ${code}
        window.parent.document.body.textContent = 'workspace passed';
      } catch(e) { window.parent.document.body.textContent=e.message; }
    });
  </script>`;
  const page=html.replace('</head>', mock+'</head>').replace('</body>', probe+'</body>');
  // Chromium on Windows clamps the outer width to more than 500px. A same-origin
  // frame gives the dashboard a real phone viewport with the same mock responses.
  const rendered=useFrame
    ? '<!doctype html><body><iframe width="'+width+'" height="820" srcdoc="'+
      page.replaceAll('&','&amp;').replaceAll('"','&quot;')+'"></iframe></body>'
    : page;
  checkInBrowser(rendered, 'workspace passed',
    ['--window-size='+width+',900','--virtual-time-budget=6000']);
}

it('navigates the campus calendar within a dialog without changing dates on cancel', {skip:!browser}, () => {
  exerciseWorkspace(`
    const parent = field('exportDialog'), date = field('firstMonday');
    field('exportDate').hidden = false;
    parent.showModal();
    date.min = '2027-12-20';
    date.max = '2028-03-03';
    date.value = '2028-01-31';
    const events = [];
    date.oninput = () => events.push('input');
    date.onchange = () => events.push('change');
    const key = key => document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true}));
    date.click();
    const calendar = q('.campus-cal[open]');
    expect(calendar && q('[aria-selected=true]',calendar)===document.activeElement,'selected date focus');
    expect(q('.cal-today',calendar).disabled,'outside range');
    key('PageDown');
    expect(document.activeElement.dataset.date==='2028-02-29','clamp leap day');
    key('ArrowRight');
    expect(document.activeElement.dataset.date==='2028-03-01' && q('.cal-nav:last-child',calendar).disabled,'cross month');
    expect(q('[data-date="2028-03-04"]',calendar).disabled,'upper bound');
    key('Escape');
    expect(parent.open && !q('.campus-cal') && date.value==='2028-01-31' && !events.length && document.activeElement===date,'cancel');
    date.click();
    q('.cal-title').click();
    q('.cal-nav').click();
    expect(q('[data-date="2027-11"]').disabled,'lower bound');
    q('[data-date="2027-12"]').click();
    q('[data-date="2027-12-21"]').click();
    expect(date.value==='2027-12-21' && events.join(',')==='input,change','selected date');
    date.click();
    q('.cal-clear').click();
    expect(!date.value && events.join(',')==='input,change,input,change','clear');
    date.click();
    parent.close();
    await ready(()=>!q('.campus-cal'),'orphaned popup');
  `,390);
});

it('keeps commute edits across a clock tick and plans by day from the selected campus', {skip:!browser}, () => {
  exerciseWorkspace(`
    button('查看班车',field('dayGuide')).click();
    const plan = field('tripPlan'), mins = q('.trip-time input',plan);
    expect(field('view-bus').classList.contains('active') && document.activeElement===plan,'commute link');
    const tomorrow = () => q('.trip-day[data-day="2026-12-24"] .trip-advice',plan).textContent;
    const campus = q('[data-direction=sh-qsh]',plan);
    campus.click();
    mins.value = '46';
    mins.dispatchEvent(new Event('input'));
    Date.now = () => RealClock.parse('2026-12-23T08:01:00+08:00');
    document.dispatchEvent(new Event('visibilitychange'));
    expect(mins.isConnected && mins.value==='46' && campus.getAttribute('aria-pressed')==='true','lost edits');
    q('.trip-run',plan).click();
    expect(q('.trip-day[open] .trip-advice',plan).textContent.includes('时间冲突'),'no reachable departure');
    expect(tomorrow().includes('同校区'),'same campus');
    q('[data-direction=qsh-sh]',plan).click();
    expect(!q('.trip-course',plan),'old advice');
    q('.trip-run',plan).click();
    expect(tomorrow().includes('建议 08:30 发车'),'cross campus');
    const holiday = q('input[type=date]',plan);
    holiday.scrollIntoView({block:'center',behavior:'instant'});
    holiday.click();
    const calendar = q('.campus-cal[open]');
    expect(calendar && q('[aria-current=date]',calendar)?.dataset.date==='2026-12-23','Beijing today');
    q('[data-date="2026-12-24"]',calendar).click();
    expect(holiday.value==='2026-12-24' && !q('.trip-course',plan),'holiday preview');
    q('.trip-run',plan).click();
    expect(tomorrow().includes('建议 09:30 发车'),'holiday schedule');
    q('.trip-day summary',plan).click();
    Date.now = () => RealClock.parse('2026-12-23T08:02:00+08:00');
    document.dispatchEvent(new Event('visibilitychange'));
    expect(!q('.trip-day',plan).open,'reopened day');
    document.documentElement.classList.add('private');
    expect(!q('.trip-planner',plan).offsetWidth && q('.trip-private',plan).offsetWidth,'private trip details');
  `,390);
});

it('keeps the service directory, weekly preview and visible navigation in sync', {skip:!browser}, () => {
  for (const width of [390, 1440]) exerciseWorkspace(`
    const tab = id => q('#mainNav [data-view="' + id + '"]');
    const tabs = () => [...field('mainNav').querySelectorAll('button')].filter(b => b.offsetWidth);
    const mobile = innerWidth <= 860;
    expect(mobile ? tabs().length === 4 : !!q('#mainNav .nav-section'), 'navigation groups');
    const dates = field('overviewWeek');
    expect(dates.children.length === 7, 'missing dates');
    q('button:not(.is-today)', dates).click();
    expect(field('returnDay').textContent === '回到今天', 'day preview');
    field('returnDay').click();
    expect(q('.is-today', dates).getAttribute('aria-pressed') === 'true', 'reset day');
    field('allServices').click();
    const input = field('directorySearch');
    const search = text => { input.value = text; input.dispatchEvent(new Event('input')); };
    search('不存在的服务');
    expect(!field('directoryEmpty').hidden, 'missing empty state');
    search('校车');
    expect(!q('[data-destination=bus]').hidden, 'missing bus match');
    input.dispatchEvent(new KeyboardEvent('keydown', {key:'Enter',bubbles:true}));
    expect(!field('serviceDirectory').open && field('main').dataset.page === 'bus', 'bus route');
    expect(tabs().includes(tab('bus')) && field('view-bus').contains(field('routes')), 'bus placement');
    tab('today').click();
    expect(!mobile || (tabs().length === 4 && tabs().includes(tab('inbox'))), 'default slots restored');
    field('allServices').click();
    expect(!input.value && !q('[data-destination=room]').hidden, 'stale directory search');
    q('[data-destination=room]').click();
    expect(field('campusDesk').open && !field('serviceDirectory').open, 'tool did not open');
  `, width);
});

for (const width of [340, 390, 1440]) it('opens on the current or next period in 品 C, with explicit fallback and no stale results '+width, {skip:!browser},()=>{
  exerciseWorkspace(`
    const root=field('deskContent');
    const names=()=>Array.from(root.querySelectorAll('.rf-card-head strong'),e=>e.textContent).join(',');
    const room=()=>q('button[data-desk="room"]').click();
    room();
    await ready(()=>q('.rf-card'), '品 C not loaded');
    expect(names()==='品学楼 C101,品Ｃ２０２,品学楼（C区）303','aliases '+names());
    expect(roomRequests.length===1 && roomRequests[0]==='2026-12-23/1-1','default time');
    expect(q('.rf-periods [aria-pressed=true]').firstChild.textContent==='1','period selection');
    expect(q('.rf-strip').children.length===12,'compact strip');
    await delay(420);
    for(const e of [root,...root.querySelectorAll('.rf-fields,.rf-actions,.rf-filter,.rf-tabs,.rf-card,.rf-panel')])
      expect(e.scrollWidth<=e.clientWidth+2, 'overflow '+e.className+' '+e.scrollWidth+'/'+e.clientWidth);
    for(const el of root.querySelectorAll('.rf-fields .cselect-label'))
      expect(el.scrollWidth<=el.clientWidth+1, 'truncated period '+el.textContent);
    q('.rf-star').click();q('.rf-tabs [data-scope=fav]').click();
    expect(names()==='品学楼 C101','favorite filter');
    q('.rf-tabs [data-scope=all]').click();
    expect(names().endsWith(',品学楼A101,立人楼C203'),'building order '+names());
    const input=q('.rf-keyword input');
    input.value='品C2';input.dispatchEvent(new Event('input'));
    expect(names()==='品Ｃ２０２'&&roomRequests.length===1,'local filter');
    q('.rf-tabs [data-scope=c]').click();
    q('.rf-periods button:nth-child(6)').click();
    await ready(()=>button('查看全部教室',root),'empty C');
    expect(!names() && roomRequests[1]==='2026-12-23/6-6','incorrect scope fallback');
    button('查看全部教室',root).click();
    expect(names()==='立人楼C203','expand all');
    Date.now=()=>RealClock.parse('2026-12-23T22:46:00+08:00');
    room();
    await ready(()=>q('.rf-card'), 'tomorrow missing');
    expect(roomRequests[2]==='2026-12-24/1-1','day rollover');
    q('select[aria-label=开始节次]').value='4';
    q('select[aria-label=开始节次]').dispatchEvent(new Event('change'));
    expect(!names() && q('select[aria-label=结束节次]').value==='4','stale results');
  `,width,`
    const originalFetch=window.fetch, roomRequests=[];
    window.fetch=async(url,options)=>{
      const u=new URL(url,'http://localhost/');
      if(u.pathname!=='/api/campus/rooms')return originalFetch(url,options);
      const span=u.searchParams.get('sections');
      roomRequests.push(u.searchParams.get('date')+'/'+span);
      const names=span==='6-6'?['立人楼C203']:['品学楼A101','品学楼 C101','品Ｃ２０２','品学楼（C区）303','立人楼C203'];
      return ok({rooms:names.map(name=>({'教室名称':name,'校区':'清水河','状态':'未排课','有课节次':'3,4'}))});
    };
  `);
});

it('applies custom filters immediately and keeps keyboard navigation in the active dialog', {skip:!browser}, () => {
  exerciseWorkspace(`
    q('#mainNav [data-view="inbox"]').click();
    const filter = field('feedFilter');
    await ready(()=>q('#feedFilter ~ .cselect-trigger') && q('#campusFeed .feed-row'), 'feed not ready');
    const events = [];
    for (const type of ['input','change']) filter.addEventListener(type, () => events.push(type));
    filter.nextElementSibling.click();
    q('#feedFilter ~ .cselect-menu [data-value="mail"]').click();
    expect(filter.value==='mail' && events.join()==='input,change', 'filter events');
    expect(!q('#campusFeed .feed-row'), 'stale notices in mail filter');

    q('#mainNav [data-view="today"]').click();
    q('button[data-desk="room"]').click();
    const selector = '#campusDesk select[aria-label="结束节次"]';
    await ready(()=>q(selector + ' ~ .cselect-trigger'), 'room form not ready');
    const period = q(selector);
    const trigger = period.nextElementSibling;
    const menu = field(trigger.getAttribute('aria-controls'));
    const key = key => trigger.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true}));
    await delay(450);
    key('Enter');
    await delay(300);
    const anchor = trigger.getBoundingClientRect(), list = menu.getBoundingClientRect();
    expect(list.width>0 && Math.abs(anchor.left-list.left)<6 && list.right<=innerWidth, 'misplaced room menu');
    key('ArrowDown');
    expect(field(trigger.getAttribute('aria-activedescendant')).dataset.value==='2', 'missing active period');
    key('Enter');
    expect(period.value==='2' && trigger.getAttribute('aria-expanded')==='false', 'keyboard selection');
    key('Enter');
    expect(!key('Escape') && field('campusDesk').open && trigger.getAttribute('aria-expanded')==='false',
      'escape should only dismiss the menu');
  `, 2560);
});

it('reports failed, partial and successful pull refreshes separately', {skip:!browser}, () => {
  exerciseWorkspace(`
    const indicator = field('pullRefresh');
    const send = (type, y) => {
      const event = new Event(type,{bubbles:true,cancelable:true});
      Object.defineProperty(event,'touches',{value:y?[{clientX:110,clientY:y}]:[]});
      field('main').dispatchEvent(event);
    };
    const pull = async (status, message) => {
      await ready(()=>!indicator.classList.contains('active'), 'previous pull still visible');
      window.scrollTo(0,0);
      send('touchstart',80);
      send('touchmove',400);
      send('touchend',0);
      await ready(()=>indicator.classList.contains(status), 'missing outcome ' + message);
      expect(indicator.textContent.includes(message), 'incorrect refresh text ' + indicator.textContent);
      expect(indicator.classList.contains('done') === (status==='done'), 'incorrect success mark');
    };
    const fetchDemo = window.fetch;
    window.fetch = async () => { throw Error('offline'); };
    await pull('incomplete','更新未完成');
    window.fetch = fetchDemo;
    dashboard.brief.degraded = ['power(unavailable)'];
    await pull('incomplete','部分数据未更新');
    dashboard.brief.degraded = [];
    await pull('done','校园数据已更新');
  `, 390);
});

it('keeps week, month and filters across reloads and locates the next class on mobile', {skip:!browser}, () => {
  exerciseWorkspace(`
    if (!sessionStorage.getItem('again')) {
      q('[data-view="schedule"]').click();
      expect(!field('singleDay').hidden && field('singleDay').value === '3','mobile day default');
      expect(q('.day-plan').textContent.includes('08:30–10:05'),'class hours');
      field('btnNextWeek').click();
      q('#examFilter [value="pending"]').click();
      field('btnExamView').click();
      field('btnNextExamMonth').click();
      sessionStorage.setItem('again',field('examMonthLabel').textContent);
      location.reload();
      await new Promise(()=>{});
    }
    expect(field('main').dataset.page==='schedule','restored page');
    expect(field('weekIndicator').textContent.includes('9'),'restored week');
    expect(!field('examMonthNav').hidden && q('#examFilter :checked').value === 'pending','restored exam view');
    expect(field('examMonthLabel').textContent===sessionStorage.getItem('again'),'restored month');
    q('[data-view=today]').click();
    history.back();
    await ready(()=>field('main').dataset.page==='schedule','back button');
    history.forward();
    await ready(()=>field('main').dataset.page==='today','forward button');
    field('topQuery').click();
    const input = q('[aria-label="全局搜索"]');
    input.value='党员培训'; input.dispatchEvent(new Event('input'));
    const external = q('#deskContent a.site-result');
    expect(external?.href === 'https://dyjbpx.uestc.edu.cn/dyuser/#/home/index' && external.rel.includes('noopener')
      && external.target === '_blank', 'training portal route');
    input.value='数据结构'; input.dispatchEvent(new Event('input'));
    q('#deskContent .desk-line').click();
    expect(field('weekIndicator').textContent.includes('8'),'nearest week');
    expect(field('singleDay').value==='4' && q('#ttContainer .located')?.textContent.includes('数据结构'),'focused lesson');
    expect(!location.hash.includes('数据结构'),'URL leaked search text');
    field('focusWeek').click();
    expect(document.documentElement.classList.contains('week-only') && field('termExams').inert,'focus mode');
    window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}));
    expect(!document.documentElement.classList.contains('week-only') && !field('termExams').inert,'leave focus mode');
  `,390);
});

it('organizes global search, narrows matches and opens the selected destination', {skip:!browser}, () => {
  exerciseWorkspace(`
    window.dispatchEvent(new KeyboardEvent('keydown',{key:'k',ctrlKey:true}));
    const all = selector => [...document.querySelectorAll('#deskContent ' + selector)];
    const input = q('[aria-label="全局搜索"]');
    const type = value => { input.value=value; input.dispatchEvent(new Event('input')); };
    const press = (key,options={}) => input.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true,...options}));
    expect(input===document.activeElement && all('.finder-quick button').length===4,'search shortcuts');
    const [tools,campus,sites] = all('.finder-choices button');
    expect(tools.getAttribute('aria-pressed')==='true' && all('.finder-grid button').length===21 && ['成长中心','宿舍账本'].every(t=>all('.finder-grid button').some(b=>b.textContent.includes(t))) && all('.finder-grid button').some(b=>b.textContent.includes('课程知识库')),'tool list');
    tools.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight'}));
    expect(document.activeElement===campus && all('.finder-grid button').length===10,'page navigation');
    sites.click();
    expect(all('.finder-grid a').every(a=>a.target==='_blank' && a.rel.includes('noopener'))
      && all('.finder-grid a').length>=7,'external links');
    const before=requests.length;
    type('数据结构');
    expect(q('.finder-list mark')?.textContent==='数据结构','keyword highlighting');
    q('.finder-filters [data-scope="日程"]').click();
    press('ArrowDown');
    expect(document.activeElement===q('.finder-groups [data-scope="日程"] button'),'skip filtered results');
    press('Escape');
    expect(!input.value && q('.finder-home') && document.activeElement===input,'clear to home');
    type('检索演示');
    expect(all('.finder-list button').length===6,'initial batch');
    q('.finder-more').click();
    expect(all('.finder-list button').length===9 && q('.finder-more').hidden,'remaining matches');
    type('不会匹配的内容');
    q('.finder-empty button').click();
    expect(!input.value && requests.length===before,'local search and reset');
    type('添加日程');
    press('Enter',{isComposing:true});
    expect(q('.finder-input'),'do not submit composing input');
    press('Enter');
    expect(q('#taskForm input[type=date]')?.value==='2026-12-23','new task defaults to today');
    field('topQuery').click();
    const grades = q('[aria-label="全局搜索"]');
    grades.value='成绩：数据结构';
    grades.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));
    expect(q('#deskContent .grade-search input')?.value==='数据结构','all-term grade shortcut');
  `,390,`
    dashboard.brief.notices=Array.from({length:9},(_,i)=>({
      id:'demo'+i,title:'检索演示 '+i,department:'演示',publishTime:'2026-12-23'
    }));
  `);
});

it('groups the grade workspace by task, shares the local filter and preserves forecasts', {skip:!browser}, () => {
  exerciseWorkspace(`
    q('[data-view=grade]').click();
    await ready(()=>q('.grade-term') && q('.marks-options'),'grade workspace');
    const tab = id => q('[data-grade-view='+id+']');
    const openTerms = () => document.querySelectorAll('.marks-list .grade-term > details[open]').length;
    const visible = css => !!q(css)?.getClientRects().length;
    const count = requests.filter(path=>path==='/api/campus/grades').length;
    expect(openTerms()===1 && !visible('#gradeServices'),'default panel');
    q('.marks-all').click();
    expect(openTerms()===2,'expand all');
    q('.marks-all').click();
    expect(openTerms()===0,'collapse all');
    const search = q('.grade-search input');
    search.value='DEMO';
    search.dispatchEvent(new Event('input'));
    expect(openTerms()===2,'matching semesters');
    tab('scores').focus();
    tab('scores').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}));
    expect(visible('.grade-analysis') && !visible('.marks-list') && !visible('.marks-all') &&
      visible('.marks-insight') && document.activeElement===tab('analytics'),'keyboard view change');
    q('.deep-grades summary').click();
    await ready(()=>q('.gd-grid svg.score-radar'),'radar');
    tab('simulate').click();
    const inputs=q('.marks-calc').querySelectorAll('input');
    [3,90,3.1,30].forEach((v,i)=>inputs[i].value=v);
    inputs[3].dispatchEvent(new Event('input',{bubbles:true}));
    expect(q('.marks-calc').textContent.includes('3.40'),'whole credit forecast');
    const before=requests.length;
    tab('services').click();
    q('.marks-options button:last-child').click();
    expect(visible('#gradeServices') && !visible('.marks-filters') &&
      q('.marks-services [data-jump-label]:not([hidden])').dataset.jumpLabel==='选课与重修','on-demand services');
    expect(requests.length===before,'automatic lookup');
    tab('simulate').click();
    expect(inputs[3].isConnected && inputs[3].value==='30' && !visible('#gradeServices'),'forecast reset');
    tab('scores').click();
    expect(visible('.grade-term') && openTerms()===2 && search.value==='DEMO','search lost');
    expect(requests.filter(path=>path==='/api/campus/grades').length===count,'extra grade request');
    document.documentElement.classList.add('private');
    expect(!visible('.marks-work') && visible('.marks-private'),'private grades');
  `,390);
});

it('retains previous grades after cancellation and opens a degree gap in the planner', {skip:!browser}, () => {
  exerciseWorkspace(`
    q('[data-view=grade]').click();
    await ready(()=>q('.grade-term'),'grade term list');
    const saved = window.fetch;
    window.fetch=(url,options)=>url.startsWith('/api/campus/grades?') ? new Promise(resolve =>
      setTimeout(()=>resolve(ok({items:[]})),1000)) : saved(url,options);
    button('刷新成绩').click();
    await ready(()=>button('取消成绩查询'),'cancellable read');
    button('取消成绩查询').click();
    await delay(1100);
    expect(q('.grade-term') && field('deskContent').textContent.includes('保留上次成功结果'),'late result replaced grades');
    button('学业规划中心').click();
    await ready(()=>q('.degree-switch'),'degree switch');
    button('未修清单').click();
    await ready(()=>q('.degree-row')?.offsetWidth,'degree list');
    expect(q('.degree-row').textContent.includes('已满足先修'),'known prerequisite');
    button('去选课规划',q('.degree-row')).click();
    await ready(()=>q('dialog[open]')?.textContent.includes('演示专业'),'degree transfer to planner');
    const panel = q('dialog[open]');
    expect([...panel.querySelectorAll('input')].some(i=>i.value==='微积分（示例开课）'),'prefilled course');
  `);
});

it('plans with authorised DeepSeek summaries only on request, falls back and discards stale replies', {skip:!browser},()=>{
  exerciseWorkspace(`
    q('[data-view=grade]').click();
    await ready(()=>button('学业规划中心'),'grade actions');
    button('学业规划中心').click();
    const term = () => q('select[aria-label="规划学期"]');
    await ready(()=>term()?.options.length>1,'term options');
    const go = q('.advisor-go'), output = q('.advisor-output');
    const run = async () => {
      go.click();
      await ready(()=>!go.disabled,'generation stuck');
    };
    expect(!asked.length && !lookups.length,'unexpected prefetch');
    const target = q('input[aria-label="目标绩点"]');
    target.value='3.7';
    target.dispatchEvent(new Event('input',{bubbles:true}));
    await run();
    expect(lookups[0]==='1' && asked.length===1,'no model request: '+q('.advisor-status').textContent);
    const data = asked[0];
    expect(data.context.includes('目标绩点 3.7') && data.context.includes('微积分') &&
      data.context.includes('待确认 · 文化鉴赏') && data.context.includes('5 学分，尚未认定'),'wrong context');
    expect(!/演示同学|local-demo-only|不应发送|其他学期|验证码/.test(data.context),'unrelated data');
    expect(output.textContent.includes('先巩固微积分') && !q('img',output),'unsafe reply');
    const choose = id => {
      term().value=id;
      term().dispatchEvent(new Event('change',{bubbles:true}));
    };
    choose('2');
    expect(!output.childElementCount,'stale view');
    await run();
    expect(lookups[1]==='2' && output.textContent.includes('课表未获取') &&
      !output.textContent.includes('已选 1 门') && asked.length===1,'missing schedule');
    choose('1');
    config.analyze=false;
    await run();
    expect(asked.length===1 && output.textContent.includes('已选 1 门'),'unauthorised sharing');
    config.analyze=true;
    config.enabled=false;
    await run();
    expect(asked.length===1 && q('.advisor-status').textContent.includes('本地规划'),'disabled assistant');
    config.enabled=true;
    responseMode='insufficient';
    await run();
    expect(q('#assistantCredit[open]') && button('查看本地规划'),'balance fallback');
    button('查看本地规划').click();
    expect(field('campusDesk').open && output.textContent.includes('已选 1 门'),'lost local plan');
    responseMode='slow';
    go.click();
    await ready(()=>!!release,'delayed answer');
    choose('2');
    release();
    await ready(()=>!go.disabled,'waiting for earlier request');
    expect(!output.childElementCount,'earlier term leaked');
    q('.advisor-settings').click();
    expect(!field('campusDesk').open && !field('assistantSettings').hidden,'settings shortcut');
  `,390,`
    delete dashboard.mode;
    const asked=[], lookups=[], config={enabled:true,analyze:true,configured:true};
    let responseMode='answer',release;
    const previousFetch=window.fetch;
    window.fetch=async (url, options)=>{
      const req = new URL(url,'http://localhost/');
      if (req.pathname==='/api/campus/elect-results') {
        const semesterId=req.searchParams.get('term');
        lookups.push(semesterId);
        return ok({semesterId,scheduleRead:semesterId==='1',otherCourses:[{courseName:'其他学期'}],items:[
          {courseName:'微积分（示例开课）',courseNo:'CS1001.01',status:'selected',teacher:'不应发送'},
          {courseName:'文化鉴赏',courseNo:'DEMO10.03',status:'pending'},
          {courseName:'演示同学 local-demo-only',courseNo:'XX.02',status:'review'},
          {courseName:'验证码',courseNo:'XX.05',status:'review'}
        ]});
      }
      if (req.pathname==='/api/assistant') {
        const body=JSON.parse(options.body);
        if (body.op==='status') return ok(config);
        asked.push(body);
        if(responseMode==='insufficient') return ok({insufficientBalance:true,enabled:false});
        if(responseMode==='slow') await new Promise(resolve=>release=resolve);
        return ok({answer:'先巩固微积分<img>'});
      }
      return previousFetch(url,options);
    };
  `);
});

it('separates degree credit progress from audit, filters gaps and updates GPA estimates', {skip:!browser},()=>{
  exerciseWorkspace(`
    q('[data-view=grade]').click();
    await ready(()=>button('学业规划中心'),'grade actions');
    button('学业规划中心').click();
    await ready(()=>q('.degree-info'),'degree data');
    const enter = (selector, value) => {
      const el=q(selector);
      el.value=value;
      el.dispatchEvent(new Event('input'));
    };
    const visible = () => [...document.querySelectorAll('.degree-module:not([hidden])')];
    expect(q('.degree-ring').textContent.includes('75%') && q('.degree-audit').textContent.includes('未通过'),'audit');
    expect(visible().length===6 && !q('.degree-module:last-child [role=progressbar]'),'unknown requirement');
    const colors = visible().map(row => getComputedStyle(row.querySelector('.degree-module-id')).backgroundColor);
    expect(new Set(colors).size===5 && colors[4]===colors[5],'distinct module levels and consistent siblings');
    q('.degree-gap').click();
    expect(visible().length===2 && visible().some(row=>row.textContent.includes('缺1门')),'missing courses');
    enter('.degree-search input','基础');
    expect(visible().length===1 && visible()[0].textContent.includes('0 / 8'),'zero earned');
    enter('[aria-label="目标绩点"]','3.6');
    expect(q('.degree-result').textContent==='3.900','target GPA');
    enter('[aria-label="剩余计绩学分"]','0');
    expect(q('.degree-result').textContent==='—' && q('.degree-forecast').textContent.includes('大于零'),'zero left');
    button('未修清单').click();
    expect(q('.degree-modules').hidden && !q('.degree-courses').hidden,'course panel');
    q('.degree-filter [data-filter=ready]').click();
    expect(document.querySelectorAll('.degree-row').length===1,'prerequisite filter');
    enter('.degree-course-search input','no match');
    expect(q('.degree-course-empty'),'no matches');
    button('重置筛选').click();
    expect(document.querySelectorAll('.degree-row').length===3,'reset course filter');
    button('各模块完成度').click();
    expect(visible().length===1 && q('.degree-search input').value==='基础','preserve filters');
    document.documentElement.classList.add('private');
    expect(!q('.degree-info').offsetWidth && q('.degree-private').offsetWidth,'private degree');
  `,390,`
    const plan = pages['/api/campus/plan'];
    Object.assign(plan.summary,{earnedCredits:90,requiredCredits:120,gpa:'3.5',auditResult:'未通过'});
    plan.groups = [
      {title:'一 通识',earnedCredits:'12',requiredCredits:'12',gapNote:'是'},
      {title:'(一) 公共课',earnedCredits:'8',requiredCredits:'8',gapNote:'缺1门'},
      {title:'1 专业基础',earnedCredits:'0',requiredCredits:'8',gapNote:'缺8分'},
      {title:'1.1 待核对',earnedCredits:'',requiredCredits:'',gapNote:''},
      {title:'1.1.1 专业方向',earnedCredits:'1',requiredCredits:'1',gapNote:'是'},
      {title:'1．1．2 选修方向',earnedCredits:'',requiredCredits:'',gapNote:''},
    ];
  `);
});

it('keeps each inbox channel independent and filters loaded titles without sending read receipts', {skip:!browser}, () => {
  exerciseWorkspace(`
    q('[data-view=inbox]').click();
    const view = field('view-inbox');
    const channel = key => q('.feed-channels [aria-controls="'+key+'"]',view).click();
    const quick = key => q('[data-feed-scope="'+key+'"]',view).click();
    const list = () => view.querySelectorAll('.feed-row');
    expect(view.querySelectorAll('.feed-channels button').length===6 && list().length===6,'six channels and page limit');
    expect(q('.feed-highlight') && !field('noticeDialog').open,'passive digest');
    q('.feed-organize input').click();
    expect(!q('.feed-batch').hidden && view.querySelectorAll('.feed-check:checked').length===6,'page select');
    button('批量星标',view).click();
    quick('stars');
    expect(list().length===6 && q('.feed-pages').hidden,'starred selection');
    q('.feed-archive').click();
    quick('archive');
    expect(list().length===1,'archive filter');
    q('.feed-archive').click();
    expect(list().length===0 && q('#campusFeed.feed-empty .feed-nothing'),'restore from archive');
    quick('unread');
    const search = q('.feed-search input');
    search.value='公告 7';
    search.dispatchEvent(new Event('input'));
    expect(list().length===1 && q('.feed-open').textContent.includes('公告 7'),'search in unread');
    for (const id of ['campusInbox','allNotices','feedGraduate','feedLectures','feedPopular','campusFeed']) {
      channel(id);
      expect(view.querySelectorAll('.feed-channel:not([hidden])').length===1 && !field(id).hidden,'channel '+id);
    }
    expect(search.value==='公告 7' && list().length===1,'kept search');
    expect(!requests.some(r=>['/api/notice/detail','/api/inbox/read','/api/mail/seen','/api/campus/hot'].includes(r)),'unexpected read');
    q('.feed-highlight').click();
    await ready(()=>field('noticeBody').textContent.includes('测试正文'),'read selected title');
    expect(q('#noticeDialog:modal') && requests.filter(r=>r==='/api/notice/detail').length===1,'mobile dialog');
    field('closeNotice').click();
    expect(!field('noticeDialog').open && !list().length,'unread count');
    q('[data-view=today]').click();
    q('[data-target=allNotices]').click();
    expect(!field('allNotices').hidden && field('campusFeed').hidden,'notice anchor');
    q('[aria-controls=noticeMore]').click();
    expect(!field('noticeMore').hidden,'advanced filters');
    q('[data-view=today]').click();
    q('#kpiStrip [data-go=inbox]').click();
    expect(!field('campusInbox').hidden && field('allNotices').hidden,'inbox anchor');
    expect(document.documentElement.scrollWidth<=innerWidth+1,'inbox horizontal overflow');
  `,390,`
    dashboard.brief.notices=Array.from({length:8},(_,i)=>({id:String(i+1),title:'公告 '+i,publishTime:'2026-12-23'}));
    pages['/api/notice/detail']={id:'8',parts:[{text:'测试正文'}]};
  `);
});

it('combines duplicate notices, snoozes without marking read and keeps desktop reading inline', {skip:!browser}, () => {
  exerciseWorkspace(`
    q('[data-view=inbox]').click();
    expect(q('.feed-open')?.textContent.includes('合并 2 条'),'duplicate notification');
    expect(!requests.includes('/api/notice/detail'),'no prefetch');
    q('.feed-later').click();
    expect(!q('.feed-open') && !requests.includes('/api/notice/detail'),'unopened snooze');
    field('feedFilter').value='later';
    field('feedFilter').dispatchEvent(new Event('input'));
    expect(q('.feed-open'),'later list');
    q('.feed-later').click();
    field('feedFilter').value='all';
    field('feedFilter').dispatchEvent(new Event('input'));
    q('.feed-open').click();
    await ready(()=>field('noticeBody').textContent.includes('演示正文'),'notice body');
    expect(q('#feedReader #noticeDialog[open]') && !q('#noticeDialog:modal'),'inline preview');
    q('[data-view=today]').click();
    expect(!field('noticeDialog').open,'reader close');
  `,1440,`
    dashboard.brief.notices.push({...dashboard.brief.notices[0],id:'2',source:'学生事务'});
    pages['/api/notice/detail'] = {id:'1', parts:[{text:'演示正文'}]};
  `);
});

it('does not turn an incomplete automatic or partial exam response into a captcha prompt', {skip: !browser}, () => {
  exerciseWorkspace(`
    const status = field('schoolStatus');
    expect(!status.hidden && status.textContent.includes('HTTP 202'),'auto error missing');
    expect(!status.textContent.includes('验证') && !q('#schoolStatus a'),'unexpected auto captcha');
    field('btnSync').click();
    await ready(()=>!field('btnSync').disabled && !field('problem').hidden,'partial feedback');
    expect(field('problem').textContent.includes('HTTP 202'),'missing outcome');
    expect(!q('#problem a') && !field('problem').textContent.includes('验证'),'partial response mislabeled');
    expect(field('syncReport').textContent.includes('已同步 2 条'),'partial course count');
    expect(requests.filter(p=>p==='/api/eams/sync').length===1,'unexpected replay');
  `, 1440, `
    delete dashboard.mode;
    dashboard.academic={autoSync:true,mode:'direct',http202:'incomplete',message:'暂未取得完整数据（HTTP 202）'};
    pages['/api/eams/sync']={semesterId:'42', coursesSynced:2, examsSynced:0, http202:'incomplete',
      warnings:['考表同步失败：暂未取得完整数据（HTTP 202）']};
  `);
});

it('links classroom gaps, cross-campus trips, sync recovery and the account change journal', {skip:!browser}, () => {
  exerciseWorkspace(`
    expect(field('dayGuide').textContent.includes('清水河 → 沙河'),'cross-campus direction: '+field('dayGuide').textContent);
    expect(field('dayGuide').textContent.includes('空教室'),'free period action');
    expect(!field('schoolStatus').hidden && field('schoolStatus').textContent.includes('需要验证'),'auto sync alert');
    expect(q('#schoolStatus a')?.hostname === 'eams.uestc.edu.cn','official verification portal');
    field('btnSync').click();
    await ready(()=>!field('btnSync').disabled && !field('problem').hidden,'202 feedback');
    expect(field('syncReport').textContent.includes('保留') && !field('btnSync').disabled,'cached schedule');
    expect(q('#problem a')?.hostname==='eams.uestc.edu.cn','challenge link');
    expect(requests.filter(p=>p==='/api/eams/sync').length===1,'challenge should not trigger retries');
    dashboard.courses[0].room='教学楼 B102';
    field('btnRefresh').click();
    await ready(()=>!field('btnRefresh').disabled,'refresh');
    q('[data-view=inbox]').click();
    button('变更时间线',field('campusFeed')).click();
    expect(field('deskContent').textContent.includes('高等数学'),'room change history');
    field('deskClose').click();
    dashboard.brief.principal='different-demo';
    field('btnRefresh').click();
    await ready(()=>!field('btnRefresh').disabled,'account switch');
    button('变更时间线',field('campusFeed')).click();
    expect(!field('deskContent').textContent.includes('高等数学'),'journal crossed accounts');
  `,1440,`
    delete dashboard.mode;
    window.Date.now = () => RealClock.parse('2026-12-23T01:15:00Z');
    dashboard.brief.beijingTime='09:15';
    dashboard.courses[1].slots[0]={dayOfWeek:3,startSection:5,endSection:6};
    dashboard.academic={autoSync:true,mode:'direct',message:'学校要求安全验证，自动同步已暂停至下一周期，原记录未更改'};
    const originalFetch = window.fetch;
    window.fetch = async (url, opts) => {
      if(url.startsWith('/api/eams/sync')) {
        requests.push('/api/eams/sync');
        return new Response(JSON.stringify({ok:false,error:{kind:'captcha',message:'直连收到验证页 HTTP 202'}}),{status:400});
      }
      return originalFetch(url,opts);
    };
  `);
});

it('links spending charts to local transaction filters, keeping power and budget tools independent', {skip:!browser}, () => {
  for (const w of [390,1440]) exerciseWorkspace(`
    q('[data-view=bill]').click();
    const tab = name=>q('[data-bill-view='+name+']').click();
    const rows = ()=>document.querySelectorAll('.bill-table tbody tr').length;
    const queries = ()=>requests.filter(x=>x==='/api/campus/bills').length;
    const input = (field,value)=>{
      field.value=value;
      field.dispatchEvent(new Event('input',{bubbles:true}));
    };
    const load = q('.bill-query .primary');
    const from = q('.bill-picker input');
    tab('power');
    expect(!field('bill-power').hidden && field('main').dataset.page==='bill','power tab changed global page');
    input(q('.bill-share input'),'40.01');
    expect(q('.bill-share').textContent.includes('10.01'),'power split');
    tab('overview');
    button('近 7 天',q('.bill-presets')).click();
    expect(from.value==='2026-12-17' && !queries(),'shortcut queried without confirmation');
    input(from,'2026-08-01');
    load.click();
    expect(!queries() && q('.bill-status').textContent.includes('93'),'oversized range');
    button('本月',q('.bill-presets')).click();
    load.click();
    await ready(()=>q('.bill-ring circle'),'missing category chart');
    expect(q('.bill-totals').textContent.includes('140.00') && !q('.bill-totals').textContent.includes('240.00'),'income counted as expense');
    // Measure the final layout after the tabs, bars and ring have animated into place.
    for (const animation of q('.bill').getAnimations({subtree:true})) animation.finish();
    await ready(()=>q('#bill-overview').scrollWidth<=q('.bill').clientWidth+1,'wide chart');
    const bars = q('.bill-columns');
    expect(bars.children.length===7 && bars.textContent.includes('12-23'),'latest data');
    q('.bill-plot .bill-month button').click();
    expect(bars.textContent.includes('12-10'),'previous spending group');
    bars.children[0].click();
    expect(!field('bill-ledger').hidden && rows()===1,'bar did not filter expenses');
    tab('overview');
    q('.bill-key-row').click();
    expect(rows()===7 && q('.bill-scope').textContent==='餐饮','category filter');
    tab('overview');
    q('.bill-ring circle:last-child').dispatchEvent(new MouseEvent('click',{bubbles:true}));
    expect(rows()===7 && q('.bill-scope').textContent==='购物','ring filter');
    tab('overview');
    q('.bill-shop').click();
    expect(rows()===7 && q('.bill-scope').textContent==='模拟食堂','merchant filter');
    tab('overview');
    q('.bill-calendar [aria-current=date]').click();
    expect(rows()===2 && q('.bill-table').textContent.includes('充值'),'calendar missed incoming payment');
    button('清除筛选',q('.bill-ledger')).click();
    expect(rows()===12,'first page');
    q('.bill-pages button:last-child').click();
    expect(rows()===3,'second page');
    input(q('.bill-search input'),'超市');
    expect(rows()===7,'keyword filter');
    const direction = q('.bill-search select');
    direction.value='incoming';
    direction.dispatchEvent(new Event('change',{bubbles:true}));
    expect(q('.bill-rows .bill-zero'),'conflicting filters');
    direction.value='all';
    direction.dispatchEvent(new Event('change',{bubbles:true}));
    tab('report');
    input(q('.bill-budget input'),'200');
    button('保存月预算',q('.bill-budget')).click();
    expect(q('.bill-meter') && q('.bill-budget').textContent.includes('60.00') && q('.bill-totals').children.length===1,'budget');
    tab('ledger');
    expect(rows()===7 && q('.bill-search input').value==='超市','ledger filter lost');
    tab('power');
    expect(q('.bill-share input').value==='40.01' && queries()===1,'power draft or duplicate query');
    field('deskPrivate').click();
    expect(getComputedStyle(q('.bill .desk-sensitive')).display==='none' &&
      getComputedStyle(q('.bill-private')).display!=='none','privacy mask');
    field('deskPrivate').click();
    tab('overview');
    pages['/api/campus/bills']={bills:[]};
    load.click();
    await ready(()=>!load.disabled,'empty bills');
    expect(q('.bill-empty') && !q('.bill-meter') && !q('.bill-table'),'stale charts or totals');
    input(from,'2026-11-29');
    pages['/api/campus/bills']={bills:[{商户:'模拟商户',交易时间:'2026-11-30',交易类型:'消费',交易金额:'-0.01'}]};
    load.click();
    await ready(()=>!load.disabled,'cross-month calendar');
    q('.bill-calendar .bill-month button').click();
    expect(q('.bill-calendar .heat-4').title.includes('2026-11-30'),'previous month');
    tab('report');
    q('#bill-report details summary').click();
    input(q('#bill-report details input[type=text]'),'生活用品');
    button('保存分类',q('#bill-report')).click();
    expect(q('.bill-key-row').textContent.includes('生活用品'),'edited category');
    expect(q('#bill-report details').open && q('#bill-report details input[type=text]').value==='生活用品','rule editor state');
  `,w,`
    pages['/api/campus/bills']={bills:[
      ...Array.from({length:14},(_,i)=>({商户:i%2?'模拟超市':'模拟食堂',交易时间:'2026-12-'+(10+i),交易类型:'消费',交易金额:'-10'})),
      {商户:'模拟充值',交易日期:'2026-12-23',交易类型:'充值',交易金额:'100'}
    ]};
  `);
});

it('keeps known recent expenses in annual reports without double counting overlapping dates', {skip:!browser}, () => {
  exerciseWorkspace(`
    q('[data-view=bill]').click();
    const report = ()=>q('[data-bill-view=report]').click();
    report();
    expect(q('.annual') && !q('.annual-chart'),'report should be available before querying');
    const load = q('.bill-query .primary');
    load.click();
    await ready(()=>!load.disabled,'load reports');
    q('.expense-tools summary').click();
    expect(q('.expense-peaks').textContent.includes('¥8.00'),'even median');
    expect(q('.expense-days button').textContent.includes('12-16'),'peak day');
    const run = q('.annual-actions .primary');
    const queries = ()=>requests.filter(path=>path==='/api/campus/bills').length;
    const generate = async ()=>{
      run.click();
      await ready(()=>!run.disabled,'generate report');
    };
    const amount = ()=>q('.annual-totals strong')?.textContent;
    const data = pages['/api/campus/bills'];
    const entry = (date,amt)=>({商户:'模拟食堂',交易时间:date,交易金额:String(-amt),交易类型:'消费'});
    data.bills = [entry('2026-12-16',4),entry('2026-12-21',1.3),
      {...entry('2026-12-22',200),交易类型:'退款'},entry('2026-11-31',9)];
    await generate();
    expect(queries()===2 && amount()==='¥28.30','missed latest quarter or lost current dates');
    expect(q('.annual-notice.limited') && q('.annual-bars button').textContent==='12月' &&
      document.querySelectorAll('.annual-blank').length===11,'recent-only coverage');
    button('生活',q('.expense-chips')).click();
    q('.expense-save button').click();
    expect(q('.expense-rule').textContent.includes('自定义 · 生活') && amount()==='¥28.30','save lost annual result');
    q('.expense-reset').click();
    expect(q('.expense-rule').textContent.includes('自动 · 餐饮') && queries()===2,'local category reset');
    q('.expense-days button').click();
    expect(!field('bill-ledger').hidden && document.querySelectorAll('.bill-table tbody tr').length===1,'peak drill');
    report();
    q('.annual-picker button').click();
    expect(!q('.annual-chart') && q('.annual-picker input').value==='2025','old chart retained');
    await generate();
    expect(!q('.annual-chart') && q('.annual-result').textContent.includes('暂无可核实'),'unknown shown as zero');
    data.recentOnly=false;
    data.bills=[entry('2025-01-10',6.01),entry('2025-03-31',3),entry('2025-04-01',2),entry('2025-12-31',4)];
    await generate();
    expect(amount()==='¥15.01' && queries()===7 && !q('.annual-notice.limited'),'quarter boundaries');
    q('.annual-bars button').click();
    expect(q('.annual-totals output').textContent.includes('¥6.01'),'inspect monthly amount');
  `,390,`
    pages['/api/campus/bills']={recentOnly:true,bills:[1,2,3,5,6,10].map((n,i)=>({
      商户:'模拟食堂',交易时间:'2026-12-'+(11+i),交易类型:'消费',交易金额:String(-n)
    }))};
  `);
});

it('explores electricity history by Beijing day and keeps the campus card private', {skip:!browser}, () => {
  exerciseWorkspace(`
    q('[data-view=power]').click();
    await ready(()=>q('.utility-plot')?.clientWidth,'missing electricity chart');
    const value = () => field('powerPoint').textContent;
    const firstRow = () => q('#powerHistoryTable tbody tr').textContent;
    const pick = key => q('.utility-plot').dispatchEvent(new KeyboardEvent('keydown',{key}));
    expect(value().includes('73.00 度') && value().includes('2026-12-23'),'last reading on Beijing day');
    expect(q('.utility-gap') && q('.utility-plot').getAttribute('aria-valuemax')==='9','missing day and repeated samples');
    expect(field('powerCount').textContent.includes('10') && firstRow().includes('08:00:00'),'sort and isolate readings');
    expect(field('powerPrev').disabled && !field('powerNext').disabled,'first page');
    field('powerNext').click();
    expect(field('powerNext').disabled && firstRow().includes('2026-12-19'),'second page');
    field('powerPrev').click();
    expect(firstRow().includes('73.00'),'return to most recent readings');
    button('近 7 天').click();
    pick('Home');
    expect(value().includes('2026-12-17') && !q('.utility-gap'),'seven calendar days');
    pick('ArrowRight');
    expect(value().includes('2026-12-18'),'step through the chart');
    button('近 30 天').click();
    expect(q('.utility-gap') && value().includes('2026-12-23'),'restore full trend');
    expect(field('wallet').textContent.includes('2028-07-10'),'formatted validity date');
    field('deskPrivate').click();
    expect(!q('.utility-grid').offsetWidth && q('.utility-private').offsetWidth,'hide chart details and history');
    field('deskPrivate').click();
    q('#wallet [data-desk=bill]').click();
    expect(field('campusDesk').open,'open spending analysis');
  `,390,`
    dashboard.brief.ecard.validUntil='20280710';
    const readings = dashboard.powerHistory;
    readings.splice(1,1);
    readings.push({...readings.at(-1),ts:Date.now()-3600000,remainingEnergy:74});
    readings.push({...readings.at(-1),ts:Date.now()+60000,roomName:'另一宿舍'});
  `);
});

it('separates dorm top-up estimates, the local payment book and holiday readings', {skip:!browser}, () => {
  exerciseWorkspace(`
    q('[data-view=bill]').click();
    q('[data-bill-view=power]').click();
    const tools = q('.dorm-tools');
    const input = (selector,value)=>{
      const control = q(selector,tools);
      control.value=value;
      control.dispatchEvent(new Event('input',{bubbles:true}));
      control.dispatchEvent(new Event('change',{bubbles:true}));
    };
    const saved = ()=> {
      const key = Object.keys(localStorage).find(k=>k.startsWith('uestc-campus-v1-') && localStorage.getItem(k).includes('"powerDays"'));
      return JSON.parse(localStorage.getItem(key));
    };
    const days = q('.dorm-stepper input');
    const due = q('.dorm-estimate output');
    expect(tools.open && due.textContent==='¥0.00','expected 14 days to be covered');
    button('30 天',tools).click();
    expect(days.value==='30' && due.textContent==='¥8.50' && saved().powerDays===30,'preset not saved');
    q('[aria-label="减少一天"]',tools).click();
    expect(days.value==='29' && due.textContent==='¥7.00','step estimate');
    input('.dorm-stepper input','91');
    expect(due.textContent==='—' && saved().powerDays===29,'invalid days persisted');
    input('.dorm-book input[type=text]','示例同学');
    input('.dorm-book input[type=number]','12.34');
    button('登记缴费',tools).click();
    expect(saved().payments[0].cents===1234 && q('.dorm-book .dorm-badge').textContent.includes('12.34'),'payment total');
    window.confirm = ()=>false;
    q('.dorm-remove').click();
    await delay(15);
    expect(q('.dorm-payment'),'cancel lost payment');
    window.confirm = ()=>true;
    q('.dorm-remove').click();
    await delay(15);
    expect(!q('.dorm-payment') && !saved().payments.length,'remove payment');
    const result = q('.dorm-away .dorm-badge');
    input('.dorm-away input[type=date]','2026-12-21');
    input('.dorm-away input[type=number]','2');
    expect(q('.dorm-over') && result.textContent==='2 天超限','holiday days');
    button('保存并核对',tools).click();
    expect(saved().awayFrom==='2026-12-21' && saved().awayLimit===2 && saved().powerDays===29,'independent holiday settings');
    input('.dorm-away input[type=number]','3');
    expect(result.textContent==='未见超限' && !q('.dorm-over'),'threshold equality');
    input('.dorm-away input[type=date]','2026-12-24');
    expect(result.textContent==='暂无采样','missing samples treated as zero');
    input('.dorm-away input[type=date]','2027-01-01');
    button('保存并核对',tools).click();
    expect(saved().awayFrom==='2026-12-21' && result.hidden,'reversed dates saved');
    expect(tools.scrollWidth<=tools.clientWidth+2,'dorm panel overflow');
  `,390);
});

it('limits spending estimates to usable data and keeps the previous range on failure', {skip:!browser}, () => {
  exerciseWorkspace(`
    q('[data-view=bill]').click();
    const panel = field('deskContent');
    const query = () => button('查询流水',panel).click();
    expect(q('[aria-label="用电趋势粒度"]'), 'energy trend control');
    query();
    await ready(()=>panel.textContent.includes('月底预计结余'),'spending');
    expect(panel.textContent.includes('本月预计总支出') && panel.textContent.includes('1 笔较大支出'),'valid monthly forecast');
    const unit = q('[aria-label="消费趋势粒度"]');
    unit.value='week'; unit.dispatchEvent(new Event('change'));
    expect(panel.textContent.includes('周一为起始日'),'weekly view');
    pages['/api/campus/bills'].recentOnly = true;
    query();
    await ready(()=>panel.textContent.includes('近期或缺失记录不推算余额'),'ambiguous history');
    expect(!panel.textContent.includes('本月预计总支出'),'forecast from partial rows');
    pages['/api/campus/bills'].recentOnly = false;
    pages['/api/campus/bills'].bills[0].交易金额 = '不可用';
    query();
    await ready(()=>!button('查询流水',panel).disabled,'incomplete transfer');
    expect(!panel.textContent.includes('本月预计总支出') && !panel.textContent.includes('本月预计支出'),'unreliable transaction amount');
    window.fetch = async () => {throw new TypeError('offline');};
    query();
    await ready(()=>panel.textContent.includes('保留上次成功结果'),'retained previous bills');
    expect(panel.textContent.includes('月底预计结余'),'previous output lost');
  `,1440,`
    pages['/api/campus/bills']={bills:[10,10,10,10,100].map((n,i)=>({
      商户:'餐厅',交易时间:'2026-12-1'+i,交易类型:'消费',交易金额:String(-n)
    }))};
  `);
});

it('keeps the local assistant within the viewport and responds without a cloud call', {skip:!browser}, () => {
  for (const width of [390,768,1024,1440]) exerciseWorkspace(`
    const bubble=q('.helper-bubble');
    const initial=bubble.getBoundingClientRect();
    const event=(type,x,y)=>new PointerEvent(type,{clientX:x,clientY:y,pointerId:4});
    bubble.setPointerCapture=()=>{};
    bubble.hasPointerCapture=()=>true;
    bubble.onpointerdown(event('pointerdown',200,400));
    bubble.onpointermove(event('pointermove',100,250));
    bubble.onpointerup(event('pointerup',100,250));
    expect(bubble.getBoundingClientRect().left<initial.left,'bubble drag failed');
    bubble.click();
    const panel=field('campusAssistant');
    expect(!panel.hidden,'assistant did not open');
    button('近期考试',panel).click();
    await ready(()=>q('.helper-answer:last-child',panel)?.textContent.includes('本地问答'),'missing local answer');
    expect(!requests.includes('/api/assistant'),'demo must never call assistant');
    const r=panel.getBoundingClientRect();
    expect(r.left>=0 && r.top>=0 && r.right<=innerWidth && r.bottom<=innerHeight,'assistant overflow');
    button('收起',panel).click();
    expect(panel.hidden && !bubble.hidden,'could not collapse');
    q('[data-view=grade]').click();
    await ready(()=>q('.grade-term'),'grades did not load');
    q('[data-grade-view=simulate]').click();
    const scenario=[...document.querySelectorAll('summary')].find(x=>x.textContent.includes('目标反推'));
    scenario.click();
    await ready(()=>q('select[aria-label=第一门课]'),'scenario did not open');
    const values=[3,100,3.1,4,20,3.6];
    const fields=scenario.parentElement.querySelectorAll('input');
    values.forEach((v,i)=>fields[i].value=v);
    fields[0].oninput();
    expect(scenario.parentElement.textContent.includes('预测累计绩点 3.100'),'GPA forecast');
  `,width);
});

it('keeps a draft and scope through local shortcuts and assistant settings', {skip:!browser}, () => {
  exerciseWorkspace(`
    const bubble=q('.helper-bubble');
    bubble.click();
    const panel=field('campusAssistant'), welcome=q('.helper-welcome',panel);
    const input=q('textarea',panel), scope=q('.helper-range',panel);
    expect(!welcome.hidden && panel.querySelectorAll('.helper-prompt').length===6,'quick actions');
    input.value='我的绩点';
    scope.click();
    q('[data-scope=grades]',panel).click();
    button('下一节课',panel).click();
    await ready(()=>q('.helper-answer .helper-fact',panel),'missing campus answer');
    expect(welcome.hidden && input.value==='我的绩点','shortcut lost draft');
    expect(q('.helper-range output',panel).textContent==='成绩与绩点','scope changed');
    scope.click();
    expect(!q('.helper-starters',panel).getClientRects().length,'shortcuts cover picker');
    button('返回问答',panel).click();
    const grid=q('.helper-grid',panel);
    expect(grid.scrollWidth<=grid.clientWidth+1,'clipped shortcuts');
    button('设置',panel).click();
    expect(!field('assistantSettings').hidden && q('.helper-thread',panel).hidden,'settings not isolated');
    const key=q('input[type=password]',panel);
    key.value='unsaved';
    panel.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}));
    expect(field('assistantSettings').hidden && !key.value && input.value==='我的绩点','settings back');
    button('清空',panel).click();
    expect(!welcome.hidden && !input.value && q('output',scope).textContent==='自动匹配' && !q('.helper-answer',panel),'clear');
    expect(!requests.includes('/api/assistant'),'local shortcut used cloud');
  `,320);
});

it('groups all assistant scopes, filters locally and respects composition and Escape', {skip:!browser}, () => {
  exerciseWorkspace(`
    q('.helper-bubble').click();
    const panel=field('campusAssistant'), trigger=q('.helper-range',panel), picker=field('assistantScopes');
    const search=q('input',picker), draft=q('textarea',panel);
    draft.value='本学期';
    trigger.click();
    const scopes=new Set();
    for (const tab of picker.querySelectorAll('.helper-categories button')) {
      tab.click();
      expect(tab.getAttribute('aria-pressed')==='true','inactive category');
      for (const choice of picker.querySelectorAll('[data-scope]')) scopes.add(choice.dataset.scope);
      expect(picker.scrollWidth<=picker.clientWidth+1,'overflow');
    }
    expect(scopes.size===21 && q('[data-scope=profile]',picker).textContent.includes('仅本机'),'scope list');
    search.value='不匹配的内容';
    search.oninput();
    expect(!q('.helper-no-results',picker).hidden,'missing empty state');
    search.value='GPA';
    search.oninput();
    expect(q('[data-scope=grades]',picker) && picker.querySelectorAll('[data-scope]').length===1,'cross-category search');
    search.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,isComposing:true}));
    expect(!picker.hidden,'IME committed early');
    search.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));
    expect(picker.hidden && trigger.textContent==='成绩与绩点' && draft.value==='本学期','selection lost draft');
    trigger.click();
    expect(!search.value && q('[data-scope=grades]',picker).getAttribute('aria-pressed')==='true','reopen');
    search.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
    expect(picker.hidden && !panel.hidden && document.activeElement===trigger,'Escape closed chat');
    expect(!requests.includes('/api/assistant'),'scope lookup left device');
  `,390);
});

const askCampus = `
  q('.helper-bubble').click();
  const panel=field('campusAssistant');
  const ask=async text=>{
    q('textarea',panel).value=text;
    button('发送',panel).click();
    await ready(()=>!button('发送',panel).disabled,'assistant timeout');
    return q('.helper-answer:last-child',panel).textContent;
  };
`;

it('queries local campus facts by subject, term, date and chosen scope without opening messages', {skip:!browser}, () => {
  exerciseWorkspace(askCampus + `
    const all=await ask('我的成绩');
    expect(all.includes('高等数学') && all.includes('科技写作') && all.includes('3.43'),'all grades '+all);
    const previous=await ask('上学期成绩');
    expect(previous.includes('数据结构') && previous.includes('83') && !previous.includes('高等数学'),'term '+previous);
    const gpa=await ask('上学期绩点');
    expect(gpa.includes('3.51')&&!gpa.includes('3.43')&&!gpa.includes('数据结构'),'weighted '+gpa);
    const timetable=await ask('我的课表');
    expect(timetable.includes('科技写作') && timetable.includes('7–10 周'),'regular schedule '+timetable);
    const prior=await ask('上学期课表');
    expect(prior.includes('示例历史课') && !prior.includes('科技写作'),'semester '+prior);
    expect((await ask('下学期课表')).includes('没有匹配'),'unknown semester');
    const tomorrow=await ask('明天有什么课');
    expect(tomorrow.includes('数据结构') && tomorrow.includes('A301') && tomorrow.includes('10:20') &&
      !tomorrow.includes('高等数学'),'tomorrow '+tomorrow);
    expect((await ask('下一场考试')).includes('数据结构'),'exams');
    expect((await ask('毕业还差多少学分')).includes('111.5'),'degree');
    expect((await ask('今天消费多少')).includes('10.00'),'bills');
    expect((await ask('我的一卡通余额')).includes('126.50'),'card');
    expect((await ask('有哪些通知')).includes('创新项目'),'notice');
    q('.helper-range',panel).click();
    button('生活',field('assistantScopes')).click();
    q('[data-scope=power]',panel).click();
    expect((await ask('还剩多少')).includes('73'),'manual scope');
    expect(!requests.some(p=>/assistant|detail|read/.test(p)),'unwanted side effects');
  `,390,`
    pages['/api/campus/week']={courses:[{courseName:'示例历史课'}]};
  `);
});

it('sends only a relevant campus summary, supports opting out and retains facts on network failure', {skip:!browser}, () => {
  exerciseWorkspace(askCampus + `
    await ready(()=>q('.helper-mode').textContent==='DeepSeek','no cloud');
    expect((await ask('我的专业')).includes('演示专业') && !window.questions.length,'profile leak');
    const response=await ask('我高数考了多少分');
    expect(response.includes('查看本机依据') && response.includes('模拟分析'),'no source '+response);
    const first=window.questions[0].context;
    expect(first.includes('高等数学') && first.includes('80') &&
      !/数据结构|126|演示同学|local-demo-only|3.43/.test(first),'unrelated records '+first);
    expect((await ask('上学期高数成绩')).includes('暂无可核实'),'cross-term');
    expect((await ask('明天高等数学有课吗')).includes('没有匹配'),'different class');
    expect((await ask('量子力学多少分')).includes('未找到'),'unknown course');
    expect(window.questions.length===1,'sent unrelated rows');
    const next=await ask('明天的课');
    expect(next.includes('本地问答') && next.includes('A301'),'fallback '+next);
    expect(!/高等数学|演示同学|local-demo-only|12345678901|example.org|校验字段/.test(window.questions[1].context),'history or sensitive fields attached');
    const share=panel.querySelectorAll('input[type=checkbox]')[1];
    share.checked=false;
    expect((await ask('我高数考了多少分')).includes('80') && window.questions.length===2,'opt out');
    share.checked=true;
    button('我的成绩',panel).click();
    await ready(()=>!button('发送',panel).disabled,'quick');
    expect(window.questions.length===2,'quick cloud');
    button('清空',panel).click();
    expect(!panel.textContent.includes('高等数学'),'clear');
    window.slow=true;
    q('textarea',panel).value='我的成绩';
    button('发送',panel).click();
    await ready(()=>window.release,'pending query');
    button('清空',panel).click();
    window.release();
    await delay(30);
    expect(window.questions.length===2&&!panel.textContent.includes('高等数学'),'canceled result leaked');
  `,1024,`
    delete dashboard.mode;
    const mock=window.fetch;
    dashboard.courses[1].teacher='演示同学 local-demo-only 12345678901 name@example.org';
    window.questions=[];
    window.fetch=async(url,opt)=>{
      if(window.slow && String(url).includes('/api/campus/grades'))await new Promise(done=>window.release=done);
      if(url!=='/api/assistant')return mock(url,opt);
      const body=JSON.parse(opt.body);
      const state={enabled:true,configured:true,analyze:true};
      if(body.op==='status')return ok(state);
      window.questions.push(body);
      if(window.questions.length>1)throw Error('offline');
      return ok({...state,answer:'模拟分析'});
    };
  `);
});

it('falls back to local help on low balance and keeps API settings out of storage', {skip:!browser}, () => {
  exerciseWorkspace(`
    q('.helper-bubble').click();
    const panel=field('campusAssistant');
    button('设置',panel).click();
    await ready(()=>window.assistOps.includes('status'),'settings missing');
    await delay(20);
    const input=q('input[type=password]',panel);
    const example='sk-'+crypto.randomUUID();
    input.value=example;
    q('input[type=checkbox]',panel).checked=true;
    button('保存设置',panel).click();
    await ready(()=>q('.helper-mode').textContent==='DeepSeek','opt in');
    expect(input.value===''&&!JSON.stringify(localStorage).includes(example),'credential storage');
    q('textarea',panel).value='如何导出课表';
    button('发送',panel).click();
    await ready(()=>panel.textContent.includes('余额不足'),'no fallback');
    expect(panel.textContent.includes('Excel') && q('.helper-mode').textContent==='本地问答','local help');
    const dialog=field('assistantCredit');
    expect(dialog.open && dialog.textContent.includes('DeepSeek 余额不足'),'missing balance dialog');
    const link=q('a',dialog);
    expect(link.textContent==='前往充值' && link.href==='https://platform.deepseek.com/top_up' &&
      link.target==='_blank' && link.relList.contains('noopener') && link.relList.contains('noreferrer'),'unsafe top up link');
    expect(document.activeElement===button('继续本地问答',dialog),'focus missing');
    button('继续本地问答',dialog).click();
    expect(!dialog.open && panel.textContent.includes('Excel') && document.activeElement===q('textarea',panel),'lost answer');
    button('班车',panel).click();
    await ready(()=>!button('发送',panel).disabled,'bus answer');
    q('textarea',panel).value='如何导出课表';
    button('发送',panel).click();
    expect(!dialog.open && assistOps.join(',')==='status,prepare,set,ask','unwanted API call or duplicate alert');
    button('设置',panel).click();
    q('input[type=checkbox]',panel).checked=true;
    button('保存设置',panel).click();
    await ready(()=>q('.helper-mode').textContent==='DeepSeek','opt in again');
    q('textarea',panel).value='如何导出课表';
    button('发送',panel).click();
    await ready(()=>dialog.open,'no notice on second low balance');
    button('打开设置',dialog).click();
    expect(!dialog.open && document.activeElement===input && !q('input[type=checkbox]',panel).checked,'settings missing');
  `,1024,`
    delete dashboard.mode;
    const mock=window.fetch;
    window.assistOps=[];
    window.fetch=async(url,opt)=>{
      if(url!=='/api/assistant')return mock(url,opt);
      const body=JSON.parse(opt.body);
      assistOps.push(body.op);
      if(body.op==='prepare')return ok({
        spki:'${generateKeyPairSync('rsa',{modulusLength:2048}).publicKey.export({format:'der',type:'spki'}).toString('base64')}',label:'browser'
      });
      if(body.op==='set' && ('key' in body || (assistOps.length===3 && !body.sealed)))throw Error('plaintext submission');
      return ok({enabled:body.op==='set',configured:true,insufficientBalance:body.op==='ask',reason:body.op==='ask'?'余额不足':''});
    };
  `);
});

it('queries the saved balance with chat disabled and distinguishes low funds from a failed lookup', {skip:!browser}, () => {
  exerciseWorkspace(`
    q('.helper-bubble').click();
    const panel=field('campusAssistant'), dialog=field('assistantCredit');
    button('设置',panel).click();
    await ready(()=>window.lookups.length===1,'settings missing');
    const input=q('input[type=password]',panel);
    const query=button('查询余额',panel);
    const result=q('.helper-balance',panel);
    input.value='sk-'+crypto.randomUUID();
    query.click();
    expect(result.textContent.includes('先保存') && lookups.length===1,'queried a different key');
    input.value='';
    query.click(); query.click();
    await ready(()=>result.textContent.includes('10.234 CNY'),'balance missing');
    expect(result.textContent.includes('赠金 0.234') && result.textContent.includes('充值余额 10.00'),'wrong details');
    expect(!q('input[type=checkbox]',panel).checked && !JSON.stringify(localStorage).includes('10.234'),'balance persisted');
    query.click();
    await ready(()=>result.textContent.includes('连接失败'),'error missing');
    expect(!dialog.open && !result.textContent.includes('10.234'),'stale or false alarm');
    query.click();
    await ready(()=>dialog.open,'balance alert missing');
    expect(!dialog.textContent.includes('本次已使用') && dialog.textContent.includes('前往充值'),'wrong alert');
    button('打开设置',dialog).click();
    expect(lookups.join(',')==='status,balance,balance,balance','unexpected API calls');
    button('清除密钥',panel).click();
    expect(!result.textContent,'stale amount on forget');
  `,390,`
    delete dashboard.mode;
    const mock=window.fetch;
    window.lookups=[];
    window.fetch=async(url,opt)=>{
      if(url!=='/api/assistant')return mock(url,opt);
      const body=JSON.parse(opt.body);
      lookups.push(body.op);
      if(body.op!=='balance')return ok({configured:body.op==='status',enabled:false});
      if(lookups.length===3)return ok({reason:'DeepSeek 连接失败'});
      return ok({configured:true,enabled:false,insufficientBalance:lookups.length===4,
        balances:lookups.length===4?[]:[{currency:'CNY',total:'10.234',paid:'10.00',granted:'0.234'}]});
    };
  `);
});

it('switches terms independently and puts all cached schedules on their actual agenda dates', {skip: !browser}, () => {
  const page=renderDashboardHtml({nonce,mobile:true});
  const mock=`<script nonce="${nonce}">
    const brief={...${JSON.stringify(snapshot.brief)},principal:'fixture',cacheStatus:{hasSchedule:true,semesterId:'12',scheduleSyncedAt:80}};
    const current=${JSON.stringify(course('当前',1,1,2))};
    const prior={...${JSON.stringify(course('历史',2,3,4))},weeks:[2,4]};
    const missing=${JSON.stringify(course('未校正',1,5,6))};
    const calendar=[{academicYear:'2025-2026',semester:'第2学期',startDate:'2026-03-02',totalWeeks:18},brief.term,
      {academicYear:'2026-2027',semester:'第2学期',startDate:'2027-03-01',totalWeeks:20}];
    const scheduleTerms=[
      {id:'12',label:'2026-2027-1',courses:[current]}, {id:'11',label:'2025-2026-2',courses:[prior]},
      {id:'8',label:'2022-2023-1',courses:[missing]},{id:'13',label:'2026-2027-2'},
      {id:'9',label:'2024-2025-2'},{id:'7',label:'2023-2024-2'}];
    let school=0;
    window.fetch=async(url,opts)=>{
      const path=new URL(url,'http://localhost').pathname;
      if(path==='/api/campus/terms')return {ok:true,json:async()=>({ok:true,data:scheduleTerms.map(({id,label})=>({id,label}))})};
      if(path==='/api/academic/schedule'){
        school++;
        if(school===3)return {ok:false,json:async()=>({ok:false,error:{
          kind:'unauthenticated',authScope:'webvpn',requiresMfa:true,message:'学校要求额外身份验证'
        }})};
        if(new URL(url,'http://localhost').searchParams.get('term')==='13'){
          scheduleTerms[3].courses=[{...current,courseName:'课程 下期'}];
          return {ok:true,json:async()=>({ok:true,data:{count:1}})};
        }
        return {ok:false,json:async()=>({ok:false,error:{kind:'service',http202:'incomplete',message:'HTTP 202'}})};
      }
      return {ok:true,json:async()=>({ok:true,data:{brief,calendar,scheduleTerms,courses:[current],health:'active',exams:[]}})};
    };
  </script>`;
  const probe=`<script nonce="${nonce}">
    window.addEventListener('load',async()=>{
      const wait=()=>new Promise(done=>setTimeout(done,100)), find=s=>document.querySelector(s);
      const expect=(b,m)=>{if(!b)throw Error(m)};
      const pick=(s,v)=>{const input=find(s);input.value=v;input.dispatchEvent(new Event('change',{bubbles:true}));};
      try {
        await wait();
        find('[data-view="schedule"]').click();
        await wait();
        expect(find('#scheduleTerm').value==='2026-2027-1','initial');
        find('.term-library summary').click();await wait();
        expect(document.querySelectorAll('.term-card').length===6 && find('.term-card.selected').textContent.includes('本学期'),'semester manager');
        expect(find('.term-library').textContent.includes('待补校历') && !school,'library offline');
        find('.term-library summary').click();
        pick('#scheduleTerm','2025-2026-2');
        await wait();
        expect(find('#ttContainer').textContent.includes('课程 历史') && find('#weekIndicator').textContent.includes('2'),'historic week');
        expect(!find('#ttContainer').textContent.includes('课程 当前') && !school,'offline isolation');
        find('.term-toolbar .desk-btn').click();await wait();
        const events=()=>find('.agenda-board').textContent;
        expect(events().includes('课程 历史') && !events().includes('课程 当前'),'archive week');
        expect(find('[aria-label="日程日期"]').value==='2026-03-09','mapped monday');
        pick('[aria-label="日程学期"]','2026-2027-1');await wait();
        expect(events().includes('课程 当前') && !events().includes('课程 历史'),'current agenda');
        pick('[aria-label="日程学期"]','2025-2026-2');await wait();
        expect(find('[aria-label="日程日期"]').value==='2026-03-10','jump');
        find('.agenda-modes button:last-child').click();await wait();
        expect(document.querySelectorAll('.agenda-event').length===2 && !events().includes('未校正'),'month');
        find('[data-view="schedule"]').click();await wait();
        find('#backCurrent').click();
        expect(find('#scheduleTerm').value==='2026-2027-1','back');
        find('.term-toolbar button[title*="尚未保存"]').click();await wait();
        expect(school===2 && find('.term-status').textContent.includes('HTTP 202') &&
          find('#scheduleTerm').value==='2026-2027-1' && find('#ttContainer').textContent.includes('课程 当前'),'202 retained');
        pick('#scheduleTerm','2026-2027-2');await wait();
        expect(school===2 && find('#ttContainer').textContent.includes('课程 下期'),'partial save');
        find('.term-toolbar .desk-btn').click();await wait();
        expect(events().includes('课程 下期') && find('[aria-label="日程日期"]').value==='2027-03-01','next agenda');
        find('[data-view="schedule"]').click();await wait();
        pick('#scheduleTerm','2024-2025-2');await wait();
        expect(school===3 && find('.term-help .webvpn-help') && !find('.term-help').hidden &&
          find('#scheduleTerm').value==='2026-2027-2','verification keeps selected term');
        document.body.textContent='term agenda passed';
      } catch(e){document.body.textContent=e.message}
    });
  </script>`;
  checkInBrowser(page.replace('</head>',mock+'</head>').replace('</body>',probe+'</body>'),
    'term agenda passed',['--virtual-time-budget=4500','--window-size=390,800']);
});

function checkInBrowser(html: string, expected: string, extraArgs: string[] = []) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'uestc-ui-layout-'));
  try {
    const file = path.join(dir, 'dashboard.html');
    fs.writeFileSync(file, html);
    const dom = execFileSync(
      browser!,
      [
        '--headless=new',
        '--disable-gpu',
        '--disable-background-networking',
        '--no-first-run',
        '--no-default-browser-check',
        '--user-data-dir=' + path.join(dir, 'profile'),
        '--window-size=1440,900',
        ...extraArgs,
        '--dump-dom',
        pathToFileURL(file).href,
      ],
      { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], timeout: 60000 }
    );
    assert.equal(dom.match(/<body>([^<]+)<\/body>/)?.[1]?.trim(), expected);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  }
}

it('never embeds account drafts in the dashboard HTML', () => {
  const html = renderDashboardHtml({ nonce });
  assert.ok(html.includes('id="openSelection"'));
  assert.ok(!html.includes('UESTC_SELECTION_FILE'));
});

it('Android 202 offers a school reader and only replaces the timetable after preview and confirmation', {skip: !browser}, () => {
  const html = renderDashboardHtml({ nonce, android:true });
  const mock = `<script nonce="${nonce}">
    const brief={...${JSON.stringify(snapshot.brief)},principal:'fixture'};
    let syncs=0,saved=0,previews=0;
    window.fetch=async(url,opts)=>{
      const path=new URL(url,'http://localhost').pathname;
      let data;
      if(path==='/api/dashboard') data={brief,health:'active',courses:[]};
      if(path==='/api/eams/sync'){
        syncs++;
        return {ok:false,json:async()=>({ok:false,error:{kind:'captcha',message:'直连 HTTP 202'}})};
      }
      if(path==='/api/academic/import'){
        const r=JSON.parse(opts.body);
        if (!r.owner || r.kind!=='schedule' || !r.html.includes('TD12_0')) throw Error('invalid table');
        if(!r.confirm) {
          previews++;
          data={preview:'approved',semesterLabel:'2026-2027-1',previous:1,rows:[['示例课程','1-3周','周二','教室']]};
        } else if(r.confirm==='approved') { saved++; data={saved:true}; }
      }
      if(path==='/api/campus/local')data={brief,exams:[],courses:${JSON.stringify(courses)}};
      return {ok:true,json:async()=>({ok:true,data})};
    };
  </script>`;
  const probe = `<script nonce="${nonce}">
    window.addEventListener('load',async()=>{
      const find=s=>document.querySelector(s), wait=()=>new Promise(done=>setTimeout(done,80));
      try{
        const ports=new MessageChannel(),requests=[];
        ports.port1.onmessage=e=>{
          requests.push(e.data);
          ports.port1.postMessage(requests.length===1?'':'<td id="TD12_0" title="教师 示例课程(A01); (连1-3, 教室)">');
        };
        window.dispatchEvent(new MessageEvent('message',{data:'campus-school',ports:[ports.port2]}));
        await wait();
        find('#btnSync').click(); await wait();
        find('.phone-academic-help button').click(); await wait();
        const dialog=find('#academicImport'),save=dialog.querySelector('.primary');
        if(!dialog.open || !save.disabled || previews || saved || !dialog.innerText.includes('未读取表格'))
          throw Error('cancel did not preserve cache');
        dialog.querySelector('.desk-flex button').click();await wait();
        if(requests.length!==2 || !requests[0].startsWith('schedule:uestc-campus-v1-') || previews!==1 ||
           saved || save.disabled || !dialog.innerText.includes('示例课程')) throw Error('preview failed');
        save.click();await wait();
        if(dialog.open || saved!==1 || syncs!==1 || !find('#problem').hidden) throw Error('wrong commit');
        document.body.textContent='phone preview passed';
      }catch(e){document.body.textContent=e.message}
    });
  </script>`;
  checkInBrowser(html.replace('</head>',mock+'</head>').replace('</body>',probe+'</body>'),
    'phone preview passed',['--virtual-time-budget=3000']);
});

it('Android school reader accepts a single visible EAMS table and omits unrelated page content', () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
  const source = fs.readFileSync(path.join(root, 'scripts/android/read-table.js'), 'utf8');
  const reader = new Script('(' + source + ')(schedule)');
  const visible = {
    getClientRects: () => [{}],
    ownerDocument: { defaultView: { getComputedStyle: () => ({ visibility: 'visible' }) } },
  };
  const row = (...cells: string[]) => ({ ...visible, cells: cells.map(innerText => ({ ...visible, innerText })) });
  const cell = { ...visible, title: '老师 课程甲(A); (连1-3, 教室)', rowSpan: 2, id: 'TD12_0', closest: (): unknown => table };
  const table = {
    ...visible,
    querySelector: () => null,
    querySelectorAll: () => [cell, { ...cell, id: 'TD3_0', title: 'hidden', getClientRects: () => [] }],
    rows: [
      row('课程代码', '课程名称', '考试日期', '考试时间', '考试地点', '座位号', '状态', '备注'),
      row('A', '课程甲', '2026-12-18', '上午', '教室', '2', '正常', 'discard'),
    ],
  };
  const page = (tables: unknown[], origin = 'https://eams.uestc.edu.cn', form = false) => ({
    location: { origin, pathname: '/eams/home.action' },
    querySelectorAll: (s: string) => s === 'table' ? tables : s === 'input[type=password]' && form ? [visible] : [],
  });
  const run = (document: unknown, schedule = true): string => reader.runInNewContext({ document, schedule });
  assert.equal(run(page([])), '');
  assert.equal(run(page([table], 'https://eams.uestc.edu.cn.example.org')), '');
  assert.equal(run(page([table], undefined, true)), '');
  assert.equal(run(page([table, table])), '');
  assert.equal(run(page([table])), '<td id="TD12_0" rowspan="2" title="' + cell.title + '">');
  const exams = run(page([table]), false);
  assert.match(exams, /<td>课程甲<\/td>/);
  assert.doesNotMatch(exams, /discard|hidden/);
  table.rows[0]!.cells[3]!.innerText = '考试安排';
  assert.equal(run(page([table]), false), exams.replace('考试时间', '考试安排'));
  table.rows[0]!.cells[3]!.innerText = '考试安排说明';
  assert.equal(run(page([table]), false), '');
});

it('Android stops at the first verification page without requesting other tables', async () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
  const source = fs.readFileSync(path.join(root, 'scripts/android/sync-school.js'), 'utf8');
  const sync = new Script('(' + source + ')("2026-2027-1")');
  for (const [status, message, payload] of [
    [202, 'incomplete', ''], [202, 'incomplete', '{"status":"pending"}'],
    [202, 'incomplete', '<script>请完成安全验证</script>'],
    [202, 'verify', '<p>请完成人机验证</p>'], [202, 'verify', '{"message":"请完成安全验证"}'],
    [401, 'verify', ''], [403, 'denied', ''], [503, 'network', ''],
  ] as const) {
    let calls = 0;
    const run = (origin: string, body: string, suffix = '') => sync.runInNewContext({
      URL, location: { origin, pathname: '/eams/home.action' + suffix },
      document: { title: '本科教务系统', body: { innerText: body }, querySelector: () => null },
      fetch: async () => { calls++; return { status, text: async () => payload }; },
    });
    const home = 'https://eams.uestc.edu.cn';
    await assert.rejects(run(home + '.example.org', '首页'), /verify/);
    await assert.rejects(run(home, '请完成验证'), /verify/);
    assert.equal(calls, 0);
    await assert.rejects(run(home, '首页', ';other=bad'), /verify/);
    await assert.rejects(run(home, '首页', ';jsessionid=abc/other'), /verify/);
    await assert.rejects(run(home, '首页'), new RegExp(message));
    assert.equal(calls, 1);
    await assert.rejects(run(home, '首页', ';jsessionid=abc.123'), new RegExp(message));
    assert.equal(calls, 2);
  }
});

it('Android uses an unambiguous EAMS account header and checks the live account again before saving', async () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
  const source = fs.readFileSync(path.join(root, 'scripts/android/sync-school.js'), 'utf8');
  const sync = new Script('(' + source + ')("2026-2027-1", report)');
  const { webcrypto } = await import('node:crypto');
  const header = '示例同学(100000000001) 本科 中文 切换 退出';
  const paths: string[] = [];
  const steps: number[] = [];
  const examRows = [
    ['课程名称', '考试日期', '考试安排', '备注'],
    ['示例课', '2026-12-24', '09:00-11:00', 'discard'],
  ].map(row => ({ cells: row.map(textContent => ({ textContent })) }));
  function run(before: string, after: string, challenge = false) {
    paths.length = steps.length = 0;
    return sync.runInNewContext({
      URL, URLSearchParams, TextEncoder, btoa, crypto: webcrypto,
      location: { origin: 'https://eams.uestc.edu.cn', pathname: '/eams/home.action' },
      document: { title: '教务首页', body: { innerText: before }, querySelector: () => null },
      report: (step: number) => steps.push(step),
      setTimeout: (fn: () => void) => fn(),
      DOMParser: class {
        parseFromString(text: string) {
          return { body: { textContent: text }, querySelectorAll: (selector: string) =>
            selector === 'tr' && text === '期末考表' ? examRows : [], querySelector: () => null };
        }
      },
      fetch: async (url: string) => {
        const path = new URL(url).pathname.slice(6);
        paths.push(path);
        const bodies: Record<string, string> = {
          'home.action': after,
          'dataQuery.action': "{id:123,schoolYear:'2026-2027',name:'1'}",
          'courseTableForStd.action': 'bg.form.addInput(form,"ids","1234")',
          'courseTableForStd!courseTable.action': 'activity = new TaskActivity("1","T","2","sample(C01)","3","R","01110"); index = 1 * unitCount + 1;',
          'stdExamTable!examTable.action': new URL(url).searchParams.get('examType.id') === '1' ? '期末考表' : '暂无数据',
        };
        return { status: challenge || !bodies[path] ? 202 : 200, text: async () => challenge ? '请完成验证' : (bodies[path] || '') };
      },
    });
  }
  const result = await run(header, header.replace('(', '（').replace(')', '）'));
  assert.equal(result.semesterId, '123');
  assert.match(result.exams[0], /<th>考试安排<\/th>/);
  assert.match(result.exams[0], /<td>09:00-11:00<\/td>/);
  assert.doesNotMatch(result.exams[0], /discard/);
  assert.ok(result.exams.length === 4 && result.exams.slice(1).every((exam: unknown) => exam === null));
  assert.deepEqual(steps, [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.equal(paths.includes('stdDetail.action'), false);
  assert.equal(paths.at(-1), 'home.action');
  assert.doesNotMatch(JSON.stringify(result), /示例同学|100000000001/);
  await assert.rejects(run(header, header.replace('001)', '002)')), /identity/);
  await assert.rejects(run('其他(100000000002) ' + header, header), /identity/);
  assert.equal(paths.length, 0);
  await assert.rejects(run(header, header, true), /verify/);
  assert.deepEqual(paths, ['dataQuery.action']);
});

it('Android school sync reports its step and stops an in-flight read when cancelled', async () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
  const source = fs.readFileSync(path.join(root, 'scripts/android/sync-school.js'), 'utf8');
  const sync = new Script('(' + source + ')("2026-2027-1", report, signal)');
  const controller = new AbortController();
  const steps: number[] = [];
  let requests = 0;
  const result = sync.runInNewContext({
    URL,
    location: { origin: 'https://eams.uestc.edu.cn', pathname: '/eams/home.action' },
    document: { title: '教务首页', body: { innerText: '退出' }, querySelector: () => null },
    signal: controller.signal,
    report: (step: number) => steps.push(step),
    fetch: (url: string, options: { signal: AbortSignal }) => {
      requests++;
      assert.equal(new URL(url).pathname, '/eams/stdDetail.action');
      assert.equal(options.signal, controller.signal);
      return new Promise((_resolve, reject) => {
        options.signal.addEventListener('abort', () => reject(Error('cancelled')), { once: true });
      });
    },
  });
  controller.abort();
  await assert.rejects(result, /cancelled/);
  assert.deepEqual(steps, [1]);
  assert.equal(requests, 1);
});

it('offers WebVPN settings for a subsystem failure and keeps sign-in for an expired campus account', {skip: !browser}, () => {
  const html = renderDashboardHtml({ nonce, mobile:true });
  const mock = `<script nonce="${nonce}">
    const brief={...${JSON.stringify(snapshot.brief)},principal:'fixture'};
    let calls=0;
    window.fetch=async url=>{
      if(url.startsWith('/api/eams/sync')){
        const authScope=++calls===1?'webvpn':undefined;
        return {ok:false,json:async()=>({ok:false,error:{kind:'unauthenticated',authScope,message:'HTTP 302'}})};
      }
      return {ok:true,json:async()=>({ok:true,data:{brief,health:'active',courses:[],exams:[],
        academic:{mode:'webvpn',selected:'webvpn',autoSync:false}}})};
    };
  </script>`;
  const probe = `<script nonce="${nonce}">
    window.addEventListener('load',async()=>{
      const find=s=>document.querySelector(s),wait=()=>new Promise(done=>setTimeout(done,180));
      try{
        await wait();
        const p=find('#problem'),sync=find('#btnSync');
        sync.click();await wait();
        if(p.hidden || p.textContent.includes('重新登录') || !p.textContent.includes('校园账号已登录') ||
          p.querySelector('a')?.href!=='https://webvpn.uestc.edu.cn/' || calls!==1)throw Error('webvpn state');
        p.querySelector('button').click();await wait();
        if(!find('#campusDesk').open || !find('#campusDesk').textContent.includes('本科教务连接'))throw Error('settings');
        find('#deskClose').click();await wait();
        sync.click();await wait();
        if(!p.textContent.includes('重新登录') || p.textContent.includes('WebVPN') || calls!==2)throw Error('expired');
        document.body.textContent='vpn scope passed';
      }catch(e){document.body.textContent=e.message}
    });
  </script>`;
  checkInBrowser(html.replace('</head>',mock+'</head>').replace('</body>',probe+'</body>'),
    'vpn scope passed',['--virtual-time-budget=5000','--window-size=390,844']);
});

it('mobile pending 202 offers opt-in school sync without replay, preserves partial results and resumes both tables', {skip: !browser}, () => {
  const html = renderDashboardHtml({ nonce, mobile:true, splitAssets:true });
  const mock = `<script nonce="${nonce}">
    const brief={...${JSON.stringify(snapshot.brief)},principal:'fixture'};
    let direct=0, begins=0, saves=0, local=0;
    const message='「本科教务系统 (EAMS)」直连暂未返回完整数据（HTTP 202），本次请求已停止。';
    window.fetch=async(url,opts)=>{
      const path=new URL(url,'http://localhost').pathname;
      let data;
      if(path==='/api/dashboard' || path==='/api/campus/local'){
        if(path==='/api/campus/local') local++;
        data={brief,health:'active',courses:[],exams:[],academic:{mode:'direct',autoSync:!!saves,schoolWeb:!!saves,completedAt:Date.now()}};
      }
      if(path==='/api/eams/sync'){
        direct++;
        if(direct===1) return {ok:false,json:async()=>({ok:false,error:{kind:'service',http202:'incomplete',message}})};
        data={semesterId:'42',coursesSynced:2,examsSynced:0,http202:'incomplete',warnings:['考表同步失败：'+message]};
      }
      if(path==='/api/academic/school'){
        const r=JSON.parse(opts.body);
        if(!r.owner)throw Error('no owner');
        if(r.action==='begin') {
          begins++;
          if (r.interactive!==(begins<3))throw Error('incorrect mode');
          data={id:'job',label:'2026-2027-1'};
        } else if(r.action==='complete' && r.id==='job' && r.result.ok){
          saves++;
          data={saved:true,courses:2,exams:1};
        } else throw Error('unexpected write');
      }
      return {ok:true,json:async()=>({ok:true,data})};
    };
  </script>`;
  const probe = `<script nonce="${nonce}">
    window.addEventListener('load',async()=>{
      const find=s=>document.querySelector(s), wait=()=>new Promise(done=>setTimeout(done,120));
      try{
        const ports=new MessageChannel(),commands=[];
        ports.port1.onmessage=e=>{
          commands.push(e.data.split(':')[0]);
          ports.port1.postMessage(commands.length===2?'{"ok":true}':'cancel');
        };
        window.dispatchEvent(new MessageEvent('message',{data:'campus-sync',ports:[ports.port2]}));
        window.dispatchEvent(new MessageEvent('message',{data:'campus-school',ports:[new MessageChannel().port2]}));
        await wait();
        const problem=find('#problem'), sync=find('#btnSync'), report=find('#syncReport');
        sync.click();await wait();
        const action=()=>find('#problem .school-actions .btn-primary');
        if(!action() || problem.hidden || !action().textContent.includes('用教务网页同步') ||
            !problem.textContent.includes('HTTP 202') || problem.textContent.includes('验证') ||
            !problem.textContent.includes('每 6 小时') || !problem.textContent.includes('切换至学校 WebVPN 并同步') ||
            direct!==1 || begins || saves)throw Error('pending handling');
        action().click();await wait();
        if(begins!==1 || saves || problem.hidden || sync.disabled || direct!==1)throw Error('cancel changed state');
        sync.click();await wait();
        if(!action() || report.hidden || !report.textContent.includes('已同步 2 条') ||
            !problem.textContent.includes('考表同步失败') || begins!==1 || saves)throw Error('partial handling');
        action().click();await wait();
        if(!problem.hidden || !report.hidden || local!==1 || saves!==1 || direct!==2)throw Error('completion did not refresh');
        sync.click();await wait();
        if(direct!==2 || commands.join()!=='verify,verify,auto' || saves!==1)throw Error('wrong follow-up route');
        document.body.textContent='phone pending recovery passed';
      }catch(e){document.body.textContent=e.message}
    });
  </script>`;
  checkInBrowser(html.replace('</head>',mock+'</head>').replace('</body>',probe+'</body>'),
    'phone pending recovery passed',['--virtual-time-budget=4000','--window-size=390,844']);
});

it('uses WebVPN-first auto sync on Android without starting the direct school reader', {skip: !browser}, () => {
  const html = renderDashboardHtml({ nonce, mobile:true });
  const mock = `<script nonce="${nonce}">
    const brief={...${JSON.stringify(snapshot.brief)},principal:'fixture'};
    const academic={mode:'auto',selected:'auto',preferred:'webvpn',autoSync:false};
    let saved=0, reader=0;
    window.fetch=async(url,opts)=>{
      const {pathname,searchParams}=new URL(url,'http://localhost');
      if(pathname==='/api/academic/school') reader++;
      if(pathname==='/api/academic/route' && opts.method==='POST'){
        const body=JSON.parse(opts.body);
        if(body.owner && body.autoSync && searchParams.get('mode')==='auto') saved++;
        academic.autoSync=body.autoSync;
      }
      const data=pathname==='/api/academic/route'?academic:{brief,health:'active',courses:[],exams:[],academic};
      return {ok:true,json:async()=>({ok:true,data})};
    };
  </script>`;
  const probe = `<script nonce="${nonce}">
    window.addEventListener('load',async()=>{
      const wait=()=>new Promise(done=>setTimeout(done,150)), find=s=>document.querySelector(s);
      try {
        const ports=new MessageChannel();
        ports.port1.onmessage=()=>reader++;
        window.dispatchEvent(new MessageEvent('message',{data:'campus-sync',ports:[ports.port2]}));
        await wait();
        find('[data-desk=settings]').click(); await wait();
        find('[aria-controls=pref-academic]').click(); await wait();
        if (!find('.pref-sync').textContent.includes('优先使用学校 WebVPN')) throw Error('wrong route notice');
        find('[aria-label="自动同步课表和考表"]').click(); await wait();
        if (saved!==1 || reader) throw Error('unexpected school reader or missing settings');
        document.body.textContent='android auto sync passed';
      } catch(e) { document.body.textContent=e.message; }
    });
  </script>`;
  checkInBrowser(html.replace('</head>',mock+'</head>').replace('</body>',probe+'</body>'),
    'android auto sync passed',['--virtual-time-budget=4000']);
});

it('offers settings for incomplete mobile sync without replay when there is no native school reader', {skip: !browser}, () => {
  const html = renderDashboardHtml({ nonce, mobile:true });
  const mock = `<script nonce="${nonce}">
    const brief={...${JSON.stringify(snapshot.brief)},principal:'fixture'};
    let posts=0;
    window.fetch=async(url,opts)=>{
      const path=new URL(url,'http://localhost').pathname;
      const academic={mode:'direct',selected:'direct',autoSync:false};
      if(opts?.method==='POST' && path!=='/api/mobile-vault') posts++;
      if(path==='/api/eams/sync') return {ok:false,json:async()=>({ok:false,
        error:{kind:'service',http202:'incomplete',message:'直连暂未返回完整数据（HTTP 202）'}})};
      const data=path==='/api/academic/route'?academic:{brief,health:'active',courses:[],exams:[],academic};
      return {ok:true,json:async()=>({ok:true,data})};
    };
  </script>`;
  const probe = `<script nonce="${nonce}">
    window.addEventListener('load',async()=>{
      const wait=()=>new Promise(done=>setTimeout(done,150));
      try {
        await wait();
        document.querySelector('#btnSync').click();
        await wait();
        const box=document.querySelector('#problem');
        const settings=[...box.querySelectorAll('button')].find(b=>b.textContent==='同步设置');
        if(!settings || !box.textContent.includes('从教务网页导入'))throw Error('missing actions');
        settings.click();
        await wait();
        if(!document.querySelector('#campusDesk[open] select[aria-label="本科教务连接"]') || posts!==1)
          throw Error('expected settings without replay');
        document.body.textContent='mobile settings passed';
      } catch(e) { document.body.textContent=e.message; }
    });
  </script>`;
  checkInBrowser(html.replace('</head>',mock+'</head>').replace('</body>',probe+'</body>'),
    'mobile settings passed',['--virtual-time-budget=4000']);
});

it('keeps WebVPN after a mobile 202 and offers a local backup without another school request', {skip: !browser}, () => {
  const html = renderDashboardHtml({ nonce, mobile:true });
  const mock = `<script nonce="${nonce}">
    const brief={...${JSON.stringify(snapshot.brief)},principal:'fixture'};
    let posts=0;
    window.fetch=async(url,opts)=>{
      const path=new URL(url,'http://localhost').pathname;
      const academic={mode:'auto',selected:'webvpn',autoSync:false};
      if(opts?.method==='POST' && path!=='/api/mobile-vault') posts++;
      if(path==='/api/eams/sync') return {ok:false,json:async()=>({ok:false,
        error:{kind:'service',http202:'incomplete',message:'WebVPN 暂未返回完整数据（HTTP 202）'}})};
      return {ok:true,json:async()=>({ok:true,data:{brief,health:'active',courses:[],exams:[],academic}})};
    };
  </script>`;
  const probe = `<script nonce="${nonce}">
    window.addEventListener('load',async()=>{
      const wait=()=>new Promise(done=>setTimeout(done,150));
      const find=s=>document.querySelector(s);
      try {
        await wait();
        find('#btnSync').click();
        await wait();
        const box=find('#problem');
        const action=name=>[...box.querySelectorAll('button')].find(b=>b.textContent===name);
        if(!action('同步设置') || !box.textContent.includes('WebVPN') || box.textContent.includes('重新登录'))
          throw Error('missing recovery');
        action('从教务网页导入').click();
        const dialog=find('#academicImport');
        if(!dialog.open || dialog.querySelector('a').href!=='https://webvpn.uestc.edu.cn/')
          throw Error('wrong link');
        dialog.close();await wait();
        action('导入电脑备份').click();
        const local=find('#academicImport');
        if(!local.open || local.querySelector('select').value!=='snapshot' ||
           !local.querySelector('.primary').disabled || !local.querySelector('input[type=password]').offsetWidth ||
           local.querySelector('textarea').offsetWidth || posts!==1) throw Error('backup controls');
        document.body.textContent='WebVPN local recovery passed';
      } catch(e) { document.body.textContent=e.message; }
    });
  </script>`;
  checkInBrowser(html.replace('</head>',mock+'</head>').replace('</body>',probe+'</body>'),
    'WebVPN local recovery passed',['--virtual-time-budget=4000']);
});

it('mobile 202 respects WebVPN and offers direct-route recovery when the native port arrives late', {skip: !browser}, () => {
  const html = renderDashboardHtml({ nonce, mobile:true });
  const mock = `<script nonce="${nonce}">
    const brief={...${JSON.stringify(snapshot.brief)},principal:'fixture'};
    let mode='direct',posts=0;
    window.fetch=async(url,opts)=>{
      const path=new URL(url,'http://localhost').pathname;
      const academic={mode,autoSync:true,http202:'incomplete',message:'未完成（HTTP 202）'};
      if(opts?.method==='POST') posts++;
      if(path==='/api/eams/sync') return {ok:false,json:async()=>({ok:false,
        error:{kind:'service',http202:'incomplete',message:'WebVPN HTTP 202'}})};
      return {ok:true,json:async()=>({ok:true,data:{brief,health:'active',courses:[],academic}})};
    };
  </script>`;
  const probe = `<script nonce="${nonce}">
    window.addEventListener('load',async()=>{
      const wait=()=>new Promise(done=>setTimeout(done,120));
      try{
        await wait();
        const bar=document.querySelector('#schoolStatus'), action=()=>bar.textContent.includes('用教务网页同步');
        if(bar.hidden || action())throw Error('premature action');
        window.dispatchEvent(new MessageEvent('message',{data:'campus-sync',ports:[new MessageChannel().port2]}));
        if(!action() || posts)throw Error('late port');
        mode='webvpn';
        document.querySelector('#btnRefresh').click();await wait();
        document.querySelector('#btnSync').click();await wait();
        if(action() || document.querySelector('#problem .school-actions') || posts!==1)throw Error('wrong route');
        document.body.textContent='mobile 202 route passed';
      }catch(e){document.body.textContent=e.message}
    });
  </script>`;
  checkInBrowser(html.replace('</head>',mock+'</head>').replace('</body>',probe+'</body>'),
    'mobile 202 route passed',['--virtual-time-budget=4000']);
});

it('Android pauses expired school sessions across foreground events until the user verifies', {skip: !browser}, () => {
  const html = renderDashboardHtml({ nonce, android:true });
  const mock = `<script nonce="${nonce}">
    const brief={...${JSON.stringify(snapshot.brief)},principal:'fixture'};
    let calls=0;
    window.fetch=async(url,opts)=>{
      const path=new URL(url,'http://localhost').pathname;
      let data;
      if(path==='/api/dashboard')data={brief,health:'active',courses:[],academic:{autoSync:true,schoolWeb:true,completedAt:1}};
      if(path==='/api/academic/school'){
        const r=JSON.parse(opts.body);
        if(r.action!=='begin' || !r.owner || r.interactive!==(calls===1)) throw Error('unexpected request');
        calls++;
        data={id:'job',label:'2026-2027-1'};
      }
      return {ok:true,json:async()=>({ok:true,data})};
    };
  </script>`;
  const probe = `<script nonce="${nonce}">
    window.addEventListener('load',async()=>{
      const wait=ms=>new Promise(done=>setTimeout(done,ms));
      try{
        const ports=new MessageChannel(),requests=[];
        ports.port1.onmessage=e=>{
          requests.push(e.data.split(':')[0]);
          ports.port1.postMessage(requests.length===1?'verify':'cancel');
        };
        window.dispatchEvent(new MessageEvent('message',{data:'campus-sync',ports:[ports.port2]}));
        await wait(850);
        document.dispatchEvent(new Event('visibilitychange'));
        await wait(100);
        const renew=document.querySelector('#problem button');
        if(!renew || !renew.textContent.includes('重新验证') || calls!==1) throw Error('paused '+calls);
        renew.click();
        await wait(120);
        if(calls!==2 || requests.join()!=='auto,verify') throw Error('renew '+requests.join());
        document.body.textContent='phone pause passed';
      }catch(e){document.body.textContent=e.message}
    });
  </script>`;
  checkInBrowser(html.replace('</head>',mock+'</head>').replace('</body>',probe+'</body>'),
    'phone pause passed',['--virtual-time-budget=3000']);
});

it('Android reads the standalone student selector without treating empty term controls as a login prompt', {skip: !browser}, () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
  const source = fs.readFileSync(path.join(root, 'scripts/android/sync-school.js'), 'utf8');
  const html = `<!doctype html><html><head><meta charset="UTF-8"><title></title></head><body>
    <script>
    (async () => {
      const paths = [], steps = [];
      const live = { origin: 'https://eams.uestc.edu.cn', pathname: '/eams/courseTableForStd.action' };
      const option = '<option value="345">2026-2027学年第1学期</option>';
      const menu = '<select name="semester.id"><option selected value="678">2026-2027学年第2学期</option>' + option + '</select>';
      const label = '课表类型：<select><option>学生课表</option></select>选择教学周：<select><option>全部</option></select>项目：学年学期：';
      let mode;
      async function mock(url, opts) {
        if (new URL(url).origin !== live.origin || opts.redirect !== 'manual') throw Error('bad origin');
        const key = new URL(url).pathname.slice(6);
        paths.push(key);
        if (key === 'home.action') return new Response('<a>示例同学(100000000001)</a> 本科 <a>退出</a>');
        if (key === 'publicSearch.action') {
          if (mode === 'challenge') return new Response('请完成验证', {status:202});
          return new Response(menu);
        }
        if (key === 'courseTableForStd!courseTable.action' &&
            opts.body.get('semester.id') === '345' && opts.body.get('ids') === '6789')
          return new Response('activity = new TaskActivity("1","T","2","sample(C01)","3","R","01110"); index = 1 * unitCount + 1;');
        if (key === 'stdExamTable!examTable.action') return new Response('暂无数据');
        throw Error('unexpected request ' + key);
      }
      const sync = ((location,fetch) => (${source}))(live,mock);
      const run = async (kind) => {
        mode = kind;
        paths.length = steps.length = 0;
        document.body.innerHTML = label + '<input id="semesterBar123Semester" value=""><button>切换学期</button>';
        const code = document.createElement('script');
        code.type = 'text/plain';
        code.textContent = 'bg.form.addInput(form,"ids","6789")';
        document.body.appendChild(code);
        if (kind === 'late') setTimeout(() => document.body.insertAdjacentHTML('beforeend', menu), 350);
        if (kind === 'ambiguous') document.body.insertAdjacentHTML('beforeend', menu + menu.replace('345','789'));
        if (kind === 'password') document.body.insertAdjacentHTML('beforeend','<input type="password">');
        if (kind === 'unknown') document.body.textContent = '未加载';
        if (kind === 'verify') document.body.insertAdjacentText('beforeend','安全验证');
        try { return (await sync('2026-2027-1', s => steps.push(s))).semesterId; }
        catch (error) { return error.message; }
      };
      if (await run('blank') !== '345' || !paths.includes('publicSearch.action') ||
          paths.at(-1) !== 'home.action' || steps.join('') !== '123456789') throw Error('blank field');
      if (await run('late') !== '345' || paths.includes('publicSearch.action')) throw Error('late options');
      if (await run('ambiguous') !== 'term' || paths.length !== 1) throw Error('term ambiguity');
      if (await run('challenge') !== 'verify' || paths.join(',') !== 'home.action,publicSearch.action') throw Error('challenge');
      for (const key of ['verify','password','unknown']) {
        if (await run(key) !== (key === 'unknown' ? 'format' : 'verify') || paths.length) throw Error(key);
      }
      document.body.textContent = 'pass';
    })().catch(e => document.body.textContent = e.message);
    </script></body></html>`;
  checkInBrowser(html, 'pass', ['--virtual-time-budget=15000']);
});

it('Android finds only the current student timetable entry, including late forms, and stops on a challenge', {skip: !browser}, () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
  const source = fs.readFileSync(path.join(root, 'scripts/android/sync-school.js'), 'utf8');
  const html = `<!doctype html><html><head><meta charset="UTF-8"><title></title></head><body>
    <script>
    (async () => {
      const paths = [];
      const live = { origin: 'https://eams.uestc.edu.cn', pathname: '/eams/courseTableForStd.action' };
      const field = '<input type="hidden" name="ids" value="6789">';
      const form = '<form action="courseTableForStd!courseTable.action"><input type="hidden" name="setting.kind" value="std">' + field + '</form>';
      const header = '课表类型：学生课表 选择教学周：全部 项目：学年学期：<input value=""><button>切换学期</button>';
      const menu = '<select name="semester.id"><option value="345">2026-2027学年第1学期</option></select>';
      let mode, cookie;
      const page = {get body(){return document.body}, title:'', querySelector:s=>document.querySelector(s),
        querySelectorAll:s=>document.querySelectorAll(s),set cookie(value){cookie=value},get cookie(){throw Error('no reading cookies')}};
      async function mock(url, opts) {
        const key = new URL(url).pathname.slice(6);
        paths.push(key);
        if (key === 'home.action') return new Response('<a>示例同学(100000000001)</a> 本科 <a>退出</a>');
        if (key === 'publicSearch.action') return new Response(menu);
        if (cookie !== 'semester.id=345; Path=/eams; Secure; SameSite=Lax') throw Error('term cookie');
        if (key === 'courseTableForStd.action') {
          if (mode === 'challenge') return new Response('请完成验证', {status:202});
          if (mode === 'fresh') return new Response(form);
          if (mode === 'late') setTimeout(() => document.body.insertAdjacentHTML('beforeend',form), 500);
          return new Response(header);
        }
        if (key === 'courseTableForStd!courseTable.action' && opts.body.get('semester.id') === '345' &&
            opts.body.get('ids') === '6789') return new Response('activity = new TaskActivity("1","T","2","sample(C01)","3","R","01110"); index = 1 * unitCount + 1;');
        if (key === 'stdExamTable!examTable.action') return new Response('暂无数据');
        throw Error('unexpected request ' + key);
      }
      const sync = ((location,fetch,document) => (${source}))(live,mock,page);
      async function run(kind) {
        mode = kind;
        cookie = '';
        paths.length = 0;
        document.body.innerHTML = header + '<input type="hidden" name="project.id" value="1234">';
        if (kind === 'form') document.body.insertAdjacentHTML('beforeend',form);
        if (kind === 'orphan') document.body.insertAdjacentHTML('beforeend',field);
        if (kind === 'conflict') document.body.insertAdjacentHTML('beforeend',form + form.replace('6789','1234'));
        if (kind === 'empty') document.body.insertAdjacentHTML('beforeend',form.replace('6789',''));
        if (kind === 'wrong') document.body.insertAdjacentHTML('beforeend',form.replace('courseTableForStd!courseTable.action','other.action'));
        const code = document.createElement('script');
        code.type='text/plain';
        const add = (id) => "bg.form.addInput(form,'ids','" + id + "');";
        if (kind === 'settles') {
          document.body.insertAdjacentHTML('beforeend',form + form.replace('6789','1234'));
          setTimeout(() => document.querySelectorAll('form')[1].remove(), 500);
        }
        if (kind === 'alias') code.textContent =
          "if (choice==='std') " + add('6789') + "else " + add('1111');
        if (kind === 'branches') code.textContent =
          "if (kind == 'class') {" + add('9999') + "} else if (kind==='std') {" + add('6789') + "}";
        if (kind === 'inverse') code.textContent =
          "if ('std' === $('#kind').val()) {" + add('6789') + "} else {" + add('9999') + "}";
        if (kind === 'switch') code.textContent =
          "switch(kind){ case 'class': " + add('9999') + "break; case 'std': " + add('6789') + "break; }";
        if (kind === 'placeholder') {
          code.textContent = add('6789');
          document.body.insertAdjacentHTML('beforeend',form.replace('6789','0')+form.replace('6789','undefined'));
        }
        if (kind === 'duplicate') code.textContent = add(',6789,6789,') + add('06789');
        if (kind === 'comment') code.textContent = "/* " + add('3333') + " */ " + add('6789');
        if (kind === 'scriptConflict') code.textContent = add('1111') + add('6789');
        if (kind === 'invalid') document.body.insertAdjacentHTML('beforeend',form.replace('6789','invalid'));
        if (kind === 'mixed') {
          document.body.insertAdjacentHTML('beforeend',form);
          code.textContent = "if (kind==='std') {" + add('5432') + "}";
        }
        if (kind === 'template') {
          document.body.insertAdjacentHTML('beforeend',form);
          code.textContent = "load({ids:'1234','setting.kind':'class'});";
        }
        if (kind === 'twoStudents') code.textContent =
          "if (kind==='std') {" + add('1111') + add('6789') + "} else {" + add('3456') + "}";
        if (kind === 'literal') code.textContent = "bg.form.addInput(form,'ids',6789,true)";
        if (kind === 'delimited') code.textContent = "bg.form.addInput(form,'ids',',6789,')";
        if (kind === 'variable') code.textContent = "var own=6789; bg.form.addInput(form,'ids',own);";
        if (kind === 'object') code.textContent = "load({ids:'6789', 'setting.kind':'std'});";
        document.body.appendChild(code);
        try { return (await sync('2026-2027-1')).semesterId; }
        catch (e) { return e.message; }
      }
      for(const k of ['form','fresh','late','literal','variable','object','orphan','delimited','branches','inverse','switch','placeholder','duplicate','comment','template','settles','alias']) {
        const result = await run(k);
        if(result !== '345' || paths.at(-1) !== 'home.action' ||
          paths.filter(p => p === 'courseTableForStd.action').length !== Number(k==='fresh' || k==='late')) throw Error(k+' '+result);
      }
      for (const [k,want] of [['conflict','entryConflict'],['mixed','entryMixed'],['invalid','entryInvalid'],['scriptConflict','entryBranches'],['twoStudents','entryBranches'],['empty','entryEmpty'],['wrong','entryMissing'],['challenge','verify']]) {
        const got = await run(k); if (got !== want || paths.some(p=>p.includes('!'))) throw Error(k+' '+got);
      }
      document.body.textContent = 'pass';
    })().catch(e => document.body.textContent = e.message);
    </script></body></html>`;
  checkInBrowser(html, 'pass', ['--virtual-time-budget=30000']);
});

it('switches campus in the charger view and ignores late responses', { skip: !browser }, () => {
  const demo = (campus: string) => demoQuery(new URL('http://localhost/api/charger/stations?campus='+campus), demoDeps);
  exerciseWorkspace(`
    const qsh = ${JSON.stringify(demo('qsh'))}, sh = ${JSON.stringify(demo('sh'))};
    let finish, fail, calls = 0;
    window.__uestcApi = async path => {
      if (path.includes('/outlets?')) return new Promise((_, reject) => { fail = reject; });
      if (calls++ === 0) return new Promise(resolve => { finish = resolve; });
      return path.endsWith('campus=sh') ? sh : qsh;
    };
    q('[data-view=charger]').click();
    await ready(()=>finish, 'first request');
    q('.chg-campus [data-campus=sh]').click();
    await ready(()=>q('.chg-marker'), 'shahe map');
    finish(qsh);
    await delay(30);
    expect(q('.chg-campus [aria-pressed=true]').dataset.campus==='sh','wrong selection');
    expect(q('.chg-stat-n').textContent==='6' && !q('.chg-side-list').textContent.includes('清水河'),'late result');
    q('.chg-seg-btn:last-child').click();
    q('.chg-mini-btn.accent').click();
    await ready(()=>fail,'station detail');
    q('.chg-campus [data-campus=qsh]').click();
    fail(Error('late failure'));
    await ready(()=>q('.chg-card'),'campus list');
    expect(q('.chg-error').hidden && !q('.chg-detail-head') && !q('.chg-station-grid').textContent.includes('沙河'),'stale details');
    expect(q('.chg-stat-n').textContent==='14','wrong total');
    q('.chg-fbtn.free').click();
    expect(q('.chg-fbtn.free[aria-pressed=true]') && !q('.chg-card .chg-capacity:not(.free)'),'free stations');
    q('.chg-seg-btn:first-child').click();
    await ready(()=>q('.chg-marker'), 'filtered map');
    expect(q('.chg-fbtn.free[aria-pressed=true]') && !q('.chg-marker.full'),'map lost filters');
    q('.chg-search').value='-no-such-station-';
    q('.chg-search').dispatchEvent(new Event('input'));
    expect(!q('.chg-marker') && q('.chg-side-count').textContent==='0','empty station filter');
    q('.chg-search').value='';
    q('.chg-search').dispatchEvent(new Event('input'));
    q('.chg-locate').click();
    await ready(()=>q('.chg-marker.selected'), 'selected marker');
    expect(q('.chg-marker.selected').getAttribute('aria-pressed')==='true','selected marker state');
  `,390);
});

it('restores the charger campus and manual pause without starting a hidden poller', {skip:!browser}, () => {
  exerciseWorkspace(`
    let calls = 0, release;
    const timers = new Map();
    const every = window.setInterval.bind(window), clear = window.clearInterval.bind(window);
    window.setInterval = (fn,ms) => {
      if (ms !== 1000) return every(fn,ms);
      timers.set(fn,fn);
      return fn;
    };
    window.clearInterval = id => { if (!timers.delete(id)) clear(id); };
    window.__uestcApi = async path => {
      calls++;
      if (calls === 2) await new Promise(resolve => { release=resolve; });
      return {campus:path.endsWith('=sh')?'sh':'qsh',center:{latitude:30.74,longitude:103.92},stations:[]};
    };
    const toggle = q('.chg-auto');
    const enabled = () => toggle.getAttribute('aria-checked')==='true' && toggle.classList.contains('on');
    expect(!enabled() && q('[data-campus=sh][aria-pressed=true]'),'restored preference');
    field('nav-charger').click();
    await ready(()=>calls===1 && !q('.chg-actions .primary').disabled,'initial load');
    expect(!timers.size && !enabled(),'unexpected interval');
    toggle.click();
    await ready(()=>release,'resume');
    expect(enabled() && timers.size===1 && localStorage.getItem('charger-auto-refresh-demo')==='true','resume state');
    const tick = () => timers.values().next().value();
    tick();
    expect(calls===2,'overlapping request');
    release();
    await delay(20);
    tick();
    await ready(()=>calls===3,'second poll');
    let hidden = true;
    Object.defineProperty(document,'hidden',{get:()=>hidden});
    document.dispatchEvent(new Event('visibilitychange'));
    expect(!timers.size && enabled(),'hidden timer or reset preference');
    hidden=false;
    document.dispatchEvent(new Event('visibilitychange'));
    expect(timers.size===1,'resume on visibility');
    toggle.click();
    expect(!timers.size && !enabled() && localStorage.getItem('charger-auto-refresh-demo')==='false','manual pause');
    q('.chg-campus [data-campus=qsh]').click();
    expect(localStorage.getItem('charger-campus-demo')==='qsh' && !enabled(),'campus change');
    expect(localStorage.getItem('charger-campus')==='sh' && localStorage.getItem('charger-auto-refresh')==='true','demo changed live settings');
  `,390,`
    localStorage.setItem('charger-campus','sh');
    localStorage.setItem('charger-auto-refresh','true');
    localStorage.setItem('charger-campus-demo','sh');
    localStorage.setItem('charger-auto-refresh-demo','false');
  `);
});

it('tracks only one charging session and keeps demo tiles local', { skip: !browser }, () => {
  const html = renderDashboardHtml({ nonce, demo: true });
  const mock = `<script nonce="${nonce}">
    window.fetch = async () => ({ok:true,json:async()=>({ok:true,data:{brief:${JSON.stringify(snapshot.brief)},health:'active',courses:[]}})});
  </script>`;
  const probe = `<script nonce="${nonce}">
    window.addEventListener('load', async () => {
      const find = s => document.querySelector(s);
      const wait = () => new Promise(resolve => setTimeout(resolve, 30));
      const click = async s => { find(s).click(); await wait(); };
      const check = text => {
        if (!find('.chg-tracker').textContent.includes(text)) throw Error('missing ' + text);
      };
      try {
        let tick, status = 2, powerW = 150, fail = false;
        const interval = window.setInterval.bind(window);
        window.setInterval = (fn, ms) => ms === 1000 ? (tick = fn, 999999) : interval(fn, ms);
        window.__uestcApi = async path => {
          if (path.includes('/stations?')) return {campus:'qsh',center:{latitude:30.74,longitude:103.92},
            stations:[{stationId:1,stationName:'demo',freeNum:0,
            totalSlots:1,address:'demo',latitude:30.74,longitude:103.92,distance:100}]};
          if (fail) throw Error('offline');
          return {stationId:1,counts:{busy:1,free:0,broken:0},outlets:[
            {status,serial:1,outletNo:'test1',powerW,fee:1,usedMin:20}]};
        };
        await click('[data-view="charger"]');
        if (!find('.chg-map-stage') || find('.chg-map-tile')) throw Error('demo map');
        if (!tick || !find('.chg-auto.on[aria-checked=true]') || !find('.chg-campus [data-campus=qsh][aria-pressed=true]'))
          throw Error('first visit defaults');
        await click('.chg-seg-btn:last-child');
        await click('.chg-mini-btn.accent');
        await click('.chg-my-btn');
        check('实时监控中');
        const poll = async () => { tick(); await wait(); };
        await poll(); check('已采样 2 次');
        fail = true; await poll(); check('数据待更新');
        fail = false; await poll(); check('已采样 3 次');
        status = 1; await poll(); check('疑似异常断电');
        status = 2; powerW = 42; await poll(); check('疑似异常断电'); check('150W');
        await click('.chg-my-btn'); check('42W'); check('已采样 1 次');
        await click('.chg-btn.on'); check('自动刷新已暂停');
        await click('.chg-tracker-head button');
        await click('.chg-my-btn'); check('自动刷新已暂停');
        if (localStorage.getItem('charger-auto-refresh-demo')!=='false') throw Error('tracking changed manual pause');
        document.body.textContent = 'charger passed';
      } catch (e) { document.body.textContent = e.message; }
    });
  </script>`;
  checkInBrowser(html.replace('</head>', mock + '</head>').replace('</body>', probe + '</body>'),
    'charger passed', ['--virtual-time-budget=3000']);
});

it('links grade terms to the course list, exports a PDF and pins a favorite page', {skip:!browser}, () => {
  exerciseWorkspace(`
    q('[data-view=grade]').click();
    await ready(()=>q('.grade-term'),'grade term list');
    q('[data-grade-view=analytics]').click();
    [...document.querySelectorAll('summary')].find(x=>x.textContent.includes('按学期查看绩点')).click();
    await ready(()=>q('.grade-focus select'),'missing term detail');
    const selector=q('select[aria-label=联动查看学期]');
    expect(selector && selector.options.length>1,'missing linked terms');
    const initial=q('.linked-readout').textContent;
    selector.value='0';
    selector.dispatchEvent(new Event('change'));
    expect(q('.linked-readout').textContent!==initial,'term readout did not update');
    q('.gv-term:last-child').click();
    expect(q('.linked-readout').textContent===initial && selector.value===String(selector.options.length-1),'chart selection');
    let blob, filename;
    URL.createObjectURL=file=>{ blob=file; return 'blob:stub'; };
    HTMLAnchorElement.prototype.click=function(){ filename=this.download; };
    button('导出学业分析 PDF').click();
    await ready(()=>blob && filename,'no PDF download');
    expect(filename.endsWith('.pdf') && blob.type==='application/pdf','wrong report type');
    expect((await blob.slice(0,8).text())==='%PDF-1.4','invalid PDF signature');
    q('[data-desk=settings]').click();
    await ready(()=>q('.nav-favorites'),'pin editor');
    const pin=button('成绩',q('.nav-favorites'));
    expect(pin,'missing grade shortcut');
    pin.click();
    expect(pin.getAttribute('aria-pressed')==='true','pin toggle failed');
  `);
});

it('mobile WebVPN challenge requires user action and only resumes sync after verification', {skip: !browser}, () => {
  const html=renderDashboardHtml({nonce,mobile:true});
  const mock=`<script nonce="${nonce}">
    const brief={...${JSON.stringify(snapshot.brief)},principal:'fixture'};
    let syncs=0,starts=0,stops=0,verified=false;
    const ok=data=>({ok:true,json:async()=>({ok:true,data})});
    window.fetch=async (url,init)=>{
      if(url.startsWith('/api/eams/sync')){
        syncs++;
        if(!verified)return {ok:false,json:async()=>({ok:false,error:{kind:'unauthenticated',
          authScope:'webvpn',requiresMfa:true,message:'HTTP 302'}})};
      }
      if(url==='/api/login/webvpn'){
        starts++;
        return ok({status:'challenge',id:'app',methods:[
          {id:8,name:'微信扫码',kind:'wechat'},{id:4,name:'企业微信',kind:'dynamic_code'},
          {id:3,name:'短信验证码',kind:'dynamic_code'}]});
      }
      if(url==='/api/login/cancel-vpn'){stops++;return ok({status:'cancelled'});}
      if(url==='/api/login/verify' && init.headers['X-Uestc-Attempt']==='app' && JSON.parse(init.body).methodId===4){
        verified=true;return ok({status:'authenticated'});
      }
      return ok({brief,health:'active',courses:[],exams:[],academic:{mode:'webvpn',selected:'webvpn',autoSync:false}});
    };
  </script>`;
  const probe=`<script nonce="${nonce}">
    window.addEventListener('load',async()=>{
      const find=s=>document.querySelector(s),wait=()=>new Promise(done=>setTimeout(done,150));
      try{
        await wait();find('#btnSync').click();await wait();
        const open=find('#problem .webvpn-help button.btn-primary');
        if(!open||starts||syncs!==1)throw Error('user action');
        open.click();await wait();
        if(!find('#loginDialog').open||!find('#phoneLogin').hidden||starts!==1)throw Error('wrong dialog');
        find('#cancelLogin').click();await wait();
        if(stops!==1||syncs!==1||verified)throw Error('cancel');
        open.click();await wait();
        const picker=find('#loginChallenge select');
        if(picker.value!=='3'||picker.options.length!==3)throw Error('sms preference');
        picker.value='8';picker.dispatchEvent(new Event('change'));
        if(!find('#loginChallenge input').hidden)throw Error('scan');
        picker.value='4';picker.dispatchEvent(new Event('change'));
        if(find('#loginChallenge input').hidden)throw Error('code');
        find('#loginChallenge input').value='123456';
        find('#loginChallenge button:last-child').click();await wait();
        if(!verified||syncs!==2||find('#loginDialog').open||stops!==1)throw Error('resume sync');
        document.body.textContent='mobile vpn challenge passed';
      }catch(e){document.body.textContent=e.message}
    });
  </script>`;
  checkInBrowser(html.replace('</head>',mock+'</head>').replace('</body>',probe+'</body>'),
    'mobile vpn challenge passed',['--virtual-time-budget=5000','--window-size=390,844']);
});

it('switches encrypted plan portfolios and opens the course dossier without merging semesters', {skip:!browser}, () => {
  exerciseWorkspace(`
    field('nav-schedule').click();
    const lesson = q('#ttContainer button.tt-block');
    expect(lesson,'missing lesson');
    lesson.click();
    button('课程档案',field('courseDrawer')).click();
    const page = q('.dossier-page');
    expect(page && page.textContent.includes('授课安排'),'missing dossier');
    button('核对成绩',page).click();
    await ready(()=>page.textContent.includes('绩点 3.8'),'matching mark');
    expect(!page.textContent.includes('绩点 2.4'),'mixed terms');
    button('查询同名课程待办',page).click();
    await ready(()=>page.textContent.includes('示例报告'),'assignment not linked');
    q('[aria-label="课程笔记"]',page).value='示例资料';
    button('保存笔记与资料',page).click();
    field('deskClose').click();
    await delay(50);
    button('课程档案',field('courseDrawer')).click();
    expect(q('[aria-label="课程笔记"]').value==='示例资料','notes not restored');
    field('deskClose').click();
    await delay(50);
    field('openSelection').click();
    const picker=field('selectionDialog');
    await ready(()=>q('.scenario-tools',picker),'planner not ready');
    button('复制为新方案',picker).click();
    expect(q('[aria-label="当前方案名称"]',picker).value==='方案 B','copy');
    const weight=q('input[type=number]',picker);
    weight.value='23';
    weight.dispatchEvent(new Event('input'));
    button('切换',picker).click();
    expect(q('input[type=number]',picker).value==='11','shared mutation');
    button('保存到本账号',picker).click();
    await ready(()=>draft.comparison,'unsaved variants');
    expect(draft.comparison.saved[0].plan.courses[0].weight===23,'missing edit');
    picker.close();
    await delay(30);
    field('openSelection').click();
    await ready(()=>q('.scenario-scroll',picker),'portfolio did not reload');
    expect(q('.scenario-scroll tbody',picker).children.length===2,'variant count');
  `,1440,`
    const lesson={courseId:'X.01',courseName:'测试课程',teacher:'甲',room:'清水河',
      weeks:[8],slots:[{dayOfWeek:3,startSection:1,endSection:2}]};
    dashboard.courses=[lesson];
    pages['/api/campus/grades']={items:[
      {courseName:'测试课程',courseCode:'X',semester:'2026-2027 1',overall:'91',gpa:'3.8'},
      {courseName:'测试课程',courseCode:'X',semester:'2025-2026 2',overall:'74',gpa:'2.4'}]};
    pages['/api/campus/mooc-todos']={todos:[{title:'示例报告',courseName:'测试课程'}]};
    let draft={courses:[{id:'X.01',name:'测试课程',teacher:'甲',platform:'A',weight:11,credits:2,
      slots:[{day:3,start:1,end:2,weeks:[8]}]}]};
    const mockFetch=window.fetch;
    window.fetch=async (path,options)=>{
      const url=new URL(path,'http://localhost');
      if(url.pathname!=='/api/selection')return mockFetch(path,options);
      const op=url.searchParams.get('op');
      if(op==='save')draft=JSON.parse(options.body);
      return ok(op==='terms'?pages['/api/campus/terms']:{owner:'demo',draft});
    };
  `);
});

it('summarizes covered campus activity, omits personal details in PNGs and rejects incomplete forecasts', {skip:!browser}, () => {
  exerciseWorkspace(`
    const home=field('plusHome'), panel=field('deskContent');
    button('年度报告',home).click();
    const range=q('[aria-label="报告范围"]',panel);
    range.value='calendar';
    range.dispatchEvent(new Event('change'));
    button('补充成绩与流水',panel).click();
    await ready(()=>panel.textContent.includes('查询完成'),'report');
    expect(panel.textContent.includes('较上一记录学期'),'grade comparison');
    expect(panel.textContent.includes('模拟食堂') && panel.textContent.includes('¥75.00'),'meals double counted');
    expect(panel.textContent.includes('27.00 度'),'energy');
    const copy=CanvasRenderingContext2D.prototype.fillText, labels=[];
    CanvasRenderingContext2D.prototype.fillText=function(value,...args){
      if(this.canvas.width===900)labels.push(String(value));
      return copy.call(this,value,...args);
    };
    button('预览脱敏长图',panel).click();
    expect(labels.length && !/模拟食堂|演示同学|测试课程|绩点|¥|模拟超市|宿舍号/.test(labels.join('')),'redaction');
    range.value='previous';
    range.dispatchEvent(new Event('change'));
    expect(!q('canvas[aria-label="脱敏校园报告预览"]',panel),'stale preview');
    field('deskClose').click();
    await delay(50);
    button('生活预测',home).click();
    expect(panel.textContent.includes('3.00 度') && panel.textContent.includes('08 时段'),'covered energy and charger');
    button('读取本月流水',panel).click();
    await ready(()=>panel.textContent.includes('预计月末余额'),'monthly estimate');
    pages['/api/campus/bills'].recentOnly=true;
    button('读取本月流水',panel).click();
    await ready(()=>panel.textContent.includes('参考度不足'),'partial data');
    expect(!panel.textContent.includes('预计月末余额'),'stale forecast');
  `,390,`
    localStorage.setItem('charger-history-v1-qsh-demo',JSON.stringify(
      [1,2,3].flatMap(i=>[[Date.now()-i*86400000,7,10],[Date.now()-i*86400000+3600000,2,10]])));
  `);
});

it('filters replacement sections by term and code and adds a non-conflicting candidate to a draft', {skip:!browser}, () => {
  exerciseWorkspace(`
    field('electResults').click();
    await ready(()=>q('.election-row'),'missing election row');
    const row=q('.election-row');
    row.open=true;
    button('查看同课号备选班',row).click();
    const options=q('.election-options',row);
    await ready(()=>button('进入选课规划试排',row),'options');
    expect(options.textContent.includes('X.02') && !options.textContent.includes('XA.03'),'cross matching');
    expect(options.textContent.includes('已知上课时段无冲突'),'week mismatch');
    button('进入选课规划试排',row).click();
    const picker=field('selectionDialog');
    await ready(()=>q('[aria-label="X.02 选课平台"]',picker),'missing public sections');
    const section=id=>q('[aria-label="'+id+' 选课平台"]',picker).closest('tr');
    q('select',section('X.01')).value='A';
    button('加入草稿',section('X.01')).click();
    const backup=button('加入备选',section('X.02'));
    expect(!backup.hidden,'no backup action');
    backup.click();
    button('试换 X.02',picker).click();
    expect(q('.selection-week .lesson b',picker).title==='X.02','original retained');
  `,1440,`
    pages['/api/campus/elect-results']={semesterId:'1',logsComplete:true,logsRead:true,scheduleRead:true,
      items:[{courseNo:'X.01',courseName:'示例课',teachers:[],rooms:[],history:[],status:'dropped',reason:'示例'}]};
    pages['/api/campus/week']={semesterId:'1',courses:[{courseName:'另一门课',courseId:'Y.01',weeks:[1,3],
      slots:[{dayOfWeek:1,startSection:1,endSection:2}]}]};
    pages['/api/campus/courses']={semesterId:'1',items:['X.01','X.02','XA.03'].map((courseNo,i)=>({
      courseNo,courseName:'示例课',teacher:'甲',credits:'2',schedule:'周一 1-2 ['+(i===1?'2,4':'1,3')+']'}))};
  `);
});


it('switches settings categories, themes and timed controls without losing the active group', {skip:!browser}, () => {
  for (const width of [390,1440]) exerciseWorkspace(`
    q('[data-desk=settings]').click();
    const current = () => q('.plus-settings').dataset.current;
    const choose = key => q('.pref-rail [aria-controls=pref-'+key+']').click();
    const mode = q('select[aria-label=明暗模式]');
    expect(current()==='display' && q('.pref-hours').hidden,'initial appearance');
    expect(document.querySelectorAll('.pref-shades button').length===8,'palette size');
    button('深色',q('.pref-switch')).click();
    expect(document.documentElement.dataset.theme==='dark','manual night');
    mode.value='timed';
    mode.dispatchEvent(new Event('change'));
    expect(!q('.pref-hours').hidden && q('.pref-switch').hidden,'clock hidden');
    q('[data-shade=green]').click();
    expect(q('[data-shade=green]').getAttribute('aria-pressed')==='true' &&
      document.documentElement.dataset.accent==='green' && mode.value==='manual' &&
      q('.pref-hours').hidden && !q('.pref-switch').hidden,'swatch state');
    const search = value => {
      const input=q('.pref-search input');
      input.value=value;
      input.dispatchEvent(new Event('input'));
    };
    search('不存在的选项');
    expect(!q('.plus-sections>p').hidden && !current(),'empty settings search');
    search('首页快捷入口');
    expect(current()==='home','home not found');
    const pin=q('.pref-quick>div:nth-child(2) button');
    const title=pin.getAttribute('aria-label');
    pin.click();
    expect(q('.pref-quick button').getAttribute('aria-label')===title && current()==='home' &&
      q('.pref-search input').value==='首页快捷入口','pin reset settings');
    search('');
    choose('home');
    const profiles=()=>q('.workspace-profiles');
    const saved=()=>JSON.parse(localStorage.getItem('uestc-view-profiles-v1'));
    expect(!q('input[type=checkbox]',profiles()).checked,'view profiles opt in');
    q('input[type=checkbox]',profiles()).click();
    button('保存当前布局',profiles()).click();
    expect(saved().auto && saved().first && !('private' in saved().first),'bad profile snapshot');
    button('极简',field('pref-home')).click();
    expect(field('kpiStrip').querySelectorAll(':scope > [hidden]').length===3,'minimal layout');
    button('应用布局',profiles()).click();
    expect(!field('kpiStrip').querySelector(':scope > [hidden]'),'restore layout');
    for (const key of ['home','reminders','academic','updates','data','display']) {
      choose(key);
      expect(current()===key && !field('pref-'+key).hidden &&
        document.querySelectorAll('.plus-settings .plus-group:not([hidden])').length===1,'category '+key);
      expect(field('deskContent').scrollWidth<=field('deskContent').clientWidth+2,'overflow '+key);
    }
    q('.pref-private').click();
    expect(document.documentElement.classList.contains('private') && current()==='display','privacy switch');
    q('.pref-private').click();
    q('[data-desk=plan]').click();
    q('[data-desk=settings]').click();
    expect(q('[data-shade=green]').getAttribute('aria-pressed')==='true','accent lost on reopening');
  `,width);
});

it('shows privacy-aware planning controls and intersects only shared slots', {skip:!browser}, () => {
  for (const width of [390,1024]) exerciseWorkspace(`
    const desk=field('deskContent');
    const home=field('plusHome');
    expect(!home.hidden && home.clientWidth<=innerWidth,'home layout');
    button('约自习',home).click();
    const day=q('input[type=date]',desk);
    day.value=day.min;
    const pick=()=>{
      const fields=desk.querySelectorAll('input[type=checkbox]');
      if(!fields.length)return false;
      fields[0].click();
      return true;
    };
    if(!pick()){
      day.stepUp();
      day.dispatchEvent(new Event('change'));
      expect(pick(),'missing free time');
    }
    button('生成我的空档码',desk).click();
    const [mine,other]=desk.querySelectorAll('textarea');
    expect(/^CD1:[0-9:-]+$/.test(mine.value),'unexpected identifiers in shared slots');
    other.value=mine.value;
    button('寻找共同空档',desk).click();
    expect(desk.textContent.includes('2 人 · 1 个可选时段'),'slot match');
    button('查询空教室',desk).click();
    expect(desk.textContent.includes('自习室查询'),'room handoff');
    field('deskClose').click();
    q('[data-desk=settings]').click();
    const filter=q('.plus-menu input',desk);
    filter.value='主题色';filter.dispatchEvent(new Event('input'));
    expect([...desk.querySelectorAll('.plus-group')].some(s=>s.hidden),'settings filter inactive');
    expect(!desk.querySelector('.plus-group').hidden,'settings match lost');
    expect(desk.scrollWidth<=desk.clientWidth+2,'settings overflow');
  `,width);
});
it('previews a week of assistant tasks before saving and undoing the exact batch',{skip:!browser},()=>{
  exerciseWorkspace(askCampus+`
    const plan=await ask('帮我安排未来七天的期末复习');
    expect(plan.includes('本机预览'),'no preview '+plan);
    const card=q('.helper-answer:last-child .plus-answer',panel);
    const approve=q('button.primary',card);
    expect(approve && !approve.disabled,'no confirm');
    approve.click();
    expect(card.textContent.includes('已加入日程'),'did not commit tasks');
    button('撤销本次添加',card).click();
    expect(card.textContent.includes('已撤销'),'batch undo');
    expect(!requests.includes('/api/assistant'),'local scheduling used cloud');
  `,1024);
});


it('previews same-account encrypted device backups and disables blind overwrites', {skip:!browser},()=>{
  exerciseWorkspace(`
    const main=field('deskContent');
    q('[data-desk=settings]').click();
    button('跨设备同步',main).click();
    const set=(label,value)=>{
      const i=q('input[aria-label="'+label+'"]',main);
      i.value=value;i.dispatchEvent(new Event('input'));
    };
    // Chromium's virtual clock advances while WebCrypto and IndexedDB use real time.
    // Let the event loop deliver their callbacks without advancing the emulated timers.
    const settled=async (check,label)=>{
      const until=RealClock.now()+10000;
      const channel=new MessageChannel();
      try {
        while(!check()){
          if(RealClock.now()>until) throw Error(label+' timed out');
          await new Promise(res=>{channel.port1.onmessage=res;channel.port2.postMessage(1);});
        }
      } finally {channel.port1.close();channel.port2.close();}
    };
    const unlock=()=>{
      set('WebDAV 应用密码','local-fixture-pass');
      set('备份加密口令','fixture-encryption-phrase');
    };
    set('专用文件夹','https://dav.example.org/campus/');
    set('WebDAV 用户名','sample-user');
    unlock();
    const read=()=>button('读取云端并对比',main).click();
    read();
    await settled(()=>main.textContent.includes('上传本机加密版本'),'new remote');
    button('上传本机加密版本',main).click();
    await settled(()=>main.textContent.includes('已上传加密版本'),'upload failed '+main.textContent);
    expect(window.sentOnce && !JSON.stringify(window.remote).includes('fixture-encryption-phrase'),'encryption');
    unlock();read();
    await settled(()=>main.textContent.includes('确认恢复'),'decrypt');
    expect(main.textContent.includes('已关闭上传') && !main.textContent.includes('覆盖云端'),'etag guard');
    button('确认恢复',main).click();
    await settled(()=>main.textContent.includes('已恢复到本机'),'restore');
    await settled(()=>main.textContent.includes('对比并恢复'),'history');
  `,1024,`
    delete dashboard.mode;
    const base=window.fetch;
    window.fetch=async(url,opts)=>{
      if(url!=='/api/devices')return base(url,opts);
      const body=JSON.parse(opts.body);
      if(JSON.stringify(body).includes('fixture-encryption-phrase'))throw Error('sync leaked encryption phrase');
      if(body.action==='upload'){
        if(body.etag!==null || window.sentOnce)throw Error('blind write');
        window.remote=body.archive;window.sentOnce=true;
        return ok({});
      }
      return ok(window.remote?{archive:window.remote}:{missing:true,etag:null});
    };
  `);
});

it('restores local dorm ledgers and supports repeat tasks, checklist gates and drag rescheduling', {skip:!browser},()=>{
  for(const width of [390,1024]) exerciseWorkspace(`
    const desk=field('deskContent');
    const click=name=>{
      const b=button(name,desk);
      if(!b)throw Error('missing '+name+' '+desk.textContent.slice(0,250));
      b.click();
    };
    button('约自习',field('plusHome')).click();
    click('创建共享宿舍');
    await ready(()=>button('登记记录',desk),'dorm start '+desk.textContent);
    const t=q('input[aria-label="共享清单内容"]',desk);
    t.value='清扫';
    click('添加到清单');
    expect(desk.textContent.includes('清扫'),'task creation');
    const type=q('select[aria-label="任务类型"]',desk);
    type.value='duty';
    click('保存分配');
    expect(desk.textContent.includes('值日'),'assignment');
    q('input[aria-label="金额（元）"]',desk).value='23.55';
    q('input[aria-label="备注"]',desk).value='电费';
    click('登记记录');
    expect(desk.textContent.includes('23.55'),'payment');
    expect(desk.scrollWidth<=desk.clientWidth+2,'dorm overflow');
    click('结束协作');
    click('恢复房间');
    await ready(()=>desk.textContent.includes('23.55'),'room history');
    click('结束协作');
    q('[data-desk=plan]').click();
    click('＋ 添加日程');
    q('#taskForm input',desk).value='孤立测试';
    const repeat=q('select[aria-label="重复频率"]',desk);
    repeat.value='week';repeat.dispatchEvent(new Event('change'));
    q('textarea[aria-label="子任务"]',desk).value='准备材料';
    q('select[aria-label="任务优先级"]',desk).value='high';
    click('保存日程');
    click('待办详情');
    click('四象限');
    expect(desk.querySelectorAll('.task-board .task-card[draggable]').length>=4,'repeat');
    expect(desk.textContent.includes('准备材料'),'subtask');
    const card=q('.task-card[draggable]',desk);
    button('完成',card).click();
    expect(field('deskLive').textContent.includes('子任务'),'completion guard');
    q('input[type=checkbox]',card).click();
    expect(desk.textContent.includes('1 / 1'),'subtask update');
    const drag=new DataTransfer();
    q('.task-card[draggable]',desk).dispatchEvent(new DragEvent('dragstart',{dataTransfer:drag}));
    q('.task-days span:nth-of-type(2)',desk).dispatchEvent(new DragEvent('drop',{dataTransfer:drag}));
    expect(field('deskLive').textContent.includes('已改至'),'drag day');
    expect(desk.scrollWidth<=desk.clientWidth+2,'board overflow');
  `,width);
});

it('compares migration snapshots per record and reconnects without refilling protected credentials', {skip:!browser},()=>{
 exerciseWorkspace(`
    const main=field('deskContent');
    const connect=()=>{
      q('[data-desk=settings]').click();button('跨设备同步',main).click();
    };
    connect();
    const fill=(label,value)=>{const n=q('input[aria-label="'+label+'"]',main); n.value=value;n.dispatchEvent(new Event('input'));};
    const settled=async(test,label)=>{
      const until=RealClock.now()+5500, channel=new MessageChannel();
      try {while(!test()){
        if(RealClock.now()>until)throw Error('timeout at '+label+' '+main.textContent.slice(-450));
        await new Promise(res=>{channel.port1.onmessage=res;channel.port2.postMessage(1);});
      }}finally{channel.port1.close();channel.port2.close();}
    };
    fill('备份加密口令','only-for-test-backup');
    button('创建迁移快照',main).click();
    await settled(()=>button('导出此快照',main),'snapshot');
    q('[data-desk=plan]').click();
    button('＋ 添加日程',main).click();
    q('#taskForm input',main).value='isolated local task';
    button('保存日程',main).click();
    connect();
    fill('备份加密口令','only-for-test-backup');
    await settled(()=>button('对比并恢复',main),'restore action');
    button('对比并恢复',main).click();
    await settled(()=>button('确认恢复',main),'restore preview');
    q('.transfer-preview .desk-flex button',main).click();
    const row=q('.record-diff',main);
    expect(!!row && row.textContent.includes('isolated local task'),'diff');
    const pick=q('select',row);
    pick.value='remote';pick.dispatchEvent(new Event('change'));
    button('确认恢复',main).click();
    await settled(()=>main.textContent.includes('已恢复到本机'),'restore');
    fill('专用文件夹','https://dav.example.org/campus/');
    fill('WebDAV 用户名','fake-account');
    fill('WebDAV 应用密码','fake-app-pass');
    fill('备份加密口令','only-for-test-backup');
    button('读取云端并对比',main).click();
    await settled(()=>button('开启自动同步并首次上传',main),'compare remote');
    button('开启自动同步并首次上传',main).click();
    await settled(()=>button('暂停自动同步',main),'start');
    button('暂停自动同步',main).click();
    button('恢复自动同步',main).click();
    await settled(()=>button('暂停自动同步',main),'reconnect');
    button('使用现有连接对比',main).click();
    await settled(()=>button('确认恢复',main),'saved compare');
    expect(!q('input[aria-label="WebDAV 应用密码"]',main).value,'secret');
    expect(!q('input[aria-label="备份加密口令"]',main).value,'phrase');
    expect(!q('.record-diff',main),'not aligned');
    q('[data-desk=plan]').click();
    expect(!main.textContent.includes('isolated local task'),'not removed');
  `,390,`
    delete dashboard.mode;
    const oldFetch=window.fetch;
    window.fetch=async(url,opts)=>{
      if(url!=='/api/devices')return oldFetch(url,opts);
      const body=JSON.parse(opts.body);
      if(body.pass!=='fake-app-pass'||body.phrase)throw Error('unexpected data');
      if(body.action==='upload'){
        if(body.etag!==null || window.remote)throw Error('unexpected request');
        window.remote=body.archive;
        return ok({});
      }
      return ok({archive:window.remote,etag:window.remote?'"v1"':null});
    };
  `);
});

it('opens the new campus tools and keeps them usable across viewport sizes', {skip:!browser},()=>{
  for (const width of [390,1440]) exerciseWorkspace(`
    const launch=key=>{
      if(field('campusDesk').open)field('campusDesk').close();
      field('allServices').click();
      q('[data-destination='+key+']').click();
    };
    expect(q('.campus-scene')?.offsetWidth,'missing home scene');
    launch('services');
    const main=field('deskContent');
    button('借阅',main).click();
    q('input[type=text]',main).value='测试资料';
    button('登记',main).click();
    expect(q('.studio-log',main).textContent.includes('测试资料'),'life log');
    button('完成',main).click();
    expect(q('.studio-log',main).textContent.includes('已完成'),'state change');
    launch('atlas');
    q('input[type=text]',main).value='教学楼';
    q('input[type=number]',main).value='750';
    button('保存地点',main).click();
    expect(q('.studio-log',main).textContent.includes('750'),'missing place');
    expect(main.scrollWidth<=main.clientWidth+2,'atlas overflow');
    launch('settings');
    const theme=q('select[aria-label=主题色]');
    expect(theme.options.length===8,'missing palette');
    theme.value='oled';theme.onchange();
    expect(document.documentElement.dataset.theme==='dark','dark preset');
    const tab=q('select[aria-label="手机导航第 2 项"]');
    tab.value='grade';tab.onchange();
    if(innerWidth<860)expect(q('#mainNav [data-view=grade]').offsetWidth,'custom navigation');
    launch('assistant');
    expect(q('.campus-helper').dataset.display==='work' && !field('campusAssistant').hidden,'assistant workspace');
    button('设置',field('campusAssistant')).click();
    expect(q('.helper-extras').offsetWidth,'advanced assistant settings');
  `,width);
});

it('keeps local model answers and encrypted history on the device', {skip:!browser},()=>{
  exerciseWorkspace(`
    const panel=field('campusAssistant');
    q('.helper-bubble').click();
    button('设置',panel).click();
    const policy=q('.helper-policy',panel);
    policy.open=true;
    const duration=q('select',policy);
    duration.value='45';duration.onchange();
    const [price,cap]=policy.querySelectorAll('input[type=number]');
    price.value='0.02';cap.value='0.01';
    button('保存学习偏好与预算',policy).click();
    expect(q('select',policy).value==='45' && +q('input[type=number]',policy).value===0.02,'policy save');
    const history=q('.helper-extras input[type=checkbox]',panel);
    history.click();
    const model=q('[aria-label="Ollama 本机模型"]',panel);
    model.value='test';model.onchange();
    q('[aria-label="优先使用本机 Ollama"]',panel).click();
    button('返回问答',panel).click();
    const question=q('textarea',panel);
    question.value='简述力学';
    button('发送',panel).click();
    await ready(()=>q('.helper-answer strong',panel)?.textContent==='本地答案','no formatted answer');
    expect(!requests.includes('/api/assistant/cloud')&&!q('.helper-copy img',panel),'executed arbitrary markup');
    button('设置',panel).click();
    const search=q('[aria-label="搜索本机对话"]',panel);
    // Keep Chromium's virtual clock alive while real IndexedDB and WebCrypto callbacks run.
    const keepAlive=new MessageChannel();
    const started=RealClock.now();
    keepAlive.port1.onmessage=()=>{if(RealClock.now()-started<5000)keepAlive.port2.postMessage(1);};
    keepAlive.port2.postMessage(1);
    search.value='力学';await search.oninput();
    expect(search.parentElement.textContent.includes('简述力学'),'history missing');
    expect(!JSON.stringify(localStorage).includes('简述力学'),'plain history');
    history.checked=false;await history.onchange();
    keepAlive.port1.close();keepAlive.port2.close();
    expect(!search.parentElement.textContent.includes('简述力学'),'history remains');
  `,1024,`
    delete dashboard.mode;
    pages['/api/ollama']={answer:'**本地答案** <img src=x> '};
  `);
});

it('restores timetable history locally and isolates attendance rules by course',{skip:!browser},()=>{
  exerciseWorkspace(`
    const main=field('deskContent');
    field('btnCoursePlan').click();
    const restore=button('恢复左侧版本',main);
    expect(restore && !restore.disabled,'missing history');
    restore.closest('details').open=true;
    expect(q('.lesson-diff',main).textContent.includes('历史教室'),'room change');
    restore.click();
    field('confirmOk').click();
    await ready(()=>button('返回最新版本',main),'restore did not complete');
    expect(window.__uestcState.courses[0].room==='历史教室','historical course missing');
    button('返回最新版本',main).click();
    expect(window.__uestcState.courses[0].room!=='历史教室','latest timetable not restored');
    const attendance=q('[aria-label=考勤课程]',main);
    expect(attendance?.options.length>1,'attendance courses missing');
    const section=attendance.closest('details');
    section.open=true;
    const status=()=>q('[aria-label=出勤状态]',section);
    const session=()=>q('[aria-label=选择课次]',section);
    session().value='0';session().onchange();
    status().value='请假';status().onchange();
    q('[aria-label=原因或备注]',section).value='学术交流';
    button('登记出勤',section).click();
    expect(section.textContent.includes('学术交流')&&!section.textContent.includes('已低于'),'recorded leave');
    q('input[type=checkbox]',section).click();
    button('保存规则',section).click();
    expect(section.textContent.includes('已低于个人预警线'),'attendance warning');
    attendance.selectedIndex=1;attendance.onchange();
    expect(!section.textContent.includes('学术交流'),'attendance leaked');
    attendance.selectedIndex=0;attendance.onchange();
    button('修改',section).click();
    button('清除此条出勤记录',section).click();
    expect(!section.textContent.includes('学术交流')&&!section.textContent.includes('已低于'),'cleared record');
    session().selectedIndex=session().options.length-1; session().onchange();
    expect(![...status().options].some(o=>o.value==='到课'),'future attendance');
    expect(main.scrollWidth<=main.clientWidth+2,'attendance overflow '+main.scrollWidth+'/'+main.clientWidth);
  `,360,`
    const prior=structuredClone(dashboard.courses);
    prior[0].room='历史教室';
    dashboard.scheduleTerms=[{id:'1',label:'2026-2027-1',courses:dashboard.courses,syncedAt:Date.now(),
      history:[{syncedAt:Date.now()-86400000,courses:prior}]}];
  `,true);
});

it('keeps personal growth, roommate settlements and home artwork usable on narrow and wide screens', {skip:!browser},()=>{
  for(const width of [360,1440])exerciseWorkspace(`
    const fits=(area,label)=>{
      expect(area?.clientWidth>0 && area.scrollWidth<=area.clientWidth+2,
        label+' overflow '+area?.scrollWidth+'/'+area?.clientWidth+' in '+innerWidth);
    };
    expect(innerWidth===${width},'wrong viewport '+innerWidth);
    const main=field('deskContent'),home=field('view-today');
    const summary=q('.pulse-summary',home);
    expect(summary && summary.querySelectorAll('.pulse-link').length===6,'daily digest');
    summary.open=true;
    fits(summary,'digest');
    button('极简首页',home).click();
    expect(home.classList.contains('pulse-light'),'minimal home');
    button('完整首页',home).click();
    expect(!home.classList.contains('pulse-light'),'full home');

    const area=field('editHomeRegion');
    const tile=()=>q('#kpiStrip .tile');
    const select=(name,value)=>{
      const s=q('[aria-label="'+name+'"]',area);
      expect(s,'missing selector '+name);
      s.value=value;s.onchange();
    };
    field('editWorkbench').click();
    fits(area,'artwork editor');
    select('宿舍电量插画','mail');
    select('宿舍电量颜色','green');
    expect(tile().dataset.art==='mail' && tile().classList.contains('green'),'artwork preview');
    button('取消',area).click();
    expect(tile().dataset.art==='power' && tile().classList.contains('purple'),'artwork cancel');
    field('editWorkbench').click();
    select('宿舍电量插画','exam');
    button('保存布局',area).click();
    expect(tile().dataset.art==='exam','artwork saved');
    fits(home,'home after editing');

    const growth=[...home.querySelectorAll('.pulse-link')].find(b=>b.textContent.includes('成长中心'));
    growth.closest('details').open=true;
    growth.click();
    button('新增科研记录',main).click();
    fits(main,'growth form');
    q('input[placeholder="如 申请材料初稿"]',main).value='模拟课题';
    q('textarea[placeholder^="每行一项"]',main).value='初稿\\n复核\\n初稿';
    button('保存记录',main).click();
    const row=()=>q('.pulse-row',main);
    expect(row()?.textContent.includes('模拟课题')&&row().textContent.includes('0/2'),'growth checklist');
    q('input[type=checkbox]',row()).click();
    expect(row().textContent.includes('1/2'),'growth progress');
    button('竞赛',main).click();
    expect(!row(),'track isolation');
    button('科研',main).click();
    expect(row()?.textContent.includes('1/2'),'checklist persisted');
    fits(main,'growth record');

    field('campusDesk').close();
    field('allServices').click();
    q('[data-destination=house]').click();
    q('input[placeholder^="成员昵称"]',main).value='甲、乙、丙';
    button('保存成员',main).click();
    q('input[placeholder="金额"]',main).value='10.01';
    button('记一笔',main).click();
    const has=s=>main.textContent.includes(s);
    expect(has('乙 → 甲 · ¥3.34') && has('丙 → 甲 · ¥3.33') && has('收 ¥6.67'),'remainder split');
    fits(main,'shared ledger');
    button('登记已转账',main).click();
    field('confirmOk').click();
    await ready(()=>has('流水 · 2'),'settlement not recorded');
    expect(has('结清') && has('收 ¥3.33') && q('.pulse-head h3',main).textContent==='¥10.01','settlement total');
    button('撤销',main).click();
    field('confirmOk').click();
    await ready(()=>has('流水 · 1') && has('收 ¥6.67'),'settlement undo');
    fits(main,'ledger after undo');
    expect(!pageErrors.length,'page error '+pageErrors.join(' '));
  `,width,`
    const pageErrors=[];
    window.addEventListener('error',e=>pageErrors.push(e.message));
    window.addEventListener('unhandledrejection',e=>pageErrors.push(String(e.reason)));
  `,true);
});

it('previews, cancels and saves a home layout at desktop and mobile widths', {skip:!browser},()=>{
  for(const width of [390,1440])exerciseWorkspace(`
    const edit=field('editWorkbench'),area=field('editHomeRegion');
    const tile=()=>q('#kpiStrip .tile');
    edit.click();
    expect(!area.hidden && q('.workspace-slot',area),'open editor');
    expect(area.scrollWidth<=area.clientWidth+2,'editor overflows');
    button('常规',area).click();
    expect(tile().classList.contains('wide'),'preview size');
    q('[data-pos="0"] input',area).click();
    expect(tile().hidden,'preview visibility');
    button('取消',area).click();
    expect(area.hidden && !tile().hidden && !tile().classList.contains('wide'),'cancel preview');
    edit.click();
    q('[aria-label="宿舍电量后移"]',area).click();
    expect(tile().style.order==='1','move');
    button('保存布局',area).click();
    edit.click();
    expect(q('.workspace-slot',area).dataset.pos==='1','saved order');
    button('恢复默认',area).click();
    button('保存布局',area).click();
    expect(tile().style.order==='0','reset order');
  `,width);
});
