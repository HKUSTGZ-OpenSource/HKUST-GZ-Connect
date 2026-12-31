'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { REQUIRED_CARD_BOARD_ENTRIES, RETIRED_CARD_BOARD_ENTRIES,
  assertCardBoardPackageEntries, assertCardBoardNativeImports } = require('../../../build/verify-package');

test('both Card Board consumers package every native leaf and reject every retired script', () => {
  const entries = new Set(REQUIRED_CARD_BOARD_ENTRIES);
  assert.doesNotThrow(() => assertCardBoardPackageEntries(entries));
  for (const missing of entries) {
    const broken = new Set(entries); broken.delete(missing);
    assert.throws(() => assertCardBoardPackageEntries(broken), /missing required packaged file/u, missing);
  }
  for (const legacy of RETIRED_CARD_BOARD_ENTRIES) {
    assert.throws(() => assertCardBoardPackageEntries(new Set([...entries, legacy])), /retired Card Board/u, legacy);
  }
});

test('native Card Board imports are required at both real HTML entries and the lifecycle host', () => {
  const read = file => fs.readFileSync(path.join(__dirname, '../../../renderer', file), 'utf8');
  const sources = { application: read('app.js'), home: read('campus-workspace.js'),
    host: read('features/feature-host/index.mjs'), applicationHtml: read('index.html'), homeHtml: read('campus-workspace.html') };
  assert.doesNotThrow(() => assertCardBoardNativeImports(sources));
  for (const key of ['application', 'home', 'host']) {
    assert.throws(() => assertCardBoardNativeImports({ ...sources, [key]: '' }), /native shared Card Board/u);
  }
  assert.throws(() => assertCardBoardNativeImports({ ...sources,
    homeHtml: sources.homeHtml + '<script src="components/card-board/card-board-model.js"></script>' }), /retired Card Board/u);
  assert.throws(() => assertCardBoardNativeImports({ ...sources,
    application: sources.application + '\nwindow.campusCategoryStacks = {};' }), /retired Card Board/u);
});
