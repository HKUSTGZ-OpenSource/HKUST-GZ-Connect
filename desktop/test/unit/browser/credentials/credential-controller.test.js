'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { createSpaCredentialMonitor, SPA_CREDENTIAL_SETTLE_MS } = require('../../../../campus-preload');
const desktopRoot = path.resolve(__dirname, '..', '..', '..', '..');
const {
  CREDENTIAL_CANDIDATE_TTL_MS,
  CredentialController,
  MAX_PASSWORD_LENGTH,
  MAX_USERNAME_LENGTH,
} = require('../../../../lib/browser/credentials/credential-controller');

function fixture(overrides = {}) {
  let currentOrigin = overrides.currentOrigin || 'https://sso.example.edu';
  const prompts = [];
  const saved = [];
  const errors = [];
  const timers = [];
  const clearedTimers = [];
  const vault = overrides.vault || {
    get: async () => null,
    save: async (...values) => saved.push(values),
  };
  const dialog = overrides.dialog || {
    showMessageBox: async (_window, options) => {
      prompts.push(options);
      return { response: 0 };
    },
  };
  let window = overrides.window || { isDestroyed: () => false };
  const controller = new CredentialController({
    vault,
    dialog,
    originForTab: (tab) => tab?.origin || currentOrigin,
    windowForPrompt: () => window,
    t: (key, vars) => vars?.host ? `${key}:${vars.host}` : key,
    onError: (message) => errors.push(message),
    isContextCurrent: overrides.isContextCurrent || (() => true),
    isTabCurrent: overrides.isTabCurrent || (() => true),
    captureAdmission: overrides.captureAdmission || (() => null),
    admissionCurrent: overrides.admissionCurrent || (() => false),
    setTimer: (callback, delay) => {
      const handle = { callback, delay, unref() { this.unrefCalled = true; } };
      timers.push(handle);
      return handle;
    },
    clearTimer: (handle) => clearedTimers.push(handle),
  });
  return {
    controller,
    clearedTimers,
    errors,
    prompts,
    saved,
    setCurrentOrigin(value) { currentOrigin = value; },
    setWindow(value) { window = value; },
    timers,
  };
}

function candidate(overrides = {}) {
  return {
    origin: 'https://sso.example.edu',
    username: 'student001',
    password: 'local-secret',
    ...overrides,
  };
}

test('a pending save lookup cannot prompt in a replacement native window', async () => {
  let finish;
  const lookup = new Promise(resolve => { finish = resolve; });
  const f = fixture({ vault: { get: () => lookup, save: async () => assert.fail('stale save') } });
  const pending = f.controller.offer(candidate());
  f.setWindow({ isDestroyed: () => false }); finish(null);
  assert.equal(await pending, false);
  assert.deepEqual(f.prompts, []);
});

test('a save confirmation cannot persist after its original native window closes', async () => {
  let answer, shown; const saving = [];
  const dialogAnswer = new Promise(resolve => { answer = resolve; });
  const promptShown = new Promise(resolve => { shown = resolve; });
  const window = { isDestroyed: () => false };
  const f = fixture({ window,
    vault: { get: async () => null, save: async (...values) => { saving.push(values); } },
    dialog: { showMessageBox: () => { shown(); return dialogAnswer; } },
  });
  const value = candidate(), pending = f.controller.offer(value);
  await promptShown; window.isDestroyed = () => true;
  answer({ response: 0 }); await pending;
  assert.deepEqual(saving, []); assert.equal(value.password, '');
});

test('save lookup results cannot survive retired tab/context or swapped vault/dialog', async () => {
  for (const invalid of ['tab', 'context', 'vault', 'dialog', 'reset']) {
    let resolve, current = true;
    const result = new Promise(done => { resolve = done; });
    const f = fixture({ vault: { get: () => result, save: async () => assert.fail('stale save') },
      isContextCurrent: () => invalid !== 'context' || current,
      isTabCurrent: () => invalid !== 'tab' || current });
    const raw = candidate(), tab = {}, pending = f.controller.offer(raw, tab);
    assert.equal(raw.password, '', 'input secret ownership transfers synchronously');
    const acquired = candidate();
    if (invalid === 'vault') f.controller.vault = {};
    else if (invalid === 'dialog') f.controller.dialog = {};
    else if (invalid === 'reset') f.controller.reset();
    else current = false;
    resolve(acquired); assert.equal(await pending, false);
    assert.deepEqual(f.prompts, []); assert.equal(acquired.password, '');
    assert.equal(f.controller.offers.size, 0); assert.equal(f.controller.prompts.size, 0);
  }
});

test('tab clear/reset erase an acquired save secret before a dialog finishes', async () => {
  for (const reset of [false, true]) {
    let finish, shown;
    const result = new Promise(resolve => { finish = resolve; });
    const started = new Promise(resolve => { shown = resolve; });
    const f = fixture({ dialog: { showMessageBox: () => { shown(); return result; } } });
    const tab = {}, raw = candidate(), pending = f.controller.offer(raw, tab);
    await started;
    const offer = [...f.controller.offers.values()][0];
    assert.equal(offer.password, 'local-secret');
    if (reset) f.controller.reset(); else f.controller.clear(tab);
    assert.equal(offer.password, ''); assert.equal(offer.active, false);
    assert.equal(f.controller.prompts.size, 0);
    finish({ response: 0 }); assert.equal(await pending, false); assert.deepEqual(f.saved, []);
  }
});

test('an old offer completion cannot retire a replacement prompt for the same origin', async () => {
  const answers = []; const shown = [];
  const f = fixture({ dialog: { showMessageBox: () => {
    return new Promise(resolve => { answers.push(resolve); shown.push(true); });
  } } });
  const tab = {}, first = f.controller.offer(candidate(), tab);
  await new Promise(setImmediate); assert.equal(shown.length, 1);
  f.controller.reset();
  const second = f.controller.offer(candidate({ password: 'synthetic-replacement' }), tab);
  await new Promise(setImmediate); assert.equal(shown.length, 2);
  const replacement = [...f.controller.offers.values()][0];
  answers[0]({ response: 0 }); assert.equal(await first, false);
  assert.equal([...f.controller.offers.values()][0], replacement);
  assert.equal(f.controller.prompts.size, 1);
  answers[1]({ response: 1 }); assert.equal(await second, true);
  assert.equal(f.controller.offers.size, 0); assert.deepEqual(f.saved, []);
});

test('reset clears staged candidates/timers and popup ownership but allows ordinary reuse', () => {
  const f = fixture(), tab = {};
  f.controller.stage(tab, candidate());
  const pending = tab.pendingCredential, timer = tab.pendingCredentialTimer;
  const reservation = f.controller.reservePopup(tab), popup = {};
  assert.equal(f.controller.linkPopup(reservation, popup), true);
  f.controller.reset(); f.controller.reset();
  assert.equal(pending.password, ''); assert.equal(tab.pendingCredential, null);
  assert.equal(tab.pendingCredentialTimer, null); assert.equal(f.clearedTimers.includes(timer), true);
  assert.equal(f.controller.ownerTab(popup), popup); assert.equal(f.controller.stagedTabs.size, 0);
  assert.equal(f.controller.stage(tab, candidate()), true);
  f.controller.reset();
});

test('accepted save is origin-bound, but completion after reset cannot report current success', async () => {
  let finish, started;
  const committed = new Promise(resolve => { finish = resolve; });
  const accepted = new Promise(resolve => { started = resolve; });
  const saves = [];
  const f = fixture({ vault: { get: async () => null, save: (...args) => {
    saves.push(args); started(); return committed;
  } } });
  const pending = f.controller.offer(candidate()); await accepted;
  f.controller.reset(); finish(); assert.equal(await pending, false);
  assert.deepEqual(saves, [['https://sso.example.edu', 'student001', 'local-secret']]);
  assert.equal(f.controller.prompts.size, 0);
});

test('retired save errors are quiet and staging fails closed for inactive context', async () => {
  let reject, live = true;
  const lookup = new Promise((_resolve, fail) => { reject = fail; });
  const f = fixture({ isContextCurrent: () => live, vault: { get: () => lookup } });
  const pending = f.controller.offer(candidate()); live = false;
  reject(new Error('synthetic store error')); assert.equal(await pending, false);
  assert.deepEqual(f.errors, []);
  const raw = candidate(); assert.equal(f.controller.stage({}, raw), false);
  assert.equal(raw.password, ''); assert.equal(f.controller.stagedTabs.size, 0);
});

test('a cancelled candidate timer cannot erase a replacement candidate', () => {
  const f = fixture(), tab = {};
  f.controller.stage(tab, candidate()); const old = f.timers[0];
  f.controller.stage(tab, candidate({ password: 'synthetic-replacement' }));
  const replacement = tab.pendingCredential;
  old.callback(); assert.equal(tab.pendingCredential, replacement);
  assert.equal(replacement.password, 'synthetic-replacement');
  f.controller.reset();
});

test('timer cleanup failures still erase every staged secret and retain retry ownership', () => {
  const f = fixture(), first = {}, second = {};
  f.controller.stage(first, candidate()); f.controller.stage(second, candidate());
  const firstSecret = first.pendingCredential, secondSecret = second.pendingCredential;
  const oldClear = f.controller.clearTimer; let fail = true;
  f.controller.clearTimer = value => {
    if (fail && value === first.pendingCredentialTimer) throw new Error('synthetic timer cleanup failure');
    oldClear(value);
  };
  assert.throws(() => f.controller.reset(), /cleanup is unconfirmed/);
  assert.equal(firstSecret.password, ''); assert.equal(secondSecret.password, '');
  assert.equal(first.pendingCredential, null); assert.equal(second.pendingCredential, null);
  assert.equal(f.controller.stagedTabs.has(first), true); assert.equal(f.controller.stagedTabs.has(second), false);
  fail = false; f.controller.reset(); assert.equal(f.controller.stagedTabs.size, 0);
});

test('staging accepts only the exact current HTTPS origin and bounded values', () => {
  const { controller, timers } = fixture();
  const tab = {};
  for (const invalid of [
    candidate({ origin: 'http://sso.example.edu' }),
    candidate({ origin: 'https://sso.example.edu/' }),
    candidate({ origin: 'https://other.example.edu' }),
    candidate({ password: '' }),
    candidate({ username: 'u'.repeat(MAX_USERNAME_LENGTH + 1) }),
    candidate({ password: 'p'.repeat(MAX_PASSWORD_LENGTH + 1) }),
  ]) {
    assert.equal(controller.stage(tab, invalid), false);
  }

  assert.equal(controller.stage(tab, candidate()), true);
  assert.deepEqual(tab.pendingCredential, {
    origin: 'https://sso.example.edu',
    username: 'student001',
    password: 'local-secret',
    navigationCommitted: false,
    navigationSuccessful: false,
    destinationOrigin: '',
    challengeObserved: false,
    challengeReady: false,
  });
  assert.equal(timers.length, 1);
  assert.equal(timers[0].delay, CREDENTIAL_CANDIDATE_TTL_MS);
  assert.equal(timers[0].unrefCalled, true);
});

test('a candidate is offered only after a successful matching page state', async () => {
  const state = fixture();
  const tab = {};
  state.controller.stage(tab, candidate());
  assert.equal(await state.controller.confirmPageState(tab, {
    origin: 'https://sso.example.edu', hasLoginForm: false, hasChallengeForm: false,
  }), false, 'submission alone must never prompt');
  assert.equal(state.prompts.length, 0);

  // SSO may finish on a different HTTPS origin. The destination page state
  // must match the live tab, while the saved scope remains the form origin.
  assert.equal(state.controller.markNavigation(tab, 'https://portal.example.edu/home', 302), true);
  state.setCurrentOrigin('https://portal.example.edu');
  assert.equal(await state.controller.confirmPageState(tab, {
    origin: 'https://portal.example.edu', hasLoginForm: false, hasChallengeForm: false,
  }), true);
  assert.equal(state.prompts.length, 1);
  assert.deepEqual(state.saved, [[
    'https://sso.example.edu', 'student001', 'local-secret',
  ]]);
  assert.equal(tab.pendingCredential, null);
});

test('a stable SPA transition can offer an exact-origin candidate without navigation', async () => {
  const state = fixture();
  const tab = {};
  state.controller.stage(tab, candidate());

  assert.equal(await state.controller.confirmPageState(tab, {
    origin: 'https://sso.example.edu',
    hasLoginForm: false,
    hasChallengeForm: false,
    transition: 'same-document',
  }), true);
  assert.equal(state.prompts.length, 1, 'SPA success still requires an explicit user prompt');
  assert.deepEqual(state.saved, [[
    'https://sso.example.edu', 'student001', 'local-secret',
  ]]);
  assert.equal(tab.pendingCredential, null);
});

test('a challenge page cannot confirm login and retains the candidate only for its bounded TTL', async () => {
  const state = fixture();
  const tab = {};
  state.controller.stage(tab, candidate());
  state.controller.markNavigation(tab, 'https://sso.example.edu/mfa', 302);

  assert.equal(await state.controller.confirmPageState(tab, {
    origin: 'https://sso.example.edu',
    hasLoginForm: false,
    hasChallengeForm: true,
  }), false);
  assert.equal(state.prompts.length, 0);
  assert.ok(tab.pendingCredential, 'MFA progress is not a failed password submission');

  assert.equal(await state.controller.confirmPageState(tab, {
    origin: 'https://sso.example.edu',
    hasLoginForm: false,
    hasChallengeForm: false,
  }), true, 'an explicit later post-challenge page can offer the original password');
  assert.equal(state.prompts.length, 1);
  assert.equal(tab.pendingCredential, null);
});

test('a committed challenge may finish inside the same SPA document only after being observed', async () => {
  const state = fixture();
  const tab = {};
  state.controller.stage(tab, candidate());
  state.controller.markNavigation(tab, 'https://mfa.example.edu/challenge', 302);
  state.setCurrentOrigin('https://mfa.example.edu');

  assert.equal(await state.controller.confirmPageState(tab, {
    origin: 'https://mfa.example.edu',
    hasLoginForm: false,
    hasChallengeForm: false,
    transition: 'same-document',
  }), false, 'an unobserved DOM change is not challenge completion evidence');
  assert.equal(await state.controller.confirmPageState(tab, {
    origin: 'https://mfa.example.edu',
    hasLoginForm: false,
    hasChallengeForm: true,
  }), false);
  assert.equal(await state.controller.confirmPageState(tab, {
    origin: 'https://mfa.example.edu',
    hasLoginForm: false,
    hasChallengeForm: false,
    transition: 'same-document',
  }), true);
  assert.equal(state.prompts.length, 1);
  assert.deepEqual(state.saved, [[
    'https://sso.example.edu', 'student001', 'local-secret',
  ]]);
});

test('a popup challenge blocks the opener and never receives a password copy', async () => {
  const state = fixture();
  const owner = { origin: 'https://sso.example.edu' };
  const popup = { origin: 'https://mfa.example.edu' };
  state.controller.stage(owner, candidate());
  state.controller.markNavigation(owner, 'https://sso.example.edu/waiting', 200);

  const reservation = state.controller.reservePopup(owner);
  assert.equal(await state.controller.confirmPageState(owner, {
    origin: owner.origin, hasLoginForm: false, hasChallengeForm: false,
  }), false, 'a deferred popup blocks the opener before the new tab exists');
  assert.equal(state.controller.linkPopup(reservation, popup), true);
  assert.equal(popup.pendingCredential, undefined, 'the password is owned only by the opener');

  state.controller.markNavigation(popup, 'https://mfa.example.edu/challenge', 200);
  assert.equal(await state.controller.confirmPageState(popup, {
    origin: popup.origin, hasLoginForm: false, hasChallengeForm: true,
  }), false);
  assert.equal(await state.controller.confirmPageState(owner, {
    origin: owner.origin, hasLoginForm: false, hasChallengeForm: false,
  }), false, 'the waiting opener cannot conclude success during popup MFA');
  assert.equal(await state.controller.confirmPageState(popup, {
    origin: popup.origin, hasLoginForm: false, hasChallengeForm: false,
  }), true, 'the observed challenge tab may provide post-challenge evidence');
  assert.equal(state.prompts.length, 1);
  assert.deepEqual(state.saved, [[
    'https://sso.example.edu', 'student001', 'local-secret',
  ]]);
});

test('closing a challenge popup requires a fresh opener navigation before saving', async () => {
  const state = fixture();
  const owner = { origin: 'https://sso.example.edu' };
  const popup = { origin: 'https://mfa.example.edu' };
  state.controller.stage(owner, candidate());
  state.controller.markNavigation(owner, 'https://sso.example.edu/waiting', 200);
  const reservation = state.controller.reservePopup(owner);
  state.controller.linkPopup(reservation, popup);
  state.controller.markNavigation(popup, 'https://mfa.example.edu/challenge', 200);
  await state.controller.confirmPageState(popup, {
    origin: popup.origin, hasLoginForm: false, hasChallengeForm: true,
  });
  state.controller.closeTab(popup);

  assert.equal(await state.controller.confirmPageState(owner, {
    origin: owner.origin, hasLoginForm: false, hasChallengeForm: false,
  }), false, 'the pre-challenge waiting document is stale');
  assert.equal(state.prompts.length, 0);
  state.controller.markNavigation(owner, 'https://sso.example.edu/home', 200);
  assert.equal(await state.controller.confirmPageState(owner, {
    origin: owner.origin, hasLoginForm: false, hasChallengeForm: false,
  }), true);
  assert.equal(state.prompts.length, 1);
});

function popupBarrierFixture() {
  let revision = 0, live = true, destroyed = false, now = 0, observerCallback, captureSequence = 0;
  const messages = [], reports = [], completions = [], delayedBarriers = [], monitorTimers = [];
  const pageDocument = { documentElement: {}, forms: [], body: { innerText: 'Second-factor verification' } };
  const pageLocation = { protocol: 'https:', origin: 'https://sso.example.edu' };
  const state = fixture({
    isContextCurrent: () => live,
    captureAdmission: () => ({ revision }),
    admissionCurrent: admission => live && admission?.revision === revision,
  });
  const owner = { origin: pageLocation.origin, view: { webContents: {
    isDestroyed: () => destroyed,
    send(channel, payload) {
      messages.push({ channel, payload });
      if (channel === 'campus-credential-challenge-barrier') {
        if (f.delayAck) delayedBarriers.push(payload);
        else monitor.establishChallengeBarrier(payload);
      } else if (channel === 'campus-credential-recheck') monitor.requestChallengeRecheck(payload);
      else assert.fail(`unexpected credential channel: ${channel}`);
    },
  } } };
  class Observer {
    constructor(callback) { observerCallback = callback; }
    observe() {} disconnect() {} takeRecords() { return []; }
  }
  const createMonitor = () => createSpaCredentialMonitor({ pageDocument, pageLocation, MutationObserverClass: Observer,
    createCaptureToken: () => `00000000-0000-4000-8000-${String(++captureSequence).padStart(12, '0')}`,
    onState: value => { reports.push(value); completions.push(state.controller.confirmPageState(owner, value)); },
    setTimer: (callback, delay) => {
      const timer = { callback, at: now + delay, active: true, unref() {} };
      monitorTimers.push(timer); return timer;
    },
    clearTimer: timer => { timer.active = false; },
  });
  let monitor = createMonitor();
  const popup = { origin: 'https://mfa.example.edu' };
  const f = { ...state, owner, popup, monitor, messages, reports, pageDocument, delayAck: false,
    async beginChallenge() {
      monitor.arm(owner.origin);
      state.controller.stage(owner, candidate({ captureToken: monitor.captureToken }));
      state.controller.linkPopup(state.controller.reservePopup(owner), popup);
      state.controller.markNavigation(popup, 'https://mfa.example.edu/challenge', 200);
      await state.controller.confirmPageState(popup, {
        origin: popup.origin, hasLoginForm: false, hasChallengeForm: true,
      });
      await this.flush();
    },
    async newChallengeDocument(staleCaptureToken) {
      revision++; monitor.stop();
      pageDocument.body.innerText = 'Second-factor verification';
      monitor = createMonitor(); this.monitor = monitor; monitor.arm(owner.origin);
      state.controller.markNavigation(owner, `${owner.origin}/new-challenge`, 200);
      if (staleCaptureToken) await state.controller.confirmPageState(owner, { origin: owner.origin,
        hasLoginForm: false, hasChallengeForm: true, captureToken: staleCaptureToken });
      await state.controller.confirmPageState(owner, { origin: owner.origin,
        hasLoginForm: false, hasChallengeForm: true, captureToken: monitor.captureToken });
      await this.flush();
    },
    async flush() { await Promise.all(completions.splice(0)); },
    async advance(milliseconds) {
      now += milliseconds;
      for (const timer of monitorTimers) if (timer.active && timer.at <= now) {
        timer.active = false; timer.callback();
      }
      await this.flush();
    },
    mutate(text) { pageDocument.body.innerText = text; observerCallback([{ type: 'childList' }]); },
    deliverAck() { monitor.establishChallengeBarrier(delayedBarriers.shift()); },
    rechecks: () => messages.filter(message => message.channel === 'campus-credential-recheck'),
    navigate() { revision++; }, retireContext() { live = false; }, destroy() { destroyed = true; },
    dispose() { monitor.stop(); state.controller.reset(); },
  };
  return f;
}

test('popup settlement requires a fresh retirement sample after an earlier owner report was blocked', async () => {
  const f = popupBarrierFixture();
  await f.beginChallenge();
  assert.equal(f.messages.length, 1, 'challenge observation requests one owner barrier');
  assert.equal(f.owner.pendingCredential.challengeObserved, true);
  assert.equal(f.owner.pendingCredential.challengeReady, true);
  const candidateTimer = f.owner.pendingCredentialTimer;
  f.mutate('Signed in'); await f.advance(SPA_CREDENTIAL_SETTLE_MS);
  assert.equal(f.prompts.length, 0, 'the active popup still blocks the settled owner');
  const earlier = f.reports.at(-1);
  assert.equal(earlier.rechecked, false);
  f.controller.closeTab(f.popup); f.controller.closeTab(f.popup);
  assert.equal(f.rechecks().length, 1);
  assert.equal(f.owner.pendingCredentialTimer, candidateTimer, 'retirement never extends the candidate TTL');
  assert.equal(await f.controller.confirmPageState(f.owner, earlier), false,
    'an in-flight pre-retirement report is not a fresh recheck');
  await f.advance(SPA_CREDENTIAL_SETTLE_MS - 1);
  assert.equal(f.prompts.length, 0);
  await f.advance(1);
  assert.equal(f.prompts.length, 1); assert.equal(f.saved.length, 1);
  assert.equal(f.owner.pendingCredential, null); f.dispose();
});

test('closing before the barrier ACK waits without relaxing immediate challenge protection', async () => {
  const f = popupBarrierFixture(); f.delayAck = true;
  await f.beginChallenge();
  assert.equal(f.owner.pendingCredential.challengeObserved, true);
  assert.equal(f.owner.pendingCredential.challengeReady, false);
  f.controller.closeTab(f.popup);
  assert.equal(f.rechecks().length, 0);
  f.deliverAck(); await f.flush();
  assert.equal(f.owner.pendingCredential.challengeReady, true);
  assert.equal(f.rechecks().length, 1);
  f.mutate('Signed in'); await f.advance(SPA_CREDENTIAL_SETTLE_MS);
  assert.equal(f.prompts.length, 1); f.dispose();
});

test('a popup candidate can complete a real new owner challenge document without accepting old state', async () => {
  const f = popupBarrierFixture(); await f.beginChallenge();
  const oldAck = f.reports[0];
  f.controller.closeTab(f.popup);
  await f.newChallengeDocument(oldAck.captureToken);
  assert.equal(f.owner.pendingCredential.challengeReady, true,
    'a stale arm token cannot deduplicate away the real new document barrier');
  const currentBarrier = f.controller.flowFor(f.owner).barrier;
  await f.controller.confirmPageState(f.owner, { origin: f.owner.origin,
    hasLoginForm: false, hasChallengeForm: true, captureToken: oldAck.captureToken });
  assert.equal(f.controller.flowFor(f.owner).barrier, currentBarrier,
    'a late old challenge state cannot replace the acknowledged current barrier');
  const retained = f.owner.pendingCredential;
  for (const hasLoginForm of [false, true]) {
    assert.equal(await f.controller.confirmPageState(f.owner, { ...oldAck, hasLoginForm,
      hasChallengeForm: false, transition: 'same-document', domRevision: oldAck.domRevision + 1,
      rechecked: true }), false);
    assert.equal(f.owner.pendingCredential, retained);
  }
  f.mutate('Signed in'); await f.advance(SPA_CREDENTIAL_SETTLE_MS);
  assert.equal(f.prompts.length, 1, 'a fresh committed challenge document can complete its own SPA transition');
  assert.equal(f.saved.length, 1); assert.equal(f.owner.pendingCredential, null);
  f.dispose();
});

test('a delayed old document state cannot replace a current barrier while its ACK is in flight', async () => {
  const f = popupBarrierFixture(); await f.beginChallenge();
  const oldCaptureToken = f.reports[0].captureToken;
  f.controller.closeTab(f.popup); f.delayAck = true;
  await f.newChallengeDocument();
  await f.controller.confirmPageState(f.owner, { origin: f.owner.origin,
    hasLoginForm: false, hasChallengeForm: true, captureToken: oldCaptureToken });
  f.deliverAck(); await f.flush();
  assert.equal(f.owner.pendingCredential.challengeReady, true,
    'the real current document ACK must remain admissible after an old document state arrives');
  f.mutate('Signed in'); await f.advance(SPA_CREDENTIAL_SETTLE_MS);
  assert.equal(f.prompts.length, 1); assert.equal(f.saved.length, 1);
  f.dispose();
});

test('all retired owner monitor identities remain ineligible across successive challenge documents', async () => {
  const f = popupBarrierFixture(); await f.beginChallenge();
  const firstToken = f.reports[0].captureToken;
  f.controller.closeTab(f.popup); await f.newChallengeDocument();
  const secondToken = f.monitor.captureToken;
  f.delayAck = true; await f.newChallengeDocument();
  const current = f.controller.flowFor(f.owner).barrier, candidate = f.owner.pendingCredential;
  for (const captureToken of [firstToken, secondToken]) {
    for (const state of [
      { hasLoginForm: false, hasChallengeForm: true },
      { hasLoginForm: true, hasChallengeForm: false },
      { hasLoginForm: false, hasChallengeForm: false },
    ]) {
      assert.equal(await f.controller.confirmPageState(f.owner, {
        origin: f.owner.origin, captureToken, ...state,
      }), false);
      assert.equal(f.controller.flowFor(f.owner).barrier, current);
      assert.equal(f.owner.pendingCredential, candidate);
    }
  }
  assert.equal(f.prompts.length, 0); f.deliverAck(); await f.flush();
  f.mutate('Signed in'); await f.advance(SPA_CREDENTIAL_SETTLE_MS);
  assert.equal(f.prompts.length, 1); assert.equal(f.saved.length, 1);
  f.dispose();
});

test('cancelled neutral, early-complete and unchanged challenge pages cannot become successful through recheck', async () => {
  for (const text of ['Please wait', 'Signed in', 'Second-factor verification']) {
    const f = popupBarrierFixture(); f.pageDocument.body.innerText = text;
    await f.beginChallenge();
    f.controller.closeTab(f.popup);
    f.mutate(`${text}.`); await f.advance(SPA_CREDENTIAL_SETTLE_MS);
    assert.equal(f.prompts.length, 0); assert.equal(f.saved.length, 0);
    assert.ok(f.owner.pendingCredential);
    assert.equal(f.rechecks().length, text === 'Second-factor verification' ? 1 : 0);
    f.dispose();
  }
});

test('only the last popup or reservation retirement requests a sample and transfer has no empty gap', async () => {
  const f = popupBarrierFixture(); await f.beginChallenge();
  const reservation = f.controller.reservePopup(f.owner);
  f.controller.closeTab(f.popup);
  assert.equal(f.rechecks().length, 0);
  const otherPopup = { origin: 'https://mfa.example.edu' };
  assert.equal(f.controller.linkPopup(reservation, otherPopup), true);
  assert.equal(f.rechecks().length, 0, 'reservation transfer must remain continuously outstanding');
  f.controller.closeTab(otherPopup); f.controller.releasePopup(reservation);
  assert.equal(f.rechecks().length, 1);
  f.dispose();
});

test('old reservations cannot attach to or decrement a replacement candidate flow', () => {
  const f = fixture(), owner = {}, stalePopup = {};
  f.controller.stage(owner, candidate());
  const stale = f.controller.reservePopup(owner);
  f.controller.stage(owner, candidate({ password: 'replacement-secret' }));
  const current = f.controller.reservePopup(owner);
  assert.equal(f.controller.linkPopup(stale, stalePopup), false);
  assert.equal(f.controller.flowFor(owner).reservations, 1);
  assert.equal(f.controller.ownerTab(stalePopup), stalePopup);
  assert.equal(f.controller.releasePopup(stale), false);
  assert.equal(f.controller.releasePopup(current), true);
  assert.equal(f.controller.flowFor(owner).reservations, 0);
  f.controller.reset();
});

test('expired, navigated, replaced, destroyed and retired owners reject stale barriers and success reports', async () => {
  for (const reason of ['ttl', 'navigation', 'replacement', 'destroyed', 'context', 'clear']) {
    const f = popupBarrierFixture(); await f.beginChallenge();
    const ack = f.reports[0], retained = f.owner.pendingCredential;
    if (reason === 'ttl') f.timers[0].callback();
    else if (reason === 'navigation') f.navigate();
    else if (reason === 'replacement') f.controller.stage(f.owner, candidate({ password: 'replacement-secret' }));
    else if (reason === 'destroyed') f.destroy();
    else if (reason === 'context') f.retireContext();
    else f.controller.clear(f.owner);
    f.controller.closeTab(f.popup);
    assert.equal(await f.controller.confirmPageState(f.owner, ack), false);
    assert.equal(await f.controller.confirmPageState(f.owner, { ...ack,
      hasLoginForm: false, hasChallengeForm: false, transition: 'same-document',
      domRevision: ack.domRevision + 1, rechecked: true }), false);
    assert.equal(f.rechecks().length, 0, reason);
    assert.equal(f.prompts.length, 0, reason); assert.equal(f.saved.length, 0, reason);
    if (['ttl', 'replacement', 'clear'].includes(reason)) assert.equal(retained.password, '');
    f.dispose();
  }
});

test('barrier ACK is non-completing and malformed or duplicate evidence cannot alter its floor', async () => {
  const f = popupBarrierFixture(); f.delayAck = true; await f.beginChallenge();
  const request = f.messages[0].payload;
  const ack = { origin: f.owner.origin, hasLoginForm: true, hasChallengeForm: false,
    transition: 'challenge-barrier-ack', barrierToken: request.token, domRevision: 4,
    captureToken: request.captureToken };
  for (const invalid of [ { ...ack, barrierToken: request.token + 1 },
    { ...ack, origin: 'https://other.example.edu' }, { ...ack, domRevision: -1 } ]) {
    assert.equal(await f.controller.confirmPageState(f.owner, invalid), false);
    assert.equal(f.owner.pendingCredential.challengeReady, false);
  }
  assert.equal(await f.controller.confirmPageState(f.owner, ack), false);
  assert.equal(f.owner.pendingCredential.challengeReady, true);
  assert.ok(f.owner.pendingCredential, 'a login-form ACK must not enter the ordinary rejection branch');
  assert.equal(await f.controller.confirmPageState(f.owner, { ...ack, domRevision: 0 }), false);
  f.controller.closeTab(f.popup);
  const retained = f.owner.pendingCredential;
  for (const invalid of [
    { ...ack, transition: 'same-document', barrierToken: request.token + 1, domRevision: 5, rechecked: true },
    { ...ack, hasLoginForm: false, transition: 'same-document', domRevision: 4, rechecked: true },
    { ...ack, hasLoginForm: false, transition: 'same-document', domRevision: 5, rechecked: false },
  ]) {
    assert.equal(await f.controller.confirmPageState(f.owner, invalid), false);
    assert.equal(f.owner.pendingCredential, retained, 'stale evidence cannot consume or clear the candidate');
  }
  assert.equal(f.prompts.length, 0); f.dispose();
});

test('missing challenge classification is never accepted as post-login evidence', async () => {
  const state = fixture();
  const tab = {};
  state.controller.stage(tab, candidate());
  state.controller.markNavigation(tab, 'https://sso.example.edu/home', 200);
  assert.equal(await state.controller.confirmPageState(tab, {
    origin: 'https://sso.example.edu',
    hasLoginForm: false,
  }), false);
  assert.equal(state.prompts.length, 0);
  assert.ok(tab.pendingCredential);
});

test('SPA evidence cannot cross origins or override a main-frame navigation', async () => {
  const state = fixture();
  const tab = {};
  state.controller.stage(tab, candidate());
  assert.equal(await state.controller.confirmPageState(tab, {
    origin: 'https://other.example.edu',
    hasLoginForm: false,
    hasChallengeForm: false,
    transition: 'same-document',
  }), false);
  assert.equal(state.prompts.length, 0);
  assert.ok(tab.pendingCredential);

  state.controller.markNavigation(tab, 'https://sso.example.edu/home', 200);
  assert.equal(await state.controller.confirmPageState(tab, {
    origin: 'https://sso.example.edu',
    hasLoginForm: false,
    hasChallengeForm: false,
    transition: 'same-document',
  }), false, 'a committed document must use navigation evidence instead');
  assert.equal(state.prompts.length, 0);
});

test('a failed same-document login clears its staged password', async () => {
  const state = fixture();
  const tab = {};
  state.controller.stage(tab, candidate({ password: 'wrong-secret' }));
  const retained = tab.pendingCredential;
  assert.equal(await state.controller.confirmPageState(tab, {
    origin: 'https://sso.example.edu',
    hasLoginForm: true,
    hasChallengeForm: false,
    transition: 'same-document',
  }), false);
  assert.equal(retained.password, '');
  assert.equal(tab.pendingCredential, null);
  assert.equal(state.prompts.length, 0);
});

test('401, 403, other rejected responses, and insecure navigation clear secrets immediately', () => {
  for (const [url, status] of [
    ['https://sso.example.edu/login', 401],
    ['https://sso.example.edu/login', 403],
    ['https://sso.example.edu/login', 500],
    ['http://sso.example.edu/login', 302],
  ]) {
    const { controller } = fixture();
    const tab = {};
    controller.stage(tab, candidate());
    const retained = tab.pendingCredential;
    assert.equal(controller.markNavigation(tab, url, status), false);
    assert.equal(retained.password, '', `${status} must erase the staged secret`);
    assert.equal(tab.pendingCredential, null);
  }
});

test('a completed page that still has a login form clears the candidate', async () => {
  const state = fixture();
  const tab = {};
  state.controller.stage(tab, candidate({ password: 'wrong-secret' }));
  const retained = tab.pendingCredential;
  state.controller.markNavigation(tab, 'https://sso.example.edu/login?error=1', 200);
  assert.equal(await state.controller.confirmPageState(tab, {
    origin: 'https://sso.example.edu', hasLoginForm: true, hasChallengeForm: false,
  }), false);
  assert.equal(retained.password, '');
  assert.equal(tab.pendingCredential, null);
  assert.equal(state.prompts.length, 0);
});

test('timeout and every browser lifecycle cleanup use one zeroizing clear operation', () => {
  for (const reason of ['timeout', 'failed navigation', 'route change', 'tab close', 'renderer crash']) {
    const state = fixture();
    const tab = {};
    state.controller.stage(tab, candidate({ password: `${reason}-secret` }));
    const retained = tab.pendingCredential;
    if (reason === 'timeout') state.timers[0].callback();
    else state.controller.clear(tab);
    assert.equal(retained.password, '', `${reason} did not erase the candidate`);
    assert.equal(tab.pendingCredential, null);
  }
});

test('stale page state cannot confirm a candidate and remains bounded by its timer', async () => {
  const state = fixture();
  const tab = {};
  state.controller.stage(tab, candidate());
  state.controller.markNavigation(tab, 'https://portal.example.edu/home', 200);
  state.setCurrentOrigin('https://newer.example.edu');
  assert.equal(await state.controller.confirmPageState(tab, {
    origin: 'https://portal.example.edu', hasLoginForm: false, hasChallengeForm: false,
  }), false);
  assert.ok(tab.pendingCredential, 'a stale prior document must not consume a newer flow');
  state.timers[0].callback();
  assert.equal(tab.pendingCredential, null);
});

test('save prompts are single-flight per origin and every candidate copy is erased', async () => {
  let resolvePrompt;
  const promptStarted = new Promise((resolve) => { resolvePrompt = resolve; });
  let releasePrompt;
  const promptFinished = new Promise((resolve) => { releasePrompt = resolve; });
  let promptCount = 0;
  const state = fixture({
    dialog: {
      showMessageBox: async () => {
        promptCount++;
        resolvePrompt();
        await promptFinished;
        return { response: 1 };
      },
    },
  });
  const first = candidate({ password: 'first-secret' });
  const second = candidate({ password: 'second-secret' });
  const firstOffer = state.controller.offer(first);
  await promptStarted;
  assert.equal(await state.controller.offer(second), false);
  assert.equal(second.password, '', 'the suppressed duplicate must be erased');
  releasePrompt();
  assert.equal(await firstOffer, true);
  assert.equal(first.password, '');
  assert.equal(promptCount, 1);
  assert.equal(state.controller.prompts.size, 0);
});

test('CampusBrowser delegates candidate state and keeps all lifecycle clear calls', () => {
  const source = fs.readFileSync(
    path.join(desktopRoot, 'lib', 'browser', 'session', 'campus-browser.js'),
    'utf8',
  );
  assert.match(source, /new CredentialController\(\{/);
  assert.match(source, /this\.credentialController\.stage\(tab, candidate\)/);
  assert.match(source, /this\.credentialController\.confirmPageState\(tab, state\)/);
  const page = fs.readFileSync(path.join(desktopRoot, 'lib', 'browser', 'toolbar', 'browser-toolbar-owner.js'), 'utf8');
  assert.match(page, /this\.effects\.markCredentialNavigation\(tab, url, code\)/);
  const failure = page.slice(page.indexOf('\n  renderFailure('), page.indexOf('\n  handleRendererCrash('));
  assert.match(failure, /this\.effects\.clearCredentialCandidate\(tab\)/,
    'the actual page-failure owner must clear staged credentials before rendering');
  assert.match(page.slice(page.indexOf('const failed ='), page.indexOf("on('did-fail-load'")),
    /this\.renderFailure\(record, url, description\)/);
  assert.match(page.slice(page.indexOf('\n  handleRendererCrash('), page.indexOf('\nclass BrowserViewportOwner')),
    /this\.renderFailure\(record,/,
    'renderer crashes use the same credential-clearing failure boundary');
  assert.match(source.slice(source.indexOf('\n  handleRendererCrash('), source.indexOf('\n  async manageCredential(')),
    /this\.pagePresentationOwner\.handleRendererCrash\(tab, details\)/);
  const routeStart = source.indexOf('\n  async setTabRoute');
  assert.notEqual(routeStart, -1);
  assert.match(source.slice(routeStart, routeStart + 110), /this\.routeCommands\.set\(id, route\)/);
  const routeOwner = fs.readFileSync(path.join(desktopRoot, 'lib', 'browser', 'session', 'browser-session-manager.js'), 'utf8');
  const routeCommand = routeOwner.slice(routeOwner.indexOf('class BrowserRouteCommandOwner'), routeOwner.indexOf('\nfunction calendarWeekQuery'));
  assert.match(routeCommand, /this\.clearCredentialCandidate\(tab\)/,
    'the actual route-command owner still invalidates staged login evidence before awaiting readiness');
  const closeStart = source.indexOf('\n  closeTab(id)');
  assert.notEqual(closeStart, -1);
  const owner = fs.readFileSync(path.join(desktopRoot, 'lib', 'browser', 'tabs', 'tab-manager.js'), 'utf8');
  assert.match(source.slice(closeStart, closeStart + 100), /this\.tabManager\.close\(id\)/);
  assert.match(source, /closeTabState: tab => \{\s+try \{ this\.pagePresentationOwner\.detach\(tab\); \}\s+finally \{\s+try \{ this\.credentialCommands\.clearTab\(tab\); \}\s+finally \{ this\.credentialController\.closeTab\(tab\); \}/);
  assert.match(owner.slice(owner.indexOf('\n  close(id)'), owner.indexOf('\n  clearTransientState()')),
    /this\.effects\.closeTabState\(tab\)/,
    'closing a popup must unlink it without copying or prematurely consuming the owner secret');
  const manager = fs.readFileSync(
    path.join(desktopRoot, 'lib', 'browser', 'session', 'campus-browser-manager.js'),
    'utf8',
  );
  const windowClose = manager.indexOf("window.on('closed'");
  assert.notEqual(windowClose, -1);
  assert.match(manager.slice(windowClose, windowClose + 120), /this\.retire\(record\)/);
  assert.match(manager, /this\.onClosed\(record\.window\)/);
  assert.match(source, /onClosed: \(\) => this\.handleWindowClosed\(\)/);
  const browserClose = source.indexOf('\n  handleWindowClosed()');
  assert.notEqual(browserClose, -1);
  assert.match(source.slice(browserClose, browserClose + 120), /this\.teardownOwner\.closed\(\)/);
  const teardown = fs.readFileSync(path.join(desktopRoot, 'lib', 'browser', 'session', 'browser-session-manager.js'), 'utf8');
  assert.match(teardown.slice(teardown.indexOf('\n  closed()'), teardown.indexOf('\n  close()')),
    /this\.tabs\.closeViews\(\)/);
  assert.match(source, /clearCredentialCandidate: tab => this\.clearCredentialCandidate\(tab\)/);
  assert.match(owner.slice(owner.indexOf('\n  clearTransientState()'), owner.indexOf('\n  closeViews(')), /this\.closeViews\(false\)/);
  assert.match(owner.slice(owner.indexOf('\n  closeViews('), owner.indexOf('\nclass BrowserNavigationOwner')),
    /this\.effects\.clearCredentialCandidate\(tab\)/);
  const noWindowClose = source.indexOf('\n  close()');
  assert.match(source.slice(noWindowClose, noWindowClose + 100), /this\.teardownOwner\.close\(\)/);
  assert.match(teardown.slice(teardown.indexOf('\n  close()'), teardown.indexOf('\nfunction calendarWeekQuery')),
    /this\.tabs\.clearTransientState\(\)/);
});
