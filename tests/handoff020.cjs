// From the source root: node --test tests/handoff020.cjs
// Actual attach/invitations, synthetic vscode surface, isolated mock client.
'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {setTimeout:delay}=require('node:timers/promises');
const {resolve}=require('node:path');
const {harness}=require(resolve('vscode/harness.js'));

test('B02 dirty editor refuses a handoff, reports only its failed transaction, and permits a fresh attempt once clean', {timeout:9000}, async t=>{
  const source='// disposable editor buffer\nint main(){}\n';
  const state={generation:0,problem:null,revision:null};
  const calls=[],advertisements=[],forbidden=[];
  const client={
    start:async()=>state,
    call:async(name,args)=>{
      calls.push(name);
      if(name==='get_state')return state;
      if(name==='select_problem')throw Error('Synthetic reader unavailable');
      forbidden.push(name);throw Error('Unexpected RPC');
    },
    api:async path=>{
      if(path==='/api/handoff'){calls.push('stage');throw Error('Reader unavailable')}
      if(path==='/api/provider'||path==='/api/coach-status')return {enabled:false};
      forbidden.push(path);throw Error('Unexpected service request');
    }
  };
  const host=harness('fixture',source,()=>client,true);
  t.after(host.dispose);
  host.v.workspace.isTrusted=true;
  host.doc.isDirty=true;
  const version=host.doc.version;
  const first={id:randomUUID(),slug:'hello',follow:true};
  const second={id:randomUUID(),slug:'hello',follow:false};
  let job=first;
  host.pairRequest=async (_client,body)=>{
    if(body.action==='state'){
      advertisements.push(body.desktop);
      return {protocol:18,state:'paired',request:job};
    }
    return {protocol:18,state:body.action==='issue'?'paired':'offline'};
  };
  const ui=host.openView();
  await ui.send({type:'ready'});
  await ui.send({type:'action',action:'connect'});
  assert.ok(ui.current().connected);
  const until=async predicate=>{
    for(let i=0;i<160;i++){
      if(predicate())return;
      await delay(25);
    }
    assert.fail('No expected desktop advertisement within 4 s');
  };
  await until(()=>advertisements.filter(d=>d.failed===first.id).length===2);
  assert.ok(advertisements.every(d=>d.completed===null && d.open===null && d.model===null && d.profile===null));
  assert.ok(advertisements.every(d=>!JSON.stringify(d).includes(source.trim().split('\n')[0])));
  assert.deepEqual(calls.filter(name=>name!=='get_state'),[]);
  assert.equal(host.doc.version,version);
  assert.equal(host.doc.getText(),source);
  assert.equal(host.doc.isDirty,true);
  assert.equal(host.v.window.activeTextEditor.document,host.doc);
  assert.equal(host.opened,undefined);
  assert.equal(ui.current().bound,false);
  console.log('PASS dirty auto-open refused twice with matching failed ID and no false advertisement, source transfer, document change or selection call');
  // A second, clean transaction must reach the reader. A forced rejection
  // there must also surface as failure rather than claiming the page is open.
  host.doc.isDirty=false;
  job=second;
  await until(()=>advertisements.some(d=>d.failed===second.id));
  assert.deepEqual(calls.filter(name=>name!=='get_state'),['stage']);
  assert.ok(advertisements.every(d=>d.open===null));
  assert.deepEqual(forbidden,[]);
  assert.equal(host.doc.getText(),source);
  assert.equal(host.doc.version,version);
  console.log('PASS clean explicit retry reached reader staging once, simulated failure reported under the new ID, open remained null');
});
