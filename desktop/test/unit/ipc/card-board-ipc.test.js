'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const test = require('node:test');
const {
  cardBoardCommitRequestFromIpc,
  cardBoardResetRequestFromIpc,
  registerCardBoardIpc,
} = require('../../../lib/ipc/card-board-ipc');

test('Card Board registrar preserves both trusted files and guards three exact channels before handlers', () => {
  const { createCardBoardRegistrar } = require('../../../lib/ipc/control-ipc-suite');
  assert.equal(typeof createCardBoardRegistrar, 'function');
  assert.equal(createCardBoardRegistrar, require('../../../lib/ipc/card-board-ipc').createCardBoardRegistrar);
  const files = [path.resolve('/fixture/control.html'), path.resolve('/fixture/workspace.html')];
  const handlers = new Map(), calls = [];
  const register = createCardBoardRegistrar({
    ipcMain: { handle: (channel, handler) => handlers.set(channel, handler) }, allowedFiles: files,
  });
  for (const channel of ['get-card-board-layout', 'commit-card-board-layout', 'reset-card-board-layout']) {
    register(channel, (event, ...args) => { calls.push([event, args]); return channel; });
    for (const file of files) {
      const event = { sender: {}, senderFrame: { url: pathToFileURL(file).href } };
      assert.equal(handlers.get(channel)(event, 'fixture'), channel);
      assert.deepEqual(calls.at(-1), [event, ['fixture']]);
    }
    for (const event of [{}, { sender: {} },
      { sender: {}, senderFrame: { url: 'https://example.invalid/' } },
      { sender: {}, senderFrame: { url: pathToFileURL(path.resolve('/fixture/other.html')).href } },
      { sender: { getURL: () => pathToFileURL(files[0]).href }, senderFrame: { url: 'https://example.invalid/' } }]) {
      const before = calls.length;
      assert.throws(() => handlers.get(channel)(event));
      assert.equal(calls.length, before, 'untrusted requests must not reach domain operations');
    }
  }
  const futureFile = path.resolve('/fixture/later.html');
  files.push(futureFile);
  assert.throws(() => handlers.get('get-card-board-layout')({
    sender: {}, senderFrame: { url: pathToFileURL(futureFile).href },
  }), 'caller mutation cannot expand the captured file authority');
  assert.throws(() => register('unrelated-channel', () => {}));
  assert.throws(() => register('get-card-board-layout', null));
  assert.equal(handlers.size, 3);
  assert.throws(() => createCardBoardRegistrar({ ipcMain: {}, allowedFiles: files }));
  assert.throws(() => createCardBoardRegistrar({ ipcMain: { handle() {} }, allowedFiles: [] }));
});

test('card board IPC retains only revision-bound ID operations', () => {
  assert.deepEqual(cardBoardCommitRequestFromIpc({
    baseRevision: 4,
    operations: [{
      type: 'resize-placement',
      placementId: 'placement_abcdefghijkl',
      size: 'medium',
    }],
  }), {
    baseRevision: 4,
    operations: [{
      type: 'resize-placement',
      placementId: 'placement_abcdefghijkl',
      size: 'medium',
    }],
  });
  assert.deepEqual(cardBoardResetRequestFromIpc({ baseRevision: 7 }), { baseRevision: 7 });
  assert.throws(() => cardBoardCommitRequestFromIpc({
    baseRevision: 1,
    operations: [{ type: 'resize-placement', placementId: 'x', size: 'large', url: 'https://example.edu' }],
  }));
  assert.throws(() => cardBoardResetRequestFromIpc({ baseRevision: 1, path: '/tmp/layout' }));
});

test('card board IPC registers one read and two bounded mutations', async () => {
  const handlers = new Map();
  const calls = [];
  registerCardBoardIpc({
    register: (name, handler) => handlers.set(name, handler),
    getLayout: () => ({ document: { revision: 2 }, changed: false }),
    commitLayout: (request) => { calls.push(['commit', request]); return { ok: true }; },
    resetLayout: (request) => { calls.push(['reset', request]); return { ok: true }; },
  });
  assert.deepEqual([...handlers.keys()], [
    'get-card-board-layout', 'commit-card-board-layout', 'reset-card-board-layout',
  ]);
  assert.deepEqual(await handlers.get('get-card-board-layout')({}), {
    document: { revision: 2 }, changed: false,
  });
  await handlers.get('commit-card-board-layout')({}, {
    baseRevision: 2,
    operations: [{
      type: 'hide-placement', placementId: 'placement_abcdefghijkl',
    }],
  });
  await handlers.get('reset-card-board-layout')({}, { baseRevision: 3 });
  assert.equal(calls.length, 2);
  assert.throws(() => handlers.get('get-card-board-layout')({}, 'unexpected'));
});
