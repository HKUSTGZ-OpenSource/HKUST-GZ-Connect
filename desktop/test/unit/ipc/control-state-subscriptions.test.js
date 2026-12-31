'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function fixture() {
  const ipcRenderer = new EventEmitter(); let api;
  vm.runInNewContext(fs.readFileSync(path.resolve(__dirname, '../../../preload.js'), 'utf8'), {
    require: name => {
      assert.equal(name, 'electron');
      return { ipcRenderer, contextBridge:{ exposeInMainWorld(name, value) { assert.equal(name, 'api'); api = value; } } };
    },
  });
  return { api, ipcRenderer };
}

test('status and telemetry preserve channel payloads and remove exactly their own listeners', () => {
  const { api, ipcRenderer } = fixture(), event = { sender:'synthetic-event' };
  for (const [method, channel] of [['onStatus','status'], ['onTelemetry','telemetry']]) {
    const calls = [], foreign = () => {}; ipcRenderer.on(channel, foreign);
    const stop = api[method]((...args) => calls.push(args));
    const payload = { synthetic:channel }; ipcRenderer.emit(channel, event, payload);
    assert.deepEqual(calls, [[payload]], 'the Electron event is not a Renderer argument');
    assert.equal(typeof stop, 'function'); stop();
    assert.deepEqual(ipcRenderer.listeners(channel), [foreign]);
    ipcRenderer.emit(channel, event, { retired:true }); assert.equal(calls.length, 1);
  }
});

test('idempotent unsubscription fences already captured listener closures and cannot remove another subscription', () => {
  const { api, ipcRenderer } = fixture();
  for (const [method, channel] of [['onStatus','status'], ['onTelemetry','telemetry']]) {
    let first = 0, second = 0;
    const stopFirst = api[method](() => first++), captured = ipcRenderer.listeners(channel)[0];
    const stopSecond = api[method](() => second++);
    stopFirst(); stopFirst(); captured({}, {});
    ipcRenderer.emit(channel, {}, {}); assert.equal(first, 0); assert.equal(second, 1);
    stopSecond(); assert.equal(ipcRenderer.listenerCount(channel), 0);
  }
});

test('invalid callback registration is inert and still returns a safe cancellation function', () => {
  const { api, ipcRenderer } = fixture();
  for (const [method, channel] of [['onStatus','status'], ['onTelemetry','telemetry']]) {
    for (const invalid of [undefined, null, 'callback', {}]) {
      const stop = api[method](invalid); assert.equal(typeof stop, 'function'); stop(); stop();
      assert.equal(ipcRenderer.listenerCount(channel), 0);
    }
  }
});
