// Only the local broker may provide an active route. A label cannot grant access.
(function(root){
  'use strict';
  const names=Object.freeze({ollama:'Ollama',openai:'OpenAI',anthropic:'Anthropic',
    gemini:'Gemini · API key','gemini-oauth':'Gemini · Google sign-in'});
  function describe(route){
    if(route?.demo)return {name:'Preview',cost:'Offline · no request',active:false};
    const id=route?.provider;
    if(!Object.hasOwn(names,id))return {name:'Unknown provider',cost:'Check the connection',active:false};
    if(route.enabled===false||route.connected===false)return {name:names[id],cost:'Disconnected',active:false};
    const local=id==='ollama';
    if(route.local!=null&&route.local!==local)return {name:names[id],cost:'Route unavailable',active:false};
    return {name:names[id],cost:local?'Local · no API charges':'Remote · API charges may apply',active:true};
  }
  if(typeof module==='object'&&module.exports)module.exports=describe;
  else root.KattnipRoute=describe;
})(globalThis);
