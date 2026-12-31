'use strict';

// Test-only cooperative leases. A registration is not an OS process-creation
// receipt and never authorizes the parent to signal a discovered PID.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const { retire } = require('./owned-electron-fixture');

const LEASE_ENV = 'HKUSTGZ_ONBOARDING_FIXTURE_LEASE';
const STOP_BUDGET_MS = 5_000;
const MAX_RECORD_BYTES = 32 * 1024;
const MAX_PROCESSES = 64;
const profiles = new WeakMap();
const STAGE = fs.realpathSync(path.resolve(__dirname, '../main-school-onboarding-stage.electron.js'));
const DESKTOP = fs.realpathSync(path.resolve(__dirname, '../..'));

function keys(value, expected) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === expected.length && Object.keys(value).every(key => expected.includes(key));
}
function pid(value) { return Number.isSafeInteger(value) && value > 0 && value <= 0xffffffff; }
function identity(root) {
  const stat = fs.lstatSync(root, { bigint: true });
  if (!stat.isDirectory() || stat.isSymbolicLink() || fs.realpathSync(root) !== root) {
    throw new Error('Onboarding fixture requires a canonical regular directory');
  }
  return Object.freeze({ root, dev: stat.dev.toString(), ino: stat.ino.toString() });
}
function directory(record, prefix) {
  if (!keys(record, ['root', 'dev', 'ino']) || typeof record.root !== 'string' ||
      !path.isAbsolute(record.root) || path.dirname(record.root) !== fs.realpathSync(os.tmpdir()) ||
      !new RegExp(`^${prefix}[A-Za-z0-9]+$`, 'u').test(path.basename(record.root)) ||
      !/^\d+$/u.test(record.dev) || !/^\d+$/u.test(record.ino)) {
    throw new Error('Onboarding fixture directory boundary is invalid');
  }
  const actual = identity(record.root);
  if (actual.dev !== record.dev || actual.ino !== record.ino) {
    throw new Error('Onboarding fixture directory identity changed');
  }
}
function equal(left, right) { return JSON.stringify(left) === JSON.stringify(right); }
function sameFile(left, right) {
  return left.dev === right.dev && left.ino === right.ino && left.size === right.size &&
    left.mtimeNs === right.mtimeNs && right.nlink === 1n && right.isFile();
}
function readRecord(file) {
  const before = fs.lstatSync(file, { bigint: true });
  if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1n ||
      before.size <= 0n || before.size > BigInt(MAX_RECORD_BYTES)) {
    throw new Error('Onboarding fixture record is not a bounded regular single-link file');
  }
  const descriptor = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
  try {
    if (!sameFile(before, fs.fstatSync(descriptor, { bigint: true }))) throw new Error('Onboarding fixture record changed before read');
    // The record may grow after stat. Bound the read itself, including one
    // sentinel byte, instead of loading the entire file before checking size.
    const buffer = Buffer.alloc(MAX_RECORD_BYTES + 1);
    let length = 0;
    while (length < buffer.length) {
      const count = fs.readSync(descriptor, buffer, length, buffer.length - length, null);
      if (count === 0) break;
      length += count;
    }
    if (length > MAX_RECORD_BYTES ||
        !sameFile(before, fs.fstatSync(descriptor, { bigint: true })) ||
        !sameFile(before, fs.lstatSync(file, { bigint: true }))) throw new Error('Onboarding fixture record changed during read');
    return JSON.parse(buffer.toString('utf8', 0, length));
  } finally { fs.closeSync(descriptor); }
}
function validateConfig(config) {
  if (!keys(config, ['schemaVersion', 'nonce', 'profile', 'control', 'executable', 'entrypoints']) ||
      config.schemaVersion !== 1 || !/^[a-f0-9]{64}$/u.test(config.nonce) ||
      typeof config.executable !== 'string' || !path.isAbsolute(config.executable) ||
      !Array.isArray(config.entrypoints) || config.entrypoints.length < 1 || config.entrypoints.length > 2 ||
      new Set(config.entrypoints).size !== config.entrypoints.length ||
      config.entrypoints.some(entry => ![STAGE, DESKTOP].includes(entry))) {
    throw new Error('Onboarding fixture lease schema is invalid');
  }
}
function validateControl(config) {
  validateConfig(config);
  directory(config.control, 'onboarding-lease-');
  if (!equal(readRecord(path.join(config.control.root, 'lease.json')), config)) {
    throw new Error('Onboarding fixture lease identity changed');
  }
  directory(config.control, 'onboarding-lease-');
}
function missing(error) { return error?.code === 'ENOENT'; }
function retired(config) {
  try { fs.lstatSync(config.control.root); } catch (error) { if (missing(error)) return true; throw error; }
  validateControl(config);
  try { fs.lstatSync(path.join(config.control.root, 'retired.json')); return true; }
  catch (error) { if (missing(error)) return false; throw error; }
}
function probeProcess(processId) {
  try { process.kill(processId, 0); return 'alive'; }
  catch (error) { return error.code === 'ESRCH' ? 'absent' : 'unknown'; }
}

function createOnboardingProfile() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'main-school-onboarding-')));
  fs.chmodSync(root, 0o700);
  const record = identity(root);
  directory(record, 'main-school-onboarding-');
  if (fs.readdirSync(root).length) throw new Error('Onboarding profile must be freshly created');
  const handle = Object.freeze({ root });
  profiles.set(handle, { record, leases: new Set(), retired: false });
  return handle;
}
function profileState(profile) {
  const state = profiles.get(profile);
  if (!state || state.retired) throw new Error('Onboarding profile is not a live task-owned fixture');
  directory(state.record, 'main-school-onboarding-');
  return state;
}

function inventory(config) {
  validateControl(config);
  directory(config.profile, 'main-school-onboarding-');
  const entries = fs.readdirSync(config.control.root);
  if (entries.length > MAX_PROCESSES + 2) throw new Error('Onboarding fixture process inventory is oversized');
  const records = [];
  let pending = false;
  for (const name of entries) {
    if (name === 'lease.json') continue;
    if (name === 'retired.json') {
      if (!equal(readRecord(path.join(config.control.root, name)), { nonce: config.nonce, retired: true })) {
        throw new Error('Onboarding retirement fence is invalid');
      }
      continue;
    }
    const match = /^(process|pending)-([1-9]\d{0,9})-([a-f0-9]{32})\.json$/u.exec(name);
    if (!match || !pid(Number(match[2]))) throw new Error('Unknown onboarding process inventory entry');
    if (match[1] === 'pending') {
      const stat = fs.lstatSync(path.join(config.control.root, name), { bigint: true });
      if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1n || stat.size > BigInt(MAX_RECORD_BYTES)) {
        throw new Error('Invalid pending onboarding registration');
      }
      pending = true; continue;
    }
    const value = readRecord(path.join(config.control.root, name));
    if (!keys(value, ['schemaVersion', 'nonce', 'pid', 'instance', 'executable', 'entrypoint', 'profile', 'control']) ||
        value.schemaVersion !== 1 || value.nonce !== config.nonce || value.pid !== Number(match[2]) ||
        value.instance !== match[3] || value.executable !== config.executable ||
        !config.entrypoints.includes(value.entrypoint) || !equal(value.profile, config.profile) || !equal(value.control, config.control)) {
      throw new Error('Onboarding process registration identity is invalid');
    }
    records.push(value);
  }
  directory(config.control, 'onboarding-lease-');
  return { records, pending };
}

function createOnboardingLease(profile, { executable, entrypoints = [STAGE, DESKTOP], probe = probeProcess,
  now = () => Number(process.hrtime.bigint() / 1_000_000n), pause = ms => new Promise(resolve => setTimeout(resolve, ms)) } = {}) {
  const state = profileState(profile);
  const binary = fs.realpathSync(executable);
  if (!fs.statSync(binary).isFile() || typeof probe !== 'function' || typeof now !== 'function' || typeof pause !== 'function') {
    throw new Error('Onboarding fixture executable or lifecycle effects are invalid');
  }
  const selected = entrypoints.map(entry => fs.realpathSync(entry));
  if (selected.length < 1 || selected.length > 2 || new Set(selected).size !== selected.length ||
      selected.some(entry => ![STAGE, DESKTOP].includes(entry))) throw new Error('Unreviewed onboarding entrypoint');
  const controlRoot = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'onboarding-lease-')));
  fs.chmodSync(controlRoot, 0o700);
  const config = Object.freeze({ schemaVersion: 1, nonce: randomBytes(32).toString('hex'),
    profile: state.record, control: identity(controlRoot), executable: binary, entrypoints: Object.freeze(selected) });
  validateConfig(config);
  fs.writeFileSync(path.join(controlRoot, 'lease.json'), JSON.stringify(config), { flag: 'wx', mode: 0o600 });
  let direct = null;
  let stopping = null;
  let stopped = false;
  const expected = new Set();
  const lease = Object.freeze({
    controlRoot,
    environment(environment = process.env) {
      if (stopping) throw new Error('Onboarding fixture generation is retired');
      validateControl(config); profileState(profile);
      const options = environment.NODE_OPTIONS || '';
      if (typeof options !== 'string') throw new Error('Invalid Node fixture options');
      const preload = fs.realpathSync(path.join(__dirname, 'onboarding-fixture-preload.cjs'));
      return { ...environment, [LEASE_ENV]: JSON.stringify(config), HKUSTGZ_USER_DATA_DIR: profile.root,
        NODE_OPTIONS: `${options}${options ? ' ' : ''}--require ${JSON.stringify(preload)}` };
    },
    attach(child) {
      if (stopping || direct || !child || typeof child.once !== 'function' ||
          !(pid(child.pid) || child.pid === undefined)) throw new Error('Invalid direct onboarding child');
      direct = { pid: child.pid || null, closed: false, failed: false };
      if (direct.pid) expected.add(direct.pid);
      child.once('error', () => { direct.failed = true; });
      child.once('close', () => { direct.closed = true; });
    },
    failedToSpawn() {
      if (stopping || direct) throw new Error('Onboarding spawn state is already assigned');
      direct = { pid: null, closed: true, failed: true };
    },
    expectProcess(processId) {
      if (stopping || !pid(processId)) throw new Error('Invalid onboarding successor identity');
      expected.add(processId);
    },
    stop() {
      if (stopping) return stopping;
      stopping = (async () => {
        validateControl(config); profileState(profile);
        // A permanent fence precedes scanning. Late children register before
        // their final fence check, or fail before Main if the directory is gone.
        fs.writeFileSync(path.join(controlRoot, 'retired.json'), JSON.stringify({ nonce: config.nonce, retired: true }),
          { flag: 'wx', mode: 0o600 });
        const deadline = now() + STOP_BUDGET_MS;
        for (;;) {
          const found = inventory(config);
          const registered = new Set(found.records.map(record => record.pid));
          const directConfirmed = direct?.closed && (direct.pid ? registered.has(direct.pid) : direct.failed);
          const expectedConfirmed = [...expected].every(processId => registered.has(processId));
          const absent = found.records.every(record => probe(record.pid) === 'absent');
          if (directConfirmed && expectedConfirmed && !found.pending && absent) {
            directory(config.profile, 'main-school-onboarding-');
            directory(config.control, 'onboarding-lease-');
            retire(controlRoot, { dev: BigInt(config.control.dev), ino: BigInt(config.control.ino) });
            stopped = true; return true;
          }
          if (now() >= deadline) throw new Error(`Onboarding process retirement unconfirmed; retained fixture ${profile.root}`);
          await pause(25);
        }
      })();
      return stopping;
    },
    isStopped() { return stopped; },
  });
  state.leases.add(lease);
  return lease;
}

async function finishOnboardingProfile(profile) {
  const state = profileState(profile);
  const results = await Promise.allSettled([...state.leases].map(lease => lease.stop()));
  const failures = results.filter(result => result.status === 'rejected').map(result => result.reason);
  if (failures.length || [...state.leases].some(lease => !lease.isStopped())) {
    throw new AggregateError(failures, `Onboarding cleanup unconfirmed; retained synthetic profile ${profile.root}`);
  }
  directory(state.record, 'main-school-onboarding-');
  retire(profile.root, { dev: BigInt(state.record.dev), ino: BigInt(state.record.ino) });
  state.retired = true;
}

async function withOnboardingCleanup(profile, action) {
  let original, value;
  let failed = false;
  try { value = await action(); } catch (error) { failed = true; original = error; }
  try { await finishOnboardingProfile(profile); }
  catch (cleanup) {
    if (!failed) throw cleanup;
    throw new AggregateError([original, cleanup], `${original?.stack || original}\nCleanup failed: ${cleanup.stack || cleanup}`);
  }
  if (failed) throw original;
  return value;
}

function startupEntrypoint() {
  const argv = process.argv;
  const nodeMain = process.type === undefined && process.versions.electron === undefined;
  const electronMain = process.type === 'browser' &&
    typeof process.versions.electron === 'string' && process.versions.electron.length > 0;
  if ((!nodeMain && !electronMain) || !Array.isArray(argv) ||
      argv.length < 2 || argv.length > 4 ||
      argv.some(argument => typeof argument !== 'string') ||
      typeof argv[0] !== 'string' || !path.isAbsolute(argv[0])) {
    throw new Error('Unrecognized onboarding startup argument shape');
  }
  // NODE_OPTIONS runs before Electron removes its internal browser bootstrap.
  // Decode only that observed bootstrap, or the normalized Node/Main shape.
  const index = electronMain && argv[1] === 'electron/js2c/browser_init' ? 2 : 1;
  const entrypoint = argv[index];
  if (typeof entrypoint !== 'string' || !path.isAbsolute(entrypoint)) {
    throw new Error('Unrecognized onboarding startup argument shape');
  }
  const trailing = argv.slice(index + 1);
  // The production unpackaged relaunch uses DESKTOP and one typed switch marker.
  // It does not grant Node, the stage script or extra flags another entrypoint.
  if (trailing.length && (!electronMain || trailing.length !== 1 ||
      fs.realpathSync(entrypoint) !== DESKTOP ||
      !/^--profile-switch-relaunch=switch-[a-f0-9]{32}$/u.test(trailing[0]))) {
    throw new Error('Unrecognized onboarding startup argument shape');
  }
  return entrypoint;
}

function registerOnboardingProcess(config, { processId = process.pid, executable = process.execPath,
  entrypoint } = {}) {
  validateConfig(config);
  if (retired(config)) return { retired: true, shouldRetire: () => true };
  directory(config.profile, 'main-school-onboarding-');
  const selected = entrypoint === undefined ? startupEntrypoint() : entrypoint;
  if (!pid(processId) || fs.realpathSync(executable) !== config.executable ||
      typeof selected !== 'string' || !config.entrypoints.includes(fs.realpathSync(selected))) {
    throw new Error('Onboarding child identity does not match its fixture lease');
  }
  const instance = randomBytes(16).toString('hex');
  const record = { schemaVersion: 1, nonce: config.nonce, pid: processId, instance,
    executable: config.executable, entrypoint: fs.realpathSync(selected), profile: config.profile, control: config.control };
  const pending = path.join(config.control.root, `pending-${processId}-${instance}.json`);
  const published = path.join(config.control.root, `process-${processId}-${instance}.json`);
  const descriptor = fs.openSync(pending, 'wx', 0o600);
  try { fs.writeFileSync(descriptor, JSON.stringify(record)); } finally { fs.closeSync(descriptor); }
  validateControl(config);
  fs.renameSync(pending, published);
  const shouldRetire = () => {
    if (retired(config)) return true;
    directory(config.profile, 'main-school-onboarding-');
    return false;
  };
  return { retired: shouldRetire(), shouldRetire };
}

module.exports = { LEASE_ENV, STOP_BUDGET_MS, STAGE, DESKTOP, createOnboardingProfile,
  createOnboardingLease, finishOnboardingProfile, withOnboardingCleanup, registerOnboardingProcess };
