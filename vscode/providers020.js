'use strict';
// This boundary lives only in the trusted Code extension host. Neither a page
// nor a webview can supply a URL, an authorization header or a login result.
const crypto = require('node:crypto');
const http = require('node:http');

const pinned = 'qwen3:4b-instruct-2507-q4_K_M';
const digest = '6214d088d3846e16c9fe00adcbabdbfddc61ce4a70daacc46cb2310c38603054';
const local = 'http://127.0.0.1:11482';
const google = 'https://generativelanguage.googleapis.com/v1beta';
const oauth = 'https://oauth2.googleapis.com';
const routes = {
  ollama: {name:'Ollama', base:local, path:'/api/chat'},
  openai: {name:'OpenAI API', base:'https://api.openai.com/v1', path:'/responses'},
  anthropic: {name:'Anthropic Claude API', base:'https://api.anthropic.com/v1', path:'/messages'},
  gemini: {name:'Google Gemini API key', base:google},
  'gemini-oauth': {name:'Google Gemini desktop OAuth', base:google}
};
const unsupported = {
  codex: 'Codex account sign-in is unavailable. This build cannot enforce an isolated App Server session without shell, files, connectors or ambient tools. OpenAI API billing is separate.',
  acp: 'Antigravity account sign-in is unavailable. No independent, tool-free ACP runtime has been verified for this installation.'
};
const descriptions = {
  cancelled:'Cancelled. A request already sent may still be billed.',
  expired:'Your authorization expired or was rejected. Reconnect to continue.',
  limited:'Rate limit reached. No automatic retry was made.',
  quota:'API quota or credit is exhausted.',
  unsupported:'Structured tutoring is unsupported by this model or runtime.',
  invalid:'The request or returned answer does not match the required format.',
  model:'The requested model is missing, unavailable or changed.',
  policy:'Access is not permitted for this account or deployment.',
  offline:'Could not reach this service. Check the connection.',
  unavailable:'The service is currently unavailable.',
  disconnected:'Connect a model first.'
};
const err = code => Object.assign(new Error(descriptions[code]),{code});
const assert = (ok,code='invalid') => {if(!ok)throw err(code)};
const id = s => typeof s==='string' && /^[a-z0-9][a-z0-9.:_-]{0,119}$/i.test(s);
const keyName = provider => 'kattnip.model.020.'+provider;
const validKey = s => typeof s==='string' && /^[\x21-\x7e]{12,1024}$/.test(s);
const object = x => !!x && typeof x==='object' && !Array.isArray(x);
const secret = () => crypto.randomBytes(32).toString('base64url');
const hash = value => crypto.createHash('sha256').update(value).digest('base64url');
const active = signal => {if(signal.aborted)throw err('cancelled')};

function classify(status,body){
  const info = JSON.stringify(body?.error || {}).slice(0,3000);
  if(status===402 || /insufficient_quota|billing|credit balance|quota.exhausted/i.test(info))return 'quota';
  if(status===429)return 'limited';
  if(status===401 || /invalid_grant|invalid_token|api_key_invalid|authentication_error/i.test(info))return 'expired';
  if(status===403 || /safety|permission.denied|access_denied/i.test(info))return 'policy';
  if(status===404 || /model_not_found/i.test(info))return 'model';
  if(status===400 || status===422)return /schema|format|unsupported/i.test(info)?'unsupported':'invalid';
  return 'unavailable';
}
async function wire(url,{headers={},data,signal,limit=512000,timeout=18000}={}){
  active(signal);
  const deadline=AbortSignal.timeout(timeout);
  const form=data instanceof URLSearchParams;
  const body=data===undefined?undefined:form?data.toString():JSON.stringify(data);
  try{
    const response=await fetch(url,{
      method:body===undefined?'GET':'POST',body,credentials:'omit',redirect:'error',cache:'no-store',
      headers:{...headers,...(body===undefined?{}:{'Content-Type':form?'application/x-www-form-urlencoded':'application/json'})},
      signal:AbortSignal.any([signal,deadline])
    });
    active(signal);
    const chunks=[];
    let size=0;
    for await(const chunk of response.body || []){
      active(signal);
      size+=chunk.length;
      assert(size<=limit);
      chunks.push(chunk);
    }
    let result;
    try{result=JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')}catch{}
    if(!response.ok || result?.error)throw err(classify(response.status,result));
    assert(object(result));
    return result;
  }catch(e){
    active(signal);
    if(Object.hasOwn(descriptions,e?.code))throw e;
    throw err(deadline.aborted?'unavailable':'offline');
  }
}

// Desktop OAuth uses a one-time loopback callback, state and PKCE. No refresh
// token, account profile, browser cookie or pre-existing client login is read.
async function authorize(v,client,clientSecret,project,signal){
  const state=secret(), verifier=secret();
  let resolve,reject;
  const response=new Promise((ok,fail)=>{resolve=ok;reject=fail});
  const server=http.createServer((req,res)=>{
    if(!host||!req.url.startsWith('/?')||req.url.length>8192){res.writeHead(400).end();return}
    const u=new URL(req.url,'http://127.0.0.1');
    if(req.method!=='GET'||req.headers.host!==host||
      u.searchParams.get('state')!==state || u.searchParams.getAll('state').length!==1){
      res.writeHead(404).end();return;
    }
    const code=u.searchParams.get('code');
    res.writeHead(200,{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store',
      'Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'none'"});
    res.end('Return to Kattnip in VS Code to check the connection.');
    if(u.searchParams.has('error')||!code||code.length>4096)reject(err('cancelled'));
    else resolve(code);
  });
  let host;
  const stop=()=>reject(err('cancelled'));
  const timeout=setTimeout(stop,120000);
  try{
    server.on('error',()=>reject(err('unavailable')));
    server.listen(0,'127.0.0.1',()=>{
      host='127.0.0.1:'+server.address().port;
      const query=new URLSearchParams({
        client_id:client,redirect_uri:'http://'+host+'/',response_type:'code',state,
        code_challenge:hash(verifier),code_challenge_method:'S256',access_type:'online',
        scope:'https://www.googleapis.com/auth/cloud-platform',prompt:'select_account'
      });
      if(signal.aborted)return stop();
      Promise.resolve().then(()=>v.env.openExternal(v.Uri.parse('https://accounts.google.com/o/oauth2/v2/auth?'+query)))
        .then(opened=>{if(!opened)stop()},stop);
    });
    signal.addEventListener('abort',stop,{once:true});
    const code=await response;
    const grant=await wire(oauth+'/token',{signal,data:new URLSearchParams({
      client_id:client,client_secret:clientSecret,redirect_uri:'http://'+host+'/',
      grant_type:'authorization_code',code,code_verifier:verifier
    })});
    assert(grant.token_type==='Bearer'&&validKey(grant.access_token)&&Number.isFinite(grant.expires_in)&&grant.expires_in>10,'expired');
    return {key:grant.access_token,project,expires:Date.now()+1000*grant.expires_in};
  }finally{
    clearTimeout(timeout);
    signal.removeEventListener('abort',stop);
    server.close();server.closeAllConnections();
  }
}
function authHeaders(provider,key,project){
  if(provider==='ollama')return {};
  assert(validKey(key),'expired');
  if(provider==='anthropic')return {'x-api-key':key,'anthropic-version':'2023-06-01'};
  if(provider==='gemini')return {'x-goog-api-key':key};
  return {Authorization:'Bearer '+key,...(project?{'x-goog-user-project':project}:{})};
}

async function discover(provider,headers,signal){
  const {base}=routes[provider];
  const models=new Map();
  if(provider==='ollama'){
    const status=await wire(base+'/api/status',{signal,timeout:3000});
    assert(status.cloud?.disabled===true,'policy');
    const {models:rows}=await wire(base+'/api/tags',{signal,timeout:3000});
    assert(Array.isArray(rows));
    for(const row of rows){
      if(id(row?.name)&&!row.remote_model&&!row.remote_host&&!/[-:]cloud(?:$|:)/i.test(row.name)
        &&/^[a-f0-9]{64}$/.test(row.digest)&&(row.name!==pinned || row.digest===digest)){
        models.set(row.name,row.digest);
      }
    }
  }else{
    let path=base+'/models';
    for(let i=0;i<10 && path;i++){
      const result=await wire(path,{headers,signal,limit:2000000});
      path=null;
      const rows=result.models || result.data;
      assert(Array.isArray(rows));
      for(const row of rows){
        if(provider==='openai'){
          if(id(row?.id)&&/^(?:gpt-|o\d)/.test(row.id)&&!/audio|realtime|image|transcribe|tts|embedding|moderation|search|computer-use/.test(row.id))
            models.set(row.id,null);
        }else if(provider==='anthropic'){
          if(id(row?.id)&&row.id.startsWith('claude-')&&row.capabilities?.structured_outputs?.supported!==false)
            models.set(row.id,null);
        }else if(row?.name?.startsWith('models/gemini-')&&id(row.name.slice(7))&&
          Array.isArray(row.supportedGenerationMethods)&&row.supportedGenerationMethods.includes('generateContent')){
          models.set(row.name.slice(7),null);
        }
      }
      if(provider==='anthropic' && result.has_more && id(result.last_id))
        path=base+'/models?after_id='+encodeURIComponent(result.last_id);
      if(base===google && typeof result.nextPageToken==='string'&&result.nextPageToken && result.nextPageToken.length<512)
        path=base+'/models?pageToken='+encodeURIComponent(result.nextPageToken);
    }
  }
  assert(models.size,'model');
  return models;
}
async function localCheck(model,expected,signal){
  const models=await discover('ollama',{},signal);
  assert(models.get(model)===expected,'model');
  const info=await wire(local+'/api/show',{signal,data:{model}});
  assert(!info.remote_model&&!info.remote_host&&info.capabilities?.includes('completion'),'unsupported');
}

// Match Claude's structured-output SDK strategy for unsupported constraints.
// The original schema still governs checkValue, including every bound.
function claudeSchema(original){
  const schema={...original}, bounds=[];
  if(schema.properties)
    schema.properties=Object.fromEntries(Object.entries(schema.properties).map(([k,v])=>[k,claudeSchema(v)]));
  if(schema.items)schema.items=claudeSchema(schema.items);
  for(const key of ['minItems','maxItems','minimum','maximum','minLength','maxLength']){
    if(Object.hasOwn(schema,key)){
      bounds.push(key+' '+schema[key]);delete schema[key];
    }
  }
  if(bounds.length)schema.description=[schema.description,...bounds].filter(Boolean).join(', ');
  return schema;
}
function build(provider,model,system,prompt,schema){
  const route=routes[provider];
  const url=route.base+(route.path || '/models/'+encodeURIComponent(model)+':generateContent');
  if(provider==='ollama')return {url,data:{model,stream:false,think:false,format:schema,
    messages:[{role:'system',content:system},{role:'user',content:prompt}],
    options:{temperature:0,num_ctx:8192,num_predict:1600,seed:12}}};
  if(provider==='openai')return {url,data:{model,store:false,instructions:system,input:prompt,max_output_tokens:2400,
    text:{format:{type:'json_schema',name:'kattnip_tutoring',strict:true,schema}}}};
  if(provider==='anthropic')return {url,data:{model,system,max_tokens:2400,messages:[{role:'user',content:prompt}],
    output_config:{format:{type:'json_schema',schema:claudeSchema(schema)}}}};
  return {url,data:{systemInstruction:{parts:[{text:system}]},contents:[{role:'user',parts:[{text:prompt}]}],
    generationConfig:{responseMimeType:'application/json',responseJsonSchema:schema,maxOutputTokens:2400}}};
}
function unpack(provider,model,result){
  let raw;
  if(provider==='ollama'){
    assert(result.model===model,'model');
    assert(result.done===true && result.done_reason==='stop'&&result.message?.role==='assistant'&&!result.message.tool_calls);
    raw=result.message.content;
  }else if(provider==='openai'){
    assert(result.model===model,'model');
    assert(result.status==='completed'&&Array.isArray(result.output)&&result.output.every(b=>['reasoning','message'].includes(b.type)));
    const blocks=result.output.filter(b=>b.type==='message').flatMap(b=>b.content);
    assert(blocks.length===1&&blocks[0]?.type==='output_text','policy');
    raw=blocks[0].text;
  }else if(provider==='anthropic'){
    assert(result.model===model,'model');
    assert(result.stop_reason==='end_turn'&&result.content?.length===1&&result.content[0].type==='text','policy');
    raw=result.content[0].text;
  }else{
    assert(!result.promptFeedback?.blockReason,'policy');
    assert(result.modelVersion===model,'model');
    const choice=result.candidates?.[0];
    assert(result.candidates?.length===1&&choice.finishReason==='STOP'&&choice.content?.parts?.length===1,'policy');
    raw=choice.content.parts[0].text;
  }
  assert(typeof raw==='string'&&Buffer.byteLength(raw)<=64000);
  let data;
  try{data=JSON.parse(raw)}catch{throw err('unsupported')}
  assert(object(data));
  return data;
}

// Enforce the broker's JSON subset again on returned data. Provider support
// differs for length and numeric bounds. Never relax those limits locally.
function checkValue(value,schema,depth=0){
  assert(depth<24&&object(schema),'unsupported');
  if(Array.isArray(schema.enum))assert(schema.enum.includes(value));
  switch(schema.type){
    case 'object':
      assert(object(value));
      for(const name of schema.required || [])assert(Object.hasOwn(value,name));
      for(const name of Object.keys(value)){
        assert(!['__proto__','constructor','prototype'].includes(name)&&Object.hasOwn(schema.properties || {},name));
        checkValue(value[name],schema.properties[name],depth+1);
      }
      break;
    case 'array':
      assert(Array.isArray(value)&&value.length>=(schema.minItems??0)&&value.length<=(schema.maxItems??256));
      for(const item of value)checkValue(item,schema.items,depth+1);
      break;
    case 'boolean':assert(typeof value==='boolean');break;
    case 'string':
      assert(typeof value==='string'&&value.length>=(schema.minLength??0)&&value.length<=(schema.maxLength??64000));
      break;
    case 'integer': case 'number':
      assert(Number.isFinite(value)&&(schema.type!=='integer'||Number.isSafeInteger(value))&&
        value>=(schema.minimum??-Infinity)&&value<=(schema.maximum??Infinity));
      break;
    default:throw err('unsupported');
  }
}

function createProviders(v,context,onChange=()=>{}){
  const history='kattnip.model.020.choice';
  const previous=context.globalState?.get(history);
  let generation=0, disposed=false, pending, login, oauthSession, fingerprint;
  let installedDigest=digest;
  function describe(provider,model,connected){
    return Object.freeze({provider,model,local:provider==='ollama',
      billing:provider==='ollama'?'Local runtime · no API charges':'API billing · your provider account',
      generation,connected});
  }
  // Never replace an unavailable, explicitly chosen hosted model with Ollama.
  let selected=previous&&Object.hasOwn(routes,previous.provider)&&id(previous.model)
    ?describe(previous.provider,previous.model,previous.enabled===true&&previous.provider==='ollama'&&previous.model===pinned)
    :describe('ollama',pinned,true);
  const current=()=>selected;
  const cancel=()=>{pending?.abort();login?.abort()};
  function publish(provider,model,connected){
    ++generation;
    selected=describe(provider,model,connected);
    pending?.abort();
    Promise.resolve(context.globalState?.update(history,{provider,model,enabled:connected})).catch(()=>{});
    onChange(selected);
    return selected;
  }
  async function confirm(title,detail,label,signal){
    active(signal);
    const answer=await v.window.showWarningMessage(title,{modal:true,detail},label);
    active(signal);
    assert(answer===label,'cancelled');
  }
  async function entered(prompt,password,signal){
    active(signal);
    const result=await v.window.showInputBox({title:'Kattnip · Connect model',prompt,password,
      ignoreFocusOut:false,validateInput:value=>value.length>1024?'Value too long.':undefined});
    active(signal);
    assert(result!==undefined,'cancelled');
    assert(result.trim()&&result.length<=1024);
    return result.trim();
  }
  async function revoke(grant){
    if(!grant || grant.expires<=Date.now())return;
    try{
      await wire(oauth+'/revoke',{data:new URLSearchParams({token:grant.key}),
        signal:new AbortController().signal,timeout:6000});
    }catch{
      await v.window.showWarningMessage('Local access removed. Google revocation is unconfirmed. Remove the dedicated grant in Google Account permissions.');
    }
  }
  async function disconnect(){
    cancel();
    const grant=oauthSession;
    oauthSession=fingerprint=undefined;
    publish(selected.provider,selected.model,false);
    const removed=await Promise.allSettled(['openai','anthropic','gemini'].map(p=>context.secrets.delete(keyName(p))));
    await revoke(grant);
    if(removed.some(result=>result.status==='rejected'))
      await v.window.showWarningMessage('Model disconnected. Some saved credentials could not be removed. Retry Disconnect.');
    return selected;
  }
  async function choose(signal){
    const entries=Object.entries(routes).map(([provider,route])=>({
      provider,label:route.name,
      description:provider==='ollama'?'Loopback · cloud disabled':'Remote · API billing',
      detail:provider===selected.provider?selected.model+(selected.connected?' · Selected':' · Disconnected'):
        provider==='anthropic'?'Discover Claude and available Fable models':'Choose an available model'
    }));
    entries.push({provider:'codex',label:'Codex · ChatGPT account',description:'Unavailable · isolation required'},
      {provider:'acp',label:'Google Antigravity · ACP',description:'Unavailable · scoped runtime required'},
      {provider:'disconnect',label:'Disconnect models',description:'Remove saved Kattnip API keys and revoke active Google access'});
    const picked=await v.window.showQuickPick(entries,{title:'Kattnip · Model',placeHolder:'Choose a provider or manage access'});
    active(signal);
    if(!picked)return current();
    const {provider}=picked;
    if(provider==='disconnect')return disconnect();
    if(Object.hasOwn(unsupported,provider)){
      await v.window.showInformationMessage(unsupported[provider]);
      return current();
    }
    assert(Object.hasOwn(routes,provider));
    const route=routes[provider];
    let key,project,grant;
    try{
      if(route.base===google)await confirm('Is this Gemini API deployment eligible?',
        'Use only for professional or business purposes in an available region. You must be 18 or older. No under-18 audience. Check Google project approval, verification, audience and applicable paid-tier rules including the EEA, UK and Switzerland. This does not connect a consumer subscription.',
        'Eligible deployment',signal);
      if(provider==='gemini-oauth'){
        project=await entered('Dedicated approved Google Cloud project ID',false,signal);
        const client=await entered('OAuth desktop client ID for this project',false,signal);
        const clientSecret=await entered('Desktop client secret',true,signal);
        assert(/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(project)&&/^[a-z0-9-]+\.apps\.googleusercontent\.com$/.test(client)&&validKey(clientSecret));
        await confirm('Open Google sign-in for '+project+'?',
          'Use a dedicated desktop OAuth client. Google will request cloud-platform access. Kattnip uses the session only for Gemini model discovery and requests you approve. Disconnect revokes this grant. No refresh token is requested.',
          'Open Google sign-in',signal);
        const start=()=>authorize(v,client,clientSecret,project,signal);
        grant=v.window.withProgress?await v.window.withProgress({location:v.ProgressLocation.Notification,
          title:'Waiting for Google sign-in',cancellable:true},async(_,token)=>{
          const stop=token.onCancellationRequested(()=>{if(login?.signal===signal)login.abort()});
          try{return await start()}finally{stop.dispose()}
        }):await start();
        key=grant.key;
      }else if(provider!=='ollama'){
        const existing=await context.secrets.get(keyName(provider));
        if(existing){
          const method=await v.window.showQuickPick(['Use saved API key','Replace API key'],{title:route.name});
          active(signal);
          if(!method)return current();
          if(method==='Use saved API key')key=existing;
        }
        if(!key)key=await entered(route.name+' · enter your API key for private VS Code SecretStorage',true,signal);
        assert(validKey(key));
      }
      if(provider!=='ollama')await confirm('List models at '+route.name+'?',
        'GET '+route.base+'/models\nOnly provider authorization and pagination are sent. No tutoring content or inference. Future inference uses your API account and can incur charges.',
        'List models',signal);
      const models=await discover(provider,authHeaders(provider,key,project),signal);
      active(signal);
      const options=[...models.keys()].map(model=>({model,label:model,
        description:model===selected.model&&provider===selected.provider?'Selected':undefined,
        detail:provider==='ollama'?'Installed locally. Structured output checked on use.':'API billing. Availability and schema checked on use.'}));
      const chosen=await v.window.showQuickPick(options,{title:route.name+' · Model',
        placeHolder:provider==='anthropic'&&!options.some(x=>/fable/i.test(x.model))?'Fable not offered by this account':'Select a listed model'});
      active(signal);
      if(!chosen)return current();
      const {model}=chosen;
      assert(models.has(model),'model');
      if(provider==='ollama')await localCheck(model,models.get(model),signal);
      else if(!grant)await context.secrets.store(keyName(provider),key);
      active(signal);
      const old=oauthSession;
      oauthSession=grant;grant=undefined;
      fingerprint=key?hash(key):undefined;
      installedDigest=models.get(model);
      publish(provider,model,true);
      if(!oauthSession)await revoke(old);
      return current();
    }finally{
      if(grant)await revoke(grant);
    }
  }
  async function select(){
    if(disposed||login)return current();
    const controller=new AbortController();
    login=controller;
    try{return await choose(controller.signal)}catch(e){
      if(!controller.signal.aborted&&e?.code!=='cancelled'){
        const note=Object.hasOwn(descriptions,e?.code)?descriptions[e.code]:descriptions.unavailable;
        await v.window.showWarningMessage('Kattnip model connection. '+note);
      }
      return current();
    }finally{if(login===controller)login=undefined}
  }
  async function request({system,prompt,schema,signal,operation,valid=()=>true}){
    assert(!disposed&&selected.connected,'disconnected');
    assert(typeof system==='string'&&typeof prompt==='string'&&prompt.trim()&&
      object(schema)&&schema.type==='object'&&['Full document hint','Explain selected passage','selection','diagnosis','hint','review','statement'].includes(operation));
    assert(Buffer.byteLength(system)+Buffer.byteLength(prompt)+Buffer.byteLength(JSON.stringify(schema))<=128000);
    const state=selected,{provider,model}=state;
    pending?.abort();
    const controller=new AbortController();
    pending=controller;
    const guard=signal?AbortSignal.any([controller.signal,signal]):controller.signal;
    const check=()=>{active(guard);assert(selected===state&&!disposed&&valid(),'cancelled')};
    try{
      check();
      // Freeze the exact outgoing content before opening any asynchronous UI.
      const policy=JSON.parse(JSON.stringify(schema));
      const {url,data}=build(provider,model,system,prompt,policy);
      let headers={};
      if(state.local){
        await localCheck(model,installedDigest,guard);
      }else{
        const serialized=JSON.stringify(data);
        assert(!/(?:\/(?:home|Users|private|root|tmp)\/|[a-z]:\\\\|-----BEGIN |\b(?:secret|password|api[_ -]?key|cookie|authorization|token)\s*[:=]\s*\S|bearer\s+[\w.-]+|\b[\w.-]+@[\w.-]+\.\w+)/i.test(serialized),'policy');
        const parts=serialized.match(/[\s\S]{1,3200}/gu);
        const title=require('./media/route022')({provider}).name+' · '+model+' · '+operation;
        for(const [index,part] of parts.entries()){
          check();
          const last=index===parts.length-1;
          await confirm(title,'POST '+url+'\n'+state.billing+'\nPreview part '+(index+1)+' of '+parts.length+'\n\n'+part,
            last?'Send once':'Review next',guard);
        }
        check();
        const grant=oauthSession;
        if(grant)assert(grant.expires>Date.now()+5000,'expired');
        const key=grant?.key??await context.secrets.get(keyName(provider));
        assert(validKey(key)&&hash(key)===fingerprint,'expired');
        headers=authHeaders(provider,key,grant?.project);
      }
      check();
      const result=await wire(url,{data,headers,signal:guard,timeout:state.local?170000:90000});
      check();
      const value=unpack(provider,model,result);
      checkValue(value,policy);
      return value;
    }catch(e){
      check();
      if(e?.code==='expired')publish(provider,model,false);
      throw Object.hasOwn(descriptions,e?.code)?e:err('invalid');
    }finally{if(controller===pending)pending=undefined}
  }
  const listener=context.secrets?.onDidChange?.(async event=>{
    const before=selected;
    if(disposed||!before.connected||before.local||oauthSession||event.key!==keyName(before.provider))return;
    let key;
    try{key=await context.secrets.get(event.key)}catch{}
    if(!disposed&&selected===before&&(!validKey(key)||hash(key)!==fingerprint))
      publish(before.provider,before.model,false);
  });
  return {select,current,request,disconnect,cancel,dispose(){
    disposed=true;
    cancel();
    listener?.dispose();
    oauthSession=fingerprint=undefined;
  }};
}
module.exports={createProviders};
