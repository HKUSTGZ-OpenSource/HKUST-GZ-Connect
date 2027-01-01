'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { PackagedFileReader, SchoolProfileRegistry } = require(
  '../../../lib/profiles/registry/school-profile-registry',
);

const desktopRoot = path.resolve(__dirname, '..', '..', '..');
const logoPath = 'assets/logo.svg';
const maxBytes = 4 * 1024 * 1024;

function copyStat(stat, overrides) {
  return Object.assign(Object.create(Object.getPrototypeOf(stat)), stat, overrides);
}

function fixture(t, { archive = true, physicalUid = 0, temporaryRoot = os.tmpdir() } = {}) {
  // The reader resolves directory aliases before looking up members. Stat
  // overrides must use that same path space, including macOS temporary roots.
  const temporary = fs.realpathSync(fs.mkdtempSync(path.join(temporaryRoot, 'hkustgz-package-owner-')));
  t.after(() => fs.rmSync(temporary, { recursive: true, force: true }));
  const root = path.join(temporary, archive ? 'app.asar' : 'app');
  const manifestPath = 'assets/profiles/manifest.json';
  const manifest = JSON.parse(fs.readFileSync(path.join(desktopRoot, manifestPath)));
  const files = new Set([manifestPath]);
  for (const profile of manifest.profiles) {
    files.add(profile.document.path);
    for (const asset of profile.assets) files.add(asset.path);
  }
  for (const relative of files) {
    const destination = path.join(root, relative);
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.copyFileSync(path.join(desktopRoot, relative), destination);
  }

  // Model Electron's two filesystem views with real fixture bytes. In the
  // observed AppImage, virtual ASAR entries have uid 1000 while original-fs
  // reports the single physical archive as uid 0. No host chown is needed.
  const physical = copyStat(fs.lstatSync(path.join(root, manifestPath)), {
    uid: physicalUid, gid: physicalUid, mode: 0o100644,
  });
  const changes = new Map();
  const calls = { physical: 0, read: 0, close: 0 };
  const hooks = { afterRead: null };
  const fsImpl = {
    ...fs,
    lstatSync(candidate) {
      const stat = fs.lstatSync(candidate);
      return copyStat(stat, {
        uid: 1000, gid: 1000,
        mode: stat.isDirectory() ? 0o40644 : 0o100644,
        ...changes.get(path.relative(root, candidate)),
      });
    },
    readFileSync(...args) {
      const bytes = fs.readFileSync(...args);
      calls.read++;
      hooks.afterRead?.();
      return bytes;
    },
    closeSync(descriptor) {
      calls.close++;
      fs.closeSync(descriptor);
    },
  };
  const physicalFs = {
    lstatSync(candidate) {
      assert.equal(candidate, root);
      calls.physical++;
      return copyStat(physical, {});
    },
  };
  const options = { packageRoot: root, fsImpl, physicalFs, platform: 'linux' };
  return { root, physical, changes, calls, hooks, options };
}

test('AppImage virtual entries and physical archive may have different package-root owners', (t) => {
  const target = fixture(t);
  const registry = new SchoolProfileRegistry(target.options).load();
  assert.equal(registry.getDefaultProfile().profileId, 'hkustgz');
  assert.ok(registry.getBuiltinResources('hkustgz').length > 0);
  assert.ok(target.calls.physical > 2, 'registry reads recheck the physical archive');
  assert.equal(target.calls.read, target.calls.close, 'all opened assets close');
});

test('physical ASAR ownership does not depend on a uid-zero exemption', (t) => {
  const target = fixture(t, { physicalUid: 2000 });
  const reader = new PackagedFileReader(target.options);
  assert.deepEqual(reader.read(logoPath, maxBytes), fs.readFileSync(path.join(target.root, logoPath)));
});

for (const timing of ['before', 'during']) {
  test(`physical archive owner changes ${timing} a read are rejected`, (t) => {
    const target = fixture(t);
    const reader = new PackagedFileReader(target.options);
    const change = () => { target.physical.uid = 1000; };
    if (timing === 'before') change();
    else target.hooks.afterRead = change;
    assert.throws(() => reader.read(logoPath, maxBytes), /owner differs from package root: app\.asar/u);
    assert.equal(target.calls.read, timing === 'before' ? 0 : 1);
    assert.equal(target.calls.close, target.calls.read);
  });
}

for (const writeBit of [0o020, 0o002]) {
  test(`physical ASAR write mode ${writeBit.toString(8)} is rejected initially and after reading`, (t) => {
    const initial = fixture(t);
    initial.physical.mode |= writeBit;
    assert.throws(() => new PackagedFileReader(initial.options), /group\/world writable: app\.asar/u);
    assert.equal(initial.calls.read, 0);

    const later = fixture(t);
    const reader = new PackagedFileReader(later.options);
    later.hooks.afterRead = () => { later.physical.mode |= writeBit; };
    assert.throws(() => reader.read(logoPath, maxBytes), /group\/world writable: app\.asar/u);
    assert.equal(later.calls.close, 1);
  });
}

for (const identity of ['dev', 'ino', 'size', 'mtimeMs', 'ctimeMs']) {
  test(`physical ASAR ${identity} remains fixed across each read`, (t) => {
    for (const timing of ['before', 'during']) {
      const target = fixture(t);
      const reader = new PackagedFileReader(target.options);
      const change = () => { target.physical[identity]++; };
      if (timing === 'before') change();
      else target.hooks.afterRead = change;
      assert.throws(() => reader.read(logoPath, maxBytes), /ASAR archive changed/u);
      assert.equal(target.calls.read, timing === 'before' ? 0 : 1);
      assert.equal(target.calls.close, target.calls.read);
    }
  });
}

for (const type of [0o120644, 0o40644]) {
  test(`physical ASAR type ${type.toString(8)} is rejected initially and after reading`, (t) => {
    const initial = fixture(t);
    initial.physical.mode = type;
    assert.throws(() => new PackagedFileReader(initial.options), /must be a real archive file/u);
    const later = fixture(t);
    const reader = new PackagedFileReader(later.options);
    later.hooks.afterRead = () => { later.physical.mode = type; };
    assert.throws(() => reader.read(logoPath, maxBytes), /ASAR archive changed/u);
    assert.equal(later.calls.close, 1);
  });
}

test('virtual ASAR member owner, mode and symlink boundaries remain enforced', (t) => {
  for (const [change, expected] of [
    [{ uid: 1001 }, /owner differs from package root/u],
    [{ mode: 0o100666 }, /group\/world writable/u],
    [{ mode: 0o120644 }, /uses a symlink/u],
  ]) {
    const target = fixture(t);
    const reader = new PackagedFileReader(target.options);
    target.changes.set(path.join('assets', 'logo.svg'), change);
    assert.throws(() => reader.read(logoPath, maxBytes), expected);
    assert.equal(target.calls.read, 0);
  }
});

test('ASAR ownership compatibility preserves manifest digest verification', (t) => {
  const target = fixture(t);
  fs.appendFileSync(path.join(target.root, 'assets/profiles/hkustgz/school-profile.json'), '\n');
  assert.throws(() => new SchoolProfileRegistry(target.options).load(), /profile document hash mismatch/u);
});

test('ordinary directory packages still reject foreign-owner members without using archive metadata', (t) => {
  const target = fixture(t, { archive: false });
  const reader = new PackagedFileReader(target.options);
  target.changes.set(path.join('assets', 'logo.svg'), { uid: 1001 });
  assert.throws(() => reader.read(logoPath, maxBytes), /owner differs from package root/u);
  assert.equal(target.calls.physical, 0);
  assert.equal(target.calls.read, 0);
});

for (const archive of [true, false]) {
  test(`member stat overrides survive temporary-directory aliases (${archive ? 'ASAR' : 'directory'})`, (t) => {
    const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'hkustgz-package-alias-'));
    t.after(() => fs.rmSync(parent, { recursive: true, force: true }));
    const physical = path.join(parent, 'physical');
    const alias = path.join(parent, 'alias');
    fs.mkdirSync(physical);
    // A directory junction also works without symbolic-link privileges on Windows.
    fs.symlinkSync(physical, alias, 'junction');
    const target = fixture(t, { archive, temporaryRoot: alias });
    const reader = new PackagedFileReader(target.options);
    assert.deepEqual(reader.read(logoPath, maxBytes), fs.readFileSync(path.join(target.root, logoPath)));
    for (const [change, expected] of [
      [{ uid: 1001 }, /owner differs from package root/u],
      [{ mode: 0o100666 }, /group\/world writable/u],
      [{ mode: 0o120644 }, /uses a symlink/u],
    ]) {
      target.changes.set(path.join('assets', 'logo.svg'), change);
      assert.throws(() => reader.read(logoPath, maxBytes), expected);
    }
    assert.equal(target.calls.read, 1, 'unsafe members are rejected before opening');
  });
}
