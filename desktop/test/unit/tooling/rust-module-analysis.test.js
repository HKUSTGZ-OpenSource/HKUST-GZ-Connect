'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { analyzeRustFacts, condition, rustSource, validateFacts } = require('../../../scripts/rust-module-analysis');

const ROOT = 'independent/src/lib.rs';
const ENGINE = 'independent/src/engine/mod.rs';
const LAB = 'independent/src/watch.rs';
const CONFIG = 'independent/src/config.rs';
const ANDROID = 'android/native/src/main.rs';
const ASSET = 'desktop/assets/profiles/hkustgz/school-profile.json';
const always = () => ({ All: [] });
const visible = () => ({ kind: 'public', scope: null });

function fixture() {
  const files = [ROOT, ENGINE, LAB, CONFIG, ANDROID, ASSET];
  const modules = [ROOT, ENGINE, LAB, CONFIG, ANDROID].map((file, id) => ({
    id, file, crateRoot: id === 4 ? ANDROID : ROOT,
    namespace: id === 0 || id === 4 ? [] : [id === 1 ? 'engine' : id === 2 ? 'watch' : 'config'],
    parent: id === 0 || id === 4 ? null : 0, visibility: visible(), condition: always(),
  }));
  const hop = (id, kind) => ({ module: id, file: modules[id].file, kind,
    visibility: visible(), condition: always(), accessFrom: 1 });
  const reference = { from: ENGINE, sourceModule: 1, kind: 'path', path: 'crate::watch::Arc',
    namespace: 'type', condition: always(), testOnly: false, definitionFile: null,
    externalPath: ['std', 'sync', 'Arc'], hops: [hop(0, 'root'), hop(2, 'namespace'), hop(2, 'reexport')] };
  const facts = { schemaVersion: 2, inventory: files.filter(rustSource), modules, references: [reference],
    diagnostics: [], statistics: { visitedPaths: 1, externalPaths: 1, macros: {} } };
  const owner = (id, paths, publicEntrypoints, allowedDependencies) => ({ id, paths, publicEntrypoints,
    allowedDependencies, risk: 'high', requiredChecks: ['engine'] });
  const map = { schemaVersion: 2, status: 'proposed', owner: 'maintainers', lastVerified: '2026-12-28',
    enforcement: 'path-coverage-and-entrypoint-ownership', dependencyEnforcement: 'javascript-and-rust-source-edges', modules: [
      owner('protocol', [ROOT, CONFIG], [ROOT], []),
      owner('engine', ['independent/src/engine/**'], [ENGINE], ['protocol']),
      owner('lab', [LAB], [], ['protocol', 'engine']),
      owner('android', ['android/native/src/**'], [ANDROID], ['protocol', 'engine']),
      owner('assets', ['desktop/assets/**'], [ASSET], []),
    ] };
  return { files, facts, map, reference, hop, check: () => analyzeRustFacts(facts, JSON.stringify(map), files) };
}
function valid(f) { assert.deepEqual(validateFacts(f.facts, f.files), []); }
function rejected(f) { assert.ok(f.check().errors.length > 0); }

test('Rust source enforcement cannot be disabled through policy metadata or empty facts', () => {
  const f = fixture();
  for (const status of ['proposed', 'accepted']) {
    f.map.status = status;
    f.map.dependencyEnforcement = 'javascript-and-rust-source-edges';
    f.facts.references = [f.reference];
    assert.deepEqual(f.check().errors, []);
    assert.equal(f.check().violations.length, 1);
    for (const value of ['inventory-only', 'disabled', 'skip', 'javascript-only', 'rust-only', 'all-languages', '', null, false, {}, []]) {
      f.map.dependencyEnforcement = value;
      f.facts.references = [];
      rejected(f);
    }
    delete f.map.dependencyEnforcement;
    rejected(f);
  }
});

for (const namespace of ['type', 'value', 'macro']) test(`external ${namespace} reexport preserves its forbidden local owner`, () => {
  const f = fixture(); f.reference.namespace = namespace;
  valid(f);
  assert.deepEqual(f.check().violations, [`${ENGINE} -> ${LAB} [undeclared-dependency+private-entrypoint]`]);
});

for (const kind of ['derive', 'attribute', 'serde-callback']) test(`${kind} effects use the same owner policy`, () => {
  const f = fixture(); f.reference.kind = kind; f.reference.namespace = kind === 'serde-callback' ? 'value' : 'macro';
  valid(f); assert.equal(f.check().violations.length, 1);
});

test('a local definition endpoint cannot hide the intermediate forbidden owner', () => {
  const f = fixture(); f.reference.externalPath = null; f.reference.definitionFile = CONFIG;
  f.reference.hops.push(f.hop(3, 'definition'));
  valid(f); assert.ok(f.check().violations.some(value => value.startsWith(`${ENGINE} -> ${LAB}`)));
});

test('incidental root scaffolding does not add a separate owner dependency', () => {
  const f = fixture(); valid(f);
  assert.deepEqual(f.check().imports, [[ENGINE, LAB]]);
});

test('an allowed owner enters through its public root façade', () => {
  const f = fixture(); f.reference.externalPath = null; f.reference.definitionFile = CONFIG;
  f.reference.hops = [f.hop(0, 'root'), f.hop(3, 'namespace'), f.hop(3, 'definition')];
  valid(f); assert.deepEqual(f.check().errors, []); assert.deepEqual(f.check().violations, []);
  assert.deepEqual(f.check().imports, [[ENGINE, ROOT]]);
});

test('a narrow engine façade remains valid while direct private leaf access fails', () => {
  const f = fixture(); const leaf = 'independent/src/engine/private.rs';
  f.files.push(leaf); f.facts.inventory.push(leaf);
  f.facts.modules.push({ id: 5, file: leaf, crateRoot: ROOT, namespace: ['engine', 'private'],
    parent: 1, visibility: visible(), condition: always() });
  Object.assign(f.reference, { from: LAB, sourceModule: 2, externalPath: null, definitionFile: leaf,
    hops: [f.hop(0, 'root'), f.hop(1, 'namespace'), f.hop(5, 'definition')] });
  valid(f); assert.deepEqual(f.check().violations, []);
  f.reference.hops.splice(1, 1);
  assert.deepEqual(f.check().violations, [`${LAB} -> ${leaf} [private-entrypoint]`]);
});

test('same-owner references do not invent cross-owner policy requirements', () => {
  const f = fixture(); f.reference.from = LAB; f.reference.sourceModule = 2;
  valid(f); assert.deepEqual(f.check().imports, []); assert.deepEqual(f.check().violations, []);
});

test('the allowed reverse lab to engine direction does not permit engine to lab', () => {
  const f = fixture();
  Object.assign(f.reference, { from: LAB, sourceModule: 2, externalPath: null, definitionFile: ENGINE,
    hops: [f.hop(0, 'root'), f.hop(1, 'namespace'), f.hop(1, 'definition')] });
  valid(f); assert.deepEqual(f.check().violations, []);
  assert.equal(fixture().check().violations.length, 1);
});

test('resource includes require an allowed owner and its public entrypoint', () => {
  const f = fixture(); Object.assign(f.reference, { from: ANDROID, sourceModule: 4, kind: 'resource',
    namespace: 'value', path: '../../../../desktop/assets/profiles/hkustgz/school-profile.json',
    definitionFile: ASSET, externalPath: null, hops: [] });
  valid(f); assert.deepEqual(f.check().violations, [`${ANDROID} -> ${ASSET} [undeclared-dependency]`]);
  f.map.modules.find(owner => owner.id === 'android').allowedDependencies.push('assets');
  assert.deepEqual(f.check().violations, []);
});

test('only the fixed tracked contract documentation scope is excluded', () => {
  const f = fixture(); const doc = 'independent/tests/contracts/lifecycle.md'; f.files.push(doc);
  Object.assign(f.reference, { kind: 'documentation', path: '../tests/contracts/lifecycle.md',
    namespace: 'value', definitionFile: doc, externalPath: null, hops: [] });
  valid(f); assert.deepEqual(f.check().imports, []);
  f.reference.definitionFile = ASSET; rejected(f);
});

test('proved test-only references are excluded after schema validation', () => {
  const f = fixture(); f.reference.condition = { Atom: 'test' }; f.reference.testOnly = true;
  valid(f); assert.deepEqual(f.check().imports, []);
  f.reference.hops[0].file = LAB; rejected(f);
});

test('cfg_attr(test) effects do not hide an ordinary production type reference', () => {
  const f = fixture(); const effect = structuredClone(f.reference);
  Object.assign(effect, { kind: 'derive', namespace: 'macro', condition: { Atom: 'test' }, testOnly: true });
  f.facts.references.push(effect); valid(f); assert.equal(f.check().violations.length, 1);
});

test('any(test, windows) remains possible in production', () => {
  const f = fixture(); f.reference.condition = { Any: [{ Atom: 'test' }, { Atom: 'windows' }] };
  valid(f); assert.equal(f.check().violations.length, 1);
  f.reference.testOnly = true; rejected(f);
});

test('conditional nested cfg implications retain production possibilities', () => {
  assert.equal(condition({ Any: [{ Not: { Atom: 'test' } }, { Atom: 'windows' }] }), true);
  assert.equal(condition({ All: [{ Not: { Atom: 'test' } }, { Atom: 'windows' }] }), null);
  assert.equal(condition({ All: [{ Atom: 'test' }, { Atom: 'windows' }] }), false);
  assert.equal(condition({ Not: { All: [] } }), false);
});

test('a forged testOnly boolean fails closed', () => {
  const f = fixture(); f.reference.testOnly = true; rejected(f);
});

test('unknown cfg keys, operators, compound objects and oversized depth fail', () => {
  for (const value of [{ Atom: 'custom_flag' }, { Atom: 'custom=value' }, { Skip: [] },
    { All: [], Atom: 'test' }, { Not: [] }]) {
    const f = fixture(); f.reference.condition = value; rejected(f);
  }
  let deep = always(); for (let n = 0; n < 34; n += 1) deep = { Not: deep };
  assert.throws(() => condition(deep), /condition/u);
});

test('source inventory must equal the independently tracked fixed Rust scope', () => {
  for (const edit of [f => f.facts.inventory.pop(), f => f.files.push('independent/src/new.rs'),
    f => f.facts.inventory.push(ROOT), f => f.facts.inventory.push('../outside.rs')]) {
    const f = fixture(); edit(f); rejected(f);
  }
});

test('every inventoried file must belong to a registered Cargo/module root', () => {
  const f = fixture(); f.files.push('independent/src/orphan.rs'); f.facts.inventory.push('independent/src/orphan.rs'); rejected(f);
});

test('external and local endpoints are explicit and mutually exclusive', () => {
  for (const edit of [f => { f.reference.definitionFile = LAB; }, f => { f.reference.externalPath = null; },
    f => { f.reference.externalPath = []; }, f => { f.reference.externalPath = ['std', '../hidden']; }]) {
    const f = fixture(); edit(f); rejected(f);
  }
});

test('external endpoints with a lost local trace are rejected', () => {
  const f = fixture(); f.reference.hops = []; rejected(f);
});

test('restricted and crate visibility are checked against the recorded access origin', () => {
  const f = fixture(); f.reference.hops[1].visibility = { kind: 'restricted', scope: 2 }; rejected(f);
  const g = fixture(); g.reference.hops[1].visibility = { kind: 'crate', scope: null };
  g.reference.hops[1].accessFrom = 4; rejected(g);
});

test('malformed parent cycles and duplicate module namespaces cannot hang analysis', () => {
  const f = fixture(); f.facts.modules[1].parent = 1; rejected(f);
  const g = fixture(); g.facts.modules[2].namespace = ['engine']; rejected(g);
});

test('unknown schema fields and wrong schema versions are rejected', () => {
  for (const edit of [f => { f.facts.schemaVersion = 1; }, f => { f.facts.skip = true; },
    f => { f.facts.modules[1].skip = true; }, f => { f.reference.skip = true; },
    f => { f.reference.hops[0].skip = true; }]) {
    const f = fixture(); edit(f); rejected(f);
  }
});

test('a hop must refer to its exact module file and a real access scope', () => {
  const f = fixture(); f.reference.hops[1].file = ROOT; rejected(f);
  const g = fixture(); g.reference.hops[1].accessFrom = 999; rejected(g);
});

test('a reference must retain source and hop conditions', () => {
  const f = fixture(); f.reference.hops[1].condition = { Atom: 'windows' }; rejected(f);
  const g = fixture(); g.facts.modules[1].condition = { Atom: 'windows' }; rejected(g);
});

test('producer diagnostics remain fatal even with otherwise valid facts', () => {
  const f = fixture(); f.facts.diagnostics.push({ file: ENGINE, message: 'unresolved macro grammar' }); rejected(f);
});

test('invalid YAML is rejected for empty, test-only and documentary edge inventories', () => {
  const f = fixture(); f.facts.references = []; f.map.dependencyEnforcement = 'disabled'; rejected(f);
  assert.ok(analyzeRustFacts(f.facts, 'not: [valid', f.files).errors.length);
});

test('endpoint and counter tampering do not turn malformed facts into success', () => {
  const f = fixture(); f.reference.definitionFile = CONFIG; f.reference.externalPath = null; rejected(f);
  const g = fixture(); g.facts.statistics.visitedPaths = -1; rejected(g);
});

test('a previously unowned local hop remains an error even for an external terminal', () => {
  const f = fixture(); f.map.modules = f.map.modules.filter(owner => owner.id !== 'lab'); rejected(f);
});

test('fixed Rust scope includes both crates and excludes test/tooling inventories', () => {
  assert.equal(rustSource('independent/src/engine/new.rs'), true);
  assert.equal(rustSource('android/native/src/new.rs'), true);
  for (const file of ['independent/tooling/module-facts/main.rs', 'independent/tests/test.rs',
    'android/tests/Test.java', 'independent/src/../../outside.rs']) assert.equal(rustSource(file), false, file);
});
