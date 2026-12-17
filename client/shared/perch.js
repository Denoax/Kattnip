// A fixed-height track above the editor keeps the text and actions unobstructed.
// Only the local caret geometry and explicit request lifetime drive attention.
;(() => {
  let audio;
  function sound(){
    if(!window.AudioContext || document.hidden)return;
    try {
      audio??=new AudioContext({latencyHint:"interactive"});
      audio.resume().catch(()=>{});
      const t=audio.currentTime,voice=audio.createOscillator(),gain=audio.createGain();
      voice.frequency.setValueAtTime(270,t);
      voice.frequency.exponentialRampToValueAtTime(460,t+.032);
      voice.frequency.exponentialRampToValueAtTime(150,t+.12);
      gain.gain.setValueAtTime(.0001,t);
      gain.gain.exponentialRampToValueAtTime(.038,t+.018);
      gain.gain.exponentialRampToValueAtTime(.0001,t+.14);
      voice.connect(gain).connect(audio.destination);voice.start(t);voice.stop(t+.15);
    }catch{}
  }
  window.KePerch=function(editor,compact){
    function el(parent,kind,cls,label){
      const node=document.createElement(kind);node.className=cls;
      if(kind==="button")node.type="button";
      if(label){node.setAttribute("aria-label",label);node.title=label}
      parent?.append(node);return node;
    }
    const root=el(null,"div","reading-perch"),track=el(root,"div","drop-track");
    const button=el(track,"button","drop-face","Tap companion. Arrow keys park it. Home resumes following.");
    const canvas=el(button,"canvas","drop-glass");
    canvas.setAttribute("aria-hidden","true");
    const line=el(root,"span","drop-line"),audioKey=el(root,"button","drop-option","Companion sound");
    const show=el(root,"button","drop-option","Show companion");
    audioKey.innerHTML='<svg viewBox="0 0 24 24"><path d="M3 9h4l5-5v16l-5-5H3Z"/><path class="wave" d="M16 8q4 4 0 8m3-11q7 7 0 14"/><path class="silent" d="m16 9 6 6m0-6-6 6"/></svg>';
    show.innerHTML='<svg viewBox="0 0 24 24"><path d="M2 12Q12 -2 22 12Q12 26 2 12Z"/><circle cx="12" cy="12" r="3"/><path class="silent" d="M3 3l18 18"/></svg>';
    const pet=window.KePet.mount(canvas,{trackPointer:false});
    const reduce=matchMedia("(prefers-reduced-motion: reduce)");
    const stop=new AbortController(),opts={signal:stop.signal};
    let position=.07,parked=false,drag,waiting,move,settle,blocked=false,reading=false,showing=true,muted=true,abortReading;
    root.classList.toggle("compact",compact);
    function controls(){
      track.hidden=line.hidden=audioKey.hidden=!showing;
      show.setAttribute("aria-pressed",String(showing));
      audioKey.setAttribute("aria-pressed",String(!muted));
      show.title=showing?"Hide companion":"Show companion";
      audioKey.title=muted?"Turn on companion sound":"Mute companion";
      root.classList.toggle("hidden-drop",!showing);
    }
    function clear(){clearTimeout(waiting);clearTimeout(move);clearTimeout(settle)}
    function place(fraction,instant=false){
      const width=Math.max(0,track.clientWidth-button.offsetWidth);
      if(!width||!showing)return;
      const x=button.getBoundingClientRect().left-track.getBoundingClientRect().left;
      position=Math.max(0,Math.min(1,fraction));
      const goal=position*width;
      button.style.transitionDuration=instant||reduce.matches?"0s":".44s";
      button.style.transform="translateX("+goal.toFixed(2)+"px)";
      if(!instant&&!reduce.matches)pet.drift(goal-x,0,440);
      pet.face(position>.5?-1:1);
    }
    function look(){
      if(!showing||!root.isConnected||blocked||drag||document.hidden)return;
      const cursor=editor.selectionDirection==="backward"?editor.selectionStart:editor.selectionEnd;
      const prefix=editor.value.slice(0,cursor),n=prefix.split("\n").length,total=editor.value.split("\n").length;
      const c=getComputedStyle(editor),size=parseFloat(c.lineHeight)||20,rect=editor.getBoundingClientRect();
      const x=rect.left+Math.max(0,Math.min(rect.width,parseFloat(c.paddingLeft)+(cursor-prefix.lastIndexOf("\n")-1)*parseFloat(c.fontSize)*.602-editor.scrollLeft));
      const y=rect.top+Math.min(rect.height,Math.max(0,parseFloat(c.paddingTop)+(n-.5)*size-editor.scrollTop));
      pet.lookAt(x,y);pet.setState(reading?"thinking":"inspect");
      line.textContent="Ln "+n;
      clearTimeout(move);clearTimeout(settle);
      if(!parked&&!reduce.matches&&track.clientWidth>=button.clientWidth*2){
        move=setTimeout(()=>{
          place(.04+.92*(n-1)/Math.max(1,total-1));
          settle=setTimeout(()=>{pet.lookAt(x,y);if(!reading)pet.setState("idle")},480);
        },145);
      }else if(!reading)settle=setTimeout(()=>pet.setState("idle"),510);
    }
    function freeze(){
      if(!drag&&showing){
        const room=track.clientWidth-button.offsetWidth;
        if(room>0)place((button.getBoundingClientRect().left-track.getBoundingClientRect().left)/room,true);
      }
    }
    function pause(){
      clear();abortReading?.();blocked=true;freeze();
      pet.setState("typing");
      waiting=setTimeout(()=>{blocked=false;look()},315);
    }
    function hide(value){
      clear();showing=!value;blocked=false;controls();
      if(showing){place(position,true);look()}
    }
    show.onclick=()=>{hide(showing);root.dispatchEvent(new Event("companionchange"))};
    audioKey.onclick=()=>{muted=!muted;controls();if(!muted)sound()};
    button.onpointerdown=e=>{
      if(!e.isPrimary||e.button!==0)return;
      clear();blocked=false;freeze();drag={id:e.pointerId,x:e.clientX,y:e.clientY,initial:position};button.setPointerCapture(e.pointerId);pet.press();
    };
    button.onpointermove=e=>{
      if(drag?.id!==e.pointerId||Math.hypot(e.clientX-drag.x,e.clientY-drag.y)<5&&!drag.moved)return;
      parked=drag.moved=true;
      place(drag.initial+(e.clientX-drag.x)/Math.max(1,track.clientWidth-button.offsetWidth),true);
    };
    button.onpointercancel=button.onlostpointercapture=button.onpointerup=e=>{
      if(drag?.id!==e.pointerId)return;
      if(!drag.moved&&!muted&&e.type==="pointerup"&&Math.hypot(e.clientX-drag.x,e.clientY-drag.y)<5)sound();
      drag=null;pet.release();
    };
    button.onclick=e=>{if(!e.detail){pet.squish();if(!muted)sound()}};
    button.onkeydown=e=>{
      if(!["ArrowLeft","ArrowRight","Home"].includes(e.key))return;
      e.preventDefault();clear();blocked=false;parked=e.key!=="Home";
      if(parked)place(position+(e.key==="ArrowLeft"?-.16:.16));else{blocked=false;look()}
    };
    editor.addEventListener("input",pause,opts);
    for(const evt of ["focus","selectionchange","select","click","scroll"])
      editor.addEventListener(evt,()=>{if(!blocked)look()},opts);
    const interrupt=()=>{if(drag){drag=null;pet.release()}};
    window.addEventListener('blur',interrupt,opts);
    const resize=new ResizeObserver(()=>{interrupt();place(position,true)});resize.observe(track);
    const removal=new MutationObserver(()=>{
      if(root.isConnected)return;
      clear();abortReading?.();stop.abort();resize.disconnect();removal.disconnect();pet.destroy();
    });
    removal.observe(document.body,{childList:true,subtree:true});
    reduce.addEventListener("change",()=>{clear();blocked=false;place(parked?position:.07,true);look()},opts);
    controls();
    let selection;
    function mark(){
      const pre=editor.closest(".buffer")?.querySelector(".ink-source");
      if(!pre||!CSS.highlights||!window.Highlight||editor.selectionStart===editor.selectionEnd)return;
      const walk=document.createTreeWalker(pre,NodeFilter.SHOW_TEXT);
      const range=new Range();
      let offset=0,begun=false;
      for(let node=walk.nextNode();node;node=walk.nextNode()){
        const next=offset+node.length;
        if(!begun&&editor.selectionStart<next){range.setStart(node,editor.selectionStart-offset);begun=true}
        if(begun&&editor.selectionEnd<=next){
          range.setEnd(node,editor.selectionEnd-offset);selection=new Highlight(range);
          CSS.highlights.set("kattnip-reading",selection);return;
        }
        offset=next;
      }
    }
    return {root,hide,get visible(){return showing},
      read(cancel){
        abortReading=cancel;reading=true;clear();blocked=false;look();
        root.dataset.reading="true";editor.classList.add("reading-selection");mark();
      },
      done(){
        clear();blocked=false;freeze();pet.lookAt(null);delete root.dataset.reading;reading=false;abortReading=null;pet.setState("idle");
        if(selection&&CSS.highlights.get("kattnip-reading")===selection)CSS.highlights.delete("kattnip-reading");
        selection=null;
        editor.classList.remove("reading-selection");
      }};
  };
})();
