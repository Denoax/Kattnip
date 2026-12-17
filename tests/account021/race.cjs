'use strict';
const fs=require("node:fs"),{createSubmission}=require('/src/vscode/submission'),{createDashboard,parseSnapshot,selectionData}=require('/src/vscode/dashboard017');
const {credentialKey}=require('/src/vscode/account015');
const assert=require('node:assert/strict');
const noNet=()=>{throw Error('out of scope')};
for(const protocol of ['http','https'])require('node:'+protocol).request=noNet;
global.fetch=noNet;
const make=(context=null)=>{
 const s=new Map(),g=new Map(),status={};
 if(!context)context={globalState:{get:k=>g.get(k),update:async(k,value)=>value===undefined?g.delete(k):g.set(k,value)},secrets:{get:async k=>s.get(k),store:async(k,x)=>s.set(k,x),delete:async k=>s.delete(k)}};
 const v={env:{},workspace:{isTrusted:true,workspaceFolders:[]},window:{showInputBox:async o=>o.password?'fake':status.user,showWarningMessage:async (l,m,x)=>x,showOpenDialog:async()=>[{scheme:'file',fsPath:status.file}],showQuickPick:async x=>x[0]}};
 let d;
 const request=async req=>{assert(req.route.startsWith('/login'));const u=new URLSearchParams(req.body.toString()).get('user');status.calls=(status.calls||0)+1;return {code:status.code||200,text:status.unnamed?'Login successful.':'Logged in as '+u,headers:{'set-cookie':['session=synthetic; Secure; Path=/']}}};
 const snapshot=()=>({client:'live',state:{}});
 const api=createSubmission({v,context,snapshot,notify:()=>d?.snapshot()},{request});
 d=createDashboard({v,read:()=>({paired:true,owner:api.accountScope(),account:api.accountStatus()}),notify:()=>{},open:async()=>{}});
 const close=()=>{api.dispose();d.dispose()};
 const guide=async u=>{status.user=u;await api.connectAccount('guided')};
 const choose=async u=>{status.file='/tmp/'+u;fs.writeFileSync(status.file,'[user]\nusername='+u+'\ntoken=synthetic\n[kattis]\nhostname=open.kattis.com\n',{mode:0o600});await api.connectAccount('choose')};
 const bring=async selection=>d.handle('dashboardImport',{selection});
 return {context,v,api,d,g,s,status,guide,choose,bring,close}
};
const audit=(label,exp)=>console.log(JSON.stringify({label,...exp}));
const run=async()=>{
 {
 const h=make();await h.guide('alfa');await h.bring('Rank: 7');await h.d.handle('dashboardShare');
 assert(h.d.publicView());const show=h.v.window.showWarningMessage;
 h.v.window.showWarningMessage=async (...args)=>{if(args[0].includes('@bravo'))return undefined; return show(...args)};
 await h.guide('bravo');
 audit('canceled switch before consent',{preserved:h.api.accountStatus().username==='alfa',shared:!!h.d.publicView()});
 h.close();
 }
 {
 const h=make();await h.guide('alfa');await h.bring('Rank: 7');await h.d.handle('dashboardShare');assert(h.d.publicView());const store=h.context.secrets.store;
 h.context.secrets.store=async(k,x)=>{if(k===credentialKey){h.api.cancel()}return store(k,x)};
 await h.guide('bravo');
 audit('cancel mid replacement',{preserved:h.api.accountStatus().username==='alfa',shared:!!h.d.publicView(),oldCredential:JSON.parse(h.s.get(credentialKey)).username==='alfa',profile:!!h.d.snapshot().profile});
 h.close()
 }
 {
 const h=make();await h.guide('alfa');const h1=make(h.context);const deleter=h.context.secrets.delete;h.context.secrets.delete=async k=>{throw Error()};await assert.rejects(h.api.unlink());
 h.context.secrets.delete=deleter;
 await h1.api.connectAccount('existing').catch(()=>{});
 audit('stale client issued login despite prior deletion pending',{loginCount:h1.status.calls,accepted:h1.api.accountStatus().verified,pending:h1.api.accountStatus().cleanup});
 h.close();h1.close();
 }
 {
 const h=make();await h.guide('alfa');await h.bring('Rank: 7');await h.d.handle('dashboardShare');
 h.v.workspace.isTrusted=false;h.d.snapshot();h.v.workspace.isTrusted=true;
 audit('trust revoked then restored',{verified:h.api.accountStatus().verified,profile:!!h.d.snapshot().profile,shared:!!h.d.publicView()});
 h.close();
 }
 {
 const h=make();await h.guide('alfa');let signal;const wait=new Promise(resolve=>signal=resolve);
 const cleanup=h.context.secrets.delete;
 let release;const pause=new Promise(resolve=>release=resolve);
 h.context.secrets.delete=async k=>{signal();await pause;await cleanup(k)};
 const remove=h.api.unlink();await wait;
 await h.api.connectAccount('existing').catch(()=>{});
 release();await remove;
 audit('overlap unlink and reconnect',{loginCount:h.status.calls,state:h.api.accountStatus().state,verified:h.api.accountStatus().verified});h.close();
 }
 {
 const h=make();await h.guide('alfa');await h.bring('Rank: 5');await h.d.handle('dashboardShare');
 const status=h.api.accountStatus();
 h.api.reset();await h.guide('bravo');
 audit('reset and replace',{profile:!!h.d.snapshot().profile,shared:!!h.d.publicView()});
 h.close();
 }
 {
 const h=make();
 const original=h.v.window.showWarningMessage;
 h.v.window.showWarningMessage=async(...args)=>{if(args[0].startsWith('Use @')){const f=h.status.file;fs.renameSync(f,f+'.old');fs.copyFileSync(f+'.old',f);}return original(...args)};
 await h.choose('alfa').catch(()=>{});
 audit('same bytes replacement during login consent',{sent:h.status.calls||0,verified:h.api.accountStatus().verified});h.close()
 }
};
run().catch(e=>{console.error(e);process.exitCode=1});
