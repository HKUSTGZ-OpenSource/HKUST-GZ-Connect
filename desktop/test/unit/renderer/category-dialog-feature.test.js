'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { create } = require('../../../renderer/features/category-dialog/index.mjs');

function fixture() {
  const fields = new Map(), context = Object.freeze({});
  const get = id => {
    if (!fields.has(id)) fields.set(id, Object.assign(new EventTarget(), {
      open: false, value: '', textContent: '', focus() {}, select() {},
      showModal() { this.open = true; },
      close() { this.open = false; },
    }));
    return fields.get(id);
  };
  const requests = [], updates = [], notices = [];
  function save(...args) {
    const result = Promise.withResolvers();
    requests.push({ ...result, args });
    return result.promise;
  }
  let posted;
  const focused = [], cancelled = [];
  const owner = create({
    api: { createFavoriteGroup: save, renameFavoriteGroup: save },
    document: { getElementById: get, querySelector: () => null }, translate: key => key,
    getGroups: () => [], getContext: () => context, capturePublication: () => null,
    publishResult: result => { updates.push(result.groups); return true; }, onCreated: id => focused.push(id),
    schedule: fn => { posted = fn; return 1; }, cancelFrame: id => cancelled.push(id),
    toast: message => notices.push(message),
  });
  assert.equal(owner.start(), true);
  assert.equal(owner.start(), false);
  const submit = name => {
    get('groupName').value = name;
    const event = new Event('submit', { cancelable: true });
    get('groupForm').dispatchEvent(event);
    assert.equal(event.defaultPrevented, true);
  };
  return { owner, get, submit, runFocus: () => posted(), focused, cancelled, requests, updates, notices, dialog: get('groupDialog') };
}

for (const oldResult of ['resolve', 'reject']) {
  test('reopening before a delayed close event isolates old ' + oldResult, async () => {
    const f = fixture();
    f.owner.open();
    f.submit('First');
    f.dialog.close();
    f.owner.open({ id: 'second', name: 'Second' });
    f.dialog.dispatchEvent(new Event('close'));
    f.submit(' Renamed ');
    f.submit('Duplicate');
    assert.equal(f.requests.length, 2);
    assert.deepEqual(f.requests[1].args, ['second', 'Renamed']);
    f.requests[0][oldResult]({ ok: true, groups: ['old'] });
    await Promise.resolve();
    assert.equal(f.get('saveGroup').disabled, true);
    assert.equal(f.dialog.open, true);
    assert.equal(f.get('groupError').textContent, '');
    assert.deepEqual(f.updates, []);
    f.requests[1].resolve({ ok: true, groups: ['new'] });
    await Promise.resolve();
    assert.deepEqual(f.updates, [['new']]);
    assert.deepEqual(f.notices, ['resources.changesSaved']);
    assert.equal(f.dialog.open, false);
  });
}

test('disposal removes listeners and suppresses stale completions without another write', async () => {
  const f = fixture();
  f.owner.open();
  f.submit('Study');
  assert.equal(f.owner.dispose(), true);
  assert.equal(f.owner.dispose(), false);
  assert.equal(f.owner.start(), false);
  assert.equal(f.owner.open(), false);
  f.requests[0].resolve({ ok: true, groups: ['stale'] });
  await Promise.resolve();
  f.get('groupForm').dispatchEvent(new Event('submit'));
  assert.equal(f.requests.length, 1);
  assert.deepEqual(f.updates, []);
  assert.deepEqual(f.notices, []);
  assert.equal(f.dialog.open, false);
});

test('local validation, explicit cancellation and sanitized errors remain available', async () => {
  const f = fixture();
  f.owner.open();
  f.submit('  ');
  assert.equal(f.get('groupError').textContent, 'group.invalid');
  assert.equal(f.requests.length, 0);
  f.submit('Study');
  f.requests[0].reject(new Error('internal diagnostics'));
  await Promise.resolve();
  assert.equal(f.get('groupError').textContent, 'group.failed');
  assert.equal(f.get('saveGroup').disabled, false);
  f.get('cancelGroup').dispatchEvent(new Event('click'));
  assert.equal(f.dialog.open, false);
});

test('Escape cannot discard an in-progress save and its returned group list', async () => {
  const f = fixture();
  f.owner.open();
  f.submit('Research');
  assert.equal(f.dialog.dispatchEvent(new Event('cancel', { cancelable: true })), false);
  f.get('cancelGroup').dispatchEvent(new Event('click'));
  assert.equal(f.dialog.open, true);
  f.requests[0].resolve({ ok: false });
  await Promise.resolve();
  assert.equal(f.dialog.dispatchEvent(new Event('cancel', { cancelable: true })), true);
});

test('deferred focus is revoked by a new draft or a page disposal', async () => {
  for (const action of ['open', 'dispose']) {
    const f = fixture();
    f.owner.open();
    f.submit('Study');
    f.requests[0].resolve({ ok: true, groups: [{ id: 'new', name: 'Study' }] });
    await Promise.resolve();
    assert.deepEqual(f.focused, []);
    f.owner[action]();
    assert.deepEqual(f.cancelled, [1]);
    f.runFocus();
    assert.deepEqual(f.focused, []);
  }
});

test('only the newly saved category receives focus from a combined snapshot', async () => {
  const f = fixture();
  f.owner.open();
  f.submit('Study');
  f.requests[0].resolve({ ok: true, groups: [{ id: 'older', name: 'Work' }, { id: 'new', name: 'Study' }] });
  await Promise.resolve();
  f.runFocus();
  assert.deepEqual(f.focused, ['new']);
  f.owner.dispose();
  assert.deepEqual(f.cancelled, []);
});
