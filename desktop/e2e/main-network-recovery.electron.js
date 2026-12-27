'use strict';

// Real Main/private-pipe recovery with synthetic network loss. The fixture
// never forwards traffic or contacts the school. Timers are accelerated and
// platform command inventory is replaced with an empty synthetic snapshot.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { app, BrowserWindow } = require('electron');

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'hkustgz-network-recovery-e2e-'));
const networkFile = path.join(profile, 'synthetic-network-state.txt');
const failureFile = path.join(profile, 'synthetic-engine-network-failure.txt');
const attemptFile = path.join(profile, 'synthetic-engine-attempt.txt');
process.env.HKUSTGZ_USER_DATA_DIR = profile;
process.env.HKUSTGZ_SYNTHETIC_ENGINE_E2E = '1';
process.env.HKUSTGZ_SYNTHETIC_ENGINE_STABLE_E2E = '1';
process.env.HKUSTGZ_SYNTHETIC_NETWORK_E2E = '1';
fs.writeFileSync(networkFile, 'online\n');
app.disableHardwareAcceleration();

const engine = require('../lib/connection/engine/engine-supervisor');
const { EngineConnectionRuntime } = require('../lib/connection/engine/engine-connection-runtime');
const originalSchedule = engine.EngineSupervisor.prototype.schedule;
const delays = [];
const startedAt = performance.now();
const elapsedMs = () => Math.round(performance.now() - startedAt);
const waits = [], retries = [], children = [];
const viaNpm = process.env.npm_lifecycle_event === 'test:main-network-startup';
let observedState;
function reportProgress() {
  process.stderr.write(`main network recovery progress: ${JSON.stringify({
    fixtureRuntime: viaNpm ? 'node' : 'electron',
    elapsedMs: elapsedMs(), attempts: attempts(), waits, retries, children, observedState,
  })}\n`);
}

// Run the standalone JS fixture with npm's own Node. Loading Electron for
// every child consumes part of the real hello deadline before fixture entry.
// Keep the original launch for direct Electron runs outside the npm gate.
function fixtureLaunch(request) {
  if (!viaNpm) return request;
  const node = process.env.npm_node_execpath;
  assert.ok(node && path.isAbsolute(node) && node === process.env.NODE &&
    path.basename(node) === (process.platform === 'win32' ? 'node.exe' : 'node'));
  const { options } = request;
  assert.ok(!app.isPackaged && request.command === process.execPath &&
    request.args[0] === fs.realpathSync(path.join(__dirname, 'main-engine-fixture.js')) &&
    options.env.HKUSTGZ_SYNTHETIC_ENGINE_E2E === '1' && options.env.ELECTRON_RUN_AS_NODE === '1');
  const env = { ...options.env };
  delete env.ELECTRON_RUN_AS_NODE;
  return { ...request, command: node, options: { ...options, env } };
}

// A successful retry callback only hands off a child. Observe its OS lifecycle
// and Main's accepted hello separately, without reading either pipe or retaining
// launch parameters, event payloads or errors.
const startChild = engine.EngineSupervisor.prototype.start;
engine.EngineSupervisor.prototype.start = function observedStart(request) {
  const requestedMs = elapsedMs();
  const started = startChild.call(this, fixtureLaunch(request));
  const record = { generation: started.generation, requestedMs, returnedMs: elapsedMs(), ok: started.ok };
  children.push(record);
  if (children.length > 8) children.shift();
  if (started.ok) {
    for (const name of ['spawn', 'error', 'exit', 'close']) {
      started.child.once(name, () => { record[`${name}Ms`] = elapsedMs(); });
    }
  }
  return started;
};
const startRuntime = EngineConnectionRuntime.prototype.start;
EngineConnectionRuntime.prototype.start = function observedRuntime(stdout) {
  const record = children.findLast(child => child.ok && child.generation === this.generation);
  if (record && !this.started) {
    record.runtimeMs = elapsedMs();
    const { onDiagnostic, onProtocolTimeout } = this.handlers;
    this.handlers.onDiagnostic = function (event) {
      if (event.type === 'hello') record.helloMs = elapsedMs();
      return onDiagnostic.call(this, event);
    };
    this.handlers.onProtocolTimeout = function () {
      record.timeoutMs = elapsedMs();
      return onProtocolTimeout.call(this);
    };
  }
  return startRuntime.call(this, stdout);
};
engine.EngineSupervisor.prototype.schedule = function acceleratedSchedule(generation, delayMs, callback) {
  delays.push(delayMs);
  // Count accepted timers separately from fired timers. Only record public
  // lifecycle flags, never the settings, credential, error text or launch args.
  const retry = { generation, delayMs, scheduledMs: elapsedMs() };
  retries.push(retry);
  if (retries.length > 8) retries.shift();
  retry.accepted = originalSchedule.call(this, generation, Math.min(delayMs, 50), async () => {
    retry.firedMs = elapsedMs();
    try {
      const result = await callback();
      retry.returnedMs = elapsedMs();
      retry.ok = result?.ok === true;
      retry.stale = result?.stale === true;
      if (Number.isSafeInteger(result?.generation)) retry.childGeneration = result.generation;
      return result;
    } catch (error) {
      retry.rejectedMs = elapsedMs();
      throw error;
    }
  });
  return retry.accepted;
};
const { NetworkEnvironmentService } = require('../lib/network-environment/runtime/network-environment-service');
NetworkEnvironmentService.prototype.rawSnapshot = async function syntheticInventory() {
  this.cached = { platform: process.platform, status: 'unknown', interfaces: [],
    systemProxy: { state: 'unknown', type: 'unknown', endpoint: null, owner: {} } };
  return this.cached;
};
require('../main');

async function waitFor(condition, description) {
  const wait = { description, startedMs: elapsedMs() };
  waits.push(wait);
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    if (await condition()) {
      wait.finishedMs = elapsedMs();
      return;
    }
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  wait.timedOutMs = elapsedMs();
  throw new Error(`timed out waiting for ${description}`);
}

function attempts() {
  try { return Number(fs.readFileSync(attemptFile, 'utf8')); }
  catch { return 0; }
}

function invoke(window, expression) {
  return window.webContents.executeJavaScript(`(async () => (${expression}))()`);
}

async function port() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const number = server.address().port;
      server.close(error => error ? reject(error) : resolve(number));
    });
  });
}

async function run() {
  await app.whenReady();
  let control;
  await waitFor(() => {
    control = BrowserWindow.getAllWindows().find(window =>
      window.webContents.getURL().endsWith('/renderer/index.html') && !window.webContents.isLoading());
    return Boolean(control);
  }, 'control window');
  const state = async () => {
    const next = await invoke(control, 'window.api.getState()');
    observedState = { atMs: elapsedMs(), phase: next.phase, connected: next.connected === true };
    return next;
  };
  assert.equal((await invoke(control, `window.api.save({
    username: 'synthetic-network-user', password: 'synthetic-network-password',
    expectedProfileId: 'hkustgz',
  })`)).ok, true);
  assert.equal((await invoke(control, `window.api.save({
    port: ${await port()}, strictProxyAuth: false, autoConnect: false,
    autoReconnect: true, maxAttempts: 3,
  })`)).ok, true);
  assert.equal((await invoke(control, 'window.api.connect()')).ok, true);
  await waitFor(async () => (await state()).connected, 'initial connection');

  fs.writeFileSync(networkFile, 'offline\n');
  await waitFor(async () => (await state()).phase === 'connectivity-paused', 'offline pause');
  assert.equal(attempts(), 1);
  assert.equal((await state()).connected, false);
  fs.writeFileSync(failureFile, 'network unavailable\n');
  fs.writeFileSync(networkFile, 'online\n');
  await waitFor(() => attempts() >= 6 && delays.length >= 5, 'retries beyond the short budget');
  const recovering = await state();
  assert.equal(recovering.connected, false);
  assert.notEqual(recovering.phase, 'idle');
  assert.deepEqual(delays.slice(0, 5), [5000, 10_000, 15_000, 30_000, 30_000]);
  fs.unlinkSync(failureFile);
  await waitFor(async () => (await state()).connected, 'automatic connection after gateway recovery');
  process.stdout.write('main sustained network recovery: PASS\n');

  const beforeSecondOutage = attempts();
  fs.writeFileSync(networkFile, 'offline\n');
  await waitFor(async () => (await state()).phase === 'connectivity-paused', 'second offline pause');
  fs.writeFileSync(networkFile, 'online\n');
  await waitFor(async () => (await state()).connected, 'second automatic recovery');
  assert.equal(attempts(), beforeSecondOutage + 1);

  fs.writeFileSync(networkFile, 'offline\n');
  await waitFor(async () => (await state()).phase === 'connectivity-paused', 'disconnect outage');
  assert.equal((await invoke(control, 'window.api.disconnect()')).ok, true);
  const stoppedAttempts = attempts();
  fs.writeFileSync(networkFile, 'online\n');
  await new Promise(resolve => setTimeout(resolve, 3000));
  assert.equal(attempts(), stoppedAttempts);
  assert.equal((await state()).phase, 'idle');
  process.stdout.write('main repeated outage and manual disconnect: PASS\n');
}

const timeout = setTimeout(() => {
  process.stderr.write('main network recovery: hard timeout\n');
  reportProgress();
  app.exit(1);
}, 45_000);
run().then(() => {
  clearTimeout(timeout);
  reportProgress();
  app.exit(0);
}, error => {
  clearTimeout(timeout);
  const wait = waits.at(-1);
  const reason = wait?.timedOutMs != null ? `timed out waiting for ${wait.description}`
    : error?.code === 'ERR_ASSERTION' ? 'assertion failed' : 'operation failed';
  process.stderr.write(`main network recovery: ${reason}\n`);
  process.stderr.write(`synthetic attempts=${attempts()} delays=${JSON.stringify(delays.slice(0, 8))}\n`);
  reportProgress();
  app.exit(1);
});
