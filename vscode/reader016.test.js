'use strict';
// Host and webview messages with deterministic delays. The separate
// tests/reader016.py suite exercises HTTP, public reading and the real judge.
const assert = require('node:assert/strict');
const {test} = require('node:test');
const {randomUUID} = require('node:crypto');
const {setImmediate: tick} = require('node:timers/promises');
const {harness} = require('./harness');
const {sha256} = require('./client');
const origin = 'https://open.kattis.com';
const path = slug => origin + '/problems/' + slug;
const digest = obj => sha256(JSON.stringify(obj));
function pause() {
  let release;
  const wait = new Promise(resolve => {release=resolve;});
  return {wait,release};
}
function statement({problem:{slug,url},selection}) {
  const language='en',title=slug==='alpha'?'Real title!':'Another task';
  const metadata=[{label:'Source & License',value:'Fixture'}];
  const blocks=[{kind:'heading',text:'Input'},{kind:'paragraph',text:'Use n ≤ 8.'},
    {kind:'heading',text:'Output'},{kind:'paragraph',text:'Print n.'}];
  const samples=[{label:'Sample 1',input:'',expected:'5\n'}],reason='';
  const hash=digest([origin,slug,url,language,title,metadata,blocks,samples,reason]);
  const suite='kattis/'+slug+'/samples-v1/'+digest([hash,samples]);
  return {origin,slug,url,language,title,metadata,blocks,samples,selection,reason,hash,suite};
}
async function setup(t) {
  let state={generation:1,selection:null,problem:null,revision:null};
  const requests=[],selected=[],delay={};
  function select(slug){
    const selection=state.generation+1;
    state={generation:selection,selection,problem:{source:'kattis',version:null,slug,url:path(slug)},
      revision:state.problem?.slug===slug?state.revision:null};
    return state;
  }
  const client={
    start:async()=>state,
    async call(name,args){
      if(name==='get_state')return state;
      if(name==='analyze_code')return {notes:[]};
      assert.equal(state.generation,args.base);
      if(name==='select_problem'){
        selected.push(args);
        return select(args.url.split('/').at(-1));
      }
      assert.equal(name,'push_revision');
      if(delay.publish)await delay.publish.wait;
      const revision={id:randomUUID(),sha256:sha256(args.code),code:args.code};
      return state={...state,generation:state.generation+1,revision};
    },
    async api(url,body,timeout,signal){
      requests.push({url,body,timeout,signal});
      if(url==='/api/practice-reader'){
        if(delay.reader)await delay.reader.wait;
        if(delay.refuse)throw Error('Public access is unavailable.');
        return statement(body);
      }
      if(url==='/api/practice-cases')return {suite:null,cases:[]};
      if(url==='/api/coach-status')return {enabled:false};
      assert.equal(url,'/api/practice-samples');
      if(delay.judge)await delay.judge.wait;
      const {problem,revision,selection,suite,hash}=body;
      return {source:'kattis',slug:problem.slug,judge:'Kattnip · published samples v1',selection,
        revisionId:revision.id,sha256:revision.sha256,suite,problemRevision:hash,status:'complete',requested:1,
        checks:[{id:'sample-01',kind:'sample',input:'',expected:'5\n',observed:'4\n',diagnostic:'',outcome:'wrong_answer'}]};
    }
  };
  const h=harness('fixture','int main(){}',()=>client,true);
  t.after(h.dispose);
  h.config.pet=false;
  const ui=h.openView();
  const action=action=>ui.send({type:'action',action});
  await ui.send({type:'ready'});
  await action('connect');
  async function choose(value) {
    h.v.window.showQuickPick=async items=>items.at(-1);
    h.v.window.showInputBox=async()=>value;
    await action('problem');await tick();
  }
  const runs=()=>requests.filter(r=>r.url==='/api/practice-samples');
  const reads=()=>requests.filter(r=>r.url==='/api/practice-reader');
  return {...h,ui,current:ui.current,action,choose,select,selected,runs,reads,delay,requests};
}

test('selected once by ID, URL or panel, verified title and all samples without AI or source sharing', async t=>{
  const h=await setup(t);
  await h.choose('alpha');
  assert.equal(h.current().problem.title,'Real title!');
  assert.equal(h.current().reader.samples[0].expected,'5\n');
  assert.equal(h.current().bound,false);
  assert.deepEqual(Object.keys(h.reads()[0].body).sort(),['problem','selection']);
  await h.choose(path('beta')+'/');
  assert.equal(h.current().problem.title,'Another task');
  h.select('alpha');await h.api.poll();await tick();
  assert.equal(h.current().reader.title,'Real title!');
  assert.equal(h.reads().length,3);
  assert.deepEqual(h.selected.map(a=>a.url),[path('alpha'),path('beta')]);
  assert(!h.requests.some(r=>r.url==='/api/coach'));
  assert.match(h.ui.webview.html,/img-src https:\/\/test\.invalid data:/);
  assert.match(h.ui.webview.html,/id="reader"/);
  assert.doesNotMatch(h.ui.webview.html,/Open shared copy|Add public statement|Personal checks/);
});

test('explicit reselect reloads unavailable data on the same slug and preserves an unchanged binding', async t=>{
  const h=await setup(t);h.delay.refuse=true;
  await h.choose('alpha');
  assert.match(h.current().reader.reason,/unavailable/);
  await h.action('bind');
  await h.action('check');
  assert.match(h.current().checkIssue,/unavailable/);
  h.delay.refuse=false;
  await h.choose('alpha');
  assert.equal(h.selected.at(-1).refresh,true);
  assert.equal(h.reads().length,2);
  assert.equal(h.current().reader.title,'Real title!');
  assert(h.current().bound);
  assert(!h.current().checkIssue);
});

test('pending reader blocks runs until the suite arrives. A duplicate click cannot schedule another run', async t=>{
  const h=await setup(t);h.delay.reader=pause();
  await h.choose('alpha');await h.action('bind');
  await h.action('check');
  assert.equal(h.current().checking,false);
  assert.equal(h.current().checkBlocked,'Reading samples.');
  await h.action('check');
  h.delay.reader.release();await tick();
  assert.equal(h.runs().length,0);
  assert.equal(h.current().checkBlocked,undefined);
  await h.action('check');
  assert.equal(h.runs().length,1);
  assert.equal(h.current().checking,false);
  assert.equal(h.current().sampleSuite,true);
  assert.deepEqual(h.current().score.witness,{input:'',expected:'5\n',observed:'4\n'});
});

test('unbound and pending edit checks have a durable message. A completed sync clears obsolete warnings', async t=>{
  const h=await setup(t);await h.choose('alpha');
  await h.action('check');
  assert.equal(h.current().checkBlocked,'Use a C++ file first.');
  h.delay.publish=pause();
  const binding=h.action('bind');await tick();
  await h.action('check');
  assert.match(h.current().checkBlocked,/waiting for the shared revision/i);
  h.delay.publish.release();await binding;
  assert(!h.current().dirty);
  assert(!h.current().checkIssue);
  h.edit('int main(){return 1;}');
  await h.action('check');
  assert.match(h.current().checkBlocked,/waiting for the shared revision/i);
  assert.equal(h.runs().length,0);
  await h.api.publish();
  assert(!h.current().checkIssue);
  await h.action('check');
  assert.equal(h.runs()[0].body.revision.code,h.doc.content);
});

for(const scenario of ['cancel','edit','switch','close'])test(scenario+' during a run prevents late results',async t=>{
  const h=await setup(t);await h.choose('alpha');await h.action('bind');
  h.delay.judge=pause();
  const pending=h.action('check');await tick();
  const signal=h.runs()[0].signal;
  if(scenario==='cancel')await h.action('cancelCheck');
  if(scenario==='edit')h.edit('int main(){return 1;}');
  if(scenario==='switch'){h.select('beta');await h.api.poll();}
  if(scenario==='close')h.events.emit('close',h.doc);
  assert(signal.aborted);
  h.delay.judge.release();await pending;
  assert(!h.current().checking);
  assert(!h.current().score);
  if(scenario==='cancel')assert.match(h.current().checkIssue,/cancelled/i);
  if(scenario==='switch')assert.equal(h.current().problem.slug,'beta');
});

test('reader replies arriving after a switch cannot overwrite the new task',async t=>{
  const h=await setup(t);
  const pending=h.delay.reader=pause();
  await h.choose('alpha');
  h.delay.reader=null;
  await h.choose('beta');
  assert(h.reads()[0].signal.aborted);
  pending.release();await tick();
  assert.equal(h.current().reader.title,'Another task');
  assert.equal(h.current().problem.slug,'beta');
});
