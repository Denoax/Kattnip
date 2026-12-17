'use strict';
// Synthetic saved drafts and global storage, isolated from any installed extension.
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const {pathToFileURL}=require('node:url');
const {after}=require('node:test');
const root=fs.mkdtempSync(path.join(os.tmpdir(),'kattnip-017-review-'));
after(()=>fs.rmSync(root,{recursive:true,force:true}));
function saved(view,name='practice.cpp') {
  const directory=fs.mkdtempSync(path.join(root,'case-')),doc=view.bound;
  doc.fileName=path.join(directory,name);
  fs.writeFileSync(doc.fileName,doc.getText(),{mode:0o600});
  doc.uri={scheme:'file',fsPath:doc.fileName,toString:()=>pathToFileURL(doc.fileName).href};
  doc.isDirty=false;
  view.attempt={id:'synthetic',slug:view.state.problem.slug,uri:doc.uri.toString()};
  view.eligible=true;
  return {globalStorageUri:{scheme:'file',fsPath:path.join(directory,'storage')}};
}
module.exports={saved};
