// Kattnip 011 · one bounded orange constellation, tied to a native range.
// The host alone decides which choices exist. A selection never initiates AI.
;(()=>{
  'use strict';
  const cap=s=>s.charAt(0).toUpperCase()+s.slice(1);
  function elem(tag,name,text){
    const n=document.createElement(tag);n.className=name;
    if(text)n.textContent=text;
    return n;
  }
  function orbit(canvas,range){
    const ctx=canvas.getContext('2d');
    const still=matchMedia('(prefers-reduced-motion: reduce)');
    let width=0,visible=false,run=0,last=0,from=0,prior=0,speed=0,goal=0,steps=1,time=0;
    const p=Math.PI;
    const nodes=Array.from({length:66},(_,i)=>{
      const y=(2*i+1)/66-1,r=Math.sqrt(1-y*y);
      return [r*Math.cos(2.399963*i),y,r*Math.sin(2.399963*i)];
    });
    const paths=nodes.map(([x,y,z],i)=>nodes.map(([u,v,w],j)=>i>j&&(x-u)**2+(y-v)**2+(z-w)**2 < .274?j:-1).filter(j=>j>=0));
    const dots=Array.from({length:72},(_,i)=>[(i*37%73)/73,(i*7.731)%6.28,.4+(i%7)/12]);
    const place=f=>width>46?22+(width-44)*f:width*.5;
    function frame(ms){
      run=0;
      if(!visible||document.hidden||!width||!canvas.isConnected)return;
      if(!still.matches&&last&&ms-last<25&&Math.abs(from-goal)<.002){run=requestAnimationFrame(frame);return}
      const dt=Math.max(0,Math.min(50,ms-last));last=ms;time+=dt*.001;
      if(still.matches){from=prior=goal;speed=0}
      else {
        // Exponential following avoids overshoot on fast reversals.
        prior=from;from+=(goal-from)*(1-Math.exp(-dt/53));
        speed+=(Math.max(-1,Math.min(1,(from-prior)*8))-speed)*(1-Math.exp(-dt/57));
      }
      const x=place(from),y=24.5,angle=time*.77+from*4.5,cos=Math.cos(angle),sin=Math.sin(angle);
      ctx.clearRect(0,0,width,49);
      for(let i=0;i<steps;i++){
        ctx.fillStyle=i/(steps-1)<=from?'#ffa76b':'#666';
        ctx.beginPath();ctx.arc(place(i/Math.max(1,steps-1)),y,1.5,0,2*p);ctx.fill();
      }
      const tail=Math.min(64,Math.abs(speed)*72+12);
      for(const [q,a,r] of dots){
        const u=(q+time*.32)%1;
        const ax=x-Math.sign(speed||1)*u*tail,ay=y+Math.sin(a+time*1.4)*u*11;
        ctx.fillStyle='rgba(255,161,94,'+((1-u)*(.29+.65*Math.abs(speed)))+')';
        ctx.fillRect(ax,ay,r*2,r*2);
      }
      const radius=Math.min(16.5,width*.42);
      ctx.save();ctx.translate(x,y);ctx.scale(1+Math.abs(speed)*.16,1-Math.abs(speed)*.14);
      const glow=ctx.createRadialGradient(0,0,0,0,0,23);
      glow.addColorStop(0,'#ff7317c2');glow.addColorStop(.65,'#ff4a002d');glow.addColorStop(1,'#ff660000');
      ctx.fillStyle=glow;ctx.fillRect(-23,-23,46,46);
      const globe=nodes.map(([a,b,c])=>{
        const xx=a*cos-c*sin, z=a*sin+c*cos,yy=b*.82-z*.572;
        return [xx*radius,yy*radius,b*.572+z*.82];
      });
      ctx.lineWidth=.65;
      for(let i=0;i<globe.length;i++){
        const [ax,ay,z]=globe[i];
        ctx.strokeStyle='rgba(255,155,84,'+(.34+.26*z)+')';ctx.beginPath();
        for(const j of paths[i]){ctx.moveTo(ax,ay);ctx.lineTo(globe[j][0],globe[j][1])}
        ctx.stroke();
        ctx.fillStyle=z>0?'#ffebd2':'#ff681d';
        ctx.beginPath();ctx.arc(ax,ay,.78+.44*z,0,p*2);ctx.fill();
      }
      ctx.restore();if(!still.matches)run=requestAnimationFrame(frame);
    }
    function restart(){
      cancelAnimationFrame(run);last=0;
      if(visible&&!document.hidden)run=requestAnimationFrame(frame);
    }
    function size(){
      width=canvas.clientWidth;const dpr=Math.min(devicePixelRatio||1,2);
      canvas.width=Math.round(width*dpr);canvas.height=Math.round(49*dpr);ctx.setTransform(dpr,0,0,dpr,0,0);
      restart();
    }
    const watch=new IntersectionObserver(([e])=>{visible=e.isIntersecting;restart()});
    const layout=new ResizeObserver(size);
    watch.observe(canvas);layout.observe(canvas);
    still.addEventListener('change',restart);document.addEventListener('visibilitychange',restart);
    return {
      sync(n){steps=n;goal=n>1?Number(range.value)/(n-1):.5;if(still.matches||!run)restart()},
      dispose(){watch.disconnect();layout.disconnect();still.removeEventListener('change',restart);
        document.removeEventListener('visibilitychange',restart);cancelAnimationFrame(run)}
    };
  }

  globalThis.KeModels=(parent,onChange)=>{
    const root=elem('div','kn-models'),box=elem('div','km-chassis'),head=elem('div','km-title'),
      label=elem('span','', 'Effort'),value=elem('strong',''),name=elem('small',''),
      well=elem('div','km-well'),rail=elem('div','km-rail'),range=elem('input',''),canvas=elem('canvas',''),
      ticks=elem('div','km-ticks'),bottom=elem('div','km-base'),menu=elem('select',''),help=elem('span','km-help');
    root.hidden=true;root.setAttribute('role','group');root.setAttribute('aria-label','AI model and effort');
    range.type='range';range.min='0';range.step='1';range.setAttribute('aria-label','Reasoning effort');
    menu.setAttribute('aria-label','Explanation model');
    canvas.setAttribute('aria-hidden','true');
    label.append(value);head.append(label,name);rail.append(canvas,range);
    ticks.append(elem('span','','Faster'),elem('span','','Deeper'));
    bottom.append(menu);well.append(rail,ticks,bottom);box.append(head,well,help);root.append(box);parent.append(root);
    const sphere=orbit(canvas,range);
    let route=null,models=[],signature;
    function paint(send=false){
      const row=models[menu.selectedIndex],levels=row?.efforts||[];
      const strength=levels[Number(range.value)]||'';
      value.textContent=row?(strength?cap(strength):'Default'):'Off';
      range.setAttribute('aria-valuetext',value.textContent);
      range.title=levels.length>1?'Adjust how much reasoning the model uses. Higher effort can cost more.'
        :row?'The hub fixes effort for this model.':'No model selected.';
      sphere.sync(levels.length);
      if(row)route={model:row.model,effort:strength};
      if(send&&row)onChange({...route});
    }
    function choose(level,send=false){
      const levels=models[menu.selectedIndex]?.efforts||[];
      rail.hidden=label.hidden=range.disabled=levels.length<2;range.max=String(Math.max(0,levels.length-1));
      range.value=String(Math.max(0,levels.indexOf(level)));ticks.hidden=range.disabled;
      paint(send);
    }
    menu.onchange=()=>choose('',true);range.oninput=()=>paint(true);
    const update=(info,choice)=>{
      const next=JSON.stringify([info,choice]);
      if(signature===next)return;
      signature=next;
      root.hidden=info===undefined;
      if(root.hidden){route=null;return}
      const description=KattnipRoute(info);
      models=info?.enabled&&description.active?(info.models||[{model:info.model,efforts:[]}]):[];
      root.hidden=models.length<2&&!models[0]?.efforts?.length||models.length<2&&models[0]?.efforts?.length<2;
      bottom.hidden=models.length<2;
      menu.replaceChildren();menu.disabled=!models.length;
      name.hidden=true;
      help.hidden=true;
      route=null;
      for(const m of models)menu.append(new Option(m.model,m.model));
      if(choice&&models.some(m=>m.model===choice.model))menu.value=choice.model;
      choose(choice?.effort);
    };
    return {update,value:()=>route&&{...route},dispose:()=>{sphere.dispose();root.remove()}};
  };
})();
