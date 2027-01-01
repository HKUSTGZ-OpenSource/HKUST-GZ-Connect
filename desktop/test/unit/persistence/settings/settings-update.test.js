'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { applySettingsPatch, parseCredentialField, parsePort } = require('../../../../lib/persistence/settings/settings-update');
const { PROXY_SECURITY_VERSION, normalizeSettings } = require('../../../../lib/persistence/settings/settings-store');

test('update reminder choices survive unrelated saves without affecting the connection', () => {
  const previous = normalizeSettings({ updateReminders: false, skippedUpdateVersion: '2.2.2' });
  assert.equal(previous.updateReminders, false);
  assert.equal(previous.skippedUpdateVersion, '2.2.2');
  const changed = applySettingsPatch(previous, { language: 'en' });
  assert.equal(changed.settings.updateReminders, false);
  assert.equal(changed.settings.skippedUpdateVersion, '2.2.2');
  const enabled = applySettingsPatch(changed.settings, { updateReminders: true, skippedUpdateVersion: '' });
  assert.equal(enabled.settings.updateReminders, true);
  assert.equal(enabled.settings.skippedUpdateVersion, '');
  assert.equal(enabled.portChanged || enabled.proxyAuthChanged || enabled.underlayChanged, false);
  assert.throws(() => applySettingsPatch(previous, { updateReminders: 'false' }), /布尔值/u);
  for (const invalid of ['2.2.2\n', 'x'.repeat(129), {}, '<release>']) {
    assert.throws(() => applySettingsPatch(previous, { skippedUpdateVersion: invalid }), /version|版本/u);
  }
});

test('numeric-string Windows port is preserved as an integer', () => {
  const result = applySettingsPatch({ port: 1080 }, { port: '6180' });
  assert.equal(result.settings.port, 6180);
  assert.equal(result.portChanged, true);
});

test('saving the current port does not request another reconnect', () => {
  const result = applySettingsPatch({ port: 6180 }, { port: 6180 });
  assert.equal(result.settings.port, 6180);
  assert.equal(result.portChanged, false);
});

test('invalid and empty ports fail instead of silently restoring 1080', () => {
  assert.throws(() => parsePort(''), /不能为空/);
  assert.throws(() => parsePort('6180x'), /1025/);
  assert.throws(() => parsePort(80), /1025/);
});

test('invalid retry count fails instead of changing another setting', () => {
  assert.throws(
    () => applySettingsPatch({ port: 6180 }, { maxAttempts: 'not-a-number' }),
    /重试次数/,
  );
});

test('the language override is validated like the close action', () => {
  assert.equal(applySettingsPatch({}, { language: 'en' }).settings.language, 'en');
  assert.equal(applySettingsPatch({ language: 'en' }, {}).settings.language, 'en');
  assert.throws(() => applySettingsPatch({}, { language: 'fr' }), /语言/);
});

test('new-tab updates canonicalize web addresses and reject executable or credential URLs', () => {
  assert.equal(applySettingsPatch({}, { browserNewTabUrl: '' }).settings.browserNewTabUrl,
    'https://www.bing.com/');
  assert.equal(applySettingsPatch({}, { browserNewTabUrl: 'example.com' }).settings.browserNewTabUrl,
    'https://example.com/');
  assert.equal(applySettingsPatch({}, { browserNewTabUrl: 'about:blank' }).settings.browserNewTabUrl,
    'about:blank');
  assert.throws(() => applySettingsPatch({}, { browserNewTabUrl: 'javascript:alert(1)' }),
    /HTTP\(S\)/u);
  assert.throws(() => applySettingsPatch({}, {
    browserNewTabUrl: 'https://user:password@example.com/',
  }), /HTTP\(S\)/u);
});

test('underlay source updates accept IP addresses, clear to automatic, and request reconnect', () => {
  const changed = applySettingsPatch({}, { underlaySourceAddress: '192.0.2.44' });
  assert.equal(changed.settings.underlaySourceAddress, '192.0.2.44');
  assert.equal(changed.underlayChanged, true);
  const cleared = applySettingsPatch(changed.settings, { underlaySourceAddress: '' });
  assert.equal(cleared.settings.underlaySourceAddress, '');
  assert.equal(cleared.underlayChanged, true);
  assert.throws(() => applySettingsPatch({}, { underlaySourceAddress: 'Wi-Fi' }), /IP/u);
});

test('strict local proxy authentication is boolean and requests an engine restart', () => {
  const previous = normalizeSettings({
    strictProxyAuth: false,
    proxySecurityVersion: PROXY_SECURITY_VERSION,
    port: 6180,
  });
  const changed = applySettingsPatch(previous, { strictProxyAuth: true });
  assert.equal(changed.settings.strictProxyAuth, true);
  assert.equal(changed.settings.proxyAuthMigrationPending, false);
  assert.equal(changed.proxyAuthChanged, true);
  assert.equal(changed.portChanged, false);
  assert.throws(
    () => applySettingsPatch(previous, { strictProxyAuth: 'true' }),
    /布尔值/,
  );
});

test('version-2 compatibility remains active only behind an explicit pending decision', () => {
  const previous = normalizeSettings({
    strictProxyAuth: false,
    proxySecurityVersion: 2,
  });
  assert.equal(previous.proxyAuthMigrationPending, true);

  const kept = applySettingsPatch(previous, { proxyAuthMigrationAcknowledged: true });
  assert.equal(kept.settings.strictProxyAuth, false);
  assert.equal(kept.settings.proxyAuthMigrationPending, false);
  assert.equal(kept.proxyAuthChanged, false);
  assert.throws(
    () => applySettingsPatch(previous, { proxyAuthMigrationAcknowledged: false }),
    /必须为 true/,
  );
});

test('credentials with control characters cannot reframe the engine stdin protocol', () => {
  assert.equal(parseCredentialField('student.name', '账号'), 'student.name');
  assert.equal(parseCredentialField('pass word §', '密码'), 'pass word §');
  for (const injected of ['\n', '\r', '\u0000', '\u007f', '\u2028']) {
    assert.throws(() => applySettingsPatch({}, { username: `alice${injected}bob` }), /账号/);
    assert.throws(() => applySettingsPatch({}, { password: `secret${injected}x` }), /密码/);
  }
});

test('a rejected credential leaves every other setting untouched', () => {
  const previous = { port: 6180, username: 'alice' };
  assert.throws(() => applySettingsPatch(previous, { port: 2080, username: 'bob\nroot' }), /账号/);
  assert.equal(applySettingsPatch(previous, {}).settings.username, 'alice');
});
