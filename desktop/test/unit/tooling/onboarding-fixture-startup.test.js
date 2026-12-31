'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const { EventEmitter } = require('node:events');
const {
  LEASE_ENV, STAGE, DESKTOP, createOnboardingProfile, createOnboardingLease,
  finishOnboardingProfile,
} = require('../../../e2e/support/onboarding-fixture-lifecycle');

const helper = path.resolve(__dirname, '../../../e2e/support/onboarding-fixture-lifecycle.js');
const preload = path.resolve(__dirname, '../../../e2e/support/onboarding-fixture-preload.cjs');
const BOOTSTRAP = 'electron/js2c/browser_init';
const SWITCH_MARKER = `--profile-switch-relaunch=switch-${'a'.repeat(32)}`;
const executable = process.execPath;

function fixture() {
  const profile = createOnboardingProfile();
  let clock = 0;
  const lease = createOnboardingLease(profile, { executable, probe: () => 'absent',
    now: () => { clock += 5_000; return clock; }, pause: async () => {} });
  const config = JSON.parse(lease.environment({})[LEASE_ENV]);
  return { profile, lease, config, remove() {
    // These unit cases use synthetic IDs only; they never launch or signal processes.
    fs.rmSync(lease.controlRoot, { recursive: true, force: true });
    fs.rmSync(profile.root, { recursive: true, force: true });
  } };
}

function runtime(argv, { type, electron } = {}) {
  const context = { module: { exports: {} }, require: createRequire(helper), Buffer,
    __dirname: path.dirname(helper), __filename: helper,
    process: { pid: 20001, execPath: executable, argv, type, versions: { electron } } };
  vm.runInNewContext(fs.readFileSync(helper, 'utf8'), context, { filename: helper });
  return context.module.exports;
}

for (const [name, argv, engine, entrypoint] of [
  ['normal Node', [executable, STAGE], {}, STAGE],
  ['normalized Electron', [executable, STAGE], { type: 'browser', electron: '43.8.1' }, STAGE],
  ['Electron browser bootstrap before the stage', [executable, BOOTSTRAP, STAGE],
    { type: 'browser', electron: '43.8.1' }, STAGE],
  ['Electron browser bootstrap before the relaunch directory', [executable, BOOTSTRAP, DESKTOP],
    { type: 'browser', electron: '43.8.1' }, DESKTOP],
  ['Electron relaunch bootstrap with its single switch marker', [executable, BOOTSTRAP, DESKTOP, SWITCH_MARKER],
    { type: 'browser', electron: '43.8.1' }, DESKTOP],
  ['normalized Electron relaunch with its single switch marker', [executable, DESKTOP, SWITCH_MARKER],
    { type: 'browser', electron: '43.8.1' }, DESKTOP],
]) {
  test(`startup registration accepts the observed ${name} argument shape`, async () => {
    const f = fixture();
    try {
      const child = new EventEmitter(); child.pid = 20001; f.lease.attach(child);
      const registered = runtime(argv, engine).registerOnboardingProcess(f.config);
      assert.equal(registered.retired, false);
      const names = fs.readdirSync(f.lease.controlRoot).filter(value => value.startsWith('process-'));
      assert.equal(names.length, 1);
      const record = JSON.parse(fs.readFileSync(path.join(f.lease.controlRoot, names[0]), 'utf8'));
      assert.equal(record.entrypoint, entrypoint);
      assert.equal(record.executable, fs.realpathSync(executable));
      assert.equal(record.nonce, f.config.nonce);
      child.emit('close', 0, null);
      await finishOnboardingProfile(f.profile);
      assert.equal(fs.existsSync(f.profile.root), false);
    } finally { f.remove(); }
  });
}

for (const [name, argv, engine] of [
  ['Node carrying the Electron bootstrap', [executable, BOOTSTRAP, STAGE], {}],
  ['Electron without the browser role', [executable, BOOTSTRAP, STAGE], { electron: '43.8.1' }],
  ['browser role without the Electron runtime', [executable, BOOTSTRAP, STAGE], { type: 'browser' }],
  ['unknown bootstrap', [executable, 'electron/js2c/other_init', STAGE], { type: 'browser', electron: '43.8.1' }],
  ['bootstrap missing an entrypoint', [executable, BOOTSTRAP], { type: 'browser', electron: '43.8.1' }],
  ['bootstrap with an additional argument', [executable, BOOTSTRAP, STAGE, '--unknown'], { type: 'browser', electron: '43.8.1' }],
  ['multiple possible Node entrypoints', [executable, STAGE, DESKTOP], {}],
  ['non-absolute entrypoint', [executable, 'relative-stage.js'], {}],
  ['a renderer process', [executable, STAGE], { type: 'renderer', electron: '43.8.1' }],
  ['a utility process', [executable, STAGE], { type: 'utility', electron: '43.8.1' }],
  ['non-string argument', [executable, STAGE, null], { type: 'browser', electron: '43.8.1' }],
  ['non-array arguments', null, {}],
  ['Node carrying a switch marker', [executable, DESKTOP, SWITCH_MARKER], {}],
  ['a bootstrap stage carrying a switch marker', [executable, BOOTSTRAP, STAGE, SWITCH_MARKER], { type: 'browser', electron: '43.8.1' }],
  ['a normalized stage carrying a switch marker', [executable, STAGE, SWITCH_MARKER], { type: 'browser', electron: '43.8.1' }],
  ['a different directory carrying a switch marker', [executable, BOOTSTRAP, path.dirname(DESKTOP), SWITCH_MARKER], { type: 'browser', electron: '43.8.1' }],
  ['duplicate bootstrap switch markers', [executable, BOOTSTRAP, DESKTOP, SWITCH_MARKER, SWITCH_MARKER], { type: 'browser', electron: '43.8.1' }],
  ['duplicate normalized switch markers', [executable, DESKTOP, SWITCH_MARKER, SWITCH_MARKER], { type: 'browser', electron: '43.8.1' }],
  ['another argument after the switch marker', [executable, DESKTOP, SWITCH_MARKER, '--unknown'], { type: 'browser', electron: '43.8.1' }],
  ['an incorrect switch-marker prefix', [executable, DESKTOP, `--other-switch=switch-${'a'.repeat(32)}`], { type: 'browser', electron: '43.8.1' }],
  ['a malformed switch-marker identity', [executable, DESKTOP, '--profile-switch-relaunch=switch-invalid'], { type: 'browser', electron: '43.8.1' }],
  ['an uppercase switch-marker identity', [executable, DESKTOP, `--profile-switch-relaunch=switch-${'A'.repeat(32)}`], { type: 'browser', electron: '43.8.1' }],
]) {
  test(`startup registration refuses ${name} without publishing ownership`, async () => {
    const f = fixture();
    try {
      assert.throws(() => runtime(argv, engine).registerOnboardingProcess(f.config));
      assert.equal(fs.readdirSync(f.lease.controlRoot).filter(value => value.startsWith('process-')).length, 0);
      f.lease.failedToSpawn();
      await finishOnboardingProfile(f.profile);
    } finally { f.remove(); }
  });
}

test('retirement remains earlier than startup argument resolution', async () => {
  const f = fixture();
  try {
    f.lease.failedToSpawn();
    await finishOnboardingProfile(f.profile);
    const invalid = runtime([executable, 'electron/js2c/unrecognized', STAGE, '--unknown'],
      { type: 'browser', electron: '43.8.1' });
    assert.equal(invalid.registerOnboardingProcess(f.config).retired, true);
    assert.equal(fs.existsSync(f.profile.root), false);
    assert.equal(fs.existsSync(f.lease.controlRoot), false);
  } finally { f.remove(); }
});

test('the actual preload skips Electron renderer and utility processes before registration', () => {
  for (const [type, extra, expected] of [
    ['browser', [], 1], [undefined, [], 1], ['renderer', [], 0], ['utility', [], 0],
    ['gpu-process', [], 0], ['browser', ['--type=renderer'], 0],
    [undefined, ['--type=utility'], 0], ['renderer', ['--type=renderer'], 0],
  ]) {
    let registrations = 0;
    const context = {
      process: { type, argv: [executable, BOOTSTRAP, STAGE, ...extra], env: { [LEASE_ENV]: '{}' },
        stderr: { write() { assert.fail('Preload unexpectedly rejected a process-role fixture'); } },
        exit() { assert.fail('Preload unexpectedly exited a process-role fixture'); } },
      Buffer,
      require(name) {
        assert.equal(name, './onboarding-fixture-lifecycle');
        return { LEASE_ENV, registerOnboardingProcess() {
          registrations += 1; return { retired: false, shouldRetire: () => false };
        } };
      },
      setInterval(_callback, milliseconds) { assert.equal(milliseconds, 25); return { unref() {} }; },
    };
    vm.runInNewContext(fs.readFileSync(preload, 'utf8'), context, { filename: preload });
    assert.equal(registrations, expected, `${type || 'Node'} ${extra.join(' ')}`);
  }
});
