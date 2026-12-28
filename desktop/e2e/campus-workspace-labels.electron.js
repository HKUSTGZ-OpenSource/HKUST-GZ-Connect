'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { app, BrowserWindow, ipcMain, session } = require('electron');
const { CampusWorkspaceController } = require('../lib/browser/workspace/campus-workspace-controller');
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'hkust-workspace-labels-')));

async function main() {
  const { createT } = await import(pathToFileURL(path.join(__dirname, '../renderer/features/localization/index.mjs')));
  await app.whenReady();
  const browserSession = session.fromPartition('workspace-labels-fixture');
  for (const isolated of [session.defaultSession, browserSession]) {
    isolated.webRequest.onBeforeRequest((details, callback) => callback({ cancel: !details.url.startsWith('file:') }));
  }
  let locale = 'zh', reviewed = false;
  const commands = [], errors = [], evidence = [];
  const resources = [
    { id: 'synthetic-course', name: 'Synthetic Course', category: 'courses', route: 'campus', favorite: true, builtin: true, keywords: [], lastOpenedAt: 1 },
    { id: 'synthetic-tool', name: 'Synthetic Tool', category: 'tools', route: 'direct', favorite: true, builtin: true, keywords: [], lastOpenedAt: 2 },
    { id: 'synthetic-lab', name: 'Synthetic Lab', category: 'labs', route: 'campus', favorite: false, builtin: true, keywords: [], lastOpenedAt: null },
  ];
  let displayed = resources;
  let holdFavorite = false, finishFavorite;
  const controller = new CampusWorkspaceController({
    workspaceFile: path.join(__dirname, '../renderer/campus-workspace.html'),
    workspacePreload: path.join(__dirname, '../lib/browser/workspace/campus-workspace-preload.js'),
    getProfilePresentation: () => ({ schoolName: 'Synthetic School', unverified: !reviewed,
      bundledAssetKey: 'hkustgz-logo' }),
    getResources: () => displayed,
    getGroups: () => [
      { id: 'group_abcdefghijkl', name: 'Synthetic category', resourceIds: ['synthetic-course'] },
      { id: 'group_mnopqrstuvwx', name: 'Empty category', resourceIds: [] },
    ],
    getLocale: () => locale,
    onCommand: async command => {
      commands.push(command);
      if (command.command === 'toggle-favorite') {
        if (holdFavorite && command.resourceId === 'synthetic-course') {
          return new Promise(resolve => { finishFavorite = resolve; });
        }
        const site = resources.find(({ id }) => id === command.resourceId);
        site.favorite = !site.favorite;
      }
      return { ok: true };
    },
  });
  const window = new BrowserWindow({ width: 1040, height: 740, show: true, webPreferences: {
    session: browserSession, preload: controller.workspacePreload,
    sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false,
  } });
  controller.attach(window.webContents);
  window.webContents.on('console-message', event => { if (event.level === 'error') errors.push(event.message); });
  const emptyLayout = { schemaVersion: 1, revision: 0, placements: [], decks: [] };
  let layoutReads = 0;
  ipcMain.handle('get-card-board-layout', () => {
    layoutReads += 1;
    return { document: emptyLayout };
  });
  let stage = 'initial load';
  const run = async source => {
    try { return await window.webContents.executeJavaScript(source); }
    catch (error) { throw new Error(`${stage}: ${error.message}`); }
  };
  const wait = () => new Promise(resolve => setTimeout(resolve, 100));
  const repaint = async () => {
    controller.sendState(window.webContents);
    await wait();
    await run('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
  };
  const key = async keyCode => {
    window.focus(); window.webContents.focus();
    window.webContents.sendInputEvent({ type: 'keyDown', keyCode });
    if (keyCode === 'Return') window.webContents.sendInputEvent({ type: 'char', keyCode: '\r' });
    window.webContents.sendInputEvent({ type: 'keyUp', keyCode });
    await wait();
  };
  const output = process.env.HKUSTGZ_WORKSPACE_LABEL_SCREENSHOT_DIR;
  if (output) fs.mkdirSync(output, { recursive: true });
  await controller.load(window);
  assert.equal(await run(`(() => {
    const body = getComputedStyle(document.body);
    const accessible = matchMedia('(forced-colors: active), (prefers-contrast: more), (prefers-reduced-transparency: reduce)').matches;
    const [r, g, b] = body.backgroundColor.match(/[0-9]+/gu)?.map(Number) || [];
    return body.backgroundImage === 'none' && (accessible || (b >= 232 && b < g && g <= r && r - b <= 22));
  })()`), true, 'browser home shares the workspace canvas without artwork');
  assert.equal(await run("document.getElementById('workspaceCrest')?.hidden"), true, 'custom profiles have no reviewed school mark');
  await repaint();
  assert.equal(layoutReads, 1, 'both browser boards share the startup read');
  assert.equal(await run("document.getElementById('workspaceCrest').hidden"), true);
  reviewed = true;
  locale = 'en';
  await repaint();
  for (const width of [660, 760, 800, 840, 1040]) {
    window.setContentSize(width, 720);
    await wait();
    const metrics = await run(`(() => {
      const tabs = document.getElementById('primaryTabs');
      const buttons = document.querySelector('.primary-actions');
      const a = tabs.getBoundingClientRect(), b = buttons.getBoundingClientRect();
      const filter = node => getComputedStyle(node).backdropFilter;
      const controls = [tabs.querySelector('.active'), document.getElementById('openManage')];
      const supportsGlass = matchMedia('(prefers-reduced-transparency: no-preference)').matches
        && !matchMedia('(prefers-contrast: more), (forced-colors: active)').matches;
      return { glass: controls.every(button => supportsGlass ? filter(button).includes('blur(') : filter(button) === 'none'),
        mark: !document.getElementById('workspaceCrest').hidden,
        fits: tabs.scrollWidth <= tabs.clientWidth + 1 && buttons.scrollWidth <= buttons.clientWidth + 1,
        separate: a.right <= b.left + 1 || a.bottom <= b.top + 1 };
    })()`);
    assert.deepEqual(metrics, { glass: true, mark: true, fits: true, separate: true }, 'English navigation at ' + width);
  }
  stage = 'refresh and resize with an expanded category';
  assert.equal(await run('innerWidth'), 1040);
  const reads = layoutReads;
  await run(`const fixtureDetail = (() => {
    const host = document.getElementById('workspacePersonalBoardHost');
    const more = host.querySelector('.cb-card-more');
    more.focus(); more.click();
    const modal = host.querySelector('dialog[open]');
    const star = modal.querySelector('.resource-favorite');
    star.focus();
    return { modal, star, grid: host.querySelector('[data-card-board]') };
  })()`);
  controller.sendState(window.webContents);
  await wait();
  assert.equal(layoutReads, reads, 'an unchanged workspace should not fetch the layout');
  assert.equal(await run('fixtureDetail.grid.isConnected'), true);
  window.setContentSize(660, 720);
  await wait();
  assert.equal(await run('innerWidth'), 660);
  assert.equal(await run('fixtureDetail.modal.open && fixtureDetail.star === document.activeElement'), true);
  await key('Escape');
  assert.equal(await run("document.activeElement.matches('#workspacePersonalBoardHost .cb-card-more')"), true);
  await run(`document.getElementById('primaryCatalog').click()`); await wait();
  const catalogStar = '#workspaceCatalogBoardHost [data-card-resource-id="synthetic-course"] .resource-favorite';
  await run(`document.querySelector('${catalogStar}').focus()`);
  displayed = resources.map(site => ({ ...site, favorite: false }));
  controller.sendState(window.webContents);
  await wait();
  assert.equal(await run(`document.activeElement.matches('${catalogStar}[aria-pressed="false"]')`), true);
  await run(`document.getElementById('primaryRecent').click();
    document.querySelector('#serviceViewGrid .resource-star').focus()`);
  displayed = resources.map(site => ({ ...site, lastOpenedAt: site.lastOpenedAt && 5 - site.lastOpenedAt }));
  controller.sendState(window.webContents);
  await wait();
  assert.equal(await run(`document.activeElement.matches('#serviceViewGrid [data-resource-id="synthetic-tool"] .resource-star')`), true);
  await run(`document.getElementById('primaryCatalog').click();
    document.querySelector('#workspaceCatalogBoardHost .cb-card-more').click()`);
  assert.equal(await run("!!document.querySelector('.cb-overlay[open]')"), true);
  displayed = resources.slice(1);
  await repaint();
  assert.equal(await run("!!document.querySelector('.cb-overlay[open]')"), false,
    'a removed resource retires the old detail even when the layout revision is unchanged');
  stage = 'only the category list scrolls, including at high zoom';
  displayed = Array.from({ length: 30 }, (_, i) => ({ ...resources[0], id: 'course-' + i }));
  await repaint();
  await run("document.querySelector('#workspaceCatalogBoardHost .cb-card-more').click()");
  for (const [width, height, zoom] of [[1040, 740, 1], [440, 740, 1.25], [660, 480, 1.25]]) {
    window.setContentSize(width, height);
    window.webContents.setZoomFactor(zoom); await wait();
    const geometry = await run(`(() => {
      const dialog = document.querySelector('.cb-overlay[open]');
      const list = dialog.querySelector('.cb-overlay-body');
      list.scrollTop = list.scrollHeight;
      dialog.scrollTop = dialog.scrollHeight;
      const bounds = dialog.getBoundingClientRect();
      const pinned = ['.cb-overlay-title', '.cb-overlay-close'].every(selector => {
        const rect = dialog.querySelector(selector).getBoundingClientRect();
        return rect.top >= bounds.top && rect.left >= bounds.left && rect.right <= bounds.right && rect.bottom <= bounds.bottom;
      });
      return { width: innerWidth, outerScroll: dialog.scrollTop, listScroll: list.scrollTop, pinned };
    })()`);
    assert.ok(Math.abs(geometry.width - width / zoom) <= 1);
    assert.equal(geometry.outerScroll, 0, 'the dialog itself should not scroll');
    assert.ok(geometry.listScroll > 0 && geometry.pinned);
  }
  await key('Escape');
  displayed = resources;
  reviewed = false;
  await wait();
  for (const [sequence, nextLocale] of ['zh', 'en', 'zh'].entries()) {
    locale = nextLocale;
    await repaint();
    for (const [size, width, height, zoom] of [
      ['narrow', 660, 720, 1], ['standard', 1040, 740, 1],
      ['wide', 1400, 900, 1], ['zoom125', 1000, 760, 1.25],
    ]) {
      window.setContentSize(width, height);
      window.webContents.setZoomFactor(zoom); await wait();
      for (const primary of ['workspace', 'catalog']) {
        stage = `${sequence}-${locale}-${primary}-${size}`;
        const host = primary === 'catalog' ? 'workspaceCatalogBoardHost' : 'workspacePersonalBoardHost';
        await run(`document.querySelector('[data-primary-view="${primary}"]').click()`); await wait();
        const snapshot = await run(`(() => {
          const host = document.getElementById('${host}');
          return { lang: document.documentElement.lang, width: innerWidth,
            overflow: document.documentElement.scrollWidth > innerWidth,
            more: [...host.querySelectorAll('.cb-card-more')].map(button => {
              const card = button.closest('.cb-card'), rect = button.getBoundingClientRect();
              return { text: button.textContent, aria: button.getAttribute('aria-label'),
                title: card.querySelector('.cb-card-title').textContent,
                resources: [...card.querySelectorAll('[data-card-resource-id]')].map(el => el.dataset.cardResourceId),
                fits: rect.right <= card.getBoundingClientRect().right && button.scrollWidth <= button.clientWidth };
            }),
            emptyMore: host.querySelector('[data-card-ref-id="group_mnopqrstuvwx"] .cb-card-more') !== null,
          };
        })()`);
        const label = `${sequence}-${locale}-${primary}-${size}`;
        if (output) {
          const image = await window.webContents.capturePage();
          assert.equal(image.isEmpty(), false, `${label}: missing screenshot surface`);
          fs.writeFileSync(path.join(output, `${label}.png`), image.toPNG());
        }
        assert.ok(snapshot.more.length > 0);
        assert.equal(snapshot.lang, locale === 'en' ? 'en' : 'zh-CN');
        assert.ok(Math.abs(snapshot.width - width / zoom) <= 1);
        assert.equal(snapshot.overflow, false);
        assert.equal(snapshot.emptyMore, false);
        for (const more of snapshot.more) {
          assert.equal(more.text, createT(locale)('workspace.more'), `${label}: actual Workspace adapter must localize More`);
          assert.equal(more.aria, locale === 'en' ? `Show every site in ${more.title}` : `查看 ${more.title} 全部网站`);
          assert.equal(more.fits, true, `${label}: More label overflow`);
        }
        await run(`document.querySelector('#${host} .cb-card-tab').focus()`); await key('Tab');
        assert.equal(await run(`document.activeElement.matches('#${host} .cb-card-more')`), true);
        assert.equal(await run(`(() => { const s=getComputedStyle(document.activeElement); return (s.outlineStyle!=='none' && parseFloat(s.outlineWidth)>0)||s.boxShadow!=='none'; })()`), true);
        await key('Return');
        const overlay = await run(`(() => { const dialog=document.querySelector('#${host} .cb-overlay[open]');
          return { name:dialog?.getAttribute('aria-label'), sites:[...dialog.querySelectorAll('[data-card-resource-id]')].map(el=>el.dataset.cardResourceId),
            close:dialog.querySelector('.cb-overlay-close').getAttribute('aria-label'), closeFocused:document.activeElement.matches('.cb-overlay-close') }; })()`);
        assert.equal(overlay.name, snapshot.more[0].title);
        assert.deepEqual(overlay.sites, snapshot.more[0].resources);
        assert.equal(overlay.close, locale === 'en' ? 'Close' : '关闭');
        assert.equal(overlay.closeFocused, true);
        await key('Escape');
        assert.equal(await run(`document.activeElement.matches('#${host} .cb-card-more')`), true);
        await run(`document.querySelector('[data-primary-view="${primary}"]').focus()`);
        await repaint();
        assert.equal(await run(`document.activeElement.dataset.primaryView`), primary);
        await run(`document.getElementById('openManage').click()`);
        assert.equal(await run(`document.querySelector('#${host} [data-card-board]').dataset.editing`), 'true');
        assert.equal(await run(`document.querySelectorAll('#${host} .cb-card-more').length`), 0);
        await run(`document.querySelector('#${primary === 'catalog' ? 'workspaceCatalogEditToolbar' : 'workspacePersonalEditToolbar'} [data-board-action="cancel"]').click()`);
        evidence.push({ label, ...snapshot, overlay });
      }
    }
  }
  window.webContents.debugger.attach('1.3');
  await window.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-motion', value: 'reduce' },
      { name: 'prefers-reduced-transparency', value: 'reduce' }],
  });
  assert.equal(await run(`matchMedia('(prefers-reduced-motion: reduce)').matches`), true);
  assert.equal(await run(`['.primary-navigation', '.primary-tabs .active', '#openManage'].every(selector => {
    const style = getComputedStyle(document.querySelector(selector));
    return style.backdropFilter === 'none' && style.backgroundImage === 'none';
  })`), true, 'reduced transparency removes glass from browser home');
  for (const nextLocale of ['en', 'zh']) {
    locale = nextLocale; await repaint();
    for (const primary of ['workspace', 'catalog']) {
      stage = `reduced-motion-${locale}-${primary}`;
      const host = primary === 'catalog' ? 'workspaceCatalogBoardHost' : 'workspacePersonalBoardHost';
      await run(`document.querySelector('[data-primary-view="${primary}"]').click()`);
      // The visible board remeasures after a view switch. Focus the live button.
      await run('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
      await run(`document.querySelector('#${host} .cb-card-more').focus()`);
      await key('Return');
      assert.equal(await run(`!!document.querySelector('#${host} .cb-overlay[open]')`), true, stage);
      await key('Escape');
    }
    stage = `reduced-motion-search-${locale}`;
    assert.equal(controller.focus(window.webContents, 'search', 'synthetic'), true);
    // A matching personal category takes priority over site results.
    await wait();
    assert.equal(await run("document.getElementById('searchScreen').hidden"), true);
    assert.equal(controller.focus(window.webContents, 'search', 'synthetic co'), true);
    await wait();
    assert.equal(await run("document.getElementById('searchPager').getAttribute('aria-label')"),
      locale === 'en' ? 'Search result pages' : '搜索结果页码');
    assert.equal(await run("getComputedStyle(document.querySelector('#searchGrid .resource-item')).animationName"), 'none');
    assert.equal(await run("document.activeElement.closest('[data-resource-id]')?.dataset.resourceId"), 'synthetic-course');
    await key('Return');
    await key('Tab');
    assert.equal(await run("document.activeElement.matches('#searchGrid .resource-star')"), true);
    await key('Return');
    assert.equal(await run("document.activeElement.matches('#searchGrid .resource-star')"), true,
      'favorite mutation keeps keyboard focus on the same star after refresh');
    assert.equal(await run("document.activeElement.classList.contains('active')"), resources[0].favorite);
    await key('Escape');
    assert.equal(await run('document.activeElement.id'), 'primaryWorkspace');
  }
  stage = 'search reorder, removal, and modal ownership';
  displayed = resources.map(site => ({ ...site, keywords: ['sample'] }));
  await repaint();
  assert.equal(controller.focus(window.webContents, 'search', 'sample'), true);
  await wait();
  const focused = "document.activeElement.closest('[data-resource-id]')?.dataset.resourceId";
  assert.equal(await run(focused), 'synthetic-course');
  holdFavorite = true;
  await key('Tab');
  await key('Return');
  await key('Return');
  await repaint();
  await key('Space');
  assert.equal(commands.length, 5, 'a pending favorite cannot be toggled twice, even across a refresh');
  assert.equal(await run("document.activeElement.getAttribute('aria-disabled')"), 'true');
  finishFavorite({ ok: false, error: 'Synthetic rejection' });
  await wait();
  assert.equal(await run("document.activeElement.hasAttribute('aria-disabled')"), false);
  await key('Space');
  assert.equal(commands.length, 6, 'a failed request permits retry by keyboard');
  await key('Tab');
  assert.equal(await run(focused), 'synthetic-tool');
  finishFavorite({ ok: true });
  holdFavorite = false;
  await wait();
  assert.equal(await run(focused), 'synthetic-tool', 'completing the save must not steal focus');
  await key('Up');
  displayed.reverse();
  await repaint();
  assert.equal(await run(focused), 'synthetic-course');
  assert.equal(await run("document.activeElement === document.querySelectorAll('#searchGrid .resource-open')[2]"), true);
  displayed.pop();
  await repaint();
  assert.equal(await run('document.activeElement.id'), 'clearWorkspaceSearch');
  await key('Down');
  assert.equal(await run(focused), 'synthetic-lab');
  await run("document.getElementById('groupDialog').showModal()");
  await key('Escape');
  assert.equal(await run("document.getElementById('groupDialog').open"), false);
  assert.equal(await run("document.getElementById('searchScreen').hidden"), false);
  displayed = resources;
  await repaint();
  assert.equal(await run('document.activeElement.id'), 'clearWorkspaceFilter');
  await key('Escape');
  await run("document.getElementById('primaryCatalog').click()"); await wait();
  await run(`document.querySelector('#workspaceCatalogBoardHost .resource-favorite').click()`); await wait();
  assert.deepEqual(commands.map(({ command }) => command), [
    'open-resource', 'toggle-favorite', 'open-resource', 'toggle-favorite',
    'toggle-favorite', 'toggle-favorite', 'toggle-favorite',
  ]);
  assert.ok(commands.slice(0, 6).every(({ resourceId }) => resourceId === 'synthetic-course'));

  stage = 'one pending favorite across search, recent and cards';
  const before = commands.length;
  const click = async selector => {
    await run(`document.querySelector('${selector}').click()`);
    await wait();
    return commands.length - before;
  };
  const courseCard = '#workspaceCatalogBoardHost [data-card-resource-id="synthetic-course"] .resource-favorite';
  holdFavorite = true;
  assert.equal(controller.focus(window.webContents, 'search', 'synthetic co'), true);
  await wait();
  const calls = [await click('#searchGrid .resource-star')];
  await repaint();
  calls.push(await click('#searchGrid .resource-star'));
  await key('Escape');
  await click('#primaryRecent');
  calls.push(await click('#serviceViewGrid [data-resource-id="synthetic-course"] .resource-star'));
  await click('#primaryCatalog');
  calls.push(await click(courseCard));
  assert.deepEqual(calls, [1, 1, 1, 1], 'the same favorite stays pending across workspace views');
  assert.equal(await click('#workspaceCatalogBoardHost [data-card-resource-id="synthetic-tool"] .resource-favorite'), 2);
  assert.equal(commands.at(-1).resourceId, 'synthetic-tool', 'another site can save independently');
  assert.equal(await click(courseCard), 2, 'another save cannot release the pending site');
  finishFavorite({ ok: false, error: 'Synthetic rejection' });
  holdFavorite = false;
  await wait();
  assert.equal(await click(courseCard), 3, 'a different view can retry a failed favorite');
  assert.equal(commands.at(-1).resourceId, 'synthetic-course');
  assert.deepEqual(errors, []);
  if (output) fs.writeFileSync(path.join(output, 'receipt.json'), JSON.stringify({ evidence, commands, errors }, null, 2));
  window.webContents.debugger.detach();
  ipcMain.removeHandler('get-card-board-layout');
  window.destroy();
  process.stdout.write(`workspace labels: PASS (${evidence.length} layouts, zh/en/zh, keyboard, existing aria/focus, reduced motion)\n`);
  app.quit();
}

main().catch(error => { process.stderr.write(`${error.stack || error.message}\n`); app.exit(1); });
