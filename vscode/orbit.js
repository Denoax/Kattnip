'use strict';

// Count the exposed lines in split/folded views. A folded section must
// neither attract a marker nor consume the visible track.
function direction(editor,line) {
  if(!Number.isInteger(line))return;
  let n=0,at;
  for(const r of editor?.visibleRanges||[]){
    if(line>=r.start.line&&line<=r.end.line)at=n+line-r.start.line+.5;
    n+=r.end.line-r.start.line+1;
  }
  if(at!==undefined&&n)return at/n;
}

// One gutter mark in the active split only, tied to host-validated lines.
// There is no patrol timer and no selection or viewport mutation.
function attachOrbit(v,context) {
  if(!v.Uri.joinPath)return {sync(){},clear(){}};
  const mark=name=>{
    const type=v.window.createTextEditorDecorationType({
      gutterIconPath:v.Uri.joinPath(context.extensionUri,'media',name),
      gutterIconSize:'contain',
      rangeBehavior:v.DecorationRangeBehavior.ClosedClosed
    });
    context.subscriptions.push(type);return type;
  };
  const right=mark('orb.svg'),left=mark('orb-left.svg');
  let previous;
  function clear(){
    if(previous&&v.window.visibleTextEditors.includes(previous.editor))
      previous.editor.setDecorations(previous.type,[]);
    previous=undefined;
  }
  function sync(editor,line,side){
    if(!editor||v.window.activeTextEditor!==editor||!v.window.visibleTextEditors.includes(editor)||
       line>=editor.document.lineCount||direction(editor,line)===undefined)return clear();
    const type=side==='left'?left:right,version=editor.document.version;
    if(previous?.type===type&&previous.editor===editor){
      if(previous.line===line&&previous.version===version)return;
    }else clear();
    editor.setDecorations(type,[new v.Range(line,0,line,0)]);
    previous={editor,line,type,version};
  }
  return {sync,clear};
}
module.exports={attachOrbit,direction};
