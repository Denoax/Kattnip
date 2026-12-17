// Run from the checkout with node tests/poll006.mjs. Simulated DOM, delayed MCP, no network.
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
const {mountLink,pairKey,restartKey} = await import(pathToFileURL(process.cwd() + '/client/shared/link.js'));
const problem = {source:'kattis', slug:'hello', url:'https://open.kattis.com/problems/hello'};
const code = 'int main(){}';
const revision = {code, sha256:createHash('sha256').update(code).digest('hex')};
let nodes, data, tick, go, pushes, receipt, revocations;
globalThis.location = {protocol:'chrome-extension:'};
globalThis.window={addEventListener(){}};
globalThis.document = {
  title:"Kattnip",
  createElement(tag) {
    const element = {tag, dataset:{}, append(){}, prepend(){}, setAttribute(){}, addEventListener(){}, isConnected:true};
    nodes.push(element);
    return element;
  },
  addEventListener(){}, querySelector(){return null}
};
globalThis.chrome = {storage:{
  session:{
    async get(){return {...data}},
    async set(obj){Object.assign(data,obj)},
    async remove(keys){for(const k of [keys].flat()) delete data[k]}
  },
  local:{async remove(key){assert.equal(key,restartKey);receipt=false}},
  onChanged:{addListener(){}}
}};
globalThis.setTimeout = (cb, ms) => { if (ms===415 || ms===1300) tick=cb };
globalThis.fetch = async (url,options) => {
  if (url.endsWith('/api/display')) return {ok:true, json:async()=>({displayProfile:null,practiceToken:null})};
  if (url.endsWith('/pair')) {
    assert.deepEqual(JSON.parse(options.body),{action:'disconnect'});
    assert.equal(options.headers.Authorization,'Bearer '+data[pairKey]);
    revocations++;
    return {ok:true,async json(){return {state:'offline'}}};
  }
  const {method,id,params} = JSON.parse(options.body);
  const since = params.arguments?.since;
  if (params.name==='push_revision') pushes++;
  if (since) await new Promise(resolve => {go=resolve});
  const result = method==='initialize'
    ? {protocolVersion:'2025-11-25',capabilities:{tools:{}}}
    : {structuredContent:{generation:1, problem, ...(since ? {} : {revision})}};
  return {ok:true, async json(){return {id,jsonrpc:'2.0',result}}};
};
const later = () => new Promise(r => setImmediate(r));
async function probe(action) {
  nodes = [];
  tick = go = null;
  pushes = 0;
  receipt = true;
  revocations = 0;
  data = {[pairKey]:'x'.repeat(43), keFollow:true};
  let input;
  const editor = {value:code,addEventListener(name,cb){if(name==='input')input=cb}};
  mountLink({append(){}},{problem, editor, draftKey:'practice:1:hello:unsent'});
  for(let i=0; !tick && i<5000; i++) await later();
  assert.ok(tick,'initial poll scheduled');
  const [follow, stream] = nodes.filter(e=>e.tag==='input' && e.type==='checkbox');
  const disc = nodes.find(e=>e.textContent==='Disconnect');
  assert.equal(follow.checked,true);
  follow.checked=false;
  await follow.onchange();
  await later();
  assert.equal(data.keFollow,false,'idle opt out control');
  follow.checked=true;
  await follow.onchange();
  await later();
  assert.equal(data.keFollow,true);
  stream.checked=true;
  stream.onchange();
  await later();
  assert.equal(stream.checked,true,'same-code stream enabled');
  tick();
  await later();
  assert.ok(go, 'poll is awaiting reply');
  const target = {follow,disconnect:disc,stream}[action];
  function optOut(){
    if(action==='disconnect')return disc.onclick();
    target.checked=false;
    return target.onchange();
  }
  const wasDisabled = target.disabled;
  if(!wasDisabled)optOut();
  go();
  await later();
  assert.ok(!target.disabled,'control still disabled after poll');
  if(wasDisabled)await optOut();
  await later();
  console.log(action, {disabledDuringPoll:!!wasDisabled, displayedFollow:follow.checked, storedFollow:!!data.keFollow,
    paired:!!data[pairKey], streaming:stream.checked});
  assert.equal(revocations,action==='disconnect'?1:0);
  assert.equal(receipt,action!=='disconnect');
  if(action==='follow'){
    assert.equal(follow.checked, !!data.keFollow, 'Visible Follow must match stored preference during delayed polls');
    assert.equal(!!data.keFollow,false);
  } else {
    if(action==='disconnect'){
      assert.equal(!!data[pairKey],false,'Disconnect must revoke the pairing even while polling');
      assert.equal(!!data.keFollow,false);
    }
    assert.equal(stream.checked,false);
    editor.value='// private after opt out';
    input();
    await later();
    assert.equal(data['practice:1:hello:unsent'],undefined,'private edit retained after stop');
    assert.equal(pushes,0);
  }
}
for (const action of ['follow', 'disconnect', 'stream']) {
  try { await probe(action); }
  catch(error) { console.error(action, error.message); process.exitCode=1; }
}
