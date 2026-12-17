'use strict';
// One lesson per local profile. Independent step files make an old writer
// unable to overwrite a terminal decision even after another window closes.
const fs=require('node:fs'),path=require('node:path');
const terminal=new Set(['completed','skipped']);
function createLesson(context,changed){
  const storage=context.globalStorageUri;
  const enabled=!!storage?.fsPath&&(storage.scheme==='file'||storage.scheme==='vscode-userdata'&&
    !storage.authority&&!storage.query&&!storage.fragment&&path.basename(storage.fsPath)==='local-practice.kattis-engine');
  const root=enabled&&path.join(storage.fsPath,'hello-world');
  const exists=file=>fs.existsSync(path.join(root,file));
  let paused=!!enabled&&exists('paused'), last;
  function read(){
    try{return stored()}catch{return {damaged:true,step:0,terminal:null}}
  }
  function stored(){
    if(!enabled)return null;
    if(exists('terminal')){
      const file=path.join(root,'terminal'),st=fs.lstatSync(file);
      if(!st.isFile()||st.size>24||st.nlink!==1)throw Error('Check tutorial storage.');
      const result=fs.readFileSync(file,'utf8');
      if(!terminal.has(result))throw Error('Check tutorial storage.');
      return {step:5,terminal:result==='completed'?'completed':'skipped'};
    }
    for(let i=5;i>0;i--)if(exists('step-'+i))return {step:i,terminal:null};
    return {step:0,terminal:null};
  }
  function save(state){
    const before=read();
    if(!before||before.terminal)return before;
    if(before.damaged)throw Error('Check tutorial storage. Existing progress was kept.');
    const step=state?.step;
    if(!Number.isInteger(step)||step<0||step>5||step>before.step+1||
       state.terminal==='completed'&&before.step!==5||
       state.terminal!==null&&!terminal.has(state.terminal))throw Error('Invalid tutorial step.');
    try{
      fs.mkdirSync(root,{recursive:true,mode:0o700});
      fs.writeFileSync(path.join(root,state.terminal?'terminal':'step-'+step),state.terminal||'',{flag:'wx',mode:0o600});
    }catch(error){if(error.code!=='EEXIST')throw Error('Unable to save the tutorial. Check local profile permissions.')}
    sync();return read();
  }
  function sync(){
    const state=read();
    const next=enabled&&exists('paused');
    if(next!==paused||JSON.stringify(state)!==JSON.stringify(last)){paused=next;last=state;changed()}
  }
  last=read();
  const timer=enabled&&setInterval(sync,850);
  if(timer)timer.unref?.();
  return {read,save,snapshot:()=>last&&!last.terminal?{...last,paused:paused||!!last.damaged}:null,
    pause(value){
      if(!enabled||last?.terminal)return;
      if(last?.damaged){if(value)return;throw Error('Check tutorial storage. Existing progress was kept.')}
      try{
        fs.mkdirSync(root,{recursive:true,mode:0o700});
        const marker=path.join(root,'paused');
        if(value&&!exists('paused'))fs.writeFileSync(marker,'',{flag:'wx',mode:0o600});
        if(!value&&exists('paused'))fs.unlinkSync(marker);
        sync();
      }catch{throw Error('Unable to save the tutorial. Check local profile permissions.')}
    },dispose(){if(timer)clearInterval(timer)}};
}
module.exports={createLesson};
