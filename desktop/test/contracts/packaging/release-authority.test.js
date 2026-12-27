'use strict';

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const yaml = require('js-yaml');
const { release } = require('../../../../.github/scripts/release-tag');

const repository = 'HKUSTGZ-OpenSource/HKUST-GZ-Connect';
const sha = 'a'.repeat(40);
const tagSha = 'b'.repeat(40);
const other = 'c'.repeat(40);
const version = '2.2.0';
const tag = 'v' + version;
const tagRef = 'refs/tags/' + tag;
const contexts = [
  ['ci.yml', 'secret-scan', 'package-verifier', 'desktop', 'desktop-electron', 'windows-private-file', 'engine'],
  ['ec-compat-watch.yml', 'offline-tests'],
  ['android.yml', 'android-emulator'],
];

function fixture(mode = 'create') {
  const env = { GITHUB_REPOSITORY: repository, GITHUB_SHA: sha, GITHUB_REF: 'refs/heads/main',
    GITHUB_EVENT_NAME: 'workflow_dispatch', RELEASE_MODE: mode, EXPECTED_MAIN_SHA: sha, RELEASE_VERSION: version,
    RELEASE_SIGNING_MODE: ['sign', 'publish'].includes(mode) ? 'environment' : 'local' };
  if (['handoff', 'sign', 'publish'].includes(mode)) env.GITHUB_REF = tagRef;
  const manifest = { version };
  const lock = { version, packages: { '': { version } } };
  const checks = [];
  const runs = contexts.map(([filename, ...names], index) => {
    const id = index + 11;
    for (const name of names) checks.push({ name, head_sha: sha, app: { id: 15368 },
      status: 'completed', conclusion: 'success', check_suite: { id } });
    return { id, head_sha: sha, head_branch: 'main', event: 'push', status: 'completed',
      conclusion: 'success', path: '.github/workflows/' + filename, check_suite_id: id };
  });
  const branch = { commit: { sha }, protection: { required_status_checks: {
    checks: checks.slice(0, 7).map(({ name }) => ({ context: name, app_id: 15368 })),
  } } };
  const object = { sha: tagSha, tag, object: { type: 'commit', sha } };
  const ref = { ref: tagRef, object: { type: 'tag', sha: tagSha } };
  const state = { env, manifest, lock, runs, checks, branch, object, ref, writes: [], calls: [],
    hasTag: ['resume', 'handoff', 'sign', 'publish'].includes(mode), releases: [] };
  async function request(endpoint, body) {
    state.calls.push(endpoint);
    if (body) state.writes.push([endpoint, body]);
    state.before?.(endpoint);
    if (endpoint === 'branches/main') return branch;
    if (endpoint === 'git/ref/heads/main') return { ref: 'refs/heads/main', object: { type: 'commit', sha: state.main || sha } };
    if (endpoint === 'git/ref/heads/' + tag) return state.conflict || null;
    if (endpoint === 'git/ref/tags/' + tag) return state.hasTag ? ref : null;
    if (endpoint === 'git/tags/' + tagSha) return object;
    if (endpoint === 'releases/tags/' + tag) return state.published || null;
    if (endpoint.startsWith('releases?')) return state.releases;
    if (endpoint.startsWith('actions/runs?')) {
      assert.ok(endpoint.includes('head_sha=' + sha));
      return { total_count: state.runCount ?? runs.length, workflow_runs: runs };
    }
    if (endpoint.startsWith('commits/' + sha + '/check-runs?')) return { total_count: checks.length, check_runs: checks };
    if (endpoint === 'git/tags') return object;
    if (endpoint === 'git/refs') { state.hasTag = true; return ref; }
    if (endpoint === 'actions/workflows/build.yml/dispatches') return { workflow_run_id: 321 };
    throw new Error('Unexpected API endpoint ' + endpoint);
  }
  state.run = (write = true) => release({ env, manifest, lock, request, write, log() {} });
  return state;
}

test('review and tag builds are read-only until an explicit main launch', async () => {
  for (const mode of ['verify', 'create', 'resume', 'handoff', 'sign', 'publish']) {
    const f = fixture(mode);
    await f.run(false);
    assert.deepEqual(f.writes, []);
  }
  const f = fixture();
  await f.run();
  assert.deepEqual(f.writes, [
    ['git/tags', { tag, message: 'hkustgzconnect ' + version, object: sha, type: 'commit' }],
    ['git/refs', { ref: tagRef, sha: tagSha }],
    ['actions/workflows/build.yml/dispatches', { ref: tag, inputs: { signing_mode: 'local' } }],
  ]);
  assert.ok(f.calls.indexOf('git/refs') < f.calls.lastIndexOf('git/ref/tags/' + tag));
});

test('no write is possible for an untrusted ref, drifted main, missing gate or release collision', async () => {
  const cases = [
    f => { f.env.GITHUB_REF = 'refs/heads/demo'; },
    f => { f.env.GITHUB_REPOSITORY = 'fork/copy'; },
    f => { f.env.GITHUB_EVENT_NAME = 'pull_request'; },
    f => { f.env.EXPECTED_MAIN_SHA = other; },
    f => { f.env.RELEASE_VERSION = '2.2.0\n'; },
    f => { f.env.RELEASE_MODE = 'invalid'; },
    f => { f.env.RELEASE_SIGNING_MODE = 'invalid'; },
    f => { f.branch.commit.sha = other; },
    f => { f.lock.version = '2.1.2'; },
    f => { f.lock.packages[''].version = '2.1.2'; },
    f => { f.manifest.version = '2.2.1'; },
    f => { f.branch.protection.required_status_checks.checks.pop(); },
    f => { f.branch.protection.required_status_checks.checks[0].app_id = 1; },
    f => { f.runs[0].event = 'workflow_dispatch'; },
    f => { f.runs[1].event = 'pull_request'; },
    f => { f.runs[2].head_branch = 'other'; },
    f => { f.runs[2].head_sha = other; },
    f => { f.runs[2].conclusion = 'failure'; },
    f => { f.runs.push({ ...f.runs[2], id: 100, status: 'in_progress', conclusion: null }); },
    f => { f.runs[2].path = '.github/workflows/fake.yml'; },
    f => { f.runCount = 150; },
    f => { f.checks[0].app.id = 1; },
    f => { f.checks[0].head_sha = other; },
    f => { f.checks[6].check_suite.id = f.checks[1].check_suite.id; },
    f => { f.checks[7].conclusion = 'skipped'; },
    f => { f.checks[7].status = 'queued'; },
    f => { f.checks.push(f.checks[7]); },
    f => { f.hasTag = true; },
    f => { f.conflict = {}; },
    f => { f.published = { tag_name: tag }; },
    f => { f.releases.push({ draft: true, tag_name: tag }); },
    f => { f.main = other; },
    f => { f.before = endpoint => { if (endpoint === 'branches/main') throw new Error('API failure'); }; },
  ];
  for (const [index, change] of cases.entries()) {
    const f = fixture();
    change(f);
    await assert.rejects(f.run(), undefined, 'case ' + index);
    assert.deepEqual(f.writes, [], 'case ' + index);
  }
  for (let i = 0; i < 8; i++) {
    const f = fixture();
    f.checks.splice(i, 1);
    await assert.rejects(f.run());
    assert.deepEqual(f.writes, []);
  }
});

test('resume rechecks the immutable tag, never moves it and refuses a second dispatch', async () => {
  const resumed = fixture('resume');
  resumed.runs[2].event = 'workflow_dispatch';
  await resumed.run();
  assert.deepEqual(resumed.writes, [['actions/workflows/build.yml/dispatches', { ref: tag, inputs: { signing_mode: 'local' } }]]);
  for (const change of [
    f => { f.hasTag = false; },
    f => { f.ref.object.type = 'commit'; },
    f => { f.object.object.sha = other; },
    f => { f.object.tag = 'v2.2.1'; },
    f => { f.runs.push({ ...f.runs[0], path: '.github/workflows/build.yml', event: 'workflow_dispatch',
      head_branch: tag, status: 'queued', conclusion: null }); },
  ]) {
    const f = fixture('resume');
    change(f);
    await assert.rejects(f.run());
    assert.deepEqual(f.writes, []);
  }
  const f = fixture();
  f.before = endpoint => { if (endpoint === 'actions/workflows/build.yml/dispatches') throw new Error('dispatch unknown'); };
  await assert.rejects(f.run(), /dispatch unknown/);
  assert.equal(f.hasTag, true);
  assert.equal(f.writes.length, 3);
});

test('tag handoff, signing and publication require the exact existing tag and no published or draft release', async () => {
  for (const mode of ['handoff', 'sign', 'publish']) {
    for (const change of [
      f => { f.env.GITHUB_REF = 'refs/heads/main'; },
      f => { f.env.GITHUB_REF = 'refs/tags/v2.2.1'; },
      f => { f.object.object.sha = other; },
      f => { f.releases.push({ tag_name: tag, draft: true }); },
    ]) {
      const f = fixture(mode);
      change(f);
      await assert.rejects(f.run(false));
      assert.deepEqual(f.writes, []);
    }
  }
});

test('local handoff cannot sign or publish and environment signing remains an explicit dispatch', async () => {
  const automatic = fixture();
  automatic.env.RELEASE_SIGNING_MODE = 'environment';
  await automatic.run();
  assert.deepEqual(automatic.writes.at(-1), ['actions/workflows/build.yml/dispatches',
    { ref: tag, inputs: { signing_mode: 'environment' } }]);
  for (const mode of ['handoff', 'sign', 'publish']) {
    const wrong = fixture(mode);
    wrong.env.RELEASE_SIGNING_MODE = mode === 'handoff' ? 'environment' : 'local';
    await assert.rejects(wrong.run(false), /signing mode/u);
    assert.deepEqual(wrong.writes, []);
  }
  const missing = fixture('handoff');
  missing.checks.pop();
  await assert.rejects(missing.run(false));
  assert.deepEqual(missing.writes, []);
});

test('lost main and failed readbacks stop before a new ref or build is created', async () => {
  for (const [endpoint, expectedWrites] of [['git/tags', 1], ['git/refs', 2]]) {
    const f = fixture();
    f.before = path => { if (path === endpoint) f.main = other; };
    await assert.rejects(f.run(), /main moved/);
    assert.equal(f.writes.length, expectedWrites);
  }
  const f = fixture();
  f.before = path => { if (path === 'git/refs') f.ref.object.sha = other; };
  await assert.rejects(f.run(), /annotated tag/);
  assert.equal(f.writes.length, 2);
});

test('release installer shell rejects changed, missing, extra, swapped and unsigned inputs',
  { skip: process.platform !== 'linux' && 'installer assembly runs on Ubuntu' }, t => {
    const build = yaml.load(fs.readFileSync(path.join(__dirname, '../../../../.github/workflows/build.yml'), 'utf8'));
    const script = build.jobs.release.steps.find(step => step.name === 'Validate release installers').run;
    const expected = ['mac-arm64.dmg', 'mac-x64.dmg', 'win-x64.exe', 'linux-x86_64.AppImage', 'android.apk'];
    const digest = createHash('sha256').update('android.apk').digest('hex');
    function assemble(change, pin = digest) {
      const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'release-installers-'));
      t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
      const files = expected.map(suffix => {
        const platform = suffix.split(/[-.]/u)[0];
        const file = path.join(cwd, 'download', 'hkustgzconnect-' + platform, 'hkustgzconnect-' + version + '-' + suffix);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, suffix);
        return file;
      });
      change?.(files);
      const result = spawnSync('bash', ['-c', script], {
        cwd, encoding: 'utf8', env: { PATH: '/usr/bin:/bin', GITHUB_REF_NAME: tag, ANDROID_APK_SHA256: pin },
      });
      assert.ifError(result.error);
      if (result.status === 0) {
        assert.deepEqual(fs.readdirSync(path.join(cwd, 'artifacts')).sort(), files.map(p => path.basename(p)).sort());
      }
      return result.status;
    }
    assert.equal(assemble(), 0);
    for (const swap of [
      files => fs.unlinkSync(files[1]),
      files => fs.writeFileSync(files[2], ''),
      files => fs.renameSync(files[0], files[0].replace(version, '2.1.2')),
      files => fs.writeFileSync(files[4], 'different signing identity'),
      files => fs.writeFileSync(path.join(path.dirname(files[4]), '.extra.apk'), 'unexpected'),
      files => fs.renameSync(files[4], path.join(path.dirname(files[3]), path.basename(files[4]))),
      files => { fs.unlinkSync(files[3]); fs.symlinkSync(files[0], files[3]); },
      files => fs.renameSync(files[4], path.join(path.dirname(files[4]), 'hkustgzconnect-android-unsigned.apk')),
    ]) assert.notEqual(assemble(swap), 0);
    assert.notEqual(assemble(null, ''), 0);
  });

test('signer input shell matches the one tested APK before any signing or SDK invocation',
  { skip: process.platform !== 'linux' && 'signing runs on Ubuntu' }, t => {
    const build = yaml.load(fs.readFileSync(path.join(__dirname, '../../../../.github/workflows/build.yml'), 'utf8'));
    const step = build.jobs['sign-android'].steps.find(row => row.name === 'Check signer input and Android build tools');
    assert.equal(step.env.UNSIGNED_APK_SHA256, '${{ needs.android.outputs.unsigned-sha256 }}');
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'release-input-'));
    t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
    const apk = path.join(cwd, 'unsigned', 'hkustgzconnect-android-unsigned.apk');
    const sdk = path.join(cwd, 'cmdline-tools/latest/bin/sdkmanager');
    fs.mkdirSync(path.dirname(sdk), { recursive: true });
    fs.mkdirSync(path.dirname(apk));
    fs.writeFileSync(sdk, '#!/bin/sh\nprintf "%s" "$1"\n', { mode: 0o700 });
    fs.writeFileSync(apk, 'tested');
    const digest = createHash('sha256').update('tested').digest('hex');
    function run(pin) {
      return spawnSync('bash', ['-c', step.run], { cwd, encoding: 'utf8',
        env: { ANDROID_HOME: cwd, PATH: '/usr/bin:/bin', UNSIGNED_APK_SHA256: pin } });
    }
    const good = run(digest);
    assert.equal(good.status, 0);
    assert.equal(good.stdout, 'build-tools;36.0.0');
    assert.notEqual(run('').status, 0);
    fs.writeFileSync(apk, 'substituted');
    const changed = run(digest);
    assert.notEqual(changed.status, 0);
    assert.equal(changed.stdout, '');
    fs.writeFileSync(apk, 'tested');
    fs.writeFileSync(apk + '.extra', 'test');
    assert.notEqual(run(digest).status, 0);
  });

test('release workflow boundaries keep the compatibility push offline and tag signing isolated', () => {
  const read = name => yaml.load(fs.readFileSync(path.join(__dirname, '../../../../.github/workflows', name), 'utf8'));
  const compat = read('ec-compat-watch.yml');
  assert.deepEqual(compat.on.push, { branches: ['main'] });
  assert.equal(compat.jobs['live-compatibility'].if,
    "github.event_name == 'schedule' || github.event_name == 'workflow_dispatch'");
  const launch = read('release-tag.yml');
  assert.deepEqual(Object.keys(launch.on), ['workflow_dispatch']);
  assert.equal(launch.on.workflow_dispatch.inputs.mode.default, 'verify');
  assert.equal(launch.jobs.release.environment, 'release');
  assert.deepEqual(launch.jobs.release.permissions, { contents: 'write', actions: 'write', checks: 'read' });
  assert.deepEqual(launch.jobs.check.permissions, { contents: 'read', actions: 'read', checks: 'read' });
  assert.match(launch.jobs.release.if, /github\.ref == 'refs\/heads\/main'/u);
  const build = read('build.yml');
  assert.equal(build.jobs.android.uses, './.github/workflows/android.yml');
  assert.equal(build.jobs.android.secrets, undefined);
  assert.deepEqual(build.jobs['sign-android'].needs, ['build', 'android']);
  assert.equal(build.jobs['sign-android'].environment, 'release');
  assert.match(build.jobs['sign-android'].if, /startsWith\(github.ref, 'refs\/tags\/'\)/u);
  assert.deepEqual(build.jobs['sign-android'].permissions, { contents: 'read', actions: 'read', checks: 'read' });
  const signers = build.jobs['sign-android'].steps.filter(step => JSON.stringify(step).includes('ANDROID_KEYSTORE'));
  assert.equal(signers.length, 1);
  assert.match(signers[0].run, /python3 android\/tools\/sign\.py/u);
  assert.deepEqual(build.jobs.release.needs, ['build', 'android', 'sign-android']);
  assert.equal(build.jobs.release.environment, 'release');
  assert.deepEqual(build.jobs.release.permissions, { contents: 'write' });
  assert.match(build.jobs.release.if, /startsWith\(github.ref, 'refs\/tags\/'\)/u);
  assert.equal(build.jobs.release.steps.at(-1).with.overwrite_files, false);
});

test('release PR validation calls the read-only native matrix without credentials', () => {
  const read = name => yaml.load(fs.readFileSync(path.join(__dirname, '../../../../.github/workflows', name), 'utf8'));
  const ci = read('ci.yml');
  assert.ok(Object.hasOwn(ci.on, 'pull_request'));
  assert.ok(!Object.hasOwn(ci.on, 'pull_request_target'));
  const native = './.github/workflows/native-installers.yml';
  assert.deepEqual(ci.jobs['native-installers'], {
    if: "github.event_name == 'pull_request' && github.base_ref == 'main' && " +
      "github.event.pull_request.head.repo.full_name == github.repository && startsWith(github.head_ref, 'release/')",
    permissions: { contents: 'read' },
    uses: native,
  });
  const installer = read('native-installers.yml');
  assert.deepEqual(Object.keys(installer.on), ['workflow_call']);
  assert.deepEqual(installer.permissions, { contents: 'read' });
  assert.deepEqual(Object.keys(installer.jobs), ['build']);
  const job = installer.jobs.build;
  assert.equal(job.environment, undefined);
  assert.equal(job.permissions, undefined);
  assert.equal(job.env.CSC_IDENTITY_AUTO_DISCOVERY, 'false');
  const checkout = job.steps.find(step => step.uses?.startsWith('actions/checkout@'));
  assert.equal(checkout.with['persist-credentials'], false);
  const build = read('build.yml');
  assert.deepEqual(Object.keys(build.on), ['push', 'workflow_dispatch']);
  assert.deepEqual(build.on.push, { tags: ['v*'] });
  assert.deepEqual(build.permissions, { contents: 'read' });
  const tag = "github.repository == 'HKUSTGZ-OpenSource/HKUST-GZ-Connect' && " +
    "github.ref_type == 'tag' && startsWith(github.ref, 'refs/tags/v')";
  assert.deepEqual(build.jobs.preview, { if: '!(' + tag + ')', uses: native });
  const desktopKeys = ['MAC_CSC_LINK', 'MAC_CSC_KEY_PASSWORD', 'APPLE_ID', 'APPLE_APP_SPECIFIC_PASSWORD',
    'APPLE_TEAM_ID', 'WIN_CSC_LINK', 'WIN_CSC_KEY_PASSWORD'];
  assert.deepEqual(installer.on.workflow_call.secrets, Object.fromEntries(desktopKeys.map(k => [k, { required: false }])));
  assert.deepEqual(build.jobs.build, {
    if: tag, uses: native,
    secrets: Object.fromEntries(desktopKeys.map(k => [k, '$' + "{{ inputs.signing_mode == 'environment' && secrets." + k + " || '' }}"])),
  });
  const steps = job.steps.filter(step => JSON.stringify(step).includes('secrets.'));
  assert.deepEqual(steps.map(step => step.name), ['Configure macOS signing', 'Configure Windows signing']);
  for (const [i, platform] of ['mac', 'win'].entries()) {
    assert.equal(steps[i].if, "matrix.platform == '" + platform + "' && " + tag);
  }
  const android = read('android.yml');
  assert.deepEqual(android.permissions, { contents: 'read' });
  assert.deepEqual(android.on.push.branches, ['main']);
  for (const event of ['push', 'pull_request']) {
    for (const trigger of ['.github/workflows/build.yml', '.github/workflows/native-installers.yml',
      '.github/workflows/release-tag.yml', '.github/scripts/release-tag.js', 'RELEASE_NOTES_*.md']) {
      assert.ok(android.on[event].paths.includes(trigger), event + ' must cover ' + trigger);
    }
  }
});

test('installer evidence binds the checked-out merge to its two parents and resulting source tree', t => {
  const file = path.join(__dirname, '../../../../.github/workflows/native-installers.yml');
  const steps = yaml.load(fs.readFileSync(file, 'utf8')).jobs.build.steps;
  const source = steps.find(step => step.name === 'Verify installer source');
  assert.ok(steps.indexOf(source) < steps.findIndex(step => step.name === 'Install deps'));
  const script = source.run.match(/^node <<'NODE'\n([\s\S]*?)\nNODE\s*$/u)[1];
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'connect-source-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => {
    const r = spawnSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid',
      '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.trim();
  };
  git('init', '-b', 'main');
  git('commit', '--allow-empty', '-m', 'base');
  const base = git('rev-parse', 'HEAD');
  git('checkout', '-b', 'release/test');
  git('commit', '--allow-empty', '-m', 'head');
  const head = git('rev-parse', 'HEAD');
  git('checkout', 'main');
  git('merge', '--no-ff', '--no-edit', 'release/test');
  const merge = git('rev-parse', 'HEAD');
  const run = extra => spawnSync(process.execPath, ['-e', script], { cwd, encoding: 'utf8',
    env: { ...process.env, GITHUB_SHA: merge, GITHUB_EVENT_NAME: 'pull_request',
      PR_BASE: base, PR_HEAD: head, ...extra } });
  const accepted = run({});
  assert.equal(accepted.status, 0, accepted.stderr);
  assert.deepEqual(JSON.parse(accepted.stdout), {
    event: 'pull_request', commit: merge, tree: git('rev-parse', 'HEAD^{tree}'), base, head,
  });
  for (const drift of [{ GITHUB_SHA: head }, { PR_BASE: other }, { PR_HEAD: '' }, { PR_HEAD: base, PR_BASE: head }]) {
    assert.notEqual(run(drift).status, 0);
  }
  for (const event of ['push', 'workflow_dispatch']) {
    assert.equal(run({ GITHUB_EVENT_NAME: event, PR_HEAD: '', PR_BASE: '' }).status, 0);
  }
});

test('macOS PR images use only a sealed ad-hoc app while tag packaging keeps its original signing path',
  { skip: process.platform === 'win32' && 'macOS build steps require Bash' }, () => {
    const file = path.join(__dirname, '../../../../.github/workflows/native-installers.yml');
    const steps = yaml.load(fs.readFileSync(file, 'utf8')).jobs.build.steps;
    const snippet = (name, start, end) => {
      const source = steps.find(s => s.name === name).run;
      const a = source.indexOf(start), b = source.indexOf(end, a);
      assert.ok(a >= 0 && b > a);
      return source.slice(a, b);
    };
    const pack = snippet('Build (macOS DMG)', 'build_mac_dmg() {', 'stage_mac_engine arm64');
    const verify = snippet('Smoke-test packaged macOS application', 'verify_mac_app() {', 'copy_dmg_app() (');
    const run = (body, env = {}) => spawnSync('bash', ['-eo', 'pipefail', '-c', [
      'npx() { echo "npx $*"; return "$PACK_STATUS"; }',
      'node() { echo "node $*"; return "$SIGN_STATUS"; }',
      'lipo() { echo arm64; }',
      'codesign() { if [[ $1 == --display ]]; then echo "$SIGNATURE" >&2; else return "$VERIFY_STATUS"; fi; }',
      body,
    ].join('\n')], { encoding: 'utf8', timeout: 5000, env: {
      PATH: process.env.PATH, GITHUB_EVENT_NAME: 'pull_request', GITHUB_BASE_REF: 'main',
      CSC_IDENTITY_AUTO_DISCOVERY: 'false', PACK_STATUS: '0', SIGN_STATUS: '0', VERIFY_STATUS: '0',
      SIGNATURE: 'Signature=adhoc', ...env,
    } });
    const build = (arch, env) => run(pack + '\nbuild_mac_dmg ' + arch, env);
    for (const [arch, dir] of [['arm64', 'mac-arm64'], ['x64', 'mac']]) {
      const app = 'release/' + dir + '/hkustgzconnect.app';
      const argv = 'npx electron-builder --mac dmg --' + arch + ' --publish never';
      const pr = build(arch);
      assert.equal(pr.status, 0, pr.stderr);
      assert.deepEqual(pr.stdout.trim().split('\n'), [
        'npx --no-install electron-builder --mac dir --' + arch + ' --publish never',
        'node build/mac-signing-config.js ' + app,
        argv + ' --prepackaged ' + app,
      ]);
      for (const event of ['push', 'workflow_dispatch']) {
        const original = build(arch, { GITHUB_EVENT_NAME: event, GITHUB_BASE_REF: '' });
        assert.equal(original.status, 0, original.stderr);
        assert.equal(original.stdout.trim(), argv);
      }
    }
    for (const extra of [{ CSC_LINK: 'placeholder' }, { APPLE_ID: 'placeholder' },
      { CSC_IDENTITY_AUTO_DISCOVERY: 'true' }, { CSC_FOR_PULL_REQUEST: 'true' },
      { CSC_FOR_PULL_REQUEST: '' }, { PACK_STATUS: '1' }, { SIGN_STATUS: '1' }]) {
      const result = build('arm64', extra);
      assert.ok(result.status > 0, result.stderr);
      assert.doesNotMatch(result.stdout, /--mac dmg/u);
    }
    const mounted = verify + '\nverify_mac_app . arm64';
    assert.equal(run(mounted).status, 0);
    assert.ok(run(mounted, { VERIFY_STATUS: '1' }).status > 0);
    assert.ok(run(mounted, { SIGNATURE: 'Authority=Example' }).status > 0);
    assert.equal(run(mounted, { GITHUB_EVENT_NAME: 'push', SIGNATURE: 'Authority=Example' }).status, 0);
  });

test('publisher takes one checked bilingual description from the matching tag before downloading assets',
  { skip: process.platform !== 'linux' && 'release publication runs on Ubuntu' }, t => {
    const root = path.join(__dirname, '../../../..');
    const build = yaml.load(fs.readFileSync(path.join(root, '.github/workflows/build.yml'), 'utf8'));
    const steps = build.jobs.release.steps;
    const notes = steps.find(step => step.id === 'notes');
    assert.ok(notes);
    const checkout = steps.find(step => step.id === 'source');
    assert.ok(checkout.uses.startsWith('actions/checkout@'));
    assert.equal(checkout.with.ref, '${{ github.sha }}');
    assert.equal(checkout.with['persist-credentials'], false);
    assert.ok(checkout.with['sparse-checkout'].split('\n').includes('/RELEASE_NOTES_*.md'));
    assert.ok(steps.indexOf(checkout) < steps.indexOf(notes));
    assert.ok(steps.indexOf(notes) < steps.findIndex(step => step.uses?.startsWith('actions/download-artifact@')));
    assert.equal(notes.env.CHECKED_SHA, '${{ steps.source.outputs.commit }}');
    assert.equal(steps.at(-1).with.body_path, '${{ steps.notes.outputs.path }}');
    assert.equal(steps.at(-1).with.body, '${{ steps.notes.outputs.body }}');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'connect-notes-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    fs.mkdirSync(path.join(dir, 'desktop'));
    const manifest = path.join(dir, 'desktop/package.json');
    const output = path.join(dir, 'output');
    const name = 'RELEASE_NOTES_' + version + '.md';
    const file = path.join(dir, name);
    const body = fs.readFileSync(path.join(root, name), 'utf8');
    const run = (env = {}) => {
      fs.writeFileSync(output, '');
      return spawnSync('bash', ['-eo', 'pipefail', '-c', notes.run], { cwd: dir, encoding: 'utf8',
        env: { PATH: process.env.PATH, GITHUB_SHA: sha, CHECKED_SHA: sha, GITHUB_REF_NAME: tag,
          GITHUB_OUTPUT: output, ...env } });
    };
    const denied = env => {
      assert.notEqual(run(env).status, 0);
      assert.equal(fs.readFileSync(output, 'utf8'), '');
    };
    fs.writeFileSync(manifest, JSON.stringify({ version }));
    denied();
    for (const content of ['', body.replace('Connect ' + version, 'Connect 9.8.7'),
      body.replace('## 中文', '## 中文版'), body.split('## English')[0] + '## English\n',
      body + '\n候选说明，尚未发布', body + '\n[note](relative.md)', body + '\nNOTES_' + sha]) {
      fs.writeFileSync(file, content);
      denied();
    }
    fs.writeFileSync(file, body);
    denied({ CHECKED_SHA: other });
    denied({ GITHUB_REF_NAME: 'v2.2.1' });
    const ok = run();
    assert.equal(ok.status, 0, ok.stderr);
    const marker = 'NOTES_' + sha;
    assert.equal(fs.readFileSync(output, 'utf8'),
      'path=' + name + '\nbody<<' + marker + '\n' + body + '\n' + marker + '\n');
  });
