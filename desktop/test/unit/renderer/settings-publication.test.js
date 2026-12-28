'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { fixture, snapshot } = require('./fixtures/control-state');
const { create: createNewTab } = require('../../../renderer/features/browser-new-tab-settings/index.mjs');
const { create: createTower } = require('../../../renderer/features/control-tower/index.mjs');
const { create: createProxy } = require('../../../renderer/features/proxy-auth-migration/index.mjs');
const tick = () => new Promise(resolve => setImmediate(resolve));
const resultFor = kind => ({ ok:true, settings:{ ...snapshot().settings, ...({
  'new-tab':{ browserNewTabUrl:'https://new.example.test/' },
  tower:{ port:6200, proxyAuthMigrationPending:false },
  proxy:{ strictProxyAuth:true, proxyAuthMigrationPending:false },
})[kind] } });

async function compose() {
  let tower, newTab, proxy;
  const h = fixture({ settingsConsumers:[(settings, options) => tower?.render(settings, options), settings => newTab?.render(settings)],
    retireSettings:[() => proxy?.resetContext(), () => tower?.resetContext(), () => newTab?.resetContext()] });
  await h.initialize();
  const settings = { getSettings:h.owner.getSettings, captureSettings:h.owner.captureSettings,
    isSettingsCurrent:h.owner.isSettingsCurrent, publishSettings:h.owner.publishSettings };
  const timers = new Map(); let timerId = 0;
  const common = { document:h.document, translate:h.owner.translate, ...settings };
  const options = {
    newTab:{ ...common, api:{ save:h.options.api.save } },
    tower:{ ...common, api:{ save:h.options.api.save, copy:async () => {} }, refreshState:h.owner.refreshState,
      getProxyAuth:() => proxy, timers:{ setTimeout:(callback, delay) => { const id = ++timerId; timers.set(id,{callback,delay}); return id; },
        clearTimeout:id => timers.delete(id) } },
    proxy:{ ...common, api:{ save:h.options.api.save }, isTowerBusy:() => tower?.isSaving() === true,
      flash:(message, error) => tower?.flash(message, error) },
  };
  newTab = createNewTab(options.newTab); tower = createTower(options.tower); proxy = createProxy(options.proxy);
  newTab.start(); tower.start(); proxy.start(); tower.render(h.owner.getSettings());
  return { h, tower, newTab, proxy, options, timers,
    start(kind) {
      if (kind === 'new-tab') {
        h.node('browserNewTabUrl').value = 'https://new.example.test/'; h.node('saveBrowserNewTabUrl').click(); return undefined;
      }
      if (kind === 'tower') { h.node('towerPort').value = '6200'; h.node('towerPort').dispatchEvent(new Event('input')); return tower.apply(); }
      return proxy.applyStrict(true);
    },
    dispose() { newTab.dispose(); proxy.dispose(); tower.dispose(); h.owner.dispose(); },
  };
}

for (const kind of ['new-tab','tower','proxy']) {
  test(`${kind}: an earlier full read cannot undo a successful save by the actual producer`, async () => {
    const f = await compose(), { h } = f;
    try {
      const reading = h.owner.refreshState(), oldRead = h.reads.at(-1), saving = f.start(kind);
      h.saves[0].resolve(resultFor(kind)); await tick();
      if (kind === 'tower') { h.reads.at(-1).resolve(snapshot('hkustgz', { settings:resultFor(kind).settings })); await saving; }
      oldRead.resolve(snapshot()); await reading; await tick();
      const expected = resultFor(kind).settings;
      if (kind === 'new-tab') {
        assert.equal(h.owner.getSettings().browserNewTabUrl, expected.browserNewTabUrl);
        assert.equal(h.node('browserNewTabUrl').value, expected.browserNewTabUrl);
      }
      if (kind === 'tower') assert.equal(h.owner.getSettings().port, 6200);
      if (kind === 'proxy') { assert.equal(h.owner.getSettings().strictProxyAuth, true); assert.equal(h.owner.getSettings().proxyAuthMigrationPending, false); }
    } finally { f.dispose(); }
  });
}

for (const towerFirst of [true,false]) {
  test(`Tower and new-tab remain parallel and reversed full replies preserve both fields: towerFirst=${towerFirst}`, async () => {
    const f = await compose(), { h } = f;
    try {
      const saving = f.start('tower'); f.start('new-tab'); assert.equal(h.saves.length, 2);
      const combined = { ...resultFor('tower').settings, browserNewTabUrl:'https://new.example.test/' };
      h.saves[towerFirst ? 0 : 1].resolve(resultFor(towerFirst ? 'tower' : 'new-tab')); await tick();
      h.saves[towerFirst ? 1 : 0].resolve(resultFor(towerFirst ? 'new-tab' : 'tower')); await tick();
      assert.equal(h.owner.getSettings().port, 6200); assert.equal(h.owner.getSettings().browserNewTabUrl, combined.browserNewTabUrl);
      h.reads.at(-1).resolve(snapshot('hkustgz', { settings:towerFirst ? resultFor('tower').settings : combined }));
      assert.equal((await saving).ok, true); await tick();
      assert.equal(h.owner.getSettings().port, 6200); assert.equal(h.owner.getSettings().browserNewTabUrl, combined.browserNewTabUrl);
      assert.equal(h.node('browserNewTabUrl').value, combined.browserNewTabUrl);
      assert.equal(f.tower.isSaving(), false); assert.equal(h.node('towerSave').disabled, false);
      assert.equal(h.node('saveBrowserNewTabUrl').disabled, false);
    } finally { f.dispose(); }
  });
}

for (const kind of ['new-tab','tower','proxy']) {
  test(`${kind}: a retired context completion cannot publish or unlock a replacement request`, async () => {
    const f = await compose(), { h } = f;
    try {
      const old = f.start(kind); h.emit('status', { loggedIn:false });
      await h.initialize(snapshot('replacement-school')); const current = f.start(kind);
      assert.equal(h.saves.length, 2);
      const control = kind === 'new-tab' ? 'saveBrowserNewTabUrl' : kind === 'tower' ? 'towerSave' : 'proxyAuthMigrationEnable';
      h.saves[0].resolve(resultFor(kind)); await tick(); await old;
      assert.equal(h.node(control).disabled, true, 'old finally must not release the current busy state');
      assert.equal(h.owner.getSettings().port, 1080); assert.equal(h.owner.getSettings().strictProxyAuth, false);
      assert.equal(h.owner.getSettings().browserNewTabUrl, 'https://old.example.test/');
      h.saves[1].resolve(resultFor(kind)); await tick();
      if (kind === 'tower') h.reads.at(-1).resolve(snapshot('replacement-school', { settings:resultFor(kind).settings }));
      await current; await tick(); assert.equal(h.node(control).disabled, false);
    } finally { f.dispose(); }
  });
}

test('proxy migration publishes only its submitted and derived fields beside a concurrent new-tab save', async () => {
  const f = await compose(), { h } = f;
  try {
    f.start('new-tab'); const applying = f.start('proxy'); assert.equal(h.saves.length, 2);
    h.saves[0].resolve(resultFor('new-tab')); await tick(); h.saves[1].resolve(resultFor('proxy')); await applying;
    assert.equal(h.owner.getSettings().browserNewTabUrl, 'https://new.example.test/');
    assert.equal(h.owner.getSettings().strictProxyAuth, true); assert.equal(h.owner.getSettings().proxyAuthMigrationPending, false);
    assert.deepEqual(h.saves[1].patch, { strictProxyAuth:true });
  } finally { f.dispose(); }
});

test('compatibility acknowledgement does not import unrelated fields from its complete settings reply', async () => {
  const f = await compose(), { h } = f;
  try {
    f.start('new-tab'); const keeping = f.proxy.keepCompatibility();
    h.saves[0].resolve(resultFor('new-tab')); await tick();
    h.saves[1].resolve({ ok:true, settings:{ ...snapshot().settings, port:9999, strictProxyAuth:true, proxyAuthMigrationPending:false } });
    await keeping;
    assert.deepEqual(h.saves[1].patch, { proxyAuthMigrationAcknowledged:true });
    assert.equal(h.owner.getSettings().port, 1080); assert.equal(h.owner.getSettings().strictProxyAuth, false);
    assert.equal(h.owner.getSettings().browserNewTabUrl, 'https://new.example.test/');
    assert.equal(h.owner.getSettings().proxyAuthMigrationPending, false);
  } finally { f.dispose(); }
});

test('simple preferences and shared settings producers use the same per-field publication authority', async () => {
  const f = await compose(), { h } = f;
  try {
    h.node('closeAction').value = 'quit'; h.node('closeAction').dispatchEvent(new Event('change'));
    f.start('new-tab'); assert.equal(h.saves.length, 2);
    h.saves[0].resolve({ ok:true, settings:{ ...snapshot().settings, closeAction:'quit' } }); await tick();
    h.saves[1].resolve(resultFor('new-tab')); await tick();
    assert.equal(h.owner.getSettings().closeAction, 'quit'); assert.equal(h.owner.getSettings().browserNewTabUrl, 'https://new.example.test/');
  } finally { f.dispose(); }
});

test('all actual shared settings producers require the three publication capabilities before starting', async () => {
  const f = await compose();
  try {
    for (const [factory, options] of [[createTower,f.options.tower], [createNewTab,f.options.newTab], [createProxy,f.options.proxy]]) {
      for (const name of ['captureSettings','isSettingsCurrent','publishSettings']) {
        assert.throws(() => factory({ ...options, [name]:undefined }), TypeError);
      }
    }
  } finally { f.dispose(); }
});

test('a failed simple preference restores only its own control and preserves another pending draft', async () => {
  const h = fixture(); await h.initialize();
  try {
    h.node('language').value = 'zh'; h.node('language').dispatchEvent(new Event('change'));
    h.node('closeAction').value = 'quit'; h.node('closeAction').dispatchEvent(new Event('change'));
    h.saves[1].resolve({ ok:false, error:'Synthetic refusal' }); await tick();
    assert.equal(h.node('closeAction').value, 'ask'); assert.equal(h.node('language').value, 'zh');
    assert.deepEqual(h.errors, ['Synthetic refusal']);
    const read = h.owner.refreshState(); h.reads.at(-1).resolve(snapshot()); await read;
    assert.equal(h.node('language').value, 'zh', 'a background snapshot preserves the pending preference input');
    h.saves[0].resolve({ ok:false }); await tick();
    assert.equal(h.node('language').value, 'auto');
  } finally { h.owner.dispose(); }
});

for (const producer of ['tower','language']) {
  test(`a ${producer} follow-up that discovers a legitimate new context presents it while retiring the old producer`, async () => {
    const f = await compose(), { h } = f;
    try {
      let saving;
      if (producer === 'tower') saving = f.start('tower');
      else { h.node('language').value = 'zh'; h.node('language').dispatchEvent(new Event('change')); }
      h.saves[0].resolve(producer === 'tower' ? resultFor('tower') : { ok:true, settings:{ ...snapshot().settings, language:'zh' } });
      await tick();
      if (producer === 'language') h.emit('status', { locale:'zh' });
      h.reads.at(-1).resolve(snapshot('replacement-school', { locale:'en',
        settings:{ ...snapshot().settings, username:'replacement-account', port:7000, browserNewTabUrl:'https://replacement.example.test/' } }));
      const outcome = await saving; await tick();
      assert.equal(h.owner.getSettings().username, 'replacement-account');
      assert.equal(h.node('acct').textContent, 'replacement-account');
      assert.equal(h.node('towerPort').value, 7000);
      assert.equal(h.node('browserNewTabUrl').value, 'https://replacement.example.test/');
      assert.equal(h.document.documentElement.lang, 'en');
      assert.equal(f.tower.isSaving(), false); assert.equal(h.node('towerSave').disabled, false);
      assert.equal(h.node('towerSaved').textContent, '', 'the retired producer cannot show its old save feedback');
      if (producer === 'tower') assert.equal(outcome.stale, true);
    } finally { f.dispose(); }
  });
}
