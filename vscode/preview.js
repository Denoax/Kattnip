'use strict';
const {randomBytes} = require('node:crypto');

// No local files, command links, ambient form posts, network or HTML interpolation.
function previewHtml({title, model, effort, provider, endpoint, operation, generation, statement, example, scopes, review, original, editing, tutor}) {
  const nonce = randomBytes(24).toString('hex');
  const data = JSON.stringify({title, model, effort, provider, endpoint, operation, generation, statement, example, scopes:scopes.map(({label,code})=>({label,code})),review,original,editing,tutor})
    .replaceAll('<','\\u003c');
  return `<!doctype html><html lang="en"><head><meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; base-uri 'none'; form-action 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'">
<title>Check this request</title><style nonce="${nonce}">
*{box-sizing:border-box}body{max-width:52em;margin:auto;padding:22px;line-height:1.45}
header{display:flex;gap:10px;align-items:center}i{width:14px;height:14px;border-radius:100%;background:#ff681d;box-shadow:inset 1px 2px 3px #fff8}
h1{font-size:1.35em;margin:0}small{font-size:1em;opacity:.84}label,summary{display:block;font-weight:600;margin:16px 0 5px}
button,select,textarea{font:inherit;color:var(--vscode-input-foreground);background:var(--vscode-input-background);border:1px solid var(--vscode-widget-border,#8887);border-radius:5px;padding:8px}
textarea{display:block;resize:vertical;width:100%}#sample,#source{font-family:var(--vscode-editor-font-family)}
select{max-width:100%;margin-bottom:6px}button{cursor:pointer;padding:8px 13px}#send{color:#14100c;background:#ff762f;font-weight:bold}
footer{background:var(--vscode-editor-background);position:sticky;bottom:0;padding:10px 0;display:flex;gap:8px;flex-wrap:wrap}
:focus-visible{outline:2px solid var(--vscode-focusBorder);outline-offset:2px}#error{color:var(--vscode-errorForeground)}
</style></head><body><header><i></i><h1 id="title"></h1></header>
<p id="model"></p><small id="notice">One local request. No fee or upload. Check for personal data. The model sees only the fields below.</small>
<label for="task">Task, input, output and limits</label><textarea id="task" rows="5" placeholder="Paste only the relevant public problem text. Leave out account details, editor content and restricted problems."></textarea>
<small id="check"></small>
<div id="context" hidden><label for="note">Learner context · optional</label>
<textarea id="note" rows="2" placeholder="Add a public constraint or a question about this revision."></textarea></div>
<label for="sample">Example or failing input · optional</label><textarea id="sample" rows="2"></textarea>
<div id="excerpt"><label for="scope">C++ to include</label><select id="scope"></select>
<textarea id="source" aria-label="Exact C++ excerpt" rows="6" readonly></textarea></div>
<p id="error" role="alert"></p>
<footer><button id="send"></button><button id="cancel">Cancel</button></footer>
<script nonce="${nonce}">
const api=acquireVsCodeApi(), data=${data}, el=id=>document.getElementById(id);
el('title').textContent=data.title;
const selected=data.operation==='selection',diagnosis=data.operation==='diagnosis';
const local=data.provider==='ollama'||!data.provider;
el('model').textContent=[local?'Ollama on this computer':data.provider,data.model,data.effort,data.endpoint]
 .filter(Boolean).join(' · ')+' · Change in Kattnip preferences';
if(!local)el('notice').textContent='One remote request. Provider charges may apply. Check for private data. Only the fields below will be sent.';
if(selected||diagnosis){
 const block=el('excerpt');el('notice').after(block);
 document.querySelector('label[for=scope]').textContent=selected?'Exact C++ selection':'Exact C++ snapshot';
 document.querySelector('label[for=task]').textContent=selected?'Task or constraints · optional':'Reported result · fixed for this snapshot';
 el('task').rows=2;
}
el('check').textContent=(data.original?'Recovered sample. ':'Paste the public statement from the browser. No page data is imported. ')+
 'Check <, ≤ and limits. Add any missing facts or note what is unknown.';
if(selected||diagnosis)el('check').textContent='Leave out credentials, names, paths and links. Shared drafts and personal checks stay separate.';
el('send').textContent=selected?'Explain once':diagnosis?'Ask for a possible cause':data.review?'Request review once':'Ask once';
el('task').value=data.statement;el('sample').value=data.example;
if(data.tutor){
 el('check').textContent='Check the attached problem and example. Remove private details before approval.';
 el('source').setAttribute('aria-label','Entire C++ draft');
 const context=el('context');
 context.hidden=false;
 context.querySelector('label').textContent='Conversation and current question';
 el('note').rows=5;el('note').readOnly=true;
 el('note').value=[data.tutor.history,'Learner · '+data.tutor.question].filter(Boolean).join('\\n');
 el('send').textContent='Ask once';
}
if(diagnosis){el('task').readOnly=true;el('context').hidden=false;}
for(const row of data.scopes)el('scope').append(new Option(row.label));
function refresh(){el('source').value=data.scopes[el('scope').selectedIndex].code}
el('scope').onchange=refresh;refresh();
el('cancel').onclick=()=>api.postMessage({cancel:true});
document.onkeydown=e=>{if(e.key==='Escape')el('cancel').click()};
if(data.editing){
 el('model').textContent='Public practice · This Code window only';
 el('notice').textContent='Copy the visible problem prose, limits and sample from the browser. Exclude the editor, account and contest content. This does not contact a model.';
 el('excerpt').hidden=true;el('send').textContent='Keep for this task';
}
el('send').onclick=()=>{
 const statement=el('task').value, example=el('sample').value, note=el('note').value;
 const size=[...statement].length+(diagnosis&&note.trim()?[...'\\nLearner context · '+note].length:0);
 if(data.tutor){
   const {question,history}=data.tutor;
   const content=JSON.stringify({statement,code:data.scopes[0].code,example,history,question});
   if(!statement.trim()||size>6000||[...example].length>2000){
     el('error').textContent='Include up to 6,000 characters of the task and 2,000 of the example.';return}
   if(new TextEncoder().encode(content).length>28000){
     el('error').textContent='This request exceeds 28,000 encoded bytes. Shorten the task or example, or start a new conversation.';return}
 }else if(!selected&&!statement.trim()||size>3000||[...example].length>1000){
 el('error').textContent='Check the task and example. Limits are 3,000 and 1,000 characters. Only selection explanations may omit the task.';return}
 el('send').disabled=true;
 const approval={scope:el('scope').selectedIndex,statement,example};
 if(diagnosis)approval.note=note;
 api.postMessage(approval);
};
</script></body></html>`;
}
module.exports = {previewHtml};
