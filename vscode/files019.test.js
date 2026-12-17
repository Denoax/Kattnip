'use strict';
// Offline replay. Real extension, mock VS Code and client, temporary synthetic files only.
const fs=require('node:fs'), path=require('node:path'), crypto=require('node:crypto'),assert=require('node:assert/strict');
const {setImmediate:flush}=require('node:timers/promises');
const {test}=require('node:test');
const src=name=>require('./'+name);
const {harness,Document}=src('harness');
const {profile}=src('attempt017');
const file=fsPath=>({scheme:'file',fsPath,toString:()=> 'file://'+fsPath});
const hash=s=>crypto.createHash('sha256').update(s).digest('hex');
const digestText=hash;
const digest=x=>hash(JSON.stringify(x)),origin='https://open.kattis.com';
const task=slug=>({source:'kattis',version:null,slug,url:origin+'/problems/'+slug});
function statement({problem:{slug,url},selection},custom=false){
  const language='en',title=slug==='hello'?'Hello World!':slug==='autori'?'Autori':'Synthetic example';
  const metadata=[{label:'Source & License',value:'Test fixture'}];
  const blocks=[{kind:'heading',text:'Input'},{kind:'paragraph',text:slug==='hello'?'No input.':'Read a string.'},
    {kind:'heading',text:'Output'},{kind:'paragraph',text:custom?'Print any valid solution.':'Print a string.'}];
  const samples=slug==='hello'?[]:[{label:'Sample 1',input:'Knuth-Morris-Pratt\n',expected:'KMP\n'}];
  const reason=custom?'Sample comparison is unavailable for this checking rule.':samples.length?'':'No published samples are available for this problem.';
  const hash=digest([origin,slug,url,language,title,metadata,blocks,samples,reason]);
  const suite=reason?null:'kattis/'+slug+'/samples-v1/'+digest([hash,samples]);
  return {origin,slug,url,language,title,metadata,blocks,samples,selection,reason,hash,suite};
}
function setup(root,phase='initial'){
  let state={problem:null,selection:null,generation:1,revision:null},calls=[],cases={cases:[],suite:null},response='fail',chosen,lastChecked;
  const client={
    start:async()=>state,call:async(name,body)=>{
      if(name==='get_state')return state;
      if(name==='analyze_code')return {notes:[]};
      if(name==='select_problem'){
        const slug=body.url.split('/').at(-1), generation=state.generation+1;
        return state={generation,selection:generation,problem:task(slug),revision:slug===state.problem?.slug?state.revision:null};
      }
      assert.equal(name,'push_revision');
      const revision={id:crypto.randomUUID(),code:body.code,sha256:hash(body.code)};
      return state={...state,generation:state.generation+1,revision};
    },
    api:async(url,b)=>{
      if(url==='/api/private-reader'&&b.problem.slug==='down')throw Error('Reader unavailable.');
      if(url==='/api/practice-reader'||url==='/api/private-reader'){if(b.problem.slug==='autroii')throw Error('No public problem found.');return statement(b)}
      if(url==='/api/practice-cases'){
        if(b.cases)cases={slug:b.problem.slug,cases:b.cases,suite:'kattis/'+b.problem.slug+'/personal-v1/'+digest(b.cases)};
        return cases.slug===b.problem.slug?cases:{suite:null,cases:[]};
      }
      if(url==='/api/coach-status')return {enabled:false};
      calls.push(url);
      const {problem,revision,selection,suite,hash}=b;lastChecked=revision.code;
      assert.equal(revision.sha256,digestText(revision.code));
      const base={revisionId:revision.id,sha256:revision.sha256,suite,status:'complete',requested:1};
      if(url==='/api/evaluate'){
        const test=(b.privateCases||cases.cases)[0],observed=revision.code.includes('Hello World!')?'Hello World!':'Hello World';
        return {...base,problemRevision:null,judge:'Kattis Engine · personal checks',
          checks:[{id:'personal-01',kind:'personal',...test,observed,outcome:observed===test.expected?'passed':'wrong_answer'}]};
      }
      assert.ok(['/api/draft-samples','/api/practice-samples'].includes(url));
      return {...base,source:'kattis',slug:problem.slug,judge:'Kattnip · published samples v1',selection,problemRevision:hash,
        checks:[{id:'sample-01',kind:'sample',input:'Knuth-Morris-Pratt\n',expected:'KMP\n',
          observed:response==='pass'&&revision.code.includes('KMP')?'KMP\n':'KM\n',diagnostic:'',outcome:response==='pass'&&revision.code.includes('KMP')?'passed':'wrong_answer'}]};
    }
  };
  const h=harness('fixture','',()=>client,true);
  const {v,context}=h;
  context.globalStorageUri=file(path.join(root,phase));
  v.Uri.file=file;v.workspace.isTrusted=true;v.workspace.textDocuments=[];
  v.window.activeTextEditor=undefined;v.window.visibleTextEditors=[];
  v.window.showOpenDialog=async options=>[file(options.canSelectFolders?root:chosen)];
  v.workspace.openTextDocument=async u=>{
    const found=v.workspace.textDocuments.find(x=>x.fileName===u.fsPath);if(found)return found;
    const doc=new Document(fs.readFileSync(u.fsPath,'utf8'));Object.assign(doc,{fileName:u.fsPath,uri:u});
    v.workspace.textDocuments.push(doc);return doc;
  };
  v.window.showTextDocument=async document=>{
    const editor={document,setDecorations(){},selection:h.editor.selection};
    v.window.activeTextEditor=editor;v.window.visibleTextEditors=[editor];h.events.emit('active',editor);return editor;
  };
  const ui=h.openView(), action=(action,details={})=>ui.send({type:'action',action,...details});
  async function init(){await ui.send({type:'ready'});await action('connect');await action('closePair');}
  async function choose(slug){
    v.window.showQuickPick=async a=>a.at(-1);v.window.showInputBox=async()=>slug;
    await action('problem');await flush();
  }
  async function addCase(){
    v.window.showQuickPick=async a=>a[0];h.caseReply=async()=>({op:'save',input:'',expected:'Hello World!'});
    await action('cases');assert.equal(cases.cases.length,1);
  }
  function snapshot(){const {privateCheck,checkIssue,notice,score,bound,attempt,attemptName}=ui.current();
    return {privateCheck,checkIssue,notice,score:score?.label,bound,attempt,attemptName,measurements:[...calls]};}
  return {h,v,context,client,get hub(){return state},init,action,choose,addCase,snapshot,ui,get doc(){return v.window.activeTextEditor?.document},
    pass(){response='pass'},get lastChecked(){return lastChecked},open:filename=>{chosen=filename;return action('fromFile')}};
}
function family(t){
  const root=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'kattnip-files-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const fresh=async phase=>{const s=setup(root,phase);t.after(s.h.dispose);await s.init();return s};
  function write(name,text){
    const filename=path.join(root,name+'.cpp');
    fs.writeFileSync(filename,text,{mode:0o600});return filename;
  }
  return {fresh,write};
}
for(const reverse of [false,true])test('019 F01+04 same problem, opposite files, switch '+(reverse?'B to A':'A to B'),async t=>{
  const {fresh,write}=family(t),s=await fresh();
  const list=['KMP','KM'].map((x,i)=>write('Autori '+i,'// Kattis ID: autori\n#include <iostream>\nint main(){std::cout<<"'+x+'";}'));
  if(reverse)list.reverse();
  const [a,b]=list;
  const read=name=>fs.readFileSync(name,'utf8');
  s.pass();await s.open(a);await s.action('bind');await s.action('check');
  assert.equal(s.lastChecked,read(a));assert.equal(s.hub.revision.code,read(a));
  const old=s.doc;s.h.confirm=false;await s.open(b);
  assert.equal(s.doc,old);assert.equal(s.snapshot().bound,true);
  s.h.confirm=true;await s.open(b);await s.action('check');
  const state=s.ui.current();
  assert.equal(s.doc.fileName,b);assert.equal(state.attemptName,path.basename(b));
  assert.equal(state.file,'');assert.equal(state.bound,false);assert.equal(state.revision.sha256,hash(read(b)));
  assert.equal(s.lastChecked,read(b));assert.equal(s.hub.revision.code,read(a));
  assert.equal(state.privateCheck,(reverse?'1':'0')+'/1 local samples');
  assert.equal(state.score,null);assert.equal(state.checkIssue,undefined);
  await s.h.run('review');assert.equal(s.h.messages.at(-1)[0],state.privateCheck);
  await s.h.run('inspect');assert.equal(s.h.messages.at(-1)[0],state.privateCheck);
  await s.action('bind');await s.action('check');
  assert.equal(s.snapshot().score,state.privateCheck);assert.equal(s.snapshot().privateCheck,undefined);
  const count=s.snapshot().measurements.length;
  await s.v.window.showTextDocument(old);await s.action('check');
  assert.equal(s.snapshot().measurements.length,count);
  assert.equal(s.ui.current().revision,null);assert.equal(s.ui.current().score,null);
});
test('019 F02 failed lookup, cancellation, confirmed remap, restart and external change',async t=>{
  const {fresh,write}=family(t),s=await fresh();
  const file=write('Contest 07','int main(){}');
  const rows=()=>profile(s).read().files;
  for(const slug of ['autroii','down']){
    s.v.window.showInputBox=async()=>slug;await s.open(file);assert.equal(rows().length,0);
    assert.match(s.snapshot().notice,/No public problem|unavailable/);
  }
  s.v.window.showInputBox=async()=> 'r2';await s.open(file);
  assert.equal(rows()[0].slug,'r2');
  s.v.window.showInputBox=async()=> 'autori';s.h.confirm=false;
  await s.action('changeMapping');assert.equal(rows()[0].slug,'r2');
  assert.match(s.h.messages.at(-1)[1].detail,/r2 → autori/);
  s.h.confirm=true;await s.action('changeMapping');assert.equal(rows()[0].slug,'autori');
  assert.equal(fs.readFileSync(file,'utf8'),'int main(){}');
  const n=await fresh();await n.open(file);assert.equal(n.ui.current().problem.slug,'autori');
  assert.equal(n.doc.getText(),'int main(){}');
  fs.appendFileSync(file,' // changed');await n.action('draft');
  assert.match(n.snapshot().notice,/outside Kattnip/);
  n.v.workspace.textDocuments=[];await n.open(file);
  assert.equal(n.doc.getText(),'int main(){} // changed');
});
test('019 F03+04 no-sample named private Hello, no stale warnings, edit invalidates',async t=>{
  const s=await family(t).fresh();await s.choose('hello');
  assert.equal(s.ui.current().checkBlocked,'Use a C++ file first.');
  await s.action('check');assert.equal(s.snapshot().measurements.length,0);
  await s.action('draft');assert.equal(s.snapshot().checkIssue,undefined);
  s.doc.isDirty=true;
  s.h.edit('int main(){puts("Hello World");}',s.doc);await s.addCase();await s.action('check');
  assert.equal(s.snapshot().privateCheck,'0/1 personal · last run');
  assert.ok(!s.snapshot().checkIssue);assert.equal(s.snapshot().bound,false);
  s.h.edit('int main(){puts("Hello World!");}',s.doc);
  assert.equal(s.snapshot().privateCheck,undefined);
  await s.h.run('checkPersonal');assert.equal(s.snapshot().privateCheck,'1/1 personal · last run');
  assert.equal(s.hub.revision,null);assert.equal(s.snapshot().bound,false);
  assert.deepEqual(s.snapshot().measurements,['/api/evaluate','/api/evaluate']);
});
test('019 F06 save only on request, profile isolation, single restore, delete and expiry',async t=>{
  const {fresh}=family(t);
  async function start(phase){const s=await fresh(phase);await s.choose('hello');return s}
  async function options(s,op){
    let result;
    s.v.window.showQuickPick=async rows=>{result=rows.map(r=>r.op).filter(Boolean);return rows.find(r=>r.op===op)};
    await s.action('cases');return result;
  }
  const first=await start();await first.action('draft');await first.addCase();
  assert.equal((await options(await start(),'list')).includes('restore'),false);
  await options(first,'save');
  const other=await start('other');
  assert.equal((await options(other,'list')).includes('restore'),false);
  const second=await start();await second.action('draft');
  assert.ok((await options(second,'restore')).includes('restore'));
  assert.equal((await options(second,'list')).includes('restore'),false);
  second.doc.isDirty=true;second.h.edit('int main(){puts("Hello World!");}',second.doc);
  await second.action('check');assert.equal(second.snapshot().privateCheck,'1/1 personal · last run');
  assert.equal(second.hub.revision,null);await options(second,'delete');
  assert.equal((await options(await start(),'list')).includes('restore'),false);
  await options(first,'save');profile(first).change(data=>{data.caseArchives[0].until=Date.now()-1;});
  assert.equal((await options(await start(),'list')).includes('restore'),false);
  assert.equal(profile(first).read().caseArchives.length,0);
});
test('019 F05 backend/client agreement and no correctness claim for unsupported output rules',async()=>{
  const reader=src('reader016');
  const scored=["Output only the number.", "Output the short variation of the long name.", "Print a string.", "Write the result.", "Print n.", "Output a single integer k."];
  const ambiguous=["Print three values. The order of the values does not matter.", "Output a permutation of the input values.", "Print one of the valid outputs.", "Print two numbers, in whichever order you like.", "Print the values in any order.", "Print one of several acceptable sequences.", "Output the numbers according to a mystery scoring rule.", "Print a number. A checker will rank answers by proximity.", "Print any-correct result.", "Output any two acceptable numbers.", "Write the values using order-insensitive comparison.", "Print a number. Use an unknown rule.", "Write in arbitrary order.", "Use mystery scoring."];
  for(const phrase of [...scored,...ambiguous]){
    const state={selection:3,generation:3,problem:task('autori'),revision:{code:'int main(){}',id:crypto.randomUUID(),sha256:hash('int main(){}')}};
    const page=statement(state);page.blocks[3].text=phrase;
    const supported=scored.includes(phrase);
    if(!supported)page.reason='Sample comparison is unavailable for this checking rule.';
    const {origin,slug,url,language,title,metadata,blocks,samples,reason}=page;
    page.hash=digest([origin,slug,url,language,title,metadata,blocks,samples,reason]);
    page.suite=supported?'kattis/autori/samples-v1/'+digest([page.hash,samples]):null;
    reader.validate(page,state);
    assert.equal(reader.preview(page),!supported);
    if(!supported){
      const result={source:'kattis',judge:'Kattnip · published samples v1',status:'complete',requested:1,
        selection:3,slug,problemRevision:page.hash,suite:null,revisionId:state.revision.id,sha256:state.revision.sha256,
        checks:[{id:'sample-01',kind:'sample',input:samples[0].input,expected:samples[0].expected,observed:'PKM',outcome:'observed',diagnostic:''}]};
      const view=reader.summarize(result,state,page);
      assert.match(view.detail,/Example\nKMP[\s\S]+Observed locally\nPKM/);
      assert.equal(view.evidence,undefined);assert.equal(view.mismatch,undefined);
      result.checks[0].outcome='wrong_answer';
      assert.throws(()=>reader.summarize(result,state,page),/Mismatched/);
    }
  }
});

test('020 F1 M6 private attach, delayed paste protection and explicit saved reassociation',async t=>{
  const {fresh,write}=family(t),s=await fresh();
  const name=write('A','// Kattis ID: hello\nint main(){}\n');
  await s.choose('hello');
  const doc=await s.v.workspace.openTextDocument(file(name));await s.v.window.showTextDocument(doc);
  await s.action('useFile');
  assert.equal(s.snapshot().bound,false);assert.ok(s.snapshot().attempt);assert.equal(s.hub.revision,null);
  await s.action('bind');const prior=s.hub.revision;
  assert.equal(prior.code,doc.getText());
  doc.isDirty=true;s.h.edit('// Kattis ID: autori\nint main(){return 1;}\n',doc);
  await new Promise(resolve=>setTimeout(resolve,690));
  assert.equal(s.hub.revision,prior);assert.equal(s.snapshot().bound,false);
  assert.equal(s.snapshot().attempt,false);assert.match(s.snapshot().notice,/Sharing stopped/);
  fs.writeFileSync(name,doc.getText());doc.isDirty=false;
  s.v.window.showWarningMessage=async(_,options,...choices)=>choices.includes('Use autori')?'Use autori':choices[0];
  await s.open(name);assert.equal(s.ui.current().problem.slug,'autori');
  assert.ok(s.snapshot().attempt);assert.equal(s.snapshot().bound,false);
  assert.match(fs.readFileSync(name,'utf8'),/return 1/);
  const later=await fresh();await later.open(name);
  assert.equal(later.ui.current().problem.slug,'autori');
});
test('020 F2 F3 backup unchanged across edits, expiry preserved and empty private set releases hub cases',async t=>{
  const {fresh}=family(t),s=await fresh();await s.choose('hello');await s.action('draft');
  async function op(host,action,input,output){
    host.v.window.showQuickPick=async items=>items.find(i=>action==='add'?i.index===-1:action==='edit'?i.index===0:i.op===action);
    host.h.caseReply=async()=>output===undefined?{op:'cancel'}:output===''?{op:'remove'}:{op:'save',input,expected:output};
    await host.action('cases');
  }
  await op(s,'add','10','11');await op(s,'save');
  const backup=profile(s).read().caseArchives;
  await op(s,'edit','20','21');await op(s,'restore');
  await op(s,'edit','10','11');await op(s,'edit','10',undefined);
  assert.deepEqual(profile(s).read().caseArchives,backup);
  await op(s,'edit','10','');
  const calls=s.client.api;
  let sent;s.client.api=async(route,b,...rest)=>{if(route==='/api/evaluate')sent=b;return calls(route,b,...rest)};
  await s.h.run('checkPersonal');
  assert.ok(sent);assert.equal(sent.privateCases,undefined);assert.equal(sent.suite,(await calls('/api/practice-cases',{problem:s.hub.problem})).suite);
  for(let i=0;i<2;i++){
    const n=await fresh();await n.choose('hello');await op(n,'restore');await op(n,'edit','10','11');
    assert.deepEqual(profile(n).read().caseArchives,backup);
  }
  await op(s,'save');assert.equal(profile(s).read().caseArchives[0].cases[0].input,'20');
  await op(s,'delete');assert.equal(profile(s).read().caseArchives.length,0);
});
test('020 F4 F5 M6 unrelated edit survives, selected edit cancels and runner denial does no grading', async t=>{
  const {fresh,write}=family(t),s=await fresh();
  const name=write('A','// Kattis ID: autori\nint main(){}');await s.open(name);
  const other=await s.v.workspace.openTextDocument(file(write('B','int main(){}')));
  let release;const api=s.client.api;s.client.api=async(url,...args)=>{
    if(url==='/api/draft-samples')await new Promise(done=>release=done);
    return api(url,...args);
  };
  const check=s.action('check');await flush();
  assert.ok(s.ui.current().checking);s.h.edit('// unrelated',other);assert.ok(s.ui.current().checking);
  release();await check;assert.equal(s.snapshot().privateCheck,'0/1 local samples');
  s.h.edit('// still unrelated',other);assert.equal(s.snapshot().privateCheck,'0/1 local samples');
  const changed=s.action('check');await flush();
  s.doc.isDirty=true;s.h.edit('int main(){return 1;}',s.doc);
  release();await changed;assert.equal(s.snapshot().privateCheck,undefined);
  s.client.runnerReady=false;const count=s.snapshot().measurements.length;
  await s.h.run('check');assert.equal(s.snapshot().measurements.length,count);
  assert.match(s.ui.current().checkBlocked,/unavailable/);
});
test('F1 a pasted header after leading comments suspends sharing and can be repaired in place',async t=>{
  const {fresh,write}=family(t),s=await fresh(),name=write('hello','// Kattis ID: hello\nint main(){}\n');
  await s.open(name);await s.action('bind');
  const prior=s.hub.revision,doc=s.doc;
  const text='\n// Kattis ID: hello\n// Draft\n// Kattis ID: autori\nint main(){return 1;}';
  doc.isDirty=true;s.h.edit(text,doc);
  await new Promise(resolve=>setTimeout(resolve,720));
  assert.equal(s.hub.revision,prior);assert.equal(doc.getText(),text);assert(!s.snapshot().bound);
  s.v.window.showQuickPick=async items=>items.find(item=>item==='hello');
  s.v.window.showWarningMessage=async(_,options,...choices)=>choices[0];
  const show=s.v.window.showTextDocument;
  s.v.window.showTextDocument=async d=>{
    const editor=await show(d);
    editor.edit=async edit=>{
      const rows=d.getText().split('\n');
      edit({replace(range,content){rows[range.start.line]=content}});
      s.h.edit(rows.join('\n'),d);return true;
    };
    return editor;
  };
  doc.save=async()=>{fs.writeFileSync(name,doc.getText());doc.isDirty=false;return true};
  await s.open(name);
  assert.equal(s.hub.revision,prior);assert(s.snapshot().attempt);assert(!s.snapshot().bound);
  assert.equal(fs.readFileSync(name,'utf8'),text.replace('autori','hello'));
});

test('022 a named file must still be the same document, even if the basename repeats',async t=>{
  const {fresh,write}=family(t),s=await fresh();
  const a=write('Square','// Kattis ID: autori\nint main(){}');
  const folder=path.join(path.dirname(a),'other');fs.mkdirSync(folder);
  const b=path.join(folder,'Square.cpp');fs.copyFileSync(a,b);
  await s.choose('autori');
  const show=async fileName=>s.v.window.showTextDocument(await s.v.workspace.openTextDocument(file(fileName)));
  await show(a);
  const {candidateFile,candidateKey}=s.ui.current();
  assert.equal(candidateFile,'Square.cpp');assert.ok(candidateKey);
  await show(b);assert.notEqual(s.ui.current().candidateKey,candidateKey);
  await s.action('useFile',{candidateKey});assert(!s.ui.current().attempt);
  const key=s.ui.current().candidateKey,last=s.h.messages.length;
  await s.action('useFile',{candidateKey:key});
  assert.equal(s.h.messages.length,last);assert(s.ui.current().attempt);
  assert.equal(s.ui.current().bound,false);assert.equal(s.hub.revision,null);
  assert.equal(profile(s).read().files[0].path,b);
  await show(a);
  assert.equal(s.ui.current().attempt,false);
  const conflict=write('Conflict','// Kattis ID: hello\nint main(){}');
  await show(conflict);assert.equal(s.ui.current().candidateFile,undefined);
});
test('022 failed sample and long diagnostics survive private, revision and shared views',async t=>{
  const s=await family(t).fresh();
  await s.choose('autori');await s.action('draft');
  const original=s.client.api;
  let problem='mismatch';
  const full='note: same expression\n'.repeat(180)+'END OF REPORT';
  s.client.api=async (route,...rest)=>{
    const reply=await original(route,...rest);
    if(!route.endsWith('-samples'))return reply;
    if(problem==='compile')return {...reply,status:'compile_error',checks:[],diagnostic:full};
    if(problem==='empty')reply.checks[0].observed='';
    return reply;
  };
  await s.action('check');
  const proof=s.ui.current().localReport;
  assert.equal(proof.caseName,'Sample 1');
  assert.deepEqual(proof.difference,{input:'Knuth-Morris-Pratt\n',expected:'KMP\n',actual:'KM\n'});
  s.doc.isDirty=true;s.h.edit('int main(){return 1;}',s.doc);
  assert.equal(s.ui.current().localReport,undefined);
  problem='empty';await s.action('check');assert.equal(s.ui.current().localReport.difference.actual,'');
  problem='compile';await s.action('check');assert.equal(s.ui.current().localReport.detail,full);
  assert.equal(s.ui.current().checkDetail,full);
  assert(!s.hub.revision);s.h.config.liveChecks=false;
  await s.action('bind');assert(s.hub.revision);
  problem='mismatch';await s.action('check');
  assert.deepEqual(s.ui.current().localReport.difference,proof.difference);
});
test('022 personal case editor keeps literal quotes, line endings and Unicode, rejects unexpected removal',async t=>{
  const s=await family(t).fresh();await s.choose('hello');
  const literal={input:'"text"\n\n\tπ\n',expected:'\t</script>\n end \n'};
  s.v.window.showQuickPick=async rows=>rows.find(x=>x.index===-1);
  s.h.caseReply=async()=>({op:'save',...literal});await s.action('cases');
  const read=async()=>s.client.api('/api/practice-cases',{problem:s.hub.problem});
  assert.deepEqual((await read()).cases,[literal]);
  s.v.window.showQuickPick=async rows=>rows.find(x=>x.index===0);
  s.h.confirm=false;s.h.caseReply=async initial=>{assert.deepEqual(initial,literal);return {op:'remove'}};
  await s.action('cases');
  assert.deepEqual((await read()).cases,[literal]);
  assert.ok(!s.h.preview.webview.html.includes(literal.expected));
  assert.equal((s.h.preview.webview.html.match(/<textarea /g)||[]).length,2);
});
