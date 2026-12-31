'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { moduleCoverage, moduleImportViolations, parseModuleMap } = require('./module-map-coverage');

const MAX_FACT_BYTES = 64 * 1024 * 1024;
const MAX_MODULES = 4096;
const MAX_REFERENCES = 100000;
const IDENTIFIER = /^[_\p{ID_Start}][_\p{ID_Continue}]*$/u;
const FLAGS = new Set(['test', 'unix', 'windows', 'debug_assertions', 'proc_macro']);
const KEYS = new Set(['feature', 'target_os', 'target_arch', 'target_env', 'target_family',
  'target_vendor', 'target_pointer_width', 'target_endian', 'target_feature', 'target_abi',
  'target_has_atomic', 'panic']);

function record(value, keys) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && Object.keys(value).every(key => keys.includes(key));
}
function relativeFile(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= 512 &&
    !/[\u0000-\u001f\u007f\\:*?<>|]/u.test(value) &&
    value.split('/').every(part => part && part !== '.' && part !== '..');
}
function rustSource(value) {
  return relativeFile(value) && /^(?:independent|android\/native)\/src\/.+\.rs$/u.test(value);
}
function integer(value, maximum = Number.MAX_SAFE_INTEGER) {
  return Number.isSafeInteger(value) && value >= 0 && value <= maximum;
}
function list(value, maximum, check) {
  return Array.isArray(value) && value.length <= maximum && value.every(check);
}
function unique(values) { return new Set(values).size === values.length; }

// A false result means the predicate cannot hold with test=false. Unknown
// platform/feature atoms remain unknown, so any(test, windows) stays in scope.
function condition(value, depth = 0) {
  if (depth > 32 || !value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).length !== 1) throw new Error('invalid Rust condition');
  if (Object.hasOwn(value, 'Atom')) {
    const atom = value.Atom;
    if (typeof atom !== 'string' || atom.length > 256 || /[\u0000-\u001f\u007f]/u.test(atom)) {
      throw new Error('invalid Rust condition atom');
    }
    const separator = atom.indexOf('=');
    if (!FLAGS.has(atom) && (separator < 0 || !KEYS.has(atom.slice(0, separator)))) {
      throw new Error('unknown Rust condition atom');
    }
    return atom === 'test' ? false : null;
  }
  if (Object.hasOwn(value, 'Not')) {
    const inner = condition(value.Not, depth + 1);
    return inner === null ? null : !inner;
  }
  const operator = Object.hasOwn(value, 'All') ? 'All' : Object.hasOwn(value, 'Any') ? 'Any' : null;
  if (!operator || !Array.isArray(value[operator]) || value[operator].length > 128) {
    throw new Error('unknown or oversized Rust condition operator');
  }
  const states = value[operator].map(item => condition(item, depth + 1));
  if (operator === 'All') return states.includes(false) ? false : states.every(state => state === true) ? true : null;
  return states.includes(true) ? true : states.every(state => state === false) ? false : null;
}
function terms(value) {
  return Object.hasOwn(value, 'All') ? value.All.flatMap(terms) : [JSON.stringify(value)];
}
function includesCondition(value, inherited) {
  const actual = new Set(terms(value));
  return terms(inherited).every(term => actual.has(term));
}
function visibility(value, modules) {
  if (!record(value, ['kind', 'scope'])) return false;
  if (value.kind === 'public' || value.kind === 'crate') return value.scope === null;
  return value.kind === 'restricted' && integer(value.scope, modules.length - 1);
}
function ancestor(modules, parent, child) {
  for (let cursor = child; cursor !== null; cursor = modules[cursor].parent) {
    if (cursor === parent) return true;
  }
  return false;
}
function accessible(hop, modules) {
  if (hop.visibility.kind === 'public') return true;
  if (hop.visibility.kind === 'crate') return modules[hop.module].crateRoot === modules[hop.accessFrom].crateRoot;
  return ancestor(modules, hop.visibility.scope, hop.accessFrom);
}

function validateFacts(facts, files) {
  const errors = [];
  const fail = message => { if (errors.length < 128) errors.push(message); };
  if (!list(files, 10000, relativeFile) || !unique(files)) return ['invalid tracked file inventory'];
  const tracked = new Set(files);
  const expected = files.filter(rustSource).sort();
  if (!record(facts, ['schemaVersion', 'inventory', 'modules', 'references', 'diagnostics', 'statistics']) ||
      facts.schemaVersion !== 2 || !list(facts.inventory, MAX_MODULES, rustSource) ||
      !facts.inventory.length || !unique(facts.inventory) ||
      JSON.stringify([...facts.inventory].sort()) !== JSON.stringify(expected) ||
      !Array.isArray(facts.modules) || !facts.modules.length || facts.modules.length > MAX_MODULES ||
      !Array.isArray(facts.references) || facts.references.length > MAX_REFERENCES ||
      !list(facts.diagnostics, 2048, item => record(item, ['file', 'message']) && relativeFile(item.file) &&
        typeof item.message === 'string' && item.message.length > 0 && item.message.length <= 4096)) {
    return ['Rust facts schema or exact source inventory is invalid'];
  }
  const { modules, statistics } = facts;
  const sourceFiles = new Set(facts.inventory);
  const moduleFiles = new Set();
  const namespaceKeys = new Set();
  for (let index = 0; index < modules.length; index += 1) {
    const item = modules[index];
    if (!record(item, ['id', 'crateRoot', 'file', 'namespace', 'parent', 'visibility', 'condition']) ||
        item.id !== index || !sourceFiles.has(item.file) || !sourceFiles.has(item.crateRoot) ||
        !list(item.namespace, 128, name => typeof name === 'string' && IDENTIFIER.test(name)) ||
        !(item.parent === null || integer(item.parent, index - 1)) || !visibility(item.visibility, modules)) {
      fail(`invalid Rust module: ${index}`); continue;
    }
    try { condition(item.condition); } catch (error) { fail(error.message); }
    const parent = item.parent === null ? null : modules[item.parent];
    if (parent && (!Array.isArray(parent.namespace) || item.crateRoot !== parent.crateRoot ||
        item.namespace.length !== parent.namespace.length + 1 ||
        !parent.namespace.every((name, offset) => name === item.namespace[offset]))) {
      fail(`invalid Rust module parent: ${index}`);
    }
    if (!parent && (item.file !== item.crateRoot || item.namespace.length !== 0 || item.visibility.kind !== 'public')) {
      fail(`invalid Rust crate root: ${index}`);
    }
    const key = JSON.stringify([item.crateRoot, item.namespace]);
    if (namespaceKeys.has(key)) fail(`duplicate Rust module namespace: ${index}`);
    namespaceKeys.add(key); moduleFiles.add(item.file);
  }
  if (errors.length) return [...new Set(errors)].sort();
  for (const file of sourceFiles) if (!moduleFiles.has(file)) fail(`unregistered Rust source: ${file}`);
  for (const item of modules) {
    if (item.parent !== null && !includesCondition(item.condition, modules[item.parent].condition)) {
      fail(`Rust module drops parent condition: ${item.id}`);
    }
    if (item.visibility.kind === 'restricted' && !ancestor(modules, item.visibility.scope, item.id)) {
      fail(`invalid restricted Rust module scope: ${item.id}`);
    }
  }
  for (let index = 0; index < facts.references.length; index += 1) {
    const item = facts.references[index];
    if (!record(item, ['from', 'sourceModule', 'kind', 'path', 'namespace', 'condition', 'testOnly',
      'definitionFile', 'externalPath', 'hops']) || !sourceFiles.has(item.from) ||
        !integer(item.sourceModule, modules.length - 1) || modules[item.sourceModule].file !== item.from ||
        !['path', 'import', 'reexport', 'derive', 'attribute', 'serde-callback', 'resource', 'documentation'].includes(item.kind) ||
        typeof item.path !== 'string' || !item.path || item.path.length > 4096 || /[\u0000-\u001f\u007f]/u.test(item.path) ||
        !['type', 'value', 'macro'].includes(item.namespace) || typeof item.testOnly !== 'boolean' ||
        !Array.isArray(item.hops) || item.hops.length > 256) {
      fail(`invalid Rust reference: ${index}`); continue;
    }
    try {
      if ((condition(item.condition) === false) !== item.testOnly ||
          !includesCondition(item.condition, modules[item.sourceModule].condition)) {
        fail(`Rust test predicate mismatch: ${index}`);
      }
    } catch (error) { fail(error.message); continue; }
    const resource = item.kind === 'resource' || item.kind === 'documentation';
    const local = item.definitionFile !== null;
    const external = item.externalPath !== null;
    if (local === external || (local && (!relativeFile(item.definitionFile) || !tracked.has(item.definitionFile) ||
        (!resource && !sourceFiles.has(item.definitionFile)))) ||
        (external && (!list(item.externalPath, 128, name => typeof name === 'string' && IDENTIFIER.test(name)) ||
          !item.externalPath.length || resource))) fail(`Rust endpoint is invalid: ${index}`);
    if (resource && (item.hops.length || item.namespace !== 'value')) fail(`invalid Rust include reference: ${index}`);
    if (!resource && !item.hops.length) fail(`Rust local resolution trace is empty: ${index}`);
    if (item.kind === 'documentation' && !/^independent\/tests\/contracts\/.+\.md$/u.test(item.definitionFile || '')) {
      fail(`Rust documentation input is outside its fixed scope: ${index}`);
    }
    for (const hop of item.hops) {
      if (!record(hop, ['module', 'file', 'kind', 'visibility', 'condition', 'accessFrom']) ||
          !integer(hop.module, modules.length - 1) || !integer(hop.accessFrom, modules.length - 1) ||
          hop.file !== modules[hop.module].file || !['root', 'namespace', 'import', 'reexport', 'definition'].includes(hop.kind) ||
          !visibility(hop.visibility, modules)) { fail(`invalid Rust resolution hop: ${index}`); continue; }
      try {
        condition(hop.condition);
        if (!includesCondition(item.condition, hop.condition)) fail(`Rust reference drops hop condition: ${index}`);
      } catch (error) { fail(error.message); }
      if (!accessible(hop, modules)) fail(`inaccessible Rust resolution hop: ${index}`);
    }
    if (!resource && local && item.hops.at(-1)?.file !== item.definitionFile) fail(`Rust endpoint trace mismatch: ${index}`);
  }
  if (!record(statistics, ['visitedPaths', 'externalPaths', 'macros']) ||
      !integer(statistics.visitedPaths, 10000000) || !integer(statistics.externalPaths, 10000000) ||
      !statistics.macros || typeof statistics.macros !== 'object' || Array.isArray(statistics.macros) ||
      Object.keys(statistics.macros).length > 256 || Object.entries(statistics.macros).some(([name, count]) =>
        !name.split('::').every(part => IDENTIFIER.test(part)) || !integer(count, 10000000))) {
    fail('invalid Rust statistics');
  }
  for (const item of facts.diagnostics) fail(`${item.file}: ${item.message}`);
  return [...new Set(errors)].sort();
}

function analyzeRustFacts(facts, source, files) {
  // YAML remains the only owner/dependency/public-entrypoint authority. Validate
  // it even when a producer supplies no edges or only test/document references.
  const coverage = moduleCoverage(source, files);
  const errors = [...coverage.errors, ...validateFacts(facts, files)];
  if (errors.length) return { errors: [...new Set(errors)].sort(), violations: [], imports: [], ownerPairs: [] };
  const document = parseModuleMap(source);
  const ownerFor = file => document.modules.find(module => module.paths.some(pattern =>
    pattern.endsWith('/**') ? file.startsWith(pattern.slice(0, -2)) : pattern === file))?.id;
  const edges = new Map();
  for (const reference of facts.references) {
    if (reference.testOnly || reference.kind === 'documentation') continue;
    const sourceOwner = ownerFor(reference.from);
    // Root scaffolding alone does not create a dependency on the root's owner.
    // Once an owner is actually traversed, its first namespace/façade is the
    // entrypoint; all later local reexports remain visible, even for std/serde.
    const actual = reference.hops.filter(hop => hop.kind !== 'root').map(hop => hop.file);
    if (reference.definitionFile) actual.push(reference.definitionFile);
    const owners = new Set(actual.map(ownerFor));
    for (const owner of owners) {
      if (!owner) { errors.push(`unowned Rust local resolution target: ${reference.from}`); continue; }
      if (owner === sourceOwner) continue;
      const entry = reference.hops.find(hop => ownerFor(hop.file) === owner)?.file || reference.definitionFile;
      edges.set(JSON.stringify([reference.from, entry]), [reference.from, entry]);
    }
  }
  const imports = [...edges.values()].sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b), 'en'));
  const policy = moduleImportViolations(source, imports);
  const ownerPairs = imports.map(([from, to]) => ({ from, to, fromOwner: ownerFor(from), toOwner: ownerFor(to) }));
  return { errors: [...new Set([...errors, ...policy.errors])].sort(), violations: policy.violations, imports, ownerPairs };
}

function trackedFiles(root) {
  const result = spawnSync('git', ['-C', root, 'ls-files', '--stage', '-z'], { encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 });
  if (result.error || result.status !== 0) throw new Error('cannot read tracked source inventory');
  const files = [];
  for (const entry of result.stdout.split('\0').filter(Boolean)) {
    const match = /^(\d{6}) [0-9a-f]{40,64} 0\t(.+)$/u.exec(entry);
    if (!match || !relativeFile(match[2])) throw new Error('unmerged or noncanonical tracked source');
    files.push(match[2]);
  }
  return files;
}
function regularInput(root, file) {
  const absolute = path.join(root, file);
  return fs.lstatSync(absolute).isFile() && fs.realpathSync(absolute) === absolute;
}
function runRustBoundaryCheck(root = path.resolve(__dirname, '../..')) {
  root = fs.realpathSync(root);
  const files = trackedFiles(root);
  for (const file of [...files.filter(rustSource), 'independent/Cargo.toml', 'independent/Cargo.lock',
    'android/native/Cargo.toml', 'android/native/Cargo.lock', 'docs/architecture/module-map.yml']) {
    if (!files.includes(file) || !regularInput(root, file)) throw new Error(`nonregular Rust analysis input: ${file}`);
  }
  const producer = spawnSync(process.env.CARGO || 'cargo', ['run', '--manifest-path', path.join(root, 'independent/Cargo.toml'),
    '--offline', '--locked', '--no-default-features', '--example', 'module-facts', '--', '--root', root],
  { cwd: root, encoding: 'utf8', maxBuffer: MAX_FACT_BYTES, timeout: 300000, stdio: ['ignore', 'pipe', 'pipe'] });
  if (producer.error) throw new Error(`Rust fact producer could not finish: ${producer.error.code || producer.error.message}`);
  let facts;
  try { facts = JSON.parse(producer.stdout); } catch { throw new Error('Rust fact producer returned invalid JSON'); }
  const result = analyzeRustFacts(facts, fs.readFileSync(path.join(root, 'docs/architecture/module-map.yml'), 'utf8'), files);
  if (producer.status !== 0) result.errors.push(`Rust fact producer failed (${producer.status})`);
  if (!result.errors.length) for (const reference of facts.references) {
    if (reference.definitionFile && !regularInput(root, reference.definitionFile)) {
      result.errors.push(`nonregular Rust resolution target: ${reference.definitionFile}`);
    }
  }
  return { ...result, sourceCount: facts.inventory?.length, moduleCount: facts.modules?.length,
    referenceCount: facts.references?.length, statistics: facts.statistics };
}

if (require.main === module) {
  try {
    if (process.argv.length !== 2) throw new Error('Rust boundary check takes no command-line overrides');
    const result = runRustBoundaryCheck();
    for (const error of [...result.errors, ...result.violations]) process.stderr.write(`${error}\n`);
    if (result.errors.length || result.violations.length) process.exitCode = 1;
    else process.stdout.write(`Rust source boundaries: ${result.sourceCount} files, ${result.moduleCount} modules, ` +
      `${result.referenceCount} references, ${result.imports.length} owner edges; PASS\n`);
  } catch (error) { process.stderr.write(`${error.message}\n`); process.exitCode = 1; }
}

module.exports = { analyzeRustFacts, condition, runRustBoundaryCheck, rustSource, validateFacts };
