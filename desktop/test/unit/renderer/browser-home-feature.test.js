'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { harness } = require('./browser-home-fixture.cjs');

test('browser home owns subscriptions, listeners, resize work, draft and board retirement', async () => {
  const f = harness(); f.repaint('en');
  assert.equal(f.feature.start(), false);
  assert.equal(f.subscriptions.state.size, 1); assert.equal(f.subscriptions.focus.size, 1);
  assert.equal(f.subscriptions.layout.size, 1); assert.equal(f.boards.length, 2);
  f.feature.openGroupDialog(); f.node('groupName').value = 'Synthetic draft';
  await f.window.dispatch('resize');
  assert.equal(f.frames.size, 1); assert.ok(f.listenerCount() > 0);
  assert.equal(f.feature.dispose(), true); assert.equal(f.feature.dispose(), false);
  assert.equal(f.feature.start(), false); assert.equal(f.listenerCount(), 0);
  for (const set of Object.values(f.subscriptions)) assert.equal(set.size, 0);
  assert.equal(f.frames.size, 0); assert.ok(f.observations.every(o => o.disconnected));
  assert.ok(f.boards.every(b => b.destroyed));
  assert.equal(f.node('groupName').value, ''); assert.equal(f.node('groupDialog').open, false);
});

test('captured state, focus, DOM, layout and frame callbacks cannot revive a retired home', async () => {
  const f = harness(); const state = f.repaint('en');
  const click = f.node('quickCreateGroup').captured.get('click');
  await f.window.dispatch('resize'); const frame = [...f.frames.values()][0];
  f.feature.dispose(); const calls = f.commands.length;
  f.captured.state({ ...state, schoolName: 'Must stay retired' });
  f.captured.focus({ target: 'search' }); f.captured.layout({ boards: [] });
  frame(); click({});
  assert.equal(f.commands.length, calls); assert.equal(f.node('groupDialog').open, false);
  assert.equal(f.node('serviceViewGrid').children.length, 0);
  assert.equal(f.subscriptions.layout.size, 0); assert.equal(f.listenerCount(), 0);
});

test('favorite failure after page retirement leaves feedback and request admission retired', async () => {
  const deferred = Promise.withResolvers(); let calls = 0;
  const f = harness(() => { calls += 1; return deferred.promise; }); f.repaint('en');
  const pending = f.mutate('toggle-favorite', { resourceId: 'synthetic-course' });
  const feedback = f.node('workspaceMutationFeedback');
  assert.equal(f.mutate('toggle-favorite', { resourceId: 'synthetic-course' }), pending);
  f.feature.dispose(); const text = feedback.textContent;
  deferred.resolve({ ok: false, error: 'Late response' });
  assert.equal((await pending).code, 'WORKSPACE_MUTATION_RETIRED');
  assert.equal(feedback.textContent, text); assert.equal(feedback.isConnected, false);
  assert.equal((await f.mutate('toggle-favorite', { resourceId: 'other' })).code, 'WORKSPACE_MUTATION_RETIRED');
  assert.equal(calls, 1);
});

test('early search focus waits for the initial state and uses the current page owner', () => {
  const f = harness();
  assert.doesNotThrow(() => f.captured.focus({ target: 'search', query: 'Synthetic category' }));
  assert.equal(f.boards.length, 0);
  f.repaint('en'); assert.equal(f.boards.length, 2);
  assert.equal(f.document.documentElement.lang, 'en');
});

test('queued group-close and old request completion do not close or unlock a reopened draft', async () => {
  for (const locale of ['zh', 'en']) {
    const calls = [], deferred = Promise.withResolvers();
    const f = harness((name, payload) => { calls.push([name, payload]); return deferred.promise; }); f.repaint(locale);
    f.feature.openGroupDialog({ id: 'group_abcdefghijkl', name: 'Old' });
    f.node('groupName').value = 'Renamed';
    const submitted = f.node('groupDialog form').dispatch('submit');
    assert.equal(f.node('saveGroup').disabled, true);
    assert.deepEqual(calls, [['rename-group', { groupId: 'group_abcdefghijkl', name: 'Renamed' }]]);
    f.node('groupDialog').close();
    f.feature.openGroupDialog(); f.node('groupName').value = 'Replacement';
    await f.node('groupDialog').dispatch('close');
    f.node('saveGroup').disabled = true;
    deferred.resolve({ ok: true }); await submitted;
    assert.equal(f.node('groupDialog').open, true); assert.equal(f.node('groupName').value, 'Replacement');
    assert.equal(f.node('saveGroup').disabled, true);
    f.feature.dispose();
  }
});

test('redrawn favorite rows retire captured handlers and late pending effects', async () => {
  const deferred = Promise.withResolvers(); let calls = 0;
  const f = harness(() => { calls += 1; return deferred.promise; }); f.repaint('en');
  f.captured.focus({ target: 'search', query: 'Synthetic Course' });
  const grid = f.node('searchGrid'); const oldRow = grid.children[0];
  const oldStar = oldRow.querySelector('.resource-star');
  const handler = oldStar.captured.get('click');
  await oldStar.dispatch('click'); assert.equal(calls, 1);
  const pending = f.mutate('toggle-favorite', { resourceId: 'synthetic-course' });
  f.repaint('en'); const nextStar = grid.children[0].querySelector('.resource-star');
  assert.notEqual(nextStar, oldStar); assert.equal(oldStar.listenerCount(), 0);
  assert.equal(nextStar.getAttribute('aria-disabled'), 'true');
  handler({}); assert.equal(calls, 1);
  oldStar.isConnected = true;
  deferred.resolve({ ok: true }); await pending;
  assert.equal(oldStar.getAttribute('aria-disabled'), 'true');
  assert.equal(nextStar.hasAttribute('aria-disabled'), false);
  f.feature.dispose();
});

test('queued native close delivery preserves a newer rename identity in both locales', async () => {
  for (const locale of ['zh', 'en']) {
    const calls = [];
    const f = harness(async (name, payload) => { calls.push([name, payload]); return { ok: true }; });
    f.repaint(locale); f.feature.openGroupDialog(); f.node('groupDialog').close();
    f.feature.openGroupDialog({ id: 'group_abcdefghijkl', name: 'Queued rename' });
    await f.node('groupDialog').dispatch('close');
    await f.node('groupDialog form').dispatch('submit');
    assert.deepEqual(calls, [['rename-group', { groupId: 'group_abcdefghijkl', name: 'Queued rename' }]]);
    assert.equal(f.node('groupDialog').open, false); f.feature.dispose();
  }
});

test('out-of-order mutation feedback preserves the most recent completed intent', async () => {
  const replies = [];
  const f = harness(() => { const d = Promise.withResolvers(); replies.push(d); return d.promise; });
  f.repaint('en'); const first = f.mutate('rename-resource', { resourceId: 'one', name: 'One' });
  const second = f.mutate('rename-resource', { resourceId: 'two', name: 'Two' });
  replies[1].resolve({ ok: true }); await second;
  replies[0].resolve({ ok: false, error: 'Older failure' }); await first;
  assert.equal(f.node('workspaceMutationFeedback').hidden, true); f.feature.dispose();
});

test('one failing unsubscribe cannot prevent the remaining owned cleanup', () => {
  const f = harness(undefined, { onFocus: () => () => { throw new Error('Synthetic cleanup failure'); } });
  f.repaint('en'); f.feature.openGroupDialog();
  assert.throws(() => f.feature.dispose(), AggregateError);
  assert.equal(f.subscriptions.state.size, 0); assert.equal(f.subscriptions.layout.size, 0);
  assert.ok(f.boards.every(b => b.destroyed)); assert.ok(f.observations.every(o => o.disconnected));
  assert.equal(f.listenerCount(), 0); assert.equal(f.node('groupDialog').open, false);
  assert.equal(f.feature.dispose(), false);
});
