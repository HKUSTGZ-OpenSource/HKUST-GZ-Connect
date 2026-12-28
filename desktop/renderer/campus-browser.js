import { createRendererFeatures } from './features/feature-host/index.mjs';

const api = window.campusToolbar;
const features = createRendererFeatures({ target: window });
features.mount('browser-toolbar', {
  window,
  document,
  search: window.location.search,
  platform: window.navigator?.platform || '',
  userAgent: window.navigator?.userAgent || '',
  command: (name, value) => api.command(name, value),
  onState: callback => api.onState(callback),
  onLocale: callback => api.onLocale(callback),
  onFocus: callback => api.onFocus(callback),
});
