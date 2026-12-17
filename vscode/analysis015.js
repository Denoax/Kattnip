'use strict';
const {sha256}=require('./client');
const providers={ollama:'ollama-loopback',openai:'openai-responses',anthropic:'anthropic-messages',gemini:'gemini-api','gemini-oauth':'gemini-oauth'};
const levels=['minimal','low','medium','high','xhigh','max'];
const operations=['selection','hint','review','diagnosis'];
const correlation=['operation','provider','model','effort','generation','endpoint','version','requestId'];
const unique=a=>new Set(a).size===a.length;
const disabled=Object.freeze({enabled:false});

function catalog(info){
  if(info?.enabled!==true || !Object.hasOwn(providers,info.provider) || providers[info.provider]!==info.endpoint ||
     typeof info.generation!=='string' || !/^[a-f0-9]{32}$/.test(info.generation) ||
     !Array.isArray(info.operations) || !info.operations.length || !unique(info.operations) ||
     !info.operations.every(o=>operations.includes(o)) ||
     !Array.isArray(info.models) || info.models.length>16 || !info.models.length)return disabled;
  const models=[];
  for(const row of info.models){
    if(typeof row?.model!=='string' || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$/.test(row.model) ||
       /^(?:sk-|gh[pousr]_|github_pat_)/i.test(row.model) || models.some(m=>m.model===row.model) ||
       !Array.isArray(row.efforts) || !unique(row.efforts) ||
       !row.efforts.every(e=>levels.includes(e)&&info.provider!=='ollama'&&(e!=='minimal'||info.provider==='openai')))return disabled;
    models.push({model:row.model,efforts:[...row.efforts]});
  }
  if(info.model!==models[0].model)return disabled;
  return {enabled:true,provider:info.provider,endpoint:info.endpoint,model:info.model,models,
    generation:info.generation,operations:[...info.operations]};
}
function allowed(info,choice){
  return !!(info?.enabled&&choice&&info.models.some(r=>r.model===choice.model&&
    (r.efforts.length?r.efforts:['']).includes(choice.effort)));
}
function routeFor(c,info,operation){
  const route=catalog(info);
  if(!route.enabled || !route.operations.includes(operation) ||
    c.models && JSON.stringify(catalog(c.models))!==JSON.stringify(route))throw Error();
  const choice=c.modelChoice??{model:route.model,effort:route.models[0].efforts[0]||''};
  if(!allowed(route,choice))throw Error();
  return {version:15,provider:route.provider,model:choice.model,effort:choice.effort,
    endpoint:route.endpoint,generation:route.generation,operation};
}
function configuration(c){
  return JSON.stringify([c.model,c.modelChoice?.model,c.modelChoice?.effort,c.models?.generation,c.models?.provider,c.models?.enabled]);
}
function sameTask(a,b){
  return !!a && !!b && a.source===b.source&&a.url===b.url&&a.slug===b.slug&&a.version===b.version;
}
function readSelection(editor,doc,safe){
  const s=editor.selection;
  if(editor.selections?.length>1)throw Error('Select one range of C++ to explain.');
  if(!s||s.isEmpty)throw Error('Select C++ to explain.');
  const start=doc.offsetAt(s.start),end=doc.offsetAt(s.end);
  if(end-start>3200)throw Error('Narrow the selection to 1,600 characters.');
  const code=doc.getText(s);
  if(!code.trim())throw Error('Select C++ to explain.');
  if([...code].length>1600)throw Error('Narrow the selection to 1,600 characters.');
  if(!safe(code,1600))throw Error('Leave out private details, links and unsupported characters.');
  const a=s.start.line+1,b=s.end.line+(s.end.character?1:0);
  return {label:(a===b?'Line '+a:'Lines '+a+'–'+b)+' · '+[...code].length+' characters',
    start,end,code,active:doc.offsetAt(s.active),sha256:sha256(code)};
}
function exactSelection(j){
  const {editor:e,bound:doc,selected:s}=j;
  const range=e.selection;
  return !!range&&!range.isEmpty && !(e.selections?.length>1) &&
    doc.offsetAt(range.start)===s.start && doc.offsetAt(range.end)===s.end &&
    doc.offsetAt(range.active)===s.active && doc.getText(range)===s.code;
}
function decode(r,p,safe,unsafe,validate){
  if(!r || !correlation.every(k=>r[k]===p[k]) || !Number.isSafeInteger(r.elapsedMs) ||
    r.elapsedMs<0 || r.elapsedMs>100000)throw Error();
  if(p.provider==='ollama' && p.model==='qwen3:4b-instruct-2507-q4_K_M' && ['hint','review'].includes(p.operation)){
    const {effort,endpoint,generation,version,...legacy}=r;
    const a=validate(legacy,p);
    return {parts:[r.question,r.example,r.reasoning],mark:a<0?undefined:[a,a+r.anchor.length]};
  }
  const limits={behavior:320,trace:460,invariant_and_cost:580,experiment_question:320};
  const claims=/\b(?:(?:I|we)\s+(?:have\s+)?(?:ran|compiled|tested|verified|executed)|(?:test|run|compiler|judge) (?:confirmed|reported|passed|failed)|all (?:tests|cases)|tool_calls?|function_call)\b/i;
  if(Object.keys(r).length!==correlation.length+6)throw Error();
  for(const [k,n] of Object.entries(limits)){
    const val=r[k];
    if(!safe(val,n)||unsafe.test(val)||claims.test(val)||!val.trim()||/\b(?:for|while|if)\s*\(|[{}]/.test(val))throw Error();
  }
  if(!r.experiment_question.includes('?')||!Number.isSafeInteger(r.line)||r.line<0)throw Error();
  let mark;
  if(r.line){
    const lines=p.code.split('\n'),text=lines[r.line-1]?.replace(/\r$/,'');
    if(!text?.trim())throw Error();
    const a=lines.slice(0,r.line-1).reduce((n,l)=>n+l.length+1,0);
    mark=[a,a+text.length];
  }
  const prefix=p.operation==='diagnosis'?'Possible cause · ':'';
  return {parts:[prefix+r.behavior+'\n\n'+r.trace,r.invariant_and_cost,r.experiment_question],mark};
}
module.exports={catalog,allowed,routeFor,configuration,sameTask,readSelection,exactSelection,decode,correlation};
