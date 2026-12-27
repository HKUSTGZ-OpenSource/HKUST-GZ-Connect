'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { app, BrowserWindow } = require('electron');

// This fixture owns synthetic storage; it never opens installed application data.
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'hkustgz-search-focus-')));
const locale = process.env.HKUSTGZ_E2E_LOCALE === 'en' ? 'en' : 'zh';
const output = process.env.HKUSTGZ_SEARCH_FOCUS_OUTPUT;
const rows = [];
if (output) fs.mkdirSync(output, { recursive: true });

async function waitFor(window, expression, description) {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    if (await window.webContents.executeJavaScript(expression)) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`Timed out waiting for ${description}`);
}

function key(window, keyCode, modifiers = []) {
  for (const type of ['keyDown', 'keyUp']) {
    window.webContents.sendInputEvent({ type, keyCode, modifiers });
  }
}

async function inspect(window) {
  return window.webContents.executeJavaScript(`(() => {
    const input = document.getElementById('resourceSearch');
    const badge = document.querySelector('.ws-search kbd');
    const group = input.parentElement;
    const rect = node => {
      const r = node.getBoundingClientRect();
      return { left:r.left, top:r.top, right:r.right, bottom:r.bottom, width:r.width, height:r.height };
    };
    const style = getComputedStyle(input);
    const inputRect = rect(input), groupRect = rect(group), badgeRect = rect(badge);
    const outset = Math.max(0, parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset));
    const outlineRect = {
      left:inputRect.left-outset, top:inputRect.top-outset,
      right:inputRect.right+outset, bottom:inputRect.bottom+outset,
    };
    const contained = (inner, outer) => inner.left >= outer.left - 1 &&
      inner.top >= outer.top - 1 && inner.right <= outer.right + 1 && inner.bottom <= outer.bottom + 1;
    const viewport = { left:0, top:0, right:innerWidth, bottom:innerHeight };
    const clippingAncestors = [];
    for (let node = input.parentElement; node; node = node.parentElement) {
      const s = getComputedStyle(node), r = rect(node);
      if (/(hidden|clip|auto|scroll)/.test(s.overflowX) &&
          (outlineRect.left < r.left-1 || outlineRect.right > r.right+1) ||
          /(hidden|clip|auto|scroll)/.test(s.overflowY) &&
          (outlineRect.top < r.top-1 || outlineRect.bottom > r.bottom+1)) {
        clippingAncestors.push(node.id || node.className || node.tagName);
      }
    }
    return {
      documentFocused: document.hasFocus(), focused: document.activeElement === input,
      focusVisible: input.matches(':focus-visible'),
      outlineStyle: style.outlineStyle, outlineWidth: parseFloat(style.outlineWidth),
      outlineColor: style.outlineColor, outlineOffset: parseFloat(style.outlineOffset),
      locale: document.documentElement.lang,
      personal: !document.getElementById('servicePersonalView').hidden,
      reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches,
      viewport: { width:innerWidth, height:innerHeight },
      inputRect, groupRect, badgeRect, outlineRect, clippingAncestors,
      outlineContained: contained(outlineRect, groupRect) && contained(outlineRect, viewport),
      badgeContained: badgeRect.width > 0 && contained(badgeRect, groupRect) && contained(badgeRect, viewport),
      separated: outlineRect.right <= badgeRect.left + 1,
      badgeOverflow: badge.scrollWidth - badge.clientWidth,
      searchOverflow: group.scrollWidth - group.clientWidth,
      pageOverflow: document.documentElement.scrollWidth - innerWidth,
    };
  })()`);
}

function assertFocus(row, label, keyboard) {
  assert.equal(row.documentFocused, true, `${label}: native document focus`);
  assert.equal(row.focused, true, `${label}: actual input focus`);
  if (keyboard) assert.equal(row.focusVisible, true, `${label}: keyboard focus-visible semantics`);
  if (row.focusVisible) {
    assert.ok(row.outlineWidth > 0 && !['none', 'hidden'].includes(row.outlineStyle),
      `${label}: focused search needs a visible outline`);
    assert.notEqual(row.outlineColor, 'transparent', `${label}: transparent outline`);
    assert.doesNotMatch(row.outlineColor, /rgba\([^)]*,\s*0\s*\)$/u);
    assert.equal(row.outlineContained, true, `${label}: focus outline is clipped`);
    assert.deepEqual(row.clippingAncestors, [], `${label}: ancestor clips focus outline`);
    assert.equal(row.separated, true, `${label}: outline overlaps shortcut badge`);
  }
  assert.equal(row.badgeContained, true, `${label}: shortcut badge is clipped`);
  assert.ok(row.badgeOverflow <= 1 && row.searchOverflow <= 1 && row.pageOverflow <= 1,
    `${label}: horizontal overflow`);
}

async function record(window, context, entry) {
  // Wait out finite page transitions before geometry assertions and screenshots.
  await waitFor(window, `document.getAnimations().every(animation =>
    animation.playState !== 'running' ||
    !Number.isFinite(animation.effect.getComputedTiming().endTime))`, 'settled page animations');
  await window.webContents.executeJavaScript(
    'new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
  const row = { ...context, entry, zoom: window.webContents.getZoomFactor(), ...await inspect(window) };
  rows.push(row);
  if (output) {
    fs.writeFileSync(path.join(output, 'search-focus.json'), JSON.stringify(rows, null, 2));
    if (entry === 'shortcut' || entry === 'pointer') {
      const name = `${locale}-${context.width}-${context.view}-zoom${context.zoom}-${context.motion}-${entry}.png`;
      fs.writeFileSync(path.join(output, name), (await window.webContents.capturePage()).toPNG());
    }
  }
  assertFocus(row, JSON.stringify(context) + ' ' + entry, entry !== 'pointer');
  assert.equal(row.locale, locale === 'zh' ? 'zh-CN' : 'en');
  assert.equal(row.personal, context.view === 'personal');
  assert.equal(row.reducedMotion, context.motion === 'reduce');
  assert.equal(row.zoom, context.zoom);
}

async function checkSearchResults(window) {
  const evaluate = expression => window.webContents.executeJavaScript(expression);
  const search = term => evaluate(`(() => {
    const input = document.getElementById('resourceSearch');
    input.focus();
    input.value = ${JSON.stringify(term)};
    input.dispatchEvent(new Event('input'));
  })()`);
  const inputFocused = "document.activeElement.id === 'resourceSearch'";
  await evaluate(`document.querySelector('.nav[data-page="connect"]').click();
    document.getElementById('findCampusService').focus()`);
  key(window, 'Space');
  await waitFor(window, inputFocused, 'search from the connection card');
  await evaluate("document.getElementById('serviceTabOfficial').click()");
  await search('HPC2');
  key(window, 'Down');
  await waitFor(window, `document.activeElement.matches('#searchResults [data-entry-open="app-hpc2"]')`,
    'first official result');
  key(window, 'Up');
  await waitFor(window, inputFocused, 'return to search');
  await evaluate("document.querySelector('#searchResults [data-favorite-entry]').click()");
  const dialogOpen = "document.getElementById('officialFavoriteDialog').open";
  await waitFor(window, dialogOpen, 'favorite dialog');
  key(window, 'Escape');
  await waitFor(window, `!${dialogOpen}`, 'dismiss favorite dialog');
  assert.equal(await evaluate("document.getElementById('resourceSearch').value"), 'HPC2',
    'Escape in a dialog must keep the underlying search');
  await evaluate("document.getElementById('clearServiceSearch').click()");
  await waitFor(window, `${inputFocused} && !document.activeElement.value`, 'clear and refocus');

  await evaluate("document.getElementById('serviceTabPersonal').click()");
  await search(locale === 'zh' ? '测试' : 'Test');
  key(window, 'Down');
  await waitFor(window, "document.activeElement.matches('#searchResults button[data-personal-site]')",
    'personal result');
  const { gap, overflow } = await evaluate(`(() => {
    const result = document.activeElement;
    const content = document.querySelector('.content');
    return { gap: result.querySelector('.orow-main').getBoundingClientRect().left -
      result.querySelector('.orow-icon').getBoundingClientRect().right,
      overflow: content.scrollWidth - content.clientWidth };
  })()`);
  assert.ok(gap >= 0 && gap <= 16, 'personal result label must sit next to the icon');
  assert.ok(overflow <= 1, 'personal search must fit the content width');
  key(window, 'Escape');
  await waitFor(window, `${inputFocused} && document.getElementById('serviceSearchView').hidden`,
    'exit personal search from the keyboard');
}

async function checkPageNavigation(window) {
  const run = source => window.webContents.executeJavaScript(source);
  const command = [process.platform === 'darwin' ? 'meta' : 'control'];
  const landed = page => `document.activeElement.matches('.nav.active[aria-current="page"][data-page="${page}"]:focus-visible')
    && document.querySelectorAll('.nav[aria-current="page"]').length === 1`;
  key(window, 'K', command);
  await waitFor(window, "document.activeElement.id === 'resourceSearch'", 'search before page shortcut');
  window.setContentSize(820, 540);
  await waitFor(window, 'innerWidth === 820', 'compact workspace');
  assert.equal(await run(`(() => {
    const content = document.querySelector('.content');
    const input = document.getElementById('resourceSearch');
    const header = getComputedStyle(document.querySelector('.ws-header'));
    if (header.position === 'sticky' || header.backdropFilter !== 'none') return false;
    content.scrollTop = 90;
    for (const term of ['HPC2', '']) {
      input.value = term;
      input.dispatchEvent(new Event('input'));
    }
    return content.scrollTop === 90 && document.activeElement === input;
  })()`), true, 'compact search returns to the same position without a pinned header');
  key(window, '3', command);
  await waitFor(window, landed('tower'), 'Control Tower shortcut landing');
  await run("document.getElementById('towerPort').focus()");
  key(window, '3', command);
  await run(`window.api.fixtureEmitStatus({ connected:false, connecting:false, locale:'${locale}' })`);
  assert.equal(await run('document.activeElement.id'), 'towerPort', 'same page and passive refresh keep the editor');
  key(window, '4', command);
  await waitFor(window, landed('settings'), 'Settings shortcut landing');
  await run("document.getElementById('openAdvancedSettings').focus()");
  key(window, 'Space');
  await waitFor(window, landed('tower'), 'advanced settings landing');
  key(window, '4', command);
  await waitFor(window, landed('settings'), 'return to Settings');
  await run(`window.api.fixtureEmitStatus({ lastError:'Example', recovery:{ category:'network', action:'open-tower' } });
    document.getElementById('openNotificationDrawer').click()`);
  await waitFor(window, "document.activeElement.id === 'closeNotificationDrawer'", 'drawer focus');
  const point = await run(`(() => {
    const r = document.querySelector('.nav[data-page="browser"]').getBoundingClientRect();
    return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
  })()`);
  for (const type of ['mouseDown', 'mouseUp']) {
    window.webContents.sendInputEvent({ type, ...point, button: 'left', clickCount: 1 });
  }
  assert.equal(await run(`new Promise(resolve => requestAnimationFrame(() =>
    resolve(document.getElementById('notificationDrawer').contains(document.activeElement))))`),
  true, 'clicking an inert sidebar keeps focus in the drawer');
  key(window, 'Tab');
  await waitFor(window, `document.querySelector('.nav.active').dataset.page === 'settings'
    && document.getElementById('notificationDrawer').contains(document.activeElement)
    && document.querySelector('.sidebar').inert && document.querySelector('.content').inert`,
    'sidebar clicks cannot move keyboard focus out of a modal notification');
  await run("document.getElementById('notificationAction').focus()");
  key(window, 'Space');
  await waitFor(window, `document.getElementById('notificationDrawer').hidden && ${landed('tower')}`,
    'recovery action reveals the page and keeps keyboard focus');
  assert.equal(await run("!!document.querySelector('.sidebar[inert], .content[inert]')"), false);
  await run("document.getElementById('autoReconnect').click()");
  for (const [name, value] of [['prefers-reduced-transparency', 'reduce'],
    ['prefers-contrast', 'more'], ['forced-colors', 'active']]) {
    await window.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [{ name, value }] });
    assert.equal(await run("getComputedStyle(document.getElementById('towerActions')).backdropFilter"), 'none');
  }
  await window.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [] });
  for (const zoom of [1, 2]) {
    window.webContents.setZoomFactor(zoom);
    await waitFor(window, `Math.abs(innerWidth * ${zoom} - 820) <= 1`, 'compact control width');
    await run(`document.querySelector('.content').scrollTop = 0;
      document.getElementById('copyAiSetupPrompt').focus()`);
    for (let step = 0; step < 24; step++) {
      const { visible, id } = await run(`new Promise(resolve => requestAnimationFrame(() => {
        const item = document.activeElement;
        const r = item.getBoundingClientRect();
        resolve({ id: item.id || item.className || item.tagName,
          visible: item.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)) });
      }))`);
      assert.ok(visible, `zoom ${zoom}: pending actions obscure keyboard focus on ${id}`);
      if (id === 'towerSave') break;
      key(window, 'Tab');
    }
    assert.equal(await run('document.activeElement.id'), 'towerSave', 'pending action reachable by keyboard');
  }
}

async function main() {
  await app.whenReady();
  const window = new BrowserWindow({
    show:false, width:500, height:640,
    webPreferences: {
      contextIsolation:true, nodeIntegration:false,
      preload:path.join(__dirname, 'resource-manager-layout-preload.js'),
    },
  });
  try {
    await window.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
    await waitFor(window, "!document.getElementById('dash').hidden", 'synthetic dashboard');
    window.show(); window.focus(); window.webContents.focus();
    await waitFor(window, 'document.hasFocus() && !document.hidden', 'native window focus');
    window.webContents.debugger.attach('1.3');
    for (const motion of ['no-preference', 'reduce']) {
      await window.webContents.debugger.sendCommand('Emulation.setEmulatedMedia',
        { features:[{ name:'prefers-reduced-motion', value:motion }] });
      for (const [width, height] of [[500, 640], [840, 900], [1180, 900]]) {
        for (const zoom of [1, 1.25]) {
          window.setContentSize(width, height);
          window.webContents.setZoomFactor(zoom);
          await waitFor(window, `Math.abs(innerWidth * ${zoom} - ${width}) <= 1`, 'resized viewport');
          if (motion === 'no-preference') await checkSearchResults(window);
          const actualSize = window.getContentSize();
          for (const view of ['official', 'personal']) {
            const context = { width, height, actualSize, zoom, view, motion };
            await window.webContents.executeJavaScript(`
              document.querySelector('.nav[data-page="browser"]').click();
              document.getElementById('${view === 'personal' ? 'serviceTabPersonal' : 'serviceTabOfficial'}').click();
              document.getElementById('openCampusWorkspace').focus();
            `);
            key(window, 'K', [process.platform === 'darwin' ? 'meta' : 'control']);
            await waitFor(window, "document.activeElement.id === 'resourceSearch'", 'native search shortcut');
            await record(window, context, 'shortcut');

            // The next control follows search in DOM order. Native Shift+Tab must reach search.
            await window.webContents.executeJavaScript("document.getElementById('openCampusWorkspace').focus()");
            key(window, 'Tab', ['shift']);
            await waitFor(window, "document.activeElement.id === 'resourceSearch'", 'ordinary Shift+Tab entry');
            await record(window, context, 'shift-tab');
            key(window, 'Tab', ['shift']);
            await waitFor(window, "document.activeElement.id !== 'resourceSearch'", 'previous tab stop');
            key(window, 'Tab');
            await waitFor(window, "document.activeElement.id === 'resourceSearch'", 'ordinary Tab entry');
            await record(window, context, 'tab');

            await window.webContents.executeJavaScript("document.getElementById('openCampusWorkspace').focus()");
            const rect = (await inspect(window)).inputRect;
            for (const type of ['mouseDown', 'mouseUp']) window.webContents.sendInputEvent({
              type, x:Math.round((rect.left + rect.right) / 2 * zoom),
              y:Math.round((rect.top + rect.bottom) / 2 * zoom), button:'left', clickCount:1,
            });
            await waitFor(window, "document.activeElement.id === 'resourceSearch'", 'native pointer entry');
            await record(window, context, 'pointer');
          }
        }
      }
    }
    // Native activation must survive localization and the decorative icon.
    const launch = await window.webContents.executeJavaScript(`(() => {
      const button = document.getElementById('openCampusWorkspace');
      const icon = button.querySelector('svg[aria-hidden="true"]');
      const label = button.querySelector('[data-i18n="browser.openWindow"]');
      const centered = node => {
        const rect = node.getBoundingClientRect();
        return (rect.top + rect.bottom) / 2;
      };
      const aligned = icon && label && Math.abs(centered(icon) - centered(label)) < 1;
      button.focus();
      return { aligned, label: label?.textContent, before: window.api.testState().workspaceOpenCount };
    })()`);
    assert.equal(launch.aligned, true);
    assert.equal(launch.label, locale === 'en' ? 'Open Campus Browser' : '打开校园浏览器');
    key(window, 'Space');
    await waitFor(window, `window.api.testState().workspaceOpenCount === ${launch.before + 1}`, 'launch via keyboard');
    // Verify the computed blur and the reduced-transparency alternative.
    window.webContents.setZoomFactor(1);
    await waitFor(window, 'innerWidth >= 980', 'wide test viewport');
    const stack = '#campusResources .cb-deck:not([data-stack-count="1"]) .cb-card.is-front';
    await waitFor(window, `!!document.querySelector('${stack}')`, 'stacked personal categories');
    for (const value of ['reduce', 'no-preference']) {
      await window.webContents.debugger.sendCommand('Emulation.setEmulatedMedia',
        { features: [{ name: 'prefers-reduced-transparency', value }] });
      const surface = await window.webContents.executeJavaScript(`(() => {
        const head = document.querySelector('.ws-header');
        const crest = document.getElementById('workspaceCrest');
        const buttons = ['.workspace-launch', '.ws-tabs [aria-selected=true]', '#manageResources', '.module-refresh'];
        const materials = buttons.map(selector => getComputedStyle(document.querySelector(selector)).backdropFilter);
        const surfaces = ['${stack}', '.workspace-launch'].map(selector => {
          const style = getComputedStyle(document.querySelector(selector));
          return [style.backgroundImage, style.backdropFilter];
        });
        return { surfaces, materials, blur: getComputedStyle(head).backdropFilter, mark: !crest.hidden && crest.naturalWidth > 0 };
      })()`);
      assert.equal(surface.mark, true, 'bundled crest must be visible for the reviewed school');
      for (const material of surface.materials) {
        if (value === 'reduce') assert.equal(material, 'none');
        else assert.match(material, /blur\([1-9]/u, 'workspace controls need a real backdrop filter');
      }
      if (value === 'reduce') {
        assert.equal(surface.blur, 'none');
        assert.deepEqual(surface.surfaces, [['none', 'none'], ['none', 'none']], 'solid stacked card and action');
      } else assert.match(surface.blur, /blur\(20px\)/u);
    }
    await window.webContents.executeJavaScript("document.getElementById('serviceTabOfficial').click()");
    for (const [name, value] of [['prefers-reduced-transparency', 'reduce'],
      ['prefers-contrast', 'more'], ['forced-colors', 'active']]) {
      await window.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [{ name, value }] });
      await window.webContents.executeJavaScript("document.getElementById('openCampusWorkspace').focus()");
      key(window, 'Tab');
      await waitFor(window, "document.activeElement.matches('.ws-tabs [aria-selected=true]:focus-visible')",
        'keyboard focus on the selected workspace tab');
      const selected = await window.webContents.executeJavaScript(`(() => {
        const tab = document.querySelector('.ws-tabs [aria-selected="true"]');
        const style = getComputedStyle(tab);
        return { selected: style.textDecorationLine, focused: style.outlineStyle, offset: style.outlineOffset };
      })()`);
      assert.equal(selected.selected, 'underline');
      assert.equal(selected.focused, 'solid');
      assert.ok(parseFloat(selected.offset) > 0);
      await window.webContents.executeJavaScript(`document.querySelector('#appsChips .chip[aria-pressed="true"]').focus()`);
      const chip = await window.webContents.executeJavaScript(`(() => {
        const style = getComputedStyle(document.activeElement);
        return { visible: document.activeElement.matches('.chip:focus-visible'),
          selected: style.textDecorationLine, other: getComputedStyle(document.querySelector('#appsChips .chip[aria-pressed="false"]')).textDecorationLine,
          outline: style.outlineStyle, offset: Number.parseFloat(style.outlineOffset) };
      })()`);
      assert.equal(chip.selected, 'underline');
      assert.equal(chip.other, 'none');
      assert.ok(chip.visible && chip.outline === 'solid' && chip.offset > 0, name + ': selected filter needs separate keyboard focus');
    }
    await window.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [] });
    await checkPageNavigation(window);
    process.stdout.write(`workspace search focus (${locale}): PASS (${rows.length} entry checks)\n`);
  } finally {
    if (!window.isDestroyed()) {
      if (window.webContents.debugger.isAttached()) window.webContents.debugger.detach();
      window.destroy();
    }
  }
}

main().then(() => app.quit(), error => {
  process.stderr.write(`${error.stack || error}\n`);
  app.exit(1);
});
