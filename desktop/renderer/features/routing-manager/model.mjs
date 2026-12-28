export function escapeHtml(value) {
  return String(value).replace(/[&<>"]/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;',
  }[character]));
}

export function operationError(result, fallback) {
  const message = typeof result?.error === 'string' ? result.error.trim() : '';
  return message ? message.slice(0, 300) : fallback;
}

export function collectionFromResult(result, key) {
  if (Array.isArray(result)) return result;
  return Array.isArray(result?.[key]) ? result[key] : null;
}

export function balancedPartitions(items, count) {
  const safe = Array.isArray(items) ? items : [];
  const partitions = [];
  const slots = Math.max(1, Math.min(safe.length || 1, Number(count) || 1));
  let cursor = 0;
  for (let index = 0; index < slots; index += 1) {
    const size = Math.ceil((safe.length - cursor) / (slots - index));
    partitions.push(safe.slice(cursor, cursor + size));
    cursor += size;
  }
  return partitions;
}

export function normalizeRoutingHostInput(value, translate) {
  const source = String(value || '').trim();
  if (!source || source.length > 2048 || /[\u0000-\u0020\u007f*]/u.test(source)) {
    throw new Error(translate('routing.invalidHost'));
  }
  const explicitScheme = /^[a-z][a-z0-9+.-]*:\/\//iu.test(source) ||
    /^(?:data|file|ftp|javascript|mailto):/iu.test(source);
  const candidate = source.startsWith('//') ? `https:${source}`
    : explicitScheme ? source : `https://${source}`;
  let host;
  try {
    const parsed = new URL(candidate);
    if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) {
      throw new Error('unsafe');
    }
    host = parsed.hostname.toLowerCase().replace(/\.$/, '');
  }
  catch { throw new Error(translate('routing.invalidHost')); }
  if (!host || host.length > 253 || host.includes('..') || host.split('.').some((label) => (
    !label || label.length > 63 || !/^[a-z0-9-]+$/u.test(label)
    || label.startsWith('-') || label.endsWith('-')
  ))) throw new Error(translate('routing.invalidHost'));
  return host;
}

export function routingRulesForView(input) {
  return (Array.isArray(input) ? input : []).filter((rule) => (
    rule && typeof rule.host === 'string' && rule.host.length <= 253
    && typeof rule.includeSubdomains === 'boolean'
    && (rule.route === 'campus' || rule.route === 'direct')
  )).slice(0, 128).map((rule) => ({
    host: rule.host, includeSubdomains: rule.includeSubdomains,
    route: rule.route, updatedAt: rule.updatedAt,
  }));
}

export function routingGroups(rules, translate) {
  return ['campus', 'direct'].map((route) => ({
    id: route,
    name: translate(route === 'campus' ? 'routing.routeCampus' : 'routing.routeDirect'),
    items: rules.filter((rule) => rule.route === route),
  }));
}

export function routeStackSlots(width) { return Number(width) >= 440 ? 2 : 1; }

