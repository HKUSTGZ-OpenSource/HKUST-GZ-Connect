'use strict';

const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const yaml = require('js-yaml');
const { writeLocalHandoff } = require('../../../../.github/scripts/release-tag');

const repository = 'HKUSTGZ-OpenSource/HKUST-GZ-Connect';
const sha = 'a'.repeat(40);
const version = '2.2.0';
const certificateSha256 = 'd'.repeat(64);
const digest = data => createHash('sha256').update(data).digest('hex');
const readWorkflow = name => yaml.load(fs.readFileSync(path.join(__dirname, '../../../../.github/workflows', name), 'utf8'));

test('local signing is the default and never reaches the environment signer or automatic publisher', () => {
  const build = readWorkflow('build.yml');
  const launch = readWorkflow('release-tag.yml');
  for (const workflow of [build, launch]) {
    assert.deepEqual(workflow.on.workflow_dispatch.inputs.signing_mode.options, ['local', 'environment']);
    assert.equal(workflow.on.workflow_dispatch.inputs.signing_mode.default, 'local');
  }
  assert.equal(launch.env.RELEASE_SIGNING_MODE, '${{ inputs.signing_mode }}');
  for (const name of ['sign-android', 'release']) {
    assert.match(build.jobs[name].if, /inputs\.signing_mode == 'environment'/u);
  }
  const local = build.jobs['local-signing'];
  assert.deepEqual(local.needs, ['build', 'android']);
  assert.match(local.if, /inputs\.signing_mode != 'environment'/u);
  assert.equal(local.environment, undefined);
  assert.deepEqual(local.permissions, { contents: 'read', actions: 'read', checks: 'read' });
  assert.doesNotMatch(JSON.stringify(local), /secrets\.|sign\.py|action-gh-release|contents.*write/u);
  const handoff = local.steps.find(step => step.name === 'Record local signing handoff without publishing');
  assert.equal(handoff.env.RELEASE_MODE, 'handoff');
  assert.equal(handoff.env.RELEASE_SIGNING_MODE, "${{ inputs.signing_mode || 'local' }}");
  assert.equal(handoff.env.UNSIGNED_APK_SHA256, '${{ needs.android.outputs.unsigned-sha256 }}');
  assert.match(handoff.run, /node \.github\/scripts\/release-tag\.js --handoff download handoff/u);
  const uploads = local.steps.filter(step => step.uses?.startsWith('actions/upload-artifact@'));
  assert.equal(uploads.length, 1);
  assert.equal(uploads[0].with.name, 'release-local-handoff');
  assert.equal(uploads[0].with['if-no-files-found'], 'error');
});

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'connect-local-signing-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const download = path.join(root, 'download');
  const destination = path.join(root, 'handoff');
  const paths = [
    'hkustgzconnect-mac/hkustgzconnect-2.2.0-mac-arm64.dmg',
    'hkustgzconnect-mac/hkustgzconnect-2.2.0-mac-x64.dmg',
    'hkustgzconnect-win/hkustgzconnect-2.2.0-win-x64.exe',
    'hkustgzconnect-linux/hkustgzconnect-2.2.0-linux-x86_64.AppImage',
    'android-unsigned/hkustgzconnect-android-unsigned.apk',
  ];
  for (const name of paths) {
    const file = path.join(download, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, name);
  }
  const source = { repository, version, tag: 'v' + version, commit: sha,
    tag_object: 'b'.repeat(40), mode: 'handoff', signing_mode: 'local' };
  const env = { CHECKED_SHA: sha, SOURCE_TREE: 'c'.repeat(40), GITHUB_RUN_ID: '321',
    GITHUB_RUN_ATTEMPT: '1', UNSIGNED_APK_SHA256: digest(paths[4]) };
  const run = () => writeLocalHandoff({ source, env, download, destination, certificateSha256 });
  return { source, env, download, destination, paths, run };
}

test('handoff records the exact four installers and tested unsigned APK without claiming publication', t => {
  const f = fixture(t);
  const receipt = f.run();
  assert.equal(receipt.status, 'awaiting_local_signature');
  assert.equal(receipt.published, false);
  assert.equal(receipt.commit, sha);
  assert.equal(receipt.source_tree, f.env.SOURCE_TREE);
  assert.equal(receipt.build_run_id, 321);
  assert.equal(receipt.android_certificate_sha256, certificateSha256);
  assert.equal(receipt.expected_signed_apk, 'hkustgzconnect-2.2.0-android.apk');
  assert.deepEqual(receipt.files.map(file => file.path), f.paths);
  assert.deepEqual(receipt.files.map(file => file.sha256), f.paths.map(digest));
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(f.destination, 'RELEASE_HANDOFF.json'), 'utf8')), receipt);
  assert.equal(fs.readFileSync(path.join(f.destination, 'SHA256SUMS.txt'), 'utf8'),
    f.paths.map(name => digest(name) + '  ' + name + '\n').join(''));
  assert.throws(f.run, /exist/u);
});

test('handoff refuses wrong source, APK substitution, missing, extra, renamed, empty and linked artifacts', t => {
  for (const mutate of [
    f => { f.env.CHECKED_SHA = 'e'.repeat(40); },
    f => { f.env.SOURCE_TREE = ''; },
    f => { f.env.GITHUB_RUN_ID = 'not-a-run'; },
    f => { f.env.UNSIGNED_APK_SHA256 = 'e'.repeat(64); },
    f => { f.source.signing_mode = 'environment'; },
    f => fs.unlinkSync(path.join(f.download, f.paths[0])),
    f => fs.writeFileSync(path.join(f.download, f.paths[1]), ''),
    f => fs.writeFileSync(path.join(f.download, 'hkustgzconnect-win/extra.exe'), 'extra'),
    f => fs.renameSync(path.join(f.download, f.paths[2]), path.join(f.download, f.paths[2].replace('2.2.0', '2.1.0'))),
    f => fs.mkdirSync(path.join(f.download, 'extra')),
  ]) {
    const f = fixture(t);
    mutate(f);
    assert.throws(f.run);
    assert.equal(fs.existsSync(f.destination), false);
  }
  if (process.platform !== 'win32') {
    for (const directory of [false, true]) {
      const f = fixture(t);
      const target = path.join(f.download, directory ? 'hkustgzconnect-win' : f.paths[0]);
      const moved = target + '-moved';
      fs.renameSync(target, moved);
      fs.symlinkSync(moved, target);
      assert.throws(f.run);
      assert.equal(fs.existsSync(f.destination), false);
    }
  }
});
