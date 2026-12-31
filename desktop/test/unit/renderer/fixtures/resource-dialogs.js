'use strict';
const { create: addWebsite } = require('../../../../renderer/features/add-website-dialog/index.mjs');
const { create: favorite } = require('../../../../renderer/features/official-favorites/index.mjs');
const { create: category } = require('../../../../renderer/features/category-dialog/index.mjs');
const tick = () => new Promise(resolve => setImmediate(resolve));

function fixture(kind) {
  const nodes = new Map(), calls = [], toasts = [], frames = new Map(), pending = [];
  let context = Object.freeze({}), resources = [], groups = [], sequence = 0;
  class Element extends EventTarget {
    value = ''; textContent = ''; open = false; hidden = false; disabled = false;
    classList = { add() {}, remove() {} };
    focus() {} select() {}
    replaceChildren(...children) { this.children = children; this.value = children.find(node => node.selected)?.value || ''; }
    showModal() { this.open = true; }
    close() { this.open = false; this.dispatchEvent(new Event('close')); }
  }
  const node = id => { if (!nodes.has(id)) nodes.set(id, new Element()); return nodes.get(id); };
  node('addWebsiteForm').reset = () => { for (const id of ['addWebsiteUrl', 'addWebsiteName', 'addWebsiteGroup', 'addWebsiteRoute']) node(id).value = ''; };
  const document = Object.assign(new EventTarget(), { getElementById: node, createElement: () => new Element(),
    documentElement: { lang: 'en' }, querySelector: () => null });
  const save = (name, value) => { calls.push([name, value]); const request = Promise.withResolvers(); pending.push(request); return request.promise; };
  const api = { previewRoutingTarget: async () => ({ ok: true, target: { host: 'synthetic.example.edu' }, resolution: { route: 'campus' } }),
    createFavoriteResource: value => save('resource', value), createFavoriteGroup: value => save('group', value),
    renameFavoriteGroup: (...value) => save('rename', value),
    moveFavoriteResource: async value => { calls.push(['move', value]); return { ok: true, groups }; },
    openResource: async value => { calls.push(['open', value]); return { ok: true }; },
    getState: async () => ({ campusResources: resources, resourceGroups: groups }),
  };
  const options = { document, api, translate: key => key, getContext: () => context, capturePublication: () => null,
    publishRead: state => { resources = state.campusResources; groups = state.resourceGroups; return true; },
    publishResult: result => { if (Array.isArray(result.resources)) resources = result.resources; if (Array.isArray(result.groups)) groups = result.groups; return true; },
    getResources: () => resources, getGroups: () => groups,
    setResources: value => { resources = value; }, setGroups: value => { groups = value; },
    onChanged: value => { groups = value; }, onCreated: id => calls.push(['focus', id]),
    onSaved: value => calls.push(['saved', value]), toast: (...value) => toasts.push(value),
    setTimeoutFn: () => 1, clearTimeoutFn() {},
    schedule: callback => { const id = ++sequence; frames.set(id, callback); return id; }, cancelFrame: id => frames.delete(id),
  };
  const owner = ({ addWebsite, favorite, category })[kind](options); owner.start();
  const ids = { addWebsite: ['addWebsiteDialog', 'addWebsiteForm', 'submitAddWebsite', 'addWebsiteName'],
    favorite: ['officialFavoriteDialog', 'officialFavoriteForm', 'saveOfficialFavorite', 'officialFavoriteNewGroup'],
    category: ['groupDialog', 'groupForm', 'saveGroup', 'groupName'] }[kind];
  const open = () => {
    owner.open(kind === 'favorite' ? { id: 'official', url: 'https://synthetic.example.edu/', name: 'Synthetic site' } : undefined);
    node(ids[3]).value = 'Synthetic draft';
    if (kind === 'addWebsite') node('addWebsiteUrl').value = 'https://synthetic.example.edu/';
  };
  return { owner, node, calls, toasts, frames, pending, ids, open, options,
    get resources() { return resources; }, get groups() { return groups; },
    changeContext() { context = Object.freeze({}); resources = [{ id: 'new-context-site' }]; groups = [{ id: 'new-context-group' }]; },
    async submit() { node(ids[1]).dispatchEvent(new Event('submit', { cancelable: true })); await tick(); },
  };
}

module.exports = { fixture };
