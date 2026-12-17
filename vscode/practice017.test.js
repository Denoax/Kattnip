'use strict';
// Deterministic delayed private reader with the production validation, attempts,
// challenge, dashboard and UI snapshot modules. No real accounts, service or GUI.
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {setImmediate:flush}=require('node:timers/promises');
const {createPractice,conceal,privateReader}=require('./practice017');
const {sha256}=require('./client');
const {createChallenges}=require('./challenge017');
const origin='https://open.kattis.com';
const task=slug=>({source:'kattis',slug,version:null,url:origin+'/problems/'+slug});
const file=fsPath=>({scheme:'file',fsPath,toString:()=> 'file://'+fsPath});
const digest=items=>sha256(JSON.stringify(items));
function snapshot({problem:{slug,url},selection},custom=false){
  const title='The hidden task',language='en',reason=custom?'Sample comparison is unavailable for this checking rule.':'';
  const metadata=[{label:'Source & License',value:'Hidden owner'},{label:'Time limit',value:'1 second'}];
  const blocks=[{kind:'heading',text:'Input'},{kind:'paragraph',text:'Read the number.'},
    {kind:'heading',text:'Output'},{kind:'paragraph',text:custom?'Print any valid solution.':'Print the number.'}];
  const samples=[{label:'Sample 1',input:'5\n',expected:'5\n'}];
  const hash=digest([origin,slug,url,language,title,metadata,blocks,samples,reason]);
  return {origin,slug,url,language,title,metadata,blocks,samples,selection,reason,hash,
    suite:custom?null:'kattis/'+slug+'/samples-v1/'+digest([hash,samples])};
}
function pause(){
  let release;const wait=new Promise(resolve=>{release=resolve;});
  return {wait,release};
}
function setup(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'kattnip-017-cross-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  let wall=1800000000000,tick;
  t.mock.method(Date,'now',()=>wall);
  t.mock.method(global,'setInterval',fn=>{tick=fn;return {unref(){}};});
  const req=[],events=[],delays={},docs=[];
  const context={globalStorageUri:file(path.join(root,'profile')),subscriptions:[]};
  const v={env:{},Uri:{file},Selection:class{},window:{
    showWarningMessage:async()=> 'Reveal',showInformationMessage:async msg=>{events.push(msg);},
    showOpenDialog:async()=>[file(root)],showTextDocument:async document=>v.window.activeTextEditor={document}},
    workspace:{isTrusted:true,textDocuments:docs,async openTextDocument(uri){
      const existing=docs.find(d=>d.fileName===uri.fsPath);
      if(existing)return existing;
      const text=fs.readFileSync(uri.fsPath,'utf8');
      const doc={fileName:uri.fsPath,uri,languageId:'cpp',version:1,getText:()=>text};
      docs.push(doc);return doc;
    }}};
  const state={problem:task('before'),generation:1,selection:1,revision:null};
  const data={state,busy:false,bound:null,title:'Before',scope:1,client:{
    call(){assert.fail('no shared MCP traffic permitted');},
    async api(url,body,timeout,signal){
      req.push({url,body,signal});
      if(url==='/api/private-reader'){
        await delays.reader?.wait;
        if(delays.fail)throw Error('fixture unavailable');
        return snapshot(body,delays.unsupported||req.length<=delays.skip);
      }
      assert.equal(url,'/api/private-samples');
      await delays.samples?.wait;
      const {problem,selection,revision,suite,hash}=body;
      return {source:'kattis',slug:problem.slug,judge:'Kattnip · published samples v1',selection,
        revisionId:revision.id,sha256:revision.sha256,suite,problemRevision:hash,status:'complete',requested:1,
        checks:[{id:'sample-01',kind:'sample',input:'5\n',expected:'5\n',observed:'5\n',diagnostic:'',outcome:'passed'}]};
    }
  }};
  function create(){
    const practice=createPractice({v,context,read:()=>data,select:slug=>events.push('select '+slug),
      end(){},notify(){},fail:e=>events.push(e.message)});
    t.after(()=>practice.dispose());return practice;
  }
  const p=create();
  return {v,p,req,docs,data,delays,events,create,clock:createChallenges({v,context}),tick:()=>tick(),
    advance:ms=>{wall+=ms;},compete:()=>{data.state={...state,problem:task('competing'),generation:2,selection:2};}};
}

test('T03 crossed Follow and account events invalidate unresolved ordinary drafts and challenge loads',async t=>{
  const h=setup(t),pending=pause();h.data.pending=pending.wait;
  const draft=h.p.draft();h.compete();pending.release();
  await assert.rejects(draft,/changed/);
  h.delays.reader=pause();
  const start=h.p.start(30);h.data.scope++;h.delays.reader.release();await start;
  assert.equal(h.clock.active(),undefined);
  assert.deepEqual(h.docs,[]);
});

test('T31 no readable task never starts an empty timer',async t=>{
  const h=setup(t);h.delays.fail=true;
  await assert.rejects(h.p.start(30),/Retry in two seconds/);
  assert.equal(h.clock.active(),undefined);
  assert.equal(h.docs.length,0);
  assert.equal(h.req.length,1);
});

test('T32 hidden statement stays private during competing Follow and sample checking',async t=>{
  const h=setup(t);await h.p.start(60);
  const c=h.clock.active();
  assert.equal(c.minutes,60);
  assert.equal(h.p.fields().reader.title,'Timed challenge');
  assert.deepEqual(h.p.fields().reader.samples,[{label:'Sample 1',input:'5\n',expected:'5\n'}]);
  const id=h.p.matched().id;h.compete();
  assert.equal(h.p.matched().id,id);
  await h.p.check();
  assert.equal(h.p.fields().privateCheck,'1/1 local samples');
  const view=JSON.stringify(h.p.fields());
  for(const secret of [c.title,'"'+c.slug+'"',c.problem.url,'Hidden owner',h.docs[0].fileName])
    assert.equal(view.includes(secret),false,secret);
  assert.deepEqual(h.req.map(r=>r.url),['/api/private-reader','/api/private-samples']);
  assert.equal(h.req[0].body.selection,h.req[1].body.selection);
  assert.throws(()=>privateReader(h.data.client).api('/mcp'),/Unavailable/);
  await h.p.finish('reveal');
  assert.equal(h.data.state.problem.slug,'competing');
  assert.equal(h.events.some(event=>event.startsWith('select ')),false);
  assert.equal(h.clock.active(),undefined);
});

test('T32 reject title banners and metadata containing identity or destination',()=>{
  const page=snapshot({problem:task('secret'),selection:1});
  page.metadata.push({label:'Time limit • secret',value:page.url},{label:'Memory limit',value:page.title});
  const view=JSON.stringify(conceal(page));
  assert.doesNotMatch(view,/secret|The hidden task/);
  page.blocks.push({kind:'heading',text:page.title});assert.equal(conceal(page),undefined);
  page.blocks.pop();page.blocks.push({kind:'diagram',text:'Figure',src:'ignored'});
  assert.equal(conceal(page),undefined);
});

test('T33 simulated timer expires while a restarted reader is waiting',async t=>{
  const h=setup(t);await h.p.start(30);h.p.pause();
  const other=h.create();h.delays.reader=pause();other.watch();
  h.advance(30*60000);h.tick();await flush();
  const expiredAtBoundary=h.clock.active()?.expired;
  h.delays.reader.release();await flush();
  assert.ok(expiredAtBoundary,'expiry was blocked by the pending statement');
  assert.equal(other.fields().challenge.expired,true);
  assert.equal(other.fields().problem.slug,'challenge');
  await other.finish('reveal');
  assert.equal(other.hidden,undefined);
});

test('T33 delayed resume cannot activate after the local client or account changes',async t=>{
  const h=setup(t);await h.p.start(30);h.p.pause();
  const other=h.create();h.delays.reader=pause();other.watch();
  h.data.client={...h.data.client};h.data.scope++;
  h.delays.reader.release();await flush();
  assert.equal(other.fields().challenge?.loaded===true,false);
});

test('T34 reveal cancels delayed private sample result and preserves source',async t=>{
  const h=setup(t);await h.p.start(120);
  h.delays.samples=pause();const check=h.p.check();
  await h.p.finish('reveal');
  h.delays.samples.release();await check;
  assert.ok(h.req.at(-1).signal.aborted);
  assert.equal(h.p.fields().privateCheck,undefined);
  assert.equal(h.p.hidden,undefined);
  assert.equal(fs.readFileSync(h.docs[0].fileName,'utf8'),h.docs[0].getText());
});

test('T32 restart reopens the anonymous attempt exclusively by active opaque ID',async t=>{
  const h=setup(t);await h.p.start(30);
  const id=h.p.matched().id;
  h.p.pause();h.data.state={...h.data.state,problem:h.clock.active().problem};
  assert.equal(h.p.matched(),undefined);
  const other=h.create();other.watch();await flush();
  assert.equal(other.matched().id,id);
  assert.equal(other.fields().challenge.loaded,true);
  assert.deepEqual(other.fields().problem,{source:'kattis',title:'Timed challenge',slug:'challenge'});
  assert.equal(h.docs.length,1);
});

test('C02 eight outages stop after one read per batch and preserve ordinary rotation on recovery',async t=>{
  const h=setup(t),{p,delays}=h;
  const pool=p.dashboard.candidates(),cold=p.dashboard.snapshot().suggestions;
  delays.fail=true;
  for(let i=1;i<=8;i++){
    await assert.rejects(p.start(30),/Retry in two seconds/);
    await assert.rejects(p.start(30),/temporarily unavailable/);
    assert.equal(h.req.length,i);
    assert.deepEqual(p.dashboard.candidates(),pool);
    assert.deepEqual(p.dashboard.snapshot().suggestions,cold);
    assert.equal(h.clock.active(),undefined);
    h.advance(2001);
  }
  delays.fail=false;
  await p.start(30);
  assert.equal(h.req.length,9);
  assert.equal(h.clock.active().deadline-h.clock.active().start,1800000);
  console.log('C02',pool.length,'unseen before and after 8 outages, ordinary picks',cold.length,'recovered on request 9');
});
for(const minutes of [30,60,120]){
  test('C03 '+minutes+' min unsupported examples never spend time or mark tasks seen',async t=>{
    const h=setup(t),pool=h.p.dashboard.candidates();
    h.delays.unsupported=true;
    await assert.rejects(h.p.start(minutes),/No checkable/);
    assert.equal(h.clock.active(),undefined);assert.deepEqual(h.clock.seen(),[]);
    assert.equal(h.docs.length,0);assert.deepEqual(h.p.dashboard.candidates(),pool);
    assert.equal(h.p.dashboard.snapshot().suggestions.length,8);
    h.delays.unsupported=false;
    h.delays.skip=6;
    await h.p.start(minutes);
    assert.equal(h.clock.active().deadline-h.clock.active().start,minutes*60000);
    assert.equal(h.req.length,7);
    assert.equal(h.docs.length,1);
    assert.equal(h.clock.seen().length,1);
    await h.p.check();
    assert.equal(h.p.fields().privateCheck,'1/1 local samples');
  });
}

test('020 C1 reconnect keeps one anonymous attempt and original deadline until expiry',async t=>{
  const h=setup(t);await h.p.start(30);const first=h.clock.active();
  h.p.pause();h.advance(18000);h.p.watch();await flush();await flush();
  const live=h.clock.active();
  assert.equal(live.id,first.id);assert.equal(live.deadline,first.deadline);
  assert.equal(live.attemptId,first.attemptId);assert.equal(h.docs.length,1);
  assert.ok(live.remaining<=first.remaining-18000);h.advance(live.deadline-Date.now()+1);h.tick();await flush();
  assert.equal(h.clock.active()?.expired,true);assert.equal(h.p.fields().problem.slug,'challenge');
  await h.p.finish('reveal');assert.equal(h.clock.active(),undefined);
});
for(const minutes of [30,60,120])test('020 C2 unavailable checker blocks '+minutes+' then recovers',async t=>{
  const h=setup(t);h.data.client.runnerReady=false;
  await assert.rejects(h.p.start(minutes),/unavailable/);
  assert.equal(h.docs.length,0);assert.equal(h.clock.active(),undefined);assert.deepEqual(h.clock.seen(),[]);
  h.data.client.runnerReady=true;await h.p.start(minutes);const c=h.clock.active();
  assert.equal(c.minutes,minutes);assert.ok(c.statementHash);
  h.data.client.runnerReady=false;
  await assert.rejects(h.p.check(),/unavailable/);assert.equal(h.p.measured(),undefined);
  h.data.client.runnerReady=true;await h.p.check();assert.equal(h.p.fields().privateCheck,'1/1 local samples');
});
test('020 C3 late owner solves exclude all queued choices before draft or clock',async t=>{
  const h=setup(t),pool=h.p.dashboard.candidates();
  assert.ok(pool.length>=113);
  h.delays.reader=pause();const launch=h.p.start(30);
  await flush();assert.equal(h.req.length,1);
  h.data.account={username:'alpha',verified:true,history:pool.map((r,i)=>({slug:r.slug,id:String(500000+i),status:'Accepted'}))};
  h.delays.reader.release();await assert.rejects(launch,/Eligibility changed/);
  assert.equal(h.clock.active(),undefined);assert.equal(h.docs.length,0);assert.equal(h.p.dashboard.candidates().length,0);
  assert.equal(h.p.dashboard.snapshot().exhausted,true);
  await assert.rejects(h.p.start(60),/catalog are solved/);
});
test('020 C4 anonymous headings and changed revision on restart',async t=>{
  const h=setup(t);await h.p.start(60);const c=h.clock.active();h.p.pause();
  for(const text of ['Number Puzzle','Problem B. Number Puzzle','Kattis ID — numberpuzzle','Problem ID: numberpuzzle']){
    const page=snapshot({problem:task('numberpuzzle'),selection:1});
    page.title='Number Puzzle';page.blocks[0].text=text;assert.equal(conceal(page),undefined);
  }
  const live=h.create();h.delays.unsupported=true;live.watch();await flush();await flush();
  assert.match(h.events.at(-1),/statement changed/);assert.equal(live.fields().challenge.loaded,false);
  assert.equal(h.clock.active().deadline,c.deadline);assert.equal(h.docs.length,1);
  h.delays.unsupported=false;await live.retry();assert.equal(live.fields().challenge.loaded,true);
});
test('020 C1 real elapsed checkpoint carries through pause and reconnect',async t=>{
  const h=setup(t);Date.now.mock.restore();
  await h.p.start(30);
  const first=h.clock.active();h.p.pause();
  await new Promise(resolve=>setTimeout(resolve,1100));
  h.p.watch();await flush();await flush();
  const current=h.clock.active();
  assert.equal(current.id,first.id);assert.equal(current.deadline,first.deadline);
  assert.equal(h.docs.length,1);assert.ok(first.remaining-current.remaining>=1000);
  console.log('C1 real elapsed checkpoint',first.remaining-current.remaining,'ms, one anonymous file, unchanged deadline');
});

test('C3 solve during editor opening, retry or restart must never start solved clock',async t=>{
  const h=setup(t);
  const old=h.v.window.showTextDocument;
  let trigger=true;
  h.v.window.showTextDocument=async doc=>{
    if(trigger){
      trigger=false;
      const slug=h.req[0].body.problem.slug;
      h.data.account={verified:true,username:'fixture',history:[{id:'5012001',slug,status:'Accepted'}]};
    }
    return old(doc);
  };
  await assert.rejects(h.p.start(30));
  const pending=h.clock.active();
  assert.ok(pending?.unstarted&&!pending.deadline);
  h.p.pause();const restart=h.create();restart.watch();
  await flush();await flush();
  await assert.rejects(restart.retry(),/Eligibility changed/);
  const row=h.clock.active();
  assert.equal(row.id,pending.id);assert.equal(h.docs.length,1);assert.equal(restart.fields().challenge.loaded,false);
  assert(!row?.deadline,'Solved task got a timer on interrupted recovery');
});

test('C4 conceal isolated banners inside bold paragraphs or single-cell tables',()=>{
  const page=snapshot({problem:task('numberpuzzle'),selection:99});
  page.title='Number Puzzle';
  for(const kind of ['paragraph','pre']){
    for(const text of ['Problem C. Number Puzzle','Problem D. Number\nPuzzle','Task 12 — Number Puzzle','Number Puzzle','Kattis ID — numberpuzzle'])
      assert.equal(conceal({...page,blocks:[{kind,text},...page.blocks]}),undefined);
    assert.ok(conceal({...page,blocks:[{kind,text:'The first line contains one number.'},...page.blocks]}));
  }
});
