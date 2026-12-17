'use strict';
// No network other than the ephemeral OAuth loopback return. These are
// transport simulations, never evidence of an account or paid inference.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const http=require('node:http');
const crypto=require('node:crypto');
const {createProviders}=require('./providers020');
const qwen='qwen3:4b-instruct-2507-q4_K_M';
const digest='6214d088d3846e16c9fe00adcbabdbfddc61ce4a70daacc46cb2310c38603054';
const schema={type:'object',required:['answer'],properties:{answer:{type:'string',maxLength:100}},additionalProperties:false};
const req=operation=>({operation,prompt:operation==='statement'?'One public bound.':'Synthetic selected line.',system:'Teach only',schema});
const key='test-only-credential';
const identifiers={ollama:qwen,anthropic:'claude-fable-fixture',openai:'gpt-fixture',gemini:'gemini-fixture','gemini-oauth':'gemini-fixture'};
function callback(path){
  return new Promise((resolve,reject)=>{
    http.get(path,r=>{r.resume();resolve(r.statusCode)}).on('error',reject);
  });
}
function setup(t){
  const calls=[],confirmations=[],messages=[],saved=new Map(),changes=[],store=new Map();
  let listener;
  const h={provider:'ollama',calls,confirmations,messages,saved,changes,store,cloud:false};
  const v={
    Uri:{parse:url=>new URL(url)},env:{openExternal:async url=>{
      assert.equal(url.origin,'https://accounts.google.com');
      const query=url.searchParams;
      const link=query.get('redirect_uri');
      assert(link.startsWith('http://127.0.0.1:'));
      assert.equal(query.get('code_challenge_method'),'S256');
      h.challenge=query.get('code_challenge');
      assert.equal(await callback(link+'?code=bad&state=wrong'),404);
      const status=await callback(link+'?state='+query.get('state')+(h.loginDenied?'&error=access_denied':'&code=example'));
      assert.equal(status,200);
      return true;
    }},
    window:{
      showQuickPick:async rows=>rows.find(row=>row.provider===h.provider) || (typeof rows[0]==='string'?
        rows[0]:rows.find(row=>row.model===(h.pick || identifiers[h.provider]))),
      showInputBox:async ({prompt,password})=>{
        if(prompt.includes('project ID'))return 'test-project';
        if(prompt.includes('client ID'))return '1234-abcd.apps.googleusercontent.com';
        assert(password);return key;
      },
      showWarningMessage:async (title,options,accept)=>{
        if(!options){messages.push(title);return}
        confirmations.push({title,detail:options.detail,accept});
        if(h.veto===accept)return;
        return accept;
      },showInformationMessage:async message=>messages.push(message)
    }};
  const context={
    globalState:{get:k=>store.get(k),update:async(k,value)=>store.set(k,value)},
    secrets:{get:async k=>saved.get(k),store:async(k,value)=>saved.set(k,value),
      delete:async k=>saved.delete(k),onDidChange:fn=>{listener=fn;return {dispose(){}}}}
  };
  h.fire=async()=>listener({key:[...saved.keys()][0]});
  h.create=()=>createProviders(v,context,value=>changes.push(value));
  h.p=h.create();
  t.after(()=>h.p.dispose());
  const respond=(body,status=200)=>new Response(JSON.stringify(body),{status});
  t.mock.method(globalThis,'fetch',async (url,options)=>{
    calls.push({url,options});
    assert.equal(options.redirect,'error');
    assert.equal(options.credentials,'omit');
    if(url==='https://oauth2.googleapis.com/token'){
      const data=new URLSearchParams(options.body);
      assert.equal(crypto.createHash('sha256').update(data.get('code_verifier')).digest('base64url'),h.challenge);
      return respond({token_type:'Bearer',expires_in:3600,access_token:key});
    }
    if(url==='https://oauth2.googleapis.com/revoke')return respond({});
    if(url.endsWith('/api/status'))return respond({cloud:{disabled:!h.cloud}});
    if(url.endsWith('/api/tags'))return respond({models:[{name:qwen,digest:h.wrongDigest?'0'.repeat(64):digest},
      {name:'remote:cloud',digest,remote_host:'remote'}]});
    if(url.endsWith('/api/show'))return respond({capabilities:h.incompatible?[]:['completion']});
    if(url.endsWith('/models')||url.includes('/models?')){
      if(h.status)return respond({error:{}},h.status);
      if(h.provider==='anthropic')return !url.includes('?')?respond({data:[{id:'claude-older'}],has_more:true,last_id:'claude-older'}):
        respond({data:[{id:'claude-fable-fixture',capabilities:{structured_outputs:{supported:true}}}]});
      if(h.provider==='openai')return respond({data:[{id:'gpt-fixture'},{id:'gpt-image-1'}]});
      return respond({models:[{name:'models/gemini-fixture',supportedGenerationMethods:['generateContent']}]});
    }
    if(h.wait)await h.wait;
    if(h.failure==='offline')throw Error('untrusted personal detail');
    if(h.failure)return respond({error:{message:h.reason || 'fixture'}},h.failure);
    const body=JSON.parse(options.body);
    const model=h.wrongModel?'unexpected':identifiers[h.provider];
    const text=h.answer??JSON.stringify({answer:h.provider+' '+(options.body.includes('public bound')?'Brave':'Code')});
    if(h.provider==='ollama')return respond({model,done:true,done_reason:'stop',message:{role:'assistant',content:text}});
    if(h.provider==='openai'){
      assert.equal(body.store,false);
      assert.equal(body.text.format.strict,true);
      return respond({model,status:'completed',output:[{type:'message',content:[{type:'output_text',text}]}]});
    }
    if(h.provider==='anthropic'){
      assert.equal(body.output_config.format.type,'json_schema');
      assert.equal(body.output_config.format.schema.properties.answer.description,'maxLength 100');
      return respond({model,stop_reason:'end_turn',content:[{type:'text',text}]});
    }
    assert.equal(body.generationConfig.responseMimeType,'application/json');
    return respond({modelVersion:model,candidates:[{finishReason:'STOP',content:{parts:[{text}]}}]});
  });
  h.inferences=()=>calls.filter(x=>/chat$|responses$|messages$|generateContent$/.test(x.url));
  return h;
}
for(const provider of Object.keys(identifiers)){
  test('SIMULATED '+provider+' discovery, Code and Brave request, consent and disconnect',async t=>{
    const h=setup(t),{p}=h;
    h.provider=provider;
    assert.equal(p.current().model,qwen);
    await p.select();
    assert.equal(p.current().provider,provider);
    assert.equal(p.current().model,identifiers[provider]);
    assert.equal(p.current().generation,1);
    assert.equal(h.inferences().length,0);
    for(const operation of ['selection','statement']){
      const value=await p.request(req(operation));
      assert.equal(value.answer,provider+' '+(operation==='statement'?'Brave':'Code'));
      const {url,options}=h.inferences().at(-1);
      if(provider!=='ollama'){
        assert(url.startsWith('https://'));
        const preview=h.confirmations.at(-1);
        assert.equal(preview.accept,'Send once');
        assert(preview.detail.endsWith(options.body));
        assert(preview.detail.includes(url));
        assert(!preview.detail.includes(key));
      }else assert(url.startsWith('http://127.0.0.1:11482/'));
    }
    assert.equal(h.inferences().length,2);
    assert(!JSON.stringify(h.changes).includes(key));
    assert(!JSON.stringify([...h.store.values()]).includes(key));
    await p.disconnect();
    if(provider==='gemini-oauth')assert(h.calls.at(-1).url.endsWith('/revoke'));
    assert.equal(h.saved.size,0);
    assert(!p.current().connected);
    await assert.rejects(p.request(req('statement')),{code:'disconnected'});
  });
}
test('SIMULATED missing or remote-backed local runtime never sends',async t=>{
  const h=setup(t);
  for(const [why,code] of [['cloud','policy'],['wrongDigest','model'],['incompatible','unsupported']]){
    h[why]=true;
    await assert.rejects(h.p.request(req('selection')),{code});
    h[why]=false;
  }
  assert.equal(h.inferences().length,0);
});
test('SIMULATED owner declines Google eligibility, OAuth login or discovery',async t=>{
  const h=setup(t);
  h.provider='gemini-oauth';
  h.veto='Eligible deployment';
  await h.p.select();
  assert(!h.calls.length);
  h.veto=null;h.loginDenied=true;
  await h.p.select();
  assert(!h.calls.length);
  h.provider='openai';h.veto='List models';
  await h.p.select();
  assert(!h.calls.length);
  h.veto=null;h.status=403;
  await h.p.select();
  assert.equal(h.p.current().provider,'ollama');
  assert(!h.saved.size);
  for(const provider of ['codex','acp']){
    h.provider=provider;
    await h.p.select();
    assert.equal(h.p.current().generation,0);
    assert(h.messages.at(-1).includes('unavailable'));
  }
});
test('SIMULATED preview cancellation and private material make no inference',async t=>{
  const h=setup(t);
  h.provider='openai';
  await h.p.select();
  h.veto='Send once';
  await assert.rejects(h.p.request({...req('review'),prompt:'n'.repeat(5400)}),{code:'cancelled'});
  assert.equal(h.confirmations.at(-2).accept,'Review next');
  h.veto=null;
  for(const prompt of ['file /home/test/document','password: synthetic','reader@example.invalid'])
    await assert.rejects(h.p.request({...req('selection'),prompt}),{code:'policy'});
  assert(!h.inferences().length);
  const restored=h.create();
  assert.equal(restored.current().provider,'openai');
  assert(!restored.current().connected);
  restored.dispose();
});
test('SIMULATED schema errors, mismatch, refusal, outage and quota never retry',async t=>{
  const h=setup(t);
  h.provider='anthropic';await h.p.select();
  for(const [failure,reason,code] of [[429,'rate','limited'],[429,'insufficient_quota','quota'],[403,'','policy'],
     [404,'','model'],[400,'unsupported schema','unsupported'],['offline','','offline'],[503,'','unavailable']]){
    h.failure=failure;h.reason=reason;
    const before=h.inferences().length;
    await assert.rejects(h.p.request(req('statement')),{code});
    assert.equal(h.inferences().length,before+1);
  }
  h.failure=null;h.wrongModel=true;
  await assert.rejects(h.p.request(req('statement')),{code:'model'});
  h.wrongModel=false;h.answer='{"answer":"x","extra":1}';
  await assert.rejects(h.p.request(req('statement')),{code:'invalid'});
  h.answer='not json';
  await assert.rejects(h.p.request(req('statement')),{code:'unsupported'});
  h.failure=401;
  await assert.rejects(h.p.request(req('statement')),{code:'expired'});
  assert(!h.p.current().connected);
});
test('SIMULATED abort or mid-flight provider/credential change suppresses late data',async t=>{
  const h=setup(t);
  h.provider='openai';await h.p.select();
  const controller=new AbortController();
  controller.abort();
  await assert.rejects(h.p.request({...req('selection'),signal:controller.signal}),{code:'cancelled'});
  for(const why of ['cancel','switch','credential']){
    let unblock;
    h.wait=new Promise(resolve=>{unblock=resolve});
    const before=h.inferences().length,turn=h.p.request(req('statement'));
    for(let i=0;i<20&&h.inferences().length===before;i++)await new Promise(r=>setImmediate(r));
    assert.equal(h.inferences().length,before+1);
    if(why==='cancel')h.p.cancel();
    if(why==='switch'){h.provider='anthropic';await h.p.select()}
    if(why==='credential'){
      h.saved.delete('kattnip.model.020.openai');
      h.saved.set('kattnip.model.020.anthropic','different-test-credential');
      await h.fire();
    }
    unblock();
    await assert.rejects(turn,{code:'cancelled'});
  }
});

test('SIMULATED approved operation names and native route boundary',async t=>{
  const h=setup(t);
  h.provider='anthropic';await h.p.select();
  for(const name of ['Full document hint','Explain selected passage','selection','diagnosis','hint','review'])
    await h.p.request(req(name));
  await assert.rejects(h.p.request(req('arbitrary')),{code:'invalid'});
  h.answer=JSON.stringify({answer:'n'.repeat(101)});
  await assert.rejects(h.p.request(req('review')),{code:'invalid'});
  assert.equal(h.inferences().length,7);
});
