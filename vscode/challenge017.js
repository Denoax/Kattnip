'use strict';
// Private host state. Expose only remaining time and an opaque ID while playing.
// The shared problem selection and Follow preference are never modified.
const fs = require('node:fs');
const path = require('node:path');
const {randomUUID} = require('node:crypto');
const {createAttempts,profile,problemOK,safeStem,secureFile,dir,identity} = require('./attempt017');

const minutesAllowed=[30,60,120];
const changed='The challenge changed in another window. Return to the current attempt.';
function requireState(ok,message=changed){if(!ok)throw Error(message);}
function alive(pid) {
  if(!Number.isInteger(pid) || pid<1)return false;
  try{process.kill(pid,0);return true;}catch(e){return e.code!=='ESRCH';}
}
function createChallenges({v,context,now=()=>Date.now(),monotonic=()=>Number(process.hrtime.bigint()/1000000n)}) {
  const store=profile({v,context});
  // Interrupted creation can leave a published name before the mapping,
  // or a mapping before the editor opens. Both recover to an unclocked,
  // explicitly resumable state. Never replace an existing file.
  function settle(data,owner){
    const pending=data.preparing;
    if(!pending || (owner ? owner!==pending.id : alive(pending.pid)))return;
    const {id,row,temp,folder,problem,title,minutes,prior,statementHash}=pending;
    delete data.preparing;
    if(!row || data.challenge)return;
    problemOK(problem);
    requireState(row.hidden===id && row.slug===problem.slug && minutesAllowed.includes(minutes));
    const root=path.dirname(row.path);
    const entry=name=>fs.lstatSync(name,{bigint:true,throwIfNoEntry:false});
    const disk=entry(row.path);
    const published=disk?.isFile() && identity(disk)===row.disk;
    const mapped=data.files.some(x=>x.id===row.id && x.hidden===id);
    if(!published && !mapped)return;
    if(published && disk.nlink===2n && /^\.kattnip-[0-9a-f-]{36}$/.test(temp) && dir(root)===folder){
      const extra=path.join(root,temp),linked=entry(extra);
      if(linked?.isFile() && identity(linked)===row.disk)fs.unlinkSync(extra);
    }
    if(!mapped)data.files.push(row);
    data.challenge={id,problem,slug:problem.slug,title,minutes,prior,statementHash,attemptId:row.id,
      unstarted:true,remaining:minutes*60000,expired:false,assisted:false};
  }
  function restored(){
    const data=store.read();
    if(data.preparing && !alive(data.preparing.pid))return store.change(next=>{settle(next);return next;});
    return data;
  }
  function seen() {
    const data=restored(),started=data.challenge && !data.challenge.unstarted;
    return [...new Set([...data.files.filter(x=>x.source==='kattis' && !x.hidden).map(x=>x.slug),
      ...data.played.map(x=>x.slug),...(started?[data.challenge.slug]:[])])];
  }
  function startClock(c){
    const wall=now(),remaining=c.minutes*60000;
    delete c.unstarted;
    return Object.assign(c,{start:wall,deadline:wall+remaining,remaining,wall,mono:monotonic()});
  }
  // Linux monotonic time is shared across processes in the same boot. Wall
  // time covers suspend, and persisted ceilings prevent extra time on rollback.
  function tick(c) {
    if(c.unstarted)return c;
    const wall=now(),mono=monotonic(),delta=mono-c.mono;
    const remaining=Math.max(0,Math.min(c.remaining,c.deadline-wall,
      delta>=0 ? c.remaining-Math.max(delta,wall-c.wall) : wall>=c.wall ? c.remaining-(wall-c.wall) : 0));
    return {...c,wall,mono,remaining,expired:remaining===0};
  }
  function active() {
    const c=restored().challenge;
    if(!c)return;
    const clock=tick(c);
    if(clock.expired!==c.expired || clock.wall<c.wall || clock.mono<c.mono ||
       Math.abs((clock.wall-c.wall)-(clock.mono-c.mono))>250 || c.remaining-clock.remaining>=15000) {
      return store.change(data=>{
        if(data.challenge?.id!==c.id)return data.challenge && tick(data.challenge);
        return data.challenge=tick(data.challenge);
      });
    }
    return clock;
  }
  async function start({problem,title,minutes,valid,prior,statementHash,prepare}) {
    problemOK(problem);
    requireState(problem.source==='kattis' && typeof title==='string' && title.trim() &&
      typeof prepare==='function' && minutesAllowed.includes(minutes),
      'Load an eligible public challenge and choose 30 min, 1 hour or 2 hours.');
    requireState(valid());
    const id=randomUUID();
    store.change(data=>{
      settle(data);
      requireState(!data.challenge && !alive(data.preparing?.pid),'A challenge is already in progress.');
      requireState(!data.files.some(row=>row.source==='kattis' && row.slug===problem.slug) &&
        !data.played.some(row=>row.slug===problem.slug),'Choose a challenge you have not attempted.');
      data.preparing={id,pid:process.pid,problem,title,minutes,prior,statementHash};
    });
    try {
      const opened=await prepare(id);
      if(!opened)return;
      requireState(valid());
      const challenge=store.change(data=>{
        requireState(valid() && !data.challenge && data.preparing?.id===id);
        const row=data.files.find(x=>x.id===opened.attempt.id && x.hidden===id);
        requireState(row?.slug===problem.slug && !opened.doc.isClosed && v.window.activeTextEditor?.document===opened.doc &&
          row.path===opened.doc.fileName && secureFile(row.path).disk===row.disk);
        delete data.preparing;
        return data.challenge=startClock({id,problem,slug:problem.slug,title,minutes,prior,statementHash,
          attemptId:row.id,expired:false,assisted:false});
      });
      return {...opened,challenge};
    } finally {
      if(store.read().preparing?.id===id)store.change(data=>{
        settle(data,id);
      });
    }
  }
  async function resume(id,valid=()=>true) {
    const c=active();
    if(!c || c.id!==id)return;
    const attempts=createAttempts({v,context,listen:false});
    const opened=await attempts.open(c.attemptId,()=>valid() && store.read().challenge?.id===id,false,id);
    requireState(valid());
    const challenge=c.unstarted?store.change(data=>{
      requireState(valid() && data.challenge?.id===id && !opened.doc.isClosed && v.window.activeTextEditor?.document===opened.doc);
      return data.challenge.unstarted ? startClock(data.challenge) : tick(data.challenge);
    }):active();
    requireState(challenge?.id===id);
    return {...opened,challenge};
  }
  function assist(id) {
    return store.change(data=>{
      requireState(data.challenge?.id===id && !data.challenge.unstarted && !tick(data.challenge).expired);
      data.challenge.assisted=true;
    });
  }
  function finish(id,reason) {
    return store.change(data=>{
      if(!data.challenge || data.challenge.id!==id)return;
      const c=tick(data.challenge);
      if(reason==='expired' && !c.expired)return;
      const result={...c,reason:c.expired ? 'expired' : reason,ended:now()};
      data.played.push(result);
      delete data.challenge;
      return result;
    });
  }
  async function rename(id) {
    const history=store.read(), c=history.played.find(x=>x.id===id);
    requireState(c,'Reveal the challenge before renaming its draft.');
    const row=history.files.find(x=>x.id===c.attemptId);
    requireState(row && !row.renamed);
    const root=path.dirname(row.path), stem=safeStem(c.title,c.slug);
    const target=path.join(root,stem+'.cpp');
    const checkClean=()=>{
      const disk=secureFile(row.path);
      const doc=v.workspace.textDocuments.find(x=>x.fileName===row.path && !x.isClosed);
      requireState(disk.disk===row.disk && row.digest===disk.digest && (!doc || (!doc.isDirty && doc.getText()===disk.text)),
        'Save your edits before renaming. The current file has been kept.');
      requireState(!fs.lstatSync(target,{throwIfNoEntry:false}) &&
        !v.workspace.textDocuments.some(x=>!x.isClosed && x.fileName===target),
        'A file already uses this name. The current file has been kept.');
    };
    checkClean();
    const answer=await v.window.showWarningMessage('Rename this challenge file?',{modal:true,
      detail:path.basename(row.path)+' → '+path.basename(target)+'\nSave the file in all windows before renaming.'},
      'Rename file');
    if(answer!=='Rename file')return;
    const token=dir(root,true);
    const fd=fs.openSync(root,fs.constants.O_DIRECTORY | fs.constants.O_NOFOLLOW);
    const base='/proc/self/fd/'+fd+'/', old=base+path.basename(row.path), next=base+path.basename(target);
    const original=file=>{
      const s=fs.lstatSync(file,{bigint:true,throwIfNoEntry:false});
      return s?.isFile() && identity(s)===row.disk;
    };
    let linked=false;
    try {
      store.change(data=>{
        const current=data.files.find(x=>x.id===row.id);
        requireState(current?.path===row.path && current.disk===row.disk && current.digest===row.digest &&
          !data.files.some(x=>x.path===target));
        checkClean();
        requireState(identity(fs.fstatSync(fd,{bigint:true}))===token && dir(root)===token && original(old));
        fs.linkSync(old,next);
        linked=true;
        requireState(original(next) && original(old));
        fs.unlinkSync(old);fs.fsyncSync(fd);
        current.path=target;
        current.renamed=true;
      });
    }catch(e){
      // An interrupted metadata write must leave at least one intact name.
      if(linked && original(next) && store.read().files.find(x=>x.id===row.id)?.path===row.path) {
        if(!fs.lstatSync(old,{throwIfNoEntry:false}))fs.linkSync(next,old);
        if(original(old) && original(next))fs.unlinkSync(next);
      }
      throw e;
    }finally{fs.closeSync(fd);}
    return createAttempts({v,context,listen:false}).open(row.id,()=>true);
  }
  return {start,active,resume,seen,assist,finish,rename:async id=>{
    try{return await rename(id);}catch(e){
      throw e.code ? Error('Could not rename the draft. Check the folder and reopen with From file.') : e;
    }
  }};
}
module.exports={createChallenges};
