'use strict';
const assert = require('node:assert/strict');

// Exercise product callbacks before any isolated component fixture takes over.
async function exerciseAppCardBoard(window) {
  const wasVisible = window.isVisible();
  window.show(); window.focus();
  try {
    const opened = await window.webContents.executeJavaScript(`(async () => {
      for (const dialog of document.querySelectorAll('dialog[open]')) dialog.close();
      document.querySelector('.nav[data-page="browser"]').click();
      document.getElementById('serviceTabPersonal').click();
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const before = window.api.testState();
      const card = document.querySelector('#campusResources .cb-card.is-front');
      const trigger = card?.querySelector('[data-card-action="expand"]');
      if (!trigger) throw new Error('actual application did not mount its personal Card Board');
      trigger.focus(); trigger.click();
      const dialog = document.querySelector('.cb-service-overlay');
      return { open: dialog?.open, rows: dialog?.querySelectorAll('.cb-site').length,
        count: Number(card.querySelector('.cb-card-count').textContent),
        before, subscriptions: window.api.testCardBoardSubscriptions(),
        globals: ['campusCategoryStacks', 'campusWorkspaceCardBoard', 'cardBoardController',
          'cardBoardModel', 'cardBoardView', 'cardBoardDrag', 'cardBoardAdapter', 'cardBoardIcons', 'cardBoardMotion']
          .filter(name => name in window) };
    })()`);
    assert.equal(opened.open, true);
    assert.equal(opened.rows, opened.count);
    assert.equal(opened.subscriptions, 1);
    assert.deepEqual(opened.globals, []);
    window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'ESC' });
    window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'ESC' });
    const result = await window.webContents.executeJavaScript(`(async () => {
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const escaped = !document.querySelector('.cb-service-overlay[open]');
      const focusReturned = document.activeElement?.dataset.cardAction === 'expand';
      document.getElementById('manageResources').click();
      const rename = document.querySelector('#campusResources [data-card-edit-action="rename"]');
      if (!rename) throw new Error('actual application did not enter organize mode');
      rename.click();
      const renameOpen = document.getElementById('groupDialog').open;
      const renameName = document.getElementById('groupName').value;
      document.getElementById('cancelGroup').click();
      document.getElementById('manageResources').click();
      document.getElementById('serviceTabOfficial').click();
      document.querySelector('[data-official-more="apps"]').click();
      const officialOpen = document.getElementById('officialCatalogDialog').open;
      document.getElementById('closeOfficialCatalog').click();
      document.getElementById('serviceTabPersonal').click();
      return { escaped, focusReturned, renameOpen, renameName, officialOpen,
        editing: document.getElementById('manageResources').getAttribute('aria-pressed'),
        personal: !document.getElementById('servicePersonalView').hidden,
        groupClosed: !document.getElementById('groupDialog').open, after: window.api.testState() };
    })()`);
    assert.equal(result.escaped, true);
    assert.equal(result.focusReturned, true);
    assert.equal(result.renameOpen, true); assert.ok(result.renameName);
    assert.equal(result.groupClosed, true); assert.equal(result.editing, 'false');
    assert.equal(result.officialOpen, true); assert.equal(result.personal, true);
    assert.deepEqual(result.after.resourceGroups, opened.before.resourceGroups);
    assert.deepEqual(result.after.cardBoardDocument, opened.before.cardBoardDocument);
    assert.equal(result.after.cardBoardRequests.commit, opened.before.cardBoardRequests.commit);
    assert.equal(result.after.cardBoardRequests.reset, opened.before.cardBoardRequests.reset);
  } finally { if (!wasVisible) window.hide(); }
}

module.exports = { exerciseAppCardBoard };
