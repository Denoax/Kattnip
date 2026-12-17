// One visible, selectable source for both readers. Never inject original HTML.
(()=>{
  'use strict';
  function spoken(text){
    return text.replaceAll('ᵢ',' subscript i ').replaceAll('≤',' less than or equal to ')
      .replaceAll('≥',' greater than or equal to ').replaceAll('−',' minus ')
      .replaceAll('∑',' sum ').replaceAll('√',' square root ').replaceAll('sqrt(','square root of (')
      .replaceAll('_',' subscript ').replaceAll('^',' to the power of ').replaceAll(')/(',') over (')
      .replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹⁻]+/g,m=>' to the power of '+[...m].map(c=>'0123456789-'['⁰¹²³⁴⁵⁶⁷⁸⁹⁻'.indexOf(c)]).join(''))
      .replace(/\s+/g,' ').trim();
  }
  function math(text){
    const span=document.createElement('span');
    span.className='kn-expression';
    span.setAttribute('role','math');
    span.setAttribute('aria-label',spoken(text));
    span.textContent=text;
    if(text.includes('[Unsupported formula]'))span.dataset.incomplete='true';
    return span;
  }
  function quote(range){
    if(range.startContainer===range.endContainer&&range.startContainer.nodeType===3)return range.toString();
    const fragment=range.cloneContents();
    for(const part of [...fragment.querySelectorAll('sub,sup')].reverse()){
      part.replaceWith((part.localName==='sub'?'_':'^')+'('+part.textContent+')');
    }
    for(const br of fragment.querySelectorAll('br'))br.replaceWith('\n');
    for(const box of fragment.querySelectorAll('td,th,p,li,tr,pre,div,h2')){
      if(box.nextSibling)box.append(box.matches('td,th')?'\t':'\n');
    }
    return fragment.textContent;
  }
  function copy(root){
    root.addEventListener('copy',e=>{
      const s=getSelection();
      if(!e.clipboardData||!s||s.rangeCount!==1||s.isCollapsed||
         !root.contains(s.anchorNode)||!root.contains(s.focusNode))return;
      const range=s.getRangeAt(0),fragment=range.cloneContents();
      if(!fragment.querySelector('sub,sup,pre')&&!s.anchorNode.parentElement?.closest('pre'))return;
      e.preventDefault();
      e.clipboardData.setData('text/plain',quote(range));
    });
  }
  let dismiss;
  function figure(src,alt,editorial,caption){
    const fig=document.createElement('figure'),img=document.createElement('img');
    fig.className='kn-figure'+(editorial?' emblem':'');
    const trigger=document.createElement('button');
    trigger.type='button';trigger.className='kn-zoom';
    trigger.setAttribute('aria-label','Enlarge '+alt);
    img.alt=alt;img.src=src;
    img.onerror=()=>trigger.replaceWith(document.createTextNode('Could not decode this figure. See the original on Kattis.'));
    trigger.append(img);fig.append(trigger);
    if(caption){
      const credit=document.createElement('figcaption');
      credit.textContent=caption;fig.append(credit);
    }
    trigger.onclick=()=>{
      dismiss?.();
      const dialog=document.createElement('dialog'),pane=document.createElement('section'),picture=img.cloneNode();
      dialog.className='kn-lightbox';dialog.setAttribute('aria-label',alt);
      const button=(text,fn)=>{
        const b=document.createElement('button');b.type='button';b.textContent=text;
        b.onclick=fn;dialog.append(b);return b;
      };
      const close=button('Close',()=>dialog.close());
      const zoom=button('Zoom in',()=>{
        const actual=pane.classList.toggle('enlarged');
        zoom.textContent=actual?'Fit':'Zoom in';
        picture.style.width=actual?Math.max(img.naturalWidth,pane.clientWidth*2)+'px':'';
        pane.scrollTop=pane.scrollLeft=0;
      });
      pane.tabIndex=0;pane.setAttribute('aria-label','Figure detail');
      pane.append(picture);dialog.append(pane);
      if(caption){const p=document.createElement('p');p.textContent=caption;dialog.append(p)}
      document.body.append(dialog);
      const guard=new MutationObserver(()=>{if(!trigger.isConnected||!trigger.getClientRects().length)dialog.close()});
      guard.observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['hidden']});
      dismiss=()=>dialog.close();
      dialog.onclose=()=>{
        guard.disconnect();dialog.remove();
        if(trigger.isConnected)trigger.focus({preventScroll:true});
      };
      dialog.showModal();close.focus();
    };
    return fig;
  }
  function block(parent,data){
    if(data.kind==='diagram'){
      parent.append(figure(data.src,data.text,data.editorial,data.caption));return;
    }
    const el=document.createElement(data.kind==='heading'?'h2':data.kind==='pre'?'pre':'p');
    let at=0;
    for(const [from,to] of data.math||[]){
      el.append(data.text.slice(at,from),math(data.text.slice(from,to)));at=to;
    }
    el.append(data.text.slice(at));parent.append(el);
  }
  window.KnReader=Object.freeze({math,block,copy,quote,figure});
})();
