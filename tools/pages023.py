"""Build the local site, portable preview and single-file walkthrough. No deployment."""
import base64
import hashlib
import json
from pathlib import Path
import re
import runpy

ROOT = Path(__file__).resolve().parents[1]
WEB = ROOT/'client/web'
SHARED = ROOT/'client/shared'
MEDIA = ROOT/'vscode/media'
ASSETS = {
    'walkthrough.mp4': '8a57a44ecbecf644c6eb3925fb64b9b470da28a192448eb0258f22eabb405251',
    'walkthrough.webp': 'bb5f92c48e2f54ebcf251ed4715aa759904f00a771d25b4b1540e49d673babc3',
}


def b64(data):
    return base64.b64encode(data).decode('ascii')


def sha(data):
    return hashlib.sha256(data).hexdigest()


def once(text, before, after):
    if text.count(before) != 1:
        raise ValueError('Check the source boundary around '+before[:40])
    return text.replace(before,after)


def notices():
    # Same concrete boundaries as the desktop reader. Avoid a dependency on
    # generated artifacts during replay from a fresh source tree.
    text=(WEB/'credits.txt').read_text()
    files=[ROOT/'fixtures/experiments/core/fixtures/LICENSE.txt',ROOT/'fixtures/WORKSHOP-LICENSE.txt',
           *sorted((SHARED/'fonts').glob('*/OFL*.txt'))]
    spans=[0]
    for i,path in enumerate(files):
        label=path.parent.name+'\n' if i>=2 else ''
        spans.append(text.index(label+path.read_text(),spans[-1]))
    if len(spans)!=10:
        raise ValueError('Check credit section count')
    items=[text[a:b] for a,b in zip(spans,spans[1:]+[len(text)])]
    return 'globalThis.KnCredits=Object.freeze('+json.dumps(items,ensure_ascii=False).replace('<',r'\u003c')+');'


def artwork():
    # Include the procedural public sky, approved planet and companion.
    # No private reference reel, linked client, account or library code.
    sky=(MEDIA/'cosmos.js').read_text().split('// End public sky.')[0]
    if any(x in sky for x in ('atob(', 'DecompressionStream','const tape','readReel','stamps','tileCount')):
        raise ValueError('Unexpected sky data')
    about=runpy.run_path(str(ROOT/'tools/portfolio020.py'))['render'](SHARED/'portfolio.js', True)
    field=(SHARED/'field.js').read_text()
    wrapper=field[field.rindex('export function field('):].replace('export function','function',1)
    return '\n;'.join([sky,(MEDIA/'pet.js').read_text(),(SHARED/'planet.js').read_text(),
                       about,notices(),(MEDIA/'notices.js').read_text(),wrapper])


# Only retain the historical styles used by landing, Setup, rail, art and
# notices. Shared desktop stylesheets remain unchanged. The scoped lesson
# stylesheet is a direct input shared with the extension.
SELECTORS=set("""
  site-header top brand star-logo hamburger open-drawer primary-nav nav-trigger nav-tour
  about-trigger tutorial-trigger page app home-009 landing opening hero-actions connect-engine
  quiet-action field sprite walkthrough how strands hero earth film-inner film-description
  film-summary how-title earthscape planet wordmark arrival arrived crossing connect-weave
  ke-link ke-sheet start-pane pair-tip app-icon login-action plain exit mural mural-stars
  drawer-content drawer-head dock dock-slide rail menu-list expanded forward back
  kn-edge kn-across kn-stratum kn-notice-key kn-notices kn-portfolio-error kn-count
  kn-owner kn-links kn-full kn-toolbar kn-back kn-scroll row-label
""".split())


def split_selectors(header):
    start=depth=0
    for i,c in enumerate(header):
        if c=='(':
            depth+=1
        elif c==')':
            depth-=1
        elif c==',' and not depth:
            yield header[start:i].strip()
            start=i+1
    yield header[start:].strip()


def styles_in_use(css):
    # Input consists solely of reviewed local rules with no brace literals.
    parts=iter(re.split(r'([{}])',re.sub(r'/\*.*?\*/','',css,flags=re.S)))

    def block(nested=False):
        result=[]
        for header in parts:
            head=header.strip()
            token=next(parts,None)
            if token!='{':
                if head or (token=='}')!=nested:
                    raise ValueError('Unexpected stylesheet syntax')
                break
            if head.startswith(('@media','@supports','@container','@keyframes')):
                body=block(True)
            else:
                body=next(parts)
                if next(parts)!='}':
                    raise ValueError('Unexpected nested CSS')
                if head.startswith('@font-face'):
                    continue
                head=','.join(x for x in split_selectors(head)
                              if set(re.findall(r'[.#]([a-zA-Z_-][\w-]*)',x))<=SELECTORS)
            if head and body:
                result.append(head+'{'+body.strip()+'}')
        return '\n'.join(result)
    return block()


def stylesheet():
    base='\n'.join(styles_in_use((SHARED/name).read_text()) for name in ('style.css','atelier.css','link.css'))
    if re.search(r'url\(|@import|workspace|practice-list|editor-card|#code\b|\.history\b',base):
        raise ValueError('Check external or retired style dependency')
    font=SHARED/'fonts/inter'
    styles=[]
    for name,kind,weight in [('Inter_400Regular.ttf','ttf','400'),('InterMedium.woff2','woff2','450 600')]:
        data=b64((font/name).read_bytes())
        styles.append(f'@font-face{{font-family:KattnipText;src:url(data:font/{kind};base64,{data});font-weight:{weight};font-display:swap}}')
    return '\n'.join([base,*styles,"""
:root{--kn-ui-text:KattnipText,Inter,system-ui,sans-serif}
.site-header nav.primary-nav,.hero-actions,.start-pane p,.start-pane button,.dock .menu-list button,
#kn-notices :is(input,p,summary,button){font-family:var(--kn-ui-text);letter-spacing:normal}
.site-header .start-pane p{font-size:14px;line-height:20px;font-family:var(--kn-ui-text);letter-spacing:normal}
.site-header .start-pane .login-action{font:500 14px/20px var(--kn-ui-text);letter-spacing:normal}
""",(SHARED/'lesson018.css').read_text(), (WEB/'install019.css').read_text()])


VERSION='0.23.0'
BUNDLE='Kattnip-023-Linux-x86_64.zip'
DOWNLOAD='https://github.com/Denoax/Kattnip/releases/download/v'+VERSION+'/'+BUNDLE
def build(destinations=None):
    links=runpy.run_path(str(ROOT/'tools/market_gate.py'))['links']
    destinations=links(VERSION,DOWNLOAD,destinations)
    assets={k:(WEB/k).read_bytes() for k in ASSETS}
    if {k:sha(v) for k,v in assets.items()}!=ASSETS:
        raise ValueError('Review changed film or poster before export')
    css=stylesheet()
    entry=once((WEB/'web.js').read_text(),'import {field} from "./shared/field.js";','')
    if destinations is not None:
        entry=once(entry,'const installTargets={};','const installTargets='+json.dumps(destinations,separators=(',',':'))+';')
    script=";(()=>{\n'use strict';\n"+artwork()+'\n;'+(SHARED/'lesson018.js').read_text()+'\n;'+entry+'\n})();\n'
    prohibited=(r'\b(?:fetch|XMLHttpRequest|WebSocket|EventSource|eval|Function)\s*\(',
        r'^import\s+',r'localhost|127\.0\.0\.1|/home/|\.kattisrc|chrome\.tabs|chrome-extension:',
        r'/api/|/practice/|/review/|KnLibrary|KnIdentity|mountLink|mountLab|newSession|saveSession|showPractice|solveEditor')
    for pattern in prohibited:
        if re.search(pattern,script,re.M):
            raise ValueError('Unexpected dependency in standalone JS '+pattern)
    icon=b64((ROOT/'client/extension/icon-32.png').read_bytes())
    html=once((WEB/'index.html').read_text(),'href="./icon-32.png"','href="data:image/png;base64,'+icon+'"')
    if html.count(DOWNLOAD)!=1:raise ValueError('Check the static download link')
    if destinations.get('market'):
        html=once(html,DOWNLOAD.replace(BUNDLE,'Kattnip-023.vsix'),destinations['market'])
        html=once(html,'>VS Code extension</a>','>Free VS Code Marketplace extension</a>')
    if not destinations:
        html=re.sub(r'    +<p id="kn-parts">.*?</p>\s*<p>Extract the Chromium ZIP.*?</p>','',html)
        html=once(html,'<a href="'+DOWNLOAD+'">Download the complete Linux kit</a>','Download currently unavailable.')
    html=once(html,'class="brand" href="./"','class="brand" href="#top"')
    html,n=re.subn(r'  <link rel="stylesheet" href="\./shared/[\w.-]+\.css">\s*\n','',html)
    if n!=4:
        raise ValueError('Check stylesheet inventory')
    html=once(html,'  <script defer src="./shared/lesson018.js"></script>\n','')
    html=once(html,'  <script type="module" src="./web.js"></script>','')
    settings=("default-src 'none'; base-uri 'none'; object-src 'none'; form-action 'none'; connect-src 'none'; "
              "font-src data:; img-src 'self' data:; media-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src ")
    def document(policy,style,body):
        tags='<meta http-equiv="Content-Security-Policy" content="'+settings+policy+'">\n  <meta name="referrer" content="no-referrer">\n  '
        source=once(html,'<link rel="icon"',tags+'<link rel="icon"')
        source=once(source,'</head>',style+'\n</head>')
        return once(source,'</body>',body+'\n</body>').encode()
    # Keep the offline export self-contained and refresh cached media on Pages.
    online=script
    for name,digest in ASSETS.items():
        online=once(online,'"./'+name+'"','"./'+name+'?v='+digest[:16]+'"')
    entrypoint=document("'self'",'<link rel="stylesheet" href="./style.css?v='+sha(css.encode())[:16]+'">',
        '<script src="./web.js?v='+sha(online.encode())[:16]+'"></script>')
    site={'index.html':entrypoint,'style.css':css.encode(),'web.js':online.encode(),
          'credits.txt':(WEB/'credits.txt').read_bytes(),**assets}
    for name,mime in [('walkthrough.mp4','video/mp4'),('walkthrough.webp','image/webp')]:
        script=once(script,'"./'+name+'"','"data:'+mime+';base64,'+b64(assets[name])+'"')
    script=script.replace('</script',r'<\/script')
    inline="'sha256-"+b64(hashlib.sha256(script.encode()).digest())+"'"
    offline=document(inline,'<style>'+css+'</style>','<script>'+script+'</script>')
    return site,offline


def write():
    site,offline=build()
    for name in ('Site-023','Preview-023'):
        target=ROOT/name
        if target.is_symlink():
            raise ValueError('Use an ordinary build directory')
        target.mkdir(mode=0o700,exist_ok=True)
        if any(p.name not in site or p.is_symlink() or not p.is_file() for p in target.iterdir()):
            raise ValueError('Check existing build directory contents')
        for path,data in site.items():
            (target/path).write_bytes(data)
        print(name,{k:sha(v) for k,v in site.items()})
    standalone=ROOT/'Kattnip-023-Offline.html'
    if standalone.is_symlink():
        raise ValueError('Use an ordinary file')
    standalone.write_bytes(offline)
    print(standalone.name,sha(offline))


if __name__=='__main__':
    write()
