'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { create } = require('../../../renderer/features/usability/index.mjs');

class Target {
  constructor() { this.listeners = new Map(); this.attributes = new Map(); this.dataset = {}; this.hidden = false; this.textContent = ''; }
  addEventListener(type, fn) { if (!this.listeners.has(type)) this.listeners.set(type, new Set()); this.listeners.get(type).add(fn); }
  removeEventListener(type, fn) { this.listeners.get(type)?.delete(fn); }
  count(type) { return this.listeners.get(type)?.size || 0; }
  emit(type, values = {}) {
    const event = { defaultPrevented:false, target:this, preventDefault() { this.defaultPrevented = true; }, ...values };
    for (const fn of this.listeners.get(type) || []) fn(event);
    return event;
  }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
}

function fixture({ platform = 'MacIntel', openWorkspace = async () => ({ok:true}) } = {}) {
  const document = new Target(), timers = new Map(), cleared = [], pages = [], focused = [];
  const nodes = Object.fromEntries(['globalToast', 'navConnectionState', 'dash', 'resourceSearch',
    'findCampusService', 'openCampusWorkspace'].map(id => [id, new Target()]));
  const nav = Object.fromEntries(['connect','browser','tower','settings'].map(id=>[id,new Target()]));
  let nextTimer = 0, active = 'connect', modal = false, locale = 'zh', clearedSearch = 0, managed = 0;
  nodes.globalToast.hidden = true;
  nodes.resourceSearch.focus = () => focused.push('search');
  for (const [page,node] of Object.entries(nav)) node.focus = options => focused.push({page,options});
  document.getElementById = id => nodes[id];
  document.querySelector = selector => {
    if (selector.startsWith('dialog[open]')) return modal ? {} : null;
    if (selector === '.nav[data-page="connect"]') return nav.connect;
    if (selector === '.page[data-page="browser"].active') return active === 'browser' ? {} : null;
    const page = selector.match(/^\.nav\.active\[data-page="([a-z]+)"\]$/u)?.[1];
    return page === active ? nav[page] : null;
  };
  const timing = { setTimeout(fn, delay) { const id = ++nextTimer; timers.set(id,{fn,delay}); return id; },
    clearTimeout(id) { cleared.push(id); timers.delete(id); } };
  const options = { document, platform, timers:timing,
    translate:key=>`${locale}:${key}`,
    openPage(page) { pages.push(page); active = page; return nav[page]; },
    isSearching: () => true, clearSearch() { clearedSearch++; },
    isOrganizing: () => false, cancelOrganize() {},
    openResourceManager() { managed++; }, openCampusWorkspace:openWorkspace };
  return { options, document, nodes, nav, timers, cleared, pages, focused,
    state:()=>({clearedSearch,managed}), setModal:value=>{modal=value;}, setLocale:value=>{locale=value;},
    key:(key,extra={})=>document.emit('keydown',{key,...extra}),
    action:action=>document.emit('click',{target:{closest:()=>({dataset:{resourceEmptyAction:action}})}}) };
}
const flush = () => new Promise(resolve => setImmediate(resolve));

test('usability owns one listener set with terminal start/dispose and preserves unrelated listeners', () => {
  const f=fixture(), external=()=>{}, owner=create(f.options);
  f.document.addEventListener('keydown',external);
  assert.equal(owner.start(),true);
  assert.equal(owner.start(),false);
  assert.equal(f.document.count('keydown'),2);
  assert.equal(f.nodes.findCampusService.count('click'),1);
  owner.toast('visible');
  assert.equal(owner.dispose(),true);
  assert.equal(owner.dispose(),false);
  assert.equal(owner.start(),false);
  assert.equal(f.document.count('keydown'),1);
  assert.equal(f.document.count('click'),0);
  assert.equal(f.nodes.findCampusService.count('click'),0);
  assert.equal(f.nodes.openCampusWorkspace.count('click'),0);
  assert.equal(f.timers.size,0);
  assert.equal(f.nodes.globalToast.hidden,true);
});

test('page/search shortcuts and empty-state actions keep their existing keyboard behavior', () => {
  const f=fixture(), owner=create(f.options); owner.start();
  assert.equal(f.key('2',{metaKey:true}).defaultPrevented,true);
  assert.deepEqual(f.focused,[{page:'browser',options:{preventScroll:true}}]);
  f.key('2',{ctrlKey:true});
  assert.deepEqual(f.pages,['browser']);
  f.key('K',{ctrlKey:true});
  assert.equal(f.focused.at(-1),'search');
  f.key('Escape'); f.action('clear'); f.action('manage');
  assert.deepEqual(f.state(),{clearedSearch:2,managed:1});
  for (const [key,page] of [['1','connect'],['3','tower'],['4','settings']]) {
    f.key(key,{ctrlKey:true}); assert.equal(f.pages.at(-1),page);
  }
  f.nodes.findCampusService.emit('click');
  assert.equal(f.pages.at(-1),'browser');
  assert.equal(f.focused.at(-1),'search');
});

test('shortcuts do not steal modal, IME, already-handled or hidden-dashboard input', () => {
  const f=fixture(), owner=create(f.options); owner.start();
  f.setModal(true); assert.equal(f.key('2',{ctrlKey:true}).defaultPrevented,false);
  f.setModal(false);
  for (const extra of [{ctrlKey:true,isComposing:true},{ctrlKey:true,defaultPrevented:true},{ctrlKey:true,altKey:true}]) f.key('2',extra);
  f.nodes.dash.hidden=true;
  f.key('2',{ctrlKey:true}); f.key('k',{ctrlKey:true}); f.key('Escape');
  assert.deepEqual(f.pages,[]); assert.deepEqual(f.focused,[]);
  assert.equal(f.state().clearedSearch,0);
});

test('connection status keeps bilingual labels and platform-specific keyboard hints', () => {
  for (const platform of ['MacIntel','Win32']) {
    const f=fixture({platform}), owner=create(f.options); owner.start();
    for (const [state,mode,key] of [[{connected:true},'connected','connect.connected'],[{connecting:true},'busy','connect.connecting'],[{lastError:'synthetic'},'error','feedback.connectionNeedsAttention'],[{},'disconnected','connect.disconnected']]) {
      for (const locale of ['zh','en']) {
        f.setLocale(locale); owner.updateConnection(state);
        assert.equal(f.nodes.navConnectionState.className,`nav-connection-state ${mode}`);
        assert.equal(f.nav.connect.attributes.get('aria-label'),`${locale}:nav.connect · ${locale}:${key} (${platform==='MacIntel'?'⌘1':'Ctrl+1'})`);
        assert.equal(f.nav.connect.title,f.nav.connect.attributes.get('aria-label'));
      }
    }
  }
});

test('toast retirement fences an already queued older timeout and keeps the current duration/tone', () => {
  const f=fixture(), owner=create(f.options); owner.start();
  owner.toast('old','error'); const old=[...f.timers.values()][0];
  owner.toast('new','unknown'); const current=[...f.timers.values()][0];
  assert.equal(current.delay,1800); assert.equal(f.nodes.globalToast.dataset.tone,'info');
  old.fn(); assert.equal(f.nodes.globalToast.hidden,false);
  assert.equal(f.nodes.globalToast.textContent,'new');
  current.fn(); assert.equal(f.nodes.globalToast.hidden,true);
});

test('disposed owners cannot change a replacement toast, connection label or invoke retained handlers', () => {
  const f=fixture(), old=create(f.options); old.start();
  old.toast('old'); const callback=[...f.timers.values()][0].fn;
  const queuedKey=[...f.document.listeners.get('keydown')][0];
  const queuedClick=[...f.nodes.openCampusWorkspace.listeners.get('click')][0];
  old.dispose();
  const replacement=create(f.options); replacement.start(); replacement.toast('new'); replacement.updateConnection({connected:true});
  const label=f.nav.connect.title;
  callback(); old.toast('stale'); old.updateConnection({lastError:'stale'});
  queuedKey({key:'2',ctrlKey:true,preventDefault(){throw new Error('retired keyboard listener ran');}}); queuedClick();
  assert.equal(f.nodes.globalToast.textContent,'new'); assert.equal(f.nodes.globalToast.hidden,false);
  assert.equal(f.nav.connect.title,label); assert.deepEqual(f.pages,[]);
});

test('late workspace rejection or failure cannot publish into a replacement owner', async () => {
  for (const reject of [false,true]) {
    let finish;
    const f=fixture({openWorkspace:()=>new Promise((resolve,fail)=>{finish=reject?fail:resolve;})});
    const old=create(f.options); old.start(); f.nodes.openCampusWorkspace.emit('click');
    old.dispose(); const replacement=create(f.options); replacement.start(); replacement.toast('replacement');
    finish(reject?new Error('synthetic'):{ok:false,error:'late failure'}); await flush();
    assert.equal(f.nodes.globalToast.textContent,'replacement'); assert.equal(f.nodes.globalToast.hidden,false);
  }
});

test('current workspace failures still report localized feedback, including a synchronous effect failure', async () => {
  for (const effect of [async()=>({ok:false}),async()=>{throw new Error('synthetic');},()=>{throw new Error('synthetic');}]) {
    const f=fixture({openWorkspace:effect}), owner=create(f.options); owner.start();
    f.setLocale('en'); f.nodes.openCampusWorkspace.emit('click'); await flush();
    assert.equal(f.nodes.globalToast.textContent,'en:quick.browserOpenFailed');
    assert.equal(f.nodes.globalToast.dataset.tone,'error');
  }
});

test('the registered usability owner retires on pagehide and partial startup cannot retain a click handler', () => {
  const { createRendererFeatures } = require('../../../renderer/features/feature-host/index.mjs');
  const f=fixture(), target=new Target(), host=createRendererFeatures({target});
  host.mount('usability',f.options);
  target.emit('pagehide');
  f.nodes.findCampusService.emit('click'); f.key('2',{ctrlKey:true});
  assert.deepEqual(f.pages,[]); assert.equal(target.count('pagehide'),0);
  const partial=fixture(), failedHost=createRendererFeatures();
  partial.nodes.openCampusWorkspace.addEventListener=()=>{throw new Error('synthetic attach failure');};
  assert.throws(()=>failedHost.mount('usability',partial.options),/synthetic attach failure/u);
  assert.equal(partial.nodes.findCampusService.count('click'),0);
  assert.equal(partial.document.count('keydown'),0);
});

test('Escape clears the current search before leaving card organization and respects modal retirement', () => {
  const f=fixture(),effects=[];let searching=true,organizing=true;
  Object.assign(f.options,{isSearching:()=>searching,isOrganizing:()=>organizing,
    clearSearch:()=>{effects.push('search');searching=false;},
    cancelOrganize:()=>{effects.push('organize');organizing=false;}});
  const owner=create(f.options);owner.start();f.key('2',{metaKey:true});
  f.key('Escape');assert.deepEqual(effects,['search']);assert.equal(organizing,true);
  f.setModal(true);f.key('Escape');assert.deepEqual(effects,['search']);
  f.setModal(false);f.key('Escape');assert.deepEqual(effects,['search','organize']);
  f.key('Escape');assert.deepEqual(effects,['search','organize']);
  searching=true;organizing=true;owner.dispose();f.key('Escape');
  assert.deepEqual(effects,['search','organize']);
});
