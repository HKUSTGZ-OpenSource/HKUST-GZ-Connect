'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');
const { createRequire } = require('node:module');

test('unknown live successor must retain its synthetic profile', async () => {
  const entry = path.resolve(__dirname, '../../../e2e/main-school-onboarding.electron.js');
  const localRequire = createRequire(entry);
  const roots = [];
  let profileRoot;
  const original = fs.readFileSync(entry, 'utf8');
  const suffixes = ['\nrun().catch(', '\nif (require.main === module)'];
  const end = Math.min(...suffixes.map(value => original.indexOf(value)).filter(index => index >= 0));
  assert.ok(Number.isFinite(end), 'the test parent has an explicit entrypoint');
  const parent = original.slice(0, end);
  const fileSystem = { ...fs, mkdtempSync: (...args) => {
    const root = fs.mkdtempSync(...args); roots.push(root); profileRoot = root; return root;
  } };
  const sandboxModule = { exports: {} };
  function fixtureRequire(name) {
    if (name === 'electron') return process.execPath;
    if (name === 'node:fs') return fileSystem;
    if (name === 'node:child_process') return { spawn: (_executable, _args, options) => {
      const child = new EventEmitter(); child.pid = 4_242_424; child.exitCode = 0;
      child.stdout = new EventEmitter(); child.stderr = new EventEmitter();
      queueMicrotask(() => {
        child.stdout.emit('data', Buffer.from(options.env.HKUSTGZ_ONBOARDING_STAGE === 'onboard'
          ? 'school onboarding explicit confirmation: PASS' : 'school onboarding custom branding: PASS'));
        child.emit('close', 0, null);
      });
      return child;
    } };
    if (name.endsWith('/profile-candidate-directory')) return { ProfileCandidateDirectory: class {
      anchorReviewedCurrent() {}
      listViews() { return [{ evidenceClass: 'reviewed' }, { evidenceClass: 'custom-local' }]; }
    } };
    if (name.endsWith('/profile-workspace-startup-runtime')) return { ProfileWorkspaceStartupRuntime: class {
      initialize() { return { authority: { globalSettings: { activeProfileKey: 'fixture', activeAccountKey: 'fixture' } } }; }
    } };
    if (name.endsWith('/settings-store')) return { saveSettings: (file, value) => {
      fs.writeFileSync(file, JSON.stringify(value)); fs.writeFileSync(`${file}.bak`, JSON.stringify(value));
    } };
    if (name.endsWith('/private-file')) return { createPrivateStorageEffects: () => ({ windowsAcl: { protect: () => true, verify: () => true } }) };
    if (name === './support/onboarding-fixture-lifecycle') {
      const real = localRequire(name);
      return { ...real,
        createOnboardingProfile: (...args) => {
          const profile = real.createOnboardingProfile(...args); profileRoot = profile.root; roots.push(profile.root); return profile;
        },
        createOnboardingLease: (profile, options) => {
          let clock = 0;
          const lease = real.createOnboardingLease(profile, { ...options, probe: () => 'unknown',
            now: () => { clock += 5_000; return clock; }, pause: async () => {} });
          roots.push(lease.controlRoot); return lease;
        },
      };
    }
    return localRequire(name);
  }
  const processFixture = { ...process, env: {}, stdout: { write() {} }, stderr: { write() {} },
    kill() { const error = new Error('unknown process identity'); error.code = 'EPERM'; throw error; } };
  try {
    vm.runInNewContext(`${parent}\nwaitForMarker = async () => ({ profileId: 'custom-fixture', pid: 4242424, activeContextEpoch: 2 });\nwaitForExit = async () => 0;\nmodule.exports = { run };`, {
      require: fixtureRequire, module: sandboxModule, __dirname: path.dirname(entry), process: processFixture,
      setTimeout, clearTimeout, Buffer, console,
    }, { filename: entry });
    let failure;
    try { await sandboxModule.exports.run(); } catch (error) { failure = error; }
    assert.ok(profileRoot && fs.existsSync(profileRoot), 'unknown live successor must retain its synthetic profile');
    assert.ok(failure, 'cleanup cannot report success without confirmed successor retirement');
  } finally {
    for (const root of roots.reverse()) fs.rmSync(root, { recursive: true, force: true });
  }
});
