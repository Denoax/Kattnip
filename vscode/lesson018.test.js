'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {spawnSync}=require('node:child_process');
const {createLesson}=require('./lesson018');
for(const terminal of ['skipped','completed'])test('018 durable '+terminal+' survives interruption, another host and fresh processes',async t=>{
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'tutorial-'));
  t.after(()=>fs.rmSync(temp,{recursive:true,force:true}));
  const context={globalStorageUri:{scheme:'vscode-userdata',fsPath:path.join(temp,'local-practice.kattis-engine')}};
  const a=createLesson(context,()=>{});
  assert.throws(()=>a.save({step:5,terminal:'completed'}));
  a.save({step:1,terminal:null});
  a.pause(true);assert.equal(a.snapshot().paused,true);
  a.dispose();
  const b=createLesson(context,()=>{});
  const c=createLesson(context,()=>{});
  t.after(()=>{b.dispose();c.dispose()});
  assert.deepEqual(b.snapshot(),{step:1,terminal:null,paused:true});
  b.pause(false);assert.equal(b.snapshot().paused,false);
  if(terminal==='completed')for(let step=2;step<=5;step++)b.save({step,terminal:null});
  b.save({step:b.read().step,terminal});
  assert.equal(b.snapshot(),null);
  // A delayed step from an already open copy cannot reset eligibility.
  assert.equal(c.save({step:2,terminal:null}).terminal,terminal);
  for(let i=0;i<40&&c.snapshot();i++)await new Promise(resolve=>setTimeout(resolve,50));
  assert.equal(c.snapshot(),null);
  const fresh=spawnSync(process.execPath,['-e',
    'const {createLesson}=require(process.argv[1]);'+
    'const lesson=createLesson(JSON.parse(process.argv[2]),()=>{});'+
    'lesson.pause(true);lesson.pause(false);'+
    'console.log(JSON.stringify([lesson.read().terminal,lesson.snapshot()]));lesson.dispose()',
    require.resolve('./lesson018'),JSON.stringify(context)],{encoding:'utf8'});
  assert.equal(fresh.status,0);
  assert.deepEqual(JSON.parse(fresh.stdout),[terminal,null]);
  const other=createLesson({globalStorageUri:{scheme:'file',fsPath:path.join(temp,'other')}},()=>{});
  assert.equal(other.snapshot().step,0);other.dispose();
});
