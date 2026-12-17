'use strict';
const {sha256}=require('./client');
const standard='qwen3:4b-instruct-2507-q4_K_M';
const endpoints={ollama:'ollama-loopback',openai:'openai-responses',anthropic:'anthropic-messages',gemini:'gemini-api','gemini-oauth':'gemini-oauth'};

function broker(v,context,eligible,changed){
  let incoming, serial=0, picking=false;
  const providers=require('./providers020').createProviders(v,context,()=>{
    ++serial;cancel();changed();
  });
  const current=()=>providers.current();
  const generation=()=>sha256(JSON.stringify([serial,current()])).slice(0,32);
  function catalog(){
    const r=current();
    if(!r.connected || !endpoints[r.provider])return {enabled:false};
    return {enabled:true,model:r.model,models:[{model:r.model,efforts:[]}],provider:r.provider,
      operations:['selection','diagnosis','hint','review'],generation:generation(),endpoint:endpoints[r.provider]};
  }
  function route(scope){
    const r=current();
    if(!r.connected)return null;
    return {model:r.model,provider:r.provider,local:r.local,standard:r.provider==='ollama'&&r.model===standard,
      generation:sha256(JSON.stringify([generation(),scope])).slice(0,32)};
  }
  function cancel(){
    incoming?.controller.abort();incoming=undefined;
    providers.cancel();
  }
  async function select(){
    if(picking||!eligible())return;
    picking=true;
    try{await providers.select()}finally{picking=false}
  }
  function attach(client,scope){
    if(client.modelBound)return;
    client.modelBound=true;
    const send=client.api.bind(client);
    client.api=async(path,data,ms,signal)=>{
      if(!['/api/coach-status','/api/coach'].includes(path))return send(path,data,ms,signal);
      const r=route(scope());
      if(!eligible()||!r)return path==='/api/coach-status'?{enabled:false}:Promise.reject(Error('Connect a model first.'));
      if(r.standard){
        const response=await send(path,data,ms,signal);
        if(path==='/api/coach-status'&&(response.provider!=='ollama'||response.model!==r.model))return {enabled:false};
        return response;
      }
      if(path==='/api/coach-status')return catalog();
      const started=Date.now(),owner=client.ownerKey;
      const valid=()=>eligible()&&!signal?.aborted&&!!owner&&client.ownerKey===owner&&
        r.generation===route(scope())?.generation&&data.generation===generation()&&r.model===data.model&&data.provider===r.provider;
      const check=()=>{
        if(!valid())throw Error('Model request changed.');
      };
      // Keep the UI's model catalog independent of editor focus. Only the
      // active problem, account and pairing grant may use a service plan.
      const scoped={...data,generation:r.generation};
      const post=(op,answer)=>send('/api/model',{op,data:scoped,answer,generation:r.generation},8000,signal);
      check();const plan=await post('plan');check();
      const answer=await providers.request({...plan,valid,operation:data.version===17?'Full document hint':data.operation,signal});
      check();const result=await post('validate',answer);check();
      if(result.generation!==r.generation)throw Error('Model request changed.');
      return {...result,generation:data.generation,elapsedMs:Date.now()-started};
    };
  }
  async function process(client,job,scope){
    if(!job||!client?.ownerKey||!eligible()||route(scope())?.generation!==job.generation){
      if(incoming){incoming.controller.abort();incoming=undefined}
      return;
    }
    if(incoming?.id===job.id)return;
    incoming?.controller.abort();
    const controller=new AbortController();incoming={id:job.id,controller};
    const signal=controller.signal,owner=client.ownerKey;
    const valid=()=>!signal.aborted&&incoming?.id===job.id&&eligible()&&client.ownerKey===owner&&
      route(scope())?.generation===job.generation;
    let answer,failure;
    try{
      answer=await providers.request({operation:'Explain selected passage',system:job.system,prompt:job.prompt,schema:job.schema,signal,valid});
    }catch(e){
      const codes=['cancelled','expired','limited','quota','unsupported','invalid','model','policy','offline','unavailable','disconnected'];
      failure=codes.includes(e?.code)?e.code:'invalid';
    }
    if(!valid())return;
    const result=failure?{failure}:{answer};
    await client.api('/api/model',{op:'reply',...result,generation:job.generation,id:job.id},4000,signal).catch(()=>{});
  }
  return {select,route,cancel,process,attach,dispose(){cancel();providers.dispose()}};
}
module.exports={broker};
