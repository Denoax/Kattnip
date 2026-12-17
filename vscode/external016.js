'use strict';
const child=require('node:child_process');
const {local,origin}=require('./account015');

// Treat these as exact wire strings. URL normalization could silently accept
// usernames, escaped separators, ports or path traversal from an untrusted caller.
function destination(url) {
  if(typeof url!=='string'||url.length>256||/[^\x21-\x7e]/.test(url))return false;
  if(url==='https://manimarami.com/')return true;
  if(url.startsWith(origin+'/')){
    const route=url.slice(origin.length);
    return /^\/countries\/[A-Z]{3}$/.test(route) ||
      /^\/affiliations\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/.test(route) ||
      ['/','/ranklist','/info/submit','/download/kattisrc','/problems','/submissions'].includes(route) ||
      /^\/problems\/[a-z0-9][a-z0-9-]{0,79}(?:#edit-and-submit-tab)?$/.test(route) ||
      /^\/users\/[a-zA-Z0-9_-]{1,120}$/.test(route) || /^\/submissions\/[1-9]\d{0,19}$/.test(route);
  }
  return false;
}

async function openExternal(v,url) {
  local(v);
  if(!destination(url))throw Error('Choose an official Kattis or Kattnip link.');
  const fail='Could not open your default browser. Check the system browser association.';
  if(process.platform!=='linux'||v.env.appHost!=='desktop'){
    if(!await v.env.openExternal(v.Uri.parse(url)))throw Error(fail);
    return;
  }
  // The Code integrated browser can intercept openExternal. Hand just the
  // validated URI to the existing desktop association, never a profile or shell.
  const env={PATH:'/usr/bin:/bin'};
  for(const name of ['HOME','USER','LANG','DISPLAY','WAYLAND_DISPLAY','XAUTHORITY','DBUS_SESSION_BUS_ADDRESS',
    'XDG_CURRENT_DESKTOP','XDG_SESSION_TYPE','XDG_RUNTIME_DIR','XDG_CONFIG_HOME','XDG_CONFIG_DIRS',
    'XDG_DATA_HOME','XDG_DATA_DIRS','XDG_CACHE_HOME','XDG_STATE_HOME','HYPRLAND_INSTANCE_SIGNATURE']){
    if(process.env[name])env[name]=process.env[name];
  }
  await new Promise((ok,no)=>child.execFile('/usr/bin/gio',['open',url],
    {shell:false,cwd:'/',env,timeout:8000,maxBuffer:16384},error=>error?no(Error(fail)):ok()));
}
module.exports={openExternal,destination};
