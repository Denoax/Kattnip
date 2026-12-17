'use strict';
// Only accept a selected public problem and the sample inventory actually shown
// by this reader. Keep the snapshot out of the persistence and AI paths.
const {sha256} = require('./client');
const origin = 'https://open.kattis.com';
const judge = 'Kattnip · published samples v1';
const reasons = {
  none: 'No published samples are available for this problem.',
  rule: 'Sample comparison is unavailable for this checking rule.',
  size: 'The published samples exceed local check limits.'
};
const custom = /interactive|interaction|(?:relative|absolute|maximum|rounding|allowed|precision) error|tolerance|(?:custom|special|output) (?:judge|checker|validator)|any (?:one|valid|correct|order|solution|answer)|(?:several|multiple|different) (?:valid |correct )?(?:solutions|answers|outputs)|(?:correct|accepted) if|output-only|(?:any|(?:an? )?arbitrary|either|whichever|different) (?:valid )?(?:permutation|order(?:ing)?|sequence|arrangement)|(?:order|ordering) (?:does not matter|is (?:irrelevant|arbitrary|unimportant))|(?:arbitrarily ordered|in no particular order|permutations? (?:are|is) (?:valid|allowed|accepted)|case.insensitive|ignore case|unordered|(?:valid|acceptable|allowed) (?:responses?|outputs?|answers?)|(?:both|also) [^.!?]{0,100}\b(?:valid|accepted|allowed|correct)\b|whitespace.sensitive|one (?:on|per) (?:each )?line)|floating.point|(?:decimal places|digits after the decimal)/i;
const digest = value => sha256(JSON.stringify(value));
// Both the reader and the host must agree before a token verdict is possible.
// Match the whole instruction. Unrecognized qualifications invalidate the comparison.
const tokenOutput = /^(?:print|output|write|display|return) (?:only )?(?:(?:(?:a|an|the|one) )?(?:single )?(?:number|integer|string|digit|letter|character|answer|result|value|token|sum|product|difference|count|length|size|total|minimum|maximum)(?: [a-z])?|(?:the )?two (?:numbers|integers|names|values)|(?:the |its )?(?:abbreviation|short variation)(?: of the (?:long )?name(?:, formed from the first letter of every part)?)?|the next letter in the alphabet|the greeting exactly as shown|the number of (?:elements in strictly increasing order|values strictly less than [a-z])|the (?:sum|product|difference) (?:as (?:one |an? )?integer|(?:of |from )(?:integers from )?(?:one|1) (?:through|to) [a-z]|of [a-z] and [a-z])|(?:yes|no)(?: in (?:upper|lower)case)?|hello(?: world!)?|[a-z]|[+-]?[0-9]+|(?:yes|no|[01]) if (?:the score|[a-z]) is (?:at least|at most|greater than|less than|equal to) [0-9]+(?:\. otherwise (?:print|write|output) | and )(?:yes|no|[01])(?: otherwise)?)\.?$/i;
const layoutRule = /^(?:print|output|write) (?:two lines with one integer per line(?:\. each line must contain exactly one integer)?|(?:the numbers \d+ and \d+|two integers?)(?:,? one per line|\. each must appear on its own line)|two strings\. separate them by exactly two spaces)\.?$/i;
const layoutText = data => data.replaceAll('\r\n','\n').replace(/\n$/,'');
function comparator({blocks,samples}){
  const text=blocks.slice(1+blocks.findIndex(b=>b.kind==='heading'&&b.text.toLowerCase()==='output'))
    .map(b=>b.text).join(' ').replace(/\s+/g,' ').trim();
  if(/^(?:the )?(?:first and )?only line of output (?:should|must) contain (?:the appropriate short variation|(?:a |one )?(?:single )?(?:integer|string|letter))\.?$/i.test(text))
    return samples.every(p=>/^\S+$/.test(layoutText(p.expected)))?'layout':null;
  if(layoutRule.test(text)){
    const shape=/spaces/i.test(text)?/^\S+  \S+$/:/^[+-]?[0-9]+\n[+-]?[0-9]+$/;
    return samples.every(p=>shape.test(layoutText(p.expected)))?'layout':null;
  }
  return tokenOutput.test(text)?'tokens':null;
}
const tokens = 'Local comparison checks tokens in order and ignores spacing and line breaks.';
const preview = page => page?.reason===reasons.rule && page.samples?.length>0 && page.samples.length<=12 &&
  page.samples.every(p=>Buffer.byteLength(p.input)<=8192 && Buffer.byteLength(p.expected)<=3600);
const exact = (row, keys) => row && typeof row === 'object' && !Array.isArray(row) &&
  Object.keys(row).length === keys.length && keys.every(key => Object.hasOwn(row, key));
const plain = (s, limit, empty = false) => typeof s === 'string' && (empty || s.trim().length > 0) &&
  Buffer.byteLength(s) <= limit && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\p{Cf}\p{Cs}]/u.test(s);
const bounded = (list, max) => Array.isArray(list) && list.length <= max;
function check(ok) {
  if (!ok) throw Error('Mismatched public statement or sample result. Reselect this problem.');
}

function request(state) {
  const {problem:p,selection} = state;
  check(exact(p,['source','slug','url','version']) && p.source === 'kattis' && p.version === null &&
    typeof p.slug === 'string' && /^[a-z0-9][a-z0-9-]{0,79}$/.test(p.slug) &&
    p.url === origin + '/problems/' + p.slug &&
    Number.isSafeInteger(selection) && selection >= 0 && Number.isSafeInteger(state.generation) &&
    selection <= state.generation);
  return {problem:p,selection};
}

function validImage(src) {
  const prefix = 'data:image/png;base64,';
  if (typeof src !== 'string' || !src.startsWith(prefix) || src.length > 640000) return false;
  const raw = src.slice(prefix.length);
  const bytes = Buffer.from(raw,'base64');
  const dimension = i => bytes.readUInt32BE(i) > 1 && bytes.readUInt32BE(i) <= 1440;
  return bytes.length >= 57 && bytes.length <= 475000 && bytes.toString('base64') === raw &&
    bytes.subarray(0,16).toString('hex') === '89504e470d0a1a0a0000000d49484452' &&
    dimension(16) && dimension(20) && bytes.subarray(-12).toString('hex') === '0000000049454e44ae426082';
}

function validate(snapshot,state) {
  const {problem,selection} = request(state);
  check(exact(snapshot,['origin','slug','url','language','title','metadata','blocks','samples','selection','reason','hash','suite']));
  const {slug,url,language,title,metadata,blocks,samples,reason,hash,suite} = snapshot;
  check(snapshot.origin === origin && slug === problem.slug && url === problem.url &&
    language === 'en' && selection === snapshot.selection && plain(title,320) &&
    !/^loading(?:…|\.{3})?$/i.test(title) && Buffer.byteLength(JSON.stringify(snapshot)) <= 820000);
  check(bounded(metadata,20) && metadata.every(m => exact(m,['label','value']) &&
    plain(m.label,96) && plain(m.value,1600)) && metadata.some(m => /license/i.test(m.label)));
  check(bounded(blocks,400) && blocks.length > 0 && blocks.every(b => b?.kind === 'diagram' ?
    exact(b,['kind','text','src',...('caption' in b?['caption']:[]),...('editorial' in b?['editorial']:[])]) &&
    (!('editorial' in b)||b.editorial===true&&slug==='dragonball1')&&
    (!('caption' in b)||plain(b.caption,1600))&&plain(b.text,64000)&&validImage(b.src) :
    exact(b,['kind','text',...('math' in b?['math']:[])])&&['paragraph','pre','heading'].includes(b.kind)&&plain(b.text,64000)&&
    (!('math' in b)||bounded(b.math,8000)&&b.math.every((span,i)=>bounded(span,2)&&span.length===2&&
      span.every(Number.isSafeInteger)&&span[0]>=(i?b.math[i-1][1]:0)&&span[1]>span[0]&&span[1]<=b.text.length))) &&
    blocks.filter(b => b.kind === 'diagram').length <= 5);
  const section = heading => blocks.some((b,i) => b.kind === 'heading' && b.text.toLowerCase() === heading &&
    blocks[i+1] && blocks[i+1].kind !== 'heading');
  check((section('input') && section('output')) || section('interaction') || section('interactive protocol'));
  check(bounded(samples,64) && samples.every((p,i) => exact(p,['label','input','expected']) &&
    p.label === 'Sample ' + (i+1) && plain(p.input,64000,true) && plain(p.expected,64000)));
  const mode=comparator(snapshot);
  const text=blocks.map(b=>b.text).concat(metadata.map(m=>m.value)).join(' ').replace(/\s+/g,' ');
  check(reason === (custom.test(mode==='layout'?text.replace(/one per line/ig,''):text) ? reasons.rule :
    !samples.length ? reasons.none : !mode ? reasons.rule : samples.length > 12 ||
    samples.some(p => Buffer.byteLength(p.input) > 8192 || Buffer.byteLength(p.expected) > 3600) ? reasons.size : ''));
  check(hash === digest([origin,slug,url,language,title,metadata,blocks,samples,reason]) &&
    suite === (reason ? null : 'kattis/' + slug + '/samples-v1/' + digest([hash,samples])));
  return snapshot;
}

function revisionOf(state) {
  const r = state.revision;
  check(r && typeof r.id === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(r.id) &&
    typeof r.code === 'string' && Buffer.byteLength(r.code) <= 64000 && !/\p{Cs}/u.test(r.code) && r.sha256 === sha256(r.code));
  return r;
}

function summarize(result,state,snapshot,prior) {
  const {suite,slug,selection,hash,samples} = validate(snapshot,state);
  const revision = revisionOf(state);
  const compare=!!suite;
  check((compare || preview(snapshot)) && result && result.source === 'kattis' && result.judge === judge &&
    result.selection === selection && result.slug === slug && result.problemRevision === hash && result.suite === suite &&
    result.revisionId === revision.id && result.sha256 === revision.sha256 && result.requested === samples.length);
  const {checks,status,diagnostic} = result;
  check(bounded(checks,samples.length) && checks.every((c,i) =>
    exact(c,['id','kind','input','expected','observed','outcome','diagnostic']) &&
    c.id === 'sample-' + String(i+1).padStart(2,'0') && c.kind === 'sample' &&
    c.input === samples[i].input && c.expected === samples[i].expected &&
    ['runtime_error','time_limit',...(compare?['passed','wrong_answer']:['observed'])].includes(c.outcome) &&
    plain(c.observed,14400,true) && plain(c.diagnostic,14400,true)));
  if (status === 'compile_timeout' || status === 'compile_error') {
    check(!checks.length && plain(diagnostic,14400,true));
    return {sampleSuite:suite,label:status === 'compile_timeout' ? 'Compile timeout' : 'Compile error',
      detail:diagnostic || 'Compilation failed in the local sandbox.'};
  }
  if (status === 'budget_exhausted') {
    const limit = checks.findIndex(c => c.outcome === 'time_limit');
    check(limit >= 0);
    return {sampleSuite:suite,label:'Time limit',detail:samples[limit].label + ' exceeded the local time limit. No score.'};
  }
  check(status === 'complete' && checks.length === samples.length && checks.every(c => c.outcome !== 'time_limit'));
  if(!compare)return {label:'Example only · no score',detail:'Checking rule unknown. Compare the outputs yourself.\n'+
    checks.map((c,i)=>samples[i].label+'\nExample\n'+c.expected+'\nObserved locally\n'+
      (c.outcome==='runtime_error'?'Runtime error':c.observed||'(empty output)')).join('\n\n')};
  const mode=comparator(snapshot);
  if(mode==='layout'){
    for(const c of checks)if(['passed','wrong_answer'].includes(c.outcome))
      check((c.outcome==='passed')===(layoutText(c.observed)===layoutText(c.expected)));
  }
  const passed = checks.filter(c => c.outcome === 'passed').length;
  const evidence = {suite:digest([judge,hash,suite]),source:revision.sha256,passed:checks.map(c => c.outcome === 'passed')};
  let changes = null;
  if (prior?.suite === evidence.suite && prior.source !== evidence.source && prior.passed?.length === samples.length) {
    const recovered = evidence.passed.filter((pass,i) => pass && !prior.passed[i]).length;
    const regressed = evidence.passed.filter((pass,i) => !pass && prior.passed[i]).length;
    changes = {delta:recovered-regressed,recovered,regressed};
  }
  const index = checks.findIndex(c => c.outcome !== 'passed');
  const c = checks[index];
  const runtime = c && c.outcome === 'runtime_error';
  const witness = c && {input:c.input,expected:c.expected,observed:c.observed || (runtime ? 'Runtime error' : '(empty output)')};
  const detail = c ? samples[index].label + (runtime ? ' · runtime error' : ' · output differs') +
    '\nInput\n' + (c.input || '(empty input)') + '\nExpected\n' + c.expected + '\nObserved\n' + witness.observed :
    'Published samples matched locally. Hidden cases remain unknown.';
  const mismatch=c?.outcome==='wrong_answer'?{input:c.input,expected:c.expected,observed:c.observed,comparator:mode,outcome:c.outcome}:undefined;
  return {sampleSuite:suite,evidence,changes,witness,mismatch,caseName:c&&samples[index].label,comparator:mode,detail:detail+'\n'+(mode==='layout'?'Spacing and lines checked. CRLF and one final newline are normalized.':tokens),label:passed + '/' + checks.length + ' local samples'};
}

async function read(client,state,signal) {
  signal?.throwIfAborted();
  const snapshot = await client.api('/api/practice-reader',request(state),21500,signal);
  signal?.throwIfAborted();
  return validate(snapshot,state);
}

async function run(client,state,snapshot,prior,signal) {
  signal?.throwIfAborted();
  const {suite,hash,reason} = validate(snapshot,state);
  if (!suite && !preview(snapshot)) throw Error(reason);
  const body = {...request(state),revision:revisionOf(state),suite,hash};
  const result = await client.api('/api/practice-samples',body,39000,signal);
  signal?.throwIfAborted();
  return summarize(result,state,snapshot,prior);
}

module.exports = {read,run,validate,summarize,preview,tokens,comparator};
