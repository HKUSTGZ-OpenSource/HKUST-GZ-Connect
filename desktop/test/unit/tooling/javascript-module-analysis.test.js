'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { analyzeJavaScriptModules } = require('../../../scripts/javascript-module-analysis');
const {
  architectureErrors, buildDependencyGraph, collectJavaScriptFiles,
  moduleLoadingErrors, relativeRequires, unresolvedRelativeRequireErrors,
} = require('../../../scripts/check-architecture');
const { moduleImportViolations } = require('../../../scripts/module-map-coverage');

test('AST records actual CJS, ESM, re-export and literal dynamic imports in source order', () => {
  const source = [
    "// require('../ignored/comment')",
    "const text = \"require('../ignored/string')\";",
    'const pattern = /require\\(\x27ignored\x27\\)/;',
    'const template = `require("../ignored/template")`;',
    "const a = require('./a');",
    'const b = require(`./b`);',
    "import c from './c.mjs';",
    "export { d as renamed } from './d.mjs';",
    "export * from './e.mjs';",
    "import('./f.cjs');",
    'import(`./g.mjs`);',
    'require("./escaped\\x2ejs");',
    "require('node:fs');",
  ].join('\n');
  assert.deepEqual(analyzeJavaScriptModules(source), {
    imports: ['./a', './b', './c.mjs', './d.mjs', './e.mjs', './f.cjs', './g.mjs', './escaped.js', 'node:fs'],
    errors: [],
  });
  assert.deepEqual(relativeRequires(source), ['./a', './b', './c.mjs', './d.mjs', './e.mjs', './f.cjs', './g.mjs', './escaped.js']);
});

test('computed module targets and unsupported call shapes fail rather than disappearing', () => {
  for (const source of [
    'require(target);', 'import(target);', 'require(`./${name}`);',
    'import(`./${name}.mjs`);', "require('./' + name);", "import('./x', options);",
    "require('./x', extra);", "require(...['./x']);", "require?.('./x');",
    "const target = './x'; require(target);", "require('./x'); require(target);",
  ]) {
    assert.ok(analyzeJavaScriptModules(source).errors.length, source);
  }
});

test('require aliases, escapes, rebinding and shadowing are explicit unsupported loader forms', () => {
  for (const source of [
    "const load = require; load('./x');", 'pass(require);',
    "require.call(null, './x');", "require['apply'](null, ['./x']);",
    "require.resolve('./x');", 'require = replacement;',
    "function use(require) { return require('./x'); }", "const { require } = injected;",
    "{ var require; } require('./x');", "import require from './loader.mjs';",
    "class require {}", "function require() {}", "const load = () => require;",
  ]) {
    assert.ok(analyzeJavaScriptModules(source).errors.length, source);
  }
});

test('CommonJS exports and ordinary locally bound module values remain distinct', () => {
  for (const source of [
    "if (typeof module !== 'undefined') module.exports = { value: require('./x') };",
    "function show(module) { return module.state; } require('./x');",
    'for (const module of modules) { module.render(); }',
    'try { action(); } catch (module) { module.report(); }',
    'class View { method({ module }) { return module.items; } }',
    'const model = function module() { return module; };',
    'const model = class module { method() { return module; } };',
    'function outer() { if (ready) { var module; } return module; }',
    'const model = { require: true, module: true };',
  ]) assert.deepEqual(analyzeJavaScriptModules(source).errors, [], source);
  for (const source of [
    "module.require('./x');", "const load = module['require'];",
    "const owner = module; owner.require('./x');", 'module[key];',
    "function show(module) { return module; } module['require']('./x');",
    "{ let module; } module.require('./x');",
  ]) assert.ok(analyzeJavaScriptModules(source).errors.length, source);
});

test('alternate Node loader capabilities and generated code cannot escape AST policy', () => {
  for (const source of [
    "const { createRequire } = require('node:module');", "import { createRequire } from 'module';",
    "export * from 'node:module';", "import('node:vm');", "require('worker_threads');",
    "require('node:cluster');", "globalThis.require('./x');", "globalThis[key]('./x');",
    "process.mainModule.require('./x');", "process.getBuiltinModule('module');",
    'const load = eval;', "new Function('return 1');", "(0, eval)('1');",
    "globalThis['Function']('return 1');", 'import.meta.resolve(target);',
  ]) assert.ok(analyzeJavaScriptModules(source).errors.length, source);
});

test('global loader access stays rejected through local aliases, returns and parameter flow', () => {
  for (const source of [
    "const root = globalThis; root[key]('./x');",
    "const root = window; root[key]('./x');",
    "let root; root = globalThis; root[key]('./x');",
    "const root = flag ? globalThis : window; root[key]('./x');",
    "function pick(value) { return value; } pick(globalThis)[key]('./x');",
    "((root) => root[key]('./x'))(globalThis);",
    "const box = { root: globalThis }; box.root[key]('./x');",
    "const box = [globalThis]; box[0][key]('./x');",
    "const { root } = { root: globalThis }; root[key]('./x');",
    "external(globalThis);", 'holder.root = globalThis;',
  ]) assert.ok(analyzeJavaScriptModules(source).errors.length, source);
  assert.deepEqual(analyzeJavaScriptModules(
    '(function (root, factory) { root.component = factory(); })(globalThis, () => ({ value: 1 }));',
  ).errors, []);
  assert.deepEqual(analyzeJavaScriptModules(
    'mountFeature({ target: window, api: { read: () => window.api.read() } });',
  ).errors, []);
});

test('unsupported root storage, reflective constructors and implicit scope changes fail closed', () => {
  for (const source of [
    'const box = { root: globalThis };', 'const box = [globalThis];',
    'const box = { ...globalThis };', 'const box = { get root() { return globalThis; } };',
    'let root; ({ root } = { root: globalThis }); root[key]("./x");',
    'let root; ({ root } = globalThis); root[key]("./x");',
    'const box = { root: globalThis }; box[key][key]("./x");',
    'const box = [globalThis]; box[index][key]("./x");',
    'root = globalThis;', 'export const root = globalThis;', 'export default globalThis;',
    'const root = globalThis; export { root };', 'external(() => globalThis);',
    'Object.constructor("return 1")();', 'const build = (() => {}).constructor;',
    'with (object) { require("./x"); }',
  ]) assert.ok(analyzeJavaScriptModules(source).errors.length, source);
});

test('default parameters and class static var scopes cannot hide global loader capabilities', () => {
  for (const source of [
    'function f(x = module[key]("./x")) { var module; } f();',
    'function f(x = process[key]("module")) { var process; } f();',
    'class T { static { var module; } } module[key]("./x");',
    'function f(root) { var root; root[key]("./x"); } f(globalThis);',
  ]) assert.ok(analyzeJavaScriptModules(source).errors.length, source);
  assert.deepEqual(analyzeJavaScriptModules(
    'function f(module) { if (ready) { var module; } return module.state; }',
  ).errors, []);
});

test('all supported external modules are explicit and nonlocal aliases or URLs are rejected', () => {
  for (const specifier of ['node:fs', 'fs/promises', 'node:child_process', 'electron', 'original-fs']) {
    assert.deepEqual(analyzeJavaScriptModules(`require(${JSON.stringify(specifier)});`).errors, [], specifier);
  }
  for (const specifier of ['#internal', '@app/private', 'private-package', '/absolute.js',
    'file:///tmp/private.mjs', 'https://example.invalid/code.js', 'data:text/javascript,export default 1',
    '.not-relative', '.\\private.js', './nul\0.js']) {
    assert.ok(analyzeJavaScriptModules(`import(${JSON.stringify(specifier)});`).errors.length, specifier);
  }
});

test('asynchronous aliases and unsupported object lifetimes cannot erase loader roots', () => {
  for (const source of [
    'async function pick() { return globalThis; } const root = await pick(); root[key]("./x");',
    'async function pick() { return globalThis; } pick().then(root => root[key]("./x"));',
    'function* roots() { yield globalThis; }',
    'class Root { field = globalThis; }',
    'class Root { get root() { return globalThis; } }',
    'function Root() { return globalThis; } const root = new Root(); root[key]("./x");',
    'function Root(root) { return root; } new Root(globalThis)[key]("./x");',
    'consume`${globalThis}`;',
    'var module; module[key]("./x");',
  ]) assert.ok(analyzeJavaScriptModules(source).errors.length, source);
});

test('invalid or oversized source fails closed and cached results cannot be mutated', () => {
  for (const source of ['require(', 'const = 1;', 'x'.repeat(4 * 1024 * 1024 + 1)]) {
    assert.ok(analyzeJavaScriptModules(source).errors.length);
  }
  const result = analyzeJavaScriptModules("require('./x');");
  assert.throws(() => result.imports.push('./hidden'), TypeError);
  assert.throws(() => result.errors.push('changed'), TypeError);
  assert.deepEqual(analyzeJavaScriptModules("require('./x');").imports, ['./x']);
});

test('production loading errors are wired to the architecture gate without banning test fixtures', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'module-loading-'));
  try {
    fs.mkdirSync(path.join(root, 'lib'));
    fs.mkdirSync(path.join(root, 'test'));
    const source = path.join(root, 'lib', 'source.js');
    const fixture = path.join(root, 'test', 'fixture.js');
    fs.writeFileSync(source, 'const load = require; load(target);');
    fs.writeFileSync(fixture, 'require(target);');
    const errors = moduleLoadingErrors([source, fixture], root);
    assert.equal(errors.length, 1);
    assert.match(errors[0], /lib\/source\.js.*require/u);
    assert.deepEqual(architectureErrors({ cycles: [], moduleLoadingErrors: errors }), errors);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('cjs sources are inventoried and AST edges still reach the sole YAML boundary policy', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'module-cjs-'));
  try {
    fs.mkdirSync(path.join(root, 'lib', 'a'), { recursive: true });
    fs.mkdirSync(path.join(root, 'lib', 'b'), { recursive: true });
    const source = path.join(root, 'lib', 'a', 'entry.cjs');
    const privateFile = path.join(root, 'lib', 'b', 'private.mjs');
    fs.writeFileSync(source, "import('../b/private.mjs');");
    fs.writeFileSync(privateFile, 'export const value = 1;');
    const files = collectJavaScriptFiles(root);
    assert.deepEqual(files, [source, privateFile]);
    const graph = buildDependencyGraph(files);
    assert.deepEqual(graph.get(source), [privateFile]);
    const module = id => ({ id, paths: [`desktop/lib/${id}/**`],
      publicEntrypoints: [`desktop/lib/${id}/index.js`], allowedDependencies: id === 'a' ? ['b'] : [],
      risk: 'high', requiredChecks: ['desktop'] });
    const map = { schemaVersion: 2, status: 'proposed', owner: 'maintainers', lastVerified: '2026-12-28',
      enforcement: 'path-coverage-and-entrypoint-ownership', dependencyEnforcement: 'javascript-and-rust-source-edges',
      modules: [module('a'), module('b')] };
    const edge = file => `desktop/${path.relative(root, file).replaceAll(path.sep, '/')}`;
    const imports = [...graph].flatMap(([from, targets]) => targets.map(to => [edge(from), edge(to)]));
    assert.deepEqual(moduleImportViolations(JSON.stringify(map), imports), { errors: [], violations:
      ['desktop/lib/a/entry.cjs -> desktop/lib/b/private.mjs [private-entrypoint]'] });
    fs.writeFileSync(source, "import('../b/missing.mjs');");
    assert.equal(unresolvedRelativeRequireErrors(files, root).length, 1);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
