'use strict';
const {attach} = require('./extension');
const {EventEmitter} = require('node:events');

class Point {
  constructor(line, character) {Object.assign(this, {line, character});}
  isEqual(p) {return this.line === p.line && this.character === p.character;}
}
class Range {
  constructor(i, a, j, b) {
    [this.start, this.end] = i instanceof Point ? [i, a] : [new Point(i, a), new Point(j, b)];
    this.isEmpty = this.start.isEqual(this.end);
  }
  get active() {return this.end;}
  contains(p) {return this.start.line === p.line && this.start.character <= p.character && this.end.character >= p.character;}
  isEqual(r) {return this.start.isEqual(r.start) && this.end.isEqual(r.end);}
}
class MarkdownString {
  value = '';
  appendText(s) {this.value += s; return this;}
  appendMarkdown(s) {this.value += s; return this;}
}
class Document {
  constructor(content, scheme = 'file') {
    this.content = content;
    this.languageId = 'cpp';
    this.fileName = 'example.cpp';
    this.version = 1;
    this.uri = {scheme};
  }
  get lineCount() {return this.content.split('\n').length;}
  lineAt(i) {
    const text = this.content.split('\n')[i];
    return {text, range:new Range(i,0,i,text.length), firstNonWhitespaceCharacterIndex: text.search(/\S/)};
  }
  offsetAt(p) {
    return this.content.split('\n').slice(0,p.line).reduce((n,l)=>n+l.length+1,0)+p.character;
  }
  positionAt(i) {
    const lines=this.content.slice(0,i).split('\n');
    return new Point(lines.length-1,lines.at(-1).length);
  }
  getText(r) {return r ? this.content.slice(this.offsetAt(r.start),this.offsetAt(r.end)) : this.content;}
}
function harness(token, code, factory, withView = false) {
  const h = {events: new EventEmitter(), status: {}, commands: {}, messages: [], confirm: true,
    config: {markers: true, details: true, hover: true, ai: false, liveChecks: false}};
  const doc = h.doc = new Document(code);
  const editor = h.editor = {document: doc, selection: new Range(0, 0, 0, 4),
    setDecorations: (_, ranges) => { h.ranges = ranges; }, revealRange() {}};
  const sub = key => fn => { h.events.on(key, fn); return {dispose() {h.events.off(key, fn);}}; };
  const noop = {dispose() {}};
  const v = h.v = {
    Range, Selection: Range, MarkdownString, Uri: {parse: s => s}, ViewColumn: {Beside: 2},
    Hover: class { constructor(contents, range) {Object.assign(this, {contents, range});} },
    EventEmitter: class {event = sub('mirror'); fire(uri) {h.events.emit('mirror', uri);} dispose() {}},
    StatusBarAlignment: {}, DecorationRangeBehavior: {},
    window: {
      activeTextEditor: editor, visibleTextEditors: [editor],
      onDidChangeActiveTextEditor: sub('active'), onDidChangeTextEditorSelection: sub('selection'),
      createWebviewPanel(id,title,show,options) {
        const p=h.preview={id,title,show,options,visible:true,
          webview:{onDidReceiveMessage(fn){p.send=fn;return noop;}},
          onDidDispose(fn){this.close=fn;return noop;},
          onDidChangeViewState(fn){this.change=fn;return noop;},
          reveal(){this.visible=true;},
          dispose(){this.visible=false;this.close();}};
        if(id==='kattnip.case')setImmediate(async()=>{
          if(!p.visible)return;
          const [input,expected]=JSON.parse(/const original=(\[.*?\]),fields=/.exec(p.webview.html)[1]);
          p.send(await h.caseReply?.({input,expected})||{op:'cancel'});
        });
        return p;
      },
      createStatusBarItem: () => Object.assign(h.status, noop, {show() {}}),
      createTextEditorDecorationType: () => noop, onDidChangeVisibleTextEditors: sub('visible'),
      showInputBox: async () => token,
      showWarningMessage: async (s, options, action) => {h.messages.push([s, options]); return h.confirm ? action : undefined;},
      showInformationMessage: async (...args) => h.messages.push(args),
      showQuickPick: async items => items[0],
      showTextDocument: async d => {h.opened = d; return editor;}
    },
    commands: {registerCommand: (name, fn) => {h.commands[name] = fn; return noop;}},
    workspace: {isTrusted:true,
      getConfiguration: () => ({get: key => h.config[key]}),
      registerTextDocumentContentProvider: (scheme, p) => {h.mirror = () => p.provideTextDocumentContent(scheme + ':/Live.cpp'); return noop;},
      onDidChangeTextDocument: sub('edit'), onDidCloseTextDocument: sub('close'), onDidChangeConfiguration: sub('config'),
      openTextDocument: async opts => typeof opts === 'string' ? new Document(h.mirror(), 'kattis-engine') :
        new Document(opts.content, 'untitled')
    },
    languages: {registerHoverProvider: (_, p) => {h.hover = pos => p.provideHover(doc, pos); return noop;}},
    env: {clipboard: {writeText: async text => {h.link = text;}}}
  };
  if (withView) {
    h.config.pet = true;
    h.config.roam = true;
    v.ConfigurationTarget = {Global: 1};
    v.Uri.file = p => p;
    v.Uri.joinPath = (...parts) => parts.join('/');
    v.window.activeColorTheme = {kind: 2};
    v.window.createTextEditorDecorationType = options => ({...options, ...noop});
    editor.setDecorations = (type, ranges) => {
      if (type.gutterIconPath) h.orb = ranges;
      else if (type.backgroundColor) h.highlight = ranges;
      else h.ranges = ranges;
    };
    v.workspace.getConfiguration = () => ({
      get: key => h.config[key],
      update: async (key, value, target) => {
        if (target !== 1) throw Error('Wrong configuration scope');
        h.config[key] = value;
        h.events.emit('config', {affectsConfiguration: section =>
          section === 'kattisEngine' || section === 'kattisEngine.' + key});
      }
    });
    v.window.registerWebviewViewProvider = (id, provider) => {
      h.viewId = id;
      h.views = [];
      h.openView = () => {
        const snapshots = [], events = new EventEmitter();
        const on = key => fn => {
          events.on(key, fn);
          return {dispose() {events.off(key, fn);}};
        };
        const view = {
          visible: true, snapshots, onDidChangeVisibility: on('visibility'), onDidDispose: on('disposed'),
          webview: {cspSource: 'https://test.invalid', asWebviewUri: () => 'https://test.invalid/media',
            onDidReceiveMessage: on('receive'), postMessage: async s => {snapshots.push(s); return true;}},
          send: m => Promise.all(events.listeners('receive').map(fn => fn(m))),
          show: value => {view.visible = value; events.emit('visibility');},
          close: () => events.emit('disposed'),
          current: () => snapshots.at(-1)
        };
        h.views.push(view);
        provider.resolveWebviewView(view);
        return view;
      };
      return noop;
    };
    h.dispatches = [];
    v.commands.getCommands = async () => [];
    v.env.openExternal=async uri=>{h.dispatches.push(['external',uri]);return true;};
    v.commands.executeCommand = async (...args) => h.dispatches.push(args);
  }
  const context = h.context = {subscriptions: [], extensionUri: __dirname};
  h.bootstrap = async () => token;
  h.pairRequest = async (_client, {action}) => ({protocol:18,state:action==='issue' || action==='state'?'paired':'offline'});
  h.api = attach(v, context, factory, () => h.bootstrap(), (...args) => h.pairRequest(...args));
  h.run = name => h.commands['kattisEngine.' + name]();
  h.consent=async(yes=true)=>{
    if(!h.preview?.visible)throw Error('Expected a visible preview.');
    h.preview.send(yes?{scope:0,statement:'',example:''}:{cancel:true});
    await new Promise(resolve=>setImmediate(resolve));
  };
  h.edit = (text, d = doc) => {d.content = text; d.version++; h.events.emit('edit', {document: d});};
  h.dispose = () => context.subscriptions.forEach(sub => sub.dispose());
  return h;
}
// Load the pinned inventory in tests only. No compiler, judge run or service.
let fixtures;
function originalRun(problem, revision, outcomes = []) {
  fixtures ??= JSON.parse(require('node:child_process').execFileSync('python3', ['-B', '-c',
    'import json; from engine.judge import CASES, JUDGE, SUITES; print(json.dumps([CASES, JUDGE, SUITES]))'
  ], {cwd: require('node:path').resolve(__dirname, '..'), encoding: 'utf8'}));
  const [cases, judge, suites] = fixtures;
  const checks = Object.values(cases[problem.slug]).map((c, i) => ({...c, outcome: outcomes[i] || 'passed'}));
  return {revisionId: revision.id, sha256: revision.sha256, problemRevision: problem.version,
    suite: suites[problem.slug], judge, status: 'complete', requested: checks.length, checks};
}

const coachingInfo={enabled:true,provider:'openai',model:'named',apiKey:'credential-canary',
  models:[{model:'named',efforts:[]},{model:'second',efforts:['low','high'],secret:'credential-canary'}],
  generation:'a'.repeat(32),endpoint:'openai-responses',operations:['hint','review','selection','diagnosis']};
function coachingReply(body){
  return {...Object.fromEntries(require('./analysis015').correlation.map(k=>[k,body[k]])),
    behavior:'An explanation',trace:'Test trace.',invariant_and_cost:'Test invariant.',
    experiment_question:'What happens at equality?',line:1,elapsedMs:1};
}
module.exports = {harness, Document, Point, originalRun, coachingInfo, coachingReply};
