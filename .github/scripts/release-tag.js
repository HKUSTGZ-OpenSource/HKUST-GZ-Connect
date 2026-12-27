'use strict';

// GitHub.com only. A tag object and its create-only ref are separate API writes.
// No local packaging code or npm dependencies run with the release token.
const fs = require('node:fs');

const repository = 'HKUSTGZ-OpenSource/HKUST-GZ-Connect';
const actionsApp = 15368;
const gates = [
  ['ci.yml', 'secret-scan', 'package-verifier', 'desktop', 'desktop-electron', 'windows-private-file', 'engine'],
  ['ec-compat-watch.yml', 'offline-tests'],
  ['android.yml', 'android-emulator'],
];

function check(condition, message) {
  if (!condition) throw new Error(message);
}

async function github(path, body, optional) {
  const response = await fetch('https://api.github.com/repos/' + repository + '/' + path, {
    method: body ? 'POST' : 'GET',
    redirect: 'error',
    headers: {
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json',
      'X-GitHub-Api-Version': '2026-03-10',
      Authorization: 'Bearer ' + process.env.GITHUB_TOKEN,
    },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(30000),
  });
  if (optional && response.status === 404) return null;
  check(response.ok, 'GitHub refused ' + path + ' (HTTP ' + response.status + ')');
  return response.json();
}

async function runsFor(request, sha) {
  const result = await request('actions/runs?head_sha=' + sha + '&per_page=100');
  check(result.total_count === result.workflow_runs.length, 'Incomplete Actions history');
  return result.workflow_runs;
}

async function verifyGates(request, sha, log) {
  const branch = await request('branches/main');
  check(branch.commit.sha === sha, 'main moved');
  const rules = branch.protection.required_status_checks.checks;
  const required = gates.slice(0, 2).flatMap(([, ...names]) => names);
  check(rules.length === required.length && required.every(name =>
    rules.some(rule => rule.context === name && rule.app_id === actionsApp)), 'main check policy changed');

  const runs = await runsFor(request, sha);
  const result = await request('commits/' + sha + '/check-runs?filter=latest&app_id=' + actionsApp + '&per_page=100');
  check(result.total_count === result.check_runs.length, 'Incomplete check history');
  for (const [workflow, ...names] of gates) {
    // The Android workflow is path-filtered. A separate manual run can qualify
    // the exact main commit after an unrelated change to release metadata.
    const eligible = runs.filter(run => run.head_sha === sha && run.head_branch === 'main' &&
      run.path === '.github/workflows/' + workflow &&
      (run.event === 'push' || (workflow === 'android.yml' && run.event === 'workflow_dispatch')));
    const latest = eligible.sort((a, b) => b.id - a.id)[0];
    check(latest?.status === 'completed' && latest.conclusion === 'success' &&
      Number.isSafeInteger(latest.check_suite_id), 'Missing or unsuccessful main workflow ' + workflow);
    for (const name of names) {
      const matching = result.check_runs.filter(job => job.name === name &&
        job.check_suite?.id === latest.check_suite_id && job.head_sha === sha && job.app?.id === actionsApp);
      check(matching.length === 1 && matching[0].status === 'completed' &&
        matching[0].conclusion === 'success', 'Missing or unsuccessful check ' + name);
    }
    log(workflow + ' run ' + latest.id + ' passed ' + names.join(', '));
  }
}

async function verifyTag(request, ref, tag, sha, expectedObject) {
  check(ref?.ref === 'refs/tags/' + tag && ref.object.type === 'tag' && /^[a-f0-9]{40}$/u.test(ref.object.sha) &&
    (!expectedObject || ref.object.sha === expectedObject), 'Expected the exact annotated tag');
  const annotation = await request('git/tags/' + ref.object.sha);
  check(annotation.sha === ref.object.sha && annotation.tag === tag && annotation.object.type === 'commit' &&
    annotation.object.sha === sha, 'Tag does not identify the checked commit');
}

async function verifyUnpublished(request, tag) {
  check(await request('releases/tags/' + tag, undefined, true) === null, 'Release already published');
  // Lookup by tag omits drafts. Check those visible to the release job too.
  for (let page = 1; page <= 20; page++) {
    const records = await request('releases?per_page=100&page=' + page);
    check(!records.some(item => item.tag_name === tag), 'Release or draft already exists');
    if (records.length < 100) return;
  }
  throw new Error('Incomplete release history');
}

async function confirmMain(request, sha) {
  const main = await request('git/ref/heads/main');
  check(main.ref === 'refs/heads/main' && main.object.type === 'commit' && main.object.sha === sha, 'main moved');
}

async function release({ env, manifest, lock, request, write, log }) {
  const mode = env.RELEASE_MODE;
  const tagged = ['sign', 'publish'].includes(mode);
  const version = manifest.version;
  const tag = 'v' + version;
  const sha = env.GITHUB_SHA;
  const ref = 'refs/tags/' + tag;
  check(env.GITHUB_REPOSITORY === repository && /^[a-f0-9]{40}$/u.test(sha), 'Unexpected repository or source');
  check(/^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/u.test(version) &&
    lock.version === version && lock.packages[''].version === version, 'Invalid release versions');
  if (tagged) {
    check(!write && env.GITHUB_REF === ref && ['push', 'workflow_dispatch'].includes(env.GITHUB_EVENT_NAME),
      'Expected the exact release tag');
  } else {
    check(['verify', 'create', 'resume'].includes(mode) && env.GITHUB_EVENT_NAME === 'workflow_dispatch' &&
      env.GITHUB_REF === 'refs/heads/main' && env.EXPECTED_MAIN_SHA === sha &&
      env.RELEASE_VERSION === version, 'Expected a manual main run for the reviewed version and SHA');
    check(!write || mode !== 'verify', 'Verification is read-only');
  }

  // Publication follows a successful signer gate. Its token only needs contents.
  if (mode !== 'publish') await verifyGates(request, sha, log);
  await verifyUnpublished(request, tag);
  check(await request('git/ref/heads/' + tag, undefined, true) === null, 'Branch collides with tag');
  const current = await request('git/ref/tags/' + tag, undefined, true);
  if (tagged || mode === 'resume') await verifyTag(request, current, tag, sha);
  else check(current === null, 'Tag already exists');

  await confirmMain(request, sha);
  if (mode === 'create' && write) {
    const object = await request('git/tags', { tag, message: 'hkustgzconnect ' + version, object: sha, type: 'commit' });
    check(/^[a-f0-9]{40}$/u.test(object.sha) && object.tag === tag &&
      object.object.type === 'commit' && object.object.sha === sha, 'Annotation mismatch');
    await confirmMain(request, sha);
    await request('git/refs', { ref, sha: object.sha });
    await verifyTag(request, await request('git/ref/tags/' + tag), tag, sha, object.sha);
    log('Created ' + ref + ' at annotation ' + object.sha + ' for ' + sha);
  }
  if (mode === 'resume' || write) {
    const runs = await runsFor(request, sha);
    check(!runs.some(run => run.path === '.github/workflows/build.yml' && run.head_sha === sha &&
      run.head_branch === tag), 'A build already exists for this tag. Inspect the existing run.');
  }
  if (write) {
    await confirmMain(request, sha);
    const run = await request('actions/workflows/build.yml/dispatches', { ref: tag });
    check(Number.isSafeInteger(run.workflow_run_id) && run.workflow_run_id > 0,
      'Dispatch unconfirmed. Inspect Actions before resuming.');
    log('Build https://github.com/' + repository + '/actions/runs/' + run.workflow_run_id);
  }
  log('Verified ' + mode + ' ' + tag + ' at ' + sha);
}

if (require.main === module) {
  const read = file => JSON.parse(fs.readFileSync('desktop/' + file, 'utf8'));
  release({ env: process.env, manifest: read('package.json'), lock: read('package-lock.json'),
    request: github, write: process.argv[2] === '--write', log: console.log }).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

module.exports = { release };
