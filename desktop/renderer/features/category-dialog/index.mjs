// Main owns the submitted mutation. Only the originating, still-open
// dialog may publish its result or change a form control.
export function create({ api, document, translate, getGroups, onCreated, schedule, cancelFrame, toast, getContext,
  capturePublication, publishResult } = {}) {
  if ([api?.createFavoriteGroup, api?.renameFavoriteGroup, document?.getElementById,
    translate, getGroups, onCreated, schedule, cancelFrame, toast, getContext, capturePublication, publishResult].some(fn => typeof fn !== 'function')) {
    throw new TypeError('category dialog capabilities are incomplete');
  }
  const field = id => document.getElementById(id);
  const dialog = field('groupDialog');
  const nameInput = field('groupName');
  const errorText = field('groupError');
  const save = field('saveGroup');
  const listeners = [
    [field('groupForm'), 'submit', submit],
    [field('closeGroupDialog'), 'click', cancel],
    [field('cancelGroup'), 'click', cancel],
    [dialog, 'close', closed],
    [dialog, 'cancel', event => { if (draft?.pending) event.preventDefault(); }],
  ];
  if (!nameInput || !errorText || !save || !field('groupDialogTitle') ||
      listeners.some(([node]) => !node?.addEventListener || !node.removeEventListener)) {
    throw new TypeError('category dialog markup is incomplete');
  }
  let started = false;
  let disposed = false;
  let draft = null;
  let revision = 0;
  let frame = null;

  function retireFocus() {
    revision++;
    if (frame !== null) cancelFrame(frame);
    frame = null;
  }

  function open(group = null) {
    if (!started || disposed) return false;
    retireFocus();
    draft = { groupId: group?.id || null, pending: false, context: getContext() };
    field('groupDialogTitle').textContent = translate(group ? 'group.renameTitle' : 'group.createTitle');
    nameInput.value = group?.name || '';
    errorText.textContent = '';
    save.disabled = false;
    if (!dialog.open) dialog.showModal();
    nameInput.focus();
    if (group) nameInput.select();
    return true;
  }

  function closed() {
    // An old native close event may be dispatched after a new showModal().
    if (!dialog.open) draft = null;
  }

  function cancel() {
    if (!draft || draft.pending) return;
    draft = null;
    dialog.close();
  }

  async function submit(event) {
    event.preventDefault();
    const request = draft;
    if (!request || request.pending || !dialog.open || request.context !== getContext()) return;
    const context = getContext();
    const current = () => !disposed && context === getContext() && draft === request && dialog.open;
    const name = nameInput.value.trim();
    if (!name || name.length > 30) {
      errorText.textContent = translate('group.invalid');
      return;
    }
    request.pending = true;
    save.disabled = true;
    errorText.textContent = '';
    try {
      const publication = capturePublication();
      const result = request.groupId
        ? await api.renameFavoriteGroup(request.groupId, name)
        : await api.createFavoriteGroup(name);
      if (!current()) return;
      if (!result?.ok) {
        errorText.textContent = result?.error || translate('group.failed');
        return;
      }
      const groups = result.groups || [];
      const known = new Set(getGroups().map(group => group.id));
      const added = request.groupId ? [] : groups.filter(group => !known.has(group.id) && group.name === name);
      const savedRevision = revision;
      draft = null;
      dialog.close();
      const published = publishResult({ groups }, publication, () => !disposed);
      if ((published?.then ? await published : published) !== true) return;
      if (disposed || context !== getContext() || revision !== savedRevision) return;
      toast(translate('resources.changesSaved'));
      if (added.length === 1) {
        frame = schedule(() => {
          if (disposed || context !== getContext() || savedRevision !== revision) return;
          frame = null;
          if (!document.querySelector('dialog[open]')) onCreated(added[0].id);
        });
      }
    } catch {
      if (current()) errorText.textContent = translate('group.failed');
    } finally {
      if (current()) {
        request.pending = false;
        save.disabled = false;
      }
    }
  }

  function resetContext() {
    if (!started || disposed) return false;
    draft = null;
    const errors = [], attempt = action => { try { action(); } catch (error) { errors.push(error); } };
    attempt(retireFocus);
    attempt(() => { if (dialog.open) dialog.close(); });
    attempt(() => { nameInput.value = ''; errorText.textContent = ''; save.disabled = false; });
    if (errors.length) throw new AggregateError(errors, 'category context cleanup failed');
    return true;
  }

  function start() {
    if (started || disposed) return false;
    started = true;
    for (const [node, type, handler] of listeners) node.addEventListener(type, handler);
    return true;
  }

  function dispose() {
    if (disposed) return false;
    disposed = true;
    retireFocus();
    draft = null;
    for (const [node, type, handler] of listeners) node.removeEventListener(type, handler);
    if (dialog.open) dialog.close();
    return true;
  }

  return Object.freeze({ start, open, resetContext, dispose });
}
