'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { fixture } = require('./browser-toolbar-fixture.cjs');

test('toolbar starts once and retires all subscriptions, DOM listeners, resize work and drafts', () => {
  const f = fixture(); f.emit();
  assert.equal(f.owner.start(), false);
  assert.deepEqual(Object.values(f.subscriptions).map(set => set.size), [1,1,1]);
  assert.equal(f.observations.length, 1);
  f.node('address').value = 'draft'; f.node('findInput').value = 'find draft';
  assert.equal(f.owner.dispose(), true); assert.equal(f.owner.dispose(), false);
  assert.equal(f.owner.start(), false);
  assert.deepEqual(Object.values(f.subscriptions).map(set => set.size), [0,0,0]);
  assert.equal(f.listenerCount(), 0); assert.equal(f.frames.size, 0);
  assert.equal(f.observations[0].disconnected, true);
  assert.equal(f.node('tabs').children.length + f.node('bookmarkItems').children.length, 0);
  assert.equal(f.node('address').value + f.node('findInput').value, '');
});

test('toolbar keeps the existing route, favorite, download, find and address command semantics', async () => {
  const f = fixture(); f.emit({ route: 'direct', routeSource: 'user-exact', favorite: true,
    loading: true, slow: true, findOpen: true, download: { status: 'completed', filename: 'Synthetic.pdf', percent: 100 } });
  assert.equal(f.node('routeSelector').value, 'direct');
  assert.equal(f.node('favoritePage').classList.contains('active'), true);
  assert.equal(f.node('findBar').hidden, false); assert.equal(f.node('loadingBanner').hidden, false);
  assert.match(f.node('downloadStatus').textContent, /Synthetic.pdf/u);
  f.node('address').value = 'https://address.example.edu/';
  await f.node('addressForm').dispatch('submit');
  await f.node('routeSelector').dispatch('change');
  await f.node('favoritePage').dispatch('click');
  f.node('findInput').value = 'term'; await f.node('findInput').dispatch('input');
  await f.node('findInput').dispatch('keydown', { key: 'Enter', shiftKey: true });
  assert.deepEqual(f.commands, [['navigate','https://address.example.edu/'], ['set-route','direct'], ['toggle-favorite',''], ['find','term'], ['find-prev','']]);
  f.publish('focus','address'); assert.equal(f.document.activeElement, f.node('address'));
  f.node('address').value = 'unsubmitted'; f.emit(); assert.equal(f.node('address').value, 'unsubmitted');
  f.publish('focus','find'); assert.equal(f.document.activeElement, f.node('findInput'));
  f.emit({ workspace: true }); assert.equal(f.node('routeSelector').hidden, true); assert.equal(f.node('favoritePage').disabled, true);
});

test('keyed tabs retain node identity and focused control through reorder, title, load and locale changes', () => {
  const f = fixture(); f.emit();
  const [first, second] = f.node('tabs').children; second.focus();
  f.emit({ tabs: [{ id:2, title:'Second renamed', loading:true }, { id:1, title:'First', loading:false }], activeTabId:2 });
  assert.equal(f.node('tabs').children[0], second); assert.equal(f.node('tabs').children[1], first);
  assert.equal(f.document.activeElement, second);
  assert.equal(second.getAttribute('aria-selected'), 'true');
  assert.equal(second.children[0].className, 'tab-loading');
  const close = second.children.find(node => node.className === 'tab-close');
  const english = close.title; f.publish('locale','zh');
  assert.notEqual(close.title, english);
  assert.equal(f.document.activeElement, second); assert.equal(f.node('tabs').children[0], second);
  assert.equal(f.document.documentElement.lang, 'zh-CN');
});

test('bookmark controls stay ID-only and replaced controls cannot issue stale commands', async () => {
  const f = fixture(); f.emit();
  const old = f.node('bookmarkItems').children[0], captured = old.captured.get('click');
  await old.dispatch('click');
  assert.deepEqual(f.commands, [['open-resource','course']]);
  f.emit({ bookmarks: [{ type:'bookmark', id:'https://invalid.example/', name:'Invalid' },
    { type:'folder', id:'group_abcdefghijkl', name:'Study', children:[{ id:'next', name:'Next' }] }] });
  captured(); await old.dispatch('click');
  assert.equal(f.commands.length, 1);
  assert.equal(f.node('bookmarkItems').children.length, 1);
  await f.node('bookmarkItems').children[0].children[0].dispatch('click');
  assert.deepEqual(f.commands.at(-1), ['open-bookmark-folder','group_abcdefghijkl']);
});

test('obsolete layout frames cannot change a newly rendered bookmark bar', () => {
  const f = fixture(); f.emit();
  const oldFrame = [...f.frames.values()][0];
  f.emit({ bookmarks: Array.from({ length:6 }, (_,i) => ({ type:'bookmark', id:'site-'+i, name:'Site '+i })) });
  f.node('bookmarkMoreWrap').hidden = true;
  oldFrame();
  assert.equal(f.node('bookmarkMoreWrap').hidden, true);
  f.flushFrames();
  assert.equal(f.node('bookmarkMoreWrap').hidden, false);
  assert.ok(f.node('bookmarkItems').children.some(node => node.hidden));
});

test('captured state, locale, focus, DOM and observer callbacks cannot revive a retired toolbar', () => {
  const f = fixture(); f.emit();
  const frame = [...f.frames.values()][0], observer = f.observations[0].callback;
  const click = f.node('newTab').captured.get('click');
  f.owner.dispose();
  f.captured.state(f.state); f.captured.locale('zh'); f.captured.focus('address'); click(); frame(); observer();
  assert.equal(f.node('tabs').children.length + f.node('bookmarkItems').children.length, 0);
  assert.equal(f.document.documentElement.lang, 'en');
  assert.equal(f.node('address').selected, undefined);
  assert.equal(f.frames.size, 0); assert.deepEqual(f.commands, []);
});

test('toolbar cleanup continues after one subscription cleanup fails', () => {
  let disposed = false;
  const f = fixture({ onLocale() { return () => { disposed = true; throw new Error('synthetic cleanup'); }; } });
  f.emit();
  assert.throws(() => f.owner.dispose(), AggregateError);
  assert.equal(disposed, true); assert.equal(f.subscriptions.state.size,0); assert.equal(f.subscriptions.focus.size,0);
  assert.equal(f.listenerCount(),0); assert.equal(f.frames.size,0); assert.equal(f.observations[0].disconnected,true);
  assert.equal(f.node('tabs').children.length + f.node('bookmarkItems').children.length,0);
});

test('feature host retires a partially started toolbar when subscription registration throws', () => {
  const f = fixture({ start:false });
  const { createRendererFeatures } = require('../../../renderer/features/feature-host/index.mjs');
  const host = createRendererFeatures({ target: f.window });
  assert.throws(() => host.mount('browser-toolbar', { ...f.options,
    onLocale() { throw new Error('synthetic registration failure'); } }), /synthetic registration failure/u);
  assert.equal(f.subscriptions.state.size,0); assert.equal(f.observations[0].disconnected,true);
  assert.equal(f.node('tabs').children.length + f.node('bookmarkItems').children.length,0);
  f.captured.state(f.state); assert.equal(f.node('tabs').children.length,0);
  host.dispose(); assert.equal(f.listenerCount(),0);
});
