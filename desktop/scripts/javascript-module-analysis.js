'use strict';

const { parse } = require('acorn');
const { isBuiltin } = require('node:module');

const MAX_BYTES = 4 * 1024 * 1024;
const MAX_CACHE_BYTES = 32 * 1024 * 1024;
const cache = new Map();
let cacheBytes = 0;
const FUNCTIONS = new Set(['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression']);
const GLOBAL_NAMES = new Set(['globalThis', 'global']);
const DOM_GLOBAL_NAMES = new Set(['window', 'self']);
const GLOBAL = Symbol('global object');
const DOM_GLOBAL = Symbol('DOM window');
const PROCESS = Symbol('process object');
const MODULE = Symbol('CommonJS module');
const ALTERNATE_MODULES = new Set(['module', 'vm', 'repl', 'worker_threads', 'cluster']);
const LOADER_MEMBERS = new Set(['require', 'createRequire', 'getBuiltinModule', '_load', '_compile', 'constructor']);

function children(node) {
  return Object.entries(node).flatMap(([key, value]) => {
    if (Array.isArray(value)) return value.filter(item => item?.type).map(child => ({ child, key }));
    return value?.type ? [{ child: value, key }] : [];
  });
}
function stringLiteral(node) {
  if (node?.type === 'Literal' && typeof node.value === 'string') return node.value;
  if (node?.type === 'TemplateLiteral' && node.expressions.length === 0) return node.quasis[0].value.cooked;
  return null;
}
function propertyName(node, computed) {
  if (!computed && node?.type === 'Identifier') return node.name;
  if (node?.type === 'Literal' && typeof node.value === 'number') return String(node.value);
  return stringLiteral(node);
}
function add(target, values) {
  let changed = false;
  for (const value of values) if (!target.has(value)) { target.add(value); changed = true; }
  return changed;
}
function union(...sets) { return new Set(sets.flatMap(value => [...value])); }
function immutable(imports, errors) {
  return Object.freeze({ imports: Object.freeze([...new Set(imports)]),
    errors: Object.freeze([...new Set(errors)].sort()) });
}

function inspectSource(source) {
  let ast;
  try { ast = parse(source, { ecmaVersion: 'latest', sourceType: 'script', allowReturnOutsideFunction: true, locations: true }); }
  catch { ast = parse(source, { ecmaVersion: 'latest', sourceType: 'module', locations: true }); }
  const nodes = [];
  const parents = new WeakMap();
  const scopes = new WeakMap();
  const declarations = new WeakSet();
  const flows = [];
  const functionScopes = new Map();
  const returns = new Map();
  const parameterFlows = new Map();
  const errors = [];
  const imports = [];
  const error = (node, message) => errors.push(`${node.loc.start.line}: ${message}`);
  const program = { parent: null, function: true, names: new Map() };
  function lookup(scope, name) {
    for (let current = scope; current; current = current.parent) {
      if (current.names.has(name)) return current.names.get(name);
    }
    return null;
  }
  function declare(scope, node, values = []) {
    declarations.add(node);
    if (node.name === 'require') error(node, 'shadowing or rebinding require is unsupported');
    if (!scope.names.has(node.name)) {
      scope.names.set(node.name, scope.parameters?.names.get(node.name) || { values: new Set() });
    }
    const binding = scope.names.get(node.name);
    add(binding.values, values);
    return binding;
  }
  function pattern(scope, node, init = null, keys = []) {
    if (!node) return;
    if (node.type === 'Identifier') {
      const target = declare(scope, node);
      if (init) flows.push({ target, init, keys, node });
    } else if (node.type === 'AssignmentPattern') {
      pattern(scope, node.left, init, keys);
      pattern(scope, node.left, node.right);
    } else if (node.type === 'ObjectPattern') {
      for (const item of node.properties) {
        if (item.type === 'Property') pattern(scope, item.value, init,
          [...keys, propertyName(item.key, item.computed)]);
        else pattern(scope, item.argument, init, [...keys, null]);
      }
    } else if (node.type === 'ArrayPattern') {
      node.elements.forEach((item, index) => pattern(scope, item, init, [...keys, String(index)]));
    } else if (node.type === 'RestElement') pattern(scope, node.argument, init, [...keys, null]);
  }
  function visit(node, outer, owner = null) {
    let scope = outer;
    if (FUNCTIONS.has(node.type)) {
      if (node.type === 'FunctionDeclaration' && node.id) declare(outer, node.id, [node]);
      scope = { parent: outer, function: true, names: new Map() };
      if (node.id) declare(scope, node.id, [node]);
      for (const param of node.params) pattern(scope, param);
      functionScopes.set(node, scope);
      returns.set(node, { expressions: [], values: new Set() });
      if (node.type === 'ArrowFunctionExpression' && node.body.type !== 'BlockStatement') {
        returns.get(node).expressions.push(node.body);
      }
      owner = node;
    } else if (node.type === 'ClassDeclaration' || node.type === 'ClassExpression') {
      if (node.type === 'ClassDeclaration' && node.id) declare(outer, node.id);
      scope = { parent: outer, function: false, names: new Map() };
      if (node.id) declare(scope, node.id);
    } else if (['BlockStatement', 'CatchClause', 'ForStatement', 'ForInStatement', 'ForOfStatement',
      'SwitchStatement', 'StaticBlock'].includes(node.type)) {
      const parent = parents.get(node)?.node;
      // Body var bindings do not shadow the outer/default-parameter environment;
      // class static-block vars also stop at their own execution scope.
      const functionBody = node.type === 'BlockStatement' && FUNCTIONS.has(parent?.type) && parent.body === node;
      const varBoundary = node.type === 'StaticBlock' || functionBody;
      scope = { parent: outer, function: varBoundary, parameters: functionBody ? outer : null, names: new Map() };
      if (node.type === 'CatchClause') pattern(scope, node.param);
    }
    scopes.set(node, scope);
    nodes.push(node);
    if (node.type === 'VariableDeclaration') {
      let destination = scope;
      if (node.kind === 'var') while (!destination.function) destination = destination.parent;
      for (const item of node.declarations) {
        if (node.kind === 'var' && destination === program && item.id.name === 'module') {
          error(item, 'redeclaration of the CommonJS wrapper module is unsupported');
        }
        pattern(destination, item.id, item.init);
      }
    }
    if (node.type === 'ImportDeclaration') for (const item of node.specifiers) declare(scope, item.local);
    if (node.type === 'ReturnStatement' && owner && node.argument) returns.get(owner).expressions.push(node.argument);
    for (const { child, key } of children(node)) {
      parents.set(child, { node, key });
      visit(child, scope, owner);
    }
  }
  visit(ast, program);
  const evaluating = new Set();
  function values(node) {
    if (!node || evaluating.has(node)) return new Set();
    evaluating.add(node);
    try {
      if (node.type === 'Identifier') {
        const binding = lookup(scopes.get(node), node.name);
        if (binding) return binding.values;
        if (GLOBAL_NAMES.has(node.name)) return new Set([GLOBAL]);
        if (DOM_GLOBAL_NAMES.has(node.name)) return new Set([DOM_GLOBAL]);
        if (node.name === 'module') return new Set([MODULE]);
        if (node.name === 'process') return new Set([PROCESS]);
      }
      if (FUNCTIONS.has(node.type) || ['ObjectExpression', 'ArrayExpression'].includes(node.type)) return new Set([node]);
      if (node.type === 'ConditionalExpression') return union(values(node.consequent), values(node.alternate));
      if (node.type === 'LogicalExpression') return union(values(node.left), values(node.right));
      if (node.type === 'ChainExpression') return values(node.expression);
      if (node.type === 'AwaitExpression') return values(node.argument);
      if (node.type === 'SequenceExpression') return values(node.expressions.at(-1));
      if (node.type === 'AssignmentExpression') return values(node.right);
      if (node.type === 'MemberExpression') return member(values(node.object), propertyName(node.property, node.computed), node);
      if (['CallExpression', 'NewExpression'].includes(node.type)) {
        return union(...[...values(node.callee)].map(fn => returns.get(fn)?.values || new Set()));
      }
      return new Set();
    } finally { evaluating.delete(node); }
  }
  function member(objects, key, node) {
    const result = new Set();
    for (const object of objects) {
      if ([GLOBAL, DOM_GLOBAL, PROCESS, MODULE].includes(object)) {
        if (key === null || LOADER_MEMBERS.has(key) ||
            ([GLOBAL, DOM_GLOBAL].includes(object) && ['Function', 'eval', 'module', 'process', 'constructor'].includes(key)) ||
            (object === GLOBAL && ['then', 'catch', 'finally'].includes(key)) ||
            (object === PROCESS && ['mainModule', 'binding', '_linkedBinding', 'dlopen', 'constructor'].includes(key)) ||
            (object === MODULE && key !== 'exports')) error(node, 'indirect loader capability access is unsupported');
        if ([GLOBAL, DOM_GLOBAL].includes(object) && (GLOBAL_NAMES.has(key) || DOM_GLOBAL_NAMES.has(key))) result.add(object);
      } else if (object?.type === 'ObjectExpression') {
        for (const property of object.properties) {
          if (property.type === 'Property' && propertyName(property.key, property.computed) === key) {
            add(result, property.kind === 'get' ? (returns.get(property.value)?.values || new Set()) : values(property.value));
          }
        }
      } else if (object?.type === 'ArrayExpression' && /^\d+$/u.test(key || '')) {
        add(result, values(object.elements[Number(key)]));
      }
    }
    return result;
  }
  let changed = true;
  for (let round = 0; changed && round < 64; round += 1) {
    changed = false;
    for (const flow of flows) {
      let result = values(flow.init);
      for (const key of flow.keys) result = member(result, key, flow.node);
      changed = add(flow.target.values, result) || changed;
    }
    for (const node of nodes) {
      if (node.type === 'AssignmentExpression' && node.left.type === 'Identifier') {
        const target = lookup(scopes.get(node), node.left.name);
        if (target) changed = add(target.values, values(node.right)) || changed;
      }
      if (!['CallExpression', 'NewExpression'].includes(node.type)) continue;
      for (const fn of values(node.callee)) {
        const scope = functionScopes.get(fn);
        if (!scope) continue;
        if (!parameterFlows.has(node)) parameterFlows.set(node, new Set());
        const registered = parameterFlows.get(node);
        if (!registered.has(fn)) {
          fn.params.forEach((param, index) => pattern(scope, param, node.arguments[index]));
          registered.add(fn); changed = true;
        }
      }
    }
    for (const entry of returns.values()) for (const expression of entry.expressions) {
      changed = add(entry.values, values(expression)) || changed;
    }
    if (round === 63 && changed) error(ast, 'module loader alias analysis did not converge');
  }
  function importSource(node, value) {
    if (value === null) { error(node, 'dynamic module path is unsupported'); return; }
    imports.push(value);
    if (!value || /[\u0000-\u001f\u007f\\]/u.test(value)) { error(node, 'invalid module specifier'); return; }
    if (value.startsWith('./') || value.startsWith('../')) return;
    const builtin = value.replace(/^node:/u, '');
    if (ALTERNATE_MODULES.has(builtin)) error(node, 'alternative module loader is unsupported');
    else if (!isBuiltin(value) && !['electron', 'original-fs'].includes(value)) {
      error(node, 'nonlocal module specifier is outside the reviewed runtime dependencies');
    }
  }
  function reference(node) {
    if (declarations.has(node)) return false;
    const parent = parents.get(node);
    if (parent?.key === 'property' && !parent.node.computed) return false;
    if (parent?.key === 'key' && !parent.node.computed && !parent.node.shorthand) return false;
    if (['LabeledStatement', 'BreakStatement', 'ContinueStatement'].includes(parent?.node.type)) return false;
    if (parent?.node.type === 'ExportSpecifier' && parent.key === 'exported') return false;
    return true;
  }
  function sensitive(set, seen = new Set()) {
    for (const value of set) {
      // Window is an explicit UI/event target in the sandboxed Renderer. Its
      // injected lifetime is checked by the Renderer gate, not a Node root leak.
      if ([GLOBAL, PROCESS, MODULE].includes(value)) return true;
      if (seen.has(value)) continue;
      seen.add(value);
      if (returns.has(value) && sensitive(returns.get(value).values, seen)) return true;
    }
    return false;
  }
  for (const node of nodes) {
    const parent = parents.get(node)?.node;
    if (node.type === 'Identifier' && reference(node) && !lookup(scopes.get(node), node.name)) {
      const typeCheck = parent?.type === 'UnaryExpression' && parent.operator === 'typeof';
      if (node.name === 'require' && !typeCheck) {
        if (parent?.type !== 'CallExpression' || parent.callee !== node || parent.optional || parent.arguments.length !== 1) {
          error(node, 'require must be a direct single-literal call; aliases and escapes are unsupported');
        } else importSource(parent, stringLiteral(parent.arguments[0]));
      }
      if (['eval', 'Function'].includes(node.name) && !typeCheck) error(node, 'dynamic code generation is unsupported');
      if (['module', 'process'].includes(node.name) && !typeCheck &&
          !(parent?.type === 'MemberExpression' && parent.object === node)) {
        error(node, `${node.name} capability escape is unsupported`);
      }
    }
    if (['ImportDeclaration', 'ExportNamedDeclaration', 'ExportAllDeclaration'].includes(node.type) && node.source) {
      importSource(node, stringLiteral(node.source));
      if (node.attributes?.length) error(node, 'module import attributes are unsupported');
    }
    if (node.type === 'ImportExpression') {
      importSource(node, stringLiteral(node.source));
      if (node.options) error(node, 'module import options are unsupported');
    }
    if (node.type === 'MemberExpression') {
      const key = propertyName(node.property, node.computed);
      if (LOADER_MEMBERS.has(key)) error(node, 'loader member access is unsupported');
      member(values(node.object), key, node);
    }
    if (node.type === 'MetaProperty' && node.meta.name === 'import' &&
        !(parent?.type === 'MemberExpression' && propertyName(parent.property, parent.computed) === 'url')) {
      error(node, 'import.meta loader capabilities are unsupported');
    }
    if (node.type === 'WithStatement') error(node, 'implicit with scope is unsupported');
    if ((node.type === 'Property' && parent?.type === 'ObjectExpression' && sensitive(values(node.value))) ||
        (['MethodDefinition', 'PropertyDefinition'].includes(node.type) && sensitive(values(node.value))) ||
        (node.type === 'ArrayExpression' && node.elements.some(item => sensitive(values(item)))) ||
        (node.type === 'SpreadElement' && sensitive(values(node.argument)))) {
      error(node, 'loader root storage in containers is unsupported');
    }
    if ((node.type === 'YieldExpression' && sensitive(values(node.argument))) ||
        (node.type === 'TaggedTemplateExpression' && node.quasi.expressions.some(item => sensitive(values(item))))) {
      error(node, 'loader root transfer through an unsupported lifetime');
    }
    if (node.type === 'AssignmentExpression' && sensitive(values(node.right)) &&
        (node.left.type !== 'Identifier' || !lookup(scopes.get(node), node.left.name))) {
      error(node, 'loader root storage outside a lexical binding is unsupported');
    }
    if (node.type === 'ExportDefaultDeclaration' && sensitive(values(node.declaration))) {
      error(node, 'exporting a loader root is unsupported');
    }
    if (node.type === 'ExportNamedDeclaration' && !node.source) {
      const exported = [...node.specifiers.map(item => item.local),
        ...(node.declaration?.declarations || []).map(item => item.id), node.declaration?.id];
      if (exported.some(item => sensitive(values(item)))) error(node, 'exporting a loader root is unsupported');
    }
    if (['CallExpression', 'NewExpression'].includes(node.type) && node.arguments.some(arg => sensitive(values(arg))) &&
        ![...values(node.callee)].some(fn => functionScopes.has(fn))) {
      error(node, 'opaque call receives a loader root');
    }
  }
  return immutable(imports, errors);
}

function analyzeJavaScriptModules(source) {
  if (typeof source !== 'string' || Buffer.byteLength(source) > MAX_BYTES) {
    return immutable([], ['1: JavaScript source exceeds the analysis bound']);
  }
  if (cache.has(source)) return cache.get(source).result;
  let result;
  try { result = inspectSource(source); }
  catch (error) { result = immutable([], [`1: JavaScript AST analysis failed: ${String(error.message).slice(0, 200)}`]); }
  const bytes = Buffer.byteLength(source);
  while (cache.size && (cacheBytes + bytes > MAX_CACHE_BYTES || cache.size >= 4096)) {
    const first = cache.keys().next().value;
    cacheBytes -= cache.get(first).bytes; cache.delete(first);
  }
  cache.set(source, { bytes, result }); cacheBytes += bytes;
  return result;
}

module.exports = { analyzeJavaScriptModules };
