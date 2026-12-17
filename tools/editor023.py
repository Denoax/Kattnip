"""Build the editor from the local allowlist, then verify VSCE did not alter runtime data."""
import hashlib, json, os, subprocess as sp, sys, tempfile, zipfile, shutil
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parent))
from check_vsix023 import verify
root=Path(__file__).resolve().parents[1]
code=root/'vscode'
target=code/'Kattnip-023.vsix'
identity='local-practice.kattis-engine'
version='0.23.0'
env={**os.environ,'SOURCE_DATE_EPOCH':'1797379200','TZ':'UTC','LC_ALL':'C'}
def run(*args,cwd=root,capture=False):
    return sp.run(args,check=True,cwd=cwd,env=env,text=True,stdout=sp.PIPE if capture else None).stdout
def build():
    if run('vsce','--version',capture=True).strip()!='4.1.1':
        raise RuntimeError('Install @vscode/vsce 4.1.1 for this release')
    with tempfile.TemporaryDirectory() as t:
        tmp=Path(t).resolve()
        original=tmp/'local.vsix'
        stage=tmp/'editor'
        vsix=tmp/'Kattnip-023.vsix'
        run(sys.executable,'-IB','vscode/package.py',str(original))
        run(sys.executable,'-IB','tools/stage023.py',original,'tools/export022.json',stage,
            '--id',identity,'--version',version,'--sha256',hashlib.sha256(original.read_bytes()).hexdigest())
        for src,dst in [('LISTING.md','README.md'),('CHANGELOG.md','CHANGELOG.md'),('LICENSE.txt','LICENSE.txt')]:
            shutil.copyfile(code/src,stage/dst)
        data={}
        for file in stage.rglob('*'):
            if file.is_file():
                file.chmod(0o644)
                data[file.relative_to(stage).as_posix()]=file.read_bytes()
        listing=run('vsce','ls','--no-dependencies',cwd=stage,capture=True)
        if set(listing.strip().splitlines())!=set(data):raise ValueError('VSCE staging inventory drift')
        run('vsce','package','--target','linux-x64','--no-dependencies','--allow-missing-repository','--out',vsix,cwd=stage)
        verify(vsix,identity,version,True)
        with zipfile.ZipFile(vsix) as z:
            if sorted(z.namelist())!=json.loads((root/'tools/export023.json').read_text())['editor']:
                raise ValueError('Final VSIX inventory drift')
            for name,b in data.items():
                if z.read('extension/'+(name.lower() if name in ("README.md","CHANGELOG.md") else name))!=b:raise ValueError('Changed staged payload '+name)
        if target.is_symlink():raise ValueError('Refuse symlink')
        target.write_bytes(vsix.read_bytes())
        print('PASS VSCE payload',len(data),'files',hashlib.sha256(target.read_bytes()).hexdigest())
if __name__=='__main__':build()
