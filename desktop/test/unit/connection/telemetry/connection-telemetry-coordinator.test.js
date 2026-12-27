'use strict';

const assert = require('node:assert/strict');
const { getEventListeners } = require('node:events');
const net = require('node:net');
const test = require('node:test');
const { runConcurrentHealthRound } = require('../../../../lib/connection/recovery/health-supervisor');
const { ConnectionTelemetryCoordinator, tcpPing } = require('../../../../lib/connection/telemetry/connection-telemetry-coordinator');
const CONTEXT_TOKEN = Object.freeze({});
const TEST_HEALTH_TARGETS = Object.freeze([
  Object.freeze({ host: 'one.example.test', port: 443 }),
  Object.freeze({ host: 'two.example.test', port: 443 }),
]);

class FakeTelemetryService {
  constructor(options) { this.options = options; this.starts = []; this.stops = 0; }
  start(generation) { this.starts.push(generation); }
  stop() { this.stops += 1; }
}

function fixture(overrides = {}) {
  const calls = [];
  let health = { kind: 'healthy', failedTargets: [] };
  const coordinator = new ConnectionTelemetryCoordinator({
    appPid: 10,
    gatewayHost: 'gateway.example.test',
    healthTargets: TEST_HEALTH_TARGETS,
    getSocksPort: () => 6180,
    getEnginePid: () => 20,
    getProxyCredentials: () => null,
    isConnected: () => true,
    isEngineCurrent: () => true,
    isVisible: () => true,
    getConnectedAt: () => 100,
    send: (snapshot) => calls.push(['send', snapshot]),
    getAutoReconnect: () => true,
    isDesiredConnected: () => true,
    reconnect: async (generation, token) => calls.push(['reconnect', generation, token]),
    onRecovering: (generation, token) => calls.push(['recovering', generation, token]),
    enumerator: { list: async () => ({ connCount: 0, apps: [] }) },
    runHealthRound: async () => health,
    probe: async () => true,
    ping: async () => 5,
    TelemetryServiceClass: FakeTelemetryService,
    ...overrides,
  });
  return { calls, coordinator, setHealth(value) { health = value; } };
}

test('start/stop bind all telemetry to one current Engine generation', () => {
  const f = fixture();
  f.coordinator.start(7, CONTEXT_TOKEN);
  assert.equal(f.coordinator.current(7), true);
  assert.deepEqual(f.coordinator.service.starts, [7]);
  f.coordinator.service.options.emit({
    connCount: 1,
    apps: [],
    failedHealthTargetCount: 2,
    failedHealthTargets: ['internal-health.school.example'],
    tunnelHealth: 'internal-health.school.example',
    privateProfileState: true,
  }, 7);
  assert.equal(f.calls[0][1].connectedAt, 100);
  assert.equal(f.calls[0][1].failedHealthTargetCount, 2);
  assert.equal(f.calls[0][1].tunnelHealth, 'unknown');
  assert.equal('failedHealthTargets' in f.calls[0][1], false);
  assert.equal('privateProfileState' in f.calls[0][1], false);
  f.coordinator.stop();
  assert.equal(f.coordinator.current(7), false);
});

test('profile Gateway port and health targets drive telemetry without global defaults', async () => {
  const calls = [];
  const targets = [
    { host: 'one.example.test', port: 444 },
    { host: 'two.example.test', port: 445 },
  ];
  const f = fixture({
    gatewayPort: 8443,
    healthTargets: targets,
    ping: async (host, port) => { calls.push(['ping', host, port]); return 7; },
    runHealthRound: async (options) => {
      calls.push(['health', options.targets]);
      return { kind: 'healthy', failedTargets: [] };
    },
  });
  f.coordinator.start(7, CONTEXT_TOKEN);
  await f.coordinator.service.options.collectLatency();
  await f.coordinator.checkHealth(7);
  assert.deepEqual(calls, [
    ['ping', 'gateway.example.test', 8443],
    ['health', targets],
  ]);
});

test('healthy evidence resets failures while three total failures trigger one reconnect', async () => {
  const f = fixture();
  f.coordinator.start(7, CONTEXT_TOKEN);
  f.setHealth({ kind: 'failed', failedTargets: ['a', 'b'] });
  await f.coordinator.checkHealth(7);
  await f.coordinator.checkHealth(7);
  assert.equal(f.calls.some(([name]) => name === 'reconnect'), false);
  await f.coordinator.checkHealth(7);
  assert.deepEqual(f.calls.filter(([name]) => name === 'recovering' || name === 'reconnect'), [
    ['recovering', 7, CONTEXT_TOKEN], ['reconnect', 7, CONTEXT_TOKEN],
  ]);
  assert.equal(f.coordinator.probeFailures, 0);
  f.setHealth({ kind: 'healthy', failedTargets: [] });
  await f.coordinator.checkHealth(7);
  assert.equal(f.coordinator.probeFailures, 0);
});

test('disabled recovery and stale generations never restart the Engine', async () => {
  const disabled = fixture({ getAutoReconnect: () => false });
  disabled.coordinator.start(7, CONTEXT_TOKEN);
  disabled.setHealth({ kind: 'failed', failedTargets: [] });
  await disabled.coordinator.checkHealth(7);
  await disabled.coordinator.checkHealth(7);
  await disabled.coordinator.checkHealth(7);
  assert.equal(disabled.calls.length, 0);

  const stale = fixture({ isEngineCurrent: () => false });
  stale.coordinator.start(7, CONTEXT_TOKEN);
  assert.equal(await stale.coordinator.checkHealth(7), undefined);
});

test('an unreviewed custom Profile with no health targets performs no invented probe', async () => {
  const f = fixture({
    healthTargets: [],
    runHealthRound: async () => { throw new Error('health probe must stay disabled'); },
  });
  f.coordinator.start(7, CONTEXT_TOKEN);
  assert.deepEqual(await f.coordinator.checkHealth(7), { kind: 'unknown', failedTargets: [] });
  assert.equal(f.calls.some(([name]) => name === 'health'), false);
  assert.equal(f.calls.some(([name]) => name === 'reconnect'), false);
});

test('telemetry requires and forwards the exact active context token', async () => {
  const observed = [];
  const f = fixture({
    isEngineCurrent: (generation, token) => {
      observed.push([generation, token]);
      return token === CONTEXT_TOKEN;
    },
  });
  assert.throws(() => f.coordinator.start(7), /context token/u);
  f.coordinator.start(7, CONTEXT_TOKEN);
  assert.equal(f.coordinator.current(7), true);
  f.setHealth({ kind: 'failed', failedTargets: [] });
  await f.coordinator.checkHealth(7);
  assert.equal(observed.every(([, token]) => token === CONTEXT_TOKEN), true);
  f.coordinator.stop();
  assert.equal(f.coordinator.contextToken, null);
});

test('context invalidation during a health round cannot surface recovery or reconnect', async () => {
  let current = true;
  const f = fixture({
    isEngineCurrent: (_generation, token) => current && token === CONTEXT_TOKEN,
    runHealthRound: async () => {
      current = false;
      return { kind: 'failed', failedTargets: [] };
    },
  });
  f.coordinator.start(7, CONTEXT_TOKEN);
  f.coordinator.probeFailures = 2;
  assert.equal((await f.coordinator.checkHealth(7)).kind, 'stale');
  assert.equal(f.calls.some(([name]) => name === 'recovering' || name === 'reconnect'), false);
});

test('stop closes pending SOCKS probes before a delayed greeting can trigger CONNECT', async () => {
  const peers = [];
  let lateWrites = 0;
  const greeted = Promise.withResolvers();
  const server = net.createServer((socket) => {
    socket.on('error', (error) => assert.ok(['ECONNRESET', 'EPIPE'].includes(error.code)));
    socket.once('data', () => {
      peers.push(socket);
      socket.on('data', () => {
        lateWrites++;
        socket.end(Buffer.from([5, 0, 0, 1, 127, 0, 0, 1, 0, 80]));
      });
      if (peers.length === TEST_HEALTH_TARGETS.length) greeted.resolve();
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { coordinator } = fixture({
    getSocksPort: () => server.address().port,
    runHealthRound: undefined,
    probe: undefined,
  });
  try {
    coordinator.start(1, CONTEXT_TOKEN);
    const pending = coordinator.checkHealth(1);
    await greeted.promise;
    coordinator.stop();
    for (const peer of peers) peer.write(Buffer.from([5, 0]));
    assert.equal((await pending).kind, 'stale');
  } finally {
    coordinator.stop();
    await new Promise((resolve) => server.close(resolve));
  }
  assert.equal(lateWrites, 0);
});

test('restarting telemetry after a round resolves retires its failure before accounting', async () => {
  const { coordinator, calls } = fixture({
    probe: async () => false,
    runHealthRound(options) {
      const round = runConcurrentHealthRound(options);
      if (options.generation === 1) round.then(() => coordinator.start(2, {}));
      return round;
    },
  });
  coordinator.start(1, CONTEXT_TOKEN);
  const result = await coordinator.checkHealth(1);
  assert.equal(coordinator.probeFailures, 0);
  assert.equal(result.kind, 'stale');
  await coordinator.checkHealth(2);
  await coordinator.checkHealth(2);
  assert.deepEqual(calls, []);
  await coordinator.checkHealth(2);
  assert.deepEqual(calls.map(([name]) => name), ['recovering', 'reconnect']);
  coordinator.stop();
});

test('latency sockets release each abort listener on completion and stop', async () => {
  const server = net.createServer((socket) => socket.end());
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { coordinator } = fixture({
    gatewayHost: '127.0.0.1',
    gatewayPort: server.address().port,
    ping: tcpPing,
  });
  const controller = new AbortController();
  try {
    const ping = () => tcpPing('127.0.0.1', server.address().port, controller.signal);
    const completed = ping();
    assert.equal(getEventListeners(controller.signal, 'abort').length, 1);
    assert.equal(Number.isFinite(await completed), true);
    assert.equal(getEventListeners(controller.signal, 'abort').length, 0);
    controller.abort();
    assert.equal(await ping(), null);
    coordinator.start(1, CONTEXT_TOKEN);
    const pending = coordinator.service.options.collectLatency(1);
    coordinator.stop();
    assert.equal(await pending, null);
  } finally {
    coordinator.stop();
    await new Promise((resolve) => server.close(resolve));
  }
});

test('a failing recovery notification cannot permanently block later health checks', async () => {
  const { coordinator, setHealth } = fixture({
    onRecovering: () => { throw new Error('shell unavailable'); },
  });
  coordinator.start(1, CONTEXT_TOKEN);
  coordinator.probeFailures = 2;
  setHealth({ kind: 'tunnel-failure', failedTargets: [] });
  await assert.rejects(coordinator.checkHealth(1), /shell unavailable/u);
  setHealth({ kind: 'healthy', failedTargets: [] });
  assert.equal((await coordinator.checkHealth(1))?.kind, 'healthy');
  coordinator.stop();
});

test('a recovery notification that retires the run cannot launch a reconnect', async () => {
  const { coordinator, setHealth, calls } = fixture({
    onRecovering: () => coordinator.stop(),
  });
  coordinator.start(1, CONTEXT_TOKEN);
  coordinator.probeFailures = 2;
  setHealth({ kind: 'tunnel-failure', failedTargets: [] });
  await coordinator.checkHealth(1);
  assert.deepEqual(calls, []);
});

test('a context check cannot lend a replacement controller to retired health work', async () => {
  let replace = true;
  let probes = 0;
  const { coordinator } = fixture({
    isEngineCurrent: () => {
      if (replace) { replace = false; coordinator.start(1, {}); }
      return true;
    },
    runHealthRound: async () => { probes++; return { kind: 'healthy' }; },
  });
  coordinator.start(1, CONTEXT_TOKEN);
  assert.equal(await coordinator.checkHealth(1), undefined);
  assert.equal(probes, 0);
  assert.equal((await coordinator.checkHealth(1)).kind, 'healthy');
  assert.equal(probes, 1);
  coordinator.stop();
});
