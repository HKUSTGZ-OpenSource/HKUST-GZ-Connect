'use strict';

const assert = require('node:assert/strict');

async function exerciseShellNavigationAsar({ window, locale }) {
  const navigation = await window.webContents.executeJavaScript(`(async () => {
    document.getElementById('closeOfficialFavorite').click();
    if (document.getElementById('officialFavoriteDialog').open) throw new Error('favorite chooser must close before shell focus checks');
    const snapshot = () => ({
      active: document.querySelector('.nav.active')?.dataset.page,
      current: document.querySelector('.nav[aria-current="page"]')?.dataset.page,
      activePages: [...document.querySelectorAll('.page.active')].map(page => page.dataset.page),
      visiblePages: [...document.querySelectorAll('.page')].filter(page => !page.hidden).map(page => page.dataset.page),
      aligned: [...document.querySelectorAll('.nav')].every(button =>
        button.classList.contains('active') === (button.getAttribute('aria-current') === 'page')),
    });
    const listeners = await window.api.fixtureOpenSettings();
    const opened = snapshot();
    document.getElementById('openAdvancedSettings').click();
    const advanced = snapshot();
    const advancedFocus = document.activeElement?.dataset.page;
    const browser = document.querySelector('.nav[data-page="browser"]');
    browser.focus(); browser.click();
    return { listeners, opened, advanced, advancedFocus,
      returned: snapshot(), returnFocus: document.activeElement?.dataset.page };
  })()`);
  const page = active => ({ active, current:active, activePages:[active], visiblePages:[active], aligned:true });
  assert.deepEqual(navigation, { listeners:1, opened:page('settings'), advanced:page('tower'),
    advancedFocus:'tower', returned:page('browser'), returnFocus:'browser' });

  // The shipped page has no required collapsible section. Exercise that optional
  // owner contract in a separate real DOM with the actual module loaded from ASAR.
  const optional = await window.webContents.executeJavaScript(`(async () => {
    const { create } = await import('./features/shell-navigation/index.mjs');
    const { createT } = await import('./features/localization/index.mjs');
    const fixture = document.implementation.createHTMLDocument('Synthetic optional shell section');
    const toggle = fixture.createElement('button'); toggle.dataset.toggleSection = 'fixture-details';
    const panel = fixture.createElement('section'); panel.dataset.collapsible = 'fixture-details'; panel.hidden = true;
    const advanced = fixture.createElement('button'); advanced.id = 'openAdvancedSettings';
    fixture.body.append(toggle, panel, advanced);
    const target = new EventTarget();
    let language = document.documentElement.lang === 'en' ? 'en' : 'zh';
    const owner = create({ document:fixture, target, translate:(key,vars) => createT(language)(key,vars) });
    const state = () => ({ hidden:panel.hidden, expanded:toggle.getAttribute('aria-expanded'), label:toggle.textContent });
    try {
      owner.start(); const initial = state();
      toggle.click(); const expanded = state();
      language = language === 'en' ? 'zh' : 'en';
      fixture.dispatchEvent(new Event('app-locale-changed')); const relabeled = state();
      toggle.click(); const collapsed = state();
      owner.dispose();
      toggle.click();
      language = language === 'en' ? 'zh' : 'en';
      fixture.dispatchEvent(new Event('app-locale-changed'));
      target.dispatchEvent(new Event('focus'));
      return { initial, expanded, relabeled, collapsed, retired:state(),
        restart:owner.start(), duplicateDispose:owner.dispose() };
    } finally { owner.dispose(); }
  })()`);
  const labels = locale === 'zh'
    ? { expand:'展开', collapse:'收起', otherExpand:'Expand', otherCollapse:'Collapse' }
    : { expand:'Expand', collapse:'Collapse', otherExpand:'展开', otherCollapse:'收起' };
  assert.deepEqual(optional, {
    initial:{ hidden:true, expanded:'false', label:labels.expand },
    expanded:{ hidden:false, expanded:'true', label:labels.collapse },
    relabeled:{ hidden:false, expanded:'true', label:labels.otherCollapse },
    collapsed:{ hidden:true, expanded:'false', label:labels.otherExpand },
    retired:{ hidden:true, expanded:'false', label:labels.otherExpand },
    restart:false, duplicateDispose:false,
  }, 'optional section toggling, locale and disposal use the real ASAR owner without assuming shipped controls');
}

module.exports = { exerciseShellNavigationAsar };
