export const OTHER_PROFILE = '__other_school__';
export const MAX_CONFIRMATION_DELAY_MS = 300_000;

export function text(value, maxLength) {
  return typeof value === 'string' && value.length >= 1 && value.length <= maxLength &&
    !/[\u0000-\u001f\u007f<>]/u.test(value);
}

export function profileView(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      !text(value.profileId, 80) || !text(value.schoolName, 160) ||
      !text(value.shortName, 80) || !text(value.normalizedGatewayOrigin, 2048) ||
      typeof value.unverified !== 'boolean' || typeof value.active !== 'boolean') return null;
  try {
    const origin = new URL(value.normalizedGatewayOrigin);
    if (origin.protocol !== 'https:' || origin.username || origin.password ||
        origin.pathname !== '/' || origin.search || origin.hash) return null;
  } catch { return null; }
  return Object.freeze({
    profileId: value.profileId,
    schoolName: value.schoolName,
    shortName: value.shortName,
    bundledAssetKey: value.bundledAssetKey === 'hkustgz-logo' ? 'hkustgz-logo' : null,
    normalizedGatewayOrigin: value.normalizedGatewayOrigin,
    unverified: value.unverified,
    active: value.active,
  });
}

export function confirmationView(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      !text(value.confirmationHandle, 64) || !text(value.normalizedOrigin, 2048) ||
      !Number.isSafeInteger(value.expiresAt) || value.expiresAt <= 0 ||
      (value.reportedVersion !== null && !text(value.reportedVersion, 32)) ||
      value.unverified !== true) return null;
  if (value.leafSha256 != null && (typeof value.leafSha256 !== 'string' || !/^[a-f0-9]{64}$/u.test(value.leafSha256))) return null;
  if (value.requiresTrust != null && (value.requiresTrust !== true || !value.leafSha256)) return null;
  try {
    const origin = new URL(value.normalizedOrigin);
    if (origin.protocol !== 'https:' || origin.username || origin.password ||
        origin.pathname !== '/' || origin.search || origin.hash) return null;
  } catch { return null; }
  return Object.freeze({
    confirmationHandle: value.confirmationHandle,
    normalizedOrigin: value.normalizedOrigin,
    reportedVersion: value.reportedVersion,
    expiresAt: value.expiresAt,
    unverified: true,
    leafSha256: value.leafSha256 ?? null,
    requiresTrust: value.requiresTrust === true,
  });
}
