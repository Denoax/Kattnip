'use strict';
// Synthetic values, no credentials, storage, account requests or live data.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {index,selectionData,parseSnapshot,createDashboard,difficulty,recommend}=require('./dashboard017');
const selected=[
  'Profile URL: https://open.kattis.com/users/alpha',
  'Timestamp: 2026-11-09 17:20:01-07:00',
  'Display name\tSample Alpha',
  'Institution\tSample University',
  'Region: Alberta',
  'Country: Canada',
  'Country code: can',
  'Total solved: 2',
  'Solved problems','hello','https://open.kattis.com/problems/modulo | Modulo',
  'Favourite\tTitle','coast\tCoast Length',
  'Date\tCount','2026-11-09\t0','2026-11-10\t2',
  'ID\tProblem\tVerdict\tTime',
  '1200\tfaktor\tWrong Answer\t2026-11-09T23:59:59Z',
  '1201\tfaktor\tAccepted\t2026-11-10T00:00:00Z',
  'Rank\tUser\tScore','1\tbeta\t95.21','2\talpha\t90.40','2\tgamma\t90.40'
].join('\n');
const now=Date.UTC(2026,10,11);
const parse=(s,opts={})=>parseSnapshot(selectionData(s,opts),'alpha',now);
function setup(t){
  const state={owner:{epoch:1,label:'alpha'},account:{verified:false}},opened=[];
  const v={env:{},workspace:{isTrusted:true},window:{showWarningMessage:async(...args)=>args.at(-1)}};
  const d=createDashboard({v,read:()=>state,notify(){},open:x=>opened.push(x)});
  t.after(()=>d.dispose());
  return {d,v,state,opened};
}
test('018 pasted profile and four kinds of tables normalize without inferring coverage',()=>{
  const p=parse(selected);
  assert.equal(p.at,'2026-11-10T00:20:01.000Z');
  assert.equal(p.handle,'alpha');assert.equal(p.countryCode,'CAN');assert.equal(p.score,'90.40');assert.equal(p.rank,2);
  assert.equal(p.ranklist[2].rank,2);assert.equal(p.coverage,'partial');assert.equal(p.total,2);
  assert.equal(p.rows.length,2);assert.equal(p.favourites[0].slug,'coast');assert.equal(p.submissions.length,2);
  assert.equal(p.submissions[0].slug,p.submissions[1].slug);assert.notEqual(p.submissions[0].at.slice(0,10),p.submissions[1].at.slice(0,10));
  assert.deepEqual(p.activity,[{date:'2026-11-09',count:0},{date:'2026-11-10',count:2}]);
});
test('018 one selection with explicit source time and handle retains unknowns and genuine zero',()=>{
  const opts={handle:'@alpha',at:'2026-11-09 14:00 UTC'};
  const p=parse('Date\tCount\n2026-11-09\t0',opts);
  assert.equal(p.rank,undefined);assert.equal(p.score,undefined);
  assert.equal(p.activity.length,1);assert.equal(p.activity[0].count,0);
  const q=parse('Solved\nhello',{...opts,hide:true});
  assert.equal(q.anonymous,true);assert.equal(q.rows[0].slug,'hello');
  for(const patch of [{handle:'beta'},{at:'2026-11-20 00:00 UTC'}])assert.throws(()=>parse(selected,patch));
});
test('018 selection rejects invalid dates, duplicates, wrong owner, secrets and markup without echoing data',()=>{
  for(const text of ['Handle: alpha','export\n'+selected,selected+'\nHandle: beta',selected+'\nRank: 1',
    selected+'\nToken: never-print-me',selected.replace('2026-11-09','2026-11-31'),
    selected.replace('2026-11-09','2026-11-14'),selected.replace('alpha','beta'),selected.replace('1201','1200'),
    selected.replace('hello','<img>'),selected.replace('2026-11-09\t0','2026-11-10\t0'),selected.replace('1201','hello'),
    selected.replace('90.40','80.00'),selected+'\nData: never-print-me',selected+'\nurl: https://example.test/'])
    assert.throws(()=>parse(text),e=>!e.message.includes('never-print-me'));
});
test('018 expired copy, replacement, consent revocation, late switch and stale owner generation',async t=>{
  const {d,v,state,opened}=setup(t);
  const apply=selection=>d.handle('dashboardImport',{selection,dashboardKey:d.snapshot().key});
  await apply(selected);
  assert.equal(d.snapshot().identity.verified,false);assert.ok(d.snapshot().profile.stale);
  assert.ok(!d.candidates().some(x=>['faktor','hello','modulo'].includes(x.slug)));
  await d.handle('dashboardLink',{target:'submissions'});await d.handle('dashboardLink',{target:'problems'});
  assert.deepEqual(opened,['https://open.kattis.com/submissions','https://open.kattis.com/problems']);
  await d.handle('dashboardShare');assert.equal(d.publicView(),null);
  state.paired=true;state.account={verified:true,username:'alpha'};await apply(selected);
  await d.handle('dashboardShare');assert.equal(d.publicView().score,'90.40');
  await apply(selected.replaceAll('90.40','80.00'));
  assert.equal(d.snapshot().profile.score,'80.00');assert.equal(d.publicView(),null);
  const stale=d.snapshot().key;
  await d.handle('dashboardShare');await d.handle('dashboardShare');assert.equal(d.publicView(),null);
  let resume;v.window.showWarningMessage=()=>new Promise(r=>{resume=r;});
  const late=apply(selected);
  state.owner={epoch:2,label:'beta'};state.account={verified:true,username:'beta'};
  resume('Use snapshot');await late;
  assert.equal(d.snapshot().profile,undefined);assert.equal(d.publicView(),null);
  assert.ok(d.candidates().some(x=>x.slug==='hello'));
  await d.handle('dashboardImport',{selection:selected,dashboardKey:stale});
  assert.equal(d.snapshot().identity.username,'beta');assert.ok(!JSON.stringify(d.snapshot()).replaceAll('attemptedalphabet','').replaceAll('alphabeticalaristocrats','').includes('alpha'));
  state.owner={epoch:3};state.account={};assert.equal(d.snapshot().identity,null);
});
test('018 imported legacy profile can never display a conflicting owner handle',t=>{
  const {d,state}=setup(t);state.account.profile={...parse(selected),handle:'different'};
  assert.equal(d.snapshot().profile,undefined);assert.equal(d.snapshot().identity,null);assert.equal(d.publicView(),null);
});
test('018 historical partition and boundaries, explicit provider labels and ambiguous ranges',()=>{
  const current=checked=>points=>difficulty({checked,points}).difficulty;
  const estimate=current('2026-12-13');
  assert.deepEqual([2,2.79,2.8,5.49,5.5,'2.0–2.7','5.5 - 7'].map(estimate),['Easy','Easy','Medium','Medium','Hard','Easy','Hard']);
  for(const x of [-1,0,undefined,NaN,Infinity,null,'2-3','8-6','',{},[1,2]])assert.equal(estimate(x),undefined);
  assert.equal(current('2026-12-12')(1),undefined);
  for(const official of ['Hard','Trivial','Easy','Medium']){
    const info=difficulty({official,points:4.5});assert.equal(info.estimate,false);
    assert.equal(info.difficulty,official==='Trivial'?'Easy':official);
  }
  assert.equal(difficulty({official:'Unknown',checked:'2026-12-13',points:2}).band,undefined);
  assert.equal(difficulty({official:'Medium',stale:true}).difficulty,undefined);
  const counts=items=>['Easy','Medium','Hard'].map(level=>items.filter(x=>x.difficulty===level).length);
  assert.deepEqual(counts(index.slice(0,37)),[18,9,10]);
  assert.deepEqual(counts(index),[32,25,56]);
  const catalog=[{slug:'a',official:'Hard',points:'1.2–2.2',topic:'Graphs'},{slug:'b',points:2.4,topic:'Graphs'}];
  assert.equal(recommend({filter:'Hard',catalog})[0].official,'Hard');
  assert.deepEqual(recommend({filter:'Easy',catalog}),[]);
});
test('018 filter operates on full catalogue before selection, obeys exclusions and host allowlist',t=>{
  const {d,state}=setup(t);
  const {suggestions,lists}=d.snapshot();
  for(const [level,rows] of Object.entries(lists)){
    assert.equal(rows.length,8);assert.ok(rows.every(x=>x.difficulty===level));
    assert.ok(rows.some(x=>!suggestions.some(y=>y.slug===x.slug)));
    assert.ok(rows.every(x=>d.allows(x.slug)));
  }
  assert.ok(lists.Easy.some(x=>x.band==='Trivial'));
  assert.deepEqual(lists,d.snapshot().lists);assert.equal(d.allows('forged'),false);
  state.unavailable=index.filter(x=>x.points>=5.5).map(x=>x.slug);
  assert.deepEqual(d.snapshot().lists.Hard,[]);
  const date='2026-12-14',solved=index.filter(x=>x.points<2.8).map(x=>x.slug);
  assert.deepEqual(recommend({date,filter:'Easy',solved}),[]);
  assert.notDeepEqual(recommend({date,filter:'Medium'}),recommend({date:'2026-12-15',filter:'Medium'}));
});

test('C04 two weeks of deterministic hard recommendations with and without imported history',()=>{
  const hard=index.filter(row=>row.difficulty==='Hard');
  assert.equal(index.length,new Set(index.map(x=>x.slug)).size);
  assert.ok(index.every(x=>x.estimate && x.checked==='2026-12-14' && x.url==='https://open.kattis.com/problems/'+x.slug));
  for(const count of [0,4]){
    const solved=hard.slice(0,count).map(x=>x.slug);
    const distinct=new Set(),topics=new Set();
    let previous=[],minTopics=8;
    for(let day=0;day<14;day++){
      const date=new Date(Date.UTC(2026,11,14+day)).toISOString().slice(0,10);
      const args={date,filter:'Hard',solved};
      const rows=recommend(args);
      assert.deepEqual(rows,recommend(args));
      assert.equal(rows.length,8);
      const names=rows.map(row=>row.slug);
      assert.equal(new Set(names).size,8);
      assert.ok(names.every(s=>!solved.includes(s) && !previous.includes(s)));
      previous=names;
      const today=new Set();
      for(const x of rows){
        distinct.add(x.slug);topics.add(x.topic);today.add(x.topic);
        assert.ok(x.reason.endsWith(x.topic));
      }
      minTopics=Math.min(minTopics,today.size);
    }
    assert.equal(distinct.size,hard.length-count);
    assert.ok(minTopics>=5);
    console.log('C04 14 days',JSON.stringify({catalog:index.length,hard:hard.length,solved:count,eligible:hard.length-count,
      unique:distinct.size,repeats:112-distinct.size,consecutiveRepeats:0,topics:topics.size,minTopics}));
  }
});
test('C05 one-click selected file follows explicit session scope across fresh windows, switches and unlink',async t=>{
  const h=setup(t),other=setup(t);
  const selection='Handle: alpha\nTimestamp: 2026-12-13T03:00:00Z\nSolved problems\nteque';
  const has=d=>d.candidates().some(x=>x.slug==='teque');
  assert.ok(has(h.d) && has(other.d));
  await h.d.handle('dashboardImport',{selection,dashboardKey:h.d.snapshot().key});
  assert.ok(h.d.snapshot().history && !has(h.d));
  assert.equal(h.d.publicView(),null);
  assert.ok(has(other.d) && !other.d.snapshot().history);
  other.v.window.showWarningMessage=async()=>undefined;
  await other.d.handle('dashboardImport',{selection});
  assert.ok(has(other.d));
  other.v.window.showWarningMessage=async()=> 'Use snapshot';
  await other.d.handle('dashboardImport',{selection});
  assert.ok(!has(other.d));
  other.state.owner={label:'beta',epoch:2};
  assert.ok(has(other.d) && !other.d.snapshot().history);
  await assert.rejects(other.d.handle('dashboardImport',{selection}),/account handle/);
  h.state.owner={epoch:3};h.state.account={};
  assert.ok(has(h.d) && !h.d.snapshot().history);
});
