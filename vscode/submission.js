'use strict';
// Only the local desktop extension host sends a submission. The webview never supplies
// a filename, destination, source, problem slug, credential or arbitrary submission ID.
// Wire compatibility: https://github.com/Kattis/kattis-cli/blob/master/submit.py
const fs = require('node:fs');
const https = require('node:https');
const {randomBytes} = require('node:crypto');
const {setTimeout: delay} = require('node:timers/promises');
const {sha256} = require('./client');

const {LoginError,accountReport,domain,origin,local,accountKey,fingerprint,homeConfig,readAccount,parseConfig,verifyLogin,
  fileStamp,choose,ownerFile,parseProfile,credentialKey,savedAccount,guidedInput,vaultError}=require('./account015');
const {openExternal}=require('./external016');
const {receiptBase,uncertain,manual,uploadID,parseManual,setResult,poll,receiptStore,verdicts,parseObservation}=require('./receipts015');
const {changed,mapped,capture,journal,retryAfter,workspace}=require('./upload017');
const stale='The Kattis account changed or expired. Reconnect before continuing.';
const allowed=new Set(['/login','/login/','/login/email','/login/email/','/submit','/submit/']);
const installed=require('./package.json').version;
const contact='https://github.com/Denoax';
let nextAt=0;
// No redirects, shell, filesystem staging, response logging or retries.
function send({route, headers, body, signal, received}) {
  // Open terms §6 + robots disallow automatic access to /users and /submissions.
  // No user, server or webview input can lift this restriction.
  if(!allowed.has(route)||!body||signal?.aborted)
    return Promise.reject(Error('Unsupported Kattis request.'));
  // All actions are user-triggered. Decline a burst rather than queue an approved upload.
  if(Date.now()<nextAt)return Promise.reject(new LoginError('rate'));
  nextAt=Date.now()+600;
  return new Promise((resolve, reject) => {
    const req = https.request({hostname:domain, port:443, path:route, method:body ? 'POST' : 'GET',
      agent:false, signal, rejectUnauthorized:true, headers:{'User-Agent':`Kattnip-VSCode/${installed} (contact: ${contact})`,
        ...headers, ...(body ? {'Content-Length':body.length} : {})}}, res => {
      received?.(res.statusCode,!!res.headers?.['x-robots-tag']);
      if (res.statusCode===429 || res.headers?.['retry-after']) {
        const value=res.headers?.['retry-after'];
        const until=/^\d{1,10}$/.test(value)?Date.now()+Number(value)*1000:Date.parse(value);
        nextAt=Math.max(nextAt,Number.isFinite(until)?until:Date.now()+60000);
      }
      const chunks = [];
      let size = 0;
      res.on('error', reject);
      res.on('data', chunk => {
        size += chunk.length;
        if (size > 1024 * 1024) return res.destroy(new LoginError('oversized'));
        chunks.push(chunk);
      });
      res.on('end', () => resolve({code:res.statusCode, headers:res.headers, text:Buffer.concat(chunks).toString('utf8')}));
    });
    const timer = setTimeout(() => req.destroy(new LoginError('timeout')), 15000);
    req.on('error', reject);
    req.on('close', () => clearTimeout(timer));
    req.end(body);
  });
}

function upload(slug, code, cookie, route='/submit') {
  const boundary = '---kattis-' + randomBytes(18).toString('hex');
  const fields = {submit:'true', submit_ctr:'2', script:'true', problem:slug, language:'C++'};
  let payload = '';
  for (const [key, value] of Object.entries(fields))
    payload += '--' + boundary + '\r\nContent-Disposition: form-data; name="' + key + '"\r\n\r\n' + value + '\r\n';
  payload += '--' + boundary + '\r\nContent-Disposition: form-data; name="sub_file[]"; filename="' + slug +
    '.cpp"\r\nContent-Type: application/octet-stream\r\n\r\n';
  return {route, headers:{Cookie:cookie, 'Content-Type':'multipart/form-data; boundary=' + boundary},
    body:Buffer.concat([Buffer.from(payload),code,Buffer.from('\r\n--'+boundary+'--\r\n')])};
}

async function limited(req) {
  if(Date.now()<nextAt&&!['/submit','/submit/'].includes(req.route)){
    const ms=nextAt-Date.now();
    if(ms>2000)throw new LoginError('rate');
    await delay(ms+5,undefined,{signal:req.signal});
  }
  return send(req);
}

function problemOf(view) {
  const p = view.state?.problem;
  if (!view.client || view.hidden || p?.contest || p?.assignment || p?.source !== 'kattis' || !/^[a-z0-9][a-z0-9-]{0,79}$/.test(p.slug) ||
      p.url !== origin + '/problems/' + p.slug) return null;
  return p;
}

function createSubmission({v,context,snapshot,notify,buildId},dependencies={}) {
  // Injected test transports run entirely off-network. HTTPS itself rejects all status URLs.
  const transport=dependencies.request||limited,wait=dependencies.wait||delay;
  let diag={stage:'idle',reason:'idle',statusClass:null,sends:0};
  const diagnostic=()=>({...diag});
  const emptyTrace=()=>({
    buildId:typeof buildId==='string'&&/^[0-9a-f]{16}$/.test(buildId)?buildId:'unknown',
    inputKind:'unknown',route:'unknown',stage:'idle',outcome:'idle',duration:'under-1s',
    status:null,restricted:false,usableSession:false,subjectMatch:null,uploads:0
  });
  let lastLogin=emptyTrace(),lastReason;
  const loginDiagnostic=()=>({...lastLogin});
  const previewLogin=()=>accountReport(lastLogin,lastReason,!!authInfo&&authInfo.expires<=Date.now());
  function completeLogin(job,stage,outcome){
    const elapsed=Date.now()-job.start;
    Object.assign(job.trace,{stage,outcome,duration:elapsed<1000?'under-1s':elapsed<10000?'1-10s':'10s-or-more'});
    if(outcome==='mismatch')job.trace.subjectMatch=false;
    if(['denied','challenge','restricted','rate'].includes(outcome))job.trace.restricted=true;
  }
  async function request(req){
    const upload=['/submit','/submit/'].includes(req.route);
    const login=task?.kind==='account'?task.trace:undefined;
    if(login&&upload)throw new LoginError('route');
    if(!upload&&!req.route.startsWith('/login'))return transport(req);
    diag={stage:upload?'upload':'login',reason:'pending',statusClass:null,sends:diag.sends+Number(upload)};
    if(!readAllowed&&!upload&&retryAfter(context?.globalStorageUri)>Date.now()){
      diag.reason='rate-limited';
      throw Object.assign(Error('Kattis rate limit reached. Wait before retrying.'),{rateLimited:true});
    }
    let result;
    if(login&&!readAllowed)req.received=(code,restricted)=>{
      if(login.outcome!=='pending')return;
      if(Number.isInteger(code)&&code>=100&&code<=599)login.status=code;
      login.restricted=restricted;
    };
    try{result=await transport(req);}
    catch(e){diag.reason=upload?'uncertain':'network';throw e;}
    if(login&&login.outcome==='pending'){
      if(Number.isInteger(result?.code)&&result.code>=100&&result.code<=599)login.status=result.code;
      login.restricted=!!result?.headers?.['x-robots-tag'];
    }
    if(!readAllowed&&(result.code===429||result.headers?.['retry-after'])){
      try{retryAfter(context?.globalStorageUri,nextAt);}
      catch{historyWarning='Could not save the Kattis waiting period. Wait before retrying.';}
    }
    diag.statusClass=Math.trunc(result.code/100)+'xx';
    diag.reason=result.code===429?'rate-limited':result.code===403?'access-denied':'response';
    return result;
  }
  const readAllowed=!!dependencies.request;
  const secret=Symbol('Code SecretStorage');
  // Serialize mutation across local extension hosts. The OS releases this
  // Linux abstract socket on process exit, including a crash during deletion.
  async function exclusive(work){
    if(process.platform!=='linux')throw new LoginError('storage');
    let socket;
    for(let i=0;i<30;i++){
      socket=require('node:net').createServer(s=>s.destroy());
      try{
        await new Promise((ok,fail)=>socket.once('error',fail)
          .listen('\0kattnip-vault-'+process.getuid(),ok));
        break;
      }catch(e){
        if(e.code!=='EADDRINUSE'||i===29)throw new LoginError('storage');
        await delay(25);
      }
    }
    try{return await work(context?.secrets)}finally{socket.close()}
  }
  const pendingKey='kattnip.unlink.pending.021';
  let pending=context?.globalState?.get(pendingKey),retained,quarantined=false;
  const savePending=async value=>{
    pending=value;
    if(context?.globalState)await context.globalState.update(pendingKey,value);
    else if(context?.secrets?.store){
      if(value)await context.secrets.store(pendingKey,JSON.stringify(value));
      else await context.secrets.delete(pendingKey);
    }
  };
  async function restorePending(){
    if(context?.globalState)pending=context.globalState.get(pendingKey)||pending;
    if(!pending&&!context?.globalState&&context?.secrets?.get){
      const value=await context.secrets.get(pendingKey).catch(()=>{throw new LoginError('storage')});
      if(value)pending=JSON.parse(value);
    }
    return pending;
  }
  let vault=Promise.resolve(),provisionalSource;
  const mutateVault=work=>{
    vault=vault.catch(()=>{}).then(()=>exclusive(work)).catch(e=>{
      throw e instanceof LoginError?e:new LoginError('storage');
    });
    return vault;
  };
  const loadFile=file=>file===secret?savedAccount(context?.secrets):
    dependencies.account?dependencies.account():readAccount(file,v);
  const account=()=>loadFile(selection||homeConfig());
  const store=receiptStore(context?.secrets);
  const history=new Map();
  let rows=[],task,disposed=false,authInfo,watcher,selection,profile,epoch=0;
  let state='unlinked',detail='Connect Kattis separately from device pairing.',expiry;
  let historyWarning='',expectedAccount;
  const active=()=>v.window.activeTextEditor?.document;
  const trusted=()=>!disposed&&v.workspace.isTrusted&&!v.env.remoteName&&
    !v.workspace.workspaceFolders?.some(f=>f.uri.scheme!=='file');
  const owner=()=>authInfo?.owner;
  const authenticated=()=>trusted()&&!!authInfo&&authInfo.expires>Date.now();
  const connected=()=>authenticated()&&authInfo.verified;
  const accountScope=()=>({epoch,key:authenticated()?owner():undefined,
    label:authenticated()?authInfo.username:undefined,verified:connected()});
  const currentJob=job=>task===job&&!job.controller.signal.aborted&&trusted()&&
    (job.kind!=='account'||(Date.now()<job.deadline&&job.client===snapshot().client));
  function status() {
    const view=snapshot(),slug=problemOf(view)?.slug;
    if(!slug||!connected())return null;
    observed(view);
    const row=history.get(slug)?.row;
    if(row){
      const digest=view.state.revision?.sha256??(mapped(view,view.bound)?sha256(view.bound.getText()):undefined);
      const earlier=!(view.current&&digest===row.sha256);
      return {...row,manualOnly:!readAllowed||!!row.manualOnly,busy:!!task,earlier,status:earlier?'Earlier revision · '+row.status:row.status};
    }
    return task?.slug===slug?{id:null,status:'Preparing',detail:'Review in VS Code',busy:true,final:false}:null;
  }
  function reviewReason(view=snapshot()) {
    if(!trusted())return 'Use a trusted local desktop window.';
    if(view.hidden)return 'Reveal the problem before submitting.';
    if(!problemOf(view)||!view.eligible)return 'Load a public Open Kattis problem first.';
    if(!authInfo?.verified)return 'Verify your Kattis credentials in Code. Pairing alone cannot upload.';
    if(!mapped(view,active()))return 'Open the saved C++ file linked to this problem.';
    if(active().isDirty)return 'Save your edits before reviewing.';
    if(view.bound!==active()||!view.current)return 'Bind this file and sync the shared revision first.';
    if(!authenticated())return 'Review will refresh your expired Kattis sign-in.';
    if(rows.some(r=>!r.id&&r.status==='Receipt unconfirmed'))return 'Check your last delivery on Kattis before reviewing again.';
    return '';
  }
  function accountStatus() {
    if(!trusted()&&(authInfo||profile||retained)){
      clearIdentity();retained=selection=undefined;quarantined=false;
    }
    if(!trusted())return {state:'unavailable',verified:false,detail:'Use a trusted local desktop window.',history:[],reviewReason:reviewReason(),uploadReady:false};
    const verified=connected()&&!quarantined,reason=reviewReason();
    return {state,detail,cleanup:!!pending,quarantined,configured:authenticated()&&!verified&&!authInfo.username.includes('@')?authInfo.username:undefined,busy:!!task,observation:observationStatus(),verified,credentialsAccepted:authenticated(),
      reviewReason:reason,uploadReady:verified&&!reason&&!task,username:verified?authInfo.username:undefined,
      method:verified?authInfo.method:undefined,at:verified?authInfo.at:undefined,
      profile:profile&&!quarantined?{...profile,stale:Date.now()-Date.parse(profile.at)>86400000,
        rows:profile.rows.map(r=>({...r}))}:undefined,history:verified?rows.map(row=>({...row})):[],
      historyWarning};
  }
  function begin(slug,kind='submission'){
    if(task)throw Error('Another Kattis request is in progress.');
    const job={slug,kind,controller:new AbortController()};
    if(kind==='account'){
      job.client=snapshot().client;
      job.id=randomBytes(16).toString('hex');
      job.deadline=Date.now()+180000;
      job.timer=setTimeout(()=>{if(task===job)cancel()},180000);
      job.timer.unref?.();
    }
    task=job;
    notify();
    return job;
  }
  function finish(job){clearTimeout(job.timer);if(task===job){task=undefined;notify();}}
  function cancel() {
    const previous=task,hadObservation=!!observation;
    forgetObservation();
    if(!previous){
      if(hadObservation&&!disposed)notify();
      return;
    }
    task=undefined;
    clearTimeout(previous.timer);previous.controller.abort();
    if(previous.uploading){
      const row=history.get(previous.slug)?.row;
      if(row)Object.assign(row,{status:'Receipt unconfirmed',detail:uncertain});
      if(!disposed)void v.window.showWarningMessage(uncertain);
    }else if(previous.kind==='account'){
      if(previous.trace)completeLogin(previous,previous.trace.stage,'cancelled');
      quarantined=!!retained;state=connected()?'verified':authenticated()?'unverified':'unlinked';detail='Connection cancelled.';
    }else if(previous.polling){
      const row=history.get(previous.slug)?.row;
      if(row)row.detail='Status checks stopped. The submitted solution was not withdrawn.';
    }
    if(!disposed)notify();
  }
  function clearIdentity(reason='unlinked',message='Connect Kattis separately from device pairing.') {
    epoch++;
    forgetObservation();
    clearTimeout(expiry);
    watcher?.close();watcher=undefined;
    authInfo=undefined;profile=undefined;rows=[];history.clear();historyWarning='';
    state=reason;detail=message;expectedAccount=undefined;
  }
  function reset(){cancel();clearIdentity();selection=retained=undefined;quarantined=false;}
  async function unlink(){
    local(v);
    // cancel() releases the UI task before a pending storage rollback settles.
    const initial=provisionalSource;
    const last=initial?initial.last:context?.globalState?.get('kattnip.last021');
    const removal={user:owner()||retained?.owner||last?.user,
      fileBinding:last?.fileBinding,binding:selection===secret?(authInfo?.fingerprint||retained?.binding):!selection?last?.binding:undefined,
      ref:initial?initial.ref:context?.globalState?.get('kattnip.file021')};
    reset();
    detail='Disconnecting…';notify();
    try{
      await mutateVault(async keys=>{
        const original=await restorePending()||removal;
        await savePending(original);
        if(original.binding){
          const current=await savedAccount(keys);
          if(current&&fingerprint(current)===original.binding){
            const last=await savedAccount(keys);
            if(last&&fingerprint(last)===original.binding)await keys.delete(credentialKey);
          }
          const after=await savedAccount(keys);
          if(after&&fingerprint(after)===original.binding)throw new LoginError('storage');
        }
        if(original.ref&&context.globalState.get('kattnip.file021')===original.ref){
          const name='kattnip.binding.'+original.ref,raw=await keys.get(name);
          if(!raw||JSON.parse(raw).binding===original.fileBinding){
            if(raw)await keys.delete(name);
            if(await keys.get(name)!==undefined)throw new LoginError('storage');
            if(context.globalState.get('kattnip.file021')===original.ref)
              await context.globalState.update('kattnip.file021',undefined);
          }
        }
        if(original.user&&!await store.clear(original.user)){
          historyWarning='Could not remove the private receipt cache. Retry disconnecting.';
          throw new LoginError('storage');
        }
        // Leave all unresolved delivery journals untouched, including on retry.
        if(context?.globalState?.get('kattnip.last021')?.user===original.user)
          await context?.globalState?.update('kattnip.last021',undefined);
        await savePending(undefined);
        pending=undefined;
      });
    }catch{
      pending||=removal;
      state='stale';detail=historyWarning||'Saved account removal incomplete. Retry disconnecting.';
      notify();throw Error(vaultError);
    }
    state='unlinked';detail='Disconnected. Your file and Kattis browser session remain.';notify();
  }
  function invalidate() {
    cancel();
    clearIdentity('stale',stale);
    if(!disposed)notify();
  }
  function observe(file,auth) {
    const ticket=epoch;
    clearTimeout(expiry);
    expiry=setTimeout(()=>{
      if(epoch!==ticket)return;
      // Keep only the credential binding so Review can renew it. No cookies
      // are retained. Identity rights expire even during a long challenge.
      state='stale';detail='Sign-in expired. Review will sign in again before approval.';
      profile=undefined;forgetObservation();notify();
    },Math.max(0,authInfo.expires-Date.now()));
    expiry.unref?.();
    watcher?.close();watcher=undefined;
    if(file===secret){
      // A second Code window can unlink or replace the credential. Listen
      // only for this key, and keep a digest instead of capturing the token.
      const expected=fingerprint(auth);
      const listener=context?.secrets?.onDidChange?.(async event=>{
        if(event.key!==credentialKey||epoch!==ticket)return;
        let fresh;
        try{await vault;fresh=await savedAccount(context.secrets);}catch{}
        if(task?.kind==='account'&&fresh&&task.writing===fingerprint(fresh))return;
        if(epoch===ticket&&(!fresh||fingerprint(fresh)!==expected))invalidate();
      });
      if(listener)watcher={close:()=>listener.dispose()};
    }else if(!dependencies.account){
      const stop=()=>{if(epoch===ticket)invalidate();};
      try{watcher=fs.watch(file,{persistent:false},stop);watcher.on('error',stop);}
      catch{invalidate();throw Error('Reopen your configuration from a local, accessible folder.');}
    }
  }
  function installIdentity(auth,{method,verified,until},file) {
    const at=new Date().toISOString();
    authInfo={username:auth.username,method,verified,at,owner:accountKey(auth.username),
      fingerprint:fingerprint(auth),expires:Math.min(Date.now()+30*60*1000,until)};
    selection=file;state=verified?'verified':'unverified';
    expectedAccount=authInfo.owner;
    detail=verified?'Verified with Open Kattis. Profile data requires a separate import.':
      'Kattis accepted the configuration. The account name wasn’t returned.';
    observe(file,auth);
  }
  function sourceKind(file){
    return file===secret?'vault':file===homeConfig()?'home':'selected';
  }
  function sourceLabel(file){
    return file===secret?'VS Code SecretStorage':file===homeConfig()?'Home configuration':'Selected file';
  }
  async function sourceOptions(job,mode){
    const current=()=>currentJob(job);
    if(mode==='choose'){
      const file=await choose(v,true,'Choose your private Kattis configuration');
      if(!file||!current())return;
      job.trace.inputKind='selected';
      return {file,auth:dependencies.account?await loadFile(file):await readAccount(file,v,current)};
    }
    if(selection&&mode!=='guided'){
      job.trace.inputKind=sourceKind(selection);
      return {file:selection,auth:await loadFile(selection)};
    }
    await vault.catch(()=>{});
    let stored,home,error,vaultFailure;
    try{stored=await loadFile(secret);}catch{vaultFailure=true;}
    if(!current())return;
    try{home=await loadFile(homeConfig());}catch(e){error=e;}
    if(!current())return;
    if(vaultFailure&&(mode==='guided'||!home))throw new LoginError('storage');
    const candidates=[];
    const ref=context?.globalState?.get('kattnip.file021');
    if(ref&&mode!=='guided'){
      try{
        const raw=await context.secrets.get('kattnip.binding.'+ref);
        const remembered=JSON.parse(raw);
        const auth=await loadFile(remembered.file);
        if(fingerprint(auth)!==remembered.binding)throw new LoginError('source');
        if(remembered.file!==homeConfig())candidates.push({file:remembered.file,auth});
      }catch{throw new LoginError('source');}
    }
    if(home)candidates.push({file:homeConfig(),auth:home});
    if(stored)candidates.push({file:secret,auth:stored});
    if(selection&&selection!==secret&&selection!==homeConfig()){
      let selected;
      try{selected=await loadFile(selection);}catch{/* A missing file does not block a new manual entry. */}
      if(!current())return;
      if(selected)candidates.push({file:selection,auth:selected});
    }
    let selected=candidates.find(option=>option.file===selection);
    if(mode!=='guided'&&!selected&&candidates.length>1){
      // Only these native labels enter the picker. Credentials stay in the host.
      const choices=candidates.map(({file,auth},index)=>({
        label:sourceLabel(file),description:auth.username+' · '+auth.login,index}));
      const answer=await v.window.showQuickPick(choices,{ignoreFocusOut:true,
        title:'Choose a Kattis configuration',placeHolder:'Only this configuration will be verified.'});
      if(!current()||!answer)return;
      selected=candidates[answer.index];
      if(!selected)throw new LoginError('source');
    }
    if(mode!=='guided'){
      selected??=candidates[0];
      if(!selected){
        job.trace.inputKind='home';
        throw error instanceof LoginError?error:new LoginError('file');
      }
      return {...selected,vaultFailure};
    }
    job.trace.inputKind='manual';
    const input=await guidedInput(v,selected?.auth,current,candidates.map(option=>option.auth));
    if(!current()||!input)return;
    if(!context?.secrets?.store||!context.secrets.get||!context.secrets.delete)throw new LoginError('storage');
    return {file:secret,oldSecret:stored,...input};
  }
  async function connectAccount(mode='existing') {
    local(v);
    if(!['guided','existing','refresh','choose'].includes(mode)||disposed)throw Error('Invalid connection option.');
    if(task?.kind==='account'||task?.uploading)return;
    if(task)cancel();
    diag={stage:'account',reason:'checking',statusClass:null,sends:0};
    const job=begin(undefined,'account');
    const current=()=>currentJob(job);
    job.start=Date.now();
    job.trace={...emptyTrace(),stage:'discovery',outcome:'pending',
      inputKind:mode==='guided'?'manual':mode==='choose'?'selected':'unknown'};
    lastLogin=job.trace;lastReason=undefined;
    let fallback='file',auth;
    try{
      if(await restorePending())throw new LoginError('cleanup');
      if(!current())return;
      const source=await sourceOptions(job,mode);
      if(!source||!current())return;
      const {file,save,oldSecret,vaultFailure}=source;
      auth=source.auth;
      if(!auth)throw new LoginError('source');
      job.trace.inputKind=save?'manual':sourceKind(file);
      job.trace.route=auth.login.startsWith('/login/email')?'email':'standard';
      job.trace.stage='route';
      const allow=save&&oldSecret?'Replace saved token':'Verify account';
      const ok=await v.window.showWarningMessage('Use @'+auth.username+' in this VS Code profile?',{modal:true,
        detail:'Sign in to open.kattis.com as '+auth.username+'. '+
          (save?(oldSecret?'Replace the saved token for '+oldSecret.username:'Save the token in VS Code SecretStorage')+
            ' only if Kattis accepts it. ':sourceLabel(file)+'. Your original credential stays in place. ')+
          (vaultFailure?'SecretStorage is unavailable. Use only this file. ':'')+
          'Kattis will check this account. No code will be sent. '+(file!==secret?'Keep this file for future sign-ins. Code remembers its location privately.':'')},allow);
      if(!current()||ok!==allow)return;
      const key=accountKey(auth.username);
      quarantined=!!(authInfo||retained||quarantined);state='verifying';detail='Verifying with Open Kattis…';notify();
      fallback='source';
      const unchanged=async()=>{
        const expected=save?oldSecret:auth;
        const loaded=await loadFile(file);
        if((loaded&&fingerprint(loaded))!==(expected&&fingerprint(expected))||fileStamp(loaded)!==fileStamp(expected))throw new LoginError('source');
      };
      await unchanged();
      if(await restorePending())throw new LoginError('cleanup');
      if(!current())return;
      job.trace.stage='connect';
      const proof=await verifyLogin(request,auth,job.controller.signal,current);
      if(!current())return;
      job.trace.usableSession=true;
      job.trace.subjectMatch=proof.verified?true:null;
      const prior=proof.verified?await store.load(key):[];
      if(proof.verified&&context?.globalStorageUri){
        const {latest}=journal(context.globalStorageUri,key).inspect();
        if(latest&&!prior.some(r=>r.id===latest.id&&r.at===latest.at))prior.unshift(latest);
      }
      await unchanged();
      if(!current())return;
      if(proof.until<=Date.now())throw new LoginError('cookies','expired-before-use');
      // Keep both the credential and the profile's source reference provisional
      // under one cross-window lock. Publish the session synchronously at commit.
      const install=warning=>{
        if(!authInfo||authInfo.verified!==proof.verified||authInfo.fingerprint!==fingerprint(auth))clearIdentity();
        if(warning)historyWarning=warning;
        quarantined=false;
        if(proof.verified&&retained?.owner===key)profile=retained.profile;
        retained=undefined;
        installIdentity(auth,proof,file);
        if(!rows.length){
          rows=prior;
          for(const row of rows){
            if(!history.has(row.slug))history.set(row.slug,{row,user:key,client:snapshot().client,confirmed:null});
          }
        }
        diag.reason=proof.verified?'verified':'session';
        completeLogin(job,proof.verified?'subject':'session',diag.reason);
        return accountStatus();
      };
      const prefs=context?.globalState;
      if(!prefs&&!save)return install();
      return await mutateVault(async keys=>{
        if(!current())return;
        if(await restorePending())throw new LoginError('cleanup');
        await unchanged();
        if(!current())return;
        const previous=prefs?.get('kattnip.file021'),last=prefs?.get('kattnip.last021');
        const ref=file!==secret?randomBytes(16).toString('hex'):undefined;
        const name='kattnip.binding.'+ref,binding=fingerprint(auth);
        const next={user:key,...(ref?{fileBinding:binding}:{binding})};
        const item=JSON.stringify({file,binding});
        const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
        let changedFile=false,changedLast=false,wrote=false,committed=false,warning;
        const undoReference=async()=>{
          if(changedLast&&same(prefs.get('kattnip.last021'),next))
            await prefs.update('kattnip.last021',last);
          if(changedFile&&prefs.get('kattnip.file021')===ref)
            await prefs.update('kattnip.file021',previous);
          if(ref&&keys&&await keys.get(name)===item)await keys.delete(name);
        };
        try{
          provisionalSource={ref:previous,last};
          if(prefs){
            try{
              if(ref){
                await keys.store(name,item);
                if(await keys.get(name)!==item)throw new LoginError('storage');
              }
              if(!current())return;
              if(prefs.get('kattnip.file021')!==previous||!same(prefs.get('kattnip.last021'),last))
                throw new LoginError('source');
              changedFile=true;
              await prefs.update('kattnip.file021',ref);
              if(!current())return;
              changedLast=true;
              await prefs.update('kattnip.last021',next);
              if(!current())return;
            }catch(e){
              if(e?.outcome==='source'||save)throw e;
              try{await undoReference()}catch{if(changedFile||changedLast)throw new LoginError('storage')}
              warning='Keyring unavailable. Choose your file again next time.';
            }
          }
          if(!current())return;
          await unchanged();
          if(!current())return;
          if(save){
            job.writing=binding;
            wrote=true;
            await keys.store(credentialKey,JSON.stringify(auth));
            const fresh=await loadFile(secret);
            if(!fresh||fingerprint(fresh)!==binding)throw new LoginError('source');
          }
          if(!current())return;
          if(proof.until<=Date.now())throw new LoginError('cookies','expired-before-use');
          local(v);
          const result=install(warning);
          committed=true;
          provisionalSource=undefined;
          finish(job);
          // Only retire the previous private reference after committing.
          if(!warning&&previous&&last?.fileBinding){
            try{
              const old='kattnip.binding.'+previous;
              if(JSON.parse(await keys.get(old)||'{}').binding===last.fileBinding)await keys.delete(old);
            }catch{historyWarning='Unlock the keyring to remove the earlier file reference.';}
          }
          return result;
        }finally{
          if(!committed){
            try{
              if(wrote){
                const fresh=await loadFile(secret);
                if(fresh&&fingerprint(fresh)===binding){
                  if(oldSecret)await keys.store(credentialKey,JSON.stringify(oldSecret));
                  else await keys.delete(credentialKey);
                }
              }
            }finally{
              try{if(prefs)await undoReference();}finally{provisionalSource=undefined;}
            }
          }
        }
      });
    }catch(e){
      if(!current())return;
      const error=e instanceof LoginError?e:new LoginError(job.trace.inputKind==='manual'&&job.trace.stage==='discovery'?'manual':fallback);
      lastReason=error.causeClass;
      completeLogin(job,error.stage,error.outcome);
      if(authInfo)retained={owner:owner(),profile:authInfo.verified?profile:undefined,binding:authInfo.fingerprint};
      quarantined=!!(authInfo||retained||quarantined);
      clearIdentity('unverified',error.message);
      throw Error(error.message);
    }finally{
      if(job.trace.outcome==='pending')completeLogin(job,job.trace.stage,'cancelled');
      if(task===job&&state==='verifying'){
        state=connected()?'verified':authenticated()?'unverified':'unlinked';
        detail='Connection cancelled.';
      }
      finish(job);
    }
  }
  async function importProfile(){
    local(v);
    const job=begin(undefined,'profile'),key=authInfo;
    try{
      const filename=await choose(v,false,'Choose your Open Kattis profile snapshot');
      if(!filename||!currentJob(job))return;
      const data=parseProfile(await ownerFile(filename,1024*1024,false),key?.username);
      if(!currentJob(job)||key!==authInfo)return;
      if(expectedAccount&&accountKey(data.account)!==expectedAccount)throw Error('Profile differs from the selected account.');
      const yes='Use local snapshot';
      const ok=await v.window.showWarningMessage('Show a user-provided profile in this Code window?',{modal:true,
        detail:[data.url,data.account+' · '+data.at,data.coverage+' · '+data.rows.length+' rows',
          'This is a local copy. It cannot establish your signed-in identity. No data is sent.'].join('\n')},yes);
      if(!currentJob(job)||key!==authInfo||ok!==yes)return;
      forgetObservation();
      profile=data;
      if(!authInfo){state='snapshot';detail='Local profile snapshot only. Identity remains unverified.';}
      return accountStatus();
    }finally{finish(job);}
  }
  function ready(){
    if(!trusted())throw Error('Use a trusted local VS Code window for submission.');
    local(v);
    const view=snapshot();
    if(!problemOf(view))throw Error('Select a public Open Kattis problem first.');
    return view;
  }
  function remember(row){
    rows=[row,...rows.filter(item=>item!==row)].slice(0,32);
    for(const [slug,h] of history)if(!rows.includes(h.row))history.delete(slug);
  }
  async function persist(user) {
    if(!context?.secrets)return;
    const ok=await store.save(user,rows);
    if(!ok&&owner()===user)historyWarning='Could not save private receipt history. Check Kattis before submitting again.';
  }
  function requireOwner(auth) {
    if(!authenticated()||!auth||authInfo.fingerprint!==fingerprint(auth))throw Error(stale);
  }
  async function openSubmit(){
    const {state:shared,bound:doc,current}=ready();
    const {problem}=shared;
    // Kattis uses the problem page itself. The default editor tab is Edit & Submit.
    // Never upload, copy, save or synthesize a receipt in this browser-only flow.
    const draft=!doc||doc.isClosed||doc.languageId!=='cpp'?'':
      'Version '+doc.version+(doc.isDirty||doc.uri.scheme==='untitled'?' has unsaved changes. Save it before choosing the file. ':
      doc.uri.scheme==='file'?' is saved. Choose your file on Kattis. ':' is open in Code. ');
    await openExternal(v,problem.url);
    void v.window.showInformationMessage('Open Kattis · '+problem.slug+' · Edit & Submit. '+draft+
      (doc&&!current?'Your editor differs from the shared revision. ':'')+'No solution sent.');
  }
  async function saveDirty(view,job){
    const doc=active(),scope=workspace(v),version=doc.version,{id,slug,uri}=view.attempt;
    const ok=await v.window.showWarningMessage('Save this C++ file before review?',{modal:true,
      detail:'Save may format the file. Check the saved text and review again. No solution will be sent.'},'Save file');
    if(ok!=='Save file')return;
    const now=snapshot();
    if(!currentJob(job)||workspace(v)!==scope||now.client!==view.client||now.state!==view.state||now.hidden||!now.eligible||
      !mapped(now,doc)||active()!==doc||doc.version!==version||now.attempt.id!==id||
      now.attempt.slug!==slug||now.attempt.uri!==uri)throw Error(changed);
    if(!await doc.save())throw Error('Save cancelled. No solution sent.');
    if(currentJob(job))void v.window.showInformationMessage('Check the saved file and review again. No solution sent.');
  }
  async function resolvePending(log,pending,job,guard,user){
    const check='Check on Kattis',clear='I checked · clear warning';
    const action=await v.window.showWarningMessage('Previous delivery is unconfirmed.',{modal:true,
      detail:'Check your submissions on Kattis for '+pending.slug+' before clearing this warning. '+
        'Clearing it will not resend the file or infer a result.'},check,clear);
    if(!currentJob(job))return;
    guard();
    if(action===check)return openExternal(v,origin+'/submissions');
    if(action!==clear)return;
    if(pending.nonce)log.resolve(pending.nonce);
    rows=rows.filter(r=>r.id||r.at!==pending.at||r.slug!==pending.slug);
    const saved=history.get(pending.slug);
    if(saved&&!saved.row.id&&saved.row.at===pending.at)history.delete(pending.slug);
    await persist(user);
  }
  async function submit(){
    if(task)throw Error('Another Kattis request is in progress.');
    diag={stage:'preflight',reason:'missing-prerequisite',statusClass:null,sends:0};
    const view=ready(),doc=active(),{client}=view;
    if(!view.eligible||!authInfo?.verified||!mapped(view,doc))throw Error(reviewReason(view)+' No solution sent.');
    const job=begin(view.state.problem.slug),key=authInfo.fingerprint,user=owner();
    let dispatched=false;
    try{
      if(doc.isDirty)return await saveDirty(view,job);
      if(view.bound!==doc||!view.current)throw Error(reviewReason(view)+' No solution sent.');
      const review=capture(v,view);
      const {slug,url,digest,version,bytes,id,generation,revision}=review;
      const guard=()=>{
        if(!currentJob(job)||authInfo?.fingerprint!==key)throw Error(changed);
        review.guard(snapshot());
      };
      guard();
      const log=journal(context?.globalStorageUri,user);
      const {version:stamp,active:busy,pending,prior}=log.inspect();
      if(busy)throw Error('Delivery in progress in another window. No solution sent from here.');
      if(prior?.retryAt>Date.now()){
        diag.reason='rate-limited';
        throw Error('Kattis rate limit reached. Wait before retrying. No solution sent.');
      }
      const unresolved=pending||rows.find(r=>!r.id&&r.status==='Receipt unconfirmed');
      if(unresolved)return await resolvePending(log,unresolved,job,guard,user);
      const checkAccount=async()=>{
        let auth;
        try{auth=await account();}catch{throw Error(changed);}
        guard();
        if(!auth||fingerprint(auth)!==key)throw Error(changed);
        return auth;
      };
      const verify=async()=>{
        guard();
        let remote;
        try{remote=await client.call('get_state');}catch{throw Error(changed);}
        guard();
        if(!review.same(remote))throw Error(changed);
        return await checkAccount();
      };
      const auth=await verify();
      guard();
      let proof;
      try{proof=await verifyLogin(request,auth,job.controller.signal,()=>currentJob(job));}
      catch(e){if(currentJob(job))invalidate();throw Error(e.message+' No solution sent.');}
      guard();
      await checkAccount();
      guard();
      if(authInfo.verified!==proof.verified){profile=undefined;epoch++;forgetObservation();}
      installIdentity(auth,proof,selection);
      if(!proof.verified)throw Error('Name unconfirmed. Use the official Kattis page. No solution sent.');
      const prompt=[origin+(auth.submit||'/submit')+' · '+url,
        'Credential · '+auth.username+' · '+(proof.verified?'Account name verified':'Session accepted, account name unverified'),
        review.filename.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g,'?')+' → '+slug+'.cpp',
        'Saved C++ · '+bytes.length+' UTF-8 bytes · version '+version+(id?' · revision '+id:' · local file'),
        'SHA-256 '+digest,'',
        ...(history.has(slug)?['Check your previous submission before sending another copy.','']:[]),
        'This sends the saved file once to Open Kattis. It may count for a contest or assignment. '+
        'Check for secrets and submit only your own work. Generated solutions can affect ranklist eligibility. '+
        'Open the receipt in your browser for official results.'].join('\n');
      diag.stage='review';diag.reason='cancelled';
      const yes=await v.window.showWarningMessage('Submit '+slug+' to Open Kattis?',{modal:true,detail:prompt},'Submit once');
      if(yes!=='Submit once'||task!==job)return;
      diag.reason='changed';
      guard();requireOwner(auth);
      if(!readAllowed&&nextAt>Date.now()){
        if(nextAt-Date.now()>2000)throw Error('Kattis rate limit reached. Wait before retrying. No solution sent.');
        await wait(nextAt-Date.now()+5,undefined,{signal:job.controller.signal});
      }
      await verify();
      guard();requireOwner(auth);
      const row={slug,sha256:digest,id:null,url:origin+'/submissions',status:'Sending',final:false,
        detail:'Open Kattis',at:Date.now(),version,bytes:bytes.length};
      const saved={row,user,doc,client,version,generation,revision,guard:review.guard,confirmed:null};
      const req={...upload(slug,bytes,proof.cookie,auth.submit),signal:job.controller.signal};
      const settle=log.reserve(stamp,row);
      try{
        guard();requireOwner(auth);
        if(!readAllowed&&Date.now()<Math.max(nextAt,retryAfter(context?.globalStorageUri)))
          throw Error('Kattis rate limit reached. No solution sent.');
      }catch(e){settle('abort');throw e;}
      job.uploading=true;
      history.set(slug,saved);remember(row);
      let result;
      try{
        dispatched=true;
        result=await request(req);
        if([400,401,403,404,413,415,422,429].includes(result?.code)){
          diag.reason=result.code===429?'rate-limited':'rejected';
          row.status='Upload rejected';
          row.detail=result.code===429?'Kattis rate limit reached. Wait before trying again.':
            'Kattis rejected this upload. Check the problem and sign-in before trying again.';
          settle('rejected',null,result.code===429?nextAt:undefined);
          if(currentJob(job))notify();
          return;
        }
        row.id=uploadID(result);row.url=receiptBase+row.id;
        settle('received',row.id);
      }catch{
        if(row.id){
          historyWarning='Receipt #'+row.id+' received. Could not save to disk. Check Kattis before reviewing again.';
        }else{
          try{settle('uncertain');}catch{/* The pending marker still prevents replay. */}
          diag.reason='uncertain';
          row.status='Receipt unconfirmed';row.detail=uncertain;
          if(currentJob(job))throw Error(uncertain);
          return;
        }
      }finally{job.uploading=false;}
      diag.reason='received';
      row.status='Received';row.detail='Open Kattis · #'+row.id;
      if(!currentJob(job))return;
      await persist(user);
      if(!currentJob(job))return;
      try{await openExternal(v,receiptBase+row.id);}
      catch{if(currentJob(job))void v.window.showInformationMessage('Receipt #'+row.id+' received. Use Open receipt to try the browser again.');}
      if(!currentJob(job))return;
      job.polling=true;notify();
      await poll({request,job,cookie:proof.cookie,row,saved,once:false,wait,
        valid:()=>currentJob(job),notify,readAllowed});
      if(currentJob(job)){
        if(saved.result?.value===16&&profile)profile={...profile,outdated:true};
        if(row.final)void v.window.showInformationMessage('Open Kattis · '+slug+' · #'+row.id+' · '+row.status+' · '+digest.slice(0,8));
        return {...status(),busy:false};
      }
    }catch(e){
      if(!dispatched&&diag.reason==='response')diag.reason='invalid-proof';
      if(!dispatched&&!currentJob(job)&&job.controller.signal.aborted&&!authInfo&&state!=='stale')return;
      throw e;
    }finally{finish(job);}
  }
  function confirmed(){
    const slug=ready().state.problem.slug,saved=history.get(slug);
    if(!connected()||!saved?.row.id)throw Error('No confirmed submission for this problem in this window.');
    return saved;
  }
  async function refresh(){
    const saved=confirmed(),slug=saved.row.slug;
    if(!readAllowed){
      if(!saved.result)saved.row.detail=manual;
      notify();
      await openReceipt();
      return status();
    }
    if(saved.row.retryAt>Date.now())throw Error('Kattis rate limit reached. Retry later.');
    const job=begin(slug);
    try{
      const auth=await account();
      if(!currentJob(job))return;
      if(!auth||accountKey(auth.username)!==saved.user)throw Error('Use the account that sent this submission.');
      requireOwner(auth);
      const proof=await verifyLogin(request,auth,job.controller.signal,()=>currentJob(job));
      if(!currentJob(job))return;
      job.polling=true;
      await poll({request,job,cookie:proof.cookie,saved,once:true,wait,valid:()=>currentJob(job),notify,readAllowed});
      if(currentJob(job))return {...status(),busy:false};
    }finally{finish(job);}
  }
  function openReceipt(){
    const saved=history.get(ready().state.problem.slug);
    if(!saved)throw Error('No submission for this problem.');
    return openExternal(v,saved.row.id?receiptBase+saved.row.id:origin+'/submissions');
  }
  async function importVerdict(){
    const saved=confirmed(),key=authInfo;
    if(!authenticated()||saved.user!==key.owner)throw Error(stale);
    const job=begin(saved.row.slug,'result');
    try{
      const example={account:key.username,url:saved.row.url,slug:saved.row.slug,submission_id:saved.row.id,
        sha256:saved.row.sha256,status_id:14};
      const proceed='Choose JSON';
      const consent=await v.window.showWarningMessage('Import a saved result?',{modal:true,
        detail:['Open your original saved C++ file for this problem to explain a failure. Sharing is optional.',
          'Example only. Replace status_id 14 (Wrong Answer) with the actual result. No upload or official verification.',
          JSON.stringify(example,null,2)].join('\n')},proceed);
      if(consent!==proceed||!currentJob(job)||authInfo!==key||saved!==confirmed())return;
      const file=await choose(v,false,'Choose your saved receipt JSON');
      if(!file||!currentJob(job))return;
      const data=parseManual(await ownerFile(file,131072,false),saved,key.username);
      if(!currentJob(job)||authInfo!==key||saved!==confirmed())return;
      const view=ready(),doc=active();
      let localCopy;
      if(view.current&&!view.state.revision&&mapped(view,doc)){
        if(doc!==view.bound||doc.isDirty||sha256(doc.getText())!==saved.row.sha256)
          throw Error('Open the matching original saved C++ draft for this receipt. Its digest must match.');
        localCopy=capture(v,view);
        localCopy.guard(view);
      }
      const yes='Show unverified result';
      const ok=await v.window.showWarningMessage('Review your saved result?',{modal:true,
        detail:[saved.row.url,saved.row.sha256,data.status,localCopy?'Saved C++ file matches this receipt.':'',
          'This file is user-provided. It cannot verify an official verdict or unlock Accepted suggestions.'].join('\n')},yes);
      if(ok!==yes||!currentJob(job)||authInfo!==key||saved!==confirmed())return;
      if(saved.result?.provenance==='official'&&saved.row.final)throw Error('A verified verdict is already available.');
      if(localCopy){
        localCopy.guard(ready());
        saved.revision=localCopy.revision;saved.client=view.client;
      }else if(!saved.revision){
        const now=ready(),rev=now.state.revision;
        if(now.current&&rev&&rev.sha256===saved.row.sha256&&sha256(rev.code)===rev.sha256)
          saved.revision=Object.freeze({...rev});
      }
      setResult(saved,data,true);
      if(!saved.revision)Object.assign(saved.row,{canExplain:false,detail:'Open the original saved C++ file for this problem, then choose Reimport a result. Sharing is optional.'});
      return status();
    }finally{finish(job);}
  }
  // These observations never enter the receipt map, SecretStorage or Accepted gate.
  let observation,observationExpiry;
  function forgetObservation(){
    clearTimeout(observationExpiry);
    observation=undefined;
  }
  function clearObservation(){
    if(task?.kind==='observation')return cancel();
    forgetObservation();
    if(!disposed)notify();
  }
  function observed(view=snapshot()){
    if(!observation)return;
    const o=observation;
    if(!trusted()||o.expires<=Date.now()||o.scope!==epoch||o.account!==authInfo||
        o.client!==view.client||problemOf(view)?.slug!==o.row.slug||history.has(o.row.slug)){
      forgetObservation();
      return;
    }
    return o;
  }
  function observationStatus(){
    const view=snapshot(),o=observed(view);
    if(!o)return;
    return {...o.row,earlier:!view.current||view.state.revision?.sha256!==o.row.sha256};
  }
  async function importObservation(){
    const view=ready(),doc=view.bound,rev=view.state.revision;
    const {url,slug}=view.state.problem;
    if(history.has(slug))throw Error('This problem already has a submission. Use its receipt instead.');
    if(!view.current||!rev||!doc||doc!==active()||doc.languageId!=='cpp'||doc.isClosed||
       !['file','untitled'].includes(doc.uri.scheme)||!rev.code?.trim()||Buffer.byteLength(rev.code)>64000||
       doc.getText()!==rev.code||sha256(rev.code)!==rev.sha256||Buffer.from(rev.code).toString()!==rev.code)
      throw Error('Activate a synchronized C++ draft for a public practice problem.');
    const version=doc.version,revisionId=rev.id,code=rev.code,digest=rev.sha256,scope=epoch,
      account=authInfo,client=view.client,uri=doc.uri.toString(),generation=view.state.generation;
    const job=begin(undefined,'observation');
    forgetObservation();
    const current=()=>{
      const now=snapshot();
      return currentJob(job)&&scope===epoch&&account===authInfo&&!history.has(slug)&&now.current&&
        now.client===client&&now.bound===doc&&active()===doc&&doc.languageId==='cpp'&&!doc.isClosed&&
        doc.uri.toString()===uri&&doc.version===version&&doc.getText()===code&&problemOf(now)?.url===url&&
        now.state.generation===generation&&now.state.revision?.id===revisionId&&
        now.state.revision?.sha256===digest&&now.state.revision?.code===code;
    };
    try{
      const file=await choose(v,false,'Choose a local failure report');
      if(!file||!current())return;
      const row=parseObservation(await ownerFile(file,131072,false),{slug,url,sha256:digest});
      if(!current())return;
      const yes='Import local failure';
      const ok=await v.window.showWarningMessage('Review a local failure report?',{modal:true,
        detail:[row.status,url,'C++ version '+version,'SHA-256 '+digest,
          'This local report cannot establish a Kattis result or enable Accepted review.',
          'Retain this draft in memory for up to 30 minutes for optional diagnosis. Nothing is sent.'].join('\n')},yes);
      if(ok!==yes||!current())return;
      const saved=observation={client,scope,account,code,row,expires:Date.now()+30*60*1000};
      observationExpiry=setTimeout(()=>{if(observation===saved)clearObservation();},30*60*1000);
      observationExpiry.unref?.();
      return observationStatus();
    }finally{finish(job);}
  }
  function getFailure(){
    const local=observed();
    if(local&&!task){
      const {slug,sha256:digest,verdict,diagnostic,provenance}=local.row;
      return Object.freeze({code:local.code,verdict,diagnostic,provenance,slug,digest,
        valid:()=>observed()===local&&!task});
    }
    const item=history.get(problemOf(snapshot())?.slug),result=item?.result;
    if(!item?.row.canExplain||!item.revision||item.revision.sha256!==item.row.sha256||!result)return;
    const scope=epoch,valid=()=>trusted()&&!task&&scope===epoch&&history.get(problemOf(snapshot())?.slug)===item&&
      item.result===result&&item.client===snapshot().client&&connected()&&owner()===item.user;
    if(!valid())return;
    return Object.freeze({code:item.revision.code,verdict:verdicts[result.value],diagnostic:item.row.diagnostic,
      provenance:result.provenance,valid,slug:item.row.slug,digest:item.row.sha256,receipt:item.row.id});
  }
  function accepted(exact = true) {
    const view = snapshot(), slug = problemOf(view)?.slug, saved = history.get(slug);
    if (!saved || task || disposed || !connected() || owner()!==saved.user || saved.client !== view.client || saved.row.slug !== slug ||
        !saved.row.final || saved.confirmed?.verdict !== 16 || saved.confirmed.receipt !== saved.row.id ||
        saved.confirmed.digest !== saved.revision.sha256 || !v.workspace.isTrusted || v.env.remoteName) return;
    // An owner can review an exact saved file without any shared revision.
    // Reuse the same final confirmation guard for both source types. It checks
    // selection, mapping, active editor, version and disk signature together.
    if(exact){
      if(!saved.guard)return;
      try{saved.guard(view);}catch{return;}
    }
    return saved.confirmed;
  }
  async function verified(proof, exact = true) {
    if (!proof || proof !== accepted(exact)) return;
    const saved = history.get(problemOf(snapshot()).slug);
    let auth;
    try {auth = await account();} catch {return;}
    if (auth && proof === accepted(exact) && accountKey(auth.username) === saved.user && authInfo?.fingerprint===fingerprint(auth)) return saved.revision;
  }
  return {openSubmit,submit,refresh,status,accepted,verified,reset,cancel,openReceipt,getFailure,importVerdict,
    importObservation,clearObservation,
    connectAccount,unlink,accountStatus,accountScope,diagnostic,loginDiagnostic,previewLogin,importProfile,profileURL:()=>profile?.url,
    dispose(){disposed=true;reset();}};
}
module.exports={createSubmission,parseConfig,readAccount};
