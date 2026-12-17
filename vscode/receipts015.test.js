'use strict';
// No account, service or external requests. The status protocol here is a transport double.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {receiptStore,parseVerdict,parseManual,uploadID,compiler,poll}=require('./receipts015');
const id='12345678';
function record(){
  const row={slug:'hello',id,url:'https://open.kattis.com/submissions/'+id,sha256:'a'.repeat(64),at:1000};
  return {row,user:'fixture',revision:{sha256:row.sha256,code:'sample only'}};
}
async function replay(responses){
  const saved=record(),job={controller:new AbortController()},routes=[],waits=[],progress=[];
  const request=async({route,headers,signal})=>{
    routes.push(route);assert.equal(signal,job.controller.signal);assert.equal(headers.Cookie,'synthetic');
    const next=responses.shift();
    if(next instanceof Error)throw next;
    const {status,body,headers:received={}}=next;
    return {code:status||200,headers:received,text:JSON.stringify(body)};
  };
  await poll({request,job,cookie:'synthetic',saved,once:false,
    wait:async ms=>{waits.push(ms);},valid:()=>true,notify:()=>progress.push({...saved.row}),readAllowed:true});
  assert.ok(routes.every(route=>route==='/submissions/'+id+'?json'));
  return {...saved,waits,progress,routes};
}
test('015 status map and failure eligibility agree with pinned Kattis client',async()=>{
  const names=['New','New','Waiting for compile','Compiling','Waiting for run','Running',
    'Judge Error',null,'Compile Error','Run Time Error','Memory Limit Exceeded','Output Limit Exceeded',
    'Time Limit Exceeded','Illegal Function','Wrong Answer',null,'Accepted'];
  for(const [status_id,status] of names.entries()){
    const result=await replay([{body:{status_id,submission_id:id}}]);
    assert.equal(result.row.status,status||'Verdict unavailable');
    assert.equal(result.row.final,!!status&&status_id>5);
    assert.equal(result.row.canExplain,status_id>=8&&status_id<=14);
    assert.equal(!!result.confirmed,status_id===16);
    assert.equal(result.routes.length,1);
  }
});
test('015 polling honors backoff, progress, absent poll request, timeout and loss',async()=>{
  const stage=(status_id,ms)=>({body:{status_id,testcase_index:3},headers:{'x-kattis-nextpoll':ms}});
  const ok=await replay([stage(2,'0'),stage(3,'1520'),stage(5,'2500'),stage(14,'1')]);
  assert.deepEqual(ok.waits,[1000,1520,2500]);
  assert.deepEqual(ok.progress.map(p=>p.status),['Waiting for compile','Compiling','Running','Wrong Answer']);
  assert.equal(ok.row.detail,'Test case 3');assert.equal(ok.row.correlation,'Receipt URL and session');
  assert.equal(ok.row.provenance,'official');
  for(const ms of [undefined,'-1','invalid','60001']){
    const stopped=await replay([stage(5,ms)]);
    assert.equal(stopped.routes.length,1);assert.equal(stopped.waits.length,0);
    assert.match(stopped.row.detail,/paused/);
  }
  for(const response of [Error('synthetic secret'),{status:302,headers:{location:'https://invalid.invalid'}},
      {body:{status_id:16},headers:{'x-robots-tag':'none'}},{status:403},{status:429,headers:{'retry-after':'9'}}]){
    const failed=await replay([response]);
    assert.equal(failed.row.status,'Verdict unavailable');assert.equal(failed.row.id,id);
    assert.equal(failed.row.canExplain,false);assert.equal(failed.routes.length,1);
    assert.doesNotMatch(JSON.stringify(failed.row),/secret|invalid.invalid/);
    if(response.status===429)assert.ok(failed.row.retryAt>=Date.now()+8000);
  }
});
test('015 no proof from malformed, contradictory or missing echoes. Missing echo preserves an eligible failure',async()=>{
  const accepted=await replay([{body:{status_id:16}}]);
  assert.equal(accepted.confirmed,null);assert.equal(accepted.row.correlation,'Receipt URL and session');
  const failed=await replay([{body:{status_id:8,feedback_html:'<div><pre>line 7\nexpected &quot;;&quot;</pre></div>'}}]);
  assert.equal(failed.row.diagnostic,'line 7\nexpected ";"');assert.equal(failed.row.canExplain,true);
  for(const data of [{submission_id:null},{submission_id:'0'+id},{submission_id:123.5},
    {submission_id:999},{submissionId:9876},{id:'789',submission_id:id}]){
    assert.throws(()=>parseVerdict({status_id:16,...data},id),/receipt/);
  }
  for(const invalid of ['<img src=x>','<pre><script>bad()</script></pre>','<pre>unclosed'])assert.equal(compiler(invalid),undefined);
  assert.equal(compiler('<pre>'+'x'.repeat(5000)+'</pre>').length,1600);
  assert.equal(compiler('<pre>abc\x00def\u202e xyz</pre>'),'abc def  xyz');
});
test('015 strict upload IDs and revision-bound result file',()=>{
  assert.equal(uploadID({code:200,text:'Submission ID: '+id+'.'}),id);
  for(const text of ['Submission ID: 1\nSubmission ID: 1','Submission ID: 0','Submission ID: 1xyz',
    'Submission ID: 1<script>', 'Submission ID: 11111111111111111111111111111']){
    assert.throws(()=>uploadID({code:200,text}),/may have reached/);
  }
  const saved=record();
  const data={slug:saved.row.slug,url:saved.row.url,sha256:saved.row.sha256,account:'fixture',
    submission_id:id,status_id:13};
  assert.equal(parseManual(JSON.stringify(data),saved,'fixture').status,'Illegal Function');
  for(const diff of [{slug:'other'},{url:data.url+'?json'},{account:'other'},{sha256:'b'.repeat(64)},
    {submission_id:undefined},{submission_id:'2'},{status_id:7}]){
    assert.throws(()=>parseManual(JSON.stringify({...data,...diff}),saved,'fixture'));
  }
});
test('015 bounded private cache never retains credentials, UI text, snapshots or verdict authority',async()=>{
  const data=new Map(),secrets={store:async(k,v)=>data.set(k,v),get:async k=>data.get(k),delete:async k=>data.delete(k)};
  const store=receiptStore(secrets);
  const entries=Array.from({length:50},(_,i)=>({...record().row,id:String(i+1),url:'ignored',
    code:'private source',diagnostic:'private compiler text',cookie:'secret cookie',status:'Accepted',confirmed:true}));
  assert.ok(await store.save('owner',entries));
  assert.doesNotMatch([...data.values()][0],/private|cookie|Accepted|confirmed|ignored/);
  assert.deepEqual(await store.load('another'),[]);
  const recent=await store.load('owner');
  assert.equal(recent.length,32);assert.equal(recent[0].status,'Saved receipt');assert.equal(recent[0].final,false);
  const write=store.save('owner',entries),clear=store.clear('owner');
  assert.ok(await write);assert.ok(await clear);assert.equal(data.size,0);
  assert.equal(await receiptStore({store:async()=>{throw Error();}}).save('owner',entries),false);
});
test('018 separate windows preserve other owners and explicitly read through the 017 record',async()=>{
  const data=new Map(),secrets={get:async k=>data.get(k),store:async(k,v)=>data.set(k,v),delete:async k=>data.delete(k)};
  const a=receiptStore(secrets),b=receiptStore(secrets);
  await a.save('ownerA',[{...record().row,id:'123'}]);
  const [key,value]=[...data][0];
  data.set('kattnip.015.receipts',value);data.delete(key);
  assert.equal((await a.load('ownerA'))[0].id,'123');
  assert.deepEqual(await b.load('ownerB'),[]);
  await b.save('ownerB',[{...record().row,id:'345'}]);
  assert.equal((await b.load('ownerB'))[0].id,'345');
  assert.equal((await a.load('ownerA'))[0].id,'123');
  assert.equal(await b.clear('ownerB'),true);
  assert.equal((await a.load('ownerA'))[0].id,'123');
  await a.save('ownerA',[{...record().row,id:'456'}]);
  assert.equal((await a.load('ownerA'))[0].id,'456');
  assert.equal(await a.clear('ownerA'),true);
  assert.equal(data.size,0);
});
