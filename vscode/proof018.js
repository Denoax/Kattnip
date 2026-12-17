'use strict';
// A matching excerpt is not evidence. Keep only a unique expression supported
// by a deterministic boundary trace or the current draft's measured output.
const conceptual=/\b(concept|define|definition|complexity|big.o|what is|how does|what does|syntax|teach me|explain (?:the )?(?:idea|algorithm))\b/i;
// Match Python str.split(), including its additional ASCII control separators.
const tokens=s=>s.split(/[\p{White_Space}\x1c-\x1f]+/u).filter(Boolean);
function difference(w){
  if(!w||w.outcome!=='wrong_answer'||!['tokens','exact','layout'].includes(w.comparator)||
     ![w.expected,w.observed].every(s=>typeof s==='string'&&s.length<=4096))return;
  if(w.comparator==='layout'){
    const normalized=s=>s.replaceAll('\r\n','\n').replace(/\n$/,'');
    const actual=normalized(w.observed),expected=normalized(w.expected);
    return actual!==expected?{actual,expected,comparator:'layout'}:undefined;
  }
  if(w.comparator==='exact')return w.expected!==w.observed?
    {actual:w.observed,expected:w.expected,comparator:'exact'}:undefined;
  const a=tokens(w.observed),b=tokens(w.expected);
  const at=Array.from({length:Math.max(a.length,b.length)},(_,i)=>i).find(i=>a[i]!==b[i]);
  if(at===undefined)return;
  return {actual:a[at]??'',expected:b[at]??'',token:at+1,comparator:'tokens'};
}
// Expose a single solve() only if main calls it exactly once. Replace
// declarations with spaces to retain original UTF-16 coordinates for marks.
function canonical(code){
  if(/\\\r?\n/.test(code))return '';
  const mask=part=>part.replace(/[^\n\r]/g,' ');
  let clean=code.replace(/\/\*[\s\S]*?\*\/|\/\/[^\r\n]*/g,mask)
    .replace(/^[ \t]*#[ \t]*include[ \t]*<(?:algorithm|array|bit|concepts|cstdint|cstdio|cmath|deque|functional|iomanip|iostream|iterator|limits|map|numeric|queue|ranges|set|string|sstream|tuple|utility|vector|bits\/stdc\+\+.h)>[ \t]*\r?$/gm,mask)
    .replace(/^\s*(?:using\s+(?:namespace\s+std|(?:[iu]64|ll)\s*=\s*(?:(?:std::)?u?int64_t|long long))|namespace\s+(?:rng|views)\s*=\s*std::(?:ranges|views))\s*;/gm,mask);
  if(/^\s*#/m.test(clean))return '';
  const shell=/^(\s*void\s+solve\s*\(\s*\)\s*\{)([\s\S]*)(\}\s*int\s+main\s*\(\s*\)\s*\{\s*(?:(?:std::)?ios::sync_with_stdio\s*\(\s*false\s*\)\s*;\s*(?:std::)?cin\.tie\s*\(\s*nullptr\s*\)\s*;\s*)?solve\s*\(\s*\)\s*;\s*(?:return\s+0\s*;\s*)?\}\s*)$/.exec(clean);
  if(shell)clean='int main(){'.padEnd(shell[1].length)+shell[2]+'}'.padEnd(shell[3].length);
  return clean;
}
// Recognize only a complete straight-line main. Do not infer a value from
// an arbitrary helper, a shadowed variable, a later write or another output.
function simpleMain(source){
  const body=source.replace(/^\s*#\s*include\s*<(?:iostream|bits\/stdc\+\+.h)>\s*$/gm,'')
    .replace(/^\s*using\s+namespace\s+std\s*;/,'');
  return /^\s*int\s+main\s*\(\s*(?:void\s*)?\)\s*\{([\s\S]*)\}\s*$/.exec(body)?.[1];
}
function measuredControl(clean,check,left,right,definition,limit,input){
  if(!/^[+-]?\d+$/.test(input.trim())||Number(input)!==limit||String(limit)!==(definition?.[1]??right))return;
  // The fixed long-input exercise has a passive, compile-time label table.
  const prefix=clean.slice(0,check.index)
    .replace(/constexpr const char\* \w+\[\] = \{\s*(?:"[\w ]+",\s*)+\};/,'');
  const head=simpleMain(prefix.replace(definition?.[0]??'','')+'}');
  if(head==null)return;
  const tail=clean.slice(check.index+check[0].length).trim();
  const arm=tail.replace(/\{\s*((?:std::)?cout\s*<<\s*"(?:YES|NO)"\s*;)\s*\}/g,'$1');
  const yes=/^(?:std::)?cout\s*<<\s*"YES"\s*;\s*else\s*(?:std::)?cout\s*<<\s*"NO"\s*;\s*(?:return\s+0\s*;\s*)?\}\s*$/.test(arm);
  const branch=/^(\{)?\s*(?:\+\+(\w+)|(\w+)\s*(?:\+\+|\+=\s*1))\s*;\s*(\})?\s*(?:std::)?cout\s*<<\s*(\w+)\s*(?:<<\s*(?:'\\n'|"\\n"|(?:std::)?endl)\s*)?;\s*(?:return\s+0\s*;\s*)?\}\s*$/.exec(tail);
  const counter=branch?.[5];
  if(!yes&&(!branch||!!branch[1]!==!!branch[4]||counter!==(branch[2]||branch[3])||counter===left||counter===right))return;
  const declared=new Set();
  let read=false;
  for(const part of head.trim().split(';').map(s=>s.trim())){
    if(!part)continue;
    const readName=/^(?:std::)?cin\s*>>\s*(\w+)$/.exec(part)?.[1];
    if(readName===left&&!read&&declared.has(left)){read=true;continue;}
    const vars=/^(?:int|i64|ll|long(?: long)?)\s+(.+)$/.exec(part)?.[1];
    if(!vars)return;
    for(const item of vars.split(',')){
      const name=/^\s*(\w+)\s*(=\s*0)?\s*$/.exec(item);
      if(!name||declared.has(name[1])||!(name[1]===left||name[1]===counter&&name[2]))return;
      declared.add(name[1]);
    }
  }
  if(read&&(yes||declared.has(counter)))return yes?'boolean':'count';
}
// This is an isolated mathematical example of the recognized loop, never a
// claim about execution of an unknown program, macro, function or operator.
function sumExample(code,statement,mark){
  if(!mark||!/\bsum\b/i.test(statement)||!/\bone through n\b|\b1 (?:to|through) n\b/i.test(statement))return;
  const loop=/^\s*(?:long long|int|i64|ll)\s+sum\s*=\s*0\s*;\s*(for\s*\(\s*int\s+i\s*=\s*1\s*;\s*i\s*(<=?)\s*n\s*;\s*(?:\+\+i|i\+\+)\s*\)\s*(?:sum\s*\+=\s*i\s*;|\{\s*sum\s*\+=\s*i\s*;\s*\}))\s*(?:std::)?cout\s*<<\s*sum\s*;\s*$/;
  const body=simpleMain(canonical(code))?.replace(/\breturn\s+0\s*;\s*$/,'');
  const fragment=body==null?code:body
    .replace(/^\s*(?:int|long long|i64|ll)\s+n\s*;\s*(?:std::)?cin\s*>>\s*n\s*;/,'')
    .replace(/\bsum\s*<<\s*(?:'\\n'|"\\n"|(?:std::)?endl)\s*;\s*$/,'sum;');
  const match=loop.exec(fragment);
  if(!match||!match[1].includes(mark.excerpt))return;
  return {kind:'sum',operator:match[2]};
}
function proof({code,statement,witness,passed,slug},mark,question){
  if(!mark||passed||conceptual.test(question)||!Number.isInteger(mark.start)||!Number.isInteger(mark.end)||
     mark.start<0||mark.end<=mark.start||mark.end>code.length||mark.end-mark.start>180||
     code.slice(mark.start,mark.end)!==mark.excerpt)return;
  const clean=canonical(code);
  if(!clean)return;
  const delta=difference(witness);
  if(!delta)return;
  const actual=witness.observed.trim(),expected=witness.expected.trim();
  const unique=(regex)=>{const all=[...clean.matchAll(regex)];return all.length===1?all[0]:null};
  function focus(match,part,evidence,why){
    const start=match.index+match[0].indexOf(part),end=start+part.length;
    if(mark.end<=start||mark.start>=end||code.slice(start,end)!==part)return;
    const line=code.slice(0,start).split('\n').length;
    if(/"/.test(clean.slice(code.lastIndexOf('\n',start)+1,start)))return;
    return {mark:{start,end,line,excerpt:part,confidence:'Local trace'},evidence,why};
  }
  {
    const output=unique(/\b(?:std::)?cout\s*<<\s*("(?:[^"\\]|\\[nt])*")\s*(?:;|<<\s*(?:std::)?endl\s*;)/g);
    // Peel off a single inert block around a writer. Keep the original
    // offsets for focus(), and never remove a branch or a second statement.
    const body=simpleMain(clean)?.trim()
      .replace(/^using\s+std::cout\s*;\s*/,'')
      .replace(/\breturn(?:\s+0)?\s*;\s*$/,'').trim()
      .replace(/^\{([^{}]*)\}$/,'$1');
    const single=body&&/^\s*(?:(?:std::)?string\s+(\w+)\s*;\s*(?:std::)?cin\s*>>\s*\1\s*;\s*)?(?:std::)?cout\s*<<\s*"(?:[^"\\]|\\[nt])*"\s*(?:<<\s*(?:std::)?endl\s*)?;\s*$/.test(body);
    if(output&&single){
      let value;
      try{value=JSON.parse(output[1])}catch{return}
      if((witness.comparator==='exact'?value===witness.observed:value.trim()===actual)&&
         expected.length<150&&actual.length<150){
        const autori=slug==='autori'&&(delta.token===1||delta.comparator==='layout'&&actual===delta.actual&&expected===delta.expected)&&/^[A-Z]{1,12}$/.test(actual)&&/^[A-Z]{1,12}$/.test(expected);
        const label=delta.token?'Token '+delta.token:'Exact text';
        const mismatch=label+' differs. You printed “'+delta.actual+'” and the check expects “'+delta.expected+'”.';
        return focus(output,output[1],{kind:'output',...delta,autori},
          mismatch+(autori?' How would that literal change for a different name?':
            ' Compare the first different position and run the same check again.'));
      }
    }
  }
  // No local fault marker for a program with competing decision paths.
  if((clean.match(/\bif\b/g)||[]).length!==1||/\b(?:switch|goto|throw|while|do)\b|\?/.test(clean))return;
  const check=unique(/\bif\s*\(\s*((\w+)\s*(<=|>=|>|<)\s*(\w+))\s*\)/g);
  if(!check||!statement)return;
  const [,part,left,op,right]=check;
  if(!/^[a-zA-Z_]\w*$/.test(left))return;
  const definition=unique(new RegExp('\\b(?:constexpr |const )?(?:int|long)\\s+'+right+'\\s*=\\s*(-?\\d+)\\s*;','g'));
  const values=String(witness?.input??'').trim().split(/\s+/).map(Number);
  const limit=Number(definition?.[1]??(/^\d+$/.test(right)?right:NaN));
  if(!Number.isSafeInteger(limit)||Math.abs(limit)>1e8)return;
  const strict=/\bstrictly (?:smaller|less) than\b/i.test(statement);
  const atLeast=/\bat least\b/i.test(statement);
  const expectedTerm='(?:'+limit+'|'+right+')\\b(?!\\.\\d)';
  if(/\b(?:not|unless|except|never)\s+(?:strictly|at least)\b/i.test(statement))return;
  if(atLeast&&!/(?:score (?:is |of )?|all values |values that are )at least\b/i.test(statement))return;
  if(strict===atLeast||!new RegExp((strict?'strictly (?:smaller|less) than':'at least')+'\\s+'+expectedTerm,'i').test(statement))return;
  const before=clean.slice(0,check.index);
  if(/\b(?:if|switch|return|goto|else|throw)\b|<<=|>>=|[%^&|]=/.test(before)||
     (statement.match(/\bat least\b|\bstrictly (?:smaller|less) than\b/gi)||[]).length!==1)return;
  for(const name of [right,left]){
    const writes=[...before.matchAll(new RegExp('\\b'+name+'\\s*(?:[+*/-]?=(?!=)|\\+\\+|--)|(?:\\+\\+|--)\\s*'+name+'\\b','g'))];
    if(writes.length>(name===right&&definition?1:0))return;
  }
  if(typeof witness.input!=='string'||/\\\r?\n/.test(code))return;
  const control=measuredControl(clean,check,left,right,definition,limit,witness.input);
  if(strict&&op==='<='&&control==='count'&&actual==='1'&&expected==='0'){
    const xs=[limit];
    return focus(check,part,{kind:'boundary',actual,expected,limit,values:xs},
      'At '+limit+' this comparison includes equality. The task asks for strictly smaller values, so the count becomes '+actual+' instead of '+expected+'. Trace the counter just before and after equality.');
  }
  if(atLeast&&(/\bscore\b/i.test(statement)?left!=='score':!/\ball values\b/i.test(statement)))return;
  if(atLeast&&op==='>'&&definition&&values.length===1&&values[0]===limit&&
     typeof witness.input==='string'&&witness.input.trim()&&
     /\b(?:score|count|all values|passes)\b/i.test(statement)&&
     !/\b(?:unless|except|not at least)\b/i.test(statement)){
    if(!(control==='count'&&actual==='0'&&expected==='1'||control==='boolean'&&actual==='NO'&&expected==='YES'))return;
    const why='At '+limit+' this comparison is false. The local check measured '+actual+' and expected '+expected+'. Trace the branch at equality.';
    return focus(check,part,{kind:'boundary',actual,expected,limit,relation:'inclusive',values:[limit]},why);
  }
}
module.exports={proof,difference,sumExample};
