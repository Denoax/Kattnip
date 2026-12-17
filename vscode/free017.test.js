'use strict';
// Synthetic pipe only. No real window, credentials or compositor.
const assert=require('node:assert/strict');
const test=require('node:test');
const cp=require('node:child_process');
const {EventEmitter}=require('node:events');
const {PassThrough}=require('node:stream');
const {setTimeout:delay}=require('node:timers/promises');
const token='a'.repeat(32);
const children=[];
const original=cp.spawn;
cp.spawn=(exe,args,opt)=>{
  assert.equal(exe,'/usr/bin/python3');assert.equal(args[0],'-IB');
  assert.equal(opt.shell,false);assert.equal(opt.cwd,'/');
  assert.deepEqual(Object.keys(opt.env).sort(),['HYPRLAND_INSTANCE_SIGNATURE','LANG','WAYLAND_DISPLAY','XDG_RUNTIME_DIR']);
  const c=Object.assign(new EventEmitter(),{stdin:new PassThrough(),stdout:new PassThrough(),
    exitCode:0,signalCode:null,writes:[]});
  c.stdin.on('data',x=>c.writes.push(x.toString().trim()));
  children.push(c);return c;
};
const {freePet}=require('./free015');
cp.spawn=original;
Object.assign(process.env,{XDG_RUNTIME_DIR:'/synthetic',HYPRLAND_INSTANCE_SIGNATURE:'dummy',WAYLAND_DISPLAY:'dummy'});
function host(t,stored){
  const log=[],events=[];let listen;
  const v={workspace:{isTrusted:true},env:{},window:{state:{focused:true},onDidChangeWindowState(cb){
    listen=cb;return {dispose:()=>listen=undefined};
  }}};
  const context={extensionPath:__dirname,workspaceState:{get:()=>stored,update:(key,value)=>{stored=value;}}};
  const pet=freePet({v,context,press:n=>events.push(['pressed',n]),
    release:(n,clicked)=>events.push(['released',n,clicked]),changed:()=>log.push(pet.snapshot().mode)});
  t.after(()=>pet.dispose());
  return {pet,log,events,focus:flag=>{v.window.state.focused=flag;listen();}};
}
const hint={enabled:true,attempt:'opaque-id',practiceToken:token,origin:{x:-280.4,y:193.4},mute:true};
test('T35 pre-Hint hidden in clean, upgraded, opt-out and disabled states',t=>{
  const count=children.length;
  for(const stored of [true,false,undefined]){
    const {pet}=host(t,stored);
    pet.set({...hint,attempt:undefined});
    pet.set({...hint,enabled:false});
    assert.equal(children.length,count);
    if(stored===false){
      pet.set(hint);
      assert.equal(children.length,count);
      assert.equal(pet.snapshot().mode,'docked');
    }
  }
});

test('T36–39 default free, native ready handoff, paired focus, release, attempt teardown',async t=>{
  const {pet,events,focus}=host(t);
  const count=children.length;
  pet.set(hint);
  const c=children.at(-1);
  assert.equal(children.length,count+1);
  assert.deepEqual(c.writes,['hold -280 193','15 1 1 1 0 0','practice '+token]);
  assert.equal(pet.snapshot().mode,'starting');
  c.stdout.write('ready 15\n');
  assert.equal(pet.snapshot().mode,'free');
  assert.equal(c.writes.includes('present'),false);
  await delay(50);assert.equal(c.writes.at(-1),'present');
  pet.set({...hint,origin:undefined,busy:true,still:true});
  assert.equal(c.writes.at(-1),'15 1 1 1 1 1');
  assert.equal(children.length,count+1);
  focus(false);
  assert.equal(c.writes.at(-1),'15 2 0 1 1 1');
  c.stdout.write('press 1 1\nclick 1 1\npress 2 2\nclick 2 2\n');
  assert.deepEqual(events,[['pressed',1],['released',1,true]]);
  pet.set({...hint,practiceToken:'incorrect'});
  assert.equal(c.writes.at(-1),'practice -');
  c.stdout.write('press 2 3\nclick 2 3\n');
  assert.equal(events.length,2);
  focus(true);c.stdout.write('press 3 4\n');
  pet.set({...hint,enabled:false,attempt:undefined});
  assert.deepEqual(events.at(-1),['released',2,false]);
  assert.equal(c.stdin.writableEnded,true);
  assert.equal(pet.snapshot().mode,'docked');
  assert.ok(!c.writes.join('').includes(hint.attempt));
});

test('T39 stale permit after teardown cannot show a second helper',async t=>{
  const {pet}=host(t,true);
  pet.set(hint);const c=children.at(-1);
  c.stdout.write('ready 15\n');
  pet.dispose();await delay(50);
  assert.equal(c.writes.includes('present'),false);
  assert.equal(c.stdin.writableEnded,true);
});
