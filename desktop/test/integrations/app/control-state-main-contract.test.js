'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createControlStateSnapshot } = require('../../../lib/ipc/control-state-snapshot');
const { fixture: makeControl } = require('../../unit/renderer/fixtures/control-state');
const { fixture: makeResources } = require('../../unit/renderer/fixtures/resource-actions');
const { create: createResources } = require('../../../renderer/features/resource-actions/index.mjs');

function producer({ credential = true, identity = true, username = 'synthetic-account', fallback = false, reject = false } = {}) {
  const reads = [], failure = new Error('Synthetic observation failure');
  const getState = createControlStateSnapshot({
    getStatus: () => ({ connected:false, connecting:false, notice:'Synthetic recovery notice' }),
    loadSettings: () => { reads.push('settings'); if (fallback) throw new Error('Synthetic store failure'); return { username, port:6123 }; },
    hasCredential: () => { reads.push('credential'); return credential; },
    hasAccountIdentity: () => { reads.push('identity'); return identity; },
    getPacUrl: () => null, getLocale: () => 'en', platform:'darwin', getVersion: () => '2.2.1',
    getUpdate: () => ({ available:false }), getResources: () => [{ id:'current-directory' }], getResourceGroups: () => [],
    getFallbackResources: () => [{ id:'fallback-directory' }],
    getProfilePresentation: () => ({ schoolProfile:{ profileId:'hkustgz' } }), getAuthChallenge: () => null,
    prepareNetworkEnvironment: async () => { if (reject) throw failure; },
    getNetworkEnvironment: () => ({ state:'unavailable' }), getServiceDesk: () => null,
  });
  return { getState, reads, failure };
}

function composition() {
  const backing = makeResources(); backing.owner.dispose();
  const resources = createResources(backing.options); resources.start();
  const control = makeControl({ resources:{ capturePublication:resources.capturePublication,
    publishState:resources.publishState, updateContext:resources.updateContext } });
  return { control, resources, backing, dispose() { control.owner.dispose(); resources.dispose(); } };
}

async function publish(f, dto) {
  const pending = f.control.owner.refreshState(); f.control.reads.at(-1).resolve(dto); return await pending;
}

async function assertAccepted(options) {
  const main = producer(options), dto = await main.getState(), f = composition();
  try {
    const before = f.backing.boards.length, result = await publish(f, dto);
    assert.ok(result);
    assert.equal(result.loggedIn, options.fallback ? false : Boolean(options.credential && options.identity));
    assert.equal(f.control.node('ver').textContent, 'v2.2.1');
    assert.equal(f.control.node('acct').textContent, dto.settings?.username || '—');
    assert.equal(f.control.node('settingsNotice').textContent, 'Synthetic recovery notice');
    assert.equal(f.control.document.documentElement.lang, 'en');
    assert.deepEqual(f.resources.getResources(), dto.campusResources);
    assert.equal(f.backing.boards.length - before, 1);
    if (options.fallback) {
      assert.equal(dto.settings, null, 'Main owns the original DTO shape');
      assert.equal(dto.hasPassword, false);
      assert.deepEqual(f.control.owner.getSettings(), {});
      assert.deepEqual(result.settings, {});
      assert.deepEqual(main.reads, ['settings'], 'recovery never consults credential or identity stores');
    } else {
      assert.deepEqual(f.control.owner.getSettings(), dto.settings);
    }
  } finally { f.dispose(); }
}

for (const credential of [false,true]) for (const identity of [false,true]) {
  test(`actual Main snapshot with credential=${credential} and identity=${identity} reaches both Renderer owners`, async () => {
    await assertAccepted({ credential, identity });
  });
}

test('actual Main accepts a persistent account identity with an empty public username', async () => {
  await assertAccepted({ credential:true, identity:true, username:'' });
});

test('actual Main null settings recovery publishes the fallback directory, notice and normalized settings', async () => {
  await assertAccepted({ fallback:true });
});

test('a new Main recovery snapshot can retire an established account and replace all projections', async () => {
  const f = composition();
  try {
    await publish(f, await producer().getState());
    const ticket = f.control.owner.captureSettings({ port:6200 });
    const fallback = await producer({ fallback:true }).getState();
    const result = await publish(f, fallback);
    assert.ok(result); assert.equal(result.loggedIn, false);
    assert.equal(f.control.owner.isSettingsCurrent(ticket), false);
    assert.deepEqual(f.control.owner.getSettings(), {});
    assert.equal(f.control.node('acct').textContent, '—');
    assert.equal(f.control.node('settingsNotice').textContent, fallback.notice);
    assert.deepEqual(f.resources.getResources(), fallback.campusResources);
    assert.equal(fallback.settings, null);
  } finally { f.dispose(); }
});

for (const [name, value] of [['array',[]], ['string','invalid'], ['number',1], ['boolean',false], ['undefined',undefined]]) {
  test(`Main snapshot boundary rejects ${name} settings without publishing a partial view`, async () => {
    const f = composition();
    try {
      const dto = { ...await producer().getState(), settings:value }, before = f.backing.boards.length;
      assert.equal(await publish(f, dto), undefined);
      assert.equal(f.backing.boards.length, before); assert.deepEqual(f.resources.getResources(), []);
      assert.equal(f.control.node('ver').textContent, ''); assert.deepEqual(f.control.owner.getSettings(), {});
    } finally { f.dispose(); }
  });
}

for (const [name, mutate] of [
  ['missing settings', dto => { const { settings, ...rest } = dto; return rest; }],
  ['null settings while logged in', dto => ({ ...dto, settings:null, loggedIn:true })],
  ['null settings without the explicit logged-out flag', dto => ({ ...dto, settings:null, loggedIn:undefined })],
  ['array snapshot', () => []], ['null snapshot', () => null],
]) {
  test(`Main snapshot boundary rejects ${name}`, async () => {
    const f = composition();
    try {
      const before = f.backing.boards.length;
      assert.equal(await publish(f, mutate(await producer().getState())), undefined);
      assert.equal(f.backing.boards.length, before); assert.deepEqual(f.resources.getResources(), []);
      assert.equal(f.control.node('ver').textContent, ''); assert.deepEqual(f.control.owner.getSettings(), {});
    } finally { f.dispose(); }
  });
}

for (const transition of ['profile','account','login generation','dispose']) {
  test(`a delayed Main fallback cannot revive a read after ${transition} retirement`, async () => {
    const f = composition();
    try {
      const dto = await producer().getState(); await publish(f, dto);
      const pending = f.control.owner.refreshState();
      if (transition === 'profile') f.control.emit('status', { schoolProfile:{ profileId:'replacement-school' } });
      if (transition === 'account') f.control.emit('status', { settings:{ username:'replacement-account' } });
      if (transition === 'login generation') {
        f.control.emit('status', { loggedIn:false }); f.control.emit('status', { loggedIn:true });
      }
      if (transition === 'dispose') f.control.owner.dispose();
      const before = f.backing.boards.length, account = f.control.node('acct').textContent;
      f.control.reads.at(-1).resolve(await producer({ fallback:true }).getState());
      assert.equal(await pending, undefined); assert.equal(f.backing.boards.length, before);
      assert.equal(f.control.node('acct').textContent, account);
    } finally { f.dispose(); }
  });
}

test('Main observation failure rejects without fabricating a fallback DTO or Renderer publication', async () => {
  const main = producer({ reject:true }), f = composition();
  try {
    f.control.options.api.getState = main.getState;
    const before = f.backing.boards.length;
    await assert.rejects(f.control.owner.refreshState(), error => error === main.failure);
    assert.deepEqual(main.reads, []); assert.equal(f.backing.boards.length, before);
    assert.equal(f.control.node('ver').textContent, ''); assert.deepEqual(f.resources.getResources(), []);
  } finally { f.dispose(); }
});
