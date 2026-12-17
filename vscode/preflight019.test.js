'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {inventory}=require('./preflight019');
test('S05 preflight includes out-of-list state, unsaved buffer, paused timer and unresolved delivery',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'update-'));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const ctx={globalStorageUri:{fsPath:dir}},v={workspace:{isTrusted:true,textDocuments:[{uri:{scheme:'file'},isDirty:true}]},env:{}};
 const client={api:async()=>({schema:1,urls:Array.from({length:83},(_,i)=>'private'+i),cases:['other']})};
 fs.writeFileSync(path.join(dir,'practice017.json'),JSON.stringify({files:[{path:'secret'}],challenge:{paused:true}}));
 fs.mkdirSync(path.join(dir,'delivery-017'));
 fs.writeFileSync(path.join(dir,'delivery-017','user.pending'),JSON.stringify({id:null,pid:0}));
 const result=await inventory(v,ctx,client);
 assert.equal(result.urls,83);assert.equal(result.pending,1);assert.equal(result.dirty,1);
 assert.ok(result.reasons.some(r=>r.includes('challenge')));
 assert.doesNotMatch(JSON.stringify(result),/private82|secret|user.pending/);
 await assert.rejects(inventory(v,ctx,{api:async()=>({})}),/cannot enumerate/);
});
