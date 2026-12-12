'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { BrowserTabLifecycle } = require('../../../../lib/browser/tabs/tab-manager');

function fixture(overrides = {}) {
  const calls = [];
  const created = [];
  const context = { height: 108, workspace: null, failFor: null, construct: null };
  const makeWindow = () => ({
    destroyed: false,
    isDestroyed() { return this.destroyed; },
    getContentSize: () => [900, 700],
    contentView: {
      children: [],
      addChildView(view) {
        if (context.failFor === view) throw new Error('synthetic attach failure');
        if (!this.children.includes(view)) this.children.push(view);
      },
      removeChildView(view) { this.children = this.children.filter(item => item !== view); },
    },
  });
  context.window = makeWindow();
  class View {
    constructor(options) {
      this.options = options;
      this.visible = false;
      this.webContents = new EventEmitter();
      this.webContents.destroyed = false;
      this.webContents.closeCount = 0;
      this.webContents.isDestroyed = () => this.webContents.destroyed;
      this.webContents.close = () => { this.webContents.closeCount++; this.webContents.destroyed = true; };
      created.push(this);
      context.construct?.(this);
    }
    setVisible(value) { this.visible = value; }
    setBounds(value) { this.bounds = value; }
    setBackgroundColor() {}
  }
  const effects = Object.fromEntries([
    'linkPopup', 'closeTabState', 'releasePopup', 'attachPageEvents', 'navigate',
    'scheduleToolbarUpdate', 'updateToolbar', 'beforeDeactivate', 'layout',
    'cancelScheduledUpdates', 'cancelCertificatePrompts', 'clearSlowTimer',
    'clearCredentialCandidate', 'openNewTab', 'reportCreateFailure',
  ].map(name => [name, (...args) => { calls.push([name, ...args]);
    if (overrides[name]) return overrides[name](...args);
    return name === 'navigate' ? true : undefined;
  }]));
  const owner = new BrowserTabLifecycle({
    WebContentsView: View, campusPreload: '/synthetic/preload.js',
    getWindow: () => context.window, getToolbarHeight: () => context.height,
    getWorkspace: () => context.workspace, effects,
    createNewTabKeyboardHandler: () => (...args) => calls.push(['keyboard', ...args]),
  });
  const session = {};
  const page = (options = {}) => owner.createPage({
    url: 'https://campus.example.test/', routeSession: session,
    resolution: { route: 'campus', source: 'fixture', matchedRule: null },
    route: 'campus', options, targetWindow: context.window,
  });
  return { owner, context, effects, calls, created, page, session, makeWindow, View };
}

test('page creation retains session identity, hardened preferences and one attached active view', () => {
  const f = fixture();
  const first = f.page({ displayName: '  Example  ' });
  const second = f.page();
  const preferences = second.view.options.webPreferences;
  assert.equal(preferences.session, f.session);
  assert.deepEqual({ nodeIntegration: preferences.nodeIntegration, contextIsolation: preferences.contextIsolation,
    sandbox: preferences.sandbox, webSecurity: preferences.webSecurity, devTools: preferences.devTools,
    backgroundThrottling: preferences.backgroundThrottling }, {
    nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true, devTools: false,
    backgroundThrottling: true,
  });
  assert.equal(first.loadingLabel, 'Example');
  assert.deepEqual(f.context.window.contentView.children, [second.view]);
  assert.equal(first.view.visible, false);
  assert.equal(first.view.webContents.isDestroyed(), false);
  f.owner.activate(first.id);
  assert.deepEqual(f.context.window.contentView.children, [first.view]);
  assert.equal(f.owner.view, first.view);
});

test('failed native attachment restores the previous active view and closes the abandoned tab', () => {
  const f = fixture();
  const previous = f.page();
  f.context.construct = view => { f.context.failFor = view; };
  assert.equal(f.page(), null);
  assert.equal(f.owner.active(), previous);
  assert.equal(f.owner.view, previous.view);
  assert.deepEqual(f.context.window.contentView.children, [previous.view]);
  assert.equal(f.created[1].webContents.closeCount, 1);
  assert.equal(f.owner.size, 1);
  assert.equal(f.owner.nextTabId, 3, 'failed creation cannot recycle a stale toolbar id');
  assert.equal(f.calls.filter(([name]) => name === 'reportCreateFailure').length, 1);
});

test('a replaced window cannot receive a view created for the previous window', () => {
  const f = fixture();
  f.context.construct = () => { f.context.window = f.makeWindow(); };
  assert.equal(f.page(), null);
  assert.equal(f.owner.size, 0);
  assert.deepEqual(f.context.window.contentView.children, []);
  assert.equal(f.created[0].webContents.closeCount, 1);
  assert.equal(f.calls.some(([name]) => name === 'navigate'), false);
  assert.equal(f.calls.some(([name]) => name === 'reportCreateFailure'), false);
});

test('closing background tabs is idempotent and preserves the selected renderer', () => {
  const f = fixture();
  const first = f.page();
  const second = f.page();
  const before = f.calls.length;
  assert.equal(f.owner.close(first.id), true);
  assert.equal(f.owner.close(first.id), false);
  assert.equal(first.view.webContents.closeCount, 1);
  assert.equal(f.owner.active(), second);
  assert.deepEqual(f.context.window.contentView.children, [second.view]);
  assert.deepEqual(f.calls.slice(before).map(([name]) => name), [
    'cancelScheduledUpdates', 'cancelCertificatePrompts', 'clearSlowTimer', 'closeTabState',
    'scheduleToolbarUpdate',
  ]);
});

test('closing the final tab requests one replacement and releases the attached view', () => {
  const f = fixture();
  const tab = f.page();
  f.owner.close(tab.id);
  f.owner.close(tab.id);
  assert.equal(f.owner.activeTabId, null);
  assert.equal(f.owner.view, null);
  assert.equal(f.owner.attachedView, null);
  assert.equal(f.calls.filter(([name]) => name === 'openNewTab').length, 1);
});

test('window view teardown and transient cleanup are repeatable without closing a renderer twice', () => {
  const f = fixture();
  f.page(); f.page();
  f.owner.closeViews(); f.owner.closeViews();
  assert.deepEqual(f.created.map(view => view.webContents.closeCount), [1, 1]);
  f.owner.clearTransientState(); f.owner.clearTransientState();
  f.owner.clear();
  f.owner.closeViews();
  assert.equal(f.owner.size, 0);
});

test('window view cleanup continues across failing timers, candidates and native pages', () => {
  const overrides = {}, f = fixture(overrides);
  const first = f.page(), second = f.page();
  const failure = new Error('synthetic timer cleanup failure');
  overrides.clearSlowTimer = tab => { if (tab === first) throw failure; };
  overrides.clearCredentialCandidate = tab => { if (tab === second) throw failure; };
  assert.throws(() => f.owner.closeViews(), /cleanup is unconfirmed/);
  assert.deepEqual(f.created.map(view => view.webContents.closeCount), [1, 1]);
  assert.equal(f.calls.filter(([name]) => name === 'clearCredentialCandidate').length, 2);
  assert.equal(f.owner.size, 2, 'an attempted close is not permission to discard ownership');
  overrides.clearSlowTimer = () => {};
  overrides.clearCredentialCandidate = () => {};
  f.owner.closeViews();
  assert.deepEqual(f.created.map(view => view.webContents.closeCount), [1, 1]);
  f.owner.clear();
});

test('transient cleanup attempts each candidate even after another cleanup throws', () => {
  const overrides = {}, f = fixture(overrides); f.page(); f.page();
  let candidates = 0;
  overrides.clearSlowTimer = () => { throw new Error('synthetic timer cleanup failure'); };
  overrides.clearCredentialCandidate = () => { candidates++; };
  assert.throws(() => f.owner.clearTransientState(), /cleanup is unconfirmed/);
  assert.equal(candidates, 2);
  assert.equal(f.owner.size, 2);
});

test('retry after native view destruction uses captured contents rather than a dead view getter', () => {
  const f = fixture(), tab = f.page(), contents = tab.view.webContents;
  contents.destroyed = true;
  contents.isDestroyed = () => true;
  Object.defineProperty(tab.view, 'webContents', { get: () => undefined });
  assert.doesNotThrow(() => f.owner.closeViews());
  assert.equal(contents.closeCount, 0, 'an already-confirmed native destroy cannot be closed twice');
  assert.equal(f.owner.size, 1);
});

test('active views receive current find-bar height and clamped bounds before becoming visible', () => {
  const f = fixture();
  const tab = f.page();
  f.context.height = 142;
  f.context.window.getContentSize = () => [-1, 40];
  assert.equal(f.owner.activate(tab.id), true);
  assert.deepEqual(tab.view.bounds, { x: 0, y: 142, width: 1, height: 1 });
});

function workspaceFixture() {
  const f = fixture();
  let resolve;
  let reject;
  const loading = new Promise((done, failed) => { resolve = done; reject = failed; });
  f.context.workspace = {
    createView: (View, session) => new View({ webPreferences: { session } }),
    load: () => loading,
    sendState: contents => f.calls.push(['workspaceState', contents]),
    focus: (contents, target, query) => f.calls.push(['workspaceFocus', contents, target, query]),
  };
  const tab = f.owner.createWorkspace(f.session);
  return { ...f, tab, resolve, reject };
}

test('workspace creation preserves session identity and delivers deferred focus after loading', async () => {
  const f = workspaceFixture();
  assert.equal(f.tab.view.options.webPreferences.session, f.session);
  assert.equal(f.tab.route, 'direct');
  assert.equal(f.tab.loading, true);
  f.tab.pendingWorkspaceFocus = { target: 'search', query: 'synthetic' };
  f.resolve();
  await new Promise(setImmediate);
  assert.equal(f.tab.loading, false);
  assert.equal(f.tab.pendingWorkspaceFocus, null);
  assert.equal(f.calls.filter(([name]) => name === 'workspaceState').length, 1);
  assert.deepEqual(f.calls.find(([name]) => name === 'workspaceFocus').slice(2), ['search', 'synthetic']);
});

test('closed Workspace tabs cannot publish a late load result or deferred focus', async () => {
  const f = workspaceFixture();
  f.tab.pendingWorkspaceFocus = { target: 'search', query: 'synthetic' };
  f.owner.close(f.tab.id);
  f.calls.length = 0;
  f.resolve();
  await new Promise(setImmediate);
  assert.deepEqual(f.calls, []);
});

test('retired Workspace load failures cannot report into the current Browser', async () => {
  const f = workspaceFixture();
  f.owner.close(f.tab.id);
  f.calls.length = 0;
  f.reject(new Error('synthetic delayed failure'));
  await new Promise(setImmediate);
  assert.deepEqual(f.calls, []);
});

test('a replacement window fences old Workspace completion even if the tab remains recorded', async () => {
  const f = workspaceFixture();
  f.context.window = f.makeWindow();
  f.calls.length = 0;
  f.resolve();
  await new Promise(setImmediate);
  assert.deepEqual(f.calls, []);
});

test('a retired but not yet destroyed Workspace renderer cannot reload after a crash event', async () => {
  const f = workspaceFixture();
  let reloads = 0;
  f.context.workspace.load = async () => { reloads++; };
  f.tab.view.webContents.close = () => {};
  f.owner.close(f.tab.id);
  f.tab.view.webContents.emit('render-process-gone');
  f.resolve();
  await new Promise(setImmediate);
  assert.equal(reloads, 0);
});

test('Workspace construction cannot attach old-session views to a replacement window', () => {
  const f = fixture();
  const previous = f.page();
  f.context.workspace = { createView: View => new View({}), load: async () => {}, sendState() {} };
  f.context.construct = () => { f.context.window = f.makeWindow(); };
  f.calls.length = 0;
  assert.equal(f.owner.createWorkspace(f.session), null);
  assert.deepEqual(f.context.window.contentView.children, []);
  assert.equal(f.owner.active(), previous);
  assert.equal(f.created[1].webContents.closeCount, 1);
  assert.equal(f.calls.some(([name]) => name === 'reportCreateFailure'), false);
});

test('background Workspace completion cannot steal deferred focus from a newly selected tab', async () => {
  const f = workspaceFixture();
  f.tab.pendingWorkspaceFocus = { target: 'search', query: 'synthetic' };
  const selected = f.page();
  f.calls.length = 0;
  f.resolve();
  await new Promise(setImmediate);
  assert.equal(f.owner.active(), selected);
  assert.equal(f.tab.loading, false, 'background data may finish loading normally');
  assert.equal(f.calls.filter(([name]) => name === 'workspaceState').length, 1);
  assert.equal(f.calls.some(([name]) => name === 'workspaceFocus'), false);
  assert.equal(f.tab.pendingWorkspaceFocus, null, 'retired focus intent must not replay later');
});

test('Workspace state publication that retires the tab cannot continue with focus or toolbar updates', async () => {
  const f = workspaceFixture();
  f.tab.pendingWorkspaceFocus = { target: 'search', query: 'synthetic' };
  f.context.workspace.sendState = () => { f.owner.close(f.tab.id); f.calls.length = 0; };
  f.resolve();
  await new Promise(setImmediate);
  assert.deepEqual(f.calls, []);
});

test('a replaced Workspace owner cannot receive a previous owner load result', async () => {
  const f = workspaceFixture();
  f.context.workspace = { sendState: () => f.calls.push(['newOwnerState']), focus() {} };
  f.calls.length = 0;
  f.resolve();
  await new Promise(setImmediate);
  assert.deepEqual(f.calls, []);
});

for (const retirement of ['closed', 'window', 'workspace', 'contents', 'destroyed', 'teardown']) {
  test(`Workspace native keyboard rejects saved callbacks after ${retirement}`, () => {
    const f = workspaceFixture(), contents = f.tab.view.webContents;
    const external = () => {}; contents.on('before-input-event', external);
    const listener = contents.listeners('before-input-event').find(value => value !== external);
    assert.equal(typeof listener, 'function');
    contents.emit('before-input-event', {}, { type: 'keyDown', key: 't' });
    assert.equal(f.calls.filter(([name]) => name === 'keyboard').length, 1);
    assert.equal(f.calls.some(([name]) => name === 'attachPageEvents'), false);
    if (retirement === 'closed') f.owner.close(f.tab.id);
    else if (retirement === 'window') f.context.window = f.makeWindow();
    else if (retirement === 'workspace') f.context.workspace = {};
    else if (retirement === 'contents') f.tab.view.webContents = new f.View({}).webContents;
    else if (retirement === 'destroyed') { contents.destroyed = true; contents.emit('destroyed'); }
    else f.owner.closeViews();
    f.calls.length = 0; listener({}, { type: 'keyDown', key: 't' });
    assert.deepEqual(f.calls, []);
    if (['closed', 'destroyed', 'teardown'].includes(retirement)) {
      assert.deepEqual(contents.listeners('before-input-event'), [external]);
    }
    f.resolve();
  });
}

test('failed Workspace activation removes its native input listener and retires saved callbacks', () => {
  const f = fixture(); let saved;
  f.context.construct = view => {
    f.context.failFor = view;
    const on = view.webContents.on.bind(view.webContents);
    view.webContents.on = (name, listener) => {
      if (name === 'before-input-event') saved = listener;
      return on(name, listener);
    };
  };
  f.context.workspace = { createView: View => new View({}), load: () => assert.fail('failed activation loaded') };
  assert.equal(f.owner.createWorkspace(f.session), null);
  assert.equal(typeof saved, 'function');
  assert.equal(f.created[0].webContents.listenerCount('before-input-event'), 0);
  assert.equal(f.created[0].webContents.closeCount, 1);
  f.calls.length = 0; saved({}, { type: 'keyDown', key: 't' }); assert.deepEqual(f.calls, []);
});

test('single close retries failed cleanup from the captured handle without leaving an authorized tab', () => {
  let attempts = 0;
  const f = fixture({ clearSlowTimer() { if (attempts++ === 0) throw new Error('timer'); } });
  const tab = f.page(), next = f.page(), contents = tab.view.webContents;
  contents.isDestroyed = () => contents.destroyed;
  contents.close = () => { contents.closeCount++; contents.destroyed = true; };
  Object.defineProperty(tab.view, 'webContents', { get() { throw new Error('retired view'); } });
  assert.throws(() => f.owner.close(tab.id), AggregateError);
  assert.equal(f.owner.contains(tab), false);
  assert.equal(f.owner.active(), next);
  assert.equal(contents.closeCount, 1);
  assert.equal(f.owner.close(tab.id), true);
  assert.equal(attempts, 2);
  assert.equal(contents.closeCount, 1);
  assert.equal(f.owner.close(tab.id), false);
});

test('a failed native close remains reachable by bulk teardown', () => {
  const f = fixture(), tab = f.page(), contents = tab.view.webContents;
  const close = contents.close;
  contents.close = () => { throw new Error('synthetic close failure'); };
  assert.throws(() => f.owner.close(tab.id), AggregateError);
  contents.close = close;
  f.owner.closeViews();
  assert.equal(contents.closeCount, 1);
  assert.equal(f.owner.close(tab.id), false);
});

test('retry detaches the retired view from its original parent after selection changes', () => {
  const f = fixture(), first = f.page(), second = f.page();
  const parent = f.context.window.contentView, original = parent.removeChildView;
  parent.removeChildView = view => {
    if (view === second.view) throw new Error('synthetic detach');
    original.call(parent, view);
  };
  assert.throws(() => f.owner.close(second.id), AggregateError);
  parent.removeChildView = original;
  assert.equal(f.owner.close(second.id), true);
  assert.deepEqual(parent.children, [first.view]);
});
