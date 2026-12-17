'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createClassroom,createLesson}=require('./classroom018');
const target={problem:'Count below',statement:'Count the values strictly smaller than five.',
  focus:'x <= limit',evidence:{kind:'boundary',limit:5,actual:'2\n',expected:'1\n',values:[2,5,8]}};
function session(t){
  const panels=[],show=[],handlers=new Map();
  const event=name=>fn=>{
    handlers.set(name,fn);
    return {dispose(){handlers.delete(name);}};
  };
  const uri=value=>({toString:()=>value});
  const doc={uri:uri('untitled:work'),version:12,isDirty:true,getText:()=>{throw Error('Never copy the draft');}};
  const selected=[{start:5,end:7}],range={start:3,end:23};
  const editor={viewColumn:3,document:doc,selections:selected,visibleRanges:[range]};
  const source={document:doc,revealRange:(range,mode)=>{source.reveal={range,mode};}};
  const v={Uri:{file:x=>uri(x)},TextEditorRevealType:{AtTop:1},env:{},
    workspace:{isTrusted:true,onDidChangeTextDocument:event('change'),onDidCloseTextDocument:event('closed')},
    window:{showTextDocument:async(d,options)=>{show.push({d,options});return source;},
      createWebviewPanel(id,title,position,options){
        const index=panels.length;
        const panel={id,title,position,options,visible:true,messages:[],reveals:[],
          webview:{asWebviewUri:()=>uri('https://example.invalid/media'),cspSource:'https://example.invalid',
            onDidReceiveMessage:event('message'+index),postMessage:async m=>panel.messages.push(m)},
          onDidDispose:event('dispose'+index),
          dispose(){panel.disposed=true;handlers.get('dispose'+index)?.();},
          reveal(...args){panel.reveals.push(args);},
          send(action,answer,stamp=panel.messages.at(-1)?.stamp){
            handlers.get('message'+index)?.({action,answer,stamp});
            return panel.messages.at(-1)?.screen;
          }};
        panels.push(panel);return panel;
      }}};
  const lesson=createClassroom({v,context:{}});
  t.after(()=>lesson.dispose());
  const input={...target,doc,editor};
  return {v,lesson,input,panels,handlers,show,source,selected,range};
}
test('018 classroom pins the source, opens two safe same-group panels, reuses and returns the exact caret',async t=>{
  const {v,lesson,input,panels,show,source,selected,range}=session(t);
  v.window.tabGroups={all:[{viewColumn:3,tabs:[{input:{uri:input.doc.uri},isPreview:true}]}]};
  input.statement='<script>bad()</script><a href="command:evil">click</a>';
  input.problem='<img src=x onerror=evil>';
  await lesson.open(input);
  assert.equal(show.length,1);assert.equal(show[0].d,input.doc);
  assert.deepEqual(show[0].options,{viewColumn:3,preview:false,preserveFocus:true});
  const [problem,room]=panels;
  assert.equal(problem.options.enableScripts,false);
  for(const panel of panels){
    assert.equal(panel.position.viewColumn,3);assert.equal(panel.options.enableCommandUris,false);
    assert.equal(panel.options.enableForms,false);assert.equal(panel.options.retainContextWhenHidden,false);
    assert.match(panel.webview.html,/Content-Security-Policy/);
    assert.doesNotMatch(panel.webview.html,/<img|<script>bad|<a href|unsafe-inline/);
  }
  assert.match(problem.webview.html,/&lt;script&gt;/);
  assert.equal(room.title,'Classroom');
  assert.doesNotMatch(room.webview.html,/command:evil|x &lt;=|Expected/);
  room.send('ready');room.send('next');
  await lesson.open(input);
  assert.equal(panels.length,2);assert.deepEqual(room.reveals,[[3,false]]);
  assert.equal(room.send('ready').stage,'Predict');
  room.send('exit');
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(panels.every(p=>p.disposed),true);
  assert.deepEqual(show[1],{d:input.doc,options:{viewColumn:3,preview:false,preserveFocus:false}});
  assert.deepEqual(source.selections,selected);
  assert.deepEqual(source.reveal,{range,mode:1});
});

test('018 observation, prediction, wrong, smaller retry, correct, trace, new transfer and return',()=>{
  const lesson=createLesson(target),read=lesson.read;
  assert.equal(read().stage,'Observe');
  assert.deepEqual(read().rows[0],{label:'Values',values:['2','5','8'],index:0});
  assert.deepEqual(read().rows[1].values,['0','→','1']);
  assert.equal(lesson.act('next'),true);
  assert.equal(read().stage,'Predict');assert.equal(read().rows[0].index,1);
  assert.equal(lesson.act('next'),false);
  assert.equal(lesson.act('answer','maybe'),false);
  assert.equal(lesson.act('answer','YES'),true);
  assert.equal(read().stage,'Look again');assert.match(read().sentence,/equals/);
  assert.equal(lesson.act('next'),true);
  assert.match(read().sentence,/3/);assert.deepEqual(read().choices,['No','Yes']);
  assert.equal(lesson.act('answer',' no '),true);
  assert.equal(read().stage,'Trace');
  assert.deepEqual(read().rows[1].values,['1','→','2']);
  assert.deepEqual(read().rows[2].values,['1','→','1']);
  assert.equal(lesson.act('next'),true);
  assert.equal(read().stage,'Transfer');
  assert.deepEqual(read().rows[0].values,['6','7','7','9']);
  assert.equal(lesson.act('next'),false);assert.equal(lesson.act('answer','1e0'),false);
  assert.equal(lesson.act('answer',' +01.0 '),true);
  assert.equal(read().done,true);assert.equal(lesson.act('back'),true);
  assert.equal(read().stage,'Transfer');assert.equal(lesson.act('next'),false);
  assert.equal(lesson.act('answer','3'),true);
  assert.equal(read().stage,'Look again');
  assert.equal(lesson.act('next'),true);assert.match(read().sentence,/8/);
  assert.equal(lesson.act('answer','2'),true);assert.equal(read().done,true);
});

test('018 webview receives current step only and cannot skip predictions or invoke stale controls',async t=>{
  const {lesson,input,panels,show}=session(t);
  await lesson.open(input);
  const room=panels[1];
  room.send('next');assert.equal(room.messages.length,0);
  room.send('ready');room.send('next');room.send('next');
  assert.equal(room.messages.length,2);
  assert.doesNotMatch(JSON.stringify(room.messages),/"key"|Trace|Expected|transfer|extra value|x <= limit/i);
  room.send('answer','No',1);
  room.send('exit',undefined,1);
  room.send('command:evil');
  room.send('answer',{value:'No'});
  assert.equal(room.messages.length,2);assert.equal(show.length,0);
  room.visible=false;room.send('answer','No');assert.equal(room.messages.length,2);
  room.visible=true;assert.equal(room.send('answer','No').stage,'Trace');
  assert.equal(room.send('back').stage,'Predict');
  assert.equal(room.send('next').stage,'Predict');
  assert.equal(room.send('answer','Yes').stage,'Look again');
  assert.equal(room.send('next').stage,'Try again');
  assert.equal(room.send('answer','Yes').stage,'Look again');
  assert.deepEqual(room.send('next').choices,['Yes','No']);
});

test('018 edits, changed problem, closed document, untrusted window and manual panel closure invalidate the lesson',async t=>{
  const {v,lesson,input,handlers,panels,show}=session(t);
  input.current=()=>true;
  for(const action of ['edit','closed','problem','trust','tab']){
    v.workspace.isTrusted=true;let valid=true;input.current=()=>valid;
    await lesson.open(input);
    const room=panels.at(-1);
    room.send('ready');
    if(action==='edit'){input.doc.version++;handlers.get('change')({document:input.doc});}
    if(action==='closed')handlers.get('closed')(input.doc);
    if(action==='problem')valid=false;
    if(action==='trust')v.workspace.isTrusted=false;
    if(action==='tab')panels.at(-2).dispose();
    room.send('exit');
    assert.equal(room.disposed,true);
    assert.equal(handlers.size,0);assert.equal(show.length,0);
  }
  await lesson.open(input);
  const old=panels.at(-1);
  await lesson.open({...input,problem:'Another'});
  assert.equal(old.disposed,true);
  assert.equal(panels.at(-1).disposed,undefined);
  lesson.dispose();
  await assert.rejects(lesson.open(input));
});

test('018 output trace indexes characters rather than bytes and accounts for line endings and missing glyphs',()=>{
  const lesson=createLesson({evidence:{kind:'output',actual:'🟠\r\nOK',expected:'🟠\nOK!'}});
  assert.match(lesson.read().sentence,/character 5/);
  assert.deepEqual(lesson.read().rows[0].values,['O','K','end']);
  assert.deepEqual(lesson.read().rows[1].values,['O','K','!']);
  for(const [action,answer] of [['next'],['answer','Yes'],['next'],['answer','No'],['next']])
    assert.equal(lesson.act(action,answer),true);
  assert.equal(lesson.read().stage,'Transfer');
  assert.equal(lesson.act('answer','2'),true);
  assert.equal(lesson.read().done,true);
});
test('018 unsupported and conflicting evidence cannot manufacture a boundary lesson',()=>{
  for(const item of [
    {...target.evidence,actual:'1'}, {...target.evidence,values:[8,12]},
    {...target.evidence,limit:NaN},{kind:'compiler'},{kind:'output',actual:'x',expected:'x'},
    {kind:'output',actual:'x',expected:'\u202eunsafe'},{kind:'output',actual:'x'.repeat(4097),expected:'x'}
  ]){
    const lesson=createLesson({...target,evidence:item});
    assert.equal(lesson.read().done,true);assert.equal(lesson.act('next'),false);
  }
  const example=createLesson({...target,evidence:{...target.evidence,values:undefined}});
  assert.equal(example.read().rows[0].label,'Example');
});
test('018 at-least truth table supports equality, evaluated retry and fresh transfer',()=>{
  const evidence={kind:'boundary',relation:'inclusive',actual:'0',expected:'1',limit:70};
  const lesson=createLesson({focus:'score > PASS_MARK',evidence});
  assert.equal(lesson.read().stage,'Observe');assert.match(lesson.read().sentence,/69/);
  lesson.act('next');assert.match(lesson.read().sentence,/70/);
  lesson.act('answer','No');assert.equal(lesson.read().stage,'Look again');
  lesson.act('next');assert.match(lesson.read().sentence,/68/);
  lesson.act('answer','Yes');assert.equal(lesson.read().stage,'Trace');
  lesson.act('next');assert.equal(lesson.read().stage,'Transfer');
  assert.deepEqual(lesson.read().rows[0].values,['71','72','72','74']);
  lesson.act('answer','3');assert.equal(lesson.read().done,true);
  assert.equal(createLesson({focus:'score >= PASS_MARK',evidence}).read().done,true);
});
test('019 L08 announced position convention, no advancement for punctuation, distinct feedback for wrong digits',()=>{
  const lesson=createLesson({evidence:{kind:'output',actual:'World',expected:'World!',token:2}});
  lesson.act('next');lesson.act('answer','No');lesson.act('next');
  assert.equal(lesson.read().sentence,'Which position differs first? Count from 1.');
  assert.equal(lesson.read().label,'Position');assert.equal(lesson.act('answer','!'),false);
  assert.equal(lesson.read().stage,'Transfer');assert.equal(lesson.act('answer','1'),true);
  assert.equal(lesson.read().stage,'Look again');
});
test('020 U6 sidebar return reuses the lesson editor and restores selection after tutor repaint',async t=>{
  const {lesson,input,show,selected,source,range}=session(t);
  let resumed=0;
  input.resume=editor=>{
    resumed++;assert.equal(editor,source);
    editor.selections=['temporary marker'];editor.reveal='temporary marker';
  };
  for(let round=1;round<=2;round++){
    await lesson.open(input);assert.equal(lesson.ownsDraft,true);
    await lesson.returnToDraft();
    assert.equal(lesson.ownsDraft,false);assert.equal(resumed,round);
    assert.equal(show.at(-1).d,input.doc);assert.equal(show.at(-1).options.viewColumn,3);
    assert.deepEqual(source.selections,selected);assert.deepEqual(source.reveal,{range,mode:1});
    await lesson.returnToDraft();assert.equal(resumed,round);
  }
});
