'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { MyPortalDataRuntime, hkustMyPortalSources } = require('../../../lib/browser/session/browser-session-manager');
const { projectScheduleDay, projectScheduleWeek, projectNews } = require('../../../lib/browser/session/myportal-catalog');

const portalUrl = 'https://portal.example.test/';
const checkedAt = Date.parse('2027-01-11T01:00:00Z');
const event = (id, offset = 0) => ({
  id, title: 'Synthetic class', startsAt: checkedAt + offset, endsAt: checkedAt + offset + 60_000,
});

function runtimeFor(sources) {
  return new MyPortalDataRuntime({
    electronSession: { fromPartition: () => ({}) }, getPartition: () => 'persist:fixture',
    getPortalUrl: () => portalUrl, getSessionUrlHint: () => portalUrl, now: () => checkedAt,
    getSources: () => sources,
  });
}

test('a calendar day prioritizes nested lists, bounds them in source order and distinguishes unknown data', () => {
  const rows = Array.from({ length: 64 }, (_, index) => event(String(index)));
  const items = projectScheduleDay([event('direct'), { list: rows.slice(0, 10), events: rows.slice(10) },
    { calendarList: [{ title: 'outside daily limit' }] }], portalUrl);
  assert.deepEqual(items.map(item => item.id), rows.map(item => item.id));
  assert.deepEqual(projectScheduleDay([{ day: 'Monday', teachingWeek: 1, isHoliday: false }], portalUrl), []);
  assert.throws(() => projectScheduleDay([{ day: 'Monday' }], portalUrl), { code: 'PORTAL_RESPONSE_INVALID' });
  assert.throws(() => projectScheduleDay([{ events: [{}] }], portalUrl), { code: 'PORTAL_RESPONSE_INVALID' });
});

test('the weekly limit follows deduplication, preserves same-time events and keeps the earliest 64', () => {
  const monday = Array.from({ length: 64 }, (_, index) => event(String(index), index + 1));
  const tuesday = [event('0', 0), { ...event('0', 1), title: 'Duplicate occurrence' },
    { ...event('0', 1), endsAt: checkedAt + 90_000 }, event('other', 1)];
  const result = projectScheduleWeek([monday, tuesday, [], [], [], [], []], checkedAt);
  assert.equal(result.items.length, 64);
  assert.deepEqual(result.items.slice(0, 4), [tuesday[0], monday[0], tuesday[2], tuesday[3]]);
  assert.equal(result.items.at(-1).id, '60');
  assert.equal(monday.length, 64);
});

test('the news adapter bounds, resolves and sanitizes links without copying source fields', () => {
  const rows = ['/notice', 'http://insecure.example.test/', 'https://user@unsafe.example.test/', '/extra']
    .map(link => ({ subject: 'Synthetic notice', date: checkedAt / 1000, link, internal: 'unshared' }));
  const result = projectNews({ data: { rows } }, portalUrl, checkedAt);
  assert.deepEqual(result.items.map(({ url }) => url), [portalUrl + 'notice', null, null]);
  assert.deepEqual(result.items[0], { id: 'news-1', title: 'Synthetic notice',
    publishedAt: checkedAt, unread: false, url: portalUrl + 'notice' });
  assert.deepEqual(projectNews({ count: 0 }, portalUrl, checkedAt).items, []);
});

test('all portal readers reject malformed JSON without exposing source text or native parser errors', async () => {
  for (const source of Object.values(hkustMyPortalSources)) {
    for (const body of ['{"unshared": invalid}', 'callback({"unshared": invalid});']) {
      const session = { fetch: async () => ({ status: 200, text: async () => body }) };
      await assert.rejects(source.read({ session, portalUrl, checkedAt }), error => {
        assert.equal(error.code, 'PORTAL_RESPONSE_INVALID');
        assert.doesNotMatch(error.message, /unshared/u);
        return true;
      });
    }
  }
});

test('opaque redirects retain the distinct catalog and personal source policies', async () => {
  for (const [name, source] of Object.entries(hkustMyPortalSources)) {
    for (const status of [0, 302]) {
      let bodyReads = 0;
      const session = { fetch: async () => ({ status, text: async () => { bodyReads++; } }) };
      await assert.rejects(source.read({ session, portalUrl, checkedAt }), {
        code: name === 'catalog' ? 'PORTAL_RESPONSE_INVALID' : 'PORTAL_SESSION_EXPIRED',
      });
      assert.equal(bodyReads, 0);
    }
  }
});

test('refresh reuses verified immutable data only and never trusts a frozen source object', async () => {
  const news = { id: 'n', title: 'Original', publishedAt: checkedAt, internal: 'unshared' };
  const source = items => Object.freeze({ read: async () => Object.freeze({ state: 'ready', items }) });
  const runtime = runtimeFor({
    news: source([news]), schedule: source([event('new')]),
    loans: source([{ id: 'loan', title: 'Invalid', dueAt: 0 }]),
  });
  const first = await runtime.snapshot();
  news.title = 'Changed';
  const next = await runtime.refreshSchedule();
  assert.equal(next.modules.loans.state, 'failed');
  assert.equal(next.modules.news.items[0].title, 'Original');
  assert.doesNotMatch(JSON.stringify(next), /unshared/u);
  for (const item of [next, next.modules, next.modules.news, next.modules.news.items,
    next.modules.news.items[0], next.catalog, next.catalog.applications]) assert.ok(Object.isFrozen(item));
  assert.equal(next.modules.news, first.modules.news);
  assert.equal(next.catalog, first.catalog);
  assert.notEqual(next.modules.schedule, first.modules.schedule);
});

test('a cached snapshot reads custom source fields once and owns every projected array', async () => {
  const mutable = { marker: 'private' };
  const rows = [{ id: 'n', title: 'Original', publishedAt: checkedAt }];
  rows.map = () => [mutable];
  const groups = ['g'];
  groups.some = () => assert.fail('unexpected source method');
  groups[Symbol.iterator] = function* () { yield mutable; };
  const aliases = Array(9).fill('Alias');
  aliases.slice = () => ({ map: () => [mutable] });
  const entry = { id: 'app', name: 'App', url: portalUrl, useCase: 'Use', audience: 'All' };
  let timeReads = 0, groupReads = 0, aliasReads = 0;
  const catalog = {
    state: 'ready', get fetchedAt() { return ++timeReads < 3 ? checkedAt : mutable; },
    applicationGroups: [{ id: 'g', name: 'Group' }],
    applications: [{ ...entry, get groups() { return ++groupReads < 4 ? groups : [mutable]; },
      get aliases() { return ++aliasReads === 1 ? aliases : [mutable]; } }],
    serviceItems: [{ ...entry, groups: [] }],
  };
  catalog.applicationGroups.map = catalog.applications.map = () => [mutable];
  const runtime = runtimeFor({ catalog: { read: async () => catalog },
    news: { read: async () => ({ state: 'ready', items: rows }) } });
  const first = await runtime.snapshot();
  mutable.marker = 'changed';
  rows[0].title = 'changed';
  groups[0] = 'changed';
  aliases[0] = 'changed';
  const next = await runtime.refreshSchedule();
  assert.equal(next.modules.news, first.modules.news);
  assert.equal(next.catalog, first.catalog);
  assert.equal(next.modules.news.items[0].title, 'Original');
  assert.equal(next.catalog.fetchedAt, checkedAt);
  assert.deepEqual(next.catalog.applicationGroups, [{ id: 'g', name: 'Group' }]);
  const app = next.catalog.applications[0];
  assert.deepEqual(app.groups, ['g']);
  assert.deepEqual(app.aliases, Array(8).fill('Alias'));
  assert.deepEqual([timeReads, groupReads, aliasReads], [1, 1, 1]);
  for (const item of [app, app.groups, app.aliases, next.modules.news.items[0]]) assert.ok(Object.isFrozen(item));
});

test('a source list cannot expand after its size check or supply missing and inherited rows', async () => {
  const row = { id: 'n', title: 'Title', publishedAt: checkedAt };
  let reads = 0;
  const expanding = new Proxy(Array(65).fill(row), {
    get: (value, key) => key === 'length' ? (++reads === 1 ? 1 : 65) : value[key],
  });
  const load = async items => (await runtimeFor({
    news: { read: async () => ({ state: 'ready', items }) },
  }).snapshot()).modules.news;
  assert.equal((await load(expanding)).items.length, 1);
  assert.equal(reads, 1);
  assert.equal((await load(Array(64).fill(row))).items.length, 64);
  for (const length of [-1, 0.5, '1', NaN]) {
    const items = new Proxy([row], { get: (value, key) => key === 'length' ? length : value[key] });
    assert.equal((await load(items)).state, 'failed');
  }
  for (const items of [Array(65).fill(row), Array(1), Object.setPrototypeOf(Array(1), [row])]) {
    assert.equal((await load(items)).state, 'failed');
  }
});

test('both current and independently loaded weeks keep cached date ranges immutable', async () => {
  const runtime = runtimeFor({ schedule: { read: async () => ({ state: 'ready', items: [event('s')] }) } });
  await runtime.snapshot();
  for (const date of ['2027-01-11', '2027-01-18']) {
    const week = await runtime.scheduleWeek({ date });
    assert.ok(Object.isFrozen(week.scheduleWeek));
    assert.throws(() => { week.scheduleWeek.start = 0; }, TypeError);
    assert.equal(await runtime.scheduleWeek({ date }), week);
  }
});

test('a link whose encoded form exceeds the display limit fails only its own module', async () => {
  const url = portalUrl + '界'.repeat(230);
  assert.ok(url.length < 2048 && new URL(url).href.length > 2048);
  const runtime = runtimeFor({
    schedule: { read: async () => ({ state: 'ready', items: [{ ...event('class'), url }] }) },
    news: { read: async () => ({ state: 'empty', items: [] }) },
  });
  const result = await runtime.snapshot();
  assert.equal(result.modules.schedule.state, 'failed');
  assert.deepEqual(result.modules.schedule.items, []);
  assert.equal(result.modules.news.state, 'empty');
});

test('response size includes whitespace and UTF-8 bytes before decoding JSON or JSONP', async () => {
  const limit = 512 * 1024;
  const payload = 'f({"items":[],"label":"界"});';
  const body = payload.padEnd(limit - Buffer.byteLength(payload) + payload.length, ' ');
  const read = text => hkustMyPortalSources.news.read({
    session: { fetch: async () => ({ status: 200, text: async () => text }) }, checkedAt, portalUrl,
  });
  assert.equal(Buffer.byteLength(body), limit);
  assert.equal((await read(body)).state, 'empty');
  await assert.rejects(read(body + ' '), { code: 'PORTAL_RESPONSE_INVALID' });
});
