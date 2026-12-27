'use strict';

const VISIBLE_PUMP_MS = 2_500;
const HIDDEN_PUMP_MS = 10_000;
const VISIBLE_APP_REFRESH_MS = 7_500;
const VISIBLE_LATENCY_REFRESH_MS = 5_000;
const HIDDEN_LATENCY_REFRESH_MS = 30_000;
const VISIBLE_HEALTH_REFRESH_MS = 10_000;
const HIDDEN_HEALTH_REFRESH_MS = 30_000;

class TelemetryService {
  constructor({
    collectApps,
    collectLatency,
    collectHealth,
    emit,
    isVisible,
    isGenerationCurrent,
    onError,
    setTimeoutFn = setTimeout,
    clearTimeoutFn = clearTimeout,
    now = Date.now,
  } = {}) {
    this.collectApps = collectApps;
    this.collectLatency = collectLatency;
    this.collectHealth = collectHealth;
    this.emit = emit;
    this.isVisible = typeof isVisible === 'function' ? isVisible : () => true;
    this.isGenerationCurrent = isGenerationCurrent;
    this.onError = typeof onError === 'function' ? onError : null;
    this.setTimeoutFn = setTimeoutFn;
    this.clearTimeoutFn = clearTimeoutFn;
    this.now = now;
    this.runId = 0;
    this.resetRun();
  }

  resetRun() {
    this.timerRecord = null;
    this.generation = null;
    this.busy = null;
    this.healthInFlight = null;
    this.lastAppsAt = -Infinity;
    this.lastLatencyAt = -Infinity;
    this.lastHealthAt = -Infinity;
    this.lastError = null;
    this.snapshot = {
      connCount: 0,
      apps: [],
      latencyMs: null,
      tunnelHealth: 'unknown',
      failedHealthTargetCount: 0,
    };
  }

  current(runId, generation) {
    if (runId !== this.runId || generation !== this.generation) return false;
    if (typeof this.isGenerationCurrent === 'function' && !this.isGenerationCurrent(generation)) return false;
    return runId === this.runId;
  }

  start(generation) {
    this.stop();
    this.generation = generation;
    this.launchPump(this.runId, generation);
  }

  launchPump(runId, generation) {
    Promise.resolve().then(() => this.pump(runId, generation)).catch((error) => {
      this.reportError(error, runId, generation);
    });
  }

  reportError(error, runId, generation) {
    try {
      if (!this.current(runId, generation)) return;
      this.lastError = error;
      this.onError?.(error, generation);
    } catch {}
  }

  emitSnapshot(generation) {
    if (typeof this.emit === 'function') {
      this.emit({ ...this.snapshot, apps: [...this.snapshot.apps] }, generation);
    }
  }

  launchHealth(runId, generation, timestamp) {
    if (this.healthInFlight || typeof this.collectHealth !== 'function') return;
    const record = { runId, generation };
    this.healthInFlight = record;
    // Mark the attempt at launch so a slow probe cannot be duplicated by the
    // normal telemetry cadence. The probe owns its own bounded deadline.
    this.lastHealthAt = timestamp;
    Promise.resolve().then(async () => {
      if (!this.current(runId, generation)) return;
      const health = await this.collectHealth(generation);
      if (!this.current(runId, generation) || this.healthInFlight !== record) return;
      if (health && typeof health.kind === 'string') {
        this.snapshot.tunnelHealth = health.kind;
        this.snapshot.failedHealthTargetCount = Array.isArray(health.failedTargets)
          ? Math.min(8, health.failedTargets.length)
          : 0;
      }
      this.emitSnapshot(generation);
    }).catch((error) => {
      this.reportError(error, runId, generation);
    }).finally(() => {
      if (this.healthInFlight === record) this.healthInFlight = null;
    });
  }

  schedule(runId, generation) {
    if (!this.current(runId, generation) || this.timerRecord) return;
    // Visibility and timer hooks can synchronously retire this run.
    const delay = this.isVisible() ? VISIBLE_PUMP_MS : HIDDEN_PUMP_MS;
    if (runId !== this.runId) return;
    const record = { timer: null };
    record.timer = this.setTimeoutFn(() => {
      if (this.timerRecord !== record) return;
      this.timerRecord = null;
      this.launchPump(runId, generation);
    }, delay);
    if (runId !== this.runId) {
      this.clearTimeoutFn(record.timer);
      return;
    }
    this.timerRecord = record;
    record.timer?.unref?.();
  }

  async pump(runId, generation) {
    if (!this.current(runId, generation)) return;
    if (this.busy) {
      this.schedule(runId, generation);
      return;
    }
    const busyRecord = { runId, generation };
    this.busy = busyRecord;
    try {
      const visible = Boolean(this.isVisible());
      const timestamp = this.now();
      if (this.busy !== busyRecord) return;
      // Process enumeration is a user-facing control-tower feature. Stop it
      // entirely while the window is hidden instead of polling from the tray.
      if (visible && typeof this.collectApps === 'function' &&
          timestamp - this.lastAppsAt >= VISIBLE_APP_REFRESH_MS) {
        const apps = await this.collectApps(generation);
        if (!this.current(runId, generation)) return;
        this.snapshot.connCount = Math.max(0, Number(apps?.connCount) || 0);
        this.snapshot.apps = Array.isArray(apps?.apps) ? apps.apps : [];
        this.lastAppsAt = timestamp;
      }

      const latencyInterval = visible ? VISIBLE_LATENCY_REFRESH_MS : HIDDEN_LATENCY_REFRESH_MS;
      if (typeof this.collectLatency === 'function' &&
          timestamp - this.lastLatencyAt >= latencyInterval) {
        const latency = await this.collectLatency(generation);
        if (!this.current(runId, generation)) return;
        this.snapshot.latencyMs = Number.isFinite(latency) ? latency : null;
        this.lastLatencyAt = timestamp;
      }

      const healthInterval = visible ? VISIBLE_HEALTH_REFRESH_MS : HIDDEN_HEALTH_REFRESH_MS;
      if (typeof this.collectHealth === 'function' &&
          timestamp - this.lastHealthAt >= healthInterval) {
        this.launchHealth(runId, generation, timestamp);
      }

      if (this.current(runId, generation)) this.emitSnapshot(generation);
    } finally {
      if (this.busy === busyRecord) {
        this.busy = null;
        this.schedule(runId, generation);
      }
    }
  }

  stop() {
    const record = this.timerRecord;
    this.runId += 1;
    this.resetRun();
    if (record) this.clearTimeoutFn(record.timer);
  }
}

module.exports = {
  HIDDEN_HEALTH_REFRESH_MS,
  HIDDEN_LATENCY_REFRESH_MS,
  HIDDEN_PUMP_MS,
  TelemetryService,
  VISIBLE_APP_REFRESH_MS,
  VISIBLE_HEALTH_REFRESH_MS,
  VISIBLE_LATENCY_REFRESH_MS,
  VISIBLE_PUMP_MS,
};
