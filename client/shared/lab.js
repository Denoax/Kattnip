import {STARTER} from "./model.js";
import {request} from "./api.js";

// Fixed demonstrations of algorithmic choices, independent of the runner.
const examples = {
  "boundary-beacon": "#include <algorithm>\n#include <iostream>\n#include <vector>\n\nint main() {\n    int n, x;\n    if (!(std::cin >> n >> x)) return 0;\n    std::vector<int> values(n);\n    for (int& value : values) std::cin >> value;\n    std::cout << (std::upper_bound(values.begin(), values.end(), x) - values.begin()) << '\\n';\n}\n",
  "relay-windows": "#include \"window_io.hpp\"\n\nlong long best(vector<Window> windows) {\n    std::stable_sort(windows.begin(), windows.end(), [](Window a, Window b) {\n        if (a.end == b.end) return a.weight > b.weight;\n        return a.end < b.end;\n    });\n    int free_at = 0;\n    long long weight = 0;\n    for (Window w : windows) {\n        if (w.begin >= free_at) {\n            free_at = w.end;\n            weight += w.weight;\n        }\n    }\n    return weight;\n}\n",
  "workshop-grants": "#include <algorithm>\n#include <iostream>\n#include <vector>\nusing namespace std;\n\nint main() {\n    int n, b;\n    cin >> n >> b;\n    vector<int> dp(b + 1);\n    while (n--) {\n        int cost, gain;\n        cin >> cost >> gain;\n        for (int k = cost; k <= b; ++k)\n            dp[k] = max(dp[k], dp[k - cost] + gain);\n    }\n    cout << dp[b] << '\\n';\n}\n"
};
const make=(tag,label,cls)=>{
  const e=document.createElement(tag);
  if(label)e.textContent=label;
  if(cls)e.className=cls;
  return e;
};
function action(label,fn){
  const b=make("button",label,"button");
  b.type="button";b.onclick=fn;return b;
}
export function trace(slug,input,fixed){
  const steps=[];
  if(slug==="boundary-beacon"){
    const a=[1,1,2],x=input;
    let lo=0,hi=a.length;
    const relation=fixed?"<":"≤";
    while(lo<hi){
      const mid=(lo+hi)>>1, take=fixed?a[mid]<x:a[mid]<=x;
      steps.push({cells:a,at:mid,caption:"["+lo+", "+hi+")  ·  "+a[mid]+" "+relation+" "+x+" is "+take+". Move "+(take?"lo to "+(mid+1):"hi to "+mid)+"."});
      if(take)lo=mid+1;else hi=mid;
    }
    steps.push({cells:a,at:lo,caption:"Stop at index "+lo+". Count "+lo+" · expected "+a.filter(v=>v<x).length+"."});
  }else if(slug==="relay-windows"){
    const m=input;
    steps.push({cells:[1,m],at:0,caption:"[0, 1) earns 1. Keep this "+(fixed?"as the best prefix.":"as a commitment.")});
    steps.push({cells:[1,m],at:1,caption:"[0, 2) earns "+m+". "+(fixed?"Compare waiting with taking it.":"The first choice blocks it.")});
    steps.push({cells:[1,m],at:fixed?1:0,caption:fixed?"V(2) = max(1, 0 + "+m+") = "+m+".":"Score 1 · optimum "+m+". The reward ratio is 1/"+m+"."});
  }else{
    const dp=Array(input+1).fill(0);
    for(let k=fixed?input:2;fixed?k>=2:k<=input;k+=fixed?-1:1){
      const prior=dp[k-2];
      dp[k]=Math.max(dp[k],prior+3);
      steps.push({cells:[...dp],at:k,caption:"Budget "+k+" reads "+prior+" at "+(k-2)+" and adds 3."+(prior?" That project was already funded.":"")});
    }
    steps.push({cells:dp,at:input,caption:"Impact "+dp[input]+" · expected "+(input>=2?3:0)+". Each project is available once."});
  }
  return steps;
}

export function mountLab(brief,editor,problem){
  if(problem.source==="kattis")return personal(brief,editor,problem);
  const slug=problem.slug;
  const lab=make("div",null,"lab");
  const load=action("Try a flawed solution",()=>{
    if(editor.value!==STARTER||editor.readOnly)return;
    editor.value=examples[slug];editor.dispatchEvent(new Event("input",{bubbles:true}));
    editor.focus();editor.scrollTop=0;
  });
  const available=()=>{load.hidden=editor.value!==STARTER||editor.readOnly};
  editor.addEventListener("input",available); available();
  load.classList.add("try-example");
  lab.append(load);brief.append(lab);
}

async function personal(brief,editor,problem){
  const block=make("section",null,"lab"),rows=make("div"),status=make("p","","muted");
  block.id="personal-cases";
  block.setAttribute("tabindex","-1");
  let suite=null, epoch=0, applied=false, checking=false;
  status.setAttribute("role","status");
  const fields=()=>[...rows.children].map(row=>({input:row.children[0].value,expected:row.children[1].value}));
  // Edits to case rows are independent of C++ checkpoints. Keep failed saves guarded.
  let savedFields="[]";
  function warn(event){
    event.preventDefault();
    event.returnValue=true;
  }
  function changed(){
    if(JSON.stringify(fields())===savedFields)window.removeEventListener("beforeunload",warn);
    else window.addEventListener("beforeunload",warn);
    invalidate();
  }
  const add=action("Add case",()=>{insert();changed()});
  const save=action("Use these cases",()=>refresh({base:suite,cases:fields()}));
  const reload=action("Reload",()=>{if(confirm("Replace these fields with the current local cases?"))refresh({})});
  const controls=make("div",null,"lab-row");
  controls.append(add,save,reload);
  function insert(data={input:"",expected:""}){
    const row=make("div",null,"case-row");
    for(const name of ["input","expected"]){
      const field=make("textarea");
      field.placeholder=name==="input"?"Input":"Expected output";
      field.setAttribute("aria-label",field.placeholder);
      field.value=data[name];field.spellcheck=false;row.append(field);
    }
    row.append(action("×",()=>{row.remove();add.disabled=false;changed()}));
    row.lastChild.setAttribute("aria-label","Remove case");rows.append(row);add.disabled=rows.children.length>=12;
  }
  function invalidate(message="Apply your cases before running checks."){
    applied=false;
    editor.dispatchEvent(new CustomEvent("suite-change",{detail:null}));
    status.textContent=message;
  }
  rows.addEventListener("input",changed);
  // Other tabs and the Code case editor can change the suite without a local edit.
  // Keep the old base for conflict detection and leave unsaved fields untouched.
  async function verifySuite(){
    if(!block.isConnected){
      clearInterval(timer);
      window.removeEventListener("beforeunload",warn);
      window.removeEventListener("focus",verifySuite);
      document.removeEventListener("visibilitychange",verifySuite);
      return;
    }
    if(!applied||checking||document.hidden)return;
    checking=true;
    const token=epoch;
    try{
      const current=await request("/api/practice-cases",{problem});
      if(token===epoch&&applied&&current.suite!==suite)
        invalidate("Personal cases changed. Reload before running.");
    }catch{
      if(token===epoch&&applied)invalidate("Cannot verify personal cases. Reload before running.");
    }finally{checking=false}
  }
  async function refresh(extra){
    const token=++epoch;
    applied=false;
    rows.inert=true;save.disabled=add.disabled=reload.disabled=true;
    try{
      const data=await request("/api/practice-cases",{problem,...extra});
      if(token!==epoch)return;
      suite=data.suite;
      rows.replaceChildren();
      data.cases.forEach(insert);
      if(!data.cases.length)insert();
      savedFields=JSON.stringify(fields());
      window.removeEventListener("beforeunload",warn);
      status.textContent=suite?data.cases.length+" personal case(s) ready in web and VS Code.":"Add your own input and expected output.";
      applied=!!suite;
      editor.dispatchEvent(new CustomEvent("suite-change",{detail:suite}));
    }catch(e){invalidate();status.textContent=e.message}
    finally{rows.inert=false;save.disabled=reload.disabled=false;add.disabled=rows.children.length>=12}
  }
  block.append(make("h2","Your checks"),make("p","Up to 12 cases in memory until restart. Whitespace between tokens is ignored. Remove all and apply to clear.","muted"),rows,controls,status);
  brief.append(block);await refresh({});
  const timer=setInterval(verifySuite,1200);
  window.addEventListener("focus",verifySuite);
  document.addEventListener("visibilitychange",verifySuite);
}
