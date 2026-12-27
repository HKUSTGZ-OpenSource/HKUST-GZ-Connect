// Main owns the contents, the path and all OS interactions.
const actions = [
  ['copyAiSetupPrompt', 'prompt'], ['viewNetworkGuide', 'open'], ['copyNetworkGuide', 'copy'],
];
const failures = new Map([
  ['INTEGRATION_LISTENER_UNAVAILABLE', 'offline'],
  ['INTEGRATION_GUIDE_OPEN_FAILED', 'openFailed'],
  ['INTEGRATION_GUIDE_COPY_FAILED', 'copyFailed'],
]);

export function createGuideActions({ api, document, translate }) {
  const fallback = document.getElementById('copyNetworkGuide');
  const status = document.getElementById('networkGuideStatus');
  const buttons = actions.map(([id, action]) => [document.getElementById(id), action]);
  let revision = 0, busy = false, message = '';
  function render() {
    status.textContent = message ? translate('integration.guide.' + message) : '';
    for (const [button] of buttons) button.ariaDisabled = String(busy);
  }
  function reset() {
    revision++;
    busy = false;
    message = '';
    fallback.hidden = true;
    status.dataset.kind = '';
    render();
  }
  async function invoke(action) {
    if (busy) return;
    const ticket = ++revision;
    busy = true;
    message = 'pending';
    status.dataset.kind = '';
    render();
    let result;
    try { result = await api.networkGuide(action); } catch {}
    if (revision !== ticket) return;
    busy = false;
    const success = result?.ok === true;
    message = success ? action + 'Done' : failures.get(result?.code) || 'failed';
    fallback.hidden = action !== 'copy' && ['offline', 'copyFailed'].includes(message);
    status.dataset.kind = success ? 'success' : 'error';
    render();
  }
  return Object.freeze({
    reset, render,
    bind(listen) {
      for (const [button, action] of buttons) listen(button, 'click', () => invoke(action));
    },
  });
}
