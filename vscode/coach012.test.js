'use strict';
// Exercises the real coaching controller with an in-memory editor and no network.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {createCoach, modelId, safe, validate, ranges} = require('./coaching');
const {sha256} = require('./client');
const {previewHtml} = require('./preview');
const tick = () => new Promise(resolve => setImmediate(resolve));
const fixture = {scope:0,statement:'Count values below x.',example:'3 1\n1 1 3'};
const sample = 'int n = 4;\nfor (auto x : a) n += x;';

class Range {
  constructor(start,end) {
    this.start=start; this.end=this.active=end;
    this.isEmpty=start.line===end.line&&start.character===end.character;
  }
}
function documentFor(text) {
  const lines=text.split('\n');
  return {text,version:1,isClosed:false,lineCount:lines.length,fileName:'/home/example/private.cpp',
    positionAt(offset){
      const parts=text.slice(0,offset).split('\n');
      return {line:parts.length-1,character:parts.at(-1).length};
    },
    offsetAt(p){
      return lines.slice(0,p.line).reduce((n,s)=>n+s.length+1,0)+p.character;
    },
    lineAt(i){
      return {text:lines[i],range:new Range({line:i,character:0},{line:i,character:lines[i].length})};
    },
    getText(range){
      return range?this.text.slice(this.offsetAt(range.start),this.offsetAt(range.end)):this.text;
    },
    range(a,b){return new Range(this.positionAt(a),this.positionAt(b));}
  };
}
function harness(t, text=sample) {
  const doc=documentFor(text);
  const editor={document:doc,selection:doc.range(0,0),visibleRanges:[doc.range(0,text.length)],
    setDecorations(_,ranges){this.painted=ranges;},revealRange(range){this.jump=range;}};
  const win={activeTextEditor:editor,visibleTextEditors:[editor],
    createTextEditorDecorationType:()=>({dispose(){}}),
    createWebviewPanel(id,title,show,options){
      const p={visible:true,options,show,
        webview:{onDidReceiveMessage(fn){p.send=fn;}},
        onDidDispose(fn){this.closed=fn;},onDidChangeViewState(fn){this.visibility=fn;},
        dispose(){this.visible=false;this.closed();},reveal(){this.revealed=true;}};
      h.panels.push(p);
      return p;
    },
    async showTextDocument(d){h.opened=d;return editor;}};
  const state={generation:5,problem:{source:'kattis',slug:'example',
      url:'https://open.kattis.com/problems/example'},
    revision:{code:text,id:'r1',sha256:sha256(text)}};
  const client={
    async call(action){assert.equal(action,'get_state');return h.remote;},
    async api(path,data,ms,signal){
      if(path==='/api/coach-status')return h.status;
      if(path==='/api/practice-cases')return {suite:h.suite};
      assert.equal(path,'/api/coach');
      return new Promise((resolve,reject)=>h.sends.push({data,signal,resolve,reject}));
    }
  };
  const h={doc,editor,win,panels:[],sends:[],remote:state,suite:'suite1',
    status:{enabled:true,endpoint:'ollama-loopback',generation:'0'.repeat(32),
      operations:['selection','hint','review','diagnosis'],provider:'ollama',model:modelId,models:[{model:modelId,efforts:[]}]},
    context:{state,bound:doc,current:true,model:modelId,client,ai:true,look:true},
    get panel(){return this.panels.at(-1);},get snapshot(){return this.coach.snapshot().coach;}};
  h.watch={};
  for(const name of ['onDidChangeWindowState','onDidChangeTextEditorSelection','onDidChangeTextEditorViewColumn'])
    win[name]=fn=>{h.watch[name]=fn;return {dispose(){delete h.watch[name];}};};
  const submissions={getFailure:()=>h.failure,accepted:()=>h.proof,verified:async proof=>proof===h.proof&&h.accountOK?state.revision:undefined};
  const v={window:win,Range,Selection:Range,DecorationRangeBehavior:{},ViewColumn:{Beside:2},
    workspace:{isTrusted:true,openTextDocument:async opts=>documentFor(opts.content)},env:{}};
  h.coach=createCoach({v,read:()=>h.context,notify(){h.views??=[];h.views.push(h.coach.snapshot())},submissions,
    bind:async()=>{h.context.bound=h.opened;},summarize(){throw Error('Unexpected check');}});
  h.act=h.coach.actions;
  h.open=async()=>{await h.act.coachHint();assert.ok(h.panel?.visible);};
  h.send=async(data=fixture)=>{h.panel.send(data);await tick();};
  h.reply=async(delta={})=>{
    const {resolve,data}=h.sends.at(-1);
    resolve({...Object.fromEntries(require('./analysis015').correlation.map(k=>[k,data[k]])),
      question:'What happens at equality?',example:'Try a tiny list.',reasoning:'Trace the condition.',
      anchor:'',elapsedMs:10,...delta});
    await tick();
  };
  t.after(()=>h.coach.dispose());
  return h;
}

test('AI off, gaze, open preview, hide and escape do not dispatch',async t=>{
  const h=harness(t); h.context.ai=false;
  await assert.rejects(h.act.coachHint(),/Enable AI/);
  h.context.ai=true;h.coach.changed(0);
  assert.ok(h.coach.snapshot().gaze);
  await h.open();
  assert.equal(h.panel.show.preserveFocus,true);
  assert.equal(h.panel.options.enableCommandUris,false);
  assert.deepEqual(h.panel.options.localResourceRoots,[]);
  assert.ok(h.panel.webview.html.includes("default-src 'none'"));
  assert.ok(!h.panel.webview.html.includes(h.doc.fileName));
  await h.send({cancel:true});
  await h.open();
  h.panel.visible=false;h.panel.visibility();
  await h.send();
  assert.equal(h.sends.length,0);assert.equal(h.snapshot.busy,false);
});

test('preview safely serializes data and suppresses project paths and private scopes',()=>{
  const html=previewHtml({title:'</script><img src=bad>',statement:'<b>bad</b>',scopes:[]});
  assert.ok(!html.includes('<img src=bad>')&&!html.includes('<b>bad</b>'));
  for(const value of ['/home/example/key','token=local-example','Bearer secret','a'.repeat(43),'x\u202ey'])
    assert.equal(safe(value,100),false);
  const doc=documentFor('// /home/example/key\nint count = 3;');
  const editor={selection:doc.range(0,0)};
  assert.ok(ranges(doc,editor).every(r=>!r.code.includes('/home/')));
  editor.selection=doc.range(0,20);
  assert.throws(()=>ranges(doc,editor),/private/);
});

test('active split selection sets approved scope, even if another split is listed first',async t=>{
  const h=harness(t);
  h.editor.selection=h.doc.range(0,3);
  const split={...h.editor,selection:h.doc.range(4,9)};
  h.win.visibleTextEditors.push(split);h.win.activeTextEditor=split;
  await h.open();await h.send();
  assert.equal(h.sends[0].data.code,sample.slice(4,9));
});

test('partial Unicode selection maps to one exact highlight. Further hints disclose in stages',async t=>{
  const h=harness(t,'// 😀 αβγ count < x;\nint x = 3;');
  const start=h.doc.text.indexOf('α'), end=h.doc.text.indexOf(';');
  h.editor.selection=h.doc.range(start,end);
  await h.open();const panel=h.panel;
  await h.send({...fixture,code:'ignored webview content',model:'unknown',accepted:true});
  panel.send(fixture);
  assert.equal(h.sends.length,1);
  const {data}=h.sends[0];
  assert.equal(data.operation,'hint');
  assert.equal(data.provider,'ollama');assert.equal(data.model,modelId);
  assert.match(data.requestId,/^[a-f0-9]{64}$/);
  assert.equal(data.code,'αβγ count < x');
  assert.deepEqual(Object.keys(data).sort(),['code','example','statement',...require('./analysis015').correlation].sort());
  assert.ok(h.snapshot.busy);assert.equal(h.editor.jump,undefined);
  await h.reply({anchor:'βγ count'});
  assert.equal(h.snapshot.line,1);assert.equal(h.doc.getText(h.editor.painted[0]),'βγ count');
  assert.equal(h.snapshot.text,'What happens at equality?');
  await h.act.coachHint();assert.equal(h.snapshot.text,'Try a tiny list.');
  await h.act.coachHint();assert.equal(h.snapshot.text,'Trace the condition.');
  assert.equal(h.sends.length,1);assert.equal(h.editor.jump,undefined);
  await h.act.coachJump();assert.equal(h.doc.getText(h.editor.jump),'βγ count');
  h.act.coachHide();assert.equal(h.snapshot.text,undefined);assert.deepEqual(h.editor.painted,[]);
});

test('empty source has no fabricated line, repeated anchor and unsubmitted strings fail',async t=>{
  const h=harness(t,'');await h.open();await h.send();await h.reply();
  assert.equal(h.snapshot.line,undefined);assert.equal(h.editor.painted.length,0);
  const data={...h.sends[0].data,code:'abc abc'};
  const valid={operation:'hint',provider:data.provider,model:data.model,requestId:data.requestId,
    question:'Why?',example:'One',reasoning:'Two',anchor:'',elapsedMs:3};
  for(const delta of [{anchor:'abc'},{anchor:'other'},{anchor:'\n'},{question:'Click [x](command:test)?'},
      {example:'<img src=bad>'},{reasoning:'All tests passed'},{elapsedMs:1.5},{elapsedMs:100001},
      {model:'wrong'},{requestId:'stale'},{result:'extra'},{anchor:'a'.repeat(121)}])
    assert.throws(()=>validate({...valid,...delta},data));
});

test('disabled runtime and missing statement cannot send a request',async t=>{
  const h=harness(t);
  h.status.enabled=false;await h.act.coachHint();
  assert.equal(h.panels.length,0);assert.ok(h.snapshot.error);
  h.status.enabled=true;
  for(const d of [{scope:-1},{scope:1.5},{statement:'  '},{statement:'x'.repeat(3001)},
      {example:'x'.repeat(1001)},{example:'/home/example/private'}]){
    await h.open();await h.send({...fixture,...d});assert.equal(h.sends.length,0);
  }
});

test('remote revision or suite change between preview and consent vetoes inference',async t=>{
  const h=harness(t);await h.open();
  h.suite='different';await h.send();
  assert.equal(h.sends.length,0);assert.ok(!h.snapshot.error);
  await h.open();h.remote={...h.remote,generation:6};await h.send();
  assert.equal(h.sends.length,0);assert.ok(!h.snapshot.error);
});

for(const [label,change] of Object.entries({
  edit:h=>{h.doc.version++;h.coach.clear();},
  revoke:h=>{h.context.ai=false;h.coach.clear(true);},
  model:h=>{h.context.model='other';},
  switch:h=>{h.context.state={...h.context.state,generation:6};},
  close:h=>{h.doc.isClosed=true;},
  disconnect:h=>{h.context.client=undefined;},
  suite:h=>{h.suite='changed';}
}))test('late success and failure are discarded on '+label,async t=>{
  for(const fail of [false,true]){
    const h=harness(t);await h.open();await h.send();
    const pending=h.sends[0];
    change(h);await h.coach.checkContext();
    assert.equal(pending.signal.aborted,true);assert.deepEqual(h.editor.painted,[]);
    if(fail){pending.reject(Error('expired'));await tick();}else await h.reply();
    assert.equal(h.snapshot.busy,false);assert.ok(!h.snapshot.error&&!h.snapshot.text);
    assert.equal(h.sends.length,1);
  }
});

test('current malformed response clears focus and reports failure without a second send',async t=>{
  const h=harness(t);await h.open();await h.send();await h.reply({anchor:'invented line'});
  assert.ok(h.snapshot.error);assert.ok(!h.snapshot.busy&&!h.snapshot.text);
  assert.deepEqual(h.editor.painted,[]);assert.equal(h.sends.length,1);
});

test('review requires a host receipt and account verification for this exact revision',async t=>{
  const h=harness(t);await h.act.coachReview();assert.equal(h.panels.length,0);
  h.proof=Object.freeze({receipt:'fixture',verdict:16,digest:h.remote.revision.sha256});
  await h.act.coachReview();assert.equal(h.panels.length,0);
  h.accountOK=true;await h.act.coachReview();assert.ok(h.panel.visible);
  h.accountOK=false;await h.send();assert.equal(h.sends.length,0);
  h.accountOK=true;await h.act.coachReview();await h.send();
  assert.equal(h.sends[0].data.operation,'review');
  assert.ok(!JSON.stringify(h.sends[0].data).includes('receipt'));
  await h.reply();assert.equal(h.snapshot.canRewrite,true);assert.equal(h.snapshot.canReview,false);
  await h.act.coachReview();assert.equal(h.sends.length,1);
  const original=h.doc.text;await h.act.coachRewrite();
  assert.notEqual(h.opened,h.doc);assert.equal(h.opened.getText(),original);
  assert.equal(h.doc.text,original);
});

test('disposing, hiding or revoking an open consent invalidates even a late panel reply',async t=>{
  for (const stop of [h=>h.panel.dispose(),h=>{h.panel.visible=false;h.panel.visibility();},
    h=>{h.context.ai=false;h.coach.clear(true);},h=>h.coach.dispose()]) {
    const h=harness(t);await h.open();
    const old=h.panel; stop(h); old.send(fixture);await tick();
    assert.equal(h.sends.length,0);assert.equal(old.visible,false);
    assert.equal(h.snapshot.busy,false);assert.ok(!h.snapshot.error);
  }
});

test('cancelled status and preflight reads cannot create a stale preview or start inference',async t=>{
  const h=harness(t);let finish;
  const original=h.context.client.api;
  h.context.client.api=()=>new Promise(resolve=>{finish=resolve;});
  const opening=h.act.coachHint();
  h.act.coachCancel();finish(h.status);await opening;
  assert.equal(h.panels.length,0);
  h.context.client.api=original;
  await h.open();
  h.context.client.call=()=>new Promise(resolve=>{finish=resolve;});
  h.panel.send(fixture);
  h.context.ai=false; h.coach.clear(true);
  finish(h.remote);await tick();
  assert.equal(h.sends.length,0);assert.ok(!h.snapshot.busy&&!h.snapshot.error);
});

test('switching panes on the same document aborts the old hint and blocks its late error',async t=>{
  const h=harness(t);await h.open();await h.send();
  const split={...h.editor};h.win.visibleTextEditors.push(split);h.win.activeTextEditor=split;
  h.coach.moved(split);
  assert.equal(h.sends[0].signal.aborted,true);
  h.sends[0].reject(Error('old'));await tick();
  assert.ok(!h.snapshot.busy&&!h.snapshot.error&&!h.snapshot.text);
});

test('a delayed request cannot clear the next valid result or reuse consent',async t=>{
  const h=harness(t);await h.open();await h.send();
  const old=h.sends[0];h.act.coachCancel();await h.open();await h.send();
  assert.equal(old.signal.aborted,true);
  assert.notEqual(old.data.requestId,h.sends[1].data.requestId);
  await h.reply();const current=h.snapshot.text;
  old.reject(Error('late failure'));await tick();
  assert.equal(h.snapshot.text,current);assert.ok(current&&!h.snapshot.error);
  assert.equal(h.sends.length,2);
});

test('a disposed host aborts a pending request, drops late content and clears highlights',async t=>{
  const h=harness(t);await h.open();await h.send();
  h.coach.dispose();
  assert.equal(h.sends[0].signal.aborted,true);
  await h.reply({anchor:'int n'});
  assert.ok(!h.snapshot.busy&&!h.snapshot.text&&!h.snapshot.error);
  assert.deepEqual(h.editor.painted,[]);
});

test('selected, whole, narrower and empty scopes only send host-authorized text',async t=>{
  const h=harness(t);
  h.editor.selection=h.doc.range(4,5);
  const choices=ranges(h.doc,h.editor);
  assert.deepEqual(choices.map(s=>s.code),['n',sample,'int n = 4;','']);
  for(let i=0;i<choices.length;i++){
    await h.open();
    await h.send({...fixture,scope:i,code:'not an authorized document',url:'https://example.invalid/'});
    assert.equal(h.sends.at(-1).data.code,choices[i].code);
    h.act.coachCancel();
  }
  assert.equal(h.sends.length,choices.length);
});

test('private failed input and unrelated draft lines never reach the preview',async t=>{
  const h=harness(t,'int n = 4;\n// account_id=synthetic');
  h.editor.selection=h.doc.range(0,3);h.context.sample='/home/private/fixture';
  await h.open();
  assert.ok(!h.panel.webview.html.includes('account_id=synthetic'));
  assert.ok(!h.panel.webview.html.includes('/home/private/fixture'));
  await h.send();assert.equal(h.sends[0].data.code,'int');
});

test('malformed panel messages and stale source byte changes never send',async t=>{
  const h=harness(t);
  for(const message of [null,[],{},true,{scope:0,statement:{},example:''},
      {scope:'0',statement:'Count',example:''},{scope:0,statement:'Count',example:3}]){
    await h.open();await h.send(message);assert.equal(h.sends.length,0);
  }
  await h.open();h.doc.text+=' ';await h.send();
  assert.equal(h.sends.length,0);
});

test('malformed local replies cannot retain stale results, partial state or error text',async t=>{
  const h=harness(t);
  for(const value of [undefined,null,[],{},false,{question:'malformed answer'}]){
    await h.open();await h.send();h.sends.at(-1).resolve(value);await tick();
    assert.ok(!h.snapshot.busy&&!h.snapshot.text);
    assert.ok(h.snapshot.error&&!h.snapshot.error.includes('malformed answer'));
    assert.deepEqual(h.editor.painted,[]);
  }
});

test('changing the verified account after approval prevents a review result and a rewrite',async t=>{
  const h=harness(t);h.proof={receipt:'synthetic'};h.accountOK=true;
  await h.act.coachReview();await h.send();h.accountOK=false;await h.reply();
  assert.equal(h.snapshot.canRewrite,false);assert.ok(!h.snapshot.text&&!h.snapshot.error);
  await h.act.coachRewrite();assert.equal(h.opened,undefined);
});

test('Boundary exercise preserves actual model output without canned substitutions',async t=>{
  const h=harness(t);
  const task=require('./catalog.json')['boundary-beacon'];
  h.remote.problem={source:'original',slug:'boundary-beacon',url:'http://127.0.0.1:8765/practice/boundary-beacon',
    version:task.version};
  await h.open();
  await h.send({scope:0,statement:task.statement+'\n'+task.limits,example:'3 1\n1 1 3'});
  await h.reply();
  assert.equal(h.snapshot.text,'What happens at equality?');
  await h.act.coachHint();assert.equal(h.snapshot.text,'Try a tiny list.');
  await h.act.coachHint();assert.equal(h.snapshot.text,'Trace the condition.');
  assert.equal(h.sends.length,1);
});
test('result outside visible lines sends settled gaze',async t=>{
 const h=harness(t); await h.open(); await h.send(); await h.reply({anchor:'int n'});
 const initial=h.views.at(-1).coach;
 assert.equal(typeof initial.y,'number'); assert.equal(initial.line,1);
 h.editor.visibleRanges=[h.doc.range(14,22)];
 h.coach.moved();
 assert.equal(h.snapshot.y,undefined);
 assert.deepEqual(h.editor.painted,[]);
 assert.equal(h.views.at(-1).coach.y,undefined);
});

const {correlation,catalog,allowed}=require('./analysis015');
const {oracle,describe}=require('./reproduce015');
const consent={scope:0,statement:'',example:''};
const report={scope:0,statement:'User-reported verdict · Wrong Answer',note:'',example:''};
const explanation={behavior:'Counts heights.',trace:'Compare 6 and 2.',invariant_and_cost:'Linear scan.',
  experiment_question:'Would equality change the count?',line:1,elapsedMs:11};
function pick(h,start=0,end=5){
  h.editor.selection=h.doc.range(start,end);
  h.watch.onDidChangeTextEditorSelection({textEditor:h.editor});
}
async function answer(h,delta={}){
  const {data,resolve}=h.sends.at(-1);
  resolve({...Object.fromEntries(correlation.map(k=>[k,data[k]])),...explanation,...delta});
  await tick();
}
function earlier(h){
  const code='int area = rows * cols;';
  h.failure={code,slug:h.context.state.problem.slug,digest:sha256(code),receipt:'private-ID',diagnostic:'account=private',
    valid:()=>!!h.eligible,verdict:'Wrong Answer',provenance:'user'};
  h.eligible=true;
}
function hosted(h){
  h.status={...h.status,provider:'anthropic',endpoint:'anthropic-messages',model:'first',models:[
    {model:'first',efforts:['medium']},{model:'second',efforts:['low','high']}]};
  h.context.models=catalog(h.status);h.context.modelChoice={model:'second',effort:'high'};
}
test('015 exact unsaved reversed Unicode and CRLF survive focus transfer and a slow same-task echo',async t=>{
  const text='// account_id=secret\r\nint Δ=2;\r\n// 😀\r\nint after=0;';
  const h=harness(t,text),a=text.indexOf('Δ'),b=text.indexOf('😀')+2;
  h.context.current=false;h.doc.languageId='cpp';h.doc.isDirty=true;
  h.editor.selection=h.doc.range(a,b);h.editor.selection.active=h.editor.selection.start;
  h.watch.onDidChangeTextEditorSelection({textEditor:h.editor});
  h.win.activeTextEditor=undefined;
  h.coach.press('dock-1');assert.equal(h.sends.length,0);
  await h.coach.release('dock-1',true);
  assert.ok(h.panel.visible);
  assert.ok(!h.panel.webview.html.includes('secret')&&!h.panel.webview.html.includes('int after=0;'));
  assert.ok(h.panel.webview.html.includes('Lines 2–3'));
  assert.equal(h.sends.length,0);assert.equal(h.snapshot.busy,false);
  h.context.state={...h.remote,generation:6};
  h.remote={...h.remote,generation:5,revision:{code:'older',id:'r0',sha256:sha256('older')}};
  const panel=h.panel;
  await h.send({...consent,code:text,model:'other',provider:'other'});
  panel.send(consent);await h.coach.release('dock-1',true);
  assert.equal(h.sends.length,1);
  const {data}=h.sends[0];
  assert.equal(data.code,text.slice(a,b));assert.equal(data.statement,'');assert.equal(data.example,'');
  assert.equal(data.operation,'selection');assert.equal(data.version,15);assert.equal(data.endpoint,'ollama-loopback');
  assert.equal(h.snapshot.busy,true);
  const selection=h.editor.selection;
  await answer(h,{line:2});
  assert.equal(h.snapshot.line,3);assert.equal(h.snapshot.busy,false);
  assert.equal(h.snapshot.text,'Counts heights.\n\nCompare 6 and 2.');
  assert.deepEqual(h.editor.painted,[]);
  await h.act.coachNext();assert.equal(h.snapshot.text,'Linear scan.');
  await h.act.coachNext();assert.equal(h.snapshot.text,explanation.experiment_question);
  assert.equal(h.snapshot.more,false);
  await h.act.coachJump();assert.equal(h.doc.getText(h.editor.jump),'// 😀');
  assert.equal(h.editor.selection,selection);assert.equal(h.sends.length,1);
});

test('015 refuse drag, multi-range, missing, unsafe, excessive, disabled, mismatched gesture and pane switch',async t=>{
  for(const mode of ['drag','many','empty','long','secret','off','untrusted','wrong id','split','binding','viewColumn','switch','change']){
    const h=harness(t,mode==='long'?'😀'.repeat(1601):mode==='secret'?'// token=private':'int total=0;');
    if(mode!=='empty')pick(h,0,h.doc.text.length);
    if(mode==='many')h.editor.selections=[h.editor.selection,h.doc.range(0,1)];
    if(mode==='off')h.context.ai=false;
    if(mode==='untrusted')h.doc.languageId='text';
    h.coach.press(42);
    if(mode==='split'){h.win.activeTextEditor={...h.editor};h.win.visibleTextEditors.push(h.win.activeTextEditor);}
    if(mode==='binding')h.context.binding=3;
    if(mode==='viewColumn')h.editor.viewColumn=3;
    if(mode==='switch')h.watch.onDidChangeWindowState({focused:false});
    if(mode==='change')pick(h,0,2);
    await h.coach.release(mode==='wrong id'?41:42,mode!=='drag');
    assert.equal(h.panels.length,0,mode);assert.equal(h.sends.length,0,mode);assert.ok(!h.snapshot.busy,mode);
    if(mode==='long')assert.match(h.snapshot.error,/1,600/);
    if(mode==='many')assert.match(h.snapshot.error,/one range/);
    if(mode==='empty')assert.match(h.snapshot.error,/Select C\+\+/);
  }
});
test('015 keyboard uses single consent, permits exactly 1600 code points and cancels on Escape',async t=>{
  const h=harness(t,'😀'.repeat(1600));
  pick(h,0,h.doc.text.length);await h.act.explainLocal();
  assert.ok(h.panel.visible);await h.send({cancel:true});
  assert.equal(h.sends.length,0);
  await h.act.explainLocal();await h.send(consent);
  assert.equal(h.sends.length,1);assert.equal(h.sends[0].data.code,h.doc.text);
  await h.act.coachCancel();assert.ok(h.sends[0].signal.aborted);assert.ok(!h.snapshot.busy);
});

for(const [name,mutate] of Object.entries({
  edit:h=>h.doc.version++,selection:h=>pick(h,1,4),account:h=>h.context.accountGeneration=2,
  model:h=>h.context.modelChoice={model:'different',effort:''},
  effort:h=>h.context.modelChoice={model:modelId,effort:'max'},permission:h=>h.context.ai=false,
  window:h=>h.watch.onDidChangeWindowState({focused:false}),
  hide:h=>h.coach.clear(),disconnect:h=>h.context.client=undefined,
  group:h=>{h.editor.viewColumn=3;h.watch.onDidChangeTextEditorViewColumn();},
  closed:h=>h.doc.isClosed=true,
  task:h=>h.context.state={...h.remote,problem:{...h.remote.problem,slug:'other'}}
}))test('015 selection rejects delayed success and failure after '+name,async t=>{
  for(const reject of [false,true]){
    const h=harness(t);pick(h);await h.act.explainLocal();await h.send(consent);
    mutate(h);await h.coach.checkContext();assert.ok(h.sends[0].signal.aborted);
    if(reject){h.sends[0].reject(Error('Sensitive'));await tick();}else await answer(h);
    assert.ok(!h.snapshot.busy&&!h.snapshot.error&&!h.snapshot.text);assert.equal(h.sends.length,1);
  }
});
test('015 stale route or unsupported operation never falls back',async t=>{
  const h=harness(t);hosted(h);pick(h);
  assert.ok(allowed(h.context.models,h.context.modelChoice));
  for(const delta of [{provider:'other'},{model:'other'},{endpoint:'http://external'},{generation:'!'},
    {models:[{model:'first',efforts:['minimal']}]},{operations:['chat']}]){
    assert.ok(!catalog({...h.status,...delta}).enabled);
  }
  await h.act.explainLocal();
  h.status.generation='2'.repeat(32);await h.send(consent);assert.equal(h.sends.length,0);
  h.context.models=catalog(h.status);h.status.operations=['hint'];await h.act.explainLocal();
  assert.equal(h.sends.length,0);assert.match(h.snapshot.error,/unavailable/);
});
test('015 all operations use the same approved hosted route, no account, paths or unrelated bytes',async t=>{
  for(const [name,op] of Object.entries({explainLocal:'selection',coachHint:'hint',coachReview:'review',coachDiagnosis:'diagnosis'})){
    const h=harness(t);hosted(h);pick(h);
    if(op==='review'){h.proof={receipt:'private-ID'};h.accountOK=true;}
    if(op==='diagnosis'){earlier(h);h.context.current=false;}
    await h.act[name]();
    assert.match(h.panel.webview.html,/Provider charges may apply/);
    if(op==='diagnosis')assert.match(h.panel.webview.html,/User-reported verdict/);
    await h.send({...(op==='diagnosis'?report:fixture),endpoint:'not-authorized',effort:'low'});
    assert.equal(h.sends.length,1);
    const {data}=h.sends[0];
    assert.equal(data.operation,op);assert.equal(data.model,'second');assert.equal(data.effort,'high');
    assert.equal(data.provider,'anthropic');assert.equal(data.endpoint,'anthropic-messages');
    assert.equal(data.code,op==='diagnosis'?h.failure.code:'int n');
    assert.doesNotMatch(JSON.stringify(data),/private|kattis\.com|receipt/);
    await answer(h);
    if(op==='diagnosis'){assert.match(h.snapshot.text,/Possible cause/);assert.equal(h.snapshot.line,undefined);}
    assert.ok(!h.snapshot.busy&&h.snapshot.text);
  }
});
test('015 unsafe, ungrounded or uncorrelated replies produce no text or highlight',async t=>{
  for(const delta of [{tool_calls:[]},{behavior:'I ran this.'},{trace:'https://bad'},{line:2},{line:-1},
    {behavior:'<script>'},{invariant_and_cost:'[command](command:test)'},{generation:'e'.repeat(32)},{provider:'other'}]){
    const h=harness(t);pick(h);await h.act.explainLocal();await h.send(consent);await answer(h,delta);
    assert.ok(!h.snapshot.text&&!h.snapshot.busy&&!h.snapshot.line&&h.snapshot.error,JSON.stringify(delta));
  }
});

test('015 no diagnosis without matching bytes; cancel, logout and stale receipt suppress late answers',async t=>{
  const h=harness(t);await assert.rejects(h.act.coachDiagnosis(),/Restore/);
  assert.ok(!h.snapshot.canDiagnose&&!h.snapshot.canReproduce);
  earlier(h);h.failure.digest='b'.repeat(64);await assert.rejects(h.act.coachDiagnosis(),/Restore/);
  earlier(h);await h.act.coachDiagnosis();await h.send(report);
  h.act.coachCancel();assert.ok(h.sends[0].signal.aborted);await answer(h);
  assert.ok(!h.snapshot.text);
  await h.act.coachDiagnosis();await h.send(report);h.eligible=false;
  await h.coach.checkContext();assert.ok(h.sends[1].signal.aborted);await answer(h);
  assert.ok(!h.snapshot.text&&!h.snapshot.canDiagnose);
});
test('015 local oracle minimizes over actual mismatches, corrects a bad personal expectation and handles no reproducer',()=>{
  const trial=(input,expected,observed)=>({input,expected,observed,outcome:observed===expected?'passed':'wrong_answer'});
  const checks=[trial('38 24','875','912'),trial('2 3','6','6'),trial('1 2','2','2')];
  assert.equal(oracle('faktor','38 24').expected,'875');
  assert.equal(oracle('faktor','101 24'),undefined);
  assert.equal(oracle('other','38 24'),undefined);
  const result=describe('faktor',{checks},checks,'x');
  assert.match(result,/Input · 2 3/);assert.match(result,/Expected · 5/);assert.match(result,/Observed · 6/);
  assert.match(result,/COCI Faktor/);
  assert.match(describe('faktor',{checks:[checks[2]]},[checks[2]],'x'),/No local reproducer/);
  assert.match(describe('other',{checks},checks,'x'),/unverified/);
});
test('015 optional repro when AI off freezes exact submitted bytes, rejects stale account',async t=>{
  for(const scenario of ['allow','decline','stale']){
    const h=harness(t);earlier(h);h.context.ai=false;h.context.current=false;
    h.win.showWarningMessage=async(_,opts,button)=>scenario==='decline'?undefined:button;
    const cases=[{input:'2 3',expected:'5'}];let runs=0;
    h.context.client.api=async(path,p)=>{
      if(path==='/api/practice-cases')return {suite:'s',cases};
      assert.equal(path,'/api/evaluate');runs++;
      assert.equal(p.revision.code,h.failure.code);assert.equal(p.revision.sha256,h.failure.digest);
      if(scenario==='stale')h.eligible=false;
      return {suite:'s',sha256:p.revision.sha256,revisionId:p.revision.id,checks:[{...cases[0],observed:'6',outcome:'wrong_answer'}]};
    };
    assert.ok(h.snapshot.canReproduce&&!h.snapshot.canDiagnose);await h.act.coachReproduce();
    assert.equal(runs,scenario==='decline'?0:1);assert.equal(h.sends.length,0);
    if(scenario==='allow')assert.match(h.snapshot.localEvidence,/Output mismatch/);else assert.ok(!h.snapshot.localEvidence);
  }
});

test('015 unavailable engine, empty task and missing binding give a single next action',async t=>{
  const h=harness(t);
  pick(h);
  const original=h.context.client;
  h.context.client=undefined;await h.act.explainLocal();
  assert.match(h.snapshot.error,/Connect/);
  h.context.client=original;const p=h.context.state.problem;
  h.context.state.problem=null;await h.act.explainLocal();
  assert.match(h.snapshot.error,/Choose a practice task/);
  h.context.state.problem=p;h.context.bound=undefined;await h.act.explainLocal();
  assert.match(h.snapshot.error,/bind/);
  assert.equal(h.sends.length,0);assert.equal(h.panels.length,0);
});
test('015 comment handles, account fields and links are withheld before preview',async t=>{
  for(const sample of ['// @synthetic','// account = private','// handle: learner','// https://private.invalid']){
    const h=harness(t,sample);pick(h,0,sample.length);await h.act.explainLocal();
    assert.equal(h.sends.length,0);assert.equal(h.panels.length,0);
    assert.match(h.snapshot.error,/private/);
  }
});

test('015 simulation and imported reports never imply an official judge receipt',async t=>{
  for(const provenance of ['simulated','user','official']){
    const h=harness(t);earlier(h);
    delete h.failure.receipt;
    h.failure.provenance=provenance;
    await h.act.coachDiagnosis();
    const html=h.panel.webview.html;
    assert.ok(!html.includes('Judge verdict')&&!html.includes('Submitted C++'));
    assert.match(html,provenance==='simulated'?/Simulated result · Wrong Answer/:/User-reported verdict · Wrong Answer/);
    assert.equal(h.sends.length,0);
  }
});

test('015 simulated report retains host provenance and immutable bytes with only approved learner context',async t=>{
  const h=harness(t);earlier(h);delete h.failure.receipt;h.failure.provenance='simulated';
  const original='Simulated result · Wrong Answer';
  for(const altered of [
    {...report,statement:'Judge verdict · Time Limit Exceeded'},
    {...report,statement:original,note:'// account=private'},
    {...report,statement:original,note:'x'.repeat(3000)}
  ]){
    await h.act.coachDiagnosis();
    await h.send(altered);
    assert.equal(h.sends.length,0);
  }
  await h.act.coachDiagnosis();
  await h.send({...report,statement:original,note:'Check equality.',example:'2 3'});
  assert.equal(h.sends.length,1);
  assert.equal(h.sends[0].data.statement,original+'\nLearner context · Check equality.');
  assert.equal(h.sends[0].data.example,'2 3');
  assert.equal(h.sends[0].data.code,h.failure.code);
});
test('015 report removal immediately cancels preview or transport and clears guidance without polling',async t=>{
  for(const stage of ['preview','pending','result']){
    const h=harness(t);earlier(h);await h.act.coachDiagnosis();
    if(stage!=='preview')await h.send(report);
    if(stage==='result'){await answer(h);assert.ok(h.snapshot.text);}
    h.eligible=false;h.coach.checkReport();
    assert.ok(!h.panel.visible&&!h.snapshot.text&&!h.snapshot.busy);
    if(stage==='pending'){assert.ok(h.sends[0].signal.aborted);await answer(h);}
    if(stage==='preview'){await h.send(report);assert.equal(h.sends.length,0);}
    assert.ok(!h.snapshot.text&&!h.snapshot.error);
  }
});
test('015 switching editor or split group invalidates a pending diagnosis and blocks an unrelated active file',async t=>{
  for(const same of [true,false]){
    const h=harness(t);earlier(h);await h.act.coachDiagnosis();await h.send(report);
    const other={...h.editor,document:same?h.doc:documentFor('int other;'),viewColumn:2};
    h.win.visibleTextEditors.push(other);
    h.win.activeTextEditor=other;h.coach.moved(other);
    assert.ok(h.sends[0].signal.aborted);
    await answer(h);assert.ok(!h.snapshot.text&&!h.snapshot.error&&!h.snapshot.busy);
    if(!same)await assert.rejects(h.act.coachDiagnosis(),/Return to the bound/);
  }
});
test('015 an in-range diagnosis guess is never a source mark, deliberate selection still jumps',async t=>{
  const code='#include <iostream>\n\nint main() {\n    std::cout << "Hello!";\n}\n';
  const h=harness(t,code);earlier(h);
  h.failure={...h.failure,code,digest:sha256(code)};
  await h.act.coachDiagnosis();await h.send(report);
  await answer(h,{line:1,behavior:'The output may omit the second word.'});
  assert.match(h.snapshot.text,/Possible cause/);
  assert.equal(h.snapshot.line,undefined);
  assert.equal(h.coach.focusLine(),undefined);
  await h.act.coachJump();
  assert.equal(h.editor.jump,undefined);
  assert.deepEqual(h.editor.painted,[]);
  h.act.coachHide();
  const start=code.indexOf('std::cout'),end=code.indexOf(';')+1;
  pick(h,start,end);
  await h.act.explainLocal();await h.send(consent);
  await answer(h,{line:1,behavior:'This writes the short greeting.'});
  assert.equal(h.snapshot.line,4);
  await h.act.coachJump();
  assert.equal(h.editor.jump.start.line,3);
  assert.equal(h.doc.getText(h.editor.jump),code.slice(start,end));
});
