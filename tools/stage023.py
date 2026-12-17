"""Prepare a clean VSCE working directory from an approved, stamped local package.
The checkout and credentials stay outside the stage. This tool never publishes or installs.
"""
import argparse, hashlib, json, re, stat, zipfile
from pathlib import Path, PurePosixPath
p=argparse.ArgumentParser()
p.add_argument('vsix',type=Path)
p.add_argument('allowlist',type=Path,help='Reviewed tools/exportNNN.json with editor entries')
p.add_argument('stage',type=Path,help='New directory outside the source tree')
p.add_argument('--id',required=True)
p.add_argument('--version',required=True)
p.add_argument('--sha256',required=True,help='Independently recorded local VSIX digest')
a=p.parse_args()
def need(condition,msg):
    if not condition: raise SystemExit(msg)
need(hashlib.sha256(a.vsix.read_bytes()).hexdigest()==a.sha256,'Check approved artifact hash')
allowed=json.loads(a.allowlist.read_text())['editor']
need(not a.stage.exists() and not a.stage.is_symlink() and a.stage.absolute()==a.stage.resolve(),'Use an empty new path with no symlinks')
with zipfile.ZipFile(a.vsix) as z:
    need(sorted(z.namelist())==sorted(allowed) and len(set(allowed))==len(allowed),'Check editor allowlist')
    need(sum(i.file_size for i in z.infolist())<128*1024**2,'Review package size')
    data={}
    for i in z.infolist():
        name=i.filename
        if name in {'extension.vsixmanifest','[Content_Types].xml'}:continue
        q=PurePosixPath(name)
        need(q.as_posix()==name and len(q.parts)>1 and q.parts[0]=='extension' and '..' not in q.parts and '\\' not in name,'Unsafe member')
        need(stat.S_ISREG(i.external_attr>>16) and not i.flag_bits&1,'Non-file')
        data[name[len('extension/'):]]=z.read(i)
meta=json.loads(data['package.json'])
need(meta['publisher']+'.'+meta['name']==a.id and meta['version']==a.version,'Different version or identity')
need(meta['pricing']=='Free' and meta['displayName']=='Kattnip','Free product metadata required')
need(data['catalog.json'].strip()==b'{}' and data['topics.cjs'] and data['NOTICES.txt'],'Review generated assets')
need(re.search(rb"const buildId = '[a-f0-9]{16}'",data['extension.js']),'Missing runtime stamp')
a.stage.mkdir(mode=0o700)
for name,b in sorted(data.items()):
    target=a.stage/name
    target.parent.mkdir(parents=True,exist_ok=True)
    with target.open('xb') as f:f.write(b)
    need(target.read_bytes()==b,'Write failed')
print(len(data),'approved entries staged for',a.id,a.version)
print('Review license, notices, listing README, changelog and pinned VSCE inventory before packaging. No publication.')
