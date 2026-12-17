'use strict';
const {randomBytes} = require('node:crypto');
const {sha256} = require('./client');
const {direction} = require('./orbit');
const {previewHtml} = require('./preview');
const {catalog,allowed,routeFor,configuration,sameTask,readSelection,exactSelection,decode}=require('./analysis015');
const {reproduce}=require('./reproduce015');
const taskCatalog = require('./catalog.json');
const modelId = 'qwen3:4b-instruct-2507-q4_K_M';
const nonce = () => randomBytes(16).toString('hex');
const sensitive = /(?:^|[\s:])@[a-z][\w.-]{1,48}\b|\b(?:handle|kattis[_-]?user|account|secret|access[_-]?token)\s*[:=]\s*\S+|\b(?:https?|file|command|javascript|vscode|mailto):\/\/|\/(?:home|root|Users|tmp|private|var|mnt|media|etc|opt)\/|~\/|[a-z]:[\\/]|(?:^|\s)[\w.-]+@[\w.-]+\.\w+|\bBearer\s+\S+|\b(?:sk-|gh[pousr]_|github_pat_)[\w-]{8,}|PRIVATE KEY|(?:token|api[_-]?key|password|username|account[_-]?id)\s*[:=]\s*\S+|(?:^|[^\w-])[a-zA-Z0-9_-]{43}(?:$|[^\w-])/i;
const unsafe = /(?:https?|file|command|javascript|vscode|data|mailto):|www\.|<\s*\/?\s*[a-z][^<>\n]*>|\]\s*\(|\x60|\*\*|#\s*include|\b(?:system|exec|eval)\s*\(|\b(?:passed|failed)\s+\d+\s*\/\s*\d+|\b(?:accepted|wrong answer|hidden tests?|official verdict|all tests passed)\b/i;
function safe(s,n) {
  return typeof s==='string' && [...s].length<=n && !sensitive.test(s) &&
    !/[\p{Cc}\p{Cf}\p{Cs}]/u.test(s.replace(/[\r\n\t]/g,''));
}
function validate(r, payload) {
  const limits={question:320,example:460,reasoning:580,anchor:120};
  if (!r || Object.keys(r).length!==9 || !['operation','provider','model','requestId'].every(k=>r[k]===payload[k]) ||
    !Number.isSafeInteger(r.elapsedMs) || r.elapsedMs<0 || r.elapsedMs>100000) throw Error();
  for(const [k,n] of Object.entries(limits)) {
    const s=r[k];
    if(!safe(s,n)||unsafe.test(s)||(k!=='example'&&/[\r\n]/.test(s))||
       (k!=='anchor'&&(!s.trim()||/\b(?:for|while|if)\s*\(|\bstd::|[{}]/.test(s)))) throw Error();
  }
  if(!r.question.includes('?')) throw Error();
  if(!r.anchor) return -1;
  const a=payload.code.indexOf(r.anchor);
  if(!r.anchor.trim()||a<0||a!==payload.code.lastIndexOf(r.anchor))throw Error();
  return a;
}
function ranges(doc,editor,marker) {
  const code=doc.getText(), out=[], sel=editor.selection;
  const add=(label,start,end)=>{
    const part=code.slice(start,end);
    if(safe(part,2400)&&!out.some(x=>x.start===start&&x.end===end))
      out.push({label:label+' · '+[...part].length+' characters',code:part,start,end});
  };
  if(sel&&!sel.isEmpty) {
    add('Your selection',doc.offsetAt(sel.start),doc.offsetAt(sel.end));
    if(!out.length)throw Error('Select at most 2,400 characters without private details.');
  }
  const i=marker?.range?.start.line ?? sel?.active?.line ?? 0;
  const start=Math.max(0,i-3), end=Math.min(doc.lineCount-1,i+3);
  if(code.length>650||marker) add('Lines '+(start+1)+'–'+(end+1),doc.offsetAt(doc.lineAt(start).range.start),doc.offsetAt(doc.lineAt(end).range.end));
  add('Whole draft',0,code.length);
  add('Line '+(i+1),doc.offsetAt(doc.lineAt(i).range.start),doc.offsetAt(doc.lineAt(i).range.end));
  add('No code',0,0);
  return out;
}
function createCoach({v,read,notify,submissions,bind,summarize}) {
  const win=v.window, session=nonce(), docs=new WeakMap(), clients=new WeakMap();
  const remember=(m,o)=>{if(!m.has(o))m.set(o,nonce());return m.get(o);};
  const warm=win.createTextEditorDecorationType({backgroundColor:'rgba(255,105,28,0.16)',
    borderWidth:'0 0 1px 0',borderStyle:'solid',borderColor:'#ff864e',rangeBehavior:v.DecorationRangeBehavior.ClosedClosed});
  let last, gesture, pressTimer, pulseTimer, checking, localEvidence;
  let context, open, job, result, error, gaze, gazeTimer, sequence=0, generation=0, saved, rewrite;
  const visible=doc=>!doc?undefined:win.activeTextEditor?.document===doc?win.activeTextEditor:
    win.visibleTextEditors.find(e=>e.document===doc);
  const paint=(doc,range)=>{
    const target=visible(doc);
    for(const e of win.visibleTextEditors)e.setDecorations(warm,e===target&&range?[range]:[]);
  };
  function cancel(refresh=true) {
    generation++;
    clearTimeout(pressTimer);clearTimeout(pulseTimer);gesture=undefined;
    checking?.controller.abort();checking=undefined;
    const prev=open;open=undefined;
    if(job){clearTimeout(job.timer);job.controller.abort();}
    if(job||result)paint();
    job=result=error=undefined;
    prev?.dispose();
    if(refresh)notify();
  }
  function changed(line) {
    const ctx=read(), y=direction(visible(ctx.bound),line);
    if(y==null||!ctx.look)return;
    gaze={seq:++sequence,y,line}; clearTimeout(gazeTimer);
    gazeTimer=setTimeout(()=>{gaze=undefined;notify();},1150);
  }
  function clear(all=false) {
    cancel(false);
    gaze=undefined; clearTimeout(gazeTimer);
    if(all) context=saved=rewrite=last=localEvidence=undefined;
    else track();
  }
  function focusLine(){
    return (job?.sent?job:result)?.range?.start.line;
  }
  function snapshot(){
    const ctx=read(), accepted=submissions.accepted(), evidence=result||job;
    const proof=submissions.accepted(false), failure=failureFor(ctx);
    if(ctx.bound && !last && keyboard()?.document===ctx.bound)track();
    const line=evidence?.range?.start.line;
    const y=direction(win.activeTextEditor?.document===ctx.bound?win.activeTextEditor:null,gaze?.line);
    return {contextReady:!!context, gaze:ctx.look&&y!=null?{seq:gaze.seq,y}:null,coach:{
      busy:!!job?.sent, mode:evidence?.operation||'hint', error,
      line:result&&line!=null?line+1:undefined, y:ctx.look?direction(visible(ctx.bound),line):undefined,
      step:result?.step,text:result?.parts[result.step-1],
      selection:result?.selected?.code?.slice(0,3200),
      canDiagnose:ctx.ai&&!!failure,canReproduce:!!failure&&!checking,
      localEvidence:localEvidence?.f.valid()?localEvidence.text:undefined,more:!!result&&result.step<result.parts.length,
      canReview:!!accepted && accepted!==saved && ctx.ai,
      canRewrite:!!proof && saved===proof && ctx.ai && !rewrite,
      canCompare:!!proof && proof===rewrite?.proof && ctx.bound===rewrite.doc && ctx.current}};
  }
  async function suite(c) {
    const p=c.state.problem;
    return p.source==='original'?p.version:(await c.client.api('/api/practice-cases',{problem:p},4500)).suite??'';
  }
  const keyboard=()=>win.activeTextEditor;
  const focusOK=()=>win.state?.focused!==false;
  const stamp=c=>({client:c.client,bound:c.bound,version:c.bound?.version,binding:c.binding,
    account:c.accountGeneration,choice:configuration(c),state:c.state,ai:c.ai});
  const sameStamp=(j,c)=>c.client===j.client&&c.bound===j.bound&&c.binding===j.binding&&
    c.accountGeneration===j.account&&configuration(c)===j.choice&&c.ai===j.ai&&
    !j.bound?.isClosed&&j.bound?.version===j.version&&(c.state?.problem===j.state?.problem||sameTask(c.state?.problem,j.state?.problem));
  function track(editor=keyboard()){
    if(!editor)return;
    if(typeof editor.document.offsetAt!=="function"||editor.document!==read().bound||editor.document.languageId&&editor.document.languageId!=='cpp'||
       !focusOK()||editor.document.isClosed||!win.visibleTextEditors.includes(editor)){
      last=undefined;
      return;
    }
    const s=editor.selection;
    last={editor,column:editor.viewColumn,when:Date.now(),version:editor.document.version,
      start:s&&editor.document.offsetAt(s.start),end:s&&editor.document.offsetAt(s.end),
      active:s&&editor.document.offsetAt(s.active)};
  }
  function selected(c){
    if(!c.client||!c.state)throw Error('Connect to the local Kattnip engine first.');
    if(!c.state.problem)throw Error('Choose a practice task in Kattnip first.');
    if(!c.ai)throw Error('Enable AI in Kattnip preferences to explain code.');
    if(!focusOK()||v.workspace.isTrusted===false)throw Error('Return to this trusted Code window.');
    if(keyboard())track();
    const e=last?.editor,doc=c.bound;
    if(!e||!doc||e.document!==doc||doc.isClosed||!win.visibleTextEditors.includes(e)||
       last.column!==e.viewColumn||last.version!==doc.version||Date.now()-last.when>20000)
      throw Error('Show and bind the active C++ file in Kattnip.');
    const selected=readSelection(e,doc,safe);
    if(last.start!==selected.start||last.end!==selected.end||last.active!==selected.active)
      throw Error('Select the code again in this editor.');
    return {editor:e,column:e.viewColumn,selected,hash:selected.sha256};
  }
  function press(id){
    if(job||open||gesture||!(typeof id==='string'&&id.length<=128||Number.isSafeInteger(id)))return;
    const c=read();
    gesture={id,when:Date.now(),...stamp(c)};
    try{Object.assign(gesture,selected(c));}catch(e){gesture.warning=e.message;}
    clearTimeout(pressTimer);
    pressTimer=setTimeout(()=>{gesture=undefined;},12000);
  }
  function release(id,clicked=false){
    const g=gesture;
    if(!g||g.id!==id)return;
    gesture=undefined;clearTimeout(pressTimer);
    if(clicked!==true||Date.now()-g.when>12000||!sameStamp(g,read()))return;
    if(g.warning){cancel(false);error=g.warning;notify();return;}
    if(!editorValid(g)||!exactSelection(g))return;
    return openPreview('selection',g);
  }
  function explain(){
    if(open)return open.reveal();
    const id=nonce();press(id);return release(id,true);
  }
  function editorValid(j){
    return !!j.editor&&focusOK()&&j.editor.document===j.bound&&j.editor.viewColumn===j.column&&
      win.visibleTextEditors.includes(j.editor)&&(!keyboard()||keyboard()===j.editor);
  }
  function matches(j) {
    const now=read();
    if(j.serial!==generation||!sameStamp(j,now)||!now.ai||!focusOK()||v.workspace.isTrusted===false)return false;
    if(j.failure)return j.failure.valid()&&(j.editor?editorValid(j):!keyboard());
    if(!editorValid(j))return false;
    if(j.selected)return exactSelection(j);
    return now.state===j.state && now.current && j.bound.getText()===j.state.revision.code &&
      (!j.proof||j.proof===submissions.accepted());
  }
  async function confirm(j) {
    if(!matches(j))throw Error();
    const remote=await j.client.call('get_state');
    if(!sameTask(remote.problem,j.state.problem)||!matches(j))throw Error();
    if(!j.selected&&!j.failure && (remote.generation!==j.state.generation||
       remote.revision?.id!==j.state.revision.id||remote.revision?.sha256!==j.hash||
       await suite(j)!==j.suite || (j.proof&&!await submissions.verified(j.proof))||!matches(j)))throw Error();
    const info=await j.client.api('/api/coach-status',undefined,4500,j.controller.signal);
    const route=routeFor(read(),info,j.operation);
    if(!matches(j)||j.route&&JSON.stringify(route)!==JSON.stringify(j.route))throw Error();
    j.route=route;
  }
  // A receipt can be cleared or replaced without changing accounts or documents.
  // End the previous request and discard its output in the very same host update.
  function checkReport(){
    const item=job||result||checking;
    if(item?.failure&&!item.failure.valid())cancel(false);
    if(localEvidence&&!localEvidence.f.valid())localEvidence=undefined;
  }
  function failureFor(c){
    if(c.state?.problem?.source!=='kattis'||!c.client)return;
    const f=submissions.getFailure?.();
    return f?.slug===c.state.problem.slug&&f.valid()&&f.digest===sha256(f.code)?f:undefined;
  }
  function priorScopes(f){
    const code=f.code;
    const source=f.provenance==='simulated'?'Simulation':f.receipt?'Submitted':'Imported';
    const chars=[...code],choices=[];
    // No automatic truncation. Each chunk is an explicit, previewable choice.
    for(let i=0,start=0;i<chars.length;i+=2400){
      const part=chars.slice(i,i+2400).join(''),end=start+part.length;
      if(part.trim()&&safe(part,2400)){
        const label=chars.length<=2400?source+' C++':source+' characters '+(i+1)+'–'+Math.min(i+2400,chars.length);
        choices.push({label,code:part,start,end});
      }
      start=end;
    }
    if(!choices.length)throw Error('No shareable submitted excerpt. Use a local check instead.');
    return choices;
  }
  async function checkSubmission(){
    if(job||open||checking)return;
    const c=read(),f=failureFor(c);
    if(!f)throw Error('Restore the matching submitted snapshot first.');
    const j=checking={...stamp(c),failure:f,controller:new AbortController()};
    const valid=()=>checking===j&&sameStamp(j,read())&&f.valid();
    try{
      const text=await reproduce(win,c.client,c.state.problem,f,valid,j.controller.signal);
      if(text&&valid())localEvidence={text,f};
    }catch{
      if(valid())localEvidence={text:'Local check unavailable. Check the sandbox and personal examples.',f};
    }finally{
      if(checking===j){checking=undefined;notify();}
    }
  }
  function next(){
    if(result&&matches(result)){result.step=Math.min(result.parts.length,result.step+1);notify();}
  }

  function editContext(){
    const c=read(), p=c.state?.problem;
    if(!c.client||p?.source!=='kattis')return;
    cancel(false);
    const panel=open=win.createWebviewPanel('kattnip.statement','Kattnip · Public statement',
      {viewColumn:v.ViewColumn.Beside,preserveFocus:false},
      {enableScripts:true,enableCommandUris:false,localResourceRoots:[],retainContextWhenHidden:false});
    panel.onDidDispose(()=>{if(open===panel){open=undefined;cancel();}});
    panel.webview.onDidReceiveMessage(d=>{
      if(open!==panel)return;
      open=undefined;panel.dispose();
      const now=read();
      if(!d?.cancel && now.client===c.client && now.state?.problem?.url===p.url){
        if(safe(d?.statement,3000)&&d.statement.trim()&&safe(d.example,1000))
          context={statement:d.statement,example:d.example,url:p.url};
        else error='Remove private details and check the task length.';
      }
      notify();
    });
    panel.webview.html=previewHtml({title:p.slug,statement:context?.statement||'',example:context?.example||'',
      scopes:[{label:'None',code:''}],editing:true});
  }
  async function openPreview(operation='hint', held){
    if(open){open.reveal();return;}
    if(job||checking)return;
    if(result&&operation==='hint'&&result.operation==='hint'&&matches(result))return next();
    cancel(false);
    const c=read();
    if(!c.ai)throw Error('Enable AI in Kattnip preferences to preview a request.');
    const failure=operation==='diagnosis'?failureFor(c):undefined;
    if(operation==='diagnosis'&&!failure)throw Error('Restore the matching submitted snapshot first.');
    const editor=held?.editor??visible(c.bound);
    if(failure&&keyboard()&&keyboard()!==editor)
      throw Error('Return to the bound C++ editor to review this snapshot.');
    if(!held&&!failure&&(!c.current||!editor||keyboard()&&keyboard()!==editor))
      throw Error('Show the shared C++ file and wait for it to sync first.');
    const proof=operation==='review'?submissions.accepted():undefined;
    if(operation==='review'&&(!proof||proof===saved))return;
    const j={...stamp(c),...held,serial:generation,editor,column:editor?.viewColumn,
      hash:held?.hash??failure?.digest??sha256(c.bound.getText()),operation,proof,failure,controller:new AbortController()};
    const scopes=held?[held.selected]:failure?priorScopes(failure):ranges(c.bound,editor,c.marker);
    job=j;notify();
    try {
      if(!held&&!failure)j.suite=await suite(j);
      await confirm(j);
    }catch{
      if(job===j){
        const valid=matches(j);cancel(false);
        if(valid)error='Coach unavailable. Check the engine, selected model in preferences and shared task, then retry.';
        notify();
      }
      return;
    }
    if(!matches(j)||job!==j)return cancelIfCurrent(j);
    const p=j.state.problem,original=p.source==='original',task=original?taskCatalog[p.slug]:undefined;
    const title=held?'Explain selection':failure?'Why did this fail?':task?.title||p.slug;
    const described=failure&&['Compile Error','Run Time Error','Memory Limit Exceeded','Output Limit Exceeded',
      'Time Limit Exceeded','Illegal Function','Wrong Answer'].includes(failure.verdict)?failure.verdict:'failed attempt';
    const provenance=failure?.provenance==='simulated'?'Simulated result':failure?.provenance==='official'&&failure.receipt?'Judge verdict':'User-reported verdict';
    const statement=held?'':failure?provenance+' · '+described:
      task?task.statement+'\n'+task.limits:context?.statement||'';
    const input=held||failure?'':context?.example||task?.sample?.input||'';
    const panel=open=win.createWebviewPanel('kattnip.consent','Kattnip · Review request',
      {viewColumn:v.ViewColumn.Beside,preserveFocus:true},
      {enableScripts:true,enableCommandUris:false,localResourceRoots:[],retainContextWhenHidden:false});
    panel.onDidDispose(()=>{if(open===panel){open=undefined;cancel();}});
    panel.onDidChangeViewState?.(()=>{if(open===panel&&!panel.visible)cancel();});
    panel.webview.onDidReceiveMessage(d=>{
      if(open!==panel || job!==j)return;
      open=undefined;panel.dispose();
      if(d?.cancel||!matches(j))return cancel();
      const scope=Number.isInteger(d?.scope)&&scopes[d.scope];
      // The report and provenance belong to the host. Only the learner's note is editable.
      let approved=d?.statement;
      if(failure){
        if(approved!==statement||!safe(d?.note,3000))return cancel();
        approved=statement+(d.note.trim()?'\nLearner context · '+d.note:'');
      }
      if(!scope||!safe(approved,3000)||(!held&&!approved.trim())||!safe(d.example,1000)||
        Buffer.byteLength(approved+d.example+scope.code)>12000){
        cancel(false);error='Remove private details and check the task, example and length.';notify();return;
      }
      void send(j,scope,approved,d.example);
    });
    panel.webview.html=previewHtml({title,...j.route,statement,example:safe(input,1000)?input:'',
      scopes,original,review:!!proof});
  }
  async function send(j,scope,statement,example) {
    const {bound:doc,hash,state,client,proof,operation}=j;
    const {code,start,end}=scope;
    const identity={session,connection:remember(clients,client),task:state.problem.url,
      revision:state.revision?.id,document:doc&&remember(docs,doc),version:j.version,hash,start,end,
      suite:j.suite,statement:sha256(statement),example:sha256(example),excerpt:sha256(code),
      ...j.route,consent:j.serial,salt:nonce()};
    const payload=Object.freeze({...j.route,statement,example,code,requestId:sha256(JSON.stringify(identity))});
    try {
      await confirm(j);
      if(!matches(j)||job!==j)return cancelIfCurrent(j);
      const sel=(a,b)=>new v.Range(doc.positionAt(start+a),doc.positionAt(start+b));
      const first=code.search(/\S/);
      if(j.selected)j.range=sel(0,code.length);
      else if(!j.failure&&first>=0)j.range=sel(first,first+code.slice(first).split(/[\r\n]/)[0].length);
      j.timer=setTimeout(()=>{if(job===j){
        const valid=matches(j);cancel(false);if(valid)error='Timed out. Nothing was retried.';notify();
      }},100000);
      const pending=client.api('/api/coach',payload,98000,j.controller.signal);
      j.sent=true;
      if(j.range&&!j.selected)paint(doc,j.range);
      notify();
      const reply=await pending;
      if(job!==j)return;
      const {parts,mark}=decode(reply,payload,safe,unsafe,validate);
      await confirm(j);
      if(!matches(j)||job!==j)return cancelIfCurrent(j);
      clearTimeout(j.timer);
      // A model can point inside the submitted bytes without locating the cause.
      // Reserve diagnosis line numbers for independently observed local diagnostics.
      const range=mark&&!j.failure&&visible(doc)?sel(...mark):undefined;
      if(range&&doc.getText(range)!==code.slice(...mark))throw Error();
      if(proof){saved=proof;parts[0]=parts.join('\n\n');parts.length=1;}
      result={...j,range,parts,step:1};
      job=undefined;
      paint(doc,j.selected?undefined:range);notify();
    }catch{
      if(job!==j)return;
      let valid=matches(j);
      if(valid)try{await confirm(j);}catch{valid=false;}
      if(job===j){cancel(false);if(valid)error='No verified guidance returned. Check the model and excerpt. No retry was sent.';notify();}
    }
  }

  function cancelIfCurrent(j){if(job===j)cancel();}
  function moved(editor) {
    const item=result||job;
    if(editor&&editor.document!==read().bound){gaze=undefined;clearTimeout(gazeTimer)}
    track();
    if(gesture?.editor&&!editorValid(gesture))gesture=undefined;
    if(!item)return;
    if(!matches(item))return cancel();
    if(item.failure)return;
    if(item.selected)return;
    if(!win.visibleTextEditors.includes(item.editor)|| editor&&editor!==item.editor)cancel();
    else if(item.range && direction(visible(item.bound),item.range.start.line)==null){
      if(job?.sent)cancel();
      else {paint();notify();}
    }else if(item.range){paint(item.bound,item.range);notify();}
  }
  async function checkContext(){
    const item=result||job;
    if(!item)return;
    if(!matches(item))return cancel();
    if(item.state.problem.source==='kattis'&&item.suite!==undefined){
      let ok=false;
      try{ok=(await suite(item))===item.suite;}catch{}
      if(!ok&&(result===item||job===item))cancel();
    }
  }
  async function startRewrite() {
    const c=read(), proof=saved;
    if(!c.ai||!proof||rewrite)return;
    const original=await submissions.verified(proof,false);
    if(!original || c.state!==read().state||proof!==saved)return;
    const doc=await v.workspace.openTextDocument({language:'cpp',content:original.code});
    await win.showTextDocument(doc,{preview:false});
    if(proof!==submissions.accepted(false)||read().state!==c.state)return;
    rewrite={proof,doc};
    try{await bind();}finally{if(read().bound!==doc)rewrite=undefined;notify();}
  }
  async function compare(){
    const c=read(), r=rewrite;
    if(!r || c.bound!==r.doc || !c.current || !c.ai)return;
    const fresh=()=>r===rewrite && c.state===read().state && c.bound===read().bound &&
      read().current && read().ai && submissions.accepted(false)===r.proof;
    const original=await submissions.verified(r.proof,false);
    if(!original||!fresh())return;
    const {problem,revision}=c.state, id=await suite(c);
    if(!id)throw Error('Add personal cases to compare both attempts.');
    if(!fresh()||await win.showWarningMessage('Run both revisions in the local sandbox?',{modal:true,
      detail:'Compare your accepted snapshot with this separate draft using the same personal checks. No upload.'},'Compare locally')!=='Compare locally')return;
    const labels=[];
    for(const rev of [original,revision]){
      if(!fresh()||await suite(c)!==id)return;
      const run=await c.client.api('/api/evaluate',{problem,revision:rev,suite:id});
      if(run.suite!==id||!fresh())return;
      labels.push(summarize(run,problem,rev).label);
    }
    if(await suite(c)===id&&await submissions.verified(r.proof,false)&&fresh())
      await win.showInformationMessage('Same personal checks',{modal:true,
        detail:'Accepted snapshot · '+labels[0]+'\nSeparate attempt · '+labels[1]+'\nNeither version was submitted.'});
  }
  async function jump(){
    const r=result;
    if(!r?.range||!matches(r))return;
    const editor=await win.showTextDocument(r.bound,{preview:false});
    if(r!==result||!matches(r))return;
    editor.revealRange(r.range);
    paint(r.bound,r.range);clearTimeout(pulseTimer);
    pulseTimer=setTimeout(()=>{if(r===result)paint();},1100);
  }
  const watches=[];
  const watch=(host,key,fn)=>{if(host[key])watches.push(host[key](fn));};
  watch(win,'onDidChangeTextEditorSelection',({textEditor})=>{
    if(keyboard()!==textEditor&&textEditor!==last?.editor)return;
    track(textEditor);
    const j=job||result;
    if(gesture?.editor===textEditor&&!exactSelection(gesture))gesture=undefined;
    if(j?.selected&&!matches(j))cancel();
  });
  watch(win,'onDidChangeWindowState',state=>{
    if(!state.focused){last=undefined;cancel();}else track();
  });
  watch(win,'onDidChangeTextEditorViewColumn',()=>moved());
  watch(v.workspace,'onDidCloseTextDocument',doc=>{
    if(last?.editor.document===doc)last=undefined;
    if(gesture?.bound===doc||job?.bound===doc||result?.bound===doc)cancel();
  });
  watch(v.workspace,'onDidChangeWorkspaceFolders',()=>{last=undefined;cancel();});
  return {press,release,snapshot,clear,changed,cancel,moved,checkContext,checkReport,focusLine,editLine:()=>gaze?.line,
    actions:{coachHint:()=>openPreview(),coachContext:editContext,explainLocal:explain,
      coachNext:next,coachDiagnosis:()=>openPreview('diagnosis'),coachReproduce:checkSubmission,
      coachReview:()=>openPreview('review'),coachHide:()=>cancel(),coachCancel:()=>cancel(),coachJump:jump,
      coachRewrite:startRewrite,coachCompare:compare},
    dispose(){for(const item of watches)item.dispose();clear(true);warm.dispose();}};
}
module.exports={catalog,allowed,createCoach,modelId,safe,validate,ranges,direction};
