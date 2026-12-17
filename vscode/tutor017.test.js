'use strict';
// Synthetic host and intercepted provider. Genuine loopback inference is tested separately.
const assert=require('node:assert/strict');
const {test}=require('node:test');
const {setImmediate:tick}=require('node:timers/promises');
const {createTutor,finding}=require('./tutor017');
const {modelId}=require('./coaching');
const {correlation}=require('./analysis015');
const code='constexpr int cutoff = 9;\r\n'+'// supplied data 1234\r\n'.repeat(570)+
  'int main(){ int a, count=0; std::cin >> a; /* 🐱 */ if (a > cutoff) ++count; std::cout << count; }\r\n';
const statement='Count all values at least cutoff.',example='9';
const preview={scope:0,statement,example};
const answer={behavior:'A strict comparison excludes equality.',trace:'The value 9 is skipped.',
  invariant_and_cost:'Check the boundary in a single O(n) scan.',experiment_question:'What about 8 and 10?',excerpt:'a > cutoff'};
function harness(t,source=code,options={}) {
  const doc={version:3,isDirty:true,uri:{toString:()=>'file:///fiction/a.cpp'},languageId:'cpp',
    positionAt(i){const lines=source.slice(0,i).split('\n');return {line:lines.length-1,character:lines.at(-1).length};},
    offsetAt(pos){return source.split('\n').slice(0,pos.line).reduce((n,line)=>n+line.length+1,0)+pos.character;},
    getText(r){return r?source.slice(doc.offsetAt(r.start),doc.offsetAt(r.end)):source;}};
  const editor={document:doc,selection:{start:doc.positionAt(3),end:doc.positionAt(10)},
    setDecorations(ink,spans){h.ink=ink;h.spans=spans;},revealRange(r){h.revealed=r;}};
  const models={enabled:true,provider:'ollama',generation:'2'.repeat(32),endpoint:'ollama-loopback',
    model:modelId,models:[{model:modelId,efforts:[]}],operations:['hint','selection','diagnosis','review']};
  const state={generation:10,selection:4,problem:{slug:'count',url:'https://open.kattis.com/problems/count'},
    revision:{id:'shared-prior',sha256:'a'.repeat(64),code:'older shared code'}};
  const view={ai:true,statement,sample:example,
    witness:{input:'9',observed:'0',expected:'1',comparator:'tokens',outcome:'wrong_answer'},accountScope:{epoch:2,key:'user-private'},state,
    attempt:{id:'draft',slug:'count',uri:doc.uri.toString()},bound:doc,models,client:{
      call:async name=>{assert.equal(name,'get_state');return h.remote;},
      api:async(path,payload,timeout,signal)=>{
        if(path==='/api/coach-status')return h.models;
        assert.equal(path,'/api/coach');
        return new Promise(resolve=>h.requests.push({payload,signal,resolve}));
      }}};
  const h={doc,view,editor,models,requests:[],spans:[],remote:structuredClone(state),notified:0};
  const v=h.v={workspace:{isTrusted:true},env:{},ViewColumn:{Beside:2},
    Range:class Range{constructor(start,end){this.start=start;this.end=end;}},
    window:{activeTextEditor:editor,onDidChangeWindowState(fn){h.focus=fn;},
      createTextEditorDecorationType:opts=>({...opts,dispose(){}}),
      createWebviewPanel(id,title,show,options){
        const panel=h.panel={id,title,options,show,visible:true,webview:{onDidReceiveMessage(fn){panel.send=fn;}},
          onDidDispose(fn){this.closed=fn;},onDidChangeViewState(fn){this.changed=fn;},
          dispose(){this.visible=false;this.closed();}};
        return panel;
      }}};
  if(options.lens){
    v.CodeLens=class{constructor(range,command){this.command=command;}};
    v.languages={registerCodeLensProvider(_selector,provider){h.lenses=provider;return {dispose(){}};}};
  }
  const tutor=h.tutor=createTutor({...options,v,snapshot:()=>view,notify:()=>h.notified++});
  t.after(()=>tutor.dispose());
  h.approve=async(data=preview)=>{h.panel.send(data);await tick();};
  h.result=async(overrides={})=>{
    const {resolve,payload}=h.requests.at(-1);
    const identity=Object.fromEntries(correlation.map(key=>[key,payload[key]]));
    resolve({...identity,elapsedMs:100,...answer,...overrides});await tick();
  };
  return h;
}
test('T40–43 full unsaved draft, two independently approved follow-ups and exact UTF-16 range',async t=>{
  const h=harness(t),{tutor}=h,selection=h.editor.selection;
  await tutor.hint();
  assert.equal(tutor.status().expanded,false);assert.equal(h.panel,undefined);assert.equal(h.requests.length,0);
  tutor.show();await tutor.ask('Why is my test failing?');assert.ok(tutor.status().busy);
  assert.equal(h.requests.length,0);assert.ok(h.panel.show.preserveFocus);
  const html=h.panel.webview.html;
  for(const visible of [String(Buffer.byteLength(code)),modelId,'ollama-loopback','Entire C++ draft','CRLF',statement,'a > cutoff'])assert.ok(html.includes(visible));
  assert.ok(!html.includes('fiction')&&!html.includes('user-private'));
  new (require('node:vm').Script)(html.match(/<script nonce="[^"]+">([\s\S]+)<\/script>/)[1]);
  const previous=h.panel;
  await h.approve();previous.send(preview);
  assert.equal(h.requests.length,1);
  const first=h.requests[0].payload;
  assert.equal(first.code,code);assert.ok(Buffer.byteLength(first.code)>12000);
  assert.equal(first.version,17);assert.equal(first.operation,'hint');
  assert.ok(!JSON.stringify(first).includes('user-private'));assert.ok(!JSON.stringify(first).includes('fiction'));
  await h.result();
  assert.equal(tutor.status().error,'');
  const mark=tutor.status().findings[0];
  assert.equal(mark.start,code.indexOf('a > cutoff'));assert.equal(mark.end,mark.start+mark.excerpt.length);
  assert.equal(mark.line,572);
  assert.equal(h.doc.getText(h.spans[0]),'a > cutoff');assert.equal(h.ink.borderColor,'#ff681d');
  tutor.reveal(0);assert.equal(h.doc.getText(h.revealed),'a > cutoff');assert.equal(selection,h.editor.selection);
  tutor.show();assert.equal(h.requests.length,1);
  for(const question of ['Why is that true?','What should I test next?']){
    const before=h.requests.length;
    await tutor.ask(question);assert.equal(h.requests.length,before);
    assert.ok(h.panel.webview.html.includes(question));
    await h.approve();assert.equal(h.requests.length,before+1);
    const next=h.requests.at(-1).payload;
    assert.equal(next.code,code);assert.equal(next.question,question+' (Selected UTF-16 offsets 3 to 10 in this draft.)');
    assert.ok(next.history.includes('At 9'));
    if(before===2)assert.ok(next.history.includes('Why is that true?'));
    await h.result();
  }
  assert.equal(tutor.status().messages.length,6);
  assert.equal(new Set(h.requests.map(row=>row.payload.requestId)).size,3);
  h.doc.version++;tutor.invalidate();
  assert.equal(tutor.status().visible,false);assert.equal(h.spans.length,0);
});
test('T43 clean, missing, fabricated or ambiguous evidence never decorates, no cursor movement',async t=>{
  for(const excerpt of ['','// supplied data','imaginary','cutoff','\ud83d','\r\n']){
    assert.equal(finding(code,excerpt),undefined);
    const h=harness(t);await h.tutor.hint();h.tutor.show();await h.tutor.ask('Why is my test failing?');await h.approve();await h.result({excerpt});
    assert.equal(h.spans.length,0);assert.equal(h.revealed,undefined);
  }
  const h=harness(t,'int main() {}');await h.tutor.hint();h.tutor.show();await h.tutor.ask('Why is my test failing?');await h.approve();
  await h.result({excerpt:'',behavior:'No defect is established.'});
  assert.equal(h.tutor.status().findings.length,0);assert.ok(h.tutor.status().visible);
});
test('T44 change the draft, problem, model, account or binding mid-flight',async t=>{
  for(const alter of [
    h=>h.doc.version++,h=>h.view.state.generation++,h=>h.view.state.selection++,h=>h.view.attempt.id='other',
    h=>h.view.accountScope.epoch++,h=>h.models.generation='8'.repeat(32),h=>h.view.ai=false,
    h=>h.v.workspace.isTrusted=false,h=>h.view.modelChoice={model:'other',effort:''},h=>h.v.window.activeTextEditor=undefined,
    h=>h.doc.isClosed=true,h=>h.tutor.cancel()]){
    const h=harness(t);await h.tutor.hint();h.tutor.show();await h.tutor.ask('Why is my test failing?');await h.approve();alter(h);h.tutor.invalidate();
    assert.ok(h.requests[0].signal.aborted);
    await h.result();assert.equal(h.tutor.status().visible,false);assert.equal(h.spans.length,0);
  }
});
test('T40/T44 reject late responses, forged markers, tool claims and changing remote revision',async t=>{
  for(const patch of [{requestId:'wrong'},{start:0,end:9999},{trace:'I ran the test.'},{behavior:'<script>hi</script>'},
    {experiment_question:'Visit https://example.invalid?'},{operation:'review'}]){
    const h=harness(t);await h.tutor.hint();h.tutor.show();await h.tutor.ask('Why is my test failing?');await h.approve();await h.result(patch);
    assert.ok(h.tutor.status().error);assert.equal(h.spans.length,0);
  }
  const h=harness(t);await h.tutor.hint();h.tutor.show();await h.tutor.ask('Why is my test failing?');h.remote.generation++;await h.approve();assert.equal(h.requests.length,0);
});
test('T40/T41 fail before dispatch on private text, unsupported capacity, cancellation or no available model',async t=>{
  for(const source of ['// token=fake\nint f();','// /home/test/path','x'.repeat(28000)]){
    const h=harness(t,source);await assert.rejects(h.tutor.hint());assert.equal(h.requests.length,0);
  }
  const h=harness(t);await h.tutor.hint();h.tutor.show();await h.tutor.ask('Why is my test failing?');await h.approve({cancel:true});
  assert.equal(h.requests.length,0);assert.equal(h.tutor.status().busy,false);
  assert.equal(h.tutor.status().unsent,'Why is my test failing?');
  h.doc.version++;h.tutor.invalidate();assert.equal(h.tutor.status().visible,false);
  h.models.enabled=false;await assert.rejects(h.tutor.hint(),/model/);assert.equal(h.requests.length,0);
});
test('T44 consent may hold focus while only the original Code editor is visible',async t=>{
  const h=harness(t);
  h.v.window.visibleTextEditors=[h.editor];await h.tutor.hint();h.tutor.show();await h.tutor.ask('Why is my test failing?');
  h.v.window.activeTextEditor=undefined;h.tutor.invalidate();
  assert.equal(h.tutor.status().busy,true);
  await h.approve();assert.equal(h.requests.length,1);
  h.v.window.activeTextEditor=h.editor;
  await h.result();assert.equal(h.spans.length,1);
  await h.tutor.ask('What should I test next?');
  h.v.window.activeTextEditor=undefined;h.v.window.visibleTextEditors=[];
  h.tutor.invalidate();
  assert.equal(h.tutor.status().visible,false);
  await h.approve();assert.equal(h.requests.length,1);
});
test('T43 exact multiline evidence preserves CRLF, Unicode and range endpoints',async t=>{
  const source='// 🍊\r\nint score;\r\nif (score > cutoff) {\r\n    ++count;\r\n}\r\n';
  const excerpt='if (score > cutoff) {\r\n    ++count;\r\n}';
  const h=harness(t,source);
  await h.tutor.hint();h.tutor.show();await h.tutor.ask('Why is my test failing?');await h.approve();await h.result({excerpt});
  assert.equal(h.spans.length,0);assert.equal(finding(source,excerpt).excerpt,excerpt);
  assert.equal(finding(source,excerpt).line,3);
  assert.equal(finding(source,excerpt.replaceAll('\r','')),undefined);
});

const {proof,difference,sumExample}=require('./proof018');
const {createLesson}=require('./classroom018');
const mismatch=(observed,expected,input='')=>({input,expected,observed,outcome:'wrong_answer',comparator:'tokens'});
const literal='int main(){ std::cout << "Hello  World"; }';
const press=async(h,excerpt='"Hello  World"',question='Why did my output differ?')=>{
  h.tutor.show();await h.tutor.ask(question);
  await h.approve({statement:h.view.statement,scope:0,example:''});await h.result({excerpt});
};
test('019 L01 exact correct branch, braces, order, absence of evidence and both controls',()=>{
  const original='#include <iostream>\nusing namespace std;\nint main(){\n  int score, count=0;\n  const int cutoff = 9;\n  cin >> score;\n  if (score > cutoff) ++count;\n  if (score == cutoff) ++count;\n  cout << count;\n}';
  const rule='Print 1 if the score is at least 9 and 0 otherwise.';
  const classify=(code,witness,part='score > cutoff')=>proof({code,witness,statement:rule},finding(code,part),'Boundary?');
  const first='if (score > cutoff) ++count;',second='if (score == cutoff) ++count;';
  const wrong=mismatch('0','1','9');
  const missing=original.replace(second,'');
  for(const code of [original,original.replace(first,second).replace(second+'\n  '+second,second+'\n  '+first),
    original.replaceAll('++count;','{ ++count; }'),original.replace(second,'if (score == cutoff) count+=1;')]){
    for(const witness of [undefined,mismatch('1','1','9'),wrong])assert.equal(classify(code,witness),undefined);
  }
  assert.equal(classify(missing),undefined);
  assert.equal(classify(missing,mismatch('0','1','8')),undefined);
  for(const code of [missing,missing.replace('++count;','{ ++count; }')]){
    const result=classify(code,wrong);
    assert.equal(result.evidence.actual,'0');assert.equal(result.evidence.expected,'1');
  }
  assert.equal(classify(original.replace('> cutoff','>= cutoff'),mismatch('2','1','9'),'score >= cutoff'),undefined);
});
test('019 L03 current check at Ask for either order, stale check or edited file cancels an outstanding answer',async t=>{
  for(const passed of [true,false])for(const first of [true,false]){
    const h=harness(t,literal);
    const check=()=>Object.assign(h.view,{passed,checkKey:'check',witness:passed?undefined:mismatch('Hello  World','Hello World!')});
    if(first)check();
    await h.tutor.hint();
    if(!first)check();
    await press(h);
    assert.equal(h.tutor.status().anchored,!passed);
    assert.equal(!!h.tutor.lesson(),!passed);
    if(passed)assert.match(h.tutor.status().text,/passed/);
    h.view.checkKey='later';h.tutor.invalidate();
    assert.equal(h.spans.length,0);assert.equal(h.tutor.status().visible,false);
  }
  for(const update of [h=>h.doc.version++,h=>h.view.checkKey='another',h=>h.view.passed=true]){
    const h=harness(t);
    await h.tutor.hint();h.tutor.show();await h.tutor.ask('Why?');await h.approve();
    update(h);h.tutor.invalidate();assert.ok(h.requests[0].signal.aborted);
    await h.result();assert.equal(h.spans.length,0);assert.equal(h.tutor.status().visible,false);
  }
});
test('019 L04 token mismatch ignores repeated spaces, tabs, line breaks and terminal whitespace',()=>{
  for(const delimiter of [' ','  ','\t','\n',' \n\t','\u202f']){
    const bad='Hello'+delimiter+'World',good='Hello World!';
    assert.equal(difference(mismatch(bad+'!\n',good)),undefined);
    const code='int main(){ std::cout << '+JSON.stringify(bad)+'; }';
    const result=proof({code,witness:mismatch(bad,good)},finding(code,JSON.stringify(bad)),'Why?');
    assert.equal(result.evidence.token,2);
    const screen=createLesson({evidence:result.evidence}).read();
    assert.match(screen.sentence,/Token 2 differs at character 6/);
    assert.equal(screen.rows[0].values.at(-1),'end');assert.equal(screen.rows[1].values.at(-1),'!');
  }
  assert.equal(difference({...mismatch('x','y'),comparator:'uncertain'}),undefined);
  assert.equal(difference({...mismatch('x','y'),outcome:'runtime_error'}),undefined);
  assert.equal(difference({...mismatch('x ','x'),comparator:'exact'}).actual,'x ');
});
test('019 L06/07 room return twice restores only the owned lesson, anchor and conversation without inline additions',async t=>{
  const h=harness(t,literal+' // trailing comment');
  h.view.witness=mismatch('Hello  World','Hello World!');
  h.v.CodeLens=class {};
  h.v.Selection=class {constructor(start,end){this.start=start;this.end=end;}};
  await h.tutor.hint();await press(h);
  for(let i=1;i<3;i++){
    assert.equal(h.spans.length,1);assert.equal(h.spans[0].renderOptions,undefined);
    assert.match(h.spans[0].hoverMessage,/Token 2/);
    const room=h.tutor.lesson();room.suspend();
    h.v.window.activeTextEditor=undefined;h.tutor.invalidate();
    assert.equal(h.tutor.status().teaching,true);assert.equal(h.tutor.status().messages,undefined);
    h.v.window.activeTextEditor=h.editor;room.resume(h.editor);
    assert.equal(h.tutor.status().messages.length,2*i);
    assert.equal(h.doc.getText(h.revealed),'"Hello  World"');
    assert.deepEqual(h.editor.selection.start,h.doc.positionAt(literal.indexOf('"Hello')));
    await press(h);assert.ok(h.requests.at(-1).payload.history.includes('Token 2'));
  }
  for(const change of [h=>h.doc.version++,h=>h.view.accountScope.epoch++,h=>h.view.attempt.slug='b',h=>h.view.checkKey='new']){
    const pair=harness(t);await pair.tutor.hint();await press(pair,'a > cutoff');
    const room=pair.tutor.lesson();room.suspend();pair.v.window.activeTextEditor=undefined;
    change(pair);pair.tutor.invalidate();pair.v.window.activeTextEditor=pair.editor;
    room.resume(pair.editor);assert.equal(pair.tutor.status().visible,false);
  }
});
test('019 L09 fixed literal asks for a prediction, expected output, explanation and fresh transfer',async t=>{
  const source='// Kattis ID: autori\n#include <iostream>\n#include <string>\n\nint main() {\n    std::string name;\n    std::cin >> name;\n    std::cout << "KM";\n}\n';
  const h=harness(t,source);
  h.view.state.problem.slug=h.view.attempt.slug='autori';
  h.view.witness=mismatch('KM\n','KMP\n','Knuth-Morris-Pratt\n');
  await h.tutor.hint();await press(h,'"KM"');
  const input=h.tutor.lesson();assert.ok(input.evidence.autori);
  const lesson=createLesson(input);
  assert.equal(lesson.act('next'),true);
  assert.match(lesson.read().sentence,/Ada-Bo/);
  assert.equal(lesson.act('next'),false);
  assert.equal(lesson.act('answer','AB'),true);assert.equal(lesson.read().stage,'Look again');
  lesson.act('next');lesson.act('answer','KM');assert.equal(lesson.read().stage,'Compare');
  lesson.act('answer','AB');assert.equal(lesson.read().stage,'Trace');
  lesson.act('next');lesson.act('answer','Nowhere');assert.match(lesson.read().sentence,/Lin-Ona-Mei/);
  lesson.act('answer','LOM');assert.equal(lesson.read().done,true);
});
test('019 L10 saved sum loop offers an explicit worked example after prediction only, never a fault marker',async t=>{
  const loop='for (int i = 1; i < n; ++i) sum += i;';
  const source='long long sum = 0;\n'+loop+'\nstd::cout << sum;';
  const h=harness(t,source);h.view.statement='Read a nonnegative integer n. Print the sum from one through n.';
  h.view.witness=undefined;await h.tutor.hint();await press(h,loop,'What happens at the endpoint n?');
  assert.equal(h.tutor.status().anchored,false);assert.equal(h.tutor.status().classroom,true);
  const lesson=createLesson(h.tutor.lesson());assert.match(lesson.read().sentence,/worked example/);
  lesson.act('next');assert.equal(lesson.act('next'),false);
  lesson.act('answer','15');assert.equal(lesson.read().stage,'Look again');
  lesson.act('next');lesson.act('answer','10');
  assert.deepEqual(lesson.read().rows[2].values,['1','3','6','10','stop']);
  lesson.act('next');assert.match(lesson.read().sentence,/n = 6/);lesson.act('answer','15');
  assert.equal(lesson.read().done,true);
  for(const changed of [source.replace('sum += i','sum += n'),source+' sum++;',source.replace(' = 1',' = 0')]){
    assert.equal(sumExample(changed,h.view.statement,finding(changed,'for (int i')),undefined);
  }
});
test('019 L11 challenge host with an anchored mismatch offers no Classroom via status or command',async t=>{
  const h=harness(t,literal,{lens:true});h.view.hidden=true;h.view.witness=mismatch('Hello  World','Hello World!');
  await h.tutor.hint();await press(h);
  assert.equal(h.tutor.status().anchored,true);
  const titles=()=>h.lenses.provideCodeLenses(h.doc).map(l=>l.command.title);
  assert.equal(h.tutor.status().classroom,false);assert.equal(h.tutor.lesson(),undefined);
  assert.deepEqual(titles(),['Ask a follow-up','Dismiss']);
  h.view.hidden=false;h.tutor.invalidate();await h.tutor.hint();await press(h);assert.ok(h.tutor.lesson());assert.equal(titles()[0],'Classroom');
});
test('019 S07 lock, focus loss and profile switch abort one turn, clear teaching and ignore late provider replies',async t=>{
  for(const kind of ['lock','focus','profile']){
    let check,closures=0;
    const h=harness(t,code,{lockCheck:done=>{check=done;},closeLesson:()=>closures++});
    if(kind==='lock')h.v.env.appHost='desktop';
    await h.tutor.hint();h.tutor.show();await h.tutor.ask('Why?');await h.approve();
    if(kind==='lock')check(true);
    if(kind==='focus')h.focus({focused:false});
    if(kind==='profile'){h.view.accountScope.key='another';h.tutor.invalidate();}
    assert.equal(h.requests[0].signal.aborted,true);assert.equal(h.spans.length,0);
    if(kind!=='profile')assert.equal(closures,1);
    h.focus({focused:true});await h.result();
    assert.equal(h.tutor.status().visible,false);assert.equal(h.requests.length,1);
    await assert.rejects(h.tutor.ask('Why?'));
  }
});
test('019 S07 private case observation stays out of follow-up history',async t=>{
  const h=harness(t,literal);
  h.view.witness={...mismatch('Hello  World','Hello LocalCaseData'),personal:true};
  await h.tutor.hint();await press(h);assert.match(h.tutor.status().text,/LocalCaseData/);
  await press(h);assert.doesNotMatch(h.requests[1].payload.history,/LocalCaseData/);
});
test('019 L01 a measured mismatch still needs an executed comparison feeding the terminal counter',()=>{
  const classify=code=>proof({code,statement:'Count values strictly smaller than 9.',
    witness:mismatch('1','0','9')},finding(code,'x <= 9'),'Why?');
  const valid='int main(){int count=0,x; std::cin>>x; if (x <= 9) ++count; std::cout<<count;}';
  assert.equal(classify(valid).evidence.kind,'boundary');
  for(const code of [valid.replace('<<count','<<1'),valid.replace('std::cout','count=1; std::cout'),
    valid.replace('count=0','count=1'),valid.replace('>>x','>>count'),valid.replace('if (','return 0; if ('),
    valid.replace('++count','++x'),valid.replace('int main()','void never_called()')+' int main(){std::cout<<1;}',
    'void never_called(int x,int& count){if (x <= 9) ++count;} int main(){int x;std::cin>>x;std::cout<<1;}']){
    assert.equal(classify(code),undefined,code);
  }
  const code='#include <iostream>\r\nconstexpr int PASS_MARK = 73;\r\nconstexpr const char* checkpoint_names[] = {\r\n'+
    '    "Checkpoint 0001",\r\n'.repeat(870)+'};\r\nint main(){int score;std::cin >> score;'+
    'if (score > PASS_MARK) std::cout << "YES"; else std::cout << "NO";}';
  const heard=proof({code,statement:'A checkpoint passes when the score is at least PASS_MARK.',
    witness:mismatch('NO','YES','73')},finding(code,'score > PASS_MARK'),'Why?');
  assert.equal(heard.evidence.actual,'NO');
});
test('019 L10 complete main illustrates an endpoint without claiming measured execution',()=>{
  const statement='Print the sum of one through n.';
  const code='#include <iostream>\nusing namespace std;\nint main(){int n;cin>>n;long long sum=0;'+
    'for (int i=1; i<n; ++i) { sum+=i; } cout<<sum<<\'\\n\';return 0;}';
  const lesson=source=>sumExample(source,statement,finding(source,'i<n'));
  assert.deepEqual(lesson(code),{kind:'sum',operator:'<'});
  for(const other of [code.replace('cin>>n','cin>>n;n--'),code.replace('sum+=i','sum+=n'),
    code.replace('cout<<sum','cout<<0'),code.replace('int main','int ignored')])assert.equal(lesson(other),undefined);
});

test('020 H3 and H4 only a reachable single writer, including the generated solve, can support a diagnosis',()=>{
  const {starter}=require('./attempt017');
  const wrapper=starter({source:'kattis',slug:'autori',url:'https://open.kattis.com/problems/autori'},'Example');
  const statement='Print the abbreviation of the name, formed from the first letter of every part.';
  const entry=body=>wrapper.replace(/void solve\(\) \{\s*\}/,'void solve() {\n  // inline\n  '+body+'\n}');
  const run=(code,witness,part='"KL"',rule=statement)=>proof({code,slug:'autori',statement:rule,witness},finding(code,part),'What happened?');
  for(const shape of [body=>'#include <iostream>\nint main(){'+body+'}',entry]){
    const source=shape('std::cout<<"KL";');
    const e=run(source,mismatch('KL','KLO','Ken-Li-Ola'));
    assert.equal(e.evidence.autori,true);assert.equal(e.mark.start,source.indexOf('"KL"'));
    assert.equal(e.mark.line,source.slice(0,e.mark.start).split('\n').length);
    const threshold=shape('const int cutoff = 9; int score; std::cin >> score; if(score > cutoff) std::cout << "YES"; else std::cout << "NO";');
    assert.equal(run(threshold,mismatch('NO','YES','9'),'score > cutoff','Print YES if the score is at least 9. Otherwise print NO.').evidence.limit,9);
    const loop=shape('int n;std::cin>>n; int sum=0; for(int i=1;i<n;++i)sum+=i; std::cout<<sum;');
    assert.equal(sumExample(loop,'Print the sum of integers from 1 to n.',finding(loop,'i<n')).operator,'<');
  }
  for(const helper of ['A','Z'])for(const input of ['A','C']){
    const source='#include <iostream>\n#include <cstdio>\nvoid demo(){std::cout<<"'+helper+'";}\nint main(){char c; std::cin>>c; std::putchar(c);}';
    assert.equal(run(source,mismatch(input,input==='A'?'B':'D',input),'"'+helper+'"'),undefined);
  }
  assert.equal(run(entry('std::cout<<"KL";std::putchar(c);'),mismatch('KL','KLO')),undefined);
  assert.equal(run(entry('std::cout<<"KL";').replace('solve();',''),mismatch('KL','KLO')),undefined);
});
test('020 H5 the latest question wins over the old trace and a contradictory reply',async t=>{
  const source='int main(){const int cutoff=9; int score;std::cin>>score;if(score > cutoff)std::cout<<"YES";else std::cout<<"NO";}';
  const h=harness(t,source);h.view.statement='Print YES if the score is at least 9. Otherwise print NO.';
  h.view.witness=mismatch('NO','YES','9');
  await h.tutor.hint();await press(h,'score > cutoff','Why did my sample fail?');
  assert.match(h.tutor.status().text,/At 9/);
  await h.tutor.ask('What happens with a score of 10?');await h.approve({scope:0,statement:h.view.statement,example:''});
  await h.result({excerpt:'score > cutoff',behavior:'The program prints NO.'});
  assert.match(h.tutor.status().text,/10.*YES.*conflicts/);
  await h.tutor.ask('What is the time cost?');await h.approve({scope:0,statement:h.view.statement,example:''});
  await h.result({excerpt:'score > cutoff',invariant_and_cost:'One comparison takes constant time.'});
  assert.match(h.tutor.status().text,/constant time/);
});
test('020 H4 harmless wrappers retain offsets while competing or unreachable output never gets a mark',()=>{
  const starter=require('./attempt017').starter({source:'kattis',slug:'autori',url:'https://open.kattis.com/problems/autori'},'Example');
  for(const compact of [true,false]){
    function run(body,part='"KL"',threshold=false){
      const code='#include <iomanip>\n'+(compact?'#include <iostream>\nint main(){'+body+'return 0;}':
        starter.replace(/void solve\(\) \{\s*\}/,'void solve() {\n // why\n'+body+'\n}'));
      const statement=threshold?'Print YES if the score is at least 9. Otherwise print NO.':'Print its abbreviation.';
      const witness=threshold?mismatch('NO','YES','9'):mismatch('KL','KLO','Ken-Li-Ola');
      const result=proof({code,slug:'autori',statement,witness},finding(code,part),'Why?');
      if(result)assert.equal(result.mark.start,code.indexOf(part));
      return result;
    }
    assert.equal(run('using std::cout; {cout<<"KL";}').evidence.autori,true);
    assert.equal(run('const int cutoff = 9; int score; std::cin>>score; if(score > cutoff){std::cout<<"YES";}else{std::cout<<"NO";}',
      'score > cutoff',true).evidence.limit,9);
    assert.equal(run('if(false){std::cout<<"KL";} std::cout<<"K"<<"L";'),undefined);
    assert.equal(run('{std::cout<<"KL";} std::cout<<"";'),undefined);
  }
});
test('020 H5 explicit targets, neighbor comparisons, cost then new input, and integer scope',async t=>{
  const source='int main(){const int cutoff=9; int score;std::cin>>score;if(score > cutoff)std::cout<<"YES";else std::cout<<"NO";}';
  const h=harness(t,source);h.view.statement='Print YES if the score is at least 9. Otherwise print NO.';
  h.view.witness=mismatch('NO','YES','9');
  await h.tutor.hint();await press(h,'score > cutoff','Why did my sample fail?');
  for(const [question,expected] of [['At 9 I saw NO. What about 10?',/^For 10,.*YES/],
    ['How do 8, 9 and 10 differ?',/For 8,.*For 9,.*For 10,/],
    ['What does 10.5 produce?',/whole-number/],['What is the time cost?',/O\(n\)/],['And 8?',/^For 8,.*NO/]]){
    await press(h,'',question);
    assert.match(h.tutor.status().text,expected);
    assert.equal(h.tutor.status().findings.length,0);
  }
});
test('020 H5 an old name used as context must not displace the requested one',async t=>{
  const h=harness(t,'int main(){std::cout<<"KL";}');
  h.view.statement='Print its abbreviation.';h.view.attempt.slug='autori';
  h.view.state.problem.slug='autori';h.remote=structuredClone(h.view.state);
  h.view.witness=mismatch('KL','KLO','Ken-Li-Ola');
  await h.tutor.hint();await press(h,'"KL"');
  await press(h,'','Rather than Kent-Li what about Ada-Bo?');
  assert.match(h.tutor.status().text,/^Ada-Bo gives AB/);
});

test('022 review and provider phases differ, cancel restores unsent text only within its draft',async t=>{
  const h=harness(t);await h.tutor.hint();h.tutor.show();
  const q='Which value is wrong?';
  await h.tutor.ask(q);const approved=h.tutor.status();
  assert.equal(approved.phase,'review');assert.equal(approved.question,q);assert.equal(h.requests.length,0);
  await h.approve();assert.equal(h.tutor.status().phase,'sending');assert.equal(h.requests.length,1);
  h.tutor.cancelQuestion();
  assert.equal(h.tutor.status().busy,false);assert.equal(h.tutor.status().unsent,q);
  await h.result();assert.equal(h.tutor.status().messages.length,0);
  h.view.state.generation++;h.tutor.invalidate();
  assert.equal(h.tutor.status().unsent,undefined);
});
