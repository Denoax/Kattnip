// Kattnip's amber drop. The renderer gets viewport directions and named
// activity only. Neither the document nor its text belongs in the lens.
;(() => {
  'use strict';
  const instances = new WeakMap();
  const {PI, cos, sin, exp, min, max, abs, hypot, round} = Math;
  const names = new Set(['idle', 'inspect', 'typing', 'thinking', 'alert', 'success']);
  const clamp = (v, lo, hi) => min(hi, max(lo, v));
  const mix = (a,b,u) => a+(b-a)*u;
  // All tints mix orange with black (negative) or white (positive).
  const tint = (t, a=1) => {
    const channel = c => round(t<0 ? (1+t)*c : c+(255-c)*t);
    return 'rgba('+channel(255)+','+channel(104)+','+channel(29)+','+a+')';
  };
  function mount(canvas, {trackPointer=true}={}) {
    instances.get(canvas)?.destroy();
    const ctx=canvas.getContext('2d');
    const motion=window.matchMedia('(prefers-reduced-motion: reduce)');
    let size=0, visible=false, disposed=false, frame=0, last=0;
    let mode='idle', age=0, seconds=0, fixed=null, pointer=null, trackingUntil=0;
    let direction=1, held=false, pushed=-10, released=-10, pressed=0;
    let flightAt=-10, speed=0, bearing=0, duration=0, previous;
    // Exact damped steps in seconds. The foot is pulled by the crest rather
    // than the target, so it always reaches a new direction a little later.
    function spring(rate, damping){
      let x=0,v=0;
      const w=Math.sqrt(rate*rate-damping*damping);
      return (goal,dt,still)=>{
        const d=x-goal, a=exp(-damping*dt), b=sin(w*dt)/w, k=cos(w*dt);
        if(still || (abs(d)<.0005 && abs(v)<.005)){x=goal;v=0}
        else{
          x=goal+a*(d*k+(v+damping*d)*b);
          v=a*(v*k-(rate*rate*d+damping*v)*b);
        }
        return clamp(x,-1.1,1.1);
      };
    }
    const crest=spring(23,15),foot=spring(14,12),rise=spring(22,16);
    const pose={yaw:0, pitch:0, lean:0, base:0, tilt:0, read:0, alert:0, smile:0};
    function gradient(g,stops){
      for(const [x,t,a] of stops)g.addColorStop(x,tint(t,a));
      return g;
    }
    function pool(x,y,w,h,stops){
      ctx.save();ctx.translate(x,y);ctx.scale(w,h);
      ctx.fillStyle=gradient(ctx.createRadialGradient(0,0,0,0,0,1),stops);
      ctx.fillRect(-1,-1,2,2);ctx.restore();
    }
    // Original 014 outline at rest. Shear the shoulders along the look,
    // drawing the opposite flank inward. The low foot has its own inertia.
    function form(lean){
      const b=pose.base, pinch=abs(lean)*.17;
      ctx.beginPath();
      ctx.moveTo(5+b,70);
      ctx.bezierCurveTo(6+b+lean*.17,54,24+lean*.93+pinch,12,60+lean,8);
      ctx.bezierCurveTo(78+lean,6,75+lean*.8-pinch,23,84+lean*.38,39);
      ctx.bezierCurveTo(98+b+lean*.13,63,101+b,84,72+b,89);
      ctx.bezierCurveTo(45+b,94,4+b,94,5+b,70);
      ctx.closePath();
    }
    // The far flank acts as a curved magnifier. Its binary strokes bend,
    // compress away from the face, then draw inward during approved reading.
    function bits(read,turn){
      ctx.save();
      ctx.translate(19+pose.base+pose.lean*.21-turn*2+read*6,59+pose.pitch*2);
      ctx.transform(1+read*.09,.1,-.3,1,0,0);
      ctx.strokeStyle=tint(.82,.74+.2*read);ctx.lineWidth=1.85;
      ctx.lineJoin='round';ctx.lineCap='round';
      ctx.beginPath();
      ctx.moveTo(-4,-3);ctx.bezierCurveTo(-4,-10,3,-10,3,-4);
      ctx.bezierCurveTo(3,3,-4,4,-4,-3);
      ctx.moveTo(5,-14);ctx.lineTo(8,-16);ctx.lineTo(8,-8);
      ctx.moveTo(1,7);ctx.lineTo(4,5);ctx.quadraticCurveTo(4,10,6,14);
      ctx.moveTo(2,14);ctx.lineTo(9,14);ctx.stroke();
      ctx.restore();
    }
    function glass(lean,turn,read){
      ctx.save();form(lean);ctx.clip();
      ctx.fillStyle=gradient(ctx.createLinearGradient(48,9,52,92),[
        [0,.56],[.13,.23],[.37,0],[.57,-.12],[.75,-.49],[.87,-.18],[1,.62]
      ]);
      ctx.fillRect(0,0,100,100);
      // Soft dark lens below the eyes and the inverted image of the foot.
      pool(56+turn*6,61+pose.pitch*4,46,29,[[0,-.65,.94],[.6,-.56,.76],[1,-.56,0]]);
      pool(62+pose.base-turn*10,85,53,14,[[0,.93],[.28,.58,.97],[.64,.12,.76],[1,.05,0]]);
      pool(84+lean*.38,45,12,34,[[0,.64,.72],[.38,.48,.42],[1,.05,0]]);
      bits(read,turn);
      // Reflections follow the crest, displaced from the silhouette. They end
      // before the foot to keep the edge open at low resolution.
      pool(50+lean,15,31,21,[[0,.86,.92],[.44,.62,.48],[1,.6,0]]);
      ctx.lineCap='round';ctx.strokeStyle=tint(.97,.98);ctx.lineWidth=4;
      ctx.beginPath();ctx.moveTo(29+lean*.65,35);
      ctx.quadraticCurveTo(42+lean,19,59+lean,17);ctx.stroke();
      ctx.strokeStyle=tint(.89,.8);ctx.lineWidth=2;
      ctx.beginPath();ctx.moveTo(84+lean*.32,50);ctx.quadraticCurveTo(91+pose.base,66,86+pose.base,72);
      ctx.moveTo(29+pose.base,85);ctx.quadraticCurveTo(47+pose.base,92,69+pose.base,86);ctx.stroke();
      ctx.restore();
    }
    function eye(side,blink,pressure,scan){
      const {yaw,pitch,alert,smile}=pose;
      // The near eye leads down and the far one recedes on a turn.
      const x=55+5*yaw+pose.lean*.28+pose.base*.65+scan+side*(10.6-.9*abs(yaw));
      const y=53+pitch*10+pose.read*3+side*(1.5-yaw*2+pitch);
      const width=12.5-side*(.85+1.5*yaw)+alert;
      const height=24+3*alert-side*(1.6+2.2*pitch+1.2*yaw);
      const shut=max(blink,pressure,smile);
      const h=mix(height,3.8,shut);
      ctx.save();ctx.translate(x,y);ctx.rotate(.035+pitch*.14+side*(.028+alert*.09));
      ctx.fillStyle=ctx.strokeStyle='#fffcf2';
      ctx.beginPath();
      if(h>4.7){
        ctx.roundRect(-width/2,-h/2,width,h,min(width,h)*.46);ctx.fill();
      }else{
        ctx.lineCap='round';ctx.lineWidth=h;
        ctx.moveTo(-width*.43,1);
        ctx.quadraticCurveTo(0,1-7*shut,width*.43,1);ctx.stroke();
      }
      ctx.restore();
    }
    function pressure(){
      if(motion.matches)return 0;
      if(held)return min(1,(seconds-pushed)/.065);
      const t=seconds-released;
      if(t<.035)return pressed;
      if(t>.39)return 0;
      // One rebound, then a flat stop.
      const u=(t-.035)/.355;
      return pressed*cos(PI*u)*(1-u*u)**2;
    }
    function paint(dt){
      const still=motion.matches, t=seconds;
      if(t>=trackingUntil)pointer=null;
      const look=fixed||pointer;
      const u=duration?(t-flightAt)/duration:1;
      const travel=still||u<0||u>=1?0:speed*sin(PI*u)**2;
      let vx=travel*cos(bearing), vy=travel*sin(bearing);
      // Read displacement only during capture. Sidebar and perch have
      // different clamping rules, so use actual travel, not raw mouse deltas.
      if(held&&!still&&dt){
        const r=canvas.getBoundingClientRect();
        if(previous){
          const norm=max(1,dt*r.width*8);
          vx=clamp((r.left-previous.left)/norm,-1,1);
          vy=clamp((r.top-previous.top)/norm,-1,1);
        }
        previous=r;
      }
      const yaw=look?look.x:0, pitch=look?look.y:0;
      const goals={yaw:direction*clamp(yaw+vx*.65,-1,1),pitch:clamp(pitch+vy*.65,-1,1),
        read:+(mode==='thinking'),alert:+(mode==='alert'),smile:+(mode==='success')};
      for(const key in goals){
        const rate=key==='read'?9:32;
        pose[key]=mix(pose[key],goals[key],still?1:1-exp(-dt*rate));
        if(abs(pose[key]-goals[key])<.0005)pose[key]=goals[key];
      }
      const top=crest(clamp(yaw+vx,-1,1),dt,still);
      const lean=pose.lean=direction*top*9;
      pose.base=direction*foot(top,dt,still)*1.65;
      pose.tilt=rise(clamp(pitch+vy,-1,1),dt,still);
      const p=pressure(), closed=clamp(p*1.9,0,1);
      const read=pose.read*(still?1:.83+.17*cos(age*4.3));
      const scan=still?0:pose.read*2.4*sin(age*5);
      const jump=still||mode!=='success'?0:4*exp(-age*4)*sin(age*11);
      ctx.setTransform(1,0,0,1,0,0);ctx.clearRect(0,0,canvas.width,canvas.height);
      const unit=size/100;
      ctx.setTransform(unit*direction,0,0,unit,canvas.width/2,canvas.height/2);
      ctx.translate(-50,-50);
      pool(49,90,48,8,[[0,-.18,.58],[.7,-.42,.34],[1,-.5,0]]);
      ctx.translate(50,90-jump);
      // Reciprocal scales keep the area through a vertical look. Reserve
      // enough room for an explicit squash and the success hop at any pitch.
      const stretch=1-.06*pose.tilt;
      ctx.scale(min(1.067,(1+.075*p)/stretch),clamp(stretch*(1-.25*p),.75,1.077-jump/84));
      ctx.translate(0,-40);
      ctx.translate(-50,-50);
      glass(lean,pose.yaw,read);
      for(const side of [-1,1]){
        const beat=(t+side*.012)%7.7;
        const blink=still||mode==='alert'?0:max(0,1-min(abs(beat-2.39),abs(beat-6.02))/.108);
        eye(side,blink,closed,scan);
      }
    }
    function tick(now){
      frame=0;
      if(disposed||motion.matches||!visible||!size||document.hidden)return;
      const dt=clamp((last?now-last:16.67)/1000,0,.06);
      seconds+=dt;age+=dt;last=now;paint(dt);
      frame=requestAnimationFrame(tick);
    }
    function sync(){
      cancelAnimationFrame(frame);frame=last=0;
      if(disposed||document.hidden||!size||!visible)return;
      paint(0);
      if(!motion.matches)frame=requestAnimationFrame(tick);
    }
    function sizeChanged(){
      const ratio=clamp(window.devicePixelRatio,2,3);
      const width=min(768,round(canvas.clientWidth*ratio)),height=min(768,round(canvas.clientHeight*ratio));
      if(width!==canvas.width||height!==canvas.height){canvas.width=width;canvas.height=height}
      size=min(width,height);sync();
    }
    function target(x,y){
      if(!Number.isFinite(x)||!Number.isFinite(y))return null;
      const r=canvas.getBoundingClientRect();
      const dx=x-r.left-r.width/2,dy=y-r.top-r.height/2;
      const norm=hypot(dx,dy,r.width*.56);
      return norm?{x:dx/norm,y:dy/norm}:null;
    }
    function move(e){
      if(!visible||motion.matches||e.pointerType==='touch'||fixed)return;
      trackingUntil=seconds+1.25;pointer=target(e.clientX,e.clientY);
    }
    function clear(){pointer=null}
    const resize=new ResizeObserver(sizeChanged);
    const intersection=new IntersectionObserver(([entry])=>{visible=entry.isIntersecting;sync()});
    const events=new AbortController(),options={signal:events.signal,passive:true};
    if(trackPointer)window.addEventListener('pointermove',move,options);
    window.addEventListener('blur',clear,options);
    document.documentElement.addEventListener('pointerleave',clear,options);
    document.addEventListener('visibilitychange',sync,options);
    motion.addEventListener('change',()=>{held=false;pointer=previous=null;pushed=released=flightAt=-10;sync()},options);
    resize.observe(canvas);intersection.observe(canvas);sizeChanged();
    const api={
      face(side){
        const next=side<0?-1:1;
        if(next!==direction){direction=next;pose.yaw*=-1;sync()}
      },
      press(){held=true;pushed=seconds;previous=canvas.getBoundingClientRect();sync()},
      release(){
        if(!held)return;
        pressed=1;held=false;released=seconds;sync();
      },
      squish(){
        if(disposed||motion.matches)return;
        pressed=1;held=false;released=seconds;sync();
      },
      drift(dx,dy,ms){
        if(disposed||motion.matches||![dx,dy,ms].every(Number.isFinite))return;
        speed=clamp(hypot(dx,dy)/max(ms*.16,1),0,1);
        bearing=Math.atan2(dy,dx);flightAt=seconds;
        duration=clamp(ms/1000,.12,3.5);
      },
      setState(name){
        if(disposed||!names.has(name)||mode===name)return;
        mode=name;age=0;clear();sync();
      },
      lookAt(x,y){if(!disposed){fixed=target(x,y);if(motion.matches)sync()}},
      destroy(){
        if(disposed)return;
        disposed=true;resize.disconnect();intersection.disconnect();
        events.abort();cancelAnimationFrame(frame);instances.delete(canvas);
      }
    };
    instances.set(canvas,api);
    return api;
  }
  window.KePet=Object.freeze({mount});
})();
