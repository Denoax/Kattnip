// Original binary sky. Observe the negative space and branching front in
// NASA / ESA / CSA / STScI's Webb Carina study. No image samples are used.
;(() => {
  'use strict';
  const {min,max,round,ceil,floor,sin,cos,PI}=Math, TAU=2*PI;
  const registry=new WeakMap();
  const clamp=x=>min(1,max(0,x));
  const smooth=x=>{x=clamp(x);return x*x*(3-2*x)};
  const mix=(a,b,t)=>a+t*(b-a);
  function random(seed){
    return ()=>{
      seed=Math.imul(seed,1664525)+1013904223|0;
      return (seed>>>0)/4294967296;
    };
  }
  const rng=random(70414);
  const values=Float32Array.from({length:65536},()=>rng()*2-1);
  function noise(x,y){
    const i=floor(x),j=floor(y),u=smooth(x-i),v=smooth(y-j);
    const a=((j&255)<<8),b=(((j+1)&255)<<8);
    const k=i&255,l=(i+1)&255;
    return mix(mix(values[a+k],values[a+l],u),mix(values[b+k],values[b+l],u),v);
  }
  // Advect a split filament through two fields of coherent noise. A high,
  // quiet spur curls above the copy and a low current meets the wave.
  function cloud(u,v,grain){
    const h=noise(4*u,4*v+9), curl=noise(6*u+2*h,5*v+4);
    const x=u+.033*curl, y=v+.049*h+.028*curl+.012*noise(34*u,22*v);
    const detail=noise(19*x,13*y+3)+.38*noise(61*x,41*y);
    const flow=.47+1.12*(.71-x)+.063*sin(23*x+.4)+.028*sin(52*x+.73);
    const front=y-flow-.048*detail;
    const back=y-(.22+.047*sin(12*x)+.046*cos(22*x+1)+.094*curl);
    const foot=y-(.78+.047*sin(21*x)+.065*cos(15*x)-.16*curl);
    const veil=y-(.53+.14*sin(8*x+.4)+.098*cos(x*14)+.088*detail);
    const score=(distance,radius)=>1/(1+(distance/radius)**2);
    const fork=.079+.19*smooth((x-.51)*6)*sin(16*x-.24);
    // A sharply lit upper ledge splits around a dark inlet. Its two
    // boundaries rejoin the main slope before leaving the frame.
    const inlet=(y-.48-.14*curl+.05*sin(21*x))*5.8;
    const banks=smooth((x-.695)*9)*smooth((1.05-x)*7);
    const cleft=1-.9*banks*(1-smooth((Math.abs(inlet)-.36)/.66));
    const stone=.1+.9*smooth((x-.27)*2.6);
    const spur=.52+.24*smooth((x-.22)*2.3);
    const glow=stone*(1.21*score(front,.029)+.96*score(front+fork,.017)+
      .67*score(front-.145+detail*.033,.038)+.12*score(front,.21));
    const thin=spur*(score(back,.025)+.35*score(back+.047,.016))+
      (.49+.09*x)*score(foot,.022)+.27*score(veil,.021);
    const peaks=.34+.45*smooth(h+.45)+.21*smooth(detail+.5);
    const edge=1-.84*smooth((v-.79)/.23);
    const rim=.65*banks*score(inlet+.78,.11);
    const colour=(.02+.016*detail+.059*peaks+thin+glow+rim)*(1+.28*detail)*cleft*
      (.46+.74*grain)*(.51+.62*peaks);
    return clamp(colour)*edge;
  }
  function surface(width,height){
    const node=document.createElement('canvas');
    node.width=width;node.height=height;
    return node.getContext('2d');
  }
  // An atlas with literal 0 and 1 outlines, fitted directly to device
  // pixels. The counter in the zero remains open down to a 7px cell.
  function glyphs(w,h){
    const pen=surface(2*w,h);
    pen.lineWidth=max(1,w*.154);pen.strokeStyle='white';
    pen.lineCap=pen.lineJoin='round';
    pen.beginPath();
    pen.ellipse(w*.5,h*.5,w*.275,h*.318,0,0,TAU);
    pen.stroke();
    pen.translate(w,0);
    const x=floor(w*.56)+.5;
    pen.beginPath();
    pen.moveTo(w*.25,h*.345);pen.lineTo(x,h*.185);pen.lineTo(x,h*.81);
    pen.moveTo(w*.265,h*.81);pen.lineTo(w*.82,h*.81);pen.stroke();
    return pen.canvas;
  }
  function arm(u,t,scroll){
    return .82-.24*u+.15*sin(6.5*u-.68*sin(t)+scroll)+.052*cos(11*u+t);
  }
  function mount(canvas,options={}){
    registry.get(canvas)?.();
    const {small=false,x=small?.50:.69,y=.5,starsOnly=false,intensity=1,animated=true,
      join,clock={}}=options;
    if(!join&&!starsOnly)canvas.fieldOrigin=Object.freeze({x,y});
    const gain=clamp(intensity),ctx=canvas.getContext('2d');
    if(!ctx)return ()=>{};
    const motion=matchMedia('(prefers-reduced-motion: reduce)');
    const duration=clock.period||(small?18810:12870);
    let width=0,height=0,ratio=1,ticket=0,visible=true,done=false,last=null;
    const home=!!clock.period;
    let area=home?2200000:6400000,pressure=0;
    let offsetX=0,offsetY=0,goalX=0,goalY=0;
    let layers=[],quiet,inspection,geometry='';
    function limits(){
      // Protect the actual type. Measure the lines when the composition or
      // viewport changes. The moving field is never polled for layout.
      const origin=canvas.getBoundingClientRect();
      const boxes=[];
      if(!canvas.closest('.landing'))return boxes;
      for(const element of document.querySelectorAll('.opening h1,.opening p,.hero-actions,.site-header .brand,.site-header nav.primary-nav')){
        const range=document.createRange();range.selectNodeContents(element);
        for(const r of range.getClientRects())if(r.width&&r.height)boxes.push([
          (r.left-origin.left)*ratio,(r.top-origin.top)*ratio,
          (r.right-origin.left)*ratio,(r.bottom-origin.top)*ratio
        ]);
      }
      return boxes;
    }
    function shade(a,b){
      let gap=Infinity;
      for(const [x1,y1,x2,y2] of quiet){
        const dx=max(0,x1-a,a-x2),dy=max(0,y1-b,b-y2);
        gap=min(gap,dx*dx+dy*dy);
      }
      const distance=Math.sqrt(gap)/ratio;
      return .075+.925*smooth((distance-24)/(small?43:86));
    }
    function prepare(){
      const pad=ceil(22*ratio);
      const w=width+2*pad,h=height+2*pad;
      const band=height<width*.67&&small,phone=small&&y<.36;
      const gap=small?7.3:width/ratio<1130?7.7:8.55;
      const cw=max(5,round(gap*ratio)),ch=round(cw*1.41);
      const atlas=glyphs(cw,ch);
      layers=[];
      // The middle plane stays registered to device pixels. Only dust
      // and nearby flecks get gutters for parallax at the boundaries.
      for(let i=0;i<3;i++){
        const pen=surface(w,h),seed=random(319+i*117);
        const streams=[];
        if(i===1&&!starsOnly){
          const profile=random(45231);
          for(let c=0;c<w;c+=cw){
            // Correlated speed across adjacent columns keeps a recognizable
            // crest, with occasional faster runs fracturing out of it.
            const k=c/cw;
            const rate=.234+.044*noise(.11*k,7)+.029*profile();
            const phase=.032*k+.19*noise(.14*k,16)+.058*profile();
            streams.push({rate,phase,cells:[]});
          }
          for(let r=0;r<h;r+=ch)for(let c=0;c<w;c+=cw){
            const a=c-pad,b=r-pad;
            const u=a/width,v=b/height;
            const U=small&&!band?u*.55+.47:u;
            const V=phone&&v<.56?v*1.49+.075:band?v*.76+.085:v;
            const value=cloud(U,V,seed())*(phone&&v>=.56?.26:1);
            const alpha=value*shade(a,b)*gain;
            const bit=seed()>.5?1:0,variation=seed();
            if(alpha<.026||value<.125&&variation>value*5.8)continue;
            pen.globalAlpha=alpha;
            pen.drawImage(atlas,cw*bit,0,cw,ch,c,r,cw,ch);
            if(alpha<.044)continue;
            const column=c/cw,row=r/ch;
            const turn=noise(column*.12,row*.19);
            // A fast downward front forks into two sloping branches.
            const branch=Math.abs(row*.053-.082*column+turn*.38);
            streams[column].cells.push({c,r,alpha,bit,
              shift:-.028*row+.13*turn+.021*variation,
              fork:branch+turn*.07,ink:bit*32+16});
          }
        }else{
          const amount=width*height/(ratio*ratio*(i?3300:550));
          for(let j=0;j<amount;j++){
            const a=round(seed()*w),b=round(seed()*h);
            const brightness=(i?.46:.15)+seed()**3*(i?.54:.59);
            pen.globalAlpha=brightness*shade(a-pad,b-pad)*gain;
            const scale=(i?1.14:.76)*ratio;
            pen.fillStyle='#fff';
            if(!i&&seed()<.28){
              pen.drawImage(atlas,seed()<.5?0:cw,0,cw,ch,a,b,round(cw*.72),round(ch*.72));
            }else if(i&&seed()<.14){
              // Narrow diffraction spikes break up the typographic plane.
              const spike=3+seed()**2*8, core=pen.globalAlpha;
              for(let k=1;k<=spike;k++){
                pen.globalAlpha=core*(1-k/spike)**2;
                for(const sign of [-1,1]){
                  pen.fillRect(a+sign*k*scale,b,scale,scale);
                  pen.fillRect(a,b+sign*k*scale,scale,scale);
                }
              }
              pen.globalAlpha=core;
              pen.fillRect(a-.3*scale,b-.3*scale,1.6*scale,1.6*scale);
            }else pen.fillRect(a,b,max(1,scale),max(1,scale));
          }
        }
        pen.globalAlpha=1;
        layers.push({pen,streams,pad,cw,ch,atlas,next:0,spacing:1/30});
      }
    }
    // Each crest flips the bit once. Quantized trailing light updates only
    // the cells near the fronts. Quieter intervals swell over several runs.
    function change(layer,t){
      const {pen,streams,cw,ch,atlas}=layer;
      if(!streams.length||t&&t<layer.next)return;
      const start=performance.now();
      const density=.67+.24*sin(t*.572)+.09*cos(t*.36);
      const forkTime=t*.147+.052*sin(t*.71);
      const drift=.031*sin(t*.814);
      for(const col of streams){
        const clock=t*col.rate+col.phase+drift;
        for(const cell of col.cells){
          const at=clock+cell.shift;
          const lap=floor(at),head=at-lap;
          const side=forkTime+cell.fork;
          const tail=side-floor(side);
          const bit=cell.bit^(lap&1);
          const front=max(0,1-head/(.095+.115*density));
          const fork=max(0,1-tail/.13);
          // A broad correlated swell runs from the outer edge toward the center.
          const swell=home?.5+.5*cos(2.1*col.phase+cell.shift*2-t*.67):0;
          const light=14+round(density*(home?5*front*front+4*fork+5*swell:9*front*front+7*fork));
          const ink=bit*32+light;
          if(ink===cell.ink)continue;
          cell.ink=ink;
          const {c,r,alpha}=cell;
          pen.clearRect(c,r,cw,ch);
          pen.globalAlpha=min(1,alpha*light/16);
          pen.drawImage(atlas,bit*cw,0,cw,ch,c,r,cw,ch);
        }
      }
      pen.globalAlpha=1;
      // When raster work becomes expensive, lower only the update rate
      // of the digit plane. Motion and input stay on the compositor clock.
      const cost=performance.now()-start;
      layer.spacing=min(1/12,max(home?.015:1/30,layer.spacing+(cost>6?.008:cost<3?-.002:0)));
      layer.next=t+layer.spacing;
    }
    function sky(t){
      ctx.clearRect(0,0,width,height);
      for(let i=0;i<layers.length;i++){
        const layer=layers[i],rate=i?.37:.157;
        if(i===1&&!starsOnly){
          change(layer,t);
          ctx.drawImage(layer.pen.canvas,-layer.pad,-layer.pad);
          continue;
        }
        const dx=(2+i*3)*sin(rate*t)+offsetX*(i+1)*2.8;
        const dy=(1.8+i*1.88)*cos(rate*t+i)+offsetY*(i+1)*2.2;
        ctx.drawImage(layer.pen.canvas,dx*ratio-layer.pad,dy*ratio-layer.pad);
      }
    }
    function strands(t,scroll){
      const earth=join==='earth';
      const wash=ctx.createLinearGradient(0,0,0,height);
      wash.addColorStop(0,'transparent');wash.addColorStop(.46,'#fffc');wash.addColorStop(1,'transparent');
      ctx.strokeStyle=wash;ctx.lineWidth=max(.72,ratio*.89);
      for(let i=0;i<29;i++){
        const q=i/28,d=q-.5;
        ctx.beginPath();
        ctx.globalAlpha=(1-1.38*Math.abs(d))*(.65+.17*sin(t+q*7));
        for(let j=0;j<=140;j++){
          const u=j/140,fold=arm(u,t,scroll);
          const curve=earth?.31+1.42*(u-.5)**2+.11*(fold-.6):.5+(fold-.62)*.92;
          const strand=d*(.35+.27*cos(10*u-2*t+scroll))+.054*sin(13*u+q*3+t);
          ctx.lineTo(u*width,height*(curve+strand));
        }
        ctx.stroke();
      }
      ctx.globalAlpha=1;
    }
    function draw(){
      if(!width||!height||done)return;
      const t=((clock.elapsed||0)%duration)/duration*TAU;
      const scroll=motion.matches?0:.39*window.scrollY/Math.max(1,innerHeight);
      if(join){
        ctx.clearRect(0,0,width,height);strands(t,scroll);return;
      }

      sky(motion.matches?0:(clock.elapsed||0)/1000);
    }
    function size(){
      if(done)return;
      const w=canvas.clientWidth,h=canvas.clientHeight;
      if(!w||!h){width=height=0;return}
      const opening=canvas.closest('.landing')?.querySelector('.opening');
      if(opening&&inspection!==opening){inspection=opening;observer.observe(opening)}
      ratio=min(max(devicePixelRatio||1,1),2,max(home?.55:1,Math.sqrt(area/(w*h))));
      const W=max(1,round(w*ratio)),H=max(1,round(h*ratio));
      quiet=join?[]:limits();
      const layout=JSON.stringify(quiet);
      if(width===W&&height===H&&layout===geometry)return;
      geometry=layout;
      width=canvas.width=W;height=canvas.height=H;
      if(!join)prepare();
      draw();wake();
    }
    function paused(){
      return motion.matches||document.documentElement.hasAttribute('data-kn-paused')||
        document.documentElement.hasAttribute('data-kn-covered');
    }
    function animate(now){
      ticket=0;
      if(done||paused()||!visible||document.hidden||!canvas.isConnected||!width||!height)return;
      const dt=last==null?0:max(0,now-last);
      last=now;
      // All visible participants receive the same animation timestamp.
      // Do not accumulate any time while the entire scene is hidden.
      if(clock.last!==now){
        clock.elapsed=(clock.elapsed||0)+dt;
        clock.last=now;
      }
      const mix=1-Math.exp(-dt/520);
      offsetX+=(goalX-offsetX)*mix;offsetY+=(goalY-offsetY)*mix;
      // Preserve clock speed under load. Reduce the backing surface before dropping details.
      if(home&&width*height>530000&&dt){
        pressure=max(0,pressure+(dt>24?2:-.5));
        if(pressure>=30){area=max(510000,width*height*.72);pressure=0;size();return}
      }
      draw();
      wake();
    }
    function wake(){
      if(done||!animated||paused()||!visible||document.hidden||!width||!height)return;
      if(!ticket)ticket=requestAnimationFrame(animate);
    }
    function pause(){
      cancelAnimationFrame(ticket);ticket=0;last=null;
      if(motion.matches){offsetX=offsetY=goalX=goalY=0;draw()}
      wake();
    }
    function move(e){
      if(done||paused()||!animated||!visible||e.pointerType==='touch')return;
      const r=canvas.getBoundingClientRect();
      const q=(e.clientX-r.left)/r.width,t=(e.clientY-r.top)/r.height;
      if(q<0||q>1||t<0||t>1){leave();return}
      goalX=q*2-1;goalY=t*2-1;
    }
    function leave(){goalX=goalY=0}
    const observer=new ResizeObserver(size);
    const viewport=new IntersectionObserver(([entry])=>{visible=entry.isIntersecting;pause()});
    observer.observe(canvas);viewport.observe(canvas);
    if(!join)document.addEventListener('pointermove',move,{passive:true});
    document.addEventListener('pointerleave',leave,{passive:true});
    document.addEventListener('visibilitychange',pause);
    motion.addEventListener('change',pause);
    document.addEventListener('kn-motion',pause);
    function dispose(){
      if(done)return;
      done=true;registry.delete(canvas);
      observer.disconnect();viewport.disconnect();cancelAnimationFrame(ticket);
      document.removeEventListener('pointermove',move);
      document.removeEventListener('pointerleave',leave);
      document.removeEventListener('visibilitychange',pause);
      motion.removeEventListener('change',pause);
      document.removeEventListener('kn-motion',pause);

      width=height=0;layers=[];inspection=null;
    }
    registry.set(canvas,dispose);
    size();
    return dispose;
  }
  window.KeCosmos=Object.freeze({mount});
})();
// End public sky.
