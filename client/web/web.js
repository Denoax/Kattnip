import {field} from "./shared/field.js";

const app=document.querySelector("#app");
const compact=matchMedia("(max-width:740px)");
const quiet=matchMedia("(prefers-reduced-motion:reduce), (forced-colors: active)");
const root=document.documentElement;
function artState(){document.dispatchEvent(new Event("kn-motion"))}
function still(){return quiet.matches||root.hasAttribute("data-kn-paused")}
function covered(on){root.toggleAttribute("data-kn-covered",on);artState()}
function motionControl(){
  const key="kattnip.art.paused";
  let manual=false;
  try{manual=localStorage.getItem(key)==="1"}catch{}
  const toggle=button("",()=>{
    manual=!manual;
    try{localStorage.setItem(key,manual?"1":"0")}catch{}
    sync();
  },"motion-key");
  function sync(){
    root.toggleAttribute("data-kn-paused",manual||quiet.matches);
    toggle.hidden=quiet.matches;
    toggle.title=manual?"Resume motion":"Pause motion";
    toggle.setAttribute("aria-label",toggle.title);
    toggle.textContent=toggle.title;
    artState();
  }
  quiet.addEventListener("change",sync);
  sync();
  return toggle;
}
function returnPoint(trigger){
  return trigger?.getClientRects().length&&!trigger.closest("[inert]")&&trigger!==document.body
    ? trigger : compact.matches?document.getElementById("open-drawer"):document.querySelector(".brand");
}

function el(tag,{text,className,...attrs}={},...children){
  const node=document.createElement(tag);
  if(text!==undefined)node.textContent=text;
  if(className)node.className=className;
  for(const [key,value] of Object.entries(attrs))node.setAttribute(key,value);
  node.append(...children.flat());
  return node;
}
function button(text,action,className=""){
  const node=el("button",{text,className,type:"button"});
  node.addEventListener("click",action);
  return node;
}

// One owner for trigger timers, keyboard dismissal and navigation history.
// Surface handoff is synchronous. An old transition may never reclaim focus.
const overlays=(()=>{
  let owner,returning=false;
  function resetRoute(previous){
    if(previous?.kind==="about"&&window.location.hash==="#about")
      history.replaceState(history.state,"",window.location.href.split("#")[0]);
  }
  function dismiss(restore=false,instant=true,back=false){
    const prev=owner;
    if(!prev)return;
    owner=null;
    prev.close(restore,instant);
    if(back)return;
    resetRoute(prev);
    if(!returning&&history.state?.knSurface===prev.kind){
      returning=true;
      history.back();
    }
  }
  function claim(kind,close,push=false){
    document.querySelector("#how video")?.pause();
    if(owner?.kind===kind)return;
    const prev=owner;
    owner=null;
    prev?.close(false,true);
    resetRoute(prev);
    owner={kind,close,push};
    if(returning)return;
    if(push&&!history.state?.knSurface)
      history.pushState({knSurface:kind},"",window.location.href);
    else if(history.state?.knSurface)
      history.replaceState({knSurface:kind},"",window.location.href);
  }
  window.addEventListener("popstate",()=>{
    // An outside pointerdown can close About and start Back before the
    // following click claims another surface. Consume only that outgoing traversal.
    if(returning){
      returning=false;
      if(owner?.push)history.pushState({knSurface:owner.kind},"",window.location.href);
      return;
    }
    if(owner?.kind!==history.state?.knSurface)dismiss(true,false,true);
    if(history.state?.knSurface==="welcome") openLink();
    retireAboutRoute();
  });
  document.addEventListener("keydown",e=>{
    if(e.key!=="Escape"||!owner||e.defaultPrevented)return;
    e.preventDefault();e.stopImmediatePropagation();dismiss(true,false);
  },true);
  return {claim,dismiss,is:kind=>owner?.kind===kind};
})();

// Bookmarks, restores and Back must never create an external tab.
function retireAboutRoute(){
  const legacy=history.state?.knSurface==="about";
  if(location.hash==="#about"||legacy){
    history.replaceState(legacy?null:history.state,"",window.location.href.replace(/#about$/,""));
    const about=document.getElementById("about-trigger");
    // Wait for responsive navigation to be in place. A bookmark never activates a link.
    queueMicrotask(()=>{
      if(compact.matches&&!overlays.is("rail"))document.getElementById("open-drawer").click();
      about?.focus();
    });
  }
}
retireAboutRoute();
window.addEventListener("hashchange",retireAboutRoute);
function openAbout(trigger){
  overlays.dismiss(false,true);
  void globalThis.showAbout(trigger);
}

function installButton(){
  const action=button("Get Kattnip",e=>openLink(e.currentTarget),"connect-engine");
  action.setAttribute("aria-haspopup","dialog");
  return action;
}

// Sample the live halftone in viewport space. The diagonal band arrives first,
// followed by the valleys between rows. The small alpha bitmap is applied to
// the moving lake without scaling or reading back the full-resolution mural.
function weave(details,plate){
  const screen=el("canvas",{className:"connect-weave","aria-hidden":"true"});
  const ctx=screen.getContext("2d",{alpha:true});
  const cells=document.createElement("canvas"), pen=cells.getContext("2d",{willReadFrequently:true});
  details.append(screen);
  let field,key="",alpha,threshold;
  const ramp=x=>Math.max(0,Math.min(1,x));
  function map(){
    field=document.querySelector(".landing .field");
    if(!field)return false;
    const box=field.getBoundingClientRect(),origin=field.fieldOrigin;
    if(!origin||box.bottom<=0||box.top>=innerHeight)return false;
    const x=box.left+box.width*origin.x,y=box.top+box.height*origin.y;
    const signature=[innerWidth,innerHeight,box.width,box.height,x,y].join("/");
    if(key===signature)return true;
    key=signature;
    const scale=Math.min(devicePixelRatio||1,1.35,Math.sqrt(2200000/(innerWidth*innerHeight)));
    screen.width=Math.round(innerWidth*scale);screen.height=Math.round(innerHeight*scale);
    const pitch=box.width<=740?4:Math.min(9,Math.max(5,box.width/194));
    const w=cells.width=Math.ceil(innerWidth/pitch),h=cells.height=Math.ceil(innerHeight/pitch);
    pen.drawImage(field,box.left*w/innerWidth,box.top*h/innerHeight,box.width*w/innerWidth,box.height*h/innerHeight);
    const sample=pen.getImageData(0,0,w,h).data;
    alpha=pen.createImageData(w,h);threshold=new Float32Array(w*h);
    let last=0;
    for(let j=0,k=0;j<h;j++)for(let i=0;i<w;i++,k++){
      const a=((i+.5)*innerWidth/w-x)/box.width,b=((j+.5)*innerHeight/h-y)/box.height;
      const across=box.height>box.width?a+.21*Math.sin(5*b):b+.6*a-.09*Math.sin(6*a);
      const depth=Math.hypot(a*.66,b*.7,across*.89);
      const ink=sample[4*k+3]/255;
      const ridge=.065*Math.sin(28*across+Math.sin(12*a))+.032*Math.cos(20*b+6*a);
      const wait=depth+Math.min(1,depth*11)*(ridge+.082*(1-ink)+.048*Math.sin(i*12.8+j*27.5));
      threshold[k]=Math.max(0,wait);last=Math.max(wait,last);
    }
    for(let k=0;k<threshold.length;k++)threshold[k]*=.72/Math.max(.01,last);
    return true;
  }
  function draw(progress){
    const w=screen.width,h=screen.height;
    for(let k=0;k<threshold.length;k++){
      const a=ramp((progress-threshold[k])/.28);
      alpha.data[4*k+3]=255*a*a*(3-2*a);
    }
    pen.putImageData(alpha,0,0);
    ctx.clearRect(0,0,w,h);
    ctx.drawImage(plate,0,0,w,h);
    ctx.globalCompositeOperation="destination-in";
    ctx.imageSmoothingEnabled=false;
    ctx.drawImage(cells,0,0,w,h);
    ctx.imageSmoothingEnabled=true;
    ctx.globalCompositeOperation="destination-over";
    ctx.fillStyle="rgba(0,0,0,"+(.72*progress)+")";
    ctx.fillRect(0,0,w,h);
    ctx.globalCompositeOperation="source-over";
  }
  return {screen,map,draw};
}

function walkthrough(clock){
  const film=el("video",{src:"./walkthrough.mp4",poster:"./walkthrough.webp",controls:"",
    playsinline:"",preload:"metadata","aria-labelledby":"how-title","aria-describedby":"film-summary film-description",tabindex:"0"});
  const description=el("p",{className:"film-description",id:"film-description",
    text:"In the earlier Boundary Beacon exercise, the solver shares a C++ file. A case fails because an equal value is counted. Using lower_bound instead of upper_bound stops at the first equal value. The solver reruns the checks and stops sharing."});
  film.addEventListener("error",()=>{description.classList.add("visible");description.setAttribute("role","status")});
  const strands=edge=>{
    const canvas=field(false,{join:edge,clock});
    canvas.className="strands "+edge;
    return canvas;
  };
  return el("section",{id:"how",className:"walkthrough","aria-labelledby":"how-title"},
    strands("hero"),
    el("div",{className:"film-inner"},
      el("h2",{id:"how-title",text:"Watch Kattnip in VS Code"}),
      el("p",{id:"film-summary",text:"Earlier interface · Excluding equal values takes Boundary Beacon from 17/29 to 29/29 local checks."}),
      film,description),
    strands("earth"));
}

function showHome() {
  document.body.classList.add("home-009");
  const narrow=compact;
  const clock={period:12870};
  const galaxy=()=>field(false,narrow.matches?{small:true,x:.55,y:.24,clock}:{x:.704,y:.48,clock});
  narrow.addEventListener("change",()=>{
    const old=app.querySelector(".landing .field");
    if(old){old.dispose();old.replaceWith(galaxy())}
  });
  const demo=walkthrough(clock);
  app.replaceChildren(
    el("section", {className:"landing"},galaxy(),
      el("div",{className:"opening"},
        el("h1",{},el("span",{text:"The engine"})," ",el("span",{text:"for Kattis"})),
        el("p",{text:"Find the case your C++ solution missed. Trace it to a line, compare a fix and run it again, all in VS Code."}),
        el("div",{className:"hero-actions"},installButton(),
          button("How it works",()=>watch(true),"quiet-action")))),
    demo,footer());
  function watch(smooth){
    const film=demo.querySelector("video");
    film.focus({preventScroll:true});
    const intro=demo.querySelector(".film-inner");
    window.scrollBy({top:intro.getBoundingClientRect().top-16,
      behavior:smooth&&!still()?"smooth":"instant"});
  }
  function deepLink(){
    if(location.hash==="#how")requestAnimationFrame(()=>watch(false));
    if(["#setup","#tutorial","#how","#top","#about",""].includes(location.hash)===false)
      history.replaceState(null,"",location.href.split("#")[0]);
    if(location.hash==="#setup"){
      history.replaceState(null,"",location.href.split("#")[0]);
      openLink(document.querySelector(".connect-engine"));
    }
  }
  window.addEventListener("hashchange",deepLink);
  window.addEventListener("load",deepLink,{once:true});
  queueMicrotask(deepLink);
}

// The setup mural uses the original landscape clock and disposal observer.
const landscapeClock=(()=>{
  const cards=new Map(),motion=matchMedia("(prefers-reduced-motion: reduce)");
  let frame=0;
  function active(){return !document.hidden&&!still()}
  function loop(now){
    frame=0;
    if(!active())return;
    let awake=false;
    for(const item of cards.values()){
      if(!item.visible)continue;
      awake=true;
      if(now+1<item.next)continue;
      item.age+=Math.max(0,now-item.prev)/1000;
      item.prev=now;
      item.next=Math.max(item.next+item.delay,now+item.delay*.5);
      item.draw(item.age);
    }
    if(awake)frame=requestAnimationFrame(loop);
  }
  function sync(){
    cancelAnimationFrame(frame);frame=0;
    for(const item of cards.values())item.next=item.prev=performance.now();
    if(active()&&cards.size)frame=requestAnimationFrame(loop);
  }
  const observer=new IntersectionObserver(entries=>{
    for(const {target,isIntersecting} of entries){
      const item=cards.get(target);
      if(item)item.visible=isIntersecting;
    }
    sync();
  });
  const removal=new MutationObserver(()=>{
    for(const [canvas] of cards)if(!canvas.isConnected)stop(canvas);
  });
  function stop(canvas){
    if(!cards.delete(canvas))return;
    observer.unobserve(canvas);
    if(!cards.size){
      cancelAnimationFrame(frame);frame=0;removal.disconnect();observer.disconnect();
      document.removeEventListener("visibilitychange",sync);
      motion.removeEventListener("change",sync);
      document.removeEventListener("kn-motion",sync);
    }
  }
  function add(canvas,draw,delay){
    if(!cards.size){
      removal.observe(document.body,{childList:true,subtree:true});
      document.addEventListener("visibilitychange",sync);
      motion.addEventListener("change",sync);
      document.addEventListener("kn-motion",sync);
    }
    cards.set(canvas,{draw,delay,age:0,visible:false,next:performance.now(),prev:performance.now()});
    observer.observe(canvas);
    draw(0);
  }
  return {add,stop};
})();

function landscape(plate,seed=0) {
  const W=plate.width,H=plate.height;
  const display=plate.getContext("2d");
  if(!W||!H)return;
  const small=!!seed;
  function layer(w=W,h=H) {
    const canvas=document.createElement("canvas");
    canvas.width=w;canvas.height=h;
    return canvas.getContext("2d");
  }
  const c=layer();
  let n=(seed+25)*2089;
  const rnd=()=>((n=Math.imul(48271,n)>>>0)/4294967296);
  const sky=c.createLinearGradient(0,0,0,H*.76);
  const night=seed%3===1, sun=seed%3===0;
  sky.addColorStop(0,"#050505");
  sky.addColorStop(.44,night?"#181818":"#393939");
  sky.addColorStop(1,night?"#686868":"#efefef");
  c.fillStyle=sky;c.fillRect(0,0,W,H);
  const x=(W>H*1.1 ? .22 : .35+rnd()*.31)*W,y=(seed===0 ? .365 : .28+.24*rnd())*H;
  const r=Math.min(H*.21,W*.27)*(seed===0?1:.3+.75*rnd());
  const glow=c.createRadialGradient(x,y,0,x,y,r*1.9);
  glow.addColorStop(0,sun?"#ff681dbd":"#ffffff6d");
  glow.addColorStop(1,"#ffffff00");c.fillStyle=glow;c.fillRect(0,0,W,H);
  for(let i=0;i<W*H/760;i++){
    const size=rnd()**8*1.4+.4;
    c.fillStyle="rgba(255,255,255,"+rnd()+")";c.fillRect(rnd()*W,rnd()*.67*H,size,size);
  }
  c.save();c.beginPath();c.arc(x,y,r,0,Math.PI*2);c.clip();
  const g=c.createLinearGradient(x,y-r,x,y+r);
  g.addColorStop(0,sun?"#ffb075":"#fff");
  g.addColorStop(.62,sun?"#ff681d":"#aaa");
  g.addColorStop(1,sun?"#893407":"#111");
  c.fillStyle=g;c.fillRect(0,0,W,H);
  if(night){c.fillStyle="#111";c.beginPath();c.arc(x-r*.18,y-r*.12,r*.98,0,Math.PI*2);c.fill()}
  for(let i=0;i<r;i++){
    c.fillStyle="rgba(0,0,0,"+rnd()*.13+")";
    c.fillRect(x-r,y-r+2*r*rnd(),r*2,1+rnd()*r*.04);
  }
  c.restore();
  // Subdivide a ridge into lighter and darker facets at multiple resolutions.
  function ridge(A,B,roughness){
    const path=[A];
    function step(a,b,f){
      if(b[0]-a[0]<1.5){path.push(b);return}
      const mid=[(a[0]+b[0])/2,(a[1]+b[1])/2+f*(rnd()-.5)];
      step(a,mid,f*.61);step(mid,b,f*.61);
    }
    step(A,B,roughness);
    return path;
  }
  const sea=Math.round(.742*H);
  let skyline;
  for(let k=0;k<6;k++){
    const end=(.49+k*.047)*H;
    const gray=[198,159,103,62,32,11][k];
    const path=[];
    for(let i=0;i<6;i++){
      const a=path.at(-1)||[0,end-.23*H*rnd()];
      const peak=(i===4&&!(seed%2)) ? (k===3 ? .32 : .21) : .11*rnd();
      const b=[W*(i+1)/6,Math.min(sea,end-peak*H)];
      path.push(...ridge(a,b,.143*H));
    }
    if(!k)skyline=path;
    c.beginPath();c.moveTo(0,sea);
    for(const [a,b] of path)c.lineTo(a,b);
    c.lineTo(W,sea);c.closePath();
    const gradient=c.createLinearGradient(0,end-H*.18,0,sea);
    gradient.addColorStop(0,"rgb("+[gray,gray,gray]+")");
    const fog=gray+(5-k)*12;
    gradient.addColorStop(1,"rgb("+[fog,fog,fog]+")");
    c.fillStyle=gradient;c.fill();
    for(let i=1;i<path.length;i++){
      const [a,b]=path[i];
      if(b<=path[i-1][1])continue;
      const long=(.012+.085*rnd())*H;
      c.beginPath();c.moveTo(a,b);c.lineTo(a-long*.54,b+long);
      c.lineTo(a+1,b+1);c.fillStyle="rgba(255,255,255,"+(.05+.29*rnd())+")";c.fill();
    }
  }
  // Register separate layers for distant light and dark foreground rock.
  const rocks=layer();
  for(let k=0;k<2;k++){
    const sign=k?1:-1;
    rocks.beginPath();rocks.moveTo(k*W,H);
    const edge=ridge([0,H*(.57+.21*rnd())],[W*.32,H],.12*H);
    for(const [a,b] of edge)rocks.lineTo(W*k-a*sign,b);
    rocks.closePath();rocks.fillStyle="#090909";rocks.fill();
  }
  const cap=new Path2D();
  cap.moveTo(0,0);
  for(const [a,b] of skyline)cap.lineTo(a,b);
  cap.lineTo(W,0);cap.closePath();
  const stars=Array.from({length:small?10:130},()=>({
    x:rnd()*W,y:rnd()*.44*H,r:small?.5:.48+rnd()**4*1.39,
    phase:rnd()*Math.PI*2,speed:1.28+rnd()*3.21
  }));
  const bloom=display.createRadialGradient(x,y,0,x,y,r*1.85);
  bloom.addColorStop(0,sun?"#ff984b":"#fff");
  bloom.addColorStop(.48,sun?"#ff7829cc":"#eee8");
  bloom.addColorStop(1,"#ffffff00");
  function skyMotion(t){
    display.save();
    display.clip(cap);
    display.globalCompositeOperation="lighter";
    display.fillStyle=bloom;
    display.globalAlpha=.17+.064*Math.sin(t*1.22+seed)+.04*Math.sin(t*2.7+seed);
    display.fillRect(x-r*2,y-r*2,r*4,r*4);
    display.fillStyle="#fff";
    for(const star of stars){
      const f=.5+.5*Math.sin(star.phase+star.speed*t);
      display.globalAlpha=.1+.78*f*f;
      const sz=star.r*(.68+.32*f);
      display.fillRect(star.x-sz*.5,star.y-sz*.5,sz,sz);
      if(f>.66&&sz>1.1){
        display.globalAlpha=(f-.66)*1.4;
        display.fillRect(star.x-sz*2,star.y-.35,sz*4,.7);
        display.fillRect(star.x-.35,star.y-sz*2,.7,sz*4);
      }
    }
    const at=t+seed*1.7+.13,cycle=Math.floor(at/5.9),u=at%5.9;
    if(u<1.26&&t>0){
      const q=u/1.26,span=Math.min(.37*W,.56*H),a=(cycle%2?.49:.98)*W-q*span,
        b=(.04+.095*(cycle%3))*H+q*span*.53;
      const len=span*.37*Math.min(1,q*4);
      const streak=display.createLinearGradient(a,b,a+len,b-len*.53);
      streak.addColorStop(0,"#fff");streak.addColorStop(.3,"#ffe0bf93");
      streak.addColorStop(1,"#ff944400");
      display.globalAlpha=Math.sin(q*Math.PI)*.86;
      display.strokeStyle=streak;display.lineWidth=small?.65:1.45;
      display.beginPath();display.moveTo(a,b);display.lineTo(a+len,b-len*.53);display.stroke();
    }
    display.restore();
  }
  // Reproject horizontal bands of the actual terrain. The wave phase advances
  // through the reflection, with increasingly long ripples near the viewer.
  const step=small?3:Math.ceil((H-sea)/175);
  const water=[];
  for(let j=0;j<H-sea;j+=step){
    const d=j/(H-sea);
    water.push({j,d,p:rnd()*5,glint:rnd(),width:rnd()*.057+.004,opacity:.64-.39*d+.24*rnd()});
  }
  function lake(t){
    display.fillStyle="#111";
    display.fillRect(0,sea,W,H-sea);
    display.fillStyle=sun?"#ffac6f":"#fff";
    for(const {j,d,p,glint,width,opacity} of water){
      const wave=Math.sin(j*.27-t*2.4+p*.55)+.4*Math.sin(t*3.6+j*.062);
      const shift=wave*d*W*.019;
      display.globalAlpha=opacity;
      display.drawImage(c.canvas,0,Math.max(0,Math.min(sea-step,sea-step-j*1.42+wave*(1+4*d))),W,step,shift,sea+j,W,step+.5);
      display.globalAlpha=(.18+.68*Math.sin(p+j*.14-t*1.8)**2)*(1-.55*d);
      display.fillRect(x+(glint-.5)*W*(.06+.107*d)+shift-width*W/2,sea+j,width*W*(1+.32*wave),small?1:step*.67);
    }
    display.globalAlpha=1;
  }
  function scene(t){
    display.drawImage(c.canvas,0,0);
    skyMotion(t);lake(t);display.drawImage(rocks.canvas,0,0);
  }
  scene(0);
  // Pre-render digit glyphs. Only cells in the middle of a flip are repainted.
  // Batch by quarter-width so thumbnails use the same language as the mural.
  const ink=display.getImageData(0,0,W,H).data;
  const digits=layer(),gw=small?5:7,gh=small?7:10;
  const font=layer(gw*4,gh);
  font.font=(small?7:10)+"px 'DM Mono',monospace";
  font.textAlign="center";
  for(let i=0;i<4;i++){
    font.fillStyle=i>1?"#000":"#fff";
    font.fillText(String(i%2),(i+.5)*gw,gh-1,gw);
  }
  const bits=[],turning=[];
  function stamp(bit,shrink=1,flash=0){
    const {a,b,dark,value,opacity}=bit;
    digits.clearRect(a,b,gw,gh);
    digits.globalAlpha=Math.min(1,opacity+flash);
    const width=Math.max(.55,gw*shrink);
    digits.drawImage(font.canvas,(dark+value)*gw,0,gw,gh,a+(gw-width)*.5,b,width,gh);
  }
  for(let b=0;b<H;b+=gh){
    for(let a=0;a<W;a+=gw){
      const v=ink[(Math.min(H-1,b+gh/2|0)*W+a)*4],dark=v>104?2:0;
      const bit={a,b,dark,value:rnd()>.5?1:0,opacity:(dark?.34:.21)*(.28+.72*rnd())*(small?.75:1)};
      bits.push(bit);stamp(bit);
    }
  }
  let prev=0;
  function update(t){
    if(t>0){
      const total=Math.floor((t-prev)*bits.length*(small?.11:.17)+rnd());
      for(let i=0;i<total;i++){
        const bit=bits[Math.floor(rnd()*bits.length)];
        // Hold the mountains still. Let a band of glints travel along the reflected ridge.
        if(bit.turning||bit.b<sea)continue;
        if(Math.sin(bit.a/W*9+bit.b/H*14+t*1.65)<-.2)continue;
        bit.turning=true;
        turning.push({bit,start:t,duration:.16+.14*rnd(),swapped:false});
      }
      prev=t;
      for(let i=turning.length-1;i>=0;i--){
        const turn=turning[i],phase=Math.min(1,(t-turn.start)/turn.duration);
        if(!turn.swapped&&phase>=.5){turn.bit.value^=1;turn.swapped=true}
        const shrink=Math.abs(Math.cos(phase*Math.PI));
        stamp(turn.bit,shrink,(1-shrink)*.14);
        if(phase>=1){turn.bit.turning=false;turning[i]=turning.at(-1);turning.pop()}
      }
      scene(t);
    }
    display.drawImage(digits.canvas,0,0);
  }
  update(0);
  // Keep a single detached terrain for re-entry. Its phase stops while closed.
  let age=0;
  return ()=>{
    const start=age;
    landscapeClock.add(plate,elapsed=>{
      if(elapsed>0)update(age=start+elapsed);
    },1000/30);
  };
}

let terrain;
function mural(details){
  const plate=terrain?.plate||el("canvas",{className:"mural","aria-hidden":"true"});
  function paint(){
    const scale=Math.min(1.5,devicePixelRatio||1,1680/innerWidth,1560/innerHeight,Math.sqrt(1420000/(innerWidth*innerHeight)));
    landscapeClock.stop(plate);
    const w=Math.max(1,Math.round(innerWidth*scale));
    const h=Math.max(1,Math.round(innerHeight*scale));
    if(!terrain||plate.width!==w||plate.height!==h){
      plate.width=w;plate.height=h;
      terrain={plate,resume:landscape(plate)};
    }
    terrain.resume();
  }
  paint();
  let timer;
  const update=()=>{clearTimeout(timer);timer=setTimeout(paint,140)};
  window.addEventListener("resize",update);
  plate.onclick=()=>overlays.dismiss(true,false);
  details.append(plate);
  return ()=>{
    clearTimeout(timer);window.removeEventListener("resize",update);
    landscapeClock.stop(plate);plate.onclick=null;plate.remove();
  };
}


// A legacy deep link returns to the landing page. No historical work is read
// or removed. A standalone file retains its own pathname on reload.
if(location.search||["flyout","dialog"].includes(history.state?.knSurface)){
  history.replaceState(null,"",location.href.split(/[?#]/)[0]+location.hash);
}
try{
  showHome();
  installShell();
  if(history.state?.knSurface==="welcome")openLink();
}catch{
  const guide=el("a",{text:"Open the installation guide",href:"https://github.com/Denoax/Kattnip/blob/main/START.md"});
  app.replaceChildren(el("p",{role:"alert",text:"The interactive preview could not open."}),guide);
}

function openLink(trigger) {
  const details=document.querySelector(".ke-link");
  if(!details||overlays.is("welcome"))return;
  details.showWelcome?.(trigger||document.activeElement);
}

function setupPairing(){
  const details=el("details",{className:"ke-link"});
  const sheet=el("div",{className:"ke-sheet"});
  const setup=el("div",{className:"start-pane"});
  const summary=el("summary",{text:"Setup"});
  const exit=button("×",()=>overlays.dismiss(true,false),"plain exit");
  exit.setAttribute("aria-label","Close setup");
  const installTargets={};
  const project="https://github.com/Denoax/Kattnip";
  const guide=project+"/blob/main/START.md";
  const base=project+"/releases/download/v0.23.0/";
  const link=(url,label)=>el("a",{href:url,text:label,rel:"noopener noreferrer"});
  const heading=el("h2",{text:"Get Kattnip",id:"install-title",tabindex:"-1"});
  const info=(title,text)=>el("details",{className:"kn-manual"},el("summary",{text:title}),el("p",{text}));
  const offered=installTargets.kit===base+"Kattnip-023-Linux-x86_64.zip";
  const file=name=>base+"Kattnip-023"+name;
  // Injected at build time only after signed-out Marketplace acceptance.
  const market=installTargets.market;
  const row=(url,label,action,note)=>{
    const a=el("a",{href:url,className:"kn-part",rel:"noopener noreferrer"},
      el("strong",{text:label}),el("span",{text:action}));
    if(url===market)a.target="_blank";
    return el("div",{className:"kn-get"},a,el("p",{text:note}));
  };
  setup.append(exit,heading,el("p",{className:"kit-version",text:"Linux x86-64 · Free extensions · 0.23.0"}));
  if(offered)setup.append(
    row(file("-browser.zip"),"Chromium","Download ZIP ↓","Extract it to a permanent folder. In chrome://extensions, turn on Developer mode and choose Load unpacked. Select the folder containing manifest.json. Copy the extension ID. In Details, turn off file access and Incognito if shown."),
    row(market||file(".vsix"),"VS Code",market?"Install free ↗":"Download VSIX ↓",
        market?"Open the Visual Studio Marketplace and choose Install.":"In the Extensions menu, choose Install from VSIX… and select this file."),
    row(file("-service.zip"),"Local service","Download ZIP ↓","Required for pairing and checks. Follow the setup guide with the folder and extension ID from step one."),
    el("div",{className:"kn-material"},link(guide,"Setup guide"),link(base+"SHA256SUMS","Checksums"),link(installTargets.kit,"All files")),
    info("Pair your devices","On a public Kattis problem, choose Pair browser. In VS Code, choose Get pairing code. Enter all eight digits in the browser within 60 seconds. Sharing stays off until you approve it."),
    info("Upgrade or roll back","Save your work and keep the previous files. Stop the service before switching versions. The setup guide covers recovery."));
  else setup.append(el("p",{role:"status",text:"Downloads are unavailable in this build."}),link(guide,"Setup guide"));
  for(const part of setup.querySelectorAll(".kn-manual")){
    part.addEventListener("toggle",()=>{
      if(part.open){
        for(const sibling of setup.querySelectorAll(".kn-manual"))if(sibling!==part)sibling.open=false;
        part.scrollIntoView({block:"nearest",behavior:"instant"});
      }
    });
  }
  details.append(summary,sheet);
  const launch=event=>{
    event.preventDefault();
    if(overlays.is("rail"))overlays.dismiss(false,true);
    openLink(event.currentTarget);
  };
  summary.addEventListener("click",launch);
  document.getElementById("setup-trigger").addEventListener("click",launch);
  sheet.append(setup);
  document.querySelector(".site-header").append(details);
  const reduced=quiet;
  let opener,cleanup,effect,phase=0,frame=0,previous=0,direction=1,restore=false;
  function clear(){
    cancelAnimationFrame(frame);frame=0;
    document.body.classList.remove("crossing");
    cleanup?.();cleanup=null;
    effect?.screen.remove();effect=null;
    sheet.inert=false;
    for(const node of document.querySelectorAll("[data-install-inert]")){node.inert=false;node.removeAttribute("data-install-inert")}
    covered(false);
    sheet.style.removeProperty("opacity");
    sheet.removeAttribute("role");sheet.removeAttribute("aria-modal");sheet.removeAttribute("aria-label");
    opener?.removeAttribute("aria-busy");
  }
  function close(returnFocus,instant){
    if(!details.open&&!cleanup)return;
    restore=returnFocus;
    direction=-1;
    if(instant||!effect||!details.open)phase=0;
    animate();
  }
  function animate(){
    cancelAnimationFrame(frame);frame=0;previous=performance.now();
    if(phase!==Number(direction===1)){
      document.body.classList.add("crossing");
      if(effect)effect.screen.hidden=false;
      sheet.inert=true;
    }
    step(previous);
  }
  function step(now){
    frame=0;
    const elapsed=Math.max(0,Math.min(now-previous,90));previous=now;
    phase=effect&&!still()&&effect.map()?
      Math.max(0,Math.min(1,phase+direction*elapsed/390)):Number(direction===1);
    if(!phase&&direction<0){
      details.open=false;clear();
      if(restore){
        const back=returnPoint(opener);
        back.focus({preventScroll:true});
      }
      return;
    }
    if(phase===1&&direction>0){
      document.body.classList.remove("crossing");
      if(effect)effect.screen.hidden=true;
      sheet.style.removeProperty("opacity");
      sheet.inert=false;
      opener?.removeAttribute("aria-busy");
      if(!sheet.contains(document.activeElement))heading.focus({preventScroll:true});
      return;
    }
    effect.draw(Math.min(1,phase/.81));
    sheet.style.opacity=String(Math.max(0,(phase-.25)/.75));
    frame=requestAnimationFrame(step);
  }
  details.showWelcome=trigger=>{
    overlays.claim("welcome",close,true);
    direction=1;
    opener=trigger;
    if(!details.open){
      details.open=true;
      phase=0;
        for(const node of document.querySelectorAll(".brand,.primary-nav,.dock,main")){
          if(!node.inert){node.inert=true;node.setAttribute("data-install-inert","")}
        }
        covered(true);
        cleanup=mural(details);
        sheet.setAttribute("role","dialog");sheet.setAttribute("aria-modal","true");
        sheet.setAttribute("aria-label","Get Kattnip");
        effect=weave(details,details.querySelector(".mural"));
        opener?.setAttribute("aria-busy","true");
    }
    animate();
    sheet.scrollTop=0;sheet.inert=false;heading.focus({preventScroll:true});
  };
  reduced.addEventListener("change",()=>{if(frame)animate()});
  details.addEventListener("toggle",()=>{
    if(!details.open&&overlays.is("welcome"))overlays.dismiss(true,true);
  });
  document.addEventListener("keydown",event=>{
    if(!details.open)return;
    if(frame){phase=direction>0?1:0;animate();if(direction<0)return}
    if(event.key!=="Tab")return;
    const items=[...setup.querySelectorAll("button:enabled,input:enabled,a[href],summary")].filter(el=>el.getClientRects().length&&!el.closest("[hidden]"));
    const first=items[0],last=items.at(-1);
    if(event.shiftKey&&document.activeElement===first){event.preventDefault();last.focus()}
    else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first.focus()}
  },true);
}

function footer(){
  const globe=el("canvas",{className:"planet","aria-hidden":"true"});
  const ocean=el("footer",{className:"earthscape"},globe,
    el("span",{className:"wordmark",text:"Kattnip"}));
  // Initialise the second scene just before it can be scrolled into view.
  const near=new IntersectionObserver(entries=>{
    if(entries.some(e=>e.isIntersecting)){
      near.disconnect();globe.dispose=globalThis.KattnipEarth(globe);
    }
  },{rootMargin:"35% 0px"});
  near.observe(ocean);
  return ocean;
}

function installShell(){
  setupPairing();
  const drawer=document.getElementById("open-drawer");
  const tutorial=document.getElementById("tutorial-trigger");
  const about=document.getElementById("about-trigger");
  about.onclick=()=>openAbout(compact.matches?drawer:about);
  installRail(drawer,tutorial,about);
  installTutorial(tutorial);
}

// The public page has an independent origin. A write for a stale step never
// targets the completion key, including in browsers without the Locks API.
function installTutorial(trigger){
  const key="kattnip.hello-world",end=key+".terminal";
  let dialog,view,terminal=null,furthest=0;
  function read(){
    try{
      const finish=localStorage.getItem(end);
      if(finish==="completed"||finish==="skipped")terminal=finish;
      const saved=Number(localStorage.getItem(key));
      if(Number.isInteger(saved)&&saved>=0&&saved<=5)furthest=Math.max(furthest,saved);
      return {step:furthest,terminal};
    }catch{return null}
  }
  function sync(){
    const state=read();
    if(state?.terminal){
      trigger.hidden=true;
      if(overlays.is("tutorial"))overlays.dismiss(true);
    }else{
      trigger.hidden=false;
      if(state)view?.update(state);
    }
    return state;
  }
  function write(next){
    const before=read();
    if(!before)return false;
    if(!before.terminal){
      if(next.terminal)localStorage.setItem(end,next.terminal);
      else if(next.step>=before.step)localStorage.setItem(key,String(next.step));
    }
    return sync()||false;
  }
  function save(next){
    if(navigator.locks?.request)return navigator.locks.request(key,()=>write(next));
    return write(next);
  }
  function close(restore){
    view?.dispose();view=null;covered(false);
    dialog?.close();dialog?.remove();dialog=null;
    if(restore)returnPoint(trigger).focus({preventScroll:true});
  }
  function open(){
    const state=sync();
    if(state?.terminal||dialog)return;
    overlays.claim("tutorial",close,true);covered(true);
    dialog=el("dialog",{className:"kn-walkthrough","aria-label":"Kattnip in VS Code"});
    const dismiss=button("×",()=>overlays.dismiss(true),"kl-close");
    dismiss.setAttribute("aria-label","Close and resume later");
    dialog.append(el("div",{className:"kl-caption"},el("span",{text:"Kattnip in VS Code"}),dismiss));
    dialog.addEventListener("cancel",e=>{e.preventDefault();overlays.dismiss(true)});
    document.body.append(dialog);
    if(!state){
      const retry=button("Retry",()=>{
        if(!read())return;
        close(false);
        if(read()?.terminal){sync();overlays.dismiss(true);return}
        open();
      },"kl-action");
      dialog.append(el("section",{className:"kn-lesson"},el("p",{role:"alert",text:"Could not read walkthrough progress. Allow site storage and retry. Your progress has not been reset."}),retry));
    }else view=window.KnLesson.mount(dialog,{state,save,setup:()=>openLink(trigger)});
    dialog.addEventListener("click",e=>{
      if(dialog!==e.currentTarget||e.target!==dialog)return;
      const r=dialog.getBoundingClientRect();
      if(e.target===dialog&&(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom))overlays.dismiss(true);
    });
    dialog.showModal();
    dialog.querySelector("h2")?.focus();
  }
  function route(){
    const requested=location.hash==="#tutorial";
    if(requested)history.replaceState(history.state,"",location.href.split("#")[0]);
    const state=sync();
    if(state?.terminal){
      if(requested)document.querySelector(".connect-engine")?.focus();
      if(history.state?.knSurface==="tutorial")history.replaceState(null,"",location.href);
      return;
    }
    if(requested||history.state?.knSurface==="tutorial")open();
  }
  trigger.onclick=()=>{if(overlays.is("rail"))overlays.dismiss(false);open()};
  window.addEventListener("pageshow",route);
  window.addEventListener("hashchange",route);
  window.addEventListener("popstate",route);
  window.addEventListener("storage",event=>{if(event.key===end||event.key===key)sync()});
  document.addEventListener("visibilitychange",()=>{if(!document.hidden)sync()});
  route();
}

function installRail(drawer,tutorial,about){
  const setup=document.getElementById("setup-trigger");
  const panel=el("aside",{className:"dock","aria-label":"Navigation"});
  const rail=el("nav",{className:"rail","aria-label":"Sections"});
  const main=document.querySelector(".primary-nav");
  const links=el("div",{className:"forward"});
  const rows=el("nav",{className:"menu-list","aria-label":"Explore"},links);
  const shortcut=(label,run)=>button(label,()=>{overlays.dismiss(false);run(drawer)},"plain");
  const shortcuts=[shortcut("Setup",openLink),shortcut("About me",openAbout)];
  for(const item of [...shortcuts,tutorial,setup,about])item.setAttribute("aria-label",item.textContent.trim());
  const toggle=motionControl();
  const content=el("div",{className:"drawer-content",id:"dock-slide",inert:""},
    el("div",{className:"drawer-head"},el("h2",{text:"Kattnip"})),rows,
    toggle,field(false,{small:true,x:.5,y:.59}));
  drawer.setAttribute("aria-controls",content.id);
  drawer.setAttribute("aria-expanded","false");
  const logo=document.querySelector(".brand .star-logo").cloneNode(true);
  logo.setAttribute("aria-hidden","true");
  drawer.replaceChildren(logo);
  drawer.hidden=false;
  const legal=KnNotices.button(()=>{
    overlays.claim("notices",restore=>{KnNotices.close(restore);covered(false)},true);
    covered(true);
    KnNotices.open(legal,()=>overlays.dismiss(true));
  },true);
  rail.append(drawer,legal);
  KnNotices.texture(panel);
  panel.append(rail,content);document.body.prepend(panel);
  let anchored=false,leave,edge,blocked=false;
  function layout(){
    const focused=document.activeElement;
    const restore=focused===drawer||content.contains(focused)||main.contains(focused);
    collapse();
    main.hidden=compact.matches;
    if(compact.matches)links.replaceChildren(tutorial,setup,about);
    else {
      main.append(tutorial,setup,about);
      links.replaceChildren(...shortcuts);
    }
    if(restore)drawer.focus({preventScroll:true});
  }
  layout();
  compact.addEventListener("change",layout);
  function expand(pin=false){
    if((blocked&&!pin)||overlays.is("welcome")||overlays.is("notices")||document.querySelector("dialog:modal"))return;
    clearTimeout(leave);overlays.claim("rail",hide,compact.matches&&pin);
    anchored=anchored||pin;
    panel.classList.add("expanded");content.inert=false;
    drawer.setAttribute("aria-expanded","true");
    drawer.setAttribute("aria-label",anchored?"Close menu":"Keep menu open");
  }
  function collapse(restore=false){
    if(overlays.is("rail"))overlays.dismiss(restore);
  }
  function hide(restore){
    clearTimeout(leave);clearTimeout(edge);edge=0;anchored=false;
    panel.classList.remove("expanded");content.inert=true;
    drawer.setAttribute("aria-expanded","false");drawer.setAttribute("aria-label","Open menu");
    if(restore){blocked=true;drawer.focus({preventScroll:true});blocked=panel.matches(":hover")}
  }
  drawer.onclick=()=>{
    if(anchored)return collapse(true);
    expand(true);
    if(drawer.matches(":focus-visible"))rows.querySelector("button:not([hidden])")?.focus({preventScroll:true});
  };
  // Wait for a real movement. Browsers can report a synthetic pointer enter
  // at (0,0) when the rail is inserted under a stationary cursor.
  panel.onpointermove=e=>{
    if(e.pointerType==="mouse"&&content.inert&&!legal.contains(e.target)&&!edge)
      edge=setTimeout(()=>{edge=0;if(panel.matches(":hover")&&!legal.matches(":hover"))expand()},420);
    clearTimeout(leave);
  };
  panel.onpointerenter=()=>clearTimeout(leave);
  panel.onpointerleave=e=>{clearTimeout(edge);edge=0;
    blocked=false;
    if(!anchored&&e.pointerType==="mouse")leave=setTimeout(()=>{if(!content.contains(document.activeElement))collapse()},170);
  };
  // Native dialog.close() restores focus without a new Tab gesture.
  // Returning to the rail after credits or setup must not reopen it.
  let tabEntry=false;
  document.addEventListener("keydown",event=>{
    tabEntry=event.key==="Tab";
    if(tabEntry)requestAnimationFrame(()=>{tabEntry=false});
  },true);
  panel.addEventListener("focusin",e=>{
    if(blocked||!tabEntry||!e.target.matches(":focus-visible"))return;
    if(e.target===legal)return;
    expand();
  });
  panel.addEventListener("focusout",e=>{
    if(e.relatedTarget&&!panel.contains(e.relatedTarget))collapse();
  });
  document.addEventListener("pointerdown",e=>{if(!panel.contains(e.target))collapse()});
}
