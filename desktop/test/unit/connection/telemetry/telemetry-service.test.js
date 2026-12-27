'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const {
  HIDDEN_PUMP_MS,
  TelemetryService,
  VISIBLE_PUMP_MS,
} = require('../../../../lib/connection/telemetry/telemetry-service');

function flush() {
  return new Promise((resolve) => setImmediate(resolve));
}

test('visible telemetry collects app usage but hidden telemetry stops process enumeration', async () => {
  let visible = true;
  let now = 0;
  let appsCalls = 0;
  const timers = [];
  const emissions = [];
  const service = new TelemetryService({
    collectApps: async () => { appsCalls += 1; return { connCount: 2, apps: [{ name: 'SSH' }] }; },
    collectLatency: async () => 12,
    collectHealth: async () => ({
      kind: 'site-failure',
      failedTargets: ['internal-health.school.example'],
    }),
    emit: (snapshot) => emissions.push(snapshot),
    isVisible: () => visible,
    isGenerationCurrent: (generation) => generation === 7,
    now: () => now,
    setTimeoutFn: (callback, delay) => {
      const timer = { callback, delay, unref() {} };
      timers.push(timer);
      return timer;
    },
    clearTimeoutFn: () => {},
  });
  service.start(7);
  await flush();
  assert.equal(appsCalls, 1);
  assert.equal(emissions.at(-1).connCount, 2);
  assert.equal(emissions.at(-1).failedHealthTargetCount, 1);
  assert.equal('failedHealthTargets' in emissions.at(-1), false);
  assert.equal(JSON.stringify(emissions.at(-1)).includes('internal-health.school.example'), false);
  assert.equal(timers.at(-1).delay, VISIBLE_PUMP_MS);

  visible = false;
  now = 40_000;
  timers.at(-1).callback();
  await flush();
  assert.equal(appsCalls, 1, 'hidden window must not enumerate processes');
  assert.equal(timers.at(-1).delay, HIDDEN_PUMP_MS);
  service.stop();
});

test('stopping invalidates an in-flight collector before it can emit stale state', async () => {
  let resolveApps;
  const emissions = [];
  const service = new TelemetryService({
    collectApps: () => new Promise((resolve) => { resolveApps = resolve; }),
    collectLatency: async () => null,
    collectHealth: async () => ({ kind: 'healthy', failedTargets: [] }),
    emit: (snapshot) => emissions.push(snapshot),
    isVisible: () => true,
    isGenerationCurrent: () => true,
    setTimeoutFn: () => ({ unref() {} }),
    clearTimeoutFn: () => {},
  });
  service.start(3);
  await flush();
  service.stop();
  resolveApps({ connCount: 99, apps: [{ name: 'stale' }] });
  await flush();
  assert.deepEqual(emissions, []);
});

test('a slow health probe never blocks latency pumps or their retry timer', async () => {
  let now = 0;
  let resolveHealth;
  let healthCalls = 0;
  let latencyCalls = 0;
  const timers = [];
  const emissions = [];
  const service = new TelemetryService({
    collectApps: async () => ({ connCount: 0, apps: [] }),
    collectLatency: async () => { latencyCalls += 1; return 7; },
    collectHealth: () => {
      healthCalls += 1;
      return new Promise((resolve) => { resolveHealth = resolve; });
    },
    emit: (snapshot) => emissions.push(snapshot),
    isVisible: () => true,
    isGenerationCurrent: () => true,
    now: () => now,
    setTimeoutFn: (callback, delay) => {
      const timer = { callback, delay, unref() {} };
      timers.push(timer);
      return timer;
    },
    clearTimeoutFn: () => {},
  });
  service.start(4);
  await flush();
  assert.equal(healthCalls, 1);
  assert.equal(latencyCalls, 1);
  assert.equal(timers.length, 1, 'the normal pump schedules while health remains pending');

  now = VISIBLE_PUMP_MS;
  timers[0].callback();
  await flush();
  assert.equal(healthCalls, 1, 'an in-flight health round is single-flight');
  assert.equal(timers.length, 2, 'a second pump schedules without awaiting health');

  resolveHealth({ kind: 'healthy', failedTargets: [] });
  await flush();
  assert.equal(emissions.at(-1).tunnelHealth, 'healthy');
  service.stop();
});

test('collector failures are reported without becoming unhandled rejections', async () => {
  const failure = new Error('telemetry unavailable');
  const reported = [];
  const timers = [];
  const service = new TelemetryService({
    collectApps: async () => { throw failure; },
    emit: () => {},
    isVisible: () => true,
    isGenerationCurrent: (generation) => generation === 9,
    onError: (error, generation) => reported.push({ error, generation }),
    setTimeoutFn: (callback, delay) => {
      const timer = { callback, delay, unref() {} };
      timers.push(timer);
      return timer;
    },
    clearTimeoutFn: () => {},
  });

  service.start(9);
  await flush();
  await flush();

  assert.deepEqual(reported, [{ error: failure, generation: 9 }]);
  assert.equal(service.lastError, failure);
  assert.equal(timers.length, 1, 'a failed sample must retain the bounded retry schedule');
  service.stop();
});

test('an already queued timer from a previous run cannot orphan the replacement timer', async () => {
  const pending = new Set();
  const service = new TelemetryService({
    setTimeoutFn: (callback) => { pending.add(callback); return callback; },
    clearTimeoutFn: (callback) => pending.delete(callback),
  });
  service.start(1);
  await flush();
  const [retired] = pending;
  service.start(1);
  await flush();
  assert.equal(pending.size, 1);
  retired();
  await flush();
  assert.equal(pending.size, 1);
  service.stop();
  assert.equal(pending.size, 0);
});

test('restarting during the scheduling visibility check preserves the new run cadence', async () => {
  const timers = new Set();
  const emitted = [];
  let checks = 0;
  const service = new TelemetryService({
    isVisible: () => {
      if (++checks === 2) service.start(2);
      return true;
    },
    emit: (_snapshot, generation) => emitted.push(generation),
    setTimeoutFn: (callback) => { timers.add(callback); return callback; },
    clearTimeoutFn: (callback) => timers.delete(callback),
  });
  service.start(1);
  await flush();
  assert.equal(timers.size, 1);
  const [tick] = timers;
  timers.delete(tick);
  tick();
  await flush();
  assert.deepEqual(emitted, [1, 2, 2]);
  assert.equal(timers.size, 1);
  service.stop();
  assert.equal(timers.size, 0);
});

test('stopping during scheduling leaves no timer behind', async () => {
  for (const phase of ['visibility', 'allocation', 'unref']) {
    const timers = new Set();
    let checks = 0;
    const service = new TelemetryService({
      isVisible: () => {
        if (++checks === 2 && phase === 'visibility') service.stop();
        return true;
      },
      setTimeoutFn: () => {
        const timer = { unref() { if (phase === 'unref') service.stop(); } };
        timers.add(timer);
        if (phase === 'allocation') service.stop();
        return timer;
      },
      clearTimeoutFn: (timer) => timers.delete(timer),
    });
    service.start(1);
    await flush();
    assert.equal(service.generation, null, phase);
    assert.equal(timers.size, 0, phase);
  }
});

test('a retired collector failure cannot overwrite the new run or report its old error', async () => {
  const old = Promise.withResolvers();
  const next = Promise.withResolvers();
  const reports = [];
  const service = new TelemetryService({
    collectApps: (generation) => generation === 1 ? old.promise : next.promise,
    onError: (_error, generation) => reports.push(generation),
    setTimeoutFn: () => ({}),
    clearTimeoutFn: () => {},
  });
  service.start(1);
  await flush();
  service.start(2);
  await flush();
  const busy = service.busy;
  old.reject(new Error('retired collector'));
  await flush();
  assert.ok(busy);
  assert.equal(service.busy, busy);
  assert.equal(service.lastError, null);
  assert.deepEqual(reports, []);
  next.resolve({ connCount: 2, apps: [] });
  await flush();
  assert.equal(service.snapshot.connCount, 2);
  service.stop();
});

test('a run retired during emission cannot start its queued health collector', async () => {
  const launched = [];
  let restart = true;
  const service = new TelemetryService({
    collectHealth: (generation) => launched.push(generation),
    emit: () => {
      if (!restart) return;
      restart = false;
      service.start(1);
    },
    setTimeoutFn: () => ({}),
    clearTimeoutFn: () => {},
  });
  service.start(1);
  await flush();
  assert.deepEqual(launched, [1]);
  service.stop();
});

test('health emission errors are reported once and release the active collector', async () => {
  const failure = new Error('synthetic unavailable renderer');
  const reports = [];
  const service = new TelemetryService({
    collectHealth: async () => ({ kind: 'healthy', failedTargets: [] }),
    emit: (snapshot) => { if (snapshot.tunnelHealth === 'healthy') throw failure; },
    onError: (error, generation) => reports.push([error, generation]),
    setTimeoutFn: () => ({}),
    clearTimeoutFn: () => {},
  });
  service.start(1);
  await flush();
  assert.deepEqual(reports, [[failure, 1]]);
  assert.equal(service.healthInFlight, null);
  service.stop();
});

test('restart during the first generation, visibility or clock check retires the old pump', async () => {
  for (const hook of ['generation', 'visibility', 'clock']) {
    const launches = [];
    let replaced = false;
    const restart = phase => {
      if (replaced || phase !== hook) return;
      replaced = true;
      service.start(2);
    };
    const service = new TelemetryService({
      isGenerationCurrent: () => { restart('generation'); return true; },
      isVisible: () => { restart('visibility'); return false; },
      now: () => { restart('clock'); return 1; },
      collectLatency: generation => { launches.push(generation); return 5; },
      setTimeoutFn: () => ({}),
      clearTimeoutFn: () => {},
    });
    service.start(1);
    await flush();
    service.stop();
    assert.deepEqual(launches, [2], hook);
  }
});
