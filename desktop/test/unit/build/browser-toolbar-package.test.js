'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { REQUIRED_BROWSER_TOOLBAR_ENTRIES, assertBrowserToolbarPackage } = require('../../../build/verify-package');
const read = file => fs.readFileSync(path.join(__dirname, '../../../renderer', file), 'utf8');
const fixture = () => ({ entries: new Set(REQUIRED_BROWSER_TOOLBAR_ENTRIES),
  bootstrap: read('campus-browser.js'), html: read('campus-browser.html'), host: read('features/feature-host/index.mjs') });

test('toolbar package requires its native owner, private model, projections and scoped styles', () => {
  const value = fixture();
  assert.doesNotThrow(() => assertBrowserToolbarPackage(value));
  for (const entry of REQUIRED_BROWSER_TOOLBAR_ENTRIES) {
    const entries = new Set(value.entries); entries.delete(entry);
    assert.throws(() => assertBrowserToolbarPackage({ ...value, entries }), /missing required packaged file/u, entry);
  }
});

test('toolbar package rejects a lost mount, classic bootstrap, undeclared factory or restored global', () => {
  const value = fixture();
  for (const patch of [
    { bootstrap: value.bootstrap.replace("features.mount('browser-toolbar',", "features.mount('other',") },
    { html: value.html.replace('<script type="module" src="campus-browser.js">', '<script src="campus-browser.js">') },
    { host: '' }, { bootstrap: value.bootstrap + '\nwindow.campusBrowserUI = {};' },
  ]) assert.throws(() => assertBrowserToolbarPackage({ ...value, ...patch }), /native lifecycle owner/u);
});
