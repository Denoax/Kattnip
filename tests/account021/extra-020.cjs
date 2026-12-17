'use strict';
const fs=require('node:fs'),assert=require('node:assert/strict');
const {createSubmission}=require('./package/extension/submission');
const {createDashboard}=require('./package/extension/dashboard017');
const {accountKey,origin,parseConfig,credentialKey}=require('./package/extension/account015');
const {journal}=require('./package/extension/upload017');
async function run(){
const m=new Map(),one='practice-first',two='practice-second';let fresh=one,reply;
const s={store:async(k,v)=>m.set(k,v),get:async k=>m.get(k),delete:async k=>m.delete(k)};
const v={env:{},workspace:{isTrusted:true,workspaceFolders:[]},window:{showInputBox:async o=>o.password?'sample-only':fresh,showWarningMessage:async(a,b,c)=>c,showQuickPick:async a=>a[0]}};
const context={secrets:s,globalStorageUri:{scheme:'file',fsPath:fs.mkdtempSync('/tmp/test-')}};
const view={client:{},state:{problem:{slug:'hello',source:'kattis',url:origin+'/problems/hello'}}};
const calls=[];
const api=createSubmission({v,context,snapshot:()=>view,notify(){}},{request:async e=>{calls.push(e.route);assert.equal(e.route,'/login');return reply;}});
const d=createDashboard({v,read:()=>({paired:true,owner:api.accountScope(),account:api.accountStatus()}),notify(){},open:async()=>{}});
const respond=(text,code=200)=>({text,code,headers:{'set-cookie':['session=offline; Secure; HttpOnly; Path=/']}});
const j=journal(context.globalStorageUri,accountKey(one));
j.reserve(undefined,{slug:'hello',sha256:'a'.repeat(64),at:Date.now()})('uncertain');
reply=respond('Login successful.');
await api.connectAccount('guided');
console.log(JSON.stringify({test:'unnamed-session',nameMatched:api.accountStatus().verified,privatePendingReceiptExposed:!!api.status()}));
await api.unlink();
console.log(JSON.stringify({test:'unlink-with-uncertain-journal',pendingSurvives:!!j.inspect().pending}));
reply=respond('Logged in as '+one);await api.connectAccount('guided');d.snapshot();
await d.handle('dashboardImport',{data:{handle:one,name:'Test Owner',at:new Date().toISOString(),coverage:'partial',rank:'17',score:'1.3',anonymous:false,solved:'hello | Hello World!'}});
await d.handle('dashboardShare');assert.ok(d.publicView());
fresh=two;reply=respond('',503);await assert.rejects(api.connectAccount('guided'));
console.log(JSON.stringify({test:'failed-switch-different-owner',formerOwnerStillProjected:!!d.publicView(),formerProfileVisibleInCode:!!d.snapshot().profile}));
s.delete=async()=>{};await api.unlink();
console.log(JSON.stringify({test:'no-op-keyring-delete',state:api.accountStatus().state,secretRemains:m.has(credentialKey)}));
d.dispose();api.dispose();console.log(JSON.stringify({simulatedLoginOnly:calls.length,network:0,submissions:0}));
}
run().catch(e=>{console.error(e);process.exitCode=1})
