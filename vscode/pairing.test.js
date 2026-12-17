'use strict';
// Synthetic home and transport. No UI settings, real credentials or network.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {bootstrap, accountInfo, invitations} = require('./pairing');

function desktop(){
  return {env:{}, workspace:{isTrusted:true,workspaceFolders:[{uri:{scheme:'file',fsPath:'/synthetic/training'}}],
    getConfiguration(){throw Error('Workspace settings must never choose the bootstrap location.');}}};
}
async function withHome(t) {
  const orig=process.env.HOME;
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'kattnip-private-'));
  process.env.HOME=root;
  t.after(async()=>{
    process.env.HOME=orig;
    await fs.rm(root,{recursive:true,force:true});
  });
  return root;
}
test('installer location is private, local, regular, not a symlink or hardlink and independent of workspace settings', async t=>{
  const root=await withHome(t), v=desktop();
  const folder=path.join(root,'.local/share/kattis-engine/023-everyday/data');
  const file=path.join(folder,'bridge.token');
  await assert.rejects(bootstrap(v),/unavailable/);
  await fs.mkdir(folder,{mode:0o700,recursive:true});
  await fs.writeFile(file,'r'.repeat(43)+'\n',{mode:0o600});
  assert.equal((await bootstrap(v)).length,43);
  await fs.chmod(file,0o644);
  await assert.rejects(bootstrap(v),/unavailable/);
  await fs.chmod(file,0o600);
  await fs.chmod(folder,0o755);
  await assert.rejects(bootstrap(v),/unavailable/);
  await fs.chmod(folder,0o700);
  await fs.link(file,file+'.other');
  await assert.rejects(bootstrap(v),/unavailable/);
  await fs.unlink(file);
  await fs.symlink(file+'.other',file);
  await assert.rejects(bootstrap(v),/unavailable/);
  await fs.unlink(file);
  await fs.rename(file+'.other',file);
  await fs.rename(folder,folder+'.other');
  await fs.symlink(folder+'.other',folder);
  await assert.rejects(bootstrap(v),/unavailable/);
});
test('remote, virtual and untrusted windows are refused before reading credentials', async()=>{
  const remote=desktop(),virtual=desktop(),untrusted=desktop();
  remote.env.remoteName='ssh-remote';
  virtual.workspace.workspaceFolders[0].uri.scheme='vscode-remote';
  untrusted.workspace.isTrusted=false;
  for(const v of [remote,virtual,untrusted]) {
    await assert.rejects(bootstrap(v),/trusted local/);
    await assert.rejects(accountInfo(v),/trusted local/);
  }
});
test('Kattis account status means local configuration only until a final remote receipt', async t=>{
  const home=await withHome(t),v=desktop(),file=path.join(home,'.kattisrc');
  assert.deepEqual(await accountInfo(v),{present:false,receipt:false});
  await fs.writeFile(file,'[user]\nusername=test-player\ntoken=fixture-only\n[kattis]\nhostname=open.kattis.com\n',{mode:0o600});
  assert.deepEqual(await accountInfo(v),{present:true,receipt:false});
  assert.deepEqual(await accountInfo(v,{id:'synthetic',final:false}),{present:true,receipt:false});
  assert.deepEqual(await accountInfo(v,{id:'synthetic',final:true,provenance:'user'}),{present:true,receipt:false});
  assert.deepEqual(await accountInfo(v,{id:'synthetic',final:true,provenance:'official'}),{present:true,receipt:true});
  await fs.chmod(file,0o644);
  assert.deepEqual(await accountInfo(v),{present:false,receipt:false});
});
test('invitation never discloses the issuer, copies only on request, clears on redemption and respects cancel', async t=>{
  const v=desktop(),writes=[],log=[];
  let paired=false;
  v.env.clipboard={writeText:async value=>writes.push(value)};
  const flow=invitations({v,context:{},update(){},showAccount(){},request:async(_client,body)=>{
    log.push(body);
    if (body.action==='issue')return {state:'waiting',ms:60000,code:'01234567'};
    if (body.action==='cancel')return {state:'offline'};
    return paired ? {state:'paired'} : {state:'waiting',ms:55500};
  }});
  t.after(()=>flow.reset());
  await flow.invoke('issue',{});
  assert.equal(flow.snapshot().code,'01234567');
  assert.ok(!JSON.stringify(flow.snapshot()).includes(log[0].issuer));
  assert.equal(writes.length,0);
  await flow.copy();
  assert.deepEqual(writes,['01234567']);
  await flow.invoke('cancel');
  assert.ok(!flow.snapshot().code);
  await flow.invoke('issue');
  paired=true;
  await flow.invoke('state');
  assert.equal(flow.snapshot().state,'paired');
  assert.ok(!flow.snapshot().code);
  await flow.copy();
  assert.equal(writes.length,1);
});

test('019 A05 running versions stay per host and export needs unchanged, explicit preview',async()=>{
  const {hostVersions,previewCopy}=require('./pairing');
  const v=desktop(),writes=[];
  v.env.clipboard={writeText:async text=>writes.push(text)};
  let permit=false,shown;
  v.window={showInformationMessage:async (_title,{modal,detail},yes)=>{
    assert.ok(modal);shown=detail;return permit?yes:undefined;
  }};
  const link={state:'paired',browserVersion:'0.19.0',serviceVersion:'0.19.0',code:'12345678',username:'secretValue'};
  const before=hostVersions('0.18.0','ffffffffffffffff',link);
  const now=hostVersions('0.19.0','0123456789abcdef',link);
  assert.equal(now.alignment,'same');assert.equal(before.alignment,'different');
  const fake=hostVersions('secretValue','secretValue',{...link,browserVersion:'secretValue',serviceVersion:'file:///tmp/draft.cpp'});
  assert.deepEqual(fake,{editor:'unknown',build:'unknown',browser:'unknown',service:'unknown',alignment:'incomplete'});
  assert.equal(hostVersions('0.19.0','0123456789abcdef',{...link,state:'offline'}).browser,'unpaired');
  await previewCopy(v,'Preview',()=>now);
  assert.equal(writes.length,0);
  permit=true;
  let next=0;
  await assert.rejects(previewCopy(v,'Preview',()=>[before,now][next++]),/changed/);
  assert.equal(writes.length,0);
  await previewCopy(v,'Preview',()=>now);
  assert.deepEqual(writes,[shown]);assert.deepEqual(JSON.parse(shown),now);
  assert.ok(!shown.includes('12345678"'));assert.ok(!shown.includes('secretValue'));
});
test('019 A05 paired host exposes only reported version classes on the scoped reply',async()=>{
  const flow=invitations({v:desktop(),context:{},update(){},showAccount(){},
    request:async()=>({state:'paired',browserVersion:'0.19.0',serviceVersion:'0.19.0',token:'hidden'})});
  try{
    await flow.invoke('state',{});
    const next=flow.snapshot();
    assert.equal(next.browserVersion,'0.19.0');assert.equal(next.serviceVersion,'0.19.0');
    assert.ok(!JSON.stringify(next).includes('hidden'));
  }finally{await flow.reset()}
});
