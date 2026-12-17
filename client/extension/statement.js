// Isolated top frame. The official page gets no DOM changes, page messages,
// tokens, network calls or access to extension storage.
(() => {
  "use strict";
  if (window !== top || location.origin !== "https://open.kattis.com") return;
  const blocked = [
    "input","form","textarea","select","button","script","style","template","noscript","iframe","object","embed",
    "nav","aside","header","footer","svg","[contenteditable]","[hidden]","[inert]","[aria-hidden=true]",
    "[role=textbox]",".editor",".monaco-editor",".ace_editor",".CodeMirror",".hidden",".is-hidden",".sr-only",
    ".notes",".private",".solution","[data-private]","[data-solution]","[data-note]"
  ].join(",");
  const restricted = [
    ".contest-page",".contest-header",".contest-banner",".contest-problem",".assessment",".course-problem",
    "[data-contest-id]","[data-assessment-id]","[data-course-id]","[data-private=true]",".login-page",
    "form[action*='/login'] input[type=password]","a[aria-current=page][href*='/contests/']"
  ].join(",");
  const allowed = new Set("div span p a code em strong i b br sub sup pre table tbody thead tfoot tr th td caption ul ol li dl dt dd section h1 h2 h3 h4 h5 h6 blockquote figure figcaption small var kbd s u abbr samp mark cite q del ins time ruby rt rp bdi bdo wbr big font tt strong address dfn img math mrow mo mn mi msup msub mfrac msubsup".split(" "));
  const clean = text => text.replace(/[\u202a-\u202e\u2066-\u2069]/g,"").replace(/\s+/gu," ").trim();
  function shown(element) {
    if (element.matches(blocked) || !allowed.has(element.localName)) return false;
    const style = getComputedStyle(element);
    return style.visibility === "visible" && style.display !== "none" && Number(style.opacity)>0 &&
      style.contentVisibility !== "hidden" && style.fontSize !== "0px" && style.clipPath === "none" &&
      (style.display === "contents" || element.localName === "br" || element.getClientRects().length>0);
  }
  function permitted(node) {
    let element=node?.nodeType===3 ? node.parentElement : node;
    while (element && element!==body) {
      if(!shown(element)) return false;
      element=element.parentElement;
    }
    return !!element && element===body;
  }
  function single(selector){
    const nodes=document.querySelectorAll(selector);
    return nodes.length===1 ? nodes[0] : null;
  }
  const visible=el=>el.checkVisibility({checkOpacity:true,checkVisibilityCSS:true});
  // Exempt exactly one structural node and one predicate on that node.
  // A header or scroller with any additional restriction remains blocked.
  function clearPath(el,exception,rule){
    for(let n=el;n;n=n.parentElement){
      if(n===exception){
        if(n.matches(blocked.split(",").filter(item=>item!==rule).join(",")))return false;
      }else if(n.matches(blocked))return false;
    }
    return true;
  }
  let revision,body,title,grid,href,currentSelection,showGrid,sequence=0;
  function clear(){currentSelection=null;sequence++}
  const originals=new Map();
  function changed(){originals.clear();revision=crypto.randomUUID();clear()}
  const observer=new MutationObserver(changed);
  const reset=()=>{observer.disconnect();body=grid=title=href=null;changed()};
  function eligible(){
    const match=/^\/problems\/([a-z0-9][a-z0-9-]{0,79})\/?$/.exec(location.pathname);
    if(!match || location.username || location.password ||
       !["","?tab=statement","?language=en"].includes(location.search) ||
       (location.hash && !/^#(?:statement|input|output|samples?)$/i.test(location.hash)) ||
       document.visibilityState!=="visible" || document.querySelector(restricted)) return null;
    const slug=match[1];
    const article=single("div.problembody,section.problembody");
    const heading=single("h1.book-page-heading,h1.problem-title");
    const metadata=single(".metadata-grid");
    const canonical=document.querySelector("link[rel=canonical]");
    if(!article || !heading || !metadata || !article.querySelector("p,li,pre") ||
       article.closest(blocked) || !visible(article) || !visible(heading) ||
       (canonical && canonical.href.replace(/\/$/,"")!=="https://open.kattis.com/problems/"+slug))return null;
    const book=article.closest("article.book-page");
    const header=book && heading.matches("h1.book-page-heading") && heading.closest("article.book-page")===book
      ? heading.closest("header.book-page-header") : null;
    if(!clearPath(heading,header,"header") || (header && !book.contains(header)))return null;
    const scroller=header && metadata.matches(".scrollable-container[hidden] div.metadata-grid-container .metadata-grid")
      ? metadata.closest(".scrollable-container[hidden]") : null;
    if(!clearPath(metadata,scroller,"[hidden]") || (!scroller && !visible(metadata)) ||
       !metadata.querySelector('a[href="/problems/'+slug+'/statistics"]') ||
       ![...metadata.querySelectorAll("span.info_label")].some(el=>/license/i.test(el.textContent)))return null;
    if(body!==article || title!==heading || grid!==metadata || showGrid!==!scroller || href!==location.href){
      reset();body=article;title=heading;grid=metadata;showGrid=!scroller;href=location.href;
      for(const image of body.querySelectorAll("img"))if(!image.complete)
        image.addEventListener("load",()=>{if(body?.contains(image))changed()},{once:true});
      for (const element of [body,title,grid]) observer.observe(element,{attributes:true,childList:true,subtree:true,characterData:true});
    }
    return {slug,revision,sequence};
  }

  // A range that merely starts and ends in the statement can still cross an
  // editor, invisible element, frame or note. Refuse such ranges as a whole.
  function selected(){
    const s=getSelection();
    if (!s || s.isCollapsed || s.rangeCount!==1) return null;
    const range=s.getRangeAt(0);
    if (!permitted(range.startContainer) || !permitted(range.endContainer) || !range.getClientRects().length) return null;
    const walker=document.createTreeWalker(range.commonAncestorContainer,NodeFilter.SHOW_ELEMENT);
    for(let n=walker.nextNode();n;n=walker.nextNode())if(range.intersectsNode(n) && !shown(n))return null;
    // Native selection text flattens fractions and powers. Only the reader's
    // explicit, grouped notation can be safely used in a lesson.
    for(const node of body.querySelectorAll("math,img,svg,canvas,mjx-container,.katex,.MathJax,sub,sup")){
      const context=node.closest("p,li,td,figure")||node;
      if(range.intersectsNode(context))return null;
    }
    const text=s.toString().trim();
    return text && text.length<=3200 && !/[\u0000-\u0008\u202a-\u202e\u2066-\u2069]/.test(text)?text:null;
  }
  // Do not retain previous text if the range moves or collapses. Focusing
  // the side panel leaves the selection in the document, without reading
  // the page clipboard, active element, non-statement fields or form values.
  document.addEventListener("selectionchange",()=>{
    clear();
    if(body && !document.hidden && eligible())currentSelection=selected();
  });
  for(const event of ["pagehide","pageshow","hashchange","popstate"])addEventListener(event,reset);
  document.addEventListener("visibilitychange",()=>{if(document.hidden)clear()});

  function article(){
    let remaining=160000,nodes=9000;
    originals.clear();
    function original(node,kind){
      const id=originals.size;
      originals.set(id,node);
      return ["original",[kind],id];
    }
    // Read only a validated presentation branch. MathJax's glyph plane is
    // aria-hidden, and cannot be used as an alternative source of text.
    function formula(node,depth){
      if(--nodes<0||depth>42||node.matches(blocked))return null;
      const tag=node.localName;
      if(["mi","mn","mo","mtext","ms"].includes(tag)){
        if(node.children.length)return null;
        const value=clean(node.textContent);
        remaining-=value.length;
        return remaining>=0&&value&&value.length<=128?value:null;
      }
      if(tag==="mspace")return " ";
      if(tag==="semantics")return node.firstElementChild?formula(node.firstElementChild,depth+1):null;
      if([...node.childNodes].some(c=>c.nodeType===3&&c.data.trim()))return null;
      const terms=[...node.children].map(child=>formula(child,depth+1));
      if(!terms.length||terms.some(t=>!t))return null;
      const [a,b,c]=terms;
      const row=clean(terms.join(" ")).replace(/([(\[]) | ([,)\]])/g,"$1$2").replaceAll("− ","−");
      if(["math","mrow","mstyle","mtd"].includes(tag))return row||" ";
      if(tag==="mtable")return "cases{"+terms.join("; ")+"}";
      if(tag==="mtr")return terms.join(" | ");
      if(tag==="msqrt")return "sqrt("+row+")";
      if(tag==="munderover"||tag==="msubsup")return terms.length===3?"("+a+")_("+b+")^("+c+")":null;
      if(terms.length!==2)return null;
      if(tag==="msub"&&/^[a-zA-Z]$/.test(a)&&b==="i")return a+"ᵢ";
      if(tag==="mroot")return "root("+b+", "+a+")";
      const op={mfrac:"/",msup:"^",msub:"_",munder:"_",mover:"^"}[tag];
      return typeof op==="string"?"("+a+")"+op+"("+b+")":null;
    }
    let pixels=0;
    function picture(node){
      const src=new URL(node.currentSrc||node.src,location.href);
      const slug=location.pathname.split("/")[2],prefix="/problems/"+slug+"/file/statement/";
      if(src.origin!==location.origin||src.username||src.password||src.search||src.hash||
         !src.pathname.startsWith(prefix)||! /^(?:en\/)?[a-zA-Z0-9_-]{1,110}\.(?:png|jpe?g)$/i.test(src.pathname.slice(prefix.length)))return;
      const w=node.naturalWidth,h=node.naturalHeight;
      if(!node.complete||w<=1||h<=1||w>4096||h>4096||w*h>1e7)return;
      const emblem=slug==="dragonball1"&&src.pathname.endsWith("/img-0001.png")&&node.matches(".illustration");
      const alt=clean(node.alt).slice(0,320);
      const label=alt&&!alt.startsWith("/problems/")?alt:emblem?"Dragon emblem":"Problem figure";
      // Reuse the already decoded same-origin image, never fetch a page URL.
      // Canvas strips metadata, rejects a tainted source and preserves alpha.
      const sheet=document.createElement("canvas");
      for(const side of [1440,960,640]){
        const ratio=Math.min(1,side/Math.max(w,h));
        sheet.width=Math.round(w*ratio);sheet.height=Math.round(h*ratio);
        sheet.getContext("2d").drawImage(node,0,0,sheet.width,sheet.height);
        const png=sheet.toDataURL("image/png");
        if(png.length<=640000&&png.startsWith("data:image/png;base64,")&&(pixels+=png.length)<=900000)
          return ["picture",[png,label],emblem];
      }
    }
    // Inert placeholders prevent a hidden operator or digit from silently
    // changing a selected constraint. Never send the omitted content.
    function omitted(node){
      return node.closest("p,li,td,th,figcaption")?["gap",[]]:null;
    }
    function copy(node,depth=0){
      if(--nodes<0||depth>42)throw Error();
      if(node.nodeType===3){
        remaining-=node.length;
        if(remaining<0)throw Error();
        return node.data;
      }
      if(node.nodeType!==1)return null;
      const tag=node.localName;
      if(["svg","canvas","mjx-container"].includes(tag)||node.matches(".katex,.MathJax")||tag==="math"){
        if(node.matches(blocked.split(",").filter(t=>t!=="svg").join(","))||!visible(node))return omitted(node);
        if(["svg","canvas"].includes(tag))return original(node,"Diagram");
        const roots=tag==="math"?[node]:node.querySelectorAll("mjx-assistive-mml>math,.katex-mathml>math");
        const value=roots.length===1?formula(roots[0],depth):null;
        return value&&value.trim()?["expression",[value]]:original(node,"Formula");
      }
      if(!shown(node)){
        // Never recover hidden text. Mark a containing paragraph as
        // incomplete rather than turning omitted content into a new claim.
        return (node.textContent||"").trim()||tag==="img"||node.querySelector("img,math,svg,canvas,mjx-container,.katex,.MathJax")
          ?omitted(node):null;
      }
      if(tag==="img"){
        try{return picture(node)||original(node,"Diagram")}catch{return original(node,"Diagram")}
      }
      if(node.matches(".tex2jax_process")&&!node.querySelector("mjx-container,math,.katex,.MathJax")){
        const raw=clean(node.textContent);
        if(/^\$[a-zA-Z0-9]+\$$/.test(raw))return ["expression",[raw.slice(1,-1)]];
        return original(node,"Formula");
      }
      const children=[...node.childNodes].map(n=>copy(n,depth+1)).filter(Boolean);
      if(!children.length && !["td","th","tr","pre","br","wbr"].includes(tag))return null;
      const role=node.matches(".description")?"figcaption":/^h[1-6]$/.test(tag)?"h2":tag==="a"||tag==="font"?"span":tag==="tt"?"code":tag;
      return [role,children,tag==="ol"?Math.max(-999999,Math.min(999999,node.start)):null];
    }
    const metadata=[];
    // On narrow Kattis layouts the hidden grid proves only that the
    // document is public. No hidden value enters the reader.
    if(showGrid && visible(grid))for (const card of grid.children) {
      if(!visible(card) || card.closest(blocked))continue;
      const label=clean(card.querySelector("span.info_label")?.innerText || "");
      if(!/^(?:time limit|cpu time limit|memory limit|difficulty|source(?: & license)?|license|author|languages)$/i.test(label))continue;
      const detail=clean(card.innerText).replace(label,"").trim();
      if(detail && detail.length<360)metadata.push([label,detail]);
    }
    const name=clean(title.innerText).slice(0,320);
    try{return {name,metadata,content:copy(body)}}catch{return {name,metadata,content:null}}
  }
  chrome.runtime.onMessage.addListener((message,sender,reply)=>{
    if(sender.id!==chrome.runtime.id || !["observe","read","passage","clear","original"].includes(message?.type))return;
    const result=eligible();
    if(!result){if(!document.hidden)reset();reply(null);return}
    if(message.type==="original"){
      const node=message.revision===revision && originals.get(message.index);
      if(!node || !body.contains(node)){reply(null);return}
      node.scrollIntoView({block:"center",behavior:"instant"});
    }
    if(message.type==="clear" && message.revision===revision) clear();
    if(message.type==="read")Object.assign(result,article());
    if(message.type==="passage" && message.revision===revision && currentSelection && currentSelection===selected())
      result.passage=currentSelection;
    reply(result);
  });
  // document_idle can run after onUpdated("complete"), particularly when
  // restoring a discarded tab. This signal carries no document data.
  void chrome.runtime.sendMessage({type:"listener-ready"}).catch(()=>{});
})();
