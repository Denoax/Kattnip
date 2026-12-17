'use strict';
const {saved}=require('./upload017.fixture');
// Every test uses synthetic credentials and a request double. No network or real account.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const {sha256} = require('./client');
const {createSubmission, parseConfig, readAccount} = require('./submission');

const cfg = '[user]\nusername = test-player\ntoken = synthetic+only=\n[kattis]\nhostname: open.kattis.com\n' +
  'loginurl: https://open.kattis.com/login\nsubmissionurl: https://open.kattis.com/submit\n' +
  'submissionsurl: https://open.kattis.com/submissions\n';
const cpp = '// π 🪐\r\nint main(){return 0;}\r\n';
const slug = 'hello', digest = sha256(cpp);
const selected = () => ({problem:{slug, source:'kattis', url:'https://open.kattis.com/problems/hello'},
  revision:{id:'rev', sha256:digest, code:cpp}, generation:42});
const receipt = 'Submission received.<br />Submission ID: 12345678.';
const verdict = (status_id,extra={})=>JSON.stringify({status_id, ...extra});
async function harness() {
  const doc = {fileName:'/workspace/private.cpp',languageId:'cpp',uri:{scheme:'file'},version:1,
    getText:()=>cpp};
  const h = {doc, config:cfg, view:{state:selected(),client:{call:async name=>{
    assert.equal(name,'get_state'); h.reads++;return h.remote();}}, bound:doc,current:true},
    remote:selected, confirm:()=> 'Submit once', dialogs:[], infos:[], calls:[], statuses:[],
    reads:0, loads:0, waits:[]};
  h.opened=[];
  const v = h.v = {workspace:{isTrusted:true},Uri:{parse:x=>x},env:{openExternal:x=>{h.opened.push(x);return true;}},window:{
    activeTextEditor:{document:doc}, showWarningMessage:async (...args)=>{h.dialogs.push(args);return h.confirm();},
    showInformationMessage:async (...args)=>h.infos.push(args)}};
  h.respond = ({route}) => {
    if (route==='/login') return {code:200, text:'Logged in as test-player', headers:{'set-cookie':['EduCookie=synthetic; secure; HttpOnly']}};
    if (route==='/submit') return {code:200,text:receipt};
    return {code:200,headers:{},text:verdict(16)};
  };
  const api = h.api = createSubmission({v,context:saved(h.view,'private.cpp'),snapshot:()=>h.view, notify:()=>h.statuses.push(api.status())}, {
    account:async()=>{h.loads++;return parseConfig(h.config);},
    request:async req=>{h.calls.push(req);return h.respond(req);},
    wait:async ms=>{h.waits.push(ms);}
  });
  h.routes = ()=>h.calls.map(c=>c.route);
  assert.equal(h.loads,0);
  h.confirm=()=> 'Verify account';
  await api.connectAccount();
  assert.equal(api.accountStatus().verified,true);
  assert.deepEqual(h.routes(),['/login']);
  h.confirm=()=> 'Submit once';
  h.loads=h.dialogs.length=h.calls.length=h.statuses.length=0;
  return h;
}
const statusRoute = '/submissions/12345678?json';
test('only personal Open Kattis token config, with owner-only permissions on Linux', async t => {
  assert.deepEqual(parseConfig(cfg),{username:'test-player',token:'synthetic+only=',login:'/login'});
  for (const bad of [cfg.replace('token','password'),cfg.replace('hostname: open','hostname: contest'),
    cfg.replace('https://','http://'),cfg.replace('/submit\n','/submit/other\n'),cfg+'hostname: host.com',
    cfg.replace('/login\n','/login?return_elsewhere\n')]) assert.throws(()=>parseConfig(bad),/private/);
  const base=await fs.mkdtemp(path.join(os.tmpdir(),'ke-submit-'));
  t.after(()=>fs.rm(base,{recursive:true,force:true}));
  const file=path.join(base,'fixture');
  await fs.writeFile(file,cfg,{mode:0o600});
  assert.equal((await readAccount(file)).username,'test-player');
  if (process.getuid) {
    await fs.symlink(file,file+'.link');
    await assert.rejects(readAccount(file+'.link'), /private/);
    await fs.chmod(file,0o644);
    await assert.rejects(readAccount(file),/private/);
  }
});
test('no eager config read. Wrong host, local exercise, untrusted, remote, non-current or wrong document never send',async()=>{
  for (const alter of [h=>h.view.state.problem.source='original',h=>h.view.state.problem.url+='?contest=1',
    h=>h.view.state.problem.url='https://open.kattis.com.example/problems/hello',h=>h.v.workspace.isTrusted=false,
    h=>h.v.env.remoteName='ssh-remote',h=>h.view.current=false,h=>h.v.window.activeTextEditor=undefined,
    h=>h.doc.uri.scheme='kattis-engine',h=>h.doc.languageId='python',h=>h.view.state.revision.sha256='x']) {
    const h=await harness();alter(h);
    await assert.rejects(h.api.submit());assert.equal(h.loads,0);assert.equal(h.calls.length,0);
  }
});
test('explicit confirmation names the account, problem, filename, bytes and digest. cancel sends no source', async()=>{
  const h=await harness();h.confirm=()=>undefined;
  assert.equal(h.api.status(),null);assert.equal(h.loads,0);await h.api.submit();
  assert.equal(h.dialogs.length,1);
  const [title,{modal,detail},button]=h.dialogs[0];
  assert.ok(modal);assert.equal(button,'Submit once');assert.match(title,/hello/);
  for (const part of ['test-player',h.doc.fileName,String(Buffer.byteLength(cpp)),digest,'Saved C++'])
    assert.ok(detail.includes(part));
  assert.ok(!detail.includes('synthetic'));assert.deepEqual(h.routes(),['/login']);assert.equal(h.api.status(),null);
});
test('document change, switch away and back or new remote generation abort before submission', async()=>{
  for (const mutate of [h=>h.doc.version++,h=>h.view.state=selected(),h=>h.view.current=false,
    h=>h.remote=()=>({...selected(),generation:44}),h=>h.v.window.activeTextEditor=undefined,
    h=>h.doc.isClosed=true]) {
    const h=await harness();h.confirm=()=>{mutate(h);return 'Submit once';};
    await assert.rejects(h.api.submit(), /No solution sent/);
    assert.deepEqual(h.routes(),['/login']);
  }
  const h=await harness(),first=h.respond;
  h.respond=req=>{if(req.route==='/login')h.remote=()=>({...selected(),generation:45});return first(req);};
  await assert.rejects(h.api.submit(),/No solution sent/);assert.deepEqual(h.routes(),['/login']);
});
test('one upload of exact UTF-8 and CRLF bytes, no source path or token in payload. Server-directed polling',async()=>{
  const h=await harness(),first=h.respond;
  let count=0;
  h.respond=req=>req.route===statusRoute && count++===0 ? {code:200,headers:{'x-kattis-nextpoll':'1400'},
    text:verdict(5,{testcase_index:3,feedback_html:'<script>secret</script>'})} : first(req);
  const final=await h.api.submit();
  assert.equal(h.reads,2);assert.deepEqual(h.routes(),['/login','/submit',statusRoute,statusRoute]);
  assert.deepEqual(h.waits,[1400]);
  const [login,submission,poll] = h.calls;
  assert.equal(new URLSearchParams(login.body.toString()).get('token'),'synthetic+only=');
  assert.equal(submission.headers.Cookie,'EduCookie=synthetic');assert.equal(poll.headers.Cookie,'EduCookie=synthetic');
  const payload=submission.body.toString();
  assert.match(payload,/name="problem"\r\n\r\nhello\r\n/);
  assert.match(payload,/name="language"\r\n\r\nC\+\+\r\n/);
  assert.ok(payload.includes('filename="hello.cpp"'));assert.ok(payload.includes('\r\n\r\n'+cpp+'\r\n--'));
  assert.doesNotMatch(payload,/private.cpp|synthetic|contest|assignment/);
  assert.ok(h.statuses.some(s=>s?.detail==='Test case 3'));
  assert.equal(final.id,'12345678');assert.equal(final.url,'https://open.kattis.com/submissions/12345678');
  assert.equal(final.status,'Accepted');assert.ok(final.final);assert.equal(final.busy,false);
  assert.equal(final.sha256,digest);assert.deepEqual(h.api.status(),final);
  assert.doesNotMatch(JSON.stringify([h.statuses,h.infos]),/secret|synthetic|test-player|<script>|int main/);
});
test('missing poll header stops. Explicit refresh reads only the confirmed ID and never resubmits', async()=>{
  const h=await harness(),first=h.respond;
  let response=verdict(5,{testcase_index:1});
  h.respond=req=>req.route===statusRoute?{code:200,headers:{},text:response}:first(req);
  assert.equal((await h.api.submit()).status,'Running');assert.equal(h.waits.length,0);
  h.config=cfg.replace('test-player','other');
  await assert.rejects(h.api.refresh(),/account/);assert.equal(h.calls.length,3);
  h.config=cfg;response=verdict(14);
  assert.equal((await h.api.refresh()).status,'Wrong Answer');
  assert.deepEqual(h.routes(),['/login','/submit',statusRoute,'/login',statusRoute]);
  h.view.state.problem={source:'kattis',slug:'faktor',url:'https://open.kattis.com/problems/faktor'};
  assert.equal(h.api.status(),null);await assert.rejects(h.api.refresh(),/No confirmed/);
  h.view.state=selected();assert.equal(h.api.status().status,'Wrong Answer');
  h.api.reset();assert.equal(h.api.status(),null);
});
test('unknown, conflicting ID, unexpected markup and malformed status never infer success',async()=>{
  for(const text of [verdict(15), verdict('16'), verdict(16,{submission_id:'1234'}),'<p>Accepted</p>', '{}']) {
    const h=await harness(),first=h.respond;
    h.respond=req=>req.route===statusRoute?{code:200,headers:{},text}:first(req);
    const r=await h.api.submit();assert.equal(r.status,'Verdict unavailable');assert.ok(!r.final);
    assert.equal(r.id,'12345678');
  }
});
test('a redirect, missing receipt, duplicate ID or timeout never retries an upload or reflects sensitive text', async()=>{
  for (const response of [()=>({code:302,text:receipt}),()=>({code:200,text:'not a receipt'}),
    ()=>({code:200,text:receipt+receipt}),()=>{throw Error('synthetic secret');}]) {
    const h=await harness(),first=h.respond;
    h.respond=req=>req.route==='/submit'?response():first(req);
    await assert.rejects(h.api.submit(),/may have reached/);
    assert.equal(h.api.status().status,'Receipt unconfirmed');
    await assert.rejects(h.api.refresh(),/No confirmed/);
    assert.deepEqual(h.routes(),['/login','/submit']);
  }
  const h=await harness();h.respond=()=>({code:302,headers:{location:'https://elsewhere/'}});
  await assert.rejects(h.api.submit(),/redirected/);
  assert.deepEqual(h.routes(),['/login']);
});
test('pending confirmation can be cancelled by disconnect and prevents a concurrent submission',async()=>{
  const h=await harness();
  let resolve;
  h.confirm=()=>new Promise(done=>{resolve=done;});
  const pending=h.api.submit();
  await new Promise(done=>setImmediate(done));
  await assert.rejects(h.api.submit(),/in progress/);
  h.api.reset();resolve('Submit once');await pending;
  assert.equal(h.api.status(),null);assert.deepEqual(h.routes(),['/login']);
});
test('actual Node transport pins HTTPS, never follows redirects or opens external pages',async t=>{
  const {EventEmitter}=require('node:events');
  const https=require('node:https');
  const calls=[];
  t.mock.method(https,'request',(options,onResponse)=>{
    const req=new EventEmitter();
    req.end=body=>{
      calls.push({options,body});
      setImmediate(()=>{
        const res=new EventEmitter();
        res.statusCode=302;
        res.headers={location:'https://example.invalid/', 'set-cookie':['ignored=value']};
        onResponse(res);
        res.emit('end');
        req.emit('close');
      });
    };
    return req;
  });
  const h=await harness();
  const api=createSubmission({v:h.v,snapshot:()=>h.view,notify:()=>{}},{account:async()=>parseConfig(cfg)});
  h.confirm=()=> 'Verify account';
  await assert.rejects(api.connectAccount(),/redirected/);
  assert.equal(calls.length,1);
  const {hostname,port,path:route,method,rejectUnauthorized}=calls[0].options;
  assert.deepEqual([hostname,port,route,method,rejectUnauthorized],['open.kattis.com',443,'/login','POST',true]);
  assert.ok(!calls[0].body.toString().includes('main'));
  api.dispose();
});
test('terminal compile error and runtime limits are tagged, no raw feedback or duplicate submit',async()=>{
  for(const [status_id,expected] of [[8,'Compile Error'],[9,'Run Time Error'],[12,'Time Limit Exceeded']]) {
    const h=await harness(),base=h.respond;
    h.respond=req=>req.route===statusRoute ? {code:200,headers:{'x-kattis-nextpoll':'100'},
      text:verdict(status_id,{feedback_html:'<pre>untrusted</pre>'})} : base(req);
    const result=await h.api.submit();
    assert.equal(result.status,expected);assert.ok(result.final);assert.equal(h.waits.length,0);
    assert.equal(result.diagnostic,status_id===8?'untrusted':undefined);
    assert.doesNotMatch(JSON.stringify(h.statuses),/<pre>/);
    assert.deepEqual(h.routes(),['/login','/submit',statusRoute]);
  }
});
test('disconnect while uploading aborts local work, warns of uncertainty and never replays',async()=>{
  const h=await harness(),base=h.respond;
  let finish;
  h.respond=req=>req.route==='/submit'?new Promise(ok=>{finish=ok;}):base(req);
  const pending=h.api.submit();
  await new Promise(done=>setImmediate(done));
  assert.deepEqual(h.routes(),['/login','/submit']);
  h.api.reset();
  assert.ok(h.calls[1].signal.aborted);
  finish({code:200,text:receipt});await pending;
  assert.equal(h.api.status(),null);assert.equal(h.calls.length,2);
  assert.match(h.dialogs[1][0],/may have reached/);
});
test('extension commands bind the result to a historical hash and clear it on disconnect',async t=>{
  const {EventEmitter}=require('node:events');
  const {harness}=require('./harness');
  let remote=selected();
  remote.selection=40;remote.problem.version=null;
  const client={start:async()=>remote,api:async route=>{
    if(route!=='/api/practice-reader')throw Error('Unsupported API');
    const {url,slug}=remote.problem,origin='https://open.kattis.com',language='en',title='Hello!';
    const metadata=[{label:'License',value:'Synthetic'}];
    const blocks=[{kind:'heading',text:'Input'},{kind:'paragraph',text:'No input.'},
      {kind:'heading',text:'Output'},{kind:'paragraph',text:'Print Hello.'}];
    const samples=[{label:'Sample 1',input:'',expected:'Hello\n'}],reason='';
    const hash=sha256(JSON.stringify([origin,slug,url,language,title,metadata,blocks,samples,reason]));
    const suite='kattis/hello/samples-v1/'+sha256(JSON.stringify([hash,samples]));
    return {origin,slug,url,language,title,metadata,blocks,samples,reason,hash,suite,selection:remote.selection};
  },call:async name=>{
    if(name==='get_state')return remote;
    if(name==='analyze_code')return {notes:[]};
    assert.equal(name,'push_revision');
    remote={...remote,generation:remote.generation+1};
    return remote;
  }};
  const h=harness('synthetic',cpp,()=>client);
  t.after(h.dispose);
  h.v.workspace.isTrusted=true;
  Object.assign(h.context,saved({bound:h.doc,state:remote}));
  const attempts=require('./attempt017').createAttempts({v:h.v,context:h.context,listen:false});
  await attempts.associate({doc:h.doc,problem:remote.problem,title:'Hello!',valid:()=>true});
  t.mock.method(fs,'realpath',async file=>file);
  t.mock.method(require('node:fs'),'watch',()=>Object.assign(new EventEmitter(),{close(){}}));
  const metadata={isFile:()=>true,uid:BigInt(process.getuid()),size:BigInt(cfg.length),mode:0o600n,nlink:1n};
  t.mock.method(fs,'lstat',async()=>metadata);
  t.mock.method(fs,'open',async()=>({
    stat:async()=>metadata,
    read:async(buf,offset)=>({bytesRead:Buffer.from(cfg).copy(buf,offset,offset)}),close:async()=>{}
  }));
  const routes=[];
  t.mock.method(require('node:https'),'request',(options,cb)=>{
    const req=new EventEmitter();
    req.end=()=>{
      routes.push(options.path);
      setImmediate(()=>{
        const res=new EventEmitter();
        res.statusCode=200;
        res.headers={'set-cookie':['session=fixture']};
        cb(res);
        res.emit('data',Buffer.from(options.path==='/submit'?receipt:'Logged in as test-player'));
        res.emit('end');
        req.emit('close');
      });
    };
    return req;
  });
  await h.run('connect');await h.run('bind');
  assert.deepEqual(routes,[]);
  const opened=[];
  h.v.env.openExternal=async url=>{opened.push(url);return true;};
  let prompts=0;
  const vault=new Map();
  h.context.secrets={get:async k=>vault.get(k),store:async(k,x)=>vault.set(k,x),delete:async k=>vault.delete(k)};
  h.v.window.showInputBox=async options=>{prompts++;return options.password?'test-only-token':'test-player';};
  await h.run('submit');
  assert.deepEqual(opened,['https://open.kattis.com/problems/hello']);
  assert.deepEqual(routes,[]);
  await h.run('accountConnect');
  assert.equal(prompts,0);
  assert.deepEqual(routes,['/login']);
  await h.run('accountManual');
  assert.equal(prompts,2);
  assert.deepEqual(routes,['/login','/login']);
  await h.run('submitDirect');
  assert.deepEqual(opened.slice(1),['https://open.kattis.com/submissions/12345678']);
  const state=h.api.snapshot();
  assert.equal(state.submission?.status,'Received');
  assert.equal(state.submission.manualOnly,true);
  assert.equal(state.submission?.sha256,digest);
  assert.doesNotMatch(JSON.stringify(state),/Cookie=|synthetic\+only|session=fixture/);
  h.edit('int main(){return 1;}');
  assert.equal(h.api.snapshot().submission.sha256,digest);
  assert.equal(h.api.snapshot().revision,null);
  await h.run('verdict');
  assert.deepEqual(routes,['/login','/login','/login','/submit']);
  await h.run('disconnect');
  assert.equal(h.api.snapshot().submission,null);
});
test('a different account at confirmation or a rotated token during login cancels before upload',async()=>{
  const h=await harness();
  h.confirm=()=>{h.config=cfg.replace('test-player','other-player');return 'Submit once';};
  await assert.rejects(h.api.submit(),/No solution sent/);
  assert.deepEqual(h.routes(),['/login']);
  assert.equal(h.api.status(),null);
  const swapped=await harness(),base=swapped.respond;
  swapped.respond=req=>{
    if(req.route==='/login')swapped.config=cfg.replace('synthetic+only=','synthetic+rotated=');
    return base(req);
  };
  await assert.rejects(swapped.api.submit(),/No solution sent/);
  assert.deepEqual(swapped.routes(),['/login']);
  assert.equal(swapped.api.status(),null);
});
test('a failed recheck of a terminal verdict leaves its receipt refreshable without resubmission',async()=>{
  const h=await harness(),base=h.respond;
  const first=await h.api.submit();
  assert.equal(first.status,'Accepted');assert.ok(first.final);
  h.respond=req=>req.route===statusRoute?{code:200,headers:{},text:'invalid JSON'}:base(req);
  await h.api.refresh();
  const uncertain=h.api.status();
  assert.equal(uncertain.id,first.id);assert.equal(uncertain.sha256,first.sha256);
  assert.equal(uncertain.status,'Verdict unavailable');
  assert.equal(uncertain.final,false);assert.equal(uncertain.busy,false);
  h.respond=base;
  const recovered=await h.api.refresh();
  assert.equal(recovered.status,'Accepted');assert.equal(recovered.final,true);
  assert.equal(recovered.id,first.id);
  assert.deepEqual(h.routes(),['/login','/submit',statusRoute,'/login',statusRoute,'/login',statusRoute]);
});

test('008 account changes while awaiting MCP must block both sign-in and upload',async()=>{
  for(const stage of [2,1]){
    const h=await harness();
    h.remote=()=>{
      if(h.reads===stage) h.config=cfg.replace('test-player','other-player');
      return selected();
    };
    await assert.rejects(h.api.submit(),/No solution sent/);
    assert.deepEqual(h.routes(),stage===1?[]:['/login']);
    assert.equal(h.api.status(),null);
  }
});

test('008 late verdict after editing is labelled as historical until the exact bytes return',async()=>{
  const h=await harness(),base=h.respond;
  h.respond=req=>{
    if(req.route===statusRoute) h.view.current=false;
    return base(req);
  };
  await h.api.submit();
  assert.equal(h.api.status().status,'Earlier revision · Accepted');
  assert.equal(h.api.status().sha256,digest);
  h.view.current=true;
  h.view.state=selected();
  h.view.state.revision.sha256=sha256('new');
  assert.equal(h.api.status().status,'Earlier revision · Accepted');
  h.view.state=selected();
  assert.equal(h.api.status().status,'Accepted');
  assert.deepEqual(h.routes(),['/login','/submit',statusRoute]);
});

for(const [display,value,extra,eligible] of [
  ['accepted',16,{submission_id:12345678},true],
  ['pending',5,{submission_id:12345678},false],
  ['wrong answer',14,{submission_id:12345678},false],
  ['missing receipt',16,{},false],
  ['wrong receipt',16,{submission_id:42},false],
  ['string status','16',{submission_id:12345678},false]
])test('synthetic receipt · '+display,async()=>{
  const h=await harness(), send=h.respond;
  h.respond=req=>req.route===statusRoute?{code:200,headers:{},text:verdict(value,extra)}:send(req);
  assert.equal(h.api.accepted(),undefined);
  const row=await h.api.submit();
  const proof=h.api.accepted();
  assert.equal(!!proof,eligible);
  row.status='Accepted';row.final=true;
  assert.equal(!!h.api.accepted(),eligible);
  if(!eligible)return;
  assert.ok(Object.isFrozen(proof));
  assert.equal((await h.api.verified(proof)).code,cpp);
  h.config=cfg.replace('test-player','second-player');
  assert.equal(await h.api.verified(proof),undefined);
  h.config=cfg;
  h.view.state.revision.sha256='a'.repeat(64);
  assert.equal(h.api.accepted(),undefined);
  h.view.state=selected();
  h.view.state.problem.slug='faktor';h.view.state.problem.url='https://open.kattis.com/problems/faktor';
  assert.equal(h.api.accepted(),undefined);
  h.view.state=selected();
  const old=h.view.client;
  h.view.client={};
  assert.equal(h.api.accepted(),undefined);
  h.view.client=old;
  h.doc.version++;
  assert.equal(h.api.accepted(),undefined);
  assert.equal((await h.api.verified(proof,false)).sha256,digest);
  h.api.reset();
  assert.equal(await h.api.verified(proof,false),undefined);
  assert.doesNotMatch(JSON.stringify(h.statuses),/test-player|int main/);
});

test('a refresh of the same accepted receipt preserves offer identity',async()=>{
  const h=await harness(), send=h.respond;
  h.respond=req=>req.route===statusRoute?{code:200,headers:{},text:verdict(16,{submission_id:12345678})}:send(req);
  await h.api.submit();
  const first=h.api.accepted();
  assert.ok(first);
  await h.api.refresh();
  assert.equal(h.api.accepted(),first);
});

test('019 A04 confirmed private receipt bound to reviewed saved bytes and active file, no shared revision',async()=>{
  const h=await harness(),send=h.respond;
  h.view.state.revision=null;
  h.remote=()=>({...selected(),revision:null});
  h.respond=req=>req.route===statusRoute?{code:200,headers:{},text:verdict(16,{submission_id:12345678})}:send(req);
  await h.api.submit();
  assert.equal(h.routes().filter(x=>x==='/submit').length,1);
  const result=h.api.status();
  assert.equal(result.id,'12345678');
  assert.equal(result.slug,slug);
  assert.equal(result.sha256,digest);
  const proof=h.api.accepted();
  assert.equal(proof.receipt,result.id);
  assert.equal(proof.digest,result.sha256);
  assert.equal((await h.api.verified(proof)).code,cpp);
  h.v.window.activeTextEditor=undefined;
  assert.equal(h.api.accepted(),undefined);
  h.v.window.activeTextEditor={document:h.doc};
  await fs.writeFile(h.doc.fileName,cpp+'// external edit');
  assert.equal(h.api.accepted(),undefined);
  assert.equal(await h.api.verified(proof),undefined);
  h.api.dispose();
});
