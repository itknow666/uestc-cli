import assert from 'node:assert/strict';
import { it } from 'node:test';
import { AppError } from '../src/core/errors.js';
import { SafeHttpClient, type FetchLike } from '../src/core/http.js';
import { EamsService } from '../src/modules/eams.js';
import { SubsystemManager } from '../src/auth/subsystem.js';
import { createAcademicAccess } from '../src/ui/academicAccess.js';
import { campusQuery } from '../src/ui/queries.js';
import { startUiServer, type UiServerDeps } from '../src/ui/server.js';

function fixture(fetchImpl: FetchLike, useWebVpn = false) {
  const http = new SafeHttpClient({ fetchImpl, useWebVpn });
  const writes: unknown[] = [];
  const auth = {
    http,
    cookies: http.cookies,
    getPrincipal: () => 'fixture',
    getState: () => ({}),
    getCachedSemesters: () => ({ items: [{ id: '12', label: '2025-2026-1' }] }),
    isSubsystemRecentlyReady: () => true,
    setCachedSemesters: () => {},
    store: {
      loadAcademicCache: () => ({ principal: 'fixture', v: 1 }),
      saveAcademicCache: (v: unknown) => writes.push(v),
    },
  } as unknown as UiServerDeps['auth'];
  const eams = new EamsService(auth, new SubsystemManager(auth));
  const deps = { auth, eams } as UiServerDeps;
  return { deps, writes };
}
const challenge = (e: unknown) => e instanceof AppError && e.kind === 'captcha' && e.details?.status === 202;

const incomplete = (e: unknown) => e instanceof AppError && e.kind === 'service' && e.details?.status === 202 &&
  !/验证码|安全验证|人机验证/.test(e.message);

it('requires an explicit verification prompt and stops on every 202 without replay or disclosure', async () => {
  for (const [body, expected] of [
    ['', incomplete],
    ['{"state":"accepted","request":"PRIVATE_FIXTURE"}', incomplete],
    ['<script>请完成安全验证</script><p>处理中</p>', incomplete],
    ['<!-- 请完成验证 --><style>请先进行人机验证</style>', incomplete],
    ['<table><tr><td>课程</td><td>PRIVATE_FIXTURE</td></tr></table>', incomplete],
    ['暂时不需要验证', incomplete],
    ['<h1>安全验证</h1>', challenge],
    ['<p>请先完成 <strong>人机验证</strong> 后继续</p>', challenge],
    ['{"message":"请完成访问验证"}', challenge],
    ['Please verify you are human.', challenge],
  ] as const) {
    let requests = 0;
    const {deps,writes} = fixture(async () => {
      requests++;
      return new Response(body, {status:202});
    });
    await assert.rejects(deps.eams.syncAcademicCache(), e => {
      assert.ok(expected(e));
      assert.doesNotMatch(JSON.stringify(e), /PRIVATE_FIXTURE/);
      return true;
    });
    await assert.rejects(deps.eams.getGrades({ all:true }), expected);
    assert.equal(requests, 1);
    assert.deepEqual(writes, []);
  }
});

it('keeps one route on an incomplete probe and does not send a second request', async () => {
  let requests = 0;
  const {deps} = fixture(async () => {
    requests++;
    return new Response('{"status":"processing"}', {status:202});
  });
  const access = createAcademicAccess(deps);
  await assert.rejects(access.service(), incomplete);
  await assert.rejects(access.service(), incomplete);
  assert.equal(requests, 1);
});

it('uses one anonymous reachability check for concurrent academic reads and shares only the academic WebVPN service', async () => {
  let probes = 0;
  const { deps } = fixture(async (url, options) => {
    assert.equal(new URL(url).hostname, 'webvpn.uestc.edu.cn');
    assert.equal(new Headers(options?.headers).has('cookie'), false);
    probes++;
    return new Response(null, { status: 302, headers: { location: 'https://idas.uestc.edu.cn/authserver/login' } });
  });
  deps.auth.cookies.setManual({
    name: 'fixture',
    value: 'local',
    domain: 'webvpn.uestc.edu.cn',
    hostOnly: true,
    path: '/',
    secure: true,
    httpOnly: true,
  });
  const access = createAcademicAccess(deps);
  const [first, second] = await Promise.all([access.service(), access.service()]);
  assert.notEqual(first, deps.eams);
  assert.equal(deps.auth.http.useWebVpn, false);
  assert.equal(second, first);
  assert.equal(probes, 1);
  assert.deepEqual(access.info(), { mode: 'auto', selected: 'webvpn', fixed: false });
  access.set('webvpn');
  assert.equal(first, await access.service());
  access.set('direct');
  assert.equal(await access.service(), deps.eams);
  assert.equal(probes, 1);
});

it('prefers campus WebVPN for Android and HarmonyOS, keeps iOS direct and never replays 202', async () => {
  for (const platform of ['harmony', 'android', 'ios'] as const) {
    const hosts: string[] = [];
    const { deps, writes } = fixture(async url => {
      hosts.push(new URL(url).hostname);
      return new Response('pending', { status: 202 });
    });
    const ui = await startUiServer(deps, { port: 0, [platform]: true });
    try {
      const entry = await fetch(ui.launchUrl, { redirect: 'manual' });
      const cookie = entry.headers.get('set-cookie')!.split(';')[0]!;
      const res = await fetch(ui.baseUrl + '/api/campus/courses?keyword=test', { headers: { cookie } });
      assert.equal(((await res.json()) as {ok: boolean}).ok, false);
      const expected = platform === 'ios' ? 'direct' : 'webvpn';
      assert.deepEqual(hosts, [expected === 'webvpn' ? 'webvpn.uestc.edu.cn' : 'eams.uestc.edu.cn']);
      const route = await fetch(ui.baseUrl + '/api/academic/route', { headers: { cookie } });
      const { data } = await route.json() as { data: { preferred: string; selected: string; mode: string } };
      assert.equal(data.preferred, expected);
      assert.equal(data.selected, expected);
      assert.equal(data.mode, 'auto');
      assert.deepEqual(writes, []);
    } finally {
      await ui.close();
    }
  }
});

it('keeps mobile verification on direct EAMS and stops on a denied gateway', async () => {
  const mobile = fixture(async (url) => {
    assert.equal(new URL(url).hostname, 'eams.uestc.edu.cn');
    return new Response(null, { status: 302 });
  });
  assert.equal(await createAcademicAccess(mobile.deps, false).service(), mobile.deps.eams);
  let probes = 0;
  const denied = fixture(async () => {
    probes++;
    return new Response(null, { status: 403 });
  });
  await assert.rejects(createAcademicAccess(denied.deps).service(), (e) => e instanceof AppError && e.kind === 'security');
  assert.equal(probes, 1);
});

it('selects direct for a network timeout only, never for a TLS error or a gateway response', async () => {
  const offline = fixture(async () => {
    throw new DOMException('timeout', 'AbortError');
  });
  const auto = createAcademicAccess(offline.deps);
  const direct = await auto.service();
  assert.equal(direct, offline.deps.eams);
  assert.equal(direct, await auto.service());
  assert.equal(auto.info().selected, 'direct');
  const tls = fixture(async () => {
    throw new TypeError('fetch failed', { cause: { code: 'CERT_HAS_EXPIRED' } });
  });
  await assert.rejects(
    createAcademicAccess(tls.deps).service(),
    (e) => e instanceof AppError && e.kind === 'service'
  );
  let probes = 0;
  const blocked = fixture(async () => {
    probes++;
    return new Response('请完成安全验证', { status: 202 });
  });
  const access = createAcademicAccess(blocked.deps);
  await assert.rejects(access.service(), challenge);
  await assert.rejects(access.service(), challenge);
  assert.equal(probes, 1);
});

it('respects explicit routes and never probes from a non-academic query', async () => {
  let calls = 0;
  for (const useVpn of [false, true]) {
    const { deps } = fixture(async () => {
      calls++;
      throw Error('unexpected network');
    }, useVpn);
    deps.directEams = !useVpn;
    const access = createAcademicAccess(deps);
    assert.equal(await access.service(), deps.eams);
    assert.equal(access.info().selected, useVpn ? 'webvpn' : 'direct');
    assert.throws(() => access.set('auto'), /不可用/);
  }
  const { deps } = fixture(async () => {
    calls++;
    throw Error('unexpected network');
  });
  deps.academicAccess = createAcademicAccess(deps);
  await assert.rejects(campusQuery(deps, new URL('http://localhost/api/campus/unknown')), /未知查询/);
  assert.equal(calls, 0);
});

it('stops a batch on a 202 at a login URL, preserves the cache and suppresses repeat reads', async () => {
  let calls = 0;
  const { deps, writes } = fixture(async (url) => {
    calls++;
    if (new URL(url).hostname === 'eams.uestc.edu.cn') {
      return new Response(null, {
        status: 302,
        headers: { location: 'https://idas.uestc.edu.cn/authserver/login' },
      });
    }
    return new Response('authserver pwdEncryptSalt 请完成安全验证', { status: 202 });
  });
  await assert.rejects(deps.eams.syncAcademicCache(), challenge);
  await assert.rejects(deps.eams.getGrades({ all: true }), challenge);
  assert.equal(calls, 2);
  assert.equal(writes.length, 0);
});

it('aborts the individual EAMS menu or course request when the dashboard disconnects', { timeout: 10000 }, async () => {
  for (const stage of ['GET', 'POST']) {
    let started!: () => void;
    let stopped!: () => void;
    const inFlight = new Promise<void>((resolve) => { started = resolve; });
    const cancelled = new Promise<void>((resolve) => { stopped = resolve; });
    const calls: string[] = [];
    const { deps } = fixture(async (url, options) => {
      calls.push(new URL(url).pathname);
      if (options?.method !== stage) {
        return new Response('<select name="semester.id"><option value="1" selected>示例学期</option></select>');
      }
      return new Promise<Response>((_, reject) => {
        options.signal!.addEventListener('abort', () => {
          stopped();
          reject(options.signal!.reason);
        }, { once: true });
        started();
      });
    });
    const ui = await startUiServer({ ...deps, directEams: true }, { port: 0 });
    try {
      const entry = await fetch(ui.launchUrl, { redirect: 'manual' });
      const cookie = entry.headers.get('set-cookie')!.split(';')[0]!;
      const controller = new AbortController();
      const request = fetch(ui.baseUrl + '/api/campus/courses?keyword=test', {
        headers: { cookie }, signal: controller.signal,
      });
      await Promise.race([inFlight, request.then(() => assert.fail('search returned before cancellation'))]);
      controller.abort();
      await assert.rejects(request, { name: 'AbortError' });
      await cancelled;
      assert.deepEqual(calls, stage === 'GET'
        ? ['/eams/publicSearch.action']
        : ['/eams/publicSearch.action', '/eams/publicSearch!search.action']);
    } finally {
      await ui.close();
    }
  }
});

it('requires an authenticated same-origin route change and reports an incomplete WebVPN sync as a failure', async () => {
  let count = 0;
  const { deps, writes } = fixture(async (url) => {
    count++;
    assert.equal(new URL(url).hostname, 'webvpn.uestc.edu.cn');
    return new Response('gateway', { status: 202 });
  });
  deps.auth.cookies.setManual({
    name: 'wengine_vpn_ticketwebvpn_uestc_edu_cn',
    value: 'fixture',
    domain: 'webvpn.uestc.edu.cn',
    hostOnly: true,
    path: '/',
    secure: true,
    httpOnly: true,
  });
  const ui = await startUiServer(deps, { port: 0 });
  try {
    const route = ui.baseUrl + '/api/academic/route?mode=webvpn';
    assert.equal((await fetch(route)).status, 401);
    const entry = await fetch(ui.launchUrl, { redirect: 'manual' });
    const cookie = entry.headers.get('set-cookie')!.split(';')[0]!;
    const options = { method: 'POST', headers: { cookie, origin: ui.baseUrl, 'x-uestc-ui': '1' } };
    assert.equal((await fetch(route, { method: 'POST', headers: { cookie } })).status, 403);
    assert.equal((await fetch(route + 'x', options)).status, 400);
    assert.equal((await fetch(route, options)).status, 200);
    const resp = await fetch(ui.baseUrl + '/api/eams/sync', options);
    const data = (await resp.json()) as { ok: boolean; error: { kind: string; message: string; http202: string } };
    assert.equal(data.ok, false);
    assert.equal(data.error.kind, 'service');
    assert.equal(data.error.http202, 'incomplete');
    assert.doesNotMatch(data.error.message, /验证/);
    assert.match(data.error.message, /WebVPN.*202/);
    assert.equal(count, 1);
    assert.equal(writes.length, 0);
  } finally {
    await ui.close();
  }
});

it('initializes the school VPN session, follows only the login chain and verifies the portal', async () => {
  const paths: string[] = [];
  const redirect = (location: string) => new Response('', { status:302, headers:{location} });
  const { deps } = fixture(async url => {
    const step = new URL(url);
    paths.push(step.pathname);
    switch (paths.length) {
      case 1: return redirect('/authserver/login;jsessionid=example');
      case 2: return redirect('https://webvpn.uestc.edu.cn/login;jsessionid=sample?ticket=TEST');
      case 3: assert.equal(step.search, ''); return new Response('login');
      case 4: assert.equal(step.search, '?ticket=TEST'); return redirect('/cas/callback');
      case 5: return redirect('https://outside.invalid/saved-destination');
      default: return new Response('[]');
    }
  });
  deps.auth.markSubsystemReady = () => {};
  deps.auth.persist = () => {};
  const result = await new SubsystemManager(deps.auth).ensureReady('webvpn');
  assert.equal(result.status, 200);
  assert.deepEqual(paths, ['/authserver/login','/authserver/login;jsessionid=example','/login',
    '/login;jsessionid=sample','/cas/callback','/user/portal_groups']);
});

it('stops a WebVPN sign-in on pending or denied responses without replaying the ticket', async () => {
  for (const status of [202, 403]) {
    let calls = 0;
    const { deps, writes } = fixture(async url => {
      if (++calls === 1) return new Response('', {status:302,headers:{location:'https://webvpn.uestc.edu.cn/login?ticket=TEST'}});
      assert.equal(new URL(url).search, '');
      return new Response('pending', {status});
    });
    await assert.rejects(new SubsystemManager(deps.auth).ensureReady('webvpn'),
      status === 202 ? incomplete : (e: unknown) => e instanceof AppError && e.kind === 'security');
    assert.equal(calls, 2);
    assert.equal(writes.length, 0);
  }
});

it('reports a WebVPN-only redirect without exposing SSO details or retrying academic requests', async () => {
  for (const [redirect, stage, count] of [
    ['https://idas.uestc.edu.cn/authserver/reAuthCheck', '额外身份验证', 2],
    ['https://webvpn.uestc.edu.cn/login', '尚未确认登录', 3],
    ['https://other.invalid/login', '统一认证尚未返回', 2],
  ] as const) {
    let requests = 0;
    const { deps, writes } = fixture(async (url) => {
      requests++;
      assert.ok(requests <= count);
      assert.ok(['idas.uestc.edu.cn', 'webvpn.uestc.edu.cn'].includes(new URL(url).hostname));
      const next = requests === 1 ? redirect : 'https://webvpn.uestc.edu.cn/login';
      return new Response('PRIVATE_FIXTURE', { status: 302, headers: { location: next + '?state=PRIVATE_FIXTURE' } });
    }, true);
    const ui = await startUiServer(deps, { port: 0 });
    try {
      const entry = await fetch(ui.launchUrl, { redirect: 'manual' });
      const cookie = entry.headers.get('set-cookie')!.split(';')[0]!;
      const response = await fetch(ui.baseUrl + '/api/eams/sync', {
        method: 'POST', headers: { cookie, origin: ui.baseUrl, 'x-uestc-ui': '1' },
      });
      const body = await response.text();
      assert.doesNotMatch(body, /PRIVATE_FIXTURE|重新登录|https?:/);
      const { error } = JSON.parse(body);
      assert.equal(error.kind, 'unauthenticated');
      assert.equal(error.authScope, 'webvpn');
      assert.equal(error.requiresMfa, redirect.endsWith('/reAuthCheck'));
      assert.ok(error.message.includes(stage));
      assert.match(error.message, /HTTP 302/);
      assert.equal(requests, count);
      assert.equal(writes.length, 0);
    } finally {
      await ui.close();
    }
  }
});
