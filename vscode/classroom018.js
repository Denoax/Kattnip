'use strict';
// Local deterministic lesson. Only the currently visible step crosses into
// the webview. No transcript, answer key, editor contents or provider calls.
const {randomBytes}=require('node:crypto');
const path=require('node:path');
const clean=(text,max)=>typeof text==='string'&&text.length<=max&&!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(text);
const bounded=n=>Number.isSafeInteger(n)&&Math.abs(n)<1e9;
const row=(label,values,index=-1)=>({label,values:values.map(String),index});
const step=(stage,sentence,rows,more={})=>({stage,sentence,rows,...more});
const question=(stage,sentence,rows,key,reverse=false)=>step(stage,sentence,rows,{
  key,choices:typeof key==='boolean'?(reverse?['No','Yes']:['Yes','No']):undefined
});
const exitStep=()=>step('Try it','Return to your draft, make one change and rerun the local check.',[],{done:true});

function inclusive(evidence,focus){
  const {limit:n,values}=evidence;
  if(!bounded(n)||!clean(focus,240)||!/^\s*[a-zA-Z_]\w*\s*>\s*\w+\s*$/.test(focus)||
    !([['0','1'],['NO','YES']].some(([a,b])=>String(evidence.actual).trim()===a&&String(evidence.expected).trim()===b))||
    values!==undefined&&(!Array.isArray(values)||values.length!==1||values[0]!==n))return;
  const line=(m,index=1)=>row('Score',[m-1,m,m+1],index);
  return {
    intro:step('Observe','A score of '+(n-1)+' falls below the minimum of '+n+'.',[line(n,0)]),
    predict:()=>question('Predict','Does a score of '+n+' meet a minimum of '+n+'?',[line(n)],true),
    feedback:m=>step('Look again','At least '+m+' includes a score of exactly '+m+'.',
      [row('Score',[m],0),row('Minimum',[m])]),
    retry:i=>{
      const m=n-2*i;
      return question('Try again','Does '+m+' qualify when the score must be at least '+m+'?',
        [line(m)],true,!!(i%2));
    },
    trace:()=>step('Trace','Your comparison rejects equality even though the minimum allows it.',
      [line(n),row('Your test',['No'],0),row('Expected',['Yes'],0)]),
    transfer:i=>{
      const m=n+2+i,values=i%2?[m-2,m,m-1,m+1]:[m-1,m,m,m+2];
      return question('Transfer','How many of these scores are at least '+m+'?',[row('Scores',values)],values.filter(x=>x>=m).length);
    },
    simpler:i=>{
      const m=n+2+i;
      return step('Look again','Include the score on the boundary as well as the one above it.',
        [row('Minimum',[m]),row('Scores',[m,m+1],0),row('Count',[2])]);
    },
    limit:n
  };
}

function boundary(evidence,focus){
  if(evidence.relation==='inclusive')return inclusive(evidence,focus);
  if(evidence.relation!==undefined&&evidence.relation!=='strict')return;
  const {limit:n,values}=evidence;
  const actual=Number(evidence.actual),expected=Number(evidence.expected);
  if(!bounded(n)||!clean(focus,240)||!focus.includes('<=')||
    ![evidence.actual,evidence.expected].every(x=>/^[0-9]{1,9}$/.test(String(x).trim()))||
    actual<=expected)return;
  const given=Array.isArray(values);
  if(given&&(!values.length||values.length>4096||!values.every(bounded)||
    values.filter(x=>x<n).length!==expected||values.filter(x=>x<=n).length!==actual))return;
  // Preserve the real order and use a small window around the first tie.
  // If the caller has counts only, the trace is explicitly a worked example.
  const items=given?values:[n-1,n,n+1],at=items.indexOf(n);
  const from=Math.max(0,at-2),cells=items.slice(from,at+3);
  const before=items.slice(0,at).filter(x=>x<n).length;
  const strip=index=>row(given?'Values':'Example',cells,index-from);
  const intro=at>from&&items[at-1]<n?
    step('Observe',items[at-1]+' is smaller than '+n+', so the count increases by one.',
      [strip(at-1),row('Count',[before-1,'→',before])]):
    step('Observe','We are counting values strictly smaller than '+n+'.',[strip(at),row('Count',[before])]);
  return {
    intro,
    predict:()=>question('Predict','Should '+n+' increase the count when the limit is '+n+'?',[strip(at)],false),
    feedback:limit=>step('Look again',limit+' equals the limit, so it falls outside the group we want.',
      [row('Value',[limit]),row('Limit',[limit]),row('Count',[0,'→',0])]),
    retry:i=>{
      const m=n-2*i;
      return question('Try again','With a strict limit of '+m+', should '+m+' increase the count?',
        [row('Value',[m],0),row('Limit',[m])],false,!!(i%2));
    },
    trace:()=>step('Trace','Your comparison includes equality, which adds an extra value at this step.',
      [strip(at),row('Your count',[before,'→',before+1],2),row('Expected',[before,'→',before],2)]),
    transfer:i=>{
      const m=n+2+i,values=i%2?[m-2,m,m-1,m+1]:[m-1,m,m,m+2];
      return question('Transfer','How many values are strictly smaller than '+m+'?',[row('New values',values)],values.filter(x=>x<m).length);
    },
    simpler:i=>{
      const m=n+2+i;
      return step('Look again','Keep the smaller value and leave out the value equal to the limit.',
        [row('Limit',[m]),row('Values',[m-1,m],0),row('Count',[1])]);
    },
    limit:n
  };
}

const glyph=x=>x===undefined?'end':x===' '?'space':x==='\n'?'newline':x==='\t'?'tab':x;
function output(evidence){
  const {actual,expected}=evidence;
  if(![actual,expected].every(x=>clean(x,4096)))return;
  const a=Array.from(actual.replaceAll('\r\n','\n')),b=Array.from(expected.replaceAll('\r\n','\n'));
  let index=0;
  while(index<Math.min(a.length,b.length)&&a[index]===b[index])index++;
  if(a.length===b.length&&index===a.length)return;
  const data=[a,b].map((items,i)=>{
    const begin=Math.max(0,index-2);
    const chars=items.slice(begin,index+2);
    if(index===items.length)chars.push(undefined);
    return row(i?'Expected':'Output',chars.map(glyph),index-begin);
  });
  const ended=a[index]===undefined,first=ended?'Your output ends before the next expected character.':
    b[index]===undefined?'Your output continues past the expected end.':'The two highlighted characters disagree.';
  const mini=i=>{
    const char=String.fromCharCode(65+i%26);
    return [row('Output',[char,'end'],1),row('Expected',[char,'!'],1)];
  };
  return {
    intro:step('Observe',(evidence.token?'Token '+evidence.token+' differs at character ':'Compare exact text at character ')+(index+1)+'.',data),
    predict:()=>question('Predict','Do the two highlighted positions match?',data,false),
    feedback:()=>step('Look again',first,data),
    retry:i=>question('Try again','Do these lines finish in the same way?',mini(i),false,!!(i%2)),
    trace:()=>step('Trace',first,data),
    transfer:i=>{
      const n=1+i%3,chars=['K','a','t'].slice(0,n);
      return {...question('Transfer','Which position differs first? Count from 1.',
        [row('Output',[...chars,'?']),row('Expected',[...chars,'!'])],n+1),label:'Position'};
    },
    simpler:i=>step('Look again','Count from one and stop at the first mismatch.',
      [row('Position',[1,2],1),...mini(i)])
  };
}

// Store only the current prompt in the webview. An incorrect prediction
// gets a hint and a retry, while Back reconstructs the previous screen.
function guided(stages){
  let at=0,feedback=false;
  function read(){
    const {key,help,...screen}=stages[at];
    if(feedback)return {...step('Look again',help,screen.rows),canBack:true};
    return {...screen,canBack:at>0,answer:key===undefined?undefined:screen.choices?'choice':'number'};
  }
  function act(action,value){
    const current=stages[at];
    if(action==='back'&&feedback){feedback=false;return true;}
    if(action==='back'&&at>0){at--;return true;}
    if(action==='next'&&feedback){feedback=false;return true;}
    if(current.done||feedback)return false;
    if(current.key===undefined){
      if(action!=='next')return false;
    }else{
      if(action!=='answer'||typeof value!=='string'||value.length>24)return false;
      if(current.choices?!current.choices.includes(value):!/^\d+$/.test(value))return false;
      if((current.choices?value:Number(value))!==current.key){feedback=true;return true;}
    }
    at++;return true;
  }
  return {read,act};
}

function fixedName({actual,expected}){
  if(!/^[A-Z]{1,12}$/.test(actual)||!/^[A-Z]{1,12}$/.test(expected)||actual===expected)return;
  const name='Ada-Bo',initials='AB',literal=row('Literal',[actual]);
  const names=[row('Name',[name]),literal];
  const outputs=[...new Set([actual,initials,'Ada','A'])].slice(0,3);
  const choice=(stage,sentence,rows,choices,key,help)=>step(stage,sentence,rows,{choices,key,help});
  return guided([
    step('Observe','A different name tests whether the output depends on the input.',
      [row('Output',[actual]),row('Expected',[expected])]),
    choice('Predict','What does the same program print for Ada-Bo?',names,outputs,actual,
      'Find the quoted text in the output statement. Does it read the name?'),
    choice('Compare','What initials does Autori expect for Ada-Bo?',[row('Name',[name])],
      ['Ada','A',initials],initials,'Read the first letter of each part of the name.'),
    step('Trace','The input changes. The quoted text in the output statement stays fixed.',
      [row('Input',[name]),literal,row('Initials',['A','B'])]),
    choice('Reason','Where does the name affect the printed text in this draft?',names,
      ['When reading the name','Nowhere','At the hyphen'],'Nowhere',
      'Reading a value alone does not change a quoted string. Trace what reaches the output.'),
    choice('Transfer','Which output should a revised program give for Lin-Ona-Mei?',[row('Name',['Lin-Ona-Mei'])],
      ['LOM','LM','LO'],'LOM','Find a letter for each part, including the middle one.'),
    step('Try it','Return to your draft. Let the input affect the output, then check both names.',[],{done:true})
  ]);
}

function sumLoop({operator}){
  if(!['<','<='].includes(operator))return;
  const inclusive=operator==='<=';
  const end=n=>inclusive?n:n-1;
  const total=n=>end(n)*(end(n)+1)/2;
  let value=0;
  const cells=[];
  for(let i=1;i<=5;i++){
    const before=value;
    if(i<=end(5))value+=i;
    cells.push([i,before,i<=end(5)?value:'stop']);
  }
  // Independent closed form for the small integer interval.
  if(value!==total(5))return;
  const rule=n=>[row('Loop test',['i '+operator+' '+n]),row('Start',['i = 1','sum = 0'])];
  const predict=(stage,n)=>step(stage,'For n = '+n+', what sum does this example reach?',rule(n),{
    key:total(n),help:'Before adding each i, test whether i '+operator+' '+n+'. Does equality pass?'});
  return guided([
    step('Observe','Explore the loop as a worked example. This is a calculation, not an execution of your draft.',rule(5)),
    predict('Predict',5),
    step('Trace','The test runs before each addition. At i = 5 it '+(inclusive?'allows one final addition.':'stops the loop.'),
      ['i','Sum before','Sum after'].map((label,j)=>row(label,cells.map(c=>c[j]),4))),
    predict('Transfer',6),
    step('Try it','Test the endpoint on your own draft and compare the local result.',[],{done:true})
  ]);
}

function createLesson({focus,evidence}){
  if(evidence?.kind==='sum'&&['<','<='].includes(evidence.operator))return sumLoop(evidence);
  if(evidence?.kind==='output'&&evidence.autori){
    const guidedName=fixedName(evidence);
    if(guidedName)return guidedName;
  }
  const model=evidence?.kind==='boundary'?boundary(evidence,focus):evidence?.kind==='output'?output(evidence):null;
  const fallback=step('Local check','Run a local check with a clear expected result to start a trace.',[],{done:true});
  let index=0;
  const trail=[{screen:model?.intro||fallback,attempt:0,transfer:0}];
  function read(){
    const {key,...screen}=trail[index].screen;
    return {...screen,canBack:index>0,answer:typeof key==='number'?'number':typeof key==='boolean'?'choice':undefined};
  }
  function act(action,value){
    if(action==='back'&&index){index--;return true;}
    let {screen,attempt,transfer}=trail[index];
    if(!model||screen.done)return false;
    if(action==='next'&&screen.key===undefined){
      if(screen.stage==='Observe')screen=model.predict();
      else if(screen.stage==='Trace')screen=model.transfer(transfer);
      else if(screen.stage==='Look again')screen=transfer?model.transfer(transfer):model.retry(attempt);
      else return false;
    }else if(action==='answer'&&screen.key!==undefined&&typeof value==='string'&&value.length<=24){
      const text=value.trim().toLowerCase();
      let correct;
      if(typeof screen.key==='boolean'){
        if(!['yes','no'].includes(text))return false;
        correct=(text==='yes')===screen.key;
      }else{
        if(!/^\+?\d+(?:\.0+)?$/.test(text))return false;
        correct=Number(text)===screen.key;
      }
      if(screen.stage==='Transfer'){
        if(correct)screen=exitStep();
        else screen=model.simpler(transfer++);
      }else if(correct)screen=model.trace();
      else{
        screen=model.feedback(model.limit-2*attempt);
        attempt++;
      }
    }else return false;
    trail.splice(index+1,Infinity,{screen,attempt,transfer});
    if(trail.length>32)trail.shift();
    index=trail.length-1;
    return true;
  }
  return {read,act};
}

const escape=value=>value.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
  .replaceAll('"','&quot;').replaceAll("'",'&#39;');
function page(webview,root,title,statement){
  const nonce=randomBytes(24).toString('hex');
  const base=escape(webview.asWebviewUri(root).toString());
  const problem=statement!==undefined;
  const policy="default-src 'none'; base-uri 'none'; form-action 'none'; style-src "+webview.cspSource+
    '; font-src '+webview.cspSource+(problem?'':"; script-src 'nonce-"+nonce+"'");
  const content=problem?'<main class="problem"><span>Problem</span><h1>'+escape(title)+'</h1><article>'+escape(statement)+'</article></main>':
    '<header><span>Classroom</span><strong>'+escape(title)+'</strong><button id="exit">Return to code</button></header>'+
    '<main id="lesson" aria-live="polite"></main><script nonce="'+nonce+'" src="'+base+'/classroom018.js"></script>';
  return '<!doctype html><html lang="en"><head><meta charset="UTF-8"><meta http-equiv="Content-Security-Policy" content="'+
    escape(policy)+'"><meta name="viewport" content="width=device-width, initial-scale=1"><title>'+escape(title)+
    '</title><link rel="stylesheet" href="'+base+'/classroom018.css"></head><body>'+content+'</body></html>';
}

function createClassroom({v,notify=()=>{}}){
  let active,disposed=false,serial=0;
  const win=v.window,ws=v.workspace;
  function close(returning=false){
    const old=active;
    active=undefined;
    serial++;
    if(!old)return;
    for(const handle of old.handles)handle?.dispose();
    old.panel?.dispose();
    old.problem?.dispose();
    if(!returning)old.resume?.(win.activeTextEditor);
    if(!disposed)notify();
  }
  async function open(input){
    const {doc,editor,focus,evidence,problem,statement,current}=input;
    if(disposed||!doc||editor?.document!==doc||!editor.viewColumn||!clean(problem,240)||!problem.trim()||
      !clean(statement,100000)||!statement.trim())throw Error('Open the current source and problem statement before starting Classroom.');
    const version=doc.version,column=editor.viewColumn;
    const valid=()=>!disposed&&!doc.isClosed&&doc.version===version&&ws.isTrusted&&!v.env.remoteName&&(!current||current());
    if(!valid())throw Error('Refresh Hint for the current local draft.');
    const signature=JSON.stringify([problem,statement,focus,evidence,input.requestId]);
    if(active?.doc===doc&&active.version===version&&active.signature===signature&&active.valid()){
      active.panel.reveal(active.column,false);
      return;
    }
    close();
    const ticket=serial;
    const selections=editor.selections?.slice()||[editor.selection],first=editor.visibleRanges?.[0];
    // Pin a preview in place before opening either of the lesson tabs.
    const preview=win.tabGroups?.all.find(g=>g.viewColumn===column)?.tabs.some(t=>
      t.isPreview&&t.input?.uri?.toString()===doc.uri.toString());
    if(preview)await win.showTextDocument(doc,{viewColumn:column,preview:false,preserveFocus:true});
    if(ticket!==serial||!valid())return;
    const lesson=createLesson(input);
    const job=active={doc,version,column,signature,valid,handles:[],stamp:0,resume:input.resume};
    const root=v.Uri.file(path.join(__dirname,'media'));
    const make=(type,title,scripts)=>win.createWebviewPanel(type,title,
      {viewColumn:column,preserveFocus:!scripts},
      {enableScripts:scripts,enableCommandUris:false,enableForms:false,retainContextWhenHidden:false,localResourceRoots:[root]});
    const stop=()=>{if(active===job)close();};
    try{
      input.suspend?.();
      job.problem=make('kattnip.lessonProblem','Problem · '+problem,false);
      job.problem.webview.html=page(job.problem.webview,root,problem,statement);
      job.panel=make('kattnip.classroom','Classroom',true);
      const web=job.panel.webview;
      const send=()=>{
        if(active!==job||!valid())return stop();
        void Promise.resolve(web.postMessage({stamp:++job.stamp,screen:lesson.read()})).catch(stop);
      };
      // Both the lesson and sidebar return to this exact, still-owned editor.
      job.exit=async()=>{
        if(active!==job||!valid())return stop();
        close(true);
        let back;
        try{
          if(!valid())return;
          back=await win.showTextDocument(doc,{viewColumn:column,preview:false,preserveFocus:false});
        }finally{job.resume?.(back);}
        // Repainting the restored conversation may move the cursor to a
        // finding. Restore the learner's original view after that repaint.
        if(!active&&back.document===doc&&valid()){
          if(selections[0])back.selections=selections;
          if(first&&v.TextEditorRevealType)back.revealRange(first,v.TextEditorRevealType.AtTop);
        }
        notify();
      };
      const receive=async message=>{
        if(active!==job||!valid())return stop();
        if(!message||job.panel.visible===false)return;
        if(message.action==='ready')return send();
        if(!job.stamp||message.stamp!==job.stamp)return;
        if(message.action==='exit')return job.exit();
        if(lesson.act(message.action,message.answer))send();
      };
      job.handles.push(job.panel.onDidDispose(stop),job.problem.onDidDispose(stop),
        web.onDidReceiveMessage(message=>{void receive(message).catch(stop);}),
        win.onDidChangeActiveTextEditor?.(next=>{if(next&&active===job)close();}),
        ws.onDidChangeTextDocument(event=>{if(event.document===doc&&doc.version!==version)stop();}),
        ws.onDidCloseTextDocument(closed=>{if(closed===doc)stop();}));
      web.html=page(web,root,problem);notify();
    }catch(error){stop();throw error;}
  }
  return {open,close,get ownsDraft(){return !!active;},returnToDraft:()=>active?.exit?.(),
    dispose(){disposed=true;close();}};
}
module.exports={createClassroom,createLesson};
