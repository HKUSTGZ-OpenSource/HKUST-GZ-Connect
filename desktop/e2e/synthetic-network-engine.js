'use strict';

// Each Main network scenario runs in its own Electron process. Install these
// fixture-only adapters once before Main captures its runtime dependencies.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { app } = require('electron');
const engine = require('../lib/connection/engine/engine-supervisor');
const { EngineConnectionRuntime } = require('../lib/connection/engine/engine-connection-runtime');
const { NetworkEnvironmentService } = require('../lib/network-environment/runtime/network-environment-service');

const viaNpm = process.env.npm_lifecycle_event === 'test:main-network-startup';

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

function installSyntheticNetworkEngine(elapsedMs) {
  assert.ok(!app.isPackaged && process.env.HKUSTGZ_SYNTHETIC_ENGINE_E2E === '1' &&
    process.env.HKUSTGZ_SYNTHETIC_NETWORK_E2E === '1');
  const children = [];
  // Observe OS lifecycle and protocol acceptance separately. Never read a pipe
  // or retain arguments, credentials, event payloads or errors.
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
      const { onDiagnostic, onProtocolTimeout, onListenerReady } = this.handlers;
      this.handlers.onDiagnostic = function (event) {
        if (event.type === 'hello') record.helloMs = elapsedMs();
        return onDiagnostic.call(this, event);
      };
      this.handlers.onListenerReady = function (...args) {
        record.listenerMs = elapsedMs();
        return onListenerReady.apply(this, args);
      };
      this.handlers.onProtocolTimeout = function () {
        record.timeoutMs = elapsedMs();
        return onProtocolTimeout.call(this);
      };
    }
    return startRuntime.call(this, stdout);
  };

  // Connectivity comes from the synthetic state file, never the host's network inventory.
  NetworkEnvironmentService.prototype.rawSnapshot = async function syntheticInventory() {
    this.cached = { platform: process.platform, status: 'unknown', interfaces: [],
      systemProxy: { state: 'unknown', type: 'unknown', endpoint: null, owner: {} } };
    return this.cached;
  };
  return { fixtureRuntime: viaNpm ? 'node' : 'electron', children };
}

module.exports = { installSyntheticNetworkEngine };
