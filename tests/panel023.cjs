// Structural test of the exact, locally built setup constructor. No page, network or extension host.
'use strict'
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const script=fs.readFileSync(path.join(__dirname,'../Site-023/web.js'),'utf8')
const start=script.indexOf('  const installTargets=',script.indexOf('function setupPairing()'))
const end=script.indexOf('  for(const part of setup.querySelectorAll',start)
assert.ok(start>=0&&end>start)
const snippet=script.slice(start,end),base='https://github.com/Denoax/Kattnip/releases/download/v0.23.0/',kit=base+'Kattnip-023-Linux-x86_64.zip'
assert.ok(snippet.includes(JSON.stringify({kit})))
function el(tag,attrs={},...children){return {tag,...attrs,children,append(...nodes){this.children.push(...nodes)}}}
function render(input){
 const setup=el('div')
 const fragment=input?snippet.replace(JSON.stringify({kit}),JSON.stringify(input)):snippet
 const test=require('node:vm').runInNewContext
 test(fragment,{setup,el,exit:el('button')},{timeout:500})
 const flat=x=>[x,...(x.children||[]).flatMap(flat)]
 const list=flat(setup),links=list.filter(x=>x.tag==='a'),copy=list.map(x=>x.text).filter(Boolean).join('\n')
 assert.equal(list.filter(x=>x.tag==='h2').length,1)
 assert.ok(!copy.includes('Brave'));assert.ok(!/chromewebstore|chrome\.google\.com|chrome-extension:/.test(JSON.stringify(links)))
 return {links,copy}
}
const direct=render()
assert.deepEqual(direct.links.map(x=>x.href),[base+'Kattnip-023-browser.zip',base+'Kattnip-023.vsix',base+'Kattnip-023-service.zip','https://github.com/Denoax/Kattnip/blob/main/START.md',base+'SHA256SUMS',kit])
for(const phrase of ['Chromium','Developer mode','Load unpacked','manifest.json','VS Code','Install from VSIX','Local service','Pair browser','Get pairing code'])assert.ok(direct.copy.includes(phrase))
const url='https://example.invalid/fixture-only'
const future=render({kit,market:url})
assert.equal(future.links[1].href,url)
assert.equal(future.links[1].target,'_blank');assert.ok(future.copy.includes('Install free'))
assert.ok(!future.copy.includes('Download VSIX'))
assert.equal(future.links[0].href,direct.links[0].href)
for(let bad of [{},{kit:'unknown'},{kit:kit+'?redirect=other'}]){
 const denied=render(bad)
 assert.equal(denied.links.length,1);assert.ok(denied.links[0].href.endsWith('main/START.md'))
}
console.log('PASS actual 023 fallback URLs, manual Chromium steps, service, guide and checksums. Fixture branch for future editor listing and three unavailable/mismatch cases. No live store test.')
