'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFileSync } = require('node:child_process');
const {
  moduleCoverage, moduleEdgeDebtErrors, moduleImportViolations,
  moduleMapErrors, parseModuleMap, sourceInScope,
} = require('../../scripts/module-map-coverage');
const {
  architectureErrors, architectureSnapshot, moduleEdgeRatchetErrors, relativeRequires,
  buildDependencyGraph, collectJavaScriptFiles, filesInScope, JAVASCRIPT_SCOPE,
} = require('../../scripts/check-architecture');

function fixture() {
  const record = id => ({ id, paths: [`desktop/lib/${id}/**`],
    publicEntrypoints: [`desktop/lib/${id}/index.js`], allowedDependencies: [],
    risk: 'high', requiredChecks: ['desktop'] });
  const document = { schemaVersion: 2, status: 'proposed', owner: 'maintainers', lastVerified: '2026-09-07',
    enforcement: 'path-coverage-and-entrypoint-ownership', dependencyEnforcement: 'javascript-and-rust-source-edges',
    modules: [record('a'), record('b')] };
  const files = ['desktop/lib/a/index.js', 'desktop/lib/a/private.js', 'desktop/lib/b/index.js'];
  return { document, files, check: () => moduleCoverage(JSON.stringify(document), files) };
}

test('dependency source enforcement cannot be disabled through module-map metadata', () => {
  const f = fixture();
  for (const status of ['proposed', 'accepted']) {
    f.document.status = status;
    f.document.dependencyEnforcement = 'javascript-and-rust-source-edges';
    assert.deepEqual(moduleMapErrors(JSON.stringify(f.document)), []);
    assert.equal(moduleImportViolations(JSON.stringify(f.document), [[f.files[0], f.files[2]]]).violations.length, 1);
    for (const value of ['inventory-only', 'disabled', 'skip', 'javascript-only', 'rust-only', 'all-languages', '', null, false, {}, []]) {
      f.document.dependencyEnforcement = value;
      assert.ok(moduleImportViolations(JSON.stringify(f.document), []).errors.length, String(value));
    }
    delete f.document.dependencyEnforcement;
    assert.ok(moduleImportViolations(JSON.stringify(f.document), []).errors.length);
  }
});

test('JavaScript source enforcement cannot be bypassed at its architecture entrypoint', () => {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'source-enforcement-'));
  try {
    const desktop = path.join(temporary, 'desktop');
    fs.mkdirSync(path.join(temporary, 'docs/architecture'), { recursive: true });
    fs.mkdirSync(path.join(desktop, 'scripts'), { recursive: true });
    fs.writeFileSync(path.join(desktop, 'scripts/module-edge-debt.json'), JSON.stringify({
      schemaVersion: 1, baseSha: '0'.repeat(40), exceptions: [],
    }));
    const f = fixture();
    const target = path.join(temporary, 'docs/architecture/module-map.yml');
    const graph = new Map([[path.join(temporary, f.files[0]), [path.join(temporary, f.files[2])]]]);
    for (const status of ['proposed', 'accepted']) {
      f.document.status = status;
      f.document.dependencyEnforcement = 'javascript-and-rust-source-edges';
      fs.writeFileSync(target, JSON.stringify(f.document));
      assert.ok(moduleEdgeRatchetErrors(desktop, graph).some(error => error.includes('undeclared-dependency')));
      for (const value of ['inventory-only', 'disabled', 'skip', 'javascript-only', 'rust-only', 'all-languages', null, false]) {
        f.document.dependencyEnforcement = value;
        fs.writeFileSync(target, JSON.stringify(f.document));
        assert.ok(moduleEdgeRatchetErrors(desktop, new Map()).length > 0, String(value));
      }
    }
  } finally { fs.rmSync(temporary, { recursive: true, force: true }); }
});

test('every in-scope file has exactly one named owner and entries belong to that owner', () => {
  const f = fixture();
  assert.deepEqual(f.check(), { errors: [], sourceCount: 3, owners: {
    'desktop/lib/a/index.js': 'a', 'desktop/lib/a/private.js': 'a', 'desktop/lib/b/index.js': 'b',
  } });
});

test('missing source ownership fails independently of public-entrypoint completeness', () => {
  const f = fixture();
  f.files.push('desktop/lib/missing/secret-owner.js');
  assert.ok(f.check().errors.includes('unowned production path: desktop/lib/missing/secret-owner.js'));
  assert.equal(sourceInScope('independent/src/bin/new-tool.rs'), true);
  assert.equal(sourceInScope('desktop/renderer/features/new/index.mjs'), true);
  assert.equal(sourceInScope('desktop/assets/profiles/new/school-profile.json'), true);
  assert.equal(sourceInScope('tools/mac-cli/new.sh'), true);
  assert.equal(sourceInScope('hkustgzconnect'), true);
  assert.equal(sourceInScope('desktop/test/unit/example.test.js'), false);
});

test('the packaged network guide cannot be omitted from runtime coverage', () => {
  const f = fixture();
  f.files.push('desktop/network-integration.md');
  assert.deepEqual(f.check().errors, ['unowned production path: desktop/network-integration.md']);
});

test('Android app, native adapter and packaged guide cannot escape fixed production coverage', () => {
  const f = fixture();
  const android = [
    'android/app/src/main/java/org/hkustgz/connect/NewOwner.java',
    'android/app/src/main/res/xml/new-resource.xml',
    'android/native/src/new-owner.rs',
    'android/network-integration.md',
  ];
  f.files.push(...android);
  assert.deepEqual(f.check().errors, android.map(file => `unowned production path: ${file}`).sort());
  for (const file of android) assert.equal(sourceInScope(file), true, file);
  for (const file of ['android/tests/InputContractTest.java', 'android/native/tests/pipe.rs',
    'android/README.md']) assert.equal(sourceInScope(file), false, file);
});

test('overlapping glob ownership is rejected even without a currently matching file', () => {
  const f = fixture();
  f.document.modules[1].paths = ['desktop/lib/a/future/**'];
  f.document.modules[1].publicEntrypoints = [];
  assert.ok(f.check().errors.some(error => error.startsWith('overlapping module paths')));
  f.document.modules[1].paths = ['desktop/lib/a/private.js'];
  assert.ok(f.check().errors.some(error => error.startsWith('overlapping module paths')));
  f.document.modules[1].paths = ['desktop/lib/ab/**'];
  assert.ok(!moduleMapErrors(JSON.stringify(f.document)).some(error => error.startsWith('overlapping')),
    'path-component prefixes are not directory overlap');
});

test('entrypoints must exist in the tracked inventory and cannot belong to another owner', () => {
  const f = fixture();
  f.document.modules[0].publicEntrypoints = ['desktop/lib/a/absent.js'];
  assert.ok(f.check().errors.some(error => error.startsWith('missing public entrypoint')));
  f.document.modules[0].publicEntrypoints = ['desktop/lib/b/index.js'];
  assert.ok(f.check().errors.some(error => error.startsWith('public entrypoint outside owner')));
});

test('retired paths and empty coverage cannot silently pass', () => {
  const f = fixture();
  f.document.modules[0].paths.push('desktop/lib/a-retired/**');
  assert.ok(f.check().errors.some(error => error.startsWith('stale module path')));
  assert.ok(moduleCoverage(JSON.stringify(f.document), []).errors.includes('module coverage contains no production paths'));
});

test('required check typos and invented checks cannot qualify a module', () => {
  for (const name of ['desktpo', 'imaginary-security-check', 'desktop-electrons']) {
    const f = fixture();
    f.document.modules[0].requiredChecks = [name];
    assert.ok(f.check().errors.length, `unknown required check must fail: ${name}`);
  }
});

test('schema refuses hidden fields, wrong types, invalid paths and unknown dependency names', () => {
  for (const change of [
    d => { d.schemaVersion = 1; }, d => { d.sourceScopes = []; },
    d => { d.modules[0].paths = ['../escape/**']; },
    d => { d.modules[0].paths = ['desktop/lib/*']; },
    d => { d.modules[0].paths = ['desktop/lib/**', 'desktop/lib/**']; },
    d => { d.modules[0].paths = ['desktop\\lib\\a']; },
    d => { d.modules[0].risk = 'safe'; },
    d => { d.modules[0].requiredChecks = []; },
    d => { d.modules[0].allowedDependencies = ['missing']; },
    d => { d.modules[0].publicEntrypoints = ['https://example.invalid/api']; },
    d => { d.modules[0].ignored = true; },
    d => { d.owner = null; },
  ]) {
    const f = fixture(); change(f.document);
    assert.ok(f.check().errors.length);
  }
});

test('YAML duplicate fields, unsafe tags and malformed data fail closed', () => {
  for (const source of ['schemaVersion: 2\nschemaVersion: 2',
    '!!js/function function () {}', 'modules: [', 'x'.repeat(128 * 1024 + 1)]) {
    assert.deepEqual(moduleMapErrors(source), ['module map YAML is invalid']);
  }
  assert.equal(parseModuleMap('lastVerified: 2026-09-07').lastVerified, '2026-09-07');
});

test('malformed or duplicate file inventories cannot qualify coverage', () => {
  const source = JSON.stringify(fixture().document);
  for (const files of [null, ['../escape.js'], ['desktop/lib/a/index.js', 'desktop/lib/a/index.js']]) {
    assert.ok(moduleCoverage(source, files).errors.includes('module coverage file inventory is invalid'));
  }
});

test('Unicode and spaced filenames remain valid tracked paths under an owned directory', () => {
  const f = fixture();
  f.files.push('desktop/lib/a/课程 模型.js', 'docs/中文说明.md');
  assert.deepEqual(f.check().errors, []);
  f.document.modules[0].publicEntrypoints.push('desktop/lib/a/课程 模型.js');
  assert.deepEqual(f.check().errors, []);
});

test('actual repository inventory is covered with mandatory JavaScript and Rust source enforcement', () => {
  const root = path.resolve(__dirname, '../../..');
  const source = fs.readFileSync(path.join(root, 'docs/architecture/module-map.yml'), 'utf8');
  const files = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean);
  const result = moduleCoverage(source, files);
  assert.deepEqual(result.errors, []);
  assert.ok(result.sourceCount > 250);
  assert.equal(Object.keys(result.owners).length, result.sourceCount);
  const map = parseModuleMap(source);
  assert.equal(map.dependencyEnforcement, 'javascript-and-rust-source-edges');
  assert.equal(result.owners['desktop/lib/ipc/ipc-handlers.js'], 'desktop-ipc');
  assert.equal(result.owners['desktop/network-integration.md'], 'desktop-integrations');
  const integrations = map.modules.find(module => module.id === 'desktop-integrations');
  assert.ok(integrations.requiredChecks.includes('package-verifier'));
  assert.equal(result.owners['independent/src/bin/ec-proxy-command.rs'], 'engine-helpers');
  assert.equal(result.owners['independent/src/bin/ec-auth-fixture.rs'], 'engine-test-support');
});

test('Android ownership preserves app and adapter entrypoints and requires the actual emulator check', () => {
  const root = path.resolve(__dirname, '../../..');
  const source = fs.readFileSync(path.join(root, 'docs/architecture/module-map.yml'), 'utf8');
  const files = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean);
  const map = parseModuleMap(source);
  const coverage = moduleCoverage(source, files);
  assert.deepEqual(coverage.errors, []);
  for (const file of files.filter(file => file.startsWith('android/app/src/main/') ||
    file === 'android/network-integration.md')) assert.equal(coverage.owners[file], 'android-app', file);
  for (const file of files.filter(file => file.startsWith('android/native/src/'))) {
    assert.equal(coverage.owners[file], 'android-engine', file);
  }
  const app = map.modules.find(module => module.id === 'android-app');
  const engine = map.modules.find(module => module.id === 'android-engine');
  assert.deepEqual(app.publicEntrypoints, [
    'android/app/src/main/AndroidManifest.xml',
    'android/app/src/main/java/org/hkustgz/connect/MainActivity.java',
    'android/app/src/main/java/org/hkustgz/connect/CampusVpnService.java',
  ]);
  assert.deepEqual(engine.publicEntrypoints, ['android/native/src/main.rs']);
  assert.deepEqual(engine.allowedDependencies, ['engine-production', 'engine-protocol', 'desktop-assets']);
  for (const module of [app, engine]) {
    assert.ok(module.requiredChecks.includes('android-emulator'));
    assert.ok(module.requiredChecks.includes('secret-scan'));
  }

  const missing = structuredClone(map);
  missing.modules.find(module => module.id === 'android-app').paths = ['android/app/src/main/**'];
  assert.ok(moduleCoverage(JSON.stringify(missing), files).errors
    .includes('unowned production path: android/network-integration.md'));
  const overlap = structuredClone(map);
  overlap.modules.find(module => module.id === 'android-app').paths.push('android/native/src/**');
  assert.ok(moduleCoverage(JSON.stringify(overlap), files).errors
    .some(error => error.startsWith('overlapping module paths')));
  const foreignEntry = structuredClone(map);
  foreignEntry.modules.find(module => module.id === 'android-app').publicEntrypoints.push('android/native/src/main.rs');
  assert.ok(moduleCoverage(JSON.stringify(foreignEntry), files).errors
    .some(error => error.startsWith('public entrypoint outside owner')));
  const absentEntry = structuredClone(map);
  absentEntry.modules.find(module => module.id === 'android-engine').publicEntrypoints = ['android/native/src/missing.rs'];
  assert.ok(moduleCoverage(JSON.stringify(absentEntry), files).errors
    .some(error => error.startsWith('missing public entrypoint')));
  const wrongCheck = structuredClone(map);
  wrongCheck.modules.find(module => module.id === 'android-app').requiredChecks = ['android'];
  assert.ok(moduleMapErrors(JSON.stringify(wrongCheck)).includes('module record is invalid'));
});

test('default configuration and its shared tunnel types belong to the protocol owner', () => {
  const root = path.resolve(__dirname, '../../..');
  const source = fs.readFileSync(path.join(root, 'docs/architecture/module-map.yml'), 'utf8');
  const files = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean);
  const { owners } = moduleCoverage(source, files);
  for (const name of ['config', 'tunnel']) {
    assert.equal(owners[`independent/src/${name}.rs`], 'engine-protocol');
  }
  for (const name of ['adapter', 'binary_watch', 'probe', 'protocol_map', 'watch']) {
    assert.equal(owners[`independent/src/${name}.rs`], 'compatibility-lab');
  }
  const protocol = parseModuleMap(source).modules.find(module => module.id === 'engine-protocol');
  assert.ok(protocol.requiredChecks.includes('secret-scan'));
});

test('Main composition has a narrower owner than reusable App modules', () => {
  const root = path.resolve(__dirname, '../../..');
  const source = fs.readFileSync(path.join(root, 'docs/architecture/module-map.yml'), 'utf8');
  const map = parseModuleMap(source);
  const main = map.modules.find(module => module.id === 'desktop-main');
  const app = map.modules.find(module => module.id === 'desktop-app');
  const files = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean);
  const coverage = moduleCoverage(source, files);

  assert.deepEqual(coverage.errors, []);
  assert.equal(coverage.owners['desktop/main.js'], 'desktop-main');
  assert.equal(coverage.owners['desktop/lib/app/desktop-runtime-composition.js'], 'desktop-app');
  assert.deepEqual(main.paths, ['desktop/main.js']);
  assert.deepEqual(main.publicEntrypoints, [], 'composition root is not imported by another module');
  assert.deepEqual(app.paths, ['desktop/lib/app/**']);
  assert.ok(main.allowedDependencies.includes('desktop-ipc'));
  assert.ok(main.allowedDependencies.includes('desktop-diagnostics'));
  assert.ok(!app.allowedDependencies.includes('desktop-ipc'));
  assert.ok(!app.allowedDependencies.includes('desktop-diagnostics'));
  assert.equal(map.dependencyEnforcement, 'javascript-and-rust-source-edges',
    'ownership coverage cannot downgrade the mandatory source dependency scope');
});

test('Rust consumers use narrow engine and embedded-profile entrypoints', () => {
  const root = path.resolve(__dirname, '../../..');
  const source = fs.readFileSync(path.join(root, 'docs/architecture/module-map.yml'), 'utf8');
  const map = parseModuleMap(source);
  const owner = id => map.modules.find(module => module.id === id);
  assert.deepEqual(owner('engine-production').allowedDependencies, ['engine-protocol']);
  assert.deepEqual(owner('compatibility-lab').allowedDependencies, ['engine-protocol', 'engine-production']);
  assert.deepEqual(owner('android-engine').allowedDependencies, ['engine-production', 'engine-protocol', 'desktop-assets']);
  assert.deepEqual(owner('desktop-assets').publicEntrypoints, [
    'desktop/assets/profiles/manifest.json', 'desktop/assets/profiles/hkustgz/school-profile.json',
    'desktop/assets/profiles/hkustgz/builtin-resources.json', 'desktop/assets/profiles/hkustgz/engine-config.json',
  ]);
  assert.deepEqual(moduleImportViolations(source, [
    ['independent/src/gateway_probe.rs', 'independent/src/engine/mod.rs'],
    ['independent/src/watch.rs', 'independent/src/engine/mod.rs'],
    ['android/native/src/main.rs', 'independent/src/engine/mod.rs'],
  ]), { errors: [], violations: [] });
  for (const leaf of ['gateway_auth', 'gateway_connector', 'gateway_http', 'gateway_tls', 'modern']) {
    assert.ok(moduleImportViolations(source, [['independent/src/gateway_probe.rs', `independent/src/${leaf}.rs`]])
      .violations.some(value => value.endsWith('[private-entrypoint]')));
  }
  assert.ok(moduleImportViolations(source, [['independent/src/engine/mod.rs', 'independent/src/watch.rs']])
    .violations.some(value => value.endsWith('[undeclared-dependency+private-entrypoint]')));
});

test('the existing engine job runs the language fixtures and offline Rust/YAML gate', () => {
  const root = path.resolve(__dirname, '../../..');
  const ci = require('js-yaml').load(fs.readFileSync(path.join(root, '.github/workflows/ci.yml'), 'utf8'));
  const engine = ci.jobs.engine;
  assert.equal(engine['runs-on'], 'ubuntu-latest');
  assert.equal(engine['timeout-minutes'], 20);
  assert.ok(engine.steps.some(step => step.run === 'cargo test --locked --offline --no-default-features --example module-facts'));
  assert.ok(engine.steps.some(step => step['working-directory'] === 'desktop' && step.run === 'npm run check:rust-boundaries'));
  assert.ok(engine.steps.some(step => step.run === 'npm ci' && step.env?.ELECTRON_SKIP_BINARY_DOWNLOAD === 1));
});

test('static module imports distinguish undeclared edges from private entrypoints', () => {
  const f = fixture();
  f.document.modules[0].allowedDependencies = ['b'];
  const source = JSON.stringify(f.document);
  const imports = [
    ['desktop/lib/a/private.js', 'desktop/lib/b/index.js'],
    ['desktop/lib/a/private.js', 'desktop/lib/b/private.js'],
  ];
  assert.deepEqual(moduleImportViolations(source, imports), {
    errors: [],
    violations: ['desktop/lib/a/private.js -> desktop/lib/b/private.js [private-entrypoint]'],
  });
  f.document.modules[0].allowedDependencies = [];
  assert.deepEqual(moduleImportViolations(JSON.stringify(f.document), imports).violations, [
    'desktop/lib/a/private.js -> desktop/lib/b/index.js [undeclared-dependency]',
    'desktop/lib/a/private.js -> desktop/lib/b/private.js [undeclared-dependency+private-entrypoint]',
  ]);
  assert.ok(moduleImportViolations(source,
    [['desktop/lib/a/private.js', 'desktop/lib/missing/unsafe.js']]).errors
    .includes('unowned import target: desktop/lib/missing/unsafe.js'));
});

test('Main resolves exactly twenty direct edges with no private or undeclared entrypoint exception', () => {
  const root = path.resolve(__dirname, '../../..'), desktop = path.join(root, 'desktop');
  const graph = buildDependencyGraph(filesInScope(collectJavaScriptFiles(desktop), desktop, JAVASCRIPT_SCOPE.PRODUCTION));
  const imports = graph.get(path.join(desktop, 'main.js')).map(target => [
    'desktop/main.js', path.relative(root, target).replaceAll(path.sep, '/'),
  ]);
  assert.equal(imports.length, 20);
  const source = fs.readFileSync(path.join(root, 'docs/architecture/module-map.yml'), 'utf8');
  assert.deepEqual(moduleImportViolations(source, imports), { errors: [], violations: [] });
});

test('Platform consumers use public owners while storage and egress leaves remain private', () => {
  const root = path.resolve(__dirname, '../../..');
  const desktop = path.join(root, 'desktop');
  const source = fs.readFileSync(path.join(root, 'docs/architecture/module-map.yml'), 'utf8');
  const files = filesInScope(collectJavaScriptFiles(desktop), desktop, JAVASCRIPT_SCOPE.PRODUCTION);
  const graph = buildDependencyGraph(files);
  const imports = [...graph].flatMap(([from, targets]) => targets.map(to =>
    [from, to].map(file => path.relative(root, file).split(path.sep).join('/'))));
  const leaves = [
    'desktop/lib/platform/storage/windows-private-file.js',
    'desktop/lib/platform/storage/atomic-private-file.js',
    'desktop/lib/network-environment/egress/public-egress-probe.js',
  ];
  const violations = moduleImportViolations(source, imports).violations;
  assert.deepEqual(violations.filter(edge => leaves.some(file => edge.includes(` -> ${file} [`))), []);
  const consumer = 'desktop/lib/connection/engine/engine-supervisor.js';
  for (const leaf of leaves) {
    const checked = moduleImportViolations(source, [[consumer, leaf]]);
    assert.deepEqual(checked.errors, []);
    assert.deepEqual(checked.violations, [`${consumer} -> ${leaf} [private-entrypoint]`]);
  }
  for (const entry of ['desktop/lib/platform/storage/private-file.js',
    'desktop/lib/network-environment/runtime/network-environment-service.js']) {
    assert.deepEqual(moduleImportViolations(source, [[consumer, entry]]), { errors: [], violations: [] });
  }
});

test('Routing consumers use public policy while PAC and store implementation files remain private', () => {
  const root = path.resolve(__dirname, '../../..'), desktop = path.join(root, 'desktop');
  const source = fs.readFileSync(path.join(root, 'docs/architecture/module-map.yml'), 'utf8');
  const graph = buildDependencyGraph(filesInScope(collectJavaScriptFiles(desktop), desktop, JAVASCRIPT_SCOPE.PRODUCTION));
  const imports = [...graph].flatMap(([from, targets]) => targets.map(to =>
    [from, to].map(file => path.relative(root, file).split(path.sep).join('/'))));
  const leaves = ['desktop/lib/routing/policy/host-safety.js',
    'desktop/lib/routing/rules/routing-rule-store.js', 'desktop/lib/routing/pac/pac.js'];
  const violations = moduleImportViolations(source, imports).violations;
  assert.deepEqual(violations.filter(edge => leaves.some(file => edge.includes(` -> ${file} [`))), []);
  const consumer = 'desktop/lib/persistence/settings/settings-store.js';
  for (const leaf of leaves) {
    assert.deepEqual(moduleImportViolations(source, [[consumer, leaf]]), {
      errors: [], violations: [`${consumer} -> ${leaf} [private-entrypoint]`],
    });
  }
  for (const entry of ['desktop/lib/routing/policy/campus-route.js',
    'desktop/lib/routing/policy/domain-route-policy.js']) {
    assert.deepEqual(moduleImportViolations(source, [[consumer, entry]]), { errors: [], violations: [] });
  }
});

test('resource projection and Card Board composition do not open private runtime leaves', () => {
  const root = path.resolve(__dirname, '../../..'), desktop = path.join(root, 'desktop');
  const source = fs.readFileSync(path.join(root, 'docs/architecture/module-map.yml'), 'utf8');
  const profile = 'desktop/lib/profiles/runtime/school-profile-controller.js';
  const projection = 'desktop/lib/resources/schema/campus-resource-projection.js';
  assert.deepEqual(moduleImportViolations(source, [[profile, projection]]), { errors: [], violations: [] });
  const graph = buildDependencyGraph(filesInScope(collectJavaScriptFiles(desktop), desktop, JAVASCRIPT_SCOPE.PRODUCTION));
  const imports = [...graph].flatMap(([from, targets]) => targets.map(to =>
    [from, to].map(file => path.relative(root, file).split(path.sep).join('/'))));
  const leaves = ['desktop/lib/resources/runtime/campus-resources.js',
    'desktop/lib/card-board/runtime/card-board-store.js'];
  assert.deepEqual(moduleImportViolations(source, imports).violations
    .filter(edge => leaves.some(file => edge.includes(` -> ${file} [`))), []);
  const app = 'desktop/lib/app/card-board-main-runtime.js';
  const store = 'desktop/lib/card-board/runtime/card-board-store.js';
  assert.deepEqual(moduleImportViolations(source, [[app, store]]).violations,
    [`${app} -> ${store} [private-entrypoint]`]);
  const runtime = 'desktop/lib/resources/runtime/resource-library-runtime.js';
  assert.deepEqual(moduleImportViolations(source, [[profile, runtime]]).violations,
    [`${profile} -> ${runtime} [undeclared-dependency]`]);
});

test('Persistence exposes verified documents and authority without opening implementation siblings', () => {
  const root = path.resolve(__dirname, '../../..'), desktop = path.join(root, 'desktop');
  const source = fs.readFileSync(path.join(root, 'docs/architecture/module-map.yml'), 'utf8');
  const profile = 'desktop/lib/profiles/runtime/school-profile-controller.js';
  const entries = ['desktop/lib/persistence/paths/profile-workspace-layout.js',
    'desktop/lib/persistence/schema/profile-workspace-documents.js',
    'desktop/lib/persistence/runtime/profile-workspace-runtime-authority.js'];
  const map = parseModuleMap(source);
  for (const entry of entries) {
    assert.deepEqual(moduleImportViolations(source, [[profile, entry]]), { errors: [], violations: [] });
    const missing = structuredClone(map);
    const persistence = missing.modules.find(module => module.id === 'desktop-persistence');
    persistence.publicEntrypoints = persistence.publicEntrypoints.filter(file => file !== entry);
    assert.deepEqual(moduleImportViolations(JSON.stringify(missing), [[profile, entry]]).violations,
      [`${profile} -> ${entry} [private-entrypoint]`]);
  }
  for (const leaf of ['desktop/lib/persistence/credentials/credential-store.js',
    'desktop/lib/persistence/migration/legacy-hkust/profile-workspace-migration-journal.js',
    'desktop/lib/persistence/runtime/profile-workspace-pre-ready-selection.js',
    'desktop/lib/persistence/runtime/profile-workspace-startup-runtime.js',
    'desktop/lib/persistence/paths/runtime-storage-paths.js',
    'desktop/lib/persistence/settings/settings-update.js']) {
    assert.deepEqual(moduleImportViolations(source, [[profile, leaf]]).violations,
      [`${profile} -> ${leaf} [private-entrypoint]`]);
  }
  const graph = buildDependencyGraph(filesInScope(collectJavaScriptFiles(desktop), desktop, JAVASCRIPT_SCOPE.PRODUCTION));
  const imports = [...graph].flatMap(([from, targets]) => targets.map(to =>
    [from, to].map(file => path.relative(root, file).split(path.sep).join('/'))));
  assert.deepEqual(moduleImportViolations(source, imports).violations
    .filter(edge => edge.includes(' -> desktop/lib/persistence/')), []);
});

test('Profile lifecycle public owners retain the original operation identities', () => {
  const library = path.resolve(__dirname, '../../lib');
  const operations = [
    ['SchoolProfileRegistry', 'profiles/runtime/school-profile-runtime', 'profiles/registry/school-profile-registry'],
    ['ProfileCandidateDirectory', 'profiles/runtime/school-profile-controller', 'profiles/registry/profile-candidate-directory'],
    ['CustomProfileDeletionRuntime', 'profiles/runtime/school-profile-controller', 'profiles/deletion/custom-profile-deletion-runtime'],
    ['CustomProfileProvisioningRuntime', 'profiles/onboarding/school-profile-onboarding-suite', 'profiles/provisioning/custom-profile-provisioning-runtime'],
    ['ActiveContextLease', 'switching/effects/main-profile-switch-composition', 'switching/active-context/active-context-lease'],
    ['assertActiveContextSwitchStartupClear', 'switching/effects/main-profile-switch-composition', 'switching/active-context/active-context-switch-startup'],
    ['writeProfileSwitchE2EMarker', 'switching/effects/main-profile-switch-composition', 'switching/runtime/profile-switch-relaunch'],
  ];
  for (const [name, publicPath, privatePath] of operations) {
    const entry = require(path.join(library, publicPath)), implementation = require(path.join(library, privatePath));
    assert.equal(typeof entry[name], 'function', name);
    assert.equal(entry[name], implementation[name], name);
  }
});

test('Profile onboarding and switching have explicit lifecycle entries with private implementation siblings', () => {
  const root = path.resolve(__dirname, '../../..'), desktop = path.join(root, 'desktop');
  const source = fs.readFileSync(path.join(root, 'docs/architecture/module-map.yml'), 'utf8');
  const app = 'desktop/lib/app/desktop-runtime-composition.js';
  const entries = ['desktop/lib/profiles/onboarding/school-profile-onboarding-suite.js',
    'desktop/lib/switching/effects/main-profile-switch-composition.js'];
  const map = parseModuleMap(source);
  for (const entry of entries) {
    assert.deepEqual(moduleImportViolations(source, [[app, entry]]), { errors: [], violations: [] });
    const missing = structuredClone(map);
    const profiles = missing.modules.find(module => module.id === 'desktop-profiles');
    profiles.publicEntrypoints = profiles.publicEntrypoints.filter(file => file !== entry);
    assert.deepEqual(moduleImportViolations(JSON.stringify(missing), [[app, entry]]).violations,
      [`${app} -> ${entry} [private-entrypoint]`]);
  }
  for (const leaf of ['desktop/lib/profiles/registry/school-profile-registry.js',
    'desktop/lib/profiles/registry/profile-candidate-directory.js',
    'desktop/lib/profiles/provisioning/custom-profile-provisioning-runtime.js',
    'desktop/lib/profiles/provisioning/custom-profile-provisioning-journal.js',
    'desktop/lib/profiles/deletion/custom-profile-deletion-runtime.js',
    'desktop/lib/switching/active-context/active-context-switch-store.js',
    'desktop/lib/switching/active-context/active-context-lease.js',
    'desktop/lib/switching/active-context/active-context-switch-startup.js']) {
    assert.deepEqual(moduleImportViolations(source, [[app, leaf]]).violations,
      [`${app} -> ${leaf} [private-entrypoint]`]);
  }
  const graph = buildDependencyGraph(filesInScope(collectJavaScriptFiles(desktop), desktop, JAVASCRIPT_SCOPE.PRODUCTION));
  const imports = [...graph].flatMap(([from, targets]) => targets.map(to =>
    [from, to].map(file => path.relative(root, file).split(path.sep).join('/'))));
  assert.deepEqual(moduleImportViolations(source, imports).violations
    .filter(edge => / -> desktop\/lib\/(?:profiles|switching)\//u.test(edge)), []);
});

test('Integration IPC consumes original public runtime operations while schema and context leaves stay private', () => {
  const root = path.resolve(__dirname, '../../..'), desktop = path.join(root, 'desktop');
  const runtime = require('../../lib/integrations/integration-center-runtime');
  const schema = require('../../lib/integrations/integration-schema');
  const context = require('../../lib/integrations/integration-runtime-context');
  for (const name of ['ACTIVE_INTEGRATION_ADAPTER_IDS', 'INTEGRATION_ACTIONS', 'validateIntegrationRoutingMode']) {
    assert.notEqual(runtime[name], undefined, name);
    assert.equal(runtime[name], schema[name], name);
  }
  for (const name of ['createIntegrationRuntimeContext', 'createNetworkGuideSnapshot']) {
    assert.equal(typeof runtime[name], 'function', name);
    assert.equal(runtime[name], context[name], name);
  }
  const source = fs.readFileSync(path.join(root, 'docs/architecture/module-map.yml'), 'utf8');
  const graph = buildDependencyGraph(filesInScope(collectJavaScriptFiles(desktop), desktop, JAVASCRIPT_SCOPE.PRODUCTION));
  const imports = [...graph].flatMap(([from, targets]) => targets.map(to =>
    [from, to].map(file => path.relative(root, file).split(path.sep).join('/'))));
  assert.deepEqual(moduleImportViolations(source, imports).violations
    .filter(edge => edge.includes(' -> desktop/lib/integrations/')), []);
  const ipc = 'desktop/lib/ipc/integration-center-ipc.js';
  for (const leaf of ['desktop/lib/integrations/integration-schema.js',
    'desktop/lib/integrations/integration-runtime-context.js']) {
    assert.deepEqual(moduleImportViolations(source, [[ipc, leaf]]).violations,
      [`${ipc} -> ${leaf} [private-entrypoint]`]);
  }
});

test('Browser publishes its bounded resource-editing contract while session and credential leaves stay private', () => {
  const root = path.resolve(__dirname, '../../..'), desktop = path.join(root, 'desktop');
  const source = fs.readFileSync(path.join(root, 'docs/architecture/module-map.yml'), 'utf8');
  const ipc = 'desktop/lib/ipc/campus-resource-ipc.js';
  const entry = 'desktop/lib/browser/resources/campus-resource-store.js';
  assert.deepEqual(moduleImportViolations(source, [[ipc, entry]]), { errors: [], violations: [] });
  assert.deepEqual(Object.keys(require('../../lib/browser/resources/campus-resource-store')).sort(), [
    'canonicalCustomResourceUrl', 'deleteCustomResource', 'hideBuiltinResource',
    'reorderCustomResources', 'upsertCustomResource',
  ]);
  const map = parseModuleMap(source);
  map.modules.find(module => module.id === 'desktop-browser').publicEntrypoints =
    map.modules.find(module => module.id === 'desktop-browser').publicEntrypoints.filter(file => file !== entry);
  assert.deepEqual(moduleImportViolations(JSON.stringify(map), [[ipc, entry]]).violations,
    [`${ipc} -> ${entry} [private-entrypoint]`]);
  for (const leaf of ['desktop/lib/browser/session/campus-browser.js',
    'desktop/lib/browser/credentials/campus-credential-vault.js',
    'desktop/lib/browser/certificates/campus-certificate-trust.js']) {
    assert.deepEqual(moduleImportViolations(source, [[ipc, leaf]]).violations,
      [`${ipc} -> ${leaf} [private-entrypoint]`]);
  }
  const graph = buildDependencyGraph(filesInScope(collectJavaScriptFiles(desktop), desktop, JAVASCRIPT_SCOPE.PRODUCTION));
  const imports = [...graph].flatMap(([from, targets]) => targets.map(to =>
    [from, to].map(file => path.relative(root, file).split(path.sep).join('/'))));
  assert.deepEqual(moduleImportViolations(source, imports).violations
    .filter(edge => edge.includes(' -> desktop/lib/browser/')), []);
});

test('Connection uses the public diagnostic enumerator while private log storage remains inaccessible', () => {
  const root = path.resolve(__dirname, '../../..'), desktop = path.join(root, 'desktop');
  const source = fs.readFileSync(path.join(root, 'docs/architecture/module-map.yml'), 'utf8');
  const consumer = 'desktop/lib/connection/telemetry/connection-telemetry-coordinator.js';
  const entry = 'desktop/lib/diagnostics/telemetry/app-connection-enumerator.js';
  assert.deepEqual(moduleImportViolations(source, [[consumer, entry]]), { errors: [], violations: [] });
  const map = parseModuleMap(source);
  map.modules.find(module => module.id === 'desktop-diagnostics').publicEntrypoints =
    map.modules.find(module => module.id === 'desktop-diagnostics').publicEntrypoints.filter(file => file !== entry);
  assert.deepEqual(moduleImportViolations(JSON.stringify(map), [[consumer, entry]]).violations,
    [`${consumer} -> ${entry} [private-entrypoint]`]);
  const leaf = 'desktop/lib/diagnostics/logging/private-log-file.js';
  assert.deepEqual(moduleImportViolations(source, [[consumer, leaf]]).violations,
    [`${consumer} -> ${leaf} [private-entrypoint]`]);
  const graph = buildDependencyGraph(filesInScope(collectJavaScriptFiles(desktop), desktop, JAVASCRIPT_SCOPE.PRODUCTION));
  const imports = [...graph].flatMap(([from, targets]) => targets.map(to =>
    [from, to].map(file => path.relative(root, file).split(path.sep).join('/'))));
  assert.deepEqual(moduleImportViolations(source, imports).violations
    .filter(edge => edge.includes(' -> desktop/lib/diagnostics/')), []);
});

test('all production static edges have zero exceptions and App still cannot import IPC', () => {
  const root = path.resolve(__dirname, '../../..'), desktop = path.join(root, 'desktop');
  const source = fs.readFileSync(path.join(root, 'docs/architecture/module-map.yml'), 'utf8');
  const graph = buildDependencyGraph(filesInScope(collectJavaScriptFiles(desktop), desktop, JAVASCRIPT_SCOPE.PRODUCTION));
  const imports = [...graph].flatMap(([from, targets]) => targets.map(to =>
    [from, to].map(file => path.relative(root, file).split(path.sep).join('/'))));
  assert.deepEqual(moduleImportViolations(source, imports), { errors: [], violations: [] });
  const app = 'desktop/lib/app/card-board-main-runtime.js';
  const publicIpc = 'desktop/lib/ipc/control-ipc-suite.js';
  const privateIpc = 'desktop/lib/ipc/ipc-guard.js';
  assert.deepEqual(moduleImportViolations(source, [[app, publicIpc], [app, privateIpc]]).violations, [
    `${app} -> ${publicIpc} [undeclared-dependency]`,
    `${app} -> ${privateIpc} [undeclared-dependency+private-entrypoint]`,
  ]);
  const debt = JSON.parse(fs.readFileSync(path.join(desktop, 'scripts/module-edge-debt.json'), 'utf8'));
  assert.deepEqual(debt.exceptions, []);
});

test('shared schema owners expose data contracts without granting runtime access', () => {
  const root = path.resolve(__dirname, '../../..'), desktop = path.join(root, 'desktop');
  const source = fs.readFileSync(path.join(root, 'docs/architecture/module-map.yml'), 'utf8');
  const map = parseModuleMap(source);
  const profile = map.modules.find(module => module.id === 'desktop-profile-core');
  const resource = map.modules.find(module => module.id === 'desktop-resource-core');
  assert.ok(profile, 'Profile data validation has an owner separate from profile lifecycle');
  assert.ok(resource, 'Resource data validation has an owner separate from resource effects');
  assert.deepEqual(profile.paths, ['desktop/lib/profiles/schema/**']);
  assert.deepEqual(resource.paths, ['desktop/lib/resources/schema/**']);
  assert.deepEqual(profile.allowedDependencies, ['desktop-resource-core']);
  assert.deepEqual(resource.allowedDependencies, ['desktop-routing']);
  assert.deepEqual(profile.publicEntrypoints, ['desktop/lib/profiles/schema/school-profile-schema.js']);
  assert.deepEqual(resource.publicEntrypoints, [
    'desktop/lib/resources/schema/campus-resource-contract.js',
    'desktop/lib/resources/schema/resource-activity-contract.js',
    'desktop/lib/resources/schema/campus-resource-projection.js',
  ]);
  const graph = buildDependencyGraph(filesInScope(collectJavaScriptFiles(desktop), desktop, JAVASCRIPT_SCOPE.PRODUCTION));
  const entries = [...profile.publicEntrypoints, ...resource.publicEntrypoints];
  const imports = [...graph].flatMap(([from, targets]) => targets.map(to =>
    [from, to].map(file => path.relative(root, file).split(path.sep).join('/'))))
    .filter(([, target]) => entries.includes(target));
  assert.ok(imports.length > 21, 'existing internal schema consumers also cross the new narrow owners');
  assert.deepEqual(moduleImportViolations(source, imports), { errors: [], violations: [] });
  for (const entry of entries) {
    const missing = structuredClone(map);
    const owner = missing.modules.find(module => module.publicEntrypoints.includes(entry));
    owner.publicEntrypoints = owner.publicEntrypoints.filter(file => file !== entry);
    const rejected = moduleImportViolations(JSON.stringify(missing), imports);
    assert.ok(rejected.violations.length > 0, `removing ${entry} must expose its actual consumers`);
    assert.ok(rejected.violations.every(edge => edge.endsWith(`${entry} [private-entrypoint]`)));
  }
});

test('schema consumers cannot reach private siblings or use core ownership to import runtime effects', () => {
  const root = path.resolve(__dirname, '../../..');
  const source = fs.readFileSync(path.join(root, 'docs/architecture/module-map.yml'), 'utf8');
  const persistence = 'desktop/lib/persistence/settings/settings-store.js';
  for (const target of ['desktop/lib/profiles/schema/future-private.js',
    'desktop/lib/resources/schema/future-private.js']) {
    assert.deepEqual(moduleImportViolations(source, [[persistence, target]]), {
      errors: [], violations: [`${persistence} -> ${target} [private-entrypoint]`],
    });
  }
  const profileCore = 'desktop/lib/profiles/schema/school-profile-schema.js';
  const resourceCore = 'desktop/lib/resources/schema/campus-resource-contract.js';
  for (const from of [persistence, profileCore, resourceCore]) {
    const to = 'desktop/lib/resources/runtime/resource-library-runtime.js';
    assert.deepEqual(moduleImportViolations(source, [[from, to]]), {
      errors: [], violations: [`${from} -> ${to} [undeclared-dependency]`],
    });
  }
  const profileRuntime = 'desktop/lib/profiles/runtime/school-profile-runtime.js';
  assert.deepEqual(moduleImportViolations(source, [[profileCore, profileRuntime]]), {
    errors: [], violations: [`${profileCore} -> ${profileRuntime} [undeclared-dependency]`],
  });
  const map = parseModuleMap(source);
  map.modules.find(module => module.id === 'desktop-persistence').allowedDependencies = [];
  for (const to of [profileCore, resourceCore]) {
    assert.deepEqual(moduleImportViolations(JSON.stringify(map), [[persistence, to]]).violations,
      [`${persistence} -> ${to} [undeclared-dependency]`]);
  }
});

test('reviewed Main service entrypoints do not make implementation siblings or undeclared directions public', () => {
  const root = path.resolve(__dirname, '../../..');
  const source = fs.readFileSync(path.join(root, 'docs/architecture/module-map.yml'), 'utf8');
  const entries = [
    'desktop/lib/app/card-board-main-runtime.js',
    'desktop/lib/connection/recovery/connectivity-recovery.js',
    'desktop/lib/connection/telemetry/connection-telemetry-coordinator.js',
    'desktop/lib/connection/telemetry/network-status-monitor.js',
    'desktop/lib/integrations/external-proxy-config.js',
    'desktop/lib/platform/update/update-check.js',
    'desktop/lib/profiles/runtime/school-profile-controller.js',
    'desktop/lib/switching/effects/browser-engine-barrier.js',
  ];
  const imports = entries.map(entry => ['desktop/main.js', entry]);
  assert.deepEqual(moduleImportViolations(source, imports), { errors: [], violations: [] });
  for (const entry of entries) {
    const map = parseModuleMap(source);
    const owner = map.modules.find(module => module.publicEntrypoints.includes(entry));
    assert.ok(owner, entry);
    owner.publicEntrypoints = owner.publicEntrypoints.filter(file => file !== entry);
    assert.deepEqual(moduleImportViolations(JSON.stringify(map), imports).violations,
      [`desktop/main.js -> ${entry} [private-entrypoint]`]);
  }
  for (const sibling of ['desktop/lib/app/startup/multi-school-startup-runtime.js',
    'desktop/lib/connection/recovery/health-supervisor.js',
    'desktop/lib/persistence/credentials/credential-store.js',
    'desktop/lib/profiles/registry/profile-candidate-directory.js',
    'desktop/lib/platform/storage/windows-private-file.js']) {
    assert.deepEqual(moduleImportViolations(source, [['desktop/main.js', sibling]]).violations,
      [`desktop/main.js -> ${sibling} [private-entrypoint]`]);
  }
  const map = parseModuleMap(source);
  map.modules.find(module => module.id === 'desktop-main').allowedDependencies = [];
  assert.equal(moduleImportViolations(JSON.stringify(map), imports).violations.length, entries.length);
  assert.ok(moduleImportViolations(JSON.stringify(map), imports).violations.every(value => value.endsWith('[undeclared-dependency]')));
});

test('Main cannot grandfather a private entrypoint through a matching legacy debt record', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hkust-main-entry-contract-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const desktop = path.join(root, 'desktop'), docs = path.join(root, 'docs', 'architecture');
  fs.mkdirSync(path.join(desktop, 'scripts'), { recursive: true }); fs.mkdirSync(docs, { recursive: true });
  const f = fixture();
  f.document.modules.push({ id: 'desktop-main', paths: ['desktop/main.js'], publicEntrypoints: [],
    allowedDependencies: ['a'], risk: 'critical', requiredChecks: ['desktop'] });
  const edge = 'desktop/main.js -> desktop/lib/a/private.js [private-entrypoint]';
  fs.writeFileSync(path.join(docs, 'module-map.yml'), JSON.stringify(f.document));
  fs.writeFileSync(path.join(desktop, 'scripts', 'module-edge-debt.json'), JSON.stringify({
    schemaVersion: 1, baseSha: 'a'.repeat(40), exceptions: [edge],
  }));
  const graph = new Map([[path.join(desktop, 'main.js'), [path.join(desktop, 'lib', 'a', 'private.js')]]]);
  assert.ok(moduleEdgeRatchetErrors(desktop, graph).includes(`Main import boundary violation: ${edge}`));
});

test('the actual shared i18n file is public for its three existing consumers, not a hidden bypass', () => {
  const root = path.resolve(__dirname, '../../..');
  const source = fs.readFileSync(path.join(root, 'docs/architecture/module-map.yml'), 'utf8');
  const target = 'desktop/lib/platform/i18n/i18n.js';
  const imports = [
    ['desktop/main.js', target],
    ['desktop/lib/browser/session/campus-browser.js', target],
    ['desktop/lib/connection/engine/engine-output.js', target],
  ];
  assert.deepEqual(moduleImportViolations(source, imports), { errors: [], violations: [] });
  const map = parseModuleMap(source);
  map.modules.find(module => module.id === 'desktop-platform').publicEntrypoints =
    map.modules.find(module => module.id === 'desktop-platform').publicEntrypoints.filter(file => file !== target);
  assert.equal(moduleImportViolations(JSON.stringify(map), imports).violations.length, 3,
    'removing the declaration must reveal all old edges rather than silently exempting them');
  const debt = JSON.parse(fs.readFileSync(path.join(root, 'desktop/scripts/module-edge-debt.json'), 'utf8'));
  assert.equal(debt.exceptions.length, 0);
  assert.equal(debt.exceptions.includes('desktop/lib/browser/session/campus-browser.js -> desktop/lib/routing/rules/routing-rule-store.js [private-entrypoint]'), false);
  assert.ok(debt.exceptions.every(edge => !edge.includes('platform/i18n/i18n.js')));
});

test('static relative template specifiers cannot bypass the import graph', () => {
  assert.deepEqual(relativeRequires([
    'const owner = require(`../b/private.js`);',
    'const module = import(`../b/index.js`);',
    'const dollar = require(`../b/$special.js`);',
    'const computed = import(`../b/${name}.js`);',
  ].join('\n')), ['../b/private.js', '../b/index.js', '../b/$special.js']);
});

test('zero static-edge debt rejects every bypass and cannot grandfather a legacy exception', () => {
  const old = 'desktop/lib/a/private.js -> desktop/lib/b/private.js [private-entrypoint]';
  const next = 'desktop/lib/a/index.js -> desktop/lib/b/private.js [private-entrypoint]';
  const debt = { schemaVersion: 1, baseSha: 'a'.repeat(40), exceptions: [] };
  assert.deepEqual(moduleEdgeDebtErrors([], debt), []);
  assert.deepEqual(moduleEdgeDebtErrors([old], debt), [`new module edge bypass: ${old}`]);
  assert.deepEqual(moduleEdgeDebtErrors([old, next], debt),
    [old, next].map(edge => `new module edge bypass: ${edge}`).sort());
  for (const invalid of [null, { ...debt, exceptions: [old] }, { ...debt, exceptions: [old, old] },
    { ...debt, extra: true }, { ...debt, baseSha: 'short' },
    { ...debt, exceptions: Array.from({ length: 91 }, (_, index) =>
      `desktop/lib/a/${index}.js -> desktop/lib/b/private.js [private-entrypoint]`).sort() }]) {
    assert.deepEqual(moduleEdgeDebtErrors([old], invalid), ['module edge debt manifest is invalid']);
  }
});

test('the production architecture gate includes the reviewed static-edge ratchet', () => {
  const desktopRoot = path.resolve(__dirname, '../..');
  const snapshot = architectureSnapshot(desktopRoot);
  assert.deepEqual(snapshot.moduleEdgeRatchetErrors, []);
  const failure = 'new module edge bypass: desktop/lib/a/x.js -> desktop/lib/b/y.js [private-entrypoint]';
  assert.ok(architectureErrors({ ...snapshot, moduleEdgeRatchetErrors: [failure] }).includes(failure));
  const added = new Map([[path.join(desktopRoot, 'lib/app/card-board-main-runtime.js'), [
    path.join(desktopRoot, 'lib/browser/session/campus-browser.js'),
  ]]]);
  assert.ok(moduleEdgeRatchetErrors(desktopRoot, added).some(error =>
    error.startsWith('new module edge bypass: desktop/lib/app/card-board-main-runtime.js')));
});

test('the existing campus route module is a declared file-level Routing entrypoint', () => {
  const root = path.resolve(__dirname, '../../..');
  const source = fs.readFileSync(path.join(root, 'docs/architecture/module-map.yml'), 'utf8');
  const routing = parseModuleMap(source).modules.find(module => module.id === 'desktop-routing');
  const entry = 'desktop/lib/routing/policy/campus-route.js';
  assert.ok(routing.publicEntrypoints.includes(entry));
  assert.ok(!routing.publicEntrypoints.includes('desktop/lib/routing/rules/routing-rule-store.js'));
  assert.ok(!routing.publicEntrypoints.includes('desktop/lib/routing/policy/host-safety.js'));
  const imports = [
    ['desktop/lib/browser/session/browser-session-manager.js', entry],
    ['desktop/lib/browser/session/campus-browser-manager.js', entry],
    ['desktop/lib/browser/session/campus-browser.js', entry],
    ['desktop/lib/browser/tabs/tab-manager.js', entry],
    ['desktop/lib/browser/workspace/campus-workspace-controller.js', entry],
    ['desktop/lib/integrations/profile-network-rules.js', entry],
    ['desktop/lib/resources/schema/campus-resource-projection.js', entry],
    ['desktop/lib/resources/schema/campus-resource-contract.js', entry],
  ];
  assert.equal(imports.length, 8);
  assert.deepEqual(moduleImportViolations(source, imports), { errors: [], violations: [] });
  const debt = JSON.parse(fs.readFileSync(path.join(root, 'desktop/scripts/module-edge-debt.json'), 'utf8'));
  assert.ok(debt.exceptions.every(value => !value.includes(` -> ${entry} [`)));
});

test('Main certificate dispatch uses the public Browser consent entrypoint', () => {
  const root = path.resolve(__dirname, '../../..');
  const source = fs.readFileSync(path.join(root, 'docs/architecture/module-map.yml'), 'utf8');
  const browser = parseModuleMap(source).modules.find(module => module.id === 'desktop-browser');
  const entry = 'desktop/lib/browser/certificates/certificate-controller.js';
  const retired = 'desktop/lib/browser/certificates/certificate-error-boundary.js';
  assert.ok(browser.publicEntrypoints.includes(entry));
  assert.ok(!browser.publicEntrypoints.includes(
    'desktop/lib/browser/certificates/campus-certificate-trust.js'));
  assert.deepEqual(moduleImportViolations(source, [['desktop/main.js', entry]]),
    { errors: [], violations: [] });
  const main = fs.readFileSync(path.join(root, 'desktop/main.js'), 'utf8');
  const managerEntry = 'desktop/lib/browser/session/campus-browser-manager.js';
  assert.deepEqual(moduleImportViolations(source, [['desktop/main.js', managerEntry]]),
    { errors: [], violations: [] });
  assert.match(main, /require\('\.\/lib\/browser\/session\/campus-browser-manager'\)/u);
  assert.match(main, /CampusBrowserManager\.createRequestSecurityBoundary\(/u);
  const manager = fs.readFileSync(path.join(root, managerEntry), 'utf8');
  assert.match(manager, /require\('\.\.\/certificates\/certificate-controller'\)/u);
  assert.doesNotMatch(main, /certificate-error-boundary/u);
  assert.doesNotMatch(main, /require\('\.\/lib\/browser\/certificates\/campus-certificate-trust'\)/u);
  assert.equal(fs.existsSync(path.join(root, retired)), false);
  const debt = JSON.parse(fs.readFileSync(path.join(root, 'desktop/scripts/module-edge-debt.json'), 'utf8'));
  assert.ok(debt.exceptions.every(value => !value.includes(` -> ${entry} [`) &&
    !value.includes(` -> ${retired} [`)));
});
