'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const {
  CampusBrowserManager,
  browserProfilePresentation,
  officialPortalHomeUrl,
} = require('../../../../lib/browser/session/campus-browser-manager');

class FakeVault {
  constructor(options) { this.options = options; }
}

class FakeBrowser {
  constructor(options) {
    this.options = options;
    this.routingSuspended = false;
    this.routingRequestsBlocked = true;
    this.opens = [];
  }
  async open(...args) { this.opens.push(args); }
  async openWorkspace(port) { this.opens.push(['workspace', port]); return 'about:blank'; }
  focusWorkspace(target) { this.workspaceFocus = target; return true; }
  focusAddressBar() { this.addressFocused = true; return true; }
  suspendRoutingPolicy() { this.routingSuspended = true; return 'suspended'; }
  resumeRoutingPolicy(port) { this.routingSuspended = false; return port; }
  close() { return 'closed'; }
  retireForDisposal() { this.admissionRetired = true; }
  closeForContextSwitch() { this.contextClosed = true; return Promise.resolve(true); }
  ownsWebContents(value) { return value === 'owned'; }
  handleCertificateError(value) { return value; }
  setLocale(...args) { this.locale = args; }
}

function fixture(overrides = {}) {
  const errors = [];
  const manager = new CampusBrowserManager({
    BrowserWindow: function BrowserWindow() {},
    WebContentsView: function WebContentsView() {},
    session: {},
    dialog: {},
    safeStorage: {},
    platform: 'darwin',
    credentialFile: '/fixture/campus-credentials.json',
    certificateTrust: { isTrusted() {}, trust() {} },
    parentWindow: () => null,
    toolbarFile: '/fixture/campus-browser.html',
    toolbarPreload: '/fixture/toolbar.js',
    campusPreload: '/fixture/preload.js',
    workspaceFile: '/fixture/campus-workspace.html',
    workspacePreload: '/fixture/workspace-preload.js',
    browserPartition: 'persist:campus-workspace-test',
    routingPolicy: {},
    ensureCampusReady: async () => true,
    resolveRoute: () => ({ route: 'campus' }),
    ensureConnected: async () => ({ ok: true }),
    getSocksPort: () => 6180,
    getNewTabUrl: () => 'https://www.bing.com/',
    getLocale: () => 'zh',
    getTranslator: () => (key, vars) => vars?.message ? `${key}:${vars.message}` : key,
    getProfilePresentation: () => ({
      schoolName: 'Example University', unverified: false,
      officialPortalResourceId: 'official-portal',
    }),
    getWorkspaceResources: () => [{
      id: 'library', name: 'Library', description: 'Research resources',
      url: 'https://library.example.edu/', route: 'campus', favorite: true,
      lastOpenedAt: null, category: 'academic', builtin: true,
    }],
    getWorkspaceGroups: () => [],
    onOpenResource: async () => ({ ok: true }),
    onWorkspaceMutation: async () => ({ ok: true }),
    getSharedPortalCredential: () => null,
    showItemInFolder: () => {},
    showRoutingRules: () => {},
    showSettings: () => {},
    reportError: (message) => errors.push(message),
    CampusBrowserClass: FakeBrowser,
    CredentialVaultClass: FakeVault,
    ...overrides,
  });
  return { errors, manager };
}

function deferredOpen() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

test('preparation that retires or replaces the Manager context cannot admit a fresh entry', async () => {
  for (const command of ['open', 'feedback', 'organize']) {
    const f = fixture(), browser = f.manager.getOrCreate();
    browser.prepareOpen = () => f.manager.close();
    const result = command === 'open' ? await f.manager.open('about:blank')
      : command === 'feedback' ? await f.manager.openWithFeedback('about:blank')
      : await f.manager.openBookmarkManager();
    assert.deepEqual(result, { ok: false, stale: true });
    assert.deepEqual(browser.opens, []);
    assert.deepEqual(f.errors, []);
  }
});

test('current preparation errors retain command-specific feedback without opening or connecting', async () => {
  for (const command of ['open', 'feedback', 'organize']) {
    let connections = 0;
    const f = fixture({ ensureConnected: async () => { connections++; return { ok: true }; } });
    const browser = f.manager.getOrCreate(), failure = new Error('synthetic preparation failure');
    browser.prepareOpen = () => { throw failure; };
    const result = command === 'open' ? await f.manager.open('https://campus.example.invalid/')
      : command === 'feedback' ? await f.manager.openWithFeedback('https://campus.example.invalid/')
      : await f.manager.openBookmarkManager();
    assert.deepEqual(result, { ok: false, error: 'error.browserStart:synthetic preparation failure' });
    assert.equal(connections, 0); assert.deepEqual(browser.opens, []);
    assert.deepEqual(f.errors, command === 'feedback' ? [null, result.error] : [result.error]);
  }
});

test('a prepared retired context remains quiet and does not clear another lifetime feedback', async () => {
  const f = fixture(), browser = f.manager.getOrCreate();
  browser.prepareOpen = () => { throw Object.assign(new Error('synthetic retired entry'), { code: 'BROWSER_OPEN_RETIRED' }); };
  assert.deepEqual(await f.manager.openWithFeedback('about:blank'), { ok: false, stale: true });
  assert.deepEqual(browser.opens, []); assert.deepEqual(f.errors, []);
});

test('native Browser retirement invalidates Manager readiness and quiets its outer feedback', async () => {
  const ready = deferredOpen(), f = fixture({ ensureConnected: () => ready.promise });
  const browser = f.manager.getOrCreate();
  const opening = f.manager.openWithFeedback('https://late.example.invalid/');
  browser.options.onOpenRetired?.();
  ready.resolve({ ok: true });
  assert.deepEqual(await opening, { ok: false, stale: true });
  assert.deepEqual(browser.opens, []);
  assert.deepEqual(f.errors, [null], 'no terminal feedback may clear a replacement lifetime');
});

test('retirement between successful inner open and outer feedback suppresses the terminal clear',async()=>{
  const f=fixture({resolveRoute:()=>({route:'direct'})}), original=f.manager.open.bind(f.manager);
  f.manager.open=async request=>{const result=await original(request);f.manager.browser.options.onOpenRetired();return result;};
  assert.deepEqual(await f.manager.openWithFeedback('https://public.example.invalid/'),{ok:false,stale:true});
  assert.deepEqual(f.errors,[null]);
});

test('retired bookmark-manager opening cannot focus or report a new lifetime',async()=>{
  const waiting=deferredOpen(),f=fixture(),browser=f.manager.getOrCreate();
  browser.openWorkspace=()=>waiting.promise;
  const pending=f.manager.openBookmarkManager();browser.options.onOpenRetired();waiting.resolve();
  assert.deepEqual(await pending,{ok:false,stale:true});assert.equal(browser.workspaceFocus,undefined);assert.deepEqual(f.errors,[]);
});

test('retirement callback from a replaced Browser does not cancel the current Manager request',async()=>{
  const f=fixture({resolveRoute:()=>({route:'direct'})}),old=f.manager.getOrCreate();
  f.manager.browser=null;const current=f.manager.getOrCreate();old.options.onOpenRetired();
  assert.equal((await f.manager.openWithFeedback('https://public.example.invalid/')).ok,true);
  assert.equal(f.manager.browser,current);assert.deepEqual(f.errors,[null,null]);
});

test('user-command feedback clears before open and after success without changing the result', async () => {
  const f = fixture({ resolveRoute: () => ({ route: 'direct' }),
    ensureConnected: () => { throw new Error('Direct must not need Engine'); } });
  const original = f.manager.open.bind(f.manager);
  let originalResult;
  f.manager.open = async request => {
    assert.deepEqual(f.errors, [null], 'initial clear precedes the original open');
    originalResult = await original(request);
    return originalResult;
  };
  const result = await f.manager.openWithFeedback('https://public.example.invalid/');
  assert.equal(result, originalResult);
  assert.deepEqual(result, { ok: true, url: 'https://public.example.invalid/', route: 'direct' });
  assert.deepEqual(f.errors, [null, null]);
});

test('invalid requests and current connection or Browser failures keep their bounded feedback', async () => {
  class FailedBrowser extends FakeBrowser {
    async open() { throw new Error('synthetic Browser failure'); }
  }
  for (const [overrides, request] of [
    [{}, 'file:///synthetic'],
    [{ ensureConnected: async () => ({ ok: false, error: 'synthetic unavailable' }) }, 'https://campus.example.invalid/'],
    [{ CampusBrowserClass: FailedBrowser }, 'about:blank'],
  ]) {
    const f = fixture(overrides);
    const result = await f.manager.openWithFeedback(request);
    assert.equal(result.ok, false);
    assert.equal(typeof result.error, 'string');
    assert.deepEqual(f.errors, [null, result.error]);
  }
});

test('feedback after completed open is stale when its Browser lifetime retires before continuation', async () => {
  const f = fixture(), original = f.manager.open.bind(f.manager);
  f.manager.open = async request => {
    const result = await original(request);
    assert.equal(result.ok, true);
    f.manager.close();
    f.manager.reportError('replacement feedback');
    return result;
  };
  assert.deepEqual(await f.manager.openWithFeedback(), { ok: false, stale: true });
  assert.equal(f.manager.browser, null);
  assert.deepEqual(f.errors, [null, 'replacement feedback']);
});

test('windowless retirement fences outer feedback for both late readiness outcomes', async () => {
  for (const outcome of [{ ok: true }, { ok: false, error: 'synthetic unavailable' }]) {
    const readiness = deferredOpen(), f = fixture({ ensureConnected: () => readiness.promise });
    const pending = f.manager.openWithFeedback('https://campus.example.invalid/');
    assert.equal(f.manager.browser, null);
    assert.equal(await f.manager.closeForContextSwitch(), true);
    f.manager.reportError('replacement feedback');
    readiness.resolve(outcome);
    assert.deepEqual(await pending, { ok: false, stale: true });
    assert.equal(f.manager.browser, null);
    assert.deepEqual(f.errors, [null, 'replacement feedback']);
  }
});

test('current readiness rejection retains identity but retired outer rejection becomes stale', async () => {
  for (const retire of [false, true]) {
    const failure = new Error('synthetic readiness rejection');
    const f = fixture({ ensureConnected: async () => { throw failure; } });
    if (retire) {
      const original = f.manager.open.bind(f.manager);
      f.manager.open = async request => {
        try { return await original(request); }
        catch (error) {
          f.manager.close();
          f.manager.reportError('replacement feedback');
          throw error;
        }
      };
    }
    const pending = f.manager.openWithFeedback('https://campus.example.invalid/');
    if (retire) {
      assert.deepEqual(await pending, { ok: false, stale: true });
      assert.deepEqual(f.errors, [null, 'replacement feedback']);
    } else {
      await assert.rejects(pending, error => error === failure);
      assert.deepEqual(f.errors, [null]);
    }
    assert.equal(f.manager.browser, null);
  }
});

test('reentrant initial feedback retirement prevents Browser allocation', async () => {
  const errors = [];
  let manager;
  ({ manager } = fixture({ reportError: message => {
    errors.push(message);
    if (message === null) manager.close();
  } }));
  assert.deepEqual(await manager.openWithFeedback(), { ok: false, stale: true });
  assert.equal(manager.browser, null);
  assert.deepEqual(errors, [null]);
});

test('feedback effects retain failures and reentrant terminal retirement cannot report success', async () => {
  for (const failAt of [1, 2]) {
    const failure = new Error('synthetic feedback failure');
    let clears = 0;
    const f = fixture({ reportError: message => {
      if (message === null && ++clears === failAt) throw failure;
    } });
    await assert.rejects(f.manager.openWithFeedback(), error => error === failure);
    assert.equal(f.manager.hasBrowser, failAt === 2);
  }
  const errors = [];
  let manager, clears = 0;
  ({ manager } = fixture({ reportError: message => {
    errors.push(message);
    if (message === null && ++clears === 2) {
      manager.close();
      manager.reportError('replacement feedback');
    }
  } }));
  assert.deepEqual(await manager.openWithFeedback(), { ok: false, stale: true });
  assert.equal(manager.browser, null);
  assert.deepEqual(errors, [null, null, 'replacement feedback']);
});

test('lower-level resource opens preserve their original no-clear feedback contract', async () => {
  const f = fixture();
  assert.equal((await f.manager.open()).ok, true);
  assert.deepEqual(f.errors, []);
  assert.equal((await f.manager.openWithFeedback()).ok, true);
  assert.deepEqual(f.errors, [null, null]);
});

test('retired feedback-effect exceptions cannot escape into a replacement context', async () => {
  for (const failAt of [1, 2]) {
    const errors = [], failure = new Error('synthetic retired feedback failure');
    let manager, clears = 0;
    ({ manager } = fixture({ reportError: message => {
      errors.push(message);
      if (message === null && ++clears === failAt) {
        manager.close();
        manager.reportError('replacement feedback');
        throw failure;
      }
    } }));
    assert.deepEqual(await manager.openWithFeedback(), { ok: false, stale: true });
    assert.equal(manager.browser, null);
    assert.equal(errors.at(-1), 'replacement feedback');
  }
});

test('late campus readiness after a windowless context close cannot allocate a Browser', async () => {
  for (const outcome of [{ ok: true }, { ok: false, error: 'synthetic offline' }]) {
    const readiness = deferredOpen(), f = fixture({ ensureConnected: () => readiness.promise });
    const opening = f.manager.open('https://campus.example.invalid/');
    assert.equal(f.manager.browser, null);
    assert.equal(await f.manager.closeForContextSwitch(), true);
    readiness.resolve(outcome);
    assert.deepEqual(await opening, { ok: false, stale: true });
    assert.equal(f.manager.browser, null);
    assert.deepEqual(f.errors, []);
    if (outcome.ok) {
      assert.equal((await f.manager.open('https://campus.example.invalid/')).ok, true,
        'the same Manager remains reusable for a newly requested open');
    }
  }
});

test('retired readiness rejection is stale while a current readiness rejection keeps its original cause', async () => {
  for (const retire of [false, true]) {
    const readiness = deferredOpen(), f = fixture({ ensureConnected: () => readiness.promise });
    const opening = f.manager.open('https://campus.example.invalid/');
    const failure = new Error('synthetic readiness failure');
    if (retire) f.manager.close();
    readiness.reject(failure);
    if (retire) assert.deepEqual(await opening, { ok: false, stale: true });
    else await assert.rejects(opening, error => error === failure);
    assert.equal(f.manager.browser, null);
    assert.deepEqual(f.errors, []);
  }
});

test('late Browser success or error after disposal cannot affect the replacement Browser', async () => {
  for (const reject of [false, true]) {
    const loaded = deferredOpen(); let firstBrowser = null;
    class DelayedBrowser extends FakeBrowser {
      async open(...args) {
        if (firstBrowser === null) firstBrowser = this;
        if (this === firstBrowser) return loaded.promise;
        return super.open(...args);
      }
    }
    const f = fixture({ CampusBrowserClass: DelayedBrowser });
    const opening = f.manager.open();
    const old = f.manager.browser;
    f.manager.close();
    const replacement = f.manager.getOrCreate();
    assert.notEqual(replacement, old);
    if (reject) loaded.reject(new Error('synthetic retired Browser failure'));
    else loaded.resolve();
    assert.deepEqual(await opening, { ok: false, stale: true });
    assert.equal(f.manager.browser, replacement);
    assert.deepEqual(f.errors, []);
    assert.equal((await f.manager.open()).ok, true);
  }
});

test('context-close admission retires pending opens before the Browser confirms closure', async () => {
  const loaded = deferredOpen(), closing = deferredOpen();
  class DelayedBrowser extends FakeBrowser {
    async open() { return loaded.promise; }
    closeForContextSwitch() { return closing.promise; }
  }
  const f = fixture({ CampusBrowserClass: DelayedBrowser });
  const opening = f.manager.open(), browser = f.manager.browser;
  const close = f.manager.closeForContextSwitch();
  assert.equal(f.manager.browser, browser, 'close retains ownership until confirmation');
  loaded.resolve();
  assert.deepEqual(await opening, { ok: false, stale: true });
  assert.deepEqual(f.errors, []);
  closing.resolve(true);
  assert.equal(await close, true);
  assert.equal(f.manager.browser, null);
});

test('manager creates one browser with Engine-neutral injected policies', async () => {
  const f = fixture();
  const result = await f.manager.open({ url: 'https://campus.example.test/x' });
  assert.deepEqual(result, {
    ok: true, url: 'https://campus.example.test/x', route: 'campus',
  });
  const browser = f.manager.browser;
  assert.deepEqual(browser.opens, [['https://campus.example.test/x', 6180, 'campus']]);
  assert.equal(f.manager.getOrCreate(), browser);
  assert.equal(browser.options.credentialVault.options.filePath, '/fixture/campus-credentials.json');
  assert.deepEqual(browser.options.profilePresentation, {
    schoolName: 'Example University', unverified: false,
    officialPortalResourceId: 'official-portal',
  });
  assert.equal(browser.options.getWorkspaceResources()[0].id, 'library');
  assert.equal(browser.options.getNewTabUrl(), 'https://www.bing.com/');
  assert.equal(typeof browser.options.onOpenSettings, 'function');
  assert.equal(typeof browser.options.getSharedPortalCredential, 'function');
  assert.equal(Object.hasOwn(browser.options, 'gatewayToken'), false);
  assert.deepEqual(await browser.options.workspaceController.onCommand({ command: 'focus-address' }), { ok: true });
  assert.equal(browser.addressFocused, true);
});

test('retired workspace commands cannot invoke mutations or focus the replacement Browser', async () => {
  const mutations = [];
  let finish;
  const f = fixture({ onWorkspaceMutation: command => {
    mutations.push(command);
    return new Promise(resolve => { finish = resolve; });
  } });
  const old = f.manager.getOrCreate();
  let oldUpdates = 0;
  old.updateToolbar = () => { oldUpdates += 1; };
  const controller = old.options.workspaceController;
  const pending = controller.onCommand({ command: 'create-group', name: 'Synthetic' });
  f.manager.close();
  const replacement = f.manager.getOrCreate();
  let replacementUpdates = 0;
  replacement.updateToolbar = () => { replacementUpdates += 1; };
  finish({ ok: true });
  assert.deepEqual(await pending, { ok: false, stale: true });
  assert.equal(oldUpdates, 0);
  assert.equal(replacementUpdates, 0);
  for (const command of [{ command: 'focus-address' },
    { command: 'create-group', name: 'Later' }, { command: 'open-resource', resourceId: 'library' }]) {
    assert.deepEqual(await controller.onCommand(command), { ok: false, stale: true });
  }
  assert.equal(mutations.length, 1);
  assert.equal(replacement.addressFocused, undefined);
});

test('a bookmark manager open completing after disposal cannot focus a new Browser', async () => {
  const f = fixture();
  const old = f.manager.getOrCreate();
  let finish;
  old.openWorkspace = () => new Promise(resolve => { finish = resolve; });
  const pending = f.manager.openBookmarkManager();
  f.manager.close();
  const replacement = f.manager.getOrCreate();
  finish('about:blank');
  assert.deepEqual(await pending, { ok: false, stale: true });
  assert.equal(old.workspaceFocus, undefined);
  assert.equal(replacement.workspaceFocus, undefined);
});

test('bookmark folders use a native menu above WebContentsView and retain ID-only authority', async () => {
  const opened = [];
  const popups = [];
  let template = null;
  const f = fixture({
    Menu: {
      buildFromTemplate(value) {
        template = value;
        return { popup: (options) => popups.push(options) };
      },
    },
    onOpenResource: async (resourceId) => { opened.push(resourceId); return { ok: true }; },
  });
  const browser = f.manager.getOrCreate();
  assert.equal(browser.options.showBookmarkMenu([{
    type: 'folder', id: 'group_abcdefghijkl', name: '学习',
    children: [{ id: 'canvas', name: 'Canvas' }],
  }]), true);
  assert.equal(popups.length, 1);
  assert.equal(template[0].label, '学习');
  assert.equal(template[0].submenu[0].label, 'Canvas');
  assert.equal(JSON.stringify(template).includes('https://'), false);
  template[0].submenu[0].click();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(opened, ['canvas']);
});

test('Browser presentation keeps only bounded school and trust display fields', () => {
  assert.deepEqual(browserProfilePresentation({
    schoolName: ' Example University ', unverified: true,
    officialPortalResourceId: 'official-portal', profileKey: 'must-not-cross',
  }), {
    schoolName: 'Example University', unverified: true,
    officialPortalResourceId: 'official-portal',
  });
  const mark = { schoolName: 'Reviewed School', unverified: false, bundledAssetKey: 'school-logo' };
  assert.equal(browserProfilePresentation(mark).bundledAssetKey, 'school-logo');
  assert.equal(browserProfilePresentation({ ...mark, unverified: true }).bundledAssetKey, undefined);
  assert.equal(browserProfilePresentation({ ...mark, bundledAssetKey: '../other' }).bundledAssetKey, undefined);
  assert.throws(() => browserProfilePresentation({
    schoolName: '<script>', unverified: false,
  }), /presentation/u);
});

test('official portal home resolves only through the active Profile resource ID', () => {
  const profile = { schoolName: 'Example University', unverified: false,
    officialPortalResourceId: 'official-portal' };
  assert.equal(officialPortalHomeUrl(profile, [
    { id: 'other', url: 'https://other.example.edu/' },
    { id: 'official-portal', url: 'https://portal.example.edu/' },
  ]), 'https://portal.example.edu/');
  assert.equal(officialPortalHomeUrl({ ...profile, officialPortalResourceId: null }, []), null);
  assert.equal(officialPortalHomeUrl(profile, [{ id: 'other', url: 'https://other.example.edu/' }]), null);
});

test('every Profile uses its isolated partition and local Workspace Home without network fallback', async () => {
  const partition = `persist:campus-workspace-${'1'.repeat(32)}`;
  let connectionCalls = 0;
  const f = fixture({
    homeUrl: null,
    browserPartition: partition,
    ensureConnected: async () => { connectionCalls += 1; return { ok: true }; },
  });
  const result = await f.manager.open();
  assert.equal(result.url, 'about:blank');
  assert.equal(f.manager.browser.options.homeUrl, 'about:blank');
  assert.equal(f.manager.browser.options.partition, partition);
  assert.deepEqual(f.manager.browser.opens, [['about:blank', 6180, 'direct']]);
  assert.equal(connectionCalls, 0);
});

test('a reviewed Profile opens its Main-resolved official portal as the browser home', async () => {
  let connectionCalls = 0;
  const f = fixture({
    homeUrl: 'https://portal.example.edu/',
    ensureConnected: async () => { connectionCalls += 1; return { ok: true }; },
  });
  const result = await f.manager.open();
  assert.equal(result.url, 'https://portal.example.edu/');
  assert.equal(f.manager.browser.options.homeUrl, 'https://portal.example.edu/');
  assert.equal(connectionCalls, 1);
  assert.deepEqual(f.manager.browser.opens, [['https://portal.example.edu/', 6180, 'campus']]);
  assert.equal(f.manager.browser.options.getWorkspaceResources()[0].url,
    'https://library.example.edu/');
});

test('portal session routing hints stay Main-owned and are cleared at a context switch', async () => {
  const f = fixture({ homeUrl: 'https://portal.example.edu/' });
  const browser = f.manager.getOrCreate();
  assert.equal(browser.options.onPortalSessionUrl(
    'https://portal.example.edu/?tt=short-lived-routing-nonce',
  ), true);
  assert.equal(browser.options.onPortalSessionUrl('https://portal.example.edu/'), true);
  assert.equal(f.manager.portalSessionUrl('https://portal.example.edu/'),
    'https://portal.example.edu/?tt=short-lived-routing-nonce');
  assert.equal(browser.options.onPortalSessionUrl('https://evil.example/'), false);
  assert.equal(f.manager.portalSessionUrl('https://other.example.edu/'), null);
  assert.equal(await f.manager.closeForContextSwitch(), true);
  assert.equal(f.manager.portalSessionUrl('https://portal.example.edu/'), null);
});

test('bookmark organization opens the local Workspace without loading the portal first', async () => {
  let connectionCalls = 0;
  const f = fixture({
    homeUrl: 'https://portal.example.edu/',
    ensureConnected: async () => { connectionCalls += 1; return { ok: true }; },
  });
  assert.deepEqual(await f.manager.openBookmarkManager(), {
    ok: true, url: 'about:blank', route: 'direct',
  });
  assert.deepEqual(f.manager.browser.opens, [['workspace', 6180]]);
  assert.equal(f.manager.browser.workspaceFocus, 'manage');
  assert.equal(connectionCalls, 0);
});

test('a Direct WebResource opens without starting or requiring the campus Engine', async () => {
  let connectionCalls = 0;
  const f = fixture({
    resolveRoute: () => ({ route: 'direct' }),
    ensureConnected: async () => { connectionCalls += 1; return { ok: false, error: 'offline' }; },
  });
  const result = await f.manager.open({ url: 'https://outlook.office.com/owa/', route: 'direct' });
  assert.equal(result.ok, true);
  assert.equal(result.route, 'direct');
  assert.equal(connectionCalls, 0);
  assert.deepEqual(f.manager.browser.opens, [[
    'https://outlook.office.com/owa/', 6180, 'direct',
  ]]);
});

test('route, connection and browser failures return bounded UI results', async () => {
  const route = fixture({ resolveRoute: () => { throw new Error('route-failed'); } });
  assert.deepEqual(await route.manager.open('https://x.test'), {
    ok: false, error: 'route-failed',
  });
  const connection = fixture({ ensureConnected: async () => ({ ok: false, error: 'offline' }) });
  assert.deepEqual(await connection.manager.open('https://x.test'), {
    ok: false, error: 'offline',
  });
  class FailingBrowser extends FakeBrowser {
    async open() { throw new Error('synthetic'); }
  }
  const browser = fixture({ CampusBrowserClass: FailingBrowser });
  assert.deepEqual(await browser.manager.open('https://x.test'), {
    ok: false, error: 'error.browserStart:synthetic',
  });
});

test('lifecycle and certificate wrappers are inert before creation and delegate after', () => {
  const f = fixture();
  assert.equal(f.manager.suspendRoutingPolicy(), null);
  assert.equal(f.manager.ownsWebContents('owned'), false);
  f.manager.getOrCreate();
  assert.equal(f.manager.suspendRoutingPolicy(), 'suspended');
  assert.equal(f.manager.routingSuspended, true);
  assert.equal(f.manager.resumeRoutingPolicy(7000), 7000);
  assert.equal(f.manager.ownsWebContents('owned'), true);
  assert.deepEqual(f.manager.handleCertificateError({ origin: 'fixture' }), { origin: 'fixture' });
  f.manager.setLocale('en', () => {});
  assert.equal(f.manager.browser.locale[0], 'en');
  const retired = f.manager.browser;
  assert.equal(f.manager.close(), 'closed');
  assert.equal(f.manager.hasBrowser, false);
  assert.notEqual(f.manager.getOrCreate(), retired);
});

test('context switch close retains ownership until Browser confirms closed', async () => {
  const f = fixture();
  assert.equal(await f.manager.closeForContextSwitch(), true);
  const browser = f.manager.getOrCreate();
  assert.equal(await f.manager.closeForContextSwitch(), true);
  assert.equal(browser.contextClosed, true);
  assert.equal(f.manager.browser, null);
});

test('confirmed context closure retires downloads but a veto retains them', async () => {
  const f = fixture();
  const browser = f.manager.getOrCreate();
  let retired = 0;
  browser.downloadController = { retire: () => { retired += 1; } };
  let workspaceRetired = 0;
  browser.workspaceOwner = { retire: () => { workspaceRetired += 1; } };
  browser.closeForContextSwitch = async () => false;
  assert.equal(await f.manager.closeForContextSwitch(), false);
  assert.equal(retired, 0);
  assert.equal(workspaceRetired, 0);
  browser.closeForContextSwitch = async () => true;
  assert.equal(await f.manager.closeForContextSwitch(), true);
  assert.equal(retired, 1);
  assert.equal(workspaceRetired, 1);
});

test('failed explicit disposal retains the Browser and blocks reuse until cleanup succeeds', () => {
  const f = fixture(), browser = f.manager.getOrCreate();
  const failure = new Error('synthetic native close failure');
  let closes = 0;
  browser.close = () => { closes++; throw failure; };
  assert.throws(() => f.manager.close());
  assert.equal(f.manager.browser, browser, 'unconfirmed native resources retain their original owner');
  assert.equal(browser.ownsWebContents('owned'), true, 'resource ownership is retained');
  assert.equal(f.manager.ownsWebContents('owned'), false, 'retired pages cannot borrow active proxy authority');
  assert.throws(() => f.manager.getOrCreate(), { code: 'BROWSER_CLOSE_UNCONFIRMED' },
    'a partially disposed owner cannot be reused or silently replaced');
  assert.equal(closes, 1);
  browser.close = () => { closes++; return 'closed'; };
  assert.equal(f.manager.close(), 'closed');
  assert.equal(f.manager.browser, null);
  assert.equal(closes, 2);
  assert.notEqual(f.manager.getOrCreate(), browser);
});

test('one failed disposal owner cannot skip other retirement or native close', () => {
  const f = fixture(), browser = f.manager.getOrCreate(), calls = [];
  const failure = new Error('synthetic download retirement failure');
  browser.downloadController = { retire: () => { calls.push('download'); throw failure; } };
  browser.workspaceOwner = { retire: () => { calls.push('workspace'); } };
  browser.close = () => { calls.push('native.close'); return 'closed'; };
  assert.throws(() => f.manager.close());
  assert.deepEqual(calls, ['download', 'workspace', 'native.close']);
  assert.equal(f.manager.browser, browser);
});

test('a surviving native window cannot be orphaned by successful-looking explicit disposal', () => {
  const f = fixture(), browser = f.manager.getOrCreate();
  browser.window = { isDestroyed: () => false };
  browser.close = () => undefined;
  assert.throws(() => f.manager.close(), /cleanup is unconfirmed/u);
  assert.equal(f.manager.browser, browser);
  assert.throws(() => f.manager.getOrCreate(), { code: 'BROWSER_CLOSE_UNCONFIRMED' });
  browser.window = null;
  f.manager.close();
  assert.equal(f.manager.browser, null);
});

test('explicit disposal cannot erase a reentrant replacement Browser or portal hint', () => {
  const f = fixture(), browser = f.manager.getOrCreate();
  const replacement = new FakeBrowser({});
  browser.close = () => {
    f.manager.browser = replacement;
    f.manager.lastPortalSessionUrl = 'https://replacement.example.test/';
    return 'closed';
  };
  assert.equal(f.manager.close(), 'closed');
  assert.equal(f.manager.browser, replacement);
  assert.equal(f.manager.lastPortalSessionUrl, 'https://replacement.example.test/');
});

test('explicit manager disposal retires the download owner', () => {
  const f = fixture();
  const browser = f.manager.getOrCreate();
  let retired = false;
  browser.downloadController = { retire: () => { retired = true; } };
  let workspaceRetired = false;
  browser.workspaceOwner = { retire: () => { workspaceRetired = true; } };
  f.manager.close();
  assert.equal(retired, true);
  assert.equal(workspaceRetired, true);
});

test('disposal fences admission before effects and preserves every independent failure', async () => {
  let connections = 0, mutations = 0;
  const f = fixture({ ensureConnected: async () => { connections++; return { ok: true }; },
    onWorkspaceMutation: async () => { mutations++; return { ok: true }; } });
  const browser = f.manager.getOrCreate(), failures = [new Error('download'), new Error('workspace'), new Error('native')];
  browser.downloadController = { retire: () => { assert.equal(browser.admissionRetired, true); throw failures[0]; } };
  browser.workspaceOwner = { retire: () => { throw failures[1]; } };
  browser.close = () => { throw failures[2]; };
  assert.throws(() => f.manager.close(), error => error.code === 'BROWSER_CLOSE_UNCONFIRMED' &&
    failures.every(failure => error.errors.includes(failure)));
  for (const command of ['open', 'feedback', 'organize']) {
    const result = command === 'open' ? await f.manager.open('https://campus.example.invalid/')
      : command === 'feedback' ? await f.manager.openWithFeedback('https://campus.example.invalid/')
      : await f.manager.openBookmarkManager();
    assert.equal(result.ok, false);
  }
  assert.deepEqual(await browser.options.workspaceController.onCommand({ command: 'rename' }), { ok: false, stale: true });
  assert.equal(connections, 0); assert.equal(mutations, 0); assert.deepEqual(browser.opens, []);
});

test('retained disposal resources cannot obtain proxy credentials or a queued certificate decision', () => {
  const f = fixture(), browser = f.manager.getOrCreate();
  browser.close = () => { throw new Error('synthetic close failure'); };
  assert.throws(() => f.manager.close());
  const boundary = CampusBrowserManager.createRequestSecurityBoundary({
    getBrowser: () => f.manager, getEngineGeneration: () => 1,
    proxyAccess: { matchesProxyChallenge: () => assert.fail('retired pages cannot query proxy credentials'),
      answerProxyChallenge: () => assert.fail('retired pages cannot borrow proxy credentials') },
  });
  boundary.proxyLogin({ preventDefault: () => assert.fail('retired proxy admission') }, 'owned', {}, {}, () => {});
  const answers = [];
  browser.handleCertificateError = () => assert.fail('retired certificate admission');
  assert.equal(f.manager.handleCertificateError({ callback: value => answers.push(value) }), false);
  assert.deepEqual(answers, [false]);
});

test('failed old disposal retries its own Browser instead of closing a reentrant replacement', () => {
  const f = fixture(), old = f.manager.getOrCreate(), replacement = new FakeBrowser({});
  let replacementCloses = 0;
  replacement.close = () => { replacementCloses++; };
  old.close = () => { f.manager.browser = replacement; throw new Error('synthetic old failure'); };
  assert.throws(() => f.manager.close());
  assert.throws(() => f.manager.getOrCreate(), { code: 'BROWSER_CLOSE_UNCONFIRMED' });
  old.close = () => 'old closed';
  assert.equal(f.manager.close(), 'old closed');
  assert.equal(replacementCloses, 0);
  assert.equal(f.manager.browser, replacement);
  assert.equal(f.manager.getOrCreate(), replacement);
});

test('successful context-switch cleanup releases a prior failed disposal fence', async () => {
  const f = fixture(), browser = f.manager.getOrCreate();
  browser.close = () => { throw new Error('synthetic failure'); };
  assert.throws(() => f.manager.close());
  assert.equal(await f.manager.closeForContextSwitch(), true);
  assert.notEqual(f.manager.getOrCreate(), browser);
});

test('reentrant explicit disposal does not repeat its effects', () => {
  const f = fixture(), browser = f.manager.getOrCreate();
  let closes = 0;
  browser.close = () => { closes++; if (closes < 3) f.manager.close(); return 'closed'; };
  assert.equal(f.manager.close(), 'closed');
  assert.equal(closes, 1);
});

test('a destroyed native window with unconfirmed cleanup remains owned', () => {
  const f = fixture(), browser = f.manager.getOrCreate();
  browser.window = { isDestroyed: () => true }; browser.close = () => undefined;
  assert.throws(() => f.manager.close(), { code: 'BROWSER_CLOSE_UNCONFIRMED' });
  assert.equal(f.manager.browser, browser);
});

test('late old-context close preserves the replacement Browser and its portal URL', async () => {
  const f = fixture();
  const old = f.manager.getOrCreate();
  let finish, retired = false;
  old.closeForContextSwitch = () => new Promise(resolve => { finish = resolve; });
  old.downloadController = { retire: () => { retired = true; } };
  const pending = f.manager.closeForContextSwitch();
  const replacement = {};
  f.manager.browser = replacement;
  f.manager.lastPortalSessionUrl = 'https://synthetic.example/new-context';
  finish(true);
  assert.equal(await pending, false);
  assert.equal(retired, true);
  assert.equal(f.manager.browser, replacement);
  assert.equal(f.manager.lastPortalSessionUrl, 'https://synthetic.example/new-context');
});

test('clearing site data closes the active Browser and clears only its bound partition', async () => {
  const calls = [];
  const partition = {
    closeAllConnections: async () => { calls.push('connections'); },
    clearStorageData: async () => { calls.push('storage'); },
    clearCache: async () => { calls.push('cache'); },
  };
  const f = fixture({
    session: {
      fromPartition(value) {
        calls.push(['partition', value]);
        return partition;
      },
    },
  });
  const browser = f.manager.getOrCreate();
  assert.equal(await f.manager.clearSiteData(), true);
  assert.equal(browser.contextClosed, true);
  assert.equal(f.manager.browser, null);
  assert.deepEqual(calls, [
    ['partition', 'persist:campus-workspace-test'],
    'connections', 'storage', 'cache',
  ]);
});

test('site-data clearing fails closed when the bound Session cannot clear storage', async () => {
  const f = fixture({ session: { fromPartition: () => ({ clearCache() {} }) } });
  assert.equal(await f.manager.clearSiteData(), false);
});

test('context switch retires workspace and certificate admission while a veto is pending', async () => {
  let commands = 0;
  const f = fixture({ showRoutingRules: () => { commands++; } });
  const browser = f.manager.getOrCreate(), closing = deferredOpen();
  browser.closeForContextSwitch = () => closing.promise;
  const pending = f.manager.closeForContextSwitch();
  for (const veto of [false, true]) {
    if (veto) { closing.resolve(false); assert.equal(await pending, false); }
    assert.equal(f.manager.ownsWebContents('owned'), false);
    const answers = [];
    assert.equal(f.manager.handleCertificateError({ callback: value => answers.push(value) }), false);
    assert.deepEqual(answers, [false]);
    assert.deepEqual(await browser.options.workspaceController.onCommand({ command: 'manage-rules' }),
      { ok: false, stale: true });
    assert.equal(commands, 0);
  }
  browser.closeForContextSwitch = async () => true;
  assert.equal(await f.manager.closeForContextSwitch(), true);
  assert.notEqual(f.manager.getOrCreate(), browser);
});

test('a school switch blocks Browser commands before its asynchronous suspension completes', async () => {
  const f = fixture(), browser = f.manager.getOrCreate(), gate = deferredOpen();
  browser.suspendRoutingPolicy = () => gate.promise;
  const pending = f.manager.suspendRoutingPolicy({ retireContext: true });
  assert.equal(f.manager.ownsWebContents('owned'), false);
  assert.throws(() => f.manager.getOrCreate(), { code: 'BROWSER_CLOSE_UNCONFIRMED' });
  assert.deepEqual(await browser.options.workspaceController.onCommand({ command: 'manage-rules' }),
    { ok: false, stale: true });
  gate.resolve();
  await pending;
  assert.equal(await f.manager.closeForContextSwitch(), true);
  assert.throws(() => f.manager.getOrCreate(), { code: 'BROWSER_CLOSE_UNCONFIRMED' });
});
