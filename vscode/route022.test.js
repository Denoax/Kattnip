'use strict';
const test=require('node:test'), assert=require('node:assert/strict');
const route=require('./media/route022');
test('022 known routes, both Gemini modes, disconnected, stale, demo and unavailable',()=>{
 for (const [provider,name] of Object.entries({gemini:'Gemini · API key','gemini-oauth':'Gemini · Google sign-in',ollama:'Ollama',anthropic:'Anthropic',openai:'OpenAI'})){
   const desc=route({provider,enabled:true,connected:true,local:provider==='ollama'});
   assert.equal(desc.name,name);assert.equal(desc.active,true);
   assert.match(desc.cost,provider==='ollama'?/^Local · no API charges$/:/^Remote · API charges may apply$/);
   for (const state of [{demo:true},{enabled:false},{connected:false},{local:provider!=='ollama'}]){
      assert.equal(route({provider,...state}).active,false);
   }
 }
 for(const provider of ['','unknown','toString','__proto__',null])assert.equal(route({provider}).active,false);
 assert.equal(route(null).active,false);
});
