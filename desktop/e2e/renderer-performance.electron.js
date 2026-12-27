'use strict';

// Run node /absolute/path/to/e2e/renderer-performance.js from either checkout's desktop/ directory.
// Both runs use this synthetic control preload and the target's real Renderer.
// Wall-clock samples are observations. Only stable operation counts gate the test.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { app, BrowserWindow, ipcMain, session } = require('electron');
const desktop = process.cwd();
const { CampusWorkspaceController } = require(path.resolve(desktop, 'lib/browser/workspace/campus-workspace-controller'));
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'hkust-renderer-perf-'));
app.setPath('userData', profile);
app.on('window-all-closed', () => {}); // Switch fixtures without exiting between windows.
// The parent retires this profile after Chromium releases its Windows file locks.
process.env.HKUSTGZ_CONTROL_SERVICE_DESK_JSON = fs.readFileSync(
  path.resolve(desktop, 'assets/profiles/hkustgz/builtin-service-desk.json'), 'utf8');
process.env.HKUSTGZ_E2E_LOCALE = 'zh';
process.env.HKUSTGZ_E2E_EMPTY_SCHEDULE = '1';

function open(preload) {
  return new BrowserWindow({ width: 1040, height: 740, show: true, webPreferences: {
    preload, contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false,
  } });
}

const settle = window => window.webContents.executeJavaScript(
  'new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))');

// Keep the observed batch separate. Interactions in timed batches do not pay
// instrumentation overhead, layout waits between batches or asynchronous IPC.
function sample(workload) {
  return (async () => {
    const frame = () => new Promise(requestAnimationFrame);
    const batch = () => {
      const started = performance.now();
      for (let i = 0; i < 20; i++) workload(i);
      return performance.now() - started;
    };
    batch();
    const samples = [];
    for (let i = 0; i < 7; i++) {
      await frame();
      samples.push(batch());
    }
    await frame();
    const counts = { boards: 0, listeners: 0, intervals: 0, timeouts: 0, childLists: 0,
      officialMainDeck: 0, appsList: 0, deskList: 0, searchResults: 0,
      underlayTreeOptions: 0, appList: 0, latencySparkline: 0 };
    const watch = (target, name, key) => {
      const original = target[name];
      target[name] = function (...args) {
        counts[key]++;
        return original.apply(this, args);
      };
      return () => { target[name] = original; };
    };
    const restore = [watch(window, 'setInterval', 'intervals'), watch(window, 'setTimeout', 'timeouts'),
      watch(EventTarget.prototype, 'addEventListener', 'listeners')];
    const observer = new MutationObserver(() => {});
    observer.observe(document.body, { childList: true, subtree: true });
    try {
      batch();
      for (const { target } of observer.takeRecords()) {
        counts.childLists++;
        if (target.classList?.contains('cb-board-host') || target.id === 'connectCardBoardHost') counts.boards++;
        if (Object.hasOwn(counts, target.id)) counts[target.id]++;
      }
    } finally {
      for (const reset of restore) reset();
      observer.disconnect();
    }
    return { medianBatchMs: samples.sort((a, b) => a - b)[3], counts };
  })();
}

const benchmark = (window, workload) => window.webContents.executeJavaScript(
  '(' + sample.toString() + ')(' + workload.toString() + ')');

// A burst of 20 dispatches is a stress case. Also time each navigation handler
// separately with a new frame between clicks, excluding the frame wait itself.
async function spacedNavigation(next) {
  const longTasks = [];
  const observer = new PerformanceObserver(list => {
    for (const entry of list.getEntries()) longTasks.push(entry.duration);
  });
  const frame = () => new Promise(requestAnimationFrame);
  await frame();
  observer.observe({ type: 'longtask' });
  const samples = [];
  for (let i = 0; i < 20; i++) {
    await frame();
    const started = performance.now();
    next(i);
    samples.push(performance.now() - started);
  }
  await frame();
  await frame();
  observer.disconnect();
  samples.sort((a, b) => a - b);
  return { medianClickMs: (samples[9] + samples[10]) / 2, maxClickMs: samples[19], longTasks };
}

async function measureControl() {
  const started = performance.now();
  const window = open(path.join(__dirname, 'resource-manager-layout-preload.js'));
  const run = source => window.webContents.executeJavaScript(source);
  await window.loadFile(path.resolve(desktop, 'renderer/index.html'));
  const loadMs = performance.now() - started;
  await settle(window);
  const layoutReads = await run('window.api.testState().cardBoardRequests.get');
  const navigate = i =>
    document.querySelector(i % 2 ? '.nav[data-page="browser"]' : '.nav[data-page="tower"]').click();
  await run(`document.querySelector('.nav[data-page="browser"]').click()`);
  await settle(window);
  const navigation = await benchmark(window, navigate);
  const spaced = await run('(' + spacedNavigation.toString() + ')(' + navigate.toString() + ')');
  const campusCalls = await run('window.api.fixtureRequestCounts()');
  assert.equal(await run(`(() => {
    const content = document.querySelector('.content');
    content.scrollTop = 90;
    document.querySelector('.nav[data-page="tower"]').click();
    const reset = content.scrollTop === 0;
    document.querySelector('.nav[data-page="browser"]').click();
    return reset && content.scrollTop === 0;
  })()`), true);
  const filters = await benchmark(window, i =>
    document.querySelector(i % 2 ? '#appsChips [data-group="all"]' : '#appsChips [data-group="teach"]').click());
  const focusRetained = await run(`(() => {
    const chip = document.querySelector('#appsChips [data-group="teach"]');
    chip.focus(); chip.click();
    return document.activeElement === chip && chip.getAttribute('aria-pressed') === 'true';
  })()`);
  const search = await benchmark(window, i => {
    const input = document.getElementById('resourceSearch');
    input.value = ['h', 'hp', 'hpc', 'hpc2', 'hpc2 '][i % 5];
    input.dispatchEvent(new Event('input'));
  });
  assert.ok(await run(`document.querySelector('#searchResults [data-entry-open="app-hpc2"]') !== null`));
  await run(`document.getElementById('serviceTabPersonal').click()`);
  await settle(window);
  const favorite = await run(`(async () => {
    const star = document.querySelector('#campusResources .is-front .resource-favorite');
    const id = star.closest('[data-campus-id]').dataset.campusId;
    const selected = () => window.api.testState().resources.find(row => row.id === id).favorite;
    const original = selected();
    window.api.testHoldWebsiteRequest('favorite');
    star.click(); star.click();
    const pending = star.getAttribute('aria-disabled');
    window.api.testFinishWebsiteRequest(0, 'reject');
    await new Promise(requestAnimationFrame);
    const released = !star.hasAttribute('aria-disabled');
    const attempted = window.api.fixtureRequestCounts().favorites;
    star.click();
    await new Promise(requestAnimationFrame);
    return { attempted, pending, released, retried: window.api.fixtureRequestCounts().favorites - attempted,
      toggled: selected() !== original };
  })()`);
  await run(`document.querySelector('.nav[data-page="connect"]').click();
    window.statusFixture = { connected: true, connecting: false, connectedAt: Date.now() - 10000,
      clientIp: '192.0.2.1', locale: 'zh', dnsMode: 'gateway' };
    window.telemetryFixture = { connectedAt: window.statusFixture.connectedAt, latencyMs: 24, connCount: 3,
      apps: [{ name: 'Sample', count: 3 }] };`);
  await settle(window);
  const status = await benchmark(window, () => window.api.fixtureEmitStatus(window.statusFixture));
  const network = await benchmark(window, () => window.api.fixtureEmitEnvironment());
  const telemetry = await benchmark(window, () => window.api.fixtureEmitTelemetry(window.telemetryFixture));
  assert.equal(await run("document.getElementById('connIp').textContent"), '192.0.2.1');
  assert.equal(await run("document.getElementById('stPing').textContent"), '24 ms');
  const idle = await run(`(async () => {
    const before = window.api.fixtureRequestCounts();
    const duration = document.getElementById('stDur');
    const start = duration.textContent;
    let updates = 0;
    const ticks = new MutationObserver(records => { updates += records.length; });
    ticks.observe(duration, { childList: true });
    await new Promise(resolve => setTimeout(resolve, 2200));
    ticks.disconnect();
    return { before, after: window.api.fixtureRequestCounts(), updates, advanced: duration.textContent !== start };
  })()`);
  const retirement = await run(`(async () => {
    const api = window.api;
    const frame = () => new Promise(requestAnimationFrame);
    const star = () => document.querySelector('#campusResources .is-front .resource-favorite');
    document.querySelector('.nav[data-page="browser"]').click();
    await frame();
    api.testHoldWebsiteRequest('favorite');
    const oldButton = star();
    oldButton.click();
    await api.save({ username: 'synthetic-next' });
    document.dispatchEvent(new Event('visibilitychange'));
    await frame();
    const nextButton = star();
    const released = !nextButton.hasAttribute('aria-disabled');
    api.testHoldWebsiteRequest('favorite');
    nextButton.click();
    api.testFinishWebsiteRequest(0, 'reject');
    await frame();
    const pending = nextButton.getAttribute('aria-disabled');
    api.fixtureEmitStatus({ loggedIn: false, connected: false });
    api.testFinishWebsiteRequest(0, 'reject');
    await frame();
    return { sameButton: oldButton === nextButton, released, pending,
      retired: !nextButton.hasAttribute('aria-disabled'), silent: document.getElementById('globalToast').hidden };
  })()`);
  window.destroy();
  return { loadMs, layoutReads, navigation, spaced, campusCalls, filters, focusRetained, search, favorite,
    status, network, telemetry, idle, retirement };
}

async function measureWorkspace() {
  const categories = ['courses', 'labs', 'tools', 'research', 'career', 'documents'];
  const resources = Array.from({ length: 60 }, (_, index) => ({
    id: 'site-' + index, name: 'Site ' + index, category: categories[index % 6],
    route: 'campus', favorite: index < 12, builtin: true, keywords: [], lastOpenedAt: null,
  }));
  let reads = 0, mutations = 0;
  ipcMain.handle('get-card-board-layout', () => {
    reads++;
    return { document: { schemaVersion: 1, revision: 0, placements: [], decks: [] } };
  });
  const controller = new CampusWorkspaceController({
    workspaceFile: path.resolve(desktop, 'renderer/campus-workspace.html'),
    workspacePreload: path.resolve(desktop, 'lib/browser/workspace/campus-workspace-preload.js'),
    getProfilePresentation: () => ({ schoolName: 'Synthetic School', unverified: true }),
    getResources: () => resources, getGroups: () => [], getLocale: () => 'en',
    onCommand: async command => { if (command.command === 'toggle-favorite') mutations++; return { ok: true }; },
  });
  const started = performance.now();
  const window = open(controller.workspacePreload);
  const run = source => window.webContents.executeJavaScript(source);
  controller.attach(window.webContents);
  await controller.load(window);
  const loadMs = performance.now() - started;
  await settle(window);
  const switches = await benchmark(window, i =>
    document.getElementById(i % 2 ? 'primaryCatalog' : 'primaryWorkspace').click());
  await settle(window);
  const initialReads = reads;
  await run(`window.pushCount = 0;
    window.campusWorkspace.onState(() => { window.pushCount++; });
    window.boardReplacements = 0;
    new MutationObserver(records => { window.boardReplacements += records.length; })
      .observe(document.getElementById('workspaceCatalogBoardHost'), { childList: true });
    document.querySelector('#workspaceCatalogBoardHost .cb-card-more').focus();`);
  for (let i = 0; i < 20; i++) controller.sendState(window.webContents);
  await settle(window);
  assert.equal(await run('window.pushCount'), 20);
  const pushReads = reads - initialReads;
  const replacements = await run('window.boardReplacements');
  const focusRetained = await run("document.activeElement.matches('.cb-card-more')");
  await run(`const star = document.querySelector('#workspaceCatalogBoardHost .resource-favorite');
    star.click(); star.click();`);
  await settle(window);
  window.destroy();
  return { loadMs, switches, initialReads, pushReads, replacements, focusRetained, mutations };
}

async function main() {
  await app.whenReady();
  session.defaultSession.webRequest.onBeforeRequest((details, callback) =>
    callback({ cancel: !details.url.startsWith('file:') }));
  const control = await measureControl();
  const workspace = await measureWorkspace();
  process.stdout.write(JSON.stringify({ electron: process.versions.electron, batch: 20, control, workspace }) + '\n');
  assert.equal(control.layoutReads, 1);
  assert.equal(control.navigation.counts.officialMainDeck, 0);
  assert.equal(control.navigation.counts.timeouts, 0);
  assert.equal(control.navigation.counts.listeners, 0);
  assert.equal(control.campusCalls.campus, 1);
  assert.equal(control.campusCalls.refresh, 0);
  assert.equal(control.filters.counts.officialMainDeck, 0);
  assert.equal(control.filters.counts.appsList, 20);
  assert.equal(control.filters.counts.deskList, 0);
  assert.equal(control.focusRetained, true);
  assert.equal(control.search.counts.searchResults, 16);
  assert.equal(control.status.counts.intervals, 0);
  assert.equal(control.network.counts.underlayTreeOptions, 0);
  assert.equal(control.telemetry.counts.appList, 0);
  assert.equal(control.telemetry.counts.latencySparkline, 0);
  assert.deepEqual(control.favorite, { attempted: 1, pending: 'true', released: true, retried: 1, toggled: true });
  assert.deepEqual(control.retirement, { sameButton: true, released: true, pending: 'true', retired: true, silent: true });
  assert.deepEqual(control.idle.before, control.idle.after);
  assert.equal(control.idle.advanced, true);
  assert.equal(workspace.switches.counts.boards, 0);
  assert.equal(workspace.initialReads, 1);
  assert.equal(workspace.pushReads, 0);
  assert.equal(workspace.replacements, 0);
  assert.equal(workspace.focusRetained, true);
  assert.equal(workspace.mutations, 1);
  app.quit();
}
main().catch(error => { console.error(error); app.exit(1); });
