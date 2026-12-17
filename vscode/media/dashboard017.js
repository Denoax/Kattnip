'use strict';
;(()=>{
  const el=(tag,cls='',text)=>{
    const x=document.createElement(tag);x.className=cls;
    if(text!==undefined)x.textContent=String(text);
    return x;
  };
  function button(label,run,cls='kd-link'){
    const b=el('button',cls,label);b.type='button';
    b.onclick=e=>{e.stopPropagation();run(e);};return b;
  }
  const note=text=>el('div','kd-note',text);
  const official=(post,label,target,id)=>button(label+' ↗',()=>post('dashboardLink',{target,id}));
  const select=(post,row)=>button(row.title,()=>post('dashboardProblem',{slug:row.slug}),'kd-task');
  function source(p){
    const minutes=Math.max(0,Math.floor((Date.now()-Date.parse(p.at))/60000));
    const age=minutes>=1440?Math.floor(minutes/1440)+' d':minutes>=60?Math.floor(minutes/60)+' h':minutes+' min';
    return 'Local copy · '+p.at.slice(0,16).replace('T',' ')+' UTC · '+age+' old'+(p.stale||minutes>=1440?' · Stale':'');
  }
  function avatar(url){
    if(!url)return;
    const image=el('img','kd-face');image.alt='';image.src=url;
    return image;
  }
  function identity(user,items,openAccount){
    const slot=KnIdentity('Kattnip',items);
    if(!user?.username)return slot;
    const label=button('',openAccount,'kd-identity');
    label.append(el('span','kd-handle',user.username));
    label.setAttribute('aria-label','Open profile for '+user.username);
    label.title=user.verified?'Open Kattis dashboard':'Open imported profile · Identity unverified';
    if(user.avatar)label.prepend(avatar(user.avatar));
    const toggle=slot.lastChild;
    toggle.textContent='';toggle.setAttribute('aria-label','Account actions');
    slot.insertBefore(label,toggle);slot.classList.add('kd-identified');
    return slot;
  }
  let sequence=0;
  function tabs(root,label,sections,initial=0){
    const bar=el('div','kd-tabs'),panel=el('section','kd-panel');
    const id='dashboard-tabs-'+(++sequence);
    bar.role='tablist';bar.setAttribute('aria-label',label);
    panel.role='tabpanel';panel.id=id;panel.tabIndex=0;
    const buttons=[];
    function activate(i,focus=true){
      buttons.forEach((b,j)=>{b.setAttribute('aria-selected',String(i===j));b.tabIndex=i===j?0:-1;});
      const current=buttons[i];
      panel.setAttribute('aria-labelledby',current.id);
      panel.replaceChildren();sections[i][1](panel);
      if(focus){current.focus({preventScroll:true});current.scrollIntoView({block:'nearest',inline:'nearest'});}
    }
    sections.forEach(([name],i)=>{
      const b=button(name,()=>activate(i),'kd-tab');
      b.role='tab';b.id=id+'-'+i;b.setAttribute('aria-controls',id);
      b.onkeydown=e=>{
        const n=sections.length,keys={ArrowRight:(i+1)%n,ArrowLeft:(i+n-1)%n,Home:0,End:n-1};
        if(Object.hasOwn(keys,e.key)){e.preventDefault();e.stopPropagation();activate(keys[e.key]);}
      };
      buttons.push(b);bar.append(b);
    });
    root.append(bar,panel);activate(initial,false);
  }
  function table(root,headers){
    const t=el('table','kd-table'),row=t.createTHead().insertRow();
    for(const title of headers){
      const h=el('th','',title);h.scope='col';row.append(h);
    }
    root.append(t);return t.createTBody();
  }
  let selected='';
  function suggestions(root,d,post){
    const options=['All','Easy','Medium','Hard'],group=el('div','kd-filter');
    group.setAttribute('role','group');
    group.setAttribute('aria-label','Filter by difficulty');
    const list=el('div','kd-picks'),count=el('output','sr-only');
    list.setAttribute('role','group');
    list.setAttribute('aria-label','Daily suggestions for '+d.date+'. Historical points and estimated difficulty from '+d.checked+
      '. Easy includes Trivial below 2.8. Medium from 2.8 to below 5.5. Hard from 5.5. See Credits and licenses.');
    const buttons=options.map((name,i)=>{
      const b=button(name,()=>{selected=name==='All'||selected===name?'':name;draw();},'kd-filter-choice');
      b.onkeydown=e=>{
        const keys={ArrowRight:(i+1)%4,ArrowLeft:(i+3)%4,Home:0,End:3};
        if(Object.hasOwn(keys,e.key)){e.preventDefault();e.stopPropagation();buttons[keys[e.key]].focus();}
      };
      return b;
    });
    const why=disclosure('Why these picks?'),reasons=el('div','kd-note');
    why.append(reasons);
    function draw(){
      const rows=(selected?d.lists?.[selected]:d.suggestions)||[];
      buttons.forEach((b,i)=>{
        const active=options[i]===(selected||'All');
        b.setAttribute('aria-pressed',String(active));
        b.title=i===0?'Show all difficulties':active?'Clear difficulty':'Show '+options[i]+' problems';
      });
      list.replaceChildren();
      reasons.replaceChildren(...rows.map(row=>note(row.title+' · '+row.reason)));
      why.hidden=!rows.length;
      count.textContent=(selected||'All difficulties')+' · '+rows.length+' suggestions';
      if(!rows.length){
        list.append(note(d.exhausted?'All problems in this local catalog are solved. Choose a public problem by ID.':selected?'No remaining '+selected+' suggestions. Choose All to reset.':
          'No remaining suggestions today. Choose another problem above.'));
      }
      for(const row of rows){
        const b=select(post,row),lead=el('span','kd-topic'),trail=el('span','kd-value');
        lead.append(el('span','kd-title',row.title),el('span','kd-reason',row.topic));
        const points=Number.isFinite(row.points)?row.points.toFixed(1)+' pt':row.points?String(row.points)+' pt':'Points unavailable';
        const label=row.difficulty||'Unknown';
        trail.append(el('span','kd-points',(row.estimate?'≈ ':'')+points));
        if(!selected)trail.append(el('span','kd-reason',label));
        b.replaceChildren(lead,trail);
        const detail=row.reason+' · '+(row.estimate?'Historical estimate · '+row.checked:'')+
          (row.band&&row.band!==label?' · '+row.band+' included in '+label:'');
        if(detail){b.title=detail;b.setAttribute('aria-description',detail);}
        list.append(b);
      }
    }
    const scope=note((d.history?'Known solves excluded. ':'Local rotation. ')+
      'Difficulty estimates from '+d.checked+'. Imports last until this window closes or the account changes.');
    const choose=el('input');choose.type='file';choose.hidden=true;
    choose.accept='.txt,.tsv,text/plain,text/tab-separated-values';
    const status=el('output','kd-note'),load=button('Reimport history',()=>choose.click());
    load.title='Choose your selected .txt or .tsv file from your own account. Review before replacing this window’s copy.';
    choose.onchange=async()=>{
      const file=choose.files[0];
      if(!file)return;
      status.textContent='';load.disabled=true;
      try{
        const selection=await selectedText(file);
        if(load.isConnected)post('dashboardImport',{selection,dashboardKey:d.key});
      }catch(e){status.textContent=e instanceof TypeError?'Choose a UTF-8 text file.':e.message;}
      finally{load.disabled=false;choose.value='';}
    };
    group.append(...buttons);why.append(scope);root.append(group,count,list,why);if(d.history)root.append(load,choose,status);draw();
  }
  function ranks(root,p,post){
    const rows=p?.ranklist||[];
    if(rows.length){
      root.append(note('Supplied excerpt · '+source(p)));
      const data=table(root,['Rank','User','Score']);
      for(const row of rows){
        const tr=data.insertRow();
        if(row.handle===p.handle){tr.className='kd-me';tr.setAttribute('aria-current','true');}
        tr.insertCell().textContent=row.rank;
        const cell=tr.insertCell();
        cell.append(official(post,row.name,'user',row.handle));
        if(row.others)cell.append(' (+'+row.others+' other'+(row.others===1?'':'s')+')');
        if(row.country||row.affiliation)cell.append(el('small','kd-reason',[row.country,row.affiliation].filter(Boolean).join(' · ')));
        tr.insertCell().textContent=row.score;
      }
      if(!rows.some(r=>r.handle===p.handle))root.append(note('Your handle is absent from this excerpt.'));
    }else root.append(note('No standings shared. Import a ranklist excerpt in Kattis account.'),
      button('Kattis account',()=>post('account')));
    root.append(official(post,'Official ranklist','ranklist'));
  }
  function render(root,s,post){
    const welcome=el('section','kd-welcome'),heading=el('h1','','Choose a ');
    heading.append(el('em','','problem.'));
    welcome.append(heading);
    const choose=button('Browse problems',()=>post('problem'),'btn primary');
    choose.dataset.action='problem';
    // The same layer glyph and primary button as the 016 chooser.
    const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
    svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');
    const layer=document.createElementNS(svg.namespaceURI,'path');
    layer.setAttribute('d','M2 8l10-5 10 5-10 5Zm0 5 10 5 10-5m-20 4 10 5 10-5');
    svg.append(layer);choose.prepend(svg);
    root.append(welcome,choose);
    const more=el('div','kd-tools'),times=el('div','kd-tools');
    const challenge=button('Challenge',()=>{
      times.hidden=!times.hidden;challenge.setAttribute('aria-expanded',String(!times.hidden));
      if(!times.hidden)times.querySelector('button').focus();
    });
    challenge.setAttribute('aria-expanded','false');times.hidden=true;
    for(const [text,minutes] of [['Start 30 min',30],['Start 60 min',60],['Start 120 min',120]]){
      times.append(button(text,()=>post('challenge',{minutes})));
    }
    times.onkeydown=e=>{
      if(e.key==='Escape'){e.stopPropagation();challenge.click();challenge.focus();}
    };
    more.append(button('From file',()=>post('fromFile')),challenge);
    const listing=el('div','kd-dashboard');
    root.append(more,times,listing);
    tabs(listing,'Problems',[
      ['Suggestions',x=>suggestions(x,s.dashboard||{},post)],
      ['Ranklist',x=>ranks(x,s.dashboard?.profile,post)]]);
  }
  function calendar(root,p){
    const activity=p.activity||[];
    if(!activity.length){root.append(note('No daily counts supplied.'));return;}
    const byDay=new Map(activity.map(r=>[r.date,r.count]));
    const max=Math.max(1,...byDay.values()),delta=86400000;
    const until=Date.parse(p.at.slice(0,10)),first=until-365*delta;
    const view=el('div','kd-calendar'),grid=el('div','kd-weeks');
    const output=el('output','kd-note'),days=[];
    root.append(el('h2','','Activity'),view,output,note('Outline = unknown · Grey = zero · Orange = activity'));
    view.append(grid);grid.setAttribute('role','group');grid.setAttribute('aria-label','Daily activity in UTC');
    const offset=(new Date(first).getUTCDay()+6)%7;
    for(let i=0;i<offset;i++)grid.append(el('i'));
    const focus=i=>{
      const d=days[i];
      if(d){days.forEach(b=>b.tabIndex=-1);d.tabIndex=0;d.focus({preventScroll:true});d.scrollIntoView({block:'nearest',inline:'nearest'});}
    };
    for(let t=first;t<=until;t+=delta){
      const date=new Date(t).toISOString().slice(0,10),count=byDay.get(date);
      const text=date+' · '+(count??'Unknown'),idx=days.length;
      const b=button('',()=>{focus(idx);output.textContent=text},'kd-day');
      b.title=text;b.setAttribute('aria-label',text);
      b.dataset.tone=count==null?'missing':String(Math.ceil(4*Math.sqrt(count/max)));
      b.tabIndex=-1;b.onfocus=()=>{days.forEach(d=>d.tabIndex=-1);b.tabIndex=0;output.textContent=text};
      b.onpointerenter=()=>{if(!grid.contains(document.activeElement))output.textContent=text};
      b.onkeydown=e=>{
        const moves={ArrowLeft:idx-7,ArrowRight:idx+7,ArrowDown:idx+1,ArrowUp:idx-1,Home:0,End:days.length-1};
        if(Object.hasOwn(moves,e.key)){e.preventDefault();e.stopPropagation();focus(moves[e.key]);}
      };
      days.push(b);grid.append(b);
    }
    const firstDate=new Date(first).toISOString().slice(0,10);
    const range=note(firstDate+' – '+p.at.slice(0,10)+' UTC');
    view.before(range);
    output.setAttribute('aria-live','polite');
    const list=disclosure('Daily counts as a list');
    const values=el('dl','kd-day-list');
    for(const [date,n] of [...byDay].sort((a,b)=>b[0].localeCompare(a[0])))values.append(el('dt','',date),el('dd','',n));
    list.append(values,note('Unlisted dates have no supplied count.'));root.append(list);
    const last=days.findLast(b=>b.dataset.tone!=='missing')||days.at(-1);
    if(last){last.tabIndex=0;output.textContent=last.title;}
    requestAnimationFrame(()=>{view.scrollLeft=Math.max(0,last.offsetLeft-grid.offsetLeft-view.clientWidth+last.offsetWidth+4);});
  }
  function activityLog(root,p,post){
    calendar(root,p);
    const entries=(p.submissions||[]).filter(x=>x.at).sort((a,b)=>b.at.localeCompare(a.at));
    if(!entries.length){root.append(note('No dated submission details supplied.'));return;}
    root.append(el('h2','','Submission activity'),note('Times in UTC. Daily counts are imported separately.'));
    const log=el('div'),more=button('Show more',draw);let i=0;
    function draw(){
      for(const event of entries.slice(i,i+8)){
        const item=el('div','kd-row');
        item.append(select(post,event),note(event.at.slice(0,19).replace('T',' ')+' · '+event.status),
          official(post,'#'+event.id,'receipt',event.id));
        log.append(item);i++;
      }
      more.hidden=i===entries.length;
    }
    root.append(log,more);draw();
  }
  function listing(root,p,title,rows,post){
    const items=rows||[];
    if(!p)root.append(el('h2','',title),note('Local receipts only. No profile import.'));
    if(!items.length){
      root.append(note(title==='Solved problems'&&p.total===0?'No solves reported.':'No rows supplied in this snapshot.'));return;
    }
    const search=el('input','kn-search'),list=el('div','kd-rows'),tools=el('div','kd-tools');
    search.type='search';search.placeholder='Search '+title.toLowerCase();search.setAttribute('aria-label',search.placeholder);
    const count=el('output','kd-note');
    let page=0;
    const prev=button('Previous',()=>{page--;draw();}),next=button('Next',()=>{page++;draw();});
    function draw(){
      const query=search.value.trim().toLowerCase();
      const match=items.filter(x=>[x.title,x.slug,x.status,x.id&&'#'+x.id,x.at?.slice(0,10),x.origin]
        .filter(Boolean).join(' ').toLowerCase().includes(query));
      const start=page*8;
      list.replaceChildren();
      for(const x of match.slice(start,start+8)){
        const row=el('div','kd-row');
        row.append(select(post,x));
        if(x.status&&x.status!=='solved')row.append(note(x.status+(x.at?' · '+x.at.slice(0,10):'')));
        if(x.id)row.append(note(x.origin||'Imported row'),official(post,'#'+x.id,'receipt',x.id));
        list.append(row);
      }
      prev.disabled=!page;next.disabled=start+8>=match.length;
      count.textContent=match.length?(start+1)+'–'+Math.min(start+8,match.length)+' of '+match.length:'No matches';
    }
    search.oninput=()=>{page=0;draw();};
    tools.append(prev,count,next);root.append(search,list,tools);draw();
  }
  async function readAvatar(file){
    const invalid=()=>{throw Error('Choose a PNG or JPEG up to 2 MB and 2048 × 2048 pixels.');};
    if(!file||file.size>2e6||file.size<24)invalid();
    const bytes=await file.arrayBuffer(),v=new DataView(bytes);
    let w,h;
    if(v.getUint32(0)===0x89504e47&&v.getUint32(4)===0x0d0a1a0a){
      w=v.getUint32(16);h=v.getUint32(20);
    }else if(v.getUint16(0)===0xffd8){
      for(let i=2;i+10<bytes.byteLength&&v.getUint8(i)===0xff;){
        const marker=v.getUint8(i+1),length=v.getUint16(i+2);
        if([0xc0,0xc1,0xc2].includes(marker)){w=v.getUint16(i+7);h=v.getUint16(i+5);break;}
        if(length<2||marker===0xda)break;
        i+=length+2;
      }
    }
    if(!w||!h||Math.max(w,h)>2048)invalid();
    const bitmap=await createImageBitmap(file);
    try{
      const canvas=document.createElement('canvas');canvas.width=canvas.height=96;
      const side=Math.min(bitmap.width,bitmap.height);
      canvas.getContext('2d').drawImage(bitmap,(bitmap.width-side)/2,(bitmap.height-side)/2,side,side,0,0,96,96);
      return canvas.toDataURL();
    }finally{bitmap.close();}
  }
  function disclosure(title){
    const box=el('details','kd-details');box.append(el('summary','',title));return box;
  }
  async function selectedText(f,pasted){
    if(f&&(f.size>1048576||!(/\.(txt|tsv)$/i.test(f.name))))throw Error('Choose a .txt or .tsv file up to 1 MB.');
    const selection=f?new TextDecoder('utf-8',{fatal:true}).decode(await f.arrayBuffer()):pasted;
    if(!selection.trim())throw Error('Choose a file or paste your selected data first.');
    if(/(?:^|\n)\s*(?:\[(?:user|kattis)\]|(?:password|token|cookie|authorization)\s*[:=])/i.test(selection))
      throw Error('Remove all credentials before importing.');
    return selection;
  }
  function quickImport(root,post,d){
    const box=disclosure(d.manual?'Update profile':'Bring in my profile');
    box.append(note('Choose your own text or tab-separated file, or paste selected rows. Keep credentials and code out. Stays in this window until cleared, switched or closed.'));
    const input=(label,kind='text',hint='')=>{
      const field=el('label','kd-field',label),x=el(kind==='rows'?'textarea':'input');
      if(kind==='rows')x.rows=4;else x.type=kind;
      x.spellcheck=false;x.autocomplete='off';x.placeholder=hint;
      field.append(x);box.append(field);return x;
    };
    const file=input('Selected text file · up to 1 MB','file');
    file.accept='.txt,.tsv,text/plain,text/tab-separated-values';
    const text=input('Or paste a selection','rows','Copy labelled fields or a table with its headings.');
    text.maxLength=1048576;
    const help=disclosure('Supported fields and tables');
    help.append(note('Use one label and value per line, separated by a tab or colon. Include your handle or profile URL if you are not verified. Capture time is automatic.'),
      note('Display name, Country, Region, Institution, Score, Rank, Total solved. Add a heading then rows with tabs or | between columns.'),
      note('Solved or Favourites — problem ID or link, optional title. Activity — UTC date, count. Submissions — receipt, problem ID, verdict, optional time. Ranklist — rank, handle, score, optional name, country and affiliation. Unknown fields stay missing. Supplied fields update the local copy. Omitted history stays unless you choose replacement.'));
    box.append(help);
    const handle=input('Your handle if absent','text','Kattis handle or profile URL');
    handle.value=d.identity?.username||'';
    const image=input('Optional avatar · PNG or JPEG','file');image.accept='image/png,image/jpeg';
    const hide=input('Hide profile and standings','checkbox');
    const replace=d.manual&&input('Replace this snapshot and remove omitted fields','checkbox');
    const status=el('output','kd-note');
    const review=button('Review import',async()=>{
      status.textContent='';review.disabled=true;
      try{
        const f=file.files[0];
        if(f&&text.value.trim())throw Error('Choose a file or paste text. Use one source at a time.');
        const selection=await selectedText(f,text.value);
        const options={handle:handle.value.trim(),hide:hide.checked};
        if(image.files[0])options.avatar=await readAvatar(image.files[0]);
        if(box.isConnected)post('dashboardImport',{selection,options,replace:!!replace?.checked,dashboardKey:d.key});
      }catch(e){status.textContent=e instanceof TypeError?'Choose a UTF-8 text file and a valid avatar.':e.message;}
      finally{review.disabled=false;}
    });
    box.append(review,status);root.append(box);
  }
  function importer(root,post,manual,dashboardKey){
    const form=disclosure(manual?'Update profile fields':'Paste a profile snapshot');
    const replace=el('input');replace.type='checkbox';
    if(manual){const label=el('label','kd-field','Replace this snapshot and remove omitted fields');label.append(replace);form.append(label);}
    form.append(note('Only your own data. Leave unknown values blank. Kept in this Code window until cleared, changed or closed.'));
    const fields={};
    function input(key,title,placeholder='',type='text',container=form){
      const label=el('label','kd-field',title);
      const x=el(type==='rows'?'textarea':'input');
      if(type!=='rows')x.type=type;
      x.placeholder=placeholder;x.autocomplete='off';x.spellcheck=false;
      if(type==='rows')x.rows=3;
      label.append(x);container.append(label);fields[key]=x;return x;
    }
    input('handle','Kattis handle (required)','Your profile ID');
    input('at','Snapshot time in UTC (required)','YYYY-MM-DDTHH:mm:ssZ').value=new Date().toISOString().slice(0,19)+'Z';
    input('anonymous','Anonymous · hide profile and standings','','checkbox').checked=true;
    const personal=disclosure('Profile and stats');
    form.append(personal);
    for(const [key,title,hint] of [['name','Display name'],['email','Email · private'],['rank','Rank'],['score','Score'],
      ['country','Country'],['countryCode','Three-letter country code','Optional · link to country'],
      ['region','Region'],['affiliation','Affiliation'],['domain','Affiliation domain','Optional · link to affiliation']])
      input(key,title,hint,'text',personal);
    const image=input('avatar','Avatar · PNG or JPEG','','file',personal);
    image.accept='image/png,image/jpeg';
    form.append(note('One row per line. Separate fields with tabs or |. Brackets mark optional fields.'));
    input('solved','Solved problems','ID or Kattis URL | [title]','rows');
    input('total','Total solved');
    input('complete','All solved rows included · requires total','','checkbox');
    input('favourites','Favourite problems','ID or Kattis URL | [title]','rows');
    input('activity','Activity · past year in UTC','YYYY-MM-DD | count','rows');
    input('submissions','Official submissions','Receipt ID | problem ID | verdict | [UTC timestamp]','rows');
    input('ranklist','Ranklist excerpt · ascending rank','Rank | handle | score | [name] | [country] | [affiliation] | [others tied]','rows');
    const status=el('output','kd-note');
    const apply=button('Review snapshot',async()=>{
      const data={};
      for(const [k,f] of Object.entries(fields))if(!['file','checkbox'].includes(f.type)&&f.value.trim())data[k]=f.value.trim();
      data.anonymous=fields.anonymous.checked;data.coverage=fields.complete.checked?'complete':'partial';
      status.textContent='';apply.disabled=true;
      try{
        if(!data.handle||!data.at)throw Error('Provide your handle and snapshot time.');
        if(data.anonymous&&(data.rank||data.ranklist))throw Error('Remove rank data in anonymous mode.');
        if(image.files[0])data.avatar=await readAvatar(image.files[0]);
        if(form.isConnected)post('dashboardImport',{data,replace:replace.checked,dashboardKey});
      }catch(e){status.textContent=e.message;}
      finally{apply.disabled=false;}
    });
    form.append(apply,status);root.append(form);
  }
  function profile(card,s,post){
    const d=s.dashboard||{},p=d.profile;
    const guarded=(action,data)=>post(action,{...data,dashboardKey:d.key});
    const root=el('section','kd-dashboard kd-profile');
    if(p){
      const who=el('div','kd-who');
      if(p.avatar)who.append(avatar(p.avatar));
      const name=el('div');
      const full=p.name&&p.name!==p.handle&&p.name!=='@'+p.handle;
      if(full)name.append(el('h2','',p.name));
      name.append(official(post,'@'+p.handle,'profile'));
      if(p.email){
        const reveal=button('Show private email',()=>{
          reveal.textContent=reveal.textContent===p.email?'Show private email':p.email;
        });
        name.append(reveal);
      }
      who.append(name);
      const stats=el('dl','kd-stats');
      for(const [title,key,target] of [['Rank','rank','ranklist'],['Score','score'],['Country','country',p.countryCode&&'country'],
        ['Region','region'],['Affiliation','affiliation',p.domain&&'affiliation'],['Solved','total']]){
        if(p[key]==null||p[key]==='')continue;
        const entry=el('div'),value=el('dd');
        value.append(target&&p[key]!=null?official(post,p[key],target):String(p[key]??'—'));
        entry.append(el('dt','',title),value);stats.append(entry);
      }
      root.append(who);
      if(stats.children.length)root.append(stats);
      root.append(note('Imported · '+p.coverage+' · '+source(p)));
      const report=disclosure('Import coverage');
      const fields=[['Name',p.providedName??(p.name!==p.handle)],['Avatar',!!p.avatar],['Score',p.score!=null],
        ['Rank',p.rank!=null],['Activity dates',p.activity?.length],['Solved count',p.total!=null],
        ['Recent submissions',p.submissions?.length]];
      report.append(note('User-provided snapshot. Refresh from a new selection. Only Kattis can confirm a receipt.'));
      for(const [label,available] of fields)report.append(note(label+' · '+(available?'imported':'unavailable')));
      report.append(official(post,'View official profile','profile'));
      root.append(report);
      const missing=[['avatar',p.avatar],['display name',p.providedName??(p.name!==p.handle)],['country',p.country],['region',p.region],
        ['affiliation',p.affiliation],['rank',p.rank!=null],['score',p.score!=null],['standings',p.ranklist?.length],
        ['activity',p.activity?.length],['total solved',p.total!=null],['solved rows',p.total===0||p.rows.some(x=>x.status==='solved')],
        ['favourites',p.favourites?.length],['submissions',p.submissions?.length]].filter(x=>!x[1]).map(x=>x[0]);
      if(missing.length)report.append(note('Missing from this copy — '+missing.join(', ')+'.'));
      const sections=[
        ['Activity graph',x=>activityLog(x,p,post)],
        ['Favourite problems',x=>listing(x,p,'Favourite problems',p.favourites,post)],
        ['Solved problems',x=>listing(x,p,'Solved problems',p.rows.filter(r=>r.status==='solved'),post)],
        ['Submissions',x=>listing(x,p,'Submissions',d.receipts||p.submissions,post)]];
      if(p.rows.some(r=>r.status!=='solved'))sections.push(
        ['Attempts',x=>listing(x,p,'Attempts',p.rows.filter(r=>r.status!=='solved'),post)]);
      tabs(root,'Kattis profile',sections,!p.activity?.length&&p.rows.some(r=>r.status==='solved')?2:0);
      if(d.canShare)root.append(button(d.shared?'Stop showing profile in paired apps':'Show profile in paired apps',()=>guarded('dashboardShare')));
      card.append(root);
    }else{
      root.append(note(d.privateProfile?'Profile details hidden.':s.account?.verified?'Add a selection from your profile to see your history.':'No profile data. Importing a copy leaves sign-in unchanged.'));
      if(!d.privateProfile&&d.identity?.verified&&/^[a-zA-Z0-9_-]{1,120}$/.test(d.identity.username))
        root.append(official(post,'View official profile','profile'));
      card.append(root);
    }
    if(!p&&d.receipts?.length)listing(root,null,'Submissions',d.receipts,post);
    if(p?.priorAt)root.append(note('Updated fields · earlier rows retained from '+p.priorAt.slice(0,10)+'.'));
    if(p?.inferred)root.append(note('Known solves include local or imported acceptances. Practice history only.'));
    if(d.manual)root.append(button('Clear local snapshot',()=>guarded('dashboardClear')));
    const settings=disclosure('Profile settings');
    settings.append(note('On Kattis, open your name menu and choose Settings for country, region, affiliation and anonymous mode. Request a name change from your profile.'),
      official(post,'Open Kattis','settings'),official(post,'Ranklist','ranklist'));
    if(p||!d.privateProfile&&d.identity?.verified&&/^[a-zA-Z0-9_-]{1,120}$/.test(d.identity.username))settings.append(official(post,'Profile','profile'));
    settings.append(official(post,'Official submissions','submissions'),official(post,'Problems and favourites','problems'));
    root.append(settings);
    if(!s.account?.busy){
      const extra=disclosure('More import options');
      if(s.account?.verified){
        quickImport(root,post,d);
        const pick=root.lastElementChild;
        pick.classList.add('account-import');
        if(!p)root.prepend(pick);
      }else quickImport(extra,post,d);
      importer(extra,post,d.manual,d.key);
      root.append(extra);
    }
  }
  window.KattnipDashboard={render,profile,identity};
})();
