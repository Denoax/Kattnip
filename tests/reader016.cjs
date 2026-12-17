'use strict';
// Run through tests/reader016.py. Receive an ephemeral hub's bearer via stdin.
// Only the test transport's port changes. Use the actual MCP and reader clients.
const assert = require('node:assert/strict');
const {Client} = require('../vscode/client');
const reader = require('../vscode/reader016');
const http = require('node:http');
const {port,token,live,window} = JSON.parse(require('node:fs').readFileSync(0, 'utf8'));
let last;
function send(path,headers,body,timeout,signal) {
  const payload=Buffer.from(body===undefined?'':JSON.stringify(body));
  return new Promise((resolve,reject)=>{
    const req=http.request({hostname:'127.0.0.1',port,path,signal,method:body===undefined?'GET':'POST',agent:false,
      headers:{...headers,Host:'127.0.0.1:8765','Content-Type':'application/json','Content-Length':payload.length}},res=>{
      const chunks=[];
      res.on('error',reject);
      res.on('data',c=>chunks.push(c));
      res.on('end',()=>{
        const value=chunks.length?JSON.parse(Buffer.concat(chunks)):undefined;
        if (res.statusCode>=300) return reject(Error(value.error));
        if (path==='/api/practice-samples') last=value;
        resolve(value);
      });
    });
    req.setTimeout(timeout,()=>req.destroy(Error('timeout')));
    req.on('error',reject);
    req.end(payload);
  });
}

async function main(){
  const client=new Client(token,send);client.ownerKey=window;
  let state=await client.start();
  async function select(slug) {
    state=await client.call('select_problem',{base:state.generation,url:'https://open.kattis.com/problems/'+slug,refresh:true});
    return reader.read(client,state);
  }
  async function push(code) {
    const prev=state.selection;
    state=await client.call('push_revision',{base:state.generation,url:state.problem.url,code});
    assert.equal(state.selection,prev);
  }
  function receipt(snapshot){
    console.log(snapshot.slug, 'title verified',snapshot.metadata.length,'metadata',snapshot.blocks.length,'blocks',
      snapshot.blocks.filter(b=>b.kind==='diagram').length,'diagrams',snapshot.samples.length,'samples',
      snapshot.reason||'token comparison',snapshot.hash);
  }
  const empty=await reader.read(client,state);
  assert.equal(empty.title,'Hello World!');
  assert.equal(empty.samples.length,0);
  assert.match(empty.reason,/No published samples/);
  assert.equal(empty.suite,null);
  receipt(empty);
  if (live) {
    for (const slug of ['guess','qaly','planina']) {
      const s=await select(slug);
      assert.equal(s.title,({guess:'Guess the Number',qaly:'Quality-Adjusted Life-Year',planina:'Planina'})[slug]);
      assert(s.metadata.some(m=>m.label.includes('Memory')));
      assert(s.metadata.some(m=>m.label.includes('Time')));
      if(slug!=='guess') assert(s.blocks.some(b=>b.kind==='diagram'));
      if(slug==='planina') {
        assert.equal(s.samples.length,3);
        assert(s.blocks.some(b=>b.text.startsWith('1. ') && b.text.length>3));
        assert(s.blocks.some(b=>b.text.startsWith('2. ') && b.text.length>3));
        assert(!s.blocks.some(b=>b.text.trim()==='•'));
      }
      else assert.match(s.reason,/unavailable/);
      receipt(s);
    }
  } else {
    const one=await select('empty');
    assert.deepEqual(one.samples,[{label:'Sample 1',input:'',expected:'hello!\n'}]);
    await push('int main(){}');
    const measured=await reader.run(client,state,one);
    assert.equal(measured.witness.input,'');
    assert.match(measured.detail,/\(empty input\)/);
    assert.match(measured.detail,/\(empty output\)/);
    console.log('PASS output-only sample, empty stdin and empty stdout are explicit');
  }
  const s=await select('faktor');
  assert.equal(s.title,'Faktor');
  assert(s.blocks.some(b=>b.text.includes('≤')));
  assert.equal(s.samples.length,3);
  assert.equal(s.samples[0].input,live?'38 24\n':'  3\t4   \n\n');
  receipt(s);
  const problem=state.problem;
  const personal=()=>client.api('/api/practice-cases',{problem});
  assert.deepEqual(await personal(),{suite:null,cases:[]});
  const forgeries=[{selection:s.selection-1},{url:problem.url+'/contest'},{origin:'http://open.kattis.com'},
    {slug:'other'},{language:'sv'},{hash:'0'.repeat(64)},{suite:s.suite+'a'},{title:'\0'},
    {samples:[...s.samples].reverse()},{metadata:[]},{blocks:[{kind:'diagram',text:'x',src:'https://invalid'}]},
    {blocks:[{kind:'paragraph',text:'x'.repeat(64001)}]},{samples:[...s.samples,s.samples[0]]}];
  for(const patch of forgeries) assert.throws(()=>reader.validate({...s,...patch},state),/Mismatched/);
  assert.throws(()=>reader.validate(s,{...state,problem:{...problem,source:'original'}}),/Mismatched/);
  console.log('PASS rejected',forgeries.length+1,'altered statements, source and selection mismatches');
  await push('#include <cstdio>\nint main(){puts("wrong");}');
  const wrong=await reader.run(client,state,s);
  assert.equal(wrong.label,'0/3 local samples');
  assert.equal(wrong.witness.observed,'wrong\n');
  assert.equal(wrong.witness.input,s.samples[0].input);
  assert.equal(wrong.witness.expected,s.samples[0].expected);
  assert.deepEqual(await personal(),{suite:null,cases:[]});
  const old=state;
  await push(live?'#include <cstdio>\nint main(){int a,i;scanf("%d%d",&a,&i);printf("%d\\n",a*(i-1)+1);}':
    '#include <cstdio>\nint main(){int a,b;scanf("%d%d",&a,&b);printf("%d\\n",a+b);}');
  await assert.rejects(reader.run(client,old,s),/revision changed/);
  const corrected=await reader.run(client,state,s,wrong.evidence);
  assert.equal(corrected.label,'3/3 local samples');
  assert.equal(corrected.changes.recovered,3);
  assert.deepEqual(await personal(),{suite:null,cases:[]});
  console.log('PASS real isolated g++ on',live?'published':'fixture','pairs, zero personal cases, stale revision refused',
    wrong.label,'→',corrected.label,'revision hashes',old.revision.sha256,state.revision.sha256);
  const c=last.checks;
  const bad=[{source:'original'},{judge:'Kattis Engine · personal checks'},{selection:0},{slug:'other'},{problemRevision:null},
    {suite:'personal-v1/'},{status:'other'},{revisionId:old.revision.id},{sha256:old.revision.sha256},{requested:1},
    {checks:[...c].reverse()},{checks:c.slice(0,1)},...['id','kind','input','expected','outcome'].map(key=>({checks:[{...c[0],[key]:'personal'},...c.slice(1)]}))];
  for(const patch of bad) assert.throws(()=>reader.summarize({...last,...patch},state,s),/Mismatched/);
  console.log('PASS rejected',bad.length,'altered evidence fields, inventories, sources, case kinds and ordering');
  if(live)return;
  const web={Origin:'http://127.0.0.1:8765','X-Kattis-Web':'1','Sec-Fetch-Site':'same-origin'};
  const request={problem,base:null,cases:[{input:'5 1',expected:'6'}]};
  await assert.rejects(send('/api/practice-cases',web,request,5000),/installed editor/);
  assert.deepEqual(await personal(),{suite:null,cases:[]});
  const saved=await client.api('/api/practice-cases',request);
  const result=await client.api('/api/evaluate',{problem,revision:state.revision,suite:saved.suite});
  assert.equal(result.checks[0].kind,'personal');
  assert.equal(result.checks[0].outcome,'passed');
  assert.equal((await reader.run(client,state,s)).label,'3/3 local samples');
  assert.deepEqual(await personal(),saved);
  console.log('PASS real pre-existing personal suite independent and unchanged');
  const body={problem,selection:state.selection,revision:state.revision,suite:s.suite,hash:s.hash};
  for(const patch of [{selection:0},{suite:saved.suite},{hash:'0'.repeat(64)},{revision:{...state.revision,code:''}},{samples:s.samples}]){
    await assert.rejects(client.api('/api/practice-samples',{...body,...patch}),/changed|hash|Unexpected/);
  }
  await push('not c++');
  const compile=await reader.run(client,state,s);
  assert.equal(compile.label,'Compile error');
  assert.match(compile.detail,/main\.cpp/);
  await push('int main(){volatile int x=0;for(;;)x=1;}');
  const timeout=await reader.run(client,state,s);
  assert.equal(timeout.label,'Time limit');
  assert(!timeout.evidence);
  console.log('PASS server refused stale or enlarged payloads. Actual compiler and runtime limit diagnostics');
  const ctl=new AbortController();
  const pending=reader.run(client,state,s,null,ctl.signal);
  setTimeout(()=>ctl.abort(),100);
  await assert.rejects(pending,{name:'AbortError'});
  const slow=reader.run(client,state,s);
  await new Promise(r=>setTimeout(r,120));
  const previous=state;
  const again=await select('faktor');
  assert.notEqual(previous.selection,state.selection);
  assert.equal(again.hash,s.hash);
  assert.throws(()=>reader.validate(s,state),/Mismatched/);
  await assert.rejects(slow,/practice problem changed/);
  await select('hello');
  await assert.rejects(reader.run(client,previous,s),/practice problem changed/);
  console.log('PASS aborted pending run, same-slug refresh, stale running result discarded, problem switch refused');
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
