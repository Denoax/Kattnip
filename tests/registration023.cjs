'use strict'
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path')
const root=path.resolve(__dirname,'..')
const script=fs.readFileSync(path.join(root,'Brave-023/worker.js'),'utf8')
const start=script.slice(script.indexOf('async function start'),script.indexOf('chrome.runtime.onInstalled'))
async function test(){
 for(const outcome of ['absent','blocked','available']){
  let title,badge,started=false,scheduled=false
  const chrome={action:{setTitle:o=>title=o.title,setBadgeText:o=>badge=o.text},alarms:{create:()=>scheduled=true}}
  if(outcome!=='absent')chrome.sidePanel={setPanelBehavior:async()=>{if(outcome==='blocked')throw Error('Disabled')},setOptions:async()=>{}}
  await vm.runInNewContext(start+'\nstart()',{chrome,setup:()=>started=true})
  assert.equal(started,outcome==='available');assert.equal(scheduled,started)
  assert.equal(badge,started?'':'!');assert.match(title,started?/Open Kattnip/:/side panel/)
  console.log('PASS side panel',outcome,'controlled API')
 }
 const {hostVersions}=require('../vscode/pairing.js')
 const v='0.23.0',u='0.22.0'
 for(const [a,b,c,status] of [[v,v,v,'same'],[u,v,v,'different'],[v,u,u,'different'],[v,v,u,'different'],[v,null,v,'incomplete']]){
  let out=hostVersions(a,'',{state:b?'paired':'paused',browserVersion:b,serviceVersion:c})
  assert.equal(out.alignment,status);console.log('PASS version model',a,b,c,status)
 }
}
test().catch(e=>{console.error(e);process.exitCode=1})
