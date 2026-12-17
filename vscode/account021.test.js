'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createSubmission}=require('./submission');
const {parseConfig,readAccount,verifyLogin,credentialKey}=require('./account015');
const {createDashboard,selectionData,parseSnapshot}=require('./dashboard017');
const fixture=(u='kim')=>'[user]\nusername='+u+'\ntoken=tst%+1*?~=@\n[kattis]\nhostname=open.kattis.com\nloginurl=https://open.kattis.com/login/email/\nsubmissionurl=https://open.kattis.com/submit/\n';
const response=(msg='Logged in as kim.',code=200)=>({code,text:msg,headers:{'set-cookie':['session=private-test; Path=/submit/; Secure']}});
function setup(t){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'account-021-'));
 const v={env:{},workspace:{isTrusted:true,workspaceFolders:[]},window:{
  showOpenDialog:async()=>[{scheme:'file',fsPath:h.file}],
  showWarningMessage:async(label,options,action)=>action,
  showQuickPick:async choices=>choices[0]}};
 const store=new Map(),state=new Map();
 const context={secrets:{get:async k=>store.get(k),store:async(k,v)=>store.set(k,v),delete:async k=>store.delete(k)},
  globalState:{get:k=>state.get(k),update:async(k,v)=>v==null?state.delete(k):state.set(k,v)}};
 const h={root,context,store,state,v,client:{},calls:0,reply:response()};
 const request=async req=>{
  assert.equal(req.route,'/login/email/');
  assert.equal(req.body.toString(),'user=kim&script=true&token=tst%25%2B1%2A%3F~%3D%40');
  assert.deepEqual(Object.keys(req.headers),['Content-Type']);h.calls++;
  return h.reply;
 };
 h.start=()=>{
  h.api=createSubmission({v,context,snapshot:()=>({client:h.client}),notify:()=>h.dashboard?.snapshot()},{request});
  h.dashboard=createDashboard({v,read:()=>({owner:h.api.accountScope(),account:h.api.accountStatus(),paired:true}),notify(){},open(){}});
 };
 h.close=()=>{h.api.dispose();h.dashboard.dispose()};
 h.write=name=>{h.file=path.join(root,name);fs.writeFileSync(h.file,fixture(),{mode:0o600})};
 h.start();t.after(()=>{h.close();fs.rmSync(root,{recursive:true,force:true})});
 return h;
}
test('021 A04–A07 native selection, descriptor repair opt-in, one form POST, remembered path and no saved raw token',async t=>{
 const h=setup(t);
 for(const n of ['kattisrc','.kattisrc','kattisrc (2)','personal.data']){
  h.write(n);fs.chmodSync(h.file,0o644);
  await assert.rejects(readAccount(h.file,h.v),e=>e.outcome==='access');
  await h.api.connectAccount('choose');
  assert.equal(fs.statSync(h.file).mode&0o777,0o600);
  assert.equal(h.api.accountStatus().username,'kim');
  assert(!JSON.stringify([h.api.accountStatus(),h.api.previewLogin(),...h.store.values(),...h.state.values()]).includes('tst%+1'));
 }
 h.close();h.start();await h.api.connectAccount('existing');
 assert.equal(h.calls,5);assert(h.api.accountStatus().verified);
 await h.api.unlink();assert(fs.existsSync(h.file));assert.equal(h.state.size,0);
});
test('021 A06 no chmod on declined, malformed, replaced or hard-linked downloads, no server call',async t=>{
 const h=setup(t);h.write('copy');
 fs.chmodSync(h.file,0o644);
 h.v.window.showWarningMessage=async()=>undefined;
 await assert.rejects(h.api.connectAccount('choose'),/cancel/i);
 assert.equal(fs.statSync(h.file).mode&0o777,0o644);
 h.v.window.showWarningMessage=async(l,m,action)=>{fs.renameSync(h.file,h.file+'.prev');fs.copyFileSync(h.file+'.prev',h.file);return action};
 await assert.rejects(h.api.connectAccount('choose'),/changed/);
 assert.equal(fs.statSync(h.file+'.prev').mode&0o777,0o644);
 fs.linkSync(h.file,h.file+'.ln');await assert.rejects(h.api.connectAccount('choose'),/private/);
 h.write('another');fs.writeFileSync(h.file,'a'.repeat(16385));
 await assert.rejects(h.api.connectAccount('choose'),/16 KB/);assert.equal(h.calls,0);
});
test('021 A08 affirmative with terminal punctuation must match exactly and session must reach configured submit route',async()=>{
 const a=parseConfig(fixture()),run=(msg,conf=a)=>verifyLogin(async()=>response(msg),conf,new AbortController().signal,()=>true);
 assert((await run()).verified);assert(!(await run('Login successful.')).verified);
 await assert.rejects(run('Logged in as kimm.'),e=>e.outcome==='mismatch');
 await assert.rejects(run(''),e=>e.outcome==='blank');
 await assert.rejects(run('OK'),e=>e.outcome==='unexpected');
 await assert.rejects(run(undefined,{...a,submit:'/submit'}),e=>e.outcome==='cookies');
});
test('021 A10 delayed login cannot confer authority to another reader',async t=>{
 const h=setup(t);h.write('download');let release;
 h.reply=new Promise(ok=>{release=ok});const work=h.api.connectAccount('choose');
 for(let i=0;i<100&&!h.calls;i++)await new Promise(ok=>setTimeout(ok,5));
 assert.equal(h.calls,1);h.client={};release(response());await work;
 assert(!h.api.accountStatus().verified);assert.equal(h.store.size,0);
});
test('021 A11 P01–05 service interruption, restore only same identity, no automatic display, attempts kept out of solves',async t=>{
 const h=setup(t);h.write('local');await h.api.connectAccount('choose');
 await h.dashboard.handle('dashboardImport',{selection:'Name: hidden@example.invalid\nCountry\nCanada\nRank: #1,273\nScore: 39,8\nSolved\nhello\nAttempted\nfaktor'});
 let p=h.dashboard.snapshot().profile;
 assert.equal(p.rank,1273);assert.equal(p.score,'39.8');assert.equal(p.rows[1].status,'attempted');
 await h.dashboard.handle('dashboardShare');assert(h.dashboard.publicView());assert(!JSON.stringify(h.dashboard.publicView()).includes('@'));
 h.reply=response('',503);await assert.rejects(h.api.connectAccount('refresh'));
 assert(!h.dashboard.snapshot().profile&&!h.dashboard.publicView());h.reply=response();
 await h.api.connectAccount('existing');
 assert.equal(h.dashboard.snapshot().profile.rank,1273);assert(!h.dashboard.publicView());
 await assert.rejects(h.dashboard.handle('dashboardImport',{selection:'Handle: kim2\nScore: 9'}));
 await h.api.unlink();assert(!h.dashboard.snapshot().profile);
});
test('021 P02/P04 conflicting result never erases a known solve, hidden stays hidden, explicit owner required',async t=>{
 const h=setup(t);
 assert.throws(()=>selectionData('Name: Kim'));assert.throws(()=>parseSnapshot(selectionData('Handle: kim2\nName: Kim'),'kim'));
 const put=selection=>h.dashboard.handle('dashboardImport',{selection});
 await put('Handle: kim\nName: Kim\nSubmissions\n13\thello\tAccepted');
 await put('Submissions\n13\thello\tWrong Answer');
 assert(h.dashboard.snapshot().profile.rows.some(x=>x.slug==='hello'&&x.status==='solved'));
 await put('Anonymous: Yes\nCountry: Canada');await put('Score: 22');
 assert(!h.dashboard.snapshot().profile&&!h.dashboard.publicView());
});
test('021 A12 nondestructive retry verifies actual absence, including silent keyring failure and restart',async t=>{
 const h=setup(t);const saved=JSON.stringify({username:'kim',token:'old',login:'/login'});
 const {secrets,globalState}=h.context;h.store.set(credentialKey,saved);
 await globalState.update('kattnip.last021',{binding:require('./account015').fingerprint(JSON.parse(saved))});
 const remove=secrets.delete;secrets.delete=async()=>{};
 await assert.rejects(h.api.unlink());assert(h.api.accountStatus().cleanup);
 h.close();h.start();secrets.delete=remove;
 await assert.rejects(h.api.connectAccount(),/disconnecting/);
 await h.api.unlink();assert.equal(h.store.has(credentialKey),false);assert.equal(h.calls,0);
});
