import { create as createControlState } from '../control-state/index.mjs';
import { create as createResourceActions } from '../resource-actions/index.mjs';
import { create as createShellNavigation } from '../shell-navigation/index.mjs';
import { create as createBrowserToolbar } from '../browser-toolbar/index.mjs';
import { createControlBoard } from '../../components/card-board/index.mjs';
import { createFeatureRegistry } from './registry.mjs';
import { create as createCampusData } from '../campus-data/index.mjs';
import { create as createOfficialFavorites } from '../official-favorites/index.mjs';
import { create as createAuthChallenge } from '../auth-challenge/index.mjs';
import { create as createIntegrationCenter } from '../integration-center/index.mjs';
import { create as createConnectionOverview } from '../connection-overview/index.mjs';
import { create as createUpdateNotices } from '../update-notices/index.mjs';
import { create as createNotifications } from '../notifications/index.mjs';
import { create as createControlTower } from '../control-tower/index.mjs';
import { create as createBrowserNewTabSettings } from '../browser-new-tab-settings/index.mjs';
import { create as createBrowserDataSettings } from '../browser-data-settings/index.mjs';
import { create as createCategoryDialog } from '../category-dialog/index.mjs';
import { create as createUsability } from '../usability/index.mjs';
import { create as createProxyAuthMigration } from '../proxy-auth-migration/index.mjs';
import { create as createAddWebsiteDialog } from '../add-website-dialog/index.mjs';
import { create as createCertificateManager } from '../certificate-manager/index.mjs';
import { create as createRoutingManager } from '../routing-manager/index.mjs';
import { create as createSchoolSelector } from '../school-selector/index.mjs';
import { create as createAccount } from '../account/index.mjs';
import { create as createServiceWorkspace } from '../service-workspace/index.mjs';
import { create as createBrowserHome } from '../browser-home/index.mjs';

// Only owners with an explicit start/dispose contract belong in this catalog.
export const FEATURE_DEFINITIONS = Object.freeze([
  Object.freeze({ id: 'card-board', create: createControlBoard }),
  Object.freeze({ id: 'auth-challenge', create: createAuthChallenge }),
  Object.freeze({ id: 'integration-center', create: createIntegrationCenter }),
  Object.freeze({ id: 'official-favorites', create: createOfficialFavorites }),
  Object.freeze({ id: 'campus-data', create: createCampusData }),
  Object.freeze({ id: 'connection-overview', create: createConnectionOverview }),
  Object.freeze({ id: 'update-notices', create: createUpdateNotices }),
  Object.freeze({ id: 'notifications', create: createNotifications }),
  Object.freeze({ id: 'control-tower', create: createControlTower }),
  Object.freeze({ id: 'browser-new-tab-settings', create: createBrowserNewTabSettings }),
  Object.freeze({ id: 'browser-data-settings', create: createBrowserDataSettings }),
  Object.freeze({ id: 'category-dialog', create: createCategoryDialog }),
  Object.freeze({ id: 'usability', create: createUsability }),
  Object.freeze({ id: 'proxy-auth-migration', create: createProxyAuthMigration }),
  Object.freeze({ id: 'add-website-dialog', create: createAddWebsiteDialog }),
  Object.freeze({ id: 'certificate-manager', create: createCertificateManager }),
  Object.freeze({ id: 'routing-manager', create: createRoutingManager }),
  Object.freeze({ id: 'school-selector', create: createSchoolSelector }),
  Object.freeze({ id: 'account', create: createAccount }),
  Object.freeze({ id: 'service-workspace', create: createServiceWorkspace }),
  Object.freeze({ id: 'browser-home', create: createBrowserHome }),
  Object.freeze({ id: 'browser-toolbar', create: createBrowserToolbar }),
  Object.freeze({ id: 'shell-navigation', create: createShellNavigation }),
  Object.freeze({ id: 'resource-actions', create: createResourceActions }),
  Object.freeze({ id: 'control-state', create: createControlState }),
]);

export function createRendererFeatures({ target } = {}) {
  return createFeatureRegistry({ definitions: FEATURE_DEFINITIONS, target });
}
