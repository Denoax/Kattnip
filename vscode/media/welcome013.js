// Kattnip · A procedural substrate for the moving halftone ridge.
;(() => {
  'use strict';
  const {min,max,round,ceil,floor,sin,cos,PI}=Math, TAU=2*PI;
  const registry = new WeakMap();
  const N=100;
  function density(){
    const field=new Float32Array(N*N*5);
    for(let y=0,i=0;y<N;y++)for(let x=0;x<N;x++,i+=5){
      const u=TAU*x/N,v=TAU*y/N,a=2*u-v+.75*sin(3*v),b=2*v+cos(2*u);
      field[i]=.24+.14*sin(a+b);
      field[i+1]=.08*sin(a);field[i+2]=.08*cos(a);
      field[i+3]=.04*cos(b);field[i+4]=.04*sin(b);
    }
    return field;
  }
  const clamp=x=>min(1,max(0,x));
  const smooth=x=>{x=clamp(x);return x*x*(3-2*x)};
  function random(seed) {
    return () => {
      seed = Math.imul(seed,1664525)+1013904223|0;
      return (seed>>>0)/4294967296;
    };
  }
  // Keep the lattice in device pixels. Only the ink diameter and density
  // change. Include the fringe in the lookup to avoid shimmering outlines.
  function screen(pitch){
    const lut=new Uint32Array(256*pitch*pitch);
    for(let i=0;i<256;i++){
      const radius=Math.sqrt(i/255)*pitch*.57;
      for(let a=0;a<pitch;a++)for(let b=0;b<pitch;b++){
        const d=Math.hypot(a+.5-pitch/2,b+.5-pitch/2);
        const ink=round(255*clamp(radius+.56-d)*min(1,i/84));
        const index=(i*pitch+a)*pitch+b;
        lut[index]=(ink<<24)|0xffffff;
      }
    }
    return lut;
  }
  // The bottom arm of the opening and the strand bed share a centre line.
  function arm(u,t,scroll){
    return .82-.24*u+.15*sin(6.5*u-.68*sin(t)+scroll)+.052*cos(11*u+t);
  }
  function mount(canvas,options={}) {
    registry.get(canvas)?.();
    const {small=false,x=small?.50:.69,y=.5,starsOnly=false,intensity=1,animated=true,
      join,clock={}}=options;
    // Coordinates refer to the drawn field, including any part outside the viewport.
    if(!join&&!starsOnly)canvas.fieldOrigin=Object.freeze({x,y});
    const gain=clamp(intensity),ctx=canvas.getContext('2d');
    if(!ctx)return ()=>{};
    const motion=matchMedia('(prefers-reduced-motion: reduce)');
    const duration=clock.period||(small?18810:12870);
    let width=0,height=0,pitch=0,ratio=1,cols,rows,lattice,atlas,grid,frame,pixels;
    let ticket=0,visible=true,done=false,last=null,texture,sky;
    let offsetX=0,offsetY=0,goalX=0,goalY=0;
    let budget=small?620000:1820000,heavy=0;
    function prepare(){
      const w=canvas.clientWidth;
      pitch=max(3,round(ratio*(small?min(5,max(3,w/83)):min(9,max(5,w/194)))));
      atlas=screen(pitch);
      cols=ceil(width/pitch);rows=ceil(height/pitch);
      lattice=cols*pitch;frame=ctx.createImageData(lattice,rows*pitch);
      pixels=new Uint32Array(frame.data.buffer);
      grid=new Float32Array(cols*rows*9);
      const grain=random(29);
      for(let row=0,i=0;row<rows;row++)for(let col=0;col<cols;col++,i+=9){
        const u=(col+.5)*pitch/width,v=(row+.5)*pitch/height;
        const dx=(u-x)/(small?.83:.64),dy=(v-y)/(small?1.04:1.08);
        const r=Math.hypot(dx,dy),angle=(height>width?-.33:.49)-.91*r+.36*sin(3.6*dy+.6);
        const a=dx*cos(angle)-dy*sin(angle),b=dx*sin(angle)+dy*cos(angle);
        const ix=floor((.5+.498*sin(a*2.32))*N),iy=floor((.5+.498*sin(b*2.18))*N);
        const band=height>width?dx+.22*sin(5*dy+.3):dy+dx*.59-.11*sin(dx*5.5+.64);
        const noise=.78+.22*grain(),taper=small?1:(.13+.87*smooth((v-.03)/.28));
        grid[i]=(iy*N+ix)*5;
        grid[i+1]=noise*(small?.9:(.018+.92*smooth((u-.37)/.26)))*taper*gain;
        grid[i+2]=band*7.8+.47*sin(7*dx)+.57*cos(dy*5);
        grid[i+3]=dx*6.8-1.7*sin(3*dy);
        grid[i+4]=Math.atan2(dy,dx)*2+r*6;
        grid[i+5]=.095+.91*Math.exp(-band*band*6.15);
        grid[i+6]=v;grid[i+7]=u;
        grid[i+8]=.082+.24*(.5+.5*sin(8*dy-6*dx+1.3*sin(dx*3)));
      }
    }
    function seedStars(){
      sky=document.createElement('canvas');
      sky.width=width;sky.height=height;
      const pen=sky.getContext('2d'),rng=random(448);
      for(let i=0;i<width*height/ratio/ratio/(small?320:410);i++){
        const z=rng()**4,r=(.64+1.12*z)*ratio;
        pen.globalAlpha=.1+.73*z;
        pen.fillStyle=rng()<.035?'#ff681d':'#fff';
        const u=round(rng()*width),v=round(rng()*height);
        pen.fillRect(u,v,r,r);
        if(i<(small?6:17)){
          pen.globalAlpha=.36;
          pen.fillRect(u-2*r,v,5*r,r*.68);
          pen.fillRect(u,v-3*r,.68*r,7*r);
        }
      }
    }
    function ink(t,scroll){
      const s=sin(t),c=cos(t),s2=sin(2*t),c2=cos(2*t),stride=pitch*pitch;
      const waves=new Float32Array(cols);
      for(let j=0;j<cols;j++)waves[j]=arm((j+.5)*pitch/width,t,scroll);
      for(let row=0,i=0;row<rows;row++)for(let col=0;col<cols;col++,i+=9){
        const k=grid[i],tide=grid[i+3],angle=grid[i+4];
        const substrate=texture[k]+texture[k+1]*s+texture[k+2]*c+texture[k+3]*s2+texture[k+4]*c2;
        const warp=.63*sin(tide+t*2)+.82*cos(angle-t)+.5*sin(t+tide*.33);
        const crest=sin(grid[i+2]+warp+.2*offsetX+.14*offsetY);
        const fog=.5+.5*cos(tide-t*2+cos(angle));
        const tail=(grid[i+6]-waves[col])*13;
        const filament=small?0:.30/(1+tail*tail);
        const value=grid[i+1]*(small?1:.98-.81*smooth((grid[i+6]-.68)/.26))*(grid[i+5]*(.02+.53*substrate+(.13+.84*fog)/(1+12*crest*crest))
          +grid[i+8]*substrate+filament);
        let at=round(255*clamp(value))*stride,pos=(row*lattice+col)*pitch;
        for(let j=0;j<pitch;j++,pos+=lattice-pitch)
          for(let k=0;k<pitch;k++)pixels[pos++]=atlas[at++];
      }
      ctx.putImageData(frame,0,0);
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
      if(texture)ink(t,scroll);else ctx.clearRect(0,0,width,height);
      ctx.globalAlpha=gain*(.86+.13*sin(t*2));
      ctx.drawImage(sky,round(offsetX*ratio*8),round(offsetY*ratio*8));
      ctx.globalAlpha=1;
    }
    function size(){
      if(done)return;
      const w=canvas.clientWidth,h=canvas.clientHeight;
      if(!w||!h){width=height=0;return}
      ratio=min(max(devicePixelRatio||1,1),2,Math.sqrt(budget/(w*h)));
      const W=max(1,round(w*ratio)),H=max(1,round(h*ratio));
      if(width===W&&height===H&&(!texture||atlas))return;
      width=canvas.width=W;height=canvas.height=H;
      if(!join)seedStars();
      if(texture)prepare();
      draw();wake();
    }
    function animate(now){
      ticket=0;
      if(done||motion.matches||!visible||document.hidden||!canvas.isConnected||!width||!height)return;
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
      const start=performance.now();
      draw();
      if(!join&&width*height>360000&&budget>400000){
        heavy=max(0,heavy+(performance.now()-start>6?1:-1));
        if(heavy>=24){heavy=0;budget=max(400000,width*height*.7);size()}
      }
      wake();
    }
    function wake(){
      if(done||!animated||motion.matches||!visible||document.hidden||!width||!height)return;
      if(!ticket)ticket=requestAnimationFrame(animate);
    }
    function pause(){
      cancelAnimationFrame(ticket);ticket=0;last=null;
      if(motion.matches){offsetX=offsetY=goalX=goalY=0;draw()}
      wake();
    }
    function move(e){
      if(done||motion.matches||!animated||!visible||e.pointerType==='touch')return;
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
    function dispose(){
      if(done)return;
      done=true;registry.delete(canvas);
      observer.disconnect();viewport.disconnect();cancelAnimationFrame(ticket);
      document.removeEventListener('pointermove',move);
      document.removeEventListener('pointerleave',leave);
      document.removeEventListener('visibilitychange',pause);
      motion.removeEventListener('change',pause);
      width=height=0;atlas=frame=pixels=grid=sky=texture=null;
    }
    registry.set(canvas,dispose);
    if(!starsOnly&&!join)texture=density();
    size();
    return dispose;
  }
  window.KeWelcome013=Object.freeze({mount});

})();
