'use strict';
// No real keyring, account files, launcher, remote provider or sockets.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const {EventEmitter}=require('node:events');
const https=require('node:https');
const {randomBytes}=require('node:crypto');
const {saved}=require('./upload017.fixture');
const {sha256}=require('./client');
const {createSubmission}=require('./submission');
const {origin,credentialKey,savedAccount,verifyLogin,guidedInput}=require('./account015');
const owner=(username,login='/login')=>({username,login,token:randomBytes(14).toString('hex')+'~*+%=&/'});
const reply=(text='Login successful.',headers={},code=200)=>({code,text,
  headers:{'set-cookie':['session=fixture; Secure; HttpOnly; Path=/'],...headers}});
const buildId='0123456789abcdef';
const fixtureName='fixture018';
function host(t,wire=false){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'kattnip-account-'));
  t.mock.method(os,'homedir',()=>root);
  t.after(()=>fs.rmSync(root,{force:true,recursive:true}));
  const text='int main(){}',doc={version:9,languageId:'cpp',getText:()=>text};
  const state={problem:{slug:'hello',source:'kattis',url:origin+'/problems/hello',version:null},
    revision:{id:'test',code:text,sha256:sha256(text)},generation:5,selection:4};
  const view={client:{call:async()=>state},state,bound:doc,current:true};
  const stored=new Map(),events=new EventEmitter(),prompts=[],dialogs=[],requests=[],picker=[];
  const context={...saved(view),secrets:{
    get:async key=>stored.get(key),delete:async key=>{stored.delete(key);events.emit('change',{key});},
    store:async(key,item)=>{stored.set(key,item);events.emit('change',{key});},
    onDidChange:fn=>{events.on('change',fn);return {dispose:()=>events.off('change',fn)};}
  }};
  const h={root,context,stored,prompts,dialogs,requests,picker,allow:true,pick:0,
    file:(auth,name='.kattisrc',mode=0o600)=>{
      const file=path.join(root,name);
      fs.writeFileSync(file,'[user]\nusername='+auth.username+'\ntoken='+auth.token+
        '\n[kattis]\nhostname=open.kattis.com\nloginurl='+origin+auth.login+'\n',{mode});
      return file;
    },input:[],response:user=>reply('Logged in as '+user)};
  const v=h.v={env:{},workspace:{isTrusted:true,workspaceFolders:[]},window:{
    activeTextEditor:{document:doc},showOpenDialog:async()=>h.choose?[{fsPath:h.choose,scheme:'file'}]:undefined,
    showInputBox:async prompt=>{prompts.push(prompt);return h.input.shift();},
    showQuickPick:async items=>{picker.push(items);return items[h.pick];},
    showWarningMessage:async(name,opts,action)=>{
      dialogs.push({name,opts,action});
      if(action!=='Submit once'&&h.allow)return action;
    }}};
  const request=req=>{
    assert.ok(req.route.startsWith('/login'));
    const data=new URLSearchParams(req.body.toString());
    requests.push({route:req.route,user:data.get('user')});
    return h.response(data.get('user'),req);
  };
  h.fresh=()=>{
    const api=createSubmission({v,context,snapshot:()=>view,notify:()=>{},buildId},wire?{}:{request});
    t.after(()=>api.dispose());
    return api;
  };
  h.api=h.fresh();
  h.saved=auth=>context.secrets.store(credentialKey,JSON.stringify(auth));
  h.login=(...input)=>{h.input.push(...input);return h.api.connectAccount('guided');};
  return h;
}

test('018 first connection offers owner consent and sends one approved file only',async t=>{
  const h=host(t),a=owner(fixtureName,'/login/email/');
  const file=h.file(a);
  h.allow=false;
  await h.api.connectAccount();
  assert.equal(h.requests.length,0);
  assert.equal(h.api.loginDiagnostic().outcome,'cancelled');
  h.allow=true;
  await h.api.connectAccount();
  assert.equal(h.prompts.length,0);
  assert.ok(h.dialogs[0].opts.detail.includes(a.username));
  assert.deepEqual(h.requests,[{route:a.login,user:a.username}]);
  assert.equal(h.api.accountStatus().username,a.username);
  assert.equal(h.api.accountScope().verified,true);
  const trace=h.api.loginDiagnostic();
  assert.deepEqual(trace,{buildId,inputKind:'home',route:'email',stage:'subject',outcome:'verified',
    duration:'under-1s',status:200,restricted:false,usableSession:true,subjectMatch:true,uploads:0});
  trace.status=500;
  assert.equal(h.api.loginDiagnostic().status,200);
  const visible=JSON.stringify([h.prompts,h.dialogs,h.api.accountStatus(),h.api.loginDiagnostic()]);
  for(const value of [file,a.token,'session=fixture'])assert.equal(visible.includes(value),false);
  assert.equal(h.stored.size,0);
  const invalidated=new Promise(resolve=>{
    const check=()=>h.api.accountStatus().state==='stale'?resolve():setTimeout(check,10).unref();
    check();
  });
  fs.chmodSync(file,0o644);
  await Promise.race([invalidated,new Promise((_,reject)=>setTimeout(()=>reject(Error('watcher failed')),1200).unref())]);
  assert.equal(h.api.accountScope().label,undefined);
  await assert.rejects(h.api.submit(),/Verify/);
});

test('018 absent, unreadable, unsafe and malformed files do not dispatch, guided fallback stays masked',async t=>{
  const h=host(t),a=owner(fixtureName);
  await assert.rejects(h.api.connectAccount(),/No home configuration/);
  assert.equal(h.api.loginDiagnostic().outcome,'missing');
  for(const mode of [0o664,0o000]){
    const file=h.file(a,'unsafe-'+mode,mode);
    fs.chmodSync(file,mode);h.choose=file;
    await assert.rejects(h.api.connectAccount('choose'),/private/);
  }
  h.choose=h.file(a,'selected');
  fs.writeFileSync(h.choose,'[user]\ntoken=invalid');
  await assert.rejects(h.api.connectAccount('choose'),/private/);
  assert.equal(h.requests.length,0);
  await h.login(a.username,a.token);
  assert.equal(h.prompts[1].password,true);
  assert.equal(h.prompts[1].value,undefined);
  assert.deepEqual(h.requests,[{route:a.login,user:a.username}]);
  assert.equal(h.api.loginDiagnostic().inputKind,'manual');
});

test('018 every configured path survives manual renew, vault validation, fresh host and refresh',async t=>{
  const h=host(t);
  for(const route of ['/login','/login/','/login/email','/login/email/']){
    const file=owner(fixtureName,route),a=owner(fixtureName,route);
    h.choose=h.file(file,'alternate-'+h.requests.length);
    await h.api.connectAccount('choose');
    await h.login(a.username,a.token);
    assert.deepEqual(await savedAccount(h.context.secrets),a);
    h.api.dispose();
    h.api=h.fresh();
    await h.api.connectAccount('refresh');
    await h.api.connectAccount('existing');
    await h.api.submit();
    assert.deepEqual(h.requests.slice(-5).map(x=>x.route),Array(5).fill(route));
    assert.equal(h.dialogs.at(-1).action,'Submit once');
    await h.api.unlink();
  }
  const old=owner('other','/login/email/');
  const values=[fixtureName,'replacement'];
  const manual=await guidedInput({window:{showInputBox:async()=>values.shift()}},old,()=>true);
  assert.equal(manual.auth.login,'/login');
  assert.notEqual(manual.auth.token,old.token);
  await h.saved({...old,login:'/login/../submit'});
  await assert.rejects(savedAccount(h.context.secrets),/SecretStorage/);
});

test('018 home A, saved B and selected C never silently change across restart, Connect, Refresh or Review',async t=>{
  const h=host(t),a=owner('alpha','/login/'),b=owner('bravo','/login/email'),c=owner('charlie','/login/email/');
  h.file(a);await h.saved(b);
  h.pick=undefined;
  await h.api.connectAccount();
  assert.equal(h.requests.length,0);
  h.pick=1;
  await h.api.connectAccount();
  await h.api.connectAccount('refresh');
  await h.api.submit();
  assert.deepEqual(h.requests.map(r=>r.user),Array(3).fill(b.username));
  h.choose=h.file(c,'alternate');
  await h.api.connectAccount('choose');
  await h.api.connectAccount('refresh');
  await h.api.connectAccount('existing');
  await h.api.submit();
  assert.deepEqual(h.requests.slice(-4).map(r=>r.user),Array(4).fill(c.username));
  assert.equal(h.picker.length,2);
  h.api.dispose();h.api=h.fresh();
  await assert.rejects(h.api.submit(),/Verify/);
  h.pick=0;
  await h.api.connectAccount('refresh');
  assert.equal(h.picker.length,3);
  assert.equal(h.requests.at(-1).user,a.username);
  assert.equal(h.dialogs.at(-1).opts.detail.includes('Home configuration'),true);
  await h.api.unlink();
  assert.deepEqual(await savedAccount(h.context.secrets),b);
});

test('018 failed or cancelled switches hide identity, retain previous private token',async t=>{
  const h=host(t),a=owner(fixtureName),b=owner('bravo','/login/email');
  await h.saved(a);await h.api.connectAccount();
  h.response=()=>reply('Logged in as wrong');
  await assert.rejects(h.login(b.username,b.token),/different account/);
  assert.deepEqual(await savedAccount(h.context.secrets),a);
  assert.equal(h.api.accountStatus().username,undefined);
  assert.equal(h.api.loginDiagnostic().subjectMatch,false);
  h.choose=h.file(b,'other');
  await assert.rejects(h.api.connectAccount('choose'),/different account/);
  assert.equal(h.api.accountStatus().username,undefined);
  let release,ready;
  const pending=new Promise(resolve=>{ready=resolve;});
  h.response=(_,req)=>new Promise(resolve=>{release=resolve;ready(req.signal);});
  const work=h.api.connectAccount('choose');
  const signal=await pending;
  const count=h.requests.length;
  await h.api.connectAccount();
  assert.equal(h.requests.length,count);
  h.api.cancel();
  assert.equal(signal.aborted,true);
  release(reply('Logged in as '+b.username));await work;
  assert.equal(h.api.accountStatus().username,undefined);
  assert.equal(h.api.loginDiagnostic().outcome,'cancelled');
});

test('018 actual independent hosts observe replacement, unlink and trust loss during a delayed reply',async t=>{
  const h=host(t),a=owner(fixtureName),b=owner('other');
  await h.saved(a);
  const second=h.fresh();
  await h.api.connectAccount();
  await second.connectAccount();
  await h.login(b.username,b.token);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(second.accountScope().label,undefined);
  assert.equal(h.api.accountScope().label,b.username);
  await second.connectAccount();
  await h.api.unlink();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(second.accountScope().label,undefined);
  h.response=()=>{h.v.workspace.isTrusted=false;return reply();};
  await h.login(a.username,a.token);
  h.v.workspace.isTrusted=true;
  assert.equal(h.api.accountScope().label,undefined);
  assert.equal(h.stored.size,0);
});

test('018 fixed-destination session scope, default path, deletion, duplicate and expiry precedence',async()=>{
  const run=(cookies,login='/login')=>verifyLogin(async()=>reply(undefined,{'set-cookie':cookies}),
    owner(fixtureName,login),new AbortController().signal,()=>true);
  for(const login of ['/login/email/','/login/email','/login/']){
    await assert.rejects(run(['session=first'],login),e=>e.outcome==='cookies');
    assert.equal((await run(['session=current; Path=/submit; Domain=.KATTIS.COM; Secure'],login)).cookie,'session=current');
  }
  for(const cookies of [
    ['session=outside; Domain=kattis.com.other'],['session=outside; Domain=com'],['session=outside; Path=/sub'],
    ['session=outside; Path=/submit/'],['session=expired; Max-Age=0; Expires=Wed, 01 Jan 2098 00:00:00 GMT'],
    ['session=old; Expires=Wed, 01 Jan 2020 00:00:00 GMT'],['session=first','session=; Max-Age=0'],
    ['analytics=first','theme=night','__cf_bm=challenge'],['__Host-session=first; Secure; Domain=open.kattis.com; Path=/']
  ])await assert.rejects(run(cookies),e=>e.outcome==='cookies');
  await assert.rejects(run(['session=one; Path=/','session=two; Path=/submit']),e=>e.outcome==='ambiguous');
  const allowed=await run(['session=old','session=current; Max-Age=60; Expires=Wed, 01 Jan 2020 00:00:00 GMT',
    'theme=fixture; Max-Age=1','session=wrong; Path=/login']);
  assert.equal(allowed.cookie,'session=current');
  assert.ok(allowed.until>Date.now()+50000&&allowed.until<=Date.now()+60000);
});

test('018 production request boundary classifies transport, HTTP, content, subject and session without leaks',async t=>{
  t.mock.timers.enable({apis:['Date','setTimeout'],now:Date.UTC(2026,9,20)});
  const h=host(t,true),a=owner(fixtureName+'+X@test.invalid','/login/email/');
  h.file(a);
  const privateMarker=randomBytes(18).toString('hex');
  const calls=[];
  let result;
  t.mock.method(https,'request',(options,callback)=>{
    const req=new EventEmitter();
    calls.push(options.path);
    assert.equal(options.hostname,'open.kattis.com');assert.equal(options.port,443);
    assert.equal(options.method,'POST');assert.equal(options.path,a.login);
    assert.equal(options.rejectUnauthorized,true);assert.equal(options.agent,false);
    assert.equal(options.headers.Cookie,undefined);
    assert.match(options.headers['User-Agent'],/^Kattnip-VSCode\/\d+\.\d+\.\d+ \(contact: https:\/\/github.com\/Denoax\)$/);
    req.destroy=e=>{req.emit('error',e);req.emit('close');};
    req.end=body=>{
      assert.equal(options.headers['Content-Type'],'application/x-www-form-urlencoded');
      assert.equal(options.headers['Content-Length'],body.length);
      assert.equal(body.toString(),'user='+fixtureName+'%2BX%40test.invalid&script=true&token='+
        a.token.split('~')[0]+'~%2A%2B%25%3D%26%2F');
      if(result==='timeout'){t.mock.timers.tick(15001);return;}
      if(typeof result==='string'){req.destroy(Object.assign(Error(privateMarker),{code:result}));return;}
      const res=new EventEmitter();
      res.statusCode=result.code;res.headers=result.headers;
      res.destroy=error=>res.emit('error',error);
      callback(res);
      res.emit('data',Buffer.from(result.text));
      res.emit('end');req.emit('close');
    };
    return req;
  });
  const outcomes=[
    ['ENOTFOUND','dns','connect'],['ECONNRESET','network','connect'],
    ['ERR_TLS_CERT_ALTNAME_INVALID','tls','connect'],['CERT_NOT_YET_VALID','clock','connect'],
    ['timeout','timeout','connect'],[reply('x'.repeat(1048577)),'oversized','response'],
    [reply('',{location:'https://example.invalid/'+privateMarker},302),'redirect','http'],
    [reply(privateMarker,{},400),'http','http'],[reply('',{},401),'rejected','response'],
    [reply('',{},403),'denied','http'],[reply('',{},404),'route','route'],
    [reply('',{},503),'service','http'],
    [reply(undefined,{date:new Date(Date.now()-3600000).toUTCString()}),'clock','connect'],
    [reply(undefined,{'x-robots-tag':'noindex'}),'restricted','response'],
    [reply('<META NAME="robots" content="none">'),'restricted','response'],
    [reply('<html>'+privateMarker+'</html>'),'challenge','response'],
    [reply(undefined,{'cf-mitigated':'challenge'}),'challenge','response'],
    [reply('Token expired'),'expired','response'],[reply('Invalid token'),'rejected','response'],
    [reply('success'),'unexpected','response'],[reply(''),'blank','response'],
    [reply(undefined,{'content-type':'application/json'}),'unexpected','response'],
    [reply('Logged in as '+a.username.toLowerCase()),'mismatch','subject'],
    [reply(undefined,{'set-cookie':[]}),'cookies','session'],
    [reply(undefined,{'set-cookie':['session=one; Path=/','session=two; Path=/submit']}),'ambiguous','session'],
    [reply(undefined,{'set-cookie':['session='+privateMarker+'; Path=/; Domain=.kattis.com']}),'session','session'],
    [reply('Logged in as '+a.username),'verified','subject'],
    [reply('',{'retry-after':'45'},429),'rate','http']
  ];
  const messages=new Set();
  let attempted=0;
  for(const [fixture,outcome,stage] of outcomes){
    result=fixture;
    t.mock.timers.tick(650);
    if(['verified','session'].includes(outcome))await h.api.connectAccount();
    else await assert.rejects(h.api.connectAccount(),error=>error.message===h.api.accountStatus().detail,outcome);
    const diagnostic=h.api.loginDiagnostic();
    assert.equal(calls.length,++attempted);
    assert.equal(diagnostic.outcome,outcome);
    assert.equal(diagnostic.stage,stage);
    assert.equal(diagnostic.status,fixture.code??null);
    assert.equal(diagnostic.uploads,0);
    assert.equal(diagnostic.restricted,['denied','restricted','challenge','rate'].includes(outcome));
    if(['network','redirect','challenge','cookies','session','restricted'].includes(outcome))
      messages.add(h.api.accountStatus().detail);
    const trace=JSON.stringify([diagnostic,h.api.diagnostic()]);
    for(const marker of [a.username,a.token,h.root,privateMarker,'fixture','Cookie','/login','/submit'])
      assert.equal(trace.includes(marker),false);
    const visible=JSON.stringify(h.api.accountStatus());
    for(const marker of [a.token,privateMarker,'session='])assert.equal(visible.includes(marker),false);
    if(outcome==='session'){
      assert.equal(h.api.accountStatus().verified,false);
      assert.equal(h.api.accountStatus().credentialsAccepted,true);
      assert.equal(h.api.accountStatus().username,undefined);
      assert.equal(h.api.accountScope().label,a.username);
      assert.equal(h.api.loginDiagnostic().subjectMatch,null);
    }
  }
  assert.equal(messages.size,6);
  const fresh=h.fresh();
  await assert.rejects(fresh.connectAccount(),/rate limit/);
  assert.equal(fresh.loginDiagnostic().outcome,'rate');
  assert.equal(calls.length,attempted);
  assert.equal(calls.some(route=>route==='/submit'),false);
});

test('018 revoked approval during a keyring write restores the previous validated record',async t=>{
  const h=host(t),a=owner(fixtureName,'/login/email/'),b=owner('bravo');
  await h.saved(a);await h.api.connectAccount();
  const original=h.context.secrets.store;
  let cancel=true;
  h.context.secrets.store=async(...args)=>{
    await original(...args);
    if(cancel){cancel=false;h.api.cancel();}
  };
  await h.login(b.username,b.token);
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(await savedAccount(h.context.secrets),a);
  assert.equal(h.api.accountStatus().username,a.username);
  assert.equal(h.api.loginDiagnostic().outcome,'cancelled');
  assert.equal(h.api.loginDiagnostic().uploads,0);
});

test('018 Connect asks username then masked token even with different saved and home accounts',async t=>{
  const h=host(t),a=owner('alpha','/login/email/'),b=owner('bravo','/login');
  h.file(a);await h.saved(b);
  await h.login(undefined);
  await h.login('alpha',undefined);
  await assert.rejects(h.login('bravo',''),/token/);
  assert.equal(h.requests.length,0);
  assert.deepEqual(await savedAccount(h.context.secrets),b);
  await h.login(a.username,a.token);
  assert.equal(h.picker.length,0);
  assert.equal(h.prompts.at(-2).value,'');
  assert.equal(h.prompts.at(-1).password,true);
  assert.equal(h.prompts.at(-1).value,undefined);
  assert.ok(h.prompts.at(-1).validateInput(''));
  assert.deepEqual(h.requests,[{route:'/login/email/',user:'alpha'}]);
  assert.deepEqual(await savedAccount(h.context.secrets),a);
  assert.equal(h.api.loginDiagnostic().uploads,0);
});
test('018 HTTP 200 from home or vault accepts scoped application cookies without guessing their name',async t=>{
  const h=host(t),a=owner('alpha');
  h.file(a);await h.saved(a);
  const labels=['home','vault'];
  for(const i of [0,1]){
    h.pick=i;
    h.response=user=>reply('Logged in as '+user,{'set-cookie':['theme=dark; Path=/','app.v2+auth="opaque==" ; HttpOnly; Path=/; Secure']});
    await h.api.connectAccount();
    assert.equal(h.api.loginDiagnostic().inputKind,labels[i]);
    assert.equal(h.api.loginDiagnostic().usableSession,true);
    assert.equal(h.api.loginDiagnostic().uploads,0);
    h.api.dispose();h.api=h.fresh();
  }
  const check=lines=>verifyLogin(async()=>reply('Login successful.',{'set-cookie':lines}),a,new AbortController().signal,()=>true);
  const result=await check(['locale=en','__Host-application+v3="abc=="; Path=/; HttpOnly; Secure']);
  assert.equal(result.verified,false);assert.equal(result.cookie,'__Host-application+v3="abc=="');
  for(const bad of ['unknown="','client=""; Path=/','bad name=abc','app=token,foo','app=quoted"','app="x"; Path=/other',
    'app=old; Max-Age=0','__Host-app=bad; Secure; Domain=kattis.com; Path=/','__cf_bm=x','prefs=night','_ga=visitor','display_theme=dark','site-language=en'])
    await assert.rejects(check([bad]),e=>e.outcome==='cookies');
});

test('019 A01 A02 S04 controlled authorization, identity, cookie rejection, cancellation and expiry',async t=>{
  t.mock.timers.enable({apis:['Date','setTimeout'],now:Date.UTC(2026,10,1)});
  const {accountConnection}=require('./pairing');
  const h=host(t),a=owner('synthetic_private_name');
  h.file(a);
  const check=(stage,result,reason='none')=>{
    const status=h.api.accountStatus(),report=h.api.previewLogin();
    const details=accountConnection(status,{}, {state:'paired'},true,report);
    assert.equal(report.stage,stage);assert.equal(report.result,result);assert.equal(report.reason,reason);
    assert.equal(details.local,'Chromium paired');
    assert.deepEqual(Object.keys(report),['stage','result','reason','duration','response','authorization']);
    const serialized=JSON.stringify([report,details]);
    for(const hidden of [a.username,a.token,'fixture','session=',h.root,'/login','secretValue','HTTP','; Path','Main.cpp'])
      assert.ok(!serialized.includes(hidden));
    return details;
  };
  const start=check('idle','idle');
  assert.equal(start.authorization,'No session');assert.equal(start.identity,'Unverified');
  assert.match(start.next,/Connect Kattis/);
  h.allow=false;await h.api.connectAccount();assert.equal(h.requests.length,0);
  check('route','cancelled');h.allow=true;
  for(const [fields,reason] of [
    [[], 'no-cookie'],[['x=secretValue; Path=/login'],'scope'],
    [['x=secretValue; Domain=other.invalid'],'domain'],[['x=secretValue; Max-Age=0'],'removed'],
    [['csrf=secretValue'],'ancillary'],[['__Host-example=secretValue; Path=/'],'prefix'],
    [['not a pair'],'invalid-pair']]){
    h.response=()=>reply(undefined,{'set-cookie':fields});
    await assert.rejects(h.api.connectAccount());
    assert.equal(check('session','cookies',reason).authorization,'No session');
    assert.equal(h.api.previewLogin().response,'2xx');
  }
  h.response=()=>reply('Logged in as secretValue');
  await assert.rejects(h.api.connectAccount());
  assert.equal(check('subject','mismatch').identity,'Name mismatch');
  h.response=()=>reply();
  await h.api.connectAccount();
  const unnamed=check('session','session');
  assert.equal(unnamed.identity,'Unverified');assert.equal(unnamed.authorization,'Session confirmed');
  h.response=()=>reply('Logged in as '+a.username);
  await h.api.connectAccount();
  const named=check('subject','verified');
  assert.equal(named.identity,'Name matched');assert.equal(named.profile,'unavailable');
  assert.match(named.next,/Import/);
  const fresh=accountConnection(h.api.accountStatus(),{profile:{stale:false}},{state:'paired'},true,h.api.previewLogin());
  assert.equal(fresh.profile,'local copy');
  const old=accountConnection(h.api.accountStatus(),{profile:{stale:true}},{state:'paired'},true,h.api.previewLogin());
  assert.match(old.next,/Refresh the local copy/);
  t.mock.timers.tick(31*60*1000);
  assert.equal(h.api.previewLogin().authorization,'expired');
  const expired=check('subject','verified');
  assert.equal(expired.authorization,'Refresh required');assert.equal(expired.identity,'Unverified');
  assert.match(expired.next,/Refresh/);
  assert.ok(h.requests.every(x=>x.route==='/login'));
});

test('019 S04 forged response and arbitrary reason text cannot become an export',()=>{
  const {accountReport}=require('./account015');
  const secret='secretValue';
  const data=accountReport({stage:secret,outcome:secret,duration:secret,status:secret,username:secret},secret);
  assert.ok(!JSON.stringify(data).includes(secret));
  assert.equal(data.result,'unknown');assert.equal(data.response,'none');
});
