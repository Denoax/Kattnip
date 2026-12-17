// Trusted extension pages and service worker only. Content script receives
// document-scoped requests, never session / receipt / readiness / Code data.
const app="http://127.0.0.1:8765";
const {session,local}=chrome.storage;
const key="paired018", receiptKey="kePairRevocation015", job="opening018";
const token=v=>typeof v==="string" && /^[a-zA-Z0-9_-]{43}$/.test(v);
const lock=fn=>navigator.locks.request("Kattnip018",fn);
const read=async(storage,name)=>(await storage.get(name))[name];
const proof=()=>read(local,receiptKey);
function error(code){return Object.assign(new Error("Connection unavailable"),{code})}
async function send(path,body,auth,signal=AbortSignal.timeout(5300)){
  const headers={"Content-Type":"application/json"};
  if(auth)headers.Authorization="Bearer "+auth;
  const result=await fetch(app+path,{method:"POST",headers,body:JSON.stringify(body),signal,
    credentials:"omit",cache:"no-store",redirect:"error",referrerPolicy:"no-referrer"});
  const answer=await result.json();
  if(!result.ok){
    if(path==="/pair" && body.action==="redeem"){
      if(result.status===410 && answer.error?.startsWith("Code expired"))throw error("expired");
      if(result.status===400 || result.status===429 || (result.status===410 && answer.error!=="stale"))
        throw error(result.status===429?"limited":"invalid");
    }
    if(path==="/pair" && result.status===403 && !auth)throw error("denied");
    if(result.status===401 || (result.status===403 && auth))throw error("expired");
    throw error(answer.error || "offline");
  }
  return answer;
}
export async function grant(){
  const data=await read(session,key);
  return token(data?.session) && data.protocol===18? data:null;
}
async function retire(){
  // Restart proofs have only one purpose. Leave old draft storage untouched.
  if(await grant())return;
  const receipt=await proof();
  if(!token(receipt))return;
  await send("/pair",{action:"restart",receipt});
  if(await proof()===receipt)await local.remove(receiptKey);
}
export function setup(){
  return lock(async()=>{
    await local.setAccessLevel({accessLevel:"TRUSTED_CONTEXTS"});
    await session.remove(["kePanel015","keFollow"]);
    await retire();
  });
}
export async function prepare(previous){
  return lock(async()=>{
    if(await grant())throw error("busy");
    await retire();
    const nonce=previous?.nonce || crypto.randomUUID(), start=Date.now();
    const result=await send("/pair",{action:"ready",nonce,protocol:18,version:chrome.runtime.getManifest().version});
    if(result?.state!=="ready" || result.nonce!==nonce || result.protocol!==18 || !token(result.ready) ||
       !Number.isInteger(result.ms) || result.ms<=0 || result.ms>120000)throw error("denied");
    if(previous && result.ready!==previous.ready){
      await withdraw(result.ready);
      throw error(Date.now()>=previous.until?"stale":"reset");
    }
    if(result.invitation==="expired"||result.invitation==="closed")throw error(result.invitation);
    return {ready:result.ready,nonce,until:start+result.ms,checked:start};
  });
}
export const withdraw=ready=>send("/pair",{action:"withdraw",ready});
export async function pair(code,registration,windowId){
  return lock(async()=>{
    if(!registration || Date.now()>=registration.until || await grant())throw error("stale");
    if(!/^\d{8}$/.test(code))throw error("invalid");
    const result=await send("/pair",{action:"redeem",code,ready:registration.ready});
    if(!token(result.session)||!token(result.receipt))throw error("invalid");
    try {
      await local.set({[receiptKey]:result.receipt});
      await session.remove(job);
      await session.set({[key]:{protocol:18,session:result.session,follow:null,windowId}});
    } catch {
      await send("/pair",{action:"disconnect"},result.session).catch(()=>{});
      throw error("save");
    }
  });
}
async function assertCurrent(link){
  const live=await grant();
  if(!link || live?.session!==link.session)throw error("expired");
  return live;
}
export const consent=(link,follow)=>lock(async()=>{
  const updated={...await assertCurrent(link),follow:follow===true};
  await session.set({[key]:updated});
  if((await assertCurrent(link)).follow!==updated.follow)throw error("save");
  if(!updated.follow)await cancelLocked(link,true);
});
export const disconnect=(link,expired=false)=>lock(async()=>{
  await assertCurrent(link);
  await session.remove([key,job,"kattnipReturn"+link.windowId]);
  if(!expired)await send("/pair",{action:"disconnect"},link.session);
  await local.remove(receiptKey);
});
export const model=link=>send("/pair",{action:"model"},link.session);
export const unshare=link=>send("/pair",{action:"unshare"},link.session);
export const proceed=link=>send("/pair",{action:"continue"},link.session);
export const claim=(link,id)=>send("/pair",{action:"claim",id},link.session);
export const account=link=>send("/pair",{action:"account"},link.session);
export async function status(link){
  const data=await send("/api/panel",{action:"state"},link.session);
  if(data?.protocol!==18 || typeof data.online!=="boolean" ||
    !(data.open===null||/^[a-z0-9][a-z0-9-]{0,79}$/.test(data.open)))throw error("stale");
  return data;
}
// A URL match is necessary, never sufficient. The isolated top-frame script
// must still authorize the public statement, its canonical URL and revision.
export function problemSlug(url){
  const match=/^https:\/\/open\.kattis\.com\/problems\/([a-z0-9][a-z0-9-]{0,79})\/?(?:\?tab=statement|\?language=en)?(?:#[a-zA-Z]+)?$/.exec(url||"");
  if(!match || (url.includes("#")&&!/#(?:statement|input|output|samples?)$/i.test(url)))return null;
  return match[1];
}
export async function page(windowId,type="observe",expected){
  const [tab]=await chrome.tabs.query(windowId==null?{active:true,lastFocusedWindow:true}:{active:true,windowId});
  const slug=problemSlug(tab?.url);
  if(!slug || tab.incognito || tab.pendingUrl || tab.status!=="complete")return null;
  try{
    const {id:tabId,url}=tab;
    const doc=await chrome.tabs.sendMessage(tabId,{type,revision:expected?.revision,index:expected?.index},{frameId:0});
    if(!doc?.revision || doc.slug!==slug)return null;
    const current=await chrome.tabs.get(tabId);
    if(current.url!==url || !current.active || current.pendingUrl || current.status!=="complete")return null;
    return {...doc,tabId,url,windowId:tab.windowId};
  }catch{return null}
}
export const same=(a,b)=>!!a && !!b && a.tabId===b.tabId && a.revision===b.revision && a.slug===b.slug;
export const pending=()=>read(session,job);
async function finish(id){
  if((await pending())?.id===id)await session.remove(job);
}
export const cancelOpen=(link,autoOnly=false,id)=>lock(()=>cancelLocked(link,autoOnly,id));
async function cancelLocked(link,autoOnly,id){
  if((await grant())?.session!==link.session)return;
  const prior=await pending();
  if(!prior || (id && prior.id!==id) || (autoOnly && !prior.follow))return;
  await finish(prior.id);
  await send("/api/panel",{action:"cancel",id:prior.id},link.session).catch(()=>{});
}
export async function openProblem(link,doc,follow){
  const id=crypto.randomUUID();
  const allowed=await lock(async()=>{
    const live=await assertCurrent(link);
    if(follow && live.follow!==true)return false;
    const earlier=await pending();
    if(earlier && earlier.until>Date.now())return false;
    if(!same(doc,await page(follow?null:doc.windowId)))return false;
    await session.set({[job]:{id,follow,tabId:doc.tabId,windowId:doc.windowId,revision:doc.revision,until:Date.now()+15000}});
    return true;
  });
  if(!allowed)return;
  try{
    const data=await send("/api/panel",{action:"open",id,slug:doc.slug,follow},link.session);
    if(data?.id!==id || !["open","pending"].includes(data.state))throw error("open");
    // Even an immediate response waits for a matching host advertisement.
    if(!same(doc,await page(follow?null:doc.windowId)))await cancelOpen(link,false,id);
  }catch(err){await cancelOpen(link,false,id);throw err}
}
export const confirmed=id=>lock(()=>finish(id));
export const explain=(link,body,signal)=>send("/api/statement",body,link.session,signal);
export const cancelLesson=(link,id)=>send("/api/statement",{cancel:id},link.session);
