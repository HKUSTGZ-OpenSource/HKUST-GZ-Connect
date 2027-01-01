'use strict';

const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const path = require('node:path');
const test = require('node:test');
const { promisify } = require('node:util');

const execute = promisify(execFile);
const helper = path.resolve(__dirname, '../../../build/smoke-linux-launch.js');
const linuxOnly = { skip: process.platform !== 'linux' };

async function runFixture(body) {
  const script = `process.stdout.write('fixture-pid:' + process.pid + '\\n');
    setInterval(() => {}, 1000);
    ${body}`;
  const started = performance.now();
  try {
    const result = await execute(process.execPath, [helper, process.execPath, '-e', script], {
      timeout: 10000,
      maxBuffer: 1024 * 1024,
    });
    return { ...result, code: 0, durationMs: performance.now() - started };
  } catch (error) {
    if (error.killed || !Number.isInteger(error.code)) throw error;
    return { stdout: error.stdout, stderr: error.stderr,
      code: error.code, durationMs: performance.now() - started };
  }
}

function assertRetired(result) {
  const match = result.stdout.match(/^fixture-pid:(\d+)$/mu);
  assert.ok(match, 'the real fixture child reported its identity');
  const pid = Number(match[1]);
  assert.ok(pid > 1);
  assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' },
    'the owned child must be reaped before the smoke command returns');
}

for (const marker of ['A JavaScript error occurred in the main process', 'Uncaught Exception:']) {
  test(`Linux launch smoke rejects a persistent child reporting ${marker}`, linuxOnly, async () => {
    const result = await runFixture(`process.stderr.write(${JSON.stringify(marker + '\n')});`);
    assertRetired(result);
    assert.ok(result.stderr.includes(marker), 'the original child diagnostic is preserved');
    assert.equal(result.code, 1, `fatal diagnostic incorrectly accepted:\n${result.stderr}`);
  });
}

test('Linux launch smoke detects a fatal marker split across colored stderr chunks', linuxOnly, async () => {
  const chunks = ['\u001b[1', 'mA Java', 'Script error occurred in the main pro', 'cess\u001b[0m\n'];
  const result = await runFixture(`
    const chunks = ${JSON.stringify(chunks)};
    let index = 0;
    const writer = setInterval(() => {
      process.stderr.write(chunks[index++]);
      if (index === chunks.length) clearInterval(writer);
    }, 15);
  `);
  assertRetired(result);
  assert.equal(result.code, 1);
  assert.ok(result.stderr.includes(chunks.join('')), 'all original color and output chunks are retained');
});

test('Linux launch smoke also observes fatal stdout', linuxOnly, async () => {
  const result = await runFixture("process.stdout.write('Uncaught Exception:\\n');");
  assertRetired(result);
  assert.equal(result.code, 1);
  assert.match(result.stdout, /Uncaught Exception:/u);
});

test('Linux launch smoke reaps failed children after both diagnostic pipes close', linuxOnly, async () => {
  // Pipe EOF is not process retirement. Keep each real child alive after closing
  // its output, and overlap independent launches to expose premature unref exits.
  const results = await Promise.allSettled(Array.from({ length: 4 }, () => runFixture(`
    process.stdout.end();
    process.stderr.end('A JavaScript error occurred in the main process');
  `)));
  for (const result of results) {
    if (result.status === 'rejected') throw result.reason;
    assertRetired(result.value);
    assert.equal(result.value.code, 1);
    assert.match(result.value.stderr, /A JavaScript error occurred in the main process/u);
  }
});

test('Linux launch smoke rejects a final fatal line without a newline', linuxOnly, async () => {
  const result = await runFixture("process.stderr.write('A JavaScript error occurred in the main process');");
  assertRetired(result);
  assert.equal(result.code, 1);
  assert.ok(result.durationMs >= 3000, 'the unchanged startup interval completed before the pipe closed');
});

test('Linux launch smoke observes fatal output emitted during shutdown', linuxOnly, async () => {
  const result = await runFixture(`
    process.on('SIGTERM', () => {
      process.stderr.write('Uncaught Exception:\\n', () => process.exit(0));
    });
  `);
  assertRetired(result);
  assert.equal(result.code, 1, 'a clean exit cannot erase a buffered Main fatal diagnostic');
  assert.match(result.stderr, /Uncaught Exception:/u);
});

test('Linux launch smoke preserves ordinary stderr and does not invent line or stream boundaries', linuxOnly, async () => {
  const ordinary = '(node:fixture) [DEP0180] DeprecationWarning: fs.Stats constructor is deprecated.\n' +
    '[ERROR:dbus/bus.cc] Failed to connect to the bus\n' +
    'diagnostic text mentions Uncaught Exception: without reporting it\n' +
    'x'.repeat(4096) + 'A JavaScript error occurred in the main process\n' +
    '普通非致命诊断\nUncaught ';
  const result = await runFixture(`
    process.stderr.write(${JSON.stringify(ordinary)});
    process.stdout.write('Exception:\\n');
  `);
  assertRetired(result);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stderr, ordinary);
  assert.match(result.stdout, /Exception:\n/u);
  assert.ok(result.durationMs >= 3000, 'ordinary diagnostics do not bypass the startup interval');
});
