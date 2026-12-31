'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { getEventListeners } = require('node:events');
const { create } = require('../../../renderer/features/add-website-dialog/index.mjs');

const tick = () => new Promise(resolve => setImmediate(resolve));
function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
class Element extends EventTarget {
  value = ''; textContent = ''; open = false; hidden = false; disabled = false;
  classList = { add() {}, remove() {} };
  replaceChildren(...children) { this.value = children.find(node => node.selected)?.value || ''; }
  showModal() { this.open = true; }
  close() { this.open = false; this.dispatchEvent(new Event('close')); }
}
function fixture(overrides = {}, timing = { setTimeout, clearTimeout }) {
  const nodes = new Map(), context = Object.freeze({});
  const f = { resources: [], groups: [], calls: [], toasts: [], active: null };
  const node = id => {
    if (!nodes.has(id)) {
      const element = new Element();
      element.focus = () => { if (!element.disabled) f.active = id; };
      nodes.set(id, element);
    }
    return nodes.get(id);
  };
  node('addWebsiteForm').reset = () => {
    for (const id of ['addWebsiteUrl', 'addWebsiteName', 'addWebsiteGroup', 'addWebsiteRoute']) node(id).value = '';
  };
  const doc = new EventTarget();
  Object.assign(doc, { getElementById: node, createElement: () => new Element() });
  const api = {
    previewRoutingTarget: async url => ({ ok: true, target: { host: new URL(url).hostname }, resolution: { route: 'campus' } }),
    createFavoriteResource: async payload => {
      f.calls.push(['create', payload]);
      const resource = { ...payload, id: 'saved', favorite: true };
      return { ok: true, resource, resources: [resource], groups: [] };
    },
    openResource: async id => { f.calls.push(['open', id]); return { ok: true }; },
    getState: async () => { f.calls.push(['state']); return { campusResources: f.resources, resourceGroups: f.groups }; },
    ...overrides,
  };
  f.options = { api, document: doc, translate: key => key,
    setTimeoutFn: timing.setTimeout, clearTimeoutFn: timing.clearTimeout,
    getResources: () => f.resources, getGroups: () => f.groups,
    getContext: () => context, capturePublication: () => null,
    publishRead: state => { f.resources = state.campusResources; f.groups = state.resourceGroups; return true; },
    publishResult: result => {
      if (Array.isArray(result.resources)) f.resources = result.resources;
      if (Array.isArray(result.groups)) f.groups = result.groups;
      return true;
    },
    toast: (...args) => { f.toasts.push(args); },
  };
  f.owner = create(f.options); f.document = doc; f.api = api;
  f.owner.start(); f.node = node;
  f.open = (name = 'Current draft') => {
    f.owner.open(); node('addWebsiteUrl').value = 'https://synthetic.example.edu/'; node('addWebsiteName').value = name;
  };
  f.submit = async () => { node('addWebsiteForm').dispatchEvent(new Event('submit', { cancelable: true })); await tick(); };
  f.reopen = () => { node('addWebsiteDialog').close(); f.open('New draft'); };
  return f;
}
const saved = { ok: true, resource: { id: 'old' }, resources: [{ id: 'old' }], groups: [] };

test('retired successful creation reconciles current model without closing or opening the replacement draft', async () => {
  const pending = deferred(), fresh = [{ id: 'old' }, { id: 'newer' }], groups = [{ id: 'current-group' }];
  const f = fixture({ createFavoriteResource: () => pending.promise,
    getState: async () => ({ campusResources: fresh, resourceGroups: groups }) });
  f.open(); await f.submit(); f.reopen(); pending.resolve(saved); await tick();
  assert.equal(f.node('addWebsiteDialog').open, true);
  assert.equal(f.node('addWebsiteName').value, 'New draft'); assert.equal(f.active, 'addWebsiteUrl');
  assert.deepEqual(f.calls, []); assert.deepEqual(f.toasts, []);
  assert.equal(f.resources, fresh); assert.equal(f.groups, groups);
});

test('old rejection or failure cannot write errors or unlock a newer pending submission', async () => {
  for (const rejects of [false, true]) {
    const old = deferred(), current = deferred(); let count = 0;
    const f = fixture({ createFavoriteResource: () => ++count === 1 ? old.promise : current.promise });
    f.open(); await f.submit(); f.reopen(); await f.submit();
    if (rejects) old.reject(new Error('Old rejection')); else old.resolve({ ok: false, error: 'Old failure' });
    await tick();
    assert.equal(f.node('submitAddWebsite').disabled, true);
    assert.equal(f.node('addWebsiteError').textContent, ''); assert.deepEqual(f.calls, []);
    current.resolve({ ok: false, error: 'Current failure' }); await tick();
    assert.equal(f.node('addWebsiteError').textContent, 'Current failure');
    assert.equal(f.node('submitAddWebsite').disabled, false);
  }
});

test('preview owns single submission and retired preview cannot validate or focus a new draft', async () => {
  const pending = deferred(); let previews = 0;
  const f = fixture({ previewRoutingTarget: () => { previews++; return pending.promise; } });
  f.open(); await f.submit(); await f.submit(); assert.equal(previews, 1);
  f.reopen(); pending.resolve({ ok: false }); await tick();
  assert.equal(f.node('addWebsiteError').textContent, ''); assert.equal(f.active, 'addWebsiteUrl');
  assert.equal(f.node('addWebsiteName').value, 'New draft'); assert.deepEqual(f.calls, []);
});

test('queued native close event cannot reset a reopened dialog', () => {
  const f = fixture(); f.open(); f.reopen();
  f.node('addWebsiteDialog').dispatchEvent(new Event('close'));
  assert.equal(f.node('addWebsiteName').value, 'New draft');
});

test('normal save still publishes, closes, opens once and presents current open failure', async () => {
  const f = fixture({ openResource: async id => { f.calls.push(['open', id]); return { ok: false, error: 'Current open failure', resources: [{ id: 'opened' }] }; } });
  f.open(); await f.submit();
  assert.deepEqual(f.calls.map(([name]) => name), ['create', 'open']);
  assert.equal(f.node('addWebsiteDialog').open, false); assert.deepEqual(f.resources, [{ id: 'opened' }]);
  assert.deepEqual(f.toasts, [['addWebsite.saved'], ['Current open failure', 'error']]);
});

test('current validation and save rejection leave the draft retryable', async () => {
  let count = 0;
  const f = fixture({ createFavoriteResource: async () => {
    if (++count === 1) throw new Error('Current rejection');
    return saved;
  } });
  f.open(); await f.submit();
  assert.equal(f.node('addWebsiteDialog').open, true); assert.equal(f.node('addWebsiteError').textContent, 'Current rejection');
  assert.equal(f.node('submitAddWebsite').disabled, false);
  await f.submit(); assert.equal(count, 2); assert.equal(f.node('addWebsiteDialog').open, false);
  const invalid = fixture({ previewRoutingTarget: async () => ({ ok: false }) });
  invalid.open(); await invalid.submit(); assert.equal(invalid.node('addWebsiteError').textContent, 'addWebsite.invalidUrl');
  assert.equal(invalid.node('submitAddWebsite').disabled, false); assert.deepEqual(invalid.calls, []);
});

test('old open result cannot publish its snapshot, errors or unlock a new save', async () => {
  const opening = deferred(), newer = deferred(); let count = 0;
  const f = fixture({ createFavoriteResource: async () => ++count === 1 ? saved : newer.promise,
    openResource: () => opening.promise });
  f.open(); await f.submit(); f.open('New draft'); await f.submit();
  opening.resolve({ ok: false, error: 'Old open failure', resources: [{ id: 'obsolete' }] }); await tick();
  assert.equal(f.node('addWebsiteDialog').open, true); assert.equal(f.node('submitAddWebsite').disabled, true);
  assert.equal(f.node('addWebsiteName').value, 'New draft'); assert.equal(f.toasts.length, 1);
  assert.deepEqual(f.resources, saved.resources);
  newer.resolve({ ok: false }); await tick();
});

test('model reconciliation cannot overwrite a newer publication from this owner or another setter', async () => {
  for (const external of [false, true]) {
    const old = deferred(), snapshot = deferred(); let count = 0;
    const newest = [{ id: 'old' }, { id: 'newest' }];
    const f = fixture({ createFavoriteResource: () => ++count === 1 ? old.promise : Promise.resolve({ ...saved, resources: newest }),
      getState: () => snapshot.promise });
    f.open(); await f.submit(); f.reopen(); old.resolve(saved); await tick();
    if (external) f.resources = newest; else await f.submit();
    snapshot.resolve({ campusResources: [{ id: 'obsolete' }], resourceGroups: [] }); await tick();
    assert.equal(f.resources, newest);
  }
});

test('failed reconciliation cannot revive retired UI effects', async () => {
  const old = deferred();
  const f = fixture({ createFavoriteResource: () => old.promise, getState: async () => { throw new Error('Read failed'); } });
  f.open(); await f.submit(); f.reopen(); old.resolve(saved); await tick();
  assert.equal(f.node('addWebsiteName').value, 'New draft'); assert.equal(f.node('addWebsiteError').textContent, '');
});

test('editing the URL retires old validation and in-flight preview before the debounce', async () => {
  const old = deferred();
  const f = fixture({ previewRoutingTarget: () => old.promise });
  f.open('');
  const url = f.node('addWebsiteUrl');
  const preview = f.owner.preview();
  f.node('addWebsiteError').textContent = 'Invalid URL';
  f.node('addWebsiteConflict').hidden = false;
  url.value = 'https://replacement.example.edu/';
  url.dispatchEvent(new Event('input'));
  old.resolve({ ok: true, target: { host: 'previous.example.edu' } });
  await preview;
  const observed = [f.node('addWebsiteError').textContent, f.node('addWebsiteName').value,
    f.node('addWebsiteConflict').hidden, f.node('addWebsitePreview').hidden];
  f.owner.reset();
  assert.deepEqual(observed, ['', '', true, true]);
});

test('changing hosts updates only the automatically generated website name', async () => {
  const f = fixture();
  f.open('');
  const url = f.node('addWebsiteUrl'), name = f.node('addWebsiteName');
  await f.owner.preview();
  assert.equal(name.value, 'synthetic.example.edu');
  url.value = 'https://second.example.edu/';
  url.dispatchEvent(new Event('input'));
  await f.owner.preview();
  assert.equal(name.value, 'second.example.edu');
  name.value = 'My shortcut';
  name.dispatchEvent(new Event('input'));
  url.value = 'https://third.example.edu/';
  url.dispatchEvent(new Event('input'));
  await f.owner.preview();
  assert.equal(name.value, 'My shortcut');
  f.owner.reset();
});

test('owner disposal removes exact listeners, purges drafts and fences queued debounce callbacks', async () => {
  const timers=new Map(); let nextTimer=0, previews=0;
  const f=fixture({previewRoutingTarget:async()=>{previews++;return {ok:false};}}, {
    setTimeout:fn=>{const id=++nextTimer;timers.set(id,fn);return id;}, clearTimeout:id=>timers.delete(id),
  });
  const external=()=>{}; f.document.addEventListener('app-locale-changed',external);
  assert.equal(f.owner.start(),false); f.open('Private draft');
  f.node('addWebsiteUrl').dispatchEvent(new Event('input'));
  const queued=[...timers.values()][0];
  assert.equal(getEventListeners(f.node('addWebsite'),'click').length,1);
  assert.equal(f.owner.dispose(),true); assert.equal(f.owner.dispose(),false); assert.equal(f.owner.start(),false);
  assert.equal(getEventListeners(f.node('addWebsite'),'click').length,0);
  assert.deepEqual(getEventListeners(f.document,'app-locale-changed'),[external]);
  assert.equal(f.node('addWebsiteDialog').open,false);
  assert.equal(f.node('addWebsiteUrl').value,''); assert.equal(f.node('addWebsiteName').value,'');
  assert.equal(timers.size,0); queued(); await tick();
  f.owner.open(); await f.owner.preview();
  assert.equal(f.node('addWebsiteDialog').open,false); assert.equal(previews,0);
});

test('retired preview completion cannot populate a new owner dialog', async () => {
  const pending=deferred(), f=fixture({previewRoutingTarget:()=>pending.promise});
  f.open(''); const preview=f.owner.preview(); f.owner.dispose();
  const next=create(f.options); next.start(); next.open(); f.node('addWebsiteName').value='New owner';
  pending.resolve({ok:true,target:{host:'old.example.edu'}}); await preview;
  assert.equal(f.node('addWebsiteName').value,'New owner');
  assert.equal(f.node('addWebsitePreview').hidden,true); assert.deepEqual(f.toasts,[]);
});

test('retired committed creation starts no reconciliation or Browser open in a replacement owner', async () => {
  const pending=deferred(), f=fixture({createFavoriteResource:()=>pending.promise});
  f.open(); await f.submit(); f.owner.dispose();
  const next=create(f.options); next.start(); next.open();
  f.node('addWebsiteName').value='Replacement'; f.resources=[{id:'current'}];
  pending.resolve(saved); await tick();
  assert.equal(f.node('addWebsiteDialog').open,true); assert.equal(f.node('addWebsiteName').value,'Replacement');
  assert.deepEqual(f.resources,[{id:'current'}]); assert.deepEqual(f.calls,[]); assert.deepEqual(f.toasts,[]);
});

test('retired Browser-open completion cannot reconcile or overwrite replacement resources', async () => {
  const pending=deferred(), f=fixture({openResource:()=>pending.promise});
  f.open(); await f.submit(); f.owner.dispose();
  const next=create(f.options); next.start(); next.open(); f.resources=[{id:'replacement'}];
  const before=f.calls.length, toasts=f.toasts.length;
  pending.resolve({ok:true,resources:[{id:'obsolete'}]}); await tick();
  assert.deepEqual(f.resources,[{id:'replacement'}]); assert.equal(f.calls.length,before);
  assert.equal(f.toasts.length,toasts); assert.equal(f.node('addWebsiteDialog').open,true);
});

test('a reconciliation started by a closed draft cannot publish after its feature retires', async () => {
  const creating=deferred(), snapshot=deferred();
  const f=fixture({createFavoriteResource:()=>creating.promise,getState:()=>snapshot.promise});
  f.open(); await f.submit(); f.reopen(); creating.resolve(saved); await tick();
  f.owner.dispose(); f.resources=[{id:'current'}]; f.groups=[{id:'current-group'}];
  snapshot.resolve({campusResources:[{id:'obsolete'}],resourceGroups:[]}); await tick();
  assert.deepEqual(f.resources,[{id:'current'}]); assert.deepEqual(f.groups,[{id:'current-group'}]);
});

test('native close failure during disposal cannot retain draft fields or listeners', () => {
  const f=fixture(); f.open('Private draft');
  f.node('addWebsiteDialog').close=()=>{throw new Error('synthetic close failure');};
  assert.throws(()=>f.owner.dispose(),/cleanup failed/u);
  assert.equal(f.node('addWebsiteName').value,''); assert.equal(f.node('addWebsiteUrl').value,'');
  assert.equal(getEventListeners(f.node('addWebsite'),'click').length,0);
  assert.equal(getEventListeners(f.document,'app-locale-changed').length,0);
});

test('retirement from a model publication cannot publish groups, toast or open a Browser afterwards', async () => {
  const f=fixture(); f.owner.dispose(); let owner;
  owner=create({...f.options,publishResult:result=>{f.resources=result.resources;owner.dispose();}});
  owner.start(); owner.open(); f.node('addWebsiteUrl').value='https://synthetic.example.edu/';
  f.node('addWebsiteName').value='Draft'; await f.submit();
  assert.deepEqual(f.calls.map(([kind])=>kind),['create']);
  assert.deepEqual(f.toasts,[]); assert.deepEqual(f.groups,[]);
  assert.equal(f.node('addWebsiteDialog').open,false);
});
