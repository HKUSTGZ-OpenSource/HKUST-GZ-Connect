'use strict';

function staleHealthRound(generation) {
  return { kind: 'stale', generation, succeededTargets: [], failedTargets: [] };
}

function healthDeadline(signal, setTimeoutFn, clearTimeoutFn, timeoutMs) {
  const round = new AbortController();
  const { promise, resolve } = Promise.withResolvers();
  const cancel = () => {
    round.abort();
    resolve();
  };
  const timer = setTimeoutFn(cancel, Math.max(1, timeoutMs));
  timer?.unref?.();
  // Timer setup may retire the owner before the listener is attached.
  if (signal?.aborted) cancel();
  else signal?.addEventListener('abort', cancel, { once: true });
  return {
    cancel,
    promise,
    signal: round.signal,
    clear() {
      signal?.removeEventListener('abort', cancel);
      clearTimeoutFn(timer);
    },
  };
}

async function runConcurrentHealthRound({
  generation,
  signal,
  isGenerationCurrent,
  probe,
  proxyPort,
  proxyHost = '127.0.0.1',
  proxyCredentials = null,
  targets,
  timeoutMs,
  setTimeoutFn = setTimeout,
  clearTimeoutFn = clearTimeout,
} = {}) {
  if (!Number.isInteger(generation) || typeof isGenerationCurrent !== 'function' ||
      typeof probe !== 'function' || !Array.isArray(targets) || targets.length < 2 ||
      !Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new TypeError('invalid health round options');
  }

  if (signal?.aborted || !isGenerationCurrent(generation)) return staleHealthRound(generation);

  // The round owns a shared deadline. Retiring the generation cancels the
  // same sockets but must never count as evidence of a tunnel failure.
  const deadline = healthDeadline(signal, setTimeoutFn, clearTimeoutFn, timeoutMs);
  const values = targets.map(() => null);
  const attempts = targets.map(async (target, index) => {
    // The caller can retire a just-scheduled round before any socket opens.
    await Promise.resolve();
    if (deadline.signal.aborted || !isGenerationCurrent(generation)) return;
    try {
      const value = await probe({
        proxyHost,
        proxyPort,
        proxyCredentials,
        targetHost: target.host,
        targetPort: target.port,
        timeoutMs,
        signal: deadline.signal,
      });
      if (!deadline.signal.aborted) values[index] = Boolean(value);
    } catch {
      values[index] = false;
    }
  });

  try {
    await Promise.race([Promise.all(attempts), deadline.promise]);
  } catch (error) {
    deadline.cancel();
    throw error;
  } finally {
    deadline.clear();
  }

  if (signal?.aborted || !isGenerationCurrent(generation)) return staleHealthRound(generation);

  const succeededTargets = [];
  const failedTargets = [];
  targets.forEach((target, index) => {
    // An unresolved target at the shared deadline counts as failed. A target
    // that already succeeded remains evidence that the tunnel is alive.
    (values[index] === true ? succeededTargets : failedTargets).push(target.host);
  });

  if (succeededTargets.length === targets.length) {
    return { kind: 'healthy', generation, succeededTargets, failedTargets };
  }
  if (succeededTargets.length > 0) {
    return { kind: 'site-failure', generation, succeededTargets, failedTargets };
  }
  return {
    kind: 'tunnel-failure',
    generation,
    succeededTargets,
    failedTargets,
    deadlineExpired: deadline.signal.aborted,
  };
}

module.exports = { runConcurrentHealthRound, staleHealthRound };
