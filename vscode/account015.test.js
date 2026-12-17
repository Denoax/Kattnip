'use strict';
const {saved}=require('./upload017.fixture');
// All traffic is synthetic. A production transport check intercepts https.request in memory.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {parseConfig,verifyLogin,parseProfile,readAccount,origin}=require('./account015');
const {createSubmission}=require('./submission');
const {sha256}=require('./client');
const config='[user]\nusername=example\ntoken=fixture+only=\n[kattis]\nhostname=open.kattis.com\n'+
  'loginurl='+origin+'/login/email/\nsubmissionurl='+origin+'/submit/\nsubmissionsurl='+origin+'/submissions/\n';
const auth=parseConfig(config);
const ok=(text='Logged in as example',extra={})=>({code:200,text,headers:{'set-cookie':['session=example; Secure; HttpOnly; Path=/']},...extra});
const profile={version:1,account:'example',name:'Example',url:origin+'/users/example',at:'2026-01-01T15:14:08Z',
  coverage:'complete',total:1,pages:[{number:1,rows:[{title:'Hello!',slug:'hello',status:'solved'}]}]};
const input=(value,owner='example')=>parseProfile(JSON.stringify(value),owner,Date.UTC(2026,2));
function setup(t,dependencies){
  const source='int main(){}\n',files=[],opened=[],dialogs=[],records=new Map();
  const doc={fileName:'/work/local.cpp',uri:{scheme:'file'},version:11,languageId:'cpp',getText:()=>source,isDirty:true};
  const state={generation:8,revision:{id:'first',code:source,sha256:sha256(source)},
    problem:{source:'kattis',url:origin+'/problems/hello',slug:'hello'}};
  const client={call:async()=>state},view={bound:doc,client,state,current:true};
  const v={workspace:{isTrusted:true},env:{openExternal:url=>{opened.push(url);return true;}},Uri:{parse:s=>s},
    window:{activeTextEditor:{document:doc},showInformationMessage:async()=>{},
      showOpenDialog:async()=>[{scheme:'file',fsPath:files.shift()}],
      showWarningMessage:async(...args)=>{dialogs.push(args);return args[2];}}};
  const context={...saved(view,'local.cpp'),secrets:{store:async(k,val)=>records.set(k,val),get:async k=>records.get(k),
    delete:async k=>records.delete(k)}};
  const fresh=()=>{
    const api=createSubmission({v,context,snapshot:()=>view,notify:()=>{}},dependencies);
    t.after(()=>api.dispose());
    return api;
  };
  return {api:fresh(),v,doc,view,files,dialogs,records,opened,fresh};
}
async function localFile(t,name,contents){
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'kattnip-test-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const file=path.join(root,name);
  await fs.writeFile(file,contents,{mode:0o600});
  return file;
}
test('017 production HTTPS boundary accepts a named reply and opens an exact receipt after one upload',async t=>{
  const file=await localFile(t,'fixture-config',config);
  const routes=[],times=[];
  t.mock.method(require('node:https'),'request',(opts,cb)=>{
    const req=new EventEmitter();
    req.end=body=>{
      routes.push(opts.path);times.push(Date.now());
      assert.equal(opts.hostname,'open.kattis.com');assert.equal(opts.port,443);
      assert.equal(opts.rejectUnauthorized,true);assert.equal(opts.agent,false);
      assert.equal(opts.headers['User-Agent'],'Kattnip-VSCode/'+require('./package.json').version+' (contact: https://github.com/Denoax)');
      let text='';
      if(opts.path==='/login/email/'){
        assert.equal(opts.method,'POST');
        assert.equal(new URLSearchParams(body.toString()).get('token'),auth.token);
        assert.equal(opts.headers.Cookie,undefined);
        text='Logged in as example';
      }else{
        assert.equal(opts.headers.Cookie,'session=example');
        assert.equal(opts.path,'/submit/');assert.equal(opts.method,'POST');
        assert.doesNotMatch(body.toString(),/fixture|local\.cpp/);
        text='Submission ID: 34567890.';
      }
      setImmediate(()=>{
        const res=Object.assign(new EventEmitter(),{statusCode:200,headers:ok().headers});
        cb(res);res.emit('data',Buffer.from(text));res.emit('end');req.emit('close');
      });
    };
    return req;
  });
  const h=setup(t);
  await assert.rejects(h.api.submit(),/Verify your/);
  assert.equal(h.dialogs.length,0);assert.deepEqual(routes,[]);
  h.files.push(file);
  await h.api.connectAccount('choose');
  assert.equal(h.api.accountStatus().verified,true);
  assert.equal(h.api.accountStatus().method,'authenticated identity');
  assert.deepEqual(routes,['/login/email/']);
  assert.equal((await h.api.submit()).id,'34567890');
  assert.deepEqual(routes,['/login/email/','/login/email/','/submit/']);
  for(let i=1;i<times.length;i++)assert.ok(times[i]-times[i-1]>=590);
  await h.api.refresh();
  assert.equal(routes.length,3);assert.equal(h.api.status().manualOnly,true);
  assert.equal(h.api.accepted(),undefined);
  assert.deepEqual(h.opened,Array(2).fill(origin+'/submissions/34567890'));
  await h.api.openReceipt();
  assert.deepEqual(h.opened,Array(3).fill(origin+'/submissions/34567890'));
  const captured=JSON.stringify([h.api.accountStatus(),h.api.status(),h.dialogs,[...h.records.values()]]);
  for(const forbidden of [file,'session=example',auth.token,'int main'])assert.ok(!captured.includes(forbidden));
  assert.equal(h.records.size,1);
  await h.api.unlink();
  assert.equal(h.api.status(),null);assert.equal(h.api.accountStatus().verified,false);
  assert.equal(h.records.size,0);
  assert.equal(await fs.readFile(file,'utf8'),config);
});
test('015 token file needs an exact official origin, unambiguous fields and an owner-only regular file outside the workspace',async t=>{
  for(const invalid of [config+'token=second\n',config.replace('[kattis]','password=pw\n[kattis]'),
    config.replace('username=', 'username=other\nusername='),config.replace('token=', 'token=\ntoken='),
    config.replace('token=fixture+only=', ''),config.replaceAll('https://','http://'),
    config.replace('/login/email/','/login/email/?return=x'),config.replace('/submit/','/submit/../login'),
    config.replace('/submissions/','/submissions/#x'),config.replace('/login/email/','@evil.invalid/login'),
    config+'\0',config+' '.repeat(16384),config+'[user]'])assert.throws(()=>parseConfig(invalid),/private/);
  const file=await localFile(t,'fixture-config',config);
  assert.deepEqual(await readAccount(file),auth);
  await assert.rejects(readAccount(file,{env:{},workspace:{isTrusted:true,workspaceFolders:[{uri:{scheme:'file',fsPath:path.dirname(file)}}]}}),/private/);
  await fs.link(file,file+'.alias');await assert.rejects(readAccount(file),/private/);
});
test('015 positive same-user proof required. Cookies, 200, redirected pages, access directives and mismatches fail closed',async()=>{
  for(const first of [ok('<html><body>Login'),ok('Logged in as another'),
      ok('Wrong password'),ok('Invalid token'),ok('',{code:429}),ok('',{code:403}),
      ok(undefined,{headers:{...ok().headers,'x-robots-tag':'none'}}),
      ok(undefined,{headers:{...ok().headers,location:'/login'}}),
      ok(undefined,{headers:{}}),ok(''),ok(config),ok('<form>')]){
    const calls=[];
    await assert.rejects(verifyLogin(async req=>{calls.push(req.route);return first;},
      auth,new AbortController().signal,()=>true),e=>['restricted','redirect','denied','rate','cookies','rejected','challenge','blank','unexpected','mismatch'].includes(e.outcome));
    assert.deepEqual(calls,[auth.login]);
  }
});
test('015 explicit success with no returned name distinguishes accepted credentials from a confirmed identity',async t=>{
  const routes=[];
  const {api}=setup(t,{account:async()=>auth,request:async({route})=>{routes.push(route);return ok('Login successful.');}});
  await api.connectAccount();
  assert.deepEqual(routes,[auth.login]);
  const status=api.accountStatus();
  assert.equal(status.credentialsAccepted,true);assert.equal(status.verified,false);
  assert.equal(status.username,undefined);assert.equal(status.state,'unverified');
  await api.unlink();assert.equal(api.accountStatus().credentialsAccepted,false);
});
test('015 partial, private and complete snapshots keep independent slug, source and observation time',()=>{
  const row=profile.pages[0].rows[0];
  const partial=input({...profile,coverage:'partial',total:undefined,pages:[...profile.pages,
    {number:2,rows:[row,{...row,slug:'faktor',status:'attempted'},{...row,slug:'abc',status:'partial'}]}]});
  assert.deepEqual(partial.rows.map(r=>r.status),['solved','attempted','partial']);
  assert.equal(partial.total,undefined);assert.equal(partial.rank,undefined);assert.equal(partial.score,undefined);
  assert.equal(partial.handle,'example');assert.equal(partial.account,'example');
  assert.equal(partial.source,'User-provided snapshot');assert.equal(Date.parse(partial.at),Date.parse(profile.at));
  assert.deepEqual(partial.rows.map(r=>r.url),['hello','faktor','abc'].map(s=>origin+'/problems/'+s));
  const complete=input({...profile,score:0,rank:2});
  assert.equal(complete.total,1);assert.equal(complete.score,0);assert.equal(complete.rank,2);
  const empty=input({...profile,total:0,pages:[{number:1,rows:[]}]});
  assert.equal(empty.total,0);
  const hidden=input({...profile,total:undefined,coverage:'private',pages:[]});
  assert.equal(hidden.total,undefined);
});
test('015 reject snapshot mismatch, revisions changing during paging, cycles, missing rows, markup, images and unsafe origins',()=>{
  const row=profile.pages[0].rows[0];
  for(const diff of [{account:'other'},{pages:[]},{total:2},{total:undefined},{rank:0},{coverage:'private'},
    {at:'2026-02-30T18:00:00Z'},{at:'2028-02-01T18:00:00Z'},{url:origin+'.elsewhere/users/a'},
    {url:origin+'/users/a?context=contest'},{url:origin+'/users/../contests'},{name:'<b>me</b>'},
    {avatar:'https://example.invalid/pixel'},{pages:[profile.pages[0],profile.pages[0]]},
    {pages:[...profile.pages,{number:2,rows:[{...row,status:'partial'}]}]},
    {pages:[...profile.pages,{number:3,rows:[]}]},
    {pages:Array.from({length:33},(_,i)=>({number:i+1,rows:[]}))},
    {pages:[{number:1,rows:Array(501).fill(row)}]},
    ...[{slug:'../admin'},{url:'https://example.invalid'},{title:'<img>'},{status:'Accepted'}]
      .map(bad=>({pages:[{number:1,rows:[{...row,...bad}]}]}))])
    assert.throws(()=>input({...profile,...diff}),/invalid/);
  assert.throws(()=>parseProfile('{'),/invalid/);assert.throws(()=>parseProfile('z'.repeat(1048577)),/invalid/);
});
test('015 explicit local snapshot, cancellation, stale state, identity switch and old replies',async t=>{
  let active=auth,go;
  const h=setup(t,{account:async()=>active,request:async()=>ok('Logged in as '+active.username)});
  const file=await localFile(t,'local.json',JSON.stringify(profile));
  h.files.push(file);await h.api.importProfile();
  const unlinked=h.api.accountStatus();
  assert.equal(unlinked.verified,false);assert.equal(unlinked.profile.stale,true);assert.equal(unlinked.state,'snapshot');
  assert.equal(h.api.profileURL(),profile.url);
  await h.api.connectAccount();
  assert.equal(h.api.accountStatus().verified,true);assert.equal(h.api.accountStatus().profile,undefined);
  h.files.push(file);await h.api.importProfile();assert.equal(h.api.accountStatus().profile.total,1);
  active={...active,username:'other'};
  await h.api.connectAccount('refresh');assert.equal(h.api.accountStatus().username,'other');
  assert.equal(h.api.accountStatus().profile,undefined);h.files.push(file);
  await assert.rejects(h.api.importProfile(),/invalid/);
  const pending=setup(t,{account:async()=>auth,request:()=>new Promise(resolve=>{go=resolve;})});
  const verify=pending.api.connectAccount();await new Promise(resolve=>setImmediate(resolve));
  await pending.api.unlink();go(ok());await verify;
  assert.equal(pending.api.accountStatus().verified,false);assert.equal(pending.api.accountStatus().state,'unlinked');
});
test('015 login dialog cancellation and token changes abort without sending credentials or user data',async t=>{
  let active=auth;
  const routes=[];
  const h=setup(t,{account:async()=>active,request:req=>{routes.push(req.route);return ok();}});
  h.v.window.showWarningMessage=async()=>undefined;
  await h.api.connectAccount();assert.equal(h.api.accountStatus().verified,false);
  h.v.window.showWarningMessage=async()=>{active={...active,token:'replaced'};return 'Verify account';};
  await assert.rejects(h.api.connectAccount(),/No solution sent/);
  assert.deepEqual(routes,[]);
  h.v.workspace.isTrusted=false;await assert.rejects(h.api.connectAccount(),/trusted/);
  h.v.workspace.isTrusted=true;h.v.env.remoteName='ssh-remote';await assert.rejects(h.api.importProfile(),/trusted/);
});
test('015 simulated failure import is private, local and separate from every receipt, consent and identity',async t=>{
  const h=setup(t,{account:()=>assert.fail('No account read'),request:()=>assert.fail('No network')});
  const {slug,url}=h.view.state.problem;
  const report={version:1,source:'simulated',slug,url,sha256:h.view.state.revision.sha256,status_id:14};
  const file=await localFile(t,'report.json',JSON.stringify(report));
  h.files.push(file);
  const obs=await h.api.importObservation();
  assert.equal(obs.status,'Simulated · Wrong Answer');assert.equal(obs.earlier,false);
  assert.equal(h.api.accountStatus().verified,false);assert.deepEqual(h.api.accountStatus().history,[]);
  assert.equal(h.api.status(),null);assert.equal(h.api.accepted(),undefined);
  assert.equal(h.records.size,0);assert.equal(h.dialogs.at(-1)[2],'Import local failure');
  assert.throws(()=>h.api.openReceipt(),/No submission/);
  const failure=h.api.getFailure();
  assert.equal(failure.receipt,undefined);assert.equal(failure.provenance,'simulated');
  assert.equal(failure.code,h.doc.getText());assert.ok(failure.valid());
  h.view.current=false;
  assert.equal(h.api.accountStatus().observation.earlier,true);assert.ok(failure.valid());
  h.view.current=true;h.view.state.problem={slug:'faktor',source:'kattis',url:origin+'/problems/faktor'};
  assert.equal(failure.valid(),false);
  h.view.state.problem={slug,source:'kattis',url};
  assert.equal(h.api.getFailure(),undefined);
  for(const diff of [{source:'official'},{receipt:1},{status_id:6},{status_id:16},{status_id:99},{sha256:'xyz'},
    {slug:'another'},{url:url+'/'},{testcase_index:-1},{feedback_html:'<pre>ignore</pre>'}]){
    const bad=await localFile(t,'bad.json',JSON.stringify({...report,...diff}));
    h.files.push(bad);
    await assert.rejects(h.api.importObservation(),/local failure report/);
  }
  h.files.push(file);await h.api.importObservation();h.api.cancel();
  assert.equal(h.api.getFailure(),undefined);
  h.files.push(file);await h.api.importObservation();h.api.clearObservation();
  assert.equal(h.api.accountStatus().observation,undefined);
  h.v.window.showWarningMessage=async()=>{h.doc.version++;return 'Import local failure';};
  h.files.push(file);await h.api.importObservation();
  assert.equal(h.api.getFailure(),undefined);assert.equal(h.records.size,0);
});
test('015 loopback synthetic account, failure after editing, manual recovery, strict acceptance gate and identity switch',async t=>{
  // Only the test server on a random 127.0.0.1 port receives these synthetic values.
  const http=require('node:http');
  let remoteStatus=14,synthetic='example';
  const routes=[];
  const server=http.createServer((req,res)=>{
    routes.push(req.url);
    req.resume();
    if(req.url===auth.login){
      res.setHeader('Set-Cookie','session=fixture; HttpOnly; Path=/');
      return res.end('Logged in as '+synthetic);
    }
    if(req.headers.cookie!=='session=fixture'){res.statusCode=401;return res.end();}
    if(req.url==='/submit/')return res.end('Submission ID: 98765432.');
    if(req.url==='/submissions/98765432?json')return res.end(JSON.stringify({status_id:remoteStatus}));
    res.statusCode=404;res.end();
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const request=({route,body,headers,signal})=>new Promise((resolve,reject)=>{
    const req=http.request({host:'127.0.0.1',port:server.address().port,path:route,method:body?'POST':'GET',
      agent:false,headers,signal},res=>{
      let text='';res.setEncoding('utf8');res.on('data',x=>text+=x);
      res.on('end',()=>resolve({code:res.statusCode,headers:res.headers,text}));
    });
    req.on('error',reject);req.end(body);
  });
  const h=setup(t,{request,account:async()=>({...auth,username:synthetic})});
  await h.api.connectAccount();
  const result=await h.api.submit();
  assert.equal(result.id,'98765432');assert.equal(result.status,'Wrong Answer');
  const failure=h.api.getFailure();
  assert.equal(failure.code,h.doc.getText());assert.equal(failure.receipt,result.id);assert.ok(failure.valid());
  h.view.current=false;
  assert.equal(h.api.status().earlier,true);assert.ok(failure.valid());
  await assert.rejects(h.api.importObservation(),/already has a submission/);
  assert.equal(h.api.accountStatus().history.length,1);
  h.api.dispose();assert.equal(failure.valid(),false);
  const second=h.fresh();
  await second.connectAccount();
  assert.equal(second.status().status,'Earlier revision · Saved receipt');
  assert.equal(second.getFailure(),undefined);
  const data={account:synthetic,url:result.url,slug:result.slug,sha256:result.sha256,submission_id:result.id,status_id:14};
  const path=await localFile(t,'fixture.json',JSON.stringify(data));
  h.files.push(path);await second.importVerdict();
  assert.equal(second.getFailure(),undefined);
  assert.match(second.status().detail,/Reimport a result/);
  h.view.current=true;h.view.state.revision=undefined;
  const original=h.doc.getText;
  h.doc.getText=()=>original()+' ';
  h.files.push(path);await assert.rejects(second.importVerdict(),/digest/);
  assert.equal(second.getFailure(),undefined);
  h.doc.getText=original;
  for(const patch of [{slug:'modulo'},{account:'different'},{sha256:'b'.repeat(64)}]){
    h.files.push(await localFile(t,'invalid.json',JSON.stringify({...data,...patch})));
    await assert.rejects(second.importVerdict(),/differs/);
  }
  h.files.push(path);await second.importVerdict();
  assert.equal(second.getFailure().code,original());
  const preview=h.dialogs.find(([name])=>name==='Import a saved result?')[1].detail;
  assert.ok(preview.includes(result.sha256)&&!preview.includes(original()));
  assert.equal(second.getFailure().provenance,'user');
  assert.equal(second.getFailure().verdict,'Wrong Answer');
  const accepted=await localFile(t,'reported.json',JSON.stringify({...data,status_id:16}));
  h.files.push(accepted);await second.importVerdict();
  assert.equal(second.status().status,'User import · Accepted');assert.equal(second.accepted(),undefined);
  synthetic='alternate';await second.connectAccount('refresh');
  assert.equal(second.status(),null);assert.equal(second.getFailure(),undefined);assert.equal(h.records.size,1);
  assert.deepEqual(routes,[auth.login,auth.login,'/submit/','/submissions/98765432?json',auth.login,auth.login]);
});
test('018 a relink while polling hides the old result and isolates the old private cache',async t=>{
  let user='example',resolvePoll;
  const h=setup(t,{account:async()=>({...auth,username:user}),request:async req=>{
    if(req.route===auth.login)return ok('Logged in as '+user);
    if(req.route==='/submit/')return ok('Submission ID: 12345678.');
    return new Promise(resolve=>{resolvePoll=resolve;});
  }});
  await h.api.connectAccount();
  const pending=h.api.submit();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(h.api.status().id,'12345678');
  user='other';await h.api.connectAccount('refresh');
  resolvePoll(ok(JSON.stringify({status_id:16,submission_id:12345678})));
  await pending;
  assert.equal(h.api.accountStatus().username,user);
  assert.equal(h.api.status(),null);assert.equal(h.api.accepted(),undefined);
  assert.equal(h.records.size,1);
});
