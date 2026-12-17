"""Explicit one-reader local startup for the Linux kit."""
import argparse, hashlib, json, os, socket, sys, secrets
from pathlib import Path

def check(ok,message):
    if not ok:raise SystemExit(message)

def main():
    parser=argparse.ArgumentParser(allow_abbrev=False)
    parser.add_argument('reader',type=Path,help='Permanent extracted browser folder')
    parser.add_argument('identifier',help='ID shown in the browser extension manager')
    parser.add_argument('--replace-reader',metavar='PREVIOUS_ID',help='Explicitly confirm relocation after preserving all work and stopping the service')
    if sum(arg.split('=',1)[0]=='--replace-reader' for arg in sys.argv[1:])>1:
        parser.error('Specify --replace-reader only once.')
    a=parser.parse_args()
    root=Path(__file__).resolve().parent
    import shutil, platform, ctypes
    check(sys.platform=='linux' and platform.machine()=='x86_64' and sys.version_info>=(3,10),'Use Linux x86_64 with Python 3.10 or newer.')
    for name in ('/usr/bin/g++','bwrap','prlimit','flock','gio'):
        check(shutil.which(name),'Missing '+name+'. See START.md.')
    try:ctypes.CDLL('libseccomp.so.2')
    except OSError:raise SystemExit('Install libseccomp.so.2. See START.md.')
    check(not a.reader.is_symlink(),'Choose the real reader directory.')
    check((a.reader/'manifest.json').is_file(),'Select the extracted reader folder containing manifest.json, not its parent.')
    reader=a.reader.resolve(strict=True)
    actual={}
    for p in reader.rglob('*'):
        check(not p.is_symlink(),'Use original extracted files.')
        if p.is_file() and p.relative_to(reader).parts[0]!='_metadata':
            actual[p.relative_to(reader).as_posix()]=hashlib.sha256(p.read_bytes()).hexdigest()
    check(actual==json.loads((root/'reader.json').read_text()),'Reader files differ from the reviewed kit.')
    digest=hashlib.sha256(os.fsencode(reader)).hexdigest()[:32]
    key=''.join(chr(97+int(x,16)) for x in digest)
    check(key==a.identifier,'Browser ID and installation path differ. Check the permanent folder and extension ID.')
    with socket.socket() as sock:
        sock.setsockopt(socket.SOL_SOCKET,socket.SO_REUSEADDR,1)
        try:
            sock.bind(('127.0.0.1',8765))
            sock.listen(1)
        except OSError:raise SystemExit('An existing service owns this port. Preserve it and its active work.')
    data=Path.home()/'.local/share/kattis-engine/023-everyday/data'
    os.umask(0o077)
    data.mkdir(parents=True,exist_ok=True,mode=0o700)
    check(data.resolve()==data and data.stat().st_uid==os.getuid() and not data.stat().st_mode&0o077,'Use a private service directory.')
    target=data/'brave.id'
    check(not target.is_symlink(),'Registration must be a private regular file.')
    old=None
    sys.path.insert(0,str(root))
    try:
        import PIL.Image
        from engine.judge import run_suite
        from engine.pairing import registered, Pairing
        from engine.practice017 import PrivatePractice
        import serve
        test=run_suite([{'input':'20 2\n','expected':'22'}],'probe','',
            '#include <iostream>\nint main(){int a,b;std::cin>>a>>b;std::cout<<a+b;}',
            judge='startup',version='1',suite='sample',matches=lambda x,y:x.strip()==y)
        check(test['status']=='complete' and test['checks'][0]['outcome']=='passed',
              'The isolated C++20 sample failed. Verify compiler and sandbox support before retrying.')
        print('Isolated C++20 sample passed.',flush=True)
    except ImportError as e:
        raise SystemExit('Missing dependency. Check Python and Pillow. '+str(e))
    except Exception as e:
        raise SystemExit('Cannot run local checks. Verify bwrap, g++, prlimit and user namespaces. '+str(e))
    if target.exists():
        old=registered(data)
        check(old,'Registration is damaged. Restore a verified copy in the private service directory.')
        old=old.split('://')[1]
        if old!=key:
            check(a.replace_reader==old,'A different reader is registered. Follow Move your reader in START.md. Existing registration kept.')
        else:check(not a.replace_reader,'Already registered. Omit --replace-reader.')
    else:
        check(not a.replace_reader and not list(data.iterdir()),'Refusing to adopt unregistered existing data.')
    def commit(server):
        if old==key:return
        marker=secrets.token_hex(10)
        if old:
            check(registered(data)=='chrome-extension://'+old,'Registration changed. Stop and review.')
            with (data/('reader-'+marker+'.previous')).open('xb') as backup:
                backup.write(target.read_bytes())
        pending=data/('reader-'+marker+'.next')
        with pending.open('x') as f:
            f.write(key+'\n')
            f.flush()
            os.fsync(f.fileno())
        try:
            os.replace(pending,target)
            server.bridge.pairing=Pairing(data)
            check(server.bridge.pairing.origin=='chrome-extension://'+key,'Could not register this reader.')
            server.practice=PrivatePractice(server.bridge.pairing)
        except BaseException:
            if old:os.replace(data/('reader-'+marker+'.previous'),target)
            raise
        print('Verified reader and runner. Choose Pair browser, then Get pairing code in Code.',flush=True)
    os.chdir(root)
    serve.main(['--data',str(data)],commit)
if __name__=='__main__':main()
