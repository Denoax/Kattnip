'use strict';
const {saved}=require('./upload017.fixture');
// Synthetic users and responses only. The OS launcher, host keyring and
// network transport are replaced in memory before any interaction.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createSubmission}=require('./submission');
const {credentialKey,origin}=require('./account015');
const {openExternal,destination}=require('./external016');
const {sha256}=require('./client');
const generated=()=>require('node:crypto').randomBytes(20).toString('base64url');
const okay=(text='Logged in as example',code=200)=>({code,text,headers:{'set-cookie':['session=fake; Secure; Path=/']}});
function host(t) {
  const pairs=new Map(),inputs=[],prompts=[],dialogs=[],routes=[],urls=[],notes=[];
  const h={pairs,inputs,prompts,dialogs,routes,urls,notes,respond:()=>okay(),allow:true};
  const v=h.v={workspace:{isTrusted:true,workspaceFolders:[]},Uri:{parse:x=>x},
    env:{openExternal:async url=>{urls.push(url);return true;}},window:{
      showInputBox:async options=>{
        prompts.push(options);
        assert.equal(options.ignoreFocusOut,true);
        if(options.password){
          assert.equal(options.value,undefined);
          assert.equal(options.password,true);
        }
        return inputs.shift();
      },
      showWarningMessage:async(...args)=>{dialogs.push(args);return h.allow?args[2]:undefined;},
      showInformationMessage:async message=>notes.push(message),
    }};
  const code='int main(){}';
  const doc={languageId:'cpp',fileName:'sample.cpp',version:8,isDirty:true,getText:()=>code,uri:{scheme:'file'}};
  v.window.activeTextEditor={document:doc};
  const state={problem:{slug:'hello',url:origin+'/problems/hello',source:'kattis'},generation:22,
    revision:{code,sha256:sha256(code),id:'first'}};
  const snapshot=h.snapshot={client:{call:async()=>state},state,bound:doc,current:true};
  const secrets=h.secrets={get:async k=>pairs.get(k),store:async(k,val)=>pairs.set(k,val),delete:async k=>pairs.delete(k)};
  const context={secrets,...saved(snapshot)};
  h.newClient=()=>{
    const client=createSubmission({v,context,snapshot:()=>snapshot,notify:()=>{}},{
      request:async req=>{routes.push(req.route);return h.respond(req);},
      account:()=>{if(h.file)return h.file;throw Error('No configured file in fixture');}});
    t.after(()=>client.dispose());
    return client;
  };
  h.api=h.newClient();
  h.connect=async (...values)=>{inputs.push(...values);return h.api.connectAccount('guided');};
  h.clean=value=>{
    const visible=JSON.stringify([h.api.status(),h.api.accountStatus(),prompts,dialogs,urls,notes,
      [...pairs].filter(([key])=>key!==credentialKey)]);
    assert.ok(!visible.includes(value)&&!visible.includes('session=fake'));
  };
  return h;
}

test('016 first use, existing association on restart, protected replacement, unlink and no clipboard',async t=>{
  const h=host(t),token=generated(),replacement=generated();
  await h.connect('example',token);
  assert.deepEqual(h.urls,[]);assert.deepEqual(h.routes,['/login']);
  assert.equal(h.prompts[0].value,'');assert.equal(h.prompts[1].password,true);
  assert.match(h.prompts[0].prompt,/Download your personal configuration/);
  assert.equal(h.api.accountStatus().verified,true);
  assert.equal(h.pairs.size,1);assert.ok(h.pairs.get(credentialKey).includes(token));
  h.api.dispose();h.api=h.newClient();
  await assert.rejects(h.connect('example',''),/token/);
  assert.equal(h.prompts[2].value,'');
  assert.equal(h.routes.length,1);
  await h.api.connectAccount('existing');
  assert.equal(h.api.accountStatus().verified,true);
  h.respond=()=>okay('Logged in as alternate');
  await h.connect('alternate',replacement);
  assert.match(h.dialogs.at(-1)[1].detail,/alternate.*example/);
  assert.equal(h.api.accountStatus().username,'alternate');
  assert.ok(h.pairs.get(credentialKey).includes(replacement)&&!h.pairs.get(credentialKey).includes(token));
  h.clean(token);h.clean(replacement);
  await h.api.unlink();
  assert.equal(h.pairs.size,0);assert.equal(h.api.accountStatus().verified,false);
});

test('016 cancelling the username, masked field or replacement leaves the original account and storage intact',async t=>{
  const h=host(t),token=generated();
  await h.connect('example',token);
  await h.connect(undefined);
  await h.connect('example',undefined);
  h.allow=false;await h.connect('other',generated());
  assert.deepEqual(h.routes,['/login']);
  assert.equal(h.api.accountStatus().username,'example');
  assert.ok(h.pairs.get(credentialKey).includes(token));
  h.allow=true;h.respond=()=>okay('Revoked token',403);
  await assert.rejects(h.connect('other',generated()),/denied/);
  assert.equal(h.api.accountStatus().username,undefined);
  assert.ok(h.pairs.get(credentialKey).includes(token));
  h.clean(token);
});

test('016 known private file stays in place and does not migrate when verified',async t=>{
  const h=host(t);
  h.file={username:'example',token:generated(),login:'/login/email/'};
  await h.api.connectAccount('existing');
  assert.equal(h.prompts.length,0);assert.equal(h.pairs.size,0);
  assert.deepEqual(h.routes,['/login/email/']);h.clean(h.file.token);
  await h.api.unlink();assert.ok(h.file.token);
});

test('016 rejects wrong account, revoked or expired token, 403, 429, missing identity and malformed input',async t=>{
  for(const response of [okay('Logged in as wrong'),okay('Token revoked'),okay('Token expired'),
    okay('Forbidden',403),okay('Try later',429),okay('<html>login</html>'),okay('')]){
    const h=host(t),token=generated();h.respond=()=>response;
    await assert.rejects(h.connect('example',token));
    assert.equal(h.api.accountStatus().verified,false);assert.equal(h.pairs.size,0);
    assert.deepEqual(h.routes,['/login']);h.clean(token);
    h.snapshot.bound.isDirty=true;await h.api.openSubmit();assert.equal(h.urls.at(-1),origin+'/problems/hello');
    assert.match(h.notes.at(-1),/Version 8 has unsaved changes.*No solution sent/);
  }
  for(const values of [['',''],['example',''],['example','password=do-not-send'],['example','token: foo']]){
    const h=host(t);await assert.rejects(h.connect(...values));
    assert.equal(h.pairs.size+h.routes.length,0);
  }
});

test('021 unnamed script success blocks direct upload without profile rights or fetching a configuration',async t=>{
  const h=host(t),token=generated();h.respond=()=>okay('Login successful.');
  await h.connect('example',token);
  const status=h.api.accountStatus();
  assert.equal(status.verified,false);assert.equal(status.credentialsAccepted,true);
  assert.equal(status.username,undefined);
  h.allow=false;await assert.rejects(h.api.submit(),/Verify/);
  assert.equal(status.uploadReady,false);
  await h.api.openSubmit();assert.equal(h.api.status(),null);
  assert.deepEqual(h.routes,['/login']);h.clean(token);
  assert.equal(h.pairs.size,1);
  await h.api.unlink();assert.equal(h.pairs.size,0);
});

test('016 uncertain delivery cannot open a guessed receipt, and system-launch failure cannot repeat the send',async t=>{
  for(const ambiguous of [false,true]){
    const h=host(t),token=generated();
    await h.connect('example',token);
    h.respond=req=>req.route==='/login'?okay():{code:200,text:ambiguous?'received':'Submission ID: 7788'};
    h.v.env.openExternal=async url=>{h.urls.push(url);return false;};
    if(ambiguous)await assert.rejects(h.api.submit(),/may have reached/);
    else await h.api.submit();
    assert.deepEqual(h.routes,['/login','/login','/submit',...(ambiguous?[]:['/submissions/7788?json'])]);
    assert.equal(h.api.status().id,ambiguous?null:'7788');
    assert.deepEqual(h.urls,ambiguous?[]:[origin+'/submissions/7788']);
    h.clean(token);
  }
});

test('016 trust change, unavailable keyring or unlink during host prompts cannot persist a credential or leak it',async t=>{
  const h=host(t),token=generated();
  h.v.env.remoteName='ssh';await assert.rejects(h.connect('example',token),/trusted/);
  assert.deepEqual(h.urls,[]);assert.deepEqual(h.prompts,[]);
  const locked=host(t);
  locked.secrets.get=async()=>{throw Error(token);};
  await assert.rejects(locked.connect('example',token),/SecretStorage/);locked.clean(token);
  const race=host(t);
  race.v.window.showInputBox=async args=>{
    if(!args.password)return 'example';
    await race.api.unlink();return token;
  };
  await race.connect();assert.equal(race.routes.length+race.pairs.size,0);race.clean(token);
});

test('016 Linux desktop opens only exact destinations through the existing association with one validated argument',async t=>{
  const h=host(t),calls=[],v=h.v;
  v.env.appHost='desktop';
  const url=origin+'/problems/hello';
  const cli=t.mock.method(require('node:child_process'),'execFile',(bin,args,options,done)=>{
    calls.push([bin,args]);assert.equal(options.shell,false);
    for(const key of ['BROWSER','KE_API_KEY','NODE_OPTIONS','KATTIS_TOKEN','LD_PRELOAD','VSCODE_IPC_HOOK_CLI'])
      assert.equal(options.env[key],undefined);
    done();
  });
  for(const allowed of [url,origin+'/info/submit',origin+'/problems',origin+'/submissions/123',
    origin+'/download/kattisrc']){
    assert.equal(destination(allowed),true);await openExternal(v,allowed);
    if(process.platform==='linux')assert.deepEqual(calls.at(-1),['/usr/bin/gio',['open',allowed]]);
  }
  const before=cli.mock.callCount();
  for(const bad of [url+'?token=abc',url+'#test',url+'\n',url+'/../admin',url+'%23',url+';ls',
    'http://127.0.0.1:8765/?kattis=hello#personal-cases',origin+'/download/kattisrc?abc',origin+'/submissions/0',origin+'/submissions/1?json',
    'https://a@open.kattis.com/problems/hello','file:///tmp/b','javascript:x','https://open.kattis.com.evil/']){
    await assert.rejects(openExternal(v,bad));assert.equal(cli.mock.callCount(),before);
  }
  assert.equal(h.urls.length,process.platform==='linux'?0:5);
});

test('016 another local window replacing or removing the saved credential invalidates verification immediately',async t=>{
  for(const remove of [true,false]){
    const h=host(t);
    let callback;
    h.secrets.onDidChange=fn=>{callback=fn;return {dispose:()=>{callback=undefined;}};};
    await h.connect('example',generated());
    await callback({key:'unrelated'});await callback({key:credentialKey});
    assert.equal(h.api.accountStatus().verified,true);
    if(remove)h.pairs.delete(credentialKey);
    else h.pairs.set(credentialKey,JSON.stringify({username:'other',token:generated(),login:'/login'}));
    await callback({key:credentialKey});
    assert.equal(h.api.accountStatus().verified,false);
    assert.equal(h.api.accountStatus().state,'stale');
    assert.equal(callback,undefined);
    await assert.rejects(h.api.submit(),/Verify your/);
    assert.deepEqual(h.routes,['/login']);
  }
});
