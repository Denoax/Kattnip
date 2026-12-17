'use strict';
(() => {
  const host=acquireVsCodeApi();
  const lesson=document.getElementById('lesson');
  const exit=document.getElementById('exit');
  const node=(tag,text,style)=>{
    const element=document.createElement(tag);
    if(text!==undefined)element.textContent=text;
    if(style)element.className=style;
    return element;
  };
  let stamp=0;
  function send(action,answer){
    host.postMessage({stamp,action,answer});
  }
  function button(label,action,style){
    const b=node('button',label,style);
    b.type='button';
    b.addEventListener('click',action);
    return b;
  }
  exit.addEventListener('click',()=>send('exit'));
  document.addEventListener('keydown',event=>{
    if(event.repeat&&['Enter',' '].includes(event.key)){
      event.preventDefault();
      return;
    }
    if(event.key==='Escape'&&!event.isComposing){
      event.preventDefault();send('exit');
    }
  });
  const answers=new Map();
  window.addEventListener('message',event=>{
    const frame=event.data;
    if(!frame?.screen||!Number.isSafeInteger(frame.stamp)||frame.stamp<=stamp)return;
    stamp=frame.stamp;
    const s=frame.screen;
    const stage=node('span',s.stage,'stage');
    const prompt=node('h1',s.sentence);
    prompt.id='prompt';
    const trace=node('div',undefined,'trace');
    // Choose the same token width for every row in this trace. A larger value
    // can reduce the column count without shifting only one line.
    const longest=Math.max(1,...s.rows.flatMap(row=>row.values.map(value=>Array.from(String(value)).length)));
    trace.style.setProperty('--trace-cell',Math.max(4,longest+2)+'ch');
    for(const item of s.rows){
      const row=node('section');
      const name=node('span',item.label);
      const values=node('div',undefined,'values');
      item.values.forEach((value,i)=>{
        const token=node('code',value);
        if(i===item.index){
          token.setAttribute('aria-current','step');
          token.setAttribute('aria-label','Current '+value);
        }
        values.append(token);
      });
      row.append(name,values);
      trace.append(row);
    }
    const actions=node('div',undefined,'actions');
    const back=button('Back',()=>send('back'),'back');
    if(s.canBack)actions.append(back);
    const controls=node('div',undefined,'controls');
    let focus;
    if(s.answer==='choice'){
      controls.setAttribute('role','group');
      controls.setAttribute('aria-labelledby','prompt');
      for(const text of s.choices)controls.append(button(text,()=>send('answer',text),'choice'));
      focus=controls.firstElementChild;
    }else if(s.answer==='number'){
      const input=node('input');
      input.type='text';input.inputMode='numeric';input.maxLength=24;
      const label=node('label',s.label||'Answer');
      input.id='response';label.htmlFor=input.id;
      input.setAttribute('aria-describedby','prompt format');
      const format=node('span','','fine');format.id='format';format.setAttribute('role','status');
      input.placeholder=s.label||'Answer';
      const check=button('Check',()=>{
        if(!check.disabled)send('answer',input.value);
      },'primary');
      check.disabled=true;
      const key=JSON.stringify([s.stage,s.sentence,s.rows]);
      input.value=answers.get(key)||'';
      check.disabled=!/^\d+$/.test(input.value);
      input.addEventListener('input',()=>{
        answers.set(key,input.value);
        check.disabled=!/^\d+$/.test(input.value);
        const invalid=check.disabled&&input.value.length>0;
        input.setAttribute('aria-invalid',String(invalid));
        format.textContent=invalid?'Enter digits only.':'';
      });
      input.addEventListener('keydown',event=>{
        if(event.key==='Enter'&&!event.repeat&&!event.isComposing){event.preventDefault();check.click();}
      });
      controls.append(label,input,check,format);
      focus=input;
    }else{
      focus=button(s.done?'Return to code':'Next',()=>send(s.done?'exit':'next'),'primary');
      controls.append(focus);
    }
    actions.append(controls);
    lesson.replaceChildren(stage,prompt);
    if(trace.childElementCount)lesson.append(trace);
    lesson.append(actions);
    exit.hidden=!!s.done;
    window.scrollTo(0,0);
    focus.focus({preventScroll:true});
    if(focus.getBoundingClientRect().bottom>window.innerHeight)focus.scrollIntoView({block:'nearest'});
  });
  send('ready');
})();
