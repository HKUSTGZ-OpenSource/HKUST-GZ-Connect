'use strict';

const { DEFAULT_ROUTE_DOMAINS, ROUTE_DIRECT, normalizeRouteDomains } = require('../policy/campus-route');
const { buildDomainRoutePac } = require('../policy/domain-route-policy');

function buildPac(routeDomains, port, options = {}) {
  const domains = normalizeRouteDomains(routeDomains, options.schoolDomains);
  const proxyPort = Number.isInteger(port) && port >= 1025 && port <= 65535 ? port : 1080;
  return buildDomainRoutePac({ ...options, schoolDomains: domains }, proxyPort, {
    defaultRoute: ROUTE_DIRECT,
    campusPrivateIpv4: true,
  });
}

module.exports = { DEFAULT_ROUTE_DOMAINS, buildPac, normalizeRouteDomains };
