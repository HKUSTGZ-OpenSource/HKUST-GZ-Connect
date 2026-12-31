'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { getEventListeners } = require('node:events');
const { create } = require('../../../renderer/features/control-state/index.mjs');
const { fixture, snapshot } = require('./fixtures/control-state');
const tick = () => new Promise(resolve => setImmediate(resolve));

test('control state requires bounded ports and has no effects before start', async () => {
  const f = fixture({}, { start:false });
  assert.throws(() => create({ ...f.options, api:{} }), TypeError);
  assert.throws(() => create({ ...f.options, resources:{} }), TypeError);
  assert.equal(await f.owner.refreshState(), undefined); assert.equal(f.owner.captureSettings({ language:'en' }), null);
  f.owner.showView('login'); assert.deepEqual(f.calls, []); assert.equal(f.reads.length, 0);
  assert.equal(f.owner.start(), true); assert.equal(f.owner.start(), false); f.owner.dispose();
});

test('initial and later locale changes precede resource projection and preserve localized full presentation', async () => {
  const f = fixture();
  await f.initialize();
  assert.equal(f.document.documentElement.lang, 'en'); assert.equal(f.node('acct').textContent, 'syn***');
  assert.equal(f.node('ver').textContent, 'v2.2.0');
  assert.deepEqual(f.calls.find(([kind]) => kind === 'resources').slice(2), ['en','This week']);
  assert.equal(f.calls.filter(([kind]) => kind === 'locale').length, 1);
  const next = f.owner.refreshState(); f.reads.at(-1).resolve(snapshot('hkustgz', { locale:'zh' })); await next;
  assert.deepEqual(f.calls.filter(([kind]) => kind === 'resources').at(-1).slice(2), ['zh-CN','本周']);
  assert.equal(f.calls.filter(([kind]) => kind === 'locale').length, 2);
  f.owner.showView('dash'); assert.equal(f.node('login').hidden, true); assert.equal(f.node('dash').hidden, false);
  f.owner.dispose();
});

test('newer full reads retire older replies without republishing resources or settings', async () => {
  const f = fixture(); await f.initialize();
  const old = f.owner.refreshState(), first = f.reads.at(-1);
  const current = f.owner.refreshState(), second = f.reads.at(-1);
  second.resolve(snapshot('hkustgz', { notice:'newer' })); await current;
  const count = f.calls.length; first.resolve(snapshot('hkustgz', { notice:'older' }));
  assert.equal(await old, undefined); assert.equal(f.calls.length, count);
  assert.equal(f.node('settingsNotice').textContent, 'newer'); f.owner.dispose();
});

for (const [field, patch] of [
  ['profile', { schoolProfile:{ profileId:'new-school' } }],
  ['username', { settings:{ username:'new-account' } }],
  ['login', { loggedIn:false }],
]) {
  test(`a newer visible ${field} status retires a full read from the previous context`, async () => {
    const f = fixture(); await f.initialize(); const pending = f.owner.refreshState();
    f.emit('status', patch); const before = f.calls.length;
    f.reads.at(-1).resolve(snapshot()); assert.equal(await pending, undefined);
    assert.equal(f.calls.length, before); f.owner.dispose();
  });
  test(`an explicitly refreshed ${field} can establish a new visible context without a status push`, async () => {
    const f = fixture(); await f.initialize(); const pending = f.owner.refreshState();
    const expected = snapshot('hkustgz', patch); f.reads.at(-1).resolve(expected);
    const accepted = await pending; assert.ok(accepted);
    if (field === 'profile') assert.equal(accepted.schoolProfile.profileId, 'new-school');
    if (field === 'username') assert.equal(f.owner.getSettings().username, 'new-account');
    if (field === 'login') assert.equal(accepted.loggedIn, false);
    assert.equal(f.calls.filter(([kind]) => kind === 'retire-settings').length, 2); f.owner.dispose();
  });
}

for (const matches of [true,false]) {
  test(`initial unknown context accepts only a matching newer status: ${matches}`, async () => {
    const f = fixture(); const pending = f.owner.refreshState();
    f.emit('status', { schoolProfile:{ profileId:'hkustgz' }, loggedIn:true, connected:true });
    f.reads.at(-1).resolve(snapshot(matches ? 'hkustgz' : 'different-school'));
    const result = await pending;
    assert.equal(Boolean(result), matches);
    if (matches) assert.equal(result.connected, true, 'newer status presentation must survive the first full read');
    f.owner.dispose();
  });
}

test('status fields and locale received after a read starts remain authoritative', async () => {
  const f = fixture(); await f.initialize(); const pending = f.owner.refreshState();
  f.emit('status', { connected:true, notice:'current notice', locale:'zh' });
  f.reads.at(-1).resolve(snapshot()); const result = await pending;
  assert.equal(result.connected, true); assert.equal(result.notice, 'current notice');
  assert.equal(f.document.documentElement.lang, 'zh-CN');
  assert.deepEqual(f.calls.filter(([kind]) => kind === 'resources').at(-1).slice(2), ['zh-CN','本周']);
  f.owner.dispose();
});

test('returning to the same visible context cannot revive a read from an earlier context generation', async () => {
  const f = fixture(); await f.initialize(); const pending = f.owner.refreshState();
  f.emit('status', { loggedIn:false }); f.emit('status', { loggedIn:true });
  const before = f.calls.length; f.reads.at(-1).resolve(snapshot());
  assert.equal(await pending, undefined); assert.equal(f.calls.length, before); f.owner.dispose();
});

test('a legitimate new full context uses its own locale before resource projection', async () => {
  const f = fixture(); await f.initialize(); const pending = f.owner.refreshState();
  f.emit('status', { locale:'zh' });
  f.reads.at(-1).resolve(snapshot('replacement-school', { locale:'en' }));
  assert.ok(await pending); assert.equal(f.document.documentElement.lang, 'en');
  assert.deepEqual(f.calls.filter(([kind]) => kind === 'resources').at(-1).slice(2), ['en','This week']);
  f.owner.dispose();
});

test('a status context change applies its locale before the old directory is retired', async () => {
  const f = fixture(); await f.initialize();
  const contextLocales = [];
  f.options.resources.updateContext = () => contextLocales.push(f.document.documentElement.lang);
  f.emit('status', { schoolProfile:{ profileId:'replacement' }, locale:'zh' });
  assert.deepEqual(contextLocales, ['zh-CN']); f.owner.dispose();
});

for (const [field, alternate] of [
  ['first match', null],
  ['profile', { schoolProfile:{ profileId:'replacement-school' } }],
  ['username', { settings:{ username:'replacement-account' } }],
  ['login', { loggedIn:false }],
]) {
  test(`initial unknown-context read with actual resource owner respects ${field} generations`, async () => {
    const { fixture: makeResources } = require('./fixtures/resource-actions');
    const { create: createResources } = require('../../../renderer/features/resource-actions/index.mjs');
    const backing = makeResources(); backing.owner.dispose();
    const resources = createResources(backing.options); resources.start();
    const f = fixture({ resources:{ capturePublication:resources.capturePublication,
      publishState:resources.publishState, updateContext:resources.updateContext } });
    try {
      const pending = f.owner.refreshState();
      const context = { schoolProfile:{ profileId:'hkustgz' }, loggedIn:true, settings:{ username:'synthetic-account' } };
      f.emit('status', context);
      if (alternate) { f.emit('status', alternate); f.emit('status', context); }
      const before = backing.boards.length;
      f.reads.at(-1).resolve(snapshot('hkustgz', { settings:{ ...snapshot().settings, username:'synthetic-account', port:6123 },
        campusResources:[{ id:'first-read-directory' }] }));
      assert.equal(Boolean(await pending), !alternate);
      assert.equal(backing.boards.length - before, alternate ? 0 : 1);
      assert.deepEqual(resources.getResources().map(resource => resource.id), alternate ? [] : ['first-read-directory']);
      assert.equal(f.owner.getSettings().port, alternate ? undefined : 6123);
    } finally { f.owner.dispose(); resources.dispose(); }
  });
}

test('full and pushed update results use the real onUpdate port and late callbacks cannot publish after retirement', async () => {
  const f = fixture(), full = { available:true, version:'2.2.1' }, pushed = { available:false };
  await f.initialize(snapshot('hkustgz', { update:full }));
  f.emit('status', { update:pushed }); assert.deepEqual(f.updates, [full,pushed]);
  const pending = f.owner.refreshState(), captured = f.captured.status;
  f.owner.dispose(); captured({ update:{ available:true, version:'retired' } });
  f.reads.at(-1).resolve(snapshot('hkustgz', { update:full })); assert.equal(await pending, undefined);
  assert.deepEqual(f.updates, [full,pushed]);
});

test('the external read predicate remains authoritative before and after asynchronous replies', async () => {
  const f = fixture(); await f.initialize(); let allowed = true;
  const pending = f.owner.refreshState({ isCurrent:() => allowed }); allowed = false;
  const before = f.calls.length; f.reads.at(-1).resolve(snapshot());
  assert.equal(await pending, undefined); assert.equal(f.calls.length, before); f.owner.dispose();
});

test('preferences capture submitted values and an older completion cannot overwrite a later same-field intent', async () => {
  const f = fixture(); await f.initialize();
  f.node('closeAction').value = 'quit'; f.node('closeAction').dispatchEvent(new Event('change'));
  f.node('closeAction').value = 'minimize'; f.node('closeAction').dispatchEvent(new Event('change'));
  assert.deepEqual(f.saves.map(request => request.patch), [{ closeAction:'quit' }, { closeAction:'minimize' }]);
  f.saves[1].resolve({ ok:true, settings:{ closeAction:'minimize' } }); await tick();
  f.saves[0].resolve({ ok:true, settings:{ closeAction:'quit' } }); await tick();
  assert.equal(f.owner.getSettings().closeAction, 'minimize'); assert.equal(f.node('closeAction').value, 'minimize');
  f.owner.dispose();
});

test('a full read that started before a preference commit cannot undo the acknowledged field', async () => {
  const f = fixture(); await f.initialize(); const pending = f.owner.refreshState();
  f.node('closeAction').value = 'quit'; f.node('closeAction').dispatchEvent(new Event('change'));
  f.saves[0].resolve({ ok:true, settings:{ closeAction:'quit' } }); await tick();
  f.reads.at(-1).resolve(snapshot()); await pending;
  assert.equal(f.owner.getSettings().closeAction, 'quit'); assert.equal(f.node('closeAction').value, 'quit');
  f.owner.dispose();
});

test('language saves refresh the effective locale while a context retirement fences the old completion', async () => {
  const f = fixture(); await f.initialize();
  f.node('language').value = 'zh'; f.node('language').dispatchEvent(new Event('change'));
  f.saves[0].resolve({ ok:true, settings:{ language:'zh' } }); await tick();
  f.reads.at(-1).resolve(snapshot('hkustgz', { locale:'zh', settings:{ ...snapshot().settings, language:'zh' } })); await tick();
  assert.equal(f.document.documentElement.lang, 'zh-CN');
  f.node('language').value = 'en'; f.node('language').dispatchEvent(new Event('change'));
  const count = f.reads.length; f.emit('status', { loggedIn:false });
  f.saves[1].resolve({ ok:true, settings:{ language:'en' } }); await tick();
  assert.equal(f.reads.length, count); assert.notEqual(f.owner.getSettings().language, 'en'); f.owner.dispose();
});

test('settings tickets are instance and context bound, supersede overlaps, and project only declared fields', async () => {
  const f = fixture(); await f.initialize();
  assert.equal(f.owner.publishSettings({}, { ok:true, settings:{ port:9999 } }), false);
  const old = f.owner.captureSettings({ port:6100 }), latest = f.owner.captureSettings({ port:6200 }),
    unrelated = f.owner.captureSettings({ browserNewTabUrl:'https://new.example.test/' });
  assert.equal(f.owner.isSettingsCurrent(old), false); assert.equal(f.owner.isSettingsCurrent(latest), true);
  assert.equal(f.owner.publishSettings(unrelated, { ok:true, settings:{ port:1080, browserNewTabUrl:'https://new.example.test/' } }), true);
  assert.equal(f.owner.publishSettings(latest, { ok:true, settings:{ port:6200, browserNewTabUrl:'https://old.example.test/' } }), true);
  assert.equal(f.owner.getSettings().port, 6200); assert.equal(f.owner.getSettings().browserNewTabUrl, 'https://new.example.test/');
  f.emit('status', { loggedIn:false }); assert.equal(f.owner.isSettingsCurrent(latest), false);
  assert.equal(f.owner.publishSettings(latest, { ok:true, settings:{ port:6300 } }), false); f.owner.dispose();
});

test('subscriptions and DOM handlers retire exactly while foreign listeners and captured closures remain isolated', async () => {
  const f = fixture(); await f.initialize(); let foreign = 0;
  f.document.addEventListener('visibilitychange', () => foreign++);
  f.node('openLogLink').dispatchEvent(new Event('click', { cancelable:true })); assert.ok(f.calls.some(([kind]) => kind === 'log'));
  f.emit('telemetry', { speed:3 }); assert.ok(f.calls.some(([kind]) => kind === 'telemetry'));
  const before = f.calls.length, status = f.captured.status, telemetry = f.captured.telemetry;
  assert.equal(f.owner.dispose(), true); assert.equal(f.owner.dispose(), false); assert.equal(f.owner.start(), false);
  assert.equal(f.subscriptions.status.size, 0); assert.equal(f.subscriptions.telemetry.size, 0);
  assert.equal(getEventListeners(f.document, 'visibilitychange').length, 1);
  status({ connected:true }); telemetry({ speed:9 }); f.node('openLogLink').click();
  f.document.dispatchEvent(new Event('visibilitychange')); assert.equal(foreign, 1); assert.equal(f.calls.length, before);
  assert.deepEqual(f.owner.getSettings(), {});
});

test('cleanup continues when one unsubscribe fails and retained callbacks cannot revive the owner', async () => {
  const f = fixture({}, { start:false }), failure = new Error('Synthetic unsubscribe failure');
  const subscribe = f.options.api.onStatus;
  f.options.api.onStatus = callback => { const remove = subscribe(callback); return () => { remove(); throw failure; }; };
  f.owner.start();
  assert.throws(() => f.owner.dispose(), error => error instanceof AggregateError && error.errors[0] === failure);
  assert.equal(f.subscriptions.telemetry.size, 0); assert.equal(f.subscriptions.status.size, 0);
  assert.equal(getEventListeners(f.node('language'), 'change').length, 0);
  f.captured.status({ notice:'late' }); assert.deepEqual(f.calls, []); assert.equal(f.owner.start(), false);
});

test('a stale full directory is reconciled by the actual resource owner without undoing a favorite commit', async () => {
  const { fixture: makeResources } = require('./fixtures/resource-actions');
  const resource = makeResources(), f = fixture({ resources:{
    capturePublication:resource.owner.capturePublication, publishState:resource.owner.publishState,
    updateContext:resource.owner.updateContext,
  } });
  try {
    await f.initialize(); const pending = f.owner.refreshState();
    resource.click('one'); const committed = [{ id:'one', favorite:true }, { id:'two', favorite:false }];
    resource.pending[0].resolve({ ok:true, resources:committed }); await tick();
    f.reads.at(-1).resolve(snapshot()); await tick();
    assert.deepEqual(resource.owner.getResources(), committed);
    const fresh = resource.pending.find(request => request.kind === 'state'); assert.ok(fresh);
    fresh.resolve(snapshot('hkustgz', { campusResources:committed })); assert.ok(await pending);
    assert.deepEqual(resource.owner.getResources(), committed);
  } finally { f.owner.dispose(); resource.owner.dispose(); }
});

test('a legitimate full context change still publishes atomically after an unrelated old-context resource commit', async () => {
  const { fixture: makeResources } = require('./fixtures/resource-actions');
  const resource = makeResources(), f = fixture({ resources:{
    capturePublication:resource.owner.capturePublication, publishState:resource.owner.publishState,
    updateContext:resource.owner.updateContext,
  } });
  try {
    await f.initialize(); const pending = f.owner.refreshState(); resource.click('one');
    resource.pending[0].resolve({ ok:true, resources:[{ id:'one', favorite:true }] }); await tick();
    const before = resource.boards.length, replacement = [{ id:'new-context-resource' }];
    f.reads.at(-1).resolve(snapshot('hkustgz', { settings:{ ...snapshot().settings, username:'replacement-user' }, campusResources:replacement }));
    assert.ok(await pending); assert.equal(f.owner.getSettings().username, 'replacement-user');
    assert.deepEqual(resource.owner.getResources(), replacement);
    assert.equal(resource.boards.length, before + 1, 'full context adoption does not paint an intermediate empty board');
    assert.deepEqual(resource.boards.at(-1).resources, replacement);
  } finally { f.owner.dispose(); resource.owner.dispose(); }
});
