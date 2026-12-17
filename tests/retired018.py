"""Offline regression against the actual loopback handler and isolated recovery tool.

All service state is disposable. Never open an existing profile or service.
"""
from contextlib import contextmanager
from http.client import HTTPConnection
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
import json
import os
import socket
import subprocess
import sys

ROOT=Path(__file__).resolve().parents[1]
sys.path[:0]=[str(ROOT),str(ROOT/'tests')]
from sync006 import running, HOST, BROWSER, HELLO, VERSION
from serve import History


def denials():
    with TemporaryDirectory() as tmp, running(Path(tmp)) as hub:
        def request(headers,path,expected,method='GET',payload=None):
            conn=HTTPConnection(*hub.address,timeout=4)
            try:
                conn.request(method,path,payload,{'Host':HOST,'Content-Type':'application/json',
                    'Accept':'application/json, text/event-stream',**headers})
                response=conn.getresponse()
                body=response.read()
                assert response.status==expected,(method,path,response.status,expected)
                assert response.getheader('Cache-Control')=='no-store'
                for auth in (hub.panel,hub.editor):
                    assert auth['Authorization'][7:].encode() not in body
                return json.loads(body) if body else None
            finally:conn.close()

        # Older browsers expected source, provider names and history via HTTP.
        # Even a paired panel gets only the protocol-18 projection.
        for auth in ({},BROWSER,hub.panel,{'Origin':BROWSER['Origin'],**hub.editor}):
            for path in ('catalog','provider','history','session/12345678-1111-4567-8abc-000000000011','coach-status'):
                request(auth,'/api/'+path,403)
            for path in ('explain','session','display','display-lease','selection','practice-cases','analyze'):
                request(auth,'/api/'+path,403,'POST',b'{}')
        assert len(request(hub.editor,'/api/catalog',200))==3
        with patch.dict(os.environ,{},clear=True):
            assert request(hub.editor,'/api/provider',200)['enabled'] is False
        for endpoint in ('session','explain','display','display-lease','selection','selection-status'):
            request(hub.editor,'/api/'+endpoint,404,'POST',b'{}')
        print('PASS 48 denied untrusted legacy requests, 6 retired desktop POSTs, authenticated catalog/provider reads')

        # Preserve valid desktop MCP checks from bridge005 without granting
        # the browser a native bearer. Exercise the actual parser and limits.
        def rpc(method,params=None,error=None):
            msg=dict(jsonrpc='2.0',id=10,method=method)
            if params is not None:msg['params']=params
            reply=hub.post(hub.editor,'/mcp',msg)
            if error is not None:assert reply['error']['code']==error
            else:return reply['result']
        request({},'/mcp',401,'POST',b'{}')
        request(hub.editor,'/mcp',405)
        request(hub.panel,'/mcp',403,'OPTIONS')
        for change,status in (({'MCP-Protocol-Version':VERSION+'-old'},400),
                              ({'Content-Type':'text/plain'},415),({'Accept':'application/json'},406)):
            request({**hub.editor,**change},'/mcp',status,'POST',b'{}')
        for message in (b'{',b'[]'):request(hub.editor,'/mcp',400,'POST',message)
        assert rpc('ping')=={}
        assert {x['name'] for x in rpc('tools/list')['tools']}=={
            'get_state','select_problem','push_revision','pause','forget','analyze_code'}
        rpc('tools/call',{'name':'not_supported'},-32602)
        rpc('sampling/createMessage',error=-32601)
        state=hub.tool(hub.editor,'get_state')
        base=state['generation']
        for invalid in (HELLO+'?q=1',HELLO+'#extra',HELLO+'/',HELLO+'\n',
                        'https://open.kattis.com/contests/test/problems/hello',
                        'https://open.kattis.com.example.invalid/problems/hello',
                        BROWSER['Origin']+'/practice/missing',BROWSER['Origin']+'/practice/../hello'):
            result=rpc('tools/call',{'name':'select_problem','arguments':{'url':invalid,'base':base}})
            assert result['isError']
        assert hub.tool(hub.editor,'get_state')==state
        selected=hub.tool(hub.editor,'select_problem',url=HELLO,base=base)
        for invalid in ('π'*32001,'\ud800'):
            args={'code':invalid,'url':HELLO,'base':selected['generation']}
            assert rpc('tools/call',{'name':'push_revision','arguments':args})['isError']
        assert hub.tool(hub.editor,'get_state')==selected
        print('PASS desktop discovery, authorization, protocol, parser, canonical URLs, contest exclusion and byte limits')


def isolated():
    if (ROOT!=Path('/source') or Path.home()!=Path('/room') or Path('/home').exists() or
        [name for _,name in socket.if_nameindex()]!=['lo'] or os.getuid()==0):
        raise SystemExit('Recovery requires the disposable namespace')
    from hashlib import sha256
    import shutil
    import time
    from tools.preserve020 import Hub, Stop, ORIGINAL, KATTIS, LOCAL, catalog_problem

    os.umask(0o077)
    helper=ROOT/'tools/preserve020.py'
    urls=Path('problems')
    extra,third=KATTIS+'faktor',KATTIS+'aaah'
    text='int main() { return 0; }\n// synthetic rehearsal\n'
    samples={HELLO:'',extra:'// 🐈\r\n\t// uncommitted\n',ORIGINAL+'boundary-beacon':text}
    redacted=['https:',LOCAL,'faktor','aaah','hello','🐈','uncommitted',text]

    @contextmanager
    def service(name,prior=None):
        data=Path.home()/name
        assert data.parent==Path('/room')
        data.mkdir()
        if prior:
            shutil.copyfile(Path(prior)/'history.sqlite3',data/'history.sqlite3')
        with subprocess.Popen([sys.executable,'-B','serve.py','--data',str(data)],
                              cwd=ROOT,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL) as process:
            try:
                deadline=time.monotonic()+14
                while True:
                    assert process.poll() is None,'Service exited'
                    try:
                        hub=Hub(data)
                        break
                    except OSError:
                        assert time.monotonic()<deadline,'Service timed out'
                        time.sleep(.08)
                assert len(hub.catalog)==3 and len(hub.secret)==43 and hub.secret not in redacted
                redacted.extend([hub.secret,(data/'recovery.token').read_text().strip()])
                yield data,hub
            finally:
                process.terminate()
                process.wait(timeout=8)

    def invoke(data,*args,ok=True):
        result=subprocess.run([sys.executable,'-B',str(helper),'--data',data,*args],
                              capture_output=True,text=True,timeout=25)
        output=result.stdout+result.stderr
        assert not any(raw in output for raw in redacted) and 'Traceback' not in output
        assert (result.returncode==0)==ok,output
        if not ok:
            assert 'STOP.' in output

    urls.write_text('# test list\n\n'+extra+'\n'+extra+'\n')
    invoke('first','--urls',urls,'--out','invalid',extra,ok=False)
    with service('first') as (data,hub):
        for url,code in samples.items():
            hub.select(catalog_problem(url,hub.catalog))
            hub.push(code)
            assert hub.state['revision']['sha256']==sha256(code.encode()).hexdigest()
        hub.select(catalog_problem(third,hub.catalog))
        state=hub.state
        cases=[dict(input='a\n',expected='🐈\n')]
        hub.cases(state['problem'],cases)

        # Seed a legacy record without restoring any retired writing route.
        identifier='12345678-1111-4567-8abc-000000000011'
        revision=dict(kind='revision',code=text,sha256=sha256(text.encode()).hexdigest(),
                      id=identifier.replace('1111','2222'),reason='Recording enabled',at='2026-12-12T00:00:00Z')
        record=dict(schema=1,surface='web',id=identifier,problem=catalog_problem(HELLO,hub.catalog),
                    timeline=[revision],createdAt=revision['at'],parent=None,evidence=[])
        history=History(data/'history.sqlite3')
        history.save(record,revision['id'])
        assert history.get(identifier)==record

        invoke(data,'--urls',urls,'--out','active')
        restored=hub.tool('get_state')
        assert restored['problem']==state['problem'] and restored['revision']==state['revision']
        active=Path('active')
        assert active.stat().st_mode&0o777==0o700
        for path in active.iterdir():
            assert path.stat().st_mode&0o777==0o600
            assert all(key.encode() not in path.read_bytes() for key in redacted[-2:])
        saved=json.loads((active/'state.json').read_text())
        assert saved['drafts']==samples and saved['selected']==third
        assert saved['cases']=={third:cases} and len(saved['urls'])==6
        invoke(data,'--urls',urls,'--out','active',ok=False)
        assert hub.tool('get_state')==restored
        print('PASS UTF-8, CRLF, empty source, history, supplied, current, catalog, original selection, modes and redaction')
        hub.tool('pause',base=restored['generation'])
        urls.write_text(extra+'\n'+third+'\n')
        invoke(data,'--urls',urls,'--out','paused')
        assert hub.tool('get_state')['problem'] is None
        assert json.loads(Path('paused/state.json').read_text())['selected'] is None
        invoke(data,'--restore','active',ok=False)
        assert hub.tool('get_state')['problem'] is None
        stale=Hub(data)
        other=hub.tool('select_problem',url=third,base=stale.state['generation'])
        try:stale.scan({extra})
        except Stop:pass
        else:raise AssertionError('Concurrent selection was ignored')
        assert hub.tool('get_state')==other
        print('PASS paused capture, non-empty restore refusal and stale generation rejection')

    for name in ('active','paused'):
        with service('new-'+name,name) as (fresh,hub):
            damaged=Path(name)/'state.json'
            intact=damaged.read_bytes()
            damaged.write_bytes(intact+b' ')
            idle=hub.tool('get_state')
            invoke(fresh,'--restore',name,ok=False)
            assert hub.tool('get_state')==idle
            damaged.write_bytes(intact)
            invoke(fresh,'--restore',name)
            invoke(fresh,'--urls',urls,'--out','again-'+name)
            assert Path('again-'+name+'/state.json').read_bytes()==intact
            assert hub.request('/api/history')[0]['revisions']==1
            print('PASS',name,'fresh key, verified database, tamper refusal, exact recapture')


if __name__=='__main__':
    if sys.argv[1:]==['--isolated']:
        isolated()
    else:
        denials()
        subprocess.run(['bwrap','--unshare-all','--new-session','--die-with-parent','--clearenv',
            '--dev','/dev','--proc','/proc','--ro-bind','/usr','/usr','--ro-bind','/etc','/etc',
            '--symlink','usr/bin','bin','--symlink','usr/lib','lib','--symlink','usr/lib','lib64',
            '--ro-bind',str(ROOT),'/source','--tmpfs','/tmp','--tmpfs','/room','--chdir','/room',
            '--setenv','HOME','/room','--setenv','LANG','C.UTF-8','--setenv','PATH','/usr/bin:/bin',
            '/usr/bin/python3','-B','/source/tests/retired018.py','--isolated'],check=True)
