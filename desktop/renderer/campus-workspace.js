import { createBrowserHomeBoard, siteIcon } from './components/card-board/index.mjs';
import { createRendererFeatures } from './features/feature-host/index.mjs';

const api = window.campusWorkspace;
const features = createRendererFeatures({ target: window });
features.mount('browser-home', {
  window,
  document,
  workspaceModel: window.campusWorkspaceModel,
  createBoard: createBrowserHomeBoard,
  siteIcon: siteIcon,
  command: (name, payload) => api.command(name, payload),
  request: (name, payload) => api.request(name, payload),
  onState: callback => api.onState(callback),
  onFocus: callback => api.onFocus(callback),
  layout: {
    get: () => api.getLayout(),
    commit: payload => api.commitLayout(payload),
    reset: payload => api.resetLayout(payload),
    onChanged: callback => api.onLayoutChanged(callback),
  },
});
