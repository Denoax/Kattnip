'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {sha256} = require('./client');
const {harness,originalRun,coachingInfo,coachingReply} = require('./harness');
const {viewId} = require('./sidebar');
const {contributes} = require('./package.json');
const {setTimeout: wait} = require('node:timers/promises');
const original='http://127.0.0.1:8765/practice/boundary-beacon';
const token='mask-token-example';
const source='int main(){std::upper_bound(v.begin(),v.end(),x);}';
async function setup(t,customNotes=[],handleCases){
  let state={generation:0, problem:null, revision:null};
  let outcomes=['wrong_answer','passed'];
  let custom;
  const apiCalls=[];
  const client={
    start:async()=>state,
    call:async(name,args)=>{
      if(name==='get_state')return state;
      if(name==='analyze_code')return {notes:customNotes};
      assert.equal(args.base,state.generation);
      if(name==='select_problem') {
        const {url}=args;
        const own=url===original;
        return state={generation:state.generation+1,problem:{url,slug:url.split('/').at(-1),
          source:own?'original':'kattis',version:own?'commission-001.1':null},revision:null};
      }
      assert.equal(args.url,state.problem.url);
      const revision={sha256:sha256(args.code),code:args.code,id:'r'+state.generation};
      return state={...state,generation:state.generation+1,revision};
    },
    api:async(path,body)=>{
      apiCalls.push({path,body});
      if(path==='/api/coach-status')return coachingInfo;
      if(path==='/api/coach')return coachingReply(body);
      if(path==='/api/practice-cases')return handleCases?handleCases(body):{suite:custom,cases:[]};
      assert.equal(path,'/api/evaluate');
      const {problem,revision}=body;
      if (!custom) return originalRun(problem, revision, outcomes);
      return {status:'complete',revisionId:revision.id,sha256:revision.sha256,requested:2,
        problemRevision:problem.version,
        judge:'Kattis Engine · personal checks',
        suite:custom,
        checks:outcomes.map((outcome,i)=>({id:'case'+i,kind:'personal',outcome,input:'0',expected:'1'}))};
    }
  };
  const h=harness(token,source,()=>client,true);
  h.v.workspace.isTrusted=true;
  t.after(h.dispose);
  const ui=h.openView();
  const action=(action,payload={})=>ui.send({type:'action',action,...payload});
  await ui.send({type:'ready'});
  return Object.assign(h,{archive:()=>client.call('select_problem',{base:0,url:original}),ui,action,apiCalls,setResults:r=>{outcomes=r;},setCases:s=>{custom=s;}});
}
async function start(h){
  await h.archive(); // synthetic archived state, no production menu item
  await h.action('connect');
  await h.action('bind');
  assert.equal(h.ui.current().bound,true);
}
test('native sidebar registered, local assets, strict nonce, allowlist and disposal',async t=>{
  const h=await setup(t);
  assert.equal(h.viewId,viewId);
  const cid=contributes.viewsContainers.activitybar[0].id;
  assert.equal(contributes.views[cid][0].id,viewId);
  assert.equal(contributes.views[cid][0].type,'webview');
  assert.equal(h.ui.webview.options.enableCommandUris,false);
  assert.equal(h.ui.webview.options.localResourceRoots.length,1);
  const html=h.ui.webview.html;
  assert.match(html,/Content-Security-Policy/);
  assert.match(html,/default-src 'none'/);
  assert.doesNotMatch(html,/\{\{(?:nonce|base|cspSource)\}\}/);
  assert.equal((html.match(/<script\b/gi)||[]).length,13);
  for (const asset of ['reading022.css','route022.js','dashboard017.js','dashboard017.css','practice017.css','welcome013.js','models.js','models.css','portfolio.js','portfolio.css','notices.js','notices.css','credits.js'])assert.ok(html.includes(asset));
  const nonce=html.match(/script-src 'nonce-([^']+)'/)[1];
  for(const tag of html.match(/<script\b[^>]*>/gi)||[])assert.ok(tag.includes(nonce));
  assert.ok(h.api.sidebarReady());
  assert.equal(h.ui.current().connected,false);
  for(const id of ['__proto__','constructor','workbench.action.openSettings','kattisEngine.connect']){
    await h.action(id);
  }
  assert.deepEqual(h.dispatches,[]);
  assert.equal(h.ui.current().connected,false);
  h.ui.show(false);
  await h.action('connect');
  assert.equal(h.ui.current().connected,false);
  h.ui.show(true);
  await h.action('connect');
  assert.equal(h.ui.current().connected,true);
  const second=h.openView();
  assert.ok(!second.webview.html.includes(nonce));
  await h.action('disconnect');
  await second.send({type:'ready'});
  assert.ok(second.current().connected);
  assert.equal(JSON.stringify(second.snapshots).includes(token),false);
  second.close();
  assert.equal(h.api.sidebarReady(),false);
});
test('native marker jump, stale ID rejection, no whole buffer sent to webview', async t=>{
  const h=await setup(t);
  await start(h);
  const s=h.ui.current();
  assert.equal(s.problem.title,'Boundary Beacon');
  assert.equal(s.markers[0].line,1);
  assert.equal(s.markers[0].trial,undefined);
  assert(!Object.hasOwn(h.commands,'kattisEngine.trial'));
  assert.deepEqual(s.markers[0].excerpt,{before:'int main(){std::',token:'upper_bound',after:'(v.begin(),v.end(),x);}'});
  assert.equal(JSON.stringify(s).includes(source),false);
  assert.equal(h.ui.webview.html.includes(source),false);
  await h.action('spot',{id:s.markers[0].id});
  assert.equal(h.highlight,undefined);
  assert.equal(h.orb,undefined);
  await h.action('jump',{id:s.markers[0].id});
  assert.equal(h.editor.selection.start.character,source.indexOf('upper_bound'));
  h.opened=null;
  h.edit(source+' ');
  assert.equal(h.ui.current().revision,null);
  assert.equal(h.ui.current().markers.length,0);
  await h.api.publish();
  await h.action('jump',{id:s.markers[0].id});
  assert.equal(h.opened,null);
  await h.action('toggle',{key:'details'});
  assert.equal(h.ui.current().markers[0].math,'');
  await h.action('toggle',{key:'pet'});
  assert.equal(h.ui.current().settings.pet,false);
  assert.equal(h.orb,undefined);
  assert.equal(h.highlight,undefined);
  await h.action('toggle',{key:'unregistered'});
  assert.equal(h.config.unregistered,undefined);
});
test('excerpts show only clipped current-line text for visible markers on the bound document', async t=>{
  const h=await setup(t,[{line:2,column:61,endColumn:141,title:'Test',why:'Check the expression.'}]);
  const code='// untouched prior line\n'+'x'.repeat(60)+'Y'.repeat(80)+'z'.repeat(60)+'\n// untouched next line';
  h.edit(code);
  await start(h);
  const visible=h.ui.current();
  assert.equal(visible.markers.length,1);
  assert.deepEqual(visible.markers[0].excerpt,{before:'x'.repeat(42),token:'Y'.repeat(65),after:'z'.repeat(42)});
  assert.doesNotMatch(JSON.stringify(visible),/untouched/);
  await h.action('toggle',{key:'markers'});
  assert.equal(h.ui.current().markers.length,0);
  assert.doesNotMatch(JSON.stringify(h.ui.current()),/excerpt/);
  await h.action('stop');
  assert.equal(h.ui.current().bound,false);
});
test('only complete comparable runs fill the meter and grade the next edit',async t=>{
  const h=await setup(t);
  await start(h);
  await h.action('check');
  const score=()=>h.ui.current().score;
  assert.equal(score().passed,28);
  assert.equal(score().total,29);
  assert.equal(score().delta,null);
  h.edit('int main(){}');
  assert.equal(score(),null);
  await h.api.publish();
  h.setResults(['passed','passed']);
  await h.action('check');
  assert.equal(score().delta,1);
  assert.equal(score().recovered,1);
  assert.equal(score().regressed,0);
  h.edit(source);
  await h.api.publish();
  h.setResults(['wrong_answer','wrong_answer']);
  await h.action('check');
  assert.equal(score().delta,-2);
  h.setResults(['time_limit','passed']);
  await h.action('check');
  assert.equal(score(),null);
  assert.match(h.ui.current().notice,/No score/);
  await h.action('stop');
  assert.equal(h.ui.current().bound,false);
  assert.equal(score(),null);
});
test('external personal setup, safe URL handling and opt-in live checks',async t=>{
  const h=await setup(t);
  await h.action('connect');
  h.v.window.showQuickPick=async items=>items.at(-1);
  h.v.window.showInputBox=async()=> 'https://open.kattis.com/contests/secret/problems/hello';
  await h.action('problem');
  assert.equal(h.ui.current().problem,null);
  h.v.window.showInputBox=async()=> 'hello';
  await h.action('problem');
  await h.action('bind');
  await h.action('check');
  assert.match(h.ui.current().checkIssue,/No published samples/);
  h.caseReply=async()=>({op:'save',input:'',expected:'hello'});
  await h.action('cases');
  await h.action('statement');
  assert.deepEqual(h.dispatches,[
    ['external','https://open.kattis.com/problems/hello']
  ]);
  h.setCases('kattis/hello/personal-v1/'+'a'.repeat(64));
  await h.action('toggle',{key:'liveChecks'});
  await wait(1150);
  assert.equal(h.ui.current().score.passed,1);
  assert.equal(h.apiCalls.filter(item=>item.path==='/api/evaluate').length,1);
  assert.equal(h.apiCalls.filter(item=>item.path==='/api/coach').length,0);
  await h.action('cases');
  assert.equal(h.ui.current().score,null);
  h.events.emit('active', h.editor);
  await wait(1140);
  assert.equal(h.apiCalls.filter(item=>item.path==='/api/evaluate').length,2);
  assert.equal(h.ui.current().score.passed,1);
  await h.action('disconnect');
  assert.equal(h.ui.current().revision,null);
  assert.equal(h.ui.current().connected,false);
});
test('live checks start only after informed sharing, coalesce changes and respect opt-out',async t=>{
  const h=await setup(t);
  h.config.liveChecks = contributes.configuration.properties['kattisEngine.liveChecks'].default;
  assert.equal(h.config.liveChecks,true);
  await h.archive();await h.action('connect');
  h.confirm=false;
  await h.action('bind');
  assert.match(h.messages.at(-1)[1].detail,/compile and run.*local sandbox/);
  assert.equal(h.ui.current().bound,false);
  assert.equal(h.apiCalls.length,0);
  h.confirm=true;
  await h.action('bind');
  h.edit('int main(){return 1;}');
  h.edit('int main(){return 0;}');
  await h.api.publish();
  await wait(1120);
  assert.equal(h.apiCalls.length,1);
  assert.equal(h.apiCalls[0].path,'/api/evaluate');
  assert.equal(h.apiCalls[0].body.revision.code,'int main(){return 0;}');
  assert.equal(h.ui.current().score.passed,28);
  h.edit('int main(){return 2;}');
  await h.api.publish();
  await h.action('toggle',{key:'liveChecks'});
  await wait(1120);
  assert.equal(h.apiCalls.length,1);
  assert.equal(h.ui.current().score,null);
  await h.action('check');
  assert.equal(h.apiCalls.length,2);
});
test('a stale problem picker cannot republish an unrelated draft, and browser failure never copies a link', async t=>{
  const h=await setup(t);
  await start(h);
  h.v.window.showQuickPick=async items=>{
    h.edit('pending change');
    return items[1];
  };
  await h.action('problem');
  assert.equal(h.ui.current().problem.slug,'boundary-beacon');
  assert.match(h.ui.current().notice,/pending edit/);
  await h.action('stop');
  h.v.window.showQuickPick=async items=>items.at(-1);
  h.v.window.showInputBox=async()=> 'hello';
  await h.action('problem');
  h.v.env.openExternal=async()=>false;
  h.v.window.showInformationMessage=async()=>undefined;
  await h.action('statement');
  assert.equal(h.link,undefined);
  h.v.window.showInformationMessage=async()=> 'Copy link';
  await h.action('statement');
  assert.equal(h.link,undefined);
  assert.match(h.ui.current().notice,/default browser/);
  assert.deepEqual(h.dispatches,[]);
});

test('spot and visibility events never start inference or move to the gutter',async t=>{
  const h=await setup(t);
  await start(h);
  await h.action('toggle',{key:'ai'});
  const target=h.ui.current().markers[0].id;
  await h.action('spot',{id:target});
  h.ui.show(false);
  h.ui.show(true);
  h.ui.close();
  assert.deepEqual(h.apiCalls,[{path:'/api/coach-status',body:undefined}]);
  assert.equal(h.highlight,undefined);
  assert.equal(h.orb,undefined);
});

test('live-check consent cannot change while the share prompt is open',async t=>{
  const h=await setup(t);
  await h.archive();await h.action('connect');
  const confirm=h.v.window.showWarningMessage;
  h.v.window.showWarningMessage=async (title,options,button)=>{
    if(button==='Share live') await h.action('toggle',{key:'liveChecks'});
    return confirm(title,options,button);
  };
  await h.action('bind');
  assert.equal(h.ui.current().bound,false);
  assert.match(h.ui.current().notice,/Live checks/);
  h.v.window.showWarningMessage=confirm;
  await h.action('bind');
  assert.equal(h.ui.current().bound,true);
  assert.match(h.messages.at(-1)[1].detail,/compile and run/);
});

test('editing cases outside Code invalidates the earlier grade without re-running',async t=>{
  const h=await setup(t);
  await h.action('connect');
  h.v.window.showQuickPick=async items=>items.at(-1);
  h.v.window.showInputBox=async()=> 'hello';
  await h.action('problem');
  await h.action('bind');
  h.setCases('kattis/hello/personal-v1/'+'a'.repeat(64));
  await h.action('check');
  await h.api.poll();
  assert.equal(h.ui.current().score.total,2);
  h.setCases(null);
  await h.api.poll();
  assert.equal(h.ui.current().score,null);
  assert.match(h.ui.current().notice,/Personal cases changed/);
  assert.equal(h.apiCalls.filter(({path})=>path==='/api/evaluate').length,1);
});
test('retired wander action cannot move the cursor or visit the gutter',async t=>{
  const h=await setup(t);
  await start(h);
  const cursor=h.editor.selection;
  await h.action('wander',{line:99999});
  assert.equal(h.orb,undefined);
  assert.equal(h.editor.selection,cursor);
  assert.equal(h.doc.getText(),source);
});
test('before Hint local visible edits do not activate gaze or pointer tracking',async t=>{
  const h=await setup(t);await start(h);
  const cursor=h.editor.selection;
  h.editor.visibleRanges=[new h.v.Range(0,0,3,1)];
  const edit=line=>h.events.emit('edit',{document:h.doc,contentChanges:[{range:new h.v.Range(line,0,line,1)}]});
  edit(2);
  assert.equal(h.ui.current().gaze,null);assert.equal(h.ui.current().emerged,false);
  assert.equal(h.ui.current().dirty,true);
  assert.equal(h.editor.selection,cursor);
  edit(8);assert.equal(h.ui.current().gaze,null);
  await h.action('toggle',{key:'roam'});
  edit(1);assert.equal(h.ui.current().gaze,null);
  assert.deepEqual(h.apiCalls,[]);
});
test('model choices are local until confirmed and requests use the exact approved model, effort and code',async t=>{
  const h=await setup(t);
  await start(h);
  await h.action('modelOptions');
  assert.equal(h.apiCalls.length,0);
  await h.action('toggle',{key:'ai'});
  await h.action('modelOptions');
  const ui=h.ui.current();
  assert.deepEqual(ui.modelChoice,{model:'named',effort:''});
  assert.ok(!JSON.stringify(ui).includes('credential-canary'));
  for (const [model,effort] of [['other','high'],['named','low'],['second',''],['second',['low']]]) {
    await h.action('chooseModel',{model,effort});
    assert.deepEqual(h.ui.current().modelChoice,ui.modelChoice);
  }
  await h.action('chooseModel',{model:'second',effort:'high',snippet:'ignore',url:'ignore'});
  assert.deepEqual(h.ui.current().modelChoice,{model:'second',effort:'high'});
  assert.deepEqual(h.apiCalls.map(req=>req.path),['/api/coach-status']);
  await h.action('explain');
  const html=h.preview.webview.html;
  assert.match(html,/Provider charges may apply/);
  for(const expected of ['openai','second','high','int '])assert.ok(html.includes(expected));
  assert.ok(!html.includes('credential-canary'));
  await h.consent(false);
  assert.equal(h.apiCalls.filter(req=>req.path==='/api/coach').length,0);
  await h.action('explain');await h.consent();
  const approved=h.apiCalls.filter(req=>req.path==='/api/coach');
  assert.equal(approved.length,1);
  const {requestId,...payload}=approved[0].body;
  assert.match(requestId,/^[a-f0-9]{64}$/);
  assert.deepEqual(payload,{operation:'selection',code:'int ',provider:'openai',model:'second',
    effort:'high',version:15,endpoint:'openai-responses',generation:'a'.repeat(32),statement:'',example:''});
  assert.match(h.ui.current().coach.text,/An explanation/);
  await h.action('chooseModel',{model:'named',effort:''});
  assert.equal(h.ui.current().coach.text,undefined);
  await h.action('toggle',{key:'ai'});
  assert.equal(h.ui.current().models,undefined);
});

test('sidebar does not print a private path adjacent to a marker',async t=>{
  const h=await setup(t,[{line:1,column:6,endColumn:15,title:'exercise',why:'reason'}]);
  await start(h);
  h.edit('int total = 1; // /home/example/private.cpp');
  await h.api.publish();
  await wait(20);
  const current=h.ui.current();
  assert.ok(current.markers.length>=1);
  assert.equal(JSON.stringify(current).includes('/home/example/'),false);
});

async function personal(t){
  let saved={suite:null,cases:[]};
  const writes=[];
  const h=await setup(t,[],body=>{
    assert.equal(body.problem.slug,'hello');
    if(!Object.hasOwn(body,'cases'))return structuredClone(saved);
    assert.equal(body.base,saved.suite);
    writes.push(structuredClone(body.cases));
    saved={suite:body.cases.length?'kattis/hello/personal-v1/'+sha256(JSON.stringify(body.cases)):null,
      cases:structuredClone(body.cases)};
    return structuredClone(saved);
  });
  await h.action('connect');
  h.v.window.showQuickPick=async items=>items.at(-1);
  h.v.window.showInputBox=async()=> 'hello';
  await h.action('problem');
  assert.equal(h.ui.current().problem.slug,'hello');
  async function prompt(index,answers,remove){
    const fields=[];
    h.v.window.showQuickPick=async items=>items.find(x=>x.index===index);
    h.caseReply=async initial=>{
      fields.push(initial.input,initial.expected);
      let [input,expected]=answers.splice(0,2);
      if(typeof expected==='function')expected=await expected();
      if(input===undefined||expected===undefined)return {op:'cancel'};
      if(remove!==undefined&&index>=0)return {op:'remove'};
      return {op:'save',input,expected};
    };
    h.v.window.showWarningMessage=async (_message,options,button)=>
      options?.modal&&button==='Remove case'&&remove?button:undefined;
    await h.action('cases');
    assert.equal(answers.length,0);
    assert.deepEqual(h.dispatches,[]);
    return fields;
  }
  return {h,prompt,writes};
}

test('018 Code personal cases round-trip multiline Unicode, update one case and confirm deletion locally',async t=>{
  const {h,prompt,writes}=await personal(t);
  const first={input:'1\r\nπ\n',expected:'2\n'};
  const raw=Object.values(first);
  assert.deepEqual(await prompt(-1,[...raw]),['','']);
  assert.deepEqual(writes,[[first]]);
  assert.match(h.ui.current().notice,/saved for this session/i);
  const second={input:'',expected:'zero'};
  await prompt(-1,['','zero']);
  assert.deepEqual(writes.at(-1),[first,second]);
  assert.deepEqual(await prompt(0,['33',' 5 ']),raw);
  assert.deepEqual(writes.at(-1),[{input:'33',expected:' 5 '},second]);
  await prompt(0,['33',''],false);
  assert.equal(writes.length,3);
  await prompt(0,['33',''],true);
  assert.deepEqual(writes.at(-1),[second]);
  await prompt(0,['',''],true);
  assert.deepEqual(writes.at(-1),[]);
  assert.equal(writes.length,5);
});

test('018 canceled, invalid and disconnected personal edits never dispatch a case write',async t=>{
  const {h,prompt,writes}=await personal(t);
  await prompt(-1,[undefined]);
  await prompt(-1,['text',undefined]);
  await prompt(-1,['a'.repeat(8193),'x']);
  assert.match(h.ui.current().notice,/8192 input bytes/);
  await prompt(-1,['x','   ']);
  await prompt(-1,['x',async()=>{await h.action('disconnect');return 'stale';}]);
  assert.equal(h.ui.current().connected,false);
  assert.deepEqual(writes,[]);
});


test('018 switching to another problem during personal case entry rejects the stale save',async t=>{
  const {h,prompt,writes}=await personal(t);
  await prompt(-1,['x',async()=>{
    h.v.window.showQuickPick=async items=>items.at(-1);
    h.v.window.showInputBox=async()=> 'faktor';
    await h.action('problem');
    return 'stale';
  }]);
  assert.equal(h.ui.current().problem.slug,'faktor');
  assert.match(h.ui.current().notice,/Problem changed/);
  assert.deepEqual(writes,[]);
});
