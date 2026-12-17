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
 let total=0;
 for(const from of ['guide','choose','empty'])for(const to of ['guide','choose'])for(const cut of ['file021','last021',to==='guide'?'secret':'fileBinding'])for(const interrupt of ['cancel','unlink','cancel-unlink','replace']){
  if(interrupt==='replace'&&cut!=='secret')continue;
  let h=make();
  const listeners=new Set();
  h.context.secrets.onDidChange=cb=>{listeners.add(cb);return {dispose:()=>listeners.delete(cb)}};
  const notify=async key=>{for (const cb of listeners)await cb({key})};
  for(const name of ['store','delete']){
    const org=h.context.secrets[name];
    h.context.secrets[name]=async(k,...args)=>{await org(k,...args);void notify(k)};
  }
  if(from!=='empty')await h[from]('alfa');
  h.close();h={...make(h.context),g:h.g,s:h.s};
  const before=new Map(h.g),beforeS=new Map(h.s);
  const original=h.context.globalState.update,store=h.context.secrets.store,box=Promise.withResolvers(),resume=Promise.withResolvers();
  let blocked=false;
  const wait=async()=>{if(blocked)return;blocked=true;box.resolve();await resume.promise};
  h.context.globalState.update=async(k,v)=>{await original(k,v);if(k==='kattnip.'+cut)await wait()};
  h.context.secrets.store=async(k,v)=>{await store(k,v);if(cut==='secret'&&k===credentialKey||cut==='fileBinding'&&k.startsWith('kattnip.binding.'))await wait()};
  const work=h[to]('bravo');
  await Promise.race([box.promise,work.then(()=>{throw Error('hook not reached')})]);
  if(interrupt==='replace')await store(credentialKey,JSON.stringify({...JSON.parse(h.s.get(credentialKey)),username:'delta'}));
  if(interrupt!=='unlink')h.api.cancel();
  const remove=interrupt.endsWith('unlink')?h.api.unlink():null;
  resume.resolve();await work;if(remove)await remove;await new Promise(r=>setImmediate(r));
  const state=h.api.accountStatus();
  total++;
  let error=false;
  try{
   if(remove){assert.equal(h.g.size,0);assert.equal(h.s.size,0);assert.equal(state.state,'unlinked')}
   else if(interrupt==='replace'){assert.equal(JSON.parse(h.s.get(credentialKey)).username,'delta')}
   else{assert.deepEqual(h.g,before);assert.deepEqual(h.s,beforeS);assert.equal(state.username,undefined)}
  }catch{error=true}
  if(error)process.exitCode=1;
  if(error)audit('failed',{from,to,cut,interrupt,oldIdentity:state.username==='alfa',state:state.state,hasFileRef:!!h.g.get('kattnip.file021'),hasLast:!!h.g.get('kattnip.last021'),secret:!!h.s.get(credentialKey),binding:[...h.s.keys()].some(k=>k.startsWith('kattnip.binding.'))});
  h.close();
 }
 audit('total',{total});
}
test().catch(e=>{console.error(e);process.exitCode=1});
