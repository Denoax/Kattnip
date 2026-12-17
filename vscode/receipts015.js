'use strict';
const {origin} = require('./account015');

// Status IDs follow Kattis/kattis-cli at ccd55b4. 7 and 15 are reserved.
const verdicts=['New','New','Waiting for compile','Compiling','Waiting for run','Running',
 'Judge Error',null,'Compile Error','Run Time Error','Memory Limit Exceeded','Output Limit Exceeded',
 'Time Limit Exceeded','Illegal Function','Wrong Answer',null,'Accepted'];
const priorKey='kattnip.015.receipts';
const receiptBase=origin+'/submissions/';
const numericID=id=>typeof id==='string'&&/^[1-9]\d{0,19}$/.test(id);
const isFailure=id=>Number.isInteger(id)&&id>=8&&id<=14;
const uncertain='The submission may have reached Kattis. Check your submissions before sending again.';
const manual='Open the receipt in your browser. Automated status access is restricted. Import a saved result to review it here.';
const hint='Refresh later. No second submission was made.';
const unavailable='Verdict unavailable';
const safeText=s=>s.replace(/[\x00-\x08\x0b-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g,' ').trim().slice(0,1600);
function compiler(html) {
  if(typeof html!=='string'||html.length>65536)return;
  const m=/<pre(?:\s[^>]{0,512})?>([\s\S]{1,32768}?)<\/pre\s*>/i.exec(html);
  if(!m||/<|>/.test(m[1]))return;
  const t=safeText(m[1].replace(/&(amp|lt|gt|quot|apos|#39|#x27);/gi,(_,key)=>
    ({amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",'#39':"'",'#x27':"'"})[key.toLowerCase()]));
  return t||undefined;
}

function uploadID(result) {
  if(result?.code!==200||result.headers?.location||result.headers?.['x-robots-tag']||
    typeof result.text!=='string'||result.text.length>65536||/<(?:form|input|script|meta)\b/i.test(result.text))throw Error(uncertain);
  const text=result.text.replace(/<br\s*\/?>/gi,'\n').trim();
  const match=/^(?:Submission received\.?\s+)?Submission ID:\s*([1-9]\d{0,19})\.?$/.exec(text);
  if(!match)throw Error(uncertain);
  return match[1];
}
function parseVerdict(data,id,manualImport=false) {
  const invalid='The result does not match this Open Kattis receipt.';
  if(!numericID(id)||!data||typeof data!=='object'||Array.isArray(data))throw Error(invalid);
  const echo=data.submission_id;
  for(const key of ['submission_id','submissionId','id']){
    if(!Object.hasOwn(data,key))continue;
    const ref=data[key];
    if(ref!==id&&!(Number.isSafeInteger(ref)&&String(ref)===id))throw Error(invalid);
  }
  if(manualImport&&echo==null)throw Error(invalid);
  const value=data.status_id;
  if(!Number.isInteger(value)||!verdicts[value])throw Error('Unknown Kattis status. '+hint);
  const idx=data.testcase_index;
  const detail=Number.isSafeInteger(idx)&&idx>0 && (value===5||isFailure(value))
    ?'Test case '+idx:'Open Kattis · #'+id;
  const diagnostic=value===8?compiler(data.feedback_html):undefined;
  return {status:verdicts[value],final:value>5,value,detail,diagnostic,
    correlation:manualImport?'User import':echo==null?'Receipt URL and session':'Matching submission ID'};
}
function parseManual(text,saved,account) {
  if(typeof text!=='string'||text.length>131072)throw Error('Select the result JSON for this exact revision.');
  let data;
  try{data=JSON.parse(text);}catch{throw Error('Invalid result JSON.');}
  if(data?.account!==account || data?.url!==saved.row.url || data?.slug!==saved.row.slug ||
    data?.sha256!==saved.row.sha256)throw Error('Account, problem, receipt or revision differs.');
  return parseVerdict(data,saved.row.id,true);
}
function parseObservation(text,expected) {
  const invalid='Choose a local failure report matching this exact public problem and C++ revision.';
  let data;
  try{data=JSON.parse(text);}catch{throw Error(invalid);}
  const fields=['version','source','slug','url','sha256','status_id','testcase_index','feedback_html'];
  if(!data||typeof data!=='object'||data.version!==1||!['simulated','user'].includes(data.source)||
    Object.keys(data).some(k=>!fields.includes(k))||!isFailure(data.status_id)||
    data.url!==expected.url||data.slug!==expected.slug||data.sha256!==expected.sha256||
    (Object.hasOwn(data,'testcase_index')&&(!Number.isSafeInteger(data.testcase_index)||data.testcase_index<1))||
    (Object.hasOwn(data,'feedback_html')&&(data.status_id!==8||!compiler(data.feedback_html))))throw Error(invalid);
  const verdict=verdicts[data.status_id],label=data.source==='simulated'?'Simulated':'Unverified';
  return Object.freeze({slug:data.slug,sha256:data.sha256,status:label+' · '+verdict,
    provenance:data.source,verdict,diagnostic:compiler(data.feedback_html),
    detail:'Local report only'+(data.testcase_index?' · Test case '+data.testcase_index:'')});
}
function failRead(saved,error) {
  saved.confirmed=null;
  saved.result=null;
  Object.assign(saved.row,{status:unavailable,final:false,diagnostic:undefined,
    detail:error||hint,correlation:undefined,provenance:undefined,canExplain:false});
}
function setResult(saved,data,isManual=false) {
  const {value,...patch}=data;
  // User-led import and transport-only correlation can never unlock Accepted review.
  saved.confirmed=null;
  if(!isManual&&value===16&&data.correlation==='Matching submission ID')
    saved.confirmed=saved.receiptProof??=Object.freeze({receipt:saved.row.id,verdict:value,digest:saved.row.sha256});
  saved.result=Object.freeze({value,provenance:isManual?'user':'official'});
  Object.assign(saved.row,patch,{provenance:saved.result.provenance,
    canExplain:isFailure(value),updated:Date.now()});
  if(isManual){
    saved.row.status='User import · '+patch.status;
    saved.row.detail='Unverified record · '+patch.detail;
  }
}

// This protocol is usable with controlled transports only while Open Kattis
// disallows /submissions. The live HTTPS transport has a separate path allowlist.
async function poll({request,job,cookie,saved,once,wait,valid,notify,readAllowed,max=32}) {
  const row=saved.row,started=Date.now();
  if(!readAllowed){
    row.detail=manual;
    row.manualOnly=true;
    notify();
    return;
  }
  saved.confirmed=null;
  const paused=' Judging paused. Refresh the verdict in VS Code.';
  for(let n=0;valid() && n<max;n++){
    try{
      const result=await request({route:'/submissions/'+row.id+'?json',
        headers:{Cookie:cookie},signal:job.controller.signal});
      if(!valid())return;
      if(result.code===429){
        const seconds=result.headers?.['retry-after'];
        const waitMs=/^\d{1,7}$/.test(seconds)?Number(seconds)*1000:Date.parse(seconds)-Date.now();
        row.retryAt=Date.now()+Math.max(1000,Number.isFinite(waitMs)?waitMs:60000);
        failRead(saved,'Kattis rate limit reached. Retry later.');
        return;
      }
      if(result.code!==200||result.headers?.location||result.headers?.['x-robots-tag'])throw Error();
      let next;
      try{next=parseVerdict(JSON.parse(result.text),row.id);}
      catch(e){failRead(saved,e.message.startsWith('Unknown Kattis')?e.message:hint);return;}
      setResult(saved,next);
      notify();
      if(row.final)return;
      const ms=result.headers?.['x-kattis-nextpoll'];
      const pause=/^\d{1,7}$/.test(ms)?Math.max(1000,Number(ms)):Infinity;
      if(once||Date.now()-started+pause>60000||n===max-1){row.detail+=paused;return;}
      await wait(pause,undefined,{signal:job.controller.signal});
    }catch{if(valid())failRead(saved);return;}
  }
}

// Kattnip owns only this bounded, local SecretStorage record. Never retain cookies,
// source, account names, compiler text, editor URIs, command arguments or verdict proof.
function receiptStore(secrets) {
  // Owner is the existing opaque origin-bound account key. A different
  // window must not erase these rows just by selecting its own account.
  const keyFor=owner=>'kattnip.018.receipts.'+owner;
  let pending=Promise.resolve();
  function queue(work){
    pending=pending.then(work,work).catch(()=>false);
    return pending;
  }
  async function load(owner){
    if(!secrets?.get)return [];
    await pending;
    try{
      const data=JSON.parse(await secrets.get(keyFor(owner))??await secrets.get(priorKey));
      if(data?.host!==origin||data.user!==owner||!Array.isArray(data.entries))return [];
      const results=[];
      for(const e of data.entries.slice(0,32)){
        if(!e||typeof e.slug!=='string'||!/^[a-z0-9][a-z0-9-]{0,79}$/.test(e.slug)||
          typeof e.sha256!=='string'||!/^[a-f0-9]{64}$/.test(e.sha256)||!Number.isSafeInteger(e.at)||
          !(e.id===null||numericID(e.id)))continue;
        const {slug,id,sha256,at}=e;
        const row={slug,id,sha256,at,status:id?'Saved receipt':'Receipt unconfirmed',final:false,
          detail:id?manual:uncertain,provenance:'saved',manualOnly:true};
        row.url=id?receiptBase+id:origin+'/submissions';
        results.push(row);
      }
      return results;
    }catch{return [];}
  }
  function save(owner,rows) {
    if(!secrets?.store)return Promise.resolve(false);
    const entries=rows.filter(r=>r.id||r.status==='Receipt unconfirmed').slice(0,32).map(({slug,id,sha256,at})=>({slug,id,sha256,at}));
    const body=JSON.stringify({host:origin,user:owner,entries});
    return queue(async()=>{await secrets.store(keyFor(owner),body);return true;});
  }
  const clear=owner=>queue(async()=>{
    if(!owner)return false;
    if(!secrets)return true;
    await secrets.delete(keyFor(owner));
    const legacy=await secrets.get(priorKey);
    if(legacy){
      const previous=JSON.parse(legacy);
      if(previous?.host===origin&&previous.user===owner)await secrets.delete(priorKey);
    }
    return true;
  });
  return {load,save,clear};
}

module.exports={numericID,isFailure,uncertain,manual,receiptBase,compiler,uploadID,
  parseVerdict,parseManual,parseObservation,failRead,setResult,poll,receiptStore,verdicts};
