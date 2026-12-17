// One shared reader. Everything except deliberate visits to the cited originals
// is local, including search through the complete, unabridged notices.
;(() => {
  'use strict';
  function tag(type, cls, label) {
    const el=document.createElement(type);
    if(cls)el.className=cls;
    if(label!==undefined)el.textContent=label;
    if(type==='button')el.type='button';
    return el;
  }
  const title='Credits & licenses';
  const symbol='M12 6C9 4 6 4 2 5v14c4-1 7-1 10 1 3-2 6-2 10-1V5c-4-1-7-1-10 1Zm0 0v14M5 9h4m-4 4h3';
  function button(callback, compact=false){
    const b=tag('button','kn-notice-key');
    b.title=title;
    b.setAttribute('aria-label',title);
    b.setAttribute('aria-haspopup','dialog');
    const ns='http://www.w3.org/2000/svg';
    const svg=document.createElementNS(ns,'svg');
    svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');
    const icon=document.createElementNS(ns,'path');
    icon.setAttribute('d',symbol);svg.append(icon);b.append(svg);
    if(!compact)b.append(tag('span','row-label',title));
    b.onclick=()=>callback(b);
    return b;
  }

  // A single static drawing at the host pixel density. The long coordinate
  // follows the seam, turning the same split ridge sideways in the browser header.
  function texture(host, horizontal=false){
    if(host.querySelector(':scope > .kn-stratum'))return;
    const canvas=tag('canvas','kn-stratum');
    canvas.setAttribute('aria-hidden','true');
    host.classList.add('kn-edge');
    if(horizontal)host.classList.add('kn-across');
    host.append(canvas);
    function render(){
      const w=canvas.clientWidth,h=canvas.clientHeight;
      if(!w||!h)return;
      const long=horizontal?w:h,short=horizontal?h:w;
      const dpr=Math.min(3,devicePixelRatio||1);
      canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr);
      const ctx=canvas.getContext('2d');
      ctx.scale(dpr,dpr);
      const at=(u,v)=>horizontal?[v,h-u]:[u,v];
      let seed=1195;
      function random(){seed=Math.imul(seed,1664525)+1013904223>>>0;return seed/4294967296}
      for(let v=0;v<long;v+=8){
        const t=v/long;
        const ridge=short*(.47+.33*Math.sin(13*t-2)+.11*Math.sin(31*t+1));
        const pulse=.16+.84*(.5+.5*Math.cos(24*t+1))**1.3;
        const [x,y]=at(ridge,v);
        const glow=ctx.createRadialGradient(x,y,0,x,y,short*.77);
        glow.addColorStop(0,'rgba(255,255,255,'+(.025*pulse)+')');
        glow.addColorStop(1,'rgba(255,255,255,0)');
        ctx.fillStyle=glow;
        ctx.fillRect(x-short,y-short,2*short,2*short);
        const protectedZone=horizontal||v<224||v>long-60;
        for(let u=1;u<short;u+=6){
          const nearness=Math.exp(-Math.pow((u-ridge)/(short*.26),2));
          const weight=.1+.9*pulse*nearness;
          if(random()>.16+weight*.73)continue;
          const [a,b]=at(u,v);
          ctx.fillStyle='rgba(255,255,255,'+((protectedZone?.42:1)*(.09+.29*weight))+')';
          ctx.font=(random()>.67?'9':'7')+'px monospace';
          ctx.fillText(random()>.5?'1':'0',Math.floor(a),Math.floor(b));
        }
      }
    }
    const size=new ResizeObserver(render);
    size.observe(canvas);render();
  }

  const ofl='SIL Open Font License 1.1';
  const sources=[
    ['Earth and night sky','Solar System Scope · CC BY 4.0',
     'Earth, clouds and stars rendered from resampled textures in monochrome. The programming walkthrough is an original Kattnip recording.',
     'https://www.solarsystemscope.com/textures/'],
    ['Research fixtures','Kattis Engine contributors · 0BSD','Tests and exercises in the core collection.'],
    ['Workshop Grants','Kattis Engine pilot contributors · 0BSD','Problem statement and independent checks.'],
    ['DM Mono','DM Mono Project · '+ofl,'','https://github.com/googlefonts/dm-mono'],
    ['IBM Plex Mono','IBM · '+ofl,'','https://github.com/IBM/plex'],
    ['Instrument Sans','Instrument Sans Project · '+ofl,'','https://github.com/Instrument/instrument-sans'],
    ['Instrument Serif','Instrument Serif Project · '+ofl,'','https://github.com/Instrument/instrument-serif'],
    ['Inter Medium','Inter Project · '+ofl,'','https://github.com/rsms/inter'],
    ['Inter','Inter Project · '+ofl,'','https://github.com/rsms/inter'],
    ['Rubik','Rubik Project · '+ofl,'','https://github.com/googlefonts/rubik']
  ];
  const length=sources.length;
  let active;
  function close(restore=false){
    if(!active)return;
    const {dialog,opener,reset}=active;
    active=null;
    reset?.();
    dialog.close();dialog.remove();
    if(restore&&opener?.isConnected)opener.focus({preventScroll:true});
  }
  function open(opener,dismiss){
    if(active)return;
    globalThis.closeAbout?.();
    const dialog=tag('dialog');dialog.id='kn-notices';
    dialog.setAttribute('aria-labelledby','kn-notice-title');
    const context=active={opener,dialog};
    const back=tag('button','kn-back','Back');
    const heading=tag('h2','',title);heading.id='kn-notice-title';
    const input=tag('input');input.type='search';input.placeholder='Find in notices';
    input.setAttribute('aria-label','Find in notices');input.spellcheck=false;input.autocomplete='off';
    const count=tag('span','kn-count');count.setAttribute('role','status');
    const toolbar=tag('div','kn-toolbar'),body=tag('div','kn-scroll');
    body.tabIndex=0;
    body.setAttribute('aria-label','Attribution and license text');
    toolbar.append(back,heading,input,count);dialog.append(toolbar,body);
    const rows=[];
    function link(parent,label,url){
      const a=tag('a','',label);a.href=url;a.target='_blank';a.rel='noreferrer noopener';
      parent.append(a);
    }
    for(const [i,[label,owner,intro,url]] of sources.entries()){
      const section=tag('section');
      section.append(tag('h3','',label),tag('p','kn-owner',owner));
      if(intro)section.append(tag('p','',intro));
      const anchors=tag('div','kn-links');
      if(url)link(anchors,'Source',url);
      if(!i)link(anchors,'CC BY 4.0','https://creativecommons.org/licenses/by/4.0/');
      if(i===1)link(anchors,'0BSD','https://spdx.org/licenses/0BSD.html');
      if(i===3)link(anchors,'Font license','https://openfontlicense.org/');
      if(anchors.childElementCount)section.append(anchors);
      const details=tag('details');
      const original=globalThis.KnCredits[i];
      const full=tag('div','kn-full',original);
      details.append(tag('summary','',i?'Full license':'Full attribution'),full);
      section.append(details);body.append(section);
      rows.push({section,original,details,full,search:section.textContent.toLowerCase()});
    }
    function find(){
      const query=input.value.trim().toLowerCase();
      let visible=0;
      for(const {section,original,details,full,search} of rows){
        section.hidden=!!query&&!search.includes(query);
        if(!section.hidden)visible++;
        full.textContent=original;
        if(!query){details.open=false;continue}
        const index=original.toLowerCase().indexOf(query);
        details.open=index>=0;
        if(index>=0){
          full.replaceChildren(original.slice(0,index),
            tag('mark','',original.slice(index,index+query.length)),
            original.slice(index+query.length));
        }
      }
      body.scrollTop=0;
      count.textContent=query?(visible?visible+' of '+length:'No matches'):'';
      const mark=body.querySelector('mark');
      if(mark)mark.scrollIntoView({block:'nearest'});
    }
    // The host rail has its own history owner. The extension details reader
    // holds just one entry and never navigates an unrelated browser tab.
    if(!dismiss){
      dismiss=()=>close(true);
      try{
        history.pushState({knNotice:true},'',location.href);
        const pop=()=>close(true);
        addEventListener('popstate',pop,{once:true});
        context.reset=()=>{
          removeEventListener('popstate',pop);
          if(history.state?.knNotice)history.back();
        };
      }catch{ /* Some embedded hosts have no history stack. */ }
    }
    input.addEventListener('input',find);
    back.onclick=dismiss;
    dialog.addEventListener('cancel',event=>{event.preventDefault();dismiss()});
    dialog.addEventListener('click',e=>{
      if(e.target!==dialog)return;
      const r=dialog.getBoundingClientRect();
      if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)dismiss();
    });
    dialog.addEventListener('keydown',e=>{
      if(e.key==='Escape'){e.preventDefault();e.stopPropagation();dismiss()}
      if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='f'){
        e.preventDefault();input.focus();input.select();
      }
    });
    document.body.append(dialog);dialog.showModal();back.focus({preventScroll:true});
  }
  globalThis.KnNotices=Object.freeze({open,close,button,texture});
})();
