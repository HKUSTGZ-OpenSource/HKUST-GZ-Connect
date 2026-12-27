'use strict';

const net = require('node:net');
const { AppConnectionEnumerator } = require('../../diagnostics/telemetry/app-connection-enumerator');
const { runConcurrentHealthRound, staleHealthRound } = require('../recovery/health-supervisor');
const { probeSocksConnect } = require('../recovery/socks-health');
const { TelemetryService } = require('./telemetry-service');
const { PROBE_TIMEOUT_MS, shouldRecover } = require('../recovery/tunnel-health');
const RENDERER_HEALTH_STATES = new Set([
  'unknown', 'healthy', 'site-failure', 'tunnel-failure', 'settings-unavailable', 'stale',
]);

function tcpPing(host, port, signal) {
  return new Promise((resolve) => {
    if (!host || signal?.aborted) return resolve(null);
    const started = process.hrtime.bigint();
    const socket = net.connect({ host, port });
    let settled = false;
    const done = (ok) => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener('abort', cancel);
      try { socket.destroy(); } catch {}
      resolve(ok ? Number(process.hrtime.bigint() - started) / 1e6 : null);
    };
    const cancel = () => done(false);
    signal?.addEventListener('abort', cancel, { once: true });
    socket.setTimeout(3000);
    socket.once('connect', () => done(true));
    socket.once('timeout', cancel);
    socket.once('error', cancel);
    socket.once('close', cancel);
  });
}

function validHealthTargets(value) {
  return Array.isArray(value) && (value.length === 0 || value.length >= 2) && value.every((target) => (
    target && typeof target.host === 'string' && target.host &&
    Number.isInteger(target.port) && target.port >= 1 && target.port <= 65535
  ));
}

function rendererTelemetrySnapshot(snapshot, connectedAt) {
  const failedHealthTargetCount = Number(snapshot?.failedHealthTargetCount);
  return {
    connectedAt,
    connCount: Math.max(0, Number(snapshot?.connCount) || 0),
    apps: Array.isArray(snapshot?.apps) ? snapshot.apps : [],
    latencyMs: Number.isFinite(snapshot?.latencyMs) ? snapshot.latencyMs : null,
    tunnelHealth: RENDERER_HEALTH_STATES.has(snapshot?.tunnelHealth)
      ? snapshot.tunnelHealth
      : 'unknown',
    failedHealthTargetCount: Number.isInteger(failedHealthTargetCount)
      ? Math.max(0, Math.min(8, failedHealthTargetCount))
      : 0,
  };
}

class ConnectionTelemetryCoordinator {
  constructor({
    appPid,
    gatewayHost,
    gatewayPort = 443,
    healthTargets = [],
    getSocksPort,
    getEnginePid,
    getProxyCredentials,
    isConnected,
    isEngineCurrent,
    isVisible,
    getConnectedAt,
    send,
    getAutoReconnect,
    isDesiredConnected,
    reconnect,
    onRecovering,
    enumerator = new AppConnectionEnumerator(),
    runHealthRound = runConcurrentHealthRound,
    probe = probeSocksConnect,
    ping = tcpPing,
    TelemetryServiceClass = TelemetryService,
  } = {}) {
    for (const dependency of [
      getSocksPort, getEnginePid, getProxyCredentials, isConnected,
      isEngineCurrent, isVisible, getConnectedAt, send, getAutoReconnect,
      isDesiredConnected, reconnect, onRecovering, runHealthRound, probe, ping,
      TelemetryServiceClass,
    ]) {
      if (typeof dependency !== 'function') {
        throw new TypeError('connection telemetry dependencies are incomplete');
      }
    }
    if (!Number.isInteger(appPid) || appPid <= 0 || typeof gatewayHost !== 'string' ||
        !Number.isInteger(gatewayPort) || gatewayPort < 1 || gatewayPort > 65535 ||
        !validHealthTargets(healthTargets) ||
        !enumerator || typeof enumerator.list !== 'function') {
      throw new TypeError('connection telemetry environment is incomplete');
    }
    Object.assign(this, {
      appPid, gatewayHost, gatewayPort,
      healthTargets: Object.freeze(healthTargets.map((target) => Object.freeze({ ...target }))),
      getSocksPort, getEnginePid, getProxyCredentials,
      isConnected, isEngineCurrent, isVisible, getConnectedAt, send,
      getAutoReconnect, isDesiredConnected, reconnect, onRecovering,
      enumerator, runHealthRound, probe, ping,
    });
    this.generation = null;
    this.contextToken = null;
    this.probeController = null;
    this.probeFailures = 0;
    this.recoveryInFlight = null;
    this.service = new TelemetryServiceClass({
      collectApps: () => this.enumerator.list({
        ports: [this.getSocksPort()],
        enginePid: this.getEnginePid(),
        appPid: this.appPid,
      }),
      collectLatency: () => this.ping(this.gatewayHost, this.gatewayPort, this.probeController.signal),
      collectHealth: (generation) => this.checkHealth(generation),
      emit: (snapshot, generation) => {
        if (this.current(generation)) {
          this.send(rendererTelemetrySnapshot(snapshot, this.getConnectedAt()));
        }
      },
      isVisible: this.isVisible,
      isGenerationCurrent: (generation) => this.current(generation),
    });
  }

  current(generation) {
    const controller = this.probeController;
    const token = this.contextToken;
    return controller !== null && this.generation === generation && this.isConnected() &&
      this.isEngineCurrent(generation, token) && controller === this.probeController;
  }

  start(generation, contextToken) {
    if (!contextToken || typeof contextToken !== 'object') {
      throw new TypeError('telemetry active context token is required');
    }
    this.stop();
    this.generation = generation;
    this.contextToken = contextToken;
    this.probeController = new AbortController();
    this.service.start(generation);
  }

  stop() {
    const controller = this.probeController;
    this.probeController = null;
    this.generation = null;
    this.contextToken = null;
    this.service.stop();
    this.probeFailures = 0;
    this.recoveryInFlight = null;
    controller?.abort();
  }

  async checkHealth(generation) {
    if (!this.current(generation) ||
        this.recoveryInFlight?.generation === generation) return undefined;
    if (this.healthTargets?.length === 0) {
      return { kind: 'unknown', failedTargets: [] };
    }
    const { signal } = this.probeController;
    const stillCurrent = () => !signal.aborted && this.current(generation);
    let proxyPort;
    try { proxyPort = Number(this.getSocksPort()); }
    catch { return { kind: 'settings-unavailable', failedTargets: [] }; }
    const result = await this.runHealthRound({
      generation,
      signal,
      isGenerationCurrent: (candidate) => this.current(candidate),
      probe: this.probe,
      proxyPort,
      proxyCredentials: this.getProxyCredentials(generation),
      targets: this.healthTargets,
      timeoutMs: PROBE_TIMEOUT_MS,
    });
    if (result.kind === 'stale' || !stillCurrent()) return staleHealthRound(generation);
    if (result.kind === 'healthy' || result.kind === 'site-failure') {
      this.probeFailures = 0;
      return result;
    }
    this.probeFailures += 1;
    let autoReconnect;
    try { autoReconnect = this.getAutoReconnect(); }
    catch { return { ...result, kind: 'settings-unavailable' }; }
    if (!shouldRecover({ failures: this.probeFailures, autoReconnect })) return result;
    if (!this.isDesiredConnected() || !stillCurrent()) return staleHealthRound(generation);
    const recovery = { generation, contextToken: this.contextToken };
    this.recoveryInFlight = recovery;
    try {
      this.onRecovering(generation, recovery.contextToken);
      if (!stillCurrent()) return staleHealthRound(generation);
      await this.reconnect(generation, recovery.contextToken);
    } finally {
      if (this.recoveryInFlight === recovery) {
        this.probeFailures = 0;
        this.recoveryInFlight = null;
      }
    }
    return result;
  }
}

module.exports = { ConnectionTelemetryCoordinator, rendererTelemetrySnapshot, tcpPing };
