'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const rendererDir = path.join(__dirname, '..', '..', '..', 'renderer');
const html = fs.readFileSync(path.join(rendererDir, 'index.html'), 'utf8');
const { parseScriptEntries } = require('../../../scripts/renderer-html-entrypoints');
const scriptEntries = parseScriptEntries(html,'renderer/index.html');
const scriptIndex = file => scriptEntries.findIndex(entry =>
  entry.file === path.posix.normalize(path.posix.join('renderer',file)));
const css = fs.readFileSync(path.join(rendererDir, 'styles.css'), 'utf8')
  + fs.readFileSync(path.join(rendererDir, 'features/campus-data/view.css'), 'utf8')
  + fs.readFileSync(path.join(rendererDir, 'features/service-workspace/view.css'), 'utf8');
const appJs = fs.readFileSync(path.join(rendererDir, 'app.js'), 'utf8');
const controlStateJs = fs.readFileSync(path.join(rendererDir, 'features/control-state/index.mjs'), 'utf8');
const controlStateViewJs = fs.readFileSync(path.join(rendererDir, 'features/control-state/view.mjs'), 'utf8');
const resourceActionsJs = fs.readFileSync(path.join(rendererDir, 'features/resource-actions/index.mjs'), 'utf8');
const shellNavigationJs = fs.readFileSync(path.join(rendererDir, 'features/shell-navigation/index.mjs'), 'utf8');
const connectionOverviewJs = fs.readFileSync(
  path.join(rendererDir, 'features/connection-overview/index.mjs'), 'utf8',
);
const updateNoticesJs = fs.readFileSync(
  path.join(rendererDir, 'features/update-notices/index.mjs'), 'utf8',
);
const accountJs = fs.readFileSync(path.join(rendererDir, 'features/account/index.mjs'), 'utf8');
const categoryStacksJs = fs.readFileSync(path.join(rendererDir, 'components/card-board/control-board.mjs'), 'utf8');
const serviceWorkspaceJs = fs.readFileSync(path.join(rendererDir, 'features/service-workspace/index.mjs'), 'utf8')
  + fs.readFileSync(path.join(rendererDir, 'features/service-workspace/view.mjs'), 'utf8');
const campusDataModulesJs = fs.readFileSync(path.join(rendererDir, 'features/campus-data/controller.mjs'), 'utf8')
  + fs.readFileSync(path.join(rendererDir, 'features/campus-data/calendar-view.mjs'), 'utf8');
const campusDataModules = require(path.join(rendererDir, 'features/campus-data/index.mjs'));
const usabilityControllerJs = fs.readFileSync(path.join(rendererDir, 'features/usability/index.mjs'), 'utf8');

test('login fields keep native keyboard and password-manager semantics', () => {
  assert.match(html, /id="lgUser"[^>]*name="username"/);
  assert.match(html, /id="lgUser"[^>]*autocomplete="username"/);
  assert.match(html, /id="lgPass"[^>]*name="password"/);
  assert.match(html, /id="lgPass"[^>]*type="password"/);
  assert.match(html, /id="lgPass"[^>]*autocomplete="current-password"/);
  assert.doesNotMatch(html, /id="lgPass"[^>]*(?:disabled|readonly)/);
  assert.match(css, /\.inp\s*\{[^}]*-webkit-user-select:\s*text/);
  assert.equal(scriptIndex('../lib/browser/auth/login-flow.js'), -1);
  assert.match(appJs, /accountFeature\?\.renderStatus\(snapshot\)/);
  assert.match(accountJs, /import \{ evaluateLoginProgress \} from '\.\/model\.mjs'/);
  assert.match(appJs, /controlBoard\.render/u);
  assert.match(appJs, /rendererFeatures\.mount\('resource-actions'/u);
  assert.doesNotMatch(appJs, /function evaluateLoginProgress\(/);
  assert.doesNotMatch(appJs, /function visibleResources\(|function routeLabel\(/);
  assert.doesNotMatch(appJs, /saved\.ok[\s\S]{0,180}lgPass'\)\.value\s*=\s*''[\s\S]{0,80}show\('dash'\)/);
});

test('the unused resource-view helper is retired from Renderer and its legacy authority', () => {
  const desktop = path.dirname(rendererDir);
  const retired = 'lib/resources/presentation/resource-view.js';
  const registry = require('../../../scripts/renderer-feature-registry.json');
  const { RENDERER_SHARED_SOURCES } = require('../../../scripts/check-architecture');
  assert.equal(scriptIndex(`../${retired}`), -1);
  assert.equal(fs.existsSync(path.join(desktop, retired)), false);
  assert.equal(Object.hasOwn(registry.legacyGlobals, retired), false);
  assert.equal(RENDERER_SHARED_SOURCES.includes(retired), false);
});

test('login owns a modular bilingual School selector with an explicit unreviewed confirmation', () => {
  assert.match(html, /id="schoolProfileSelect"/u);
  assert.match(html, /id="customGatewayConfirmation"[^>]*hidden/u);
  assert.match(html, /id="confirmCustomGateway"/u);
  assert.match(html, /class="gateway-warning"/u);
  const selectorScript = scriptIndex('school-profile-selector.js');
  const appScript = scriptIndex('app.js');
  assert.equal(selectorScript, -1);
  assert.equal(appScript, 0);
  assert.equal(scriptEntries.length, 1);
  assert.match(appJs, /rendererFeatures\.mount\('school-selector',/u);
  assert.doesNotMatch(appJs, /window\.schoolProfileSelector/u);
  assert.match(css, /@media\s*\(max-width:\s*459px\)/u);
  assert.match(accountJs, /expectedProfileId: expectedProfileId|expectedProfileId \}/u);
  assert.doesNotMatch(appJs, /getElementById\(['"]schoolProfileSelect|addEventListener\(['"](?:change|click)['"][^\n]*(?:probe|confirm)CustomGateway/u,
    'School onboarding interaction belongs to its owner; bootstrap only injects capabilities');
});

test('Control Tower owns a modular Integration Center instead of scattered secret copy buttons', () => {
  assert.match(html, /id="integrationList"/u);
  assert.match(html, /id="integrationDialog"/u);
  assert.match(html, /id="confirmIntegration"/u);
  assert.doesNotMatch(html, /data-copy="(?:pac|clash|ssh)"/u);
  assert.equal(scriptIndex('integration-center.js'), -1);
  assert.match(appJs, /\['auth-challenge', 'integration-center'\]\.forEach\(id => rendererFeatures.mount\(id/);
  assert.doesNotMatch(appJs, /prepareIntegration|confirmIntegration|listIntegrations/u);
});

test('dashboard separates connection, personal Campus Workspace, advanced tower, and settings', () => {
  assert.match(html, /data-page="connect"/);
  assert.match(html, /data-page="browser"/);
  assert.doesNotMatch(html, /data-page="notif"/);
  assert.match(html, /id="openCampusWorkspace"/u);
  assert.match(appJs, /openCampusWorkspace[\s\S]*openCampusBrowser/u);
  assert.doesNotMatch(appJs, /manageResources[\s\S]*openBookmarkManager/u);
  assert.match(html, /id="manageResources"/u);
  assert.match(html, /id="connectCardBoardHost"/u);
  assert.match(categoryStacksJs, /toggleEdit/u);
  assert.match(html, /id="notificationDrawer"[^>]*role="dialog"/u);
  assert.match(html, /id="openNotificationDrawer"/u);
  assert.doesNotMatch(html, /custom-url-details|legacyResourceManager|id="resourceDialog"/u,
    'the retired quick-URL area and legacy website manager are gone');
});

test('Connection keeps student essentials visible and progressively discloses network diagnostics', () => {
  assert.match(html, /id="currentNetworkExit"/u);
  assert.match(html, /id="networkPathDetails"[^>]*class="network-path-details"/u);
  assert.match(html, /class="connection-layout connection-overview"/u);
  assert.match(html, /data-i18n="connect\.networkPathAction"/u);
  assert.match(html, /data-i18n="stats\.connections">正在使用校园隧道的应用/u);
  assert.match(html, /id="latencyHint"[^>]*data-i18n="connect\.latencyEmpty"/u);
  const overviewCss = fs.readFileSync(path.join(rendererDir, 'features/connection-overview/view.css'), 'utf8');
  assert.match(overviewCss, /:where\(\.connection-overview\) \.latency-metric\.is-empty \.latency-sparkline\s*\{[^}]*display:\s*none/u);
});

test('connection detail rendering belongs to the existing owner while App retains orchestration', () => {
  assert.match(appJs, /rendererFeatures\.mount\('connection-overview'/u);
  assert.match(appJs, /connectionOverviewFeature\?\.renderStatus\(snapshot, translate\)/u);
  assert.match(appJs, /connectionOverviewFeature\?\.renderTelemetry\(telemetry, translate\)/u);
  assert.doesNotMatch(appJs, /\b(?:connectedAt|durTimer|fmtDur|startDur|stopDur|dnsModeLabel)\b/u,
    'duration state, ticker and DNS display formatting have one Renderer owner');
  assert.doesNotMatch(appJs, /\$\('(stDur|stDns|stPing|stConn|appList|appsCard|statGrid|latencyMetric|latencyHint)'\)/u,
    'connection detail DOM is projected by the existing feature');
  assert.match(controlStateViewJs, /if \(typeof snapshot\.locale === 'string'\) applyLocale\(snapshot\.locale\)/u,
    'the control-state owner applies the effective locale before status consumers');
  assert.match(controlStateJs, /view\.applyLocale\(model\.localeForRead\(read, snapshot\)\)[\s\S]*resources\.publishState/u,
    'full-state resource projection uses the accepted translator');
  assert.match(accountJs, /listen\(\$\('power'\), 'click'/u,
    'the connection command belongs to the account owner');
  assert.match(connectionOverviewJs, /power\.classList\.toggle\('on', state\.connected\)/u,
    'the control card status is projected by the connection owner');
  assert.match(appJs, /rendererFeatures\.mount\('notifications'/u,
    'notification content and drawer use one registered owner');
  assert.match(appJs, /notificationsFeature\?\.renderStatus\(snapshot\)/u);
  assert.doesNotMatch(appJs, /window\.(?:notificationView|notificationDrawer)/u);
  assert.match(appJs, /accountFeature\?\.renderStatus\(snapshot\)/u,
    'App routes status to the account owner');
  assert.match(shellNavigationJs, /document\.querySelectorAll\('\.nav'\)\.forEach/u,
    'navigation stays in its registered shell owner');
});

test('Campus Workspace exposes plain-language actions without a nested surface shell', () => {
  const launch = html.match(/<button id="openCampusWorkspace"[^>]*>([\s\S]*?)<\/button>/u)?.[1];
  assert.match(launch, /<svg[^>]+aria-hidden="true"[^>]*>[\s\S]*<\/svg>/u);
  assert.match(launch, /<span data-i18n="browser\.openWindow">打开校园浏览器<\/span>/u);
  assert.match(html, /id="addWebsite"[^>]*data-i18n="browser\.addWebsite"[^>]*>添加网站</u);
  assert.match(html, /id="manageResources"[^>]*data-i18n="resources\.manage"[^>]*>整理分类与网站</u);
  assert.match(html, /id="createCategory"[^>]*data-i18n="browser\.addCategory"/u);
  assert.match(html, /class="ptoolbar"/u);
  assert.doesNotMatch(html, /class="quick-card category-workspace"/u,
    'Campus Workspace must not wrap Card Board in another large white card');
});

test('Campus Workspace data modules use isolated state projections without portal credentials', () => {
  for (const id of ['moduleSchedule', 'moduleLoans', 'moduleNews', 'scheduleBody', 'loansBody', 'newsBody']) {
    assert.match(html, new RegExp(`id="${id}"`, 'u'));
  }
  assert.match(html, /<script type="module" src="app\.js"><\/script>/u);
  assert.ok(appJs.includes("import { createRendererFeatures } from './features/feature-host/index.mjs'"));
  assert.ok(appJs.includes("rendererFeatures.mount('campus-data', {"));
  assert.ok(!appJs.includes('campusDataFeature.start()'));
  assert.doesNotMatch(html, /src="campus-data-modules\.js"/u);
  assert.doesNotMatch(appJs, /window\.campusDataModules/u);
  assert.match(campusDataModulesJs, /not-authenticated/u);
  assert.match(campusDataModulesJs, /source-unavailable/u);
  assert.match(campusDataModulesJs, /session-expired/u);
  assert.match(html, /class="official-main-deck"[^>]*id="officialMainDeck"/u);
  assert.match(html, /id="officialCatalogDialog"/u);
  assert.match(html, /id="officialFavoriteDialog"/u);
  assert.equal(scriptIndex('official-favorite-dialog.js'),-1);
  assert.match(serviceWorkspaceJs, /const APPS_PAGE_SIZE = 12/u);
  assert.match(serviceWorkspaceJs, /const DESK_PAGE_SIZE = 6/u);
  assert.match(serviceWorkspaceJs, /renderPager/u);
  assert.match(serviceWorkspaceJs, /mainCardHtml/u);
  assert.match(serviceWorkspaceJs, /officialFront/u);
  assert.match(serviceWorkspaceJs, /id="\$\{region\}Pager"/u);
  assert.match(serviceWorkspaceJs, /data-favorite-entry/u);
  assert.match(serviceWorkspaceJs, /openExpanded/u);
  assert.doesNotMatch(serviceWorkspaceJs, /routeBadge|orow-route/u);
  assert.doesNotMatch(serviceWorkspaceJs, /appsShowAll|deskShowAll/u);
  assert.match(css, /\.portal-page\[aria-current="page"\]::after/u);
  assert.match(css, /\.official-main-card\.is-back/u);
  assert.match(css, /\.official-main-card\.is-front/u);
  assert.match(css, /@media\s*\(min-width:\s*980px\)[\s\S]*\.official-main-deck[\s\S]*grid-template-columns:\s*minmax\(0,\s*1fr\)\s+minmax\(0,\s*1fr\)/u);
  assert.match(css, /@keyframes official-card-draw/u);
  assert.match(css, /\.orow-list-apps\s*\{[^}]*repeat\(2,/u);
  assert.doesNotMatch(css, /\.orow-list-apps\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)/u);
  assert.match(css, /\.official-expanded-list/u);
  assert.match(css, /\.orow-favorite\.active/u);
  assert.match(css, /\.official-main-card-body \.orow-list\s*\{[^}]*min-height:\s*288px/u);
  assert.match(html, /class="module module-schedule" id="moduleSchedule"/u);
  assert.match(html, /id="scheduleRefresh"[^>]*data-i18n="workspace\.scheduleRefresh"/u);
  assert.match(campusDataModulesJs, /week-table/u);
  assert.match(campusDataModulesJs, /SCHEDULE_AUTO_REFRESH_MS\s*=\s*24\s*\*\s*60\s*\*\s*60\s*\*\s*1_000/u);
  assert.match(campusDataModulesJs, /api\.refreshCampusSchedule/u);
  assert.match(css, /\.module-refresh\s*\{/u);
  assert.match(css, /\.module-schedule\s*\{[^}]*grid-column:\s*1\s*\/\s*-1/u);
  assert.match(css, /\.week-scroll\s*\{[^}]*overflow-x:\s*hidden/u);
  assert.match(css, /\.week-table\s*\{[^}]*min-width:\s*0/u);
  assert.match(css, /\.week-table\.is-mini\s+\.week-body\s*\{[^}]*grid-template-columns:\s*0 repeat\(7, minmax\(0, 1fr\)\)/u);
  assert.doesNotMatch(campusDataModulesJs, /style="/u);
  assert.doesNotMatch(campusDataModulesJs, /cookie|password|localStorage/iu);
  assert.match(appJs, /campusDataFeature\?\.ensureLoaded/u);
  assert.ok(appJs.includes("rendererFeatures.mount('official-favorites', {"));
  assert.ok(!appJs.includes('favoriteDialogFeature.start()'));
  assert.match(appJs, /serviceWorkspace\?\.setTab\('personal'/u);
  assert.match(categoryStacksJs, /personalCategoryPager/u);
  assert.match(categoryStacksJs, /autoStack:\s*true/u);
  assert.match(shellNavigationJs, /listen\(target, 'focus'[^]*ensureCampusData\(\)/u);
  assert.match(appJs, /ensureCampusData: \(\) => campusDataFeature\?\.ensureLoaded\(\)/u);
});

test('weekly timetable maps Monday through Sunday into bounded two-hour course slots', () => {
  const now = new Date(2026, 8, 2, 12, 0, 0).getTime();
  const range = campusDataModules.weekRange(now);
  assert.equal(new Date(range.start).getDay(), 1);
  assert.equal(range.days.length, 7);
  assert.equal(new Date(range.days[6]).getDay(), 0);
  const tuesdayStart = new Date(2026, 8, 1, 9, 0, 0).getTime();
  const fridayStart = new Date(2026, 8, 4, 14, 0, 0).getTime();
  const model = campusDataModules.scheduleWeekModel([
    { title: 'Seminar', startsAt: tuesdayStart, endsAt: tuesdayStart + 2 * 3_600_000 },
    { title: 'Lab', startsAt: fridayStart, endsAt: fridayStart + 2 * 3_600_000 },
    { title: 'Next week', startsAt: range.end + 3_600_000, endsAt: range.end + 7_200_000 },
  ], now);
  assert.deepEqual(model.events.map(({ day, slot, span }) => ({ day, slot, span })), [
    { day: 1, slot: 0, span: 2 },
    { day: 4, slot: 3, span: 1 },
  ]);
});

test('dashboard usability layer keeps status shortcuts feedback and recovery outside Main', () => {
  assert.match(html, /id="navConnectionState"/u);
  assert.match(html, /id="globalToast"[^>]*aria-live="polite"/u);
  assert.equal(scriptIndex('usability-controller.js'), -1);
  assert.match(appJs, /rendererFeatures\.mount\('usability',/u);
  assert.match(usabilityControllerJs, /PAGE_SHORTCUTS/u);
  assert.match(usabilityControllerJs, /event\.key\.toLowerCase\(\) === 'k'/u);
  assert.match(serviceWorkspaceJs, /ArrowLeft[\s\S]*ArrowRight[\s\S]*Home[\s\S]*End/u);
  assert.match(serviceWorkspaceJs, /plainField[\s\S]*entry\?\.\[plainField\]/u);
  assert.doesNotMatch(appJs, /addEventListener\('keydown'[\s\S]*PAGE_SHORTCUTS/u,
    'global shortcuts belong to the usability module');
});

test('personal categories drive the card board with ID-only resource actions', () => {
  for (const id of ['resourceSearch', 'campusResources', 'connectCardBoardHost']) {
    assert.match(html, new RegExp(`id="${id}"`, 'u'));
  }
  assert.doesNotMatch(html, /id="resourceView"|id="resourceViewChips"|id="categoryModeCatalog"/u,
    'the hidden legacy view controls and source tabs are gone');
  assert.match(resourceActionsJs, /api\.openResource\(selected\.id\)/u);
  assert.match(resourceActionsJs, /api\.toggleResourceFavorite\(resource\.id\)/u);
  assert.doesNotMatch(resourceActionsJs, /openCampusBrowser\(\{\s*url:\s*selected\.url/u);
  assert.match(html, /class="card-board-mount"/u);
  assert.match(categoryStacksJs, /officialCategoryProjection/u);
  assert.match(categoryStacksJs, /personalCategoryProjection/u);
  assert.match(categoryStacksJs, /cardBoardController\.create/u);
  assert.match(appJs, /getCardBoardLayout/u);
  assert.match(appJs, /commitCardBoardLayout/u);
  assert.equal(scriptIndex('campus-workspace-model.js'), -1);
  for (const file of ['card-board-model', 'card-board-icons', 'card-board-view', 'card-board-drag',
    'card-board-adapter', 'card-board-motion', 'card-board-controller']) {
    assert.equal(scriptIndex('components/card-board/' + file + '.js'), -1);
  }
  assert.equal(scriptIndex('campus-category-stacks.js'), -1);
  assert.ok(appJs.includes("from './components/card-board/index.mjs'"));
  assert.match(appJs, /rendererFeatures[.]mount\('card-board',/u);
  assert.doesNotMatch(appJs, /window[.](?:campusCategoryStacks|cardBoardIcons|cardBoardMotion)/u);
  assert.equal(scriptIndex('group-dialog.js'), -1);
  assert.ok(appJs.includes("rendererFeatures.mount('category-dialog',"));
  assert.doesNotMatch(appJs, /window[.]categoryGroupDialog/u);
  assert.equal(scriptIndex('campus-service-workspace.js'), -1);
  assert.equal(scriptIndex('campus-search-presenter.js'), -1);
  assert.match(appJs, /rendererFeatures[.]mount\('service-workspace',/u);
  assert.doesNotMatch(appJs, /window[.](?:campusServiceWorkspace|campusSearchPresenter)/u);
});

test('control panel has responsive wide and compact layout rules', () => {
  assert.match(css, /@media\s*\(max-width:\s*459px\)/);
  assert.match(css, /@media\s*\(max-width:\s*359px\)[\s\S]*\.resource-grid[^}]*grid-template-columns:\s*1fr/u);
  assert.match(css, /\.resource-grid\s*\{[^}]*grid-template-columns:\s*repeat\(2,/u);
  assert.doesNotMatch(css, /data-resource-layout=/u,
    'the retired resource layout modes must not linger in the shell stylesheet');
  assert.match(css, /\.page\[data-page="connect"\][^{]*\{/);
  assert.match(shellNavigationJs, /const content = document\.querySelector\('\.content'\)[\s\S]{0,220}content\.scrollTop\s*=\s*0/u);
});

test('Control Tower distinguishes a committed save from a failed reconnect', () => {
  const owner = fs.readFileSync(path.join(rendererDir, 'features/control-tower/index.mjs'), 'utf8');
  assert.match(appJs, /rendererFeatures\.mount\('control-tower', \{/u);
  assert.match(owner, /outcome === 'saved_reconnect_failed'/u);
  assert.match(owner, /`\$\{translate\('tower\.saved'\)\} · \$\{result\.warning/u);
});

test('Campus Browser chrome keeps the minimum task set and exposes app settings', () => {
  const browserHtml = fs.readFileSync(path.join(rendererDir, 'campus-browser.html'), 'utf8');
  const browserJs = ['index.mjs', 'bookmarks.mjs'].map(file =>
    fs.readFileSync(path.join(rendererDir, 'features/browser-toolbar', file), 'utf8')).join('\n');
  for (const id of [
    'tabs', 'back', 'forward', 'reload', 'address', 'routeBadge', 'browserSettings',
    'bookmarkBar', 'bookmarkItems', 'bookmarkMore', 'manageBookmarks',
  ]) {
    assert.match(browserHtml, new RegExp(`id="${id}"`, 'u'));
  }
  assert.match(browserJs, /command\('open-settings'\)/u);
  assert.match(browserJs, /command\('open-resource',\s*entry\.id\)/u);
  assert.match(browserJs, /command\('manage-bookmarks'\)/u);
  assert.doesNotMatch(browserHtml, /id="openExternal"/u);
  assert.match(browserHtml, /id="loadingBanner"[^>]*hidden/u);
  assert.match(browserHtml, /id="loadingBannerName"/u);
  assert.match(browserHtml, /id="loadingBannerRoute"/u);
  assert.match(browserJs, /next\.loadingLabel/u);
});

test('Campus Workspace is a real local renderer with ID-only actions and modular portal surfaces', () => {
  const workspaceHtml = fs.readFileSync(path.join(rendererDir, 'campus-workspace.html'), 'utf8');
  const workspaceBootstrap = fs.readFileSync(path.join(rendererDir, 'campus-workspace.js'), 'utf8');
  const workspaceJs = ['index.mjs', 'view.mjs', 'mutations.mjs'].map(name => fs.readFileSync(path.join(rendererDir, 'features/browser-home', name), 'utf8')).join('\n');
  const workspaceModel = fs.readFileSync(path.join(rendererDir, 'components/workspace-model/index.mjs'), 'utf8');
  const workspaceCss = ['campus-workspace.css', 'features/browser-home/view.css'].map(name => fs.readFileSync(path.join(rendererDir, name), 'utf8')).join('\n');
  for (const id of [
    'homeScreen', 'servicePanel', 'primaryTabs', 'primaryWorkspace',
    'primaryRecent', 'primaryCatalog', 'quickCreateGroup',
    'serviceViewGrid', 'servicePager', 'groupDialog',
  ]) assert.match(workspaceHtml, new RegExp(`id="${id}"`, 'u'));
  for (const retired of [
    'manageScreen', 'resourcePool', 'manageFolderNav', 'managePager', 'createGroup"',
    'backToServices', 'secondaryNavigation', 'secondarySelect', 'serviceViewTabs',
  ]) assert.doesNotMatch(workspaceHtml, new RegExp(`id="${retired}`, 'u'),
    `${retired} stayed deleted with the detached manage screen (DESIGN.md §2)`);
  for (const id of [
    'workspaceCardBoard', 'workspaceCardBoardCatalog', 'workspaceCardBoardPersonal',
    'workspaceCatalogBoardHost', 'workspacePersonalBoardHost',
  ]) assert.match(workspaceHtml, new RegExp(`id="${id}"`, 'u'));
  assert.doesNotMatch(workspaceHtml, /workspace-header|workspace-command|id="workspaceSearch"|id="manageRules"/u);
  assert.match(workspaceModel, /SCREENS[\s\S]*home[\s\S]*manage/u);
  assert.doesNotMatch(workspaceModel, /SCREENS[^\n]*catalog/u);
  assert.match(workspaceModel, /TASK_CATEGORIES[\s\S]*id:\s*'courses'[\s\S]*categoryOf/u);
  assert.match(workspaceJs, /command\('open-resource',\s*\{\s*resourceId:/u);
  assert.match(workspaceJs, /mutate\('toggle-favorite',\s*\{\s*resourceId:/u);
  assert.match(workspaceBootstrap, /request: \(name, payload\) => api\.request\(name, payload\)/u);
  assert.match(workspaceJs, /await request\(name, payload\)/u);
  assert.match(workspaceBootstrap, /features\.mount\('browser-home'/u);
  assert.match(workspaceJs, /workspaceMutationFeedback[\s\S]*role', 'alert'/u);
  assert.match(workspaceJs, /command\('focus-address'\)/u);
  assert.match(workspaceJs, /workspaceBoardFeature\.toggleEdit\(\)/u);
  assert.doesNotMatch(workspaceJs, /\$\('openManage'\)[\s\S]{0,160}normalizeNavigation\(\{\s*screen:\s*'manage'/u);
  assert.doesNotMatch(workspaceJs, /window\.open|location\.href|resource\.url/u);
  assert.match(workspaceCss, /body\s*\{[^}]*background:\s*var\(--bg\)/u);
  assert.doesNotMatch(workspaceCss, /--workspace-(?:surface|bg|navy|muted):/u,
    'browser home uses the shared palette');
  assert.match(workspaceCss, /@media\s*\(min-width:\s*1100px\)[\s\S]*repeat\(3/u);
  assert.match(workspaceCss, /\.resource-icon\s*\{[^}]*width:\s*36px[^}]*height:\s*36px/u);
  assert.match(workspaceCss, /@media\s*\(max-width:\s*759px\)[\s\S]*grid-template-columns:\s*1fr/u);
  assert.match(workspaceCss, /body\s*\{[^}]*overflow:\s*auto/u);
  assert.match(workspaceCss, /\.pager-range[\s\S]*\.pager-button/u);
});

test('notifications keep a compact state summary and raw diagnostics collapsed', () => {
  assert.match(html, /id="notificationCard"/u);
  assert.doesNotMatch(html, /class="help-section"/u);
  assert.match(html, /<details class="diagnostic-details">/u);
  assert.doesNotMatch(html, /<details class="diagnostic-details"[^>]*open/u);
});

test('connected status remains static instead of continuously repainting Electron', () => {
  assert.match(css, /\.conn-status\.on\s*\{[^}]*color:\s*var\(--ok\)/);
  assert.doesNotMatch(css, /\.conn-status\.on\s+\.dot\s*\{[^}]*animation:/);
  assert.doesNotMatch(css, /@keyframes\s+ping/);
});

test('update feedback owns a stable download control and text-only status', () => {
  assert.match(appJs, /rendererFeatures\.mount\('update-notices'/u);
  assert.match(shellNavigationJs, /if \(page === 'settings'\) checkUpdate\(\)/u);
  assert.match(appJs, /checkUpdate: \(\) => updateNoticesFeature\.runCheck\(false\)/u);
  assert.match(appJs, /onUpdate: result => updateNoticesFeature\.renderResult\(result\)/u);
  assert.match(controlStateViewJs, /if \(snapshot\.update\) onUpdate\(snapshot\.update\)/u);
  assert.match(html, /id="updateHint"[^>]*role="status"[^>]*aria-live="polite"/u);
  assert.match(html, /<span id="updateMessage"><\/span>/u);
  assert.match(html, /<button id="updateDownload"[^>]*type="button"[^>]*hidden/u);
  assert.match(updateNoticesJs, /listen\(downloadButton, 'click', onDownloadClick\)/u);
  assert.match(updateNoticesJs, /message\.textContent\s*=\s*text/u);
  assert.match(updateNoticesJs, /openExternal\(notice\.url\)/u);
  assert.doesNotMatch(updateNoticesJs, /\.innerHTML\s*=/u);
  assert.doesNotMatch(appJs, /updateHintTimer|updateDownloadUrl|function renderUpdateResult/u);
  assert.doesNotMatch(appJs, /\$\('updateDownload'\)\.addEventListener/u);
});
