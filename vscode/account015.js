'use strict';
// Local extension host only. Never return a file path, token or session to a webview.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {createHash} = require('node:crypto');
const domain = 'open.kattis.com';
const origin = 'https://' + domain;
const badConfig = 'Choose an original private Open Kattis configuration. Download a fresh copy from the official submission page.';
const badProfile = 'This profile does not match the account, or the snapshot is incomplete or invalid. Check the source, time and page list.';
const homeConfig = () => path.join(os.homedir(), '.kattisrc');
const safeName = value => typeof value === 'string' && /^[a-zA-Z0-9_@.+-]{1,150}$/.test(value);
const identifier = /^[a-z0-9][a-z0-9-]{0,79}$/;
const sha = value => createHash('sha256').update(value).digest('hex');
const accountKey = name => sha(origin + '\n' + name);
const fingerprint = auth => sha(JSON.stringify([auth.username,auth.token,auth.login,auth.submit||"/submit"]));

function local(v) {
  if(!v.workspace.isTrusted || v.env.remoteName || v.workspace.workspaceFolders?.some(f=>f.uri.scheme!=='file'))
    throw Error('Use Kattnip in a trusted local VS Code window.');
}
function parseConfig(text) {
  if (typeof text !== 'string' || Buffer.byteLength(text)>16384 || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(text))
    throw Error(badConfig);
  const allowed={user:['username','token'],kattis:['hostname','loginurl','submissionurl','submissionsurl']};
  const values=new Map(), sections=new Set();
  let section;
  for (const raw of text.split(/\r?\n/)) {
    const line=raw.trim();
    if(!line || line.startsWith('#') || line.startsWith(';'))continue;
    const heading=/^\[(user|kattis)\]$/i.exec(line);
    if(heading){
      section=heading[1].toLowerCase();
      if(sections.has(section))throw Error(badConfig);
      sections.add(section);
      continue;
    }
    const m=/^([A-Za-z]+)\s*[:=]\s*([\x21-\x7e]+)$/.exec(line);
    if(!m || !allowed[section]?.includes(m[1].toLowerCase()))throw Error(badConfig);
    const key=section+'.'+m[1].toLowerCase();
    if(values.has(key))throw Error(badConfig);
    values.set(key,m[2]);
  }
  if(values.get('kattis.hostname')!==domain)throw Error(badConfig);
  for(const [key,routes] of [['loginurl',['/login','/login/email']],['submissionurl',['/submit']],['submissionsurl',['/submissions']]]){
    const value=values.get('kattis.'+key);
    if(value!==undefined && !routes.some(r=>origin+r===value||origin+r+'/'===value))throw Error(badConfig);
  }
  const username=values.get('user.username'),token=values.get('user.token');
  if(!safeName(username)||!token||token.length>4096)throw Error(badConfig);
  const submit=values.get('kattis.submissionurl')?.slice(origin.length);
  return Object.freeze({username,token,login:values.get('kattis.loginurl')?.slice(origin.length)||'/login',
    ...(submit==='/submit/'?{submit}:{})});
}

async function ownerFile(file,limit,config,v) {
  let handle;
  try{
    if(!path.isAbsolute(file) || path.resolve(file)!==file || await fs.promises.realpath(file)!==file)throw Error();
    if(config && v?.workspace.workspaceFolders?.some(f=>{
      const rel=path.relative(f.uri.fsPath,file);
      return !rel.startsWith('..'+path.sep) && rel!=='..' && !path.isAbsolute(rel);
    }))throw Error();
    handle=await fs.promises.open(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK);
    const st=await handle.stat();
    if(!st.isFile()||st.size>limit||st.size===0||st.nlink!==1||!process.getuid||st.uid!==process.getuid()||
      (st.mode&(config?0o077:0o022)))throw Error();
    const bytes=Buffer.alloc(st.size+1);
    let offset=0;
    while(offset<bytes.length){
      const {bytesRead}=await handle.read(bytes,offset,bytes.length-offset,null);
      if(!bytesRead)break;
      offset+=bytesRead;
    }
    if(offset!==st.size || (await handle.stat()).mtimeMs!==st.mtimeMs)throw Error();
    return new TextDecoder('utf-8',{fatal:true}).decode(bytes.subarray(0,offset));
  }catch(error){
    if(config)throw new LoginError(error?.code==='ENOENT'&&file===homeConfig()?'missing':'file');
    throw Error('Choose a small, local, owner-controlled JSON file.');
  }
  finally{if(handle)await handle.close().catch(()=>{});}
}
const fileStamps=new WeakMap();
const fileStamp=auth=>fileStamps.get(auth);
async function readAccount(file=homeConfig(),v,repair){
  if(v)local(v);
  const f=fs.promises;
  let handle;
  try{
    if(!path.isAbsolute(file)||path.resolve(file)!==file||await f.realpath(file)!==file)
      throw new LoginError('unsafe');
    for(const folder of v?.workspace.workspaceFolders||[]){
      const root=await f.realpath(folder.uri.fsPath).catch(()=>path.resolve(folder.uri.fsPath));
      const rel=path.relative(root,file);
      if(rel!=='..'&&!rel.startsWith('..'+path.sep)&&!path.isAbsolute(rel))throw new LoginError('workspace');
    }
    handle=await f.open(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK);
    const stat=()=>handle.stat({bigint:true});
    let st=await stat();
    if(!st.isFile()||st.nlink!==1n||!process.getuid||Number(st.uid)!==process.getuid()||
       (Number(st.mode)&0o7133))throw new LoginError('unsafe');
    if(st.size<1n||st.size>16384n)throw new LoginError('size');
    async function same(){
      if(v)local(v);
      if(await f.realpath(file)!==file)throw new LoginError('source');
      for(const now of [await stat(),await f.lstat(file,{bigint:true})])
        for(const k of ['dev','ino','mode','uid','nlink','size','mtimeNs','ctimeNs'])
          if(now[k]!==st[k])throw new LoginError('source');
    }
    const bytes=Buffer.alloc(Number(st.size)+1);
    if((await handle.read(bytes,0,bytes.length,0)).bytesRead!==Number(st.size))throw new LoginError('source');
    const auth=parseConfig(new TextDecoder('utf-8',{fatal:true}).decode(bytes.subarray(0,-1)));
    await same();
    if(Number(st.mode)&0o077){
      if(!repair)throw new LoginError('access');
      const label='Make this file private';
      if(!repair()||await v.window.showWarningMessage('Protect this Kattis file?',{modal:true,
        detail:'Other users could have read its personal key. Limit only this file to you? If exposed, replace the key on Kattis and download a new file privately.'},label)!==label||!repair())
        throw new LoginError('cancelled');
      await same();
      if(!repair())throw new LoginError('cancelled');
      await handle.chmod(0o600);
      const updated=await stat();
      if(updated.mtimeNs!==st.mtimeNs||(Number(updated.mode)&0o777)!==0o600)throw new LoginError('source');
      st=updated;await same();
    }
    fileStamps.set(auth,[st.dev,st.ino,st.mtimeNs,st.ctimeNs].join(':'));
    return auth;
  }catch(e){
    if(e instanceof LoginError)throw e;
    throw new LoginError(e.code==='ENOENT'&&file===homeConfig()?'missing':'file');
  }finally{await handle?.close().catch(()=>{});}
}
async function choose(v,config,label) {
  local(v);
  const items=await v.window.showOpenDialog({title:label,openLabel:'Review file',canSelectMany:false,
    canSelectFiles:true,canSelectFolders:false,...(!config?{filters:{JSON:['json']}}:{})});
  if(!items?.length)return;
  if(items.length!==1||items[0].scheme!=='file'||items[0].authority)throw Error('Choose one local file.');
  local(v);
  return items[0].fsPath;
}

// A guided token lives only in Code's host SecretStorage. Existing owner-only
// configuration files stay in place. Unlink never rewrites an external file.
const credentialKey='kattnip.open-kattis.credential';
const tokenValue=value=>typeof value==='string' && /^[\x21-\x7e]{1,4096}$/.test(value) &&
  !/^(?:username|password|token)[:=]/i.test(value);
const vaultError='Cannot access VS Code SecretStorage. Check the system keyring and try again.';
async function savedAccount(secrets) {
  try {
    const raw=await secrets?.get(credentialKey);
    if(raw===undefined)return;
    const value=JSON.parse(raw);
    if(!safeName(value.username)||!tokenValue(value.token)||!routes.has(value.login))throw Error();
    return Object.freeze({username:value.username,token:value.token,login:value.login});
  }catch{throw new LoginError('storage');}
}

async function guidedInput(v,previous,current,alternatives=[]) {
  const ask=async options=>{
    if(!current())return;
    const text=await v.window.showInputBox({ignoreFocusOut:true,...options});
    if(current() && typeof text==='string')return text.trim();
  };
  const invalidName='Use the username from the [user] section of your Kattis configuration.';
  const username=await ask({
    title:'Connect Kattis · Username',
    prompt:'On How to Submit, sign in and choose Download your personal configuration file. Enter its username here.',
    placeHolder:'Kattis username',value:'',
    validateInput:text=>safeName(text.trim())?undefined:invalidName});
  if(username===undefined)return;
  if(!safeName(username))throw Error(invalidName);
  const reuse=previous?.username===username;
  const invalidToken='Paste only the token value from your Kattis configuration.';
  const check=text=>tokenValue(text.trim());
  const token=await ask({
    title:'Connect Kattis · Token for '+username,
    password:true,placeHolder:'Token',
    prompt:'Enter the token for '+username+' from [user]. Do not enter your password.',
    validateInput:text=>check(text)?undefined:invalidToken});
  if(token===undefined)return;
  if(!check(token))throw Error(invalidToken);
  const matching=[...new Set(alternatives.filter(s=>s?.username===username).map(s=>s.login))];
  let login=reuse?previous.login:matching[0]||'/login';
  if(!reuse&&matching.length>1){
    const route=await v.window.showQuickPick(matching,{ignoreFocusOut:true,
      title:'Sign-in path for '+username,placeHolder:'Choose the path in this account’s Kattis configuration.'});
    if(!current()||!matching.includes(route))return;
    login=route;
  }
  if(!routes.has(login))throw new LoginError('route');
  return {auth:Object.freeze({username,token,login}),save:true};
}

const routes=new Set(['/login','/login/','/login/email','/login/email/']);
const failures={
  missing:['discovery','No home configuration found. Choose your Kattis file.'],
  blank:['response','Kattis returned an empty reply. Continue on the official site.'],
  access:['read','This file is not private yet. Select it again to review protection.'],
  workspace:['read','Choose a private copy outside your workspace.'],
  unsafe:['read','Choose the original private local file, without links or shared write access.'],
  size:['read','Choose a nonempty Kattis configuration under 16 KB.'],
  cleanup:['read','Finish disconnecting the saved account before connecting again.'],
  file:['read',badConfig],
  storage:['read',vaultError],
  source:['read','The selected configuration changed. Review it again. No solution sent.'],
  manual:['read','Use the username and token values from your personal configuration.'],
  route:['route','Unexpected login destination. Check your Open Kattis configuration.'],
  dns:['connect','Cannot find open.kattis.com. Check DNS and reconnect.'],
  tls:['connect','Cannot verify the secure connection. Check your certificate settings.'],
  clock:['connect','Check your system date and time before reconnecting.'],
  timeout:['connect','Kattis took too long to respond. Try again later.'],
  network:['connect','Cannot reach Kattis. Check your connection.'],
  rate:['http','Kattis rate limit reached. Wait before retrying.'],
  redirect:['http','Kattis redirected the sign-in. Check the login destination in your configuration.'],
  denied:['http','Access denied. Check access at Open Kattis in your browser.'],
  service:['http','Kattis is unavailable. Try again later.'],
  http:['http','Kattis could not process sign-in. Check the official setup instructions.'],
  restricted:['response','Kattis restricted automated access. Continue in your browser.'],
  challenge:['response','Kattis returned a web page. Check sign-in in your browser.'],
  rejected:['response','Kattis rejected the credentials. Download a fresh configuration on Kattis.'],
  expired:['response','Kattis reported an expired token. Get a current configuration.'],
  unexpected:['response','Unexpected Kattis sign-in response. Check the official setup instructions.'],
  oversized:['response','The Kattis response exceeded the size limit. Try again later.'],
  cookies:['session','Kattis accepted sign-in but provided no usable session for this client. Use the official website for now.'],
  ambiguous:['session','Kattis returned conflicting session cookies. Try again later.'],
  mismatch:['subject','Kattis returned a different account. Choose the matching file.'],
  cancelled:['discovery','Connection cancelled.'],
  local:['discovery','Cannot prepare the sign-in. Check your local configuration.']
};
// Conditions and messages are closed sets. No server, filesystem, network or
// keyring errors become telemetry, exception text or UI.
class LoginError extends Error {
  constructor(outcome,causeClass){
    const [stage,message]=failures[outcome];
    super(message);
    this.outcome=outcome;
    this.stage=stage;
    this.causeClass=causeClass;
  }
}
// Never export a transport error, response, URL, user string or a header.
// Only single-attempt coarse classes leave the host, with no issue history.
const reasonCodes=new Set(['no-cookie','invalid-header','scope','domain','prefix','removed',
  'ancillary','too-large','expired-before-use','invalid-pair']);
function accountReport(trace,reason,stale=false){
  const choose=(value,allowed)=>allowed.includes(value)?value:'unknown';
  return Object.freeze({
    stage:choose(trace.stage,['idle','discovery','read','route','connect','http','response','subject','session']),
    result:choose(trace.outcome,['idle','pending','verified','session',...Object.keys(failures)]),
    reason:reasonCodes.has(reason)?reason:'none',
    duration:choose(trace.duration,['under-1s','1-10s','10s-or-more']),
    response:Number.isInteger(trace.status)&&trace.status>=100&&trace.status<=599?Math.floor(trace.status/100)+'xx':'none',
    authorization:stale?'expired':trace.outcome==='verified'?'named':trace.outcome==='session'?'unnamed':'unconfirmed'
  });
}
function transportFailure(error){
  if(error instanceof LoginError)return error;
  if(error?.rateLimited)return new LoginError('rate');
  const code=error?.code;
  if(['ENOTFOUND','EAI_AGAIN','EAI_FAIL'].includes(code))return new LoginError('dns');
  if(['ETIMEDOUT','ESOCKETTIMEDOUT'].includes(code))return new LoginError('timeout');
  if(code==='CERT_NOT_YET_VALID')return new LoginError('clock');
  if(/^(?:ERR_(?:TLS|SSL)_|CERT_|DEPTH_ZERO_|SELF_SIGNED_|UNABLE_TO_(?:VERIFY|GET_ISSUER))/.test(code))
    return new LoginError('tls');
  return new LoginError('network');
}
function loginBody(auth) {
  // Match Requests form encoding, including literal * and ~.
  const form=new URLSearchParams({user:auth.username,script:'true',token:auth.token});
  return Buffer.from(form.toString().replaceAll('*','%2A').replaceAll('%7E','~'));
}

// RFC 6265 §§5.1–5.4, restricted to a single HTTPS request to /submit on
// open.kattis.com. No cookie jar, redirect, third-party origin or persistence.
function submissionCookies(lines,route,target='/submit'){
  if(!Array.isArray(lines)||!lines.length)throw new LoginError('cookies','no-cookie');
  if(lines.length>32)throw new LoginError('cookies','too-large');
  let reason='invalid-pair';
  const now=Date.now(),jar=new Map();
  for(const header of lines){
    if(typeof header!=='string'||/[\x00-\x1f\x7f]/.test(header))throw new LoginError('cookies','invalid-header');
    const [raw,...attributes]=header.split(';');
    const pair=raw.trim();
    const split=pair.indexOf('=');
    if(split<1)continue;
    const name=pair.slice(0,split);
    try{require('node:http').validateHeaderName(name)}catch{continue}
    const wire=pair.slice(split+1);
    const value=wire.length>=2&&wire.startsWith('"')&&wire.endsWith('"')?wire.slice(1,-1):wire;
    if(!/^[\x21\x23-\x2b\x2d-\x3a\x3c-\x5b\x5d-\x7e]*$/.test(value))continue;
    const attrs=new Map(attributes.map(a=>{
      const [key,...rest]=a.trim().split('=');
      return [key.trim().toLowerCase(),rest.join('=').trim()];
    }));
    const def=route.slice(0,route.lastIndexOf('/'))||'/';
    const scope=attrs.get('path')?.startsWith('/')?attrs.get('path'):def;
    if(scope!=='/'&&scope!=='/submit'&&!(scope==='/submit/'&&target===scope)){reason='scope';continue;}
    const site=attrs.has('domain')?attrs.get('domain').replace(/^\./,'').toLowerCase():domain;
    if(site!==domain&&site!=='kattis.com'){reason='domain';continue;}
    if(/^__(Host|Secure)-/i.test(name)&&!attrs.has('secure')){reason='prefix';continue;}
    if(/^__Host-/i.test(name)&&(attrs.has('domain')||attrs.get('path')!=='/')){reason='prefix';continue;}
    const age=attrs.get('max-age'),expires=Date.parse(attrs.get('expires'));
    const until=/^-?\d+$/.test(age)?now+Number(age)*1000:
      Number.isFinite(expires)?expires:Infinity;
    const key=JSON.stringify([name,scope,site]);
    // A tombstone removes a matching cookie. Successive sets at the same
    // path and domain replace the previous value, per cookie storage rules.
    if(until<=now||!value){reason='removed';jar.delete(key);}
    else jar.set(key,{name,pair,until});
  }
  const accepted=new Map();
  let until=Infinity;
  for(const entry of jar.values()){
    // Script proof comes from the exact login reply. The CLI uses the
    // response jar, with no fixed session name. Omit ancillary state.
    if(/^(?:__(?:Host|Secure)-)?(?:(?:__cf|cf_|_ga|_gid|_gcl_|__utm|analytics|consent|cookieconsent|tracking|preference|csrf|xsrf)|(?:theme|lang|language|locale|timezone|tz|appearance|darkmode|colour|color|pref|prefs|visitor|banner|trackingid)$)/i.test(entry.name))continue;
    if(/(?:^|[._-])(?:theme|locale|preferences?|analytics|language|tracking|consent|csrf|xsrf)(?:[._-]|$)/i.test(entry.name))continue;
    if(accepted.has(entry.name))throw new LoginError('ambiguous');
    accepted.set(entry.name,entry.pair);
    until=Math.min(until,entry.until);
  }
  const cookie=[...accepted.values()].join('; ');
  if(!cookie)throw new LoginError('cookies',jar.size?'ancillary':reason);
  if(cookie.length>16384)throw new LoginError('cookies','too-large');
  return {cookie,until};
}

async function verifyLogin(request,auth,signal,current) {
  const guard=()=>{if(signal.aborted||!current())throw new LoginError('cancelled');};
  guard();
  if(!routes.has(auth.login)||!['/submit','/submit/'].includes(auth.submit??'/submit'))throw new LoginError('route');
  let result;
  try{
    result=await request({route:auth.login,body:loginBody(auth),signal,
      headers:{'Content-Type':'application/x-www-form-urlencoded'}});
  }catch(error){guard();throw transportFailure(error);}
  guard();
  const {code,headers={},text=''}=result||{};
  if(code===429)throw new LoginError('rate');
  if(headers['x-robots-tag']||/<meta\b[^>]*(?:robots|kattnip)/i.test(text))throw new LoginError('restricted');
  if(headers.location||code>=300&&code<400)throw new LoginError('redirect');
  if(code===403)throw new LoginError('denied');
  if(code===401)throw new LoginError('rejected');
  if(code===404)throw new LoginError('route');
  if(code>=500)throw new LoginError('service');
  if(code!==200)throw new LoginError('http');
  const stamp=Date.parse(headers.date);
  if(Number.isFinite(stamp)&&Math.abs(stamp-Date.now())>10*60*1000)throw new LoginError('clock');
  if(headers['cf-mitigated']||/<(?:!doctype\b|html\b|form\b|meta\b|input\b|script\b)/i.test(text))
    throw new LoginError('challenge');
  const type=headers['content-type']?.split(';')[0].trim().toLowerCase();
  if(typeof text!=='string'||type&&!['text/plain','text/html'].includes(type))throw new LoginError('unexpected');
  const content=text.trim();
  if(/^(?:token expired|expired token)\.?$/i.test(content))throw new LoginError('expired');
  if(/^(?:token revoked|invalid token|revoked token|wrong password|invalid credentials)\.?$/i.test(content))
    throw new LoginError('rejected');
  // The official CLI checks HTTP 200. Require an exact, positive script
  // response and applicable cookie. Only a matching name permits identity.
  const match=/^Logged in as ([a-zA-Z0-9_@.+-]{1,150})$/i.exec(content);
  if(!content)throw new LoginError('blank');
  if(match&&match[1]!==auth.username&&match[1]!==auth.username+'.')throw new LoginError('mismatch');
  if(!match&&!/^Login successful\.?$/i.test(content))throw new LoginError('unexpected');
  const session=submissionCookies(headers['set-cookie'],auth.login,auth.submit);
  return {...session,verified:!!match,method:match?'authenticated identity':'credential session'};
}

function clean(value,limit=120) {
  return typeof value==='string' && value.length<=limit && value.trim()===value &&
    !/[\x00-\x1f\x7f<>\u202a-\u202e\u2066-\u2069]/.test(value) && !!value;
}
function check(cond){if(!cond)throw Error(badProfile);}
const object = x=>x!==null && typeof x==='object' && !Array.isArray(x);
function fields(value,keys){check(object(value)&&Object.keys(value).every(k=>keys.includes(k)));}
function parseProfile(text,expected,now=Date.now()) {
  check(typeof text==='string'&&Buffer.byteLength(text)<=1024*1024);
  let x;
  try{x=JSON.parse(text);}catch{throw Error(badProfile);}
  fields(x,['version','account','url','name','at','coverage','score','rank','total','pages']);
  check(x.version===1 && safeName(x.account) && (!expected||x.account===expected));
  check(typeof x.url==='string' && /^https:\/\/open\.kattis\.com\/users\/[a-zA-Z0-9_-]{1,120}$/.test(x.url));
  const handle=x.url.split('/').at(-1);
  check(handle===x.account);
  check(!Object.hasOwn(x,'name')||clean(x.name));
  const at=typeof x.at==='string' && /^\d{4}-\d{2}-\d{2}T\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(x.at)?Date.parse(x.at):NaN;
  check(Number.isFinite(at)&&at<=now+60000&&new Date(at).toISOString().slice(0,19)===x.at.slice(0,19));
  check(['partial','complete','private'].includes(x.coverage));
  for(const key of ['score','rank','total']){
    if(!Object.hasOwn(x,key))continue;
    check(Number.isFinite(x[key])&&x[key]>=0&&x[key]<1e9);
    if(key!=='score')check(Number.isInteger(x[key])&&(key!=='rank'||x[key]>0));
  }
  check(Array.isArray(x.pages)&&x.pages.length<=32);
  if(x.coverage==='private')check(!x.pages.length);
  if(x.coverage==='complete')check(Number.isInteger(x.total)&&x.pages.length>0);
  const accepted=new Map(),seen=new Set();
  let count=0;
  for(const page of x.pages){
    fields(page,['number','rows']);
    check(Number.isInteger(page.number)&&page.number===seen.size+1&&!seen.has(page.number));
    seen.add(page.number);
    check(Array.isArray(page.rows)&&page.rows.length<=500);
    for(const row of page.rows){
      fields(row,['slug','title','status']);
      check(++count<=5000&&typeof row.slug==='string'&&identifier.test(row.slug));
      check(clean(row.title)&&['solved','partial','attempted'].includes(row.status));
      const old=accepted.get(row.slug);
      check(!old || (old.status===row.status&&old.title===row.title));
      accepted.set(row.slug,{slug:row.slug,url:origin+'/problems/'+row.slug,title:row.title,status:row.status});
    }
  }
  const rows=Array.from(accepted.values()),solved=rows.filter(row=>row.status==='solved').length;
  if(x.total!==undefined)check(x.total>=solved);
  if(x.coverage==='complete')check(x.total===solved);
  return {url:x.url,handle,name:x.name||handle,account:x.account,score:x.score,rank:x.rank,total:x.total,
    at:new Date(at).toISOString(),coverage:x.coverage,source:'User-provided snapshot',rows};
}

module.exports={LoginError,accountReport,domain,origin,homeConfig,local,badConfig,safeName,accountKey,fingerprint,readAccount,parseConfig,
  fileStamp,choose,ownerFile,verifyLogin,parseProfile,credentialKey,savedAccount,guidedInput,vaultError};
