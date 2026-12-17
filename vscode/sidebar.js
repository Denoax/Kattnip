'use strict';
// The view is an output surface. It never chooses the document, URI, token, command ID,
// score or source sent to a judge. Every request goes through the extension host.
const {randomBytes} = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const viewId = 'kattisEngine.inspector';
const keys = ['markers', 'details', 'hover', 'ai', 'liveChecks', 'pet', 'roam','sound'];
const allowable = new Set(['lessonSave','lessonPause','lessonResume','classroom','returnDraft','dashboard','resumePractice','about','fromFile','folder','challenge','challengeEnd','challengeRetry','tutorShow','tutorCancel','tutorAsk','tutorReveal','dismissPet',
  'dashboardImport','dashboardShare','dashboardLink','dashboardProblem','dashboardClear','importObservation','clearObservation','accountContinue','accountDownload','accountBack','accountConnect','accountManual','personalConfiguration', 'accountChoose', 'accountRefresh', 'accountUnlink', 'accountImport', 'accountWeb', 'accountProfile', 'accountCancel', 'importVerdict', 'openReceipt', 'refreshModels','selectProvider', 'coachDiagnosis', 'coachReproduce', 'coachCancel', 'petFree', 'petDock', 'petReset', 'petUp', 'petDown', 'petLeft', 'petRight', 'coachNext', 'connect', 'disconnect', 'account', 'newCode', 'cancelCode', 'copyCode', 'closePair', 'accountReview', 'openSetup', 'practiceList', 'bind', 'useFile', 'stop', 'check', 'review',
  'problem', 'statement', 'cases', 'changeMapping', 'versionPreview','accountDiagnostic', 'hint', 'explain', 'settings', 'web', 'follow',
  'pull', 'inspect', 'submit', 'submitDirect', 'cancelCheck', 'verdict', 'menu', 'draft', 'coachHint', 'coachCancel', 'coachReview',
  'coachRewrite','coachCompare','coachJump','coachContext','coachHide']);
function html(webview, root) {
  const nonce = randomBytes(24).toString('hex');
  const base = webview.asWebviewUri(root).toString();
  const csp = [`default-src 'none'`, `base-uri 'none'`, `form-action 'none'`,
    `object-src 'none'`, `style-src ${webview.cspSource} 'unsafe-inline'`,
    `font-src ${webview.cspSource}`, `img-src ${webview.cspSource} data:`,
    `script-src 'nonce-${nonce}' 'strict-dynamic'`].join('; ');
  const source = fs.readFileSync(path.join(__dirname, 'media', 'index.html'), 'utf8');
  if (!/<head>/i.test(source)) throw Error('Missing practice view document head.');
  return source.replace(/<head>/i, '<head><meta http-equiv="Content-Security-Policy" content="' + csp + '">')
    .replaceAll('{{nonce}}', nonce).replaceAll('{{base}}', base).replaceAll('{{cspSource}}', webview.cspSource);
}

function sidebar(v, context, options) {
  // An older command-only test host can exercise the same editor actions without a renderer.
  if (!v.window.registerWebviewViewProvider) return {update() {}, ready: () => false};
  const root = v.Uri.file(path.join(__dirname, 'media'));
  let active;
  const update = () => {
    const frame = active;
    if (!frame?.ready || frame.view.visible === false) return;
    const state = options.snapshot(), signature = JSON.stringify(state);
    // Avoid replacing an identical reading view for every unsynced keystroke.
    if (signature === frame.previous) return;
    frame.previous = signature;
    const missed = () => {if (frame.previous === signature) frame.previous = undefined;};
    void Promise.resolve(frame.view.webview.postMessage(state)).then(sent => { if (!sent) missed(); }, missed);
  };
  function dispose() {
    const previous = active;
    active = undefined;
    previous?.listeners.forEach(d => d.dispose());
    if (previous) options.hidden?.();
  }
  async function message(frame, data) {
    if (active !== frame || !data || typeof data !== 'object' || Array.isArray(data)) return;
    if (data.type === 'ready') {
      frame.ready = true;
      options.motion?.(data.still===true);
      frame.previous = undefined;
      update();
      return;
    }
    if (!frame.ready || data.type !== 'action' || frame.view.visible === false) return;
    try {
      if(['profileProblem','petRelease','modelOptions','chooseModel','jump','spot'].includes(data.action)&&
         options.authorized&&!await options.authorized())return;
      if(data.action==='petPress')return options.press?.(data.id);
      if(data.action==='petRelease')return await options.release?.(data.id,data.clicked===true);
      if(data.action==='profileProblem')return await options.profileProblem?.(data.slug);
      if(data.action==='motion')return options.motion?.(data.still===true);
      if (data.action === 'modelOptions') return await options.modelOptions?.();
      if (data.action === 'chooseModel') return options.chooseModel?.(data.model, data.effort);
      if (data.action === 'wander') return options.wander?.();
      if (data.action === 'spot') return options.spot(data.id);
      if (data.action === 'jump' && typeof data.id === 'string') return await options.jump(data.id);
      if (data.action === 'toggle' && keys.includes(data.key)) return await options.toggle(data.key);
      if (allowable.has(data.action)) await options.act(data.action,data);
    } catch (e) { options.fail(e); }
  }
  const provider = {
    resolveWebviewView(view) {
      dispose();
      const webview = view.webview;
      const frame = active = {view, ready: false, listeners: []};
      webview.options = {enableScripts: true, enableCommandUris: false, localResourceRoots: [root]};
      frame.listeners.push(webview.onDidReceiveMessage(msg => message(frame, msg)),
        view.onDidChangeVisibility(() => {
          if (view.visible) update();
          else options.hidden?.();
        }),
        view.onDidDispose(() => { if (active === frame) dispose(); }));
      webview.html = html(webview, root);
    }
  };
  context.subscriptions.push(v.window.registerWebviewViewProvider(viewId, provider), {dispose});
  return {update, ready: () => Boolean(active?.ready && active.view.visible)};
}

module.exports = {sidebar, keys, viewId, html};
