'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {sha256, Client, valid} = require('./client');
const {summarize} = require('./extension');
const {harness, Document, Point, originalRun, coachingInfo, coachingReply} = require('./harness');
const p = {url: 'http://127.0.0.1:8765/practice/boundary-beacon', slug: 'boundary-beacon',
  source: 'original', version: 'commission-001.1'};
const code = 'int main() { std::upper_bound(v.begin(),v.end(),x); }';
const rev = text => ({id: 'abc', code: text, sha256: sha256(text)});
const fixture = () => ({generation: 43, problem: p, revision: rev('remote')});
function host(t) {
  let state = fixture();
  const calls = [], apis = [];
  const client = {
    start: async () => state,
    call: async (name, args) => {
      calls.push([name, args]);
      if (name === 'get_state') return state;
      if (name === 'analyze_code') return {notes: []};
      if (args.base !== state.generation) throw Error('Conflict');
      return state = {...state, generation: args.base + 1, revision: rev(args.code)};
    },
    api: async (path, body) => {
      apis.push([path, body]);
      return path === '/api/coach-status' ? coachingInfo : coachingReply(body);
    }
  };
  const h = harness('fixture', code, () => client);
  t.after(h.dispose);
  return Object.assign(h, {calls, apis, client, remote: next => {state = next;}});
}

test('a pending copy cannot open a previous problem after a remote change', async t => {
  const h = host(t);
  await h.run('connect');
  const open = h.v.workspace.openTextDocument;
  h.v.workspace.openTextDocument = async opts => {
    h.remote({problem: {slug:'hello', source:'kattis', url:'https://open.kattis.com/problems/hello'},
      generation: 44, revision: rev('hello draft')});
    await h.api.poll();
    return open(opts);
  };
  await h.run('pull');
  assert.equal(h.opened, undefined);
  await h.run('pull');
  assert.equal(h.opened.getText(), 'hello draft');
});
test('Stop or Disconnect wins against a late sharing or pairing prompt', async t => {
  const h = host(t);
  await h.run('connect');
  const binding = h.run('bind');
  await h.run('stop');
  await binding;
  assert.equal(h.calls.length, 0);
  const pairing = h.run('connect');
  await h.run('disconnect');
  await pairing;
  assert.match(h.status.text, /debug-disconnect/);
});
test('save-only events do not invalidate notes or publish the same source', async t => {
  const h = host(t);
  await h.run('connect'); await h.run('bind');
  h.events.emit('edit', {document:h.doc, contentChanges: []});
  await h.api.publish();
  assert.equal(h.calls.filter(c => c[0] === 'push_revision').length, 1);
  assert.equal(h.ranges.length, 1);
});
test('a delayed poll failure cannot disconnect a newer accepted write', async t => {
  const h = host(t);
  await h.run('connect');
  const call = h.client.call;
  let rejectPoll;
  h.client.call = (method, args) => method === 'get_state'
    ? new Promise((resolve, reject) => {rejectPoll = reject;}) : call(method, args);
  const polling = h.api.poll();
  await h.run('bind');
  rejectPoll(Error('Late poll'));
  await polling;
  assert.equal(h.mirror(), code);
  assert.match(h.status.tooltip, /Sharing example/);
});
test('status and inspection correlate selection and shared source, pending text hides old digest', async t => {
  const h = host(t);
  const selectedAt = '2026-01-01T00:00:01Z', at = '2026-01-01T00:00:03Z';
  h.remote({...fixture(), selectedAt, revision: {...rev('remote'), at}});
  await h.run('connect'); await h.run('inspect');
  for (const value of [selectedAt, at, sha256('remote'), p.url]) {
    assert.ok(h.messages.at(-1)[1].detail.includes(value));
    assert.ok(h.status.tooltip.includes(value));
  }
  assert.ok(h.status.text.includes(sha256('remote').slice(0, 8)));
  await h.run('bind'); h.edit('unpublished');
  assert.match(h.status.text, /pending/);
  assert.ok(!h.status.text.includes(sha256(code).slice(0, 8)));
});
test('AI answer does not cross a split-editor switch on the same file', async t => {
  const h = host(t);
  await h.run('connect'); await h.run('bind');
  h.config.ai = true;
  const api = h.client.api;
  h.client.api = async (path, body) => {
    if (path === '/api/coach') h.v.window.activeTextEditor = {...h.editor};
    return api(path, body);
  };
  await h.run('explain');
  await h.consent();
  assert.equal(h.apis.at(-1)[0], '/api/coach');
  assert.equal(h.api.snapshot().coach.text, undefined);
  assert.ok(!h.api.snapshot().coach.busy);
  assert.doesNotMatch(h.messages.at(-1)[0], /AI hypothesis/);
});

test('MCP client rejects tampered hashes, forged URLs and malformed tokens', async () => {
  const state = fixture();
  assert.ok(valid(state));
  assert.ok(!valid({...state, revision: {...state.revision, code: 'other'}}));
  assert.ok(!valid({...state, problem: {...p, url: p.url + '?secret'}}));
  assert.throws(() => new Client('123'));
  const c = new Client('a'.repeat(43), async () => ({jsonrpc: '2.0', id: 99, result: {}}));
  await assert.rejects(c.start(), /Invalid MCP/);
});
test('pairing follows only, read-only and untitled routes preserve buffer, cancel binds nothing', async t => {
  const h = host(t);
  await h.run('connect');
  assert.match(h.status.text, /boundary-beacon/);
  await h.run('follow');
  assert.equal(h.opened.getText(), 'remote');
  await h.run('pull');
  assert.equal(h.opened.uri.scheme, 'untitled');
  assert.equal(h.doc.getText(), code);
  h.confirm = false;
  await h.run('bind');
  h.edit('unshared');
  await h.api.publish();
  assert.equal(h.calls.length, 0);
});
test('only bound file publishes, original-task hover and keyboard routes, edits clear stale marks', async t => {
  const h = host(t);
  await h.run('connect');
  await h.run('bind');
  assert.equal(h.mirror(), code);
  assert.equal(h.ranges.length, 1);
  const first = h.ranges[0].start;
  assert.match(h.hover(first).contents[0].value, /equality/);
  assert.equal(h.hover(new Point(1, 0)), undefined);
  h.config.hover = false;
  assert.equal(h.hover(first), undefined);
  await h.run('hint');
  assert.match(h.messages.at(-1)[0], /equality/);
  h.edit('private', new Document('unrelated'));
  await h.api.publish();
  assert.equal(h.calls.filter(c => c[0] === 'push_revision').length, 1);
  h.edit('int main() {}');
  assert.equal(h.ranges.length, 0);
  await h.api.publish();
  assert.equal(h.mirror(), 'int main() {}');
  h.events.emit('close', h.doc);
  h.edit('secret');
  await h.api.publish();
  assert.equal(h.mirror(), 'int main() {}');
  assert.deepEqual(h.apis, []);
});
test('pending edit cannot follow a different problem, including identical local slug', async t => {
  const h = host(t);
  await h.run('connect'); await h.run('bind');
  h.edit('still local');
  h.remote({problem: {source: 'kattis', slug: p.slug, url: 'https://open.kattis.com/problems/' + p.slug},
    generation: 45, revision: rev(code)});
  await h.api.poll(); await h.api.publish();
  assert.equal(h.doc.getText(), 'still local');
  assert.equal(h.mirror(), code);
  assert.equal(h.calls.filter(c => c[0] === 'push_revision').length, 1);
  h.edit(code); await h.run('bind');
  assert.equal(h.ranges.length, 0);
  assert.deepEqual(h.apis, []);
});
test('CAS rejection pauses sharing and keeps the local document intact', async t => {
  const h = host(t);
  await h.run('connect'); await h.run('bind');
  h.remote({...fixture(), generation: 45});
  h.edit('diverged'); await h.api.publish();
  assert.match(h.messages.at(-1)[0], /Conflict/);
  await h.api.poll();
  h.edit('preserved'); await h.api.publish();
  assert.equal(h.doc.getText(), 'preserved');
  assert.equal(h.mirror(), 'remote');
});
test('per-selection paid AI requires opt-in and consent, stale answer is discarded', async t => {
  const h = host(t);
  await h.run('connect'); await h.run('bind'); await h.run('explain');
  assert.equal(h.apis.length, 0);
  h.config.ai=true;
  await h.run('explain');
  assert.deepEqual(h.apis.map(a=>a[0]),['/api/coach-status']);
  await h.consent(false);
  assert.equal(h.apis.filter(([path])=>path==='/api/coach').length,0);
  await h.run('explain');await h.consent();
  const sent=h.apis.filter(([path])=>path==='/api/coach');
  assert.equal(sent.length,1);assert.equal(sent[0][1].code,'int ');
  assert.match(h.api.snapshot().coach.text,/An explanation/);
  const api=h.client.api;
  h.client.api=(path,body)=>{
    if(path==='/api/coach')h.edit('new draft');
    return api(path,body);
  };
  await h.run('explain');await h.consent();
  assert.equal(h.api.snapshot().coach.text,undefined);
  assert.equal(h.ranges.length,0);
});
for (const endpoint of ['/api/coach-status','/api/coach']) {
  test(endpoint+' shows a private current error and discards failures after AI is switched off',async t=>{
    const h=host(t);
    await h.run('connect');await h.run('bind');
    h.config.ai=true;
    const api=h.client.api;
    h.client.api=async(path,body)=>{
      if(path!==endpoint)return api(path,body);
      throw Error('Sensitive transport failure');
    };
    await h.run('explain');
    if(endpoint==='/api/coach')await h.consent();
    assert.match(h.api.snapshot().coach.error,/unavailable|No verified guidance/);
    assert.doesNotMatch(JSON.stringify(h.api.snapshot()),/Sensitive transport failure/);
    let started,reject;
    const pending=new Promise((_,fail)=>{reject=fail;});
    const requested=new Promise(resolve=>{started=resolve;});
    h.client.api=(path,body)=>{
      if(path!==endpoint)return api(path,body);
      started();
      return pending;
    };
    const action=h.run('explain');
    if(endpoint==='/api/coach'){await action;await h.consent();}
    await requested;
    h.config.ai=false;
    h.events.emit('config',{affectsConfiguration:key=>['kattisEngine','kattisEngine.ai'].includes(key)});
    const messages=h.messages.length;
    reject(Error('Expired request failure'));
    await action;
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(h.api.snapshot().notice,'');
    assert.equal(h.api.snapshot().coach.error,undefined);
    assert.equal(h.messages.length,messages);
  });
}
test('score needs complete matching run with no timeout, first witness retained', () => {
  const r = rev(code);
  const run = originalRun(p, r, ['wrong_answer']);
  run.checks[0].observed = '5';
  assert.equal(summarize(run, p, r).label, '28/29 local');
  assert.match(summarize(run, p, r).detail, /Expected 2\nObserved 5/);
  assert.equal(summarize(originalRun(p, r, ['time_limit']), p, r).label, 'Incomplete');
  assert.equal(summarize({...run, checks: []}, p, r).label, 'Incomplete');
  assert.deepEqual(summarize({...run, status:'compile_error', checks:[], diagnostic:'Cannot compile'}, p, r),
    {label:'Incomplete', detail:'Cannot compile'});
  assert.throws(() => summarize(run, p, rev('new')), /Mismatched/);
});
test('compiler diagnostics explain the sandbox filename and retain the complete error', () => {
  const r = rev(code);
  const diagnostic = 'main.cpp:4:12: error: missing semicolon\n    return 0\n            ^';
  const run = {...originalRun(p, r), status:'compile_error', checks:[], diagnostic};
  assert.deepEqual(summarize(run, p, r), {
    label:'Incomplete', detail:'The sandbox compiles this buffer as main.cpp.\n' + diagnostic
  });
});
test('Kattis checks use only the personal suite, display historical results and clear on edit', async t => {
  const h = host(t);
  const problem = {url: 'https://open.kattis.com/problems/hello', source: 'kattis', slug: 'hello', version: null};
  h.remote({generation: 43, problem, revision: null});
  const suite = 'kattis/hello/personal-v1/' + '1'.repeat(64);
  const run = {revisionId: rev(code).id, sha256: sha256(code), judge: 'Kattis Engine · personal checks', problemRevision: null,
    suite, status: 'complete', requested: 1, checks: [{kind: 'personal', outcome: 'passed'}]};
  let activeSuite = suite, changeDuringRun = false;
  h.client.api = async (path, body) => {
    if (path === '/api/practice-cases') return {suite: activeSuite};
    assert.equal(path, '/api/evaluate');
    assert.equal(body.suite, suite);
    assert.equal(body.problem.url, problem.url);
    if (changeDuringRun) activeSuite = 'changed';
    return run;
  };
  await h.run('connect'); await h.run('bind'); await h.run('check');
  assert.match(h.status.text, /1\/1 personal · last run/);
  assert.match(h.status.tooltip, /Rerun after changing cases/);
  assert.throws(() => summarize({...run, suite: suite.replace('hello', 'other')}, problem, rev(code)), /Mismatched/);
  assert.throws(() => summarize({...run, judge: 'unexpected'}, problem, rev(code)), /Mismatched/);
  changeDuringRun = true;
  await h.run('check');
  assert.match(h.status.tooltip, /Personal cases changed/);
  assert.doesNotMatch(h.status.text, /1\/1 personal/);
  h.edit('fresh');
  assert.doesNotMatch(h.status.text, /personal/);
});
test('recovery and regression are counted separately only on identical suites', () => {
  const before = rev('A'), after = rev('B');
  const a = summarize(originalRun(p, before, ['wrong_answer', 'passed']), p, before);
  const run = originalRun(p, after, ['passed', 'wrong_answer']);
  assert.match(summarize(run, p, after, a.evidence).detail, /1 recovered · 1 regressed/);
  const different = {...p, slug:'relay-windows'};
  assert.doesNotMatch(summarize(originalRun(different, after), different, after, a.evidence).detail, /recovered/);
});
test('retired comparison command is absent and legacy notes do not offer it', async t => {
  const h=host(t);
  await h.run('connect');await h.run('bind');
  assert(!Object.hasOwn(h.commands,'kattisEngine.trial'));
  assert(!require('./package.json').contributes.commands.some(row=>row.command==='kattisEngine.trial'));
  assert(!h.api.snapshot().markers.some(row=>Object.hasOwn(row,'trial')));
  assert(!h.apis.some(([route])=>route==='/api/intervention'));
  assert.equal(h.doc.getText(),code);
});

test('only the complete pinned inventory and judge earn an original suite grade', () => {
  const revision = rev(code);
  for (const [slug, total] of [['boundary-beacon', 29], ['relay-windows', 29], ['workshop-grants', 8]]) {
    const problem = {...p, slug, version:require('./catalog.json')[slug].version};
    const run = originalRun(problem, revision);
    const score = changes => summarize({...run, ...changes}, problem, revision);
    assert.equal(score({}).label, total + '/' + total + ' local');
    const checks = run.checks;
    // Single-case probes have the same suite ID as the complete assessment.
    assert.throws(() => score({requested:1, checks:checks.slice(0, 1)}), /Mismatched/);
    assert.throws(() => score({judge:'unknown'}), /Mismatched/);
    assert.throws(() => score({suite:run.suite.slice(0,-1) + '9'}), /Mismatched/);
    assert.throws(() => score({checks:[...checks].reverse()}), /Mismatched/);
    assert.throws(() => score({checks:[checks[1], ...checks.slice(1)]}), /Mismatched/);
    for (const field of ['id', 'kind', 'input', 'expected']) {
      assert.throws(() => score({checks:[{...checks[0], [field]:'changed'}, ...checks.slice(1)]}), /Mismatched/);
    }
  }
});

test('turning off automatic checks while loading cases blocks a late compilation', async t=>{
  const h=host(t);
  h.remote({generation:43,problem:{url:'https://open.kattis.com/problems/hello',source:'kattis',slug:'hello',version:null},revision:null});
  h.config.liveChecks=true;
  const requests=[];
  let resolveSuite;
  const started=new Promise(ready=>{
    h.client.api=async path=>{
      requests.push(path);
      if(path==='/api/practice-cases'){
        if(resolveSuite)return {suite:'kattis/hello/personal-v1/'+'1'.repeat(64)};
        return new Promise(resolve=>{resolveSuite=resolve;ready()});
      }
      throw Error('No compile should start');
    };
  });
  await h.run('connect');
  await h.run('bind');
  await started;
  h.config.liveChecks=false;
  h.events.emit('config',{affectsConfiguration:key=>['kattisEngine','kattisEngine.liveChecks'].includes(key)});
  resolveSuite({suite:'kattis/hello/personal-v1/'+'1'.repeat(64)});
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(requests,['/api/practice-cases']);
  assert.equal(h.api.snapshot().checking,false);
  await h.run('check');
  assert.equal(requests.at(-1),'/api/evaluate');
});
test('rapid Connect activations bootstrap once, a disconnect wins, retry never asks for secrets', async t => {
  const h = host(t);
  let boots = 0, finish;
  h.v.window.showInputBox = () => assert.fail('Unexpected prompt');
  h.bootstrap = () => {
    boots++;
    return new Promise(resolve => {finish = resolve;});
  };
  const pending = h.run('connect');
  const duplicate = h.run('connect');
  assert.equal(boots, 1);
  await h.run('disconnect');
  finish('fixture');
  await Promise.all([pending, duplicate]);
  assert.match(h.status.text, /debug-disconnect/);
  const retry = h.run('connect');
  assert.equal(boots, 2);
  finish('fixture');
  await retry;
  assert.equal(h.api.snapshot().connection.state,'paired');
  assert.doesNotMatch(h.status.text, /debug-disconnect/);
});
