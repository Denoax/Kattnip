import {grant, setup, pending, status, page, same, cancelOpen, disconnect, openProblem, confirmed} from "./bridge.js";

async function start(){
  try {
    await chrome.sidePanel.setPanelBehavior({openPanelOnActionClick:true});
    await chrome.sidePanel.setOptions({enabled:true,path:"panel.html"});
  } catch {
    await chrome.action.setTitle({title:"Kattnip requires a Chromium browser with the side panel enabled. Check browser support or contact your administrator."});
    await chrome.action.setBadgeText({text:"!"});
    return;
  }
  await chrome.action.setTitle({title:"Open Kattnip"});
  await chrome.action.setBadgeText({text:""});
  await setup();
  await chrome.alarms.create("kattnip.lease",{periodInMinutes:1});
}
chrome.runtime.onInstalled.addListener(()=>start().catch(()=>{}));
chrome.runtime.onStartup.addListener(()=>start().catch(()=>{}));

// Only the most recently focused window may follow, never a dormant panel.
// Invalidate in-flight transactions on navigation, even for explicit Open.
let serial=0;
async function observe(ticket){
  const link=await grant();
  if(!link || ticket!==serial)return;
  const prior=await pending();
  if(prior){
    const active=await page(prior.follow?null:prior.windowId);
    if(ticket!==serial)return;
    if(active?.revision!==prior.revision || active.tabId!==prior.tabId || Date.now()>=prior.until)
      await cancelOpen(link,false,prior.id);
  }
  if(link.follow!==true || ticket!==serial)return;
  const doc=await page();
  if(!doc || ticket!==serial)return;
  try {
    const host=await status(link);
    if(ticket!==serial || !same(doc,await page()))return;
    if(host.online && host.open===doc.slug){
      if(prior && host.handoff?.state==="open" && host.handoff.id===prior.id &&
         host.handoff.slug===doc.slug && prior.revision===doc.revision)await confirmed(prior.id);
    } else await openProblem(link,doc,true);
  }catch(err){
    if(err.code==="expired")await disconnect(link,true).catch(()=>{});
  }
}
function follow(){void observe(++serial).catch(()=>{})}
chrome.storage.onChanged.addListener((changes,area)=>{if(area==="session" && changes.paired018)follow()});
chrome.tabs.onActivated.addListener(follow);
chrome.tabs.onUpdated.addListener((_,change,tab)=>{if(tab.active && (change.url || change.status))follow()});
chrome.runtime.onMessage.addListener((message,sender)=>{
  if(message?.type==="listener-ready" && sender.id===chrome.runtime.id && sender.frameId===0 &&
    sender.tab?.active && !sender.tab.incognito && sender.origin==="https://open.kattis.com")follow();
});
chrome.windows.onFocusChanged.addListener(id=>{if(id!==chrome.windows.WINDOW_ID_NONE)follow()});

chrome.alarms.onAlarm.addListener(async alarm=>{
  if(alarm.name!=="kattnip.lease")return;
  const link=await grant();
  if(link)await status(link).catch(e=>{if(e.code==="expired")return disconnect(link,true)});
});

// A setup return is tied to one navigation. A reload or redirect must
// invalidate it even if the tab will ultimately have the same URL again.
async function forgetReturn(id,windowId){
  const name="kattnipReturn"+windowId;
  if((await chrome.storage.session.get(name))[name]?.id===id)
    await chrome.storage.session.remove(name);
}
chrome.tabs.onUpdated.addListener((id,change,tab)=>{
  if(change.url||change.status==="loading")void forgetReturn(id,tab.windowId);
});
chrome.tabs.onRemoved.addListener((id,info)=>void forgetReturn(id,info.windowId));
