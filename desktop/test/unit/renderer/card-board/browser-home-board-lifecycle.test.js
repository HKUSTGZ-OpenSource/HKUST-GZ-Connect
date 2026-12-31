'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { harness } = require('../browser-home-fixture.cjs');
const { createBrowserHomeBoard } = require('../../../../renderer/components/card-board/index.mjs');

test('browser home adapter releases both projections and the real layout subscription', () => {
  const f = harness(); f.repaint('en');
  const callbacks = f.boards.map(record => record.options);
  assert.equal(f.subscriptions.layout.size, 1);
  f.feature.dispose();
  assert.equal(f.subscriptions.layout.size, 0);
  for (const callback of callbacks) {
    callback.onDocument({ schemaVersion: 1, revision: 7, placements: [], decks: [] }, 'other');
    callback.onEditingChange(true);
  }
  assert.ok(f.boards.every(record => record.destroyed && !record.document));
  assert.equal(f.node('openManage').getAttribute('aria-pressed'), 'false');
  assert.equal(f.listenerCount(), 0);
});

test('browser home disposal fences a captured resource action before sending another command', () => {
  const f = harness(); f.repaint('en');
  const captured = f.node('workspacePersonalBoardHost').captured.get('click');
  const before = f.commands.length;
  f.feature.dispose();
  captured({ target: { closest(selector) { return selector === '[data-card-resource-id]'
    ? { dataset: { cardResourceId: 'synthetic-course' } } : { dataset: { resourceAction: 'open' } }; } } });
  assert.equal(f.commands.length, before);
});

test('browser home adapter suppresses a pending reload result after both projections retire', async () => {
  const f = harness(undefined, {}, { start: false }), pending = Promise.withResolvers();
  const records = [];
  const board = createBrowserHomeBoard({ window: f.window, document: f.document,
    workspaceModel: f.options.workspaceModel, getState: () => null, getText: () => ({}),
    categoryLabel: String, mutate: async () => null, command: () => true, layout: f.options.layout,
    controller: { create(options) {
      const record = { boardId: options.boardId, destroyed: 0 }; records.push(record);
      return { setDocument() {}, setData() {}, isEditing: () => false,
        load: () => pending.promise, destroy() { record.destroyed++; } };
    } },
  });
  const reload = board.reload();
  assert.equal(f.subscriptions.layout.size, 1);
  board.dispose();
  pending.resolve({ schemaVersion: 1, revision: 7, placements: [], decks: [] });
  assert.equal(await reload, null);
  assert.equal(await board.reload(), null);
  assert.equal(f.subscriptions.layout.size, 0);
  assert.deepEqual(records.map(record => record.destroyed), [1, 1]);
  assert.equal(board.active(), null);
  assert.equal(f.node('workspaceCatalogBoardHost').children.length + f.node('workspacePersonalBoardHost').children.length, 0);
});
