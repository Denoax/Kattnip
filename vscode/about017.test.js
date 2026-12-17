'use strict';
// Offline. Exercise the real sidebar listener, host policy and external helper.
// Only the timed-attempt state, editor environment and OS launcher are doubles.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const child = require('node:child_process');
const {harness} = require('./harness');
const practice = require('./practice017');
const {destination} = require('./external016');
const portfolio = 'https://manimarami.com/';

test('T19 portfolio accepts only its canonical destination', () => {
  assert.equal(destination(portfolio), true);
  for (const other of [portfolio+'#about', portfolio+'?app=code', 'http://manimarami.com/',
    'https://manimarami.com.example/', 'https://untrusted@manimarami.com/']) {
    assert.equal(destination(other), false);
  }
});

for (const hidden of [false,true]) {
  test('T19 About me in '+(hidden?'a hidden challenge':'ordinary practice')+
       ' opens once, reports launch failure and preserves the draft', async t => {
    if (hidden) {
      const make = practice.createPractice;
      t.mock.method(practice,'createPractice',options => {
        const instance = make(options);
        Object.defineProperty(instance,'hidden',{get:()=>({challenge:{id:'test'}})});
        return instance;
      });
    }
    const draft = 'int main(){return 1;} // unsent';
    const h = harness('fixture',draft,()=>assert.fail('unexpected connection'),true);
    t.after(h.dispose);
    h.v.workspace.isTrusted = true;
    h.v.env.appHost = 'desktop';
    const launches = [];
    let denied = false;
    t.mock.method(child,'execFile',(file,args,options,done) => {
      assert.equal(file,'/usr/bin/gio');
      assert.equal(options.shell,false);
      assert.deepEqual(args,['open',portfolio]);
      launches.push(args[1]);
      done(denied ? Error('simulated launcher refusal') : null);
    });
    h.v.env.openExternal = async target => {
      assert.notEqual(process.platform,'linux','unexpected integrated-browser fallback');
      launches.push(target);
      return !denied;
    };
    const view = h.openView();
    const about = ()=>view.send({type:'action',action:'about',url:'https://ignored.invalid/'});
    const selection = h.editor.selection;
    await view.send({type:'ready'});
    view.show(false);
    await about();
    view.show(true);
    assert.deepEqual(launches,[]);
    if (hidden) {
      await view.send({type:'action',action:'dashboardLink',target:'ranklist'});
      assert.match(view.current().notice,/Connect the browser and this Code window first/);
      assert.deepEqual(launches,[]);
    }
    await about();
    assert.deepEqual(launches,[portfolio]);
    assert.equal(view.current().notice,'');
    denied = true;
    await about();
    assert.deepEqual(launches,[portfolio,portfolio]);
    assert.match(view.current().notice,/Could not open your default browser/);
    assert.deepEqual(h.dispatches,[]);
    assert.equal(h.editor.selection,selection);
    assert.equal(h.doc.getText(),draft);
    assert.equal(h.doc.version,1);
  });
}
