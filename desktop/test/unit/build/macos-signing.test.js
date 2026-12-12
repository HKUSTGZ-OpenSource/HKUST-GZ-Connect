'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const {
  classifyMacSignature,
  parseCodeSigningIdentities,
  selectLocalAppleIdentity,
  shouldDelegateSigning,
} = require('../../../build/macos-signing');

test('local signing prefers Developer ID over Apple Development', () => {
  const identities = parseCodeSigningIdentities(
    '  1) A1B2C3D4E5F6 "Apple Development: Example (TEAM)"\n'
    + '  2) F1E2D3C4B5A6 "Developer ID Application: Example (TEAM)"\n',
  );

  assert.deepEqual(selectLocalAppleIdentity(identities), {
    hash: 'F1E2D3C4B5A6',
    name: 'Developer ID Application: Example (TEAM)',
    kind: 'developer-id',
  });
});

test('local signing ignores unsupported identities and falls back predictably', () => {
  const identities = parseCodeSigningIdentities(
    '  1) A1B2C3D4E5F6 "Mac Developer: Legacy (TEAM)"\n'
    + '  2) B1C2D3E4F5A6 "Apple Development: Example (TEAM)"\n',
  );

  assert.deepEqual(selectLocalAppleIdentity(identities), {
    hash: 'B1C2D3E4F5A6',
    name: 'Apple Development: Example (TEAM)',
    kind: 'apple-development',
  });
  assert.equal(selectLocalAppleIdentity([]), null);
});

test('release signing remains under electron-builder control', () => {
  assert.equal(shouldDelegateSigning({ CSC_LINK: 'base64-cert' }), true);
  assert.equal(shouldDelegateSigning({ CSC_IDENTITY_AUTO_DISCOVERY: 'true' }), true);
  assert.equal(shouldDelegateSigning({ CSC_IDENTITY_AUTO_DISCOVERY: 'false' }), false);
  assert.equal(shouldDelegateSigning({}), false);
});

test('signature classification distinguishes Apple and ad-hoc signing', () => {
  assert.equal(
    classifyMacSignature('Signature=adhoc\nTeamIdentifier=not set'),
    'adhoc',
  );
  assert.equal(
    classifyMacSignature('Authority=Apple Development\nTeamIdentifier=TEAM123'),
    'apple',
  );
  assert.equal(classifyMacSignature('Authority=Unknown'), 'unknown');
});

test('the package verifier rejects modified nested code even when signature metadata is intact', () => {
  const { readMacSignature } = require('../../../build/verify-package');
  const calls = [];
  const app = 'synthetic.app';
  const invoke = (file, args) => {
    assert.equal(file, 'codesign');
    calls.push(args);
    if (args[0] === '-dvvv') return { status: 0, stderr: 'Signature=adhoc' };
    return { status: 1, stderr: 'nested code is modified or invalid' };
  };
  assert.throws(() => readMacSignature(app, invoke), /nested code is modified or invalid/u);
  assert.deepEqual(calls, [['--verify', '--deep', '--strict', app]]);
});

test('the final signing stage owns local signatures and preserves delegated release signing', async () => {
  const { Packager, MacPackager } = require('electron-builder');
  const root = require('node:path').resolve(__dirname, '../../..');
  const packager = new Packager({ projectDir: root, publish: 'never' });
  await packager.validateConfig();
  const { config } = new MacPackager(packager).getPlatformConfig('mac');
  assert.equal(packager.config.afterPack, 'build/afterPack.js');
  assert.notEqual(config.asarIntegrityDigest, false);
  assert.notEqual(packager.config.asar?.disableIntegrity, true);
  assert.equal(typeof config.sign, shouldDelegateSigning(process.env) ? 'undefined' : 'function');
  const { macSigningConfig: factory } = require('../../../build/mac-signing-config');
  assert.deepEqual(factory({ CSC_LINK: 'synthetic' }), {});
  assert.deepEqual(factory({ CSC_IDENTITY_AUTO_DISCOVERY: 'true' }), {});
  const local = factory({ CSC_IDENTITY_AUTO_DISCOVERY: 'false' });
  assert.equal(typeof local.mac.sign, 'function');
  assert.equal(local.mac.notarize, false, 'local builds must not upload to a notary');
  assert.equal(factory({ CI: 'true' }).mac.notarize, false);
  if (!shouldDelegateSigning(process.env)) assert.equal(config.notarize, false);
});

test('local Mac signing seals helpers before the app and never retries a failed signature ad hoc', () => {
  const { signMacPackage } = require('../../../build/afterPack');
  const app = 'synthetic.app';
  const paths = ['engine', 'proxy', 'probe'];
  const calls = [];
  signMacPackage(app, paths, null, args => calls.push(args));
  assert.deepEqual(calls, [
    ...paths.map(file => ['--force', '--timestamp=none', '--sign', '-', file]),
    ['--force', '--deep', '--timestamp=none', '--sign', '-', app],
    ['--verify', '--deep', '--strict', app],
  ]);
  const attempts = [];
  assert.throws(() => signMacPackage(app, paths, { kind: 'developer-id', hash: 'ABCD1234' }, args => {
    attempts.push(args);
    throw new Error('signer failure');
  }), /signer failure/u);
  assert.deepEqual(attempts, [['--force', '--timestamp', '--sign', 'ABCD1234', 'engine']]);
});

test('the CI signer seals only the prepared app without consulting local identities', async t => {
  const { Packager, MacPackager } = require('electron-builder');
  const { macSigningConfig } = require('../../../build/mac-signing-config');
  const hooks = require('../../../build/afterPack');
  const observed = [];
  t.mock.method(hooks, 'discoverLocalAppleIdentity', () => assert.fail('CI consulted the keychain'));
  t.mock.method(hooks, 'signPreparedMacApp', (app, identity) => observed.push([app, identity]));
  const projectDir = require('node:path').resolve(__dirname, '../../..');
  const packager = new Packager({ projectDir, publish: 'never' });
  await packager.validateConfig();
  const mac = new MacPackager(packager);
  const { sign } = macSigningConfig({ CI: 'true', CSC_IDENTITY_AUTO_DISCOVERY: 'false' }).mac;
  await mac.doSign({ app: 'synthetic.app', platform: 'darwin' }, sign, null);
  assert.deepEqual(observed, [['synthetic.app', null]]);
});

test('signature classification only runs after strict verification succeeds', () => {
  const { readMacSignature } = require('../../../build/verify-package');
  const calls = [];
  const type = readMacSignature('synthetic.app', (_file, args) => {
    calls.push(args);
    return { status: 0, stderr: 'Signature=adhoc' };
  });
  assert.equal(type, 'adhoc');
  assert.deepEqual(calls, [
    ['--verify', '--deep', '--strict', 'synthetic.app'],
    ['-dvvv', 'synthetic.app'],
  ]);
});
