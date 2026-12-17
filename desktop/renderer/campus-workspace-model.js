(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.campusWorkspaceModel = api;
})(typeof self !== 'undefined' ? self : globalThis, function () {
  'use strict';

  const TASK_CATEGORIES = Object.freeze([
    Object.freeze({ id: 'courses', labelKey: 'courses' }),
    Object.freeze({ id: 'research', labelKey: 'research' }),
    Object.freeze({ id: 'labs', labelKey: 'labs' }),
    Object.freeze({ id: 'student-finance', labelKey: 'studentFinance' }),
    Object.freeze({ id: 'expenses', labelKey: 'expenses' }),
    Object.freeze({ id: 'documents', labelKey: 'documents' }),
    Object.freeze({ id: 'campus-life', labelKey: 'campusLife' }),
    Object.freeze({ id: 'career', labelKey: 'career' }),
    Object.freeze({ id: 'tools', labelKey: 'tools' }),
    Object.freeze({ id: 'newcomer', labelKey: 'newcomer' }),
    Object.freeze({ id: 'staff', labelKey: 'staff' }),
    Object.freeze({ id: 'custom', labelKey: 'custom' }),
  ]);
  const CATEGORY_ALIASES = Object.freeze({
    'getting-started': 'newcomer',
    learning: 'courses',
    academic: 'courses',
    finance: 'student-finance',
    applications: 'documents',
    services: 'tools',
    common: 'tools',
    'campus-service': 'campus-life',
  });
  const SCREENS = new Set(['home', 'manage']);
  const TASK_IDS = new Set(TASK_CATEGORIES.map(({ id }) => id));
  const OFFICIAL_CATEGORIES = [{ id: 'gateway' }, ...TASK_CATEGORIES];

  function categoryOf(resource, includeGateway = false) {
    const key = resource?.category;
    if (includeGateway && key === 'gateway') return key;
    const category = CATEGORY_ALIASES[key] || key;
    return TASK_IDS.has(category) ? category : 'custom';
  }

  function normalizeNavigation(value = {}) {
    const screen = SCREENS.has(value.screen) ? value.screen : 'home';
    const query = String(value.query || '').trim().slice(0, 80).toLocaleLowerCase();
    return Object.freeze({ screen, query });
  }

  function searchResources(resources, query) {
    const normalized = String(query || '').trim().toLocaleLowerCase();
    if (!normalized) return Object.freeze([]);
    return Object.freeze((Array.isArray(resources) ? resources : []).filter((resource) => [
      resource.name,
      resource.category,
      categoryOf(resource),
      ...(Array.isArray(resource.keywords) ? resource.keywords : []),
    ].some((value) => String(value || '').toLocaleLowerCase().includes(normalized))));
  }

  // Hosts supply their own focus order and remain responsible for handling the event.
  function searchNavigation(event, getStops) {
    if (event.defaultPrevented || event.isComposing || event.ctrlKey ||
        event.metaKey || event.altKey || event.shiftKey) return null;
    if (event.key === 'Escape') return { clear: true };
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return null;
    const stops = getStops();
    const index = stops.indexOf(event.target);
    if (index < 0 || stops.length < 2) return null;
    return { next: stops[index + (event.key === 'ArrowDown' ? 1 : -1)] };
  }

  // Each host selects its trusted catalog and supplies its own localized names.
  function officialCategories(resources, label) {
    const buckets = new Map(OFFICIAL_CATEGORIES.map(({ id }) => [id, []]));
    for (const resource of resources) buckets.get(categoryOf(resource, true)).push(resource);
    return Object.freeze(OFFICIAL_CATEGORIES.filter(({ id }) => buckets.get(id).length)
      .map(({ id, labelKey }) => Object.freeze({
        id, name: label(id, labelKey), kind: 'official-category', items: Object.freeze(buckets.get(id)),
      })));
  }

  function personalCategories(resources, groups, ungroupedName) {
    const favorites = (Array.isArray(resources) ? resources : []).filter(({ favorite }) => favorite === true);
    const byId = new Map(favorites.map(resource => [resource.id, resource]));
    const assigned = new Set();
    const categories = (Array.isArray(groups) ? groups : []).map(group => {
      const items = (Array.isArray(group.resourceIds) ? group.resourceIds : [])
        .map(id => byId.get(id)).filter(Boolean);
      for (const item of items) assigned.add(item.id);
      return Object.freeze({ id: group.id, name: group.name, kind: 'user-collection', items: Object.freeze(items) });
    }).filter(({ id, name }) => typeof id === 'string' && typeof name === 'string' && name.trim());
    const ungrouped = favorites.filter(({ id }) => !assigned.has(id));
    if (ungrouped.length) {
      categories.unshift(Object.freeze({
        id: 'ungrouped-favorites', name: ungroupedName, kind: 'system-widget', items: Object.freeze(ungrouped),
      }));
    }
    return Object.freeze(categories);
  }

  return Object.freeze({
    TASK_CATEGORIES,
    categoryOf,
    officialCategories,
    personalCategories,
    normalizeNavigation,
    searchNavigation,
    searchResources,
  });
});
