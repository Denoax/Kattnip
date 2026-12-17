// The website and Code both render these constrained, local examples.
// The host owns persistence. This view never opens or runs a source file.
;(()=>{
  'use strict';
  const expected='Hello World!\n',draft='Hello World\n';
  const node=(tag,cls='',text)=>{
    const el=document.createElement(tag);
    if(cls)el.className=cls;
    if(text!==undefined)el.textContent=text;
    return el;
  };
  const p=text=>node('p','',text);
  const button=(label,click,cls='kl-action')=>{
    const b=node('button',cls,label);
    b.type='button';b.onclick=click;
    return b;
  };
  function file(output){
    const panel=node('section','kl-buffer'),source=node('pre');
    panel.append(node('div','kl-tab','hello.cpp'),source);
    const line=node('mark');
    line.append('  std::cout << ',node('span','kl-literal',JSON.stringify(output)+';'));
    source.append('#include <iostream>\n\nint main() {\n',line,'\n}');
    return panel;
  }
  function comparison(output){
    const box=node('div','kl-diff'),result=node('pre');
    const end=output.indexOf('\n');
    box.append(node('h3','',output===expected?'Local check passed':'Local check failed'),result);
    result.append('Expected\n',node('strong','',expected),'Your output\n',output);
    if(output!==expected){
      result.append(node('mark','',' '.repeat(end)+'^'));
      box.append(p('Your line ends a character early.'));
    }
    return box;
  }
  const normalize=state=>({
    step:Number.isInteger(state?.step)&&state.step>=0&&state.step<=5?state.step:0,
    terminal:['completed','skipped'].includes(state?.terminal)?state.terminal:null
  });
  function mount(container,{state,save,pause,setup}){
    let current=normalize(state),disposed=false,saving=false,pet;
    const root=node('section','kn-lesson');
    root.setAttribute('aria-label','Hello World walkthrough');
    container.append(root);
    function reset(){
      pet?.destroy();pet=null;root.replaceChildren();
    }
    function dispose(){
      if(disposed)return;
      disposed=true;reset();root.remove();
    }
    function update(state){
      if(disposed||current.terminal)return;
      const next=normalize(state);
      if(!next.terminal&&next.step<=current.step)return;
      current=next;
      if(current.terminal)dispose();
      else render(true);
    }
    async function commit(next,onward){
      if(disposed||saving||current.terminal)return;
      saving=true;
      const controls=Array.from(root.querySelectorAll('button:enabled'));
      for(const b of controls)b.disabled=true;
      try{
        const saved=await save({...next});
        // A Code postMessage has no return value. Wait for its authoritative
        // snapshot before progressing or tearing down a terminal screen.
        if(saved===undefined)return;
        if(saved===false)throw Error();
        update(saved&&typeof saved==='object'&&'step' in saved?saved:next);
        if(saved?.terminal==='completed')onward?.();
      }catch{
        if(!disposed){
          const msg=root.querySelector('[role=alert]')||node('p','kl-feedback');
          msg.setAttribute('role','alert');
          msg.textContent='Could not save this step. Try again when storage is available.';
          root.append(msg);
        }
      }finally{
        for(const b of controls)b.disabled=false;
        saving=false;
      }
    }
    function render(focus){
      reset();
      const {step}=current;
      const go=()=>commit({step:step+1,terminal:null});
      const tools=node('div','kl-head');
      tools.append(node('span','','Walkthrough · '+(step+1)+'/6'));
      const skip=button('Skip',()=>{
        if(saving||disposed)return;
        reset();
        const scope=pause?'this Code profile':'this browser on this site';
        const heading=node('h2','','End the walkthrough?');
        heading.tabIndex=-1;
        root.append(heading,p('Skipping ends this walkthrough for '+scope+'. To keep your place, '+(pause?'pause for setup instead.':'close it instead.')),
          button('Keep learning',()=>render(true),'kl-action kl-primary'),
          button('Skip walkthrough',()=>commit({step,terminal:'skipped'}),'kl-link'));
        heading.focus();
      },'kl-link');
      if(step<5)tools.append(skip);
      const title=node('h2','',[
        'Start with Hello World','Which line matches?','Read the output line',
        'Find the difference','Check your edit','You matched it!'
      ][step]);
      title.tabIndex=-1;
      root.append(tools);
      root.append(title);
      const feedback=node('output','kl-feedback');
      const action=(label,run=go)=>button(label,run,'kl-action kl-primary');
      if(step===0){
        root.append(p('Kattnip helps you read a problem, test your own C++ and ask for a hint.'),
          p('Try a scripted check and hint. You won’t need an account or a saved file.'),action('Hello World'));
      }else if(step===1){
        const goal=p('Print exactly Hello World! There is no input.');
        const spoken=node('span','kl-spoken',' Capital H, capital W, exclamation mark.');
        goal.append(spoken);
        root.append(goal,
          button('Hello world!',()=>{feedback.textContent='Look at the first letter of World. Case matters.';},'kl-action kl-code'),
          button('Hello World!',go,'kl-action kl-code'),
          button('Hello World',()=>{feedback.textContent='Check the punctuation at the end of the line.';},'kl-action kl-code'),feedback);
        const options=root.querySelectorAll('.kl-code');
        ['capital H, lowercase w, exclamation mark','capital H, capital W, exclamation mark',
          'capital H, capital W, no punctuation'].forEach((description,i)=>{
            options[i].setAttribute('aria-label',options[i].textContent+' · '+description);
          });
      }else if(step===2){
        root.append(p('The highlighted line prints your answer.'),file(draft),
          p('A regular draft lives in your chosen folder. This walkthrough keeps its example separate.'),action('Run checks'));
      }else if(step===3){
        root.append(comparison(draft));
        const ask=button('',()=>{
          pet?.squish();
          feedback.textContent='Compare the last character on each line. What goes just before the newline?';
        },'kl-ask');
        ask.setAttribute('aria-label','Ask Kattnip');
        const canvas=node('canvas');canvas.setAttribute('aria-hidden','true');
        ask.append(canvas,node('span','','Ask Kattnip'));
        const hint=button('Hint',()=>{
          if(!hint.isConnected)return;
          hint.replaceWith(ask);
          feedback.textContent='Compare the last character on each line. Click the drop for another clue.';
          if(window.KePet)pet=window.KePet.mount(canvas,{trackPointer:false});
          ask.focus();
        },'kl-link');
        root.append(hint,feedback,p('Which edit fixes the output?'),
          button('Add a period',()=>{feedback.textContent='A period would change the ending. Match the punctuation in the expected line.';}),
          button('Add an exclamation mark',go));
      }else if(step===4){
        root.append(p('You added “!” before the newline. Run the same comparison again.'),file(expected),action('Check again'));
      }else{
        root.append(comparison(expected),
          p('The local output matches exactly. Nothing was submitted to Kattis. Official submission is a separate action.'),
          action(pause?'Finish and connect':'Finish',()=>commit({step,terminal:'completed'})));
      }
      if(step===5&&setup){
        root.append(button('Start Autori on Kattis',()=>commit({step,terminal:'completed'},()=>location.assign('https://open.kattis.com/problems/autori')),'kl-link'));
        root.append(button('Set up for a real problem',()=>commit({step,terminal:'completed'},setup),'kl-link'));
      }
      if(pause&&step<5)root.append(button('Pause for setup',pause,'kl-link kl-pause'));
      if(focus)title.focus({preventScroll:false});
    }
    if(current.terminal)dispose();else render(false);
    return Object.freeze({update,dispose});
  }
  window.KnLesson=Object.freeze({mount});
})();
