'use strict';
// Host only. The profile contains local file associations, never draft contents.
// A public state snapshot must not include paths or the challenge records.
const fs = require('node:fs');
const path = require('node:path');
const {randomUUID,createHash} = require('node:crypto');
const {spawnSync} = require('node:child_process');
const {requireLocal} = require('./pairing');

const slugPattern = /^[a-z0-9][a-z0-9-]{0,79}$/;
const inputPattern = /^(?:https:\/\/open\.kattis\.com\/problems\/)?([a-z0-9][a-z0-9-]{0,79})\/?$/;
const prefixes = {kattis:'https://open.kattis.com/problems/',original:'http://127.0.0.1:8765/practice/'};
const unavailable = 'Check the local file and folder permissions, then choose the file or folder again.';
const changed = 'The problem or file changed. Check the selection and retry.';
const crossed = 'This file belongs to another problem. Open it with From file or choose the matching draft.';
const concealed = 'Return to the active challenge or reveal it before opening this file.';
function check(ok,message=changed) { if(!ok)throw Error(message); }
function problemOK(problem) {
  check(typeof problem?.slug==='string' && slugPattern.test(problem.slug) &&
    Object.hasOwn(prefixes,problem.source) && problem.url===prefixes[problem.source]+problem.slug,
    'Choose a valid public practice problem.');
}
function line(title) {
  return String(title || '').normalize('NFC').replace(/[\p{C}\p{Zl}\p{Zp}]+/gu,' ')
    .replace(/\s+/gu,' ').trim().replace(/(?:\\|\?\?\/)+$/,'').trim();
}
function safeStem(title,slug) {
  const clean=line(title).replace(/[\\/:*?"<>|]/g,' ').replace(/\.{2,}/g,' ')
    .replace(/\s+/g,' ').replace(/^[. ]+|[. ]+$/g,'');
  // Leave room for the ID, duplicate counter and .cpp on a 255-byte filesystem.
  let stem='';
  for(const c of clean) {
    if(Buffer.byteLength(stem+c)>150)break;
    stem+=c;
  }
  return !stem || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(stem) ?
    slug : stem.replace(/[. ]+$/g,'');
}
function starter(problem,title,hidden=false) {
  problemOK(problem);
  const label=problem.source==='kattis' ? 'Kattis ID: '+problem.slug : 'Archived draft';
  const heading=hidden ? '// Timed challenge\n' : '// '+label+'\n// '+(line(title) || problem.slug)+'\n';
  return heading+`#include <algorithm>
#include <array>
#include <bit>
#include <concepts>
#include <cstdint>
#include <functional>
#include <iostream>
#include <iterator>
#include <limits>
#include <numeric>
#include <queue>
#include <ranges>
#include <string>
#include <utility>
#include <vector>

using i64 = std::int64_t;
using u64 = std::uint64_t;
namespace rng = std::ranges;
namespace views = std::views;

void solve() {
${'    '}
}

int main() {
    std::ios::sync_with_stdio(false);
    std::cin.tie(nullptr);
    solve();
    return 0;
}
`;
}
function localPath(uri) {
  check(uri?.scheme==='file' && !uri.authority && !uri.query && !uri.fragment &&
    typeof uri.fsPath==='string' && path.isAbsolute(uri.fsPath) &&
    path.normalize(uri.fsPath)===uri.fsPath,unavailable);
  return uri.fsPath;
}
function stat(name) { return fs.lstatSync(name,{throwIfNoEntry:false,bigint:true}); }
function identity(s) { return [s.dev,s.ino,s.birthtimeNs].join('/'); }
function dir(name,write=false) {
  const s=stat(name);
  check(s?.isDirectory() && fs.realpathSync.native(name)===name,unavailable);
  if(write) {
    check((s.mode & 0o222n)!==0n,unavailable);
    fs.accessSync(name,fs.constants.W_OK | fs.constants.X_OK);
  }
  return identity(s);
}
function secureFile(name,max=64000) {
  const s=stat(name);
  check(s?.isFile() && s.nlink===1n && fs.realpathSync.native(name)===name,unavailable);
  check(s.size<=BigInt(max),'This file exceeds the local size limit.');
  const fd=fs.openSync(name,fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try {
    const before=fs.fstatSync(fd,{bigint:true});
    check(identity(s)===identity(before) && before.isFile() && before.size===s.size);
    const bytes=Buffer.alloc(Number(before.size));
    let n=0;
    while(n<bytes.length) {
      const added=fs.readSync(fd,bytes,n,bytes.length-n,null);
      check(added>0); n+=added;
    }
    const after=fs.fstatSync(fd,{bigint:true});
    check(before.ctimeNs===after.ctimeNs && before.size===after.size && after.nlink===1n);
    const text=bytes.toString('utf8');
    check(!text.includes('\0') && bytes.equals(Buffer.from(text)),'Use a UTF-8 text file.');
    return {disk:identity(after),text,digest:createHash('sha256').update(bytes).digest('hex')};
  } finally {fs.closeSync(fd);}
}
// Linux /proc/self/fd pins the selected directory against parent swaps. Link
// publishes a complete starter only when the final name does not exist.
function publish(root,token,name,text,replace=false,beforeLink) {
  const fd=fs.openSync(root,fs.constants.O_DIRECTORY | fs.constants.O_NOFOLLOW);
  const base='/proc/self/fd/'+fd+'/';
  const temp=base+'.kattnip-'+randomUUID();
  try {
    check(identity(fs.fstatSync(fd,{bigint:true}))===token && dir(root,true)===token,unavailable);
    const out=fs.openSync(temp,'wx',0o600);
    try {
      try {
        fs.writeFileSync(out,text,'utf8');
        check(fs.fstatSync(out).size===Buffer.byteLength(text),unavailable);
        fs.fsyncSync(out);
      } finally {fs.closeSync(out);}
      if(replace)fs.renameSync(temp,base+name);
      else {
        beforeLink?.(path.basename(temp),identity(stat(temp)));
        fs.linkSync(temp,base+name);
      }
    } finally {if(!replace || stat(temp))fs.unlinkSync(temp);}
    fs.fsyncSync(fd);
    check(dir(root)===token,unavailable);
  } finally {fs.closeSync(fd);}
}
function profile({v,context}) {
  function storage() {
    requireLocal(v);
    const uri=context.globalStorageUri;
    // The desktop host can designate its own private directory with the
    // vscode-userdata scheme. This exception is never used for picker input.
    if(uri?.scheme==='vscode-userdata' && !uri.authority && !uri.query && !uri.fragment &&
       typeof uri.fsPath==='string' && path.basename(uri.fsPath)==='local-practice.kattis-engine' &&
       path.basename(path.dirname(uri.fsPath))==='globalStorage') {
      return localPath({scheme:'file',fsPath:uri.fsPath});
    }
    check(uri?.scheme==='file','The extension profile needs a local storage URI.');
    return localPath(uri);
  }
  const filename='practice017.json';
  function read() {
    const root=storage(), name=path.join(root,filename);
    if(!stat(root))return {version:1,files:[],played:[]};
    dir(root);
    if(!stat(name))return {version:1,files:[],played:[]};
    for(let tries=0;tries<3;tries++){
      const before=stat(name);
      try {
        const data=JSON.parse(secureFile(name,8*1024*1024).text);
        check(data.version===1 && Array.isArray(data.files) && Array.isArray(data.played));
        return data;
      } catch {
        // A concurrent atomic replacement unlinks the previous inode. Retry
        // only a changed file and never interpret unreadable history as empty.
        const after=stat(name);
        if(!before || !after || identity(before)===identity(after))break;
      }
    }
    throw Error('Private draft history is unavailable. Restore it before continuing.');
  }
  function change(edit) {
    const root=storage();
    if(!stat(root))fs.mkdirSync(root,{recursive:true,mode:0o700});
    const token=dir(root,true);
    const fd=fs.openSync(root,fs.constants.O_DIRECTORY | fs.constants.O_NOFOLLOW);
    try {
      // The child and this process share one open file description. The kernel
      // releases its advisory lock on close, including after a crashed host.
      const lock=spawnSync('/usr/bin/flock',['-w','1','3'],{stdio:['ignore','ignore','ignore',fd]});
      check(lock.status===0 && identity(fs.fstatSync(fd,{bigint:true}))===token,
        'Draft history is busy. Check the local flock utility and retry.');
      const data=read();
      let before=JSON.stringify(data);
      // A hidden starter needs a durable intent before its anonymous name
      // appears. Keep both writes under the same profile lock.
      function checkpoint(){
        const json=JSON.stringify(data);
        if(json===before)return;
        check(Buffer.byteLength(json)<=8*1024*1024,'Draft history has reached its local size limit.');
        publish(root,token,filename,json,true);
        before=json;
      }
      const answer=edit(data,checkpoint);
      checkpoint();
      return answer;
    } catch(e) {throw e.code ? Error(unavailable) : e;}
    finally {fs.closeSync(fd);}
  }
  return {read,change,lockedRead:()=>change(data=>data)};
}
// A paste may prepend a blank or leave the previous title in place. Inspect
// the entire leading line-comment block, without treating body strings as IDs.
function declarations(text) {
  const rows=[];
  for(const [line,raw] of text.split(/\r\n?|\n/).entries()){
    const value=raw.replace(/^\uFEFF/,'');
    if(!value.trim())continue;
    if(!/^\s*\/\//.test(value))break;
    if(!/^\s*\/\/\s*Kattis ID:/i.test(value))continue;
    const slug=/^\/\/ Kattis ID: ([a-z0-9][a-z0-9-]{0,79})\s*$/.exec(value)?.[1];
    check(slug,line===0?'Check the Kattis ID in the first line. Use a single public problem ID.':'Check the Kattis ID in the source header. Use a single public problem ID.');
    rows.push({line,raw,slug});
  }
  return rows;
}
function header(text,review=false) {
  const ids=declarations(text);
  check(review||ids.every(row=>row.slug===ids[0].slug),'Conflicting Kattis IDs. Review the file before sharing.');
  return ids[0]?.slug;
}
const same=(entry,p)=>entry.source===p.source && entry.slug===p.slug;
const forPath=(data,name)=>data.files.find(row=>row.path===name);
const locked=(data,row)=>row?.hidden && !data.played.some(x=>x.id===row.hidden);
function stamp(doc,row) { return {id:row.id,slug:row.slug,uri:doc.uri.toString()}; }
function sourceFile(doc,review=false) {
  const name=localPath(doc?.uri);
  check(!doc.isClosed && doc.languageId==='cpp' && doc.fileName===name && /\.(?:cpp|cc|cxx|C)$/.test(name),
    'Choose a saved local C++ file.');
  const disk=secureFile(name), text=doc.getText();
  check(Buffer.byteLength(text)<=64000 && !text.includes('\0'),'Use a UTF-8 C++ file up to 64 KB.');
  check(doc.isDirty || text===disk.text || text===disk.text.replace(/^\uFEFF/,''),changed);
  const a=header(text,review), b=header(disk.text,review);
  check(review || !a || !b || a===b,'The editor and saved Kattis IDs disagree. Review the file first.');
  return {...disk,name,slug:a || b};
}
const unchanged=(a,b)=>a.disk===b.disk && a.digest===b.digest;
function available(root) {
  try{return !!root && dir(root.path,true)===root.disk;}catch{return false;}
}
function createAttempts({v,context,listen=true}) {
  const storage=profile({v,context}),win=v.window,ws=v.workspace,known=new WeakMap();
  function guard(valid) {requireLocal(v);check(valid());}
  function destination() {
    try{return path.basename(storage.read().folder.path);}catch{return '';}
  }
  async function folder(change=false) {
    const old=storage.read().folder, usable=available(old);
    if(!change && usable)return old.path;
    const [choice]=await win.showOpenDialog({canSelectMany:false,canSelectFiles:false,canSelectFolders:true,
      ...(usable ? {defaultUri:v.Uri.file(old.path)} : {}),
      title:old && !usable ? 'Draft folder unavailable. Choose another folder' : 'Choose the default C++ draft folder',
      openLabel:'Use this folder'}) || [];
    if(!choice)return;
    try {
      const name=localPath(choice);
      const disk=dir(name,true);
      return storage.change(data=>{
        check(data.folder?.disk===old?.disk || data.folder?.disk===disk,
          'Another window changed the draft folder. Review the destination and try again.');
        data.folder={path:name,disk};
        return name;
      });
    } catch(e) {throw e.code ? Error(unavailable) : e;}
  }
  function match(doc,problem,hiddenId) {
    try {
      requireLocal(v);problemOK(problem);
      const source=sourceFile(doc), data=storage.read(), row=forPath(data,source.name);
      if(!row || row.disk!==source.disk || row.digest!==source.digest || !same(row,problem) ||
         (source.slug && (row.source!=='kattis' || row.slug!==source.slug)) ||
         (locked(data,row) && (hiddenId!==row.hidden ||
           data.challenge?.id!==row.hidden && data.preparing?.id!==row.hidden)))return;
      known.set(doc,row.id);
      return stamp(doc,row);
    } catch {return;}
  }
  // VS Code can atomically replace a file on Save. Only accept the new inode
  // for the same known document, path, header and exact saved editor bytes.
  const saved=listen && ws.onDidSaveTextDocument?.(doc=>{
    if(!known.has(doc) || doc.isDirty)return;
    try {
      const s=sourceFile(doc), row=forPath(storage.read(),s.name);
      if(row?.id!==known.get(doc) || (row.disk===s.disk && row.digest===s.digest) || (s.slug && s.slug!==row.slug))return;
      storage.change(data=>{
        const item=forPath(data,s.name);
        check(item.id===row.id && unchanged(item,row) && unchanged(sourceFile(doc),s));
        item.disk=s.disk;item.digest=s.digest;
      });
    }catch{/* The next match fails closed and offers an explicit association. */}
  });
  if(saved)context.subscriptions.push(saved);
  function record(data,name,problem,title,hidden) {
    const {disk,digest}=secureFile(name);
    const row={id:randomUUID(),path:name,disk,digest,source:problem.source,slug:problem.slug,
      title:line(title),hidden};
    data.files.push(row);
    return row;
  }
  // Keep paths and disk identities in Code. A sidebar receives a name and an opaque invitation.
  function candidate(doc,problem){
    try{
      if(!doc||!problem)return;
      const f=sourceFile(doc),data=storage.read(),old=forPath(data,f.name);
      if(locked(data,old)||old&&!same(old,problem)||old&&doc.isDirty||
         f.slug&&(problem.source!=='kattis'||problem.slug!==f.slug))return;
      return JSON.stringify([doc.version,f.disk,f.digest,old?.id,old?.disk,old?.digest]);
    }catch{return}
  }
  async function associate({doc,problem,title,valid,offered}) {
    guard(valid);problemOK(problem);
    const s=sourceFile(doc), version=doc.version, data=storage.read(), old=forPath(data,s.name);
    check(!locked(data,old),concealed);
    check(!old || same(old,problem),crossed);
    check(!s.slug || (problem.source==='kattis' && s.slug===problem.slug),crossed);
    if(old?.disk===s.disk && old.digest===s.digest)return match(doc,problem);
    check(!old || !doc.isDirty,'Resolve the external edit before associating this draft.');
    if(offered&&candidate(doc,problem)!==offered)throw Error('File changed. Review the active file again.');
    const yes=offered?'Associate file':await win.showWarningMessage('Associate this file with the selected problem?',{
      modal:true,detail:path.basename(s.name)+'\n'+problem.url+'\nThis keeps the existing file and its edits.'},'Associate file');
    if(yes!=='Associate file')return;
    guard(valid);
    storage.change(next=>{
      const cur=forPath(next,s.name);
      check(cur?.id===old?.id && (!old || unchanged(old,cur)) && !locked(next,cur) && doc.version===version && unchanged(sourceFile(doc),s));
      if(cur){cur.disk=s.disk;cur.digest=s.digest;}
      else record(next,s.name,problem,title);
    });
    return match(doc,problem);
  }
  async function open(id,valid,caret=false,hidden) {
    guard(valid);
    const data=storage.read(),row=data.files.find(entry=>entry.id===id);
    check(row && (!locked(data,row) || row.hidden===hidden),concealed);
    const before=secureFile(row.path);
    check(before.disk===row.disk && before.digest===row.digest,
      'The saved draft changed outside Kattnip. Check the file and reopen it with From file.');
    const doc=await ws.openTextDocument(v.Uri.file(row.path));
    guard(valid);
    const problem={source:row.source,slug:row.slug,url:prefixes[row.source]+row.slug};
    check(match(doc,problem,hidden)?.id===id);
    const editor=await win.showTextDocument(doc,{preview:false});
    guard(valid);
    const attempt=match(doc,problem,hidden);
    check(attempt?.id===id && editor.document===doc);
    if(caret && !doc.isDirty && doc.getText()===starter(problem,row.title,hidden)) {
      const lines=doc.getText().split('\n'),n=lines.indexOf('void solve() {')+1;
      const column=lines[n].length;
      editor.selection=new v.Selection(n,column,n,column);
    }
    return {doc,attempt};
  }
  const findDraft=(data,problem,hidden)=>data.files.findLast(row=>same(row,problem) &&
    (hidden ? row.hidden===hidden : !locked(data,row)) && stat(row.path));
  async function draft({problem,title,prior,valid,hidden}) {
    guard(valid);problemOK(problem);
    check(!hidden || /^[0-9a-f-]{36}$/.test(hidden),concealed);
    let data=storage.read();
    const previous=findDraft(data,problem,hidden);
    if(previous)return open(previous.id,valid,false,hidden);
    const root=await folder();
    if(!root)return;
    guard(valid);
    data=storage.read();
    check(data.folder?.path===root && available(data.folder),unavailable);
    const stem=hidden ? 'Challenge-'+hidden.slice(0,8) : safeStem(title,problem.slug);
    const candidate=path.join(root,stem+'.cpp');
    const occupant=stat(candidate);
    if(!hidden && occupant?.isFile() && !forPath(data,candidate)) {
      // The first host may have linked the full file but not yet committed
      // its mapping. Wait for its transaction before offering a legacy file.
      data=storage.lockedRead();
      const winner=findDraft(data,problem,hidden);
      if(winner)return open(winner.id,valid);
      check(data.folder?.path===root && available(data.folder),unavailable);
    }
    if(!hidden && occupant?.isFile() && occupant.nlink===1n && !forPath(data,candidate)) {
      const disk=secureFile(candidate);
      const name=header(disk.text);
      if(!name || (problem.source==='kattis' && name===problem.slug)) {
        const choice=await win.showWarningMessage('A draft already has this name.',{modal:true,
          detail:path.basename(candidate)+'\n'+problem.url+'\nResume this file or create a separate draft.'},
          'Resume file','Create separate draft');
        if(!choice)return;
        guard(valid);
        if(choice==='Resume file') {
          const doc=await ws.openTextDocument(v.Uri.file(candidate));
          guard(valid);
          const s=sourceFile(doc);
          check(unchanged(disk,s) && (!s.slug || s.slug===problem.slug));
          const row=storage.change(next=>{
            check(!forPath(next,candidate) && unchanged(sourceFile(doc),s));
            return record(next,candidate,problem,title);
          });
          return open(row.id,valid);
        }
        check(choice==='Create separate draft');
      }
    }
    const usePrior=!hidden && typeof prior==='string' && prior.length>0;
    const text=usePrior ? prior : starter(problem,title,hidden);
    check(!text.includes('\0') && Buffer.byteLength(text)<=64000 && Buffer.from(text).toString()===text,
      'The existing shared source cannot be saved as a UTF-8 C++ draft.');
    const declared=header(text);
    check(!declared || (problem.source==='kattis' && problem.slug===declared),crossed);
    let fresh=false;
    const row=storage.change((next,checkpoint)=>{
      guard(valid);
      const duplicate=findDraft(next,problem,hidden);
      if(duplicate)return duplicate;
      check(!hidden || next.preparing?.id===hidden,concealed);
      check(data.folder.disk===next.folder?.disk && available(next.folder),unavailable);
      for(let i=0;i<100;i++) {
        const suffix=i===0 ? '' : (hidden ? '' : ' - '+problem.slug)+(i>1 || hidden ? ' ('+i+')' : '');
        const name=stem+suffix+'.cpp',file=path.join(root,name);
        if(forPath(next,file) || stat(file))continue;
        try {
          publish(root,next.folder.disk,name,text,false,hidden ? (temp,disk)=>{
            const row={id:randomUUID(),path:file,disk,source:problem.source,slug:problem.slug,title:line(title),hidden,
              digest:createHash('sha256').update(text).digest('hex')};
            Object.assign(next.preparing,{row,temp,folder:next.folder.disk});
            checkpoint();
          }:undefined);
        }
        catch(e) {if(e.code==='EEXIST')continue;throw e;}
        check(secureFile(file).text===text,changed);
        fresh=true;
        if(hidden){
          const staged=next.preparing.row;
          check(secureFile(file).disk===staged.disk);
          next.files.push(staged);
          return staged;
        }
        return record(next,file,problem,title,hidden);
      }
      throw Error('Choose another folder. All available draft names are taken.');
    });
    return open(row.id,valid,fresh && !usePrior,hidden);
  }
  async function fromFile({valid,titles=[],validate,changeDoc}) {
    guard(valid);
    const root=storage.read().folder;
    const [choice]=changeDoc?[changeDoc.uri]:await win.showOpenDialog({canSelectFiles:true,canSelectFolders:false,canSelectMany:false,
      ...(available(root)?{defaultUri:v.Uri.file(root.path)}:{}),filters:{'C++':['cpp','cc','cxx','C']},
      title:'Choose a saved Kattis draft',openLabel:'Open problem'}) || [];
    if(!choice)return;
    guard(valid);
    const name=localPath(choice),data=storage.read(),old=forPath(data,name);
    // Pre-019 interrupted attempts may only have a hidden mapping. A real
    // owner or active timer must never be bypassed by this recovery path.
    if(!changeDoc && locked(data,old) && !data.preparing && !data.challenge){
      const decision=await win.showWarningMessage('Release this interrupted challenge draft?',{
        modal:true,detail:'No running challenge owns this file. Releasing reveals its problem and keeps your C++ file.'},
        'Release and reveal');
      if(decision!=='Release and reveal')return;
      guard(valid);
      storage.change(next=>{
        const row=forPath(next,name);
        check(!next.preparing && !next.challenge && row?.id===old.id && row.hidden===old.hidden &&
          locked(next,row) && unchanged(row,old),concealed);
        delete row.hidden;
      });
      delete old.hidden;
    }
    check(!locked(data,old),concealed);
    if(old?.source==='original'){
      // An old file is the learner's work. Open only the explicitly selected
      // C++ document and preserve its archive record and current buffer.
      check(!changeDoc,'This draft is archived. Use Save As to create a separate C++ file for a Kattis problem.');
      const before=secureFile(name);
      const yes=await win.showWarningMessage('Open the archived C++ file?',{modal:true,
        detail:path.basename(name)+' stays private. The original mapping is preserved. Use Save As for a different problem.'},
        'Open file only');
      if(yes!=='Open file only')return;
      guard(valid);
      const doc=await ws.openTextDocument(choice);
      guard(valid);
      const latest=storage.read(),entry=forPath(latest,name);
      check(entry?.id===old.id && entry.source==='original' && !locked(latest,entry)
        && unchanged(before,secureFile(name)) && !doc.isClosed && doc.languageId==='cpp' && doc.fileName===name);
      await win.showTextDocument(doc,{preview:false});
      return;
    }
    check(!old || old.source==='kattis','This file has an unknown association. Open it directly in VS Code.');
    const disk=secureFile(name),doc=await ws.openTextDocument(choice);
    guard(valid);
    let s=sourceFile(doc,true),version=doc.version;
    check(s.name===name && unchanged(disk,s));
    const declared=declarations(doc.getText());
    const alternatives=[...new Set(declared.map(x=>x.slug))];
    if(!changeDoc&&alternatives.length>1){
      const selected=await win.showQuickPick([...new Set([old?.slug,...alternatives].filter(Boolean))],
        {title:'Conflicting Kattis IDs · choose the problem to keep'});
      if(!selected)return;
      guard(valid);check(doc.version===version);
      s.slug=selected;
    }
    const conflict=old&&s.slug&&old.slug!==s.slug;
    let preferred;
    if(changeDoc)check(old && doc===changeDoc,'Reopen the mapped file first.');
    if(conflict&&!changeDoc&&alternatives.length<=1){
      const choice=await win.showWarningMessage('Which problem belongs to this file?',{modal:true,
        detail:path.basename(name)+'\nThe saved association and first line disagree. Live sharing is off.'},
        'Keep '+old.slug,'Use '+s.slug);
      if(!choice)return;
      preferred=choice==='Keep '+old.slug?old.slug:s.slug;
    }
    const stem=path.parse(name).name;
    const matches=new Set([...titles,...data.files.filter(row=>row.source==='kattis' && !locked(data,row))]
      .filter(row=>row.title && slugPattern.test(row.slug) && safeStem(row.title,row.slug)===stem)
      .map(row=>row.slug));
    let slug=preferred || old?.slug || s.slug || (matches.size===1 ? [...matches][0] : undefined);
    if(old && (old.disk!==s.disk || old.digest!==s.digest)) {
      check(!doc.isDirty,'Resolve the external edit before reopening this draft.');
      const answer=await win.showWarningMessage('The saved file was replaced.',{modal:true,
        detail:path.basename(name)+'\nReview the new file before associating it with '+slug+'.'},'Associate file');
      if(answer!=='Associate file')return;
    }
    if(!slug && matches.size===0 && slugPattern.test(stem)) {
      const answer=await win.showWarningMessage('Use the filename as the Kattis ID?',{modal:true,
        detail:prefixes.kattis+stem},'Use this ID','Enter ID');
      if(!answer)return;
      if(answer==='Use this ID')slug=stem;
    }
    if(!slug || changeDoc) {
      guard(valid);
      const answer=await win.showInputBox({title:changeDoc?'Change problem for this file · '+old.slug:'Choose the Kattis problem for this file',placeHolder:'Problem ID or public URL',
        validateInput:x=>inputPattern.test(x.trim()) ? undefined : 'Enter a public Kattis problem ID or URL.'});
      if(!answer)return;
      slug=inputPattern.exec(answer.trim())?.[1];
      check(slug,'Enter a public Kattis problem ID or URL.');
    }
    guard(valid);
    check(doc.version===version && unchanged(sourceFile(doc,true),s));
    const problem={source:'kattis',slug,url:prefixes.kattis+slug};
    problemOK(problem);
    // Resolve a tentative association against the reader without selecting it,
    // sharing its contents or writing to the profile on refusal or timeout.
    const replace=old && slug!==old.slug;
    const rewrite=declared.some(row=>row.slug!==slug);
    const saving=rewrite || (!!conflict && doc.isDirty);
    if(replace&&!saving){
      const yes=await win.showWarningMessage('Change problem for this file?',{modal:true,
        detail:path.basename(name)+'\n'+old.slug+' → '+slug+'\nKeep the file and its contents unchanged.'},'Keep file and change problem');
      if(yes!=='Keep file and change problem')return;
    }
    guard(valid);
    if(validate && (!old || replace || saving || !unchanged(old,s)))await validate(problem);
    guard(valid);
    check(doc.version===version && unchanged(sourceFile(doc,true),s));
    if(saving){
      const text=doc.getText();
      const label='// Kattis ID: '+slug;
      const yes=await win.showWarningMessage('Save this file for '+slug+'?',{modal:true,
        detail:path.basename(name)+'\n'+(rewrite?'Set the source ID lines to '+label+'. ':'')+
          'Save all current edits and associate privately. The shared checkpoint stays unchanged.'},'Save and associate');
      if(yes!=='Save and associate')return;
      guard(valid);
      const editor=await win.showTextDocument(doc,{preview:false});
      guard(valid);
      check(editor.document===doc && doc.version===version && unchanged(sourceFile(doc,true),s));
      if(rewrite){
        const parts=text.split(/(\r\n?|\n)/);
        check(await editor.edit(edit=>{
          for(const {line,raw} of declared){
            const updated=(raw.startsWith('\uFEFF')?'\uFEFF':'')+label;
            edit.replace(new v.Range(line,0,line,raw.length),updated);
            parts[2*line]=updated;
          }
        }));
        check(doc.getText()===parts.join(''));
      }
      guard(valid);
      const target=doc.getText();
      check(unchanged(sourceFile(doc,true),s) && await doc.save(),'Save failed. The previous association is retained.');
      guard(valid);
      check(!doc.isDirty && doc.getText()===target);
      s=sourceFile(doc);
      check(s.slug===slug);
      version=doc.version;
    }
    const row=!replace && old?.disk===s.disk && old.digest===s.digest ? old : storage.change(next=>{
      const current=forPath(next,name);
      check(current?.id===old?.id && (!old || unchanged(old,current) || saving && unchanged(s,current)) && !locked(next,current) && doc.version===version && unchanged(sourceFile(doc),s));
      if(replace){
        check(current.slug===old.slug && !doc.isDirty);
        // A new association is a new attempt. Never recycle prior check IDs.
        next.files.splice(next.files.indexOf(current),1);
        return record(next,name,problem,titles.find(row=>row.slug===slug)?.title);
      }
      if(current) {current.disk=s.disk;current.digest=s.digest;return current;}
      return record(next,name,problem,titles.find(row=>row.slug===slug)?.title);
    });
    return {...await open(row.id,valid),slug};
  }
  // Redact all native filesystem and VS Code errors, which can contain paths.
  const protect=fn=>async (...args)=>{
    try{return await fn(...args);}catch(e){throw e.code || /(?:^|\s)\//.test(e.message) ? Error(unavailable) : e;}
  };
  return {folder:protect(folder),destination,draft:protect(draft),associate:protect(associate),
    fromFile:protect(fromFile),candidate,match,open:protect(open)};
}
module.exports={header,createAttempts,profile,safeStem,starter,problemOK,secureFile,dir,identity};
