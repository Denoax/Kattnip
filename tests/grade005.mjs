import assert from 'node:assert/strict';
import {gradeEdit} from '../client/shared/model.js';
const fixture=bits=>({judge:"independent",problemRevision:"v1",suite:"exact-v1",status:"complete",requested:3,
  checks:[...bits].map((out,i)=>({id:String(i),input:String(i),expected:String(2*i),outcome:out==="1"?"passed":"wrong_answer"}))});
const before=fixture("100");
for(const [bits,label,delta] of [["111","Cleared",2],["101","Recovery",1],["001","Mixed",0],["000","Regression",-1],["100","Unchanged",0]]){
  const r=gradeEdit(before,fixture(bits));
  assert.equal(r.label,label);
  assert.equal(r.delta,delta);
}
for(const field of ['judge','suite','problemRevision','status','requested']){
  assert.equal(gradeEdit(before,{...fixture("111"),[field]:"different"}),null);
}
for(const field of ['id','expected','input']){
  const newCase=fixture("111");
  newCase.checks[0][field]="other";
  assert.equal(gradeEdit(before,newCase),null);
}
assert.equal(gradeEdit(null,before),null);
console.log("PASS 5 local classifications and 9 abstention checks");
const timeout=fixture("111");
timeout.checks[1].outcome="time_limit";
assert.equal(gradeEdit(before,timeout),null);
assert.equal(gradeEdit(before,{...fixture("111"),suite:undefined}),null);
console.log("PASS timeout and missing suite cannot receive a grade");
