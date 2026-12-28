'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { fixture: resourceFixture, snapshot } = require('./fixtures/resource-actions');
const { fixture: dialogFixture } = require('./fixtures/resource-dialogs');
const { create: createWebsite } = require('../../../renderer/features/add-website-dialog/index.mjs');
const { create: createFavorite } = require('../../../renderer/features/official-favorites/index.mjs');
const { create: createCategory } = require('../../../renderer/features/category-dialog/index.mjs');
const tick = () => new Promise(resolve => setImmediate(resolve));

function compose(kind) {
  const resource = resourceFixture(), dialog = dialogFixture(kind);
  dialog.owner.dispose();
  const owner = ({ addWebsite:createWebsite, favorite:createFavorite, category:createCategory })[kind]({
    ...dialog.options,
    api: { ...dialog.options.api, getState: resource.options.api.getState },
    getContext: resource.owner.context, capturePublication: resource.owner.capturePublication,
    publishResult: resource.owner.publishResult, publishRead: resource.owner.publishRead,
    getResources: resource.owner.getResources, getGroups: resource.owner.getGroups,
  });
  owner.start();
  const open = () => {
    owner.open(kind === 'favorite' ? { id:'official', url:'https://synthetic.example.edu/', name:'Synthetic site' } : undefined);
    dialog.node(dialog.ids[3]).value = 'Synthetic draft';
    if (kind === 'addWebsite') dialog.node('addWebsiteUrl').value = 'https://synthetic.example.edu/';
  };
  return { resource, dialog, owner, open, dispose() { owner.dispose(); resource.owner.dispose(); } };
}

for (const kind of ['addWebsite','favorite','category']) {
  test(`${kind}: a stale whole-directory reply reconciles through the real shared owner before follow-up effects`, async () => {
    const f = compose(kind), context = f.resource.owner.context();
    try {
      f.resource.click('one'); f.open(); await f.dialog.submit();
      assert.equal(f.resource.pending.length, 1); assert.equal(f.dialog.pending.length, 1);
      const committed = [{ id:'one', favorite:true }, { id:'two', favorite:false }, { id:'new-site', favorite:true }];
      f.resource.pending[0].resolve({ ok:true, resources:committed }); await tick();
      const before = f.resource.owner.getResources();
      const groups = kind === 'category' ? [{ id:'new-group', name:'Synthetic draft' }] : [];
      f.dialog.pending[0].resolve({ ok:true, resource:{ id:'new-site', favorite:true },
        resources:[{ id:'one', favorite:false }, { id:'two', favorite:false }, { id:'new-site', favorite:true }], groups });
      await tick();
      assert.equal(f.resource.owner.context(), context);
      assert.equal(f.resource.owner.getResources(), before, 'an obsolete full response cannot roll back a different resource');
      assert.equal(f.resource.owner.getResources()[0].favorite, true);
      assert.equal(f.dialog.calls.some(([name]) => ['open','move','saved','focus'].includes(name)), false,
        'subsequent writes and focus wait for the admitted fresh model');
      const fresh = f.resource.pending.find(request => request.kind === 'state'); assert.ok(fresh);
      fresh.resolve(snapshot('hkustgz', { campusResources:committed, resourceGroups:groups })); await tick();
      assert.deepEqual(f.resource.owner.getResources(), committed);
      if (kind === 'addWebsite') assert.equal(f.dialog.calls.filter(([name]) => name === 'open').length, 1);
      if (kind === 'favorite') assert.equal(f.dialog.calls.filter(([name]) => name === 'move').length, 1);
      if (kind === 'category') {
        assert.deepEqual(f.resource.owner.getGroups(), groups);
        for (const callback of f.dialog.frames.values()) callback();
        assert.deepEqual(f.dialog.calls.filter(([name]) => name === 'focus'), [['focus','new-group']]);
      }
      assert.equal(f.dialog.node(f.dialog.ids[0]).open, false);
    } finally { f.dispose(); }
  });
}

test('a same-context reopened website draft permits fresh model reconciliation while retiring old UI and open effects', async () => {
  const f = compose('addWebsite');
  try {
    f.open(); await f.dialog.submit();
    f.dialog.node('addWebsiteDialog').close(); f.open();
    f.dialog.node('addWebsiteName').value = 'Replacement draft';
    f.dialog.pending[0].resolve({ ok:true, resource:{ id:'committed' }, resources:[{ id:'obsolete' }], groups:[] });
    await tick();
    const fresh = f.resource.pending.find(request => request.kind === 'state'); assert.ok(fresh);
    const committed = [{ id:'one', favorite:true }, { id:'committed', favorite:true }];
    fresh.resolve(snapshot('hkustgz', { campusResources:committed })); await tick();
    assert.deepEqual(f.resource.owner.getResources(), committed);
    assert.equal(f.dialog.node('addWebsiteDialog').open, true);
    assert.equal(f.dialog.node('addWebsiteName').value, 'Replacement draft');
    assert.equal(f.dialog.node('submitAddWebsite').disabled, false);
    assert.equal(f.dialog.calls.some(([name]) => name === 'open'), false);
    assert.deepEqual(f.dialog.toasts, []);
  } finally { f.dispose(); }
});

for (const [field, mismatch] of [
  ['profile', { schoolProfile:{ profileId:'different-school' } }],
  ['username', { settings:{ username:'different-account' } }],
  ['loggedIn', { loggedIn:false }],
]) {
  test(`reopened website reconciliation rejects a complete reply with a different ${field}`, async () => {
    const f = compose('addWebsite');
    try {
      const context = f.resource.owner.context(), originalResources = f.resource.owner.getResources(),
        originalGroups = f.resource.owner.getGroups();
      f.open(); await f.dialog.submit();
      f.dialog.node('addWebsiteDialog').close(); f.open();
      f.dialog.node('addWebsiteName').value = 'Replacement draft';
      f.dialog.pending[0].resolve({ ok:true, resource:{ id:'committed' }, resources:[{ id:'obsolete' }], groups:[] });
      await tick();
      const read = f.resource.pending.find(request => request.kind === 'state'); assert.ok(read);
      read.resolve(snapshot('hkustgz', { ...mismatch,
        campusResources:[{ id:'foreign-context-resource' }], resourceGroups:[{ id:'foreign-context-group' }] }));
      await tick();
      assert.equal(f.resource.owner.context(), context);
      assert.equal(f.resource.owner.getResources(), originalResources);
      assert.equal(f.resource.owner.getGroups(), originalGroups);
      assert.equal(f.dialog.node('addWebsiteDialog').open, true);
      assert.equal(f.dialog.node('addWebsiteName').value, 'Replacement draft');
      assert.equal(f.dialog.node('submitAddWebsite').disabled, false);
      assert.equal(f.dialog.calls.some(([name]) => name === 'open'), false);
      assert.deepEqual(f.dialog.toasts, []);
    } finally { f.dispose(); }
  });
}

for (const kind of ['addWebsite','favorite','category']) {
  test(`${kind}: rejected reconciliation does not admit a follow-up write, focus or success message`, async () => {
    const f = compose(kind);
    try {
      f.resource.click('one'); f.open(); await f.dialog.submit();
      const committed = [{ id:'one', favorite:true }, { id:'new-site', favorite:true }];
      f.resource.pending[0].resolve({ ok:true, resources:committed }); await tick();
      f.dialog.pending[0].resolve({ ok:true, resource:{ id:'new-site' }, resources:[{ id:'obsolete' }],
        groups:[{ id:'new-group', name:'Synthetic draft' }] }); await tick();
      const read = f.resource.pending.find(request => request.kind === 'state'); assert.ok(read);
      read.resolve(snapshot('different-school', { campusResources:[{ id:'foreign' }], resourceGroups:[{ id:'foreign-group' }] }));
      await tick();
      assert.deepEqual(f.resource.owner.getResources(), committed);
      for (const callback of f.dialog.frames.values()) callback();
      assert.deepEqual(f.dialog.calls.filter(([name]) => ['open','move','saved','focus'].includes(name)), []);
      assert.deepEqual(f.dialog.toasts, []);
      if (kind !== 'category') {
        assert.equal(f.dialog.node(f.dialog.ids[0]).open, true);
        assert.equal(f.dialog.node(f.dialog.ids[2]).disabled, false);
      }
    } finally { f.dispose(); }
  });
}
