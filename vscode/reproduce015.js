'use strict';
const {randomUUID}=require('node:crypto');
const {sha256}=require('./client');

// COCI 2009/10 round 2, FAKTOR, p2
// https://hsin.hr/coci/archive/2009_2010/contest2_tasks.pdf
// Exhaustively search the bounded domain instead of assuming the learner's
// formula (or a language model) supplies a correct answer.
function oracle(slug,input){
  if(slug!=='faktor'||!/^\s*\d+\s+\d+\s*$/.test(input))return;
  const [a,i]=input.trim().split(/\s+/).map(Number);
  if(!(1<=a&&a<=100&&1<=i&&i<=100))return;
  for(let n=0;n<=10000;n++)if(Math.ceil(n/a)>=i)
    return {expected:String(n),basis:'COCI Faktor · first n from 0 to 10,000 with ceil(n / '+a+') ≥ '+i};
}
function show(s){
  return String(s).replace(/[\p{Cc}\p{Cf}\p{Cs}]/gu,c=>c==='\n'?' ↵ ':' ').slice(0,240)||'(empty)';
}
function describe(slug,run,cases,code){
  if(run.status==='compile_error'){
    const line=Number(/(?:^|\n)main\.cpp:(\d+):\d+: (?:fatal )?error:/m.exec(run.diagnostic)?.[1]);
    const where=line>=1&&line<=code.split('\n').length?' at snapshot line '+line:'';
    return 'Local compile error'+where+'. Check the first compiler diagnostic in the checked snapshot.';
  }
  if(!run.checks.length)return 'Local check incomplete. No discrepancy verified.';
  const trials=[];
  for(const [index,c] of run.checks.entries()){
    if(c.input!==cases[index]?.input || c.expected!==cases[index].expected)throw Error();
    const rule=oracle(slug,c.input);
    if(!['passed','wrong_answer'].includes(c.outcome)){
      if(!['time_limit','runtime_error'].includes(c.outcome))throw Error();
      trials.push({c,rule});
      continue;
    }
    const target=rule?.expected??c.expected.trim().split(/\s+/).join(' ');
    if(c.observed.trim().split(/\s+/).join(' ')!==target)trials.push({c,rule});
  }
  if(!trials.length)return 'No local reproducer in '+run.checks.length+' personal check(s). Hidden inputs remain unknown. Try another boundary case.';
  // Minimize strictly over inputs that ran and reproduced the discrepancy.
  trials.sort((a,b)=>Number(!!b.rule)-Number(!!a.rule)||Buffer.byteLength(a.c.input)-Buffer.byteLength(b.c.input));
  const {c,rule}=trials[0];
  const what=c.outcome==='runtime_error'?'Runtime error':c.outcome==='time_limit'?'Time limit':'Output mismatch';
  return 'Local · '+what+' · '+(rule?'smallest verified input':'smallest personal example')+' by bytes in this run\n'+
    'Input · '+show(c.input)+'\nExpected · '+show(rule?.expected??c.expected)+'\n'+
    (rule?.basis??'Personal expectation · unverified')+'\nObserved · '+show(c.observed)+
    '\nTrace this input through the checked snapshot. The judge’s hidden input remains unknown.';
}
async function reproduce(win,client,problem,failure,valid,signal){
  const read=()=>client.api('/api/practice-cases',{problem},4500,signal);
  const {suite,cases}=await read();
  if(!valid())return;
  if(!suite||!cases?.length)return 'Add a personal example with expected output in Kattnip, then check this snapshot.';
  const revision={id:randomUUID(),code:failure.code,sha256:failure.digest};
  if(sha256(revision.code)!==revision.sha256)throw Error();
  const source=failure.provenance==='simulated'?'simulated':failure.receipt?'submitted':'imported';
  const action='Run '+source+' snapshot';
  const ok=await win.showWarningMessage('Check the '+source+' snapshot locally?',{modal:true,
    detail:problem.slug+' · SHA-256 '+revision.sha256+'\nRun this exact C++ against '+cases.length+
      ' personal check(s) in the local sandbox. No model, upload or editor changes.'},action);
  if(ok!==action||!valid()||(await read()).suite!==suite||!valid())return;
  const run=await client.api('/api/evaluate',{problem,revision,suite},35000,signal);
  if(!valid()||run.revisionId!==revision.id||run.sha256!==revision.sha256||run.suite!==suite||
    (await read()).suite!==suite||!valid())return;
  return (source==='simulated'?'Simulation · ':'')+describe(problem.slug,run,cases,revision.code);
}
module.exports={oracle,describe,reproduce};
