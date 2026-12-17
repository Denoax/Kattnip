"""Private reader, isolated samples, bounded cache, paired display. Synthetic, offline."""
from hashlib import sha256
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
from uuid import uuid4
import json
import os
import shutil
import subprocess
import socket
from tempfile import TemporaryDirectory
import sys
import threading
import unittest

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from engine import reader016, practice017
import serve


def problem(slug):
    return dict(source='kattis',slug=slug,url='https://open.kattis.com/problems/'+slug,version=None)


def load(slug, selection, guard):
    guard()
    page=f'''<html lang="en"><h1 class=book-page-heading>Sample task</h1>
<div class=problembody><p>Read a number.</p><h2>Input</h2><p>Read the integer.</p>
<h2>Output</h2><p>Print the result.</p>
<table class="sample"><tr><th>Sample Input 1</th><th>Sample Output 1</th></tr>
<tr><td><pre>5\n</pre></td><td><pre>5\n</pre></td></tr></table></div>
<div class=metadata-grid>
<div><span class=info_label>Source &amp; License</span><span>Fixture</span></div>
<div><a href="/problems/{slug}/statistics">Statistics</a></div></div></html>'''
    return reader016.parse(page,slug,selection,None)


class Challenge(unittest.TestCase):
    def setUp(self):
        self.pair=SimpleNamespace(lock=threading.Lock(),session='local-a',selection='public')
        self.store=practice017.PrivatePractice(self.pair)

    def test_private_cache_bound_to_id_and_url(self):
        for n in range(13):
            self.store.reading(problem('hello'),n,publish={'selection':n})
        self.assertEqual(len(self.store.statements),12)
        self.assertIsNone(self.store.reading(problem('hello'),0))
        self.assertIsNone(self.store.reading(problem('faktor'),1))
        self.assertEqual(self.store.reading(problem('hello'),1),{'selection':1})
        self.assertEqual(self.pair.selection,'public')

    def test_intercepted_reader_uses_real_isolated_sample_runner(self):
        peer,conn=socket.socketpair()
        with peer,conn,patch.object(reader016.SOURCE,'load',side_effect=load) as read:
            request=dict(problem=problem('secret'),selection=843294850)
            page=reader016.dispatch(self.store,request,conn)
            self.assertEqual(reader016.dispatch(self.store,request,conn),page)
            self.assertEqual(read.call_count,1)
            self.assertEqual(self.pair.selection,'public')
            code='#include <iostream>\nint main(){int n; std::cin>>n; std::cout<<n<<"\\n";}\n'
            revision=dict(id=str(uuid4()),code=code,sha256=sha256(code.encode()).hexdigest())
            body=dict(**request,revision=revision,suite=page['suite'],hash=page['hash'])
            for change in [dict(problem=problem('faktor')),dict(selection=1),dict(hash='x')]:
                with self.assertRaises(RuntimeError):
                    reader016.dispatch(self.store,{**body,**change},conn)
            result=reader016.dispatch(self.store,body,conn)
            self.assertEqual(result['checks'][0]['outcome'],'passed')
            self.assertNotIn(code,str(self.store.statements))
            self.assertEqual(self.pair.selection,'public')
            self.assertEqual(self.store.display(),{'displayProfile':None,'practiceToken':None})

    def test_display_has_no_file_or_problem_fields_and_expires(self):
        profile=dict(username='synthetic',name='Fixture',verified=True,
            url='https://open.kattis.com/users/synthetic',at='today',coverage='fixture')
        self.assertTrue(practice017.visible(profile))
        self.assertFalse(practice017.visible(dict(profile,verified=False)))
        self.assertFalse(practice017.visible(dict(profile,name='test@example.invalid')))
        for item in ('file','code','urlOfTask','challenge','secret','path','token'):
            self.assertFalse(practice017.visible({**profile,item:'not allowed'}))
        payload={'displayProfile':profile,'practiceToken':'a'*32}
        with patch.object(practice017,'monotonic',return_value=100):
            self.store.display(payload)
            self.assertEqual(self.store.display(),payload)
            self.pair.session='local-b'
            self.assertIsNone(self.store.display()['practiceToken'])
            self.store.display(payload)
        with patch.object(practice017,'monotonic',return_value=104):
            self.assertEqual(self.store.display(),{'displayProfile':None,'practiceToken':None})



class DraftSamples(unittest.TestCase):
    """Exercise the actual HTTP handler on a private socket pair, without a listener."""
    def setUp(self):
        scratch=TemporaryDirectory(prefix='draft017-')
        self.addCleanup(scratch.cleanup)
        self.root=Path(scratch.name)
        self.bridge=serve.Bridge(self.root)
        cleanup=self.addCleanup
        class ScratchHistory(serve.History):
            def connect(self):
                connection=super().connect()
                cleanup(connection.close)
                return connection
        self.server=SimpleNamespace(bridge=self.bridge,history=ScratchHistory(self.root/'history.sqlite3'),
                                    practice=practice017.PrivatePractice(self.bridge.pairing))
        self.editor={'Authorization':'Bearer '+(self.root/'bridge.token').read_text().strip()}
        self.active=self.select('hello')
        self.request=dict(problem=self.active['problem'],selection=self.active['selection'])
        with patch.object(reader016.SOURCE,'load',side_effect=load):
            page=self.page=self.post('/api/practice-reader',self.request)
        self.marker='private_draft_'+uuid4().hex
        code='// '+self.marker+'\n#include <iostream>\nint main(){int x;std::cin>>x;std::cout<<x<<"\\n";}\n'
        revision=dict(id=str(uuid4()),sha256=sha256(code.encode()).hexdigest(),code=code,at='2026-12-13T00:00:00Z')
        self.body=dict(**self.request,revision=revision,hash=page['hash'],suite=page['suite'])
        self.path='/api/draft-samples'

    def state(self):
        return self.bridge._run('get_state',{})

    def select(self,slug):
        return self.bridge._run('select_problem',dict(base=self.state()['generation'],
            url=problem(slug)['url'],refresh=True))

    def post(self,path,body,expected=200,headers=None):
        encoded=json.dumps(body).encode()
        fields={'Host':'127.0.0.1:'+str(serve.PORT),'Content-Type':'application/json',
                'Content-Length':str(len(encoded)),**(self.editor if headers is None else headers)}
        head='POST '+path+' HTTP/1.0\r\n'+''.join(k+': '+v+'\r\n' for k,v in fields.items())+'\r\n'
        peer,conn=socket.socketpair()
        with peer,conn:
            peer.sendall(head.encode()+encoded)
            serve.App(conn,('127.0.0.1',1234),self.server)
            conn.shutdown(socket.SHUT_WR)
            message=b''.join(iter(lambda:peer.recv(65536),b''))
        response,payload=message.split(b'\r\n\r\n',1)
        self.assertEqual(int(response.split()[1]),expected)
        return json.loads(payload)

    def assert_private(self):
        self.assertEqual(self.server.history.list(),[])
        for state in (self.state(),self.bridge._snapshots,self.bridge._reading,self.server.practice.statements):
            self.assertNotIn(self.marker,str(state))
        for f in self.root.rglob('*'):
            if f.is_file():self.assertNotIn(self.marker.encode(),f.read_bytes())

    @unittest.skipUnless(os.environ.get("NODE") or shutil.which("node"), "Set NODE to the local toolchain executable")
    def test_pending_editor_stale_dispatch(self):
        script=r"""
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {createPractice}=require('./vscode/practice017');
const file=fsPath=>({scheme:'file',fsPath,toString:()=> 'file://'+fsPath});
const fixture=JSON.parse(process.argv[2]);
async function run(mode) {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'kattnip-017-stale-'));
  const context={globalStorageUri:file(path.join(root,'profile')),subscriptions:[]};
  const v={env:{},Uri:{file},Selection:class{},window:{
    showOpenDialog:async()=>[file(root)],showTextDocument:async document=>v.window.activeTextEditor={document}},
    workspace:{isTrusted:true,async openTextDocument(uri){
      return {fileName:uri.fsPath,uri,languageId:'cpp',version:1,text:fs.readFileSync(uri.fsPath,'utf8'),getText(){return this.text;}};
    }}};
  const state=fixture.state;
  let dispatch=0,release;
  const data={state,scope:1,client:{async api(url,body){if(url!=='/api/draft-samples')throw Error('wrong route');dispatch++;throw Error('intercepted');}},title:'Test',content:fixture.page};
  const p=createPractice({v,context,read:()=>data,notify(){},end(){},fail(){}});
  try{
    const {doc}=await p.draft();
    doc.text+='// unsaved';doc.isDirty=true;doc.version++;
    data.pending=new Promise(resolve=>{release=resolve;});
    const active=p.check();
    if(mode==='switch')data.state={...state,selection:state.selection+1,generation:state.generation+1};
    if(mode==='reopen'){
      doc.isClosed=true;v.window.activeTextEditor={document:await v.workspace.openTextDocument(doc.uri)};p.changed();
    }
    if(mode==='cancel')p.changed();
    if(mode==='scope')data.scope++;
    if(mode==='dispose')p.dispose();
    if(mode==='edit'){doc.version++;doc.text+=' altered';p.changed(doc);}
    release();
    try{await active;}catch(e){if(e.message!=='intercepted')throw e;}
    console.log(mode,dispatch);
  }finally{p.dispose();fs.rmSync(root,{recursive:true,force:true});}
}
(async()=>{for(const mode of ['control','switch','edit','scope','cancel','reopen','dispose'])await run(mode);})();
"""
        fixture=json.dumps(dict(state=self.active,page=self.page))
        runner=subprocess.run([os.environ.get('NODE') or 'node','-',fixture],
                              cwd=Path(__file__).resolve().parents[1],input=script,text=True,
                              capture_output=True,timeout=20)
        self.assertEqual(runner.returncode,0,'Editor fixture did not complete')
        actual=dict(line.split() for line in runner.stdout.splitlines())
        for action in ['control','switch','edit','scope','cancel','reopen','dispose']:
            with self.subTest(action=action):
                self.assertEqual(actual.get(action),'1' if action=='control' else '0')

    def test_current_draft_checks_do_not_create_or_replace_shared_work(self):
        result=self.post(self.path,self.body)
        self.assertEqual(result['checks'][0]['outcome'],'passed')
        self.assertEqual(result['sha256'],self.body['revision']['sha256'])
        self.assertEqual(result['revisionId'],self.body['revision']['id'])
        self.assertEqual(self.state(),self.active)
        self.assert_private()
        public=self.bridge._run('push_revision',dict(base=self.active['generation'],
            url=self.active['problem']['url'],code='// retain public revision'))
        self.post('/api/practice-samples',self.body,409)
        result=self.post(self.path,self.body)
        self.assertEqual(result['checks'][0]['outcome'],'passed')
        self.assertEqual(self.state(),public)
        self.assert_private()

    def test_local_web_unpaired_and_browser_requests_rejected_before_compilation(self):
        self.bridge.pairing.origin='chrome-extension://'+'a'*32
        with patch.object(reader016.judge,'run_suite') as run:
            for headers in ({},{'Origin':serve.ORIGIN},{'Origin':self.bridge.pairing.origin},
                            {'Origin':serve.ORIGIN,**self.editor},
                            {'Origin':self.bridge.pairing.origin,**self.editor}):
                self.post(self.path,self.body,403,headers)
            run.assert_not_called()
        self.assert_private()

    def test_reselected_same_slug_and_changed_tab_rejected_before_compilation(self):
        with patch.object(reader016.judge,'run_suite') as run:
            self.post(self.path,{**self.body,'hash':'wrong'},409)
            self.post(self.path,{**self.body,'suite':'wrong'},409)
            self.post(self.path,{**self.body,'revision':{**self.body['revision'],'code':'changed'}},400)
            self.post(self.path,{**self.body,'path':'ignored'},400)
            self.post(self.path,self.request,400)
            self.select('hello')
            self.post(self.path,self.body,409)
            self.select('faktor')
            self.post(self.path,self.body,409)
            run.assert_not_called()
        self.assert_private()

    def test_selection_changed_during_judge_prevents_stale_result(self):
        def delayed(*args,guard,**kwargs):
            guard()
            self.select('faktor')
            return {'status':'complete'}
        with patch.object(reader016.judge,'run_suite',side_effect=delayed) as run:
            self.post(self.path,self.body,409)
            self.assertEqual(run.call_count,1)
        self.assertEqual(self.state()['problem']['slug'],'faktor')
        self.assert_private()

if __name__=='__main__':
    unittest.main(verbosity=2)
