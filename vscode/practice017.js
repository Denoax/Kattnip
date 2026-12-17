'use strict';
const {randomInt,randomUUID}=require('node:crypto');
const {sha256}=require('./client');
const {basename}=require('node:path');
const reader=require('./reader016');
const {createAttempts}=require('./attempt017');
const {createChallenges}=require('./challenge017');
const {createDashboard}=require('./dashboard017');
const {openExternal}=require('./external016');
const publicProblem=slug=>({source:'kattis',slug,url:'https://open.kattis.com/problems/'+slug,version:null});
const later='The file or selected problem changed. Try again.';
const display=ms=>[Math.floor(ms/3600000),Math.floor(ms/60000)%60,Math.floor(ms/1000)%60].map(t=>String(t).padStart(2,'0')).join(':');
function privateReader(client){
  return {api(path,...args){
    if(!['/api/practice-reader','/api/practice-samples'].includes(path))throw Error('Unavailable during a challenge.');
    return client.api(path.replace('practice-','private-'),...args);
  }};
}
function conceal(content){
  const {metadata,blocks,samples,reason}=content;
  const identity=x=>String(x||'').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
  const tokens=[identity(content.title),identity(content.slug)].filter(Boolean);
  // Some statement generators put a standalone title in bold or in a
  // single-cell table. After ingestion that is a paragraph or a pre block.
  for(const block of blocks){
    const lines=block.text.includes('\n')?[block.text,...block.text.split('\n')]:[block.text];
    for(const line of lines){
      const value=identity(line);
      if(tokens.some(label=>block.kind==='heading'?value.includes(label):
        value.endsWith(label)&&/^(?:(?:problem|task|kattis)(?:[a-z0-9]{1,3})?)?$/.test(value.slice(0,-label.length))))return;
    }
  }
  if(blocks.some(b=>b.kind==='diagram'||b.kind==='heading'&&b.text.trim().toLowerCase()===content.title.toLowerCase()))return;
  const text=JSON.stringify([blocks,samples]);
  if(/open\.kattis\.com\/problems\/|(?:Kattis|Problem)\s+ID\s*[:—–-]/i.test(text))return;
  return {title:'Timed challenge',metadata:metadata.filter(m=>/^(?:cpu time|time|memory) limit$/i.test(m.label)&&/^\d+(?:\.\d+)?\s*(?:seconds?|s|ms|MiB|GiB|MB|GB)$/i.test(m.value)),
    blocks:blocks.map(({kind,text})=>({kind,text})),samples,reason};
}
function createPractice({v,context,read,select,notify,end,fail,runPersonal}){
  const attempts=createAttempts({v,context}),clock=createChallenges({v,context}),win=v.window;
  let hidden,loading,serial=0,disposed=false,clockTimer,checking,run,loadBusy=false;
  // Challenge-specific exclusions must never deplete the ordinary chooser.
  const unsupported=new Set();
  let retryAfter=0;
  function activeClock(){try{return context.globalStorageUri&&clock.active()}catch{return undefined}}
  const dashboard=createDashboard({v,context,read:()=>{
    const {state,account,owner,scope,paired}=read();
    let seen=[];
    try{seen=clock.seen()}catch{}
    return {account,owner,scope,paired,problem:state?.problem,seen,summary:!hidden&&measured()};
  },open:url=>openExternal(v,url),notify});
  function matched(doc=win.activeTextEditor?.document){
    const problem=hidden?.challenge.problem||read().state?.problem;
    if(!doc||doc.isClosed||!problem)return;
    const mapped=attempts.match(doc,problem,hidden?.challenge.id);
    return hidden&&mapped?.id!==hidden.challenge.attemptId?undefined:mapped;
  }
  function gate(){
    const {client,state,busy,scope}=read();
    if(!client||busy||hidden||loadBusy)throw Error('Wait for the current attempt, sharing or connection to finish.');
    const ticket=++serial;
    return ()=>{const next=read();return !disposed&&ticket===serial&&client===next.client&&state===next.state&&!next.busy&&scope===next.scope};
  }
  async function draft(){
    const valid=gate(),{state,bound,pending}=read();
    if(bound||!state?.problem)throw Error('Select a problem and stop sharing first.');
    await pending;
    if(!valid())throw Error(later);
    const {title}=read();
    if(!title)throw Error('The statement has not loaded. Reselect the problem to retry.');
    const result=await attempts.draft({valid,problem:state.problem,title,prior:state.revision?.code});
    notify();return result;
  }
  async function fromFile(change=false){
    const valid=gate();
    const changeDoc=change?win.activeTextEditor?.document:undefined;
    if(change&&!changeDoc)throw Error('Open the saved C++ file first.');
    if(read().bound){
      const old=read().bound;
      const yes=await win.showWarningMessage('Stop sharing before opening a private file?',{modal:true,
        detail:basename(old.fileName)+' will stay open. The next file stays private unless you share it.'},'Stop sharing and continue');
      if(yes!=='Stop sharing and continue')return;
      if(!valid()||read().bound!==old)throw Error(later);
      end();
    }
    const current=()=>valid()&&!read().bound&&(!changeDoc||changeDoc===win.activeTextEditor?.document);
    const row=await attempts.fromFile({valid:current,titles:dashboard.titles(),changeDoc,async validate(problem){
      const selection=randomInt(1,2**46);
      await reader.read(privateReader(read().client),{problem:{...problem,version:null},selection,generation:selection});
    }});
    if(!row)return;
    if(!current()||win.activeTextEditor?.document!==row.doc)throw Error(later);
    await select(row.slug,row.doc);
    notify();
  }
  let offer;
  function candidate(doc,base){
    const id=!hidden&&doc&&base&&attempts.candidate(doc,base.problem);
    if(!id){offer=undefined;return {}}
    if(!offer||offer.doc!==doc||offer.base!==base||offer.id!==id)
      offer={doc,base,id,key:randomUUID()};
    return {candidateFile:basename(doc.fileName),candidateKey:offer.key};
  }
  async function associate(doc,base,isCurrent,invitation){
    const offered=invitation&&offer?.key===invitation&&offer.doc===doc&&offer.base===base?offer.id:undefined;
    if(invitation&&!offered)throw Error('File changed. Review the active file again.');
    if(!context.globalStorageUri||doc.uri.scheme!=='file')return true;
    const valid=()=>isCurrent()&&read().state===base&&win.activeTextEditor?.document===doc&&!hidden;
    if(base.problem?.source==='kattis'){
      await read().pending;
      const page=read().content;
      if(!page?.hash||page.selection!==base.selection||page.slug!==base.problem.slug)
        throw Error('Load the public statement before linking this file.');
    }
    if(!valid())throw Error(later);
    return !!await attempts.associate({doc,problem:base.problem,title:read().title,valid,offered});
  }
  function abort(){loading?.abort();checking?.abort();run=loading=checking=undefined;}
  function clear(){abort();hidden=undefined;serial++;end();}
  async function finish(reason){
    if(!hidden)return;
    const previous=hidden;
    if(reason!=='expired'){
      const ok=await win.showWarningMessage('End and reveal this challenge?',{modal:true,
        detail:'Your draft stays open. Its identity will be shown. No solution is sent.'},'Reveal');
      if(ok!=='Reveal'||previous!==hidden)return;
    }
    const c=clock.finish(previous.challenge.id,reason);
    clear();notify();
    if(!c)return;
    const choice=await win.showInformationMessage((c.expired?'Time is up':'Challenge ended')+' · '+c.title+' ('+c.slug+')',
      'Open problem','Rename draft');
    if(choice==='Rename draft')await clock.rename(c.id);
    if(choice==='Open problem')await select(c.slug);
  }
  function tick(){
    if(disposed||!read().client||!context.globalStorageUri)return;
    if(loadBusy&&!hidden)return;
    const c=activeClock();
    if(!c){
      if(hidden){clear();notify()}
      return;
    }
    if(!hidden||hidden.challenge.id!==c.id){
      clear();
      hidden={challenge:c};
      notify();
      if(!disposed&&!c.expired&&!c.unstarted)void load(undefined,c).catch(fail);
    }
    if(!hidden)return;
    hidden.challenge=c;
    // Expiry stops measurement. Keep the public identity concealed until Reveal.
    if(c.expired){checking?.abort();checking=run=undefined}
    notify();
  }
  async function load(minutes,resume){
    if(loadBusy)return;
    let valid;
    if(!resume){
      if(!minutes){
        const row=await win.showQuickPick([{label:'30 min',minutes:30},{label:'1 hour',minutes:60},{label:'2 hours',minutes:120}],{title:'Timed challenge'});
        if(!row)return;
        minutes=row.minutes;
      }
      if(![30,60,120].includes(minutes))return;
      valid=gate();
      if(read().bound||activeClock())throw Error('Finish the current challenge or stop sharing first.');
    }else{
      const {client,scope}=read(),ticket=serial;
      valid=()=>{
        const current=activeClock();
        return !disposed&&ticket===serial&&client===read().client&&scope===read().scope&&
          current?.id===resume.id&&!current.expired;
      };
    }
    loadBusy=true;
    const {client,state}=read();
    const ctl=loading=new AbortController();
    notify();
    try{
      const ready=async()=>{
        if(client.refreshRunner)await client.refreshRunner();
        if(client.runnerReady===false)throw Error('Local checker unavailable. Retry when ready. No new timer started.');
      };
      if(!resume||resume.unstarted)await ready();
      if(!valid()||ctl.signal.aborted)return;
      if(Date.now()<retryAfter)throw Error('The statement service is temporarily unavailable. Retry in a moment.');
      const candidates=resume?[resume.problem]:dashboard.candidates().filter(x=>!unsupported.has(x.slug));
      if(!candidates.length&&!resume){
        if(dashboard.snapshot().exhausted)throw Error('All problems in the local catalog are solved. Choose a public Kattis problem by ID.');
        if(!dashboard.candidates().length)throw Error('No unseen challenges in the local catalog. Choose a public problem by ID.');
        unsupported.clear();
        throw Error('No checkable challenge left in this batch. Retry after the statement changes.');
      }
      for(let count=0;candidates.length&&count<5;count++){
        const {slug}=candidates.splice(randomInt(candidates.length),1)[0];
        const problem=publicProblem(slug),selection=randomInt(1,2**46);
        const isolated={problem,selection,generation:selection};
        let content;
        try{content=await reader.read(privateReader(client),isolated,ctl.signal)}
        catch{
          if(ctl.signal.aborted||!valid())return;
          retryAfter=Date.now()+2000;
          throw Error('The statement could not be loaded. Retry in two seconds. Your challenge time is unchanged.');
        }
        if(!valid()||ctl.signal.aborted)return;
        if(resume&&resume.statementHash&&content?.hash!==resume.statementHash){
          throw Error('Challenge statement changed. Your draft and deadline are preserved. Retry the original version or end and reveal.');
        }
        const page=content&&conceal(content);
        if(!page||!content.samples.length||!content.suite){if(!resume)unsupported.add(slug);continue}
        const title=content.title;
        if(!resume||resume.unstarted)await ready();
        if(!valid()||ctl.signal.aborted)return;
        const stillEligible=()=>valid()&&client.runnerReady!==false&&dashboard.candidates().some(x=>x.slug===slug);
        // A recovered draft may already be on disk while its clock has
        // never started. Recheck the same eligibility boundary on Retry.
        if((!resume||resume.unstarted)&&!stillEligible())throw Error(resume?
          'Eligibility changed. End and reveal the saved draft. No timer started.':
          'Eligibility changed. Choose another challenge. No timer started.');
        const row=resume?await clock.resume(resume.id,resume.unstarted?stillEligible:valid):await clock.start({minutes,problem,title,valid:stillEligible,
          statementHash:content.hash,prior:{url:state.problem?.url||null},
          prepare:id=>attempts.draft({valid:stillEligible,hidden:id,problem,title})});
        if(!row||!valid()||ctl.signal.aborted)return;
        hidden={...row,content,isolated,page};end();return;
      }
      throw Error(resume?'Statement unavailable. Retry or reveal the challenge.':'No checkable challenge found in this batch. No timer started. Retry or choose a public Kattis problem.');
    }finally{
      loadBusy=false;
      if(loading===ctl)loading=undefined;
      notify();
    }
  }
  async function check(personalOnly=false){
    const doc=win.activeTextEditor?.document,attempt=matched(doc),{state,client,content,pending,scope:owner}=read();
    if(!attempt||!doc)throw Error('Open the saved draft for this attempt.');
    const version=doc.version,scope=hidden,code=doc.getText();
    checking?.abort();const ctl=checking=new AbortController();ctl.document=doc;
    const key=()=>!disposed&&!ctl.signal.aborted&&owner===read().scope&&win.activeTextEditor?.document===doc&&
      !doc.isClosed&&scope===hidden&&doc.version===version&&read().client===client&&matched()?.id===attempt.id&&
      (scope?activeClock()?.id===scope.challenge.id&&!activeClock()?.expired:read().state===state);
    run=undefined;notify();
    try{
      if(pending&&!hidden)await pending;
      if(client.refreshRunner)await client.refreshRunner();
      if(client.runnerReady===false)throw Error('Local checker unavailable. Retry when it is ready.');
      if(!key())return;
      const page=scope?scope.content:read().content||content;
      const revision={code,id:randomUUID(),sha256:sha256(code),at:new Date().toISOString()};
      const checker=scope?privateReader(client):{api:(_path,...args)=>client.api('/api/draft-samples',...args)};
      const samples=page?.suite||reader.preview(page);
      if(scope && !page?.suite)throw Error('Challenge samples cannot be checked.');
      const measured=!scope && (personalOnly||!samples) ?
        await runPersonal(client,state.problem,revision,ctl.signal,key,personalOnly?'':page?.reason) :
        await reader.run(checker,{...(scope?scope.isolated:state),revision},page,undefined,ctl.signal);
      if(measured&&key())run=stamp(measured,doc,version,attempt,revision.sha256,owner,state);
    }catch(e){if(!ctl.signal.aborted&&key())throw Error(scope&&client.runnerReady!==false&&!/unavailable|busy/i.test(e.message)?'Sample check failed. Retry from the current draft.':e.message)}
    finally{if(checking===ctl)checking=undefined;notify()}
  }
  // The host carries this selection. Never put its URI or document on IPC.
  function stamp(result,doc,version,attempt,digest,owner,state){
    return Object.freeze({...result,doc,version,digest,owner,attemptID:attempt?.id,uri:doc.uri.toString(),
      selection:state?.selection,client:read().client,problem:state?.problem?.url,checkKey:randomUUID()});
  }
  function measured(doc=win.activeTextEditor?.document){
    const {bound,summary,scope,state}=read();
    const value=bound===doc?summary:!bound?run:undefined;
    if(!doc||!value?.checkKey||value.client!==read().client||!hidden&&value.problem!==state?.problem?.url||doc!==value.doc||doc.isClosed||doc.version!==value.version||
       doc.uri.toString()!==value.uri||value.owner!==scope||value.digest!==sha256(doc.getText())||
       !hidden&&value.selection!==state?.selection||matched(doc)?.id!==value.attemptID)return;
    return value;
  }
  function fields(){
    const doc=win.activeTextEditor?.document,attempt=matched(doc);
    const score=!read().bound&&attempt?measured(doc):undefined;
    const out={attempt:!!attempt,attemptName:attempt?basename(doc.fileName):'',destination:attempts.destination(),
      privateCheck:checking?'Checking…':score?.label,checkDetail:score?.detail,preparing:loadBusy};
    if(hidden){
      const {challenge:c,page}=hidden;
      return {...out,challenge:{time:c.expired?'Time is up':display(Math.ceil(c.remaining/1000)*1000),loaded:!!page,expired:c.expired},
        problem:{source:'kattis',title:'Timed challenge',slug:'challenge'},reader:page||{pending:loadBusy,reason:c.expired?'Reveal the challenge to continue.':c.unstarted?'Start was interrupted. Retry to start the timer or reveal the saved draft.':'Retry or reveal this challenge.'}};
    }
    return {...out,dashboard:dashboard.snapshot()};
  }
  function changed(doc){
    if(doc&&doc!==run?.doc&&doc!==checking?.document)return false;
    const pending=!!checking;
    checking?.abort();checking=run=undefined;
    return pending;
  }
  function focused(doc){
    if(doc&&(checking&&checking.document!==doc||run&&run.doc!==doc))return changed();
  }
  function pause(){abort();hidden=undefined;serial++;clearInterval(clockTimer)}
  return {draft,fromFile,candidate,associate,matched,fields,dashboard,finish,check,changed,pause,
    measured,stamp,focused,
    sample(doc){
      const verdict=measured(doc);
      if(!verdict?.mismatch||verdict.personalSuite)return;
      const {input,expected,observed}=verdict.mismatch;
      const text='Published example\nInput\n'+input+'\nExpected\n'+expected+'\nObserved locally\n'+observed;
      if(Buffer.byteLength(text)<=2000)return text;
    },
    get checking(){return !!checking},get hidden(){return hidden},get preparing(){return loadBusy},
    folder:async()=>{await attempts.folder(true);notify()},
    start:minutes=>load(minutes),retry:()=>hidden&&load(undefined,hidden.challenge),
    assist:()=>{if(hidden)clock.assist(hidden.challenge.id)},
    watch(){clearInterval(clockTimer);tick();clockTimer=setInterval(tick,1000);clockTimer.unref?.()},
    dispose(){disposed=true;pause();dashboard.dispose()}};
}
module.exports={createPractice,conceal,privateReader,display};

