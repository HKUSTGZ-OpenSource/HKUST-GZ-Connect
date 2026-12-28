'use strict';
const { harness } = require('../browser-home-fixture.cjs');
const { createControlBoard } = require('../../../../renderer/components/card-board/index.mjs');
const workspaceModel = require('../../../../renderer/components/workspace-model/index.mjs');

function fixture(overrides = {}) {
  const dom = harness(undefined, {}, { start: false });
  const subscriptions = new Set(), controllers = [], actions = [], captured = {};
  const controller = { create(options) {
    const record = { options, destroyed: 0, categories: [], documents: [], loads: 0, editing: false };
    controllers.push(record);
    options.container.replaceChildren(dom.document.createElement('section'));
    return {
      setData(data) { record.categories = data.categories; },
      setDocument(document) { record.documents.push(document); },
      load: async () => { record.loads++; },
      isEditing: () => record.editing,
      toggleEdit() { record.editing = !record.editing; },
      cancelEdit() { record.editing = false; },
      focusCard() { return true; },
      destroy() { record.destroyed++; },
    };
  } };
  const owner = createControlBoard({
    window: dom.window, document: dom.document, workspaceModel, controller,
    layout: { get: async () => null, commit: async () => null, reset: async () => null,
      onChanged(callback) { subscriptions.add(callback); captured.layout = callback; return () => subscriptions.delete(callback); } },
    onAddSite: () => actions.push('add'), onRenameCard: () => actions.push('rename'),
    toast: () => actions.push('toast'), ...overrides,
  });
  const render = () => owner.render({ resources: [
    { id: 'course', category: 'courses', name: 'Course', reviewed: true, favorite: true },
  ], groups: [{ id: 'study', name: 'Study', resourceIds: ['course'] }], translate: String, escapeHtml: String, scope: 'first' });
  return { ...dom, owner, subscriptions, controllers, actions, captured, render };
}
module.exports = { fixture };
