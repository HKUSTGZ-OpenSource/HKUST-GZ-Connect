import { createGuideActions } from './guide.mjs';
import { createIntegrationCenter } from './controller.mjs';

export function create({ api, document, i18n, ...options } = {}) {
  const locale = () => document.documentElement.lang?.startsWith('zh') ? 'zh' : 'en';
  const view = createIntegrationCenter({ ...options, api, document, translate: i18n.createT(locale()) });
  let started = false, disposed = false, profileId;
  const listeners = [];
  const guide = createGuideActions({ api, document, translate: key => i18n.createT(locale())(key) });
  const translate = () => {
    if (disposed) return;
    view.setTranslator(i18n.createT(locale()));
    guide.render();
  };
  const state = event => {
    if (disposed) return;
    const next = event.detail?.schoolProfile?.profileId;
    if (event.detail?.loggedIn !== true || (profileId !== undefined && next !== profileId)) {
      guide.reset();
      void view.cancel();
    }
    profileId = next;
    if (event.detail?.loggedIn === true) void view.refresh();
  };
  function dispose() {
    if (disposed) return false;
    disposed = true; started = false; profileId = undefined;
    const errors = [];
    guide.reset();
    for (const [target, name, fn] of listeners.splice(0)) {
      try { target.removeEventListener(name, fn); } catch (error) { errors.push(error); }
    }
    try { view.dispose(); } catch (error) { errors.push(error); }
    if (errors.length) throw new AggregateError(errors, 'integration owner cleanup failed');
    return true;
  }
  function listen(target, name, fn) {
    listeners.push([target, name, fn]);
    target.addEventListener(name, fn);
    if (disposed) {
      target.removeEventListener(name, fn);
      throw new Error('integration owner retired during startup');
    }
  }
  function start() {
    if (disposed) return false;
    if (started) return true;
    started = true;
    try {
      if (view.start() !== true) throw new Error('integration view did not start');
      listen(document, 'app-locale-changed', translate);
      listen(document, 'app-state-refreshed', state);
      guide.bind(listen);
      return true;
    } catch (error) {
      try { dispose(); } catch (cleanup) { throw new AggregateError([error, cleanup], 'integration startup failed'); }
      throw error;
    }
  }
  return Object.freeze({ ...view, start, dispose });
}
