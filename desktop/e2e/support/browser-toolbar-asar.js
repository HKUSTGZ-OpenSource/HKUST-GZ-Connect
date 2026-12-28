'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');

async function exerciseBrowserToolbarAsar({ window, archive, locale }) {
  // Real toolbar focus and animation-frame retirement checks need a visible
  // window; an earlier application fixture can restore this shared window hidden.
  const wasVisible = window.isVisible();
  window.show(); window.focus();
  try {
  await window.loadFile(path.join(archive, 'renderer/campus-browser.html'), { query: { lang: locale } });
  const result = await window.webContents.executeJavaScript(`(async () => {
    const deadline = Date.now() + 5000;
    while (!document.querySelector('#tabs .tab[role="tab"]') && Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    const initial = { language: document.documentElement.lang,
      profile: document.getElementById('browserProfileName').textContent,
      tabs: document.querySelectorAll('#tabs .tab[role="tab"]').length,
      bookmarks: document.querySelectorAll('#bookmarkItems .bookmark-entry').length,
      oldGlobal: 'campusBrowserUI' in window || 'I18N' in window, subscriptions: window.campusToolbar.testLifecycle() };
    const first = document.querySelector('#tabs [data-tab-id="asar-one"]'); first.focus();
    const bookmark = document.querySelector('#bookmarkItems .bookmark-entry');
    bookmark.click();
    await window.campusToolbar.testEmitState({ tabs: [
      { id:'asar-two',title:'Second tab',loading:false }, { id:'asar-one',title:'Updated synthetic tab',loading:true },
    ], activeTabId:'asar-one', findOpen:true, loading:true,
      download:{status:'completed',filename:'Synthetic.pdf',percent:100} });
    bookmark.click();
    const focused = document.activeElement === first;
    const retained = first === document.querySelector('#tabs [data-tab-id="asar-one"]');
    await window.campusToolbar.testEmitLocale(${JSON.stringify(locale === 'zh' ? 'en' : 'zh')});
    const switched = document.getElementById('browserProfileName').textContent;
    await window.campusToolbar.testEmitFocus('address');
    const addressFocused = document.activeElement === document.getElementById('address');
    document.getElementById('address').value = 'Unsubmitted synthetic address';
    await window.campusToolbar.testEmitState({ findOpen:true });
    const preserved = document.getElementById('address').value;
    await window.campusToolbar.testEmitFocus('find');
    const findFocused = document.activeElement === document.getElementById('findInput');
    document.getElementById('findInput').value = 'Retired find draft';
    const current = document.querySelector('#bookmarkItems .bookmark-entry');
    const before = window.campusToolbar.testLifecycle();
    window.dispatchEvent(new Event('pagehide')); window.dispatchEvent(new Event('pagehide'));
    current.click(); bookmark.click();
    document.getElementById('newTab').click();
    await window.campusToolbar.testEmitState(); await window.campusToolbar.testEmitLocale('zh');
    await window.campusToolbar.testEmitFocus('address');
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    return { initial, focused, retained, switched, addressFocused, findFocused, preserved, before,
      retired: { subscriptions: window.campusToolbar.testLifecycle(),
        tabs: document.getElementById('tabs').children.length,
        bookmarks: document.getElementById('bookmarkItems').children.length,
        draft: document.getElementById('address').value + document.getElementById('findInput').value,
        findHidden: document.getElementById('findBar').hidden,
        loadingHidden: document.getElementById('loadingBanner').hidden,
        downloadHidden: document.getElementById('downloadStatus').hidden } };
  })()`);
  assert.deepEqual(result.initial, { language: locale === 'zh' ? 'zh-CN' : 'en',
    profile: locale === 'zh' ? '校园工作台' : 'Campus Workspace', tabs: 2, bookmarks: 1,
    oldGlobal: false, subscriptions: { state:1, locale:1, focus:1, commands:0 } });
  assert.equal(result.focused, true); assert.equal(result.retained, true);
  assert.equal(result.switched, locale === 'zh' ? 'Campus Workspace' : '校园工作台');
  assert.equal(result.addressFocused, true); assert.equal(result.findFocused, true);
  assert.equal(result.preserved, 'Unsubmitted synthetic address');
  assert.equal(result.before.commands, 1, 'replaced bookmark controls are retired');
  assert.deepEqual(result.retired, { subscriptions: { state:0, locale:0, focus:0, commands:1 },
    tabs:0, bookmarks:0, draft:'', findHidden:true, loadingHidden:true, downloadHidden:true });
  } finally { if (!wasVisible) window.hide(); }
}

module.exports = { exerciseBrowserToolbarAsar };
