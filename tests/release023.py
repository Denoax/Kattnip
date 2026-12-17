"""Run against built, local Linux export only. No connections or credentials."""
from pathlib import Path
import io, hashlib, json, sys, zipfile, re
ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'tools'))
from kit023 import product, tree, checked, FILES, BUNDLE, ALLOW, member, sums
from pages023 import build, DOWNLOAD
def reject(fn,*args):
    try:fn(*args)
    except ValueError:return
    raise AssertionError('unexpected acceptance')
for k in ('/absolute','..','../kit','x/../../y','x//y','x/../z','bad\\test','x.pyc','x.pem','t.map','owner.log'):
    reject(member,k,b'ordinary')
reject(member,'check.txt',b'-----BEGIN '+b'RSA PRIVATE KEY-----')
for dest in [{'kit':'https://example.invalid/'},{'editor':'none'},{'kit':DOWNLOAD+'?next='},{'kit':{'url':DOWNLOAD}},{'kit':'./kit.zip'}]:
    reject(build,dest)
for kind in ('symlink','duplicate'):
    buf=io.BytesIO()
    with zipfile.ZipFile(buf,'w') as z:
        item=zipfile.ZipInfo('bad')
        item.external_attr=(0o120777 if kind=='symlink' else 0o100600)<<16
        z.writestr(item,b'plain')
        if kind=='duplicate':z.writestr(item,b'plain')
    reject(checked,buf.getvalue())
site,_=build()
assert tree(ROOT/'Site-023')==site
assert DOWNLOAD.encode() in site['index.html'] and ('const installTargets={"kit":"'+DOWNLOAD+'"};').encode() in site['web.js']
disabled,_=build({})
assert DOWNLOAD.encode() not in disabled['index.html'] and b'const installTargets={};' in disabled['web.js']
out=product();assert out==tree(ROOT/'Public-023')
assert out.pop('SHA256SUMS')==sums(out)
bundle=checked(out[BUNDLE])
assert bundle.pop('SHA256SUMS')==sums(bundle)
for key in FILES.values():assert bundle[key]==out[key]
browser=checked(bundle[FILES['browser']]);editor=checked(bundle[FILES['editor']]);hub=checked(bundle[FILES['hub']])
assert hub.pop('SHA256SUMS')==sums(hub)
assert json.loads(hub['reader.json'])=={k:hashlib.sha256(v).hexdigest() for k,v in browser.items()}
assert hub['NOTICES.txt']==browser['NOTICES.txt']==editor['extension/NOTICES.txt']==bundle['NOTICES.txt']
for k in ['reading022.css','route022.js','reader020.css','reader020.js']:
    assert browser['shared/'+k]==editor['extension/media/'+k]
assert b'const tape' not in editor['extension/media/welcome013.js']
print('PASS isolated public exporter, URLs and missing destination, provenance and fixed inventories')
print('PASS source, packages and extracted files equal. Editor stamp',re.search(rb"const buildId = '([a-f0-9]{16})'",editor['extension/extension.js'])[1].decode())
from market_gate import links
for item,tested in ((None,'0.23.0'),('sample.kattis-engine','0.22.0'),('bad?link.kattis-engine','0.23.0')):
    try:links('0.23.0', DOWNLOAD,None,item=item,tested=tested)
    except ValueError:pass
    else:raise AssertionError('unverified publisher/version')
assert b'Kattnip-023-browser.zip' not in disabled['index.html']
assert b'marketplace.visualstudio.com/items?' not in site['index.html']
assert 'market' not in links('0.23.0',DOWNLOAD,None)
print('PASS stale version, missing publisher, injection, disabled and deferred paths')
