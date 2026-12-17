'use strict';
// Only the extension host chooses the source, route and retained context.
// A webview may approve a turn or edit the task/example on the consent page.
const {sha256}=require('./client');
const {proof,sumExample,difference}=require('./proof018');
const {safe}=require('./coaching');
const {configuration,routeFor,correlation}=require('./analysis015');
const {previewHtml}=require('./preview');
const {randomUUID}=require('node:crypto');
const stale='The draft or coaching context changed. Use Hint to refresh.';
const long='The full request exceeds 28,000 encoded bytes. Shorten the task or start a new conversation.';
const invalid='Could not validate the coaching response. No request was retried.';
const limits={behavior:960,trace:720,invariant_and_cost:960,experiment_question:420};
const unsafe=/\b(?:https?|file|command|javascript|vscode|data|mailto):|www\.|<\s*\/?\s*[a-z][^<>\n]*>|\]\s*\(|\x60|\*\*|#\s*include|\b(?:system|exec|eval|if|while|for)\s*\(|[{}]|\b(?:accepted|wrong answer|hidden tests?|official verdict|all tests|tool_calls?|function_call)\b|\b(?:I|we)\s+(?:have\s+)?(?:ran|compiled|tested|verified|executed)\b/i;
const size=data=>Buffer.byteLength(JSON.stringify(data),'utf8');
const requireState=(ok,message=stale)=>{if(!ok)throw Error(message);};
const contextKey=c=>JSON.stringify([c.attempt?.id,c.attempt?.slug,c.attempt?.uri,c.accountScope?.key,
  c.accountScope?.epoch,c.accountScope?.verified,c.hidden,c.state?.problem?.url,c.state?.problem?.slug,
  c.state?.selection,c.state?.generation,c.state?.revision?.id,c.state?.revision?.sha256,configuration(c)]);
const checkKey=c=>JSON.stringify([c.checkKey,c.passed,c.witness]);
const asHistory=messages=>messages.filter(row=>!row.localOnly).map(row=>(row.role==='user'?'Learner':'Tutor')+' · '+row.text).join('\n');

// The model can propose text but cannot choose a range. Anchor exactly once,
// preserving CRLF and JS/VS Code UTF-16 code units (including astral characters).
function finding(code,excerpt) {
  if(!safe(excerpt,180)||!excerpt.trim())return;
  const start=code.indexOf(excerpt);
  if(start<0||start!==code.lastIndexOf(excerpt))return;
  const end=start+excerpt.length;
  if(start<0||end>code.length||code.slice(start,end)!==excerpt)return;
  return Object.freeze({excerpt,start,end,line:code.slice(0,start).split('\n').length,
    confidence:'Exact source match · possible cause'});
}
// The provider can suggest a model. Measured output wins if they disagree.
function latest(question,reply,prior,witness){
  const evidence=prior?.evidence;
  const cost=/\b(?:cost|complexity|runtime|time|space|big.?o)\b/i.test(question);
  // Mentioning the previous example is not the same as asking for it.
  const target=question.split(/\b(?:what|how) about\b|\bwhat happens (?:at|with|for)\b/i).at(-1);
  const requested=target.match(/(?<![\w.])[-+]?\d+(?!\w)/g);
  if(evidence?.relation==='inclusive'&&requested&&!cost){
    const scores=[...new Set(requested.map(Number))];
    if(/\d[.,/]\d|\d\s*(?:through|to|[-–])\s*\d/i.test(target)||scores.length>3||
       scores.some(v=>!Number.isSafeInteger(v)||Math.abs(v)>1e8))
      return 'Which whole-number score should we trace? Try one input at a time.';
    const n=evidence.limit,boolean=evidence.expected==='YES';
    const prediction=reply.behavior.match(/\b(?:prints?|outputs?|returns?)\s+(YES|NO|[01])\b/i);
    let conflict=false;
    const traces=scores.map(score=>{
      const actual=score>n?(boolean?'YES':'1'):(boolean?'NO':'0');
      const expected=score>=n?(boolean?'YES':'1'):(boolean?'NO':'0');
      if(scores.length===1&&prediction&&prediction[1].toUpperCase()!==actual)conflict=true;
      return 'For '+score+', '+score+' > '+n+' is '+(score>n?'true':'false')+'. The branch predicts '+actual+
        '. The rule expects '+expected+'.';
    });
    return traces.join(' ')+(conflict?' The suggestion conflicts with this trace. Check it locally.':' Try the same check locally.');
  }
  const names=target.match(/\b[A-Z][a-z]*(?:-[A-Z][a-z]*)+\b/g);
  if(evidence?.autori&&names&&!cost){
    if(names.length>3)return 'Which name should we try first?';
    return names.map(name=>name+' gives '+name.split('-').map(p=>p[0]).join('')+'.').join(' ')+
      ' Read the first letter of each part. The current literal still prints '+evidence.actual+'.';
  }
  const measured=difference(witness);
  const prediction=reply.behavior.match(/\b(?:prints?|outputs?|returns?)\s+["“]?([a-z0-9]+)\b/i);
  if(measured&&prediction&&witness.input?.trim()&&question.includes(witness.input.trim())&&
     prediction[1]!==measured.actual)return 'The suggestion conflicts with the local check. It printed “'+measured.actual+
       '” where “'+measured.expected+'” was expected. Check this same input again.';
  return cost?reply.invariant_and_cost+' '+reply.experiment_question:
    reply.behavior+' '+reply.trace+' '+reply.experiment_question;
}
function decode(response,payload) {
  requireState(response&&correlation.every(k=>response[k]===payload[k])&&
    Number.isSafeInteger(response.elapsedMs)&&response.elapsedMs>=0&&response.elapsedMs<=100000&&
    Object.keys(response).length===correlation.length+6&&typeof response.excerpt==='string',invalid);
  const parts=[];
  for(const [key,max] of Object.entries(limits)){
    const value=response[key];
    requireState(safe(value,max)&&value.trim()&&!unsafe.test(value)&&!/[\r\n]/.test(value),invalid);
    parts.push(value);
  }
  requireState(response.experiment_question.includes('?'),invalid);
  return {text:parts.join('\n\n'),mark:finding(payload.code,response.excerpt)};
}

// On Linux a screen lock can leave the compositor focus on Code. Query
// only the current session lock flag and only while coaching is visible.
// A focus change never waits for the secondary lock check.
function sessionLocked(done){
  if(process.platform!=='linux')return done(false);
  require('node:child_process').execFile('/usr/bin/loginctl',
    ['show-session','self','-p','LockedHint','--value'],
    {timeout:850,maxBuffer:128,env:{LANG:'C'}},
    (error,value)=>done(!error&&value.trim()==='yes'));
}
function createTutor({v,snapshot,notify,closeLesson,lockCheck=sessionLocked}){
  const win=v.window;
  let turn,conversation,owned,error='',disposed=false,painted,expanded=false;
  let monitor,lastTick=0,checkingLock=false;
  function privacyReset(){
    if(!turn&&!conversation&&!owned)return;
    cancel();
    closeLesson?.();
  }
  const focus=win.onDidChangeWindowState?.(state=>{
    if(!state.focused)privacyReset();
  });
  const ownership=v.workspace.onDidChangeWorkspaceFolders?.(privacyReset);
  function checkDesktop(){
    if(!conversation&&!turn)return;
    const now=Date.now();
    if(win.state?.focused===false||now-lastTick>5000)return privacyReset();
    lastTick=now;
    if(checkingLock)return;
    const scope=conversation?.scope||turn?.scope;
    checkingLock=true;
    lockCheck(locked=>{
      checkingLock=false;
      if(locked&&scope===(conversation?.scope||turn?.scope))privacyReset();
    });
  }
  const change=v.EventEmitter&&new v.EventEmitter();
  const lenses=v.languages?.registerCodeLensProvider?.({language:'cpp'},{
    onDidChangeCodeLenses:change?.event,
    provideCodeLenses(doc){
      if(!conversation?.findings.length||!valid(conversation.scope)||conversation.scope.doc!==doc)return [];
      const where=range(doc,conversation.findings[0]);
      const actions=[['tutorShow','Ask a follow-up'],['dismissPet','Dismiss']];
      if(eligible())actions.unshift(['classroom','Classroom']);
      return actions.map(([id,title])=>
        new v.CodeLens(where,{title,command:'kattisEngine.'+id}));
    }
  });
  const orange=win.createTextEditorDecorationType({backgroundColor:'#ff681d27',
    gutterIconPath:v.Uri?.file?.(require('node:path').join(__dirname,'media','drop018.png')),gutterIconSize:'contain',
    borderWidth:'0 0 1px 0',borderStyle:'solid',borderColor:'#ff681d',overviewRulerColor:'#ff681d'});
  const local=()=>!disposed&&v.workspace.isTrusted&&!v.env.remoteName&&
    !v.workspace.workspaceFolders?.some(f=>f.uri.scheme!=='file');
  function valid(scope){
    if(!scope||!local()||win.state?.focused===false)return false;
    const doc=scope.doc;
    // A focused review webview can leave Code without an active text editor.
    // Keep the original editor only for this panel and only while still visible.
    const reviewing=turn?.scope===scope&&turn.reviewing&&!win.activeTextEditor&&
      win.visibleTextEditors?.includes(turn.editor)&&turn.editor?.document===doc;
    const teaching=owned===conversation&&owned?.scope===scope&&!win.activeTextEditor;
    const c=snapshot(reviewing||teaching?doc:undefined);
    const check=turn?.scope===scope?turn.check:conversation?.scope===scope?conversation.check:undefined;
    return (check===undefined||checkKey(c)===check)&&c.ai&&c.client===scope.client&&c.bound===doc&&
      (reviewing||teaching||doc===win.activeTextEditor?.document)&&
      !doc.isClosed&&doc.languageId==='cpp'&&doc.version===scope.version&&doc.uri.toString()===scope.uri&&
      contextKey(c)===scope.key&&doc.getText()===scope.code;
  }
  function clearPaint(){
    if(painted)for(const item of painted)item.setDecorations(orange,[]);
    change?.fire();
    painted=undefined;
  }
  function range(doc,mark){
    const r=new v.Range(doc.positionAt(mark.start),doc.positionAt(mark.end));
    requireState(doc.offsetAt(r.start)===mark.start&&doc.offsetAt(r.end)===mark.end&&doc.getText(r)===mark.excerpt);
    return r;
  }
  function paint(scope,findings){
    clearPaint();
    if(!findings.length)return;
    requireState(valid(scope));
    const ranges=findings.map(f=>range(scope.doc,f));
    painted=(win.visibleTextEditors||[win.activeTextEditor]).filter(e=>e.document===scope.doc);
    for(const item of painted)item.setDecorations(orange, v.CodeLens?ranges.map(range=>({range,
      hoverMessage:conversation?.anchorReason||conversation?.text})):ranges);
    change?.fire();
    win.activeTextEditor?.revealRange?.(ranges[0],v.TextEditorRevealType?.InCenterIfOutsideViewport);
  }
  function eligible(){
    return !!(conversation?.evidence&&!turn&&!conversation.scope.hidden&&valid(conversation.scope));
  }
  function status(){
    const scope=turn?.scope||conversation?.scope;
    if(scope&&!valid(scope))cancel(false);
    if(owned&&!win.activeTextEditor)return {visible:false,busy:false,teaching:true};
    return {visible:!!(conversation||turn),busy:!!turn,phase:turn?.phase,session:scope?.session,
      question:turn?.asked,unsent:conversation?.unsent,error,expanded,classroom:eligible(),anchored:!!conversation?.findings.length,
      text:conversation?.text||'',messages:conversation?.messages||[],
      findings:conversation?.findings||[],bytes:conversation?.scope.bytes||0};
  }
  function cancel(announce=true){
    const job=turn;
    clearInterval(monitor);monitor=undefined;
    turn=conversation=owned=undefined;expanded=false;error='';
    job?.controller.abort();job?.panel?.dispose();clearPaint();
    if(!disposed&&announce)notify();
  }
  // Retain the question only while this exact file, check and model still own it.
  function cancelQuestion(){
    if(!turn)return;
    const job=turn;
    if(!conversation||!valid(job.scope))return cancel();
    turn=undefined;
    job.controller.abort();job.panel?.dispose();
    conversation.unsent=job.asked;
    expanded=true;
    error=job.phase==='sending'?'Stopped waiting. A sent request cannot be recalled.':'Review cancelled. Nothing sent.';
    notify();
  }
  function invalidate(){
    const scope=turn?.scope||conversation?.scope;
    if(scope&&!valid(scope))cancel();
  }
  function dispose(){disposed=true;cancel(false);orange.dispose();lenses?.dispose();change?.dispose();focus?.dispose();ownership?.dispose();}
  function show(){
    if(owned)return;
    invalidate();
    expanded=true;
    if(conversation)paint(conversation.scope,conversation.findings);
    notify();
  }
  function reveal(index){
    invalidate();
    const f=conversation?.findings[index];
    if(!f)return;
    requireState(valid(conversation.scope));
    win.activeTextEditor.revealRange(range(conversation.scope.doc,f),v.TextEditorRevealType?.InCenterIfOutsideViewport);
  }
  function guard(job){requireState(turn===job&&!job.controller.signal.aborted&&valid(job.scope));}
  async function confirm(job){
    guard(job);
    const {scope}=job;
    if(!scope.hidden){
      const remote=await scope.client.call('get_state');
      guard(job);
      requireState(remote?.generation===scope.generation&&remote.selection===scope.selection&&
        remote.problem?.url===scope.url&&remote.revision?.id===scope.revision&&remote.revision?.sha256===scope.digest);
    }
    const info=await scope.client.api('/api/coach-status',undefined,4500,job.controller.signal);
    guard(job);
    let route;
    try{route=routeFor(snapshot(),info,'hint');}
    catch{throw Error('The selected model is unavailable or changed. Check coaching preferences.');}
    requireState(JSON.stringify(route)===JSON.stringify(scope.route));
  }
  function failed(job,why){
    if(turn!==job)return;
    cancel(false);
    error=why;
    notify();
  }
  async function send(job,approval){
    const {scope,history,question}=job;
    try{
      guard(job);
      const {statement,example}=approval;
      requireState(approval.scope===0&&safe(statement,6000)&&statement.trim()&&safe(example,2000),
        'Check the problem text and example. Remove any private details.');
      const fields={statement,code:scope.code,example,history,question};
      requireState(size(fields)<=28000,long);
      await confirm(job);guard(job);
      const requestId=sha256(JSON.stringify([randomUUID(),scope.key,scope.version,scope.hash,fields]));
      const payload=Object.freeze({...scope.route,version:17,...fields,requestId});
      job.phase='sending';notify();guard(job);
      const response=await scope.client.api('/api/coach',payload,98000,job.controller.signal);
      job.reviewing=false;
      guard(job);
      await confirm(job);guard(job);
      const {mark}=decode(response,payload);
      // A check can finish between Hint and Ask. Re-read at render time.
      // A result changed since consent cancels this response via guard().
      const c=snapshot();
      const evidence=proof({...scope,statement,witness:c.witness,passed:c.passed,slug:c.attempt.slug},mark,question);
      const exampleLoop=!evidence&&!c.passed&&!scope.hidden&&sumExample(scope.code,statement,mark);
      const branch=mark&&/\bif\s*\(/.test(scope.code)&&/[<>=]/.test(mark.excerpt);
      const observed=difference(c.witness);
      const diff=observed?'Measured “'+observed.actual.slice(0,96)+'”, expected “'+observed.expected.slice(0,96)+'”. ':'';
      const asked=question.replace(/ \(Selected UTF-16 offsets \d+ to \d+ in this draft\.\)$/,'');
      const follow=!!conversation?.messages?.length&&conversation.messages.at(-2)?.text!==asked;
      const prior=conversation?.statement===statement?job.previousEvidence:undefined;
      const text=follow?latest(asked,response,{evidence:prior},c.witness):evidence?.why||(c.passed?'The current local checks passed. '+response.experiment_question:
        diff+'No specific fault is established. '+(exampleLoop?'Predict the sum for n = 5, then explore the loop in Classroom.':
        branch?'What happens at equality? Trace each branch until the final output.':
        (/\b(?:concept|what is|how does|complexity)\b/i.test(question)?response.invariant_and_cost+' ':'')+response.experiment_question));
      const messages=Object.freeze([...(conversation?.messages||[]),Object.freeze({role:'user',text:asked}),
        Object.freeze({role:'assistant',text,...(c.witness?.personal?{localOnly:true}:{})})]);
      const findings=Object.freeze(evidence?[evidence.mark]:[]);
      conversation={scope,messages,findings,text,statement,example,anchorReason:evidence?.why,evidence:evidence?.evidence||exampleLoop||(follow&&prior?.autori?prior:undefined),
        traceContext:evidence?.evidence||prior,requestId,check:job.check};
      turn=undefined;expanded=true;
      paint(scope,findings);
      notify();
    }catch(e){
      const reason=[stale,long,invalid].includes(e.message)?e.message:
        /^Coach busy/.test(e.message)?'The coach was busy or could not validate its answer. No automatic retry.':
        /^Review the statement/.test(e.message)?'Check the task, private details and model choice. No automatic retry.':
        'Coaching stopped. Check the selected model and request. Nothing was retried.';
      failed(job,reason);
    }
  }
  async function preview(scope,question,asked){
    requireState(!turn,'Finish or cancel the current coaching request.');
    requireState(valid(scope));
    requireState(safe(question,1200)&&question.trim(),'Ask a short question without private details or links.');
    const history=asHistory(conversation?.messages||[]);
    requireState(safe(history,12000)&&size({statement:'',code:scope.code,example:'',history,question})<=28000,long);
    clearPaint();
    const previousEvidence=conversation?.traceContext;
    if(conversation){conversation.findings=[];conversation.evidence=undefined;}
    const job=turn={scope,question,asked,phase:'review',history,previousEvidence,editor:win.activeTextEditor,check:checkKey(snapshot()),controller:new AbortController()};
    error='';notify();
    try{
      await confirm(job);guard(job);
      const c=snapshot();
      const statement=conversation?.statement??c.statement??'',example=conversation?.example??c.sample??'';
      job.reviewing=true;
      const panel=job.panel=win.createWebviewPanel('kattnip.consent','Kattnip · Review request',
        {viewColumn:v.ViewColumn.Beside,preserveFocus:true},
        {enableScripts:true,enableCommandUris:false,localResourceRoots:[],retainContextWhenHidden:false});
      const open=()=>turn===job&&job.panel===panel;
      panel.onDidDispose(()=>{if(open())cancelQuestion();});
      panel.onDidChangeViewState?.(()=>{if(open()&&!panel.visible)cancel();});
      panel.webview.onDidReceiveMessage(d=>{
        if(!open())return;
        job.panel=undefined;panel.dispose();
        if(!d||!valid(scope))return cancel();
        if(d.cancel)return cancelQuestion();
        void send(job,d);
      });
      const eol=scope.code.includes('\r\n')?'CRLF':'LF';
      const label='Entire C++ draft · '+scope.bytes+' UTF-8 bytes · '+eol;
      panel.webview.html=previewHtml({title:'Review full draft',...scope.route,
        statement:safe(statement,64000)?statement:'',example:safe(example,2000)?example:'',
        scopes:[{label,code:scope.code}],tutor:{history,question}});
    }catch(e){
      failed(job,e.message===stale?stale:'Model unavailable. Check coaching preferences and try again.');
    }
  }
  async function hint(){
    cancel(false);
    const c=snapshot(),doc=c.bound;
    requireState(local()&&win.state?.focused!==false&&c.client&&c.ai&&c.attempt?.id&&c.state?.problem&&
      doc&&doc===win.activeTextEditor?.document&&!doc.isClosed&&doc.languageId==='cpp'&&
      c.attempt.uri===doc.uri.toString()&&c.attempt.slug===c.state.problem.slug,
      'Choose an active local C++ draft and enable coaching.');
    const code=doc.getText(),bytes=Buffer.byteLength(code);
    requireState(safe(code,64000)&&code.trim()&&bytes<=64000,
      'Check the C++ draft for private details, unsupported characters or size over 64 KB.');
    let route;
    try{route=routeFor(c,c.models,'hint');}catch{throw Error('Choose an available model in coaching preferences.');}
    const scope=Object.freeze({session:randomUUID(),doc,statement:c.statement,editor:win.activeTextEditor,version:doc.version,uri:doc.uri.toString(),client:c.client,code,bytes,
      hash:sha256(code),key:contextKey(c),route,hidden:!!c.hidden,url:c.state.problem.url,
      revision:c.state.revision?.id,digest:c.state.revision?.sha256,
      generation:c.state.generation,selection:c.state.selection});
    requireState(size({code,statement:'',example:'',history:'',question:''})<=28000,long);
    conversation={scope,messages:[],findings:[],text:''};
    if(v.env.appHost==='desktop'){
      lastTick=Date.now();
      monitor=setInterval(checkDesktop,1500);
      monitor.unref?.();
      checkDesktop();
    }
    notify();
  }
  async function ask(text){
    invalidate();
    requireState(conversation&&!owned);
    const scope=conversation.scope;
    const active=win.activeTextEditor;
    const asked=text;
    const selection=active?.selection;
    if(selection&&!selection.isEmpty&&selection.start&&selection.end){
      const from=scope.doc.offsetAt(selection.start),to=scope.doc.offsetAt(selection.end);
      if(to>from&&to<=scope.code.length)text+=' (Selected UTF-16 offsets '+from+' to '+to+' in this draft.)';
    }
    return preview(scope,text.trim(),asked);
  }
  function lesson(){
    if(!eligible())return;
    const saved=conversation;
    const {scope,evidence,text,findings,requestId}=saved;
    return {doc:scope.doc,editor:win.activeTextEditor||scope.editor,focus:findings[0]?.excerpt||'',why:text,
      statement:saved.statement||scope.statement,evidence,requestId,
      current:()=>conversation===saved&&eligible(),
      suspend(){requireState(conversation===saved&&eligible());owned=saved;clearPaint();},
      resume(editor){
        if(!owned||owned!==saved||conversation!==saved)return;
        owned=undefined;
        if(editor?.document!==scope.doc||!valid(scope))return cancel();
        paint(scope,findings);
        if(findings.length){
          const point=scope.doc.positionAt(findings[0].start);
          if(v.Selection)editor.selection=new v.Selection(point,point);
          editor.revealRange(range(scope.doc,findings[0]),v.TextEditorRevealType?.InCenterIfOutsideViewport);
        }
        notify();
      }};
  }
  return {hint,ask,lesson,reveal,show,status,cancel,cancelQuestion,invalidate,dispose};
}
module.exports={createTutor,finding,decode};
