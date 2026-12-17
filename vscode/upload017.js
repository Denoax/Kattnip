'use strict';
// Code host only. Do not put the snapshots, paths or journal on any IPC channel.
const fs=require('node:fs');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const {sha256}=require('./client');
const {numericID,receiptBase,manual,uncertain}=require('./receipts015');
const {origin}=require('./account015');
const changed='The shared problem, account or active file changed. No solution sent.';
const diskError='Save the mapped C++ file as UTF-8, then sync the exact bytes. No solution sent.';
const privateError='Cannot use private submission storage. Check permissions and your submissions on Kattis.';
const pendingError='Another review or delivery changed this account. Check Kattis before starting another review. No solution sent.';

function mapped(view,doc) {
  const {attempt,state}=view;
  return !!(doc&&!doc.isClosed&&doc.languageId==='cpp'&&doc.uri.scheme==='file'&&
    doc.uri.fsPath===doc.fileName&&path.isAbsolute(doc.fileName)&&attempt?.id&&
    attempt.slug===state?.problem?.slug&&attempt.uri===doc.uri.toString());
}

// Bounded synchronous reads close the last await-to-dispatch gap. Reject links,
// concurrent in-place edits, replacement, encodings or EOLs differing from Code.
function disk(doc,source) {
  let fd;
  try{
    const name=doc.fileName;
    if(fs.realpathSync.native(name)!==name)throw Error();
    fd=fs.openSync(name,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK);
    const signature=s=>[s.dev,s.ino,s.size,s.mtimeNs,s.ctimeNs,s.nlink].join('.');
    const stat=fs.fstatSync(fd,{bigint:true});
    if(!stat.isFile()||stat.nlink!==1n||stat.size<1n||stat.size>64000n)throw Error();
    const bytes=Buffer.alloc(Number(stat.size));
    if(fs.readSync(fd,bytes,0,bytes.length,0)!==bytes.length||
      !bytes.equals(Buffer.from(source))||source!==bytes.toString('utf8')||
      signature(fs.lstatSync(name,{bigint:true}))!==signature(stat))throw Error();
    return {bytes,signature:signature(stat)};
  }catch{throw Error(diskError);}
  finally{if(fd!==undefined)fs.closeSync(fd);}
}
const workspace=v=>JSON.stringify([v.workspace.workspaceFile?.toString(),
  v.workspace.workspaceFolders?.map(f=>[f.uri.toString(),f.uri.fsPath])]);

function capture(v,view) {
  const {state,bound:doc,attempt}=view;
  const {generation,selection,problem,revision}=state;
  const source=doc.getText();
  if(!source.trim()||source.includes('\0')||Buffer.byteLength(source)>64000||!Number.isSafeInteger(generation))
    throw Error('Use a nonempty saved C++ file up to 64 KB. No solution sent.');
  if(revision&&(source!==revision.code||sha256(source)!==revision.sha256||!revision.id))
    throw Error('Sync your shared revision first. No solution sent.');
  const {bytes,signature}=disk(doc,source);
  const scope=workspace(v),version=doc.version,uri=attempt.uri,attemptID=attempt.id,
    filename=doc.fileName,slug=problem.slug,url=problem.url,digest=sha256(source),id=revision?.id;
  const same=now=>now?.generation===generation&&now.selection===selection&&now.problem?.url===url&&now.problem?.slug===slug&&
    now.problem.source==='kattis'&&!now.problem.contest&&!now.problem.assignment&&
    (revision?now.revision?.id===id&&now.revision.sha256===digest&&now.revision.code===source:!now.revision);
  function guard(now){
    if(now.hidden||!now.eligible||!now.current||now.state!==state||now.client!==view.client||
       workspace(v)!==scope||now.bound!==doc||v.window.activeTextEditor?.document!==doc||
       doc.isDirty||doc.version!==version||doc.fileName!==filename||doc.getText()!==source||
       !mapped(now,doc)||now.attempt.id!==attemptID||now.attempt.uri!==uri||!same(now.state)||
       disk(doc,source).signature!==signature)throw Error(changed);
  }
  return {guard,same,slug,url,digest,id,generation,bytes,version,filename,
    revision:Object.freeze(revision?{...revision}:{code:source,sha256:digest})};
}

function receipt(data) {
  const {slug,id,sha256,at}=data;
  return {slug,id,sha256,at,status:id?'Saved receipt':'Receipt unconfirmed',final:false,
    detail:id?manual:uncertain,provenance:'saved',manualOnly:true,url:id?receiptBase+id:origin+'/submissions'};
}

// Desktop Stable can use vscode-userdata for the extension's private
// globalStorageUri only. Documents and picker input still require file: URIs.
function directory(uri){
  const root=uri?.fsPath;
  if(!root||!path.isAbsolute(root)||path.normalize(root)!==root||uri.authority||uri.query||uri.fragment||
     !(uri.scheme==='file'||(uri.scheme==='vscode-userdata'&&path.basename(root)==='local-practice.kattis-engine'&&
       path.basename(path.dirname(root))==='globalStorage')))throw Error(privateError);
  const dir=path.join(root,'delivery-017');
  try{
    fs.mkdirSync(dir,{recursive:true,mode:0o700});
    const st=fs.lstatSync(dir);
    if(!st.isDirectory()||st.mode&0o077||st.uid!==process.getuid()||fs.realpathSync.native(dir)!==dir)throw Error();
    return dir;
  }catch{throw Error(privateError);}
}

// A host restart or a second window must not bypass a Retry-After directive.
// The profile stores only an absolute UTC deadline. There is no timed send.
function retryAfter(uri,until=0) {
  if(!uri)return 0;
  const file=path.join(directory(uri),'retry-at');
  try{
    const st=fs.lstatSync(file,{throwIfNoEntry:false});
    let current=0;
    if(st){
      if(!st.isFile()||st.nlink!==1||st.uid!==process.getuid()||st.mode&0o077||st.size>16)throw Error();
      current=Number(fs.readFileSync(file,'utf8'));
      if(!Number.isSafeInteger(current)||current<0)throw Error();
    }
    if(until>current){
      const temp=file+'.'+randomUUID();
      try{
        fs.writeFileSync(temp,String(until),{flag:'wx',mode:0o600,flush:true});
        fs.renameSync(temp,file);
      }finally{fs.rmSync(temp,{force:true});}
    }
    return Math.max(until,current);
  }catch{throw Error(privateError);}
}

// A separate private directory under this extension's global storage provides
// inter-process exclusion. SecretStorage alone has no compare-and-set operation.
// Keep only the latest dispatch per account here. Full bounded history stays in
// SecretStorage. A crashed process leaves a pending record, never a queued job.
function journal(uri,user) {
  if(!/^[a-f0-9]{64}$/.test(user))throw Error(privateError);
  const dir=directory(uri),current=path.join(dir,user),lock=current+'.pending';
  function safe(fn){
    try{return fn();}catch(e){throw Error(e.message===pendingError?pendingError:privateError);}
  }
  const sync=()=>{
    const fd=fs.openSync(dir,'r');
    try{fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
  };
  function read(file) {
    let st;
    try{st=fs.lstatSync(file);}catch(e){if(e.code==='ENOENT')return;throw e;}
    if(!st.isFile()||st.mode&0o077||st.nlink!==1||st.size>1024||st.uid!==process.getuid())throw Error();
    const row=JSON.parse(fs.readFileSync(file,'utf8'));
    if(!/^[a-f0-9-]{36}$/.test(row.nonce)||!/^[a-z0-9][a-z0-9-]{0,79}$/.test(row.slug)||
      !/^[a-f0-9]{64}$/.test(row.sha256)||!Number.isSafeInteger(row.at)||
      !(row.id===null||numericID(row.id))||!Number.isSafeInteger(row.pid)||row.pid<0)throw Error();
    return row;
  }
  function write(file,row,exclusive=false) {
    const tmp=current+'.'+randomUUID();
    try{
      fs.writeFileSync(tmp,JSON.stringify(row),{flag:'wx',mode:0o600,flush:true});
      if(exclusive){
        try{fs.linkSync(tmp,file);}catch(e){if(e.code==='EEXIST')throw Error(pendingError);throw e;}
      }else fs.renameSync(tmp,file);
    }finally{fs.rmSync(tmp,{force:true});}
    sync();
  }
  const inspect=()=>safe(()=>{
    const pending=read(lock),prior=read(current);
    let active=false;
    if(pending?.pid){
      try{process.kill(pending.pid,0);active=true;}catch(e){if(e.code!=='ESRCH')throw e;}
    }
    return {active,pending,prior,version:prior?.nonce,
      latest:pending&&prior?.nonce!==pending.nonce?receipt(pending):prior?.id?receipt(prior):undefined};
  });
  function reserve(version,row){
    const marker={nonce:randomUUID(),pid:process.pid,id:null,slug:row.slug,sha256:row.sha256,at:row.at};
    safe(()=>{
      write(lock,marker,true);
      if(read(current)?.nonce!==version){fs.unlinkSync(lock);throw Error(pendingError);}
    });
    return (kind,id,retryAt)=>safe(()=>{
      if(read(lock)?.nonce!==marker.nonce)throw Error(pendingError);
      if(kind==='uncertain'){write(lock,{...marker,pid:0});return;}
      if(kind==='received'&&!numericID(id))throw Error();
      if(kind!=='abort')write(current,{...marker,pid:0,id:id||null,retryAt});
      fs.unlinkSync(lock);sync();
    });
  }
  function resolve(nonce){
    safe(()=>{
      const release=lock+'.release-'+nonce;
      fs.mkdirSync(release,{mode:0o700});
      try{
        const {pending,active,prior}=inspect();
        if(active||pending?.nonce!==nonce)throw Error(pendingError);
        if(prior?.nonce!==nonce)write(current,{...pending,pid:0});
        fs.unlinkSync(lock);sync();
      }finally{fs.rmdirSync(release);}
    });
  }
  function forget(){
    safe(()=>{if(!read(lock)){fs.rmSync(current,{force:true});sync();}});
  }
  return {inspect,reserve,resolve,forget};
}
module.exports={changed,diskError,mapped,capture,journal,retryAfter,workspace};
