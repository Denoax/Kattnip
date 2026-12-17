'use strict';
let previousLink;
(() => {
const bridge = acquireVsCodeApi();
const $ = id => document.getElementById(id);
const find = s => document.querySelector(s);
const all = s => [...document.querySelectorAll(s)];
const still = matchMedia('(prefers-reduced-motion: reduce)');
const send = (action, args={}) => bridge.postMessage({type:'action',action,...args});
const paths = {
  profile:'M20 20q-1-6-8-6t-8 6M8 7a4 4 0 1 0 8 0 4 4 0 1 0-8 0Z',
  menu:'M4 8h16M4 16h16', out:'M5 19 19 5M6 5h13v13',close:'M5 5l14 14M5 19 19 5',
  play:'M6 4v16l13-8Z',tick:'m4 12 5 5L20 6',chev:'m7 10 5 5 5-5',arrow:'M3 12h18m-7-7 7 7-7 7',
  code:'m7 7-5 5 5 5m10-10 5 5-5 5M14 3l-4 18',file:'M5 3h9l5 5v13H5ZM14 3v6h5M9 13h6m-6 4h4',
  layer:'M2 8l10-5 10 5-10 5Zm0 5 10 5 10-5m-20 4 10 5 10-5',eye:'M2 12Q12-3 22 12 12 27 2 12ZM9 12a3 3 0 1 0 6 0 3 3 0 1 0-6 0',
  spark:'M10 3Q10 12 19 12 10 12 10 21 10 12 1 12 10 12 10 3ZM19 2v6m-3-3h6',
  sync:'M4 11a8 8 0 0 1 14-5l2 2m0-5v5h-5m5 5a8 8 0 0 1-14 5l-2-2m0 5v-5h5',
  stats:'M4 20V10m8 10V4m8 16v-7',send:'M3 9 21 3l-6 18-4-9ZM11 12 21 3',
  sliders:'M3 7h6m4 0h8M3 17h9m4 0h5M9 4v6m7 4v6',link:'M9 9 6 12a4 4 0 1 0 6 6l3-3m0 0 3-3a4 4 0 1 0-6-6L9 9m0 6 6-6',
  stop:'M5 5h14v14H5Z',plus:'M12 3v18M3 12h18'
};
function icon(name){
  const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg'),p=document.createElementNS(ns,'path');
  svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');
  p.setAttribute('d',paths[name]);svg.append(p);return svg;
}
function node(tag,cls='',text){
  const el=document.createElement(tag);
  if(cls)el.className=cls;
  if(text!==undefined)el.textContent=String(text);
  return el;
}
function button(label,action,symbol,cls='btn'){
  const b=node('button',cls);
  if(action)b.dataset.action=action;
  if(symbol)b.append(icon(symbol));
  b.append(label);return b;
}
all('[data-icon]').forEach(b=>b.append(icon(b.dataset.icon)));
KnNotices.texture($('dock'));
const liquid=window.KeLiquid($('liquid'));
const pet=window.KePet.mount(find('#helper canvas'),{trackPointer:false});
let cosmos,skyRenderer;
const dots=node('div','kn-dots');dots.setAttribute('aria-hidden','true');
$('sky').append(dots);
new ResizeObserver(([entry])=>document.body.style.setProperty('--foot',entry.target.offsetHeight+'px')).observe(find('footer'));
const panels=['work','judge','prefs'], main=$('main');
let drawerTween, opener, tabTween;
let tab='work', judgeKey, s, open=null, reviewed=new Set(), key='', previous='', hintTimer, lastSpot;
function notify(t){
  clearTimeout(hintTimer);$('toast').textContent=t;$('toast').hidden=false;
  hintTimer=setTimeout(()=>$('toast').hidden=true,2800);
}
function intro(){
  const {connected,notice='',account}=s, splash=$('splash');
  const link=s.connection||{}, paired=link.state==='paired';
  const screen=account?'account':link.open?link.state:connected?'choose':'welcome';
  const mode=[screen,!!s.browsing,account?.state,account?.step,account?.fallback,account?.present,account?.cleanup,account?.busy,account?.detail,s.dashboard?.key,account?.receipt,paired,s.problem?.source,
    JSON.stringify(account?.connectionInfo),JSON.stringify(s.versions)].join('/');
  if(splash.dataset.screen!==mode){
    const retained=account&&!account.busy&&(account.credentialsAccepted||s.dashboard?.profile||s.dashboard?.privateProfile)&&s.dashboard?.key&&splash.dataset.importKey===s.dashboard.key
      ?splash.querySelector('.kd-profile'):null;
    const activeImport=retained?.contains(document.activeElement)?document.activeElement:null;
    const scroll=main.scrollTop;
    splash.dataset.importKey=account&&!account.busy?s.dashboard?.key||'':'';
    splash.dataset.screen=mode;
    splash.dataset.mode=screen==='choose'?'true':'false';
    splash.replaceChildren();
    const accountLink=()=>button('Kattis account','account',null,'text');
    const primary=(title,action)=>button(title,action,null,'btn connect-local');
    const text=(title,action)=>button(title,action,null,'text');
    const title=t=>node('h1','',t), line=t=>node('p','link-step',t);
    const card=node('div','pair-welcome');
    const role=(label)=>{const message=node('div','pair-status',label);message.setAttribute('role','status');return message};
    function connectionDetails(){
      const details=node('details','account-setup connection-info');
      details.append(node('summary','','Connection details'));
      const status=account?.connectionInfo;
      if(status){
        details.append(line('Local · '+status.local),line('Kattis · '+status.authorization),
          line('Identity · '+status.identity),line('Profile · '+status.profile));
      }
      const versions=s.versions;
      if(versions){
        details.append(line('VS Code · '+versions.editor),line('Build · '+versions.build),
          line('Browser · '+versions.browser),line('Service · '+versions.service));
        if(versions.alignment==='different'){
          details.append(line(versions.browser===versions.service?
            'This window runs a different version. If you just updated Code, reload this window after saving your work.':
            'Versions differ. Check the installed extensions and service before pairing again.'));
        }
        details.append(text('Preview versions','versionPreview'));
        if(status)details.append(text('Preview sign-in report','accountDiagnostic'));
      }
      return details;
    }
    if(screen==='choose'&&paired&&s.dashboard){
      KattnipDashboard.render(splash,s,send);
      if(s.browsing)splash.append(text('Back','resumePractice'));
    } else if(screen==='choose'){
      const heading=title('Choose a');
      heading.append(' ',node('em','','problem.'));
      splash.append(heading,
        button('Choose problem','problem','layer','btn primary'),
        text(paired?'Manage connection':'Connect','connect'),accountLink());
    } else {
      splash.append(card);
      if(screen==='welcome'){
        card.classList.add('device-steps');
        const steps=node('ol','pair-progress');
        steps.append(node('li','','Open a public Kattis problem in Chromium and choose Pair browser in Kattnip.'),
          node('li','','Get a code here. Enter the eight digits in Chromium within 60 seconds.'));
        card.append(title('Pair browser and VS Code'),steps,primary('Get pairing code','connect'),
          line('Following tabs and signing in to Kattis are optional.'));
      } else if(screen==='waiting'){
        const digits=node('output','invite-digits');
        digits.setAttribute('aria-label','One-time pairing code');
        const clock=node('div','invite-time');
        clock.setAttribute('role','timer');
        card.append(title('Enter in Chromium'),line('Use this code in the Kattnip side panel.'),
          digits,clock,primary('Copy code','copyCode'),text('Cancel','cancelCode'),text('Browse Kattis','practiceList'));
      } else if(screen==='account'){
        const linked=account.verified||account.credentialsAccepted;
        const file=account.step==='file',error=['unverified','stale'].includes(account.state)&&!linked;
        const back=text(s.problem?'Return to problem':'Browse problems','closePair');
        card.classList.add('account021');
        const hidden=s.dashboard?.privateProfile;
        const handle=account.username&&!account.username.includes('@')?'@'+account.username:'Kattis account';
        const hasProfile=!!s.dashboard?.profile&&!hidden;
        if(!hasProfile||!account.verified)card.append(title(account.cleanup?'Finish disconnecting':
          account.verified?(hidden?'Private profile':handle):linked?'Account configured':file?'Choose your file':'Connect Kattis'));
        if(account.state==='unavailable'){
          card.append(role(account.detail||'Use a trusted local desktop window.'),back);
        }else if(account.busy){
          card.append(role(account.state==='verifying'?account.detail:'Continue in the VS Code prompt.'),node('progress',''),primary('Cancel','accountCancel'));
        }else if(account.cleanup){
          card.append(role(account.detail),primary('Retry disconnect','accountUnlink'),back);
        }else{
          if(!error&&/^(Connection cancelled\.|Disconnected\.)/.test(account.detail||''))card.append(role(account.detail));
          if(linked){
            card.append(role(account.verified?'Confirmed by Open Kattis':account.detail));
            if(account.configured)card.append(line('Configured as @'+account.configured));
            card.append(primary(s.problem?'Return to problem':'Choose a problem','closePair'));
          }else{
            if(error)card.append(role(account.detail));
            if(file){
              card.append(line('Download your personal configuration on Kattis, then select it here. Keep the file private.'),
                primary(account.present?'Use saved account':'Choose Kattis file',account.present?'accountConnect':'accountChoose'));
              if(account.present)card.append(text('Choose another file','accountChoose'));
              card.append(text('Get file on Kattis ↗','accountDownload'),text('Back','accountBack'));
            }else{
              if(account.present&&!error){
                card.append(line('Confirm your account privately in VS Code.'),primary('Use saved account','accountConnect'),
                  text('Choose another file','accountChoose'),text('Continue on Kattis','accountContinue'));
              }else{
                if(!error)card.append(line('Sign in on Kattis. Your password stays there.'));
                card.append(primary('Continue on Kattis','accountContinue'),text('I have a Kattis file','accountChoose'));
              }
            }
            if(account.fallback)card.append(line('Paired browser unavailable.'),text('Open in default browser ↗','openSetup'));
            if(s.problem?.source==='kattis'&&error)card.append(text('Open on Kattis ↗','statement'));
            if(!file)card.append(back);
          }
          if(linked&&!account.verified&&s.problem?.source==='kattis')card.append(text('Open on Kattis ↗','statement'));
          if(account.historyWarning)card.append(line(account.historyWarning));
          const section=node('details','account-setup');
          section.append(node('summary','','Troubleshoot'),text('Open official instructions ↗','openSetup'),
            text('Download in default browser ↗','personalConfiguration'),
            text('Manual recovery','accountManual'));
          if(!account.present||error)section.append(text('Use a saved account','accountConnect'));
          section.append(connectionDetails());
          if(retained){
            card.append(retained);
            if(activeImport)activeImport.focus({preventScroll:true});

          }else if(linked||s.dashboard?.profile||s.dashboard?.privateProfile)KattnipDashboard.profile(card,s,send);
          else{
            const copy=node('details','account-setup');
            copy.append(node('summary','','Use selected profile data'));
            KattnipDashboard.profile(copy,s,send);card.append(copy);
          }
          if(linked||account.quarantined||account.state==='stale'){
            const menu=node('details','account-setup');
            menu.append(node('summary','','Manage account'),text('Switch account','accountChoose'),
              text('Disconnect account','accountUnlink'));
            if(account.verified)menu.append(text('Renew session','accountRefresh'));
            card.append(menu);
          }
          card.append(section);
          if(s.problem?.source==='kattis'&&account.verified){
            const review=text('Review submission','accountReview');
            review.dataset.review='yes';card.append(review);
          }
        }
      } else if(screen==='paired'){
        card.append(title('Paired devices'),line('Unpair to stop browser access to this window. Your Kattis account stays separate.'),
          primary('Back','closePair'),text('Unpair devices','disconnect'),connectionDetails());
      } else{
        const [heading,detail]=({
          brave:['Begin in Chromium','Open a public Kattis problem. Choose Pair browser in Kattnip, then retry here.'],
          expired:['Code expired','Choose New code to try again.'],
          restarted:['Browser restarted','Choose New code to pair again.'],
          closed:['Connection closed','Choose New code to try again.'],
          locked:['Too many attempts','Choose New code to pair again.'],
          other:['Another window','Manage the connection in the other VS Code window or close it and retry in 12 seconds.'],
          limited:['Please wait','Try again in '+(link.seconds||60)+' seconds.'],
          setup:['Chromium setup needed','Repair the browser registration and restart the local service. '],
          error:['Local service unavailable','Start the Kattnip service, then retry.']
        })[screen] || ['Disconnected','Request a new code to try again.'];
        const retry=['brave','other','setup','error','limited'].includes(screen);
        card.append(title(heading),line(detail),primary(retry?'Retry':'New code',retry?'connect':'newCode'),text('Back','closePair'),connectionDetails());
      }
    }
    const message=node('div','fine message');
    message.setAttribute('role','status');splash.append(message);
    main.scrollTop=retained?scroll:0;
    // Repainting Cancel must never take focus from a native credential input.
    if(screen==='waiting'||(screen==='account'&&!activeImport&&!account.busy&&document.hasFocus()))
      find('#splash .connect-local')?.focus({preventScroll:true});
  }
  if(screen==='waiting'){
    find('#splash .invite-digits').textContent=link.code.slice(0,4)+' '+link.code.slice(4);
    find('#splash .invite-time').textContent=link.seconds+(link.seconds===1?' second left':' seconds left');
    find('#splash .connect-local').textContent=link.copied?'Copied':'Copy code';
  }
  const message=find('#splash .message');
  if(message.textContent!==notice)message.textContent=notice;
  if(screen==='welcome'&&notice)find('#splash .connect-local').textContent='Retry';
}
// Only a deliberate click or keyboard activation can produce sound.
// The stored view state contains this preference, never source text.
let audio, soundOn=bridge.getState?.()?.companionSound!==false;
function chirp(){
  if(!soundOn||!window.AudioContext||document.hidden)return;
  try {
    if(!audio || audio.state==='closed')audio=new AudioContext({latencyHint:'interactive'});
    if(audio.state==='suspended')audio.resume().catch(()=>{});
    // A quick contraction followed by an airier ascending water chirp.
    const now=audio.currentTime+.004;
    for(const [delay,hz,dip,high,volume] of [[0,310,146,525,.072],[.058,460,392,860,.031]]){
      const voice=audio.createOscillator(),gain=audio.createGain();
      const at=now+delay;
      voice.type='sine';
      voice.frequency.setValueAtTime(hz,at);
      voice.frequency.exponentialRampToValueAtTime(dip,at+.038);
      voice.frequency.exponentialRampToValueAtTime(high,at+.118);
      voice.frequency.exponentialRampToValueAtTime(high*.83,at+.166);
      gain.gain.setValueAtTime(.0001,at);
      gain.gain.exponentialRampToValueAtTime(volume,at+.018);
      gain.gain.exponentialRampToValueAtTime(volume*.79,at+.085);
      gain.gain.exponentialRampToValueAtTime(.0001,at+.172);
      voice.connect(gain).connect(audio.destination);
      voice.onended=()=>{voice.disconnect();gain.disconnect()};
      voice.start(at);voice.stop(at+.178);
    }
  } catch { /* Silent operation is supported by design. */ }
}
const sound=node('button','setting'),soundLabel=node('span','','Bubble sound');
sound.id='sound';
soundLabel.append(node('small','','Play a quiet squish when you tap the companion.'));
sound.append(soundLabel,node('i','switch'));
sound.setAttribute('aria-pressed',String(soundOn));
sound.onclick=()=>{
  soundOn=!soundOn;send('toggle',{key:'sound'});
  sound.setAttribute('aria-pressed',String(soundOn));
  bridge.setState?.({...bridge.getState?.(),companionSound:soundOn});
  if(soundOn)chirp();
  else if(audio&&audio.state!=='closed'){audio.close().catch(()=>{});audio=undefined}
};
const options=[
  ['liveChecks','Live checks','Run local tests after edits to the shared file.'],
  ['markers','Code markers','Highlight decisions in the editor.'],
  ['hover','Hover explanations','See reasoning directly on marked code.'],
  ['details','Math & resources','Show formulas, complexity and reading notes.'],
  ['pet','Show companion','Appears only when you ask for a Hint.'],
  ['ai','Enable coaching','Review each request before sending.']
];
for(const [k,label,caption] of options){
  if(k==='liveChecks')$('prefs').append(node('h3','','Checks and feedback'));
  if(k==='pet')$('prefs').append(node('h3','','Companion'),sound);
  if(k==='ai')$('prefs').append(node('h3','','Coaching'));
  const b=node('button','setting'),copy=node('span','',label);b.dataset.toggle=k;
  copy.append(node('small','',caption));b.append(copy,node('i','switch'));$('prefs').append(b);
}
const route=node('div','km-current');
const modelLabel=node('span',''),modelChange=button('Change','selectProvider',null,'text');
modelChange.setAttribute('aria-label','Change model');
route.append(modelLabel,modelChange);
$('prefs').append(route);
const flip=button('Companion on the left','flipSide',null,'setting');
flip.append(node('i','switch'));
function seat(left){
  document.body.classList.toggle('pet-left022',left);
  flip.setAttribute('aria-pressed',String(left));
}
function moveSeat(left){
  bridge.setState?.({...bridge.getState?.(),reverseSide:left});
  seat(left);
}
seat(bridge.getState?.()?.reverseSide===true);
flip.onclick=e=>{e.stopPropagation();moveSeat(flip.getAttribute('aria-pressed')!=='true')};
$('prefs').querySelector('[data-toggle=pet]').after(flip);
const modelPicker=window.KeModels($('prefs'),choice=>send('chooseModel',choice));
$('prefs').append(button('VS Code settings','settings','out','text'));
$('live').append('Live',node('i','switch'));
$('live').title='Run local checks automatically after edits';
function judge(){
  const j=$('judge'),sub=s.submission,p=s.problem,available=p.source==='kattis';
  if(s.challenge){j.replaceChildren();judgeKey='';return}
  const nextKey=JSON.stringify([s.identity?.reviewReason,s.attemptName,s.identity?.observation,s.identity?.verified,s.identity?.busy,s.identity?.username,sub,p,s.file,s.bound,s.dirty,s.revision]);
  if(judgeKey===nextKey)return;
  judgeKey=nextKey;
  j.replaceChildren();
  if(sub){
    j.append(node('div','eyebrow',sub.slug+'  ·  '+(sub.id?'#'+sub.id:'Review')),
      node('h2','',sub.status),node('p','',sub.detail||''));
    if(sub.sha256)j.append(node('small','fine','Submitted revision '+sub.sha256.slice(0,12)));
    if(sub.diagnostic)j.append(node('pre','answer',sub.diagnostic));
    if(sub.id)j.append(button('Open official receipt','openReceipt','out','text'));
    else if(sub.url)j.append(button('Check my submissions','openReceipt','out','text'));
    if(sub.id&&(!sub.final||sub.provenance!=='official')){
      j.append(button(sub.final?'Reimport a result':'Import a result','importVerdict',null,'text'));
      if(sub.manualOnly||sub.provenance==='user')j.append(node('p','fine','Manual result only. Open the saved C++ draft for this receipt. Import checks its digest locally and previews the JSON format.'));
    }
    if(sub.busy||s.identity?.busy)j.append(node('progress'),button('Stop request','accountCancel',null,'text'));
    if(sub.id&&!sub.final&&!sub.manualOnly){const b=button('Refresh verdict','verdict','sync','text');b.disabled=!!sub.busy;j.append(b)}
  }
  if(!available){
    j.append(node('h2','','Choose a Kattis problem'),node('p','','Open a public problem to review a submission in VS Code.'),button('Choose problem','problem','layer'));
    return;
  }
  if(!sub){
    j.append(node('h2','','Submit to Kattis'));
    if(!s.identity?.observation&&s.bound&&!s.dirty&&s.revision)
      j.append(button('Import local failure','importObservation',null,'text'));
  }
  j.append(button('Kattis account','account',null,'text'));
  const meta=node('div','meta');
  for(const [k,v] of [['Destination','open.kattis.com'],['Account',s.identity?.verified?s.identity.username:'Identity unverified'],['Problem',p.slug],['Language','C++'],['Source',s.attemptName||s.file||'No linked draft'],['Revision',s.dirty?'Sync pending':s.revision?.sha256.slice(0,12)||'—']]){
    const row=node('div');row.append(node('span','',k),node('b','',v));meta.append(row);
  }
  j.append(meta);
  const direct=button('Review direct upload','submitDirect','send','btn primary hot');
  direct.disabled=!!(s.identity?.busy||sub?.busy||s.identity?.reviewReason&&!s.identity?.uploadReady&&s.identity?.state!=='stale');
  j.append(direct,node('p','fine',s.identity?.reviewReason||'Review the exact file and destination before confirming one upload.'));
  const b=button('Open on Kattis','submit','out','text');
  b.disabled=!!(s.identity?.busy||sub?.busy);
  j.append(b,node('p','fine','Opens Edit & Submit in your browser. No code sent.'));
  if(!s.bound&&s.attempt)j.append(button('Review live sharing','bind',null,'text'));
  if(s.classroomOpen)j.append(button('Return to draft','returnDraft',null,'text'));
  else if(!s.bound&&!s.attempt)j.append(s.candidateFile?button('Use '+s.candidateFile,'useFile','plus','text'):button('Start a draft','draft','plus','text'));
}
// The reserved track runs across the sidebar. Top-to-bottom editor positions
// map along the track towards the editor edge. No workbench pixels are read.
const berth=$('berth'),bubble=$('helper');
const clamp=(n,min,max)=>Math.min(max,Math.max(min,n));
function clearMotion(){pet.lookAt(null);pet.setState('idle')}
function syncCompanion(){
  const visible=tab==='work'&&!!s.settings.pet&&s.emerged&&!s.tutor?.anchored&&!!s.problem&&!s.account&&!s.connection?.open;
  const entering=bubble.hidden&&visible;
  berth.hidden=!visible;
  document.body.classList.toggle('pet-active022',visible);
  flip.disabled=!s.settings.pet;
  bubble.hidden=!visible;
  if(entering&&document.activeElement===$('ask')&&$('ask').matches(':focus-visible')){
    bubble.focus({preventScroll:true});
  }
  if(!visible){bubble.getAnimations?.().forEach(a=>a.cancel())}
  else if(entering&&!still.matches&&bubble.animate){
    const from=$('ask').getBoundingClientRect(),to=bubble.getBoundingClientRect();
    if(from.width&&to.width){
      const dx=from.x+from.width/2-to.x-to.width/2,dy=from.y+from.height/2-to.y-to.height/2;
      bubble.animate([{transform:'translate('+dx+'px,'+dy+'px) scale(.24,.36)'},
        {offset:.7,transform:'translate('+(dx*.07)+'px,'+(dy*.025)+'px) scale(.9,1.1)'},
        {offset:.87,transform:'scale(1.1,.86)'},{transform:'none'}],{duration:365,easing:'ease-out'});
    }
  }
  soundOn=s.settings.sound??soundOn;
  sound.setAttribute('aria-pressed',String(soundOn));
  if(!visible){clearMotion();return}
  pet.setState(s.tutor?.busy?'thinking':s.tutor?.expanded?'inspect':'idle');
}
let drag,dragged=false;
bubble.onpointerdown=e=>{
  if(!e.isPrimary||e.button!==0)return;
  pet.press();drag={id:e.pointerId,x:e.clientX};dragged=false;
  bubble.setPointerCapture(e.pointerId);
};
bubble.onpointermove=e=>{
  if(!drag||drag.id!==e.pointerId)return;
  if(Math.abs(e.clientX-drag.x)>5)dragged=true;
  if(dragged)seat(e.clientX<innerWidth/2);
};
bubble.onpointerup=e=>{
  if(drag?.id!==e.pointerId)return;
  if(dragged)moveSeat(e.clientX<innerWidth/2);
  drag=undefined;pet.release();
};
bubble.onpointercancel=bubble.onlostpointercapture=()=>{
  if(!drag)return;
  drag=undefined;pet.release();seat(bridge.getState?.()?.reverseSide===true);
};
bubble.onclick=e=>{
  if(dragged&&e.detail){dragged=false;return}
  pet.squish();send('tutorShow');chirp();
};
document.addEventListener('visibilitychange',()=>{if(document.hidden)clearMotion();else if(s)syncCompanion()});

function spot(marker){
  const id=marker?.line&&s.settings.markers?marker.id:undefined;
  if(id!==lastSpot){send('spot',{id});lastSpot=id}
}
function progress(){
  const n=s.markers.length;
  const count=s.markers.filter(m=>reviewed.has(m.id)).length;
  $('tally').textContent=count?count+' / '+n:'';
  $('tally').setAttribute('aria-label',count+' of '+n+' suggestions reviewed');
}

function expand(id){
  open=id===open?null:id;
  all('.task').forEach(t=>{
    const on=t.dataset.id===open;t.classList.toggle('expanded',on);
    t.querySelector('.open').setAttribute('aria-expanded',String(on));
    t.querySelector('.body').inert=!on;
  });
}
function task(m,i){
  const t=node('div','task'),row=node('div','top'),mark=node('button','mark'),circle=node('span');
  const b=node('button','open'),copy=node('span','copy'),wrap=node('div','body'),inside=node('div'),exp=node('div','explanation');
  t.dataset.id=m.id;circle.append(icon('tick'));mark.append(circle);
  function checked(){
    const on=reviewed.has(m.id);
    t.classList.toggle('done',on);mark.setAttribute('aria-pressed',String(on));
    mark.setAttribute('aria-label',(on?'Undo review of ':'Mark reviewed · ')+m.title);
    mark.title=on?'Undo review':'Mark reviewed';
  }
  checked();
  mark.onclick=()=>{
    const add=!reviewed.has(m.id);if(add)reviewed.add(m.id);else reviewed.delete(m.id);
    checked();progress();
  };
  copy.append(node('b','',m.title));b.append(copy);b.title=m.kind;
  if(m.line){
    const line=node('span','line-tag','L'+m.line);
    line.setAttribute('aria-hidden','true');
    b.append(line);
    b.setAttribute('aria-label',m.title+' · Line '+m.line);
  }
  b.append(icon('chev'));
  wrap.id='why-'+i;b.setAttribute('aria-controls',wrap.id);
  b.onclick=()=>expand(m.id);
  exp.append(node('div','eyebrow',m.kind));
  if(m.excerpt){
    const ex=node('code','excerpt'),{before,token,after}=m.excerpt;
    ex.append((before.length>=42?'…':'')+before.trimStart(),node('mark','',token+(token.length>=65?'…':'')),after.trimEnd()+(after.length>=42?'…':''));exp.append(ex);
  }
  for(const field of ['why','question','math','resource','detail'])if(m[field])
    exp.append(node(field==='detail'?'pre':'p',field,m[field]));
  const links=node('div','links');
  if(m.line){const jump=button('Line '+m.line,'jump','arrow','text');jump.dataset.id=m.id;links.append(jump)}
  if(m.detail)links.append(button('Full report','review','out','text'));
  if(links.childElementCount)exp.append(links);
  inside.append(exp);wrap.append(inside);row.append(mark,b);t.append(row,wrap);
  t.onpointerenter=t.onfocusin=()=>spot(m);
  t.onpointerleave=()=>spot();t.onfocusout=e=>{if(!t.contains(e.relatedTarget))spot()};
  return t;
}
function review(){
  const revision=s.problem.source+'/'+s.problem.slug+'/'+(s.revision?.sha256||'');
  const signature=JSON.stringify([revision,s.markers,s.bound,s.dirty,s.checking]);
  if(previous===signature)return;
  previous=signature;
  if(revision!==key){key=revision;open=null;reviewed.clear();spot()}
  const markers=s.bound&&!s.dirty&&!s.checking?s.markers:[];
  find('.review').hidden=!markers.length;
  $('list').replaceChildren(...markers.map(task));
  const last=open;open=null;expand(last);progress();
}
// Only measured evidence enters this section. Model responses never affect it.
function reading(){
  const a=s.bound&&!s.dirty&&!s.checking?s.score:null;
  const rail=$('rail'),reading=$('reading'),delta=$('delta'),tip=$('tip');
  const personal=s.problem.source==='kattis';
  const label=s.sampleSuite?'Published samples':personal?'Saved cases':'Local checks';
  $('current').hidden=!s.bound;
  $('summary').hidden=personal||!a&&!s.dirty&&!s.checking;
  rail.hidden=!a;find('.flow').hidden=!a;tip.hidden=personal;
  reading.disabled=!a;reading.replaceChildren();delta.replaceChildren();tip.replaceChildren();
  liquid(a?a.passed/a.total:null);
  if(!a){
    rail.removeAttribute('aria-valuenow');rail.removeAttribute('aria-valuemax');rail.removeAttribute('aria-valuetext');
    rail.title=reading.title='';
    if(s.dirty||s.checking){
      reading.append(node('strong','',s.dirty?'Editing…':'Checking…'));
      delta.textContent=s.dirty?'Previous results cleared':'Running '+label.toLowerCase();
    }
    return;
  }
  reading.append(node('strong','',a.passed+' / '+a.total),node('small','','passed'));
  rail.setAttribute('aria-valuemax',String(a.total));rail.setAttribute('aria-valuenow',String(a.passed));
  rail.title=reading.title=label+' · '+a.passed+' of '+a.total+' passed';
  rail.setAttribute('aria-valuetext',rail.title);
  delta.append(label+(personal?' · last run':''));
  if(a.delta!=null)delta.append(node('b','',(a.delta>0?' +':' ')+a.delta),' since last run');
  if(a.passed===a.total){
    tip.append(node('p','pass',s.sampleSuite?'Published samples passed locally.':personal?'Your saved cases passed.':'All local checks passed.'));
    tip.append(node('small','fine','Unseen cases remain unknown.'));
  }else{
    const failed=node('dl','evidence');
    // Older host snapshots use a plain-text diagnostic. Prefer the typed
    // witness to keep user case text distinct from labels.
    const text=(a.detail||'').match(/(?:^|\n)Input\n([\s\S]*?)\nExpected ([\s\S]*?)\nObserved ([\s\S]*?)\n\n/);
    const witness=a.witness||(text&&{input:text[1],expected:text[2],observed:text[3]});
    if(witness){
      for(const [field,title] of [['input','Input'],['expected','Expected'],['observed','Observed']]){
        const row=node('div',field),value=String(witness[field]??'');
        row.append(node('dt','',title),node('dd','',value||'Empty'));
        failed.append(row);
      }
      tip.append(failed);
    }
  }
  tip.append(button('Full report','review','out','text'));
}
let coachKey;
function guidance(){
  const c=s.coach||{},panel=$('coach');
  const next=JSON.stringify([s.identity?.observation,c.busy,c.text,c.step,c.mode,c.line,c.error,c.canReview,c.canRewrite,c.canCompare,
    c.selection,c.more,c.canDiagnose,c.canReproduce,c.localEvidence,s.bound,s.dirty,s.revision?.sha256,s.settings.ai]);
  if(next===coachKey)return;
  coachKey=next;panel.replaceChildren();
  panel.hidden=true;
  if((!s.bound||s.dirty)&&!c.error&&!c.text&&!c.busy&&!c.localEvidence&&!c.canDiagnose&&!c.canReproduce)return;
  const add=(label,action)=>panel.append(button(label,action,null,'text'));
  const observation=s.identity?.observation;
  if(observation){
    panel.append(node('h2','',observation.status),node('small','fine',
      'Local report · '+observation.slug+' · '+observation.sha256.slice(0,12)+(observation.earlier?' · Earlier revision':'')),
      node('p','',observation.detail));
    if(observation.diagnostic)panel.append(node('pre','answer',observation.diagnostic));
    add('Clear report','clearObservation');
  }
  if(c.busy){
    panel.append(node('p','',c.mode==='review'?'Reviewing this revision…':'Reading your example…'));
    add('Cancel','coachCancel');
  }else if(c.error){
    panel.append(node('p','',c.error));add('Dismiss','coachHide');
  }else if(c.text){
    const title=c.mode==='selection'?'Your selection':c.mode==='diagnosis'?'Submission diagnosis':c.mode==='review'?'Solution review':c.step===3?'Reasoning':c.step===2?'Prediction':'Question';
    panel.append(node('h2','',title));
    if(c.selection)panel.append(node('pre','answer',c.selection));
    panel.append(node('p','answer',c.text));
    if(Number.isInteger(c.line)&&c.line>0)add('Go to line '+c.line,'coachJump');
    if(c.more)add(c.mode==='selection'?(c.step===1?'Why and cost':'Try an experiment'):c.mode==='diagnosis'?'Explore the cause':'Next hint','coachNext');
    add('Hide guidance','coachHide');
  }else if(c.canReview)add('Review my solution','coachReview');
  if(c.localEvidence)panel.append(node('p','answer',c.localEvidence));
  if(!c.busy&&c.canDiagnose)add('Why did this fail?','coachDiagnosis');
  if(!c.busy&&c.canReproduce)add('Reproduce locally','coachReproduce');
  if(!c.busy&&c.canRewrite)add('Start separate attempt','coachRewrite');
  if(!c.busy&&c.canCompare)add('Compare checks','coachCompare');
  panel.hidden=!panel.childElementCount;
  // The latest guidance is the only open explanation. Keep focus in Code
  // and retain the scroll position when unrelated editor events arrive.
  if(!panel.hidden&&tab==='work'){
    if(open&&c.text)expand(null);
    if(c.text||c.busy||c.error||observation)panel.scrollIntoView({block:'nearest'});
  }
}
let chatKey='',chatSession;
function conversation(){
  const c=s.tutor||{},root=$('chat017'),key=JSON.stringify(c);
  if(key===chatKey)return;
  const old=root.querySelector('textarea');
  const keep=old&&c.session&&c.session===chatSession&&c.visible&&!c.busy?old.value:null;
  chatSession=c.session;
  const first=root.hidden&&!c.busy;
  const ownedFocus=root.contains(document.activeElement);
  const returnFocus=ownedFocus&&document.activeElement.dataset.action==='dismissPet';
  chatKey=key;
  root.replaceChildren();root.hidden=!c.visible&&!c.error;
  if(root.hidden){
    if(returnFocus)requestAnimationFrame(()=>{
      const target=$('ask');
      if(root.hidden&&document.activeElement===document.body&&tab==='work'&&!target.hidden&&!target.disabled)target.focus();
    });
    return;
  }
  const head=node('div','review-head');
  head.append(node('h2','',c.busy?(c.phase==='sending'?'Working…':'Review request'):'Hint'),button(c.busy?'Cancel':'Dismiss',c.busy?'tutorCancel':'dismissPet',null,'text'));
  root.append(head);
  if(c.busy){
    const status=node('p','',c.phase==='sending'?'Waiting for the approved response.':'Review your draft, question and destination in Code. Nothing sent yet.');
    status.setAttribute('role','status');
    if(c.question)root.append(node('p','question017',c.question));
    root.append(status);
  }
  if((c.busy||c.error)&&ownedFocus)head.querySelector('button').focus();
  if(!c.expanded&&!c.busy&&c.visible){
    root.hidden=true;return;
  }


  if(c.error)root.append(node('p','fine',c.error));
  if(c.bytes)root.append(node('small','fine',(s.bound?'Shared draft':'Private draft')+(c.anchored?' · measured difference':'')));
  const previous=node('details','previous020');
  previous.append(node('summary','','Previous questions'));
  const messages=c.messages||[];
  if(messages.length>2||c.busy&&messages.length){
    for(const m of (c.busy?messages:messages.slice(0,-2)))previous.append(node('p',m.role==='user'?'question017':'',m.text));
    root.append(previous);
  }
  if(!c.busy)for(const m of messages.slice(-2)){
    root.append(node('p',m.role==='user'?'question017':'',m.text));
  }
  if(!c.busy&&c.text&&!c.messages?.some(m=>m.text===c.text))root.append(node('p','',c.text));
  for(const [index,f] of (c.findings||[]).entries()){
    const b=button('Line '+f.line+' · '+f.confidence,null,null,'text');
    b.onclick=()=>send('tutorReveal',{index});root.append(b,node('pre','answer',f.excerpt));
  }
  if(c.classroom)root.append(button('Classroom','classroom',null,'text'));
  if(!c.busy&&c.visible){
    const form=node('form'),input=node('textarea'),go=button('Ask',null,null,'btn');
    input.rows=2;input.maxLength=1200;input.placeholder='Ask about this draft';input.setAttribute('aria-label',input.placeholder);
    go.type='submit';
    form.onsubmit=e=>{e.preventDefault();const text=input.value.trim();if(text)send('tutorAsk',{text})};
    input.onkeydown=e=>{
      if(e.key==='Enter'&&!e.isComposing&&!e.shiftKey){e.preventDefault();form.requestSubmit()}
    };
    input.value=keep??c.unsent??'';
    form.append(input,go);root.append(form);
    const reply=root.querySelector('p:not(.question017)');
    if(reply)reply.setAttribute('role','status');
    requestAnimationFrame(()=>{
      if(!input.isConnected||root.hidden||tab!=='work')return;
      input.focus({preventScroll:true});
      const viewport=main.getBoundingClientRect(), box=form.getBoundingClientRect();
      if(box.bottom>viewport.bottom||box.top<viewport.top)
        form.scrollIntoView({block:'nearest',behavior:'instant'});
    });
  }
  if(first&&tab==='work')root.scrollIntoView({block:'nearest'});
}
function tools(){
  const foot=find('footer'),notice=$('note');
  foot.hidden=!(s.connected&&s.problem);
  notice.textContent=s.notice||'';
  const work=tab==='work'&&s.connected&&!!s.problem;
  const enabled=work&&!s.classroomOpen, linked=enabled&&s.bound;
  find('#tools [data-action=returnDraft]').hidden=!work||!s.classroomOpen;
  const check=find('#tools [data-action=check]');
  const publicTask=s.problem.source==='kattis';
  check.hidden=!linked&&!(publicTask&&enabled&&s.attempt)||!!s.differentFile||!!s.challenge?.expired;
  check.disabled=!!s.checkBlocked||(!publicTask&&s.dirty)||!!s.checking;
  check.title=s.checkBlocked||'';
  check.setAttribute('aria-describedby','checkIssue');
  find('#tools [data-action=cancelCheck]').hidden=!(publicTask&&enabled&&s.checking);
  check.textContent=s.checking?'Checking…':'Run checks';
  const use=find('#tools [data-action=useFile]');
  use.hidden=!enabled||s.bound||!s.candidateFile||!!s.challenge;
  use.textContent=s.candidateFile?'Use '+s.candidateFile:'Use file';
  use.title='Link privately. No sharing or edits.';
  const draft=find('#tools [data-action=draft]');
  draft.hidden=!enabled||s.bound||s.attempt||!!s.challenge;
  draft.classList.toggle('primary',use.hidden);
  draft.textContent=use.hidden?'Start a draft':'New draft';
  draft.title=s.destination?'Save in '+s.destination:'Choose a default folder for C++ drafts';
  draft.disabled=!!s.preparing||publicTask&&!s.reader?.hash;
  const ask=$('ask');
  ask.hidden=!enabled||s.challenge?.expired||!s.settings.pet||!s.attempt||!!s.tutor?.busy&&s.companion?.mode!=='starting';
  ask.disabled=!!s.tutor?.busy;
  ask.textContent='Hint';
  ask.title='Preview the entire current C++ draft';
  foot.hidden=!work&&!notice.textContent;
}
function select(name,animate=true){
  if(!panels.includes(name))return;
  const changed=tab!==name;tab=name;
  panels.forEach(x=>$(x).hidden=x!==tab);
  $('back').hidden=tab==='work';
  $('ownership').hidden=!(s.bound||s.attempt&&!s.challenge)||tab!=='work';
  $('stop').hidden=!s.bound;
  $('goal').hidden=tab!=='work'||!$('goal').textContent;
  if(changed){
    spot();main.scrollTop=0;tabTween?.cancel();syncCompanion(true);
    if(animate&&!still.matches)tabTween=$(tab).animate([{opacity:.3,transform:'translateY(7px)'},{opacity:1,transform:'none'}],{duration:190});
    if(animate)($('back').hidden?$('problem'):$('back')).focus({preventScroll:true});
  }
  tools();
}
// Only inert text and host-validated inline PNGs. Keep selection and scroll
// stable while the cursor, diagnostics and local judge update the view.
window.KnReader.copy($('reader'));
function statementView(){
  const reader=$('reader'),data=s.reader;
  reader.hidden=s.problem.source!=='kattis';
  const key=reader.hidden?'':JSON.stringify([s.problem.url,data?.selection,data?.hash,data?.reason,data?.pending,data?.reason===s.checkIssue]);
  if(reader.dataset.key===key)return;
  reader.dataset.key=key;
  reader.replaceChildren();
  if(reader.hidden)return;
  if(!data?.hash&&!s.challenge?.loaded){
    reader.append(node('p','fine',data?.pending?'Reading public statement…':data?.reason||'Statement unavailable. Open the problem on Kattis.'));
    return;
  }
  const meta=node('dl','metadata');
  for(const entry of data.metadata){
    const row=node('div');
    row.append(node('dt','',entry.label),node('dd','',entry.value));meta.append(row);
  }
  reader.append(meta);
  for(const block of data.blocks)window.KnReader.block(reader,block);
  for(const sample of data.samples){
    reader.append(node('h2','',sample.label));
    const pair=node('div','pair');
    for(const [title,value] of [['Input',sample.input],['Output',sample.expected]]){
      const field=node('div');
      field.append(node('h3','',title),value===''?node('p','fine',/input/i.test(title)?'Empty input':'Empty output'):node('pre','',value));
      pair.append(field);
    }
    reader.append(pair);
  }
  if(data.reason&&data.reason!==s.checkIssue)reader.append(node('p','fine',data.reason));
  if(!s.challenge&&!data.samples.length)reader.append(button('Add or run personal cases','cases',null,'text'));
}
let resultKey='';
function checkResult(){
  const root=$('result017'),r=s.localReport;
  const key=JSON.stringify([s.problem.slug,s.checking,!!s.bound,s.dirty,r]);
  if(resultKey===key)return;
  resultKey=key;root.replaceChildren();
  root.hidden=!r||s.checking||s.problem.source!=='kattis';
  if(root.hidden)return;
  root.append(node('h2','',r.label));
  const pair=r.difference;
  if(pair){
    const layout=r.method==='layout';
    const normalize=text=>layout?Array.from(text.replaceAll('\r\n','\n').replace(/\n$/,'')):text.match(/\S+/gu)||[];
    const a=normalize(pair.expected),b=normalize(pair.actual);
    let i=0;while(i<a.length&&a[i]===b[i])i++;
    const where=i===a.length&&i===b.length?'Run stopped':(layout?'Character ':'Token ')+(i+1)+' differs';
    root.append(node('p','issue022',(r.caseName?r.caseName+' · ':'')+where));
    for(const [title,text,tokens] of [['Expected',pair.expected,a],['Actual',pair.actual,b]]){
      const pre=node('pre','sample022');
      pre.tabIndex=0;pre.setAttribute('aria-label',title);
      const at=layout?tokens.slice(0,i).join('').length:[...text.matchAll(/\S+/gu)][i]?.index;
      if(text==='')pre.textContent='(empty output)';
      else if(at!==undefined&&i<tokens.length){
        const end=at+tokens[i].length;
        pre.append(document.createTextNode(text.slice(0,at)),node('mark','',text.slice(at,end)),document.createTextNode(text.slice(end)));
      }else pre.textContent=text;
      root.append(node('h3','',title),pre);
    }
  }
  if(!pair&&r.detail&&r.detail.length<=160)root.append(node('p','',r.detail));
  else if(r.detail){
    const details=node('details','report022'),full=node('pre','sample022',r.detail);
    full.tabIndex=0;full.setAttribute('aria-label','Local check report');
    details.append(node('summary','','Local check details'),full);
    root.append(details);
  }
  root.append(button('Full report','review','out','text'));
  if(!s.tutor?.expanded)main.scrollTop=0;
}
let lesson;
function syncLesson(s){
  const root=$('tutorial018'),state=s.lesson;
  const visible=state&&!state.paused&&!s.challenge&&!s.account&&!s.connection?.open;
  root.hidden=!visible;
  for(const n of [main,find('footer'),berth])n.inert=!!visible;
  document.body.classList.toggle('tutorial018',!!visible);
  if(!visible){lesson?.dispose();lesson=null;return}
  if(!lesson)lesson=KnLesson.mount(root,{state,save:state=>send('lessonSave',{state}),pause:()=>send('lessonPause')});
  else lesson.update(state);
}
let returnView;
function render(next){
  const reveal=next.problem?.source==='kattis'&&tab==='work'&&
    (next.checking&&!s?.checking||next.checkIssue&&s?.checkIssue!==next.checkIssue);

  const reset=next.problem?.slug!==s?.problem?.slug||next.problem?.source!==s?.problem?.source||next.connected!==s?.connected||next.file!==s?.file;
  if(reset)returnView=undefined;
  if(!reset&&next.account&&!s?.account&&s?.problem){
    const selection=window.getSelection();
    const range=selection?.rangeCount&&$('reader').contains(selection.anchorNode)?selection.getRangeAt(0).cloneRange():null;
    returnView={scroll:main.scrollTop,range};
  }
  const focus=document.activeElement,action=focus?.dataset.action;
  if(s&&(s.dashboard?.key!==next.dashboard?.key||!!s.challenge!==!!next.challenge)){
    closeMenu();$('drawer').replaceChildren();$('splash').replaceChildren();delete $('splash').dataset.screen;
  }
  if(s && (s.identity?.state!==next.identity?.state||s.identity?.username!==next.identity?.username||
    s.identity?.verified!==next.identity?.verified||s.identity?.profile?.url!==next.identity?.profile?.url||
    s.settings.pet!==next.settings.pet||s.companion?.mode!==next.companion?.mode))closeMenu();
  const newReport=next.identity?.observation&&!s?.identity?.observation;
  s=next;
  syncLesson(s);
  if(newReport)select('work');
  const home=!!s.account||!!s.connection?.open||!s.connected||!s.problem;
  if(s.connection?.state!==previousLink){
    previousLink=s.connection?.state;
    $('link-announcement').textContent=previousLink==='paired'?'Browser connected':previousLink==='offline'?'Disconnected':'';
  }
  const paired=s.connection?.state==='paired';
  document.body.classList.toggle('linked',paired);document.body.classList.toggle('intro',home);
  const runner=$('runnerStatus');
  if(runner){
    runner.hidden=s.runnerReady!==false;
    runner.textContent=runner.hidden?'':'Isolated runner unavailable at connection. Check the service and reconnect. No solution has been graded.';
  }
  bubble.title='Click me to ask me anything';
  bubble.setAttribute('aria-label','Open Hint conversation');
  $('splash').hidden=!home;$('desk').hidden=home;
  document.body.classList.toggle('public-task',!home&&s.problem.source==='kattis');
  if(home&&!s.account){$('reader').replaceChildren();delete $('reader').dataset.key}
  if(reset){main.scrollTop=0;previous='';coachKey='';tab='work';closeMenu();spot()}
  const m=s.models,ready=s.connected&&s.settings.ai&&m?.enabled;
  const desc=KattnipRoute(m);
  modelLabel.textContent=!s.settings.ai?'Coaching off':!s.connected?'Pair devices first':ready?
    [desc.name,s.modelChoice?.model||m.model,desc.cost].filter(Boolean).join(' · '):
    m===null?'Checking model…':'No model connected';
  modelChange.disabled=!s.connected||m===null;
  modelPicker.update(ready?m:undefined,s.modelChoice);
  for(const b of all('[data-toggle]'))b.setAttribute('aria-pressed',String(s.settings[b.dataset.toggle]));
  const pairing=!!(home&&(!s.connected||s.connection?.open)&&!s.account);
  const welcome=pairing&&(s.connection?.open?s.connection.state==='welcome':!s.connected);
  const showDots=pairing&&!welcome;
  dots.hidden=!showDots;$('galaxy').hidden=showDots;
  document.body.classList.toggle('pairing',pairing);
  document.body.classList.toggle('welcome',welcome);
  const renderer=showDots?null:welcome?window.KeWelcome013:window.KeCosmos;
  if(renderer!==skyRenderer){
    cosmos?.();skyRenderer=renderer;
    cosmos=renderer?.mount($('galaxy'),{small:true,x:.5,y:.56});
  }
  $('statement').hidden=!!s.challenge;
  if(home){if(!s.account){$('chat017').replaceChildren();chatKey=''}intro();find('footer').hidden=true;liquid(null)}
  else{
    $('problem').textContent=s.problem.title;
    $('goal').textContent=s.problem.goal||'';
    const actual=s.problem.source==='kattis';
    $('problem').dataset.action=actual?'statement':'problem';
    $('problem').disabled=!!s.challenge;
    $('problem').title=s.challenge?'Timed challenge':actual?'Open on Kattis':'Choose a problem';
    const clock=$('clock017');clock.hidden=!s.challenge;
    find('#clock017 time').textContent=s.challenge?.time||'';
    find('#clock017 [data-action=challengeRetry]').hidden=s.challenge?.loaded||s.preparing||!s.challenge||s.challenge.expired;
    find('#clock017 [data-action=challengeEnd]').textContent=s.challenge?.expired?'Reveal':'End & reveal';
    checkResult();
    conversation();

    const issue=s.checking||s.localReport?'':s.candidateFile?'Link this file privately to run checks.':
      actual&&!s.attempt&&!s.bound&&!s.challenge?'Open a saved C++ file or start a draft.':s.checkBlocked||s.checkIssue||'';
    $('checkIssue').hidden=!issue;
    $('checkIssue').textContent=issue;
    statementView();
    const file=$('file');
    const name=s.file||s.attemptName||'';
    file.replaceChildren(node('span','',name),node('b','',s.bound?s.dirty?'Sync pending':'Shared':s.editedPrivately?'Private · edited':'Private'));
    file.disabled=!s.bound;
    file.title=s.bound?name+' · Inspect current revision':'Only this window uses '+name;
    const scope=$('scope');
    scope.replaceChildren();
    scope.hidden=s.bound||actual||s.attempt;
    if(!scope.hidden){
      if(s.candidateFile)scope.append(node('strong','filename',s.candidateFile));
      scope.append(node('p','',s.candidateFile?'Only this file will sync with paired clients on this computer.':'Start a saved C++ draft. Sharing is optional.'));
      if(s.candidateFile)scope.append(button('Start a draft instead','draft',null,'text'));
      if(s.revision)scope.append(button('Open shared copy','pull',null,'text'));
    }
    if(reveal&&!s.checking)main.scrollTop=0;
    reading();review();judge();select(tab,false);guidance();
  }
  if(!home&&returnView){
    const {scroll,range}=returnView;returnView=undefined;
    main.scrollTop=scroll;
    if(range&&$('reader').contains(range.commonAncestorContainer)){
      const current=window.getSelection();current.removeAllRanges();current.addRange(range);
    }
  }
  syncCompanion(reset);
  if(!reset&&action&&!focus.isConnected&&document.hasFocus()){
    const target=all('[data-action]').find(b=>b.dataset.action===action&&b.offsetWidth&&!b.disabled);
    target?.focus({preventScroll:true});
  }
}

// Start a reversal at its displayed position. Canceling first would reveal
// the opposite endpoint for one frame and restart the entire slide.
function slide(d,closing){
  const x=d.hidden?-d.offsetWidth:d.getBoundingClientRect().left;
  const from=d.hidden?null:x;
  drawerTween?.cancel();drawerTween=null;
  d.hidden=false;
  const width=d.offsetWidth;
  const start=from??-width, end=closing?-width:0;
  const fraction=Math.min(1,Math.abs(end-start)/Math.max(1,width));
  if(still.matches||fraction<.005){d.hidden=closing;return}
  drawerTween=d.animate([{transform:'translateX('+start+'px)'},{transform:'translateX('+end+'px)'}],
    {duration:(closing?182:195)*Math.sqrt(fraction),easing:closing?'cubic-bezier(.45,0,.25,1)':'cubic-bezier(.17,.85,.24,1)'});
  drawerTween.onfinish=e=>{
    if(e.target!==drawerTween)return;
    d.hidden=closing;drawerTween=null;
  };
}
function menuState(show){
  const button=$('menu');
  button.setAttribute('aria-expanded',String(show));
  button.setAttribute('aria-label',show?'Close menu':'Open menu');
  button.querySelector('path').setAttribute('d',paths[show?'close':'menu']);
}
function closeMenu(){
  clearTimeout(peekTimer);clearTimeout(collapse);
  if($('drawer').hidden||$('drawer').inert)return;
  const d=$('drawer');
  slide(d,true);
  $('veil').hidden=true;
  d.inert=true;menuState(false);
  for(const e of [find('header'),$('berth'),main,find('footer')])e.inert=false;
  if(!peeking||d.contains(document.activeElement))(opener?.isConnected?opener:$('menu')).focus({preventScroll:true});
  peeking=false;clearTimeout(collapse);

}
let peekTimer, collapse, peeking=false;
function drawer(hover=false){
  if(!s||document.querySelector('#kn-notices[open]'))return;
  if(hover&&globalThis.isAboutOpen?.())return;
  globalThis.closeAbout?.();
  clearTimeout(peekTimer);clearTimeout(collapse);
  if(!$('drawer').hidden&&!$('drawer').inert)return;
  peeking=hover;opener=document.activeElement.closest('button')||$('menu');
  $('drawer').inert=false;
  const d=$('drawer'),top=node('div','review-head');
  const art=node('canvas','drawer-sky');art.setAttribute('aria-hidden','true');
  top.append(node('h2','','Kattnip'));d.replaceChildren(top);
  d.append(art);

  if(d.releaseSky)d.releaseSky();
  d.releaseSky=window.KeCosmos.mount(art,{small:true,x:.5,y:.56});
  const group=rows=>{
    const div=node('div','group');
    for(const [label,act,glyph,target] of rows){
      const b=button('',act,glyph,'');
      b.append(node('span','row-label',label));
      if(target){b.dataset.tab=target;if(target===tab)b.setAttribute('aria-current','page')}
      div.append(b);
    }
    d.append(div);
  };
  if(s.challenge){
    group([['Problem',null,'stats','work'],['Preferences',null,'sliders','prefs'],['End & reveal','challengeEnd','eye']]);
  }else if(s.connected&&s.problem){
    group([['Problem',null,'stats','work'],['Submit',null,'send','judge'],['Preferences',null,'sliders','prefs']]);
    if(s.connection?.state==='paired')group([['Choose a problem','dashboard','layer']]);
    group([['Change problem','problem','layer'],['From file','fromFile','file'],['Change folder'+(s.destination?' · '+s.destination:''),'folder','layer'],['Problem statement','statement','out'],['Follow draft','follow','eye'],['Open editable copy','pull','file'],...(s.problem?.source==='kattis'?[['Personal cases','cases','layer'],['Copy problem link','web','link']]:[])]);
    if(s.attempt&&s.problem.source==='kattis')group([['Change problem for this file','changeMapping','file']]);
    if(s.bound){
      group([['Explain selection','explain','eye'],['Stop sharing','stop','stop']]);
    } else if(s.attempt)group([['Review live sharing','bind','link']]);
  }
  if(!s.challenge&&s.connected)group([['Kattis account','account','profile']]);
  if(!s.challenge)group([[s.connection?.state==='paired'?'Manage connection':'Connect','connect','link'],['VS Code settings','settings','sliders']]);
  if(s.lesson?.paused&&!s.challenge)group([['Resume tutorial','lessonResume','layer']]);
  if(s.connected)group([['Disconnect','disconnect','link']]);
  const info=node('div','group'),about=button('',null,'profile','');
  about.append(node('span','row-label','About me'));
  about.onclick=()=>{closeMenu();send('about')};
  info.append(about,KnNotices.button(()=>{closeMenu();KnNotices.open($('menu'))}));
  const privacy=node('details','account-setup');
  privacy.append(node('summary','','What leaves this device?'),
    node('p','fine','Open and optional Follow use a public problem ID. Pause Follow in the browser panel. Local checks stay on this computer.'),
    node('p','fine','Review Hint text and the model destination before sending. Profile imports stay in this window unless you choose Show profile in paired apps. Connect or submit only after reviewing the Kattis action. Unlink to end the local account session.'));
  info.append(privacy);
  d.append(info);
  const a=s.identity||{};
  if(s.emerged)group([['Open conversation','tutorShow','eye'],['Dismiss companion','dismissPet','layer']]);
  const items=[['Kattis account','account']];
  if(a.verified||a.credentialsAccepted||a.state==='stale')items.push(['Refresh','accountRefresh'],['Switch account','accountChoose']);
  else items.push(['Connect Kattis','account']);
  if(a.profile)items.unshift(['Open profile','accountProfile']);
  if(a.verified||a.profile||a.credentialsAccepted)items.push(['Unlink','accountUnlink']);
  if(!s.challenge)d.append(KattnipDashboard.identity(s.dashboard?.identity,items.map(([t,cmd])=>[t,()=>{closeMenu();send(cmd)}]),()=>{closeMenu();send('account')}));
  for(const e of [find('header'),$('berth'),main,find('footer')])e.inert=true;
  menuState(true);$('veil').hidden=false;
  slide(d,false);
  if(!hover)$('menu').focus({preventScroll:true});
}
function deferHover(e){
  if(e.pointerType!=='mouse'||!s)return;
  clearTimeout(collapse);clearTimeout(peekTimer);
  if($('drawer').hidden||$('drawer').inert)peekTimer=setTimeout(()=>drawer(true),145);
}
function deferClose(e){
  if(e.pointerType!=='mouse')return;
  clearTimeout(peekTimer);clearTimeout(collapse);
  if(peeking)collapse=setTimeout(()=>{if(peeking)closeMenu()},200);
}
for(const id of ['menu','drawer']){
  $(id).addEventListener('pointerenter',deferHover);
  $(id).addEventListener('pointerleave',deferClose);
}
$('drawer').addEventListener('focusin',()=>{peeking=false});
$('menu').onclick=()=>{
  clearTimeout(peekTimer);
  if(peeking){peeking=false;opener=$('menu');$('menu').focus()}
  else if($('drawer').hidden||$('drawer').inert)drawer();
  else closeMenu();
};
$('veil').onclick=closeMenu;
$('logo').onclick=()=>{main.scrollTop=0;if(s.problem)select('work')};
document.addEventListener('click',e=>{
  const b=e.target.closest('button');if(!b||b.disabled)return;
  if(b.closest('#drawer')&&!b.closest('.kn-identity,.kn-library'))closeMenu();
  const {tab:t,action,id,toggle}=b.dataset;
  if(action==='useFile'){send(action,{candidateKey:s.candidateKey});return}
  if(action==='coachHint'){
    const release=s.settings.pet&&!still.matches;
    send(action,{release});return;
  }
  if(b.dataset.review)tab='judge';
  if(t)select(t);else if(toggle)send('toggle',{key:toggle});else if(action)send(action,id?{id}:{});
});
document.addEventListener('keydown',e=>{
  if(e.defaultPrevented||globalThis.isAboutOpen?.()||document.querySelector('#kn-notices[open]'))return;
  if(e.key!=='Escape'&&e.target.matches('input,textarea'))return;
  if(!e.ctrlKey&&!e.metaKey&&!e.altKey&&e.key==='['){
    e.preventDefault();if($('drawer').hidden||$('drawer').inert)drawer();else closeMenu();return;
  }
  if(e.key==='Escape'){
    if(!$('drawer').hidden&&!$('drawer').inert){closeMenu();return}
    if(s?.account || s?.connection?.open){
      send(!s.account && s.connection.state==='waiting'?'cancelCode':'closePair');return;
    }
    if(s?.coach?.busy){send('coachCancel');return}
    if(tab!=='work'){select('work');return}
    if(!$('toast').hidden){$('toast').hidden=true;return}
    const row=find('.task.expanded .open');
    if(row&&tab==='work'){
      const inside=document.activeElement.closest('.task.expanded');
      expand(null);
      if(inside){row.focus({preventScroll:true});row.scrollIntoView({block:'nearest'})}
      else spot();
    }
  }
  if(e.key==='Tab'&&!$('drawer').hidden&&!$('drawer').inert){
    const a=[$('menu'),...all('#drawer button,#drawer input').filter(b=>!b.disabled&&b.getClientRects().length)];
    if(e.shiftKey&&document.activeElement===a[0]){e.preventDefault();a.at(-1).focus()}
    if(!e.shiftKey&&document.activeElement===a.at(-1)){e.preventDefault();a[0].focus()}
  }
});
still.addEventListener('change',()=>{
  send('motion',{still:still.matches});
  if(!still.matches)return;
  clearMotion();tabTween?.cancel();
  if(drawerTween){drawerTween.cancel();drawerTween=null;$('drawer').hidden=$('drawer').inert}
});
window.addEventListener('message',e=>{if(e.data?.type==='state')render(e.data)});
window.addEventListener('pagehide',()=>{clearMotion();audio?.close().catch(()=>{});clearTimeout(peekTimer);clearTimeout(collapse);$('drawer').releaseSky?.();modelPicker.dispose();pet.destroy();if(typeof cosmos==='function')cosmos()},{once:true});
bridge.postMessage({type:'ready',still:still.matches});
})();
