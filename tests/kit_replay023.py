"""Offline release check. Run python3 -B tests/kit_replay023.py Public-023.

Needs Linux, Python with Pillow, Bubblewrap, the C++20 runner and Node 26
on PATH. Only the extracted installer directory enters the private network
namespace. Browser storage, locks and request origin are synthetic. The
reader bridge, VSIX client, service, MCP calls and C++ checks are real.
"""
from pathlib import Path
import hashlib
import json
import os
import shutil
import signal
import socket
import stat
import subprocess
import sys
import time
import zipfile


def isolate():
    root = Path(sys.argv[1] if len(sys.argv) == 2 else Path(__file__).resolve().parents[1] / 'Public-023')
    if len(sys.argv) > 2 or not (root / 'SHA256SUMS').is_file():
        raise SystemExit('Supply the extracted Public-023 directory.')
    node = shutil.which('node')
    if not node:
        raise SystemExit('Add Node 26 to PATH.')
    os.execv('/usr/bin/bwrap', [
        'bwrap', '--unshare-all', '--new-session', '--die-with-parent', '--clearenv',
        '--dev', '/dev', '--proc', '/proc', '--ro-bind', '/usr', '/usr', '--ro-bind', '/etc', '/etc',
        '--symlink', 'usr/bin', '/bin', '--symlink', 'usr/lib', '/lib', '--symlink', 'usr/lib', '/lib64',
        '--ro-bind', str(Path(node).resolve()), '/tools/node',
        '--ro-bind', str(root.resolve()), '/kit',
        '--ro-bind', str(Path(__file__).resolve()), '/replay.py',
        '--tmpfs', '/tmp', '--tmpfs', '/room', '--chdir', '/tmp',
        '--setenv', 'HOME', '/room', '--setenv', 'LANG', 'C.UTF-8',
        '--setenv', 'PATH', '/tools:/usr/bin:/bin',
        '/usr/bin/python3', '-IB', '/replay.py',
    ])


def verify(folder):
    manifest = (folder / 'SHA256SUMS').read_text().splitlines()
    members = list(folder.rglob('*'))
    assert all(not f.is_symlink() for f in members)
    actual = sorted(hashlib.sha256(f.read_bytes()).hexdigest() + '  ' + f.relative_to(folder).as_posix()
                    for f in members if f.is_file() and f != folder / 'SHA256SUMS')
    assert actual and sorted(manifest) == actual, 'Checksum mismatch or unexpected file'
    subprocess.run(['sha256sum', '-c', 'SHA256SUMS'], cwd=folder, check=True, stdout=subprocess.DEVNULL)
    print('PASS', folder.name, len(actual), 'files match SHA256SUMS', flush=True)


def unpack(filename, folder):
    archive = Path('/kit') / filename
    print(filename, hashlib.sha256(archive.read_bytes()).hexdigest(), flush=True)
    with zipfile.ZipFile(archive) as z:
        assert len(z.namelist()) == len(set(z.namelist()))
        for member in z.infolist():
            name = Path(member.filename)
            assert not (name.is_absolute() or '..' in name.parts or stat.S_ISLNK(member.external_attr >> 16))
        z.extractall(folder)


def identifier(path):
    prefix = hashlib.sha256(os.fsencode(path)).hexdigest()[:32]
    return ''.join(chr(97 + int(x, 16)) for x in prefix)


# Load the extracted modules verbatim with only browser platform APIs doubled.
CLIENT = r"""
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const {Client, sha256} = require('./client');
const {bootstrap} = require('./pairing');
const {starter} = require('./attempt017');
const [reader, browserId, exercise] = process.argv.slice(1);
const manifest = JSON.parse(fs.readFileSync(reader+'/manifest.json'));
function memory() {
  const data = new Map();
  return {
    async get(k){return {[k]:data.get(k)}},
    async set(o){for(const [k,v] of Object.entries(o))data.set(k,structuredClone(v))},
    async remove(keys){for(const k of [keys].flat())data.delete(k)},
    async setAccessLevel(){}
  };
}
async function main(){
  globalThis.chrome = {storage:{session:memory(),local:memory()},runtime:{getManifest:()=>manifest}};
  Object.defineProperty(globalThis,'navigator',{value:{locks:{request:(_,fn)=>fn()}}, configurable:true});
  const request = globalThis.fetch;
  globalThis.fetch = (url,options)=>{
    assert.equal(new URL(url).origin,'http://127.0.0.1:8765');
    return request(url,{...options,headers:{...options.headers,Origin:'chrome-extension://'+browserId}});
  };
  const bytes = fs.readFileSync(reader+'/bridge.js');
  const bridge = await import('data:text/javascript;base64,'+bytes.toString('base64'));
  const client = new Client(await bootstrap({workspace:{isTrusted:true},env:{}}));
  const issuer = crypto.randomBytes(32).toString('base64url');
  const host = action => client.api('/pair',{issuer,action});
  await bridge.setup();
  assert.equal((await host('issue')).state,'brave');
  const registration = await bridge.prepare();
  const invite = await host('issue');
  assert.equal(invite.ms,60000);
  assert.ok(/^\d{8}$/.test(invite.code));
  await bridge.pair(invite.code,registration);
  const link = await bridge.grant();
  assert.ok(link && !link.follow);
  const state = await client.api('/pair',{issuer,action:'state',
      desktop:{open:null,model:null,profile:null,failed:null}});
  assert.equal(state.state,'paired');
  assert.equal(state.browserVersion,manifest.version);
  assert.equal(state.serviceVersion,require('./package.json').version);
  client.ownerKey = state.ownerKey;
  const active = await client.start();
  assert.equal(client.runnerReady,true);
  assert.equal((await bridge.status(link)).profile,null);
  console.log('PASS packaged reader and VSIX client paired in order, 8 digits, 60 seconds, Follow off, empty profile, MCP ready');
  if(exercise==='yes'){
    const url='https://open.kattis.com/problems/hello';
    const {problem}=await client.call('select_problem',{base:active.generation,url});
    const privateCases=[{input:'',expected:'Hello World!'}];
    const suite='kattis/hello/personal-v1/'+sha256(JSON.stringify([['','Hello World!']]));
    for(const [text,expected] of [['Hello World','wrong_answer'],['Hello World!','passed']]){
      const code=starter(problem,'Hello World!').replace(/void solve\(\) \{\s*\}/,
          'void solve() { std::cout << "'+text+'"; }');
      const revision={id:crypto.randomUUID(),code,sha256:sha256(code)};
      const run=await client.api('/api/evaluate',{problem,revision,privateCases,suite});
      assert.equal(run.status,'complete');
      assert.equal(run.sha256,revision.sha256);
      assert.equal(run.checks[0].outcome,expected);
      assert.equal(run.checks[0].observed,text);
      assert.equal((await client.call('get_state')).revision,null);
      assert.equal((await client.api('/api/practice-cases',{problem})).suite,null);
      console.log('PASS private C++20 Hello with synthetic expectation',expected,'no shared source or cases');
    }
  }
  await bridge.disconnect(link);
  assert.equal(await bridge.grant(),null);
  assert.notEqual((await host('state')).state,'paired');
}
main().catch(err=>{console.error('Packaged client check failed',err.name,err.message.slice(0,130));process.exitCode=1});
"""


def exercise():
    assert sys.flags.isolated and os.getuid() != 0
    assert [i[1] for i in socket.if_nameindex()] == ['lo'] and Path.home() == Path('/room')
    assert not Path('/home').exists() and not list(Path('/room').iterdir())
    os.umask(0o077)
    print('Private loopback only, fresh home, no workstation profiles', flush=True)
    verify(Path('/kit'))
    service = Path('/tmp/service')
    reader = Path('/tmp/Reader A')
    editor = Path('/tmp/editor/extension')
    unpack('Kattnip-023-service.zip', service)
    unpack('Kattnip-023-browser.zip', reader)
    unpack('Kattnip-023.vsix', editor.parent)
    verify(service)
    assert json.loads((reader / 'manifest.json').read_text())['version'] == '0.23.0'
    assert json.loads((editor / 'package.json').read_text())['version'] == '0.23.0'
    data = Path.home() / '.local/share/kattis-engine/023-everyday/data'
    reg = data / 'brave.id'

    def command(key=None, previous=None):
        args = ['/usr/bin/python3', '-B', 'start.py', str(reader), key or identifier(reader)]
        return args + (['--replace-reader', previous] if previous else [])

    def reject(kind, message, **kwargs):
        old = reg.read_bytes() if reg.exists() else None
        try:
            result = subprocess.run(command(**kwargs), cwd=service, capture_output=True, text=True, timeout=10)
        except subprocess.TimeoutExpired:
            raise AssertionError('Unexpected service startup during ' + kind) from None
        assert result.returncode and message in result.stdout + result.stderr, kind
        assert reg.read_bytes() == old if old else not reg.exists()
        print('PASS', kind, 'refused, registration unchanged', flush=True)

    # Non-interactive shells can start background jobs with SIGINT ignored.
    # Give the service its ordinary foreground disposition before exec.
    if signal.getsignal(signal.SIGINT) == signal.SIG_IGN:
        signal.signal(signal.SIGINT, signal.default_int_handler)

    def launch(prev=None, run_cpp=False):
        proc = subprocess.Popen(command(previous=prev), cwd=service, stdout=subprocess.PIPE,
                                stderr=subprocess.STDOUT, text=True)
        try:
            deadline = time.monotonic() + 12
            while time.monotonic() < deadline:
                if proc.poll() is not None:
                    raise RuntimeError('Service did not start. ' + proc.stdout.read()[-320:])
                if reg.exists() and reg.read_text().strip() == identifier(reader):
                    try:
                        with socket.create_connection(('127.0.0.1', 8765), .5):
                            break
                    except OSError:
                        pass
                time.sleep(.06)
            else:
                raise TimeoutError('Local service did not become ready.')
            subprocess.run(['node', '-e', CLIENT, str(reader), identifier(reader), 'yes' if run_cpp else 'no'],
                           cwd=editor, check=True, timeout=30)
        finally:
            if proc.poll() is None:
                proc.send_signal(signal.SIGINT)
            try:
                proc.communicate(timeout=6)
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.communicate()
                raise

    reject('wrong ID', 'Browser ID', key='b' * 32)
    launch()
    launch()
    old = identifier(reader)
    kept = reader
    reader = Path('/tmp/Reader B')
    shutil.copytree(kept,reader)
    proc=subprocess.run(command(previous=old)+['--replace-reader='+old],cwd=service,capture_output=True,timeout=6)
    assert proc.returncode and b'only once' in proc.stderr and reg.read_text().strip()==old
    print('PASS repeated replacement argument rejected before registration')
    reject('unconfirmed relocation', 'Move your reader')
    reject('incorrect previous ID', 'Move your reader', previous='a' * 32)
    manifest = reader / 'manifest.json'
    original = manifest.read_bytes()
    manifest.write_bytes(original + b' ')
    reject('altered reader', 'Reader files differ', previous=old)
    manifest.write_bytes(original)
    with socket.socket() as busy:
        busy.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        busy.bind(('127.0.0.1', 8765))
        busy.listen()
        reject('occupied port', 'existing service', previous=old)
    launch(old, True)
    assert any(p.read_text().strip() == old for p in data.glob('reader-*.previous'))
    print('PASS moved reviewed reader, previous registration backup and fresh pairing')
    moved=identifier(reader)
    reader=kept
    launch(moved)
    assert reg.read_text().strip()==old
    assert any(p.read_text().strip()==moved for p in data.glob('reader-*.previous'))
    print('PASS re-registered preserved original and paired again')


if __name__ == '__main__':
    if Path(__file__) == Path('/replay.py'):
        exercise()
    else:
        isolate()
