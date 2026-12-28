'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { evaluateLoginProgress } = require('../../../renderer/features/account/index.mjs');
const fs = require('node:fs');
const path = require('node:path');
const desktopRoot = path.resolve(__dirname, '..', '..', '..');

test('login keeps the password while the engine is connecting', () => {
  assert.deepEqual(
    evaluateLoginProgress(true, { connecting: true, connected: false, lastError: null }),
    { pending: true, view: 'login', clearPassword: false, error: '正在连接…' },
  );
});

test('login clears the field only after the tunnel is connected', () => {
  assert.deepEqual(
    evaluateLoginProgress(true, { connecting: false, connected: true, lastError: null }),
    { pending: false, view: 'dash', clearPassword: true, error: '' },
  );
});

test('failed login returns to the form without losing the password', () => {
  assert.deepEqual(
    evaluateLoginProgress(true, { connecting: false, connected: false, lastError: '账号或密码错误' }),
    { pending: false, view: 'login', clearPassword: false, error: '账号或密码错误' },
  );
});

test('real renderer can supply its active locale to the shared login logic', () => {
  assert.deepEqual(
    evaluateLoginProgress(true, { connecting: true }, (key) => `translated:${key}`),
    {
      pending: true,
      view: 'login',
      clearPassword: false,
      error: 'translated:login.connecting',
    },
  );
});

test('renderer handles a rejected password-save IPC without clearing the form', () => {
  const owner = fs.readFileSync(path.join(desktopRoot, 'renderer/features/account/index.mjs'), 'utf8');
  const source = owner.slice(owner.indexOf('async function login()'), owner.indexOf('function resetLoginForm'));
  assert.match(source, /const expectedProfileId = activeLoginProfileId\(\)/s);
  assert.match(source, /try\s*\{\s*saved\s*=\s*await api\.save\(\{ username: u, password: p, expectedProfileId \}\)/s);
  const rejection = source.match(/catch \(error\)\s*\{([^{}]+)\}\s*finally/u)?.[1];
  assert.match(rejection, /if \(!currentLogin\(request\)\) return;/u);
  assert.match(rejection, /\$\('lgErr'\)\.textContent = error\?\.message \|\| t\(.*'login.passwordSaveFailed'/u);
  assert.doesNotMatch(source, /catch \(error\)[\s\S]{0,180}\$\('lgPass'\)\.value\s*=\s*''/);
});
