"""Read-only manifest and payload checks. Use --public for a VSCE candidate."""
import argparse, json, re, zipfile, xml.etree.ElementTree as ET
from pathlib import PurePosixPath
def verify(path,identity,version,public=False):
    def need(ok,message):
        if not ok: raise SystemExit(message)
    with zipfile.ZipFile(path) as z:
        files=z.namelist()
        need(len(set(files))==len(files) and z.testzip() is None,'Duplicate or damaged package')
        for f in files:
            p=PurePosixPath(f)
            need(not p.is_absolute() and '..' not in p.parts and '\\' not in f,'Unsafe package path')
            need(not set(p.parts).intersection({'.git','Review','evidence','Commission','.kattisrc','bridge.token','brave.id'}),'Private data path')
        meta=json.loads(z.read('extension/package.json'))
        xml=ET.fromstring(z.read('extension.vsixmanifest'))
        node=xml.find('.//{*}Identity')
        need(node is not None,'Missing identity')
        need(identity==meta['publisher']+'.'+meta['name']==node.get('Publisher')+'.'+node.get('Id'),'Check publisher and ID')
        need(version==meta['version']==node.get('Version'),'Different versions')
        need(meta['pricing']=='Free' and meta['displayName']=='Kattnip','Expected explicit free Kattnip manifest')
        need('kattis' in meta['keywords'] and 'icpc' in meta['keywords'],'Missing intended search terms')
        need(meta['extensionKind']==['ui'] and meta['capabilities']['untrustedWorkspaces']['supported'] is False,'Local trust contract changed')
        need(meta['icon'].endswith('.png') and z.read('extension/'+meta['icon']).startswith(b'\x89PNG\r\n\x1a\n'),'Missing PNG icon')
        for f in ['extension.js','readme.md','NOTICES.txt','topics.cjs','catalog.json','media/lesson018.js','media/lesson018.css','media/sidebar.js','pairing.js']:
            need('extension/'+f in files, 'Missing runtime asset '+f)
        need(z.read('extension/catalog.json').strip()==b'{}','Retain the reviewed empty catalog')
        main=z.read('extension/extension.js')
        need(b'__KATTNIP_SOURCE__' not in main and re.search(rb"const buildId = '[0-9a-f]{16}'",main),'Missing build stamp')
        flags=(xml.findtext('.//{*}GalleryFlags') or '').split()
        if public:
            need(node.get('TargetPlatform')=='linux-x64','Target Linux x64 with VSCE')
            need('Private' not in flags and 'Public' in flags,'Public package flags are missing')
            need('extension/changelog.md' in files,'Add release notes')
            listing=z.read('extension/readme.md').decode()
            project='https://github.com/Denoax/Kattnip'
            website='https://denoax.github.io/Kattnip/'
            need(meta.get('homepage')==website, 'Unexpected project homepage')
            links=set(re.findall(r'https://(?:github\.com/Denoax/|denoax\.github\.io/)[^\s)<>]+',listing))
            need(links=={project,project+'/blob/main/START.md',website+'#setup',website+'credits.txt'},'Check public project links')
        print('PASS',len(files),'entries',identity,version,'Free',flags,'public file checks' if public else 'local candidate only')
if __name__=='__main__':
    p=argparse.ArgumentParser()
    p.add_argument('vsix');p.add_argument('id');p.add_argument('version');p.add_argument('--public',action='store_true')
    a=p.parse_args();verify(a.vsix,a.id,a.version,a.public)
