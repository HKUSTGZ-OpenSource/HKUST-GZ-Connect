import { normalizedBookmarks } from './model.mjs';

export function createBookmarks({ window, document, command, getText, isActive }) {
  const bookmarkBar = document.getElementById('bookmarkBar');
  const bookmarkItems = document.getElementById('bookmarkItems');
  const bookmarkMoreWrap = document.getElementById('bookmarkMoreWrap');
  const t = (...args) => getText()(...args);
  let lastBookmarks = [], bookmarkLayoutFrame = null, observer = null;
  let started = false, disposed = false, controlRevision = 0, layoutRevision = 0;
  const cleanups = [];
  const active = () => started && !disposed && isActive();
  function retireControls() {
    const errors = [];
    for (const remove of cleanups.splice(0)) { try { remove(); } catch (error) { errors.push(error); } }
    if (errors.length) throw new AggregateError(errors, 'bookmark controls cleanup failed');
  }
  function listen(target, type, handler) {
    const revision = controlRevision;
    const callback = event => { if (active() && revision === controlRevision) return handler(event); };
    target.addEventListener(type, callback);
    cleanups.push(() => target.removeEventListener(type, callback));
  }
  function bookmarkButton(entry) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `bookmark-entry${entry.official ? ' official' : ''}`;
    button.dataset.bookmarkId = entry.id;
    button.title = entry.name;
    const label = document.createElement('span'); label.textContent = entry.name;
    button.appendChild(label);
    listen(button, 'click', () => {
      command('open-resource', entry.id);
    });
    return button;
  }

  function bookmarkFolder(entry) {
    const folder = document.createElement('div'); folder.className = 'bookmark-folder';
    const button = document.createElement('button');
    button.type = 'button'; button.className = 'bookmark-control';
    button.title = entry.name;
    button.setAttribute('aria-label', `${t('browser.bookmarkFolder')}：${entry.name}`);
    const label = document.createElement('span'); label.textContent = entry.name; button.appendChild(label);
    listen(button, 'click', () => command('open-bookmark-folder', entry.id));
    folder.appendChild(button);
    return folder;
  }

  function layoutBookmarkOverflow() {
    if (!active()) return;
    bookmarkLayoutFrame = null;
    const nodes = [...bookmarkItems.children];
    nodes.forEach((node) => { node.hidden = false; });
    bookmarkMoreWrap.hidden = true;
    const available = bookmarkItems.clientWidth;
    const total = nodes.reduce((sum, node) => sum + node.getBoundingClientRect().width + 2, 0);
    if (total <= available) return;
    let used = 0;
    let split = nodes.length;
    const limit = Math.max(40, available - 36);
    for (let index = 0; index < nodes.length; index += 1) {
      const width = nodes[index].getBoundingClientRect().width + 2;
      if (used + width > limit) { split = index; break; }
      used += width;
    }
    nodes.slice(split).forEach((node) => { node.hidden = true; });
    bookmarkMoreWrap.hidden = split >= lastBookmarks.length;
  }

  function scheduleBookmarkLayout() {
    if (!active()) return;
    const revision = ++layoutRevision;
    if (bookmarkLayoutFrame !== null) window.cancelAnimationFrame(bookmarkLayoutFrame);
    bookmarkLayoutFrame = window.requestAnimationFrame(() => {
      if (!active() || revision !== layoutRevision) return;
      layoutBookmarkOverflow();
    });
  }

  function renderBookmarks(value) {
    if (!active()) return;
    controlRevision += 1;
    retireControls();
    lastBookmarks = normalizedBookmarks(value);
    bookmarkItems.replaceChildren(...lastBookmarks.map((entry) => (
      entry.type === 'folder' ? bookmarkFolder(entry) : bookmarkButton(entry)
    )));
    scheduleBookmarkLayout();
  }

  return Object.freeze({
    start() {
      if (started || disposed) return false;
      started = true;
      observer = new window.ResizeObserver(scheduleBookmarkLayout);
      observer.observe(bookmarkBar);
      return true;
    },
    render: renderBookmarks,
    localize: () => renderBookmarks(lastBookmarks),
    dispose() {
      if (disposed) return false;
      disposed = true; controlRevision += 1; layoutRevision += 1;
      const errors = [], clean = callback => { try { callback(); } catch (error) { errors.push(error); } };
      clean(retireControls);
      clean(() => observer?.disconnect());
      if (bookmarkLayoutFrame !== null) clean(() => window.cancelAnimationFrame(bookmarkLayoutFrame));
      bookmarkLayoutFrame = null; lastBookmarks = [];
      if (started) { clean(() => bookmarkItems.replaceChildren()); clean(() => { bookmarkMoreWrap.hidden = true; }); }
      if (errors.length) throw new AggregateError(errors, 'bookmark cleanup failed');
      return true;
    },
  });
}
