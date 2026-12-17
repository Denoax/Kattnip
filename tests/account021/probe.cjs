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
 {
 const h=make();await h.guide('alfa');await h.bring('Rank: 2\nSolved\nhello');await h.d.handle('dashboardShare');assert(h.d.publicView());h.status.code=503;await assert.rejects(h.api.connectAccount('refresh'));assert(!h.d.publicView()&&!h.d.snapshot().profile);h.status.code=200;await h.api.connectAccount('existing');audit('503 named restore',{same:h.d.snapshot().profile?.rank===2,shared:!!h.d.publicView()});h.close();
 }
 {
 const h=make();await h.guide('alfa');h.status.code=503;h.status.unnamed=true;await assert.rejects(h.guide('bravo'));assert(!h.d.publicView()&&!h.api.accountStatus().verified);h.status.code=200;h.status.unnamed=false;await h.guide('bravo');audit('switch',{correct:h.api.accountStatus().username==='bravo',profile:!!h.d.snapshot().profile});h.close();
 }
 {
 const h=make();h.status.unnamed=true;await h.guide('alfa');h.status.code=503;await assert.rejects(h.api.connectAccount('refresh'));await h.api.unlink();audit('unnamed outage then unlink',{reported:h.api.accountStatus().state,oldSecretRemains:h.s.has(credentialKey)});h.close();
 }
 {
 const h=make();await h.guide('alfa');h.close();const next=make(h.context);await next.api.unlink();audit('reopened without login, unlink command',{reported:next.api.accountStatus().state,oldSecretRemains:h.s.has(credentialKey)});next.close();
 }
 {
 const h=make();h.context.secrets.store=async()=>{throw Error('test keyring unavailable')};await h.choose('alfa');audit('stored file reference unavailable',{warning:!!h.api.accountStatus().historyWarning,reported:h.api.accountStatus().state,remembered:!!h.g.get('kattnip.file021')});h.close();
 }
 {
 const h=make();await h.choose('alfa');let persisted;const store=h.context.secrets.store;h.context.secrets.store=async(k,v)=>{await store(k,v);h.api.cancel()};await h.choose('bravo');const ref=h.g.get('kattnip.file021');audit('cancel during switch, file reference write',{oldAccountStillActive:h.api.accountStatus().username==='alfa',newBindingSaved:JSON.parse(h.s.get('kattnip.binding.'+ref)).file==='/tmp/bravo'});h.close();
 }
 {
 const h=make();await h.choose('alfa');let fail=true;const deleter=h.context.secrets.delete;h.context.secrets.delete=async k=>{if(fail)throw Error();return deleter(k)};await assert.rejects(h.api.unlink());fail=false;const ref=h.g.get('kattnip.file021');const id='kattnip.binding.'+ref;h.s.set(id,JSON.stringify({file:'/tmp/bravo',binding:'NEW'}));h.close();const next=make(h.context);await next.api.unlink();audit('replaced binding during failed delete',{reported:next.api.accountStatus().state,replacementPreserved:h.s.has(id)});next.close();
 }
 {
 const h=make();await h.guide('alfa');const file=()=>h.api.accountStatus().username;
 let fail=true;const del=h.context.secrets.delete;h.context.secrets.delete=async k=>{if(fail)throw Error();return del(k)};await assert.rejects(h.api.unlink());fail=false;h.close();const next=make(h.context);await next.api.unlink();audit('retry after restart',{reported:next.api.accountStatus().state,secretAbsent:!h.s.has(credentialKey)});next.close();
 }
 {
 const h=make();await h.guide('alfa');for (const label of ['Rank: 1.234\nScore: 1,234.56','Rank: 1.234\nScore: 1.234,56','Country\nCanada\nProblems solved\n7','Problems Solved\n7','Attempted\nhello | Hello World\nhello | Hello World','Activity\n'+new Date().toISOString().slice(0,10)+'\t5']){try{const r=await h.bring(label);const p=h.d.snapshot().profile;audit('parser '+label.replaceAll('\n','/'),{rank:p?.rank,score:p?.score,total:p?.total,rows:p?.rows?.length})}catch(e){audit('parser '+label.replaceAll('\n','/'),{failed:e.message})}}h.close()
 }
};
test().catch(e=>{console.error(e);process.exitCode=1});
