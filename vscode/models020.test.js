'use strict';
// Actual JS broker, provider adapters, Python plan, validation and statement
// job. Only selected service responses, the account and editor are simulated.
const {test}=require('node:test');
const {randomUUID}=require('node:crypto');
const {spawnSync}=require('node:child_process');
const path=require('node:path');
const assert=require('node:assert/strict');
const {broker}=require('./models020');
const {routeFor,catalog,decode}=require('./analysis015');
const tutor=require('./tutor017');
function service(request){
  const p=spawnSync('python3',['-IB',path.join(__dirname,'../tests/native_model020.py')],{
    input:JSON.stringify(request),encoding:'utf8',timeout:6000});
  assert.equal(p.status,0,p.stderr);
  return JSON.parse(p.stdout);
}
const models={openai:'gpt-demo',anthropic:'claude-fable-demo',gemini:'gemini-demo'};
function setup(t,provider){
  const model=models[provider],vault=new Map();
  const h={eligible:true,accept:true,requests:0,replies:[],epoch:1};
  const v={window:{
    showQuickPick:async rows=>rows.find(x=>x.provider===provider||x.model===model),
    showInputBox:async()=> 'synthetic-only-value',
    showWarningMessage:async(title,opts,label)=>{
      if(label==='Send once'){
        h.onReview?.();
        if(!h.accept)return;
      }
      return label;
    }
  }};
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    const respond=body=>new Response(JSON.stringify(body),{status:200});
    if(url.endsWith('/models'))return respond(provider!=='gemini'?{data:[{id:model}]}:
      {models:[{name:'models/'+model,supportedGenerationMethods:['generateContent']}]});
    const body=JSON.parse(options.body);
    h.requests++;
    if(h.limited)return new Response('{}',{status:429});
    const schema=body.text?.format?.schema??body.output_config?.format?.schema??body.generationConfig?.responseJsonSchema;
    const data=Object.fromEntries(schema.required.map(k=>[k,'Which value remains after this step?']));
    if(schema.required.includes('line'))data.line=0;
    if(schema.required.includes('a_steps')){
      data.a_steps=['Inspect the upper bound.','Try one more than the bound.'];
      for(const k of ['b_prediction','c_retry','d_transfer']){
        const quiz=['What is the largest count?',['6','5','4'],1,'Five is included.'];
        data[k]=Object.fromEntries(schema.properties[k].required.map((key,i)=>[key,quiz[i]]));
      }
    }
    const text=JSON.stringify(data);
    if(provider==='anthropic')return respond({model,stop_reason:'end_turn',content:[{type:'text',text}]});
    if(provider==='openai')return respond({model,status:'completed',output:[{type:'message',content:[{type:'output_text',text}]}]});
    return respond({modelVersion:model,candidates:[{finishReason:'STOP',content:{parts:[{text}]}}]});
  });
  const secrets={get:k=>vault.get(k),store:(k,val)=>vault.set(k,val),delete:k=>vault.delete(k)};
  const b=broker(v,{secrets},()=>h.eligible,()=>{});
  t.after(()=>b.dispose());
  const scope=()=>[h.epoch,'autori'];
  const client={ownerKey:'synthetic',api:async(path,payload)=>{
    assert.equal(path,'/api/model');
    const value=service({route:b.route(scope()),payload,id:payload.id});
    if(payload.op==='reply')h.replies.push(value);
    return value;
  }};
  b.attach(client,scope);
  h.explain=async()=>{
    const id=randomUUID(),route=b.route(scope());
    const job=service({id,route});
    assert.deepEqual(Object.keys(JSON.parse(job.prompt)),['slug','passage','question']);
    await b.process(client,job,scope);
    return h.replies.at(-1);
  };
  return Object.assign(h,{b,client,scope});
}
for(const provider of Object.keys(models)){
  test('SIMULATED 020 '+provider+' connected plan, validation, passage and stale review',async t=>{
    const h=setup(t,provider);
    await h.b.select();
    const info=catalog(await h.client.api('/api/coach-status'));
    assert.equal(info.provider,provider);
    assert.equal(h.requests,0);
    const request=op=>({...routeFor({},info,op),code:'int n = 5;',example:'5',statement:'Read one number.',requestId:'a'.repeat(64)});
    for(const op of ['selection','hint','diagnosis','review']){
      const input=request(op);
      if(op==='hint')Object.assign(input,{version:17,history:'',question:'Why five?'});
      const result=await h.client.api('/api/coach',input);
      assert.equal(result.generation,info.generation);
      if(op==='hint')tutor.decode(result,input);
      else decode(result,input,()=>true,/unused/);
    }
    assert.equal(h.requests,4);
    const route=h.b.route(h.scope());
    assert.equal(service({route,id:randomUUID(),expected:'x'.repeat(32)}).value.error,'provider-changed');
    h.accept=false;
    assert.equal((await h.explain()).value.error,'provider-cancelled');
    assert.equal(h.requests,4);
    h.accept=true;
    assert.equal((await h.explain()).status,200);
    assert.equal(h.requests,5);
    h.limited=true;
    assert.equal((await h.explain()).value.error,'provider-limited');
    assert.equal(h.requests,6);
    h.limited=false;
    h.onReview=()=>h.epoch++;
    await assert.rejects(h.client.api('/api/coach',request('selection')));
    await h.explain();
    h.onReview=()=>{h.eligible=false};
    await h.explain();
    assert.equal(h.replies.length,3);
    assert.equal(h.requests,6);
  });
}
