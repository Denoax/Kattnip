// A spring damps the height after a completed run. The waterline combines
// travelling waves with different periods. A null target has no liquid at all.
window.KeLiquid = function(canvas) {
  const ctx=canvas.getContext('2d');
  const still=matchMedia('(prefers-reduced-motion: reduce)');
  let w=0,h=0,last=0,target=null,current=0,rate=0,anim=0,visible=true,phase=0;
  function size(){
    const ratio=Math.min(2,window.devicePixelRatio || 1);
    w=canvas.clientWidth; h=canvas.clientHeight;
    canvas.width=Math.round(w*ratio);canvas.height=Math.round(h*ratio);
    ctx.setTransform(ratio,0,0,ratio,0,0);draw();start();
  }
  function draw(){
    if(!w||!h)return;
    ctx.clearRect(0,0,w,h);
    ctx.save();
    const t=phase, y=(1-current)*h;
    const amp=target===null?0:Math.min(4,Math.max(0,Math.min(y,h-y)*.6));
    const surface=(x,z=0)=>y+amp*(.55*Math.sin(5*x/w + t*1.7 + z)+.34*Math.sin(7*x/w - t*2.9 + z)+.15*Math.sin(12*x/w + t*3.4));
    function wave(z) {
      ctx.beginPath();ctx.moveTo(-1,surface(0,z));
      for(let x=0;x<=w+1;x+=.5)ctx.lineTo(x,surface(x,z));
    }
    if(current>0&&target!==null){
      wave(1.85);ctx.lineTo(w,h);ctx.lineTo(0,h);ctx.closePath();ctx.fillStyle='#f4550d';ctx.fill();
      wave(0);ctx.lineTo(w,h);ctx.lineTo(0,h);ctx.closePath();ctx.save();ctx.clip();
      const body=ctx.createLinearGradient(0,y,0,h+1);
      body.addColorStop(0,'#ff9950');body.addColorStop(.14,'#ff6c1d');body.addColorStop(.7,'#fe5714');body.addColorStop(1,'#f3480c');
      ctx.fillStyle=body;ctx.fillRect(0,0,w,h);
      const lens=ctx.createLinearGradient(0,0,w,0);
      for(const [at,alpha] of [[0,.25],[.1,.06],[.4,0],[.85,.04],[1,.2]])lens.addColorStop(at,'rgba(255,227,191,'+alpha+')');
      ctx.fillStyle=lens;ctx.fillRect(0,0,w,h);
      for(let i=1;i<19;i++){
        const a=(i*.61803+t*(.037+.004*(i%7)))%1;
        const x=w*(.2+.6*((i*13%19)/19)) + Math.sin(t*1.8+i*3+a*10)*1.6;
        ctx.fillStyle='rgba(255,244,219,'+(.52*Math.sin(a*Math.PI))+')';
        ctx.beginPath();ctx.arc(x,h-a*(h-y),.48+(i%5)*.18,0,2*Math.PI);ctx.fill();
      }
      ctx.restore();wave(0);ctx.strokeStyle='#ffe0c2';ctx.lineWidth=1.3;ctx.stroke();
    }
    for(let j=1;j<10;j++){
      const Y=Math.floor(h*j/10)+.5;
      ctx.strokeStyle=Y>y?'#651b0759':'#ffffff4d';ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(w,Y);ctx.lineTo(w-(j===5?w*.52:4),Y);ctx.stroke();
    }
    ctx.restore();
  }
  function frame(ts){
    anim=0;
    // Chromium can expose the new media query result one animation frame
    // before delivering the change event. Never leave a partial score frozen.
    if(still.matches){current=target||0;rate=0;draw();return;}
    if(!visible||document.hidden||target===null)return;
    const sec=Math.min(.05,(ts-last)/1000);
    if(sec>=1/48){
      rate+=((target-current)*105-rate*18)*sec;
      current=Math.max(0,Math.min(1,current+rate*sec));
      if(Math.abs(current-target)<.00025&&Math.abs(rate)<.001)current=target;
      phase+=sec;last=ts;draw();
    }
    if(current!==target || current>0)anim=requestAnimationFrame(frame);
  }
  function start(){
    if(still.matches){current=target||0;rate=0;draw();return;}
    if(!anim&&visible&&target!==null&&!document.hidden)anim=requestAnimationFrame(frame);
  }
  new ResizeObserver(size).observe(canvas);
  new IntersectionObserver(([e])=>{visible=e.isIntersecting;start()}).observe(canvas);
  document.addEventListener('visibilitychange',start);still.addEventListener('change',start);
  return value=>{
    target=Number.isFinite(value)?Math.max(0,Math.min(1,value)):null;
    if(target===null){rate=current=0;draw()}
    start();
  };
};
