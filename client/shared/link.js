// Shared by the web editor, Chromium panel and MV3 worker. No DOM on import.
import {APP, request} from "./api.js";
import {STARTER} from "./model.js";

const protocol = "2025-11-25";
const setting = "ke.web.connected";
export const pairKey = "kePanel015";
export const followKey = "keFollow";

export const restartKey = "kePairRevocation015";

// This function accepts only fixed actions and sends to one IPv4 loopback endpoint.
export async function pairing(action, fields={}, session) {
  const web = location.protocol !== "chrome-extension:";
  if (web && (location.origin !== APP || action !== "state")) throw Error("Open Kattnip in Chromium.");
  const headers = {"Content-Type":"application/json"};
  if (web) headers["X-Kattis-Web"]="1";
  if (session) headers.Authorization="Bearer "+session;
  let response, data;
  try {
    response = await fetch(APP+"/pair",{method:"POST",headers,body:JSON.stringify({action,...fields}),
      redirect:"error",cache:"no-store",credentials:"omit",signal:AbortSignal.timeout(4000)});
    data = await response.json();
  } catch {
    throw Error("Local Practice is offline. Start the Kattnip service, then retry.");
  }
  if (!response.ok) {
    const error=Error(response.status===403?"Use the registered Kattnip extension in Chromium.":data.error || "Choose Connect in VS Code and try again.");
    error.status=response.status;
    throw error;
  }
  return data;
}

// Wake of a suspended worker retains storage.session. Only loss of that session
// authorizes sending the one-purpose receipt, which cannot open any workspace.
export async function revokeLostSession() {
  const {session,local}=chrome.storage;
  if ((await session.get(pairKey))[pairKey]) return;
  const proof=(await local.get(restartKey))[restartKey];
  if (!proof) return;
  await pairing("restart",{receipt:proof});
  if ((await local.get(restartKey))[restartKey]===proof) await local.remove(restartKey);
}

function observeLink(root) {
  let revision=0, timer;
  const show = async () => {
    const ticket=++revision;
    clearTimeout(timer);
    if (!root.isConnected || !root.open || document.hidden) return;
    let message;
    try{
      const {state}=await pairing("state");
      message=state==="paired"?"Chromium and VS Code paired":state==="waiting"?"Waiting for Chromium":"Ready to connect";
    }catch{message="Local Practice is offline";}
    if (ticket!==revision || !root.isConnected || !root.open || document.hidden) return;
    for (const target of root.querySelectorAll(".link-status"))
      if(target.textContent!==message)target.textContent=message;
    timer=setTimeout(show,1600);
  };
  root.addEventListener("toggle",show);
  document.addEventListener("visibilitychange",show);
}

// Reject unrelated query/fragment variants as well as contest paths.
export function eligible(url) {
  return /^https:\/\/open\.kattis\.com\/problems\/[a-z0-9][a-z0-9-]{0,79}\/?$/.test(url)
    || (new URL(url).origin === APP && !new URL(url).searchParams.has("kattis"));
}

export function localURL(p) {
  if (!p || !/^[a-z0-9][a-z0-9-]{0,79}$/.test(p.slug)) throw Error("Unknown problem.");
  return APP + (p.source === "kattis" ? "/?kattis=" : "/practice/") + p.slug;
}

export async function connectMCP(token = null) {
  let sequence = 0;
  const headers = {
    "Content-Type":"application/json", Accept:"application/json, text/event-stream",
    "MCP-Protocol-Version":protocol,
    ...(token ? {Authorization:"Bearer " + token} : {"X-Kattis-Web":"1"}),
  };
  async function post(method, params, notification = false) {
    const id = notification ? undefined : ++sequence;
    let response;
    try {
      response = await fetch(APP + "/mcp", {
        method:"POST", headers, redirect:"error", cache:"no-store", credentials:"omit",
        body:JSON.stringify({jsonrpc:"2.0", id, method, params}),
        signal:AbortSignal.timeout(4000),
      });
    } catch {
      throw Error("Local Practice is offline. Start the Kattnip service and retry.");
    }
    if (!response.ok) {
      const error = Error([401,403].includes(response.status)
        ? "Disconnected. Choose Connect in VS Code." : "Local link unavailable. Reconnect.");
      error.status = response.status;
      throw error;
    }
    if (notification) return;
    const message = await response.json();
    if (message.id !== id || message.jsonrpc !== "2.0" || !message.result)
      throw Error(message.error?.message || "Unexpected local response.");
    return message.result;
  }
  const init = await post("initialize", {protocolVersion:protocol, capabilities:{},
    clientInfo:{name:token ? "kattis-brave" : "kattis-web", version:"0.17.0"}});
  if (init.protocolVersion !== protocol || !init.capabilities?.tools)
    throw Error("Local Practice needs a matching version.");
  await post("notifications/initialized", {}, true);
  return async (name, args = {}) => {
    const result = await post("tools/call", {name, arguments:args});
    if (result.isError) throw Error(result.content?.[0]?.text || "Refresh the link and try again.");
    const state = result.structuredContent;
    if (!Number.isSafeInteger(state?.generation)) throw Error("Missing link revision.");
    const {problem:p, revision:r} = state;
    if (p !== null) {
      const url = p?.source === "kattis" ? "https://open.kattis.com/problems/" + p.slug : localURL(p);
      if (!["original","kattis"].includes(p.source) || url !== p.url || !eligible(url))
        throw Error("Unexpected problem link.");
    }
    if (r === undefined && args.since !== state.generation) throw Error("Incomplete draft response.");
    if (r != null) {
      if (!p || typeof r.code !== "string") throw Error("Incomplete draft.");
      const bytes = new TextEncoder().encode(r.code);
      if (bytes.length > 64000) throw Error("Oversized draft.");
      const digest = await crypto.subtle.digest("SHA-256",bytes);
      const sha = Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2,"0")).join("");
      if (sha !== r.sha256) throw Error("Draft hash mismatch.");
    }
    return state;
  };
}

// A display lease is separate from editing. Poll only while the workspace is
// linked and visible. Clear immediately on revoke, replacement or failed reads.
function watchDisplay(root,node) {
  let serial=0,timer,active=false,last,profile,railIcon;
  const rail=document.querySelector.bind(document);
  function token(value){
    const base=document.title.replace(/ \[Kattnip-[a-f0-9]{32}\]$/,"");
    const title=typeof value==="string"&&/^[a-f0-9]{32}$/.test(value)?base+" [Kattnip-"+value+"]":base;
    if(title!==document.title)document.title=title;
  }
  function paint(p){
    const slot=rail(".kn-identity"),trigger=rail(".identity-trigger");
    if(!slot)return;
    const key=JSON.stringify(p);
    if(key===last)return;
    last=key;
    const button=slot.querySelector(":scope >button"),menu=slot.firstElementChild;
    if(profile&&button.getAttribute("aria-expanded")==="true")button.click();
    profile=p;
    slot.querySelector(".kn-profile-details")?.remove();
    slot.classList.toggle("kn-profile",!!p?.avatar);
    button.textContent=p?.username||"Local practice";
    if(trigger){
      trigger.title=(p?.username||"Local practice")+" account";
      trigger.setAttribute("aria-label",trigger.title);
      if(railIcon)trigger.replaceChildren(railIcon);
    }
    if(!p)return;
    const body=node("div","");
    body.className="kn-profile-details";
    const stale=Date.now()-Date.parse(p.at)>86400000?" · Stale":"";
    body.append(node("strong",p.name), "@"+p.username+" · "+(p.verified?"Verified":"Unverified")+
      "\nRank "+(p.rank??"—")+" · Score "+(p.score??"—")+"\nImported · "+p.coverage+stale+"\n"+p.at.slice(0,10));
    const link=node("a","Open profile ↗");
    link.href=p.url;link.rel="noopener noreferrer";link.target="_blank";
    body.append(link);menu.prepend(body);
    if(!p.avatar)return;
    const raw=Uint8Array.from(atob(p.avatar.slice(22)),x=>x.charCodeAt(0));
    createImageBitmap(new Blob([raw],{type:"image/png"})).then(bitmap=>{
      if(profile===p&&bitmap.width===96&&bitmap.height===96){
        const face=()=>{
          const c=document.createElement("canvas");c.width=c.height=96;c.setAttribute("aria-hidden","true");
          c.getContext("2d").drawImage(bitmap,0,0);return c;
        };
        button.prepend(face());
        if(trigger){
          railIcon??=trigger.firstElementChild;
          trigger.replaceChildren(face());
        }
      }
      bitmap.close();
    }).catch(()=>slot.classList.remove("kn-profile"));
  }
  function allowed(p){
    return p&&/^[A-Za-z0-9_-]{1,120}$/.test(p.username)&&p.url==="https://open.kattis.com/users/"+p.username&&
      typeof p.name==="string"&&p.name.length<=120&&typeof p.at==="string"&&Number.isFinite(Date.parse(p.at))&&
      ["partial","complete"].includes(p.coverage)&&typeof p.verified==="boolean"&&
      (!p.avatar||typeof p.avatar==="string"&&p.avatar.length<=96000&&/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(p.avatar));
  }
  function clear(){serial++;clearTimeout(timer);token(null);paint(null);}
  async function refresh(){
    if(!root.isConnected||!active||document.hidden)return clear();
    const ticket=++serial;
    let data;
    try{ data=await request("/api/display",{},AbortSignal.timeout(1550)); }catch{}
    if(ticket!==serial)return;
    if(!root.isConnected||!active||document.hidden)return clear();
    token(data?.practiceToken);
    paint(allowed(data?.displayProfile)?data.displayProfile:null);
    timer=setTimeout(refresh,1000);
  }
  document.addEventListener("visibilitychange",()=>document.hidden?clear():refresh());
  window.addEventListener("pagehide",clear);
  return linked=>{
    if(active===linked)return;
    active=linked;
    if(active)void refresh();else clear();
  };
}

// A read-only view always follows the shared checkpoint. Only explicit actions
// write to the editor or publish it. The editor never changes on a tab switch.
export function mountLink(container, {problem, editor, draftKey, unsent, hasRecording = false, problemTitle,
    valid = async () => true, outsideDismiss = true} = {}) {
  const panel = location.protocol === "chrome-extension:";
  const storage = panel ? chrome.storage.session : null;
  if (editor && !panel) {
    draftKey = "ke.unsent:" + problem.url;
    unsent = sessionStorage.getItem(draftKey);
    hasRecording = new URLSearchParams(location.search).has("attempt");
  }
  const node = (tag, text) => {
    const e = document.createElement(tag);
    if (text) e.textContent = text;
    return e;
  };
  const button = (text, action) => {
    const b = node("button",text);
    b.type = "button";
    b.onclick = () => run(action);
    return b;
  };
  const check = (text) => {
    const row = node("label"), input = node("input");
    input.type = "checkbox";
    row.append(input,text);
    return {row,input};
  };

  const root = node("details"), summary = node("summary","Link editor"), sheet = node("div");
  root.className = "ke-link";
  sheet.className = "ke-sheet";
  const title = node("strong","Chromium · VS Code · Web");
  const guide = node("p", panel?"In VS Code, choose Connect. Enter the eight digits here.":"1. Choose Connect in Kattnip for VS Code.");
  const field = node(panel ? "input" : "span");
  if (panel) {
    field.id="invite";
    field.type="text";
    field.inputMode="numeric";
    field.autocomplete="off";
    field.spellcheck=false;
    field.setAttribute("aria-describedby","pair-status");
    field.placeholder="4 digits + 4 digits";
    field.addEventListener("input",()=>field.removeAttribute("aria-invalid"));
  } else field.hidden=true;
  const pair = button(panel ? "Pair Chromium" : "Connect web", async () => {
    if (!panel) {
      await start(null);
      sessionStorage.setItem(setting,"1");
      return;
    }
    const raw=field.value.trim();
    if (!/^[0-9]{4} ?[0-9]{4}$/.test(raw)) {
      field.value="";
      field.setAttribute("aria-invalid","true");
      field.focus();
      throw Error("Enter eight digits, with or without the middle space.");
    }
    field.value="";
    let approved;
    try {
      approved = await pairing("redeem",{code:raw.replace(" ","")});
    } catch(error) {
      field.setAttribute("aria-invalid","true");
      field.focus();
      throw error;
    }
    if (![approved.session,approved.receipt].every(s=>typeof s==="string" && /^[A-Za-z0-9_-]{43}$/.test(s)))
      throw Error("Invalid connection. Choose New code in VS Code.");
    try {
      await chrome.storage.local.setAccessLevel({accessLevel:"TRUSTED_CONTEXTS"});
      await chrome.storage.local.set({[restartKey]:approved.receipt});
      await storage.remove(followKey);
      await start(approved.session);
      await storage.set({[pairKey]:approved.session});
      (problem && !matches()?select:problem?follow.input:list).focus();
    } catch(error) {
      await pairing("disconnect", {}, approved.session).catch(()=>{});
      reset();
      throw error;
    }
  });
  field.onkeydown = e => { if (e.key === "Enter") {e.preventDefault();pair.click();} };
  const setup = node("div"), main = node("div");
  setup.append(guide);
  if(panel){
    const label=node("label","Pairing code");
    label.htmlFor=field.id;
    setup.append(label);
  }
  setup.append(field, node("p",panel
    ? "The code lasts one minute. Following tabs and sharing edits start off."
    : "View the shared practice draft in this tab. Sending edits starts off."), pair);
  const account = button("Kattis account in VS Code",async () => {
    await pairing("account",{},activeKey);
    status.textContent="Open Kattnip in VS Code to check your Kattis account.";
  });
  const list = node("a","Open practice list ↗");
  list.href="https://open.kattis.com/problems";
  list.target="_blank"; list.rel="noopener noreferrer";
  const active = node("div"), open = node("a"), follow = check("Follow public Kattis tabs");
  const selectedAt = node("p"), revisionAt = node("p");
  active.className = "ke-state";
  selectedAt.className = "ke-selected-at";
  revisionAt.className = "ke-revision-at";
  open.target = "_blank";
  open.rel = "noopener noreferrer";
  const privacy = node("p","Only the active public problem link is sent. Avoid contests. The page editor is never read.");
  const select = button("Use this problem", async () => {
    await ensureTab();
    const next = await call("select_problem", {url:problem.url,base:state.generation,
      ...(panel && problem.source === "kattis" ? {refresh:true} : {})});
    if (call) apply(next);
  });
  const preview = node("pre");
  preview.tabIndex = 0;
  preview.setAttribute("aria-label","Shared draft preview");
  const load = button("Load shared draft", async () => {
    const before = editor.value, generation = state.generation, ticket = epoch;
    await ensureTab();
    const fresh = await call("get_state");
    if (!call || ticket !== epoch) return;
    if (!fresh.revision || fresh.problem?.url !== problem.url ||
        generation !== fresh.generation || before !== editor.value || editor.readOnly) {
      apply(fresh);
      throw Error("A draft changed. Check the preview before loading.");
    }
    if (!confirm("Replace this editor’s contents with the shared draft? Unsaved text will be lost. Recording, if enabled, will capture the change.")) return;
    await ensureTab();
    const checked = await call("get_state",{since:generation});
    if (!call || ticket !== epoch) return;
    if (checked.generation !== generation || editor.readOnly || editor.value !== before) {
      apply(checked);
      throw Error("Changed while confirming. Check the preview again.");
    }
    stop();
    editor.value = fresh.revision.code;
    editor.dispatchEvent(new InputEvent("input",{bubbles:true,inputType:"insertFromPaste"}));
    root.open = false;
    editor.focus();
  });
  const live = check("Stream this editor’s C++");
  const recover = button("Recover unsent edit", async () => {
    if (editor.readOnly || !await valid() || typeof unsent !== "string") return;
    if (!confirm("Replace this editor with its unsent edit? Recording, if enabled, will capture the change.")) return;
    stop();
    restore();
    root.open = false;
    editor.focus();
  });
  recover.hidden = true;
  function restore() {
    editor.value = unsent;
    editor.dispatchEvent(new InputEvent("input",{bubbles:true,inputType:"insertFromPaste"}));
    recover.hidden = true;
    status.textContent = "Recovered this tab’s unsent edit. Streaming is off.";
  }
  // The panel can be destroyed before the debounce timer fires. Hold only
  // explicitly streamed input, scoped to the tab and canonical problem.
  async function retain(code) {
    unsent = code;
    recover.hidden = true;
    try {
      if (panel) {
        if (code == null) await storage.remove(draftKey);
        else await storage.set({[draftKey]:code});
      } else if (code == null) sessionStorage.removeItem(draftKey);
      else sessionStorage.setItem(draftKey,code);
    } catch {
      stop("Tab storage unavailable. Copy your edit before leaving.");
      render();
    }
  }
  const send = button("Share draft once", () => publish(false));
  const actions = node("div");
  actions.className = "ke-actions";
  actions.append(load, send);
  const source = node("div");
  source.append(actions,live.row,node("p","Edits go to paired clients on this computer. This tab keeps unsent streamed text until sent or closed."));
  const disconnect = button("Disconnect", async () => {
    if (panel) {
      const key=activeKey;
      stop();
      await pairing("disconnect",{},key);
      await forgetSession(key);
    } else sessionStorage.removeItem(setting);
    reset();
  });
  const clear = button("Clear shared drafts", async () => {
    if (!confirm("Clear all shared problems and drafts from the local bridge? Saved histories will stay.")) return;
    stop();
    if (panel) await storage.remove(followKey);
    const next = await call("forget",{base:state.generation});
    if (call) apply(next);
  });
  const footer = node("div");
  footer.className = "ke-footer";
  footer.append(disconnect, panel ? account : clear);
  const status = node("p");
  status.setAttribute("role","status");
  status.id="pair-status";
  main.append(follow.row, privacy, active, selectedAt, revisionAt, open, select, preview, source, footer);
  if (panel) {
    if (!problem) main.prepend(list);
    else main.prepend(select);
  }
  sheet.append(title, recover, setup, main, status);
  if (!panel) {
    const localState=node("p");
    localState.className="link-status";
    localState.setAttribute("role","status");
    main.prepend(localState);
    observeLink(root);
  }
  root.append(summary, sheet);
  container.append(root);
  if (outsideDismiss) document.addEventListener("pointerdown",e => { if (!root.contains(e.target)) root.open = false; });
  document.addEventListener("keydown",e => {
    if (root.open && e.key === "Escape") { root.open = false; summary.focus(); }
  });
  root.addEventListener("toggle", () => {
    // The local editor can change while the sheet is closed, even if the
    // hub has not advanced. Recompute actions immediately on reopening.
    if (root.open) render();
    else field.value = "";
  });

  let activeKey, call, state, busy = false, timer, pollTimer, dirty = false, epoch = 0;
  let readTicket = 0;
  const display=panel||location.origin===APP?watchDisplay(root,node):()=>{};
  const matches = () => problem && state?.problem?.url === problem.url;
  function render() {
    setup.hidden = !!call;
    main.hidden = !call;
    const other = container.classList?.contains("panel-header") && state?.problem && !matches()
      ? (state.problem.source === "kattis" ? "Kattis" : "Practice") + " · " + state.problem.slug : "";
    summary.dataset.other = other;
    summary.textContent = other ? "Other task" : live.input.checked ? "Streaming" :
      state?.problem?.slug || (call ? "Linked" : "Link editor");
    summary.title = (call ? "Linked · " : "") + (state?.problem?.slug || "Chromium and VS Code");
    summary.dataset.linked = call ? "yes" : "no";
    display(!!call);
    for (const control of [pair, account, follow.input, load, select, send, clear, disconnect, recover])
      control.disabled = busy;
    if (!call) return;
    follow.row.hidden = privacy.hidden = !panel;
    const p = state.problem, r = state.revision;
    active.textContent = p ? (p.source === "kattis" ? "Kattis · " : "Practice · ") + p.slug +
      (r ? " · " + r.sha256.slice(0,8) : " · No shared draft") : "No active problem";
    active.dataset.sha256 = r?.sha256 || "";
    active.title = r?.sha256 || "";
    selectedAt.hidden = !state.selectedAt;
    selectedAt.textContent = state.selectedAt ? "Selected " + state.selectedAt : "";
    revisionAt.hidden = !r?.at;
    revisionAt.textContent = r?.at ? "Shared " + r.at : "";
    open.hidden = !p || (!panel && matches());
    if (p) {
      open.href = localURL(p);
      open.textContent = "Open " + p.slug + " in web app ↗";
    }
    select.hidden = !problem || !!matches();
    if (problem) select.textContent = panel ? "Use this problem · " + (problemTitle||problem.slug) : "Use " + problem.slug;
    source.hidden = !editor || !matches();
    load.hidden = !r || r.code === editor?.value;
    send.hidden = live.input.checked || r?.code === editor?.value;
    preview.hidden = !r;
    if (preview.textContent !== (r?.code ?? "")) preview.textContent = r?.code ?? "";
  }
  function stop(message = "") {
    clearTimeout(timer);
    dirty = false;
    live.input.checked = false;
    if (message) status.textContent = message;
  }
  function reset() {
    stop();
    readTicket++;
    epoch++;
    call = state = activeKey = null;
    field.value = "";
    follow.input.checked = false;
    preview.textContent = "";
    clearTimeout(pollTimer);
    render();
  }
  function apply(next, own = false) {
    if (state?.generation === next.generation) return;
    if (!own && live.input.checked) stop("Shared draft changed. Streaming paused. Your editor is intact.");
    state = next;
    render();
  }
  async function forgetSession(key) {
    if (!key || (await storage.get(pairKey))[pairKey]!==key) return;
    await storage.remove([followKey, pairKey]);
    await chrome.storage.local.remove(restartKey);
  }
  async function start(key) {
    activeKey=key;
    const ticket = ++epoch;
    const endpoint = await connectMCP(key);
    const next = await endpoint("get_state");
    const preferences = panel ? await storage.get(followKey) : {};
    if (ticket !== epoch) return;
    call = endpoint;
    follow.input.checked = !!preferences[followKey];
    apply(next);
  }
  async function run(action) {
    if (busy) return;
    readTicket++;
    busy = true;
    clearTimeout(pollTimer);
    status.textContent = "";
    render();
    try {
      await action();
    } catch (error) {
      stop(error.message);
      if (panel && root.open) status.scrollIntoView({block:"nearest"});
      if (error.status === 401 || error.status === 403) {
        const lost=activeKey;
        reset();
        if (panel) await forgetSession(lost);
        else sessionStorage.removeItem(setting);
      }
    } finally {
      busy = false;
      render();
      if (call) {
        pollTimer = setTimeout(refresh, refreshDelay());
        if (dirty) schedule();
      }
    }
  }
  // Poll quickly during an active practice session, then back off. The
  // query carries only the last known generation. Local draft text never
  // rides on this read and a new input alone cannot start synchronization.
  let lastChange = performance.now();
  function refreshDelay(){
    return state?.problem && performance.now()-lastChange<15000 ? 415 : 1300;
  }
  // Background reads must never swallow an opt-out or delay stopping a stream.
  // A foreground operation supersedes the read and schedules its own next poll.
  async function refresh() {
    if (!root.isConnected || !call || busy) return;
    const ticket = ++readTicket;
    try {
      const next = await call("get_state",{since:state.generation});
      if (ticket === readTicket) {
        if (Number.isSafeInteger(next?.generation) && next.generation !== state.generation) lastChange = performance.now();
        apply(next);
      }
    } catch (error) {
      if (ticket !== readTicket) return;
      stop(error.message);
      const lost=activeKey;
      reset();
      if (panel) {
        if ([401,403].includes(error.status)) await forgetSession(lost);
        else await storage.remove(followKey);
      }
      else sessionStorage.removeItem(setting);
    } finally {
      if (ticket === readTicket && call) pollTimer = setTimeout(refresh, refreshDelay());
    }
  }
  async function ensureTab() {
    if (!call || !await valid()) throw Error("Activate this problem tab first. No code was sent.");
  }
  async function publish(streaming, explicit = true) {
    if (!matches()) throw Error("Choose this problem before sharing.");
    const base = state.generation, code = editor.value, ticket = epoch;
    dirty = false;
    if (state.revision?.code === code) {
      if (unsent === code) await retain(null);
      return;
    }
    if (explicit && state.revision && !confirm("Replace the shared draft with this editor’s code? Other editors keep their local text.")) {
      stop();
      return;
    }
    if (streaming && explicit) await retain(code);
    await ensureTab();
    if (ticket !== epoch || (streaming && !live.input.checked) || editor.value !== code) return;
    const next = await call("push_revision", {base, url:problem.url, code});
    if (ticket === epoch) {
      apply(next,true);
      if (unsent === code && !dirty) await retain(null);
    }
  }
  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (live.input.checked && dirty) run(() => publish(true,false));
    }, 600);
  }
  editor?.addEventListener("input", () => {
    if (live.input.checked) { dirty = true; retain(editor.value); schedule(); }
    if (call && root.open) render();
  });
  document.querySelector('input[aria-label="Record checkpoints"]')?.addEventListener("change", e => {
    if (!e.target.checked && live.input.checked) {
      stop("Recording paused. Streaming stopped too.");
      render();
    }
  });
  live.input.onchange = () => {
    if (live.input.checked) {
      if (busy) { stop("Try again when the link is ready."); render(); }
      else run(() => publish(true));
    } else { stop(); render(); }
  };
  follow.input.onchange = () => run(async () => {
    await storage.set({[followKey]:follow.input.checked});
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && live.input.checked) {
      stop("Tab changed. Streaming paused. Your editor is intact.");
      render();
    }
  });
  if (editor && typeof unsent === "string" && editor.value !== unsent) {
    if (editor.value === STARTER && !hasRecording) restore();
    else recover.hidden = false;
  }
  if (panel) {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "session") return;
      if (changes[followKey]) follow.input.checked = !!changes[followKey].newValue;
      if (changes[pairKey] && !changes[pairKey].newValue) reset();
      else if (changes[pairKey] && !busy) {
        reset();
        run(() => start(changes[pairKey].newValue));
      }
    });
    run(async () => {
      const key = (await storage.get(pairKey))[pairKey];
      if (key) await start(key);
      else await revokeLostSession();
    });
  } else if (sessionStorage.getItem(setting)) run(() => start(null));
  render();
}
