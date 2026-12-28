'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { createControlBoard } = require('../../../renderer/components/card-board/index.mjs');
const categoryStacks = createControlBoard({ window: {}, document: {}, workspaceModel: require('../../../renderer/components/workspace-model/index.mjs') });

test('personal categories project favorites into groups with an ungrouped bucket first', () => {
  const resources = [
    { id: 'portal', name: 'Portal', reviewed: true, category: 'gateway', favorite: true },
    { id: 'sis', name: 'SIS', reviewed: true, category: 'courses', favorite: true },
    { id: 'apr', name: 'APR', reviewed: true, category: 'research', favorite: false },
    { id: 'custom', name: 'Custom', reviewed: false, category: 'custom', favorite: true },
  ];
  const personal = categoryStacks.personalCategoryProjection(resources, [{
    id: 'study', name: 'Study', resourceIds: ['sis'],
  }], (key) => key);
  assert.deepEqual(personal.map(({ id }) => id), ['ungrouped-favorites', 'study']);
  assert.deepEqual(personal.map(({ kind }) => kind), ['system-widget', 'user-collection']);
  assert.deepEqual(personal[0].items.map(({ id }) => id), ['portal', 'custom']);
});

test('a custom Profile with no reviewed catalogue retains personal categories', () => {
  const resources = [
    { id: 'custom', name: 'Custom', reviewed: false, favorite: true },
  ];
  const personal = categoryStacks.personalCategoryProjection(resources, [{
    id: 'study', name: 'Study', resourceIds: ['custom'],
  }], (key) => key);
  assert.deepEqual(personal.map(({ id, kind }) => ({ id, kind })), [{
    id: 'study', kind: 'user-collection',
  }]);
});

test('the official projection still feeds the pinned Connection copy', () => {
  const resources = [
    { id: 'portal', name: 'Portal', reviewed: true, category: 'gateway', favorite: false },
    { id: 'sis', name: 'SIS', reviewed: true, category: 'courses', favorite: false },
  ];
  const official = categoryStacks.officialCategoryProjection(resources, String);
  assert.deepEqual(official.map(({ id }) => id), ['gateway', 'courses']);
  assert.deepEqual(official.map(({ kind }) => kind), ['official-category', 'official-category']);
});

test('pinned categories classify each reviewed site once, independent of category count', () => {
  const model = require('../../../renderer/components/workspace-model/index.mjs');
  let reads = 0;
  const resources = model.TASK_CATEGORIES.flatMap(({ id }) => ['a', 'b'].map(suffix => Object.freeze({
    id: id + suffix, reviewed: true, builtin: false, get category() { reads += 1; return id; },
  })));
  const unreviewed = { id: 'unreviewed', reviewed: false, builtin: true,
    get category() { throw new Error('unreviewed site reached the pinned catalog'); } };
  const categories = categoryStacks.officialCategoryProjection([...resources, unreviewed], String);
  assert.deepEqual(categories.map(({ id }) => id), model.TASK_CATEGORIES.map(({ id }) => id));
  assert.deepEqual(categories.flatMap(({ items }) => items.map(({ id }) => id)), resources.map(({ id }) => id));
  assert.equal(categories[3].name, 'resources.categoryStudentFinance');
  assert.equal(reads, resources.length);
});

test('the main window owns the personal deck board plus the pinned connect copy only', () => {
  const source = require('node:fs').readFileSync(
    require('node:path').join(__dirname, '..', '..', '..', 'renderer', 'components', 'card-board', 'control-board.mjs'), 'utf8',
  );
  assert.match(source, /boardId: 'browser-personal'/u);
  assert.match(source, /boardId: 'connect'/u);
  assert.doesNotMatch(source, /boardId: 'browser-catalog'/u,
    'the Official Service Desk replaced the catalog board in the control window');
  assert.doesNotMatch(source, /balancedPartitions|getLayoutCapacity|dealUnits/u);
});
