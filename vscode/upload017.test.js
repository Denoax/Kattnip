'use strict';
// Synthetic accounts and files. Intercept Node HTTPS before any host interaction.
// No session data, paths, response text or source appears in the diagnostic.
const {test}=require('node:test');
const {EventEmitter}=require('node:events');
const {randomBytes}=require('node:crypto');
const {setImmediate:tick}=require('node:timers/promises');
const fs=require('node:fs');
const assert=require('node:assert/strict');
const {saved}=require('./upload017.fixture');
const {createSubmission}=require('./submission');
const {sha256}=require('./client');
const {origin,accountKey}=require('./account015');
const {journal}=require('./upload017');
const code='// café 🪐\r\nint main(){return 0;}\r\n';
const use=(text,status=200,headers={})=>({text,status,headers});
const accepted=(named=true)=>use(named?'Logged in as example':'Login successful.',200,{'set-cookie':['session=fixture; Path=/; Secure; HttpOnly']});
const received=()=>use('Submission received.<br />Submission ID: 63172.');
let now=Date.UTC(2026,1,1);
function setup(t) {
  now+=1000*60*60*48;
  t.mock.timers.enable({apis:['Date','setTimeout'],now});
  const auth={username:'example',token:randomBytes(20).toString('hex'),login:'/login'};
  const doc={languageId:'cpp',getText:()=>code,version:12};
  const state={problem:{slug:'hello',url:origin+'/problems/hello',source:'kattis',version:null},selection:1,
    generation:7,revision:{id:'first',code,sha256:sha256(code)}};
  const view={client:{call:async name=>{assert.equal(name,'get_state');return state;}},bound:doc,current:true,state};
  const context=saved(view,'¡Hola, año!.cpp'),vault=new Map(),opened=[],dialogs=[],routes=[],posts=[];
  context.secrets={get:async k=>vault.get(k),store:async(k,x)=>vault.set(k,x),delete:async k=>vault.delete(k)};
  const h={doc,state,view,context,auth,opened,dialogs,posts,routes,login:accepted,receive:received,
    guard:()=>true,launch:true,step:ms=>t.mock.timers.tick(ms)};
  const v=h.v={Uri:{parse:x=>x},workspace:{isTrusted:true,workspaceFolders:[]},env:{
    openExternal:async url=>{opened.push(url);return h.launch;}},
    window:{activeTextEditor:{document:doc},showInformationMessage:async()=>{},
      showWarningMessage:async(title,options,action)=>{
        dialogs.push([title,options,action]);
        if(action==='Submit once')return await h.guard(options.detail)?action:undefined;
        return action;
      }}};
  t.mock.method(require('node:https'),'request',(options,onResponse)=>{
    const req=new EventEmitter();
    req.end=body=>{
      routes.push(options.path);
      const upload=options.path==='/submit';
      if(upload)posts.push({options,body});
      assert.equal(options.hostname,'open.kattis.com');
      assert.equal(options.method,'POST');
      assert.ok(['/login','/submit'].includes(options.path));
      h.step(610);
      Promise.resolve(upload?h.receive():h.login()).then(reply=>{
        if(!reply){req.emit('error',Error('synthetic lost response'));return;}
        const res=Object.assign(new EventEmitter(),{statusCode:reply.status,headers:reply.headers});
        onResponse(res);res.emit('data',Buffer.from(reply.text));res.emit('end');
      }).finally(()=>req.emit('close'));
    };
    return req;
  });
  h.fresh=(factory=createSubmission)=>{const api=factory({v,context,snapshot:()=>view,notify:()=>{}},{account:async()=>auth});
    t.after(()=>api.dispose());return api;};
  h.api=h.fresh();
  h.audit=(scenario,api=h.api)=>{
    const diagnostic=api.diagnostic();
    const record={scenario,diagnostic,logins:routes.filter(r=>r==='/login').length,submits:posts.length};
    assert.doesNotMatch(JSON.stringify(record),/example|session=|main\(|\.cpp|https|\//);
    console.log(JSON.stringify(record));
  };
  return h;
}
for(const named of [false,true])test('017 production HTTPS · '+(named?'verified name':'unnamed session')+' · renewed, exact saved bytes, persisted and reopened',async t=>{
  const h=setup(t);h.login=()=>accepted(named);
  if(named){
    const uri=h.context.globalStorageUri;
    uri.scheme='vscode-userdata';
    uri.fsPath+='/globalStorage/local-practice.kattis-engine';
  }
  await h.api.openSubmit();assert.equal(h.routes.length,0);
  await assert.rejects(h.api.submit(),/Verify your/);
  await h.api.connectAccount();
  assert.equal(h.api.accountScope().label,'example');assert.equal(h.api.accountStatus().verified,named);
  if(!named){
    await assert.rejects(h.api.submit(),/No solution sent/);
    assert.equal(h.api.status(),null);
    assert.equal(h.posts.length,0);return;
  }
  h.step(61*60*1000);
  assert.equal(h.api.accountStatus().verified,false);
  h.launch=false;
  h.guard=detail=>{
    assert.match(detail,named?/Account name verified/:/account name unverified/);
    assert.equal(h.posts.length,0);assert.deepEqual(h.routes,['/login','/login']);
    for(const part of ['¡Hola, año!.cpp','hello.cpp',sha256(code),String(Buffer.byteLength(code)),'C++','example',origin+'/submit','contest'])assert.ok(detail.includes(part));
    return true;
  };
  if(!named)h.state.revision=null;
  await h.api.submit();
  assert.equal(h.api.status().status,'Received');
  assert.equal(h.api.status().manualOnly,true);
  assert.equal(h.api.accountStatus().verified,named);
  assert.equal(h.api.accountStatus().username,named?'example':undefined);
  const {options,body}=h.posts[0];
  assert.equal(options.headers.Cookie,'session=fixture');
  const boundary=options.headers['Content-Type'].split('boundary=')[1];
  const start=Buffer.from('filename="hello.cpp"\r\nContent-Type: application/octet-stream\r\n\r\n');
  const offset=body.indexOf(start);assert.ok(offset>0);
  assert.deepEqual(body.subarray(offset+start.length),Buffer.concat([Buffer.from(code),Buffer.from('\r\n--'+boundary+'--\r\n')]));
  for(const [k,v] of Object.entries({problem:'hello',language:'C++',submit:'true',script:'true',submit_ctr:'2'}))
    assert.ok(body.includes('name="'+k+'"\r\n\r\n'+v+'\r\n'));
  assert.ok(!body.includes(h.auth.token)&&!body.includes(h.doc.fileName));
  h.audit(named?'named-recovery':'unnamed-recovery');
  h.api.dispose();h.launch=true;const second=h.fresh();await second.connectAccount();
  assert.equal(second.status().id,'63172');
  await second.openReceipt();
  assert.equal(h.opened.at(-1),origin+'/submissions/63172');
  assert.equal(h.posts.length,1);assert.equal(second.accepted(),undefined);
});
test('017 rejected login shapes cannot dispatch',async t=>{
  const h=setup(t);
  for(const bad of [use('Login successful.'),use('Logged in as example',302,accepted().headers),
      use('Success',200,accepted().headers),use('Welcome',200,accepted().headers),
      use('Logged in as other',200,accepted().headers),use('Login successful.\nAccess denied',200,accepted().headers),
      use('<form>Logged in as example</form>',200,accepted().headers),use('Denied',403),
      ...['session=gone; Max-Age=0','session=other; Domain=invalid','session=bad; Path=/login'].map(cookie=>
        use('Login successful.',200,{'set-cookie':[cookie]}))]){
    h.login=()=>bad;await assert.rejects(h.api.connectAccount());
    assert.equal(h.api.accountStatus().credentialsAccepted,false);
    await assert.rejects(h.api.submit(),/Verify your/);
  }
  assert.equal(h.posts.length,0);h.audit('invalid-login');
});
test('017 review races guard scope, account, trust, attempt, file, version and shared revision',async t=>{
  for(const race of [
    h=>h.view.hidden=true,h=>h.view.eligible=false,h=>h.doc.uri={...h.doc.uri,toString:()=>'different'},
    h=>h.view.attempt.id='other',h=>h.v.workspace.isTrusted=false,h=>h.v.workspace.workspaceFolders.push({uri:{scheme:'file'}}),
    h=>h.v.window.activeTextEditor.document={...h.doc},h=>h.doc.isDirty=true,h=>h.state.selection++,h=>h.state.generation++,
    h=>h.state.problem.slug='other',h=>h.doc.version++,h=>h.state.revision.id='second',h=>h.state.revision.sha256='0'.repeat(64),
    h=>h.auth.token+='x',h=>h.doc.fileName+='x',h=>fs.writeFileSync(h.doc.fileName,'disk changed'),
    h=>h.step(31*60*1000)]){
    const h=setup(t);
    await h.api.connectAccount();
    h.guard=()=>{race(h);return true;};
    await assert.rejects(h.api.submit());assert.equal(h.posts.length,0);
    t.mock.restoreAll();t.mock.timers.reset();
  }
});
test('017 dirty file requires visible save and fresh review after formatting, over limit or invalid disk fails',async t=>{
  const h=setup(t);
  await h.api.connectAccount();
  h.doc.isDirty=true;
  h.doc.save=async()=>{h.doc.version++;h.doc.isDirty=false;h.doc.getText=()=>code+'\r\n';fs.writeFileSync(h.doc.fileName,h.doc.getText());return true;};
  await h.api.submit();
  assert.equal(h.dialogs.at(-1)[2],'Save file');assert.equal(h.posts.length,0);
  await assert.rejects(h.api.submit(),/Sync/);
  h.state.revision=null;
  h.doc.getText=()=>'x'.repeat(64001);
  await assert.rejects(h.api.submit(),/64 KB/);
  h.doc.getText=()=>code;
  for(const stale of [Buffer.from([255]),Buffer.from(code.replaceAll('\r','')),Buffer.from('\ufeff'+code)]){
    fs.writeFileSync(h.doc.fileName,stale);await assert.rejects(h.api.submit(),/UTF-8/);
  }
  assert.equal(h.posts.length,0);
});
for(const failure of ['lost','duplicate','malformed','cancel','denied','throttled']){
  test('017 no replay after '+failure,async t=>{
    const h=setup(t);
    await h.api.connectAccount();
    h.receive=()=>{
      if(failure==='cancel')h.api.cancel();
      return {lost:null,duplicate:use('Submission ID: 1\nSubmission ID: 2'),
        malformed:use('Submission ID: 1.3'),cancel:null,denied:use('Forbidden',403),
        throttled:use('Back off',429,{'retry-after':'90'})}[failure];
    };
    if(['denied','throttled'].includes(failure)){
      await h.api.submit();assert.equal(h.api.status().status,'Upload rejected');
      if(failure==='throttled'){h.audit(failure);await assert.rejects(h.api.submit(),/rate limit/);}
    }else{
      if(failure==='cancel')await h.api.submit();else await assert.rejects(h.api.submit(),/may have reached/);
      h.api.dispose();
      const second=h.fresh();await second.connectAccount();
      assert.equal(second.status().status,'Receipt unconfirmed');
      await second.submit();
      assert.equal(h.opened.at(-1),origin+'/submissions');
    }
    assert.equal(h.posts.length,1);if(failure!=='throttled')h.audit(failure);
  });
}
test('017 interrupted process and simultaneous windows share a private account marker',async t=>{
  const h=setup(t),second=h.fresh();
  await h.api.connectAccount();await second.connectAccount();
  let finish;
  h.receive=()=>new Promise(r=>{finish=r;});
  const pending=h.api.submit();await tick();
  await assert.rejects(h.api.submit(),/in progress/);
  await assert.rejects(second.submit(),/in progress/);
  const log=journal(h.context.globalStorageUri,accountKey('example'));
  assert.equal(log.inspect().active,true);assert.equal(log.inspect().latest.id,null);
  assert.equal(journal(h.context.globalStorageUri,accountKey('other')).inspect().latest,undefined);
  finish(received());await pending;
  assert.equal(log.inspect().latest.id,'63172');
  assert.equal(h.posts.length,1);h.audit('two-windows');
});
test('017 preflight 429 honors Retry-After and never queues a send',async t=>{
  const h=setup(t);await h.api.connectAccount();
  h.login=()=>use('Retry',429,{'retry-after':'60'});
  await assert.rejects(h.api.submit(),/rate limit/);
  h.audit('login-rate-limit');
  await assert.rejects(h.api.connectAccount(),/sign-in failed|rate limit/);
  assert.equal(h.routes.length,2);
  // Fresh extension host: this module has no in-memory nextAt from the first.
  const source=require.resolve('./submission'),prior=require.cache[source];
  delete require.cache[source];
  const restarted=h.fresh(require('./submission').createSubmission);
  require.cache[source]=prior;
  h.login=accepted;
  await assert.rejects(restarted.connectAccount(),/sign-in failed|rate limit/);
  assert.equal(h.routes.length,2);
  h.step(61000);assert.equal(h.posts.length,0);
  await restarted.connectAccount();
  assert.equal(h.routes.length,3);
});
test('017 process exits after a durable reservation, fresh host requires manual resolution without uploading',async t=>{
  const h=setup(t);
  const child=require('node:child_process').spawnSync(process.execPath,['-e',`
    const {journal}=require('./upload017'),{accountKey}=require('./account015');
    const log=journal({scheme:'file',fsPath:process.argv[1]},accountKey('example'));
    log.reserve(undefined,{slug:'hello',at:Date.now(),sha256:'a'.repeat(64)});
    process.exit(0);
  `,h.context.globalStorageUri.fsPath],{cwd:__dirname,env:{}});
  assert.equal(child.status,0);
  await h.api.connectAccount();
  assert.equal(h.api.status().status,'Earlier revision · Receipt unconfirmed');
  await h.api.submit();
  assert.equal(h.opened.at(-1),origin+'/submissions');assert.equal(h.posts.length,0);
  h.v.window.showWarningMessage=async(title,options,check,clear)=>clear;
  await h.api.submit();
  assert.equal(h.posts.length,0);assert.equal(h.api.status(),null);
  h.audit('process-exit');
});
test('017 only trusted extension storage accepts vscode-userdata, never a draft or unrelated profile',async t=>{
  const h=setup(t),root=h.context.globalStorageUri.fsPath;
  const uri={scheme:'vscode-userdata',fsPath:root+'/globalStorage/local-practice.kattis-engine'};
  for(const wrong of [{scheme:'vscode-remote'},{authority:'other'},{fragment:'x'},{query:'x'},
    {fsPath:root+'/other/local-practice.kattis-engine'},{fsPath:root+'/globalStorage/other'}])
    assert.throws(()=>journal({...uri,...wrong},accountKey('example')),/private submission storage/);
  await h.api.connectAccount();h.doc.uri.scheme='vscode-userdata';
  await assert.rejects(h.api.submit(),/saved C\+\+/);assert.equal(h.posts.length,0);
});
test('017 short cookie lifetime expires during review and blocks submission',async t=>{
  const h=setup(t);await h.api.connectAccount();
  h.login=()=>use('Logged in as example',200,{'set-cookie':['session=fixture; Secure; Max-Age=2; Path=/']});
  h.guard=()=>{h.step(3000);return true;};
  await assert.rejects(h.api.submit(),/expired/);assert.equal(h.posts.length,0);
  h.audit('session-expiry');
});
test('017 completing a review in another window makes a simultaneous older approval stale',async t=>{
  const h=setup(t),second=h.fresh();
  await h.api.connectAccount();await second.connectAccount();
  let release;h.guard=()=>new Promise(ok=>{release=ok;});
  const first=h.api.submit();await tick();
  h.guard=()=>true;await second.submit();release(true);
  await assert.rejects(first,/Another review/);assert.equal(h.posts.length,1);
});
for(const reverse of [false,true])test('019 F01 private review rejects stale shared bytes, confirms exact '+(reverse?'A':'B')+' on intercepted transport',async t=>{
  const h=setup(t);
  const a='int main(){return 0;}',b='int main(){return 1;}';
  const selected=reverse?a:b,stale=reverse?b:a;
  h.doc.getText=()=>selected;
  fs.writeFileSync(h.doc.fileName,selected);
  h.state.revision={code:stale,id:'old',sha256:sha256(stale)};
  await h.api.connectAccount();
  await assert.rejects(h.api.submit(),/Sync|changed/);
  assert.equal(h.posts.length,0);
  h.state.revision=null;
  h.guard=detail=>{
    assert.ok(detail.includes(sha256(selected)));
    assert.ok(!detail.includes(sha256(stale)));
    return true;
  };
  await h.api.submit();
  assert.equal(h.posts.length,1);
  assert.ok(h.posts[0].body.includes(Buffer.from(selected)));
  assert.ok(!h.posts[0].body.includes(Buffer.from(stale)));
});
