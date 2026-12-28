export function createPresentation({ search, getText }) {
  const t = (...args) => getText()(...args);
  const launchQuery = new URLSearchParams(search);
  const rawProfileName = launchQuery.get('school') || '';
  const profileName = rawProfileName && rawProfileName.length <= 160 &&
    !/[\u0000-\u001f\u007f<>]/u.test(rawProfileName)
    ? rawProfileName : '';
  const profileUnverified = launchQuery.get('unverified') === '1';

  function browserTitle(pageTitle = '') {
    const context = profileName || t('browser.workspace');
    const trust = profileUnverified ? ` · ${t('school.unverified')}` : '';
    if (!pageTitle) return `${context}${trust} · ${t('browser.title')}`;
    return pageTitle.includes(context) ? `${pageTitle}${trust}` : `${pageTitle} · ${context}${trust}`;
  }

  return { launchQuery, profileName, profileUnverified, browserTitle };
}

export function normalizedBookmarks(value) {
  if (!Array.isArray(value) || value.length > 64) return [];
  const ids = new Set();
  const text = (input, max) => typeof input === 'string' && input.trim() &&
    input.length <= max && !/[\u0000-\u001f\u007f<>]/u.test(input) ? input.trim() : null;
  const resource = (entry) => {
    const id = text(entry?.id, 40); const name = text(entry?.name, 80);
    if (!id || !/^[a-z0-9-]+$/u.test(id) || !name || ids.has(id)) return null;
    ids.add(id);
    return Object.freeze({ type: 'bookmark', id, name, official: entry.official === true });
  };
  const result = [];
  for (const entry of value) {
    if (entry?.type === 'bookmark') {
      const item = resource(entry); if (item) result.push(item);
    } else if (entry?.type === 'folder' && Array.isArray(entry.children) && entry.children.length <= 64) {
      const id = text(entry.id, 70); const name = text(entry.name, 30);
      if (!id || !/^group_[a-z0-9_-]{12,64}$/u.test(id) || !name) continue;
      const children = entry.children.map(resource).filter(Boolean);
      if (children.length) result.push(Object.freeze({ type: 'folder', id, name, children }));
    }
  }
  return result;
}

