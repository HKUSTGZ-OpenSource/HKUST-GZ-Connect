'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const {
  createIntegrationRuntimeContext,
  validateIntegrationAccountAuthority,
} = require('../../lib/integrations/integration-runtime-context');

const profileDocument = JSON.parse(fs.readFileSync(path.join(
  __dirname, '..', '..', 'assets', 'profiles', 'hkustgz', 'school-profile.json'), 'utf8'));
const account = Object.freeze({
  schemaVersion: 1,
  accountKey: `account-${'a'.repeat(32)}`,
  accountRevision: 2,
  accountCredentialRevision: 3,
  role: 'primary',
  state: 'enabled',
  profileId: 'hkustgz',
  profileRevision: 1,
  gatewayOrigin: 'https://remote.hkust-gz.edu.cn',
  protocolFamily: 'easyconnect-password-modern-l3-v1',
  workspaceKey: `workspace-${'b'.repeat(32)}`,
  activeCredentialVersion: 1,
  createdAt: 1_800_000_000_000,
  updatedAt: 1_800_000_000_100,
});
const workspaceState = Object.freeze({
  schemaVersion: 1,
  profileId: 'hkustgz',
  profileRevision: 1,
  accountKey: account.accountKey,
  accountRevision: account.accountRevision,
  workspaceKey: account.workspaceKey,
  activeContextEpoch: 4,
});
const proxyCredential = Object.freeze({
  reference: () => `credential-${'c'.repeat(32)}`,
  withStrings: (callback) => callback('A'.repeat(32), 'B'.repeat(32)),
});
const settings = Object.freeze({
  port: 6180,
  strictProxyAuth: true,
  proxySecurityVersion: 3,
  routeDomains: ['hkust-gz.edu.cn', 'hkust.edu.hk'],
  customResources: [],
});
const pacSource = "function FindProxyForURL(url, host) { return 'SOCKS5 127.0.0.1:6180'; }";

test('runtime context binds exact Profile Account listener credential rules and PAC without public keys', () => {
  const context = createIntegrationRuntimeContext({
    authority: { account, workspaceState }, profileDocument, settings,
    proxyCredential, pacSource, engineGeneration: null,
  });
  const binding = context.bindingFor('clash_mihomo_yaml', 2);
  assert.equal(binding.profileId, 'hkustgz');
  assert.equal(binding.accountRevision, 2);
  assert.equal(binding.accountCredentialRevision, 3);
  assert.equal(binding.activeContextEpoch, 4);
  assert.equal(binding.credentialRef, `credential-${'c'.repeat(32)}`);
  assert.equal(binding.networkRulesDigest, context.networkRules.rulesDigest);
  assert.equal(binding.engineGeneration, null, 'durable adapters do not stale on ordinary Engine restart');
});

test('runtime accepts the already-validated Account authority returned by persistence', () => {
  const normalizedAccount = validateIntegrationAccountAuthority(account);
  const context = createIntegrationRuntimeContext({
    authority: { account: normalizedAccount, workspaceState },
    profileDocument,
    settings: { ...settings, strictProxyAuth: false },
    proxyCredential,
    pacSource,
  });
  assert.equal(
    context.bindingFor('clash_mihomo_yaml', 1).listenerKind,
    'socks5-optional-authentication',
  );
});

test('strict and optional authentication produce distinct usable listener bindings', () => {
  const strict = createIntegrationRuntimeContext({
    authority: { account, workspaceState }, profileDocument, settings, proxyCredential, pacSource,
  }).bindingFor('clash_mihomo_yaml', 1);
  const optional = createIntegrationRuntimeContext({
    authority: { account, workspaceState }, profileDocument,
    settings: { ...settings, strictProxyAuth: false }, proxyCredential, pacSource,
  }).bindingFor('clash_mihomo_yaml', 1);
  assert.equal(strict.listenerKind, 'socks5-authenticated');
  assert.equal(optional.listenerKind, 'socks5-optional-authentication');
  assert.notEqual(strict.bindingDigest, optional.bindingDigest);
  assert.throws(() => createIntegrationRuntimeContext({
    authority: { account, workspaceState }, profileDocument,
    settings: { ...settings, strictProxyAuth: 'false' }, proxyCredential, pacSource,
  }), { code: 'INTEGRATION_LISTENER_UNAVAILABLE' });
});

test('Profile and authority drift fail before integration payload generation', () => {
  assert.throws(() => createIntegrationRuntimeContext({
    authority: { account: { ...account, profileId: 'other' }, workspaceState },
    profileDocument, settings, proxyCredential, pacSource,
  }));
});

test('VS Code context is independent from website-rule and PAC export inputs', () => {
  const context = createIntegrationRuntimeContext({
    adapterId: 'vscode_remote_ssh',
    authority: { account, workspaceState }, profileDocument,
    settings: { ...settings, customResources: [
      { url: 'https://same.example.edu/one', route: 'direct' },
      { url: 'https://same.example.edu/two', route: 'direct' },
    ] },
    userRules: [{ invalid: true }],
    serverResources: [{ url: 'javascript:bad', route: 'campus' }],
    proxyCredential,
    pacSource: 'not a PAC',
  });
  assert.equal(context.bindingFor('vscode_remote_ssh', 1).adapterId, 'vscode_remote_ssh');
  assert.throws(() => context.bindingFor('clash_mihomo_yaml', 1), {
    code: 'INTEGRATION_ADAPTER_UNAVAILABLE',
  });
  assert.equal(context.networkRules.domainPolicy.userExact.length, 0);
  assert.equal(context.networkRules.domainPolicy.customExact.length, 0);
});

const { createExternalIntegrationRuntime } = require('../../lib/ipc/integration-center-suite');
const { createPrivateStorageEffects } = require('../../lib/platform/storage/private-file');
const { normalizeDomainRoutePolicy } = require('../../lib/routing/policy/domain-route-policy');

function guideFixture(t) {
  const root = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'guide 学校 '));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const resources = path.join(root, '.mount-test');
  fs.mkdirSync(resources);
  const guideFile = path.join(root, 'network-integration.md');
  fs.copyFileSync(path.resolve(__dirname, '../../network-integration.md'), path.join(resources, path.basename(guideFile)));
  const f = { root, resources, guideFile, locale: 'zh', settings: { ...settings, username: 'never-share' },
    listener: { port: 6180, authentication: 'required' }, dnsMode: 'gateway', clipboard: [], opened: [],
    cidrs: [], reads: 0, writes: 0, policy: normalizeDomainRoutePolicy({
      userRules: [{ host: 'private.example', route: 'campus', includeSubdomains: false, updatedAt: 1 }],
      schoolDomains: ['example'], directPartnerDomains: ['outside.example'],
      customResources: [{ url: 'https://custom.example/a?never-share', route: 'campus' }],
      serverResources: [{ url: 'https://public.example/a?never-share', route: 'direct' }],
    }) };
  const unavailable = () => assert.fail('no export, credential, PAC, or sidecar access');
  const effects = createPrivateStorageEffects();
  f.runtime = ({ enabled = true, firstLaunch = false } = {}) => createExternalIntegrationRuntime({
    enabled, workspaceRoot: root, getAuthority: () => {
      f.reads++;
      if (f.missingAuthority) return null;
      return { account, workspaceState, layout: { root, workspace: { root } } };
    },
    withProfileDocument: fn => fn(profileDocument),
    getSettings: () => f.settings, getDomainPolicy: () => f.policy, getCampusCidrs: () => f.cidrs,
    getProxyCredential: unavailable, getPacSource: unavailable, ensureSidecar: unavailable, selectTarget: unavailable,
    helperPath: f.helper || path.join(root, 'ec-proxy-command'), credentialFile: path.join(root, 'never-share'),
    writeClipboard: text => { f.clipboard.push(text); return !f.refuseCopy; },
    guide: { firstLaunch, userData: root, resourceRoot: resources, runTransaction: async ({ commit }) => {
        f.locked = true;
        try { return await commit(); } finally { f.locked = false; }
      }, getLocale: () => f.locale, getListener: () => f.listener,
      getDnsMode: () => f.dnsMode, openPath: async file => { f.opened.push(file); return f.openError || ''; } },
    privateStorageEffects: { ...effects, atomicWritePrivateFile: (...args) => {
      f.writes++; return !f.refuseWrite && effects.atomicWritePrivateFile(...args);
    } },
  });
  f.create = () => f.runtime().guide;
  f.document = () => fs.readFileSync(guideFile, 'utf8');
  f.data = () => JSON.parse(f.document().split('```json\n')[1].split('\n```')[0]);
  f.guide = f.create();
  return f;
}

test('short prompt references a verified local guide beyond the AppImage mount, without credentials', async t => {
  const f = guideFixture(t);
  f.guide.refresh(true);
  assert.equal(f.reads, 0);
  assert.equal(fs.existsSync(f.guideFile), false);
  await f.guide.run('prompt');
  const prompt = f.clipboard.at(-1);
  assert.match(prompt, /校园.*HPC.*VS Code.*Codex/u);
  assert.equal(prompt.split('\n').at(-1), f.guideFile);
  assert.equal(prompt.length - f.guideFile.length < 210, true);
  const document = f.document();
  assert.doesNotMatch(document, /never-share|username|account-|workspace-|credential-[a-z0-9]{20}|10\.0\.0\.0\/8|\.mount-test/i);
  assert.deepEqual(f.data().listener, { protocol: 'SOCKS5', host: '127.0.0.1', port: 6180, authentication: 'required' });
  assert.equal(f.data().dnsMode, 'gateway');
  assert.deepEqual(f.data().campusCidrs, []);
  assert.deepEqual(f.data().rules, [
    'DOMAIN,remote.hkust-gz.edu.cn,DIRECT', 'DOMAIN,private.example,CAMPUS',
    'DOMAIN,custom.example,CAMPUS', 'DOMAIN,public.example,DIRECT',
    'DOMAIN-SUFFIX,outside.example,DIRECT', 'DOMAIN-SUFFIX,example,CAMPUS',
  ]);
  if (process.platform !== 'win32') assert.equal(fs.statSync(f.guideFile).mode & 0o077, 0);
  await f.guide.run('open');
  assert.deepEqual(f.opened, [f.guideFile]);
  f.locale = 'en';
  await f.guide.run('prompt');
  assert.match(f.clipboard.at(-1), /campus.*HPC.*VS Code.*Codex/iu);
  await f.guide.run('copy');
  assert.equal(f.clipboard.at(-1), document);
  fs.rmSync(f.resources, { recursive: true });
  assert.equal(f.document(), document);
});

test('published guide refreshes only on listener, DNS and policy changes and retires offline', async t => {
  const f = guideFixture(t);
  await f.guide.run('prompt');
  const reads = f.reads;
  for (let i = 0; i < 100; i++) f.guide.refresh();
  assert.equal(f.reads, reads);
  f.guide.refresh(true);
  assert.equal(f.writes, 1);
  f.policy.userExact[0].route = 'direct'; f.cidrs = ['192.0.2.0/24'];
  f.guide.refresh(true);
  assert.equal(f.data().rules[1], 'DOMAIN,private.example,DIRECT');
  assert.equal(f.data().rules.at(-1), 'IP-CIDR,192.0.2.0/24,CAMPUS,no-resolve');
  f.settings = { ...f.settings, port: 6181, strictProxyAuth: false };
  f.guide.refresh(true);
  assert.equal(f.data().listener, null, 'a newly saved port is not yet bound');
  await assert.rejects(f.guide.run('prompt'), { code: 'INTEGRATION_LISTENER_UNAVAILABLE' });
  assert.equal(f.clipboard.length, 1);
  f.listener = { port: 6181, authentication: 'none' }; f.dnsMode = 'vpn_profile';
  f.guide.refresh();
  assert.equal(f.data().listener.port, 6181);
  assert.equal(f.data().listener.authentication, 'none');
  assert.equal(f.data().dnsMode, 'vpn_profile');
  f.dnsMode = 'disabled'; f.guide.refresh();
  assert.equal(f.data().dnsMode, 'disabled');
  f.listener = null; f.guide.refresh();
  assert.equal(f.data().listener, null);
  f.listener = { port: 6181, authentication: 'optional' };
  const afterRestart = f.create();
  afterRestart.refresh(true);
  assert.equal(f.data().listener.authentication, 'optional');
  afterRestart.retire();
  assert.equal(f.data().listener, null);
  afterRestart.refresh(true);
  assert.equal(f.data().listener, null);
});

test('unreadable targets never produce a path prompt, full copy remains available without disk writes', async t => {
  const f = guideFixture(t);
  f.refuseWrite = true;
  await assert.rejects(f.guide.run('prompt'));
  assert.equal(f.clipboard.length, 0);
  await f.guide.run('copy');
  assert.match(f.clipboard.at(-1), /DOMAIN,private.example,CAMPUS/);
  f.refuseWrite = false; f.openError = 'never-share';
  await assert.rejects(f.guide.run('open'), { code: 'INTEGRATION_GUIDE_OPEN_FAILED' });
  f.refuseCopy = true;
  await assert.rejects(f.guide.run('prompt'), { code: 'INTEGRATION_GUIDE_COPY_FAILED' });
  f.refuseCopy = false;
  fs.unlinkSync(f.guideFile);
  fs.linkSync(path.join(f.resources, path.basename(f.guideFile)), f.guideFile);
  await assert.rejects(f.guide.run('prompt'));
  await assert.rejects(f.guide.run('open'));
  assert.equal(f.opened.length, 1);
});

test('strict guidance includes the existing SSH helper invocation, never its private file contents', async t => {
  const f = guideFixture(t);
  const helper = path.join(f.root, 'ec-proxy-command');
  const sidecar = path.join(f.root, 'never-share');
  fs.writeFileSync(helper, 'synthetic helper', { mode: 0o700 });
  fs.writeFileSync(sidecar, 'synthetic-unreadable-content', { mode: 0o600 });
  await f.guide.run('prompt');
  assert.equal(f.data().sshProxyCommand, require('../../lib/integrations/external-proxy-config')
    .buildSshProxyCommand({ helperPath: helper, credentialFile: sidecar, profileId: 'hkustgz' }).split('\n').at(-1));
  assert.doesNotMatch(f.document(), /synthetic-unreadable-content/u);
  assert.doesNotMatch(f.clipboard[0], /never-share|ProxyCommand/u);
  f.listener = null;
  f.guide.refresh();
  assert.equal(f.data().sshProxyCommand, null);
  assert.doesNotMatch(f.document(), /never-share/u);
});

test('a new desktop can use the local guide before workspace migration without enabling legacy exports', async t => {
  const f = guideFixture(t);
  f.missingAuthority = true;
  await assert.rejects(f.guide.run('prompt'));
  const first = f.runtime({ enabled: false, firstLaunch: true });
  assert.equal(first.list().every(entry => entry.compatibilityState === 'unavailable'), true);
  await assert.rejects(first.prepare(), { code: 'INTEGRATION_ADAPTER_UNAVAILABLE' });
  await first.guide.run('prompt');
  assert.equal(f.data().listener.port, 6180);
  assert.equal(f.runtime({ enabled: false }).guide, undefined, 'migration recovery must remain disabled');
  f.missingAuthority = false;
  await assert.rejects(first.guide.run('prompt'));
});

test('foreign documents, invalid templates and failed refreshes do not trigger repeated reads or unsafe writes', async t => {
  const f = guideFixture(t);
  fs.writeFileSync(f.guideFile, 'unrelated content', { mode: 0o600 });
  f.guide.refresh(true);
  const reads = f.reads;
  for (let i = 0; i < 10; i++) f.guide.refresh();
  assert.equal(f.reads, reads);
  await assert.rejects(f.guide.run('prompt'));
  assert.equal(f.document(), 'unrelated content');
  fs.writeFileSync(path.join(f.resources, path.basename(f.guideFile)), 'invalid');
  await assert.rejects(f.guide.run('copy'));
  assert.equal(f.clipboard.length, 0);
});

test('a stalled Markdown handler never blocks the policy queue or disables the fallback indefinitely', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = guideFixture(t);
  f.openError = new Promise(() => {});
  const result = assert.rejects(f.guide.run('open'), { code: 'INTEGRATION_GUIDE_OPEN_FAILED' });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.locked, false);
  t.mock.timers.tick(10_000);
  await result;
  await f.guide.run('copy');
  assert.equal(f.clipboard[0], f.document());
});

test('an AppImage remount refreshes the helper reference without moving the user guide', async t => {
  const f = guideFixture(t);
  fs.writeFileSync(path.join(f.root, 'never-share'), 'synthetic-unreadable-content', { mode: 0o600 });
  for (const mount of ['.mount-one', '.mount-two']) {
    const location = path.join(f.root, mount);
    fs.mkdirSync(location);
    f.helper = path.join(location, 'ec-proxy-command');
    fs.writeFileSync(f.helper, 'synthetic', { mode: 0o700 });
    const guide = f.create();
    if (!f.clipboard.length) await guide.run('prompt');
    else guide.refresh(true);
    assert.equal(f.clipboard[0].split('\n').at(-1), f.guideFile);
    assert.equal(f.data().sshProxyCommand.includes(mount), true);
    assert.doesNotMatch(f.document(), /synthetic-unreadable-content/u);
    fs.rmSync(location, { recursive: true });
  }
  assert.doesNotMatch(f.document(), /mount-one/u);
});

test('profile retirement retries an offline publication if the last status refresh failed', async t => {
  const f = guideFixture(t);
  await f.guide.run('prompt');
  f.listener = null;
  f.refuseWrite = true;
  f.guide.refresh();
  assert.equal(f.data().listener.port, 6180);
  f.refuseWrite = false;
  f.guide.retire();
  assert.equal(f.data().listener, null);
  await assert.rejects(f.guide.run('open'));
});

test('deleting the local copy stops background publication until the user requests it again', async t => {
  const f = guideFixture(t);
  await f.guide.run('prompt');
  fs.unlinkSync(f.guideFile);
  f.guide.refresh(true);
  assert.equal(fs.existsSync(f.guideFile), false);
  await f.guide.run('open');
  assert.equal(f.data().listener.port, 6180);
  fs.unlinkSync(f.guideFile);
  f.guide.retire();
  assert.equal(fs.existsSync(f.guideFile), false);
});
