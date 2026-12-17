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
const test=async()=>{
for(const route of ['choose','guide'])for(const remove of [false,true]){
 const h=make();
 const listeners=new Set();
 h.context.secrets.onDidChange=cb=>{listeners.add(cb);return {dispose:()=>listeners.delete(cb)}};
 const notify=async key=>{for (const cb of listeners)await cb({key})};
 for(const name of ['store','delete']){
   const org=h.context.secrets[name];
   h.context.secrets[name]=async(k,...args)=>{await org(k,...args);void notify(k)};
 }
 await h[route]('alfa');
 const before=h.g.get('kattnip.file021'),last=h.g.get('kattnip.last021');
 const original=h.context.globalState.update;
 const box=Promise.withResolvers(),resume=Promise.withResolvers();
 h.context.globalState.update=async(k,v)=>{if(k==='kattnip.last021'&&v){box.resolve();await resume.promise;}return original(k,v)};
 const work=h[route]('bravo');
 await Promise.race([box.promise,work.then(()=>{throw Error('hook not reached')})]);
 await new Promise(resolve=>setImmediate(resolve));h.api.cancel();resume.resolve();await work;h.context.globalState.update=original;
 const state=h.api.accountStatus();
 const after=h.g.get('kattnip.file021');
 const remembered=JSON.parse(h.s.get('kattnip.binding.'+after)||'{}');
 const cred=JSON.parse(h.s.get(credentialKey)||'{}');
 const result={remove,stillOldIdentity:state.username==='alfa',lastChanged:h.g.get('kattnip.last021')?.user!==last.user,
 savedNewReference:remembered.file==='/tmp/bravo',savedNewCredential:cred.username==='bravo',
 oldReferenceRetained:h.s.has('kattnip.binding.'+before),oldSecretRetained:cred.username==='alfa',fixtureCalls:h.status.calls};
 if(remove){
  await h.api.unlink();result.unlinkState=h.api.accountStatus().state;
  result.savedNewCredentialAfterUnlink=JSON.parse(h.s.get(credentialKey)||'{}').username==='bravo';
  result.savedNewRefAfterUnlink=h.s.has('kattnip.binding.'+after);
 }
 h.close();
 const next=make(h.context);let dialogs=0,offeredB=false;
 result.initial=next.status.calls||0;
 next.v.window.showWarningMessage=async(title)=>{dialogs++;offeredB=title.includes('@bravo');return undefined};
 try{await next.api.connectAccount('existing')}catch(err){result.noSource=true}
 result.dialogs=dialogs;result.offeredB=offeredB;result.callsAfterDecline=next.status.calls||0;result.verifiedAfterDecline=next.api.accountStatus().verified;
 audit(route,result);next.close();
 assert(result.stillOldIdentity&&!result.lastChanged&&!result.savedNewReference&&!result.savedNewCredential);
 assert(route==='guide'?result.oldSecretRetained:result.oldReferenceRetained);
 assert(!result.offeredB&&!result.initial&&!result.callsAfterDecline);
 if(remove)assert(!result.savedNewCredentialAfterUnlink&&!result.savedNewRefAfterUnlink);
}
};
test().catch(e=>{console.error(e);process.exitCode=1});
