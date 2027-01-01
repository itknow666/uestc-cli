import test from 'node:test';
import assert from 'node:assert/strict';
import { changeReauthType, parseReauthPage, sendReauthDynamicCode, submitReauthVerification } from '../src/auth/reauth.js';
import { UestcAuth } from '../src/auth/idas.js';
import { dashboardLogin } from '../src/ui/login.js';
import type { UiServerDeps } from '../src/ui/server.js';
import { AppError } from '../src/core/errors.js';

test('Android account sign-in never remembers the password and requires the issued MFA attempt', async () => {
  let needsVerification = true;
  const login = dashboardLogin({ auth: {
    getPrincipal: () => undefined,
    loginWithPassword: async (name: string, value: string, options: unknown) => {
      assert.equal(name, 'example');
      assert.equal(value, 'fixture');
      assert.deepEqual(options, { force: true, rememberPassword: false });
      if (needsVerification) throw new AppError('mfa_required', 'verify');
    },
    getPendingReauth: () => ({availableMethods:[{id:2, name:'手机', kind:'dynamic_code'}]}),
    mfaVerify: async () => { needsVerification = false; },
    finishDashboardReauth: () => {},
  }, life:{getPortalUserInfo:async()=>{}} } as unknown as UiServerDeps);
  const body = () => Buffer.from(JSON.stringify({username:'example',password:'fixture'}));
  const input = body();
  const result = await login.request(false, undefined, 'account', input);
  assert.ok(input.every(b => b === 0));
  assert.ok('id' in result && result.id && result.status === 'challenge');
  assert.ok(!JSON.stringify(result).includes('fixture'));
  const code = () => Buffer.from(JSON.stringify({methodId:2,code:'123456'}));
  await assert.rejects(login.request(false, 'stale', 'verify', code()));
  assert.equal((await login.request(false, result.id, 'verify', code())).status, 'authenticated');
  await assert.rejects(login.request(false, result.id, 'verify', code()));
  assert.equal((await login.request(false, undefined, 'account', body())).status, 'authenticated');
});

for (const kind of ['dynamic_code','wechat']) test('in-app verification '+kind, async () => {
  let finished = 0, second = false, sent = false;
  const login = dashboardLogin({ auth: {
    getPrincipal: () => undefined,
    startWechatLogin: async () => ({qrUrl:'https://example.org/qr'}),
    pollWechatOnceAndFinish: async () => {
      if (!second) throw new AppError('mfa_required','verify');
      return {status:'authenticated'};
    },
    getPendingReauth: () => ({availableMethods:[{id:3,name:'test',kind,privateField:'hidden'}]}),
    mfaSendCode: async () => { sent = true; },
    mfaVerify: async (args:unknown) => assert.deepEqual(args,{methodId:3,code:'123456',trustDevice:false}),
    startDashboardReauth: async () => {second=true; return 'https://example.org/second';},
    finishDashboardReauth: () => finished++,
  }, life:{getPortalUserInfo:async()=>{}} } as unknown as UiServerDeps);
  const start = await login.request(true,undefined);
  assert.ok('id' in start && start.id);
  const {id} = start;
  const body = () => Buffer.from(JSON.stringify({methodId:3,code:'123456'}));
  await assert.rejects(login.request(false,id,'send',body()));
  assert.deepEqual(await login.request(false,id),{status:'challenge',methods:[{id:3,name:'test',kind}]});
  await assert.rejects(login.request(false,'stale','verify',body()));
  if (kind==='wechat') {
    assert.equal((await login.request(false,id,'wechat',body())).status,'scan');
    await login.request(false,id);
  } else {
    await login.request(false,id,'send',body());
    assert.ok(sent);
    await assert.rejects(login.request(false,id,'send',body()), /60 秒/);
    await login.request(false,id,'verify',body());
  }
  assert.equal(finished,1);
  await assert.rejects(login.request(false,id));
});

test('local sign-in limits failed credentials across clients and wipes invalid or rejected requests', async () => {
  let count = 0, now = 10;
  const login = dashboardLogin({auth:{
    loginWithPassword: async () => { count++; throw new AppError('login', 'private response'); },
  }} as unknown as UiServerDeps, () => now);
  const invalid = Buffer.from('{');
  await assert.rejects(login.request(false, undefined,'account', invalid), /登录信息/);
  assert.ok(invalid.every(b => !b));
  const fail = async (limited = false) => {
    const payload = Buffer.from(JSON.stringify({username:'example',password:'test-secret'}));
    await assert.rejects(login.request(false, undefined,'account', payload, String(count)), limited ? /1 分钟/ : /未完成/);
    assert.ok(payload.every(b => !b));
  };
  for (let i = 0; i < 5; i++) await fail();
  await fail(true);
  assert.equal(count,5);
  now += 60_000;
  await fail();
  assert.equal(count,6);
});

test('WebVPN accepts inline MFA only for the signed-in principal and the school service', async () => {
  const target = 'https://webvpn.uestc.edu.cn/login?cas_login=true';
  for (const [account, service] of [['current', target], ['other', target], ['current', '']] as const) {
    let calls = 0;
    const auth = new UestcAuth({
      store: {loadSession:()=>({cookies:[],principal:'current'})} as unknown as UestcAuth['store'],
      httpConfig: {fetchImpl: async () => {
        if (++calls === 1) return new Response('', {status:302,headers:{location:'/authserver/login;jsessionid=trial'}});
        return new Response(`<script>var reAuthParams = {service:'${service}',reAuthType:'4',
          isMultifactor:true,reAuthUserId:'${account}'};</script>
          <div class="reauth-tab-item" data-type="4" data-name="动态码"></div>`);
      }},
    });
    if (account === 'current' && service) {
      await auth.beginWebVpnReauth();
      assert.equal(auth.getPendingReauth().service, target);
      auth.endWebVpnReauth();
    } else await assert.rejects(auth.beginWebVpnReauth(), /不一致|未指定服务/);
    assert.throws(() => auth.getPendingReauth());
    assert.equal(calls, 2);
  }
});

test('WebVPN needs a matching school service and keeps the challenge in memory only', async () => {
  const target = 'https://webvpn.uestc.edu.cn/login?cas_login=true';
  const verify = 'https://idas.uestc.edu.cn/authserver/reAuthCheck/reAuthLoginView.do';
  for (const [location,service,valid] of [
    [verify,target,true], [verify,encodeURIComponent(target),true],
    [verify+';jsessionid=mobile.42',target,true], [verify+';unknown=1',target,false],
    [verify.replace('reAuthCheck','reauthcheck'),target,true],
    [verify.replace('https:', 'http:'),target,false], [verify.replace('/authserver/',':444/authserver/'),target,false],
    [verify,target.replaceAll('/','\\/').replace('=','\\x3d'),true],
    [verify,target.replace(':','&#58;'),true], [verify,target+'#other',false],
    [verify+'?service='+encodeURIComponent(target),'',true], [verify,'',false],
    [verify+'?service=https://example.invalid',target,false],
    [verify+'?service='+encodeURIComponent(target),'https://example.invalid',false],
    [verify,'https://example.invalid',false], ['https://example.invalid/authserver/reAuthCheck',target,false],
    ['https://idas.uestc.edu.cn/authserver/other',target,false],
  ] as const) {
    let reads=0;
    const writes: unknown[]=[];
    const auth=new UestcAuth({
      store: {loadSession:()=>({cookies:[],principal:'private-fixture'}), saveSession:(state:unknown)=>writes.push(state)} as unknown as UestcAuth['store'],
      httpConfig: {fetchImpl: async url=>{
        assert.equal(new URL(String(url)).origin,'https://idas.uestc.edu.cn');
        if (++reads===1) return new Response('',{status:302,headers:{location}});
        assert.equal(String(url),location);
        return new Response(`<script>var reAuthParams = {service:'${service}',reAuthType:'4',
          isMultifactor:true,reAuthUserId:'private-fixture'};</script>
          <div class="reauth-tab-item" data-type="4" data-name="动态码"></div>`);
      }},
    });
    if (valid) {
      await auth.beginWebVpnReauth();
      assert.equal(auth.getPendingReauth().service,target);
      auth.persist();
      assert.equal(writes.length,1);
      assert.doesNotMatch(JSON.stringify(writes),/pendingReauth|reAuthUserId/);
      auth.endWebVpnReauth();
    } else {
      await assert.rejects(auth.beginWebVpnReauth());
      assert.equal(writes.length,0);
    }
    assert.throws(()=>auth.getPendingReauth());
    assert.equal(auth.getPrincipal(),'private-fixture');
  }
});

test('WebVPN verification is bound to the original window, account and route and confirms readiness', async () => {
  for (const outcome of ['success','cancel','expired','account','route','not-ready']) {
    let clock=1,ready=false,ended=0,verified=0,principal='fixture',selected='webvpn';
    const login=dashboardLogin({
      academicAccess:{info:()=>({selected})},
      auth:{
        getPrincipal:()=>principal,
        beginWebVpnReauth:async()=>{},
        endWebVpnReauth:()=>ended++,
        getPendingReauth:()=>({availableMethods:[{kind:'dynamic_code',id:4,name:'动态码',private:'internal'}]}),
        mfaVerify:async()=>verified++,
        http:{get:async()=>({status:outcome==='not-ready'?302:200,body:'[]',
          headers:new Headers(),url:'https://webvpn.uestc.edu.cn/user/portal_groups'})},
        getState:()=>({}), markSubsystemReady:()=>{ready=true;},persist:()=>{},
      }
    } as unknown as UiServerDeps,()=>clock);
    const result=await login.request(false,undefined,'webvpn',undefined,'app');
    assert.ok('id' in result && result.id && result.status==='challenge');
    assert.doesNotMatch(JSON.stringify(result),/internal/);
    const input=()=>Buffer.from(JSON.stringify({methodId:4,code:'123456'}));
    const submit=()=>login.request(false,result.id,'verify',input(),'app');
    await assert.rejects(login.request(false,result.id,'verify',input(),'other'));
    if (outcome==='cancel') await login.request(false,result.id,'cancel-vpn',undefined,'app');
    if (outcome==='account') principal='changed';
    if (outcome==='route') selected='direct';
    if (outcome==='expired') clock+=300001;
    if (outcome==='success') assert.equal((await submit()).status,'authenticated');
    else await assert.rejects(submit());
    assert.equal(verified,Number(outcome==='success'||outcome==='not-ready'));
    assert.equal(ready,outcome==='success');
    assert.equal(ended,1);
    await assert.rejects(submit());
  }
});

test('the service page must explicitly identify the account, active method and MFA requirement', () => {
  const page=new URL('https://idas.uestc.edu.cn/authserver/reAuthCheck/reAuthLoginView.do?isMultifactor=true');
  const html=`<script>const reAuthParams = {reAuthUserId:'example'} ;</script>
    <div class="reauth-tab-item reauth-tab-active" data-type="3" data-name="短信验证码"></div>`;
  const pending=parseReauthPage(html,undefined,page);
  assert.equal(pending.reAuthType,'3');
  assert.equal(pending.isMultifactor,'true');
  assert.throws(()=>parseReauthPage(html,undefined,new URL(page.origin)),/验证要求/);
  assert.throws(()=>parseReauthPage(html.replace('reauth-tab-active',''),undefined,page),/验证方式/);
  assert.throws(()=>parseReauthPage(html.replace('example',''),undefined,page),/验证页|当前账号/);
  assert.throws(()=>parseReauthPage(html));
});

test('only explicit WeChat approval is offered without a service code form', async () => {
  const page = new URL('https://idas.uestc.edu.cn/authserver/reAuthCheck/reAuthLoginView.do');
  const html = `<script>var reAuthParams = {reAuthUserId:'example',reAuthType:'3',service:'fixture'};</script>
    <div class="reauth-tab-item" data-type="3" data-name="短信验证码"></div>
    <div class="reauth-tab-more-item" id="8" data-name="微信扫码"></div>`;
  const ctx = parseReauthPage(html,undefined,page);
  assert.deepEqual(ctx.availableMethods.map(m=>m.kind),['wechat']);
  assert.equal(ctx.isMultifactor,undefined);
  assert.throws(()=>parseReauthPage(html));
  const http = {} as UestcAuth['http'];
  await assert.rejects(changeReauthType(http,ctx,3), /验证表单/);
  await assert.rejects(sendReauthDynamicCode(http,ctx,3), /验证表单/);
  await assert.rejects(submitReauthVerification(http,ctx,{methodId:3,trustDevice:false}), /验证表单/);
});

test('a WeChat service return is specific to WebVPN and requires an independent readiness check', async () => {
  const idas='https://idas.uestc.edu.cn/authserver';
  const vpn='https://webvpn.uestc.edu.cn';
  const service=vpn+'/login?cas_login=true';
  const callback=idas+'/callback?client_name=WeiXinClient';
  const open='https://open.weixin.qq.com/connect/qrconnect?appid=fixture&state=test&redirect_uri='+encodeURIComponent(callback);
  for (const [landing,status,ready,success] of [
    [vpn+'/',200,true,true], [vpn+'/',200,false,false], [vpn+'/login',200,true,false],
    [vpn+'/',202,true,false], ['https://other.invalid/',200,true,false],
    ['https://webvpn.uestc.edu.cn.invalid/',200,true,false],
  ] as const) {
    let checks=0;
    const auth=new UestcAuth({
      store: {loadSession:()=>({cookies:[],principal:'fixture'}),saveSession:()=>{}} as unknown as UestcAuth['store'],
      httpConfig:{fetchImpl:async()=>{throw Error('unexpected network');}},
    });
    const response=(url:string,body:string,status=200,headers=new Headers())=>({url,body,status,headers});
    Object.assign(auth.cookies,{hasCookie:()=>true});
    Object.assign(auth.http,{get:async (url:string)=>{
      if(url.startsWith(idas+'/login?'))return response(url,'',302,new Headers({location:idas+'/reAuthCheck'}));
      if(url===idas+'/reAuthCheck')return response(url,`<script>var reAuthParams =
        {reAuthUserId:'fixture',reAuthType:'8',service:'${service}'};</script>
        <div class="reauth-tab-item" data-type="8" data-name="微信扫码"></div>`);
      if(url.startsWith(idas+'/combinedLogin.do?'))return response(open,'');
      if(url.startsWith('https://open.weixin.qq.com/'))return response(url,'<uuid>test_uuid</uuid>');
      if(url.startsWith('https://lp.open.weixin.qq.com/'))return response(url,'window.wx_errcode=405;window.wx_code="TEST_CODE";');
      if(url.startsWith(callback))return response(landing,'',status);
      if(url===vpn+'/user/portal_groups'){checks++;return response(url,'[]',ready?200:302);}
      throw Error('unexpected endpoint');
    }});
    const login=dashboardLogin({auth,academicAccess:{info:()=>({selected:'webvpn'})}} as unknown as UiServerDeps);
    const start=await login.request(false,undefined,'webvpn',undefined,'window');
    assert.ok('id' in start && start.id && start.status==='challenge');
    const scan=await login.request(false,start.id,'wechat',Buffer.from('{"methodId":8}'),'window');
    assert.equal(scan.status,'scan');
    const finish=login.request(false,start.id,'poll',undefined,'window');
    if(success) assert.equal((await finish).status,'authenticated');
    else await assert.rejects(finish,(err:unknown)=>err instanceof AppError &&
      ['unauthenticated','security','login','service'].includes(err.kind));
    if(login.verifyingVpn())await login.request(false,start.id,'cancel-vpn',undefined,'window');
    assert.equal(checks,Number(landing===vpn+'/'&&status===200));
    assert.equal(auth.getPrincipal(),'fixture');
    assert.equal(!!auth.getState().readySubsystems?.webvpn,success);
  }
});
