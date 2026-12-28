'use strict';

// Drives the real campus-browser chrome (toolbar + tabs) with a real
// CampusBrowser against loopback URLs that fail fast, without any network.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { app, BrowserWindow, WebContentsView, ipcMain, session } = require('electron');
const {
  BLANK_CAMPUS_HOME,
  CampusBrowser,
  FIND_BAR_HEIGHT,
  TOOLBAR_HEIGHT,
} = require('../lib/browser/session/campus-browser');
const { CampusBrowserManager, createCampusBrowserWindowOwner } = require('../lib/browser/session/campus-browser-manager');
const { CampusWorkspaceController } = require('../lib/browser/workspace/campus-workspace-controller');
const { createDefaultCardBoardLayout } = require('../lib/card-board/runtime/card-board-migration');
const { applyCardBoardOperations } = require('../lib/card-board/runtime/card-board-runtime');
const { CAMPUS_PARTITION, ROUTE_CAMPUS, ROUTE_DIRECT } = require('../lib/routing/policy/campus-route');
const { scheduleTemporaryProfileCleanup } = require('../scripts/temp-profile-cleanup');
const { assertNativeSessionOwnership } = require('./support/browser-session-ownership');
const { assertNativeToolbarRetirement } = require('./support/toolbar-command-retirement');
const { assertNativeNewTabKeyboard } = require('./support/browser-new-tab-keyboard');

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'hkustgz-browser-toolbar-'));
fs.chmodSync(profile, 0o700);
app.setPath('userData', profile);
// This fixture closes the last window and explicitly reopens its replacement.
// Keep Electron alive until the awaited test sequence resolves or fails.
app.on('window-all-closed', () => {});
let profileCleanupScheduled = false;
function scheduleProfileCleanup() {
  if (profileCleanupScheduled) return;
  profileCleanupScheduled = true;
  scheduleTemporaryProfileCleanup(profile, 'hkustgz-browser-toolbar');
}
app.once('quit', scheduleProfileCleanup);
process.once('exit', scheduleProfileCleanup);

// Chromium blocks port 1 outright (ERR_UNSAFE_PORT), so tabs settle on the
// local error page immediately instead of hanging the test.
const DEAD_URL = 'http://route-switch.example.invalid:1/x';
const CONFIGURED_HOME = 'https://configured-home.test/start';
const CONFIGURED_NEXT = 'https://configured-home.test/after-resume';
let activeStage = 'boot';

function evaluateWithinDeadline(contents, expression, deadline, description) {
  const remaining = deadline - Date.now();
  if (remaining <= 0) return Promise.reject(new Error(`Timed out evaluating ${description}`));
  let timer;
  const evaluation = Promise.resolve().then(() => contents.executeJavaScript(expression));
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Timed out evaluating ${description}`)), remaining);
  });
  return Promise.race([evaluation, timeout]).finally(() => clearTimeout(timer));
}

function evaluate(contents, expression, timeoutMs = 5_000, description = 'UI expression') {
  return evaluateWithinDeadline(contents, expression, Date.now() + timeoutMs, description);
}

async function waitFor(window, expression, description) {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    if (await evaluateWithinDeadline(window.webContents, expression, deadline, description)) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`Timed out waiting for ${description}`);
}

async function waitForMain(condition, description) {
  // Cold WebContentsView creation on shared macOS runners can exceed five
  // seconds even for about:blank. This remains a bounded assertion and does
  // not weaken the expected URL or tab-kind checks.
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    if (condition()) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`Timed out waiting for ${description}`);
}

async function waitForPage(contents, expression, description) {
  // A cold Electron renderer on the shared macOS CI runner can take more than
  // five seconds to start even though the local file and projected state load
  // correctly. Keep the assertion strict, but give the app-owned page a
  // bounded startup allowance instead of turning runner load into a flake.
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    if (await evaluateWithinDeadline(contents, expression, deadline, description)) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`Timed out waiting for ${description}`);
}

async function runStage(name, operation) {
  activeStage = name;
  process.stderr.write(`[campus-browser-toolbar] ${name}: start\n`);
  try {
    const result = await operation();
    process.stderr.write(`[campus-browser-toolbar] ${name}: pass\n`);
    return result;
  }
  catch (error) {
    error.message = `${name}: ${error.message}`;
    process.stderr.write(`[campus-browser-toolbar] ${name}: fail\n`);
    throw error;
  }
}

function toolbarCommand(browser, command, value = '') {
  return evaluate(browser.window.webContents,
    `window.campusToolbar.command(${JSON.stringify(command)}, ${JSON.stringify(value)})`,
    5_000,
    `toolbar command ${command}`,
  );
}

async function assertTeardownFailureIsolation(browser) {
  await browser.open(CONFIGURED_HOME, 11080, ROUTE_DIRECT);
  const tab = browser.activeTab(), controller = browser.credentialController, window = browser.window;
  await waitForPage(tab.view.webContents, 'location.href === ' + JSON.stringify(CONFIGURED_HOME), 'owned cleanup page');
  const originalVault = controller.vault, originalClear = controller.clearTimer;
  const resetCommands = browser.credentialCommands.reset.bind(browser.credentialCommands);
  const closePopups = browser.popupOwner.closeAll.bind(browser.popupOwner);
  let commands = 0, popups = 0;
  controller.vault = { get: async () => null };
  browser.credentialCommands.reset = () => { commands++; return resetCommands(); };
  browser.popupOwner.closeAll = () => { popups++; return closePopups(); };
  try {
    assert.equal(controller.stage(tab, { origin: new URL(CONFIGURED_HOME).origin,
      username: 'synthetic-user', password: 'synthetic-secret' }), true);
    controller.clearTimer = () => { throw new Error('synthetic native credential cancellation failure'); };
    assert.throws(() => browser.close(), /cleanup is unconfirmed/);
    await waitForMain(() => window.isDestroyed() && browser.windowOwner.current?.retired === true,
      'native close despite independent cleanup failure');
    assert.equal(tab.pendingCredential, null);
    assert.ok(commands > 0 && popups > 0, 'independent owners were attempted');
    assert.equal(browser.windowOwner.current.cleanupComplete, false);
    assert.equal(browser.tabs.includes(tab), true, 'unconfirmed ownership is not discarded');
    assert.equal(await browser.closeForContextSwitch(), false);
    await assert.rejects(browser.createWindow(), /cleanup is unconfirmed/);
  } finally {
    controller.clearTimer = originalClear;
    controller.vault = originalVault;
    browser.credentialCommands.reset = resetCommands;
    browser.popupOwner.closeAll = closePopups;
    // Release the fixture's resources explicitly; this does not unblock or
    // claim successful retirement of the failed native window record.
    try { browser.handleWindowClosed(); }
    catch (error) {
      const describe = value => value instanceof AggregateError
        ? value.errors.map(describe) : String(value?.stack || value);
      process.stderr.write('native cleanup causes: ' + JSON.stringify(describe(error)) + '\n');
      throw error;
    }
  }
  assert.equal(browser.tabs.length, 0);
  assert.equal(controller.stagedTabs.size, 0);
  process.stdout.write('native Browser teardown failure isolation: PASS\n');
}

async function assertRouteCommandRetirement(browser) {
  const originalTabId = browser.activeTabId, policy = browser.routingPolicy;
  const originalReady = browser.ensureCampusReady, originalUpsert = policy.upsert,
    originalConfigure = browser.configure;
  let finishReadiness, finishWrite, pending;
  try {
    await browser.open(CONFIGURED_HOME, 11080, ROUTE_DIRECT);
    let tab = browser.activeTab();
    await waitForPage(tab.view.webContents, 'location.href === ' + JSON.stringify(CONFIGURED_HOME), 'owned route readiness page');
    let mutations = 0;
    policy.upsert = payload => { mutations++; return originalUpsert.call(policy, payload); };
    browser.ensureCampusReady = () => new Promise(resolve => { finishReadiness = resolve; });
    pending = browser.setTabRoute(tab.id, ROUTE_CAMPUS);
    assert.equal(typeof finishReadiness, 'function');
    browser.closeTab(tab.id);
    finishReadiness(true);
    assert.equal(await pending, false);
    assert.equal(mutations, 0, 'closed native tab cannot admit a delayed personal rule');

    browser.ensureCampusReady = originalReady;
    await browser.open(CONFIGURED_HOME, 11080, ROUTE_DIRECT);
    tab = browser.activeTab();
    await waitForPage(tab.view.webContents, 'location.href === ' + JSON.stringify(CONFIGURED_HOME), 'owned route write page');
    let accepted = 0;
    const writing = new Promise(resolve => { finishWrite = resolve; });
    policy.upsert = payload => {
      accepted++; const result = originalUpsert.call(policy, payload);
      return writing.then(() => result);
    };
    let configurations = 0;
    browser.configure = (...args) => { configurations++; return originalConfigure.apply(browser, args); };
    pending = browser.setTabRoute(tab.id, ROUTE_DIRECT);
    assert.equal(accepted, 1, 'the original in-memory rule store admitted the write');
    browser.closeTab(tab.id);
    finishWrite();
    assert.equal(await pending, true);
    assert.equal(configurations, 0, 'retired native page cannot reconfigure the Browser Session');
  } finally {
    finishReadiness?.(true); finishWrite?.();
    if (pending) await pending;
    browser.ensureCampusReady = originalReady; policy.upsert = originalUpsert;
    browser.configure = originalConfigure;
    if (browser.tabs.some(tab => tab.id === originalTabId)) browser.switchTab(originalTabId);
  }
  process.stdout.write('native Browser route command retirement: PASS\n');
}

async function assertOpenRequestRetirement(browser) {
  await browser.open(CONFIGURED_HOME,11080,ROUTE_DIRECT);
  await waitForPage(browser.activeTab().view.webContents,'location.href === '+JSON.stringify(CONFIGURED_HOME),'owned open-retirement page');
  const oldWindow=browser.window,oldSession=browser.campusSession,policy=browser.routingPolicy;
  const originalReady=browser.ensureCampusReady,originalResolve=policy.resolve,
    originalActivate=browser.routingActivationOwner.activate;
  let finish,pending,activations=0;
  try {
    policy.resolve=()=>({route:ROUTE_CAMPUS,source:'default',matchedRule:null});
    browser.ensureCampusReady=()=>new Promise(resolve=>{finish=resolve;});
    browser.routingActivationOwner.activate=function(...args){activations++;return originalActivate.apply(this,args);};
    pending=browser.open(CONFIGURED_NEXT,11080,ROUTE_CAMPUS).then(value=>({value}),error=>({error}));
    assert.equal(typeof finish,'function','readiness must actually be pending');
    oldWindow.close();
    await waitForMain(()=>oldWindow.isDestroyed()&&browser.window===null,'owned native user close');
    finish(true);assert.equal((await pending).error?.code,'BROWSER_OPEN_RETIRED');
    assert.equal(activations,0,'retired readiness cannot activate another Session');
    assert.equal(browser.window,null,'no implicit replacement window is created');
    assert.equal(browser.tabs.length,0);
    assert.equal(browser.campusSession,oldSession,'Session cookies and Engine remain independently owned');
  } finally {
    finish?.(true);if(pending)await pending;
    policy.resolve=originalResolve;browser.ensureCampusReady=originalReady;
    browser.routingActivationOwner.activate=originalActivate;
  }
  await browser.openWorkspace(11080);
  assert.ok(browser.window&&!browser.window.isDestroyed());
  assert.notEqual(browser.window,oldWindow,'a later explicit open remains allowed');
  process.stdout.write('native Browser open request retirement: PASS\n');
}

async function assertTabCreationAdmission(browser) {
  const originalCapacity = browser.tabManager.canAdd, originalError = browser.onError, errors = [];
  const sessionBefore = browser.campusSession;
  try {
    const workspace = browser.createWorkspaceTab();
    assert.ok(workspace && workspace.kind === 'workspace');
    const count = browser.tabs.length, nextId = browser.nextTabId;
    browser.onError = message => errors.push(message);
    browser.tabManager.canAdd = () => false;
    assert.equal(browser.createWorkspaceTab(), workspace, 'existing Workspace precedes capacity');
    assert.equal(browser.createTab('about:blank'), null, 'page entry preserves its earlier capacity check');
    assert.deepEqual(errors, [browser.t('tab.limit', { count: 24 })]);
    assert.equal(browser.tabs.length, count); assert.equal(browser.nextTabId, nextId);
    browser.tabManager.canAdd = originalCapacity; errors.length = 0;
    assert.equal(browser.createTab('file:///synthetic-invalid'), null);
    assert.equal(errors.length, 1); assert.equal(browser.nextTabId, nextId);
    const page = browser.createTab(CONFIGURED_HOME, ROUTE_DIRECT, { displayName: 'Synthetic entry' });
    assert.ok(page); assert.equal(page.id, nextId); assert.equal(page.view.webContents.session, sessionBefore);
    await waitForPage(page.view.webContents, 'location.href === ' + JSON.stringify(CONFIGURED_HOME), 'admitted synthetic page');
    assert.equal(browser.campusSession, sessionBefore);
    browser.closeTab(page.id);
  } finally {
    browser.tabManager.canAdd = originalCapacity; browser.onError = originalError;
  }
  process.stdout.write('native Browser tab creation admission: PASS\n');
}

async function assertNewTabShortcutHint(browser) {
  const shortcut = process.platform === 'darwin' ? '⌘T' : 'Ctrl+T';
  const label = browser.locale === 'zh' ? '新建标签页' : 'New Tab';
  assert.equal(await evaluate(browser.window.webContents, "document.getElementById('newTab').title"),
    `${label} (${shortcut})`, 'platform new-tab shortcut hint');
}

async function assertLocaleProjection(browser) {
  const originalLocale = browser.locale, originalTranslator = browser.t;
  const originalRefresh = browser.refreshWorkspaceHomes, originalUpdate = browser.updateToolbar;
  const ownedSession = browser.campusSession, ids = browser.tabs.map(tab => tab.id), window = browser.window;
  const originalTitle = window.setTitle, titles = [];
  const originalSize = window.getContentSize();
  let refreshes = 0, updates = 0;
  window.setTitle = function(value) { assert.equal(this, window); titles.push(value); return originalTitle.call(this, value); };
  browser.refreshWorkspaceHomes = function(...args) { refreshes++; return originalRefresh.apply(this, args); };
  browser.updateToolbar = function(...args) { updates++; return originalUpdate.apply(this, args); };
  try {
    window.setContentSize(660, 520);
    await waitFor(window, 'innerWidth === 660', 'compact toolbar width');
    for (const locale of ['en', 'zh']) {
      browser.setLocale(locale);
      await waitFor(window, `document.documentElement.lang === ${JSON.stringify(locale === 'zh' ? 'zh-CN' : 'en')}`,
        'owned live toolbar locale');
      await assertNewTabShortcutHint(browser);
      const compact = await evaluate(window.webContents, `(() => {
        const bar = document.getElementById('bookmarkBar');
        const route = document.getElementById('routeSelector');
        const text = document.createElement('canvas').getContext('2d');
        text.font = getComputedStyle(route).font;
        return {
          overflow: bar.scrollWidth - bar.clientWidth,
          routeFits: route.clientWidth >= text.measureText(route.selectedOptions[0].textContent).width,
        };
      })()`);
      assert.ok(compact.overflow <= 1, locale + ' bookmark controls overflow at the compact width');
      assert.equal(compact.routeFits, true, locale + ' active route is clipped');
      assert.equal(titles.at(-1), browser.t('browser.windowTitleForSchool', {
        school: browser.profilePresentation.schoolName,
        trust: browser.profilePresentation.unverified ? browser.t('browser.unverifiedSuffix') : '',
      }));
      const rendererTitle = await evaluate(window.webContents, 'document.title');
      await waitForMain(() => window.getTitle() === rendererTitle, 'native title follows the existing Renderer projection');
      assert.equal(browser.window, window); assert.equal(browser.campusSession, ownedSession);
      assert.deepEqual(browser.tabs.map(tab => tab.id), ids);
    }
    assert.equal(refreshes, 2); assert.equal(updates, 2); assert.equal(titles.length, 2);
  } finally {
    browser.refreshWorkspaceHomes = originalRefresh; browser.updateToolbar = originalUpdate;
    window.setTitle = originalTitle;
    window.setContentSize(...originalSize);
    browser.setLocale(originalLocale, originalTranslator);
  }
  process.stdout.write('native Browser host locale projection: PASS\n');
}

async function assertRoutingCompletionRetirement(browser) {
  for (const action of ['navigate', 'reload']) {
    await browser.open(CONFIGURED_HOME, 11080, ROUTE_DIRECT);
    const tab = browser.activeTab(), contents = tab.view.webContents, window = browser.window;
    await waitForPage(contents, 'location.href === ' + JSON.stringify(CONFIGURED_HOME), 'owned routing-retirement page');
    const ownedSession = browser.campusSession, originalProxy = browser.routingPolicy.proxyConfig;
    const originalLoad = contents.loadURL, originalReload = contents.reload;
    const veto = event => event.preventDefault();
    let release, pending, loads = 0, reloads = 0;
    try {
      await browser.suspendRoutingPolicy();
      browser.routingPolicy.proxyConfig = async function(...args) {
        await new Promise(resolve => { release = resolve; });
        return originalProxy.apply(this, args);
      };
      contents.loadURL = function(...args) { loads++; return originalLoad.apply(this, args); };
      contents.reload = function(...args) { reloads++; return originalReload.apply(this, args); };
      pending = action === 'navigate' ? browser.navigateWhenReady(CONFIGURED_NEXT, tab) : browser.reloadWhenReady(tab);
      await waitForMain(() => typeof release === 'function', 'accepted Session proxy configuration');
      window.on('close', veto);
      browser.close();
      assert.equal(window.isDestroyed(), false, 'the real native close was vetoed');
      assert.equal(browser.tabs.includes(tab), true);
      release(); assert.equal(await pending, false);
      assert.equal(loads, 0); assert.equal(reloads, 0);
      assert.equal(contents.getURL(), CONFIGURED_HOME);
      assert.equal(browser.campusSession, ownedSession, 'accepted shared Session IO remains independent');
    } finally {
      release?.(); if (pending) await pending.catch(() => {});
      browser.routingPolicy.proxyConfig = originalProxy;
      contents.loadURL = originalLoad; contents.reload = originalReload;
      window.removeListener('close', veto);
      browser.close();
      await waitForMain(() => window.isDestroyed() && browser.window === null, 'confirmed native routing-retirement cleanup');
    }
  }
  await browser.openWorkspace(11080);
  assert.ok(browser.window && !browser.window.isDestroyed(), 'a later explicit open remains usable');
  process.stdout.write('native Browser routing completion retirement: PASS\n');
}

async function assertManagerEntryPreparation(browser) {
  const originalRetired = browser.openOwner.onRetired, messages = [];
  let managedBrowser;
  const noop = () => {};
  const manager = new CampusBrowserManager({
    BrowserWindow, WebContentsView, session, dialog: {}, safeStorage: {},
    certificateTrust: {}, routingPolicy: browser.routingPolicy, platform: process.platform,
    credentialFile: path.join(profile, 'synthetic-unused-vault.json'),
    toolbarFile: browser.toolbarFile, toolbarPreload: browser.toolbarPreload,
    campusPreload: browser.campusPreload, workspaceFile: '/synthetic/unused-workspace.html',
    workspacePreload: '/synthetic/unused-workspace.js', browserPartition: CAMPUS_PARTITION,
    parentWindow: () => null, ensureCampusReady: async () => true,
    ensureConnected: () => { throw new Error('Direct native entry must not start Engine'); },
    resolveRoute: () => ({ route: ROUTE_DIRECT }), getSocksPort: () => 11080,
    getLocale: () => 'zh', getTranslator: () => (key, vars) => vars?.message || key,
    getProfilePresentation: () => browser.profilePresentation, getWorkspaceResources: () => [],
    onOpenResource: noop, onWorkspaceMutation: noop, showItemInFolder: noop,
    showRoutingRules: noop, showSettings: noop, reportError: message => messages.push(message),
    CredentialVaultClass: class SyntheticVault {},
    CampusBrowserClass: function FixtureRoot({ onOpenRetired }) {
      browser.openOwner.onRetired = onOpenRetired;
      return managedBrowser = browser;
    },
  });
  try {
    manager.getOrCreate();
    const ownedSession = browser.campusSession;
    for (const command of ['open', 'feedback', 'organize']) {
      const record = browser.windowOwner.current, oldWindow = record.window;
      oldWindow.removeListener('closed', record.closedListener);
      oldWindow.close();
      await waitForMain(() => oldWindow.isDestroyed(), 'native destruction before its close observer');
      assert.equal(browser.windowOwner.current, record);
      assert.equal(record.retired, false, 'the preparation path must actually be needed');
      messages.length = 0;
      const result = command === 'open' ? await manager.open(CONFIGURED_HOME)
        : command === 'feedback' ? await manager.openWithFeedback(CONFIGURED_HOME)
        : await manager.openBookmarkManager();
      assert.equal(result.ok, true, 'a new explicit command must not retire itself');
      assert.equal(manager.browser, managedBrowser);
      assert.notEqual(browser.window, oldWindow);
      assert.equal(browser.window.isDestroyed(), false);
      assert.equal(browser.tabs.length, 1);
      assert.equal(browser.campusSession, ownedSession);
      assert.deepEqual(messages, command === 'feedback' ? [null, null] : []);
    }
  } finally {
    browser.openOwner.onRetired = originalRetired;
  }
  process.stdout.write('native Browser Manager entry preparation: PASS\n');
}

async function assertManagerDisposalRetention(browser) {
  const noop = () => {}; let connections = 0;
  const manager = new CampusBrowserManager({
    BrowserWindow, WebContentsView, session, dialog: {}, safeStorage: {},
    certificateTrust: { isTrusted: () => false, trust: () => {} },
    routingPolicy: browser.routingPolicy, platform: process.platform,
    credentialFile: path.join(profile, 'synthetic-disposal-vault.json'),
    toolbarFile: browser.toolbarFile, toolbarPreload: browser.toolbarPreload, campusPreload: browser.campusPreload,
    workspaceFile: path.join(__dirname, '../renderer/campus-workspace.html'),
    workspacePreload: path.join(__dirname, '../lib/browser/workspace/campus-workspace-preload.js'),
    browserPartition: 'persist:synthetic-manager-disposal',
    parentWindow: () => null, ensureCampusReady: async () => true,
    ensureConnected: async () => { connections++; return { ok: true }; },
    resolveRoute: url => ({ route: url === 'about:blank' ? ROUTE_DIRECT : ROUTE_CAMPUS }),
    getSocksPort: () => 11080, getLocale: () => 'zh', getTranslator: () => (key, vars) => vars?.message || key,
    getProfilePresentation: () => browser.profilePresentation, getWorkspaceResources: () => [],
    onOpenResource: noop, onWorkspaceMutation: noop, showItemInFolder: noop,
    showRoutingRules: noop, showSettings: noop, reportError: noop, CredentialVaultClass: class SyntheticVault {},
  });
  for (const fault of ['throw', 'veto']) {
    const opened = await manager.open('about:blank');
    assert.equal(opened.ok, true, JSON.stringify(opened));
    const root = manager.browser, window = root.window, nativeClose = window.close;
    const page = root.activeTab().view.webContents;
    let commands = 0;
    const handle = root.handleToolbarCommand;
    root.handleToolbarCommand = () => { commands++; };
    const veto = event => event.preventDefault();
    if (fault === 'throw') window.close = () => { throw new Error('synthetic native close failure'); };
    else window.on('close', veto);
    try {
      assert.throws(() => manager.close(), { code: 'BROWSER_CLOSE_UNCONFIRMED' });
      assert.equal(manager.browser, root); assert.equal(window.isDestroyed(), false);
      assert.equal(root.ownsWebContents(page), true, 'native resources retain their owner');
      assert.equal(manager.ownsWebContents(page), false, 'retired pages cannot borrow serving authority');
      assert.equal(manager.ownsWebContents(window.webContents), false, 'chrome remains outside page authority');
      assert.equal(root.windowOwner.contextRetired, true);
      window.webContents.emit('ipc-message', {}, 'campus-toolbar-command', { command: 'new-tab' });
      assert.equal(commands, 0, 'a surviving native window cannot admit a toolbar command');
      assert.equal((await manager.open('https://campus.example.invalid/')).ok, false);
      assert.equal((await manager.openBookmarkManager()).ok, false);
      assert.equal(connections, 0, 'unconfirmed disposal cannot start Engine');
      assert.throws(() => manager.getOrCreate(), { code: 'BROWSER_CLOSE_UNCONFIRMED' });
    } finally {
      root.handleToolbarCommand = handle; window.close = nativeClose; window.removeListener('close', veto);
      try { manager.close(); } catch (error) { assert.equal(error.code, 'BROWSER_CLOSE_UNCONFIRMED'); }
      await waitForMain(() => window.isDestroyed() && root.window === null, 'confirmed disposal retry');
      manager.close();
    }
    assert.equal(manager.browser, null);
  }
  process.stdout.write('native Browser Manager disposal retention: PASS\n');
}

function assertOnlyActiveTabAttached(browser) {
  const tabViews = browser.window.contentView.children.filter((child) => (
    browser.tabs.some((tab) => tab.view === child)
  ));
  assert.deepEqual(tabViews, [browser.activeTab().view],
    'only the selected page may remain in the native View/accessibility hierarchy');
}

async function assertDragRegions(browser) {
  const regions = await evaluate(browser.window.webContents, `(() => {
    const pick = (selector) => getComputedStyle(document.querySelector(selector))
      .getPropertyValue('-webkit-app-region');
    return {
      routeSelector: pick('#routeSelector'),
      back: pick('#back'),
      address: pick('#address'),
      findBar: pick('#findBar'),
      findInput: pick('#findInput'),
      findPrev: pick('#findPrev'),
      findNext: pick('#findNext'),
      findClose: pick('#findClose'),
      bookmarkBar: pick('#bookmarkBar'),
      manageBookmarks: pick('#manageBookmarks'),
      browserSettings: pick('#browserSettings'),
    };
  })()`);
  for (const [control, region] of Object.entries(regions)) {
    assert.equal(region, 'no-drag', `${control} must not be part of the window drag region`);
  }
}

async function assertBookmarkBar(browser, openedResources, bookmarkMenus) {
  await waitFor(browser.window,
    "document.querySelectorAll('#bookmarkItems > .bookmark-entry').length === 2 && document.querySelectorAll('#bookmarkItems > .bookmark-folder').length === 1",
    'Chrome-style bookmark bar');
  const state = await evaluate(browser.window.webContents, `(() => ({
    labels: [...document.querySelectorAll('#bookmarkItems > .bookmark-entry')]
      .map((button) => button.textContent.trim()),
    official: [...document.querySelectorAll('#bookmarkItems > .bookmark-entry')]
      .map((button) => button.classList.contains('official')),
    manage: document.getElementById('manageBookmarks').textContent.trim(),
    barHeight: document.getElementById('bookmarkBar').getBoundingClientRect().height,
  }))()`);
  assert.deepEqual(state.labels, ['Service', 'Favorite']);
  assert.deepEqual(state.official, [true, false]);
  assert.equal(state.manage, '整理书签');
  assert.equal(state.barHeight, 32);
  await evaluate(browser.window.webContents,
    `document.querySelector('[data-bookmark-id="favorite"]').click()`,
  );
  await waitForMain(() => openedResources.includes('favorite'), 'bookmark click to reach Main');
  await evaluate(browser.window.webContents, `(() => {
    const folder = document.querySelector('#bookmarkItems > .bookmark-folder');
    folder.querySelector(':scope > .bookmark-control').click();
  })()`);
  await waitForMain(() => bookmarkMenus.length > 0, 'folder bookmark native menu');
  assert.deepEqual(bookmarkMenus.at(-1), [{ id: 'grouped', name: 'Grouped Site' }]);
}

async function assertBookmarkOrganizer(browser) {
  await evaluate(browser.window.webContents,
    `document.getElementById('manageBookmarks').click()`,
  );
  await waitForMain(() => browser.activeTab()?.kind === 'workspace',
    'bookmark organizer Workspace tab');
  await waitForPage(browser.activeTab().view.webContents,
    "document.querySelector('#workspacePersonalBoardHost [data-card-board]')?.dataset.editing === 'true' && document.getElementById('workspaceCardBoardPersonal').hidden === false && document.querySelector('[data-primary-view].active')?.dataset.primaryView === 'workspace'",
    'inline bookmark organizer');
}

async function assertBlankNewTab(browser) {
  const previous = browser.activeTab();
  await evaluate(browser.window.webContents,
    `document.getElementById('newTab').click()`,
  );
  await waitForMain(() => browser.activeTab()?.kind === 'blank',
    'plus button to create a blank tab');
  await waitForMain(() => browser.activeTab()?.view.webContents.getURL() === BLANK_CAMPUS_HOME,
    'blank tab navigation');
  assert.equal(browser.currentUrl(browser.activeTab()), BLANK_CAMPUS_HOME);
  assert.equal(browser.activeTab().route, ROUTE_DIRECT);
  assert.notEqual(browser.activeTab().id, previous.id);
  assertOnlyActiveTabAttached(browser);
  browser.closeTab(browser.activeTab().id);
  await waitForMain(() => browser.activeTab()?.id === previous.id,
    'closing the blank tab to restore the previous tab');
  assertOnlyActiveTabAttached(browser);
}

async function assertConfiguredHomeAndSuspendedRecovery(browser, preference, committedUrls) {
  const previous = browser.activeTab();
  preference.url = CONFIGURED_HOME;
  await evaluate(browser.window.webContents,
    `document.getElementById('newTab').click()`,
  );
  await waitForMain(() => committedUrls.includes(CONFIGURED_HOME),
    'configured homepage real did-navigate commit');
  const tab = browser.activeTab();
  assert.notEqual(tab.id, previous.id);
  assert.equal(tab.view.webContents.getURL(), CONFIGURED_HOME);
  assert.equal(tab.route, ROUTE_CAMPUS);
  assert.equal(tab.routeSource, 'default');
  assert.match(await browser.campusSession.resolveProxy(CONFIGURED_HOME),
    /SOCKS5 127\.0\.0\.1:11080/,
    'toolbar metadata and the live PAC must share the Campus default');
  await waitFor(browser.window,
    "document.getElementById('routeSelector').value === 'auto'",
    'configured homepage route label');
  assertOnlyActiveTabAttached(browser);

  await browser.suspendRoutingPolicy();
  assert.equal(browser.routingSuspended, true);
  assert.equal(browser.routingRequestsBlocked, true);
  await toolbarCommand(browser, 'navigate', CONFIGURED_NEXT);
  await waitForMain(() => committedUrls.includes(CONFIGURED_NEXT),
    'address navigation after Session resume');
  assert.equal(browser.routingSuspended, false);
  assert.equal(browser.routingRequestsBlocked, false);
  assert.equal(tab.view.webContents.getURL(), CONFIGURED_NEXT);

  let reloadCommits = 0;
  const onReloadCommit = (_event, url) => {
    if (url === CONFIGURED_NEXT) reloadCommits += 1;
  };
  tab.view.webContents.on('did-navigate', onReloadCommit);
  await browser.suspendRoutingPolicy();
  await toolbarCommand(browser, 'reload');
  await waitForMain(() => reloadCommits > 0, 'reload after Session resume');
  tab.view.webContents.removeListener('did-navigate', onReloadCommit);
  assert.equal(browser.routingSuspended, false);
  assert.equal(browser.routingRequestsBlocked, false);
  assertOnlyActiveTabAttached(browser);

  browser.switchTab(previous.id);
  assertOnlyActiveTabAttached(browser);
  assert.equal(tab.view.webContents.isDestroyed(), false,
    'an inactive detached tab retains its WebContents state');
  browser.closeTab(tab.id);
  preference.url = BLANK_CAMPUS_HOME;
}

async function assertSettingsButton(browser, settingsOpens) {
  await evaluate(browser.window.webContents,
    `document.getElementById('browserSettings').click()`,
  );
  await waitForMain(() => settingsOpens.count === 1, 'settings toolbar action');
}

async function assertRouteSwitch(browser) {
  await waitForMain(
    () => browser.activeTab()?.failedUrl === DEAD_URL &&
      !browser.activeTab().view.webContents.isLoading(),
    'initial tab to settle on its error page',
  );
  assert.equal(browser.activeTab().route, 'campus');

  await evaluate(browser.window.webContents, `(() => {
    const selector = document.getElementById('routeSelector');
    selector.value = 'direct';
    selector.dispatchEvent(new Event('change'));
  })()`);
  await waitForMain(() => browser.activeTab()?.route === 'direct', 'route switch to direct');
  assert.equal(
    browser.activeTab().view.webContents.session,
    session.fromPartition(CAMPUS_PARTITION),
    'route changes must preserve the one browser session and its SSO state',
  );
  await waitFor(
    browser.window,
    "document.getElementById('routeSelector').value === 'direct'",
    'route selector to follow the tab route',
  );
  await evaluate(browser.window.webContents, `(() => {
    const selector = document.getElementById('routeSelector');
    selector.value = 'auto';
    selector.dispatchEvent(new Event('change'));
  })()`);
  await waitForMain(() => browser.activeTab()?.route === 'campus' &&
    browser.activeTab()?.routeSource !== 'user-exact', 'route switch back to policy');
  await waitFor(browser.window,
    "document.getElementById('routeSelector').value === 'auto'",
    'route selector to display the inherited policy');
}

async function assertFindBar(browser) {
  const contents = browser.activeTab().view.webContents;
  const findCalls = [];
  const stopCalls = [];
  contents.findInPage = (text, options) => {
    findCalls.push([text, options]);
    return 1;
  };
  contents.stopFindInPage = (action) => stopCalls.push(action);

  await toolbarCommand(browser, 'find-open');
  await waitFor(
    browser.window,
    "document.getElementById('findBar').hidden === false",
    'find bar to open',
  );
  assert.equal(browser.findOpen, true);
  assert.equal(
    browser.activeTab().view.getBounds().y,
    TOOLBAR_HEIGHT + FIND_BAR_HEIGHT,
    'the page must move below the open find bar',
  );

  await toolbarCommand(browser, 'find', '校园');
  await waitForMain(() => findCalls.length > 0, 'findInPage for the query');
  assert.deepEqual(findCalls.at(-1), ['校园', undefined]);

  await toolbarCommand(browser, 'find-next');
  await waitForMain(() => findCalls.length > 1, 'find-next to repeat the search');
  assert.deepEqual(findCalls.at(-1), ['校园', { forward: true, findNext: true }]);

  await toolbarCommand(browser, 'find-prev');
  await waitForMain(() => findCalls.length > 2, 'find-prev to search backwards');
  assert.deepEqual(findCalls.at(-1), ['校园', { forward: false, findNext: true }]);

  await toolbarCommand(browser, 'find-close');
  await waitFor(
    browser.window,
    "document.getElementById('findBar').hidden === true",
    'find bar to close',
  );
  assert.equal(browser.findOpen, false);
  assert.deepEqual(stopCalls, ['clearSelection']);
  assert.equal(browser.activeTab().view.getBounds().y, TOOLBAR_HEIGHT);
}

async function assertCredentialCommandAdmission(browser) {
  const original = { shared: browser.getSharedPortalCredential,
    vault: browser.credentialVault, dialog: browser.dialog };
  let finishShared, finishDialog; let reads = 0, destroys = 0, lookups = 0;
  const previousTabId = browser.activeTabId;
  await browser.open(CONFIGURED_HOME, 11080, ROUTE_CAMPUS);
  const tab = browser.activeTab();
  await waitForMain(() => tab.view.webContents.getURL() === CONFIGURED_HOME &&
    !tab.view.webContents.isLoading(), 'isolated HTTPS command page');
  try {
    browser.getSharedPortalCredential = () => {
      // Only the captured old document gets a deferred owner. A real dom-ready
      // on its replacement may legitimately query again; keep that new lookup
      // bounded and inert instead of creating an unowned fixture promise.
      if (++lookups !== 1) return null;
      return new Promise(resolve => { finishShared = resolve; });
    };
    const first = browser.fillSharedPortalCredential(tab), duplicate = browser.fillSharedPortalCredential(tab);
    await waitForMain(() => typeof finishShared === 'function', 'isolated shared lookup');
    assert.equal(lookups, 1, 'duplicate actions join the original document lookup');
    const admission = browser.pagePresentationOwner.captureAdmission(tab);
    browser.navigate(CONFIGURED_HOME, tab);
    await waitForMain(() => !browser.pagePresentationOwner.admissionCurrent(admission), 'actual native page revision');
    finishShared({ withStrings: callback => { reads++; return callback('synthetic-user', 'synthetic-secret'); },
      destroy: () => { destroys++; } });
    assert.deepEqual(await Promise.all([first, duplicate]), [false, false]);
    assert.equal(reads, 0); assert.equal(destroys, 1);
    browser.getSharedPortalCredential = original.shared;
    const raw = { username: 'synthetic-user', password: 'synthetic-secret' };
    browser.credentialVault = { get: async () => raw, remove: async () => { throw new Error('stale delete'); } };
    browser.dialog = { showMessageBox: () => new Promise(resolve => { finishDialog = resolve; }) };
    const managing = browser.manageCredential(tab);
    await waitForMain(() => typeof finishDialog === 'function', 'isolated credential dialog');
    const dialogAdmission = browser.pagePresentationOwner.captureAdmission(tab);
    browser.navigate(CONFIGURED_NEXT, tab);
    await waitForMain(() => !browser.pagePresentationOwner.admissionCurrent(dialogAdmission), 'native dialog retirement');
    assert.equal(raw.password, '', 'page navigation clears the held projection before dialog completion');
    finishDialog({ response: 0 }); await managing;
    assert.equal(browser.credentialCommands.manages.size, 0);
    await waitForMain(() => browser.credentialCommands.fills.size === 0,
      'legitimate replacement-page lookup to finish');
    assert.equal(browser.credentialCommands.fills.size, 0);
    console.log('native Browser credential command page admission: PASS');
  } finally {
    browser.credentialCommands.reset();
    browser.getSharedPortalCredential = original.shared;
    browser.credentialVault = original.vault; browser.dialog = original.dialog;
    browser.closeTab(tab.id); browser.switchTab(previousTabId);
  }
}

async function assertCredentialSaveRetirement(browser) {
  const controller = browser.credentialController;
  const original = { vault: controller.vault, dialog: controller.dialog };
  const previousTabId = browser.activeTabId;
  const openPage = async () => {
    await browser.open(CONFIGURED_HOME, 11080, ROUTE_CAMPUS);
    const tab = browser.activeTab();
    await waitForMain(() => tab.view.webContents.getURL() === CONFIGURED_HOME &&
      !tab.view.webContents.isLoading(), 'intercepted save-admission page');
    return tab;
  };
  let tab = null;
  try {
    tab = await openPage();
    let finishLookup, finishDialog; const saved = [], prompts = [];
    controller.vault = { get: () => new Promise(resolve => { finishLookup = resolve; }),
      save: async (...values) => saved.push(values) };
    controller.dialog = { showMessageBox: async (_parent, value) => { prompts.push(value); return { response: 0 }; } };
    const candidate = { origin: 'https://configured-home.test',
      username: 'synthetic-user', password: 'synthetic-secret' };
    const first = controller.offer({ ...candidate }, tab);
    await waitForMain(() => typeof finishLookup === 'function', 'synthetic save lookup');
    browser.closeTab(tab.id); tab = null;
    finishLookup(null); assert.equal(await first, false);
    assert.deepEqual(prompts, []); assert.deepEqual(saved, []);
    tab = await openPage();
    controller.vault = { get: async () => null, save: async (...values) => saved.push(values) };
    controller.dialog = { showMessageBox: () => new Promise(resolve => { finishDialog = resolve; }) };
    const second = controller.offer({ ...candidate }, tab);
    await waitForMain(() => typeof finishDialog === 'function', 'synthetic save prompt');
    const offer = [...controller.offers.values()][0];
    browser.closeTab(tab.id); tab = null;
    assert.equal(offer.password, ''); assert.equal(offer.active, false);
    finishDialog({ response: 0 }); assert.equal(await second, false);
    assert.deepEqual(saved, []); assert.equal(controller.offers.size, 0);
    assert.equal(controller.prompts.size, 0); assert.equal(controller.stagedTabs.size, 0);
    console.log('native Browser credential save lifetime: PASS');
  } finally {
    controller.reset(); controller.vault = original.vault; controller.dialog = original.dialog;
    if (tab) browser.closeTab(tab.id);
    browser.switchTab(previousTabId);
  }
}

async function assertWorkspaceHome(browser) {
  const contents = browser.activeTab().view.webContents;
  await waitForPage(contents,
    "document.querySelectorAll('#workspacePersonalBoardHost .cb-site').length === 2",
    'local Workspace Home resources');
  const state = await evaluate(contents, `(() => ({
    duplicateHeader: document.querySelectorAll('.workspace-header').length,
    duplicateSearch: document.querySelectorAll('#workspaceSearch').length,
    activePrimary: document.querySelector('[data-primary-view].active')?.dataset.primaryView,
    favoriteNames: [...document.querySelectorAll('#workspacePersonalBoardHost .cb-site-name')]
      .map((value) => value.textContent).sort(),
    primaryTabs: [...document.querySelectorAll('[data-primary-view]')].map((value) => value.textContent),
    organizerEntry: document.getElementById('openManage')?.textContent,
    leakedUrls: document.body.textContent.includes('example.invalid'),
  }))()`);
  assert.equal(state.duplicateHeader, 0);
  assert.equal(state.duplicateSearch, 0);
  assert.equal(state.activePrimary, 'workspace');
  assert.deepEqual(state.favoriteNames, ['Favorite', 'Grouped Site'],
    'My Workspace must open on the complete favorites view');
  assert.deepEqual(state.primaryTabs, ['我的工作区', '最近使用', '网站库']);
  assert.equal(state.organizerEntry, '整理收藏');
  assert.equal(state.leakedUrls, false, 'Workspace renderer received URL authority');
  assert.match(contents.getURL(), /\/renderer\/campus-workspace\.html$/u,
    'Workspace Home must remain an app-owned local page');
}

async function assertViewportLifecycle(browser) {
  for (const [width, height] of [[660, 520], [900, 620], [1200, 720]]) {
    browser.window.setContentSize(width, height);
    await waitFor(browser.window, `window.innerWidth === ${width}`, 'native viewport width');
    for (const open of [true, false]) {
      await toolbarCommand(browser, open ? 'find-open' : 'find-close');
      await waitForMain(() => browser.findOpen === open, 'owned native find state');
      const y = TOOLBAR_HEIGHT + (open ? FIND_BAR_HEIGHT : 0);
      await waitForMain(() => {
        // Native window managers may clamp content height to the runner's
        // work area. Layout must match the actual window, never a request that
        // the OS did not apply; requested width is still checked above.
        const [actualWidth, actualHeight] = browser.window.getContentSize();
        const bounds = browser.activeTab().view.getBounds();
        return bounds.y === y && bounds.width === actualWidth &&
          bounds.height === Math.max(1, actualHeight - y);
      }, 'native view below chrome with no overflow');
      assert.equal(browser.findOpen, browser.viewportOwner.findOpen);
      assertOnlyActiveTabAttached(browser);
    }
    console.log('native viewport geometry', JSON.stringify({ requested: [width, height],
      actual: browser.window.getContentSize(), bounds: browser.activeTab().view.getBounds() }));
  }
  const oldWindow = browser.window;
  const oldPage = browser.activeTab();
  const oldContents = oldPage.view.webContents;
  assert.equal(browser.pagePresentationOwner.records.has(oldPage), true);
  const oldPageRecord = browser.pagePresentationOwner.records.get(oldPage);
  const staleTitle = oldPageRecord.listeners.find(([name]) => name === 'page-title-updated')[1];
  const staleLoading = oldPageRecord.listeners.find(([name]) => name === 'did-start-loading')[1];
  browser.scheduleLayout();
  assert.notEqual(browser.scheduledLayout, null);
  browser.close();
  await waitForMain(() => oldWindow.isDestroyed(), 'native window closure');
  assert.equal(browser.scheduledLayout, null);
  assert.equal(browser.findOpen, false);
  assert.equal(browser.pagePresentationOwner.records.size, 0);
  await browser.open(DEAD_URL, 11080, 'campus');
  assert.notEqual(browser.window, oldWindow);
  assert.equal(browser.findOpen, false, 'replacement does not inherit retired find state');
  assert.equal(browser.pagePresentationOwner.records.has(oldPage), false);
  assert.equal(oldContents.listeners('page-title-updated').includes(staleTitle), false);
  const replacementUpdate = browser.scheduledToolbarUpdate;
  staleLoading(); staleTitle();
  assert.equal(oldPage.slowTimer, null);
  assert.equal(browser.scheduledToolbarUpdate, replacementUpdate,
    'old page callbacks cannot create or replace the new window update');
  console.log('native Browser page listeners and late callback retirement: PASS');
  console.log('native Browser viewport resize/find/retirement: PASS');
}

async function captureBrowserChrome(browser) {
  const output = process.env.HKUSTGZ_BROWSER_SCREENSHOT_DIR;
  if (!output) return;
  if (!path.isAbsolute(output)) throw new Error('browser screenshot directory must be absolute');
  fs.mkdirSync(output, { recursive: true });
  for (const [label, width, height] of [
    ['compact', 660, 520],
    ['standard', 900, 620],
    ['wide', 1200, 720],
  ]) {
    browser.window.setContentSize(width, height);
    await waitFor(browser.window, `window.innerWidth === ${width}`, `${label} browser width`);
    await new Promise((resolve) => setTimeout(resolve, 80));
    const image = await browser.window.webContents.capturePage();
    fs.writeFileSync(path.join(output, `${label}-browser.png`), image.toPNG());
  }
}

async function main() {
  await app.whenReady();
  const errors = [];
  const openedResources = [];
  const bookmarkMenus = [];
  const settingsOpens = { count: 0 };
  const newTabPreference = { url: BLANK_CAMPUS_HOME };
  const committedUrls = [];
  const isolatedSession = session.fromPartition(CAMPUS_PARTITION);
  await isolatedSession.protocol.handle('https', (request) => {
    const url = new URL(request.url);
    if (url.hostname !== 'configured-home.test') {
      return new Response('not found', { status: 404 });
    }
    return new Response(`<!doctype html><meta charset="utf-8"><title>${url.pathname}</title>`, {
      headers: { 'content-type': 'text/html; charset=utf-8' },
    });
  });
  const workspaceResources = [
    { id: 'favorite', name: 'Favorite', description: 'Pinned',
      url: 'http://favorite.example.invalid:1/', route: ROUTE_CAMPUS,
      category: 'custom', keywords: [], builtin: false,
      favorite: true, lastOpenedAt: null },
    { id: 'recent', name: 'Recent', description: 'Opened',
      url: 'http://recent.example.invalid:1/', route: ROUTE_DIRECT,
      category: 'custom', keywords: [], builtin: false,
      favorite: false, lastOpenedAt: 200 },
    { id: 'service', name: 'Service', description: 'Available',
      url: 'http://service.example.invalid:1/', route: ROUTE_CAMPUS,
      category: 'gateway', keywords: [], builtin: true,
      favorite: false, lastOpenedAt: null },
    { id: 'grouped', name: 'Grouped Site', description: 'Folder bookmark',
      url: 'http://grouped.example.invalid:1/', route: ROUTE_CAMPUS,
      category: 'custom', keywords: [], builtin: false,
      favorite: true, lastOpenedAt: null },
  ];
  const cardBoardAuthority = Object.freeze({
    officialCategoryIds: Object.freeze(['gateway']),
    userCollectionIds: Object.freeze(['group_abcdefghijkl']),
    includeUngroupedFavorites: true,
    connectWidgetIds: Object.freeze([
      'connection-metrics', 'network-adapter', 'connection-details',
    ]),
  });
  let cardBoardDocument = createDefaultCardBoardLayout(cardBoardAuthority);
  ipcMain.handle('get-card-board-layout', () => ({ document: cardBoardDocument }));
  ipcMain.handle('commit-card-board-layout', (_event, request) => {
    if (request.baseRevision !== cardBoardDocument.revision) {
      const error = new Error('revision conflict');
      error.code = 'CARD_BOARD_REVISION_CONFLICT';
      throw error;
    }
    cardBoardDocument = applyCardBoardOperations(
      cardBoardDocument, request.operations, cardBoardAuthority,
    );
    cardBoardDocument = { ...cardBoardDocument, revision: cardBoardDocument.revision + 1 };
    return { document: cardBoardDocument, changed: request.operations.length > 0 };
  });
  ipcMain.handle('reset-card-board-layout', (_event, request) => {
    if (request.baseRevision !== cardBoardDocument.revision) {
      const error = new Error('revision conflict');
      error.code = 'CARD_BOARD_REVISION_CONFLICT';
      throw error;
    }
    const reset = createDefaultCardBoardLayout(cardBoardAuthority);
    cardBoardDocument = { ...reset, revision: cardBoardDocument.revision + 1 };
    return { document: cardBoardDocument, changed: true };
  });
  let browser = null;
  const workspaceController = new CampusWorkspaceController({
    workspaceFile: path.join(__dirname, '..', 'renderer', 'campus-workspace.html'),
    workspacePreload: path.join(__dirname, '..', 'lib', 'browser', 'workspace', 'campus-workspace-preload.js'),
    getProfilePresentation: () => ({
      schoolName: 'Example University', unverified: true, officialPortalResourceId: 'service',
    }),
    getResources: () => workspaceResources,
    getGroups: () => [{
      id: 'group_abcdefghijkl', name: '学习', resourceIds: ['grouped'],
    }],
    getLocale: () => 'zh',
    onCommand: async (command) => command.command === 'focus-address'
      ? { ok: browser?.focusAddressBar() === true }
      : { ok: true },
  });
  browser = new CampusBrowser({
    BrowserWindow,
    createWindowOwner: createCampusBrowserWindowOwner,
    WebContentsView,
    session,
    dialog: {
      showSaveDialog: async () => ({ canceled: true }),
      showMessageBox: async () => ({ response: 1 }),
    },
    certificateTrust: { isTrusted: () => false, trust: () => {} },
    credentialVault: null,
    parentWindow: () => null,
    toolbarFile: path.join(__dirname, '..', 'renderer', 'campus-browser.html'),
    toolbarPreload: path.join(__dirname, '..', 'lib', 'browser', 'toolbar', 'campus-toolbar-contract.js'),
    campusPreload: path.join(__dirname, '..', 'campus-preload.js'),
    homeUrl: BLANK_CAMPUS_HOME,
    profilePresentation: {
      schoolName: 'Example University', unverified: true, officialPortalResourceId: 'service',
    },
    getWorkspaceResources: () => workspaceResources,
    getWorkspaceGroups: () => [{
      id: 'group_abcdefghijkl', name: '学习', resourceIds: ['grouped'],
    }],
    workspaceController,
    getNewTabUrl: () => newTabPreference.url,
    onRecordPageOpen: (url) => { committedUrls.push(url); return false; },
    onOpenResource: async (resourceId) => { openedResources.push(resourceId); return { ok: true }; },
    showBookmarkMenu: (entries) => bookmarkMenus.push(entries),
    partition: CAMPUS_PARTITION,
    onError: (message) => errors.push(message),
    onOpenSettings: () => { settingsOpens.count += 1; },
  });

  try {
    await runStage('initial browser open', () =>
      browser.open(BLANK_CAMPUS_HOME, 11080, ROUTE_DIRECT));
    browser.window.hide();
    await runStage('toolbar initialization', () =>
      waitFor(browser.window, '!!document.querySelector("#tabs .tab[role=tab]")', 'toolbar initialization'));
    await runStage('initial shortcut hint', () => assertNewTabShortcutHint(browser));
    await runStage('workspace home', () => assertWorkspaceHome(browser));
    await runStage('new-tab native keyboard', async () => {
      await assertNativeNewTabKeyboard({ browser, preference: newTabPreference, configuredUrl: CONFIGURED_HOME, waitForMain, waitForPage });
      // The helper confirms its old window/pages retired before returning.
      // The next stage must observe its own synchronous did-navigate records.
      committedUrls.length = 0;
    });
    await runStage('active tab attachment', () => assertOnlyActiveTabAttached(browser));
    await runStage('blank new tab', () => assertBlankNewTab(browser));
    await runStage('configured home recovery', () =>
      assertConfiguredHomeAndSuspendedRecovery(browser, newTabPreference, committedUrls));
    await runStage('credential command admission', () => assertCredentialCommandAdmission(browser));
    await runStage('credential save retirement', () => assertCredentialSaveRetirement(browser));
    await runStage('settings button', () => assertSettingsButton(browser, settingsOpens));
    await runStage('workspace Command-K', async () => {
      const workspaceContents = browser.activeTab().view.webContents;
      await evaluate(workspaceContents, `document.dispatchEvent(new KeyboardEvent('keydown', {
        key: 'k', bubbles: true, ${process.platform === 'darwin' ? 'metaKey' : 'ctrlKey'}: true,
      }))`);
      await waitFor(browser.window,
        "document.activeElement === document.getElementById('address')",
        'Workspace Command-K to focus the browser address');
    });
    await runStage('bookmark bar', () => assertBookmarkBar(browser, openedResources, bookmarkMenus));
    await runStage('bookmark organizer', () => assertBookmarkOrganizer(browser));
    await runStage('dead URL tab', () => browser.open(DEAD_URL, 11080, 'campus'));

    await runStage('drag regions', () => assertDragRegions(browser));
    await runStage('route switch', () => assertRouteSwitch(browser));
    await runStage('route command retirement', () => assertRouteCommandRetirement(browser));
    await runStage('find bar', () => assertFindBar(browser));
    await runStage('viewport lifecycle', () => assertViewportLifecycle(browser));
    await runStage('browser screenshots', () => captureBrowserChrome(browser));
    await runStage('host locale projection', () => assertLocaleProjection(browser));
    await runStage('routing completion retirement', () => assertRoutingCompletionRetirement(browser));
    await runStage('tab creation admission', () => assertTabCreationAdmission(browser));
    await runStage('open request retirement', () => assertOpenRequestRetirement(browser));
    await runStage('Manager entry preparation', () => assertManagerEntryPreparation(browser));
    await runStage('Manager disposal retention', () => assertManagerDisposalRetention(browser));
    await runStage('Session replacement ownership', () => assertNativeSessionOwnership({ session, BrowserWindow }));
    await runStage('toolbar command retirement', () => assertNativeToolbarRetirement({ BrowserWindow, WebContentsView, session, host: browser, waitForMain }));
    await runStage('queued certificate ownership', async () => {
      await browser.open(CONFIGURED_HOME, 11080, ROUTE_DIRECT);
      const page = browser.activeTab().view.webContents, answers = [];
      let current = browser, replacementCalls = 0;
      const boundary = CampusBrowserManager.createRequestSecurityBoundary({
        getBrowser: () => current, getEngineGeneration: () => 1,
        proxyAccess: { matchesProxyChallenge: () => false, answerProxyChallenge: () => false },
      });
      boundary.certificateError({ preventDefault() {} }, page, CONFIGURED_HOME,
        'synthetic certificate error', {}, value => answers.push(value), true);
      const oldWindow = browser.window;
      browser.close();
      current = { ownsWebContents: () => false,
        handleCertificateError: ({ callback }) => { replacementCalls++; callback(true); } };
      await new Promise(setImmediate);
      assert.deepEqual(answers, [false]); assert.equal(replacementCalls, 0);
      await waitForMain(() => oldWindow.isDestroyed() && browser.window === null, 'certificate origin cleanup');
      await browser.open(CONFIGURED_HOME, 11080, ROUTE_DIRECT);
      process.stdout.write('native queued certificate ownership: PASS\n');
    });
    await runStage('teardown failure isolation', () => assertTeardownFailureIsolation(browser));
    assert.deepEqual(errors, [], `unexpected campus browser errors: ${errors.join('; ')}`);
    process.stdout.write('campus browser toolbar: PASS\n');
  } finally {
    browser.close();
    await isolatedSession.protocol.unhandle('https');
    for (const channel of [
      'get-card-board-layout', 'commit-card-board-layout', 'reset-card-board-layout',
    ]) ipcMain.removeHandler(channel);
  }
}

main().then(
  () => app.quit(),
  (error) => {
    process.stderr.write(`[${activeStage}] ${error.stack || error}\n`);
    app.exit(1);
  },
);
