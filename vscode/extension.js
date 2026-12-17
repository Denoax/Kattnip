'use strict';
const reader = require('./reader016');
const {openExternal} = require('./external016');
const {Client, sha256} = require('./client');
const {notes} = require('./topics.cjs');
const manifest = require('./package.json');
// Replaced by the deterministic packager. A stale host reports its *own* literal.
const buildId = '__KATTNIP_SOURCE__';
const {sidebar, keys, viewId} = require('./sidebar');
const {createSubmission} = require('./submission');
const {bootstrap, requireLocal, accountInfo, invitations,hostVersions,accountConnection,previewCopy} = require('./pairing');
const catalog = require('./catalog.json');
const {attachOrbit, direction} = require('./orbit');
const {createCoach, catalog:coachCatalog, allowed, safe} = require('./coaching');
const {basename} = require('node:path');
const prefix = 'kattisEngine.';
const mirrorUri = 'kattis-engine:/Live.cpp';

// A one-case probe carries the same suite name as a full run. Pin the ordered
// [id, kind, input, expected] rows from engine.judge.CASES without shipping answers.
const inventory = {
  'boundary-beacon': '5979a78f9f07c7060e1e8396a8f54a2189077bb73e1189cdea1a919feb117f7e',
  'relay-windows': 'e97a7eb7cfd8552e898c491b3638d8f6e8e8ac8907e0250ccdf97fa42fe45cd3',
  'workshop-grants': 'ad3bb1c5909f37bd39e02976d34888b541c03811cfccada934dd5a0eea17bf3c'
};

function summarize(run, problem, revision, prior) {
  const personal = problem.source === 'kattis';
  const suitePrefix = personal ? 'kattis/' + problem.slug + '/personal-v1/' : problem.slug + '/' + problem.version + '/';
  // Match the three immutable local suites in engine/judge.py exactly. A
  // different suite version may measure a different set of inputs.
  const validSuite = !personal ? (problem.source === 'original' &&
    run.judge === 'Kattis Engine · independent local checks' &&
    catalog[problem.slug]?.version === problem.version &&
    run.suite === suitePrefix + (problem.slug === 'boundary-beacon' ? 'checks-v2' : 'checks-v1')) :
    (run.judge === 'Kattis Engine · personal checks' &&
    /^[0-9a-f]{64}$/.test((run.suite || '').slice(suitePrefix.length)) &&
    run.checks.every(c => c.kind === 'personal'));
  if (!validSuite || run.revisionId !== revision.id || run.sha256 !== revision.sha256 ||
      run.problemRevision !== problem.version || !run.suite?.startsWith(suitePrefix))
    throw Error('Mismatched result. Run checks again.');
  const checks = run.checks || [];
  if (run.status !== 'complete' || !run.requested || checks.length !== run.requested ||
      checks.some(c => !['passed', 'wrong_answer', 'runtime_error'].includes(c.outcome))) {
    const detail = run.diagnostic || 'No score. Check the compiler or run budget.';
    const context = run.status === 'compile_error' && /\bmain\.cpp\b/.test(detail)
      ? 'The sandbox compiles this buffer as main.cpp.\n' : '';
    return {label: 'Incomplete', detail: context + detail};
  }
  if (!personal && sha256(JSON.stringify(checks.map(c => [c.id, c.kind, c.input, c.expected]))) !== inventory[problem.slug])
    throw Error('Mismatched checks. Run the full suite again.');
  const passed = checks.filter(c => c.outcome === 'passed').length;
  const first = checks.find(c => c.outcome !== 'passed');
  const evidence = {
    suite: sha256(JSON.stringify([run.judge, run.problemRevision, run.suite,
      checks.map(c => [c.id, c.input, c.expected])])),
    passed: checks.map(c => c.outcome === 'passed'), source: revision.sha256
  };
  let delta = '', changes = null;
  if (prior?.suite === evidence.suite && prior.source !== evidence.source) {
    const recovered = evidence.passed.filter((pass, i) => pass && !prior.passed[i]).length;
    const regressed = evidence.passed.filter((pass, i) => !pass && prior.passed[i]).length;
    changes = {delta: recovered - regressed, recovered, regressed};
    delta = recovered + ' recovered · ' + regressed + ' regressed since ' + prior.source.slice(0, 8) + '\n\n';
  }
  const mismatch=personal&&first?.outcome==='wrong_answer'?
    {personal:true,input:first.input,expected:first.expected,observed:first.observed,comparator:'tokens',outcome:first.outcome}:undefined;
  return {evidence, changes, mismatch,caseName:first&&'Case '+(checks.indexOf(first)+1), witness:first && {input:first.input,expected:first.expected,
    observed:first.observed||first.outcome}, label: passed + '/' + checks.length + (personal ? ' personal · last run' : ' local'),
    detail: delta + (personal ? 'Last run on your personal cases. Rerun after changing cases.\n'+reader.tokens+'\n\n' : '') + (first ? 'Input\n' + first.input + '\nExpected ' + first.expected + '\nObserved ' +
      (first.observed || (first.outcome==='wrong_answer'?'(empty output)':first.outcome))
      : 'All local checks passed. Unseen cases remain unknown.') + '\n\n' + run.suite};
}

function attach(v, context, clientFactory = token => new Client(token), readSecret = bootstrap, request) {
  const {window: win, workspace: ws} = v;
  const use = item => (context.subscriptions.push(item), item);
  const trace=win.createOutputChannel?.('Kattnip activation',{log:true});
  if(trace){
    use(trace);
    trace.info('activation '+JSON.stringify({id:context.extension?.id,version:manifest.version,buildId,
      local:!v.env.remoteName,trusted:ws.isTrusted,installed:context.extensionMode===1,
      pathClass:__dirname.startsWith(require('node:path').join(require('node:os').homedir(),'.vscode','extensions')+'/')?'user':'isolated',
      practiceFolder:!!ws.workspaceFolders?.some(f=>basename(f.uri.fsPath)==='Kattnip-Practice')}));
  }
  const enabled = key => ws.getConfiguration('kattisEngine').get(key);
  const status = use(win.createStatusBarItem('kattisEngine', v.StatusBarAlignment.Left, 8));
  const decoration = use(win.createTextEditorDecorationType({textDecoration: 'underline dotted',
    rangeBehavior: v.DecorationRangeBehavior.ClosedClosed}));
  const updates = use(new v.EventEmitter());
  const mirror = v.Uri.parse(mirrorUri);
  const answer = (message, detail) => win.showInformationMessage(message, {modal: true, detail});
  // Selection outlives revisions. A new selection (even of the same URL)
  // invalidates both requests. An editor change cancels only a measured run.
  let content, loading, runController;
  function readProblem() {
    loading?.abort(); loading = content = undefined;
    if (state?.problem?.source !== 'kattis' || !Number.isSafeInteger(state.selection)) return;
    const ctl = loading = new AbortController();
    content = {pending:true};
    ctl.work = reader.read(client, state, ctl.signal).then(
      value => { if (loading === ctl) content = value; },
      e => { if (loading === ctl) content = {reason:e.message || 'Statement unavailable.'}; }
    ).finally(() => { if (loading === ctl) { loading = undefined; render(); } });
  }
  function cancelCheck() {
    ++runTicket;runController?.abort();runController = undefined;
    if (summary?.label === 'Checking…') {
      summary = {label:'Cancelled',detail:'Checks cancelled. Run again when ready.'};
      render();
    }
  }
  let panel, casesOpened, notice = '';
  const tutorial=use(require('./lesson018').createLesson(context,()=>panel?.update()));
  const fail = e => {
    notice = String(e.message || 'Action unavailable.').slice(0, 480);
    panel?.update();
    return win.showWarningMessage('Kattnip · ' + notice);
  };
  let client, state, bound, pollTimer, editTimer, runTimer, pairing = 0, binding = 0;
  let busy = false, polling = false, pending = false, dirty = false;
  let marks = [], aiMark, summary, prior, runTicket = 0, analysisTicket = 0, aiTicket = 0;
  let models, modelChoice, catalogTicket = 0;
  let casePanel;
  let browsing=false,practice,tutor,emergence;
  function stopTutor(){emergence=undefined;tutor?.cancel();classroom?.close()}
  function chooseModel(model, effort) {
    if (!client || !enabled('ai') || !allowed(models, {model,effort})) return;
    stopTutor();coaching.clear();
    modelChoice = {model, effort};
    void context.workspaceState?.update('kattnip.model015', {provider:models.provider, model, effort});
    render();
  }
  let pendingModels;
  function modelOptions(force=false){
    if(models===null&&pendingModels)return pendingModels;
    return pendingModels=loadModels(force);
  }
  async function loadModels(force=false) {
    const local=client;
    if(!local||!enabled('ai')||models===null||!force&&models?.enabled)return;
    if(force){stopTutor();coaching.clear()}
    const ticket=++catalogTicket;
    models=null;
    panel?.update();
    let value;
    try {value=coachCatalog(await local.api('/api/coach-status'));}
    catch {value={enabled:false};}
    if(ticket!==catalogTicket||local!==client||!enabled('ai'))return;
    models=value;
    const saved=context.workspaceState?.get('kattnip.model015');
    modelChoice=value.enabled ? (value.provider===saved?.provider&&allowed(value,saved)
      ? {model:saved.model,effort:saved.effort} : {model:value.model,effort:value.models[0].efforts[0]||''}) : undefined;
    panel?.update();
  }
  const active = () => win.activeTextEditor?.document;
  const current = () => !dirty && bound && bound.getText() === state?.revision?.code;
  const allMarks = () => [...(enabled('markers') ? marks : []), ...(aiMark && enabled('ai') ? [aiMark] : [])];
  let accountGeneration=0, identity='';
  function submissionView(){
    const doc=active(), attempt=practice?.matched(doc);
    return {client,state,bound:attempt?doc:bound,attempt,hidden:!!practice?.hidden||!!practice?.preparing,
      current:attempt?(!bound||bound===doc)&&!dirty&&(!state?.revision||state.revision.code===doc.getText()):!!current(),
      eligible:!!content?.hash&&content.slug===state?.problem?.slug&&content.selection===state?.selection};
  }
  const submissions = use(createSubmission({v, context, buildId, snapshot: submissionView,
    notify(){
      const a=submissions.accountStatus();
      const key=JSON.stringify([a.verified,a.username,a.at,submissions.accountScope().epoch,submissions.accountScope().key]);
      if(identity!==key){identity=key;accountGeneration++;stopTutor();coaching.clear(true);}
      else coaching.checkReport();
      render();
    }}));
  const orbit=attachOrbit(v,context);
  let pointed,cursor;
  let reduced=false;
  const free={snapshot:()=>({mode:'docked'})};
  async function showTutor(){
    if(!emergence)return;
    tutor.show();
    if(!panel?.ready())await v.commands.executeCommand(viewId+'.focus',{preserveFocus:true});
    panel?.update();
  }
  let currentOpen, failedOpen, completedOpen, lastProof, openFailure, stagedOpen;
  let pendingClient, ownerEpoch=0, openingHost;
  const paired=()=>!!client && pairingUI.snapshot().state==='paired';
  function retireOpen(){
    stagedOpen?.abort();stagedOpen=undefined;
    currentOpen=failedOpen=completedOpen=openFailure=undefined;
  }
  const visibleSlug=()=>!(tutorial.snapshot()&&!tutorial.snapshot().paused)&&panel?.ready()&&state?.problem?.source==='kattis'&&!practice.hidden&&!practice.preparing&&
    !browsing&&!account&&!pairingUI.snapshot().open&&content?.hash&&content.selection===state.selection&&
    content.slug===state.problem.slug?content.slug:null;
  const modelScope=()=>[accountGeneration,state?.problem?.slug,state?.revision?.id,binding,ownerEpoch];
  const canChoose=()=>paired()&&!practice.hidden&&!practice.preparing&&ws.isTrusted&&!v.env?.remoteName;
  const provider=use(require('./models020').broker(v,context,canChoose,()=>{
    stopTutor();coaching.clear(true);catalogTicket++;models=modelChoice=undefined;void modelOptions(true);
  }));
  async function selectProvider(){
    if(!canChoose()||!await pairingUI.live())return;
    if(!enabled('ai')){
      if(await win.showInformationMessage('Enable AI coaching? Choosing a model sends no problem text.',{modal:true},'Enable')!=='Enable')return;
      await ws.getConfiguration('kattisEngine').update('ai',true,v.ConfigurationTarget.Global);
    }
    await provider.select();
  }
  function desktop(){
    const blocked=!paired()||practice.hidden||practice.preparing||!ws.isTrusted||v.env?.remoteName;
    return {setup:!blocked&&setupIntent&&setupIntent.until>Date.now()?{id:setupIntent.id,step:setupIntent.step}:null,failure:openFailure||null,open:blocked?null:visibleSlug(),failed:failedOpen||null,completed:completedOpen||null,
      profile:blocked?null:practice.dashboard.publicView()||null,
      route:!blocked&&enabled('ai')&&models?.enabled?provider.route(modelScope()):null,
      model:!blocked&&enabled('ai')&&models?.enabled?modelChoice?.model:null};
  }
  function onRequest(job){
    if(!client||!state)return;
    if(lastProof!==client){lastProof=client;trace?.info('paired protocol 18 · '+buildId)}
    if(!job){retireOpen();return}
    const {slug,id}=job;
    if(id===currentOpen||id===failedOpen)return;
    retireOpen();currentOpen=id;
    const cancel=stagedOpen=new AbortController();
    completedOpen=failedOpen=undefined;
    const local=client;
    const eligible=()=>currentOpen===id&&local===client&&pairingUI.snapshot().state==='paired'&&
      !practice.hidden&&!practice.preparing&&!account&&!dirty&&!busy&&!bound?.isDirty&&!active()?.isDirty&&
      !submissions.accountStatus().busy;
    void (async()=>{
      try{
        requireLocal(v);
        if(!eligible()||!/^[a-z0-9][a-z0-9-]{0,79}$/.test(slug))throw Error();
        if(!panel.ready())await v.commands.executeCommand(viewId+'.focus',{preserveFocus:true});
        if(!eligible())throw Error();
        const base=state, selection=base.generation+1;
        const problem={source:'kattis',slug,url:'https://open.kattis.com/problems/'+slug,version:null};
        const call=(stage,hash)=>local.api('/api/handoff',{id,slug,base:base.generation,stage,hash},22000,cancel.signal);
        if(state?.problem?.url!==problem.url||!content?.hash){
          openFailure='reader';
          const view=reader.validate(await call('read'),{problem,selection,generation:selection});
          if(!eligible()||base!==state||cancel.signal.aborted)throw Error();
          const next=await call('commit',view.hash);
          if(!eligible()||base!==state||cancel.signal.aborted||next.selection!==selection||next.problem.url!==problem.url) return;
          receive(next,false,view);
        }
        tutorial.pause(true);
        pairingUI.dismiss();
        browsing=false;openFailure=undefined;
        render();
        if(currentOpen===id)completedOpen=id;
      }catch{if(currentOpen===id){
        openFailure=dirty||active()?.isDirty||bound?.isDirty?'draft':openFailure||'busy';
        failedOpen=id;
      }}
    })();
  }
  const coaching=use(createCoach({v,submissions,summarize,bind,notify:()=>{panel?.update();},
    read:()=>({bound,client,state,current:!!current(),ai:enabled('ai'),still:reduced||ws.getConfiguration('workbench').get('reduceMotion')==='on',look:false,
      models,modelChoice,binding,accountGeneration,
      marker:marks[0],sample:summary?.sampleSuite?undefined:summary?.witness?.input})}));
  const bookTitle=()=>state?.problem?.source==='original'?catalog[state.problem.slug]?.title:content?.title;
  practice=use(require('./practice017').createPractice({v,context,notify:()=>render(),fail,select:selectPublic,runPersonal,
    end:()=>{stopTutor();stop()},read:()=>({client,state,bound,busy:busy||dirty,pending:loading?.work,title:bookTitle(),content,summary,
      get account(){return submissions.accountStatus()},owner:submissions.accountScope(),scope:accountGeneration,paired:wasPaired})}));
  function tutorView(docOverride){
    const hidden=practice.hidden,doc=active()||docOverride;
    const attempt=bound&&bound!==doc?undefined:practice.matched(doc);
    const measurement=attempt?practice.measured(doc):undefined;
    const problem=hidden?{source:'kattis',title:'Timed challenge',slug:'challenge'}:state?.problem;
    const blocks=hidden?hidden.page?.blocks:content?.blocks;
    const statement=blocks?.map(b=>b.text).join('\n')||(!hidden&&catalog[problem?.slug]?.summary)||'';
    return {client,state:hidden?{problem,generation:hidden.challenge.start,selection:hidden.challenge.start}:state,
      bound:attempt?doc:undefined,attempt:hidden&&attempt?{...attempt,slug:'challenge'}:attempt,
      accountScope:submissions.accountScope(),models,modelChoice,ai:enabled('ai'),hidden:!!hidden,statement,
      witness:measurement?.mismatch,passed:!!measurement?.evidence?.passed?.every(Boolean),checkKey:measurement?.checkKey,
      sample:practice.sample(doc)};
  }
  const classroom=use(require('./classroom018').createClassroom({v,context,notify:()=>panel?.update()}));
  tutor=use(require('./tutor017').createTutor({v,snapshot:tutorView,closeLesson:()=>classroom.close(),notify(){
    const c=tutor?.status();
    if(!c?.visible&&!c?.busy&&!c?.teaching)emergence=undefined;
    panel?.update();
  }}));
  async function fullHint(payload){
    if(practice.hidden?.challenge.expired)throw Error('Time is up. Reveal this challenge to continue.');
    if(emergence&&tutor.status().visible){tutor.show();return}
    if(!enabled('pet'))throw Error('Enable Companion in Kattnip settings, then choose Hint.');
    const doc=active(),base=state,hidden=practice.hidden?.challenge.id;
    if(!doc||!practice.matched(doc))throw Error('Open a saved C++ draft for this problem first.');
    const version=doc.version;
    if(!enabled('ai')){
      const yes=await win.showInformationMessage('Enable coaching in Kattnip?',{modal:true,
        detail:'Review the model, destination, problem and current file before sending. Enabling coaching sends nothing.'},'Enable and preview');
      if(yes!=='Enable and preview')return;
      await ws.getConfiguration('kattisEngine').update('ai',true,v.ConfigurationTarget.Global);
    }
    if(!models?.enabled)await modelOptions();
    if(models===null)await pendingModels;
    const attempt=practice.matched(doc);
    if(!attempt||doc!==active()||version!==doc.version||base!==state||hidden!==practice.hidden?.challenge.id)throw Error('The draft changed. Ask again.');
    practice.assist();emergence={id:attempt.id,doc,release:payload?.release===true};
    try{await tutor.hint()}finally{
      if(!tutor.status().visible&&!tutor.status().busy)emergence=undefined;
      render();
    }
  }
  // Stable while a marker survives a selection or a cancelled prompt. A new analysis
  // makes new marker objects even for the same line, so stale clicks cannot match.
  const idsByMark = new WeakMap();
  let nextMarkId = 0;
  function markerId(item) {
    if (!idsByMark.has(item)) idsByMark.set(item, String(++nextMarkId));
    return idsByMark.get(item);
  }
  function excerpt({start, end}) {
    // VS Code columns use UTF-16 offsets. Never include another line or a split surrogate.
    const line = bound.lineAt(start.line).text;
    if(!safe(line,64000))return;
    const slice = (left, right) => line.slice(left, right)
      .replace(/^[\udc00-\udfff]|[\ud800-\udbff]$/g, '');
    return {
      before: slice(Math.max(0, start.character - 42), start.character),
      token: slice(start.character, Math.min(end.character, start.character + 65)),
      after: slice(end.character, end.character + 42)
    };
  }
  function attention(side){
    const data=coaching.snapshot();
    const editor=win.activeTextEditor;
    if(!emergence||!bound||editor?.document!==bound||!enabled('pet')||free.snapshot().mode==='free'||!enabled('roam')){
      orbit.clear();
      return {...data,gaze:null,coach:{...data.coach,y:undefined}};
    }
    const selection=editor.selection;
    const marker=current()&&allMarks().includes(pointed)?pointed:undefined;
    // Initial activation and a collapsed selection caused by typing are quiet.
    // A deliberate caret move can follow the line even with no selected text.
    const chosen=marker?.range.start.line??(selection&&!selection.isEmpty?selection.start.line:
      cursor?.editor===editor?cursor.line:undefined);
    const reading=coaching.focusLine();
    const selected=direction(editor,chosen);
    if(reading!=null||data.coach.busy)data.gaze=null;
    else if(!dirty&&selected!=null&&(!data.gaze||marker))
      data.gaze={inspect:true,seq:chosen,y:selected};
    const line=reading??(data.gaze?.inspect?chosen:data.gaze?coaching.editLine():selection?.active?.line);
    orbit.sync(editor,line,side);
    return data;
  }
  let account, wasPaired = false;
  let setupIntent;
  function dispatchSetup(step){
    setupIntent={step,id:require('node:crypto').randomUUID(),until:Date.now()+5200};
    const sent=setupIntent;
    if(account){account.step='file';account.fallback=false;panel?.update();}
    setTimeout(()=>{
      if(sent===setupIntent){
        setupIntent=undefined;
        if(account&&step!=='return'){account.fallback=true;panel?.update();}
      }
    },5300).unref?.();
  }
  async function showAccount(continued=false) {
    try {
      const epoch=ownerEpoch;
      const info=await accountInfo(v,submissions.status());
      if(epoch!==ownerEpoch||practice.hidden)return;
      account={...info,step:continued===true?'file':'start',present:info.present||!!context.globalState?.get('kattnip.last021')};
      if(continued===true)dispatchSetup('guide');
      panel?.update();
      if (!panel?.ready()) await v.commands.executeCommand(viewId + '.focus');
    } catch(e) { fail(e); }
  }
  const pairingUI = invitations({v,context,request,showAccount,onAccountEvent(event,id){
    if(event==='unshare')practice.dashboard.unshare();
    if(event==='opened'&&setupIntent?.id===id)setupIntent=undefined;
  },desktop,onRequest,onModel(picker,lesson){
    if(picker)void selectProvider().catch(fail);
    void provider.process(client,lesson,modelScope);
  },update() {
    const paired = pairingUI.snapshot().state === 'paired';
    if (wasPaired && !paired){
      setupIntent=undefined;submissions.reset();
      ++ownerEpoch;retireOpen();lastProof=undefined;stopTutor();cancelCheck();
      if(bound)stop();coaching.clear(true);account=undefined;
      provider.cancel();practice.pause();practice.dashboard.unshare?.();models=modelChoice=undefined;
      loading?.abort();loading=content=undefined;clearInterval(pollTimer);
      client=state=undefined;
    }
    if(paired&&!client&&pendingClient&&!openingHost){
      const local=pendingClient, epoch=++ownerEpoch;
      openingHost=local.start().then(first=>{
        if(epoch!==ownerEpoch||pendingClient!==local||pairingUI.snapshot().state!=='paired')return;
        client=local;
        receive(first);practice.watch();void modelOptions();
        clearInterval(pollTimer);pollTimer=setInterval(poll,700);
      }).catch(e=>{if(epoch===ownerEpoch){disconnect();fail(e)}}).finally(()=>{openingHost=null});
    }
    wasPaired = paired;
    panel?.update();
  }});
  const runningVersions=()=>hostVersions(manifest.version,buildId,pairingUI.snapshot());
  const accountDiagnostic=()=>{
    const {inputKind,subjectMatch,usableSession}=submissions.loginDiagnostic();
    return {versions:runningVersions(),lastSignIn:{...submissions.previewLogin(),inputKind,subjectMatch,usableSession}};
  };
  function checkBlocked(personal=false){
    if(classroom.ownsDraft)return 'Return to draft to check your code.';
    const doc=active(),challenge=practice.hidden;
    if(!client||!challenge&&!state?.problem)return 'Pair and choose a problem first.';
    if(bound&&doc!==bound)return 'Return to the shared file or stop sharing to check this file privately.';
    if(!doc||doc.isClosed||doc.languageId!=='cpp')return 'Use a C++ file first.';
    if(!bound||context.globalStorageUri){
      if(!practice.matched(doc))return 'Use a C++ file first.';
    }
    if(bound&&(busy||!current()))return 'Waiting for the shared revision.';
    if(client.runnerReady===false)return 'Local checker unavailable.';
    if(practice.checking||runController)return 'Checking…';
    if(practice.preparing||challenge&&!challenge.content?.suite||!challenge&&!personal&&loading)return 'Reading samples.';
    if(challenge?.challenge.expired)return 'Time is up. Reveal this challenge to continue.';
    if(challenge&&personal)return 'Personal cases are unavailable during a challenge.';
    if(!challenge&&!bound&&state.problem.source!=='kattis')return 'Share this exercise before checking.';
  }
  function checkView(result){
    if(!result||!result.checkKey)return;
    const pair=result.mismatch||result.witness;
    const details=result.detail||'';
    const report={label:result.label,caseName:result.caseName,method:result.comparator||pair?.comparator,
      detail:safe(details,64000)?details:'Private or long output. Open the full report in Code.'};
    if(pair&&[pair.input,pair.expected,pair.observed].every(value=>safe(value,64000))){
      report.difference={input:pair.input,expected:pair.expected,actual:pair.observed};
    }
    return report;
  }
  function snapshot() {
    const editorSide=ws.getConfiguration('workbench.sideBar').get('location')==='right'?'left':'right';
    if(!paired())return {type:'state',buildId,lesson:tutorial.snapshot(),editorSide,connected:false,
      connection:pairingUI.snapshot(),versions:runningVersions(),settings:Object.fromEntries(keys.map(k=>[k,!!enabled(k)])),
      markers:[],problem:null,submission:null,revision:null,bound:false,identity:{},companion:free.snapshot(),coach:{},notice,challengePaused:!!practice.hidden};
    const problem = state?.problem;
    const selected=active(),mapped=practice.matched(selected);
    const conflict=bound&&selected&&selected!==bound;
    const revision=conflict||dirty?null:!bound&&mapped?{sha256:sha256(selected.getText())}:state?.revision;
    const e = !conflict && current() && practice.measured(selected)?.evidence;
    const details = enabled('details');
    const protect=text=>!text||safe(text,64000)?text:'Private details hidden. Use Full report in Code.';
    const issue = !conflict && !e && (!summary?.checkKey || practice.measured(selected)===summary) && summary?.detail;
    const extra=practice.fields(), common={...extra,
      checkDetail:protect(extra.checkDetail),localReport:checkView(!conflict&&practice.measured(selected)),classroomOpen:classroom.ownsDraft,checkBlocked:checkBlocked(),tutor:tutor.status(),emerged:!!emergence,
      type:'state',buildId,runnerReady:client?.runnerReady,lesson:tutorial.snapshot(),editorSide,connected:!!client,companion:free.snapshot(),
      settings:Object.fromEntries(keys.map(k=>[k,!!enabled(k)])),...(enabled('ai')?{models,modelChoice}:{})};
    if(extra.challenge)return {...common,library:[],markers:[],bound:false,file:extra.attemptName,coach:{},
      connection:{state:pairingUI.snapshot().state},notice:protect(notice),identity:{},checking:extra.privateCheck==='Checking…'};
    const identity=submissions.accountStatus(),link=pairingUI.snapshot();
    return {
      ...common,...attention(editorSide),versions:runningVersions(),
      ...practice.candidate(!bound&&!mapped&&!browsing&&!account?selected:undefined,state),
      differentFile:!!conflict,editedPrivately:!bound&&!!mapped&&!!selected?.isDirty,
      editorSide,
      connection:link, account:account?{...account,...identity,
        connectionInfo:accountConnection(identity,extra.dashboard,link,!!client,submissions.previewLogin())}:undefined,
      identity, companion:free.snapshot(),
      
      type: 'state', connected: !!client, runnerReady:client?.runnerReady, bound: !!bound, dirty, file: bound ? basename(bound.fileName) : '',
      browsing,problem: !browsing&&problem ? {source: problem.source, slug: problem.slug, url: problem.url,
        goal: problem.source==='original'?catalog[problem.slug]?.summary:undefined,
        title: problem.source === 'original' ? catalog[problem.slug]?.title || problem.slug
          : content?.title || problem.slug} : null,
      reader: content, sampleSuite:!!summary?.sampleSuite,
      checkIssue:conflict?'Return to the shared file or stop sharing to check this file privately.':
        problem?.source==='kattis'&&!e&&!(mapped&&summary?.waiting)&&!extra.privateCheck&&issue&&!summary.evidence?protect(summary.detail):undefined,
      revision: revision ? {sha256: revision.sha256, at: revision.at} : null,
      checking: summary?.label === 'Checking…'||extra.privateCheck==='Checking…',
      score: e ? {passed:e.passed.filter(Boolean).length, total:e.passed.length,
        witness:summary.witness&&Object.values(summary.witness).every(t=>safe(t,64000))?summary.witness:undefined, delta:summary.changes?.delta ?? null, recovered:summary.changes?.recovered ?? null,
        regressed:summary.changes?.regressed ?? null, label:summary.label, detail:protect(summary.detail)} : null,
      markers: current() ? allMarks().map(item => ({
        id:markerId(item), line:item.range.start.line+1, excerpt:excerpt(item.range),
        title:item.title, why:item.why,
        math:details ? item.math || '' : '', resource:details ? item.resource || '' : '',
        question:item.question || '', ai:item === aiMark
      })) : [],
      ...(enabled('ai') ? {models,modelChoice} : {}),
      settings: Object.fromEntries(keys.map(k => [k, !!enabled(k)])),
      submission: submissions.status(),
      notice: protect(notice || (problem?.source==='kattis'?'':issue) || '').slice(0,400)
    };
  }
  status.name = 'Kattnip';
  status.command = prefix + 'menu';

  function sharedDetails() {
    return [state.problem?.url || 'Choose a public Kattis problem in Chromium.',
      state.selectedAt && 'Selected ' + state.selectedAt,
      state.revision?.at && 'Shared ' + state.revision.at,
      state.revision && 'SHA-256 ' + state.revision.sha256,
      bound ? (dirty ? 'Local edits pending in ' : 'Sharing ') + bound.fileName : 'Following only. No buffer shared.'
    ].filter(Boolean).join('\n');
  }
  function render() {
    status.text = !client ? '$(debug-disconnect) Kattnip' : !state?.problem ? '$(radio-tower) Pick a problem' :
      (bound ? (dirty ? '$(sync~spin) ' : '$(broadcast) ') : '$(radio-tower) ') +
      (state.problem.source === 'kattis' ? 'Kattis · ' : '') + state.problem.slug +
      (dirty ? ' · pending' : state.revision ? ' · ' + state.revision.sha256.slice(0, 8) : '') +
      (summary && (!summary.checkKey||practice.measured()) ? ' · ' + summary.label : '');
    status.tooltip = !client ? 'Connect to Kattnip' :
      [sharedDetails(), practice?.measured()?.detail, 'Show Kattnip actions.'].filter(Boolean).join('\n');
    if(practice?.hidden){status.text='$(watch) Timed challenge';status.tooltip='Open the challenge'}
    status.show();

    panel?.update();
    for (const editor of win.visibleTextEditors)
      editor.setDecorations(decoration, editor.document === bound ? allMarks().map(m => m.range) : []);
  }
  function invalidate() {
    cursor=pointed=undefined;coaching.clear();
    clearTimeout(runTimer);
    runController?.abort();runTicket++; analysisTicket++; aiTicket++;
    marks = []; aiMark = summary = undefined; notice = '';
  }
  function stop() {
    casePanel?.dispose();
    binding++;
    clearTimeout(editTimer);
    pending = dirty = false;
    bound = prior = casesOpened = undefined;
    invalidate();
    render();
  }
  function disconnect(action='disconnect') {
    pairing++;
    ++ownerEpoch;retireOpen();lastProof=pendingClient=undefined;
    provider.cancel();practice.dashboard.unshare?.();stopTutor();cancelCheck();
    practice.pause();
    const done = pairingUI.reset(action);
    browsing=false;account = undefined; wasPaired = false;
    clearInterval(pollTimer);
    coaching.clear(true);
    submissions.reset();
    catalogTicket++; models = modelChoice = undefined;
    client = state = undefined;
    readProblem();
    stop();
    updates.fire(mirror);
    return done;
  }
  function receive(next, own = false, prepared) {
    if (state && state.generation >= next.generation) return;
    const changedProblem = state?.problem?.url !== next.problem?.url;
    const selected = changedProblem || next.selection !== state?.selection;
    const refreshed = !changedProblem && selected && state?.revision?.id === next.revision?.id &&
      state?.revision?.sha256 === next.revision?.sha256;
    if (selected) { if(!practice.hidden){stopTutor();practice.changed()} runController?.abort(); ++runTicket; prior = summary = undefined; }
    if (bound && !own && !refreshed) {
      stop();
      win.showInformationMessage('Shared context changed. Live sharing stopped. Your buffer is untouched.');
    }
    notice = '';
    if(next.problem?.url!==state?.problem?.url)coaching.clear(true);
    if(selected)browsing=false;
    state = next;
    if(selected && prepared){loading?.abort();loading=undefined;content=prepared}
    else if (selected) readProblem();
    updates.fire(mirror);
    render();
  }
  async function poll() {
    if (busy || polling || !paired() || !state || stagedOpen) return;

    const local = client;
    const since = state.generation;
    polling = true;
    try {
      const next = await local.call('get_state', {since});
      if(local===client&&local.refreshRunner&&(local.runnerReady===false||practice.hidden&&Date.now()-(local.runnerAt||0)>5000)){
        await local.refreshRunner();
        if(local===client)render();
      }
      if (client !== local || busy || state.generation !== since) return;
      if (next.generation !== since) return receive(next);
      await coaching.checkContext();
      if(client!==local || state.generation!==since)return;
      // Case edits in the browser do not increment the source generation.
      // Invalidate only the measured run we actually inspected.
      const measured = practice.measured();
      if (measured?.personalSuite) {
        let suite;
        try {
          ({suite} = await readCases(local,state.problem));
        } catch {
          // A stale result cannot be treated as current while the suite is unknown.
        }
        if (client === local && state.generation === since && measured === practice.measured() &&
            suite !== measured.personalSuite) {
          practice.changed();
          summary = prior = undefined;
          notice = suite === undefined ? 'Unable to verify personal cases. Run checks again.' :
            'Personal cases changed. Run checks again.';
          render();
        }
      }
    } catch (e) {
      if (client === local && !busy && state.generation === since) { disconnect('close'); fail(e); }
    } finally { polling = false; }
  }
  let connecting = false;
  async function connect(resume=false) {
    if (connecting) return;
    connecting = true;
    const ticket = ++pairing;
    try {
      if (!resume && !panel.ready() && win.registerWebviewViewProvider)
        await v.commands.executeCommand(viewId + '.focus');
      if (ticket !== pairing) return;
      if(!client&&!pendingClient){
        const key=await readSecret(v);
        if(ticket!==pairing)return;
        pendingClient=clientFactory(key);
        if(pendingClient instanceof Client)provider.attach(pendingClient,modelScope);
      }
      account=undefined;
      const stage=pairingUI.snapshot().state;
      if(resume)await pairingUI.invoke('state',pendingClient);
      else if(stage==='paired'||stage==='waiting')pairingUI.manage();
      else await pairingUI.invoke('issue',pendingClient);
      if(openingHost)await openingHost;
    } catch (e) {
      if (!resume && ticket===pairing) throw e;
    } finally { connecting = false; }
  }
  const ready = () => {
    if (!state?.problem) throw Error('Pair your browser and select a public Kattis problem in Chromium.');
  };
  async function useFile(invitation){
    ready();
    if(bound||practice.hidden||busy)throw Error('Stop sharing first.');
    const doc=active(),base=state,ticket=++binding;
    if(!doc||doc.languageId!=='cpp'||doc.uri.scheme!=='file')throw Error('Choose a saved C++ file first.');
    if(await practice.associate(doc,base,()=>ticket===binding&&!bound,invitation)){
      practice.changed();summary=undefined;notice='Associated privately. Live sharing is off.';render();
    }
  }
  async function bind() {
    ready();
    const doc = active(), base = state;
    if (!doc || doc.languageId !== 'cpp' || !['file', 'untitled'].includes(doc.uri.scheme))
      throw Error('Choose a local C++ file or untitled C++ buffer first.');
    if (busy) throw Error('A revision is in flight. Try again in a moment.');
    const version = doc.version, prompt = ++binding, live = enabled('liveChecks');
    if(!await practice.associate(doc,base,()=>prompt===binding)||prompt!==binding)return;
    const confirm = await win.showWarningMessage('Share this C++ buffer live?', {modal: true,
      detail: basename(doc.fileName) + '\n' + base.problem.url + '\n\nThis replaces the shared revision with the full buffer. ' +
      'Later edits sync locally until stopped, closed or the problem changes. ' +
      (live ? 'Live checks will compile and run this shared buffer inside the local sandbox when cases are available. ' : '') +
      'No AI requests or submissions. ' +
      'Use only for permitted practice.'}, 'Share live');
    if (confirm !== 'Share live' || prompt !== binding) return;
    if (live !== enabled('liveChecks')) throw Error('Live checks changed. Review sharing again.');
    if (state !== base || active() !== doc || doc.version !== version || doc.isClosed || busy)
      throw Error('The buffer or problem changed. Check the selection and retry.');
    stop();
    practice.changed();
    bound = doc;
    dirty = true;
    await publish();
  }
  async function publish() {
    if (!bound || !dirty) return;
    if (busy) { pending = true; return; }
    const doc = bound, base = state, local = client, version = doc.version;
    busy = true;
    render();
    try {
      const code = doc.getText();
      const declared=require('./attempt017').header(code);
      if(declared&&(base.problem.source!=='kattis'||base.problem.slug!==declared)||
         context.globalStorageUri&&doc.uri.scheme==='file'&&!practice.matched(doc))
        throw Error('Sharing stopped. Use From file or Change problem to resolve the Kattis ID. The previous checkpoint is unchanged.');
      if (Buffer.byteLength(code) > 64000) throw Error('The C++ buffer exceeds 64 KB.');
      const next = await local.call('push_revision', {base: base.generation, url: base.problem.url, code});
      if (local !== client) return;
      if (next.problem?.url !== base.problem.url || next.revision?.code !== code) throw Error('Revision mismatch.');
      receive(next, true);
      if (bound !== doc || doc.version !== version) return;
      dirty = false;
      if (summary?.waiting) summary = undefined;
      refresh();
    } catch (e) {
      if (local === client) { stop(); fail(e); }
    } finally {
      busy = false;
      render();
      if (pending) { pending = false; void publish(); }
    }
  }
  function changed({document, contentChanges}) {
    if(contentChanges?.length!==0){
      if(practice.changed(document))notice='Checks cancelled. The selected draft changed.';
      tutor.invalidate();
      if(document===emergence?.doc){stopTutor();notice='File changed. Use Hint to refresh.'}
      panel?.update();
    }
    if (document !== bound || contentChanges?.length === 0) return;
    let mismatch=false;
    try{
      const declared=require('./attempt017').header(document.getText());
      mismatch=declared&&(state.problem.source!=='kattis'||declared!==state.problem.slug);
    }catch{mismatch=true}
    if(mismatch){
      stop();notice='Sharing stopped. Use From file or Change problem to resolve the Kattis ID. The previous checkpoint is unchanged.';
      render();return;
    }
    dirty = true;
    invalidate();
    coaching.changed(contentChanges?.at(-1)?.range?.start?.line);
    render();
    clearTimeout(editTimer);
    editTimer = setTimeout(publish, 600);
  }
  function range(doc, item) {
    const i = item.line - 1;
    if (!Number.isInteger(i) || i < 0 || i >= doc.lineCount) return;
    const line = doc.lineAt(i);
    const start = (item.column || line.firstNonWhitespaceCharacterIndex + 1) - 1;
    const end = (item.endColumn || line.text.length + 1) - 1;
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end <= start || end > line.text.length) return;
    return {...item, range: new v.Range(i, start, i, end)};
  }
  async function analyze() {
    const ticket = ++analysisTicket;
    try {
      const result = await client.call('analyze_code', {code: state.revision.code});
      if (ticket !== analysisTicket || !current()) return;
      const specific = state.problem.source === 'original' ? notes(state.revision.code, state.problem.slug, true) : [];
      marks = [...specific, ...result.notes].map(item => range(bound, item)).filter(Boolean);
      render();
    } catch (e) { if (ticket === analysisTicket) fail(e); }
  }
  function refresh() {
    if (!current()) return;
    if (enabled('markers')) void analyze();
    if (enabled('liveChecks')) {
      clearTimeout(runTimer);
      runTimer = setTimeout(() => check(true).catch(fail), 1000);
    }
  }
  async function check(automatic = false, personalOnly = false) {
    const reason=checkBlocked(personalOnly);
    if(reason){
      if(!automatic&&reason!=='Checking…'){notice=reason;render()}
      return;
    }
    if(bound&&active()!==bound){
      if(!automatic)throw Error('Return to the shared file or stop sharing to check this file privately.');
      return;
    }
    if(!automatic&&(practice.hidden||!bound&&state?.problem?.source==='kattis'&&practice.matched())){
      summary=undefined;notice='';
      return practice.check(personalOnly);
    }
    if (automatic && !enabled('liveChecks')) return;
    if (summary?.label === 'Checking…') return;
    if (!current()) {
      if (state?.problem?.source !== 'kattis') throw Error('Share your buffer and wait for sync first.');
      summary = {label:'Unavailable', waiting:true, detail:bound?'Sync pending. Wait for the current revision.':'Start a draft or share this C++ file before running checks.'};
      render(); return;
    }
    const {problem, revision} = state;
    const doc=bound,version=doc.version,attempt=practice.matched(doc),owner=accountGeneration,selected=state;
    if(context.globalStorageUri&&doc.uri.scheme==='file'&&!attempt)throw Error('Reopen this saved file before checking.');
    if (personalOnly && problem.source !== 'kattis') throw Error('Choose a public practice problem first.');
    const ctl = runController = new AbortController();
    clearTimeout(runTimer);
    const ticket = ++runTicket;
    notice = '';
    summary = {label: 'Checking…', automatic, sampleSuite: !personalOnly && content?.suite};
    render();
    try {
      const local = client;
      const fresh = () => ticket === runTicket && current() && local === client && state===selected&&owner===accountGeneration&&
        active()===doc&&bound===doc&&doc.version===version&&attempt?.id===practice.matched(doc)?.id;
      if(local.refreshRunner)await local.refreshRunner();
      if(!fresh())return;
      if(local.runnerReady===false)throw Error('Local checker unavailable. Retry when it is ready.');
      const personal = problem.source === 'kattis';
      if (personal && !personalOnly) {
        if (loading) await loading.work;
        if (!fresh()) return;
        if (content?.suite||reader.preview(content)) {
          const measured = await reader.run(local,state,content,prior,ctl.signal);
          if (fresh()) {
            summary = practice.stamp(measured,doc,version,attempt,revision.sha256,owner,selected);
            if (measured.evidence) prior = measured.evidence;
          }
          return;
        }
      }
      const result=personal?await runPersonal(local,problem,revision,ctl.signal,fresh,personalOnly?'':content?.reason||'No published samples available.',prior):
        summarize(await local.api('/api/evaluate',{problem,revision},35000,ctl.signal),problem,revision,prior);
      if (fresh()&&result) {
        summary=practice.stamp(result,doc,version,attempt,revision.sha256,owner,selected);
        if(summary.evidence)prior=summary.evidence;
      }
    } catch (e) {
      if (ticket === runTicket && active()===doc && bound===doc && doc.version===version && selected===state)
        summary=practice.stamp({label:'Unavailable',detail:e.message},doc,version,attempt,revision.sha256,owner,selected);
    } finally { if (runController === ctl){runController=undefined;if(summary?.label==='Checking…')summary=undefined;} render(); }
  }
  async function explain() {
    if(!enabled('ai'))throw Error('Turn on AI in Kattnip settings to explain your selection. Each request needs approval.');
    await coaching.actions.explainLocal();
    if(!panel?.ready() && win.registerWebviewViewProvider)
      await v.commands.executeCommand(viewId+'.focus',{preserveFocus:true});
  }
  function description(item) {
    return [item.why, ...(enabled('details') ? [item.math, item.resource] : []), item.question]
      .filter(Boolean).join('\n\n');
  }
  function provideHover(doc, position) {
    if (doc !== bound || !enabled('hover') || !current()) return;
    const found = allMarks().filter(m => m.range.contains(position) && !m.range.end.isEqual(position));
    if (!found.length) return;
    const contents = found.map(m => new v.MarkdownString().appendText(m.title).appendMarkdown('\n\n')
      .appendText(description(m)));
    return new v.Hover(contents, found[0].range);
  }
  async function hint() {
    if (!current() || !allMarks().length) throw Error('No current markers. Check sharing and settings.');
    const item = await win.showQuickPick(allMarks().map(m => ({label: m.title,
      description: 'L' + (m.range.start.line + 1), m})), {title: 'Review a decision'});
    if (!item || !allMarks().includes(item.m)) return;
    const editor = await win.showTextDocument(bound);
    if (!allMarks().includes(item.m)) return;
    const {start, end} = item.m.range;
    editor.selection = new v.Selection(start, end);
    editor.revealRange(item.m.range);
    await answer(item.m.title, description(item.m));
  }
  async function jump(id) {
    if (!current()) return;
    const item = allMarks().find(m => markerId(m) === id);
    if (!item) return;
    const doc = bound, editor = await win.showTextDocument(doc);
    if (doc !== bound || !current() || !allMarks().includes(item)) return;
    editor.selection = new v.Selection(item.range.start, item.range.end);
    editor.revealRange(item.range, v.TextEditorRevealType?.InCenterIfOutsideViewport);
  }

  // Session-only unless a learner explicitly saves an archive in this profile.
  // Restores are local overrides so another profile cannot see a restored set.
  const restored=new Map();
  const caseStore=require('./attempt017').profile({v,context});
  function archive(slug,edit){
    if(!context.globalStorageUri)return;
    return caseStore.change(data=>{
      const rows=(data.caseArchives||[]).filter(x=>x.until>Date.now());
      const row=rows.find(x=>x.slug===slug);
      if(edit || rows.length!==(data.caseArchives||[]).length){
        data.caseArchives=edit?rows.filter(x=>x.slug!==slug):rows;
        if(edit?.cases?.length)data.caseArchives.push({slug,until:Date.now()+30*86400000,
          cases:edit.cases.map(({input,expected})=>({input,expected}))});
      }
      return row;
    });
  }
  function profileCases(slug,cases,until){
    if(cases.length>12||cases.some(c=>typeof c.input!=='string'||typeof c.expected!=='string'||!c.expected.trim()||
       Buffer.byteLength(c.input)>8192||Buffer.byteLength(c.expected)>3600))
      throw Error('Use up to 12 cases with at most 8192 input bytes and 3600 expected bytes each.');
    const digest=sha256(JSON.stringify(cases.map(c=>[c.input,c.expected])));
    return {cases,suite:cases.length?'kattis/'+slug+'/personal-v1/'+digest:null,until,privateSet:true};
  }
  async function readCases(local,problem,signal){
    const entry=restored.get(problem.slug);
    if(entry?.cases.length&&entry.until>Date.now())return entry;
    if(entry)restored.delete(problem.slug);
    return local.api('/api/practice-cases',{problem},7000,signal);
  }
  async function runPersonal(local,problem,revision,signal,fresh,reason,prior){
    const before=await readCases(local,problem,signal);
    if(!fresh())return;
    if(!before.suite)throw Error(reason?reason+' Add a personal case in Code to check your own example.':'No saved personal cases.');
    const body={problem,revision,suite:before.suite,...(before.privateSet?{privateCases:before.cases}:{})};
    const run=await local.api('/api/evaluate',body,35000,signal);
    if(!fresh())return;
    const after=await readCases(local,problem,signal);
    if(run.suite!==before.suite||after.suite!==before.suite||!!before.privateSet!==!!after.privateSet)
      throw Error('Personal cases changed. Run checks again.');
    return {...summarize(run,problem,revision,prior),personalSuite:run.suite};
  }
  function editCase(row,existing,slug){
    if(casePanel){casePanel.reveal();return}
    const nonce=require('node:crypto').randomBytes(20).toString('hex');
    const view=casePanel=win.createWebviewPanel('kattnip.case','Personal case · '+slug,
      {viewColumn:v.ViewColumn.Beside,preserveFocus:false},
      {enableScripts:true,enableCommandUris:false,localResourceRoots:[],retainContextWhenHidden:true});
    return new Promise(resolve=>{
      let closed=false;
      const finish=(answer,close=true)=>{
        if(closed)return;
        closed=true;casePanel=undefined;
        if(close)view.dispose();
        resolve(answer);
      };
      view.onDidDispose(()=>finish(undefined,false));
      view.webview.onDidReceiveMessage(d=>{
        if(!d||!['save','remove','cancel'].includes(d.op))return;
        if(d.op==='cancel'||d.op==='remove'&&!existing)return finish();
        finish(d);
      });
      // Initial values are assigned as plain text. Preserve untouched CRLF as well as tabs.
      const values=JSON.stringify([row.input,row.expected]).replaceAll('<','\\u003c');
      view.webview.html=`<!doctype html><html lang="en"><head><meta charset="utf-8">
        <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; form-action 'none'; base-uri 'none'">
        <meta name="viewport" content="width=device-width,initial-scale=1">
        <style nonce="${nonce}">
        *{box-sizing:border-box}body{max-width:42rem;margin:24px auto;padding-inline:clamp(12px,5vw,24px);font:16px/1.55 var(--vscode-font-family,sans-serif);background:var(--vscode-editor-background);color:var(--vscode-foreground)}
        h1{font-size:1.45em}label{display:block;margin:16px 0 6px}textarea{width:100%;display:block;tab-size:4;resize:vertical;border:1px solid var(--vscode-input-border,#777);border-radius:8px;padding:10px;background:var(--vscode-input-background);color:var(--vscode-input-foreground);font:15px/1.5 var(--vscode-editor-font-family,monospace)}
        output{display:block;margin-block:12px}section{display:flex;flex-wrap:wrap;gap:8px}button{font:inherit;min-height:42px;padding:5px 14px;border:0;color:inherit;background:none;cursor:pointer;border-radius:10px}button:hover{text-decoration:underline}
        #save{background:var(--vscode-button-background);color:var(--vscode-button-foreground)}#remove{margin-block:20px;color:var(--vscode-errorForeground)}:focus-visible{outline:2px solid var(--vscode-focusBorder);outline-offset:2px}
        </style></head><body><h1>Personal case</h1>
        <p>Local checks only. Paste the exact text, including blank lines and tabs.</p>
        <label for="input">Input</label><textarea id="input" rows="6" spellcheck="false" wrap="off"></textarea>
        <label for="expected">Expected output</label><textarea id="expected" rows="4" spellcheck="false" wrap="off"></textarea>
        <output role="status"></output><section><button id="save">Save case</button><button id="cancel">Cancel</button></section>
        ${existing?'<button id="remove">Remove case…</button>':''}
        <script nonce="${nonce}">
        const api=acquireVsCodeApi(),q=id=>document.getElementById(id);
        const original=${values},fields=[q('input'),q('expected')];
        fields.forEach((f,i)=>f.value=original[i]);
        const start=fields.map(f=>f.value);
        q('cancel').onclick=()=>api.postMessage({op:'cancel'});
        if(q('remove'))q('remove').onclick=()=>api.postMessage({op:'remove'});
        q('save').onclick=()=>{
          const [input,expected]=fields.map((f,i)=>f.value===start[i]?original[i]:f.value);
          const size=t=>new TextEncoder().encode(t).length;
          if(!expected.trim()||size(input)>8192||size(expected)>3600){
            document.querySelector('output').textContent='Provide expected output. Limit input to 8192 UTF-8 bytes and expected output to 3600.';return
          }
          api.postMessage({op:'save',input,expected});
        };
        document.onkeydown=e=>{if(e.key==='Escape'&&!e.isComposing)q('cancel').click()};
        fields[0].focus();
        </script></body></html>`;
    });
  }
  async function browser(cases) {
    ready();
    const base = state, {problem} = base;
    if (problem.source !== 'kattis') throw Error('Choose a public Kattis problem to edit personal cases.');
    if (!cases)return openExternal(v,problem.url);
    const local=client;
    const before=await readCases(local,problem);
    const backup=archive(problem.slug);
    const choose=await win.showQuickPick([{label:'Add case',index:-1},
      ...before.cases.map((row,index)=>({label:'Edit case '+(index+1),index})),
      ...(before.cases.length?[{label:'Run saved personal cases',op:'run'}]:[]),
      ...(context.globalStorageUri&&before.suite?[{label:'Save a private copy for 30 days',description:'This Code profile only',op:'save'}]:[]),
      ...(backup&&(!before.privateSet||JSON.stringify(before.cases)!==JSON.stringify(backup.cases))?[{label:'Restore private cases',description:backup.cases.length+' in this profile',op:'restore'}]:[]),
      ...(backup?[{label:'Delete private copy',op:'delete'}]:[])],
      {title:'Personal cases · '+problem.slug+(before.privateSet?' · restored in this window':' · hub session')});
    if(!choose)return;
    const valid=()=>base===state&&local===client&&!practice.hidden;
    if(!valid())throw Error('Problem changed. Reopen cases.');
    if(choose.op){
      if(choose.op==='run')return check(false,true);
      const restore=choose.op==='restore',save=choose.op==='save';
      const detail=save?(backup?'Replace the previous private backup? ':'')+'Keep these inputs and expected outputs in this profile for 30 days. Session edits will not change the backup.':
        restore?'Use the saved cases in this window until it closes or the copy expires. Hub cases stay unchanged.':
        'Forget the copy in this profile and stop using restored cases here. Hub cases stay unchanged.';
      const yes=await win.showWarningMessage(choose.label+'?',{modal:true,detail},choose.label);
      if(yes!==choose.label)return;
      const current=await readCases(local,problem);
      if(!valid()||current.suite!==before.suite||JSON.stringify(backup)!==JSON.stringify(archive(problem.slug)))
        throw Error('Cases or problem changed. Reopen cases.');
      if(restore)restored.set(problem.slug,profileCases(problem.slug,backup.cases,backup.until));
      else {
        archive(problem.slug,save?before:true);
        if(!save)restored.delete(problem.slug);
        else if(current.privateSet)restored.set(problem.slug,profileCases(problem.slug,current.cases,archive(problem.slug).until));
      }
      practice.changed();cancelCheck();summary=undefined;
      notice=save?'Private copy saved for 30 days.':restore?'Private cases restored in this window.':'Private copy deleted.';
      render();return;
    }
    const casesCopy=before.cases.slice();
    const initial=casesCopy[choose.index]||{input:'',expected:''};
    const edited=await editCase(initial,choose.index>=0,problem.slug);
    if(!edited)return;
    if(!valid())throw Error('Problem changed. Reopen cases.');
    if(edited.op==='remove'){
      const yes=await win.showWarningMessage('Remove this saved case?',{modal:true},'Remove case');
      if(yes!=='Remove case')return;
      casesCopy.splice(choose.index,1);
    }else{
      const {input,expected}=edited;
      if(typeof input!=='string'||typeof expected!=='string'||input.includes('\0')||expected.includes('\0'))
        throw Error('Use plain text without NUL characters.');
      casesCopy[choose.index<0?casesCopy.length:choose.index]={input,expected};
      profileCases(problem.slug,casesCopy,before.until);
    }
    if(base!==state||local!==client||practice.hidden)throw Error('Problem changed. Reopen cases.');
    if(JSON.stringify(casesCopy.map(c=>[c.input,c.expected]))===JSON.stringify(before.cases.map(c=>[c.input,c.expected])))return;
    if(before.privateSet){
      if(before!==restored.get(problem.slug)||before.until<=Date.now())throw Error('Reopen cases before editing.');
      if(casesCopy.length)restored.set(problem.slug,profileCases(problem.slug,casesCopy,before.until));
      else restored.delete(problem.slug);
    }else await local.api('/api/practice-cases',{problem,cases:casesCopy,base:before.suite});
    if(!valid())return;
    practice.changed();
    clearTimeout(runTimer);runController?.abort();runTicket++;
    summary=undefined;casesOpened=bound;notice=(before.privateSet&&!casesCopy.length?'Restored list empty. Hub cases are active again.':'Personal cases saved for this session.')+
      (backup?' Private backup unchanged. Save again to replace it.':'');render();
  }
  async function statement() {
    ready();
    const {problem} = state;
    if (problem.source === 'kattis') return browser(false);
    const task = catalog[problem.slug];
    if (!task) throw Error('This task has no local statement.');
    const choice=await win.showInformationMessage(task.title,{modal:true,
      detail:[task.statement,task.limits,'Input\n'+task.sample.input,'Expected output\n'+task.sample.output].join('\n\n')},
      'Copy sample input','Copy output');
    if(choice)await v.env.clipboard.writeText(choice==='Copy sample input'?task.sample.input:task.sample.output);
  }

  async function selectPublic(slug,doc){
    if(!client||!state||dirty||busy||practice.hidden||!/^[a-z0-9][a-z0-9-]{0,79}$/.test(slug))throw Error('Check the active problem and connection.');
    const base=state,local=client,scope=accountGeneration,url='https://open.kattis.com/problems/'+slug;
    const next=await local.call('select_problem',{base:base.generation,url,refresh:true});
    if(local!==client||scope!==accountGeneration||next.problem?.url!==url)return;
    if(doc&&active()!==doc)throw Error('Active file changed while opening. Reopen From file.');
    account=undefined;
    pairingUI.dismiss();
    receive(next);await loading?.work;
    if(state?.selection!==next.selection||local!==client)return;
    if(!content?.hash)throw Error(content?.reason||'Public statement unavailable. Choose the problem again.');
  }
  async function chooseProblem(){
    if (!client) throw Error('Connect the reader first.');
    const base=state,local=client;
    const choice=await win.showQuickPick([
      {label:'From file…',file:true,description:'Reopen an existing C++ file'},
      {label:'Open Kattis…',description:'Public problem ID or URL'}
    ],{title:'Open a problem'});
    if (!choice) return;
    if(base!==state||client!==local||dirty||busy)throw Error('The shared context changed or has a pending edit. Check it and retry.');
    if(choice.file)return practice.fromFile();
    let url = choice.url;
    if (!url) {
      const pattern = /^(?:https:\/\/open\.kattis\.com\/problems\/)?([a-z0-9][a-z0-9-]{0,79})\/?$/;
      const input = await win.showInputBox({title:'Open Kattis problem', placeHolder:'hello',
        validateInput:s => pattern.test(s.trim()) ? null : 'Enter a public problem ID or canonical URL.'});
      if (!input) return;
      const match = pattern.exec(input.trim());
      if (!match) throw Error('Use a public practice URL or ID.');
      url = 'https://open.kattis.com/problems/' + match[1];
    }
    if (base !== state || local !== client || dirty || busy)
      throw Error('The shared context changed or has a pending edit. Check it and retry.');
    const next = await local.call('select_problem', {base:base.generation, url, ...(url.startsWith('https://')?{refresh:true}:{})});
    if (local === client && next.problem?.url === url) receive(next);
  }

  async function menu() {
    if (!paired()||!await pairingUI.live()) return connect();
    const base = state;
    const ids = ['sidebar', 'problem', 'statement', 'follow', 'pull', bound ? 'stop' : 'bind', 'inspect', 'check', 'review', 'hint', 'explain', 'web', 'settings', 'disconnect'];
    if (base.problem?.source === 'kattis') ids.splice(3, 0, 'cases', 'submit', 'verdict');
    const entries = ids.filter(id => id !== 'explain' || enabled('ai')).map(id => ({
      label: manifest.contributes.commands.find(c => c.command === prefix + id).title, id
    }));
    const choice = await win.showQuickPick(entries, {title: state.problem?.slug || 'Select a problem in Chromium'});
    if (!choice) return;
    if (state !== base && !['stop', 'disconnect', 'settings'].includes(choice.id))
      throw Error('The shared revision changed. Reopen the Kattnip menu.');
    return actions[choice.id]();
  }
  async function authenticate(kind){
    if(submissions.accountStatus().busy)return;
    account ||= {present:false};
    try{await submissions.connectAccount(kind)}
    catch{/* The host publishes one actionable error next to Connect. */}
    finally{
      if(account&&submissions.accountStatus().credentialsAccepted)account.step='done';
      panel?.update();
      if(!panel?.ready())await v.commands.executeCommand(viewId+'.focus');
    }
  }
  const actions = {menu, connect, account:showAccount, bind, useFile, insertCpp:()=>require('./cpp20').insert(v,doc=>!bound&&practice.matched(doc)), stop, check, hint, explain, disconnect,
    preflight:()=>require('./preflight019').show(v,context,client,busy||dirty||practice.preparing||submissions.accountStatus().busy),
    classroom:()=>act('classroom'),tutorShow:()=>showTutor(),
    folder:()=>practice.folder(),fromFile:()=>practice.fromFile(),changeMapping:()=>practice.fromFile(true),draft:async()=>{
      if(await practice.draft()){if(summary?.waiting)summary=undefined;notice='';render()}
    },
    challenge:()=>practice.start(),coachHint:()=>fullHint(),dismissPet:()=>{stopTutor();render()},
    accountContinue:()=>dispatchSetup('guide'),
    accountDownload:()=>dispatchSetup('file'),
    accountBack:()=>{setupIntent=undefined;if(account){account.step='start';account.fallback=false;panel.update();}},
    accountConnect: () => authenticate('existing'),
    accountManual: () => authenticate('guided'),
    accountChoose: () => authenticate('choose'),
    accountRefresh: () => authenticate('refresh'),
    versionPreview: () => previewCopy(v,'Kattnip versions · preview',runningVersions),
    accountDiagnostic: () => previewCopy(v,'Kattnip versions and last sign-in · preview',accountDiagnostic),
    accountUnlink: () => {setupIntent=undefined;practice.dashboard.handle('dashboardClear');return submissions.unlink();},
    accountImport: () => submissions.importProfile(),
    accountWeb: () => act('openSetup'),
    accountProfile: () => act('openProfile'),
    accountCancel: () => submissions.cancel(),
    importObservation: () => submissions.importObservation(),
    clearObservation: () => submissions.clearObservation(),
    importVerdict: () => submissions.importVerdict(),
    openReceipt: () => submissions.openReceipt(),
    refreshModels: () => modelOptions(true),selectProvider,
    coachDiagnosis: () => coaching.actions.coachDiagnosis(),
    coachReproduce: () => coaching.actions.coachReproduce(),
    coachCancel: () => coaching.actions.coachCancel(),
    sidebar: () => v.commands.executeCommand(viewId + '.focus'),
    statement, problem: chooseProblem, cases: () => browser(true),
    checkPersonal: () => check(false,true), cancelCheck:()=>{practice.changed();cancelCheck();render()},
    submit: () => submissions.openSubmit(), submitDirect: () => submissions.submit(), verdict: () => submissions.refresh(),
    inspect: () => {
      ready();
      const result=practice.measured();
      if(result)return answer(result.label,basename(result.doc.fileName)+' · '+result.digest.slice(0,8)+'\n'+result.detail);
      return answer('Shared snapshot · ' + state.problem.slug, sharedDetails());
    },
    follow: async () => {
      ready();
      const base = state;
      const doc = await ws.openTextDocument(mirror);
      if (state !== base) throw Error('Shared revision changed. Retry Follow.');
      await win.showTextDocument(doc, {viewColumn: v.ViewColumn.Beside, preview: false});
    },
    pull: async () => {
      if (!state?.revision) throw Error('No source shared yet.');
      const base = state;
      const doc = await ws.openTextDocument({language: 'cpp', content: base.revision.code});
      if (state !== base) throw Error('Shared revision changed. Request a fresh copy.');
      await win.showTextDocument(doc, {preview: false});
    },
    web: async () => {
      ready();
      if(state.problem.source!=='kattis')throw Error('Only public Kattis problems have a shareable link.');
      await v.env.clipboard.writeText(state.problem.url);
      win.showInformationMessage('Copied the official Kattis problem link.');
    },
    review: () => {
      const result=practice.measured();
      return result?.detail?answer(result.label,(practice.hidden?'Timed challenge':basename(result.doc.fileName))+' · '+result.digest.slice(0,8)+'\n'+result.detail):
        win.showInformationMessage(checkBlocked()||'Run local checks first.');
    },
    settings: () => v.commands.executeCommand('workbench.action.openSettings', '@ext:local-practice.kattis-engine')
  };
  async function act(id,payload={}) {
    if(id==='stop')return stop();
    const initialBinding=binding;
    if(['accountContinue','accountDownload','accountBack'].includes(id)&&!account)return;
    if(id==='returnDraft')return classroom.returnToDraft();
    if(classroom.ownsDraft&&['draft','bind','useFile','fromFile','changeMapping'].includes(id))
      throw Error('Return to draft before choosing another file.');
    if(id==='lessonSave')return tutorial.save(payload.state);
    if(id==='lessonPause'||id==='lessonResume')return tutorial.pause(id==='lessonPause');
    if(!['connect','sidebar','disconnect','about','settings','preflight','menu','closePair','newCode','cancelCode','copyCode','versionPreview','accountUnlink','accountCancel','cancelCheck','challengeRetry','challengeEnd','practiceList','coachCancel'].includes(id)){
      if(!paired()||!(await pairingUI.live())||!paired())throw Error('Connect the browser and this Code window first.');
    }
    if(['bind','useFile'].includes(id)&&binding!==initialBinding)return;
    if(notice){notice='';panel?.update()}
    if(practice.hidden&&!['connect','cancelCode','newCode','copyCode','closePair','challengeEnd','challengeRetry','about','menu','sidebar','settings','check','cancelCheck','disconnect','coachHint',
      'review','tutorCancel','tutorAsk','tutorReveal','tutorShow','dismissPet','petFree','petDock','petReset','petLeft','petRight','petDown','petUp','refreshModels'].includes(id))
      throw Error('End and reveal the challenge before leaving this attempt.');
    if(practice.hidden&&id==='menu')return actions.sidebar();
    if(id==='useFile')return useFile(payload.candidateKey);
    if(id==='challengeEnd')return practice.finish('reveal');
    if(id==='challengeRetry')return practice.retry();
    if(id==='challenge')return practice.start(payload.minutes);
    if(id==='dashboard'||id==='resumePractice'){browsing=id==='dashboard';render();return}
    if(id==='about')return openExternal(v,'https://manimarami.com/');
    if(id==='dashboardProblem'&&practice.dashboard.allows(payload.slug))return selectPublic(payload.slug);
    if(['dashboardLink','dashboardShare','dashboardImport','dashboardClear'].includes(id))return practice.dashboard.handle(id,payload);
    if(id==='classroom'){
      const lesson=tutor.lesson();
      if(!lesson)throw Error('Find a supported local difference first.');
      const version=lesson.doc.version,selected=state?.selection,local=client;
      return classroom.open({...lesson,problem:bookTitle()||'Kattis',current:()=>lesson.current()&&local===client&&
        selected===state?.selection&&!lesson.doc.isClosed&&version===lesson.doc.version&&enabled('ai')});
    }
    if(id==='tutorShow')return showTutor();
    if(id==='tutorCancel')return tutor.cancelQuestion();
    if(id==='tutorAsk'&&typeof payload.text==='string'&&payload.text.length<=1200)return tutor.ask(payload.text);
    if(id==='tutorReveal'&&Number.isSafeInteger(payload.index))return tutor.reveal(payload.index);
    if(id==='coachHint')return fullHint(payload);
    if(id==='dashboardProblem'||id==='tutorAsk'||id==='tutorReveal')return;
    if(id==='openProfile'){
      requireLocal(v);
      const url=submissions.profileURL();
      return openExternal(v,url||'https://open.kattis.com/');
    }
    if(id==='accountReview'){
      account=undefined;
      if (pairingUI.snapshot().state==='waiting') await pairingUI.invoke('cancel');
      pairingUI.dismiss();
      return;
    }
    if(id==='closePair'){
      if (account) {submissions.cancel();account=undefined;dispatchSetup('return');panel.update();}
      else pairingUI.dismiss();
      return;
    }
    if(id==='cancelCode')return pairingUI.invoke('cancel');
    if(id==='newCode')return pairingUI.invoke('new');
    if(id==='copyCode')return pairingUI.copy();
    if(id==='personalConfiguration')return openExternal(v,'https://open.kattis.com/download/kattisrc');
    if(id==='openSetup'||id==='practiceList'){
      requireLocal(v);
      return openExternal(v,'https://open.kattis.com/' + (id==='openSetup'?'info/submit':'problems'));
    }
    if(Object.hasOwn(coaching.actions,id))return coaching.actions[id]();
    return actions[id]();
  }
  panel = sidebar(v, context, {authorized:async()=>paired()&&await pairingUI.live(),snapshot, jump, fail, act, modelOptions, chooseModel,
    motion:value=>{reduced=value;},
    press:()=>{}, release:(_id,clicked)=>clicked&&showTutor(),
    profileProblem:slug=>{
      const row=submissions.accountStatus().profile?.rows.find(r=>r.slug===slug);
      if(row){requireLocal(v);return openExternal(v,row.url);}
    },
    spot:id=>{
      pointed=typeof id==='string'&&current()?allMarks().find(m=>markerId(m)===id):undefined;
      panel?.update();
    },
    hidden:()=>{cursor=pointed=undefined;orbit.clear();coaching.clear()},
    toggle: key => ws.getConfiguration('kattisEngine').update(key, !enabled(key), v.ConfigurationTarget.Global)
  });
  for (const name of Object.keys(actions))
    use(v.commands.registerCommand(prefix + name, async () => { try { await act(name); } catch (e) { fail(e); } }));
  use(ws.registerTextDocumentContentProvider('kattis-engine', {
    onDidChange: updates.event,
    provideTextDocumentContent: uri => uri.toString() === mirror.toString() ?
      (state?.revision?.code ?? '// Waiting for a shared revision.') : ''
  }));
  use(v.languages.registerHoverProvider({language: 'cpp'}, {provideHover}));
  use(ws.onDidChangeTextDocument(changed));
  use(ws.onDidCloseTextDocument(doc => {
    if(practice.changed(doc))notice='Checks cancelled. The draft was closed.';
    if(doc===emergence?.doc)stopTutor();
    if(doc===bound)stop();else panel?.update();
  }));
  if(ws.onDidSaveTextDocument)use(ws.onDidSaveTextDocument(()=>{tutor.invalidate();panel?.update()}));
  use(ws.onDidChangeConfiguration(event => {
    if(event.affectsConfiguration('workbench.sideBar'))panel?.update();
    if (!event.affectsConfiguration('kattisEngine')) return;
    if(event.affectsConfiguration('kattisEngine.ai')){stopTutor();coaching.clear(true);void modelOptions();}
    if (event.affectsConfiguration('kattisEngine.markers')) {
      marks = []; analysisTicket++;
      if (enabled('markers') && current()) void analyze();
    }
    if (!enabled('ai')) { provider.cancel(); catalogTicket++; aiTicket++; aiMark = undefined; models = modelChoice = undefined; }
    if (event.affectsConfiguration('kattisEngine.liveChecks')) {
      clearTimeout(runTimer);
      if (enabled('liveChecks') && current()) runTimer = setTimeout(() => check(true).catch(fail), 1000);
      if (!enabled('liveChecks') && summary?.automatic) {
        runController?.abort();runTicket++;
        summary = undefined;
      }
    }
    render();
  }));
  if(win.onDidChangeTextEditorVisibleRanges)
    use(win.onDidChangeTextEditorVisibleRanges(e=>{if(e.textEditor.document===bound){coaching.moved();panel?.update()}}));
  use(win.onDidChangeVisibleTextEditors(()=>{coaching.moved();render();}));
  use(win.onDidChangeActiveTextEditor(editor => {
    aiTicket++;
    if(editor&&emergence&&editor.document!==emergence.doc)stopTutor();
    tutor.invalidate();
    if(practice.focused(editor?.document))notice='Checks cancelled. The active file changed.';
    cursor=pointed=undefined;coaching.moved(editor);panel?.update();
    if (casesOpened && editor?.document === casesOpened && bound === casesOpened) {
      casesOpened = undefined;
      if (enabled('liveChecks') && current()) {
        clearTimeout(runTimer);
        runTimer = setTimeout(() => check(true).catch(fail), 1000);
      }
    }
  }));
  use(win.onDidChangeTextEditorSelection(e=>{
    aiTicket++;
    const editor=e?.textEditor;
    if(!bound||editor?.document!==bound||editor!==win.activeTextEditor||!enabled('pet'))return;
    const line=editor.selection?.active?.line;
    if(!Number.isInteger(line)||dirty||coaching.editLine()!=null)return;
    cursor={editor,line};panel?.update();
  }));
  const close = () => pairingUI.reset();
  use({dispose() { void close(); clearTimeout(editTimer); clearTimeout(runTimer); clearInterval(pollTimer);
    loading?.abort();runController?.abort();loading=undefined;
    pairing++; binding++; analysisTicket++; aiTicket++; runTicket++; bound = client = state = undefined; }});
  render();
  if (context.workspaceState?.get('paired015')===true) void connect(true);
  return {poll, publish, snapshot, close, sidebarReady: panel.ready};
}

let instance;
module.exports = {activate: context => { instance = attach(require('vscode'), context); },
  deactivate: () => instance?.close(), attach, summarize};
