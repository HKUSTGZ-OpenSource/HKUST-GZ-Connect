'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const yaml = require('js-yaml');

const desktopRoot = path.join(__dirname, '..', '..', '..');
const manifest = JSON.parse(fs.readFileSync(path.join(desktopRoot, 'package.json'), 'utf8'));
const workflow = fs.readFileSync(path.join(desktopRoot, '..', '.github', 'workflows', 'native-installers.yml'), 'utf8');
const releaseWorkflow = fs.readFileSync(path.join(desktopRoot, '..', '.github', 'workflows', 'build.yml'), 'utf8');
const ciWorkflow = fs.readFileSync(path.join(desktopRoot, '..', '.github', 'workflows', 'ci.yml'), 'utf8');
const localEngineBuild = fs.readFileSync(path.join(desktopRoot, 'scripts', 'build-engine.sh'), 'utf8');
const localMacRebuild = fs.readFileSync(path.join(desktopRoot, 'scripts', 'rebuild-mac.sh'), 'utf8');
const engineManifest = fs.readFileSync(path.join(desktopRoot, '..', 'independent', 'Cargo.toml'), 'utf8');
const packageVerifier = fs.readFileSync(path.join(desktopRoot, 'build', 'verify-package.js'), 'utf8');
const repositoryAttributes = fs.readFileSync(path.join(desktopRoot, '..', '.gitattributes'), 'utf8');
const releaseGuide = fs.readFileSync(path.join(desktopRoot, '..', 'RELEASING.md'), 'utf8');

test('release macOS acceptance exercises upgrades and packaged renderer entrypoints', () => {
  const steps = yaml.load(workflow).jobs.build.steps;
  const step = steps.find(item => item.name === 'Exercise real Electron integration and browser soak');
  assert.equal(step.if, "matrix.platform == 'mac'");
  assert.equal(step['working-directory'], 'desktop');
  assert.equal(step['continue-on-error'], undefined);
  const commands = step.run.trim().split('\n').map(line => line.trim());
  for (const name of ['test:upgrade-compatibility', 'test:profile-asar', 'test:renderer-asar',
    'test:control-shell-layout', 'test:workspace-layout']) {
    assert.ok(manifest.scripts[name], `missing package script ${name}`);
    assert.equal(commands.filter(line => line === `npm run ${name}`).length, 1,
      `release acceptance must execute ${name} once without suppressing failure`);
  }
});

test('release Windows acceptance exercises renderer lifetimes after private-file helper setup', () => {
  const steps = yaml.load(workflow).jobs.build.steps;
  const matches = steps.filter(item => item.name === 'Exercise Windows renderer and packaged entrypoints');
  assert.equal(matches.length, 1);
  const step = matches[0];
  assert.equal(step.if, "matrix.platform == 'win'");
  assert.equal(step.shell, 'bash');
  assert.equal(step['working-directory'], 'desktop');
  assert.equal(step['continue-on-error'], undefined);
  assert.ok(steps.indexOf(step) > steps.findIndex(item => item.name === 'Test desktop shell'));
  assert.deepEqual(step.run.trim().split('\n').map(line => line.trim()), [
    'npm run test:main-school-onboarding', 'npm run test:renderer-layout',
    'npm run test:renderer-asar', 'npm run test:control-shell-layout', 'npm run test:workspace-layout',
  ]);
});

test('cross-platform desktop checks use repository-owned source gates', () => {
  const start = workflow.indexOf('- name: Test desktop shell');
  const end = workflow.indexOf('- name: Test independent Rust engine', start);
  assert.ok(start >= 0 && end > start);
  const step = workflow.slice(start, end);
  assert.match(step, /shell:\s*bash/,
    'the remaining shell entry-point checks require Bash on every release runner');
  for (const source of [step, ciWorkflow]) {
    assert.match(source, /npm run check:syntax -- --tree "\$GITHUB_SHA"/u);
    assert.match(source, /npm run check:install-scripts/u);
    assert.doesNotMatch(source, /rg --files|done < <\(/u,
      'source gates must not silently depend on runner-provided ripgrep or process substitution');
  }
});

test('Rust release checks stop on first failure and Windows packaging uses the reviewed registry', () => {
  assert.match(workflow, /- name: Test independent Rust engine\s+shell: bash\s+working-directory: independent/u);
  for (const source of [ciWorkflow, workflow]) {
    const step = source.match(/- name: Build [^\n]*Windows[^\n]*\n[\s\S]*?(?=\n\s*- name:)/u)?.[0];
    assert.match(step, /shell: pwsh/u);
    assert.match(step, /cargo build [^\n]*\n\s+if \(\$LASTEXITCODE -ne 0\) \{ throw /u);
    assert.match(step, /node \.\.\/desktop\/scripts\/stage-reviewed-profile-configs\.js\s+if \(\$LASTEXITCODE -ne 0\) \{ throw /u);
    assert.doesNotMatch(step, /Copy-Item config\//u);
  }
});

test('tag publication checks both locked version fields and the four desktop installers plus signed Android APK', () => {
  assert.match(workflow, /lock\.version/u);
  assert.match(workflow, /lock\.packages\[''\]\.version/u);
  const download = releaseWorkflow.indexOf('- name: Download verified build artifacts');
  const verify = releaseWorkflow.indexOf('- name: Validate release installers');
  const publish = releaseWorkflow.indexOf('- name: Attach DMG, EXE, AppImage and APK');
  assert.ok(download > 0 && download < verify && verify < publish);
  const gate = releaseWorkflow.slice(verify, publish);
  for (const suffix of ['mac-arm64.dmg', 'mac-x64.dmg', 'win-x64.exe', 'linux-x86_64.AppImage', 'android.apk']) {
    assert.ok(gate.includes(suffix), suffix);
  }
  assert.match(releaseWorkflow.slice(download, verify), /merge-multiple: false/u);
  assert.match(gate, /platforms\[@\]\}" -eq 4/u);
  assert.match(gate, /files\[@\]\}" -eq 5/u);
  assert.match(gate, /hkustgzconnect-\$\{suffix%%-\*\}/u);
  assert.match(gate, /cp -- "\$file" artifacts\//u);
  assert.match(gate, /-s "\$file"/u);
  assert.match(gate, /! -L "\$file"/u);
  assert.match(releaseWorkflow.slice(publish), /fail_on_unmatched_files: true/u);
  assert.match(releaseWorkflow.slice(publish), /artifacts\/\*\.apk/u);
});

test('release guidance exposes only maintained macOS entry points', () => {
  assert.equal(
    fs.existsSync(path.join(desktopRoot, 'scripts', 'install-mac.sh')),
    false,
    'the retired ZIP/checksum installer must not return while releases publish DMGs only',
  );
  assert.doesNotMatch(ciWorkflow, /install-mac\.sh/u);
  assert.doesNotMatch(releaseGuide, /lib\/campus-browser\.js/u);
  assert.match(releaseGuide, /lib\/browser\/session\/campus-browser\.js/u);
});

test('cloud release policy limits desktop installers to macOS DMGs, Windows EXEs, and Linux AppImages', () => {
  assert.equal(manifest.build.mac.icon, 'build/icon.icns');
  assert.deepEqual(
    manifest.build.mac.target,
    [{ target: 'dmg', arch: ['arm64', 'x64'] }],
    'macOS packaging must not generate ZIP releases',
  );
  assert.match(workflow, /Build \(macOS DMG\)/, 'cloud build needs a required DMG step');
  assert.match(workflow, /desktop\/release\/\*\.dmg/, 'cloud artifacts must include DMGs');
  assert.match(workflow, /desktop\/release\/\*\.exe/, 'cloud artifacts must include Windows EXEs');
  assert.match(workflow, /desktop\/release\/\*\.AppImage/, 'cloud artifacts must include Linux AppImages');
  assert.match(
    workflow,
    /os: ubuntu-latest\s+platform: linux/,
    'the release matrix must include a Linux runner',
  );
  assert.match(workflow, /ec-engine-linux-amd64/, 'the Linux engine must use the packaged name');
  assert.match(
    workflow,
    /ec-proxy-command-linux-amd64/,
    'the Linux SSH proxy helper must use the packaged name',
  );
  assert.match(workflow, /ec-gateway-probe-linux-amd64/,
    'the credential-free Gateway probe must use the packaged Linux name');
  assert.match(workflow, /npm run test:main-profile-switch/,
    'tag builds must gate recoverable Profile switching and relaunch');
  assert.match(workflow, /npm run test:main-school-onboarding/,
    'tag builds must gate the real School selector and custom Gateway onboarding');
  assert.match(workflow, /Build \(Linux AppImage x86_64\)/, 'cloud build needs a required AppImage step');
  assert.match(workflow, /release\/linux-unpacked\/resources linux x64/, 'the unpacked Linux package must be verified');
  assert.deepEqual(
    manifest.build.linux.target,
    [{ target: 'AppImage', arch: ['x64'] }],
    'Linux packaging must produce the portable x86_64 AppImage target',
  );
  assert.doesNotMatch(
    workflow,
    /--mac zip|\.zip|\.txt|\.blockmap|SHA256SUMS/i,
    'cloud release must not publish ZIP, text, checksum, or blockmap files',
  );
  assert.match(workflow, /no macOS DMG was produced/, 'a failed DMG build must fail the cloud job');
  assert.match(workflow, /no Linux AppImage was produced/, 'a failed AppImage build must fail the cloud job');
});

test('electron-builder never publishes implicitly from build jobs or local scripts', () => {
  for (const scriptName of ['dist', 'dist:mac', 'dist:win', 'dist:linux']) {
    assert.match(manifest.scripts[scriptName], /--publish never/u, scriptName);
  }
  const builderCommands = [workflow, localMacRebuild]
    .flatMap((source) => source.match(/[^\n]*npx electron-builder[^\n]*/gu) || []);
  assert.ok(builderCommands.length >= 2);
  for (const command of builderCommands) {
    assert.match(command, /--publish never/u, command);
  }
  assert.match(releaseWorkflow, /release:[\s\S]*permissions:[\s\S]*contents: write/u);
  assert.match(releaseWorkflow, /release:[\s\S]*softprops\/action-gh-release@/u);
  assert.match(
    localMacRebuild,
    /--config\.electronDist="\$HERE\/node_modules\/electron\/dist"/u,
    'local rebuilds must reuse the installed Electron runtime instead of downloading it again',
  );
});

test('ordinary CI gates popup MFA, exact-tree secrets and real Windows DACLs', () => {
  assert.match(ciWorkflow, /test:main-engine-lifecycle/u);
  assert.match(ciWorkflow, /test:main-profile-switch/u);
  assert.match(ciWorkflow, /test:main-school-onboarding/u);
  assert.match(workflow, /test:main-engine-lifecycle/u);
  assert.match(ciWorkflow, /test:campus-popup-mfa-safety/u);
  assert.match(
    ciWorkflow,
    /secret-scan:[\s\S]*check-sensitive-patterns\.js --tree "\$GITHUB_SHA"/u,
  );
  assert.match(workflow, /check:secrets -- --tree "\$GITHUB_SHA"/u);
  const windows = yaml.load(ciWorkflow).jobs['windows-private-file'];
  assert.equal(windows['runs-on'], 'windows-latest');
  assert.equal(windows.defaults.run['working-directory'], 'desktop');
  const suite = windows.steps.filter(step => step.run === 'npm run test:windows');
  assert.equal(suite.length, 1, 'ordinary CI must use the shared Windows suite once');
  assert.equal(suite[0].if, undefined);
  assert.equal(suite[0]['continue-on-error'], undefined);
  assert.match(workflow, /if \[ "\$BUILD_PLATFORM" = win \]; then\s+npm run test:windows\s+else/u);
  assert.equal(manifest.scripts['pretest:windows'], 'npm run build:windows-private-file');
  assert.ok(!windows.steps.some(step => step.run === manifest.scripts['pretest:windows']),
    'the pretest hook already builds the native helper');
  assert.match(manifest.scripts['test:windows'], /test\/unit\/platform\/storage\/windows-private-file\.test\.js/u);
  assert.ok(windows.steps.some(step => step.run === 'node --test test/unit/integrations/external-proxy-config.test.js'));
  assert.match(
    ciWorkflow,
    /cargo clippy --locked --all-targets --no-default-features --features engine-lifecycle-fixture -- -D warnings/u,
  );
  assert.match(
    ciWorkflow,
    /cargo test --locked --no-default-features --features engine-lifecycle-fixture --test engine_success_lifecycle/u,
  );
});

const originalElectronCommands = [
  "npm ci",
  "npm run test:main-integration",
  "npm run test:main-custom-profile",
  "npm run test:main-school-onboarding",
  "npm run test:main-profile-switch",
  "npm run test:control-renderer-recovery",
  "npm run test:main-engine-lifecycle",
  "npm run test:main-network-startup",
  "npm run test:upgrade-compatibility",
  "npm run test:profile-asar",
  "./node_modules/.bin/electron e2e/campus-browser-toolbar.electron.js",
  "npm run test:campus-mfa-safety",
  "npm run test:campus-popup-mfa-safety",
  "npm run test:strict-proxy-auth",
  "npm run test:renderer-layout",
  "npm run test:browser-performance",
  "npm run test:routing-restart",
  "npm run test:idle-performance"
];

function assertSharedMacElectronAcceptance(document) {
  function rejectAllowFailure(value) {
    if (!value || typeof value !== 'object') return;
    for (const [key, child] of Object.entries(value)) {
      assert.notEqual(key, 'continue-on-error', 'CI acceptance must not ignore a failure');
      rejectAllowFailure(child);
    }
  }
  function canonical(value) {
    if (Array.isArray(value)) return value.map(canonical);
    if (!value || typeof value !== 'object') return value;
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
  }
  rejectAllowFailure(document);
  const packageJob = document.jobs['package-verifier-platform'];
  assert.equal(packageJob['runs-on'], '${{ matrix.os }}');
  assert.equal(packageJob['timeout-minutes'], 35);
  assert.equal(packageJob.if, undefined);
  assert.deepEqual(packageJob.defaults, { run: { 'working-directory': 'desktop' } });
  assert.deepEqual(packageJob.strategy, {
    'fail-fast': false,
    matrix: { include: [
      { os: 'macos-15-intel', platform: 'mac' },
      { os: 'windows-latest', platform: 'windows' },
      { os: 'ubuntu-latest', platform: 'linux' },
    ] },
  });
  const matches = packageJob.steps.filter(step => step.name === 'Exercise all original Electron gates on macOS');
  assert.equal(matches.length, 1, 'exactly one Mac-only native acceptance step');
  const native = matches[0];
  assert.deepEqual(native, {
    name: 'Exercise all original Electron gates on macOS',
    if: "matrix.platform == 'mac'",
    'timeout-minutes': 15,
    shell: 'bash',
    run: originalElectronCommands.join('\n') + '\n',
  });
  const installIndex = packageJob.steps.findIndex(step => step.name === 'Install packaging dependencies');
  assert.ok(installIndex >= 0);
  assert.equal(packageJob.steps.indexOf(native), installIndex + 1,
    'native fixtures run after installation and before any existing build/stage step');
  const withoutNative = { ...packageJob, steps: packageJob.steps.filter(step => step !== native) };
  assert.equal(require('node:crypto').createHash('sha256')
    .update(JSON.stringify(canonical(withoutNative))).digest('hex'), 'fbfc8e5a16af86e0f9f8a81e022ec2238d6f2a18a6b9ad8d5b8a72d435486194',
  'all original package job fields, matrix entries and step objects remain unchanged');
  assert.deepEqual(document.jobs['desktop-electron'], {
    if: 'always()',
    needs: 'package-verifier-platform',
    'timeout-minutes': 5,
    'runs-on': 'ubuntu-latest',
    steps: [{
      name: 'Require real Electron acceptance on the macOS package runner',
      env: { MATRIX_RESULT: '${{ needs.package-verifier-platform.result }}' },
      run: 'test "$MATRIX_RESULT" = success',
    }],
  });
}

test('ordinary CI exposes a stable three-platform package-verifier gate', () => {
  assert.match(ciWorkflow, /package-verifier-platform:[\s\S]*os: macos-15-intel\s+platform: mac/u);
  assertSharedMacElectronAcceptance(yaml.load(ciWorkflow));
  assert.match(ciWorkflow, /package-verifier-platform:[\s\S]*windows-latest/u);
  assert.match(ciWorkflow, /package-verifier-platform:[\s\S]*ubuntu-latest/u);
  assert.match(
    ciWorkflow,
    /package-verifier:[\s\S]*needs: package-verifier-platform[\s\S]*MATRIX_RESULT/u,
  );
});

test('ordinary CI shares one Mac allocation while preserving every Electron command', () => {
  assertSharedMacElectronAcceptance(yaml.load(ciWorkflow));
});

test('ordinary CI rejects incomplete or bypassable shared Mac native acceptance', () => {
  const document = yaml.load(ciWorkflow);
  assertSharedMacElectronAcceptance(document);
  const packageJob = value => value.jobs['package-verifier-platform'];
  const native = value => packageJob(value).steps.find(step => step.name === 'Exercise all original Electron gates on macOS');
  const variants = [
    ['missing native step', value => { packageJob(value).steps = packageJob(value).steps.filter(step => step !== native(value)); }],
    ['duplicate native step', value => { packageJob(value).steps.push(structuredClone(native(value))); }],
    ['conditional command', value => { native(value).run = native(value).run.replace('npm run test:main-school-onboarding', 'if false; then npm run test:main-school-onboarding; fi'); }],
    ['ignored command failure', value => { native(value).run = native(value).run.replace('npm run test:main-school-onboarding', 'npm run test:main-school-onboarding || true'); }],
    ['background command', value => { native(value).run = native(value).run.replace('npm run test:main-school-onboarding', 'npm run test:main-school-onboarding &'); }],
    ['missing command', value => { native(value).run = native(value).run.replace('npm run test:main-school-onboarding\n', ''); }],
    ['late build contamination', value => { const step = native(value); packageJob(value).steps = packageJob(value).steps.filter(item => item !== step); packageJob(value).steps.push(step); }],
    ['native step skip', value => { native(value).if = 'false'; }],
    ['native allow-failure', value => { native(value)['continue-on-error'] = true; }],
    ['custom shell without fail-fast', value => { native(value).shell = 'bash {0}'; }],
    ['larger native budget', value => { native(value)['timeout-minutes'] = 16; }],
    ['larger package budget', value => { packageJob(value)['timeout-minutes'] = 36; }],
    ['missing Mac matrix entry', value => { packageJob(value).strategy.matrix.include = packageJob(value).strategy.matrix.include.filter(row => row.platform !== 'mac'); }],
    ['changed existing package command', value => { packageJob(value).steps.find(step => step.name === 'Install packaging dependencies').run = 'true'; }],
    ['wrong aggregator dependency', value => { value.jobs['desktop-electron'].needs = 'desktop'; }],
    ['conditional aggregator', value => { value.jobs['desktop-electron'].if = 'success()'; }],
    ['unbound matrix result', value => { value.jobs['desktop-electron'].steps[0].env.MATRIX_RESULT = 'success'; }],
    ['aggregator success fallback', value => { value.jobs['desktop-electron'].steps[0].run += ' || true'; }],
  ];
  for (const [label, mutate] of variants) {
    const changed = structuredClone(document);
    mutate(changed);
    assert.throws(() => assertSharedMacElectronAcceptance(changed), { name: 'AssertionError' }, label);
  }
});

test('package verification binds the reviewed school profile before signing', () => {
  assert.match(packageVerifier, /assertPackagedSchoolProfile\(archive,/u);
  assert.match(packageVerifier, /packaged external Engine config differs from its profile binding/u);
  assert.match(packageVerifier, /assets\/profiles\/manifest\.json/u);
  assert.match(packageVerifier, /lib\/profiles\/runtime\/school-profile-runtime\.js/u);
  assert.match(packageVerifier, /lib\/profiles\/runtime\/school-profile-controller\.js/u);
  assert.match(packageVerifier, /lib\/profiles\/deletion\/custom-profile-deletion-runtime\.js/u);
  assert.match(packageVerifier, /lib\/ipc\/control-state-snapshot\.js/u);
  assert.match(packageVerifier, /lib\/integrations\/atomic-export-file-transaction\.js/u);
  assert.match(packageVerifier, /lib\/resources\/schema\/campus-resource-contract\.js/u);
  assert.match(packageVerifier, /lib\/resources\/runtime\/resource-library-runtime\.js/u);
  assert.match(packageVerifier, /lib\/browser\/toolbar\/campus-toolbar-contract\.js/u);
  assert.match(packageVerifier, /assets\/profiles\/hkustgz\/builtin-resources\.json/u);
  assert.match(packageVerifier, /legacy duplicate campus resource asset entered the package/u);
  assert.match(packageVerifier, /retired third-party installer entered the package/u);
  assert.match(packageVerifier, /exposes a retired external-tool control/u);
  assert.match(packageVerifier, /packaged Desktop does not enforce private Engine profile binding/u);
  assert.match(packageVerifier, /packaged product does not expose safe Other-school onboarding/u);
  assert.match(packageVerifier, /assertPackagedSchoolProfiles\(archive,/u);
  assert.match(localEngineBuild, /stage-reviewed-profile-configs\.js/u);
  assert.doesNotMatch(workflow, /config\/hkustgz\.json \.\.\/desktop\/engine\/hkustgz\.json/u);
});

test('Electron gates exit nonzero on assertion failure', () => {
  for (const relativePath of [
    'e2e/main-engine-lifecycle.electron.js',
    'e2e/school-profile-asar.electron.js',
  ]) {
    const source = fs.readFileSync(path.join(desktopRoot, relativePath), 'utf8');
    assert.doesNotMatch(source, /app\.exitCode/u, relativePath);
    assert.match(source, /app\.exit\(1\)/u, relativePath);
  }
});

test('every byte-bound profile asset has deterministic LF checkout semantics', () => {
  for (const rule of [
    'desktop/assets/profiles/manifest.json text eol=lf',
    'desktop/assets/profiles/**/*.json text eol=lf',
    'desktop/assets/logo.svg text eol=lf',
    'independent/config/*.json text eol=lf',
  ]) assert.ok(repositoryAttributes.split(/\r?\n/u).includes(rule), rule);
});

test('every shipped Engine build excludes test-only Cargo features', () => {
  const releaseBuilds = workflow.match(/cargo build[^\n]+/gu) || [];
  const ordinaryCiBuilds = ciWorkflow.match(/cargo build[^\n]+/gu) || [];
  assert.ok(releaseBuilds.length >= 6);
  assert.ok(ordinaryCiBuilds.length >= 1);
  for (const command of [...releaseBuilds, ...ordinaryCiBuilds]) {
    assert.match(command, /--no-default-features/u);
    assert.doesNotMatch(command, /--features\s+engine-lifecycle-fixture/u);
  }
  assert.match(localEngineBuild, /cargo build --locked --release --no-default-features/u);
  assert.doesNotMatch(workflow, /--features\s+engine-lifecycle-fixture/u);
});

test('release builds strictly verify macOS signatures and smoke-test unpacked apps', () => {
  assert.match(workflow, /codesign --verify --deep --strict --verbose=2/u);
  assert.doesNotMatch(workflow, /electron-builder --mac dmg --arm64 --x64/u);
  assert.match(workflow, /stage_mac_engine arm64 aarch64-apple-darwin arm64/u);
  assert.match(workflow, /stage_mac_engine x64 x86_64-apple-darwin amd64/u);
  assert.match(
    workflow,
    /Smoke-test packaged macOS application[\s\S]*Contents\/MacOS\/hkustgzconnect/u,
  );
  assert.match(
    workflow,
    /Smoke-test packaged Windows application[\s\S]*release\\win-unpacked\\hkustgzconnect\.exe/u,
  );
  assert.match(
    workflow,
    /Smoke-test packaged Linux application[\s\S]*release\/linux-unpacked\/hkustgzconnect/u,
  );
  assert.match(
    workflow,
    /sandbox_helper="release\/linux-unpacked\/chrome-sandbox"[\s\S]*chown root:root[\s\S]*chmod 4755/u,
    'Linux unpacked smoke must configure Chromium sandbox ownership without changing the AppImage',
  );
  assert.match(
    workflow,
    /packaged Linux stderr \(tail\)[\s\S]*tail -n 120/u,
    'Linux smoke failures must retain bounded Chromium diagnostics',
  );
  assert.match(workflow, /os: macos-15\s+platform: mac/u);
  assert.match(workflow, /smoke_app release\/mac-arm64\/hkustgzconnect\.app arm64/u);
  assert.match(workflow, /smoke_app release\/mac\/hkustgzconnect\.app x64/u);
  assert.doesNotMatch(workflow, /launch smoke skipped/u);
  assert.match(workflow, /softwareupdate --install-rosetta --agree-to-license/u);
  assert.equal(workflow.match(/node build\/smoke-linux-launch\.js /gu)?.length, 2);
  assert.match(workflow, /HKUSTGZ_USER_DATA_DIR/u);
});

test('release jobs verify and launch the final four installers before uploading them', () => {
  const steps = yaml.load(workflow).jobs.build.steps;
  const upload = steps.findIndex(step => step.name === 'Upload artifacts');
  function smoke(platform, name) {
    const index = steps.findIndex(step => step.name === name);
    assert.ok(index >= 0 && index < upload, name);
    const step = steps[index];
    assert.equal(step.if, "matrix.platform == '" + platform + "'");
    assert.equal(step['working-directory'], 'desktop');
    assert.ok(!step['continue-on-error']);
    if (platform !== 'linux') {
      const signing = ['CSC_LINK', 'CSC_KEY_PASSWORD'];
      if (platform === 'mac') signing.push('APPLE_ID', 'APPLE_APP_SPECIFIC_PASSWORD', 'APPLE_TEAM_ID');
      for (const key of signing) assert.equal(step.env?.[key], '', key);
    }
    return step.run;
  }
  const mac = smoke('mac', 'Smoke-test packaged macOS application');
  assert.match(mac, /release\/hkustgzconnect-\$\{version\}-mac-\$\{arch\}\.dmg/u);
  const commands = mac.split('\n').map(line => line.trim()).join('\n');
  assert.match(mac, /verify_mac_app\(\)[\s\S]*lipo -archs "\$app\/Contents\/MacOS\/hkustgzconnect"/u);
  assert.ok(commands.includes([
    'node build/verify-package.js "$app" darwin "$arch"',
    'codesign --verify --deep --strict --verbose=2 "$app"',
  ].join('\n')));
  assert.match(mac, /copy_dmg_app\(\) \([\s\S]*trap cleanup_dmg EXIT\s+hdiutil attach -readonly -nobrowse/u);
  assert.ok(commands.includes([
    'verify_mac_app "$app" "$arch"',
    'shasum -a 256 "$dmg" "$app/Contents/Resources/network-integration.md"',
    'ditto "$app" "$installed"',
    ')',
  ].join('\n')));
  assert.match(mac, /mktemp -d "\$\{RUNNER_TEMP\}\/hkustgz-install-[\s\S]*trap cleanup_install EXIT/u);
  assert.ok(commands.includes([
    'copy_dmg_app "$arch" "$installed"',
    'verify_mac_app "$installed" "$arch"',
    'smoke_app "$installed" "$arch"',
  ].join('\n')));
  assert.doesNotMatch(mac, /hdiutil detach [^\n]*-force|smoke_app "\$app" "\$arch"/u);
  assert.match(mac, /verify_dmg arm64\s+verify_dmg x64/u);
  assert.match(mac, /hdiutil detach "\$volume"/u);
  const win = smoke('win', 'Smoke-test packaged Windows application');
  assert.match(win, /RUNNER_ENVIRONMENT -ne 'github-hosted'/u);
  assert.match(win, /hkustgzconnect-\$version-win-x64\.exe/u);
  assert.match(win, /\/S \/currentuser \/D=\$installDir"[\s\S]*node build\/verify-package\.js [^\n]+ win32 x64\s+if \(\$LASTEXITCODE -ne 0\)/u);
  assert.match(win, /Test-HkustLaunch \(Join-Path \$installDir 'hkustgzconnect\.exe'\)/u);
  assert.match(win, /\/S _\?=\$installDir"/u);
  const linux = smoke('linux', 'Verify and launch the mounted AppImage');
  assert.match(linux, /release\/hkustgzconnect-\$\{version\}-linux-x86_64\.AppImage/u);
  assert.match(linux, /--appimage-mount[\s\S]*findmnt [^\n]*FSTYPE[\s\S]*node build\/verify-package\.js "\$volume\/resources" linux x64/u);
  assert.match(linux, /xvfb-run -a env[\s\S]*HKUSTGZ_USER_DATA_DIR=[\s\S]*node build\/smoke-linux-launch\.js "\$volume\/AppRun"/u);
  assert.match(linux, /trap cleanup_mount EXIT/u);
  assert.doesNotMatch(linux, /--appimage-extract|--no-sandbox|--disable-setuid-sandbox/u);
  for (const run of [mac, win, linux]) {
    assert.match(run, /network-integration\.md/u);
    assert.match(run, /shasum -a 256|sha256sum|Get-FileHash/u);
  }
});

test('Linux launch smoke starts after Xvfb and requires a successful cleanup', () => {
  const steps = yaml.load(workflow).jobs.build.steps;
  for (const name of ['Smoke-test packaged Linux application', 'Verify and launch the mounted AppImage']) {
    const run = steps.find(step => step.name === name).run;
    assert.match(run, /xvfb-run -a env[\s\S]*node build\/smoke-linux-launch\.js /u);
    assert.match(run, /-ne 0/u);
    assert.doesNotMatch(run, /timeout --kill-after|-ne 124|-ne 137/u);
  }
});

test('Linux launch smoke rejects early exits and failed shutdowns', { skip: process.platform !== 'linux' }, async () => {
  const execFile = require('node:util').promisify(require('node:child_process').execFile);
  const helper = path.join(desktopRoot, 'build', 'smoke-linux-launch.js');
  const run = command => execFile(process.execPath, [helper, 'bash', '-c', command], { timeout: 10000 });
  for (const code of [0, 1, 124, 137]) {
    await assert.rejects(run('exit ' + code), /exited before/u);
  }
  const started = performance.now();
  await Promise.all([
    run('exec sleep 10').then(() => assert.ok(performance.now() - started >= 3000)),
    assert.rejects(run('kill -KILL $$'), /exited before/u),
    assert.rejects(run('trap "exit 137" TERM; while :; do sleep .05; done'), /abnormal shutdown/u),
    assert.rejects(run('trap "" TERM; exec sleep 10'), /cleanup timed out/u),
  ]);
  assert.ok(performance.now() - started >= 5000, 'allow the full two seconds for shutdown');
});

test('Windows uninstall evidence is checked before fallback cleanup', () => {
  const step = yaml.load(workflow).jobs.build.steps.find(s => s.name === 'Smoke-test packaged Windows application');
  const before = step.run.indexOf('node build/verify-package.js --windows-uninstall before $installDir');
  const uninstall = step.run.indexOf('Invoke-HkustInstaller $uninstaller "/S _?=$installDir"');
  const after = step.run.indexOf('node build/verify-package.js --windows-uninstall after $installDir');
  const cleanup = step.run.indexOf('Remove-Item -LiteralPath $installDir');
  assert.ok(before > 0 && before < uninstall && uninstall < after && after < cleanup);
  for (const body of [step.run.slice(before, uninstall), step.run.slice(after, cleanup)]) {
    assert.match(body, /if \(\$LASTEXITCODE -ne 0\) \{ throw /u);
  }
  assert.match(step.run.slice(after, cleanup), /\} finally \{/u);
  assert.doesNotMatch(step.run, /if \(Test-Path -LiteralPath \$uninstaller/u);
});

test('macOS native release binaries cannot depend on Homebrew libraries', () => {
  assert.match(
    engineManifest,
    /xz2\s*=\s*\{[^\n]*features\s*=\s*\["static"\]/u,
    'liblzma must be linked from vendored static source instead of host pkg-config',
  );
  assert.match(packageVerifier, /assertMacSystemOnlyDylibs\(executable\)/u);
  assert.match(packageVerifier, /packaged macOS native executable depends on a non-system dylib/u);
});

test('macOS packages verify every legacy and Retina icon layer has transparent corners', () => {
  assert.match(packageVerifier, /assertMacAppIcon\(appPath\)/u);
  assert.match(packageVerifier, /verify-macos-icon\.swift/u);
  const iconGenerator = fs.readFileSync(
    path.join(desktopRoot, 'scripts', 'make-icons.sh'),
    'utf8',
  );
  assert.match(iconGenerator, /assets\/hkust-gz-favicon\.png/u);
  assert.doesNotMatch(iconGenerator, /qlmanage/u);
});

test('initially-offline Main recovery is a named ordinary and tag-build Electron gate', () => {
  assert.equal(
    manifest.scripts['test:main-network-startup'],
    'electron e2e/main-network-startup.electron.js && electron e2e/main-network-recovery.electron.js',
  );
  assert.match(ciWorkflow, /npm run test:main-network-startup/u);
  const macIntegration = workflow.slice(
    workflow.indexOf('- name: Exercise real Electron integration and browser soak'),
    workflow.indexOf('- name: Build independent engines (mac)'),
  );
  assert.match(macIntegration, /npm run test:main-network-startup/u);
});
