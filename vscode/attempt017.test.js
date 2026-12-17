'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const cp = require('node:child_process');
const {createAttempts, starter, safeStem} = require('./attempt017');
const {createChallenges} = require('./challenge017');

const valid = () => true;
const task = slug => ({source:'kattis', slug, url:'https://open.kattis.com/problems/' + slug, version:null});
const hello = task('hello'), faktor = task('faktor');
const file = fsPath => ({scheme:'file',fsPath,toString:()=> 'file://' + fsPath});
function host(t, root) {
  if (!root) {
    root = fs.mkdtempSync(path.join(os.tmpdir(),'practice-017-'));
    t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  }
  const folder = path.join(root,'solutions');
  fs.mkdirSync(folder,{recursive:true});
  const log = [], picks = [], prompts = [], docs = new Map();
  const context = {globalStorageUri:file(path.join(root,'private')), subscriptions:[]};
  const select = (name, opt) => {log.push({name,opt}); return picks.shift();};
  const message = async (...args) => {log.push({name:'message',args}); return prompts.shift();};
  let saved;
  const v = {env:{}, Uri:{file}, Selection:class Selection {
    constructor(line,character){this.active={line,character};}
  }, window:{
    showOpenDialog:async opt => {const x = select('picker',opt); return x && [file(x)];},
    showInputBox:async opt => select('input',opt),
    showWarningMessage:message, showInformationMessage:message,
    async showTextDocument(document,opt){
      const prior = v.window.activeTextEditor;
      const editor = prior?.document === document ? prior : {document};
      v.window.activeTextEditor = editor;
      log.push({name:'show',opt}); return editor;
    }
  },workspace:{isTrusted:true, textDocuments:[],
    onDidSaveTextDocument:fn => {saved=fn; return {dispose(){}};},
    async openTextDocument(uri){
      if (docs.has(uri.fsPath)) return docs.get(uri.fsPath);
      const doc = {fileName:uri.fsPath,uri,languageId:'cpp',version:1,isDirty:false,isClosed:false,
        text:fs.readFileSync(uri.fsPath,'utf8'),getText(){return this.text;}};
      docs.set(uri.fsPath,doc);v.workspace.textDocuments.push(doc);
      return doc;
    }
  }};
  const api = createAttempts({v,context});
  const draft = (opts={})=> api.draft({problem:hello,title:'Hello World!',valid,...opts});
  return {root,folder,context,v,picks,prompts,log,docs,api,draft,saved:doc=>saved?.(doc)};
}

test('T13 cancel, profile persistence, explicit change and inaccessible destination',async t=>{
  const h=host(t);
  assert.equal(await h.draft(),undefined);
  assert.deepEqual(fs.readdirSync(h.folder),[]);
  h.picks.push(h.folder);
  assert.equal(await h.api.folder(),h.folder);
  const other=host(t,h.root);
  assert.equal(await other.api.folder(),h.folder);
  assert.equal(other.log.length,0);
  assert.equal(await other.api.folder(true),undefined);
  assert.equal(h.api.destination(),'solutions');
  const next=path.join(h.root,'new'); fs.mkdirSync(next);
  fs.chmodSync(h.folder,0o500);
  other.picks.push(next);
  assert.equal(await other.api.folder(),next);
  assert.equal(await h.api.folder(),next);
  fs.rmSync(next,{recursive:true});
  assert.equal(await h.draft(),undefined);
  assert.equal(fs.existsSync(next),false);
  assert.equal(fs.statSync(path.join(h.root,'private')).mode & 0o077,0);
});

test('T14 UTF-8 named starter, single write and same dirty editor on repeat',async t=>{
  const h=host(t); h.picks.push(h.folder);
  const first=await h.draft(),{doc,attempt}=first;
  assert.equal(doc.fileName,path.join(h.folder,'Hello World!.cpp'));
  assert.match(doc.text,/^\/\/ Kattis ID: hello\n\/\/ Hello World!\n#include <algorithm>/);
  assert.equal(doc.text,fs.readFileSync(doc.fileName,'utf8'));
  assert.deepEqual(h.api.match(doc,hello),attempt);
  assert.equal(attempt.uri,doc.uri.toString());
  const cursor=h.v.window.activeTextEditor.selection.active;
  assert.equal(doc.text.split('\n')[cursor.line-1],'void solve() {');
  assert.equal(cursor.character,4);
  h.v.window.activeTextEditor.selection=42;
  doc.isDirty=true;doc.version++;doc.text+='// precious draft';
  const next=await h.draft();
  assert.equal(next.doc,doc);
  assert.equal(next.attempt.id,attempt.id);
  assert.equal(h.v.window.activeTextEditor.selection,42);
  assert.equal(fs.readFileSync(doc.fileName,'utf8').includes('precious'),false);
});

test('T16 stale selection and corrupt, remote or untrusted state fail closed',async t=>{
  const h=host(t);h.picks.push(h.folder);
  await assert.rejects(h.draft({valid:()=>false}),/changed/i);
  h.v.env.remoteName='remote';
  await assert.rejects(h.draft(),/trusted/i);
  h.v.env.remoteName=undefined;h.v.workspace.isTrusted=false;
  await assert.rejects(h.draft(),/trusted/i);
  h.v.workspace.isTrusted=true;
  await assert.rejects(h.draft({problem:{...hello,url:faktor.url}}),/problem/i);
  assert.deepEqual(fs.readdirSync(h.folder),[]);
});

test('T16 Unicode, traversal, reserved names and duplicate titles',async t=>{
  const h=host(t);h.picks.push(h.folder);
  assert.equal(safeStem('Hello World!','hello'),'Hello World!');
  assert.equal(safeStem('CON','hello'),'hello');
  assert.equal(safeStem('..','hello'),'hello');
  assert.equal(safeStem('.../..\\bad\x00\u202e\nname','hello').match(/[\x00\n\/\\\u202e]|\.\./u),null);
  const first=await h.draft({title:'树木 🌳'.repeat(80)});
  assert.ok(Buffer.byteLength(path.basename(first.doc.fileName))<=255);
  assert.match(first.doc.fileName,/树木 🌳/);
  const second=await h.draft({problem:faktor,title:'树木 🌳'.repeat(80)});
  assert.match(path.basename(second.doc.fileName),/faktor/);
  assert.notEqual(first.doc.fileName,second.doc.fileName);
});

test('T16 simultaneous windows converge without overwriting any namesake or link',async t=>{
  const h=host(t), other=host(t,h.root);
  const outside=path.join(h.root,'private-draft.cpp');
  fs.writeFileSync(outside,'protected');
  fs.symlinkSync(outside,path.join(h.folder,'Hello World!.cpp'));
  h.picks.push(h.folder);other.picks.push(h.folder);
  const [a,b]=await Promise.all([h.draft(),other.draft()]);
  assert.equal(a.attempt.id,b.attempt.id);
  assert.equal(fs.readdirSync(h.folder).length,2);
  assert.equal(fs.readFileSync(outside,'utf8'),'protected');
  h.picks.push(path.join(h.folder,'Hello World!.cpp'));
  await assert.rejects(h.api.fromFile({valid}),/file/i);
  fs.renameSync(h.folder,h.folder+'-moved');
  fs.symlinkSync(h.folder+'-moved',h.folder);
  assert.equal(h.api.match(a.doc,hello),undefined);
  await assert.rejects(h.draft(),/file/i);
});

test('T16 preserve existing namesake, older draft and shared source',async t=>{
  const h=host(t), old=path.join(h.folder,'Hello World!.cpp');
  fs.writeFileSync(old,'// older\n');
  h.picks.push(h.folder);
  assert.equal(await h.draft(),undefined);
  h.prompts.push('Create separate draft');
  const prior='// recovered\r\nint main(){}\r\n';
  const result=await h.draft({prior});
  assert.notEqual(result.doc.fileName,old);
  assert.equal(result.doc.text,prior);
  assert.equal(fs.readFileSync(old,'utf8'),'// older\n');
  const legacy=path.join(h.folder,'Faktor.cpp');
  fs.writeFileSync(legacy,'// precious');
  h.prompts.push('Resume file');
  const resume=await h.draft({problem:faktor,title:'Faktor'});
  assert.equal(resume.doc.fileName,legacy);
  assert.equal(resume.doc.text,'// precious');
});

test('T17 explicit external file, legacy slug, ambiguous title, moved file and local title',async t=>{
  const h=host(t);h.picks.push(h.folder);const first=await h.draft();
  const external=path.join(h.root,'outside.cpp');
  fs.renameSync(first.doc.fileName,external);
  h.picks.push(external);
  const moved=await h.api.fromFile({valid});
  assert.equal(moved.slug,'hello');assert.equal(moved.doc.fileName,external);
  assert.equal(await h.api.folder(),h.folder);
  assert.equal(h.log.filter(x=>x.name==='picker').at(-1).opt.defaultUri.fsPath,h.folder);
  const legacy=path.join(h.folder,'faktor.cpp');
  fs.writeFileSync(legacy,'// legacy');
  h.picks.push(legacy);h.prompts.push('Use this ID');
  const item=await h.api.fromFile({valid});
  assert.equal(item.slug,'faktor');
  item.doc.isDirty=true;item.doc.text+=' unsaved';
  h.picks.push(legacy);
  const same=await h.api.fromFile({valid});
  assert.equal(same.attempt.id,item.attempt.id);assert.equal(same.doc.text,'// legacy unsaved');
  const title=path.join(h.root,'An interesting task.cpp');
  fs.writeFileSync(title,'// unknown');h.picks.push(title);
  const titles=[{slug:'example',title:'An interesting task'}];
  assert.equal((await h.api.fromFile({valid,titles})).slug,'example');
  const ambiguous=path.join(h.folder,'An interesting task.cpp');
  fs.writeFileSync(ambiguous,'// unknown');
  h.picks.push(ambiguous,'https://open.kattis.com/problems/other');
  titles.push({slug:'other',title:'An interesting task'});
  assert.equal((await h.api.fromFile({valid,titles})).slug,'other');
  h.picks.push(ambiguous);
  assert.equal((await h.api.fromFile({valid})).slug,'other');
  assert.equal(h.log.filter(x=>x.name==='input').length,1);
  assert.equal(fs.readFileSync(ambiguous,'utf8'),'// unknown');
});

test('T17–18 header conflicts, hostile comments and stale selection fail closed',async t=>{
  const h=host(t);h.picks.push(h.folder);const {doc}=await h.draft();
  assert.equal(h.api.match(doc,faktor),undefined);
  await assert.rejects(h.api.associate({doc,problem:faktor,valid}),/another problem/i);
  doc.text=doc.text.replace('hello','faktor');doc.isDirty=true;
  assert.equal(h.api.match(doc,hello),undefined);
  h.picks.push(doc.fileName);
  assert.equal(await h.api.fromFile({valid}),undefined);
  assert.match(h.log.at(-1).args[1].detail,/disagree/);
  fs.writeFileSync(doc.fileName,doc.text);doc.isDirty=false;
  h.picks.push(doc.fileName);
  assert.equal(await h.api.fromFile({valid}),undefined);
  assert.match(h.log.at(-1).args[1].detail,/disagree/);
  const attack=path.join(h.root,'x.cpp');
  fs.writeFileSync(attack,'// Kattis ID: https://evil.invalid/problems/trap\n');
  h.picks.push(attack);await assert.rejects(h.api.fromFile({valid}),/first line/i);
  fs.writeFileSync(attack,'// neutral');
  h.docs.delete(attack);
  const legacy=await h.v.workspace.openTextDocument(file(attack));h.prompts.push('Associate file');
  let turns=0;
  await assert.rejects(h.api.associate({doc:legacy,problem:hello,valid:()=>++turns<2}),/changed/i);
  assert.equal(h.api.match(legacy,hello),undefined);
});

test('T18 moved, replaced and saved files cannot follow another problem',async t=>{
  const h=host(t);h.picks.push(h.folder);
  const {doc,attempt}=await h.draft();
  const replacement=doc.fileName+'.tmp';
  fs.writeFileSync(replacement,doc.text);
  fs.renameSync(replacement,doc.fileName);
  assert.equal(h.api.match(doc,hello),undefined);
  h.saved(doc);
  assert.deepEqual(h.api.match(doc,hello),attempt);
  fs.writeFileSync(doc.fileName,'// branch checkout');
  assert.equal(h.api.match(doc,hello),undefined);
  const moved=path.join(h.folder,'moved.cpp');
  fs.renameSync(doc.fileName,moved);
  const as=await h.v.workspace.openTextDocument(file(moved));
  assert.equal(h.api.match(as,hello),undefined);
  assert.equal(h.api.match(as,faktor),undefined);
});

function clock(t) {
  const h=host(t);
  let wall=1000000000,mono=50000;
  const create=()=>createChallenges({...h,now:()=>wall,monotonic:()=>mono});
  const c=create();
  const advance=(w,m=w)=>{wall+=w;mono+=m;};
  const options={problem:faktor,title:'Faktor',minutes:30,valid,
    prior:{url:hello.url,follow:true},prepare:id=>h.draft({hidden:id,problem:faktor,title:'Faktor'})};
  return {...h,c,create,advance,options};
}

test('T31–32 simulated clock starts after opening, anonymous file, separate private state',async t=>{
  const h=clock(t);
  await assert.rejects(h.c.start({...h.options,minutes:45}),/30 min/);
  assert.equal(h.c.active(),undefined);
  assert.equal(await h.c.start(h.options),undefined);
  assert.equal(h.c.active(),undefined);
  h.picks.push(h.folder);
  const active=await h.c.start({...h.options,prepare:async id=>{
    h.advance(30000);
    await assert.rejects(h.create().start(h.options),/already/);
    return h.options.prepare(id);
  }});
  const {doc,challenge}=active;
  assert.match(path.basename(doc.fileName),/^Challenge-[0-9a-f]+\.cpp$/);
  assert.equal(challenge.remaining,1800000);
  assert.ok(!/faktor/i.test(doc.text+JSON.stringify(h.log)));
  assert.ok(!/Kattis ID|Local practice/.test(doc.text));
  assert.deepEqual(h.c.seen(),['faktor']);
  assert.equal(h.api.match(doc,faktor),undefined);
  assert.equal(h.api.match(doc,faktor,'different'),undefined);
  assert.deepEqual(h.api.match(doc,faktor,challenge.id),active.attempt);
  h.picks.push(doc.fileName);
  await assert.rejects(h.api.fromFile({valid}),/challenge/i);
  await assert.rejects(h.api.associate({doc,problem:hello,valid}),/challenge/i);
  await assert.rejects(h.create().start(h.options),/already/);
  await assert.rejects(h.c.rename(challenge.id),/reveal/i);
  h.c.assist(challenge.id);
  const reopened=await h.create().resume(challenge.id);
  assert.equal(reopened.challenge.assisted,true);
  assert.equal(reopened.attempt.id,active.attempt.id);
  assert.equal(reopened.doc,doc);
  assert.equal(h.api.match(reopened.doc,faktor),undefined);
  assert.deepEqual(h.api.match(reopened.doc,faktor,challenge.id),active.attempt);
  assert.deepEqual(h.c.finish(challenge.id,'cancel').prior,h.options.prior);
  assert.equal(h.c.active(),undefined);
  assert.equal(fs.existsSync(doc.fileName),true);
  await assert.rejects(h.c.start(h.options),/attempted/);
});

for(const minutes of [30,60,120])test('T33 simulated '+minutes+' min exact boundaries, duplicate window, suspend and restart',async t=>{
  const h=clock(t);h.picks.push(h.folder);
  const {challenge:c}=await h.c.start({...h.options,minutes});
  const other=h.create(),length=minutes*60000;
  h.advance(10000,0);
  assert.equal(other.active().remaining,length-10000);
  h.advance(length-10001);
  assert.equal(h.c.active().remaining,1);
  assert.equal(h.create().active().expired,false);
  assert.equal(other.finish(c.id,'expired'),undefined);
  h.advance(1);
  assert.equal(other.active().expired,true);
  assert.equal(h.create().active().remaining,0);
  h.advance(1);
  assert.equal(h.c.active().remaining,0);
  assert.throws(()=>h.c.assist(c.id));
  assert.equal(other.finish(c.id,'expired').reason,'expired');
  assert.equal(h.c.finish(c.id,'expired'),undefined);
});

test('T33 simulated wall rollback and monotonic reset do not grant more time',async t=>{
  const h=clock(t);h.picks.push(h.folder);
  await h.c.start(h.options);
  h.advance(25000);assert.equal(h.c.active().remaining,1775000);
  h.advance(-3600000,1000);
  assert.equal(h.create().active().remaining,1774000);
  h.advance(5000,-75000);
  assert.equal(h.create().active().remaining,1769000);
  h.advance(8000000,0);assert.equal(h.c.active().remaining,0);
  h.advance(-8000000,0);assert.equal(h.create().active().remaining,0);
});

test('T34 reveal before review, reject dirty rename, preserve collision, optional rename',async t=>{
  const h=clock(t);h.picks.push(h.folder);
  const {challenge:c,doc}=await h.c.start(h.options);
  assert.equal(h.c.finish(c.id,'review').slug,'faktor');
  assert.equal(fs.existsSync(doc.fileName),true);
  doc.isDirty=true;
  await assert.rejects(h.c.rename(c.id),/save/i);doc.isDirty=false;
  const named=path.join(h.folder,'Faktor.cpp');fs.writeFileSync(named,'// protected');
  await assert.rejects(h.c.rename(c.id),/already/i);
  assert.equal(fs.readFileSync(named,'utf8'),'// protected');
  fs.unlinkSync(named);
  assert.equal(await h.c.rename(c.id),undefined);
  assert.equal(fs.existsSync(doc.fileName),true);
  h.prompts.push('Rename file');
  const renamed=await h.c.rename(c.id);
  assert.equal(renamed.doc.fileName,named);
  assert.equal(renamed.attempt.id,c.attemptId);
  assert.equal(renamed.doc.text,doc.text);
  assert.equal(fs.existsSync(doc.fileName),false);
});

test('T15 isolated C++20 compile of saved starters and explicit adaptations',async t=>{
  const h=clock(t);h.picks.push(h.folder);
  const a=await h.draft();
  const local={source:'original',slug:'boundary-beacon',url:'http://127.0.0.1:8765/practice/boundary-beacon'};
  const b=await h.draft({problem:local,title:'Boundary Beacon'});
  const c=await h.c.start(h.options);
  const read=x=>fs.readFileSync(x.doc.fileName,'utf8');
  assert.equal(read(a),starter(hello,'Hello World!'));
  assert.match(read(b),/^\/\/ Archived draft/);
  assert.ok(!/faktor|Kattis ID/i.test(read(c)));
  const run=cp.spawnSync('python3',['-B','tests/cpp020.py'],{cwd:path.resolve(__dirname,'..'),
    input:JSON.stringify({kattis:read(a),local:read(b),hidden:read(c)}),encoding:'utf8',timeout:90000});
  assert.equal(run.status,0,run.stderr);
  console.log(run.stdout.trim());
});

test('T18 conflict while dirty preserves both copies and refuses reassociation',async t=>{
  const h=host(t);h.picks.push(h.folder);
  const {doc}=await h.draft();
  doc.isDirty=true;doc.text+='// unsaved work\n';
  fs.writeFileSync(doc.fileName,'// external');
  assert.equal(h.api.match(doc,hello),undefined);
  h.picks.push(doc.fileName);
  await assert.rejects(h.api.fromFile({valid}),/external edit/i);
  await assert.rejects(h.api.associate({doc,problem:hello,valid}),/external edit/i);
  assert.match(doc.text,/unsaved work/);
  assert.equal(fs.readFileSync(doc.fileName,'utf8'),'// external');
  fs.writeFileSync(doc.fileName,doc.text);doc.isDirty=false;
  h.saved(doc);
  assert.equal(h.api.match(doc,hello).slug,'hello');
});

test('T16 independent host workers lock the same profile before publishing',async t=>{
  const h=host(t);h.picks.push(h.folder);await h.api.folder();
  const {Worker}=require('node:worker_threads');
  const js=`
    const {workerData:d,parentPort}=require('node:worker_threads');
    const fs=require('node:fs');
    const file=fsPath=>({scheme:'file',fsPath,toString:()=> 'file://'+fsPath});
    const {createAttempts}=require(d.module);
    const context={globalStorageUri:file(d.storage),subscriptions:[]};
    const v={env:{},Uri:{file},Selection:class{},window:{showTextDocument:async document=>({document})},
      workspace:{isTrusted:true,openTextDocument:async uri=>({uri,fileName:uri.fsPath,languageId:'cpp',
        getText:()=>fs.readFileSync(uri.fsPath,'utf8')})}};
    createAttempts({v,context}).draft({problem:d.problem,title:'Hello World!',valid:()=>true})
      .then(row=>parentPort.postMessage(row.attempt));
  `;
  function run(){
    return new Promise((resolve,reject)=>{
      const worker=new Worker(js,{eval:true,workerData:{module:require.resolve('./attempt017'),
        storage:h.context.globalStorageUri.fsPath,problem:hello}});
      worker.once('message',resolve);worker.once('error',reject);
    });
  }
  const results=await Promise.all([run(),run(),run(),run()]);
  assert.equal(new Set(results.map(x=>x.id)).size,1);
  assert.deepEqual(fs.readdirSync(h.folder),['Hello World!.cpp']);
});

test('T16 interrupted write leaves no partial draft or binding',async t=>{
  const h=host(t);h.picks.push(h.folder);await h.api.folder();
  const original=fs.writeFileSync;
  const write=t.mock.method(fs,'writeFileSync',function(fd,text,...args){
    if(typeof fd==='number' && typeof text==='string' && text.startsWith('// Kattis ID:')){
      original(fd,text.slice(0,5),...args);
      throw Object.assign(Error('interrupted'),{code:'ENOSPC'});
    }
    return original(fd,text,...args);
  });
  await assert.rejects(h.draft(),/folder/i);
  write.mock.restore();
  assert.deepEqual(fs.readdirSync(h.folder),[]);
  assert.deepEqual(createChallenges(h).seen(),[]);
  assert.ok(await h.draft());
});

test('T34 never rename a replaced challenge draft while the dialog is open',async t=>{
  const h=clock(t);h.picks.push(h.folder);
  const {challenge,doc}=await h.c.start(h.options);
  h.c.finish(challenge.id,'reveal');
  h.v.window.showWarningMessage=async()=>{
    fs.writeFileSync(doc.fileName,'// external edit');
    return 'Rename file';
  };
  await assert.rejects(h.c.rename(challenge.id),/save/i);
  assert.equal(fs.readFileSync(doc.fileName,'utf8'),'// external edit');
  assert.equal(fs.existsSync(path.join(h.folder,'Faktor.cpp')),false);
});

test('T13 fresh desktop userdata profile and strict local folder URI',async t=>{
  const h=host(t);
  h.context.globalStorageUri={...file(path.join(h.root,'Code','User','globalStorage','local-practice.kattis-engine')),
    scheme:'vscode-userdata'};
  h.picks.push(h.folder);
  const {doc}=await h.draft();
  assert.equal(doc.fileName,path.join(h.folder,'Hello World!.cpp'));
  assert.equal(h.log.filter(e=>e.name==='picker').length,1);
  h.v.window.showOpenDialog=async()=>[{...file(h.folder),scheme:'vscode-userdata'}];
  await assert.rejects(h.api.folder(true),/permissions/);
  h.context.globalStorageUri={...file(h.root),scheme:'vscode-remote'};
  await assert.rejects(h.draft(),/local storage URI/);
});

// These child processes stop at real filesystem / editor boundaries, bypassing
// all JS finally handlers. Only the temporary test folder is visible to them.
for(const point of ['link','mapping','editor','clock']){
  test('C01 abrupt stop after '+point+', restart and preserve original anonymous source',async t=>{
    const h=host(t);
    const script=[
      "const fs=require('node:fs'),path=require('node:path');",
      "const {createAttempts}=require('./attempt017'),{createChallenges}=require('./challenge017');",
      "const file="+file.toString()+";const task="+task.toString()+";",
      host.toString(),
      "const phase=process.argv[1], h=host(null,process.argv[2]);h.picks.push(h.folder);",
      "const link=fs.linkSync;",
      "if(phase==='link')fs.linkSync=(a,b)=>{link(a,b);if(b.endsWith('.cpp'))process.exit(42)};",
      "if(phase==='mapping')h.v.workspace.openTextDocument=async()=>process.exit(42);",
      "if(phase==='editor')h.v.window.showTextDocument=async()=>process.exit(42);",
      "const c=createChallenges(h), problem=task('faktor'), valid=()=>true, title='Faktor';",
      "c.start({minutes:60,problem,title,valid,prepare:hidden=>h.api.draft({problem,title,hidden,valid})})",
      ".then(()=>process.exit(phase==='clock'?42:41));"
    ].join('\n');
    const child=cp.spawnSync(process.execPath,['-e',script,point,h.root],{cwd:__dirname,encoding:'utf8',timeout:10000});
    assert.equal(child.status,42,child.stderr);
    const recovered=createChallenges(h),initial=recovered.active();
    assert.equal(!!initial.unstarted,point!=='clock');
    assert.equal(recovered.seen().includes('faktor'),point==='clock');
    const files=fs.readdirSync(h.folder);
    assert.equal(files.length,1);assert.match(files[0],/^Challenge-[0-9a-f]{8}\.cpp$/);
    const name=path.join(h.folder,files[0]),bytes=fs.readFileSync(name,'utf8');
    assert.doesNotMatch(bytes,/faktor/i);
    const a=await recovered.resume(initial.id),b=await createChallenges(h).resume(initial.id);
    assert.equal(a.doc.fileName,name);assert.equal(a.doc.getText(),bytes);
    assert.equal(a.attempt.id,b.attempt.id);assert.equal(a.challenge.deadline,b.challenge.deadline);
    if(point==='clock')assert.equal(initial.deadline,b.challenge.deadline);
    assert.deepEqual(recovered.seen(),['faktor']);
    assert.equal(recovered.finish(initial.id,'reveal').attemptId,a.attempt.id);
    assert.equal(fs.readFileSync(name,'utf8'),bytes);
  });
}
test('C01 context change during editor show leaves an unclocked draft, cancellation and explicit release keep edits',async t=>{
  const h=clock(t);h.picks.push(h.folder);
  const show=h.v.window.showTextDocument;let ok=true;
  h.v.window.showTextDocument=async doc=>{const editor=await show(doc);ok=false;return editor};
  await assert.rejects(h.c.start({...h.options,valid:()=>ok}),/changed/);
  const before=h.create().active();
  assert.equal(before.unstarted,true);assert.deepEqual(h.c.seen(),[]);
  h.advance(60000);assert.equal(h.c.active().remaining,1800000);
  const doc=h.v.window.activeTextEditor.document;
  doc.text+='\n// my work';doc.isDirty=true;
  assert.equal(h.c.finish(before.id,'reveal').id,before.id);assert.ok(doc.text.endsWith('// my work'));
  assert.equal(h.c.active(),undefined);
  assert.ok(h.api.match(doc,faktor));
});

test('C01 legacy interrupted mapping can be released without starting a new timer or changing source',async t=>{
  const h=clock(t);h.picks.push(h.folder);
  const {doc}=await h.c.start(h.options);
  const storage=require('./attempt017').profile(h);
  // Original orphan shape from 018, with only a hidden row surviving.
  storage.change(data=>{delete data.challenge;});
  const before=fs.readFileSync(doc.fileName,'utf8');
  h.picks.push(doc.fileName);
  assert.equal(await h.api.fromFile({valid}),undefined);
  assert.ok(storage.read().files[0].hidden);
  assert.doesNotMatch(JSON.stringify(h.log),/faktor/i);
  h.picks.push(doc.fileName);h.prompts.push('Release and reveal');
  const resumed=await h.api.fromFile({valid});
  assert.equal(resumed.slug,'faktor');
  assert.equal(h.c.active(),undefined);
  assert.equal(fs.readFileSync(doc.fileName,'utf8'),before);
  assert.ok(h.api.match(doc,faktor));
});

test('C01 losing the active editor during first show or retry cannot silently start the timer',async t=>{
  const h=clock(t);h.picks.push(h.folder);
  const show=h.v.window.showTextDocument;
  h.v.window.showTextDocument=async doc=>{
    const editor=await show(doc);h.v.window.activeTextEditor=undefined;return editor;
  };
  await assert.rejects(h.c.start(h.options),/changed/);
  const recovery=h.create().active();
  assert.ok(recovery.unstarted);
  await assert.rejects(h.create().resume(recovery.id),/changed/);
  assert.ok(h.c.active().unstarted);
  h.v.window.showTextDocument=show;
  const opened=await h.create().resume(recovery.id);
  assert.equal(opened.challenge.remaining,1800000);
  assert.equal(h.docs.size,1);
});
test('020 F1 saved header conflict repairs only the first line after confirmation',async t=>{
  const h=host(t);h.picks.push(h.folder);
  const {doc}=await h.draft();
  const original=doc.text;
  h.v.Range=class {constructor(a,b,c,d){this.end=d}};
  const editor=h.v.window.activeTextEditor;
  editor.edit=async action=>{
    action({replace(range,body){doc.text=body+doc.text.slice(range.end);doc.version++;doc.isDirty=true}});
    return true;
  };
  doc.save=async()=>{fs.writeFileSync(doc.fileName,doc.text);doc.isDirty=false;h.saved(doc);return true};
  doc.text=doc.text.replace('hello','faktor');doc.version++;await doc.save();
  h.picks.push(doc.fileName);h.prompts.push('Keep hello','Associate file','Save and associate');
  const fixed=await h.api.fromFile({valid,validate:async p=>assert.equal(p.slug,'hello')});
  assert.equal(fixed.slug,'hello');assert.equal(fs.readFileSync(doc.fileName,'utf8'),original);
  h.picks.push('faktor');h.prompts.push('Save and associate');
  const changed=await h.api.fromFile({valid,changeDoc:doc,validate:async p=>assert.equal(p.slug,'faktor')});
  assert.equal(changed.slug,'faktor');assert.equal(fs.readFileSync(doc.fileName,'utf8'),original.replace('hello','faktor'));
});
test('M8 From file recovers archived work without sharing, rewriting or reopening an exercise',async t=>{
  const h=host(t);h.picks.push(h.folder);
  const old={source:'original',slug:'boundary-beacon',url:'http://127.0.0.1:8765/practice/boundary-beacon'};
  const {doc}=await h.draft({problem:old,title:'Archived'});
  doc.text=doc.text.replace('// Archived draft','// Local practice');
  fs.writeFileSync(doc.fileName,doc.text);h.saved(doc);
  const before=fs.readFileSync(doc.fileName);
  const storage=require('./attempt017').profile(h), record=storage.read();
  doc.isDirty=true;doc.text+='\n// unsaved\n';h.v.window.activeTextEditor=undefined;
  const validate=()=>assert.fail('No request or Kattis lookup for archived files');
  h.picks.push(doc.fileName);h.prompts.push(undefined);
  assert.equal(await h.api.fromFile({valid,validate}),undefined);
  assert.equal(h.v.window.activeTextEditor,undefined);
  h.picks.push(doc.fileName);h.prompts.push('Open file only');
  assert.equal(await h.api.fromFile({valid,validate}),undefined);
  assert.equal(h.v.window.activeTextEditor.document,doc);
  assert.ok(doc.isDirty&&doc.getText().includes('// unsaved'));
  assert.deepEqual(storage.read(),record);
  assert.deepEqual(fs.readFileSync(doc.fileName),before);
  await assert.rejects(h.api.fromFile({valid,changeDoc:doc,validate}),/Save As/);
  assert.deepEqual(storage.read(),record);
});
