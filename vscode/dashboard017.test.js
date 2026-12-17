'use strict';
// Offline. Synthetic accounts and intercepted links only.
const test=require('node:test');
const assert=require('node:assert/strict');
const {createDashboard,parseSnapshot,recommend,index,day}=require('./dashboard017');
const now=Date.parse('2026-12-13T00:00:00Z');
const example=(handle='alpha')=>({handle,name:'Synthetic '+handle,at:'2026-12-10T12:00:00Z',
  rank:'2',score:'0.00',email:'private@example.test',country:'Example',countryCode:'CAN',region:'Test',
  affiliation:'Example school',domain:'example.edu',coverage:'complete',total:'2',anonymous:false,
  solved:'hello | Hello World!\nhttps://open.kattis.com/problems/r2\tR2',favourites:'faktor',
  submissions:'123456 | modulo | Wrong Answer | 2026-12-09T05:00:00Z',
  ranklist:'1 | beta | 1.5\n2 | '+handle+' | 0.00\n2 | gamma | 0.00',activity:'2026-12-08 | 0\n2026-12-09 | 1'});
function setup(t){
  const state={account:{},owner:{epoch:0,label:'alpha'},problem:{slug:'grid'},seen:['coast'],unavailable:['different']};
  const prompts=[],opens=[];
  const v={workspace:{isTrusted:true},env:{},window:{showWarningMessage:async(...args)=>{prompts.push(args);return args.at(-1);}}};
  const d=createDashboard({v,read:()=>state,notify(){},open:async url=>{opens.push(url);}});
  t.after(()=>d.dispose());
  return {state,d,v,prompts,opens,load:(data=example())=>d.handle('dashboardImport',{data})};
}
test('017 typed import retains zero, precision, timestamps, explicit coverage and ties',()=>{
  const p=parseSnapshot(example(),'alpha',now);
  assert.equal(p.score,'0.00');assert.equal(p.activity[0].count,0);assert.equal(p.activity.length,2);
  assert.deepEqual(p.ranklist.map(r=>r.rank),[1,2,2]);assert.equal(p.rows[1].slug,'r2');
  assert.equal(p.submissions[0].id,'123456');assert.equal(p.favourites[0].title,'Faktor');
  const q=parseSnapshot({handle:'sample',at:example().at,anonymous:false,coverage:'partial'},null,now);
  assert.equal(q.rank,undefined);assert.equal(q.score,undefined);assert.equal(q.total,undefined);
});
test('017 rejects invalid ranges, raw markup, cross-owner, duplicates and arbitrary destinations',()=>{
  for(const patch of [{name:'<img onerror>',rank:'1'},{email:'@example.org'},{countryCode:'AA'},
    {activity:'2026-02-31|1'},{activity:'2026-12-11|2'},{activity:'2026-12-01|3\n2026-12-01|1'},
    {solved:'https://example.org/problems/r2\nhello'},{score:'0e0'},{score:'-2'},{total:'3'},{coverage:'full'},
    {rank:'0'},{domain:'example.edu/../'},{ranklist:'2|beta|2\n1|gamma|3'},{ranklist:'2|beta|1\n2|alpha|0'},
    {anonymous:true},{handle:'bravo'},{at:'2026-12-16T00:00:00Z'},{at:'2026-02-31T00:00:00Z'},
    {avatar:'https://example.org/p.png'},{avatar:'data:image/png;base64,AAAA'},{arbitrary:'x'},
    {submissions:'0|modulo|Accepted'},{submissions:'123|hello|unknown'},{submissions:'123|hello|Accepted|2026-12-11T00:00:00Z'}])
    assert.throws(()=>parseSnapshot({...example(),...patch},'alpha',now),/Invalid|snapshot/,JSON.stringify(patch));
});
test('017 unnamed credentials never imply identity, consent gates redacted display and clear',async t=>{
  const {d,load,state}=setup(t);
  assert.equal(d.snapshot().identity,null);await load();
  const p=d.snapshot();assert.equal(p.identity.verified,false);assert.equal(p.profile.stale,true);
  assert.equal(d.publicView(),null);await d.handle('dashboardShare');
  assert.equal(d.publicView(),null);
  state.paired=true;state.account={verified:true,username:'alpha'};
  await load();await d.handle('dashboardShare');
  assert.equal(d.publicView().username,'alpha');
  for(const key of ['email','activity','submissions','rows','ranklist','region'])assert.ok(!(key in d.publicView()));
  await d.handle('dashboardShare');assert.equal(d.publicView(),null);
  await d.handle('dashboardClear');assert.equal(d.snapshot().profile,undefined);
  await load({handle:'alpha',at:example().at,anonymous:true,coverage:'partial'});
  assert.equal(d.snapshot().identity,null);assert.equal(d.snapshot().privateProfile,true);
  await d.handle('dashboardShare');assert.equal(d.publicView(),null);
});
test('017 switch and wrong owner during asynchronous confirmation invalidate all display surfaces',async t=>{
  const {state,d,load,v}=setup(t);
  await load();await d.handle('dashboardShare');
  await assert.rejects(load(example('wrong')));assert.equal(d.publicView(),null);
  assert.equal(d.snapshot().profile.handle,'alpha');
  await load();await d.handle('dashboardShare');
  let resume;v.window.showWarningMessage=()=>new Promise(ok=>{resume=ok;});
  const stale=load();
  state.owner={epoch:1,label:'other'};state.account={verified:true,username:'other'};
  assert.equal(d.publicView(),null);assert.equal(d.snapshot().profile,undefined);
  resume('Use snapshot');await stale;
  assert.ok(!JSON.stringify(d.snapshot()).replaceAll('attemptedalphabet','').replaceAll('alphabeticalaristocrats','').includes('alpha'));
  assert.equal(d.snapshot().identity.username,'other');
  state.owner={epoch:2};state.account={};
  assert.equal(d.snapshot().identity,null);
});
test('017 live generation guard prevents a stale confirmation from granting profile access',async t=>{
  const {state,d,load,v}=setup(t);state.paired=true;state.account={verified:true,username:'alpha'};await load();
  let resume;v.window.showWarningMessage=()=>new Promise(ok=>{resume=ok;});
  const pending=d.handle('dashboardShare');
  state.owner.epoch++;resume('Show profile');await pending;
  assert.equal(d.publicView(),null);assert.equal(d.snapshot().profile,undefined);
});
test('017 only validated official receipt, country, affiliation, profile and rank destinations leave Code',async t=>{
  const {d,load,opens}=setup(t);await load();
  const link=(target,id)=>d.handle('dashboardLink',{target,id});
  await link('user','unknown');await link('receipt','999');await link('toString');assert.deepEqual(opens,[]);
  await link('user','beta');await link('receipt','123456');await link('country');await link('affiliation');
  await link('profile');await link('ranklist');await link('settings');
  assert.deepEqual(opens,['/users/beta','/submissions/123456','/countries/CAN','/affiliations/example.edu',
    '/users/alpha','/ranklist','/'].map(p=>'https://open.kattis.com'+p));
  assert.ok(d.allows('hello')&&d.allows('faktor')&&d.allows('modulo'));assert.equal(d.allows('forged'),false);
});
test('017 cold start, daily stability and rotation, account separation and local date',()=>{
  assert.equal(new Set(index.map(x=>x.slug)).size,index.length);
  assert.equal(day(new Date(2026,0,1,23,59)),'2026-01-01');
  const cold=recommend({date:'2026-12-01'});
  assert.equal(cold.length,8);assert.deepEqual(cold,recommend({date:'2026-12-01'}));
  assert.notDeepEqual(cold,recommend({date:'2026-12-01',key:'bob'}));
  assert.ok(!cold.some(x=>recommend({date:'2026-12-02'}).some(y=>y.slug===x.slug)));
  for(const band of ['Trivial','Easy','Medium','Hard'])assert.equal(cold.filter(x=>x.band===band).length,2);
});
test('017 targeted practice, exhausted bands, active attempts and recently seen exclusions',()=>{
  const solved=index.filter(x=>x.band==='Hard').map(x=>x.slug);
  const picks=recommend({date:'2026-12-09',active:'grid',seen:['coast'],unavailable:['different'],solved,weak:['faktor','r2']});
  assert.equal(picks.length,6);assert.equal(picks[0].topic,'Arithmetic');assert.match(picks[0].reason,/Review/);
  assert.ok(picks.every(x=>!['grid','coast','different',...solved].includes(x.slug)));
});
test('017 sample passes do not imply official solves, unseen challenge pool and labels stay distinct',async t=>{
  const {state,d,load}=setup(t);
  await load();
  assert.ok(d.titles().some(x=>x.title==='Faktor'));
  const excluded=['grid','hello','r2','coast','different','modulo'];
  assert.ok(d.candidates().every(x=>!excluded.includes(x.slug)));
  state.problem={slug:'coke'};state.summary={evidence:{source:'fixture',passed:[true]}};
  d.snapshot();state.problem=null;state.summary=null;
  assert.ok(!d.candidates().some(x=>x.slug==='coke'));
  state.unavailable=index.filter(x=>x.slug!=='coke').map(x=>x.slug);
  assert.deepEqual(d.snapshot().suggestions.map(x=>x.slug),['coke']);
});
test('017 anonymous history hides identity and still excludes known solves from suggestions and timed challenges',async t=>{
  const {d,load,state}=setup(t);
  state.unavailable=index.filter(x=>x.slug!=='hello').map(x=>x.slug);
  await load({handle:'alpha',at:example().at,anonymous:true,coverage:'partial',solved:'hello'});
  assert.equal(d.snapshot().profile,undefined);
  assert.equal(d.snapshot().identity,null);
  assert.equal(d.publicView(),null);
  assert.deepEqual(d.candidates(),[]);
  assert.deepEqual(d.snapshot().suggestions,[]);
});
test('017 clearing a newer manual profile cannot resurrect an older typed snapshot',async t=>{
  const {state,d,load}=setup(t);
  state.account.profile=parseSnapshot(example(),'alpha',now);
  assert.equal(d.snapshot().profile.name,'Synthetic alpha');
  await load({...example(),name:'New profile'});
  assert.equal(d.snapshot().profile.name,'New profile');
  await d.handle('dashboardClear');
  assert.equal(d.snapshot().profile,undefined);
});

test('020 C5 stable topic review retains daily coverage and C7 always includes last unseen item',()=>{
  const solved='hello digitswap oddities autori faktor everywhere r2 statistics modulo acm'.split(' ');
  for(const key of ['synthetic','local'])for(const weak of [[],['grid'],['grid','coast']])for(const filter of [undefined,'Hard']){
    let previous=[],review=0;const coverage=new Set();
    for(let i=0;i<14;i++){
      const date=new Date(Date.UTC(2026,11,14+i)).toISOString().slice(0,10);
      const rows=recommend({key,date,weak,solved,filter,seen:[...solved,...weak]}).filter(x=>x.band==='Hard');
      assert.ok(rows.every(x=>!previous.includes(x.slug)));previous=rows.map(x=>x.slug);
      for(const x of rows){coverage.add(x.slug);if(x.reason.startsWith('Review'))review++;}
    }
    assert.ok(coverage.size>=(filter?56:24));if(!filter&&weak.length===2)assert.ok(review>0);
  }
  const easy=index.filter(x=>x.difficulty==='Easy');
  for(const row of easy)assert.ok(recommend({filter:'Easy',date:'2026-12-14',seen:easy.filter(z=>z!==row).map(x=>x.slug)}).some(x=>x.slug===row.slug));
});
test('020 C6 one imported receipt and the same verified event count once',async t=>{
  const {state,d,load}=setup(t);
  state.account={verified:true,username:'alpha',history:[{id:'770000',slug:'grid',status:'Wrong Answer'}]};
  const reasons=()=>d.snapshot().suggestions.map(row=>row.reason);
  await load({...example(),submissions:'770000 | grid | Wrong Answer'});
  const duplicate=reasons();assert.ok(!duplicate.some(x=>x.startsWith('Review')));
  state.account.history=[];assert.deepEqual(reasons(),duplicate);
  state.account.history=[{id:'770001',slug:'grid',status:'Wrong Answer'}];
  assert.ok(reasons().some(x=>x.startsWith('Review')));
}); 
test('020 temporary expiry hides rows, refresh preserves history, unpair or new owner revokes display',async t=>{
  const {state,d,load}=setup(t);
  const account={verified:true,username:'alpha',at:1};
  Object.assign(state,{account,paired:true,scope:1});
  await load();await d.handle('dashboardShare');
  assert.equal(d.publicView().username,'alpha');
  account.at++;state.scope++;
  assert.equal(d.snapshot().profile.rows.length,2);assert.equal(d.publicView().username,'alpha');
  state.paired=false;assert.equal(d.publicView(),null);
  state.paired=true;assert.equal(d.publicView(),null);
  await d.handle('dashboardShare');assert.ok(d.publicView());
  d.unshare();assert.equal(d.publicView(),null);
  await d.handle('dashboardShare');
  const owner=state.owner;
  state.account={state:'stale'};state.owner={epoch:owner.epoch};
  assert.equal(d.snapshot().profile,undefined);assert.equal(d.publicView(),null);
  Object.assign(state,{account,owner});
  assert.equal(d.snapshot().profile.rows.length,2);assert.equal(d.publicView(),null);
  state.owner={epoch:1,label:'beta'};state.account={verified:true,username:'beta'};
  assert.equal(d.snapshot().profile,undefined);
});
test('020 field updates preserve rows and accept unambiguous grouping until reviewed replacement',async t=>{
  const {d,load,v,prompts}=setup(t);await load();
  const patch={handle:'alpha',at:example().at,coverage:'partial',anonymous:false,score:'25.00'};
  for(const rank of ['0,123','20,2','12,34,123','1.042','1,00,000'])
    await assert.rejects(load({...patch,rank}),/1042 or 1,042/);
  assert.equal(d.snapshot().profile.score,'0.00');
  const normal=v.window.showWarningMessage;
  v.window.showWarningMessage=async()=>undefined;
  await d.handle('dashboardImport',{data:patch,replace:true});
  assert.equal(d.snapshot().profile.rows.length,2);
  v.window.showWarningMessage=normal;
  await load(patch);
  assert.equal(d.snapshot().profile.score,'25.00');assert.equal(d.snapshot().profile.rows.length,2);
  await d.handle('dashboardImport',{replace:true,data:{...patch,rank:'1,042',total:'1,234'}});
  assert.match(prompts.at(-1)[1].detail,/2 rows/);
  const profile=d.snapshot().profile;
  assert.equal(profile.rank,1042);assert.equal(profile.total,1234);assert.equal(profile.rows.length,0);
});
test('020 imported profile and user verdict share owner-scoped history without double counting',async t=>{
  const {state,d,load}=setup(t);
  state.account={verified:true,username:'alpha',history:[]};
  const base={handle:'alpha',at:example().at,coverage:'partial',anonymous:false};
  const solved=index.filter(r=>r.slug!=='hello').map(r=>r.slug).join('\n');
  const submissions='321|hello|Accepted';
  await assert.rejects(load({...base,coverage:'complete',total:'0',submissions}),/complete solved/);
  await load({...base,solved});
  assert.ok(d.candidates().some(r=>r.slug==='hello'));
  state.account.history.push({slug:'hello',id:'321',status:'User import · Accepted',provenance:'user'});
  const check=()=>{
    const s=d.snapshot();
    assert.equal(s.profile.total,index.length);assert.equal(s.receipts.length,1);
    assert.ok(!s.suggestions.length&&!d.candidates().length);
  };
  check();await load({...base,submissions});check();
  state.account.history=[];check();
});
test('020 A1 an outstanding approval cannot bridge expiry and re-verification',async t=>{
  const {d,v,state,load}=setup(t),owner=state.owner;
  const account={verified:true,username:'alpha',history:[]};
  Object.assign(state,{account,paired:true});
  await load();
  const answer=v.window.showWarningMessage;
  let done;
  v.window.showWarningMessage=()=>new Promise(resolve=>{done=resolve;});
  const pending=d.handle('dashboardShare');
  state.account={state:'stale'};state.owner={epoch:owner.epoch};
  assert.equal(d.publicView(),null);
  Object.assign(state,{account,owner});
  done('Show profile');await pending;
  assert.equal(d.publicView(),null);
  v.window.showWarningMessage=answer;
  await d.handle('dashboardShare');assert.equal(d.publicView().username,'alpha');
});
test('020 A5 a receipt ID can establish only one problem, including a late local record',async t=>{
  const {d,v,state,load}=setup(t);
  state.account={verified:true,username:'alpha',history:[]};
  const profile={handle:'alpha',at:example().at,coverage:'partial',anonymous:false,submissions:'321|hello|Accepted'};
  await load(profile);
  const receipt={id:'321',slug:'r2',provenance:'official',status:'Accepted'};
  state.account.history=[receipt];
  const s=d.snapshot();
  assert.deepEqual(s.profile.rows.map(r=>r.slug),['r2']);
  assert.equal(s.profile.total,1);assert.equal(s.receipts.length,1);
  await assert.rejects(load(profile),/problem conflicts/);
  state.account.history=[];
  let done;
  v.window.showWarningMessage=()=>new Promise(resolve=>{done=resolve;});
  const pending=load({...profile,score:'122'});
  state.account.history=[receipt];
  done('Use snapshot');await assert.rejects(pending,/problem conflicts/);
  assert.equal(d.snapshot().profile.score,undefined);
});
test('020 A5 older saved receipt retains a matching personal verdict without conferring authority',async t=>{
  const {receiptStore}=require('./receipts015');
  const {d,state,load}=setup(t);
  const entries=[{slug:'hello',id:'321',at:now,sha256:'b'.repeat(64)}];
  const legacy=JSON.stringify({host:'https://open.kattis.com',user:'owner-alpha',entries});
  const store=receiptStore({get:async key=>key==='kattnip.015.receipts'?legacy:undefined});
  assert.deepEqual(await store.load('owner-beta'),[]);
  const history=await store.load('owner-alpha');
  state.account={verified:true,username:'alpha',history};
  assert.equal(d.snapshot().receipts[0].status,'Saved receipt');
  await load({handle:'alpha',at:example().at,coverage:'partial',anonymous:false,submissions:'321|hello|Accepted'});
  assert.equal(d.snapshot().profile.total,1);
  assert.equal(d.snapshot().receipts[0].origin,'Imported row · local receipt');
  assert.equal(history[0].status,'Saved receipt');assert.equal(history[0].final,false);
});
