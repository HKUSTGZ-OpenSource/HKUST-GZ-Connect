'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { fixture } = require('./control-board-fixture.cjs');
const model = require('../../../../renderer/components/card-board/card-board-model.mjs');

test('control board starts once, owns both projections and releases subscription and markup', () => {
  const f = fixture();
  assert.equal(f.owner.start(), true); assert.equal(f.owner.start(), false);
  f.render();
  assert.deepEqual(f.controllers.map(record => record.options.boardId), ['browser-personal', 'connect']);
  assert.equal(f.subscriptions.size, 1);
  assert.equal(f.controllers[0].options.layout, f.controllers[1].options.layout);
  assert.equal(f.owner.dispose(), true); assert.equal(f.owner.dispose(), false);
  assert.equal(f.owner.start(), false);
  assert.equal(f.subscriptions.size, 0);
  assert.deepEqual(f.controllers.map(record => record.destroyed), [1, 1]);
  assert.equal(f.node('campusResources').children.length + f.node('connectCardBoardHost').children.length, 0);
});

test('captured layout pushes and controller actions are fenced after retirement', () => {
  const f = fixture(); f.owner.start(); f.render();
  const original = f.controllers.map(record => record.options);
  f.owner.dispose();
  f.captured.layout(model.defaultDocument());
  for (const options of original) {
    options.onAddSite(); options.onRenameCard({}); options.toast('late', 'error');
    options.onEditingChange(true); options.onDocument(model.defaultDocument(), 'other');
  }
  assert.deepEqual(f.actions, []);
  assert.deepEqual(f.controllers.map(record => record.documents.length), [0, 0]);
  assert.equal(f.owner.focusCard('user-collection', 'study'), false);
  assert.equal(f.owner.toggleEdit(), false);
  assert.equal(f.owner.render({}), false);
  assert.equal(f.node('campusResources').children.length, 0);
});

test('control board disposal continues when an independent subscription cleanup throws', () => {
  const f = fixture({ layout: { onChanged() { return () => { throw new Error('synthetic unsubscribe'); }; } } });
  f.owner.start(); f.render();
  assert.throws(() => f.owner.dispose(), AggregateError);
  assert.deepEqual(f.controllers.map(record => record.destroyed), [1, 1]);
  assert.equal(f.node('campusResources').children.length + f.node('connectCardBoardHost').children.length, 0);
  assert.equal(f.owner.dispose(), false);
});

test('disposal before start is terminal and acquires no subscriptions or projections', () => {
  const f = fixture();
  f.owner.dispose();
  assert.equal(f.owner.start(), false);
  assert.equal(f.owner.render({}), false);
  assert.equal(f.subscriptions.size, 0);
  assert.deepEqual(f.controllers, []);
});
