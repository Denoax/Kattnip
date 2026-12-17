'use strict';
// This command only reports local counts. It never saves, stops or restarts anything.
const fs=require('node:fs'),path=require('node:path');
function read(file){
  const st=fs.lstatSync(file);
  if(!st.isFile()||st.uid!==process.getuid()||st.size>4000000)throw Error();
  return JSON.parse(fs.readFileSync(file,'utf8'));
}
async function inventory(v,context,client,busy){
  const reasons=[];
  if(!v.workspace.isTrusted||v.env.remoteName||!client)throw Error('Connect in a trusted local window first.');
  const docs=v.workspace.textDocuments.filter(d=>!d.isClosed&&['file','untitled'].includes(d.uri.scheme));
  const dirty=docs.filter(d=>d.isDirty).length;
  if(dirty)reasons.push('Save open edits first.');
  if(busy)reasons.push('Wait for the current operation.');
  const dir=context.globalStorageUri.fsPath;
  const local=path.join(dir,'practice017.json'),journal=path.join(dir,'delivery-017');
  const before=fs.existsSync(local)?fs.readFileSync(local):null;
  const tasks=before?read(local):{files:[]};
  if(tasks.challenge||tasks.preparing)reasons.push('Preserve the active or paused challenge first.');
  let pending=0;
  const delivery=()=>fs.existsSync(journal)?fs.readdirSync(journal).sort().map(name=>[name,read(path.join(journal,name))]):[];
  const initial=delivery();
  for(const [name,row] of initial)if(name.endsWith('.pending')||!row.id)pending++;
  if(pending)reasons.push('Keep the delivery journal and reconcile unconfirmed submissions. Do not retry.');
  const index=await client.api('/api/update-inventory');
  if(!v.workspace.isTrusted||v.env.remoteName)throw Error('The trusted window changed. Keep the service running.');
  if(index?.schema!==1||!Array.isArray(index.urls)||!Array.isArray(index.cases))throw Error('This service cannot enumerate paused work. Keep it running.');
  if((before?!fs.readFileSync(local).equals(before):fs.existsSync(local))||
     JSON.stringify(initial)!==JSON.stringify(delivery())||v.workspace.textDocuments.some(d=>d.isDirty&&!d.isClosed))
    reasons.push('Work changed. Repeat this check after saving.');
  return {buffers:docs.length,dirty,files:tasks.files.length,urls:index.urls.length,cases:index.cases.length,pending,reasons};
}
async function show(v,context,client,busy){
  const x=await inventory(v,context,client,busy);
  if(!v.workspace.isTrusted||v.env.remoteName)return;
  const detail=[x.buffers+' local buffers, '+x.dirty+' unsaved, '+x.files+' file bindings.',
    x.urls+' shared or selected problems, '+x.cases+' case sets, '+x.pending+' uncertain deliveries.',
    ...x.reasons,'Check every other window and browser tab. Take two matching private snapshots and test a restore before stopping the service.'].join('\n');
  await v.window.showInformationMessage(x.reasons.length?'Keep the service running.':'This window is ready for backup.',{modal:true,detail});
}
module.exports={inventory,show};
