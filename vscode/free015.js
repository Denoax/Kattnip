'use strict';
const {spawn}=require('node:child_process');
const {join}=require('node:path');
const fs=require('node:fs');
const {createHash}=require('node:crypto');

const fingerprint='e4432e1b8d8975d4d41287283936e095a91846e84d6690dd4be59c0cb9e191ef';
const unavailable='Free movement is unavailable here. The companion is docked. Use a trusted local Code window on Hyprland.';
const stateKey='kattnip.free015';
const permitted=['reset','left','right','up','down'];

// Secrets, selections, titles and model input never enter this channel.
function environment() {
  const env={};
  for (const name of ['XDG_RUNTIME_DIR','WAYLAND_DISPLAY','HYPRLAND_INSTANCE_SIGNATURE'])
    if(process.env[name])env[name]=process.env[name];
  env.LANG='C.UTF-8';
  return env;
}

function launch(root) {
  const script=join(root,'free015','pet.py');
  const stat=fs.lstatSync(script);
  if(!stat.isFile() || stat.mode&0o022 || fs.realpathSync(script)!==fs.realpathSync(root)+'/free015/pet.py' ||
      (stat.uid!==process.getuid()&&stat.uid!==0) ||
      createHash('sha256').update(fs.readFileSync(script)).digest('hex')!==fingerprint)
    throw Error('Helper integrity check failed');
  // No interpreter startup scripts or user site packages.
  return spawn('/usr/bin/python3',['-IB',script],{
    cwd:'/',env:environment(),stdio:['pipe','pipe','ignore'],shell:false
  });
}

function freePet({v,context,press,release,click,changed}) {
  const win=v.window;
  let flags={enabled:false,mute:true,still:false,busy:false};
  let mode='docked',reason='',disposed=false,epoch=1,child=null,timer,previous='';
  // 016 persisted this key only for deliberate Free/Dock choices.
  let wanted=context.workspaceState?.get(stateKey)!==false;
  let presented,scope='';
  // WindowState.active tracks recent interaction. It can go false while
  // Code retains focus, including during use of a webview. The native helper
  // independently verifies compositor focus, identity and visible geometry.
  const focused=()=>win.state?.focused===true;
  let wasFocused=focused();
  function update(next,why='') {
    if(mode===next&&reason===why)return;
    mode=next;reason=why;
    // Deliver starting to the webview before the child receives permission
    // to paint. Subsequent mode changes can still be coalesced.
    if(!disposed&&next==='starting')changed?.();
    else if(!disposed)queueMicrotask(()=>!disposed&&changed?.());
  }
  let nextId=0,gesture,docking;
  function finish(clicked=false) {
    const held=gesture;
    gesture=undefined;
    if(!held)return;
    if(clicked&&!flags.mute)send('sound');
    // Invoke synchronously. The host must compare the editor binding recorded
    // at press with the current revision before any asynchronous work.
    try {
      const result=release ? release(held.id,clicked) : clicked && click?.();
      Promise.resolve(result).catch(()=>win.showWarningMessage?.('Could not open Explain selection.'));
    } catch {win.showWarningMessage?.('Could not open Explain selection.');}
  }
  function stop(report=false) {
    finish();
    const c=child;
    child=null;
    clearTimeout(timer);clearTimeout(presented);
    if(c){
      c.stdin.end();
      const reaper=setTimeout(()=>{if(c.exitCode===null&&!c.signalCode)c.kill();},350);
      reaper.unref();
    }
    if(disposed||report||!flags.enabled){
      clearTimeout(docking);docking=undefined;
    }else if(docking)return;
    else if(c&&mode==='free'){
      // Keep the dock hidden through the final transparent commit and
      // compositor fade. A quick re-entry waits for the same handoff.
      docking=setTimeout(()=>{
        docking=undefined;
        if(wanted&&focused())start();
        else update('docked');
      },220);
      return;
    }
    if(report)wanted=false;
    update('docked',report?unavailable:'');
  }
  function send(message) {
    if(child && !child.stdin.destroyed && !child.stdin.writableEnded){
      if(child.stdin.writableLength>4096)return stop(true);
      child.stdin.write(message+'\n');
    }
  }
  function publish() {
    if(!child)return;
    const line=[15,epoch,+focused(),+flags.mute,+flags.still,+flags.busy].join(' ');
    if(line!==previous){previous=line;send(line);}
    if(scope!==flags.token){
      scope=flags.token;
      send('practice '+(scope||'-'));
    }
  }
  function start() {
    if(disposed||child||docking||!wanted||!flags.enabled||!focused())return;
    if(process.platform!=='linux'||!v.workspace.isTrusted||v.env?.remoteName||
       !process.env.WAYLAND_DISPLAY||!process.env.HYPRLAND_INSTANCE_SIGNATURE)return stop(true);
    const releaseAt=Date.now()+(flags.release&&!flags.still?414:0);
    previous=scope='';
    let c;
    try {c=child=launch(context.extensionPath);}
    catch {stop(true);return;}
    let line='',last=0;
    const fail=()=>{if(c===child)stop(true);};
    timer=setTimeout(fail,4200);
    c.on('error',fail);c.on('exit',fail);
    c.stdin.on('error',fail);c.stdout.on('error',fail);
    c.stdout.setEncoding('ascii');
    c.stdout.on('data',raw=>{
      if(disposed||c!==child)return;
      line+=raw;
      if(line.length>512)return fail();
      let n;
      while((n=line.indexOf('\n'))>=0){
        const event=line.slice(0,n);
        line=line.slice(n+1);
        if(event==='ready 15'&&mode==='starting'){
          clearTimeout(timer);
          // Keep the button alive while its neck narrows. Native paint waits
          // for both a configured surface and completion of the release.
          function present(){
            if(disposed||child!==c||!flags.enabled)return;
            update('free');
            if(flags.attempt)presented=setTimeout(()=>{
              if(!disposed&&child===c&&flags.enabled)send('present');
            },flags.release?16:32);
          }
          const delay=releaseAt-Date.now();
          if(delay>0)presented=setTimeout(present,delay);else present();
          continue;
        }
        const parts=/^(press|click|cancel) (\d{1,12}) (\d{1,12})$/.exec(event);
        if(!parts)return fail();
        const [,type,stamp,serial]=parts;
        const valid=mode==='free'&&flags.enabled&&wanted&&(focused()||!!scope)&&+stamp===epoch;
        if(type==='press'){
          if(+serial<=last)continue;
          last=+serial;
          finish();
          if(!valid)continue;
          gesture={serial,id:++nextId};
          try { press?.(gesture.id); }
          catch {finish();}
        }else if(gesture?.serial===serial){
          finish(valid&&type==='click');
        }
      }
    });
    update('starting');
    if(flags.attempt) {
      const p=flags.origin;
      const valid=p && [p.x,p.y].every(n=>Number.isFinite(n)&&Math.abs(n)<=65535);
      send(valid ? 'hold '+Math.round(p.x)+' '+Math.round(p.y) : 'hold');
    }
    publish();
  }
  const focusListener=win.onDidChangeWindowState?.(()=>{
    const now=focused();
    if(now===wasFocused)return;
    wasFocused=now;
    finish();
    epoch++;
    if(!now&&mode==='starting')stop();
    else {start();publish();}
  });
  return {
    snapshot:()=>({mode,reason}),
    set(options){
      const before=flags;
      const attempt=options.attempt;
      flags={release:options.release===true,enabled:!!options.enabled && (!Object.hasOwn(options,'attempt') || !!attempt),
        mute:!!options.mute,still:!!options.still,busy:!!options.busy,attempt,
        origin:options.origin,token:/^[0-9a-f]{32}$/.test(options.practiceToken) ? options.practiceToken : ''};
      if(!flags.enabled){if(before.enabled)stop();return;}
      if(before.enabled && before.attempt!==attempt){epoch++;stop();}
      if(!v.workspace.isTrusted || v.env?.remoteName){if(child)stop(true);return;}
      start();publish();
    },
    move(name){
      if(name==='free'||name==='dock'){
        wanted=name==='free';
        context.workspaceState?.update(stateKey,wanted);
        if(!wanted){stop();return;}
        if(!flags.enabled){update('docked','Show the companion before moving it.');return;}
        start();return;
      }
      if(permitted.includes(name)&&mode==='free'&&focused())send(name);
    },
    dispose(){disposed=true;focusListener?.dispose();stop();}
  };
}
module.exports={freePet};

