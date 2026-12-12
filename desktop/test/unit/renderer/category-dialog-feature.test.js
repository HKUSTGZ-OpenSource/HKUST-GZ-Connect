'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { create } = require('../../../renderer/features/category-dialog/index.mjs');

function fixture() {
  const fields = new Map();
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
  const owner = create({
    api: { createFavoriteGroup: save, renameFavoriteGroup: save },
    document: { getElementById: get }, translate: key => key,
    onChanged: value => updates.push(value), toast: message => notices.push(message),
  });
  assert.equal(owner.start(), true);
  assert.equal(owner.start(), false);
  const submit = name => {
    get('groupName').value = name;
    const event = new Event('submit', { cancelable: true });
    get('groupForm').dispatchEvent(event);
    assert.equal(event.defaultPrevented, true);
  };
  return { owner, get, submit, requests, updates, notices, dialog: get('groupDialog') };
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
