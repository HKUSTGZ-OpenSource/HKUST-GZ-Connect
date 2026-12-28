'use strict';

const { domainToASCII } = require('url');
const { isIsolatedNetworkHost, isUnsafeBrowserTargetUrl } = require('./host-safety');

const ROUTE_CAMPUS = 'campus';
const ROUTE_DIRECT = 'direct';
const CAMPUS_PARTITION = 'persist:campus-workspace-campus';
const DIRECT_PARTITION = 'persist:campus-workspace-direct';
const NEUTRAL_CAMPUS_PARTITION = 'persist:campus-workspace-neutral';

// Deployment domains are Profile authority, never a generic Browser fallback.
// These empty compatibility exports keep older callers fail-safe to Campus
// while preventing a missing Profile argument from selecting another deployment.
const DIRECT_PARTNER_HOSTS = Object.freeze([]);
const SCHOOL_CAMPUS_HOSTS = Object.freeze([]);

// Domain normalization is shared policy. PAC rendering consumes this same
// operation; reading settings does not need to load the private PAC generator.
const DEFAULT_ROUTE_DOMAINS = SCHOOL_CAMPUS_HOSTS;
const MAX_ROUTE_DOMAINS = 64;

function collectRouteDomains(input) {
  const normalized = [];
  for (const value of Array.isArray(input) ? input : []) {
    const candidate = String(value)
      .trim()
      .toLowerCase()
      .replace(/^\*\./, '')
      .replace(/^\.+|\.+$/g, '');
    if (!candidate || /[\\/?#:@[\]%]/.test(candidate)) continue;
    const domain = domainToASCII(candidate);
    if (!domain
      || domain.length > 253
      || domain.split('.').some((label) =>
        !label
        || label.length > 63
        || !/^[a-z0-9-]+$/.test(label)
        || label.startsWith('-')
        || label.endsWith('-'))
      || normalized.includes(domain)) {
      continue;
    }
    normalized.push(domain);
    if (normalized.length >= MAX_ROUTE_DOMAINS) break;
  }
  return normalized;
}

function normalizeRouteDomains(input, defaultDomains = DEFAULT_ROUTE_DOMAINS) {
  const values = Array.isArray(input)
    ? input
    : typeof input === 'string'
      ? input.split(/[\s,;]+/)
      : defaultDomains;
  const normalized = collectRouteDomains(values);
  if (normalized.length) return normalized;
  const fallback = collectRouteDomains(defaultDomains);
  return fallback;
}

function validRoute(route) {
  return route === ROUTE_CAMPUS || route === ROUTE_DIRECT;
}

function hostMatches(host, domain) {
  return host === domain || host.endsWith(`.${domain}`);
}

function builtinRouteForHost(rawHost) {
  const host = String(rawHost || '').toLowerCase().replace(/\.$/, '');
  if (!host) return null;
  if (DIRECT_PARTNER_HOSTS.some((domain) => hostMatches(host, domain))) return ROUTE_DIRECT;
  if (SCHOOL_CAMPUS_HOSTS.some((domain) => hostMatches(host, domain))) return ROUTE_CAMPUS;
  return null;
}

function routeForUrl(rawUrl) {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase().replace(/\.$/, '');
    return builtinRouteForHost(host) || ROUTE_CAMPUS;
  } catch {
    return ROUTE_CAMPUS;
  }
}

function proxyConfigForRoute(route, port) {
  if (!validRoute(route)) throw new Error('浏览器网络路径无效');
  if (route === ROUTE_DIRECT) return { mode: 'direct' };
  const value = Number(port);
  if (!Number.isInteger(value) || value < 1025 || value > 65535) {
    throw new Error('本地代理端口无效');
  }
  return {
    mode: 'fixed_servers',
    proxyRules: `socks5://127.0.0.1:${value}`,
    proxyBypassRules: '<-loopback>',
  };
}

function partitionForRoute(route) {
  if (route === ROUTE_CAMPUS) return CAMPUS_PARTITION;
  if (route === ROUTE_DIRECT) return DIRECT_PARTITION;
  throw new Error('浏览器网络路径无效');
}

module.exports = {
  CAMPUS_PARTITION,
  DEFAULT_ROUTE_DOMAINS,
  DIRECT_PARTNER_HOSTS,
  DIRECT_PARTITION,
  NEUTRAL_CAMPUS_PARTITION,
  ROUTE_CAMPUS,
  ROUTE_DIRECT,
  SCHOOL_CAMPUS_HOSTS,
  builtinRouteForHost,
  hostMatches,
  isIsolatedNetworkHost,
  isUnsafeBrowserTargetUrl,
  normalizeRouteDomains,
  partitionForRoute,
  proxyConfigForRoute,
  routeForUrl,
};
