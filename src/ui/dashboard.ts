import { powerView } from './powerView.js';
import { planView } from './planView.js';
import { learningView } from './learningView.js';
import { campusNavigation, navigationRuntime } from './campusNavigation.js';
import { accountView } from './accountView.js';
import { timetableView } from './timetableView.js';
import { messageViews } from './messageViews.js';
import { shuttleBoard, shuttleView } from './shuttleView.js';
import { examViews } from './examViews.js';
import type { AcademicCacheStore, PowerSnapshot } from '../core/config.js';
import type { PowerTrendReport } from '../modules/power.js';
import { SHUTTLE_DEPARTURES } from '../modules/life.js';
import type { TodayBriefReport } from '../modules/today.js';
import { campus, campusEmblem, dashboardTemplates, icon } from './art.js';
import { gradeLayout } from './gradeLayout.js';
import { gradeAnalytics } from './gradeAnalytics.js';
import { examFocus } from './examFocus.js';
import { electResultsView } from './electResultsView.js';
import { coursePlan } from './coursePlan.js';
import { noticeExtras } from './noticeExtras.js';
import { finance } from './finance.js';
import { personalize } from './personalize.js';
import { assistantCampus } from './assistantCampus.js';
import { assistantActions } from './assistantActions.js';
import { assistantView } from './assistantView.js';
import { living } from './living.js';
import { pulse } from './pulse.js';
import { growth } from './growth.js';
import { studio } from './studio.js';
import { desktopView } from './desktopView.js';
import { trayBridge } from './trayBridge.js';
import { examWatch } from './examWatch.js';
import { studyPlanner } from './studyPlanner.js';
import { todoCenter } from './todoCenter.js';
import { gradeReportView } from './gradeReportView.js';
import { academicHub } from './academicHub.js';
import { webStyle } from './webStyle.js';
import { queryControl } from './queryControl.js';
import { moneyView } from './moneyView.js';
import { degreeView } from './degreeView.js';
import { feed } from './feed.js';
import { journal } from './journal.js';
import { dayGuide } from './dayGuide.js';
import { webTools } from './webTools.js';
import { workspaceState } from './workspaceState.js';
import { workbench } from './workbench.js';
import { lifeInsights } from './lifeInsights.js';
import { dataTools } from './dataTools.js';
import { datePicker } from './datePicker.js';
import { mobileWidgets } from './mobileWidgets.js';
import { courseDossier } from './courseDossier.js';
import { deviceSync } from './deviceSync.js';
import { campusRecap } from './campusRecap.js';
import { campusPlus } from './campusPlus.js';
import { deskCore } from './deskCore.js';
import { planner } from './planner.js';
import { study } from './study.js';
import { billCharts } from './billCharts.js';
import { spending } from './spending.js';
import { preferences } from './preferences.js';
import { mailPanel } from './mailPanel.js';
import { inboxTools } from './inboxTools.js';
import { phoneSync } from './phoneSync.js';
import { importPanel } from './importPanel.js';
import { syncTools } from './syncTools.js';
import { upgradesStyle } from './upgradesStyle.js';
import { deskStyle } from './deskStyle.js';
import { dashboardStyles } from './dashboard-styles.js';
import { chargerStyle } from './chargerStyle.js';
import { desktopCss, desktopRuntime } from './webAssets.js';
import { gradeWidgets } from './gradeWidgets.js';
import { motionRuntime } from './motion.js';
import { clientRuntimeBundle, clientParts } from './generated/clientRuntime.js';

export interface StaticDashboardSnapshot {
  mode: 'static';
  brief: TodayBriefReport;
  cache: AcademicCacheStore;
  powerTrend: PowerTrendReport | null;
  powerHistory: PowerSnapshot[];
}

const deskTabs = [
  ['plan', '日程', 'calendar'], ['grade', '成绩', 'exam'], ['room', '自习室', 'cap'],
  ['bill', '消费', 'card'], ['find', '搜索', 'book'], ['settings', '偏好', 'bell'],
] as const;
const deskLinks = deskTabs.map(([id,label,symbol]) =>
  '<button type="button" data-desk="' + id + '">' + icon(symbol) + label + '</button>').join('');
const deskModal = `<dialog id="campusDesk" aria-label="校园工具">
  <div class="desk-head" role="group" aria-label="校园工具">${deskLinks}
    <button type="button" id="deskClose" aria-label="关闭校园工具" title="关闭">${icon('close')}</button></div>
  <div id="deskLive" role="status"></div><div id="deskContent"></div></dialog>`;

const campusSites = [
  { title: '学校官网', detail: '学校概况 · 校园新闻', href: 'https://www.uestc.edu.cn/', tone: 'purple', symbol: 'university' },
  { title: '教务处', detail: '教学管理 · 办事指南', href: 'https://www.jwc.uestc.edu.cn/', tone: 'blue', symbol: 'cap' },
  { title: '学工部', detail: '学生资助 · 就业指导', href: 'https://xgb.uestc.edu.cn/', tone: 'green', symbol: 'people' },
  { title: '云中成电', detail: '在线办事 · 服务查询', href: 'https://eportal.uestc.edu.cn/new/index.html?browser=no', tone: 'yellow', symbol: 'services' },
  { title: '正版软件', detail: '软件下载 · 激活指南', href: 'https://ms.uestc.edu.cn/', tone: 'c5', symbol: 'software' },
  { title: '大创', detail: '创新创业 · 训练计划', href: 'https://cxxl.uestc.edu.cn/System/Home/Default', tone: 'purple', symbol: 'bulb' },
  { title: '成电党员培训系统', detail: '党员培训 · 在线学习', href: 'https://dyjbpx.uestc.edu.cn/dyuser/#/home/index', tone: 'blue', symbol: 'book' },
] as const;

const campusLinks = campusSites.map(({ title, detail, href, tone, symbol }) => `
        <a class="${tone}" href="${href}" target="_blank" rel="noopener noreferrer"
           aria-label="${title}（在新标签页打开）">
          <i class="tint">${icon(symbol)}</i>
          <span><strong class="row-title">${title}</strong><small>${detail}</small></span>
          ${icon('arrow')}
        </a>`).join('');

function safeJsonForScript(obj: unknown): string {
  return JSON.stringify(obj)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

const readNoticesButton = `<button type="button" class="link read-all" data-read-notices disabled>
  ${icon('readAll')}全部已读
</button>`;

const noticeFilters = `<div class="switch notice-filters" role="group" aria-label="按通知来源筛选" hidden>
  <button type="button" data-notice-source="" aria-pressed="true">全部</button>
  <button type="button" data-notice-source="校内通知" aria-pressed="false">校内<span>通知</span></button>
  <button type="button" data-notice-source="学生事务公告" aria-pressed="false" title="教务处 · 学生事务公告">学生事务<span>公告</span></button>
  <button type="button" data-notice-source="教师事务公告" aria-pressed="false" title="教务处 · 教师事务公告">教师事务<span>公告</span></button>
</div>
<div class="meta notice-warning" role="status" hidden></div>`;

const SAFE_NONCE_RE = /^[A-Za-z0-9+/=_-]{8,128}$/;

export function renderDashboardHtml(options: {
  nonce: string;
  progressive?: boolean;
  splitAssets?: boolean;
  offlinePlanner?: boolean;
  demo?: boolean;
  android?: boolean;
  mobile?: boolean;
  staticSnapshot?: StaticDashboardSnapshot;
}): string {
  const { nonce, staticSnapshot } = options;
  const desktop = options.splitAssets && !options.mobile && !options.android && !options.offlinePlanner && !staticSnapshot;
  const styles = desktop ? '' : dashboardStyles + (staticSnapshot ? '' : deskStyle + upgradesStyle + chargerStyle + webStyle);
  const startClient = desktop ? desktopRuntime : [
    clientRuntimeBundle, gradeWidgets,
    'const feature = async () => ({ ...__uestcClient, createGradeWidgets });',
    'const pageFeatures = () => {};',
    '__uestcClient.initSelection(' + (options.offlinePlanner ? 'true' : 'false') + ', downloadFile);',
  ].join('\n');
  const showCharger = !staticSnapshot && !options.offlinePlanner;
  const navigation = campusNavigation(!!staticSnapshot, showCharger);
  if (!SAFE_NONCE_RE.test(nonce)) {
    throw new Error('Invalid CSP nonce format');
  }
  const bootstrapCode = staticSnapshot
    ? `window.__UESTC_STATIC__ = ${safeJsonForScript(staticSnapshot)};`
    : 'window.__UESTC_STATIC__ = null;';
  const staticCspMeta = staticSnapshot
    ? `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; img-src 'self' data:; base-uri 'none'; form-action 'none';">`
    : '';

  return `<!doctype html>
<html lang="zh-CN" data-theme="light"${staticSnapshot ? '' : ' class="campus-app" data-side="full"'}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
${staticCspMeta}
<meta name="description" content="电子科技大学校园控制台，查看课表、考试、电费、一卡通、校车和消息。">
<meta name="theme-color" content="#f6f7fc">
${desktop && !options.demo ? '<link rel="manifest" href="/campus-manifest.webmanifest">' : ''}
<link id="campusIcon" rel="icon" type="image/png">
<script nonce="${nonce}">
  try {
    if (localStorage.getItem('uestc-ui-theme') === 'dark') document.documentElement.dataset.theme = 'dark';
  } catch {
    // Storage can be disabled on file: URLs.
  }
</script>
<title>成电校园 · UESTC Campus</title>
${desktop ? `<link rel="stylesheet" nonce="${nonce}" href="${desktopCss}">` : ''}
<style nonce="${nonce}">${styles}
#phoneLogin:not([hidden]){display:grid;gap:14px;margin-top:12px}
#phoneLogin label{display:grid;gap:7px;text-align:left;font-size:14px;font-weight:600}
#phoneLogin input{width:100%;border:1px solid var(--border);padding:12px;border-radius:12px;background:var(--bg);color:var(--text);font-size:16px}
#phoneLogin button{justify-self:stretch;justify-content:center}
#loginChallenge input,#loginChallenge select,#loginChallenge button{margin:5px;padding:8px;max-width:100%}
#selectionDialog{width:min(1080px,96vw);max-height:92dvh;border:1px solid var(--border);border-radius:20px;background:var(--surface);color:var(--text);padding:20px;margin:auto;overflow:auto}
#selectionDialog::backdrop{background:rgba(11,22,48,.5)}
#selectionDialog header{display:flex;align-items:center;flex-wrap:wrap;gap:8px}
#selectionDialog h2{margin-right:auto}
#selectionDialog h3{margin:22px 0 8px}
#selectionDialog p{margin:12px 0;line-height:1.7}
#selectionDialog .desk-sensitive>div{overflow-x:auto}
#selectionDialog strong{display:inline-block;margin:0 8px 10px 0;padding:10px 14px;border-radius:12px;color:var(--accent);background:var(--bg)}
#selectionDialog table{width:100%;min-width:700px;border-collapse:collapse;font-size:14px}
#selectionDialog td,#selectionDialog th{padding:8px;text-align:left;border-bottom:1px solid var(--border)}
#selectionDialog th,#selectionDialog small{color:var(--muted)}
#selectionDialog input:not([type=file]),#selectionDialog select{font:inherit;padding:6px;border-radius:8px;color:var(--text);background:var(--bg);border:1px solid var(--border)}
#selectionDialog input[type=number]{width:76px}
#selectionDialog summary{cursor:pointer}
#selectionDialog .desk-btn{white-space:nowrap}
#selectionDialog h3 small{margin-left:12px;font-size:14px;font-weight:400}
#selectionDialog .selection-week{table-layout:fixed;min-width:850px;border-collapse:separate;border-spacing:3px}
#selectionDialog .selection-week :is(td,th){height:42px;text-align:center;vertical-align:middle;background:var(--bg);border:0;border-radius:7px}
#selectionDialog .selection-week th:first-child{width:52px;position:sticky;left:0;background:var(--surface)}
#selectionDialog .selection-week .lesson{background:var(--soft);color:var(--ink);box-shadow:inset 3px 0 var(--ink);border-radius:10px;line-height:1.5;overflow-wrap:anywhere}
#selectionDialog .lesson b,#selectionDialog .lesson span{display:block}
#selectionDialog .lesson b{margin:3px 0;font-size:15px}
#selectionDialog .lesson span{font-size:12px;text-wrap:balance}
#selectionDialog .lesson span:first-child{font-variant-numeric:tabular-nums}
#selectionDialog .lesson b+span{line-height:1.4}
#selectionDialog .clash span:first-child{font-weight:700}
#selectionDialog button:disabled{opacity:.5}
#main:not([data-page="today"]):not([data-page="schedule"]) :is(#btnSync,#openSelection){display:none!important}
</style>
</head>
<body>
<a class="skip" href="#main">跳至主要内容</a>
<header class="topbar">
  <div class="wrap headbar">
    <button type="button" class="brand" data-go="today" aria-label="成电校园，返回今日总览">
      <img id="emblem-light" width="44" height="44" alt="" src="${campusEmblem('light')}">
      <img id="emblem-dark" width="44" height="44" alt="" src="${campusEmblem('dark')}">
      <span>
        成电校园
        <small>UESTC CAMPUS</small>
      </span>
    </button>
    <nav id="mainNav" class="nav" role="tablist" aria-label="校园服务">${navigation.tabs}</nav>
    ${staticSnapshot ? '' : `<div class="page-path"><span id="pageGroup"></span>${icon('right')}<strong id="pageName"></strong></div>
    <button type="button" id="allServices" aria-label="全部服务" data-directory aria-haspopup="dialog" aria-controls="serviceDirectory">
      ${icon('services')}<span>全部服务</span><b>全部</b>
    </button>`}
    <div class="tools">
      ${staticSnapshot ? '' : '<label class="top-query">' + icon('search') + '<input type="search" id="topQuery" autocomplete="off" placeholder="搜索" aria-label="搜索校园服务和课程"><kbd>Ctrl K</kbd></label>'}
      <button class="icon-btn" id="btnTheme" aria-label="切换深色模式" title="切换深色模式">${icon('moon')}</button>
      <button
        class="icon-btn"
        id="btnAlerts"
        aria-label="校园提醒"
        title="校园提醒"
        aria-expanded="false"
        aria-controls="alertsPanel"
      >
        ${icon('bell')}
        <span id="alertDot" hidden></span>
      </button>
      <div class="divide"></div>
      <button
        id="userBtn"
        class="avatar"
        title="查看账号与数据状态"
        aria-label="账号与数据状态"
        aria-expanded="false"
        aria-controls="userPanel"
      >
        ${icon('cap')}
      </button>
      <div hidden id="alertsPanel" class="popover">
        <strong>校园提醒</strong>
        <div id="alertsBox"></div>
        ${staticSnapshot ? '' : '<button type="button" class="link" data-desk="timeline">变更时间线</button>'}
      </div>
      <div hidden id="userPanel" class="popover">
        <strong>账号与数据</strong>
        <div id="profile"></div>
        ${staticSnapshot ? '' : '<div class="desk-flex" id="deskTools"><button type="button" data-desk="settings" class="desk-btn">偏好与提醒</button><button class="desk-btn" id="deskPrivate">隐私模式</button></div>'}
        ${staticSnapshot ? '' : '<button class="link" id="profileLogin">微信重新登录</button>'}
      </div>
    </div>
  </div>
</header>
${navigation.directory}
<main id="main" tabindex="-1" class="wrap" data-page="today">
  ${staticSnapshot ? '' : `<div id="pullRefresh" class="ptr" aria-hidden="true"><div class="ptr-pill"><svg class="ptr-ring" viewBox="0 0 22 22"><circle class="ptr-track" cx="11" cy="11" r="8"/><circle class="ptr-arc" cx="11" cy="11" r="8"/><path class="ptr-check" d="M7.2 11.4l2.4 2.4 5.2-5.4"/></svg><span class="ptr-text">下拉刷新校园数据</span></div></div>`}
  ${staticSnapshot ? '' : '<div class="welcome-grid">'}
  <div class="hero">
    ${campus}
    ${staticSnapshot ? '' : '<button id="compactHero" type="button" aria-expanded="true">收起横幅</button>'}
    <div class="hero-copy">
      <h1 id="heroTitle">成电校园</h1>
      <div id="hdrMeta" class="meta">${icon('calendar')}正在读取校园数据…</div>
      <div class="actions">
        <button class="btn btn-primary" id="btnSync" ${options.offlinePlanner ? 'hidden' : ''} title="同步本学期课表与考表，可在偏好中选择教务连接">${icon('cloud')}同步教务</button>
        ${staticSnapshot ? '' : '<button class="btn glass" id="openSelection" type="button" title="选课规划">' + icon('list') + (options.offlinePlanner ? '本地选课规划' : '选课规划') + '</button>'}
        ${staticSnapshot || options.offlinePlanner ? '' : '<button type="button" class="btn glass" id="electResults" data-desk="elections">选课结果</button>'}
        <button class="btn glass" id="btnRefresh" title="刷新校园数据，课表和考表使用已有记录">${icon('refresh')}刷新数据</button>
        <span id="status" role="status"></span>
      </div>
    </div>
  </div>
  ${staticSnapshot ? '' : `<aside class="quick-panel card">
    <div class="quick-head"><h2>常用工具</h2><button type="button" class="link" data-directory aria-haspopup="dialog">全部服务 ${icon('right')}</button></div>
    <div class="desk-bar">${deskLinks}</div></aside></div>`}
  ${staticSnapshot ? '' : `<div id="loginBar" role="status" hidden><span id="loginText"></span>
    <button type="button" id="loginButton" class="btn btn-primary">重新登录</button>
  </div>`}
  ${staticSnapshot ? '' : '<div id="schoolStatus" role="status" hidden></div><div id="syncReport" role="status" hidden></div>'}
  <div id="problem" role="alert" hidden></div>
  <div id="dayChanged" role="status" hidden>北京时间已跨日，课程和考试将自动更新。若未能更新，请点「刷新数据」。</div>
  <div id="hot"></div>
  <div id="loading" role="status">
    <div class="loading-copy"><div class="loader"></div>正在读取校园数据…</div>
    <div class="skeleton" aria-hidden="true"><i></i><i></i><i></i><i></i></div>
  </div>
  <section class="view active" id="view-today">
    ${staticSnapshot ? '' : '<div id="examUpdate" hidden></div><section id="plusHome" class="desk-sensitive" hidden></section><section id="editHomeRegion" aria-label="编排首页" hidden></section>'}
    <div class="kpis" id="kpiStrip"></div>
    ${staticSnapshot ? '' : `<div class="day-board">
      <section class="card week-overview">
        <div class="section-head">
          <h2><i class="tint purple">${icon('calendar')}</i>本周日程</h2>
          <button class="link" type="button" id="editWorkbench" aria-controls="editHomeRegion" aria-expanded="false">编排首页</button><button class="link" type="button" id="returnDay">回到今天</button>
        </div>
        <div class="day-rail" id="overviewWeek" role="group" aria-label="选择本周日期"></div>
        <div id="dayPreview" aria-live="polite"></div>
      </section>
      <div class="card" id="nowStrip"></div>
    </div>
    <div id="examFocus" class="desk-sensitive" hidden></div>`}
    <div class="grid-2">
      <div class="stack">
        <article class="card">
          <div class="section-head">
            <h2>
              <i class="tint purple">${icon('calendar')}</i>
              课程安排
            </h2>
            <div class="switch" id="dayChoice">
              <button aria-pressed="true" data-day="today">今天</button>
              <button aria-pressed="false" data-day="tomorrow">明天</button>
            </div>
          </div>
          ${staticSnapshot ? '' : '<div id="dayGuide"></div>'}
          <div id="todayClassesList"></div>
          <div id="tomorrowClassesList" hidden></div>
          <div class="footline">
            <span class="meta" id="classMeta"></span>
            <button class="link" data-go="schedule">查看周课表 ${icon('right')}</button>
          </div>
        </article>
        <article class="card" id="examCard">
          <div class="section-head">
            <h2>
              <i class="tint yellow">${icon('exam')}</i>
              近期考试
            </h2>
            <button class="link" data-export="exams">${icon('download')}导出考表</button>
          </div>
          <div id="todayExamsList"></div>
        </article>
      </div>
      <div class="stack">
        <article class="card">
          <div class="section-head">
            <h2>
              <i class="tint blue">${icon('bus')}</i>
              下一班校车
            </h2>
            <span class="meta" id="busNowMeta"></span>
          </div>
          <div id="todayBusList"></div>
          <div class="footline">
            <span class="meta" id="busDay"></span>
            <button class="link" data-go="${staticSnapshot ? 'inbox' : 'bus'}" data-target="routes">查看班次 ${icon('right')}</button>
          </div>
        </article>
        <article class="card">
          <div class="section-head notice-head">
            <h2>
              <i class="tint green">${icon('speaker')}</i>
              校园通知
            </h2>
            <div class="notice-actions">
              ${readNoticesButton}
              <button class="link" data-go="inbox" data-target="allNotices">查看全部 ${icon('right')}</button>
            </div>
          </div>
          ${noticeFilters}
          <div id="todayNoticesList"></div>
        </article>
      </div>
    </div>
    ${staticSnapshot ? '' : '<section class="card sync-panel"><h2>数据更新</h2><div class="desk-updates" id="deskUpdates" aria-label="点击单独刷新"></div></section>'}
    <nav class="card campus-links" aria-labelledby="campusLinksTitle">
      <h2 id="campusLinksTitle"><i class="tint purple">${icon('chain')}</i>友情链接</h2>
      <div class="campus-sites">${campusLinks}</div>
    </nav>
  </section>
  <section class="view" id="view-schedule">
    <article class="card week-card">
      <div class="section-head weekbar">
        <h2>
          <i class="tint purple">${icon('calendar')}</i>
          <span id="timetableHeading">周课表</span>
        </h2>
        <div class="weeks">
          <button id="btnPrevWeek" aria-label="上一周">${icon('left')}</button>
          <span id="weekIndicator" aria-live="polite"></span>
          <button id="btnNextWeek" aria-label="下一周">${icon('right')}</button>
          <button id="btnThisWeek">本周</button>
        </div>
        <button class="link" data-export="schedule">${icon('download')}导出课表</button>
      </div>
      ${staticSnapshot ? '' : '<div class="desk-flex plan-actions"><button class="link" id="focusWeek" aria-pressed="false">全屏课表</button><button class="link" id="jumpExams" data-go="schedule" data-target="termExams">查看考表</button><button class="link" id="btnCoursePlan">管理课表</button><button class="link" data-desk="elections">选课结果</button><button class="link" id="importSchedule" hidden>导入课表</button><button class="link" id="btnWeekPng">导出高清图片</button><button class="link" id="backCurrent" hidden>返回本学期</button><button class="link" id="lessonChanges" hidden></button></div>'}
      <div class="drawer" id="courseDrawer"></div>
      <div class="tt-wrap" id="ttContainer" role="region" aria-label="每周课程，左右滚动查看各天" tabindex="0"></div>
    </article>
    <article class="card" id="termExams">
      <div class="section-head">
        <div class="exam-heading">
          <h2>
            <i class="tint yellow">${icon('exam')}</i>
            本学期考试
          </h2>
          <button type="button" class="btn" id="btnExamView" aria-controls="allExamsList">
            ${icon('calendar')}切换为日历显示
          </button>
        </div>
        <div class="switch exam-filter" id="examFilter" role="radiogroup" aria-label="按考试进度筛选" aria-controls="allExamsList">
          <label><input type="radio" name="examFilter" value="all" checked>全部 <span id="examTotal">0</span></label>
          <label><input type="radio" name="examFilter" value="finished">已考完 <span id="examFinished">0</span></label>
          <label><input type="radio" name="examFilter" value="pending">未考完 <span id="examPending">0</span></label>
        </div>
        <button class="link" data-export="exams">${icon('download')}导出考表</button>
      </div>
      <div id="examMonthNav" class="weeks exam-month-nav" hidden>
        <button type="button" id="btnPrevExamMonth" aria-label="上个月" aria-controls="allExamsList">${icon('left')}</button>
        <div aria-live="polite" aria-atomic="true">
          <h3 id="examMonthLabel"></h3>
          <div id="examMonthCount" class="meta"></div>
        </div>
        <button type="button" id="btnNextExamMonth" aria-label="下个月" aria-controls="allExamsList">${icon('right')}</button>
        <button type="button" id="btnThisExamMonth" value="current" aria-controls="allExamsList">本月</button>
      </div>
      ${staticSnapshot ? '' : `<div class="desk-flex">
        <label>同步考试类型<select id="deskExamType">
        <option value="all">全部考试</option><option value="1">期末</option><option value="2">期中</option>
        <option value="3">补考</option><option value="4">缓考</option></select></label>
        <button class="desk-btn" data-desk="revision">复习计划</button>
        <button class="desk-btn" id="syncExamsOnly">更新考表</button>
        <button class="desk-btn" id="importExams" hidden>导入考表</button>
        <button class="desk-btn" data-desk="grade">成绩与绩点</button>
        <button class="desk-btn" data-desk="room">查空教室</button></div><div id="termUpdate" hidden></div>`}
      <div id="allExamsList"></div>
    </article>
  </section>
  ${staticSnapshot?'':'<section class="view tool-page card" id="view-grade"></section>' + planView + '<section class="view tool-page card" id="view-bill"></section>'}
  ${powerView(Boolean(staticSnapshot))}
  <section class="view" id="view-search">
    ${learningView(Boolean(staticSnapshot))}
  </section>
  <section class="view" id="view-inbox">
    ${staticSnapshot ? '<div class="grid-2"><div class="stack">' : '<article class="card" id="campusFeed"></article>'}
        <article class="card" id="campusInbox" data-jump-label="校园收件箱">
          <div class="section-head inbox-head">
            <h2>
              <i class="tint purple">${icon('mail')}</i>
              校园收件箱
            </h2>
          </div>
          <div class="meta" id="inboxSummaryMeta"></div>
          ${staticSnapshot ? '' : '<section id="mailPanel" class="mail-panel" aria-label="学生邮箱未读邮件"></section>'}
          <div class="section-head inbox-head broadcast-head">
            <h3>群发消息</h3>
            <button type="button" id="btnReadInbox" aria-describedby="inboxScope" class="link read-all" aria-label="群发消息全部已读" disabled>
              ${icon('readAll')}<span>全部已读</span>
            </button>
            <div class="switch" id="msgFilter">
              <button aria-pressed="true" data-filter="all">全部</button>
              <button aria-pressed="false" data-filter="unread">未读</button>
            </div>
          </div>
          <div class="meta" id="inboxScope" hidden>打开群发消息会同步已读。「全部已读」仅作用于所有分页的群发消息。</div>
          <div id="inboxMessagesList"></div>
          ${staticSnapshot ? '' : '<div id="messagePager"></div><div id="portalTasks"></div><div id="taskPager"></div>'}
        </article>
        <article class="card" id="allNotices" data-jump-label="校内通知">
          <div class="section-head">
            <h2>
              <i class="tint green">${icon('speaker')}</i>
              校内通知
            </h2>
            ${readNoticesButton}
          </div>
          ${noticeFilters}
          ${staticSnapshot ? '' : '<div class="desk-flex" id="deskNoticeFilters"></div><div id="newsError" class="meta"></div>'}
          <div id="inboxNoticesList"></div>
          ${staticSnapshot ? '' : '<div id="newsPager"></div>'}
        </article>
      ${staticSnapshot ? '</div>' : `
    <div id="feedGraduate" hidden></div>
    <div id="feedLectures" hidden></div>
    <div id="feedPopular" hidden></div>
  </section>
  <section class="view" id="view-bus"><div class="bus-board">`}
      <article class="card" id="routes">
        ${staticSnapshot ? `<div class="section-head">
          <h2>
            <i class="tint blue">${icon('bus')}</i>
            校际班车
          </h2>
          <span id="routeClock" class="meta"></span>
        </div>
        <div id="fullBusList"></div>` : shuttleBoard}
      </article>
    </div>
  </section>
  ${showCharger ? `<section class="view" id="view-charger"${options.demo ? ' data-demo="true"' : ''}></section>` : ''}
</main>
${staticSnapshot ? '' : `<dialog id="loginDialog" aria-labelledby="loginHeading">
  <div class="section-head"><h2 id="loginHeading">微信登录</h2>
    <button class="icon-btn" id="cancelLogin" aria-label="关闭微信登录">${icon('close')}</button></div>
  ${(options.mobile || options.android) ? `<div id="phoneLogin">
    <label>学号 / 工号<input id="phoneAccount" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="80"></label>
    <label>统一身份认证密码<input id="phonePassword" type="password" autocomplete="off" maxlength="512"></label>
    <button id="phoneSubmit" class="btn btn-primary" type="button">登录</button>
    <button id="phoneScan" class="link" type="button">改用微信扫码</button>
    <p class="meta">社区开发的非官方应用。使用学校统一身份认证，密码仅用于本次登录。</p>
  </div>` : ''}
  <canvas id="loginQr" hidden aria-label="微信扫码登录二维码"></canvas>
  <p id="loginStatus" role="status"></p><div id="loginChallenge"></div>
  <button id="retryLogin" class="btn btn-primary" hidden>重新获取二维码</button>
  <p class="meta" id="primaryLoginNote">登录后自动刷新。切换账号会清除旧账号的教务缓存和电费历史。</p>
</dialog>`}
${staticSnapshot ? '' : deskModal}
<dialog id="noticeDialog" aria-labelledby="noticeTitle">
  <div class="notice-bar">
    <span id="readerLabel">${icon('speaker')}校园通知</span>
    <button type="button" class="icon-btn" id="closeNotice" aria-label="关闭通知详情">${icon('close')}</button>
  </div>
  ${staticSnapshot?'':'<aside id="readerList" aria-label="切换阅读内容"></aside>'}
  <article id="noticeArticle" tabindex="0">
    <h2 id="noticeTitle"></h2>
    <p class="meta" id="noticeDate"></p>${staticSnapshot ? '' : '<div class="desk-flex" id="noticeActions"></div>'}
    <div id="noticeBody" role="status"></div>
    <a class="btn" id="messageOriginal" target="_blank" rel="noopener noreferrer" hidden>查看原文 ${icon('arrow')}</a>
    <p class="meta" id="messageStatus" role="status"></p>
    <button class="btn" type="button" id="retryNotice" hidden>${icon('refresh')}重新加载</button>
  </article>
</dialog>
<dialog id="exportDialog" aria-labelledby="exportTitle" aria-describedby="exportScope">
  <form id="exportForm">
    <div class="export-head">
      <div>
        <h2 id="exportTitle">导出课表</h2>
        <p id="exportScope" class="meta"></p>
      </div>
      <button type="button" class="icon-btn" id="closeExport" aria-label="关闭导出窗口">${icon('close')}</button>
    </div>
    <fieldset id="exportChoices">
      <legend>文件格式</legend>
      <label class="export-option">
        <span class="tint green">${icon('sheet')}</span>
        <span>Excel 工作簿 <small>.xlsx</small><span class="meta">可编辑，支持按日期和地点筛选</span></span>
        <input type="radio" name="format" value="xlsx" checked>
      </label>
      <label class="export-option">
        <span class="tint blue">${icon('csv')}</span>
        <span>CSV 表格 <small>.csv</small><span class="meta">UTF-8 编码，适合导入其他应用</span></span>
        <input type="radio" name="format" value="csv">
      </label>
      <label class="export-option">
        <span class="tint yellow">${icon('calendar')}</span>
        <span>日历文件 <small>.ics</small><span class="meta">导入系统日历或 Outlook</span></span>
        <input type="radio" name="format" value="ics">
      </label>
      <label id="exportDate" hidden>第 1 周周一<input type="date" id="firstMonday"></label>
    </fieldset>
    <p id="exportStatus" role="status"></p>
    <div class="export-actions">
      <button class="btn" type="button" id="cancelExport">取消</button>
      <button class="btn btn-primary" type="submit" id="downloadExport">${icon('download')}<span>下载 Excel</span></button>
    </div>
  </form>
</dialog>
<dialog id="confirmDialog" aria-labelledby="confirmTitle" aria-describedby="confirmDetail">
  <div class="confirm-body">
    <span class="confirm-icon">${icon('warning')}</span>
    <h2 id="confirmTitle">确认操作</h2>
    <p id="confirmDetail" class="meta"></p>
    <div class="confirm-actions">
      <button type="button" class="btn" id="confirmCancel">取消</button>
      <button type="button" class="btn btn-danger" id="confirmOk">确认</button>
    </div>
  </div>
</dialog>
<div class="toast" id="toast" role="status" aria-live="polite"></div>
${dashboardTemplates}
<script nonce="${nonce}">
${bootstrapCode}
(function() {
  'use strict';

  const PERIODS = [
    ['1', '08:30'], ['2', '09:20'], ['3', '10:20'], ['4', '11:10'],
    ['5', '14:30'], ['6', '15:20'], ['7', '16:20'], ['8', '17:10'],
    ['9', '19:30'], ['10', '20:20'], ['11', '21:10'], ['12', '22:00'],
  ];
  const progressive = ${!!options.progressive && !staticSnapshot};
  const DAYS = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];
  const state = {
    brief: null,
    notices: [],
    courses: [],
    exams: [],
    powerTrend: null,
    powerHistory: [],
    selectedWeek: 1,
    currentWeek: null,
    maxWeek: 20,
    classDay: 'today',
    filter: 'all',
    isStatic: Boolean(window.__UESTC_STATIC__),
  };

  function el(tag, props, children) {
    const node = document.createElement(tag);
    if (props) {
      for (const [k, v] of Object.entries(props)) {
        if (k === 'className') node.className = v;
        else if (k === 'text') node.textContent = v;
        else if (k === 'onclick') node.addEventListener('click', v);
        else if (v !== undefined && v !== null) node.setAttribute(k, String(v));
      }
    }
    if (children) {
      for (const ch of children) {
        if (typeof ch === 'string') node.appendChild(document.createTextNode(ch));
        else if (ch) node.appendChild(ch);
      }
    }
    return node;
  }

  function clear(node) {
    while (node.firstChild) node.removeChild(node.firstChild);
  }

  let toastTimer = null;
  function showToast(msg, tone) {
    const t = document.getElementById('toast');
    const inferred =
      tone ||
      (/失败|错误|无效|无法|未完成|中断|告急|拒绝/.test(msg)
        ? 'err'
        : /已更新|已标记|已下载|已复制|已完成|成功|已开始下载|已全部标为已读/.test(msg)
          ? 'ok'
          : 'info');
    t.dataset.tone = inferred;
    const sym = inferred === 'ok' ? 'check' : inferred === 'err' ? 'warning' : 'info';
    t.replaceChildren(icon(sym), el('span', { text: msg }));
    t.classList.add('show');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), 3200);
  }

  let beginVpn;
  function academicHelp(box, e, resume) {
    if (state.mode || state.isStatic) return;
    if (e.kind === 'unauthenticated' && e.authScope === 'webvpn') {
      const canVerify = e.requiresMfa === true && !!beginVpn;
      const message = state.health === 'active'
        ? '校园账号已登录。请在学校 WebVPN 页面核实访问权限或完成额外验证。'
        : '请在学校 WebVPN 页面核实访问权限或完成额外验证。';
      box.replaceChildren(el('div', {className:'phone-academic-help webvpn-help'}, [
        el('strong', {text:canVerify ? '需要完成学校 WebVPN 二次验证' : box.textContent}),
        el('span', {text:canVerify ? (resume?'完成学校 WebVPN 二次验证后继续获取课表。':'无需另装 VPN 应用。验证方式以学校提供的选项为准，通过后将同步课表和考表。')
          : message + '网页和应用的登录状态相互独立。'}),
        el('div', {className:'desk-flex school-actions'}, [
          ...(canVerify ? [el('button', {type:'button', className:'btn btn-primary', text:'验证 WebVPN 并同步', onclick:()=>beginVpn(resume)})] : []),
          el('a', {className:'btn', href:'https://webvpn.uestc.edu.cn/', text:'打开学校 WebVPN',
            target:'_blank', rel:'noopener noreferrer'}),
          el('button', {type:'button', className:'btn', text:'同步设置', onclick:() => desk.open('settings',{key:'academic'})})
        ])
      ]));
    } else if (e.kind === 'unauthenticated') {
      box.append(' ', el('button', { type:'button', className:'link', text:'重新登录', onclick:() => {
        if ($('campusDesk').open) $('campusDesk').close();
        $('loginButton').click();
      }}));
    } else if (e.kind === 'captcha' || e.http202 === 'incomplete') {
      const vpn = e.message.includes('WebVPN') || (state.academic?.selected || state.academic?.mode) === 'webvpn';
      const incomplete = e.http202 === 'incomplete';
      const canSwitchVpn = incomplete && !vpn && !state.academic?.fixed &&
        state.academic?.mode !== 'webvpn' && !!state.brief?.principal;
      function switchVpnButton(resync, className, text) {
        const change = el('button', {type:'button', className, text, onclick:async () => {
          change.disabled = true;
          try {
            await desk.switchAcademicVpn();
            if (resync) await refresh('sync');
            else change.textContent = '已切换至学校 WebVPN，请重新查询';
          } catch (err) {
            change.disabled = false;
            change.textContent = err.message || '切换失败，请稍后重试';
          }
        }});
        return change;
      }
      // A pending response is not a request for verification. Never repeat it
      // or change the connection automatically. The user can opt into the
      // phone's existing, interactive school flow for the current term.
      const localImport = incomplete && !schoolPort && !syncPort;
      if (box === $('problem') && state.brief?.principal && $('phoneLogin') && !e.otherTerm &&
          (localImport || (!vpn && !state.academic?.fixed && (schoolPort || syncPort)))) {
        const is202 = incomplete || e.message.includes('HTTP 202');
        const title = el('strong', { text:(incomplete ? '教务同步未完成' : '教务系统需要验证') +
          (is202 ? '（HTTP 202）' : '') });
        const message = el('span', { text:incomplete
          ? '未更新的安排保留原记录。可稍后重试，也可从学校网页手动导入。'
          : '请在应用内完成学校验证，打开本学期的课表或考表，点右上角读取。' });
        const actions = el('div', { className:'desk-flex school-actions' });
        if (localImport) {
          message.textContent = (vpn ? '学校 WebVPN' : '教务系统') +
            ' 暂未返回完整数据。未更新的安排保留原记录，可稍后重试或手动导入。';
          actions.append(
            el('button', {type:'button', className:'btn btn-primary', text:'导入电脑备份',
              onclick:() => desk.openAcademicImport('snapshot', vpn)}),
            el('button', {type:'button', className:'btn', text:'同步设置',
              onclick:() => desk.open('settings', {key:'academic'})})
          );
        }
        if (syncPort) {
          message.textContent = (incomplete ? '学校暂未返回完整数据，未更新的安排保留原记录。' : '') +
            '用同一学号登录学校网页，成功后将同步本学期课表和考表，并在应用打开时每 6 小时更新。';
          actions.append(el('button', {type:'button', className:'btn btn-primary',
            text:incomplete ? '用教务网页同步' : '验证并开启自动同步',
            onclick:() => desk.syncPhone(true)}));
        }
        actions.append(
          el('button', { type:'button', className:syncPort || !schoolPort ? 'btn' : 'btn btn-primary',
            text:!schoolPort ? '从教务网页导入' : syncPort || incomplete ? '手动读取课表' : '验证并读取课表',
            onclick:() => desk.openAcademicImport('schedule', vpn, !!schoolPort) })
        );
        if (schoolPort) actions.append(el('button', { type:'button', className:'btn',
          text:syncPort || incomplete ? '手动读取考表' : '读取考表',
          onclick:() => desk.openAcademicImport($('deskExamType').value === 'all' ? '1' : $('deskExamType').value) }));
        if (canSwitchVpn) actions.prepend(switchVpnButton(true, 'btn', '切换至学校 WebVPN 并同步'));
        const hint = el('div', { className:'phone-academic-help' }, [title, message, actions]);
        if (localImport || box.textContent.startsWith('教务同步未全部完成') || box.dataset.module) {
          hint.append(el('details', {}, [el('summary',{text:localImport ? '查看同步详情' : '查看未更新的项目'}),el('span',{text:box.textContent})]));
        }
        box.replaceChildren(hint);
        return;
      }
      if (incomplete) {
        if (canSwitchVpn) {
          const resync = box === $('problem') && !e.otherTerm;
          box.append(' ', switchVpnButton(resync, 'link', resync ? '切换至学校 WebVPN 并同步' : '切换至学校 WebVPN'));
        }
        return;
      }
      box.append(' ', el('a', {
        href: vpn ? 'https://webvpn.uestc.edu.cn/' : 'https://eams.uestc.edu.cn/eams/login.action',
        text: vpn ? '打开学校 WebVPN' : '打开本科教务系统',
        target:'_blank', rel:'noopener noreferrer', className:'link'
      }));
      if (box === $('problem') && state.brief?.principal) {
        if (!schoolPort && !vpn && !state.academic?.fixed && e.message.includes('直连')) {
          box.prepend(switchVpnButton(true, 'link', '切换教务到学校 WebVPN 并同步'), ' ');
        }
        box.append(' 学校验证页与控制台会话独立，完成后可在学校页继续操作或导入表格。', el('button', {
          type:'button', className:'link', text:'从教务网页导入', onclick:() => desk.openAcademicImport('schedule', vpn)
        }));
      }
    }
  }

  async function apiGet(path, signal) {
    const label = queryName(path);
    if (!signal && label) return controlledRead(label, s => apiGet(path,s));
    const resp = await fetch(path, { mode: 'same-origin', credentials: 'same-origin', redirect: 'error', cache: 'no-store', signal });
    const j = await resp.json();
    if (!resp.ok || !j.ok) {
      throw Object.assign(new Error((j.error && j.error.message) || ('HTTP ' + resp.status)),{
        kind:j.error?.kind, http202:j.error?.http202, authScope:j.error?.authScope, requiresMfa:j.error?.requiresMfa
      });
    }
    return j.data;
  }

  async function apiPost(path, body, attempt, signal) {
    const resp = await fetch(path, {
      method: 'POST', signal,
      mode: 'same-origin', redirect: 'error', cache: 'no-store',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-Uestc-Ui': '1', ...(attempt ? { 'X-Uestc-Attempt': attempt } : {}) },
      body: JSON.stringify(body || {}),
    });
    const j = await resp.json();
    if (!resp.ok || !j.ok) {
      throw Object.assign(new Error((j.error && j.error.message) || ('HTTP ' + resp.status)),{
        kind:j.error?.kind, http202:j.error?.http202, authScope:j.error?.authScope, requiresMfa:j.error?.requiresMfa
      });
    }
    return j.data;
  }

  function isSafeCampusUrl(raw) {
    if (typeof raw !== 'string' || !raw) return false;
    try {
      const u = new URL(raw);
      if (u.protocol !== 'https:' || u.username || u.password) return false;
      const host = u.hostname.toLowerCase();
      if (!host || host.includes('..') || host.startsWith('.') || host.endsWith('.')) return false;
      return host === 'uestc.edu.cn' || host.endsWith('.uestc.edu.cn');
    } catch {
      return false;
    }
  }

  function hashColorClass(name) {
    let h = 0;
    for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) | 0;
    return 'c' + ((Math.abs(h) % 6) + 1);
  }


  const $ = (id) => document.getElementById(id);
  ${queryControl}
  const named = (tag, cls, value) => el(tag, { className: cls, text: value });
  const text = (cls, value) => named('span', cls, value);
  const icon = (key) => $('icon-' + key).content.firstElementChild.cloneNode(true);
  const chip = (value, tone = '') => text('tag ' + (tone ? 'tag-' + tone : ''), value);
  const money = (x) => (Number.isFinite(x) ? '¥ ' + x.toFixed(2) : '暂未获取');
  const figures = (value, unit = '') =>
    el('div', { className: 'large-num' }, [String(value), unit ? named('small', '', unit) : null]);
  const hasSched = () => Boolean(state.brief?.cacheStatus?.hasSchedule || state.courses.length);
  const hasExams = () =>
    Boolean(state.brief?.cacheStatus?.hasExams || state.exams.length || state.brief?.upcomingExams?.length);
  const alertColor = (a) => (['danger', 'warn'].includes(a.level) ? a.level : 'info');

  function empty(box, key, title, description = '', tone = 'purple') {
    box.replaceChildren(
      el('div', { className: 'empty' }, [
        el('span', { className: 'empty-icon ' + tone }, [icon(key)]),
        named('strong', '', title),
        description ? text('meta', description) : null,
      ])
    );
  }

  function infoRow(label, value) {
    return el('div', { className: 'row' }, [text('meta', label), text('', value)]);
  }

  function updateHero() {
    const b = state.brief || {};
    const page = $('main').dataset.page;
    const hour = Number((state.clock || b.beijingTime || '12').slice(0, 2));
    const greeting =
      hour < 6 ? '夜深了' : hour < 11 ? '早上好' : hour < 14 ? '中午好' : hour < 18 ? '下午好' : '晚上好';
    const current = document.querySelector('[data-view="' + page + '"] span').textContent;
    const welcome = state.isStatic ? '校园日程快照' : greeting + '，' + (document.documentElement.classList.contains('private') ? '成电人' : b.displayName || '成电人');
    $('heroTitle').textContent = page === 'today' ? welcome : current;
    document.title = current + ' · 成电校园 | UESTC Campus Console' + (state.windowTag || '');
    if (!b.beijingDate) return;
    const [year, month, day] = b.beijingDate.split('-').map(Number);
    $('hdrMeta').replaceChildren(
      icon('calendar'),
      text('', year + '年' + month + '月' + day + '日'),
      text('', b.weekdayLabel || '')
    );
    if (state.currentWeek) $('hdrMeta').append(text('week current-week', '第 ' + state.currentWeek + ' 周'));
    desk?.heroStatus();
    if (state.isStatic) $('hdrMeta').append(text('week', '离线'));
  }

  function renderHeaderAndAlerts() {
    const b = state.brief;
    updateHero();
    const p = $('profile');
    p.replaceChildren(infoRow('校园账号', b.principal || '未获取账号'), infoRow('数据时间', b.beijingTime || '—'));
    if (b.term) p.append(infoRow('当前学期', [b.term.academicYear, b.term.semester].filter(Boolean).join(' ')));
    p.append(
      infoRow('教务课表', hasSched() ? '已读取' : '未加载'),
      infoRow('考试安排', hasExams() ? '已读取' : '未加载')
    );
    if (b.loans) p.append(infoRow('在借图书', b.loans.currentLoanCount + ' 册'));
    const box = $('alertsBox'),
      hot = $('hot');
    clear(box);
    clear(hot);
    const items = b.alerts || [];
    $('alertDot').hidden = !items.length;
    $('btnAlerts').setAttribute('aria-label', '校园提醒，' + items.length + ' 条');
    for (const a of items) {
      const isCache = a.category === 'cache' && a.level === 'info';
      const alert = el('div', { className: 'alert alert-' + alertColor(a) }, [
        icon('alert'),
        el('div', {}, [
          named('strong', '', isCache ? '课表未加载' : a.title),
          text('', isCache ? (state.isStatic ? '快照中没有课表。' : '点击「同步教务」获取课程和考试安排。') : a.detail),
        ]),
      ]);
      box.append(alert);
      if ((a.level === 'danger' || a.level === 'warn') && !(a.category==='exam' && $('main').dataset.page==='today' && $('examFocus') && !$('examFocus').hidden)) hot.append(alert.cloneNode(true));
    }
    if (!items.length) box.append(named('p', 'meta', '目前没有新提醒。'));
    $('libLoanBadge').textContent = b.loans ? '在借 ' + b.loans.currentLoanCount + ' 册' : '';
  }

  function renderKpis() {
    const b = state.brief,
      p = b.power,
      c = b.ecard,
      x = (b.upcomingExams || [])[0],
      i = b.inbox;
    const missing = state.health === 'checking'?'加载中':state.health === 'expired' ? '登录已过期' : state.health === 'signed-out' ? '请先登录'
      : state.health === 'unknown' ? '连接待确认' : state.health === 'active' ? '未能获取' : '暂无数据';
    const target = $('kpiStrip');
    clear(target);
    function add(art, tone, label, value, unit, sub, page, anchor) {
      const masked = (art === 'card' || art === 'power') && document.documentElement.classList.contains('private');
      const note = art === 'card' ? '余额已隐藏' : '电量已隐藏';
      const pending = desk?.pendingModules.has(art === 'mail' ? 'inbox' : art);
      const waiting = pending && value == null;
      value ??= art === 'power' ? '暂无数据' : missing;
      const small = typeof value === 'string' && /[^0-9.]/.test(value);
      let figure;
      if (masked) {
        figure = el('span', { className: 'privacy-dots', 'aria-hidden': 'true' },
          Array.from({ length: 5 }, () => el('i')));
      } else if (waiting) {
        // The status above the figure already announces the refresh.
        figure = el('span', { className: 'kpi-val kpi-wait', 'aria-hidden': 'true' },
          Array.from({ length: 3 }, () => el('i')));
      } else {
        figure = el('span', { className: 'kpi-val' + (small ? ' small' : '') }, [
          String(value),
          unit ? named('small', '', unit) : null,
        ]);
      }
      const tile = el(
        'button',
        { className: 'tile ' + tone, 'data-go': page, 'data-target': anchor, title: label + ' · ' + (masked ? note : sub) },
        [
          text('kpi-label', label),
          figure,
          masked ? el('span', { className: 'privacy-note' }, [icon('privacy'), note]) : text('kpi-sub', sub),
          $('art-' + art).content.firstElementChild.cloneNode(true),
        ]
      );
      if (pending) tile.classList.add('updating');
      tile.dataset.originalTitle = tile.title;
      target.append(tile);
      if (!masked && !small) {
        animateFigure(figure, 'kpi:' + art, value, unit);
      }
      desk?.markTile(tile,art);
      if (!masked) desk?.tileDetail(tile,art,value);
    }
    const powerNote = p
      ? [
          p.live === false ? '上次记录' : '',
          money(p.remainingMoneyCny),
          p.estimatedDaysRemaining != null ? '约可用 ' + p.estimatedDaysRemaining + ' 天' : '',
        ]
          .filter(Boolean)
          .join(' · ')
      : (b.degraded || []).find(x=>x.startsWith('power('))?.slice(6,-1) || '查看电量记录';
    add(
      'power',
      'purple',
      '宿舍剩余电量',
      p?.remainingEnergyKwh?.toFixed(1),
      p ? '度' : '',
      powerNote,
      'power'
    );
    add(
      'card',
      'blue',
      '一卡通余额',
      c?.balanceCny?.toFixed(2),
      c?.balanceCny != null ? '元' : '',
      c ? '卡状态 · ' + (c.statusText || '未获取') : '查看卡片详情',
      'power',
      'wallet'
    );
    const day = x?.daysLeft;
    if (desk && !$('examFocus').hidden && state.exams.length) {
      const done = state.exams.filter(e => termExam(e, b.beijingDate, state.clock || b.beijingTime).finished).length;
      add('exam', 'yellow', '考试进度', done, '/ ' + state.exams.length + ' 场',
        '剩余 ' + (state.exams.length - done) + ' 场 · 查看考表', 'schedule', 'termExams');
    } else add(
      'exam',
      'yellow',
      '最近考试',
      day === 0 ? '今天' : (day ?? (x ? '待定' : hasExams() ? '暂无考试' : '未加载')),
      day > 0 ? '天后' : '',
      x ? [x.courseName, x.date].filter(Boolean).join(' · ') : hasExams() ? '没有待考科目' : '查看课表与考试',
      'schedule',
      'termExams'
    );
    add(
      'mail',
      'green',
      '未读消息',
      i?.unreadMessages,
      i ? '条' : '',
      i ? '邮件 ' + i.unreadEmails + ' 封 · 待办 ' + i.todoCount + ' 项' : '查看校园收件箱',
      'inbox',
      state.isStatic ? '' : 'campusInbox'
    );
    desk?.tiles();
  }

  function renderClassList(box, items, day) {
    clear(box);
    if (!items?.length) {
      if (!hasSched())
        empty(
          box,
          'calendar',
          '课表尚未加载',
          state.isStatic ? '快照中没有课程记录。' : '点击「同步教务」获取本学期课程和考试安排。'
        );
      else if (!(day === '今天' ? state.currentWeek : state.brief.tomorrowWeek))
        empty(box, 'calendar', '暂无教学周信息', '可切换到周课表查看课程。');
      else empty(box, 'calendar', day + '没有排课', '', 'green');
      return;
    }
    for (const c of items) {
      const badge =
        c.status === 'ongoing'
          ? chip('上课中', 'ok')
          : c.status === 'finished'
            ? chip('已结束')
            : chip('第 ' + c.startSection + '–' + c.endSection + ' 节', 'accent');
      const meta = el('div', { className: 'meta-line' }, [
        icon('pin'),
        text('', c.room || '待定'),
        c.teacher ? icon('person') : null,
        c.teacher ? text('', c.teacher) : null,
      ]);
      if (['ongoing', 'finished'].includes(c.status))
        meta.append(text('', '第 ' + c.startSection + '–' + c.endSection + ' 节'));
      box.append(
        el('div', { className: 'klass' }, [
          el('div', { className: 'time-block' }, [text('', c.startTime), named('small', '', c.endTime)]),
          el('div', { className: 'course-info' }, [named('div', 'course-name', c.courseName), meta]),
          badge,
        ])
      );
    }
  }

  function updateClassDay() {
    const next = state.classDay === 'tomorrow';
    $('todayClassesList').hidden = next;
    if (state.brief) desk?.dayGuide();
    $('tomorrowClassesList').hidden = !next;
    const list = state.brief?.[next ? 'tomorrowClasses' : 'todayClasses'] || [];
    $('classMeta').textContent =
      hasSched() && ((next ? state.brief?.tomorrowWeek : state.currentWeek) || list.length)
        ? (next ? '明天' : '今天') + ' · ' + list.length + ' 次课'
        : '本学期课程';
  }

  ${examViews}

  function renderBusList(box, departures, full = false) {
    clear(box);
    if (!departures?.length) return empty(box, 'bus', '暂无班车时刻', '', 'blue');
    for (const d of departures) {
      const ends = { 'qsh-sh': ['清水河', '沙河'], 'sh-qsh': ['沙河', '清水河'] }[d.direction];
      const route = el(
        'span',
        { className: 'route-name', title: d.routeName },
        ends ? [ends[0], icon('arrow'), ends[1]] : [String(d.routeName || '校车')]
      );
      const time = d.nextTime
        ? el('span', { className: 'route-time' }, [
            String(d.nextTime),
            Number.isFinite(d.minutesUntil)
              ? chip(d.minutesUntil > 0 ? d.minutesUntil + ' 分钟后' : '即将发车', 'ok')
              : null,
          ])
        : chip('今日已停发');
      const entry = el('div', { className: 'route' }, [
        el('div', { className: 'route-line' }, [route, time]),
        el('div', { className: 'meta-line' }, [icon('pin'), String(d.boardingPoint || '站点待定')]),
      ]);
      if (full && d.upcoming?.length)
        entry.append(
          el(
            'div',
            { className: 'later' },
            d.upcoming.map((t) => text('', t))
          )
        );
      if (!d.nextTime)
        entry.append(
          named(
            'div',
            'row-sub',
            d.nextDayFirst
              ? '明日首班 ' + d.nextDayFirst + ' · ' + (d.nextDayType === 'weekday' ? '工作日' : '周末')
              : '明日班次请查看企业微信校车预约'
          )
        );
      box.append(entry);
    }
  }

  const shuttleTimes = ${staticSnapshot ? 'null' : safeJsonForScript(SHUTTLE_DEPARTURES)};
  ${staticSnapshot ? '' : shuttleView}
  // Recompute from the clock so a sleeping tab never has to replay missed ticks.
  const busDayType = (day) => day % 7 === 0 || day % 7 === 6 ? 'weekend' : 'weekday';
  let busTimer;
  function updateBusPanel() {
    clearTimeout(busTimer);
    if (!state.brief) return;
    const bus = state.brief.nextBus || {};
    let { nowBeijing = state.brief.beijingTime, dayType, departures = [] } = bus;
    // Reuse the Beijing minute tick for semester exams, including tab resume.
    if (state.isStatic) {
      updateTermExams(state.brief.beijingDate, state.brief.beijingTime);
    } else {
      const now = Date.now();
      const bj = new Date(now + 8 * 3600000);
      const today = bj.toISOString().slice(0, 10);
      $('dayChanged').hidden = today === state.brief.beijingDate;
      const minute = bj.getUTCHours() * 60 + bj.getUTCMinutes();
      nowBeijing = bj.toISOString().slice(11, 16);
      updateTermExams(today, nowBeijing);
      dayType = busDayType(bj.getUTCDay());
      const nextDayType = busDayType(bj.getUTCDay() + 1);
      departures = departures.map((route) => {
        const times = shuttleTimes[route.direction];
        if (!Array.isArray(times?.[dayType])) return route;
        const upcoming = times[dayType].filter((time) => time > nowBeijing).slice(0, 3);
        const nextTime = upcoming[0] || null;
        const [hour, min] = nextTime ? nextTime.split(':').map(Number) : [];
        return {
          ...route,
          upcoming,
          nextTime,
          minutesUntil: nextTime ? hour * 60 + min - minute : null,
          nextDayFirst: times[nextDayType][0],
          nextDayType,
        };
      });
      if (!document.hidden) busTimer = setTimeout(updateBusPanel, 60000 - now % 60000);
    }
    for (const clock of [$('busNowMeta'), $('routeClock')]) {
      clock.textContent = nowBeijing ? (state.isStatic ? '截至 ' : '北京时间 ') + nowBeijing : '';
      clock.title = state.isStatic ? '离线快照' : '按内置时刻表每分钟更新，实际班次以校车预约为准';
    }
    $('busDay').textContent = dayType === 'weekday' ? '工作日班次' : dayType ? '周末班次' : '';
    desk?.tick(new Date(Date.now() + 28800000).toISOString().slice(0,10), nowBeijing, departures);
    renderBusList($('todayBusList'), departures);
    ${staticSnapshot ? "renderBusList($('fullBusList'), departures, true);" : 'renderShuttles(departures, nowBeijing, dayType);'}
  }
  if (!state.isStatic) {
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) clearTimeout(busTimer);
      else updateBusPanel();
    });
    window.addEventListener('pageshow', (event) => {
      if (event.persisted) updateBusPanel();
    });
  }

  // The portal supplies no read flag for notices. Persist only account-scoped digests.
  const noticeStorage = 'uestc-ui-read-notices-v1';
  const noticeLimit = 256;
  let canSaveNotices = Boolean(window.crypto?.subtle);

  function savedNoticeKeys() {
    try {
      const keys = JSON.parse(localStorage.getItem(noticeStorage));
      if (Array.isArray(keys)) return keys.filter(k => typeof k === 'string').slice(-noticeLimit);
    } catch {
      // Storage can be disabled, especially on file: URLs.
    }
    return [];
  }
  let readNotices = new Set(savedNoticeKeys());

  async function noticeKey(notice, principal) {
    const identity = JSON.stringify([principal, notice.id || [notice.publishTime, notice.title]]);
    if (!principal || state.isStatic) return 'session:' + identity;
    if (!canSaveNotices) return identity;
    try {
      const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(identity));
      return btoa(String.fromCharCode(...new Uint8Array(hash)));
    } catch {
      canSaveNotices = false;
      return identity;
    }
  }

  let noticeSource = '';
  function currentNotices() {
    const list = noticeSource ? state.notices.filter(n => (n.source || '校内通知') === noticeSource) : state.notices;
    return desk ? desk.filterNews(list) : list;
  }

  const noticeRows = new WeakMap();
  function updateNoticeStatus() {
    desk?.paintFeed();
    const notices = currentNotices();
    const hasUnread = notices.some(n => !readNotices.has(n.key));
    for (const button of document.querySelectorAll('[data-read-notices]')) {
      button.disabled = !hasUnread;
      button.title = hasUnread ? '将当前校园通知全部标为已读，不会修改融合门户'
        : notices.length ? '校园通知已全部读完' : '暂无校园通知';
    }
    // Keep the original button in the DOM so closing the dialog restores keyboard focus.
    for (const box of [$('todayNoticesList'), $('inboxNoticesList')]) {
      box.querySelectorAll('.notice .row-title').forEach((title) => {
        const read = readNotices.has(noticeRows.get(title));
        title.classList.toggle('notice-read', read);
        const dot = title.querySelector('.notice-dot');
        if (read) dot?.remove();
        else if (!dot) title.prepend(el('span', { className: 'notice-dot', role: 'img', 'aria-label': '未读' }));
      });
    }
  }

  function markNoticesRead(notices, announce) {
    const unread = notices.filter(n => !readNotices.has(n.key));
    if (!unread.length) return;
    for (const n of unread) readNotices.add(n.key);
    readNotices = new Set([...readNotices].slice(-noticeLimit));
    let saved = false;
    if (canSaveNotices && !state.isStatic && state.brief?.principal) {
      try {
        const digests = [...readNotices].filter(key => !key.startsWith('session:'));
        localStorage.setItem(noticeStorage, JSON.stringify(digests));
        saved = true;
      } catch {
        // The current page still remembers the action.
      }
    }
    updateNoticeStatus();
    if (announce) showToast('已将 ' + unread.length + ' 条校园通知标为已读' + (saved ? '' : '，仅本页有效'));
  }

  for (const button of document.querySelectorAll('[data-read-notices]'))
    button.addEventListener('click', () => markNoticesRead(currentNotices(), true));
  window.addEventListener('storage', event => {
    if (event.key !== noticeStorage && event.key !== null) return;
    const pageOnly = [...readNotices].filter(key => key.startsWith('session:'));
    readNotices = new Set([...savedNoticeKeys(), ...pageOnly].slice(-noticeLimit));
    updateNoticeStatus();
  });

  ${messageViews}

  ${timetableView}

  ${accountView}

  function computeMaxWeek() {
    let m = 20;
    if (typeof state.currentWeek === 'number' && state.currentWeek > m) m = state.currentWeek;
    for (const c of (state.courses || [])) {
      if (!Array.isArray(c?.weeks)) continue;
      for (const w of c.weeks) {
        if (typeof w === 'number' && w > m) m = w;
      }
    }
    return m;
  }

  function applyStaticModeLocks() {
    const tip = '离线静态快照不支持实时网络操作，请启动本地控制台 uestc ui 使用';
    for (const id of ['btnRefresh', 'btnSync', 'btnQueryPower']) {
      const b = document.getElementById(id);
      if (b) { b.disabled = true; b.title = tip; }
    }
    for (const id of ['libQuery', 'teacherQuery']) {
      const inp = document.getElementById(id);
      if (inp) { inp.disabled = true; inp.placeholder = '离线快照不支持实时检索'; }
    }
    document.querySelectorAll('#libSearchForm button, #teacherSearchForm button').forEach((btn) => {
      btn.disabled = true;
      btn.title = tip;
    });
    document.querySelectorAll('[data-export]').forEach((button) => {
      button.disabled = true;
      button.title = tip;
    });
  }

  // Only the local dashboard receives the APK's separate ports.
  let documentPort, schoolPort, syncPort;
  if ($('phoneLogin')) window.addEventListener('message', (event) => {
    if (event.ports.length !== 1 || event.source) return;
    if (event.data === 'campus-sync') {
      syncPort?.close();
      syncPort = event.ports[0];
      if (state.academic?.http202 === 'incomplete') desk?.autoSchoolStatus();
      setTimeout(() => desk?.dueSchoolSync(), 500);
    }
    if (event.data === 'campus-school') {
      schoolPort?.close();
      schoolPort = event.ports[0];
    }
    if (event.data === 'campus-save') {
      documentPort?.close();
      documentPort = event.ports[0];
    }
  });
  function downloadFile(blob, name) {
    if ($('phoneLogin')) {
      if (!documentPort) throw Error('文件保存服务未就绪，请稍后再试');
      if (blob.size > 8 * 1024 * 1024) throw Error('手机端单次最多导出 8 MB');
      const reader = new FileReader();
      reader.onload = () => documentPort.postMessage(name + '\\n' + String(reader.result).split(',')[1]);
      reader.onerror = () => showToast('文件读取失败');
      reader.readAsDataURL(blob);
      return;
    }
    const link = el('a', { href: URL.createObjectURL(blob), download: name });
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
  }
  const dialog = $('exportDialog');
  const exportForm = $('exportForm');
  const download = $('downloadExport');
  const exportStatus = $('exportStatus');
  const formats = {
    xlsx: { label: 'Excel', mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' },
    csv: { label: 'CSV', mime: 'text/csv' },
    ics: { label: '日历', mime: 'text/calendar' },
  };
  let pendingDownload = null;

  function updateExportButton() {
    const format = exportForm.elements.format.value;
    $('exportChoices').disabled = download.disabled = Boolean(pendingDownload);
    download.setAttribute('aria-busy', String(Boolean(pendingDownload)));
    download.querySelector('span').textContent = pendingDownload ? '正在生成…' : '下载 ' + formats[format].label;
  }

  document.querySelectorAll('[data-export]').forEach((button) => {
    button.setAttribute('aria-haspopup', 'dialog');
    button.setAttribute('aria-controls', 'exportDialog');
    button.addEventListener('click', () => {
      if (state.isStatic || dialog.open) return;
      const schedule = button.dataset.export === 'schedule';
      dialog.dataset.kind = button.dataset.export;
      $('exportTitle').textContent = schedule ? '导出课表' : '导出考表';
      $('exportScope').textContent = (schedule
        ? '全部周次 · ' + state.courses.length + ' 门课程'
        : '全部考试 · ' + state.exams.length + ' 场') + ' · 北京时间';
      exportForm.reset();
      $('exportDate').hidden = true;
      exportStatus.textContent = '';
      updateExportButton();
      dialog.showModal();
      exportForm.querySelector('input:checked').focus({ preventScroll: true });
    });
  });
  exportForm.addEventListener('change', () => {
    exportStatus.textContent = '';
    updateExportButton();
  });

  function closeExport() {
    pendingDownload?.abort();
    pendingDownload = null;
    dialog.close();
  }
  $('closeExport').addEventListener('click', closeExport);
  $('cancelExport').addEventListener('click', closeExport);
  dialog.addEventListener('cancel', closeExport);
  exportForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!dialog.open || state.isStatic || pendingDownload) return;
    const kind = dialog.dataset.kind;
    const format = exportForm.elements.format.value;
    let url = '/api/' + format + '/' + kind;
    if (kind === 'schedule' && !$('exportDate').hidden) {
      const date = $('firstMonday').value;
      if (!date || new Date(date + 'T00:00:00Z').getUTCDay() !== 1) {
        exportStatus.textContent = '请选择第 1 周的周一。';
        triggerErrorShake($('firstMonday'));
        $('firstMonday').focus();
        return;
      }
      url += '?startDate=' + encodeURIComponent(date);
    }
    const request = new AbortController();
    pendingDownload = request;
    ensureActionRing(download);
    setActionProgress(download, 0.25);
    updateExportButton();
    exportStatus.textContent = '';
    try {
      const response = await fetch(url, { signal: request.signal });
      setActionProgress(download, 0.72);
      if (!response.ok) {
        const error = await response.json().catch(() => null);
        if (request.signal.aborted) return;
        if (kind === 'schedule' && error?.error?.message?.includes('第 1 周')) {
          $('exportDate').hidden = false;
          throw new Error('未能匹配校历，请选择本学期第 1 周的周一。');
        }
        throw new Error(error?.error?.message || 'HTTP ' + response.status);
      }
      if (response.headers.get('content-type')?.split(';')[0] !== formats[format].mime)
        throw new Error('文件格式异常，请重新打开控制台');
      const blob = await response.blob();
      setActionProgress(download, 1);
      if (request.signal.aborted || !dialog.open) return;
      if (!blob.size) throw new Error('没有可下载的内容');
      const filename = 'uestc-' + kind + '.' + format;
      downloadFile(blob, filename);
      dialog.close();
      const skipped = Number(response.headers.get('X-Skipped-Events'));
      showToast(skipped ? '已跳过 ' + skipped + ' 条日期或时间不明的考试' : '已开始下载 ' + filename);
    } catch (err) {
      if (!request.signal.aborted) {
        exportStatus.textContent = err.message;
        triggerErrorShake(download);
      }
    } finally {
      if (pendingDownload === request) {
        pendingDownload = null;
        setActionProgress(download, null);
        updateExportButton();
      }
    }
  });

  // Week switcher
  function switchWeek(nextWeek) {
    state.selectedWeek = nextWeek;
    desk?.saveWorkspace();
    document.getElementById('courseDrawer').classList.remove('show');
    renderTimetable();
  }
  document.getElementById('btnPrevWeek').addEventListener('click', () => {
    switchWeek(Math.max(1, state.selectedWeek - 1));
  });
  document.getElementById('btnNextWeek').addEventListener('click', () => {
    switchWeek(Math.min(desk?.weekLimit() || state.maxWeek, state.selectedWeek + 1));
  });
  document.getElementById('btnThisWeek').addEventListener('click', () => {
    if (state.currentWeek !== null) switchWeek(state.currentWeek);
  });

  // Escape closes open drawers
  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') {
      document.getElementById('courseDrawer').classList.remove('show');
      document.getElementById('libDetailDrawer').classList.remove('show');
    }
  });


  let detailId=0;
  // Library OPAC search
  document.getElementById('libSearchForm').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    if (state.isStatic) return showToast('离线快照不支持实时检索');
    const q = document.getElementById('libQuery').value.trim();
    if (!q) {
      showToast('请输入检索内容');
      return;
    }
    const submit = ev.currentTarget.querySelector('button');
    if (submit.disabled) return;
    submit.disabled = true;
    detailId++;
    $('libDetailDrawer').classList.remove('show');
    const box = document.getElementById('libResults');
    clear(box);
    box.appendChild(el('div', { className: 'empty', text: '正在检索成电图书馆 OPAC...' }));
    try {
      const res = await apiGet('/api/lib/search?q=' + encodeURIComponent(q) + '&limit=10');
      clear(box);
      if (!res.results || res.results.length === 0) {
        box.appendChild(el('div', { className: 'empty', text: '未找到相关馆藏书目。' }));
        return;
      }
      for (const book of res.results) {
        box.appendChild(
          el('div', { className: 'row' }, [
            el('div', null, [
              el('div', { className: 'row-title', text: book.title }),
              el('div', {
                className: 'row-sub num',
                text: [book.author, book.publisher, book.publishYear, book.callClassNo].filter(Boolean).join(' · '),
              }),
            ]),
            el('button', {
              className: 'btn',
              text: '馆藏(' + book.physicalCount + ')',
              onclick: () => loadBookDetail(book.recordId),
            }),
          ])
        );
      }
    } catch (err) {
      clear(box);
      box.appendChild(el('div', { className: 'empty', text: err.name === 'AbortError' ? err.message : '检索失败：' + err.message }));
    } finally {
      submit.disabled = false;
    }
  });

  async function loadBookDetail(recordId) {
    const id = ++detailId;
    const drawer = document.getElementById('libDetailDrawer');
    clear(drawer);
    drawer.classList.add('show');
    drawer.appendChild(el('div', { className: 'meta', text: '正在查询清水河/沙河馆藏架位与在架状态...' }));
    drawer.scrollIntoView({ behavior: 'auto', block: 'nearest' });
    try {
      const d = await apiGet('/api/lib/detail?id=' + encodeURIComponent(recordId));
      if (id !== detailId) return;
      clear(drawer);
      drawer.appendChild(
        el('div', { className: 'section-head' }, [
          el('strong', { text: d.title }),
          el('button', { className: 'btn', text: '关闭', onclick: () => drawer.classList.remove('show') }),
        ])
      );
      drawer.appendChild(
        el('div', {
          className: 'meta num',
          text: '总馆藏 ' + d.totalHoldings + ' 册 · 当前在架 ' + d.availableHoldings + ' 册',
        })
      );
      const list = el('div', { className: 'list mt-8' });
      for (const h of d.holdings) {
        list.appendChild(
          el('div', { className: 'row' }, [
            el('div', null, [
              el('div', { className: 'row-title num', text: h.callNo + ' · ' + h.location }),
              el('div', { className: 'row-sub num', text: h.campus + ' · 条码 ' + h.barcode }),
            ]),
            el('span', { className: h.available ? 'tag tag-ok' : 'tag', text: h.status }),
          ])
        );
      }
      if (d.holdings.length === 0) {
        list.appendChild(el('div', { className: 'empty', text: '暂无纸本单册记录。' }));
      }
      drawer.appendChild(list);
    } catch (err) {
      if (id !== detailId) return;
      clear(drawer);
      drawer.append(el('button', { className: 'btn', text: '关闭', onclick: () => drawer.classList.remove('show') }));
      drawer.appendChild(el('div', { className: 'empty', text: err.name === 'AbortError' ? err.message : '获取详情失败：' + err.message }));
    }
  }

  // Teacher search
  document.getElementById('teacherSearchForm').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    if (state.isStatic) return showToast('离线快照不支持实时检索');
    const q = document.getElementById('teacherQuery').value.trim();
    if (!q) {
      showToast('请输入检索内容');
      return;
    }
    const submit = ev.currentTarget.querySelector('button');
    if (submit.disabled) return;
    submit.disabled = true;
    const box = document.getElementById('teacherResults');
    clear(box);
    box.appendChild(el('div', { className: 'empty', text: '正在检索成电教师主页...' }));
    try {
      const res = await apiGet('/api/teacher/search?q=' + encodeURIComponent(q) + '&limit=15');
      clear(box);
      if (!res.teachers || res.teachers.length === 0) {
        box.appendChild(el('div', { className: 'empty', text: '未找到已开通教师主页的匹配结果。' }));
        return;
      }
      for (const t of res.teachers) {
        const right = isSafeCampusUrl(t.homepageUrl)
          ? el('a', {
              className: 'btn',
              href: t.homepageUrl,
              target: '_blank',
              rel: 'noopener noreferrer',
              text: '访问主页',
            })
          : el('span', { className: 'meta', text: '无链接' });
        box.appendChild(
          el('div', { className: 'row' }, [
            el('div', null, [
              el('div', { className: 'row-title', text: t.name }),
              el('div', { className: 'row-sub num', text: '工号 ' + t.account }),
            ]),
            right,
          ])
        );
      }
    } catch (err) {
      clear(box);
      box.appendChild(el('div', { className: 'empty', text: err.name === 'AbortError' ? err.message : '检索失败：' + err.message }));
    } finally {
      submit.disabled = false;
    }
  });

  const navButtons = Array.from($('mainNav').querySelectorAll('button'));

  const navInk = el('i', {className:'nav-ink','aria-hidden':'true'});
  let lastNavIndex = 0;
  function moveInk(tab, from) {
    if (navInk.parentNode === tab) return;
    navInk.getAnimations?.().forEach(a=>a.cancel());
    tab.prepend(navInk);
    $('mainNav').classList.add('has-ink');
    if (!from || !navInk.animate || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const to = navInk.getBoundingClientRect();
    if (!from.width || !to.width) return;
    const vertical = getComputedStyle($('mainNav')).flexDirection === 'column';
    if (vertical) {
      const dy = from.top - to.top + (from.height - to.height) / 2;
      navInk.animate([
        { transform: 'translateY(' + dy + 'px) scaleY(' + (from.height / to.height) + ')' },
        { transform: 'translateY(' + (dy * 0.28) + 'px) scaleY(1.12)', offset: 0.45 },
        { transform: 'none' }
      ], { duration: 280, easing: 'cubic-bezier(0.34, 1.56, 0.64, 1)' });
      return;
    }
    const dx = from.left - to.left + (from.width - to.width)/2;
    navInk.animate([
      {transform:'translateX('+dx+'px) scaleX('+(from.width/to.width)+')'},
      {transform:'translateX('+(dx*.34)+'px) scaleX(1.18)',offset:.42},
      {transform:'none'}
    ],{duration:280,easing:'cubic-bezier(0.34, 1.56, 0.64, 1)'});
  }
  function navigate(key, anchor, scroll = true) {
    if (anchor === 'routes' && $('view-bus')) key = 'bus';
    const tab = navButtons.find((b) => b.dataset.view === key);
    if (!tab) return;
    const nextIndex = navButtons.indexOf(tab);
    const dir = nextIndex === lastNavIndex ? 'none' : nextIndex > lastNavIndex ? 'forward' : 'back';
    lastNavIndex = nextIndex;
    const inkStart = navInk.isConnected ? navInk.getBoundingClientRect() : null;
    desk?.routeTo(key, scroll);
    $('main').dataset.page = key;
    // Keep long campus alerts available below the week, without displacing the last periods.
    (key === 'schedule' ? $('termExams') : $('loading')).before($('hot'));
    navButtons.forEach((btn) => {
      btn.classList.toggle('active', btn === tab);
      btn.tabIndex = btn === tab ? 0 : -1;
      btn.setAttribute('aria-selected', btn === tab ? 'true' : 'false');
    });
    document.querySelectorAll('.view').forEach((v) => {
      const on = v.id === 'view-' + key;
      if (on) v.dataset.dir = dir;
      v.classList.toggle('active', on);
    });
    desk?.syncNavigation(key);
    moveInk(tab, inkStart);
    requestAnimationFrame(syncAllLeafGroups);
    pageFeatures(key);
    updateHero();
    if (key !== 'schedule') desk?.expandWeek(false);
    if (key !== 'inbox') desk?.closeEmbedded();
    else if (anchor) desk?.showFeedChannel(anchor);
    if (key === 'plan') desk?.selectPlanPart('plan-agenda');
    desk?.toolPage(key);
    if (key === 'schedule') { fitTimetable(); desk?.centerToday(); desk?.drawTime(); }
    if (scroll) {
      if (anchor && $(anchor)) {
        const dest = $(anchor);
        dest.tabIndex = -1;
        dest.focus({ preventScroll: true });
        dest.scrollIntoView({ block: 'nearest' });
      } else window.scrollTo(0, 0);
    }
  }
  navButtons.forEach((btn) => {
    btn.id = 'nav-' + btn.dataset.view;
    const panel = $('view-' + btn.dataset.view);
    btn.setAttribute('aria-controls', panel.id);
    panel.setAttribute('aria-labelledby', btn.id);
    panel.setAttribute('role', 'tabpanel');
  });
  function visibleTabs() {
    return navButtons.filter(b => b.offsetWidth)
      .sort((a,b) => Number(getComputedStyle(a).order) - Number(getComputedStyle(b).order));
  }
  $('mainNav').addEventListener('keydown', (e) => {
    const visible = visibleTabs();
    const i = visible.indexOf(e.target), n = visible.length;
    if (i < 0) return;
    const vertical = getComputedStyle($('mainNav')).flexDirection === 'column';
    const idx = { ArrowRight: (i + 1) % n, ArrowLeft: (i + n - 1) % n,
      ...(vertical ? { ArrowDown:(i+1)%n,ArrowUp:(i+n-1)%n } : {}), Home: 0, End: n - 1 }[e.key];
    if (idx == null) return;
    e.preventDefault();
    const tab = visible[idx];
    navigate(tab.dataset.view);
    tab.focus({ preventScroll: true });
  });
  const menus = [
    ['btnAlerts', 'alertsPanel'],
    ['userBtn', 'userPanel'],
  ];

  function closeMenus(focus = false) {
    for (const [btn, panel] of menus) {
      if (focus && !$(panel).hidden) $(btn).focus();
      $(panel).hidden = true;
      $(btn).setAttribute('aria-expanded', 'false');
    }
  }
  document.addEventListener('click', (e) => {
    const chosen = e.target.closest('[data-go],[data-view]');
    if (chosen) {
      const k = chosen.dataset.go || chosen.dataset.view;
      navigate(k, chosen.dataset.target);
      if (chosen.dataset.go && !chosen.dataset.target) $('main').focus({ preventScroll: true });
    }
    if (e.target.closest('.popover')) return;
    const pair = menus.find(([btn]) => $(btn).contains(e.target));
    const opening = pair && $(pair[1]).hidden;
    closeMenus();
    if (opening) {
      $(pair[1]).hidden = false;
      $(pair[0]).setAttribute('aria-expanded', 'true');
    }
  });
  document.addEventListener('focusin', (e) => {
    if (!e.target.closest('.tools')) closeMenus();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeMenus(true);
  });

  function bindSwitch(id, handler) {
    $(id).addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      for (const button of $(id).querySelectorAll('button')) button.setAttribute('aria-pressed', String(b === button));
      handler(b.dataset);
    });
  }
  bindSwitch('dayChoice', ({ day }) => {
    state.classDay = day;
    updateClassDay();
  });
  bindSwitch('msgFilter', ({ filter }) => {
    state.filter = filter;
    if (desk) desk.resetInbox();
    renderInboxView();
  });

  function setTheme(next) {
    const dark = next === 'dark';
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) metaTheme.setAttribute('content', dark ? '#171a2b' : '#f6f7fc');
    $('campusIcon').href = $('emblem-' + document.documentElement.dataset.theme).src;
    $('btnTheme').replaceChildren(icon(dark ? 'sun' : 'moon'));
    $('btnTheme').title = dark ? '切换浅色模式' : '切换深色模式';
    $('btnTheme').setAttribute('aria-label', $('btnTheme').title);
  }
  setTheme(document.documentElement.dataset.theme);
  $('btnTheme').addEventListener('click', () => {
    const theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    desk?.manualTheme();
    setTheme(theme);
    try {
      localStorage.setItem('uestc-ui-theme', theme);
    } catch {
      // Browsers may restrict storage on offline snapshots.
    }
  });

  function renderAll() {
    renderHeaderAndAlerts();
    renderKpis();
    renderTodayView();
    renderTimetable();
    renderPowerView();
    renderInboxView();
    if (!state.isStatic) {
      for (const button of document.querySelectorAll('[data-export]')) {
        const schedule = button.dataset.export === 'schedule';
        const ready = (schedule ? state.courses : state.exams).length > 0;
        const loaded = schedule ? hasSched() : hasExams();
        button.disabled = !ready;
        button.title = ready ? '选择 Excel、CSV 或日历格式' : loaded ? '暂无可导出的日程' : '请先同步教务与考表';
      }
    }
  }

  async function loadDashboard() {
    let data=window.__UESTC_STATIC__;
    if(progressive){
      const d=await apiGet('/api/campus/local').catch(()=>null);
      if(d?.brief?.principal) data={...d,local:true,health:d.connected?'checking':'expired',powerHistory:d.history,powerTrend:d.trend};
    }
    data ||= await apiGet('/api/dashboard');
    if (!data?.brief) throw Error('未获取到校园数据');
    const before = desk?.previousAcademics();
    const initial = !state.brief,
      follow = state.selectedWeek === state.currentWeek;
    const same = !!data.brief.principal && data.brief.principal === state.brief?.principal;
    const retained = data.local && same && data.connected ? {
      brief:state.brief, notices:state.notices, stamps:desk.lastSyncTimes()
    } : undefined;
    const notices = data.brief.notices || [];
    state.notices = notices.length
      ? await Promise.all(notices.map(async n => ({ ...n, key: await noticeKey(n, data.brief.principal) })))
      : [];
    if (noticeDialog.open) closeNotice();
    state.brief = data.brief;
    state.brief.upcomingExams = (data.brief.upcomingExams || []).filter(__uestcClient.isActiveExam);
    state.hasTray=!!data.tray;
    state.calendar=data.calendar||[];
    state.mode = data.mode;
    state.health = data.health;
    sessionBanner(data.health);
    state.courses = data.courses || data.cache?.schedule?.courses || [];
    state.exams = (data.exams || data.cache?.exams?.exams || []).filter(__uestcClient.isActiveExam);
    state.powerTrend = data.powerTrend;
    state.powerHistory = data.powerHistory || [];
    state.currentWeek = data.brief.term?.currentWeek || null;
    state.maxWeek = computeMaxWeek();
    state.selectedWeek = initial || follow ? state.currentWeek || 1 : Math.min(state.maxWeek, state.selectedWeek);
    $('courseDrawer').classList.remove('show');
    if (desk) {
      await desk.loaded(data);
      desk.compareAcademics(before);
      desk.toolPage($('main').dataset.page);
    }
    renderAll();
    $('main').classList.remove('loading', 'failed');
    $('problem').hidden = true;
    if(data.local){
      $('loading').hidden=true;
      await desk.hydrate(data.connected, retained);
    }
    return data;
  }
  let busy = false;
  const readInbox = $('btnReadInbox');
  function updateControls() {
    const locked = busy || state.isStatic || pendingMessageReads.size > 0;
    for (const id of ['btnRefresh', 'btnSync', 'btnQueryPower']) $(id).disabled = locked;
    readInbox.disabled = locked || !state.brief?.inbox?.unreadMessages;
  }

  function setBusy(value) {
    busy = value;
    updateControls();
  }

  readInbox.addEventListener('click', async () => {
    const inbox = state.brief?.inbox;
    if (busy || pendingMessageReads.size || state.isStatic || !inbox?.unreadMessages) return;
    setBusy(true);
    readInbox.setAttribute('aria-busy', 'true');
    readInbox.querySelector('span').textContent = '正在标记…';
    try {
      const result = await apiPost('/api/inbox/read-all');
      if (!result?.marked) throw Error('请刷新后核对群发消息已读状态');
      inbox.messages.forEach(m => { m.hasRead = true; });
      inbox.unreadMessages = 0;
      inbox.unreadPreview = [];
      if (state.filter === 'unread') desk?.resetInbox();
      renderInboxView();
      renderKpis();
      showToast('融合门户群发消息已全部标为已读');
    } catch (error) {
      showToast(error instanceof TypeError ? '连接中断，请刷新后核对已读状态' : error.message);
    } finally {
      readInbox.removeAttribute('aria-busy');
      readInbox.querySelector('span').textContent = '全部已读';
      setBusy(false);
    }
  });

  const resultTimers = new WeakMap();
  async function refresh(type) {
    if (busy || pendingMessageReads.size || (state.isStatic && type !== 'init')) return 'skipped';
    setBusy(true);
    if (type === 'sync' && desk?.phoneConnected()) {
      setBusy(false);
      return desk.syncPhone(!!desk.schoolPause()?.verify);
    }
    const key = { sync: 'btnSync', power: 'btnQueryPower', refresh: 'btnRefresh', init: 'btnRefresh' }[type];
    const trigger = $(key);
    clearTimeout(resultTimers.get(trigger));
    trigger.removeAttribute('data-result');
    ensureActionRing(trigger);
    setActionProgress(trigger, type === 'init' ? null : 0.22);
    trigger.setAttribute('aria-busy', 'true');
    $('problem').hidden = true;
    delete $('problem').dataset.module;
    const status = { sync: '正在同步教务数据…', power: '正在查询电量…', refresh: '正在更新…' };
    $('status').textContent = status[type] || '';
    if (!state.brief) {
      $('main').classList.add('loading');
      $('loading').hidden = false;
    }
    let note = '';
    let warning = '', syncResult;
    if ($('syncReport')) $('syncReport').hidden = true;
    try {
      if (type === 'sync') {
        const r = await apiPost('/api/eams/sync?type=' + $('deskExamType').value, {});
        syncResult = r;
        if (r.warnings?.length) {
          warning = '教务同步未全部完成。' + r.warnings.join('。') + '。未更新的项目保留原缓存。';
          note = '部分教务数据未更新，请查看页面提示';
        } else {
          note = '课程 ' + r.coursesSynced + ' 条，考试 ' + r.examsSynced + ' 场';
        }
      }
      const data = await loadDashboard();
      if (syncResult) desk.syncFeedback(syncResult);
      if (warning) {
        $('problem').textContent = warning;
        if (syncResult?.http202) academicHelp($('problem'), {
          kind:syncResult.http202 === 'verification' ? 'captcha' : 'service', http202:syncResult.http202, message:warning
        });
        $('problem').hidden = false;
      }
      if (type === 'refresh' && !data.local) await desk?.refreshMailbox();
      const partial = warning || (data.local ? desk.moduleErrors.size : data.brief?.degraded?.length);
      const result = partial ? 'partial' : state.mode === 'offline' ? 'offline'
        : state.health === 'active' ? 'updated' : 'unavailable';
      if (type !== 'init' && result === 'updated' && !state.mode) {
        setActionProgress(trigger, 1);
        trigger.setAttribute('data-result','ok');
        resultTimers.set(trigger,setTimeout(()=>{trigger.removeAttribute('data-result');setActionProgress(trigger,null);},1600));
      }
      if (type !== 'init') {
        if (result !== 'updated' && !warning && note) note += '。' + refreshLabels[result];
        showToast(note || refreshLabels[result], result === 'updated' ? 'ok' : 'info');
      }
      return result;
    } catch (e) {
      triggerErrorShake(trigger);
      if (!state.brief) {
        $('main').classList.add('failed');
        $('hdrMeta').textContent = '数据暂时不可用';
      }
      $('problem').hidden = false;
      $('problem').textContent =
        (note
          ? note + '。更新页面失败'
          : type === 'sync'
            ? '教务同步失败'
            : type === 'power'
              ? '电量查询失败'
              : '读取失败') +
        '。' +
        e.message;
      if (type === 'sync') {
        if (!schoolPort) desk.syncFeedback(syncResult, !syncResult);
        academicHelp($('problem'), e);
      }
      if (state.brief) showToast(refreshLabels.failed, 'err');
      return 'failed';
    } finally {
      setBusy(false);
      $('loading').hidden = true;
      $('main').classList.remove('loading');
      $(key).removeAttribute('aria-busy');
      if (!$(key).hasAttribute('data-result')) setActionProgress($(key), null);
      $('status').textContent = '';
    }
  }
  function sessionBanner(health) {
    if (state.isStatic || !health) return;
    if (health === 'active') document.dispatchEvent(new Event('campus-session-active'));
    if (health === 'signed-out') {
      if ($('phoneLogin')) document.dispatchEvent(new Event('mobile-account-cleared'));
      document.dispatchEvent(new Event('campus-signed-out'));
    }
    if (state.mode) {
      $('loginBar').hidden = false;
      $('loginText').textContent = state.mode === 'demo'
        ? '演示模式 · 全部为模拟数据，不连接学校系统'
        : '离线模式 · 仅显示本机缓存，数据可能已过期';
      $('loginButton').hidden = $('btnSync').hidden = true;
      return;
    }
    $('loginBar').hidden = health === 'active' || health === 'checking';
    $('loginText').textContent = health === 'expired'
      ? '校园登录已过期，余额和消息暂时无法更新。'
      : health === 'signed-out' ? '登录校园账号，查看余额、课表和消息。'
      : '暂时无法核验登录状态，请检查网络后刷新。';
    $('loginButton').textContent = health === 'expired' ? '重新登录' : $('phoneLogin') ? '账号登录' : '微信登录';
  }

  if (!state.isStatic) {
    const dialog = $('loginDialog'), canvas = $('loginQr'), status = $('loginStatus');
    let generation = 0, lastCheck = 0, vpnLogin = false, vpnId = '';
    const check = async () => {
      if (!state.health || busy || dialog.open || document.hidden || Date.now() - lastCheck < 300000) return;
      lastCheck = Date.now();
      const result = await apiGet('/api/session').catch(() => ({ health: 'unknown' }));
      if (!dialog.open && !busy) {
        state.health = result.health;
        if (['expired', 'signed-out'].includes(result.health)) desk?.expireMailbox();
        sessionBanner(result.health);
        if (state.brief) renderKpis();
      }
    };
    setInterval(check, 300000);
    document.addEventListener('visibilitychange', check);
    const challengeBox = $('loginChallenge');
    let cancelChallenge;
    function vpnHelp(message) {
      status.textContent = message + ' 本机课表和考表未变。学校网页与应用独立登录，可在网页内查看，或返回应用手动导入。';
      clear(challengeBox);
      challengeBox.append(
        el('a', {className:'btn', href:'https://webvpn.uestc.edu.cn/', text:'打开学校 WebVPN',
          target:'_blank', rel:'noopener noreferrer'}),
        el('button', {type:'button', className:'btn', text:'手动导入', onclick:() => {
          clearLogin();
          dialog.close();
          desk.openAcademicImport('schedule', true);
        }})
      );
    }
    function verifyInWindow(methods,id,run) {
      canvas.hidden = true;
      clear(challengeBox);
      status.textContent = '学校要求二次验证，请选择方式';
      if (vpnLogin) {
        if (!methods.length) throw Error('学校未提供应用支持的二次验证方式。');
        // Keep the school's original method IDs and names. Selecting a
        // default in the UI never sends a code or changes the school login.
        const priority = m => m.kind !== 'dynamic_code' ? 3 :
          /短信/.test(m.name) ? 0 : /企业微信|企微/.test(m.name) ? 1 : 2;
        methods = [...methods].sort((a,b) => priority(a) - priority(b));
        status.textContent = methods[0].kind === 'wechat'
          ? '本次仅支持微信扫码。没有可用的短信或企业微信验证码选项。'
          : '请选择学校提供的验证方式。点「获取动态码」后，再输入收到的验证码。';
      }
      if (!methods.length) throw Error('学校未提供扫码或动态码方式，请使用窗口内的统一身份认证页。');
      return new Promise(resolve=>{
        cancelChallenge=()=>resolve(null);
        const pick=el('select',{'aria-label':'验证方式'});
        for(const m of methods)pick.append(el('option',{value:String(m.id),text:m.name}));
        const code=el('input',{type:'text',placeholder:'输入动态码',autocomplete:'one-time-code','aria-label':'动态码'});
        const send=el('button',{type:'button',className:'btn btn-primary',text:'获取动态码'});
        const submit=el('button',{type:'button',className:'btn btn-primary',text:'验证'});
        function update(){
          code.value='';
          const qr=methods[pick.selectedIndex].kind==='wechat';
          code.hidden=submit.hidden=qr;
          send.textContent=qr?'获取二次扫码二维码':'获取动态码';
        }
        async function act(action) {
          try {
            const payload={methodId:Number(pick.value)};
            if(action==='verify'){payload.code=code.value.trim();code.value='';}
            pick.disabled=send.disabled=submit.disabled=true;
            status.textContent='正在联系学校认证服务…';
            const pending=apiPost('/api/login/'+action,payload,id);
            if(action==='verify')payload.code='';
            const reply=await pending;
            if(run!==generation)return;
            if(reply.status==='sent'){status.textContent='动态码已发送，请在此输入';code.focus();return;}
            clear(challengeBox);
            cancelChallenge=null;
            resolve(reply);
          }catch(e){
            if (run !== generation) return;
            const alternative = vpnLogin && action === 'wechat' && methods.find(m=>m.kind==='dynamic_code');
            status.textContent = (e.message || '验证未完成') +
              (alternative ? ' 可选择学校提供的「' + alternative.name + '」。' : '');
            $('retryLogin').hidden=false;
          }finally{pick.disabled=send.disabled=submit.disabled=false;}
        }
        pick.onchange=()=>{
          update();
          if (vpnLogin) status.textContent = methods[pick.selectedIndex].kind === 'wechat'
            ? '请在另一台设备上用微信扫码确认。' : '请获取动态码，输入收到的验证码后点「验证」。';
        };
        send.onclick=()=>act(methods[pick.selectedIndex].kind==='wechat'?'wechat':'send');
        submit.onclick=()=>act('verify');
        code.onkeydown=e=>{if(e.key==='Enter'&&!submit.disabled)submit.click();};
        challengeBox.append(pick,send,code,submit);
        update();
      });
    }
    const phone = $('phoneLogin');
    const chooseLogin = () => {
      if (!phone) return void begin();
      clearLogin();
      closeMenus();
      if (!dialog.open) dialog.showModal();
      $('loginHeading').textContent = '校园账号登录';
      status.textContent = '';
      phone.hidden = false;
      $('retryLogin').hidden = true;
      // Let touch users choose QR login without opening the keyboard or its setup screen.
      $('cancelLogin').focus();
    };
    if (phone) {
      $('profileLogin').textContent = '校园账号登录';
      $('phoneScan').onclick = () => begin();
      $('phoneSubmit').onclick = () => {
        const username = $('phoneAccount').value.trim();
        const password = $('phonePassword').value;
        if (!username || !password) {
          status.textContent = '请填写学号或工号和密码';
          return;
        }
        $('phonePassword').value = '';
        void begin({ username, password });
      };
      $('phonePassword').onkeydown = e => { if (e.key === 'Enter') $('phoneSubmit').click(); };
    }
    if (phone) beginVpn = resume => {
      if ($('campusDesk').open) $('campusDesk').close();
      void begin(undefined, true, resume);
    };
    const cancelVpn = id => apiPost('/api/login/cancel-vpn', {}, id).catch(() => {});
    async function begin(account, webvpn = false, resume) {
      if (busy || pendingMessageReads.size) return showToast('请等待当前操作完成');
      if (webvpn && vpnId) vpnId = ''; // A new service attempt supersedes the previous one.
      clearLogin();
      vpnLogin = webvpn;
      $('primaryLoginNote').hidden = webvpn;
      if (webvpn) $('cancelLogin').setAttribute('aria-label','关闭 WebVPN 验证');
      const run = ++generation;
      closeMenus();
      if (!dialog.open) dialog.showModal();
      canvas.hidden = true;
      $('retryLogin').hidden = true;
      if (phone) {
        phone.hidden = true;
        $('loginHeading').textContent = webvpn ? 'WebVPN 二次验证' : account ? '校园账号登录' : '微信登录';
        $('retryLogin').textContent = webvpn ? '重新验证' : '返回登录';
      }
      status.textContent = account || webvpn ? '正在联系学校认证服务…' : '正在获取学校登录二维码…';
      try {
        if (!webvpn) document.dispatchEvent(new Event('selection-reset'));
        // Bound the initial local response even if the embedded service stops processing timers.
        // Never retry a credential submission automatically or time out the user's MFA interaction.
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 45000);
        let r;
        try {
          const path = webvpn ? '/api/login/webvpn' : account ? '/api/login/account' : '/api/login/start';
          const start = apiPost(path, account, undefined, controller.signal);
          if (account) account.password = '';
          r = await start;
        } catch (err) {
          if (controller.signal.aborted) throw Error('等待登录响应超时，尚未确认登录状态。请刷新后重试，若仍无响应请重新打开应用。');
          throw err;
        } finally {
          clearTimeout(timer);
        }
        const id = r.id;
        if (generation !== run) {
          if (webvpn && id) void cancelVpn(id);
          return;
        }
        if (webvpn) vpnId = id;
        function drawQr(modules){
        const size = modules.length, ctx = canvas.getContext('2d');
        canvas.width = canvas.height = (size + 8) * 6;
        ctx.fillStyle = 'white';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.fillStyle = 'black';
        modules.forEach((row, y) => row.forEach((dark, x) => {
          if (dark) ctx.fillRect(24 + x * 6, 24 + y * 6, 6, 6);
        }));
        canvas.hidden = false;
        }
        if (r.modules) {
          drawQr(r.modules);
          status.textContent = '请使用微信扫一扫，在手机上确认登录';
        }
        while (generation === run) {
          if(r.status==='challenge'){
            r=await verifyInWindow(r.methods,id,run);
            if(!r||generation!==run)return;
            if(r.status==='scan'){drawQr(r.modules);status.textContent='请用微信扫码完成二次验证';}
          }
          if (generation !== run) return;
          if (r.status === 'authenticated') {
            if (webvpn) {
              vpnId = '';
              clearLogin();
              dialog.close();
              if(resume) await resume();
              else await refresh('sync');
              return;
            }
            canvas.hidden = true;
            canvas.width = canvas.height = 0;
            status.textContent = '正在确认本机登录状态…';
            const current = await apiGet('/api/session');
            if (generation !== run) return;
            if (current.health !== 'active') {
              throw Error(current.health === 'unknown'
                ? '暂时无法核验学校登录状态，本次没有发起教务同步。请检查网络后刷新。'
                : '此控制台尚未取得有效登录，请重新登录并完成学校验证。');
            }
            status.textContent = '已登录，正在更新校园数据…';
            try { sessionStorage.setItem('campus-resync', '1'); } catch {}
            location.reload();
            return;
          }
          if (r.status === 'scanned') status.textContent = '已扫码，请在微信中确认';
          await new Promise(resolve => setTimeout(resolve, 1200));
          if (generation !== run) return;
          r = await apiPost('/api/login/poll', {}, id);
        }
      } catch (error) {
        if (generation !== run) return;
        canvas.hidden = true;
        if (webvpn) vpnHelp(error.message || 'WebVPN 验证未完成。');
        else status.textContent = error.message || '登录未完成，请重试';
        $('retryLogin').hidden = false;
      }
    }
    for (const id of ['loginButton', 'profileLogin']) $(id).onclick = chooseLogin;
    $('retryLogin').onclick = () => vpnLogin ? beginVpn() : chooseLogin();
    $('cancelLogin').onclick = () => { clearLogin(); dialog.close(); };
    dialog.oncancel = clearLogin;
    function clearLogin() {
      if (vpnId) void cancelVpn(vpnId);
      vpnId = '';
      vpnLogin = false;
      $('primaryLoginNote').hidden = false;
      $('cancelLogin').setAttribute('aria-label','关闭登录');
      if (phone) $('phonePassword').value = $('phoneAccount').value = '';
      generation++;
      if(cancelChallenge)cancelChallenge();
      cancelChallenge=null;
      clear(challengeBox);
      canvas.width = 0;
      canvas.hidden = true;
    };
  }

  $('btnRefresh').addEventListener('click', () => refresh('refresh'));
  $('btnSync').addEventListener('click', () => refresh('sync'));
  $('btnQueryPower').addEventListener('click', () => desk?.partial('power').then(()=>showToast('电量已更新')).catch(e=>showToast(e.message)));
  if (state.isStatic) {
    empty($('libResults'), 'book', '离线快照无法检索', '', 'purple');
    empty($('teacherResults'), 'cap', '离线快照无法检索', '', 'green');
  }
  ${motionRuntime}
  ${staticSnapshot ? clientParts.sessionGuard + '\nconst desk = null; const pageFeatures = () => {};' : [startClient, deskCore, datePicker, planner, gradeLayout, study, billCharts, spending, preferences, noticeExtras, inboxTools, mailPanel, gradeAnalytics, examFocus, coursePlan, courseDossier, electResultsView, finance, moneyView, personalize, navigationRuntime, trayBridge, examWatch, studyPlanner, todoCenter, academicHub, gradeReportView, workbench, workspaceState, degreeView, webTools, dayGuide, journal, feed, lifeInsights, dataTools, campusPlus, campusRecap, deviceSync, mobileWidgets, importPanel, phoneSync, assistantCampus, assistantActions, assistantView, desktopView, studio, growth, pulse, living, syncTools, 'window.__uestcApi = (p, init) => apiGet(p, init?.signal); window.__uestcState = state;', desktop ? '' : '__uestcClient.initCampusExtensions(); __uestcClient.initCharger();'].join('\n')}
  if (state.isStatic) applyStaticModeLocks();
  navigate(desk?.routeKey() || 'today', null, false);
  let afterLogin = false;
  if (!state.isStatic) {
    try {
      afterLogin = sessionStorage.getItem('campus-resync') === '1';
      sessionStorage.removeItem('campus-resync');
    } catch {}
  }
  refresh('init').then(async () => {
    if (state.academic?.schoolWeb) desk?.dueSchoolSync();
    else if (afterLogin && state.brief && state.health === 'active') await refresh('sync');
    desk?.watchGrades();
  });

})();
</script>
</body>
</html>
`;
}
