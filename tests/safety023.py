"""Run only within tests/checks023.sh on private loopback."""
import json,sys,os,zipfile,threading,tempfile,socket,hashlib,copy
from pathlib import Path
from unittest.mock import patch
root=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(root))
from engine import judge
from engine.bridge import Bridge
from engine.personal import Personal
from serve import App,History,ThreadingHTTPServer
from tools import preserve020 as backup

def scope(web,code):
    assert web==dict(baseline['reader'],version='0.23.0',permissions=baseline['reader']['permissions']+['alarms'])
    assert {k:code.get(k) for k in baseline['editor']}==baseline['editor']
    approved={'pricing':'Free','license':'SEE LICENSE IN LICENSE.txt','homepage':'https://denoax.github.io/Kattnip/','keywords':['kattnip','kattis','icpc','C++','competitive programming','sample tests']}
    assert {k:code.get(k) for k in approved}==approved
    assert not (set(code)-set(baseline['fields'])-set(approved)), 'Review new manifest declarations'
    assert set(code['contributes'])==set(baseline['contributes'])
    assert code['version']=='0.23.0'
baseline=json.loads((root/'tests/approved018.json').read_text())
baseline['editor']['engines']={'vscode':'^1.147.0'}
web=json.loads((root/'Brave-023/manifest.json').read_text())
with zipfile.ZipFile(root/'vscode/Kattnip-023.vsix') as vsix:
    code=json.loads(vsix.read('extension/package.json'))
scope(web,code)
for which in (0,1):
    w,c=copy.deepcopy((web,code))
    if which:w['permissions'].append('tabs')
    else:c['capabilities']['untrustedWorkspaces']['supported']=True
    try:scope(w,c)
    except AssertionError:pass
    else:raise AssertionError('Permission change undetected')
print('PASS S02 018 to 023 reader manifest adds only version and alarms for pairing renewal. Code trust, host and activation unchanged. Added permission and changed trust refused.')
print(web['permissions'],web['host_permissions'],web['content_scripts'][0]['matches'],code['capabilities'])
assert not Path('/home').exists() and [i[1] for i in socket.if_nameindex()]==['lo']
with tempfile.TemporaryDirectory() as d:
    d=Path(d)
    data=d/'data';data.mkdir(mode=0o700)
    with ThreadingHTTPServer(('127.0.0.1',8765),App) as server:
        server.bridge=Bridge(data)
        server.personal=Personal()
        server.history=History(data/'history.sqlite3')
        threading.Thread(target=server.serve_forever,daemon=True).start()
        try:
            hub=backup.Hub(data)
            url=backup.KATTIS+'additional-editor-test'
            problem=backup.catalog_problem(url,hub.catalog)
            hub.select(problem);hub.push('int main(){}')
            hub.cases(problem,[dict(input='1',expected='2')]);hub.select(None)
            index=hub.request('/api/update-inventory')
            assert index['urls']==[url] and index['cases']==[problem['slug']] and index['suites'][problem['slug']]
            supplied=d/'urls';supplied.write_text(''.join(backup.KATTIS+'test'+str(i)+'\n' for i in range(80)))
            db=backup.database(data/'history.sqlite3')
            backup.capture(hub,db,backup.db_rows(db),db.execute('PRAGMA data_version').fetchone(),d/'snapshot',supplied)
            saved=json.loads((d/'snapshot/state.json').read_text())
            assert saved['selected'] is None and url in saved['drafts'] and url in saved['cases']
            print('PASS S05 private capture found the paused extra draft and case set outside 80 supplied IDs, kept selection paused')
            (d/'empty').write_text('')
            scan=hub.scan
            attempts=[]
            def change(urls):
                found=scan(urls);attempts.append(True)
                if len(attempts)==2:server.personal.save('latecase',[dict(input='0',expected='0')],None)
                return found
            with patch.object(hub,'scan',side_effect=change):
                try:backup.capture(hub,db,backup.db_rows(db),db.execute('PRAGMA data_version').fetchone(),d/'race',d/'empty')
                except backup.Stop:pass
                else:raise AssertionError('Late edit missed')
            assert len(attempts)==2 and not (d/'race/SHA256SUMS').exists()
            print('PASS S05 change during final scan refused before sealing')
            assert hub.request('/api/runner')=={'ready':True}
            with patch.object(judge,'run_box',side_effect=judge.JudgeUnavailable('fixture')) as box:
                assert hub.request('/api/runner')=={'ready':False}
                try:judge.run_suite([], 'test', 'a'*64, 'int main(){}',judge='fixture',version=None,suite='x',matches=None)
                except judge.JudgeUnavailable:pass
                else:raise AssertionError('Scored despite lack of isolation')
                assert all(call.args[0]==['/usr/bin/true'] for call in box.call_args_list)
            print('PASS S06 readiness and simulated unavailable isolation. No program compiled or executed, no grade.')
        finally:server.shutdown()
