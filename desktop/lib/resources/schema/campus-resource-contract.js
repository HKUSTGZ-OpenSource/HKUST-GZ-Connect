'use strict';

const { ROUTE_CAMPUS, ROUTE_DIRECT, routeForUrl, isIsolatedNetworkHost } = require('../../routing/policy/campus-route');

const MAX_BUILTIN_RESOURCES = 64;
const MAX_CUSTOM_RESOURCES = 32;
// P1 retains the 1.x visible shelf limit. Builtin and custom source documents
// remain independently lossless up to their own limits; projection decides
// which entries are currently visible without rewriting the stored sources.
const MAX_MERGED_RESOURCES = 32;
const MAX_RESOURCE_DOCUMENT_BYTES = 256 * 1024;
const MAX_RESOURCE_ID_LENGTH = 40;
const MAX_RESOURCE_NAME_LENGTH = 40;
const MAX_RESOURCE_DESCRIPTION_LENGTH = 80;
const MAX_RESOURCE_URL_LENGTH = 2048;
const MAX_RESOURCE_KEYWORDS = 12;
const MAX_RESOURCE_KEYWORD_LENGTH = 40;
const SENSITIVE_RESOURCE_QUERY_KEY = /^(?:access_token|auth|authorization|code|id_token|relaystate|samlresponse|session|state|ticket|token)$/iu;
const BUILTIN_RESOURCE_DOCUMENT_VERSION = 1;
const SERVICE_DESK_DOCUMENT_VERSION = 1;
const MAX_SERVICE_DESK_ENTRIES = 32;
const MAX_SERVICE_DESK_USE_CASE_LENGTH = 60;
const MAX_SERVICE_DESK_AUDIENCE_LENGTH = 40;
const SERVICE_DESK_APPLICATION_GROUPS = Object.freeze(['collab', 'teach', 'life', 'ai']);
const SERVICE_DESK_ITEM_GROUPS = Object.freeze(['academic', 'research', 'life']);
const WEB_RESOURCE_SCHEMA_VERSION = 1;
const ROUTE_PREFERENCES = Object.freeze(['auto', ROUTE_CAMPUS, ROUTE_DIRECT]);
const RESOURCE_CATEGORIES = Object.freeze([
  'gateway',
  'newcomer',
  'courses',
  'research',
  'labs',
  'student-finance',
  'expenses',
  'career',
  'campus-life',
  'documents',
  'tools',
  'staff',
  'custom',
  // Transitional categories produced by the first 2.0.1 taxonomy draft.
  'getting-started',
  'learning',
  'finance',
  'applications',
  'services',
  // Compatibility aliases retained for reviewed Profiles produced before the
  // student-task taxonomy was introduced.
  'common',
  'academic',
  'campus-service',
]);
const SAFE_RESOURCE_ID = /^[a-z0-9-]+$/u;
const SAFE_RESOURCE_REF = /^[a-z0-9](?:[a-z0-9._-]{0,62}[a-z0-9])?$/u;

function deepFreeze(value) {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value;
  Object.freeze(value);
  for (const child of Object.values(value)) deepFreeze(child);
  return value;
}

function plainObject(value, name) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.getPrototypeOf(value) !== Object.prototype) {
    throw new TypeError(`${name} must be a plain object`);
  }
  return value;
}

function exactKeys(value, allowed, required, name) {
  const source = plainObject(value, name);
  if (Object.keys(source).some((key) => !allowed.includes(key)) ||
      required.some((key) => !Object.hasOwn(source, key))) {
    throw new TypeError(`${name} has an invalid schema`);
  }
  return source;
}

function boundedText(value, maxLength, name, { allowEmpty = false } = {}) {
  if (typeof value !== 'string') throw new TypeError(`${name} must be text`);
  const result = value.trim();
  if ((!allowEmpty && !result) || result.length > maxLength ||
      /[\u0000-\u001f\u007f<>]/u.test(result)) {
    throw new TypeError(`${name} has an invalid value`);
  }
  return result;
}

function normalizedWebUrl(value, { reviewed = false } = {}) {
  if (typeof value !== 'string' || !value || value.length > MAX_RESOURCE_URL_LENGTH) {
    throw new TypeError('resource URL has an invalid value');
  }
  let parsed;
  try { parsed = new URL(value); } catch { throw new TypeError('resource URL is invalid'); }
  if (!parsed.hostname || parsed.username || parsed.password || parsed.hash ||
      !['http:', 'https:'].includes(parsed.protocol) || (reviewed && parsed.protocol !== 'https:')) {
    throw new TypeError('resource URL has an unsafe origin');
  }
  const canonical = parsed.href;
  if (canonical.length > MAX_RESOURCE_URL_LENGTH) {
    throw new TypeError('resource URL has an invalid value');
  }
  return canonical;
}

function sanitizeCustomResourceUrl(value, { rejectSensitive = false } = {}) {
  const canonical = normalizedWebUrl(value, { reviewed: false });
  const parsed = new URL(canonical);
  const sensitive = [...parsed.searchParams.keys()].some((key) => (
    SENSITIVE_RESOURCE_QUERY_KEY.test(key)
  ));
  if (rejectSensitive && sensitive) {
    throw new TypeError('临时登录链接不能保存到常用网站');
  }
  parsed.search = '';
  return parsed.href;
}

function normalizePageFavoriteCandidate(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      ![ROUTE_CAMPUS, ROUTE_DIRECT].includes(value.route)) {
    throw new TypeError('page favorite candidate is invalid');
  }
  let url;
  try {
    const parsed = new URL(String(value.url || '').trim());
    if (!['http:', 'https:'].includes(parsed.protocol) || !parsed.hostname ||
        parsed.username || parsed.password) throw new TypeError('unsafe URL');
    parsed.search = '';
    parsed.hash = '';
    url = sanitizeCustomResourceUrl(parsed.href);
  } catch {
    throw new TypeError('page favorite URL must use HTTP or HTTPS');
  }
  const rawTitle = String(value.title || '').replace(/[\u0000-\u001f\u007f<>]/gu, ' ')
    .trim().replace(/\s+/gu, ' ');
  const title = rawTitle
    ? [...rawTitle].slice(0, MAX_RESOURCE_NAME_LENGTH).join('')
    : new URL(url).hostname.slice(0, MAX_RESOURCE_NAME_LENGTH);
  return Object.freeze({ url, title, route: value.route });
}

function normalizedResource(value, {
  builtin,
  reviewed,
  exact,
  defaultRoute = ROUTE_CAMPUS,
} = {}) {
  const allowedKeys = [
    'id', 'name', 'description', 'localizedName', 'localizedDescription',
    'url', 'route', 'category', 'keywords',
  ];
  if (builtin !== true) allowedKeys.push('favoriteOnly', 'routePreference');
  const source = exact
    ? exactKeys(value, allowedKeys,
      ['id', 'name', 'description', 'url'], 'WebResource')
    : plainObject(value, 'WebResource');
  const id = boundedText(source.id, MAX_RESOURCE_ID_LENGTH, 'resource id');
  if (!SAFE_RESOURCE_ID.test(id)) throw new TypeError('resource id has an invalid value');
  const route = source.route == null ? defaultRoute : source.route;
  if (route !== ROUTE_CAMPUS && route !== ROUTE_DIRECT) {
    throw new TypeError('resource route is unsupported');
  }
  const routePreference = builtin === true ? route : (source.routePreference || route);
  if (!ROUTE_PREFERENCES.includes(routePreference)) {
    throw new TypeError('resource route preference is unsupported');
  }
  const category = source.category == null
    ? (builtin === true ? 'common' : 'custom')
    : source.category;
  if (!RESOURCE_CATEGORIES.includes(category) || (builtin !== true && category !== 'custom')) {
    throw new TypeError('resource category is unsupported');
  }
  const rawKeywords = source.keywords == null ? [] : source.keywords;
  if (!Array.isArray(rawKeywords) || rawKeywords.length > MAX_RESOURCE_KEYWORDS) {
    throw new TypeError('resource keywords have an invalid count');
  }
  const keywords = rawKeywords.map((keyword) => (
    boundedText(keyword, MAX_RESOURCE_KEYWORD_LENGTH, 'resource keyword')
  ));
  if (new Set(keywords).size !== keywords.length) {
    throw new TypeError('resource keywords contain a duplicate');
  }
  const url = normalizedWebUrl(source.url, { reviewed });
  if (route === ROUTE_DIRECT && isIsolatedNetworkHost(new URL(url).hostname)) {
    throw new TypeError('private or local resources cannot use the Direct route');
  }
  const name = boundedText(source.name, MAX_RESOURCE_NAME_LENGTH, 'resource name');
  const description = boundedText(
    source.description,
    MAX_RESOURCE_DESCRIPTION_LENGTH,
    'resource description',
    { allowEmpty: true },
  );
  const localized = (value, fallback, maxLength, name, allowEmpty = false) => {
    if (value == null) return deepFreeze({ zh: fallback, en: fallback });
    const sourceValue = exactKeys(value, ['zh', 'en'], ['zh', 'en'], name);
    return deepFreeze({
      zh: boundedText(sourceValue.zh, maxLength, `${name}.zh`, { allowEmpty }),
      en: boundedText(sourceValue.en, maxLength, `${name}.en`, { allowEmpty }),
    });
  };
  const localizedName = localized(
    source.localizedName, name, MAX_RESOURCE_NAME_LENGTH, 'localizedName',
  );
  const localizedDescription = localized(
    source.localizedDescription, description, MAX_RESOURCE_DESCRIPTION_LENGTH,
    'localizedDescription', true,
  );
  if (builtin === true && (localizedName.zh !== name || localizedDescription.zh !== description)) {
    throw new TypeError('reviewed resource Chinese compatibility text drifted');
  }
  if (source.favoriteOnly != null && typeof source.favoriteOnly !== 'boolean') {
    throw new TypeError('resource favorite lifecycle is invalid');
  }
  const resource = {
    schemaVersion: WEB_RESOURCE_SCHEMA_VERSION,
    id,
    localizedName,
    localizedDescription,
    name,
    description,
    url,
    route,
    category,
    keywords: deepFreeze(keywords),
    iconKey: null,
    reviewed: reviewed === true,
    builtin: builtin === true,
  };
  if (builtin !== true && source.routePreference === 'auto') resource.routePreference = 'auto';
  if (builtin !== true && source.favoriteOnly === true) resource.favoriteOnly = true;
  return deepFreeze(resource);
}

function validateUniqueResources(resources, name) {
  if (new Set(resources.map(({ id }) => id)).size !== resources.length ||
      new Set(resources.map(({ url }) => url)).size !== resources.length) {
    throw new TypeError(`${name} contains a duplicate resource`);
  }
  return deepFreeze(resources);
}

function validateBuiltinResourcesRef(value) {
  if (typeof value !== 'string' || !SAFE_RESOURCE_REF.test(value)) {
    throw new TypeError('builtinResourcesRef has an invalid value');
  }
  return value;
}

function validateBuiltinResourceDocument(value) {
  if (!Array.isArray(value) || value.length > MAX_BUILTIN_RESOURCES) {
    throw new TypeError('builtin resource document has an invalid resource count');
  }
  return validateUniqueResources(value.map((resource) => normalizedResource(resource, {
    builtin: true,
    reviewed: true,
    exact: true,
  })), 'builtin resource document');
}

function validateRuntimeBuiltinResources(value) {
  if (!Array.isArray(value) || value.length > MAX_BUILTIN_RESOURCES) {
    throw new TypeError('runtime builtin resources have an invalid resource count');
  }
  return validateUniqueResources(value.map((resource) => {
    const source = exactKeys(
      resource,
      [
        'schemaVersion', 'id', 'localizedName', 'localizedDescription', 'name', 'description',
        'url', 'route', 'category', 'keywords', 'iconKey', 'reviewed', 'builtin',
      ],
      [
        'schemaVersion', 'id', 'localizedName', 'localizedDescription', 'name', 'description',
        'url', 'route', 'category', 'keywords', 'iconKey', 'reviewed', 'builtin',
      ],
      'RuntimeWebResource',
    );
    if (source.schemaVersion !== WEB_RESOURCE_SCHEMA_VERSION || source.builtin !== true ||
        source.reviewed !== true || source.iconKey !== null ||
        source.localizedName?.zh !== source.name ||
        source.localizedDescription?.zh !== source.description) {
      throw new TypeError('runtime builtin resource lost its version or origin');
    }
    return normalizedResource({
      id: source.id,
      name: source.name,
      description: source.description,
      localizedName: source.localizedName,
      localizedDescription: source.localizedDescription,
      url: source.url,
      route: source.route,
      category: source.category,
      keywords: source.keywords,
    }, {
      builtin: true,
      reviewed: true,
      exact: true,
    });
  }), 'runtime builtin resources');
}

function parseBuiltinResourceDocument(value) {
  const data = Buffer.isBuffer(value) ? value : Buffer.from(String(value), 'utf8');
  if (!data.length || data.length > MAX_RESOURCE_DOCUMENT_BYTES) {
    throw new TypeError('builtin resource document has an invalid size');
  }
  let parsed;
  try { parsed = JSON.parse(data.toString('utf8')); }
  catch { throw new TypeError('builtin resource document is not valid JSON'); }
  const document = exactKeys(
    parsed,
    ['schemaVersion', 'resources'],
    ['schemaVersion', 'resources'],
    'builtin resource document',
  );
  if (document.schemaVersion !== BUILTIN_RESOURCE_DOCUMENT_VERSION) {
    throw new TypeError('builtin resource document version is unsupported');
  }
  return validateBuiltinResourceDocument(document.resources);
}

function normalizedServiceDeskEntry(value, groups, name) {
  const source = exactKeys(value, [
    'id', 'name', 'localizedName', 'url', 'route', 'group',
    'useCase', 'localizedUseCase', 'audience', 'localizedAudience', 'aliases',
  ], ['id', 'name', 'url', 'route', 'group', 'useCase', 'audience', 'aliases'], name);
  const id = boundedText(source.id, MAX_RESOURCE_ID_LENGTH, `${name} id`);
  if (!SAFE_RESOURCE_ID.test(id)) throw new TypeError(`${name} id has an invalid value`);
  if (!groups.includes(source.group)) throw new TypeError(`${name} group is unsupported`);
  if (!Array.isArray(source.aliases) || !source.aliases.length ||
      source.aliases.length > MAX_RESOURCE_KEYWORDS) {
    throw new TypeError(`${name} aliases have an invalid count`);
  }
  const aliases = source.aliases.map((alias) => (
    boundedText(alias, MAX_RESOURCE_KEYWORD_LENGTH, `${name} alias`)
  ));
  if (new Set(aliases).size !== aliases.length) {
    throw new TypeError(`${name} aliases contain a duplicate`);
  }
  const localized = (field, fallback, maxLength, fieldName) => {
    if (field == null) return deepFreeze({ zh: fallback, en: fallback });
    const fieldSource = exactKeys(field, ['zh', 'en'], ['zh', 'en'], fieldName);
    return deepFreeze({
      zh: boundedText(fieldSource.zh, maxLength, `${fieldName}.zh`),
      en: boundedText(fieldSource.en, maxLength, `${fieldName}.en`),
    });
  };
  const entryName = boundedText(source.name, MAX_RESOURCE_NAME_LENGTH, `${name} name`);
  const useCase = boundedText(
    source.useCase, MAX_SERVICE_DESK_USE_CASE_LENGTH, `${name} useCase`,
  );
  const audience = boundedText(
    source.audience, MAX_SERVICE_DESK_AUDIENCE_LENGTH, `${name} audience`,
  );
  const localizedName = localized(source.localizedName, entryName, MAX_RESOURCE_NAME_LENGTH, `${name} localizedName`);
  const localizedUseCase = localized(
    source.localizedUseCase, useCase, MAX_SERVICE_DESK_USE_CASE_LENGTH, `${name} localizedUseCase`,
  );
  const localizedAudience = localized(
    source.localizedAudience, audience, MAX_SERVICE_DESK_AUDIENCE_LENGTH, `${name} localizedAudience`,
  );
  if (localizedName.zh !== entryName || localizedUseCase.zh !== useCase ||
      localizedAudience.zh !== audience) {
    throw new TypeError(`${name} Chinese compatibility text drifted`);
  }
  if (source.route !== ROUTE_CAMPUS && source.route !== ROUTE_DIRECT) {
    throw new TypeError(`${name} route is unsupported`);
  }
  return deepFreeze({
    id,
    name: entryName,
    localizedName,
    url: normalizedWebUrl(source.url, { reviewed: true }),
    route: source.route,
    group: source.group,
    useCase,
    localizedUseCase,
    audience,
    localizedAudience,
    aliases: deepFreeze(aliases),
  });
}

function validateServiceDeskEntries(value, groups, name) {
  if (!Array.isArray(value) || !value.length || value.length > MAX_SERVICE_DESK_ENTRIES) {
    throw new TypeError(`${name} have an invalid entry count`);
  }
  const entries = value.map((entry, index) => normalizedServiceDeskEntry(
    entry, groups, `${name}[${index}]`,
  ));
  if (new Set(entries.map(({ id }) => id)).size !== entries.length) {
    throw new TypeError(`${name} contain a duplicate entry`);
  }
  return deepFreeze(entries);
}

function parseServiceDeskDocument(value) {
  const data = Buffer.isBuffer(value) ? value : Buffer.from(String(value), 'utf8');
  if (!data.length || data.length > MAX_RESOURCE_DOCUMENT_BYTES) {
    throw new TypeError('service desk document has an invalid size');
  }
  let parsed;
  try { parsed = JSON.parse(data.toString('utf8')); }
  catch { throw new TypeError('service desk document is not valid JSON'); }
  const document = exactKeys(
    parsed,
    ['schemaVersion', 'applications', 'serviceItems'],
    ['schemaVersion', 'applications', 'serviceItems'],
    'service desk document',
  );
  if (document.schemaVersion !== SERVICE_DESK_DOCUMENT_VERSION) {
    throw new TypeError('service desk document version is unsupported');
  }
  return deepFreeze({
    schemaVersion: SERVICE_DESK_DOCUMENT_VERSION,
    applications: validateServiceDeskEntries(
      document.applications, SERVICE_DESK_APPLICATION_GROUPS, 'service desk application',
    ),
    serviceItems: validateServiceDeskEntries(
      document.serviceItems, SERVICE_DESK_ITEM_GROUPS, 'service desk item',
    ),
  });
}

function validateCustomResourceDocument(value) {
  if (!Array.isArray(value) || value.length > MAX_CUSTOM_RESOURCES) {
    throw new TypeError('custom resource document has an invalid resource count');
  }
  return validateUniqueResources(value.map((resource) => normalizedResource(resource, {
    builtin: false,
    reviewed: false,
    exact: true,
  })), 'custom resource document');
}

function normalizeLegacyCustomResource(value, defaultRoute) {
  try {
    return normalizedResource(value, {
      builtin: false,
      reviewed: false,
      exact: false,
      defaultRoute,
    });
  } catch {
    return null;
  }
}

function normalizeResource(value) {
  if (!value || typeof value !== 'object') return null;
  let route = value.route === ROUTE_DIRECT || value.route === ROUTE_CAMPUS
    ? value.route
    : routeForUrl(value.url);
  try {
    if (route === ROUTE_DIRECT && isIsolatedNetworkHost(new URL(value.url).hostname)) {
      route = ROUTE_CAMPUS;
    }
  } catch {}
  let url;
  try { url = sanitizeCustomResourceUrl(String(value.url || '').trim()); }
  catch { return null; }
  return normalizeLegacyCustomResource({
    id: String(value.id || '').trim(),
    name: String(value.name || '').trim(),
    description: String(value.description || '').trim(),
    url,
    route,
    category: value.category,
    keywords: value.keywords,
    favoriteOnly: value.favoriteOnly,
    routePreference: value.routePreference,
  }, route);
}

function normalizeCustomResources(input) {
  if (!Array.isArray(input)) return [];
  const seenIds = new Set();
  const seenUrls = new Set();
  return input
    .slice(0, MAX_CUSTOM_RESOURCES)
    .map((value) => normalizeResource(value))
    .filter((resource) => {
      if (!resource || seenIds.has(resource.id) || seenUrls.has(resource.url)) return false;
      seenIds.add(resource.id);
      seenUrls.add(resource.url);
      return true;
    })
    .map(({
      builtin: _builtin,
      schemaVersion: _schemaVersion,
      localizedName: _localizedName,
      localizedDescription: _localizedDescription,
      iconKey: _iconKey,
      reviewed: _reviewed,
      ...resource
    }) => resource);
}

module.exports = {
  BUILTIN_RESOURCE_DOCUMENT_VERSION,
  MAX_BUILTIN_RESOURCES,
  MAX_CUSTOM_RESOURCES,
  MAX_MERGED_RESOURCES,
  MAX_RESOURCE_DESCRIPTION_LENGTH,
  MAX_RESOURCE_DOCUMENT_BYTES,
  ROUTE_PREFERENCES,
  MAX_RESOURCE_ID_LENGTH,
  MAX_RESOURCE_NAME_LENGTH,
  MAX_RESOURCE_URL_LENGTH,
  MAX_RESOURCE_KEYWORDS,
  MAX_RESOURCE_KEYWORD_LENGTH,
  RESOURCE_CATEGORIES,
  SERVICE_DESK_APPLICATION_GROUPS,
  SERVICE_DESK_DOCUMENT_VERSION,
  SERVICE_DESK_ITEM_GROUPS,
  WEB_RESOURCE_SCHEMA_VERSION,
  normalizeCustomResources,
  normalizeLegacyCustomResource,
  normalizePageFavoriteCandidate,
  normalizeResource,
  sanitizeCustomResourceUrl,
  parseBuiltinResourceDocument,
  parseServiceDeskDocument,
  validateBuiltinResourceDocument,
  validateBuiltinResourcesRef,
  validateCustomResourceDocument,
  validateRuntimeBuiltinResources,
};
