'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');

async function exerciseBrowserHomeAsar({ window, archive, locale }) {
  await window.loadFile(path.join(archive, 'renderer/campus-workspace.html'));
  const result = await window.webContents.executeJavaScript(`(async () => {
    const deadline = Date.now() + 5000;
    while (!document.querySelector('#workspacePersonalBoardHost .cb-card') && Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    const initial = {
      language: document.documentElement.lang,
      archive: location.pathname.includes('app.asar'),
      personal: Boolean(document.querySelector('#workspacePersonalBoardHost .cb-card')),
      catalog: Boolean(document.querySelector('#workspaceCatalogBoardHost .cb-card')),
      retiredLexical: typeof workspaceBoardFeature === 'undefined' && typeof openGroupDialog === 'undefined',
      retiredBoards: !['campusWorkspaceModel', 'campusWorkspaceCardBoard', 'cardBoardController', 'cardBoardModel', 'cardBoardIcons'].some(name => name in window),
      subscriptions: await window.campusWorkspace.testLifecycle(),
    };
    await window.campusWorkspace.testEmitFocus({ target: 'search', query: 'Synthetic Course' });
    await window.campusWorkspace.testHoldFavorite();
    const favorite = document.querySelector('#searchGrid .resource-star');
    if (!favorite) throw new Error('Browser home search did not render from the archive');
    favorite.click(); favorite.click();
    const pending = await window.campusWorkspace.testLifecycle();
    document.getElementById('quickCreateGroup').click();
    document.getElementById('groupName').value = 'Retired synthetic draft';
    const feedback = document.getElementById('workspaceMutationFeedback');
    window.dispatchEvent(new Event('pagehide'));
    window.dispatchEvent(new Event('pagehide'));
    favorite.click();
    await window.campusWorkspace.testEmitState();
    await window.campusWorkspace.testEmitFocus({ target: 'search', query: 'Synthetic Course' });
    await window.campusWorkspace.testReleaseRequests();
    await new Promise(resolve => setTimeout(resolve, 20));
    return { initial, pending, retired: {
      subscriptions: await window.campusWorkspace.testLifecycle(),
      draft: document.getElementById('groupName').value,
      dialog: document.getElementById('groupDialog').open,
      markup: ['workspaceCatalogBoardHost', 'workspacePersonalBoardHost', 'searchGrid', 'serviceViewGrid']
        .every(id => document.getElementById(id).innerHTML === ''),
      feedbackRemoved: !feedback.isConnected,
      lateFeedback: feedback.textContent,
    } };
  })()`);
  assert.deepEqual(result.initial, {
    language: locale === 'zh' ? 'zh-CN' : 'en', archive: true, personal: true, catalog: true,
    retiredLexical: true, retiredBoards: true, subscriptions: { state: 1, focus: 1, layout: 1, requests: 0, held: 0 },
  });
  assert.deepEqual(result.pending, { state: 1, focus: 1, layout: 1, requests: 1, held: 1 });
  assert.deepEqual(result.retired, {
    subscriptions: { state: 0, focus: 0, layout: 0, requests: 1, held: 0 },
    draft: '', dialog: false, markup: true, feedbackRemoved: true, lateFeedback: '',
  });
}

module.exports = { exerciseBrowserHomeAsar };
