const {test}=require('node:test');
const assert=require('node:assert/strict');
const {invitations}=require('./pairing');

for (const changed of [false,true]) test('pairing guard delivers one-shot commands only to the same owner, changed='+changed,async t=>{
  let sent=0;
  const seen=[];
  const pair=invitations({context:{},update(){},desktop(){return {}},
    request:async (_,body)=>{
      if(body.action!=='state')return {};
      sent++;
      const ownerKey=changed&&sent===2?'second':'first';
      return {state:'paired',protocol:18,ownerKey,...(sent===2?{account:true,picker:true,request:{id:'open'}}:{})};
    },
    showAccount(){seen.push('account')},
    onRequest(job){if(job)seen.push(job.id)},
    onModel(open){if(open)seen.push('picker')}
  });
  t.after(()=>pair.reset());
  await pair.invoke('state',{});
  assert.equal(await pair.live(),!changed);
  if(!changed)await pair.invoke('state');
  assert.deepEqual(seen,changed?[]:['open','picker','account']);
});
