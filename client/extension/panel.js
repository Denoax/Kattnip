import {field} from "./shared/field.js";
import {paintRidge} from "./ridge.js";
import * as bridge from "./bridge.js";
import {lesson} from "./lesson.js";

const $=selector=>document.querySelector(selector);
const activeWindow=(await chrome.windows.getCurrent()).id;
const header=$(".panel-header"), details=$(".ke-link"),summary=$("summary"), form=$(".panel-pair"),
  brand=$(".panel-menu-trigger"), consent=$("#consent"), toggle=$("#follow"),
  pairStatus=$("#pair-status"), code=$("#invite"), action=$(".pair-now"), scenery=$("#scenery"),
  panel=$("#panel"), open=$("#open"), message=$("#message"), statement=$("#statement");
const element=(tag,text,className)=>{
  const el=document.createElement(tag);
  if(text!=null)el.textContent=text;
  if(className)el.className=className;
  return el;
};
const logo=()=>brand.querySelector("svg").cloneNode(true);

$(".stamp").append(logo());
let current,link,host,registration,turn=0,attempt=0,sceneTimer,busy=false,choice=false;
let art,opens=false,priorId,asked,interrupted,polling=false,pollAt=0,statusRequest=0;
function chooseProvider(){
  if(!link){showDevices();return}
  void bridge.model(link).then(()=>message.textContent="Choose a model privately in VS Code.",()=>message.textContent="Reconnect to VS Code first.");
}
const tutor=lesson({chooseProvider,route:()=>host?.route?.generation,current:()=>current,grant:()=>link,model:()=>host?.model&&KattnipRoute(host.route).active?([KattnipRoute(host.route).name,host.model,KattnipRoute(host.route).cost].join(" · ")):null,notify:text=>message.textContent=text});

function resize(){
  clearTimeout(sceneTimer);
  if(!scenery.hidden)sceneTimer=setTimeout(()=>paintRidge(scenery.firstElementChild),100);
}
window.addEventListener("resize",resize);
function resetPair(text=""){
  const pending=registration;
  registration=null;
  if(pending)void bridge.withdraw(pending.ready).catch(()=>{});
  pairStatus.textContent=text;
  code.value="";
  setStep(false);
}
function explainReset(reason){
  const text={
    expired:"The one-minute code expired. Pair browser for a fresh code.",
    stale:"Pairing ended. Pair browser for a fresh code.",
    reset:"The service reset this invitation. Pair browser again.",
    closed:"VS Code stopped sending updates. Reopen Kattnip and connect again.",
    switch:"Changing tabs canceled pairing. Pair browser again for a new code."
  };
  resetPair(text[reason] || "Couldn’t reach the local service. Start the Linux service and try again.");
  action.focus();
}
function setStep(next){
  const ready=!!registration && registration.until>Date.now();
  next=next && ready;
  $("#back-brave").hidden=!next;
  $("#back-brave").disabled=busy;
  $("#instructions").textContent=next ?
    "In VS Code choose Get pairing code. Enter the eight digits here within 60 seconds." :
    ready?"Chromium is ready. Continue to enter the code.":"Start the local Kattnip service, then pair this browser.";
  action.textContent=busy?"Pairing…":next?"Pair devices":ready?"Continue":"Pair browser";
  action.disabled=busy;
  code.disabled=busy;
  code.hidden=!next;
  $("#withdraw").hidden=!ready;
}
let deviceInvoker;
function showDevices(invoker=brand){
  deviceInvoker=invoker;
  details.open=true;
  $("#welcome-heading").focus();
}
function closeDevices(){
  details.open=false;
  (deviceInvoker?.getClientRects().length?deviceInvoker:brand).focus();
}
$("#back-brave").onclick=()=>{setStep(false);action.focus()};
$("#withdraw").onclick=()=>{attempt++;busy=false;resetPair();action.focus()};
$(".panel-exit").onclick=closeDevices;
details.ontoggle=()=>{
  if(!details.open && !link){attempt++;busy=false;resetPair()}
  if(details.open){tutor.suspend();tutor.close();}
};
$("#connect").onclick=()=>showDevices($("#connect"));
form.onsubmit=async event=>{
  event.preventDefault();
  if(busy || link || !current || !details.open)return;
  if(registration && code.hidden){setStep(true);code.focus();return}
  if(registration && !/^\d{4} ?\d{4}$/.test(code.value)){
    pairStatus.textContent="Enter the eight-digit code from VS Code.";code.focus();return;
  }
  const id=++attempt;
  busy=true;
  setStep(!!registration);
  pairStatus.textContent="Connecting…";
  try{
    if(!registration){
      const result=await bridge.prepare();
      if(id!==attempt || !details.open){void bridge.withdraw(result.ready).catch(()=>{});return}
      registration=result;
      pairStatus.textContent="";
    } else {
      await bridge.pair(code.value.replace(" ",""),registration,activeWindow);
      registration=null;
      code.value="";
      details.open=false;
      pollAt=0;void sync();
    }
  }catch(err){
    if(id!==attempt)return;
    if(registration && ["expired","closed","stale","reset"].includes(err.code)){
      busy=false;explainReset(err.code);
    }else if(registration && err.code==="limited"){
      pairStatus.textContent="Too many attempts. Wait a minute and request a new code.";
      code.value="";
    }else if(registration && ["invalid","busy"].includes(err.code)){
      pairStatus.textContent="Check your code or choose Get pairing code in VS Code for a new one.";
      code.value="";
    }else resetPair(err.code==="stale"?"Pairing expired. Pair browser again.":
      err.code==="denied"?"Use the registered Kattnip extension and the matching service.":
      err.code==="busy"?"Another pairing is active. Cancel it or retry shortly.":
      "Start the Linux service from START.md, then try again.");
  } finally {
    if(id===attempt){
      busy=false;setStep(!!registration);
      if(registration)code.focus();
    }
  }
};
$("#disconnect").onclick=async()=>{
  if(!link)return;
  const before=link;
  tutor.close();
  try{await bridge.disconnect(before)}
  catch{pairStatus.textContent="Check the service and disconnect in VS Code."}
  void sync();
};
let working=false;
const outside=element("button","Kattis account","account-outside");
scenery.append(outside);outside.hidden=true;
const sheet=element('dialog',null,'account-sheet');
sheet.setAttribute('aria-label','Kattis account');
document.body.append(sheet);
function startSetup(live){
  const title=element('h2','Kattis account'),hint=element('p','For a new account, sign in on Kattis and download your configuration. For a saved account or file, continue in VS Code.');
  const next=element('button','Continue on Kattis'),local=element('button','Manage in VS Code'),cancel=element('button','Cancel');
  hint.setAttribute('role','status');
  cancel.onclick=()=>sheet.close();
  if(!live||live.windowId!==activeWindow){
    hint.textContent=live?'Use the browser window paired with VS Code.':'Connect this browser to VS Code first.';
    sheet.replaceChildren(title,hint,cancel);
  }else{
    const run=async proceed=>{
      next.disabled=local.disabled=true;
      try{
        if((await bridge.grant())?.session!==live.session)throw Error();
        await (proceed?bridge.proceed:bridge.account)(live);
        hint.textContent='Continue in your paired VS Code window.';
        cancel.textContent='Done';next.hidden=local.hidden=true;cancel.focus();
      }catch{hint.textContent='Check your paired VS Code window.';next.disabled=local.disabled=false}
    };
    next.onclick=()=>run(true);local.onclick=()=>run(false);
    sheet.replaceChildren(title,hint,next,local,cancel);
  }
  if(!sheet.open)sheet.showModal();
}
$("#account").onclick=()=>startSetup(link);
async function handleSetup(live,{id,step}){
  if(working||live.windowId!==activeWindow||!['guide','file','return'].includes(step))return;
  working=true;
  const key='kattnipReturn'+activeWindow;
  try{
    if(!(await bridge.claim(live,id)).claimed||(await bridge.grant())?.session!==live.session)return;
    if(step==='return'){
      const prior=(await chrome.storage.session.get(key))[key];
      await chrome.storage.session.remove(key);
      if(!prior || prior.until<=Date.now() || prior.session!==live.session || !bridge.problemSlug(prior.url))return;
      const tab=await chrome.tabs.get(prior.id);
      if(tab.windowId!==activeWindow || tab.incognito || tab.url!==prior.url || tab.pendingUrl ||
         tab.status!=="complete" || (await bridge.grant())?.session!==live.session)return;
      await chrome.tabs.update(tab.id,{active:true});
      return;
    }
    sheet.close();
    // Keep the exact URL only after the same public-document check as the reader.
    const doc=await bridge.page(activeWindow);
    if(doc && bridge.same(current,doc) && (await bridge.grant())?.session===live.session){
      await chrome.storage.session.set({[key]:{session:live.session,id:doc.tabId,url:doc.url,until:Date.now()+600000}});
    }
    const url='https://open.kattis.com/'+(step==='file'?'download/kattisrc':'info/submit');
    const found=(await chrome.tabs.query({windowId:activeWindow,url})).find(t=>!t.incognito&&!t.pendingUrl&&t.url===url);
    if((await bridge.grant())?.session!==live.session)return;
    if(found)await chrome.tabs.update(found.id,{active:true});
    else await chrome.tabs.create({windowId:activeWindow,url,active:true});
    await chrome.windows.update(activeWindow,{focused:true});
  }catch{pairStatus.textContent='Use the official link in VS Code.'}
  finally{working=false}
}

function navigation(){
  const menu=element("dialog",null,"panel-menu");
  menu.id="navigation";menu.setAttribute("aria-label","Kattnip navigation");
  brand.setAttribute("aria-controls",menu.id);
  const top=element("div",null,"panel-menu-head"),exit=element("button",null,"panel-menu-exit");
  exit.setAttribute("aria-label","Close menu");exit.onclick=()=>menu.close();
  top.append(logo(),element("h2","Kattnip"),exit);
  menu.append(top);
  const entries=[
    ["Model",chooseProvider,"M4 5h16v14H4z M8 10h8M8 14h5"],
    ["Problem details",()=>{$("h1").focus()},"M5 4h14v16H5z M9 9h6M9 14h4"],
    ["Paired devices",()=>showDevices(),"M10 7H8a5 5 0 0 0 0 10h2m4 0h2a5 5 0 0 0 0-10h-2m-6 5h8"],
    ["About me",()=>globalThis.showAbout(brand),"M4 20q1-6 8-6t8 6M8 7a4 4 0 1 0 8 0 4 4 0 1 0-8 0Z"]
  ];
  for(const [label,run,d] of entries){
    const row=element("button",null,"nav-entry");
    const svg=document.createElementNS("http://www.w3.org/2000/svg","svg");
    const path=document.createElementNS(svg.namespaceURI,"path");
    svg.setAttribute("viewBox","0 0 24 24");svg.setAttribute("aria-hidden","true");
    path.setAttribute("d",d);svg.append(path);row.append(svg,element("span",label));
    row.onclick=()=>{menu.close();run()};menu.append(row);
  }
  const legal=KnNotices.button(()=>{menu.close();KnNotices.open(brand)});
  legal.classList.add("nav-entry");menu.append(legal);
  const identity=KnIdentity("Kattnip",[
    ["Kattis account",()=>{menu.close();startSetup(link)}]
  ]);
  // A projected profile prepends text to this list. Move focus to its first real control.
  identity.querySelector(":scope > button").addEventListener("click",()=>{
    const rows=identity.firstElementChild;
    if(!rows.hidden)rows.querySelector("button:not([disabled]),a[href]")?.focus();
  });
  menu.append(identity);
  brand.onclick=()=>{tutor.suspend();tutor.close();details.open=false;menu.showModal();brand.setAttribute("aria-expanded","true")};
  menu.onclose=()=>brand.setAttribute("aria-expanded","false");
  menu.onclick=e=>{
    const r=menu.getBoundingClientRect();
    if(e.target===menu && (e.clientX>r.right || e.clientX<r.left || e.clientY<r.top || e.clientY>r.bottom))menu.close();
  };
  document.body.append(menu);
  return menu;
}
const menu=navigation();

function paintSwitch(){
  const canvas=$(".field-of-dots canvas"),c=canvas.getContext("2d");
  for(let y=0;y<430;y+=10)for(let x=0;x<820;x+=10){
    const noise=Math.sin(x*.036+y*.028)+Math.cos(y*.053-x*.012)+.7*Math.cos(x*.016+y*.014);
    const intensity=Math.max(0,Math.min(1,.58+noise*.33+(y-220)/740));
    c.beginPath();c.arc(x+4,y+4,.8+intensity*1.95,0,Math.PI*2);
    c.fillStyle="rgba(255,104,29,"+intensity+")";c.fill();
  }
}
paintSwitch();
const switchTo=enabled=>{choice=enabled;toggle.setAttribute("aria-checked",String(choice))};
toggle.onclick=()=>switchTo(!choice);
function ask(){
  details.open=false;menu.close();tutor.close();switchTo(link?.follow===true);
  $("#save-error").textContent="";consent.showModal();
}
const following=$("#following");
following.onclick=async()=>{
  if(!link||following.disabled)return;
  const live=link;
  following.disabled=true;
  try{
    await bridge.consent(live,!live.follow);
    if(live.session===link?.session)await sync();
  }catch{pairStatus.textContent="Could not change Follow. Check the service and retry."}
  finally{following.disabled=false}
};
async function save(value){
  const before=link;
  $("#continue").disabled=toggle.disabled=true;
  try{
    await bridge.consent(before,value);
    if(link?.session===before.session){
      asked=before.session;
      consent.close();
      await sync();
    }
  }catch{
    switchTo(before?.follow===true);
    $("#save-error").textContent="Couldn’t save. The previous setting still applies. Try again.";
  }finally{$("#continue").disabled=toggle.disabled=false}
}
$("#continue").onclick=()=>void save(choice);
consent.oncancel=e=>{
  if(link?.follow==null){e.preventDefault();void save(false)}
};

function clear(){
  if(consent.open && link && link.follow===null && !toggle.disabled)
    void bridge.consent(link,false).catch(()=>{});
  turn++;attempt++;busy=false;host=null;opens=false;current=null;pollAt=0;
  sheet.close();consent.close();details.open=false;menu.close();resetPair();tutor.close();
  globalThis.closeAbout?.();
  header.hidden=panel.hidden=true;statement.replaceChildren();$("#meta").replaceChildren();
  $("h1").textContent=message.textContent="";renderProfile(null);
  art?.dispose();art?.remove();art=null;
}
// Use the same private consent endpoint as the connection sheet. Outside
// a problem, expose only the active pause action over the quiet scenery.
const pause=$("#pause-follow");
scenery.append(pause);
async function landscape(authorized){
  const [tab]=await chrome.tabs.query({active:true,windowId:activeWindow});
  const url=tab?.url||"";
  const guide=/^https:\/\/open\.kattis\.com\/(?:info\/submit|download\/kattisrc)\/?(?:[?#]|$)/.test(url);
  const paired=authorized?.windowId===activeWindow;
  const problem=bridge.problemSlug(url);
  const onSite=url.startsWith("https://open.kattis.com/");
  const text=guide ? (paired ?
    "Sign in on Kattis and download your configuration. In the paired VS Code window, select Choose Kattis file or Choose another file." :
    "Use the browser window paired with VS Code to finish setup.") :
    problem ? (tab.status==="loading"?"Loading the problem…":"Could not read this statement. Check the original on Kattis or reload the tab.") :
    onSite && /\/(problems|contests|courses)\//.test(url) ? "Only public Kattis problems can open here." :
    "Open a public Kattis problem to start reading.";
  const caption=scenery.querySelector("p");
  if(caption.textContent!==text)caption.textContent=text;
  scenery.classList.toggle("guide",guide);
  outside.hidden=!paired||guide;
  outside.onclick=()=>startSetup(authorized);
  pause.hidden=authorized?.follow!==true;
  pause.onclick=async()=>{
    if(!authorized?.follow || pause.disabled)return;
    pause.disabled=true;
    try{
      await bridge.consent(authorized,false);
      pause.hidden=true;
    }catch{
      pause.textContent="Couldn’t pause following public Kattis tabs. Retry";
    }finally{pause.disabled=false;void sync()}
  };
  if(current)clear();
  if(!scenery.hidden)return;
  scenery.hidden=false;
  paintRidge(scenery.firstElementChild);
}
window.KnReader.copy(statement);
const tags=new Set("mark cite q del ins time ruby rt rp bdi bdo wbr big strong address dfn div span p code em strong i b br sub sup pre table tbody thead tfoot tr th td caption ul ol li dl dt dd section h2 blockquote figure figcaption small var kbd s u abbr samp math mrow mo mn mi msup msub".split(" "));
function render(tree,depth=0){
  if(typeof tree==="string")return document.createTextNode(tree);
  if(Array.isArray(tree)&&tree[0]==="gap"){
    const gap=element("span");gap.dataset.incomplete="true";return gap;
  }
  if(Array.isArray(tree)&&tree[0]==="expression"&&typeof tree[1]?.[0]==="string")
    return window.KnReader.math(tree[1][0]);
  if(Array.isArray(tree)&&tree[0]==="picture"){
    const [src,alt]=tree[1]||[];
    if(typeof src==="string"&&src.length<=640000&&/^data:image\/png;base64,[a-z0-9+/]+=*$/i.test(src)&&typeof alt==="string")
      return window.KnReader.figure(src,alt,tree[2]===true);
  }
  if(Array.isArray(tree) && tree[0]==="original" && Number.isSafeInteger(tree[2])){
    const item=element("button",tree[1]?.[0]==="Diagram"?"See diagram on Kattis":"Formula unavailable · See on Kattis","original");
    const context={...current,index:tree[2]};
    item.onclick=async()=>{
      if(!bridge.same(current,context))return;
      const found=await bridge.page(activeWindow,"original",context);
      if(bridge.same(context,current))message.textContent=found?"See the original in the active Kattis tab.":"The statement changed. Reopen the problem.";
    };
    return item;
  }
  if(!Array.isArray(tree) || !tags.has(tree[0]) || !Array.isArray(tree[1]) || depth>42)return document.createTextNode("");
  const [tag,items,start]=tree;
  const out=element(tag);
  if(tag==="ol" && Number.isInteger(start))out.start=start;
  if(tag==="pre"||tag==="table"){
    out.tabIndex=0;
    out.setAttribute("aria-label",tag==="pre"?"Code or sample":"Statement table");
  }
  for(const n of items)out.append(render(n,depth+1));
  if(tag==="table" && out.rows.length===2){
    const [labels,values]=out.rows;
    if(labels.cells.length===values.cells.length && [...labels.cells].every(cell=>cell.tagName==="TH"&&/^Sample (?:Input|Output)/i.test(cell.textContent.trim()))){
      out.className="sample-pair";
      for(const [i,cell] of [...values.cells].entries()){
        const label=labels.cells[i].textContent.trim();
        cell.dataset.label=label;
        cell.querySelector("pre")?.setAttribute("aria-label",label);
        cell.querySelector("pre:empty")?.setAttribute("aria-label",/input/i.test(label)?"Empty input":"Empty output");
      }
    }
  }
  const illustration=out.querySelector(":scope > figure.kn-figure");
  const credit=out.querySelector(":scope > figcaption");
  if(illustration&&credit)illustration.append(credit);
  return out;
}
function reader(doc){
  $("h1").textContent=doc.name || doc.slug;
  $("#meta").replaceChildren(...doc.metadata.map(([label,value])=>element("span",label+" · "+value)));
  statement.replaceChildren(doc.content?render(doc.content):element("p","Read the statement on Kattis and highlight the passage you want to discuss."));
  for(const item of statement.querySelectorAll(".original,[data-incomplete]")){
    (item.closest("p,li,td,th,figure,figcaption")||item).setAttribute("data-incomplete","true");
  }
  if(!art){art=field();panel.prepend(art)}
}
let profile;
function renderProfile(data){
  const valid=data && /^[A-Za-z0-9_-]{1,120}$/.test(data.username) &&
    data.url==="https://open.kattis.com/users/"+data.username && typeof data.name==="string" &&
    !data.name.includes("@")&&data.verified===true&&data.name.length<=120 && typeof data.at==="string" && Number.isFinite(Date.parse(data.at)) &&
    ["partial","complete"].includes(data.coverage) && typeof data.verified==="boolean";
  const p=valid?data:null;
  if(JSON.stringify(p)===JSON.stringify(profile))return;
  profile=p;
  const slot=$(".kn-identity"),button=slot.querySelector(":scope >button"),list=slot.firstElementChild;
  if(button.getAttribute("aria-expanded")==="true")button.click();
  slot.querySelector(".kn-profile-details")?.remove();
  slot.classList.toggle("kn-profile",!!p?.avatar);
  button.replaceChildren(element('span',p?.username||'Kattnip','kn-account-label'));
  button.setAttribute('aria-label',p?'Profile for '+p.username:'Kattnip menu');
  if(!p)return;
  const body=element("div",null,"kn-profile-details");
  const stale=Date.now()-Date.parse(p.at)>86400000?" · Stale":"";
  if(p.name&&p.name!==p.username)body.append(element("strong",p.name));
  body.append(element('span','@'+p.username),element('span',(p.verified?'Confirmed':'Unverified')+' · Imported '+p.at.slice(0,10)+stale));
  const facts=[p.rank!=null?'Rank '+p.rank:null,p.score!=null?'Score '+p.score:null].filter(Boolean);
  if(facts.length)body.append(element('span',facts.join(' · ')));
  const anchor=element("a","Open profile ↗");
  anchor.href=p.url;anchor.rel="noopener noreferrer";anchor.target="_blank";
  const revoke=element('button','Stop showing profile');
  revoke.onclick=async()=>{
    const live=link;renderProfile(null);
    if(live)try{await bridge.unshare(live)}catch{pairStatus.textContent='Stop sharing from VS Code.'}
  };
  body.append(anchor,revoke);list.prepend(body);
  if(!p.avatar || typeof p.avatar!=="string" || p.avatar.length>96000 ||
      !/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(p.avatar))return;
  const raw=Uint8Array.from(atob(p.avatar.slice(22)),x=>x.charCodeAt(0));
  createImageBitmap(new Blob([raw],{type:"image/png"})).then(bitmap=>{
    if(profile===p && bitmap.width===96 && bitmap.height===96){
      const canvas=element("canvas");canvas.width=canvas.height=96;canvas.setAttribute("aria-hidden","true");
      canvas.getContext("2d").drawImage(bitmap,0,0);button.prepend(canvas);
    }
    bitmap.close();
  }).catch(()=>slot.classList.remove("kn-profile"));
}

function pairingView(){
  summary.dataset.linked=link?"yes":"no";
  summary.textContent="Connection";
  $(".panel-welcome").classList.toggle("paired",!!link);
  $("#welcome-heading").textContent=link?"Paired devices":"Pair browser and VS Code";
  $(".pair-state").textContent=link?"Chromium and VS Code":"";
  form.hidden=!!link;$("#manage").hidden=!link;
  following.setAttribute("aria-checked",String(link?.follow===true));
  $("#connect").hidden=!!link;
  $("#hint").hidden=!link;
  if(!link){$("h1").textContent="Pair browser and VS Code";setStep(false);showDevices($("#connect"))}
  if(link && link.follow==null && asked!==link.session)ask();
}
function retry(text="Open your paired VS Code window and try again."){
  message.textContent=text;
  open.hidden=false;open.disabled=false;open.textContent="Retry Open";
}
open.onclick=async()=>{
  if(opens || !link || !current || open.hidden)return;
  const epoch=turn;
  opens=true;open.disabled=true;open.textContent="Opening…";message.textContent="";
  try{await bridge.openProblem(link,current,false)}
  catch{if(epoch===turn)retry()}
  finally{
    if(epoch===turn){opens=false;pollAt=0;void sync()}
  }
};
async function poll(epoch,doc){
  const live=link;
  const ticket=++statusRequest;
  try{
    const result=await bridge.status(live);
    if(epoch!==turn || ticket!==statusRequest || !bridge.same(doc,await bridge.page(activeWindow)))return;
    const pending=await bridge.pending();
    if(epoch!==turn || ticket!==statusRequest)return;
    host=result;
    tutor.availability();
    renderProfile(live.windowId===activeWindow?host.profile:null);
    if(host.setup)void handleSetup(live,host.setup);
    if(!result.online){
      statement.replaceChildren();open.hidden=true;$("#hint").hidden=true;
      $("h1").textContent="Reconnect VS Code";message.textContent="Open Kattnip in your connected editor window.";
      return;
    }
    if(!statement.childElementCount && current){
      const full=await bridge.page(activeWindow,"read");
      if(epoch!==turn||ticket!==statusRequest||!bridge.same(current,full))return;
      reader(full);$("#hint").hidden=false;message.textContent="";
    }
    const mine=pending && pending.tabId===doc.tabId && pending.windowId===activeWindow &&
      pending.revision===doc.revision;
    const match=mine && result.handoff?.id===pending.id && result.handoff.slug===doc.slug;
    if(match && ["refused","read-error","busy"].includes(result.handoff.state)){
      priorId=null;
      retry(result.handoff.state==="read-error"?"The public statement could not be read. Check Kattis and retry.":result.handoff.state==="busy"?"The editor is busy. Finish the current action, then retry.":"VS Code declined this problem. Save or keep your current draft in VS Code, then retry.");
      await bridge.confirmed(pending.id);
    }else if(mine && !match){
      if(pending.until>Date.now()){
        priorId=pending.id;open.hidden=false;open.disabled=true;open.textContent="Opening…";
      }else{
        priorId=null;
        retry("No confirmation from VS Code in time. Check the editor and retry.");
        await bridge.cancelOpen(live,false,pending.id);
      }
    }else if(result.online && doc.slug===result.open){
      if(open.textContent==="Retry Open")message.textContent="";
      open.hidden=true;open.disabled=false;open.textContent="Open in VS Code";
      priorId=null;
      if(match)await bridge.confirmed(pending.id);
    }else if(!opens){
      if(match)await bridge.confirmed(pending.id);
      if(epoch!==turn || ticket!==statusRequest)return;
      if(priorId){retry("No confirmation from VS Code in time. Check the editor and retry.");priorId=null}
      else {open.disabled=false;open.hidden=false}
    }
  }catch(err){
    if(epoch!==turn || ticket!==statusRequest)return;
    host=null;tutor.availability();renderProfile(null);
    if(err.code==="expired"){
      await bridge.disconnect(live,true).catch(()=>{});
      return;
    }
    statement.replaceChildren();$("#hint").hidden=open.hidden=true;summary.textContent="Connection";
    $("h1").textContent="Service unavailable";message.textContent="Start the local Kattnip service and reconnect.";
  }
}
async function sync(){
  if(polling || document.hidden)return;
  polling=true;
  try{
    const epoch=turn;
    const [doc,authorized]=await Promise.all([bridge.page(activeWindow),bridge.grant()]);
    if(epoch!==turn || document.hidden)return;
    tutor.authorize(authorized);
    if(!doc){
      await landscape(authorized);
      if(authorized?.windowId===activeWindow&&Date.now()>=pollAt){
        pollAt=Date.now()+1050;
        const result=await bridge.status(authorized).catch(()=>null);
        if(result?.setup)void handleSetup(authorized,result.setup);
      }
      return;
    }
    if(!bridge.same(current,doc) || authorized?.session!==link?.session){
      clear();current=doc;link=authorized;
      priorId=null;open.hidden=true;open.disabled=false;open.textContent="Open in VS Code";
      if(link){
        const entry=turn,status=await bridge.status(link).catch(()=>null);
        if(entry!==turn)return;
        if(status?.online){
          const full=await bridge.page(activeWindow,"read");
          if(entry!==turn)return;
          if(!bridge.same(doc,full)){await landscape(authorized);return}
          reader(full);
        }
      }
      scenery.hidden=true;header.hidden=panel.hidden=false;
      pairingView();
      if(link)interrupted=null;
      if(!link && interrupted===doc.tabId){interrupted=null;explainReset("switch")}
      window.scrollTo(0,0);
    } else if(link?.follow!==authorized?.follow){
      link=authorized;consent.close();pairingView();
    }
    if(registration && !busy && Date.now()-registration.checked>3200){
      const previous=registration;
      previous.checked=Date.now();
      void bridge.prepare(previous).then(result=>{
        if(registration===previous)registration=result;
      }).catch(err=>{
        if(registration===previous && !busy)explainReset(err.code);
      });
    }
    tutor.check(doc);
    current=doc;
    if(link && Date.now()>=pollAt){
      pollAt=Date.now()+1050;
      void poll(turn,doc);
    }
  }finally{polling=false}
}
function invalidate(){
  clear();
  void sync();
}
chrome.tabs.onActivated.addListener(({windowId,tabId})=>{
  if(windowId!==activeWindow || current?.tabId===tabId)return;
  if(registration && current)interrupted=current.tabId;
  tutor.suspend();
  invalidate();
});
chrome.tabs.onRemoved?.addListener(id=>tutor.forget(id));
chrome.tabs.onUpdated.addListener((id,change,tab)=>{
  if(change.url || change.status==="loading"){
    tutor.forget(id);
    if(interrupted===id)interrupted=null;
  }
  if(tab.active && tab.windowId===activeWindow && (change.url || change.status)){
    if(current?.tabId===id && (change.url || change.status==="loading"))invalidate();
    else void sync();
  }
});
chrome.storage.onChanged.addListener((changes,area)=>{
  if(area!=="session")return;
  if(changes.paired018 && changes.paired018.newValue?.session!==link?.session){
    tutor.authorize(changes.paired018.newValue);invalidate();
  }
  else if(changes.paired018 || changes.opening018){pollAt=0;void sync()}
});
// Losing a window must hide or cancel teaching without withdrawing the
// invitation while the user goes to Code to read the pairing code.
function hideTeaching(){
  tutor.suspend();
  tutor.close();
}
chrome.windows.onFocusChanged.addListener(id=>{if(id!==activeWindow)hideTeaching()});
window.addEventListener("blur",hideTeaching);
document.addEventListener("visibilitychange",()=>{
  if(document.hidden){tutor.suspend();clear()}else void sync();
});
window.addEventListener("pagehide",clear);
document.addEventListener("keydown",e=>{
  if(document.querySelector("dialog[open]"))return;
  if(e.key==="Tab" && details.open){
    const stops=[...details.querySelectorAll("button:enabled,input:enabled,summary")].filter(el=>el.getClientRects().length);
    if(stops.length && e.shiftKey && (document.activeElement===stops[0] || document.activeElement===$("#welcome-heading"))){
      e.preventDefault();stops.at(-1).focus();
    }else if(stops.length && !e.shiftKey && document.activeElement===stops.at(-1)){
      e.preventDefault();stops[0].focus();
    }
  }
  if(e.key!=="Escape")return;
  if(details.open)closeDevices();
  else tutor.dismiss();
});
setInterval(sync,620);
void sync();
