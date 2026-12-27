'use strict';

// Portal sources share the bounded Session transport and JSON/JSONP reader.
// Projections below take data and scalar parameters only. They have no access
// to a browser partition, proxy challenge callback, routing nonce or cache.
const MAX_RESPONSE_BYTES = 512 * 1024;
const DAY_MS = 86_400_000;
const WEEK_MS = 7 * DAY_MS;
const CAMPUS_OFFSET_MS = 28_800_000;
const CAMPUS_MONDAY = Date.UTC(1970, 0, 5) - CAMPUS_OFFSET_MS;
const failure = code => sourceError(code, 'portal request could not complete');

function isPortalSignInResponse(response, portalUrl) {
  if (response.status < 200 || response.status >= 300 || !response.url) return false;
  try {
    const portal = new URL(portalUrl);
    const final = new URL(response.url);
    const knownOrigin = final.origin === portal.origin ||
      (portal.origin === 'https://myportal.hkust-gz.edu.cn' &&
        final.origin === 'https://sso.hkust-gz.edu.cn');
    return knownOrigin && final.protocol === 'https:' && !final.username && !final.password &&
      /^\/(?:account\/login|connect\/authorize)(?:\/|$)/iu.test(final.pathname);
  } catch { return false; }
}

// Electron Session.fetch does not reliably populate Response.url/redirected.
// A request-local redirect observer avoids replacing shared webRequest hooks.
// Only the existing Session supplies cookies; no credential material is exposed.
function portalSessionTransport(net, session, portalUrl, proxyLogin = null) {
  if (!net) return session; // Injected portable/offline fetch implementation.
  if (typeof net.request !== 'function') throw new TypeError('portal request transport is unavailable');
  return { fetch(url, options) {
    return new Promise((resolve, reject) => {
      let currentUrl = new URL(url);
      const origin = new URL(portalUrl).origin;
      if (currentUrl.origin !== origin || currentUrl.protocol !== 'https:' ||
          currentUrl.username || currentUrl.password) {
        reject(failure('PORTAL_RESPONSE_INVALID')); return;
      }
      let request, settled = false, redirects = 0, bytes = 0;
      const chunks = [];
      const settle = (error, value) => {
        if (settled) return;
        settled = true; options.signal?.removeEventListener('abort', abort);
        chunks.length = 0;
        if (error) reject(error); else resolve(value);
      };
      const stop = code => { if (!settled) { settle(failure(code)); request?.abort(); } };
      const abort = () => stop('PORTAL_SOURCE_TIMEOUT');
      if (options.signal?.aborted) { abort(); return; }
      try {
        request = net.request({ url: currentUrl.href, method: 'GET', session,
          credentials: 'include', redirect: 'manual', cache: 'no-store' });
        request.setHeader('Accept', options.headers?.Accept || '*/*');
        options.signal?.addEventListener('abort', abort, { once: true });
        request.on('error', () => stop('PORTAL_REQUEST_FAILED'));
        // Writable close can precede IncomingMessage in Electron; the existing
        // request deadline, not that event, owns incomplete-response termination.
        request.on('login', (info, callback) => {
          let replied = false;
          const reply = (...values) => { if (!replied) { replied = true; callback(...values); } };
          try {
            if (!settled && !options.signal?.aborted && info.isProxy === true &&
                proxyLogin?.(info, reply) === true && replied) return;
          } catch {} // Context retirement or a refused capability cancels this challenge.
          reply();
          stop(info.isProxy ? 'PORTAL_REQUEST_FAILED' : 'PORTAL_SESSION_EXPIRED');
        });
        request.on('redirect', (_status, _method, target) => {
          if (settled) return;
          if (isPortalSignInResponse({ status: 200, url: target }, portalUrl)) {
            stop('PORTAL_SESSION_EXPIRED'); return;
          }
          try {
            const next = new URL(target);
            if (++redirects > 5 || next.origin !== origin || next.username || next.password) {
              stop('PORTAL_RESPONSE_INVALID'); return;
            }
            currentUrl = next; request.followRedirect();
          } catch { stop('PORTAL_RESPONSE_INVALID'); }
        });
        request.on('response', response => {
          if (settled) return;
          const status = response.statusCode;
          const headers = new Headers();
          for (const name of ['content-length', 'content-type']) {
            const value = response.headers[name];
            if (value) headers.set(name, Array.isArray(value) ? value[0] : value);
          }
          const result = text => ({ status, url: currentUrl.href, headers, text: async () => text });
          response.on('error', () => stop('PORTAL_REQUEST_FAILED'));
          response.on('aborted', () => stop('PORTAL_REQUEST_FAILED'));
          if (status === 401 || status === 403) {
            settle(null, result('')); request.abort(); return;
          }
          if (Number(headers.get('content-length')) > MAX_RESPONSE_BYTES) {
            stop('PORTAL_RESPONSE_INVALID'); return;
          }
          response.on('data', chunk => {
            if (settled) return;
            bytes += chunk.length;
            if (bytes > MAX_RESPONSE_BYTES) { stop('PORTAL_RESPONSE_INVALID'); return; }
            chunks.push(Buffer.from(chunk));
          });
          response.on('end', () => {
            if (!settled) settle(null, result(Buffer.concat(chunks).toString('utf8')));
          });
        });
        request.end();
      } catch { stop('PORTAL_REQUEST_FAILED'); }
    });
  } };
}

const MAX_GROUPS = 12;
const MAX_ENTRIES = 64;
const CATALOG_STATES = new Set([
  'not-authenticated', 'loading', 'ready', 'empty', 'forbidden',
  'session-expired', 'source-unavailable', 'tunnel-required', 'failed',
]);
const SENSITIVE_QUERY = /^(?:access_token|auth|authorization|code|id_token|relaystate|samlresponse|session|state|ticket|token)$/iu;

function sourceError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function boundedText(value, name, { maxLength = 160, allowEmpty = false } = {}) {
  if (typeof value !== 'string') throw sourceError('PORTAL_RESPONSE_INVALID', `${name} is not text`);
  const result = value.trim();
  if ((!allowEmpty && !result) || result.length > maxLength || /[\u0000-\u001f\u007f<>]/u.test(result)) {
    throw sourceError('PORTAL_RESPONSE_INVALID', `${name} is unsafe`);
  }
  return result;
}

function safeUrl(value, portalUrl) {
  try {
    const url = new URL(String(value || ''), portalUrl);
    if (url.protocol !== 'https:') throw sourceError('PORTAL_RESPONSE_INVALID', 'portal catalog URL protocol is unsafe');
    if (!url.hostname || url.username || url.password) throw sourceError('PORTAL_RESPONSE_INVALID', 'portal catalog URL authority is unsafe');
    for (const key of [...url.searchParams.keys()]) {
      if (SENSITIVE_QUERY.test(key)) url.searchParams.delete(key);
    }
    url.hash = '';
    return url.href;
  } catch (error) {
    if (error?.code === 'PORTAL_RESPONSE_INVALID') throw error;
    throw sourceError('PORTAL_RESPONSE_INVALID', 'portal catalog URL is unsafe');
  }
}

function parsePayload(body) {
  // Count the untrimmed body exactly once, even without a Content-Length.
  if (typeof body !== 'string' || Buffer.byteLength(body, 'utf8') > MAX_RESPONSE_BYTES) {
    throw sourceError('PORTAL_RESPONSE_INVALID', 'portal response is invalid or oversized');
  }
  const text = body.trim();
  try {
    if (text.startsWith('{') || text.startsWith('[')) return JSON.parse(text);
    const open = text.indexOf('(');
    const close = text.lastIndexOf(')');
    if (open <= 0 || close <= open ||
        !/^[A-Za-z_$][A-Za-z0-9_$.]{0,95}$/u.test(text.slice(0, open).trim())) {
      throw new Error('invalid JSONP');
    }
    return JSON.parse(text.slice(open + 1, close));
  } catch {
    // A native JSON error can contain part of a personal response.
    throw sourceError('PORTAL_RESPONSE_INVALID', 'portal response is invalid');
  }
}

async function readPortalResponseWithinDeadline(context, target, consumeResponse) {
  const controller = new AbortController();
  let timer;
  const timedOut = () => sourceError('PORTAL_SOURCE_TIMEOUT', 'portal source request timed out');
  const deadline = new Promise((_resolve, reject) => {
    timer = setTimeout(() => {
      // Settle independently of transport cancellation: a late or non-cooperative
      // body must not keep a public source read and its single-flight slot alive.
      reject(timedOut());
      controller.abort();
    }, context.timeoutMs || 8_000);
    timer.unref?.();
  });
  const operation = (async () => {
    const response = await context.session.fetch(target.href, {
      method: 'GET', credentials: 'include', redirect: 'follow', cache: 'no-store',
      headers: { Accept: '*/*' }, signal: controller.signal,
    });
    if (controller.signal.aborted) throw timedOut();
    // fetch follows redirects: a successful HTTP status may now describe the
    // sign-in page, not the API. Never consume its authentication body, expose
    // its query, or infer MFA from arbitrary HTML / an unrelated response URL.
    if (isPortalSignInResponse(response, context.portalUrl)) {
      controller.abort();
      throw sourceError('PORTAL_SESSION_EXPIRED', 'portal sign-in is required');
    }
    const result = await consumeResponse(response);
    if (controller.signal.aborted) throw timedOut();
    return result;
  })();
  try {
    return await Promise.race([operation, deadline]);
  } finally {
    clearTimeout(timer);
  }
}

async function fetchPayload(context, pathname, query, callback = null, { redirectExpiresSession = false } = {}) {
  const target = new URL(pathname, context.portalUrl);
  for (const [key, value] of Object.entries(query)) target.searchParams.set(key, String(value));
  if (callback) target.searchParams.set('callback', callback);
  return readPortalResponseWithinDeadline(context, target, async response => {
    const { status } = response;
    // Only personal data sources interpret opaque/redirect responses as expiry.
    if (status === 401 || (redirectExpiresSession && (status === 0 || (status >= 300 && status < 400)))) {
      throw sourceError('PORTAL_SESSION_EXPIRED', 'portal session expired');
    }
    if (status === 403) throw sourceError('PORTAL_FORBIDDEN', 'portal source is forbidden');
    if (status < 200 || status >= 300) {
      throw sourceError('PORTAL_RESPONSE_INVALID', 'portal source returned an unsupported status');
    }
    const length = Number(response.headers?.get?.('content-length') || 0);
    if (length > MAX_RESPONSE_BYTES) throw sourceError('PORTAL_RESPONSE_INVALID', 'portal response is oversized');
    return parsePayload(await response.text());
  });
}

function groupId(prefix, value) {
  const token = String(value ?? '').trim();
  if (!/^[0-9]{1,8}$/u.test(token)) {
    throw sourceError('PORTAL_RESPONSE_INVALID', 'portal catalog group id is invalid');
  }
  return `${prefix}-${token}`;
}

function appIdentity(value, prefix) {
  const number = Number(value?.appId ?? value?.id);
  if (!Number.isSafeInteger(number) || number <= 0) {
    throw sourceError('PORTAL_RESPONSE_INVALID', 'portal catalog app id is invalid');
  }
  return `${prefix}-${number}`;
}

function aliases(value) {
  return Object.freeze([...new Set([
    value?.appName, value?.name, value?.appType,
  ].filter((entry) => typeof entry === 'string' && entry.trim())
    .map((entry) => entry.trim().slice(0, 80)))].slice(0, 8));
}

function catalogEntry(value, prefix, groups, portalUrl) {
  const name = boundedText(value?.name || value?.appDetail || value?.appName,
    'portal catalog app name', { maxLength: 80 });
  const detail = typeof value?.appDetail === 'string' && value.appDetail.trim() !== name
    ? value.appDetail : value?.appType;
  const useCase = boundedText(detail || name,
    'portal catalog app detail', { maxLength: 160 });
  const audience = boundedText(value?.applyUserScope || 'myPortal',
    'portal catalog audience', { maxLength: 80 });
  return Object.freeze({
    id: appIdentity(value, prefix),
    name,
    url: safeUrl(value?.entranceUrl || value?.appUrl, portalUrl),
    route: 'auto',
    groups: Object.freeze([...new Set(groups)].slice(0, 8)),
    useCase,
    audience,
    aliases: aliases(value),
  });
}

function groupProjection(value, prefix, field = 'name') {
  return Object.freeze({
    id: groupId(prefix, value?.id),
    name: boundedText(value?.[field], 'portal catalog group name', { maxLength: 40 }),
  });
}

// Injected sources can override array methods, iterators, species and even
// length via a Proxy. Read the checked range once into a private, dense list.
function projectPortalList(value, limit, message, project, { truncate = false } = {}) {
  const length = Array.isArray(value) ? value.length : -1;
  if (!Number.isSafeInteger(length) || length < 0 || (!truncate && length > limit)) {
    throw sourceError('PORTAL_RESPONSE_INVALID', message);
  }
  const count = Math.min(length, limit);
  const result = [];
  for (let index = 0; index < count; index++) {
    if (!Object.hasOwn(value, index)) throw sourceError('PORTAL_RESPONSE_INVALID', message);
    result.push(project(value[index], index));
  }
  return Object.freeze(result);
}

function normalizeGroups(value, name) {
  const groups = projectPortalList(value, MAX_GROUPS, `${name} group count is invalid`, group => Object.freeze({
    id: boundedText(group?.id, `${name} group id`, { maxLength: 40 }),
    name: boundedText(group?.name, `${name} group name`, { maxLength: 40 }),
  }));
  if (new Set(groups.map(({ id }) => id)).size !== groups.length) {
    throw sourceError('PORTAL_RESPONSE_INVALID', `${name} groups are duplicated`);
  }
  return groups;
}

function normalizeEntries(value, groups, name) {
  const allowedGroups = new Set(groups.map(({ id }) => id));
  const groupError = `${name} entry groups are invalid`;
  const entries = projectPortalList(value, MAX_ENTRIES, `${name} entry count is invalid`, entry => {
    const memberships = projectPortalList(entry?.groups, 8, groupError, id => {
      if (!allowedGroups.has(id)) throw sourceError('PORTAL_RESPONSE_INVALID', groupError);
      return id;
    });
    const aliases = entry.aliases;
    return Object.freeze({
      id: boundedText(entry.id, `${name} id`, { maxLength: 40 }),
      name: boundedText(entry.name, `${name} name`, { maxLength: 80 }),
      url: safeUrl(entry.url, 'https://myportal.hkust-gz.edu.cn/'),
      route: 'auto',
      groups: memberships,
      useCase: boundedText(entry.useCase, `${name} useCase`, { maxLength: 160 }),
      audience: boundedText(entry.audience, `${name} audience`, { maxLength: 80 }),
      aliases: projectPortalList(Array.isArray(aliases) ? aliases : [], 8, `${name} aliases are invalid`,
        alias => boundedText(alias, `${name} alias`, { maxLength: 80 }), { truncate: true }),
    });
  });
  if (new Set(entries.map(({ id }) => id)).size !== entries.length) {
    throw sourceError('PORTAL_RESPONSE_INVALID', `${name} entries are duplicated`);
  }
  return entries;
}

function normalizePortalCatalog(value) {
  const state = value?.state;
  if (!value || typeof value !== 'object' || Array.isArray(value) || !CATALOG_STATES.has(state)) {
    throw sourceError('PORTAL_RESPONSE_INVALID', 'portal catalog state is invalid');
  }
  const applicationGroups = normalizeGroups(value.applicationGroups || [], 'application');
  const serviceGroups = normalizeGroups(value.serviceGroups || [], 'service');
  const applications = normalizeEntries(value.applications || [], applicationGroups, 'application');
  const serviceItems = normalizeEntries(value.serviceItems || [], serviceGroups, 'service');
  if (state === 'ready' && (!applications.length || !serviceItems.length)) {
    throw sourceError('PORTAL_RESPONSE_INVALID', 'ready portal catalog is incomplete');
  }
  if (state !== 'ready' && (applications.length || serviceItems.length ||
      applicationGroups.length || serviceGroups.length)) {
    throw sourceError('PORTAL_RESPONSE_INVALID', 'inactive portal catalog contains entries');
  }
  const fetchedAt = value.fetchedAt;
  return Object.freeze({
    state,
    source: boundedText(value.source || 'none', 'portal catalog source', { maxLength: 80 }),
    fetchedAt: Number.isSafeInteger(fetchedAt) && fetchedAt > 0 ? fetchedAt : null,
    applicationGroups,
    applications,
    serviceGroups,
    serviceItems,
  });
}

function portalCatalogState(state, fetchedAt, source = 'myportal-catalog') {
  return normalizePortalCatalog({
    state, source, fetchedAt,
    applicationGroups: [], applications: [], serviceGroups: [], serviceItems: [],
  });
}

function projectCatalog(appPayload, serviceGroupPayload, servicePayload, { portalUrl, checkedAt }) {
  const categories = appPayload?.data;
  const serviceCategories = serviceGroupPayload?.data;
  const services = servicePayload?.data?.appList;
  if (!Array.isArray(categories) || !categories.length || categories.length > MAX_GROUPS + 1 ||
      !Array.isArray(serviceCategories) || serviceCategories.length > MAX_GROUPS ||
      !Array.isArray(services) || services.length > MAX_ENTRIES) {
    throw sourceError('PORTAL_RESPONSE_INVALID', 'portal catalog payload is incomplete');
  }
  const all = categories.find((category) => String(category?.id) === '0') || categories[0];
  if (!Array.isArray(all?.list) || !all.list.length || all.list.length > MAX_ENTRIES) {
    throw sourceError('PORTAL_RESPONSE_INVALID', 'portal application list is incomplete');
  }
  const appCategories = categories.filter((category) => category !== all);
  const applicationGroups = appCategories.map((category) => groupProjection(category, 'portal-app-group'));
  const applicationMembership = applicationGroups.map((group, index) => [
    group.id,
    new Set((appCategories[index].list || []).map((app) => appIdentity(app, 'portal-app'))),
  ]);
  const applications = all.list.map((app) => {
    const id = appIdentity(app, 'portal-app');
    const groups = applicationMembership
      .filter(([, members]) => members.has(id)).map(([group]) => group);
    return catalogEntry(app, 'portal-app', groups, portalUrl);
  });
  const serviceGroups = serviceCategories.map((category) => (
    groupProjection(category, 'portal-service-group', 'typeName')
  ));
  const serviceGroupIds = new Set(serviceGroups.map(({ id }) => id));
  const serviceItems = services.map((service) => {
    const groups = String(service?.appTypeId || '').split(',')
      .map((id) => id.trim()).filter((id) => /^[0-9]{1,8}$/u.test(id))
      .map((id) => `portal-service-group-${id}`).filter((id) => serviceGroupIds.has(id));
    return catalogEntry(service, 'portal-service', groups, portalUrl);
  });
  return normalizePortalCatalog({
    state: 'ready', source: 'myportal-catalog', fetchedAt: checkedAt,
    applicationGroups, applications, serviceGroups, serviceItems,
  });
}

const hkustPortalCatalogSource = Object.freeze({
  async read(context) {
    const common = { _p: 'YXM9MiZ0PTEmcD0xJm09TiY_' };
    const [apps, serviceGroups, services] = await Promise.all([
      fetchPayload(context, '/sopplus/_web/customized/getMyFavoriteAppsByCategory.jsp', {
        ...common, parentCategoryId: 27, name: 'MyFavoriteApps_side', clientType: 2,
      }, 'hkustgzConnectApps'),
      fetchPayload(context, '/sopplus/_web/customized/getPortalCenterTermByStrategy.jsp', {
        ...common, parentCategoryId: 42, showCategoryType: 0,
      }),
      fetchPayload(context, '/sopplus/_web/customized/loadAllServiceApps.jsp', {
        ...common, parentCategoryId: 42, clientType: 2, categoryId: '',
      }),
    ]);
    return projectCatalog(apps, serviceGroups, services, {
      portalUrl: context.portalUrl, checkedAt: context.checkedAt,
    });
  },
});

// A fixed UTC+08 Monday anchor keeps week keys independent of the host's time
// zone and daylight saving. Floor also handles dates before the anchor.
function campusWeekStart(timestamp) {
  return CAMPUS_MONDAY + Math.floor((timestamp - CAMPUS_MONDAY) / WEEK_MS) * WEEK_MS;
}

function portalItems(payload) {
  if (Array.isArray(payload)) return payload;
  const preferred = [
    payload?.data?.list, payload?.data?.rows, payload?.data?.items,
    payload?.data?.events, payload?.data, payload?.list, payload?.rows,
    payload?.items, payload?.events,
  ];
  for (const value of preferred) {
    if (Array.isArray(value)) return value;
  }
  const total = payload?.data?.total ?? payload?.data?.count ?? payload?.total ?? payload?.count;
  if (Number(total) === 0) return [];
  throw sourceError('PORTAL_RESPONSE_INVALID', 'portal response has no bounded item list');
}

function portalField(item, names) {
  for (const name of names) {
    const value = item?.[name];
    if (value !== undefined && value !== null && String(value).trim() !== '') return value;
  }
  return null;
}

function portalScheduleField(item, names) {
  return portalField(item, names) || portalField(item?.schedule, names);
}

function portalTimestamp(value, localOffset = null) {
  if (Number.isFinite(value)) {
    return Math.trunc(value > 10_000_000_000 ? value : value * 1000);
  }
  const source = String(value || '').trim();
  if (!source) return null;
  const calendar = /^(\d{4})-(\d{2})-(\d{2})(?:T|\s|$)/u.exec(source);
  if (calendar) {
    const [, year, month, day] = calendar.map(Number);
    const date = new Date(0);
    date.setUTCFullYear(year, month - 1, day);
    if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 ||
        date.getUTCDate() !== day) return null;
  }
  let normalized = source.replace(/^(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2})/u, '$1T$2');
  if (localOffset && /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?)?$/u.test(normalized)) {
    if (normalized.length === 10) normalized += 'T00:00:00';
    normalized += localOffset;
  }
  const parsed = Date.parse(normalized);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function portalItemUrl(value, portalUrl) {
  if (value == null || value === '') return null;
  try {
    const parsed = new URL(String(value), portalUrl);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return null;
    return parsed.href;
  } catch { return null; }
}

const SCHEDULE_LISTS = ['list', 'items', 'events', 'schedules', 'calendarList'];
const SCHEDULE_TITLES = ['title', 'subject', 'name', 'summary', 'eventTitle', 'eventName'];
const MAX_SCHEDULE_ITEMS = 64;

function projectScheduleDay(payload, portalUrl) {
  const roots = portalItems(payload);
  // Nested event lists take precedence over direct records. Do not flatten
  // the whole response when only the first 64 occurrences can be projected.
  const nested = [];
  for (const root of roots) {
    for (const key of SCHEDULE_LISTS) {
      const list = root?.[key];
      if (Array.isArray(list)) nested.push(...list.slice(0, MAX_SCHEDULE_ITEMS - nested.length));
    }
    if (nested.length === MAX_SCHEDULE_ITEMS) break;
  }
  const items = [];
  for (const item of nested.length ? nested : roots) {
    const title = portalScheduleField(item, SCHEDULE_TITLES);
    if (!nested.length && !title) continue;
    const startsAt = portalTimestamp(portalScheduleField(item,
      ['startsAt', 'startTime', 'startDate', 'beginTime', 'beginDate', 'fromDate']), '+08:00');
    const endsAt = portalTimestamp(portalScheduleField(item,
      ['endsAt', 'endTime', 'endDate', 'finishTime', 'finishDate', 'toDate']), '+08:00');
    if (!title || !startsAt || !endsAt || endsAt <= startsAt) {
      throw sourceError('PORTAL_RESPONSE_INVALID', 'calendar item schema is unsupported');
    }
    items.push({
      id: String(portalScheduleField(item, ['id', 'eventId', 'calendarId', 'scheduleId']) ||
        `schedule-${items.length + 1}`),
      title: String(title), startsAt, endsAt,
      location: portalScheduleField(item, ['location', 'place', 'room', 'address']),
      kind: String(portalScheduleField(item, ['kind', 'type', 'categoryName', 'source']) ||
        portalField(item?.schedule?.cateGory, ['name', 'shortName']) || 'event'),
      url: portalItemUrl(portalScheduleField(item, ['url', 'link', 'linkUrl', 'detailUrl']), portalUrl),
    });
    if (items.length === MAX_SCHEDULE_ITEMS) break;
  }
  if (!items.length && !roots.every(item => typeof item?.day === 'string' &&
      typeof item?.isHoliday === 'boolean' && Number.isFinite(item?.teachingWeek))) {
    throw sourceError('PORTAL_RESPONSE_INVALID', 'calendar response has no event projection');
  }
  return items;
}

function projectScheduleWeek(days, checkedAt) {
  const seen = new Set();
  const occurrences = [];
  for (const day of days) {
    for (const item of day) {
      const key = JSON.stringify([item.id, item.startsAt, item.endsAt]);
      if (seen.has(key)) continue;
      seen.add(key);
      occurrences.push(item);
    }
  }
  const items = occurrences.sort((a, b) => a.startsAt - b.startsAt).slice(0, MAX_SCHEDULE_ITEMS);
  return { state: items.length ? 'ready' : 'empty', source: 'myportal-calendar',
    fetchedAt: checkedAt, stale: false, items };
}

function projectNews(payload, portalUrl, checkedAt) {
  const items = portalItems(payload).slice(0, 3).map((item, index) => {
    const title = portalField(item, ['title', 'subject', 'name']);
    const publishedAt = portalTimestamp(portalField(item,
      ['publishedAt', 'publishTime', 'publishDate', 'releaseTime', 'date', 'createTime']));
    if (!title || !publishedAt) {
      throw sourceError('PORTAL_RESPONSE_INVALID', 'news item schema is unsupported');
    }
    return {
      id: String(portalField(item, ['id', 'articleId', 'infoId']) || `news-${index + 1}`),
      title: String(title), publishedAt, unread: false,
      url: portalItemUrl(portalField(item,
        ['linkUrl', 'articleUrl', 'mobileArticleUrl', 'url', 'link']), portalUrl),
    };
  });
  return { state: items.length ? 'ready' : 'empty', source: 'myportal-news',
    fetchedAt: checkedAt, stale: false, items };
}

const hkustMyPortalSources = Object.freeze({
  catalog: hkustPortalCatalogSource,
  schedule: Object.freeze({
    async read(context) {
      const start = campusWeekStart(context.scheduleWeekStart ?? context.checkedAt);
      // myPortal requests personal categories for one campus day at a time.
      // Its separate seven-day -1000 request is not interchangeable with the
      // personal-event response. A broad personal-category request can return
      // an empty week even while a day in that week contains a course.
      const days = await Promise.all(Array.from({ length: 7 }, async (_, index) => {
        const dayStart = new Date(start + index * DAY_MS);
        const dayEnd = new Date(dayStart.getTime() + DAY_MS - 1_000);
        const payload = await fetchPayload(context,
          '/calendar/mgr/api/hkust/calendarList.rst', {
            _p: 'YXM9MiZ0PTUmZD05NyZwPTEmZj0yMiZtPU4m',
            queryType: 2,
            categoryIds: '-3,-2,1,-4',
            fromDate: dayStart.toISOString(),
            endDate: dayEnd.toISOString(),
            type: 0,
            t: context.checkedAt,
          }, 'hkustgzConnectSchedule', { redirectExpiresSession: true });
        return projectScheduleDay(payload, context.portalUrl);
      }));
      return projectScheduleWeek(days, context.checkedAt);
    },
  }),
  news: Object.freeze({
    async read(context) {
      const payload = await fetchPayload(context,
        '/sopplus/_web/customized/getHkustArticleList.jsp', {
          _p: 'YXQ9NSZwPTEmbT1OJg__', page: 1, pageSize: 3, wybs: 'news',
        }, 'hkustgzConnectNews', { redirectExpiresSession: true });
      return projectNews(payload, context.portalUrl, context.checkedAt);
    },
  }),
});

module.exports = {
  CAMPUS_OFFSET_MS,
  DAY_MS,
  WEEK_MS,
  campusWeekStart,
  hkustMyPortalSources,
  projectPortalList,
  projectScheduleDay,
  projectScheduleWeek,
  projectNews,
  portalSessionTransport,
  hkustPortalCatalogSource,
  normalizePortalCatalog,
  portalCatalogState,
  projectCatalog,
  readPortalResponseWithinDeadline,
};
