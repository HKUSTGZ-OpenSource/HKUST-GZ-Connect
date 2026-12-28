export function renderActiveProfile({ document, elements, view, translate: t }) {
  const product = 'HKUST(GZ) Connect';
  document.title = product;
  elements.titlebarText.textContent = product;
  const base = document.createElement('span'); base.textContent = 'HKUST';
  const accent = document.createElement('span'); accent.className = 'paren'; accent.textContent = '(GZ)';
  const suffix = document.createElement('span'); suffix.textContent = ' Connect';
  elements.brandTitle.replaceChildren(base, accent, suffix);
  elements.brandSub.textContent = `${view.schoolName} · ${t('school.campusVpn')}` +
    `${view.unverified ? ` · ${t('school.unverified')}` : ''}`;
  elements.connectSchoolName.textContent = view.schoolName;
  elements.gatewaySchoolName.textContent = view.schoolName;
  elements.gwName.textContent = new URL(view.normalizedGatewayOrigin).host;
  elements.settingsGateway.textContent = view.normalizedGatewayOrigin;
  const reviewedLogo = view.bundledAssetKey === 'hkustgz-logo';
  elements.brandLogo.hidden = !reviewedLogo;
  const crest = document.getElementById('workspaceCrest');
  if (crest) crest.hidden = !reviewedLogo || view.unverified || view.profileId !== 'hkustgz';
  elements.brandFallback.hidden = reviewedLogo;
  elements.brandFallback.textContent = view.shortName.slice(0, 1).toUpperCase();
  for (const badge of [elements.profileTrustBadge, elements.settingsTrustBadge]) {
    badge.hidden = !view.unverified;
    badge.textContent = t('school.unverified');
  }
  return true;
}

export function renderConfirmation({ elements, confirmation, translate: t, trustNotice, trustDetails, trustFingerprint }) {
  if (!confirmation) return;
  elements.customGatewaySummary.textContent = t('school.confirmSummary', {
    origin: confirmation.normalizedOrigin,
    version: confirmation.reportedVersion || t('school.versionUnknown'),
  });
  elements.confirmCustomGateway.textContent = t(confirmation.requiresTrust ? 'school.trustConfirm' : 'school.confirmSwitch');
  if (trustNotice) trustNotice.textContent = t(confirmation.requiresTrust ? 'school.firstTrustWarning' : 'school.unverifiedWarning');
  if (trustDetails) trustDetails.hidden = !confirmation.leafSha256;
  if (trustFingerprint) trustFingerprint.textContent = confirmation.leafSha256 || '';
}
