import {field} from "./shared/field.js";
import {page, same, cancelLesson, explain} from "./bridge.js";

const $=selector=>document.querySelector(selector);
const el=(tag,text)=>{
  const n=document.createElement(tag);n.textContent=text;return n;
};
const button=(label,act)=>{
  const control=el("button",label);control.onclick=act;return control;
};
function validQuiz(quiz){
  return quiz && typeof quiz.question==="string" && quiz.question.trim() &&
    typeof quiz.explanation==="string" && quiz.explanation.trim() &&
    Array.isArray(quiz.choices) && quiz.choices.length>=2 && quiz.choices.length<=6 &&
    quiz.choices.every(s=>typeof s==="string" && s.trim()) && Number.isInteger(quiz.answer) &&
    quiz.answer>=0 && quiz.answer<quiz.choices.length;
}
function sentences(steps){
  if(!Array.isArray(steps) || !steps.length || steps.length>24 ||
    !steps.every(s=>typeof s==="string" && s.trim() && s.length<=2000))return [];
  const parts=new Intl.Segmenter(undefined,{granularity:"sentence"});
  return steps.flatMap(t=>Array.from(parts.segment(t),s=>s.segment.trim())).filter(Boolean);
}
// A scored bound comes from the checked example on this screen.
// Never infer tile counts from an earlier selection or unverified model text.
function trace(quiz){
  const count=quiz?.bound;
  if(!Number.isSafeInteger(count)||count<0||count>1000000003||
    !quiz.question.startsWith("With at most "+count+" allowed,")||
    !/^[a-z]{4,10}$/.test(quiz.unit))return [];
  const mark=el("div","");mark.className="trace";
  if(count>0&&count<=8){
    for(let i=1;i<=count;i++)mark.append(el("span",String(i)));
  }else mark.append(el("span","Limit "+count));
  mark.setAttribute("role","img");
  mark.setAttribute("aria-label","Limit for "+quiz.unit+" is "+count);
  return [mark];
}

export function lesson({current,grant,model,notify,chooseProvider,route=()=>undefined}){
  const hint=$("#hint"),region=$("#lesson"),drop=$("#drop"),room=$("#classroom"),statement=$("#statement");
  let pet,selected,selectionStamp=0,passage,source,job,generation=0;
  // One unsubmitted question, retained only by this side panel for 90s.
  // Never persist the passage, grant or user text in extension storage.
  const resume=$("#resume-lesson");
  let draft,expiry,composer,lessonRoute;
  function forget(tabId){
    if(tabId!==undefined && draft?.tabId!==tabId)return;
    clearTimeout(expiry);draft=null;resume.hidden=true;
  }
  function authorize(link){
    if(draft && (link?.session!==draft.session || draft.until<=Date.now()))forget();
  }
  function suspend(){
    resume.hidden=true;
    if(!source || !composer?.input.value.trim() || !grant())return;
    forget();
    draft={tabId:source.tabId,windowId:source.windowId,slug:source.slug,revision:source.revision,
      session:grant().session,passage,question:composer.input.value,until:Date.now()+90000,
      caret:[composer.input.selectionStart,composer.input.selectionEnd,composer.input.selectionDirection],
      scroll:source.scroll,inputScroll:composer.input.scrollTop};
    expiry=setTimeout(forget,90000);
  }
  resume.onclick=async()=>{
    const original=draft,active=current(),ticket=generation;
    if(!original || !same(active,original))return;
    const doc=await page(active.windowId);
    authorize(grant());
    if(ticket!==generation || draft!==original || !same(current(),doc) || !same(original,doc))return;
    clean();forget();
    passage=original.passage;
    source={...doc,local:true,stamp:selectionStamp,scroll:original.scroll};
    pet=field(true);drop.append(pet);region.hidden=false;
    prompt(original.question);
    if(composer?.input.isConnected){
      composer.input.setSelectionRange(...original.caret);
      composer.input.scrollTop=original.inputScroll;
    }
  };
  function clean(){
    if(job){
      const token=job;job=null;
      token.controller.abort();
      void cancelLesson(token.link,token.id).catch(()=>{});
    }
    if(CSS.highlights)CSS.highlights.delete("kattnip");
    generation++;
    lessonRoute=undefined;composer=null;passage=null;source=null;room.hidden=true;room.replaceChildren();
    pet?.dispose();pet=null;drop.replaceChildren();region.hidden=true;
  }
  function close(){
    const old=source;
    clean();selected=null;selectionStamp++;
    if(old)void page(old.windowId,"clear",old);
  }
  // Only an explicit user dismissal returns focus. A background change or
  // revoked session must never focus another panel or resurrect its text.
  function dismiss(){
    if(region.hidden)return;
    const top=source?.scroll;
    suspend();close();
    resume.hidden=!same(draft,current());
    if(top!=null)window.scrollTo({top,behavior:"instant"});
    if(!hint.hidden)hint.focus({preventScroll:true});
  }
  $("#cancel").onclick=dismiss;
  document.addEventListener("keydown",e=>{
    if(e.altKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase()==="h" &&
      !document.querySelector("dialog[open],.ke-link[open]") && !hint.hidden && region.hidden){
      e.preventDefault();hint.click();
    }
  });
  hint.onpointerdown=e=>{if(selected && e.button===0)e.preventDefault()};
  document.addEventListener("selectionchange",async()=>{
    const s=getSelection();
    if(!s || s.isCollapsed || s.rangeCount!==1){
      if(!source && document.activeElement!==hint && !statement.contains(document.activeElement))selected=null;
      return;
    }
    if(!statement.contains(s.anchorNode) || !statement.contains(s.focusNode)){
      if(!source)selected=null;
      return;
    }
    let value=s.toString().trim();
    const stamp=++selectionStamp,range=s.getRangeAt(0).cloneRange(),active=current();
    selected=null;
    if(source)clean();
    if(!active)return;
    if([...statement.querySelectorAll("[data-incomplete],.original")].some(node=>range.intersectsNode(node))){
      selected={incomplete:true};return;
    }
    const partial=[...statement.querySelectorAll(".kn-expression")].some(el=>range.intersectsNode(el)&&
      (!s.containsNode(el,true)||el.contains(range.startContainer)&&range.startOffset!==0||
      el.contains(range.endContainer)&&range.endOffset!==(range.endContainer.length??range.endContainer.childNodes.length)));
    if(partial){selected={incomplete:true};return}
    value=window.KnReader.quote(range).trim();
    const fresh=await page(active.windowId);
    if(stamp!==selectionStamp || !same(active,fresh))return;
    selected=value && value.length<=3200 && !/[\u0000-\u0008\u202a-\u202e\u2066-\u2069]/.test(value) ?
      {text:value,sequence:fresh.sequence,stamp,range}:null;
  });
  function check(doc){
    if(draft?.tabId===doc.tabId && !same(draft,doc))forget();
    resume.hidden=!same(draft,doc) || !!source;
    if(selected && !selected.incomplete && selected.sequence!==doc.sequence)selected=null;
    if(source && (!same(doc,source) || doc.sequence!==source.sequence))clean();
  }
  async function fresh(id){
    const before=source;
    if(!before || id!==generation)return false;
    const doc=await page(before.windowId,before.local?"observe":"passage",before);
    if(id!==generation)return false;
    if(!same(doc,before) || doc.sequence!==before.sequence ||
       (before.local ? selectionStamp!==before.stamp : doc.passage!==passage)){
      clean();notify("Highlight the passage again.");return false;
    }
    return true;
  }
  hint.onclick=async()=>{
    const active=current();
    if(!active || !grant())return;
    if(!region.hidden){region.scrollIntoView({block:"start",behavior:"instant"});return}
    const id=generation;
    const doc=await page(active.windowId,"passage",active);
    if(id!==generation || !same(active,doc))return;
    clean();
    if(selected?.incomplete){
      notify("This passage is incomplete. Check the original on Kattis before choosing a different passage.");return;
    }
    const local=selected && selected.sequence===doc.sequence;
    passage=local?selected.text:doc.passage;
    if(!passage){notify("Highlight up to 3,200 characters in the statement, then choose Hint.");return}
    forget(doc.tabId);
    source={...doc,local:!!local,stamp:selected?.stamp,scroll:window.scrollY};
    if(local && CSS.highlights)CSS.highlights.set("kattnip",new Highlight(selected.range));
    notify("");
    pet=field(true);drop.append(pet);
    region.hidden=false;
    prompt();
  };
  function show(...nodes){
    room.hidden=false;
    const quote=el("blockquote",passage);
    quote.tabIndex=0;
    const title=el("h2","Hint");
    const context=el("small","Selected passage");
    room.replaceChildren(title,context,quote,...nodes);room.scrollTop=0;
    region.scrollIntoView({block:"start",behavior:"instant"});
    const heading=room.querySelector("p,label");
    if(heading){heading.tabIndex=-1;heading.focus({preventScroll:true})}
  }
  function unavailable(){
    if(!composer || !source)return;
    const question=composer.input.value;
    if(job){
      job.controller.abort();
      void cancelLesson(job.link,job.id).catch(()=>{});
      job=null;
    }
    ++generation;
    composer.provider=null;
    const note=el("p","The model changed or is unavailable. Check Model in VS Code, then retry.");
    note.setAttribute("role","status");
    show(note,button("Retry",async()=>{
      if(await fresh(generation))prompt(question);
    }),button("Model",()=>chooseProvider?.()));
  }
  function availability(){
    if(composer?.provider && !sameRoute())unavailable();
    else if(!composer && lessonRoute!==undefined && lessonRoute!==route())clean();
  }
  function sameRoute(){
    return composer?.provider===model() && lessonRoute===route();
  }
  function prompt(text=""){
    const input=el("textarea","");input.rows=2;input.maxLength=800;input.required=true;
    input.autocomplete="off";input.spellcheck=false;input.value=text;
    input.placeholder="What does this mean?";
    lessonRoute=route();composer={input,provider:model()};
    if(!composer.provider){unavailable();return}
    const label=el("label","Your question");label.append(input);
    const send=button((model().endsWith("Local")||model().endsWith("Local · no API charges"))?"Ask local model":"Review in Code",async()=>{
      if(send.disabled || composer?.input!==input)return;
      if(!model() || !sameRoute()){unavailable();return}
      send.disabled=true;
      const question=input.value.trim()||input.placeholder;
      const snapshot=generation;
      if(!await fresh(snapshot))return;
      const link=grant();if(!link || !composer || !sameRoute()){unavailable();return}
      const controller=new AbortController(), id=crypto.randomUUID();
      job={id,controller,link};
      show(el("p","Reading your passage…"),button("Cancel",dismiss));
      try{
        const result=await explain(link,{id,slug:source.slug,passage,question,generation:lessonRoute},
          AbortSignal.any([controller.signal,AbortSignal.timeout(180000)]));
        if(!await fresh(snapshot) || job?.id!==id || grant()?.session!==link.session)return;
        if(!sameRoute()){unavailable();return}
        job=null;
        if(result?.clarify===true){composer=null;show(el("p","Select a single complete rule or literal output and try again."),button("Close",dismiss));return}
        const steps=sentences(result.steps);
        if(!steps.length || ![result,result.retry,result.transfer].every(validQuiz))throw Error();
        composer=null;
        teach(result,steps);
      }catch(error){
        if(snapshot!==generation)return;
        const message={
          "provider-changed":"The model or session changed. Review your question and the destination again.",
          "provider-cancelled":"Cancelled in Code. A request already sent may still be billed.",
          "provider-expired":"Model access expired. Reconnect from Model in VS Code.",
          "provider-limited":"The provider rate limit was reached. No automatic retry.",
          "provider-quota":"The provider quota or credit is exhausted.",
          "provider-unsupported":"This model does not support structured explanations.",
          "provider-invalid":"The request or response has an invalid format.",
          "provider-model":"This model is unavailable. Choose another model in Code.",
          "provider-policy":"Account or provider policy prevents this request.",
          "provider-offline":"The service could not be reached. Check the connection.",
          "provider-unavailable":"The provider is temporarily unavailable. No automatic retry.",
          "provider-disconnected":"Connect a model in Code first.",
          invalid:"Check the selected text and question. Remove private details or unsupported markup.",
          unsupported:"Select a complete expression with its surrounding words.",
          limited:"The request limit has been reached. Wait before retrying.",
          busy:"Another explanation is still running. Try again shortly.",
          denied:"This request is outside the approved model scope. Check the settings in Code."}[error?.code];
        if(typeof message==="string"){
          job=null;show(el("p",message),button("Edit question",()=>prompt(question)));return;
        }
        unavailable();
      }
    });
    send.className="advance";
    input.onkeydown=e=>{if(e.key==="Enter" && !e.isComposing && !e.shiftKey){e.preventDefault();send.click()}};
    show(label,el("p","Send this passage, the problem ID and your question to "+model()+"."),send,button("Model",()=>chooseProvider?.()));
    input.focus({preventScroll:true});
    if(input.getBoundingClientRect().bottom>innerHeight-10)input.scrollIntoView({block:"center",behavior:"instant"});
  }
  drop.onclick=async()=>{
    if(job||!await fresh(generation))return;
    if(composer?.input.isConnected){composer.input.focus();return}
    prompt(composer?.input.value || "");
  };
  function teach(result,steps){
    let previous=-1;
    const done=()=>dismiss();
    const cue=(text)=>{const n=el("strong",text);n.className="cue";return n};
    function context(quiz){
      if(quiz===result)return [];
      const bound=Number.isSafeInteger(quiz.bound) && Number.isSafeInteger(result.bound) && quiz.bound!==result.bound ?
        "The limit changes from "+result.bound+" to "+quiz.bound+". Apply the same rule to the new limit." :
        "Use the values in this example. The original problem stays the same.";
      const note=el("div",bound);note.className="example-note";
      return [cue(quiz===result.retry?"Practice example":"New example"),note];
    }
    function play(lines,index,next,action,example=result){
      const line=lines[index],last=index===lines.length-1;
      const controls=[button(last?action:"Next",last?next:()=>play(lines,index+1,next,action,example))];
      controls[0].className="advance";
      if(index)controls.unshift(button("Back",()=>play(lines,index-1,next,action,example)));
      const follow=button("Ask another question",async()=>{if(await fresh(generation))prompt()});
      follow.className="followup020";
      const replay=button("Replay",()=>play(steps,0,()=>ask(result),"Check your understanding"));
      show(...(example===result?[]:context(example)),el("p",line),...trace(example),...controls,
        ...(index||lines!==steps?[replay]:[]),follow);
    }
    function ask(quiz,retried=false){
      const pairs=quiz.choices.map((label,i)=>({label,correct:i===quiz.answer}));
      if(!Number.isSafeInteger(quiz.bound)&&previous===quiz.answer)pairs.push(pairs.shift());
      previous=pairs.findIndex(p=>p.correct);
      const controls=pairs.map(({label,correct})=>button(label,()=>{
        if(correct){
          const transfer=quiz===result.transfer;
          play(sentences([quiz.explanation]),0,transfer?done:()=>ask(result.transfer),transfer?"Finish":"Try another example",quiz);
        } else {
          const next=retried || quiz===result.retry ? result : result.retry;
          const feedback=sentences([quiz.explanation]);
          play(feedback,0,()=>play(steps,0,()=>ask(next,next===result.retry),"Try again"),"Review example",quiz);
        }
      }));
      for(const control of controls)control.className="choice";
      show(...(quiz===result?[cue("Check your understanding")]:context(quiz)),el("p",quiz.question),...trace(quiz),...controls);
    }
    play(steps,0,()=>ask(result),"Check your understanding");
  }
  return {check,close,dismiss,availability,authorize,suspend,forget};
}
