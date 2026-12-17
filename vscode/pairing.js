'use strict';
// This module runs only in the trusted, local extension host.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {randomBytes} = require('node:crypto');
const {readAccount} = require('./submission');

function requireLocal(v) {
  if (!v.workspace.isTrusted || v.env.remoteName || v.workspace.workspaceFolders?.some(f => f.uri.scheme !== 'file'))
    throw Error('Use Kattnip in a trusted local VS Code window.');
}

async function bootstrap(v) {
  requireLocal(v);
  const home = os.homedir();
  const folder = path.join(home,'.local','share','kattis-engine','023-everyday','data');
  const file = path.join(folder,'bridge.token');
  let fd;
  try {
    if (!path.isAbsolute(home) || await fs.promises.realpath(folder) !== folder) throw Error();
    const parent = await fs.promises.lstat(folder);
    if (!parent.isDirectory() || parent.uid !== process.getuid() || parent.mode & 0o077) throw Error();
    const flags = fs.constants;
    fd = await fs.promises.open(file, flags.O_RDONLY | flags.O_NOFOLLOW | flags.O_NONBLOCK);
    const st = await fd.stat();
    if (!st.isFile() || st.uid !== process.getuid() || st.nlink !== 1 || st.mode & 0o077 || st.size !== 44)
      throw Error();
    const raw = await fd.readFile('utf8');
    if (!/^[A-Za-z0-9_-]{43}\n$/.test(raw) || raw.length !== 44) throw Error();
    return raw.slice(0,43);
  } catch {
    throw Error('The local service is unavailable. Save your work and start the matching 0.23.0 service and Chromium reader. Stop the earlier service before switching, then pair again.');
  } finally {
    await fd?.close();
  }
}

async function accountInfo(v, receipt) {
  requireLocal(v);
  let present = false;
  try {
    const file=await fs.promises.lstat(path.join(os.homedir(),'.kattisrc'));
    present=file.isFile()&&file.uid===process.getuid()&&file.nlink===1&&!(file.mode&0o077);
  } catch {}
  // Neither the host credential nor any account detail goes to the webview.
  return {present, receipt: Boolean(receipt?.provenance==='official' && receipt?.id && receipt?.final)};
}

// The random window ID and bootstrap bearer never cross the webview boundary.
// The eight digits exist only while the issuer is displaying its active code.
const version=value=>typeof value==='string'&&/^\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(value)?value:'unknown';
function hostVersions(code,stamp,link){
  const editor=version(code),paired=link.state==='paired';
  const browser=paired?version(link.browserVersion):'unpaired',service=version(link.serviceVersion);
  const known=[editor,browser,service].filter(item=>!['unknown','unpaired'].includes(item));
  const alignment=new Set(known).size>1?'different':known.length===3?'same':'incomplete';
  return Object.freeze({editor,build:typeof stamp==='string'&&/^[0-9a-f]{16}$/.test(stamp)?stamp:'unknown',
    browser,service,alignment});
}
function accountConnection(account,dashboard,link,connected,report){
  const p=dashboard?.profile;
  const profile=dashboard?.privateProfile?'hidden':!p?'unavailable':p.stale?'stale copy':'local copy';
  const paired=link.state==='paired';
  const expired=account.state==='stale',session=account.credentialsAccepted;
  const mismatch=report.result==='mismatch'&&!session;
  const local=paired?'Chromium paired':connected?'Editor only':'Offline';
  const authorization=expired?'Refresh required':session?'Session confirmed':'No session';
  const identity=account.verified?'Name matched':mismatch?'Name mismatch':'Unverified';
  let next;
  if(account.busy)next='Continue in the VS Code prompt.';
  else if(account.detail&&account.state==='stale'&&report.authorization!=='expired')next=account.detail;
  else if(expired)next='Refresh your Kattis sign-in before review.';
  else if(account.detail&&session&&!['verified','session','idle','cancelled','pending'].includes(report.result))next=account.detail;
  else if(mismatch)next='Check the username and sign in to the intended account.';
  else if(!session&&account.state==='unverified'&&account.detail)next=account.detail;
  else if(!session)next='Choose Connect Kattis to verify your credentials.';
  else if(!account.verified)next='Kattis did not return a name. Check the account in your browser.';
  else if(dashboard?.privateProfile)next='Keep this profile private or import a visible selection.';
  else if(!p)next='Import selected data to see your profile here.';
  else if(p.stale)next='Refresh the local copy from a new selection.';
  else if(!paired)next='Connect Chromium for problem handoff.';
  else next='Return to problem.';
  return {local,authorization,identity,profile,next};
}
async function previewCopy(v,title,snapshot){
  requireLocal(v);
  const detail=JSON.stringify(snapshot(),null,2);
  const yes=await v.window.showInformationMessage(title,{modal:true,detail},'Copy preview');
  if(yes!=='Copy preview')return;
  requireLocal(v);
  if(JSON.stringify(snapshot(),null,2)!==detail)throw Error('The status changed. Open a fresh preview.');
  await v.env.clipboard.writeText(detail);
}
function invitations({v, context, update, showAccount, onAccountEvent, desktop, onRequest, onModel, request = (client,body) => client.api('/pair', body, 3500)}) {
  const issuer = randomBytes(32).toString('base64url');
  let local, sequence = 0, timer, deadline = 0, code, busy = false, closing;
  let view = {state:'offline'};
  // Serialize window operations. A late invite cannot race past a cancellation
  // or resurrect a code after disconnect.
  let chain = Promise.resolve();
  const send = (action, client=local) => {
    const run = chain.then(() => request(client,{issuer,action,...(desktop&&action==='state'?{desktop:desktop()}:{})}));
    chain = run.catch(() => {});
    return run;
  };
  function snapshot() {
    if (view.state !== 'waiting') return view;
    const seconds = Math.max(0,Math.ceil((deadline - performance.now()) / 1000));
    return seconds && code ? {...view,seconds,code} : {state:'expired',open:true};
  }
  function reset(action='close') {
    clearTimeout(timer);
    const old = local;
    if(old)old.ownerKey=undefined;
    local = code = undefined;
    view = {state:'offline'};
    deadline = 0; busy = false; sequence++;
    if (action === 'disconnect') void context.workspaceState?.update('paired015',undefined);
    if (old) return closing = send(action,old).catch(() => {
      if (action==='disconnect') void v.window.showWarningMessage(
        'Kattnip did not confirm disconnect. Reconnect and replace the code before sharing again.');
    });
    return closing;
  }
  // Both guard checks and timer polls consume one-shot requests from the hub.
  // Deliver them only after verifying this is still the same pairing.
  function deliver(result) {
    if (desktop) {
      if(result.protocol!==18)throw Error();
      onRequest?.(result.request);
      onModel?.(result.picker,result.lesson);
    }
    if(result.opened)onAccountEvent?.('opened',result.opened);
    if(result.account==='unshare')onAccountEvent?.('unshare');
    else if(result.account===true||result.account==='continue')void showAccount(result.account==='continue');
  }
  async function invoke(action, client=local) {
    if (!client || (busy && action === 'state')) return;
    const id = ++sequence;
    busy = true; local = client;
    clearTimeout(timer);
    const start = performance.now();
    try {
      const result = await send(action, client);
      if (id !== sequence || local !== client) return;
      const {state,ms} = result;
      client.ownerKey=state==='paired'?result.ownerKey:undefined;
      if (!['brave','other','setup','offline','waiting','expired','locked','paired','restarted','closed','limited'].includes(state))
        throw Error();
      if (state === 'waiting') {
        if (result.code && /^[0-9]{8}$/.test(result.code)) code = result.code;
        if (!code || !(ms > 0 && ms <= 60000)) throw Error();
        deadline = start + ms;
      } else {
        deadline = 0; code = undefined;
      }
      const show = ['brave','waiting','other','setup','expired','locked','closed','limited','restarted'].includes(state);
      if (view.state !== state) {
        void context.workspaceState?.update('paired015',state === 'paired' ? true : undefined);
      }
      view = {state,open:show || state==='paired' && !!view.managing,
        managing:state==='paired' && !!view.managing,
        serviceVersion:version(result.serviceVersion),
        ...(state==='paired'?{browserVersion:version(result.browserVersion)}:{})};
      if (state === 'limited') view.seconds = Math.ceil(ms / 1000);
      if (state === 'paired') deliver(result);
      if (state === 'paired' || state === 'waiting')
        timer = setTimeout(() => invoke('state'), state === 'waiting' ? 900 : 680);
    } catch {
      if (id !== sequence) return;
      code = undefined;
      view = {state:'error',open:true};
    } finally {
      if (id === sequence) { busy = false; update(); }
    }
  }
  return {
    snapshot, invoke, reset,
    async live(){
      const old=local,id=sequence;
      if(!old||view.state!=='paired')return false;
      try{
        const reply=await send('state');
        if(local!==old||view.state!=='paired')return false;
        if(reply.state==='paired'&&(!old.ownerKey||old.ownerKey===reply.ownerKey)){
          deliver(reply);
          return true;
        }
      }catch{}
      if(id===sequence&&local===old){await reset('close');update()}
      return false;
    },
    manage() {
      view = {...view,open:true,managing:true};
      update();
    },
    dismiss() {
      view = {...view,open:false,managing:false};
      update();
    },
    async copy() {
      if (snapshot().state !== 'waiting') return;
      if (busy) await chain;
      if (snapshot().state !== 'waiting') return;
      const id = sequence;
      await invoke('state');
      if (sequence === id+1 && snapshot().state === 'waiting') {
        await v.env.clipboard.writeText(code);
        if (sequence !== id+1) return;
        view = {...view,copied:true};
        update();
      }
    }
  };
}

module.exports = {bootstrap, requireLocal, accountInfo, invitations,hostVersions,accountConnection,previewCopy};
