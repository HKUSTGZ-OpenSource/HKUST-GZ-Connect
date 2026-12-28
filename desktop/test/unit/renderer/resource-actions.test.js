'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { create } = require('../../../renderer/features/resource-actions/index.mjs');
const tick = () => new Promise(resolve => setImmediate(resolve));
const { fixture, snapshot } = require('./fixtures/resource-actions');

test('resource owner removes exact listeners, guards captured handlers and remounts without duplicate admission', async () => {
  const h = fixture(), root = h.node('campusResources'), foreign = () => {};
  root.addEventListener('click', foreign); const old = [...root.listeners.get('click')][0];
  assert.equal(h.owner.start(), false); assert.equal(root.listeners.get('click').size, 2);
  assert.equal(h.owner.dispose(), true); assert.equal(h.owner.dispose(), false); assert.equal(h.owner.start(), false);
  assert.deepEqual([...root.listeners.get('click')], [foreign]);
  const replacement = create(h.options); replacement.start(); replacement.publishSnapshot(snapshot());
  const button = h.click('one'); assert.equal(h.calls.length, 1);
  old({ target: button }); h.owner.openCampus('https://old.example.edu/'); h.owner.focusFavorite({ groupId: 'old' });
  assert.equal(h.calls.length, 1); assert.equal(h.personal, 0);
  h.pending[0].resolve({ ok: true, resources: [] }); await tick(); replacement.dispose();
});

test('resource opening preserves ID-only, deep-link fallback and default workspace requests', async () => {
  const h = fixture(); const first = h.owner.openDeepLink('one', 'https://fallback.example.edu/');
  assert.deepEqual(h.calls, [['open', 'one']]); h.owner.openCampus('https://duplicate.example.edu/'); assert.equal(h.calls.length, 1);
  h.pending[0].resolve({ ok: true }); await first;
  const second = h.owner.openDeepLink('unknown', 'https://fallback.example.edu/');
  assert.deepEqual(h.calls.at(-1), ['browser', { url: 'https://fallback.example.edu/' }]); h.pending[1].resolve({ ok: true }); await second;
  h.node('openBrowser').emit('click'); assert.deepEqual(h.calls.at(-1), ['browser', { url: '' }]);
  h.pending[2].resolve({ ok: false }); await tick(); assert.deepEqual(h.toasts, [['en:quick.browserOpenFailed', 'error']]);
  h.locale('zh'); const rejected = h.owner.openCampus({ id: 'one' }); h.pending[3].reject(new Error('synthetic failure')); await rejected;
  assert.deepEqual(h.toasts.at(-1), ['zh:quick.browserOpenFailed', 'error']); h.owner.dispose();
});

test('an old open cannot publish into a new context, show feedback or unlock its replacement', async () => {
  const h = fixture(), first = h.owner.openCampus({ id: 'one' }), previous = h.owner.context();
  h.owner.publishSnapshot(snapshot('custom-b', { campusResources: [{ id: 'replacement' }] }));
  assert.notEqual(h.owner.context(), previous); const second = h.owner.openCampus({ id: 'replacement' });
  assert.equal(h.calls.length, 2); h.pending[0].resolve({ ok: false, error: 'retired', resources: [{ id: 'old' }] }); await first;
  assert.deepEqual(h.owner.getResources(), [{ id: 'replacement' }]); assert.deepEqual(h.toasts, []);
  h.owner.openCampus({ id: 'replacement' }); assert.equal(h.calls.length, 2);
  h.pending[1].resolve({ ok: true, resources: [{ id: 'current' }] }); await second;
  assert.deepEqual(h.owner.getResources(), [{ id: 'current' }]); h.owner.dispose();
});

test('a newer same-context publication cannot be rolled back by an older open response', async () => {
  const h = fixture(), work = h.owner.openCampus({ id: 'one' });
  h.owner.setResources([{ id: 'newer' }]); h.pending[0].resolve({ ok: true, resources: [{ id: 'old' }] }); await tick();
  assert.deepEqual(h.owner.getResources(), [{ id: 'newer' }]); assert.equal(h.calls.at(-1)[0], 'state');
  h.pending[1].resolve(snapshot('hkustgz', { campusResources: [{ id: 'authoritative' }] })); await work;
  assert.deepEqual(h.owner.getResources(), [{ id: 'authoritative' }]); h.owner.dispose();
});

test('an old open result cannot replace a changed school when no replacement action was started', async () => {
  const h = fixture(), work = h.owner.openCampus({ id: 'one' });
  h.owner.publishSnapshot(snapshot('custom-b', { campusResources: [{ id: 'new-school' }] }));
  h.pending[0].resolve({ ok: false, error: 'retired error', resources: [{ id: 'old-school' }] }); await work;
  assert.deepEqual(h.owner.getResources(), [{ id: 'new-school' }]); assert.deepEqual(h.toasts, []); h.owner.dispose();
});

test('favorite admission is per resource across both boards and retains distinct parallel operations', async () => {
  const h = fixture(), first = h.click('one'), duplicate = h.click('one', 'favorite', 'connectCardBoardHost'), other = h.click('two');
  assert.deepEqual(h.calls, [['favorite', 'one'], ['favorite', 'two']]);
  assert.equal(first.getAttribute('aria-disabled'), 'true'); assert.equal(other.getAttribute('aria-disabled'), 'true');
  assert.equal(duplicate.getAttribute('aria-disabled'), undefined);
  h.pending[0].resolve({ ok: false, error: 'current failure' }); h.pending[1].reject(new Error('synthetic failure')); await tick();
  assert.equal(first.getAttribute('aria-disabled'), undefined); assert.equal(other.getAttribute('aria-disabled'), undefined);
  assert.deepEqual(h.toasts, [['current failure', 'error'], ['en:resources.favoriteFailed', 'error']]); h.owner.dispose();
});

for (const changed of [{ schoolProfile: { profileId: 'custom-b' } }, { settings: { username: 'new***' } }, { loggedIn: false }]) {
  test(`visible context retirement fences favorites and clears old admission: ${Object.keys(changed)[0]}`, async () => {
    const h = fixture(), old = h.click('one'), token = h.owner.context(); h.resets.length = 0;
    h.owner.updateContext(changed); assert.notEqual(h.owner.context(), token);
    assert.deepEqual(h.owner.getResources(), []); assert.equal(old.getAttribute('aria-disabled'), undefined);
    assert.deepEqual(h.resets, ['website', 'category', 'favorite']);
    h.owner.publishSnapshot(snapshot('hkustgz', changed)); const current = h.click('one');
    h.pending[0].resolve({ ok: true, resources: [{ id: 'old' }] }); await tick();
    assert.equal(current.getAttribute('aria-disabled'), 'true'); assert.equal(h.owner.getResources()[0].id, 'one'); assert.deepEqual(h.toasts, []);
    h.pending[1].resolve({ ok: true, resources: [{ id: 'one', favorite: true }] }); await tick();
    assert.equal(current.getAttribute('aria-disabled'), undefined); assert.equal(h.owner.getResources()[0].favorite, true); h.owner.dispose();
  });
}

test('reversed favorite responses reconcile a fresh committed directory instead of rolling it back', async () => {
  const h = fixture(), first = h.click('one'), second = h.click('two');
  const latest = [{ id: 'one', favorite: true }, { id: 'two', favorite: true }];
  h.pending[1].resolve({ ok: true, resources: latest }); await tick();
  h.pending[0].resolve({ ok: true, resources: [{ id: 'one', favorite: true }, { id: 'two', favorite: false }] }); await tick();
  assert.deepEqual(h.owner.getResources(), latest); assert.equal(h.calls.at(-1)[0], 'state');
  h.pending[2].resolve(snapshot('hkustgz', { campusResources: latest })); await tick();
  assert.deepEqual(h.owner.getResources(), latest);
  assert.equal(first.getAttribute('aria-disabled'), undefined); assert.equal(second.getAttribute('aria-disabled'), undefined); h.owner.dispose();
});

for (const retirement of ['context', 'publication', 'dispose', 'mismatched-response']) {
  test(`a pending reconciliation cannot publish after ${retirement}`, async () => {
    const h = fixture(), work = h.owner.openCampus({ id: 'one' }); h.owner.setResources([{ id: 'newer' }]);
    h.pending[0].resolve({ ok: true, resources: [{ id: 'old' }] }); await tick(); assert.equal(h.calls.length, 2);
    if (retirement === 'context') h.owner.publishSnapshot(snapshot('custom-b', { campusResources: [{ id: 'replacement' }] }));
    if (retirement === 'publication') h.owner.setResources([{ id: 'replacement' }]);
    if (retirement === 'dispose') h.owner.dispose();
    const before = h.owner.getResources(), count = h.boards.length;
    h.pending[1].resolve(snapshot(retirement === 'mismatched-response' ? 'custom-b' : 'hkustgz', { campusResources: [{ id: 'obsolete-read' }] })); await work;
    assert.equal(h.owner.getResources(), before); assert.equal(h.boards.length, count); h.owner.dispose();
  });
}

test('favorite focus belongs to the saving context and never steals focus from a replacement modal', () => {
  const h = fixture(); h.owner.focusFavorite({ groupId: 'group-a' }); const old = [...h.frames.values()][0];
  assert.equal(h.personal, 1); h.owner.updateContext({ loggedIn: false }); assert.equal(h.frames.size, 0); old(); assert.deepEqual(h.focuses, []);
  h.owner.focusFavorite({ groupId: null }); const blocked = [...h.frames.values()][0]; h.modal(true); blocked(); assert.deepEqual(h.focuses, []);
  h.modal(false); h.owner.focusFavorite({ groupId: 'group-b' }); [...h.frames.values()].at(-1)();
  assert.deepEqual(h.focuses, [['user-collection', 'group-b']]);
  h.owner.focusFavorite({ groupId: null }); const retired = [...h.frames.values()].at(-1); h.owner.dispose(); retired(); assert.equal(h.focuses.length, 1);
});

test('catalog presentation retains only ready data, and unrelated status does not retire a visible context', () => {
  const h = fixture(), context = h.owner.context(), resources = h.owner.getResources(), baseline = h.owner.getServiceDesk();
  h.owner.updateContext({ connected: true, locale: 'zh', settings: { closeAction: 'quit' } });
  assert.equal(h.owner.context(), context); assert.equal(h.owner.getResources(), resources);
  h.owner.publishCatalog({ state: 'loading' }); assert.equal(h.owner.getServiceDesk(), baseline);
  const catalog = { state: 'ready', applicationGroups: [], applications: [{ id: 'official' }], serviceGroups: [], serviceItems: [] };
  h.owner.publishCatalog(catalog); assert.deepEqual(h.owner.getServiceDesk(), { schemaVersion: 1, ...Object.fromEntries(Object.entries(catalog).filter(([key]) => key !== 'state')) });
  h.owner.publishCatalog(null); assert.equal(h.owner.getServiceDesk(), baseline);
  assert.equal(h.boards.some(value => value.scope.includes('syn***')), false); h.owner.dispose();
});

test('context cleanup continues across a failing consumer and disposal still removes its listeners', () => {
  const h = fixture(), old = h.click('one'), called = [];
  h.options.retireContext.splice(0, 3, () => { called.push('first'); throw new Error('synthetic close failure'); }, () => called.push('second'));
  assert.throws(() => h.owner.updateContext({ loggedIn: false }), /context cleanup failed/u);
  assert.deepEqual(called, ['first', 'second']); assert.deepEqual(h.owner.getResources(), []); assert.equal(old.getAttribute('aria-disabled'), undefined);
  assert.equal(h.owner.dispose(), true);
  for (const node of h.nodes.values()) assert.equal([...node.listeners.values()].reduce((sum, values) => sum + values.size, 0), 0);
});

test('a context cleanup that retires the owner cannot repopulate its discarded model', () => {
  const h = fixture(); h.options.retireContext.push(() => h.owner.dispose());
  const before = h.boards.length;
  h.owner.publishSnapshot(snapshot('custom-b', { campusResources: [{ id: 'discarded' }] }));
  assert.deepEqual(h.owner.getResources(), []); assert.deepEqual(h.owner.getGroups(), []);
  assert.equal(h.boards.length, before);
});

test('complete state publication retires old actions without an intermediate empty board or new layout scope', async () => {
  const h = fixture(), button = h.click('one'), prior = h.boards.at(-1), count = h.boards.length, token = h.owner.context();
  const next = snapshot('hkustgz', { settings: { username: 'new***' } });
  h.owner.updateContext(next, { repaint: false });
  assert.notEqual(h.owner.context(), token); assert.equal(button.getAttribute('aria-disabled'), undefined);
  assert.equal(h.boards.length, count, 'a complete snapshot is published atomically');
  h.owner.publishSnapshot(next); assert.equal(h.boards.length, count + 1);
  assert.equal(h.boards.at(-1).scope, prior.scope, 'the existing board keeps stable keyed resource controls');
  h.pending[0].resolve({ ok: true, resources: [{ id: 'old' }] }); await tick();
  assert.equal(h.owner.getResources(), next.campusResources); h.owner.dispose();
});
