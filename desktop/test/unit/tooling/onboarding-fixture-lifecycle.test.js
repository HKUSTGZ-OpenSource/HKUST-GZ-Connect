'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { spawn } = require('node:child_process');
const {
  LEASE_ENV, STOP_BUDGET_MS, STAGE, createOnboardingProfile, createOnboardingLease,
  finishOnboardingProfile, withOnboardingCleanup, registerOnboardingProcess,
} = require('../../../e2e/support/onboarding-fixture-lifecycle');

function setup(options = {}) {
  const profile = createOnboardingProfile();
  let clock = 0;
  const lease = createOnboardingLease(profile, { executable: process.execPath, probe: () => 'absent',
    now: () => { clock += 5_000; return clock; }, pause: async () => {}, ...options });
  const config = JSON.parse(lease.environment({})[LEASE_ENV]);
  return { profile, lease, config, remove: () => {
    // These fixture cases use synthetic process IDs only, never live children.
    fs.rmSync(lease.controlRoot, { recursive: true, force: true });
    fs.rmSync(profile.root, { recursive: true, force: true });
  } };
}
function child(lease, id = 20001) {
  const result = new EventEmitter(); result.pid = id; lease.attach(result); return result;
}
function register(config, processId = 20001, options = {}) {
  return registerOnboardingProcess(config, { processId, executable: process.execPath, entrypoint: STAGE, ...options });
}
function closeRegistered(f, id = 20001) {
  const direct = child(f.lease, id); register(f.config, id); direct.emit('close', 0, null); return direct;
}

test('confirmed direct close and registered process absence precede profile retirement', async () => {
  const f = setup();
  try {
    closeRegistered(f);
    assert.equal(await f.lease.stop(), true);
    assert.equal(fs.existsSync(f.profile.root), true);
    assert.equal(fs.existsSync(f.lease.controlRoot), false);
    await finishOnboardingProfile(f.profile);
    assert.equal(fs.existsSync(f.profile.root), false);
  } finally { f.remove(); }
});

test('live or reused PID never grants cleanup and failed stop is memoized', async () => {
  const f = setup({ probe: () => 'alive' });
  try {
    closeRegistered(f);
    const first = f.lease.stop();
    await assert.rejects(first, /unconfirmed/u);
    assert.equal(f.lease.stop(), first);
    await assert.rejects(f.lease.stop(), /unconfirmed/u);
    assert.equal(fs.existsSync(f.profile.root), true);
    assert.equal(fs.existsSync(path.join(f.lease.controlRoot, 'retired.json')), true);
    assert.equal(STOP_BUDGET_MS, 5_000);
  } finally { f.remove(); }
});

test('permission and unknown process probes retain the profile', async () => {
  const f = setup({ probe: () => 'unknown' });
  try { closeRegistered(f); await assert.rejects(finishOnboardingProfile(f.profile), /retained/u); assert.ok(fs.existsSync(f.profile.root)); }
  finally { f.remove(); }
});

test('PID absence cannot replace the direct child close event', async () => {
  const f = setup();
  try { child(f.lease); register(f.config); await assert.rejects(f.lease.stop(), /unconfirmed/u); assert.ok(fs.existsSync(f.profile.root)); }
  finally { f.remove(); }
});

test('closed unregistered child cannot be treated as an owned retired process', async () => {
  const f = setup();
  try { child(f.lease).emit('close', 0, null); await assert.rejects(f.lease.stop(), /unconfirmed/u); assert.ok(fs.existsSync(f.profile.root)); }
  finally { f.remove(); }
});

test('an expected successor needs its own matching registration', async () => {
  const f = setup();
  try { closeRegistered(f); f.lease.expectProcess(20002); await assert.rejects(f.lease.stop(), /unconfirmed/u); }
  finally { f.remove(); }
});

test('malformed or wrong-nonce registrations fail closed', async () => {
  const f = setup();
  try {
    closeRegistered(f);
    const file = path.join(f.lease.controlRoot, fs.readdirSync(f.lease.controlRoot).find(name => name.startsWith('process-')));
    const record = JSON.parse(fs.readFileSync(file, 'utf8')); record.nonce = '0'.repeat(64); fs.writeFileSync(file, JSON.stringify(record));
    await assert.rejects(f.lease.stop(), /registration identity/u); assert.ok(fs.existsSync(f.profile.root));
  } finally { f.remove(); }
});

test('hard-linked process evidence cannot authorize retirement', async () => {
  const f = setup();
  try {
    closeRegistered(f);
    const file = path.join(f.lease.controlRoot, fs.readdirSync(f.lease.controlRoot).find(name => name.startsWith('process-')));
    fs.linkSync(file, path.join(f.profile.root, 'second-link.json'));
    await assert.rejects(f.lease.stop(), /single-link/u); assert.ok(fs.existsSync(f.profile.root));
  } finally { f.remove(); }
});

test('oversized process evidence retains the profile', async () => {
  const f = setup();
  try {
    closeRegistered(f);
    const file = path.join(f.lease.controlRoot, fs.readdirSync(f.lease.controlRoot).find(name => name.startsWith('process-')));
    fs.writeFileSync(file, Buffer.alloc(32 * 1024 + 1, 32));
    await assert.rejects(f.lease.stop(), /bounded regular single-link/u);
    assert.ok(fs.existsSync(f.profile.root));
  } finally { f.remove(); }
});

test('unknown control inventory does not disappear during cleanup', async () => {
  const f = setup();
  try {
    closeRegistered(f); fs.writeFileSync(path.join(f.lease.controlRoot, 'unknown.json'), '{}');
    await assert.rejects(f.lease.stop(), /Unknown onboarding/u); assert.ok(fs.existsSync(f.profile.root));
  } finally { f.remove(); }
});

test('an unfinished registration retains the profile instead of extending the cleanup budget', async () => {
  const f = setup();
  try {
    closeRegistered(f); fs.writeFileSync(path.join(f.lease.controlRoot, `pending-20002-${'a'.repeat(32)}.json`), '');
    await assert.rejects(f.lease.stop(), /unconfirmed/u); assert.ok(fs.existsSync(f.profile.root));
  } finally { f.remove(); }
});

test('directory identity replacement is detected without deleting the replacement', async () => {
  const f = setup(); const old = `${f.profile.root}-saved`;
  try {
    closeRegistered(f); fs.renameSync(f.profile.root, old); fs.mkdirSync(f.profile.root);
    fs.writeFileSync(path.join(f.profile.root, 'sentinel'), 'untouched');
    await assert.rejects(f.lease.stop(), /identity changed/u);
    assert.equal(fs.readFileSync(path.join(f.profile.root, 'sentinel'), 'utf8'), 'untouched');
  } finally { f.remove(); fs.rmSync(old, { recursive: true, force: true }); }
});

test('a late process sees the permanent fence before its Main entrypoint', async () => {
  const f = setup();
  try {
    closeRegistered(f); f.lease.expectProcess(20002);
    await assert.rejects(f.lease.stop(), /unconfirmed/u);
    assert.equal(register(f.config, 20002).retired, true);
    assert.equal(fs.readdirSync(f.lease.controlRoot).filter(name => name.startsWith('process-')).length, 1);
  } finally { f.remove(); }
});

test('a broken retirement fence still prevents a late process from entering Main', {
  skip: process.platform === 'win32' ? 'Creating file symlinks on Windows requires host privileges' : false,
}, () => {
  const f = setup();
  try {
    fs.symlinkSync('missing-retirement-target.json', path.join(f.lease.controlRoot, 'retired.json'));
    assert.equal(register(f.config, 20002).retired, true);
    assert.equal(fs.readdirSync(f.lease.controlRoot).filter(name => name.startsWith('process-')).length, 0);
    assert.ok(fs.existsSync(f.profile.root));
  } finally { f.remove(); }
});

test('a delayed preload cannot recreate removed control or profile directories', async () => {
  const f = setup();
  try {
    closeRegistered(f); await finishOnboardingProfile(f.profile);
    assert.equal(register(f.config, 20002).retired, true);
    assert.equal(fs.existsSync(f.profile.root), false); assert.equal(fs.existsSync(f.lease.controlRoot), false);
  } finally { f.remove(); }
});

test('child registration rejects the wrong executable, entrypoint and lease nonce', async () => {
  const f = setup();
  try {
    assert.throws(() => register(f.config, 20001, { executable: STAGE }), /identity/u);
    assert.throws(() => register(f.config, 20001, { entrypoint: __filename }), /identity/u);
    assert.throws(() => register({ ...f.config, nonce: 'f'.repeat(64) }), /identity/u);
    assert.equal(fs.readdirSync(f.lease.controlRoot).filter(name => name.startsWith('process-')).length, 0);
    f.lease.failedToSpawn(); await finishOnboardingProfile(f.profile);
  } finally { f.remove(); }
});

test('separate generations preserve existing observer options and cannot reuse a retired launch', async () => {
  const f = setup();
  try {
    const original = { NODE_OPTIONS: '--trace-warnings --require "observer.cjs"', OTHER: 'preserved' };
    const env = f.lease.environment(original);
    assert.ok(env.NODE_OPTIONS.startsWith(`${original.NODE_OPTIONS} --require `));
    assert.equal(env.OTHER, 'preserved'); assert.equal(original[LEASE_ENV], undefined);
    const other = createOnboardingLease(f.profile, { executable: process.execPath });
    const config = JSON.parse(other.environment({})[LEASE_ENV]);
    assert.notEqual(config.nonce, f.config.nonce); assert.notEqual(other.controlRoot, f.lease.controlRoot);
    f.lease.failedToSpawn(); other.failedToSpawn(); await finishOnboardingProfile(f.profile);
    assert.throws(() => f.lease.environment({}), /retired/u);
  } finally { f.remove(); }
});

test('a native spawn failure is retired only after its direct close event', async () => {
  const f = setup();
  try {
    const direct = new EventEmitter(); f.lease.attach(direct);
    direct.emit('error', new Error('synthetic spawn failure')); direct.emit('close', -1, null);
    await finishOnboardingProfile(f.profile); assert.equal(fs.existsSync(f.profile.root), false);
  } finally { f.remove(); }
});

test('cleanup failure preserves the original assertion separately', async () => {
  const f = setup({ probe: () => 'unknown' });
  const original = new Error('original onboarding assertion');
  try {
    closeRegistered(f);
    await assert.rejects(withOnboardingCleanup(f.profile, async () => { throw original; }), error => {
      assert.equal(error.errors[0], original); assert.match(error.message, /original onboarding assertion/u);
      assert.match(error.message, /Cleanup failed/u); return true;
    });
    assert.ok(fs.existsSync(f.profile.root));
  } finally { f.remove(); }
});

test('successful actions complete only after identity-checked retirement', async () => {
  const f = setup();
  try {
    f.lease.failedToSpawn();
    const value = await withOnboardingCleanup(f.profile, async () => { assert.ok(fs.existsSync(f.profile.root)); return 'ready'; });
    assert.equal(value, 'ready'); assert.equal(fs.existsSync(f.profile.root), false);
  } finally { f.remove(); }
});

test('foreign profile objects cannot become cleanup targets', () => {
  assert.throws(() => createOnboardingLease({ root: path.dirname(__filename) }, { executable: process.execPath }), /task-owned/u);
});

test('real task-owned detached Node successor cooperatively exits before profile retirement', { timeout: 10_000 }, async () => {
  const profile = createOnboardingProfile();
  const lease = createOnboardingLease(profile, { executable: process.execPath });
  const ready = path.join(profile.root, 'successor-ready.json');
  const successor = `require('node:fs').writeFileSync(${JSON.stringify(ready)}, JSON.stringify({pid:process.pid})); setTimeout(()=>process.exit(0), 2500);`;
  const program = `const {spawn}=require('node:child_process'); const child=spawn(process.execPath,['-e',${JSON.stringify(successor)},${JSON.stringify(STAGE)}],{env:process.env,detached:true,stdio:'ignore'}); child.unref();`;
  const direct = spawn(process.execPath, ['-e', program, STAGE], { env: lease.environment(process.env), stdio: ['ignore', 'pipe', 'pipe'] });
  lease.attach(direct);
  let diagnostics = '';
  direct.stderr.on('data', value => { diagnostics += value.toString(); });
  try {
    const deadline = Date.now() + 3_000;
    while (!fs.existsSync(ready) && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 10));
    assert.ok(fs.existsSync(ready), diagnostics || 'successor reached its guarded Main body');
    lease.expectProcess(JSON.parse(fs.readFileSync(ready, 'utf8')).pid);
    await finishOnboardingProfile(profile);
    assert.equal(fs.existsSync(profile.root), false);
    assert.equal(lease.isStopped(), true);
  } finally {
    // Even a failed test fences its generation. Failed retirement retains the
    // profile and evidence; this test never terminates a discovered PID.
    try { await lease.stop(); } catch {}
  }
});
