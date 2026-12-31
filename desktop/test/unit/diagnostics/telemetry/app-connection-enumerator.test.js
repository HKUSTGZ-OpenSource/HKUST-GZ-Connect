'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const {
  AppConnectionEnumerator,
} = require('../../../../lib/diagnostics/telemetry/app-connection-enumerator');

test('diagnostic service exposes only its typed enumerator, not command or parser helpers', () => {
  assert.deepEqual(Object.keys(require('../../../../lib/diagnostics/telemetry/app-connection-enumerator')),
    ['AppConnectionEnumerator']);
});

test('lsof parsing counts only exact loopback SOCKS ports and excludes app-owned pids', async () => {
  const output = [
    'p101', 'cChrome', 'n127.0.0.1:50000->127.0.0.1:6180',
    'n127.0.0.1:50001->127.0.0.1:1080',
    'p202', 'chkustgzconnect', 'n127.0.0.1:50002->127.0.0.1:6180',
  ].join('\n');
  const enumerator = new AppConnectionEnumerator({
    platform: 'darwin', run: async (command) => command === 'lsof' ? output : '',
  });
  const parsed = await enumerator.list({ ports: [6180], enginePid: 202, appPid: 2 });
  assert.equal(parsed.connCount, 1);
  assert.deepEqual(parsed.apps.map(({ pid, count }) => [pid, count]), [[101, 1]]);
});

test('macOS enumeration invokes lsof with the exact SOCKS port selector', async () => {
  const calls = [];
  const enumerator = new AppConnectionEnumerator({
    platform: 'darwin',
    run: async (command, args) => {
      calls.push([command, args]);
      if (command === 'lsof') {
        return 'p101\ncChrome\nn127.0.0.1:50000->127.0.0.1:6180\n';
      }
      return '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome\n';
    },
  });
  const result = await enumerator.list({ ports: [6180], enginePid: 1, appPid: 2 });
  assert.deepEqual(calls[0], [
    'lsof', ['-nP', '-iTCP@127.0.0.1:6180', '-sTCP:ESTABLISHED', '-F', 'pcn'],
  ]);
  assert.deepEqual(result, {
    connCount: 1,
    apps: [{ pid: 101, name: 'Google Chrome', count: 1 }],
  });
});

test('Windows JSON parsing is bounded to valid non-app processes', async () => {
  const output = JSON.stringify([
    { Pid: 100, Name: 'msedge', Count: 2 },
    { Pid: 200, Name: 'hkustgzconnect', Count: 3 },
  ]);
  const enumerator = new AppConnectionEnumerator({ platform: 'win32', run: async () => output });
  assert.deepEqual(await enumerator.list({ ports: [6180], appPid: 200 }), {
    connCount: 2,
    apps: [{ pid: 100, name: 'Microsoft Edge', count: 2 }],
  });
  const malformed = new AppConnectionEnumerator({ platform: 'win32', run: async () => 'not json' });
  assert.deepEqual(await malformed.list({ ports: [6180] }), { connCount: 0, apps: [] });
});

test('friendly names do not label generic Electron helpers as VS Code', async () => {
  for (const [name, expected] of [
    ['Code Helper (Renderer)', 'VS Code'],
    ['Electron Helper', 'Electron Helper'],
    ['hkustgzconnect Helper', 'HKUST(GZ) Connect'],
  ]) {
    const enumerator = new AppConnectionEnumerator({
      platform: 'win32', run: async () => JSON.stringify([{ Pid: 101, Name: name, Count: 1 }]),
    });
    const result = await enumerator.list({ ports: [6180], appPid: 2 });
    assert.equal(result.apps[0].name, expected);
  }
});
