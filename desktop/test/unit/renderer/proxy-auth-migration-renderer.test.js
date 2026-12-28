'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { create: createProxyAuthMigration } = require('../../../renderer/features/proxy-auth-migration/index.mjs');

function fixture(initialSettings, save, { elements = new Map(), isTowerBusy = () => false } = {}) {
  for (const id of [
    'strictProxyAuth', 'towerSave',
    'proxyAuthMigration', 'proxyAuthMigrationEnable', 'proxyAuthMigrationKeep',
  ]) {
    if (elements.has(id)) continue;
    elements.set(id, {
      checked: false,
      disabled: false,
      hidden: false,
      listeners: new Map(),
      addEventListener(name, listener) {
        if (!this.listeners.has(name)) this.listeners.set(name, new Set());
        this.listeners.get(name).add(listener);
      },
      removeEventListener(name, listener) { this.listeners.get(name)?.delete(listener); },
    });
  }
  let settings = { ...initialSettings };
  const flashes = [];
  const feature = createProxyAuthMigration({
    api: { save },
    document: { getElementById: (id) => elements.get(id) },
    translate: (key) => key,
    getSettings: () => settings,
    captureSettings: intent => intent, isSettingsCurrent: () => true,
    publishSettings: (intent, result) => { settings = result.settings || { ...settings, ...intent }; return true; },
    isTowerBusy,
    flash: (...args) => flashes.push(args),
  });
  return { elements, feature, flashes, get settings() { return settings; } };
}

test('version-2 compatibility stays active until one explicit renderer decision', async () => {
  const calls = [];
  let current = {
    strictProxyAuth: false,
    proxyAuthMigrationPending: true,
  };
  const f = fixture(current, async (patch) => {
    calls.push(patch);
    current = {
      ...current,
      ...(patch.strictProxyAuth == null ? {} : { strictProxyAuth: patch.strictProxyAuth }),
      proxyAuthMigrationPending: false,
    };
    return { ok: true, settings: current, reconnected: patch.strictProxyAuth != null };
  });
  f.feature.start();
  assert.equal(f.elements.get('proxyAuthMigration').hidden, false);

  assert.equal((await f.feature.keepCompatibility()).ok, true);
  assert.deepEqual(calls[0], { proxyAuthMigrationAcknowledged: true });
  assert.equal(f.settings.strictProxyAuth, false);
  assert.equal(f.settings.proxyAuthMigrationPending, false);
  assert.equal(f.elements.get('proxyAuthMigration').hidden, true);
});

test('secure migration uses the narrow switch transaction and restores failures', async () => {
  const calls = [];
  const f = fixture({
    strictProxyAuth: false,
    proxyAuthMigrationPending: true,
  }, async (patch) => {
    calls.push(patch);
    return { ok: false, error: 'fixture failure' };
  });
  f.feature.start();
  f.elements.get('strictProxyAuth').checked = true;
  const failed = await f.feature.applyStrict(true);
  assert.equal(failed.ok, false);
  assert.deepEqual(calls, [{ strictProxyAuth: true }]);
  assert.equal(f.elements.get('strictProxyAuth').checked, false);
  assert.deepEqual(f.flashes.at(-1), ['fixture failure', true]);
  assert.equal(f.feature.isBusy(), false);
});

test('migration listeners have one terminal lifetime and retained handlers cannot save after disposal', async () => {
  const calls=[], f=fixture({strictProxyAuth:false,proxyAuthMigrationPending:true},async patch=>{calls.push(patch);return {ok:true};});
  assert.equal(f.feature.start(),true); assert.equal(f.feature.start(),false);
  const button=f.elements.get('proxyAuthMigrationEnable');
  assert.equal(button.listeners.get('click').size,1);
  const queued=[...button.listeners.get('click')][0];
  assert.equal(f.feature.dispose(),true); assert.equal(f.feature.dispose(),false);
  assert.equal(f.feature.start(),false); queued(); await Promise.resolve();
  assert.equal(button.listeners.get('click').size,0);
  assert.deepEqual(calls,[]);
  assert.deepEqual(await f.feature.applyStrict(true),{ok:false,stale:true});
});

test('one explicit migration operation excludes duplicate clicks and an ordinary Tower save', async () => {
  let finish; const calls=[];
  const f=fixture({strictProxyAuth:false,proxyAuthMigrationPending:true},patch=>{
    calls.push(patch); return new Promise(resolve=>{finish=resolve;});
  });
  f.feature.start(); const pending=f.feature.applyStrict(true);
  assert.equal(f.feature.isBusy(),true);
  assert.equal(f.elements.get('strictProxyAuth').disabled,true);
  assert.equal(f.elements.get('towerSave').disabled,true);
  assert.deepEqual(await f.feature.applyStrict(true),{ok:false,busy:true});
  assert.equal((await f.feature.keepCompatibility()).ok,false);
  assert.deepEqual(calls,[{strictProxyAuth:true}]);
  finish({ok:true,settings:{strictProxyAuth:true,proxyAuthMigrationPending:false}});
  assert.equal((await pending).ok,true);
  assert.equal(f.feature.isBusy(),false);
  assert.equal(f.elements.get('strictProxyAuth').disabled,false);
  assert.equal(f.elements.get('proxyAuthMigration').hidden,true);
});

test('retired migration replies cannot replace settings or unlock a new owner request', async () => {
  for (const method of ['applyStrict','keepCompatibility']) {
    for (const rejected of [false,true]) {
      let finishOld, finishNew;
      const initial={strictProxyAuth:false,proxyAuthMigrationPending:true};
      const old=fixture(initial,()=>new Promise((resolve,reject)=>{finishOld=rejected?reject:resolve;}));
      old.feature.start(); const oldRequest=old.feature[method](true);
      old.feature.dispose();
      assert.equal(old.elements.get('strictProxyAuth').disabled,false);
      const replacement=fixture(initial,()=>new Promise(resolve=>{finishNew=resolve;}),{elements:old.elements});
      replacement.feature.start(); const current=replacement.feature.applyStrict(true);
      const oldFlashes=old.flashes.length;
      finishOld(rejected?new Error('synthetic old rejection'):{ok:true,settings:{strictProxyAuth:false,proxyAuthMigrationPending:false}});
      assert.deepEqual(await oldRequest,{ok:false,stale:true});
      assert.deepEqual(old.settings,initial);
      assert.equal(old.flashes.length,oldFlashes);
      assert.equal(replacement.feature.isBusy(),true);
      assert.equal(replacement.elements.get('strictProxyAuth').disabled,true);
      assert.equal(replacement.elements.get('towerSave').disabled,true);
      finishNew({ok:true,settings:{strictProxyAuth:true,proxyAuthMigrationPending:false}});
      await current;
      assert.equal(replacement.elements.get('strictProxyAuth').checked,true);
    }
  }
});

test('a busy Tower remains the owner of disabled shared controls during migration teardown', async () => {
  const calls=[], f=fixture({strictProxyAuth:false,proxyAuthMigrationPending:true},async patch=>{calls.push(patch);return {ok:true};},{isTowerBusy:()=>true});
  f.elements.get('strictProxyAuth').disabled=true; f.elements.get('towerSave').disabled=true;
  f.feature.start();
  assert.equal(f.elements.get('proxyAuthMigrationEnable').disabled,true);
  assert.equal((await f.feature.applyStrict(true)).busy,true);
  f.feature.dispose();
  assert.equal(f.elements.get('strictProxyAuth').disabled,true);
  assert.equal(f.elements.get('towerSave').disabled,true);
  assert.deepEqual(calls,[]);
});
