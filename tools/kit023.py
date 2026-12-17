"""Rebuild exactly the four Linux release assets and their detached hash list."""
import hashlib, io, json, re, stat, zipfile, sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parent))
from pages023 import ROOT,VERSION,BUNDLE
FILES={'browser':'Kattnip-023-browser.zip','editor':'Kattnip-023.vsix','hub':'Kattnip-023-service.zip'}
ALLOW=json.loads((ROOT/'tools/export023.json').read_text())
def member(k,v):
    if (Path(k).is_absolute() or '..' in Path(k).parts or Path(k).as_posix()!=k
            or not re.fullmatch(r'[A-Za-z0-9_./\[\]-]+',k) or k.endswith(('.map','.pyc','.log','.pem','.sqlite3'))):
        raise ValueError('Unsafe path '+k)
    if re.search(rb'/home/[A-Za-z0-9_][A-Za-z0-9_.-]*/|file:///|(?:gh[pousr]_|github_pat_)[a-zA-Z0-9_]{20}|-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----|const tape=|readReel\(|sourceMappingURL=',v):
        raise ValueError('Unexpected content '+k)

def checked(raw):
    with zipfile.ZipFile(io.BytesIO(raw)) as z:
        out={}
        for i in z.infolist():
            if i.filename in out or i.flag_bits&1 or not stat.S_ISREG(i.external_attr>>16):
                raise ValueError('Invalid ZIP entry '+i.filename)
            data=z.read(i)
            member(i.filename,data)
            out[i.filename]=data
        return out

def sums(d):
    return ''.join(hashlib.sha256(v).hexdigest()+'  '+k+'\n' for k,v in sorted(d.items())).encode()

def tree(folder):
    out={}
    for p in sorted(folder.rglob('*')):
        if p.is_symlink():raise ValueError('Refusing a link')
        if p.is_file():out[p.relative_to(folder).as_posix()]=p.read_bytes()
    return out

def archive(path,source):
    with zipfile.ZipFile(path,'w') as z:
        for k,v in sorted(source.items()):
            item=zipfile.ZipInfo(k,(2026,12,14,0,0,0))
            item.external_attr=(stat.S_IFREG|0o600)<<16
            z.writestr(item,v,compress_type=zipfile.ZIP_DEFLATED,compresslevel=9)


def product():
    browser=tree(ROOT/'Brave-023')
    editor=(ROOT/'vscode'/FILES['editor']).read_bytes()
    payload=checked(editor)
    if sorted(browser)!=ALLOW['browser'] or sorted(payload)!=ALLOW['editor']:raise ValueError('Review client inventory')
    m=json.loads(payload['extension/package.json'])
    if (m['version'],m['publisher'],m['name'])!=(VERSION,'local-practice','kattis-engine'):raise ValueError('Editor identity')
    if json.loads(browser['manifest.json'])['version']!=VERSION:raise ValueError('Browser version')
    service={}
    for k in ALLOW['hub']:
        p=ROOT/k
        if p.resolve()!=p or not p.is_file():raise ValueError('Check runtime source '+k)
        service[k]=p.read_bytes()
    docs={'NOTICES.txt':(ROOT/'client/web/credits.txt').read_bytes(),'START.md':(ROOT/'tools/START023.md').read_bytes()}
    service.update(docs)
    service['start.py']=(ROOT/'tools/boot023.py').read_bytes()
    service['reader.json']=json.dumps({k:hashlib.sha256(v).hexdigest() for k,v in browser.items()},sort_keys=True).encode()
    service['SHA256SUMS']=sums(service)
    def packed(d):
        buf=io.BytesIO()
        archive(buf,d)
        raw=buf.getvalue()
        if checked(raw)!=d:raise ValueError('ZIP round trip')
        return raw
    inner={FILES['editor']:editor,FILES['browser']:packed(browser),FILES['hub']:packed(service)}
    bundle={**inner,**docs}
    bundle['SHA256SUMS']=sums(bundle)
    public={**inner,BUNDLE:packed(bundle)}
    public['SHA256SUMS']=sums(public)
    return public

def write():
    out=ROOT/'Public-023'
    data=product()
    if out.is_symlink():raise ValueError('Use a fresh export directory')
    out.mkdir(exist_ok=True,mode=0o700)
    if any(p.name not in data or p.is_symlink() or not p.is_file() or p.stat().st_nlink!=1 for p in out.iterdir()):
        raise ValueError('Check export directory')
    for k,v in data.items():(out/k).write_bytes(v)
    print(data['SHA256SUMS'].decode(),end='')
if __name__=='__main__':write()
