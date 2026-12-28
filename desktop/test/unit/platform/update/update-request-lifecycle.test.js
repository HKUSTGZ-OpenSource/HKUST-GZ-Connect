'use strict';

const assert = require('node:assert/strict');
const { EventEmitter, getEventListeners } = require('node:events');
const fs = require('node:fs');
const https = require('node:https');
const test = require('node:test');
const vm = require('node:vm');
const { REPOSITORY_API_URL, REQUEST_TIMEOUT_MS } = require('../../../../lib/platform/update/update-check');

const source = fs.readFileSync(require.resolve('../../../../lib/platform/update/update-check'), 'utf8');
const owner = 'hkust-connect';
const name = 'HKUST-GZ-Connect';
const api = `https://api.github.com/repos/${owner}/${name}`;
const web = `https://github.com/${owner}/${name}`;
const repository = { id: 1279507615, name, full_name: `${owner}/${name}`, owner: { login: owner },
  private: false, visibility: 'public', archived: false, disabled: false,
  url: api, html_url: web, releases_url: `${api}/releases{/id}` };
const flush = () => new Promise(setImmediate);

function clock() {
  let now = 0;
  const pending = new Map();
  return {
    pending,
    setTimeout(callback, delay) {
      const timer = { at: now + delay, callback };
      pending.set(timer, timer);
      return timer;
    },
    clearTimeout(timer) { pending.delete(timer); },
    advance(ms) {
      now += ms;
      for (const timer of [...pending.values()]) {
        if (timer.at <= now && pending.delete(timer)) timer.callback();
      }
    },
  };
}

function loadAdapter(get, time) {
  const module = { exports: {} };
  vm.runInNewContext(source, {
    module, AbortController, setTimeout: time.setTimeout, clearTimeout: time.clearTimeout,
    setInterval, clearInterval,
    require: dependency => { assert.equal(dependency, 'https'); return { get }; },
  });
  return module.exports.checkForUpdate;
}

function observe(promise) {
  const result = { settled: false };
  promise.then(value => { result.settled = true; result.value = value; });
  return result;
}

function fixture({ onGet } = {}) {
  const time = clock(), controller = new AbortController(), requests = [];
  const check = loadAdapter((url, options, callback) => {
    const request = new EventEmitter();
    request.destroyed = false;
    // No native error is emitted: settlement must not depend on socket delivery.
    request.destroy = () => { request.destroyed = true; return request; };
    requests.push({ request, url, options, callback });
    onGet?.(controller);
    return request;
  }, time);
  return {
    time, controller, requests,
    start: (version = '2.0.3') => check(version, undefined, { signal: controller.signal }),
    respond(index = 0, statusCode = 200) {
      const response = new EventEmitter();
      response.statusCode = statusCode;
      response.setEncoding = encoding => assert.equal(encoding, 'utf8');
      response.resume = () => {};
      response.destroyed = false;
      response.destroy = () => { response.destroyed = true; return response; };
      requests[index].callback(response);
      return response;
    },
  };
}

function reply(response, value) {
  response.emit('data', JSON.stringify(value));
  response.emit('end');
}

function assertClean(f) {
  assert.equal(f.time.pending.size, 0, 'all owned deadlines are cancelled');
  assert.equal(getEventListeners(f.controller.signal, 'abort').length, 0, 'owned abort listener is removed');
  for (const { request } of f.requests) {
    assert.equal(request.listenerCount('timeout'), 0, 'idle timeout callback is retired');
    assert.doesNotThrow(() => request.emit('error', new Error('synthetic late request error')));
  }
}

test('default request deadline settles without a socket or native error', async () => {
  const f = fixture(), outcome = observe(f.start());
  assert.equal(f.requests[0].url, REPOSITORY_API_URL);
  assert.equal(f.requests[0].options.timeout, REQUEST_TIMEOUT_MS);
  assert.equal(f.requests[0].options.signal, f.controller.signal);
  assert.deepEqual(JSON.parse(JSON.stringify(f.requests[0].options.headers)), {
    'User-Agent': 'hkustgzconnect-update-check', Accept: 'application/vnd.github+json',
  });
  f.time.advance(REQUEST_TIMEOUT_MS - 1); await flush();
  assert.equal(outcome.settled, false);
  f.time.advance(1); await flush();
  assert.equal(outcome.settled, true);
  assert.equal(outcome.value, null);
  assert.equal(f.requests[0].request.destroyed, true);
  const late = f.respond();
  assert.equal(late.destroyed, true, 'a late response is retired before consuming data');
  assert.equal(late.listenerCount('data'), 0);
  reply(late, repository); await flush();
  assert.equal(f.requests.length, 1, 'late identity cannot start a release request');
  assert.doesNotThrow(() => late.emit('error', new Error('synthetic late response error')));
  assertClean(f);
});

test('default request progress cannot extend its total response deadline', async () => {
  const f = fixture(), outcome = observe(f.start());
  f.time.advance(4000);
  const response = f.respond();
  response.emit('data', '{"id":');
  f.time.advance(3999); response.emit('data', '1279507615'); await flush();
  assert.equal(outcome.settled, false);
  f.time.advance(1); await flush();
  assert.equal(outcome.settled, true);
  assert.equal(outcome.value, null);
  assert.equal(response.destroyed, true);
  assert.equal(response.listenerCount('data'), 0);
  assert.equal(response.listenerCount('end'), 0);
  assertClean(f);
});

for (const duringGet of [false, true]) {
  test(`default request abort settles and destroys before native error (during get: ${duringGet})`, async () => {
    const f = fixture({ onGet: duringGet ? controller => controller.abort() : undefined });
    const outcome = observe(f.start());
    if (!duringGet) f.controller.abort();
    await flush();
    assert.equal(outcome.settled, true);
    assert.equal(outcome.value, null);
    assert.equal(f.requests[0].request.destroyed, true);
    assertClean(f);
  });
}

test('identity and release each retain their own 8000ms request budget', async () => {
  const f = fixture(), outcome = observe(f.start());
  f.time.advance(REQUEST_TIMEOUT_MS - 1);
  reply(f.respond(), repository); await flush();
  assert.equal(f.requests.length, 2);
  assert.equal(f.requests[1].url, `${api}/releases/latest`);
  f.time.advance(REQUEST_TIMEOUT_MS - 1); await flush();
  assert.equal(outcome.settled, false);
  const release = f.respond(1);
  reply(release, { tag_name: 'v2.0.4', html_url: `${web}/releases/tag/v2.0.4` }); await flush();
  assert.equal(outcome.settled, true);
  assert.equal(outcome.value.updateAvailable, true);
  assert.equal(outcome.value.url, `${web}/releases/tag/v2.0.4`);
  assertClean(f);
  assert.doesNotThrow(() => release.emit('error', new Error('late completed response')));
  f.time.advance(REQUEST_TIMEOUT_MS);
  assert.equal(f.requests.every(({ request }) => !request.destroyed), true, 'success leaves no late destroy timer');
});

for (const version of ['2.0.3', '2.0.3-beta.1']) {
  test(`release-stage deadline cannot issue a URL for ${version}`, async () => {
    const f = fixture(), outcome = observe(f.start(version));
    reply(f.respond(), repository); await flush();
    assert.equal(f.requests.length, 2);
    f.time.advance(REQUEST_TIMEOUT_MS); await flush();
    assert.equal(outcome.settled, true);
    assert.equal(outcome.value, null);
    assert.equal(f.requests[1].request.destroyed, true);
    assertClean(f);
  });
}

for (const failure of ['http', 'json', 'size', 'request-error', 'response-error', 'idle-timeout']) {
  test(`default request ${failure} settles and retires owned work`, async () => {
    const f = fixture(), outcome = observe(f.start());
    let response;
    if (failure === 'request-error') f.requests[0].request.emit('error', new Error('synthetic request failure'));
    else if (failure === 'idle-timeout') f.requests[0].request.emit('timeout');
    else {
      response = f.respond(0, failure === 'http' ? 403 : 200);
      if (failure === 'json') { response.emit('data', '{'); response.emit('end'); }
      if (failure === 'size') response.emit('data', 'x'.repeat(1024 * 1024 + 1));
      if (failure === 'response-error') response.emit('error', new Error('synthetic response failure'));
    }
    await flush();
    assert.equal(outcome.settled, true);
    assert.equal(outcome.value, null);
    assert.equal(f.requests[0].request.destroyed, true);
    if (response) {
      assert.equal(response.destroyed, true);
      assert.doesNotThrow(() => response.emit('error', new Error('late failed response')));
    }
    assertClean(f);
  });
}

test('a synchronous default transport failure leaves no deadline or abort listener', async () => {
  const time = clock(), controller = new AbortController();
  const check = loadAdapter(() => { throw new Error('synthetic setup failure'); }, time);
  assert.equal(await check('2.0.3', undefined, { signal: controller.signal }), null);
  assert.equal(time.pending.size, 0);
  assert.equal(getEventListeners(controller.signal, 'abort').length, 0);
});

for (const terminal of ['abort', 'deadline']) {
  test(`native pending Agent request settles on ${terminal} before socket delivery`, { timeout: REQUEST_TIMEOUT_MS }, async () => {
    const time = clock(), controller = new AbortController();
    const agent = new https.Agent({ keepAlive: false });
    let completeConnection, request;
    // The native Agent never creates a socket or runs DNS; its callback is held
    // to exercise real ClientRequest cancellation before socket assignment.
    agent.createConnection = (_options, callback) => { completeConnection = callback; };
    const check = loadAdapter((_url, options, callback) => {
      request = https.get('https://pending-connection.invalid/', { ...options, agent }, callback);
      return request;
    }, time);
    const pending = check('2.0.3', undefined, { signal: controller.signal });
    const outcome = observe(pending);
    try {
      if (terminal === 'abort') controller.abort();
      else time.advance(REQUEST_TIMEOUT_MS);
      await flush();
      assert.equal(request.socket, null);
      assert.equal(outcome.settled, true, 'does not wait for the delayed native error');
      assert.equal(outcome.value, null);
      assert.equal(request.destroyed, true);
      assert.equal(time.pending.size, 0);
    } finally {
      completeConnection(new Error('synthetic connection cleanup'));
      await pending;
      agent.destroy();
    }
  });
}
