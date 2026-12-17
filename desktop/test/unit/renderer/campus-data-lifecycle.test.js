'use strict';
const assert=require('node:assert/strict');
const test=require('node:test');
const {create}=require('../../../renderer/features/campus-data/index.mjs');
const deferred=()=>{let resolve;const promise=new Promise(done=>{resolve=done;});return {promise,resolve};};
class Target {
  constructor(){this.listeners=new Map();this.innerHTML='';this.dataset={};this.clientWidth=400;}
  addEventListener(type,fn){if(!this.listeners.has(type))this.listeners.set(type,new Set());this.listeners.get(type).add(fn);}
  removeEventListener(type,fn){this.listeners.get(type)?.delete(fn);}
  emit(type,event={}){for(const fn of [...(this.listeners.get(type)||[])])fn(event);}
  count(){return [...this.listeners.values()].reduce((n,set)=>n+set.size,0);}
  closest(){return this.shell;}
  querySelector(){return null;}
  querySelectorAll(){return [];}
}
const value=()=>({sessionState:'authenticated',checkedAt:Date.now(),catalog:{state:'ready'},modules:{
  schedule:{state:'ready',source:'myportal-calendar',fetchedAt:Date.now(),items:[{
    id:'fixture',title:'Synthetic personal event',startsAt:Date.now(),endsAt:Date.now()+3600000,
  }]},
}});
function harness(){
  const nodes=new Map(),doc=new Target(),win=new Target(),observers=[],published=[],calls=[],hooks={};
  for(const id of ['scheduleBody','loansBody','newsBody','scheduleRefresh','scheduleDetail'])nodes.set(id,new Target());
  for(const id of ['scheduleBody','loansBody','newsBody'])nodes.get(id).shell=new Target();
  Object.assign(nodes.get('scheduleDetail'),{open:true,close(){this.open=false;}});
  win.ResizeObserver=class {constructor(callback){this.callback=callback;this.disconnections=0;observers.push(this);}observe(){}disconnect(){this.disconnections++;}};
  doc.documentElement={lang:'en'};doc.defaultView=win;doc.getElementById=id=>nodes.get(id)||null;
  const load=deferred(),week=deferred();
  const api={
    getCampusData:()=>{calls.push('load');return load.promise;},refreshCampusData:()=>{calls.push('full');return load.promise;},
    refreshCampusSchedule:()=>{calls.push('refresh');return week.promise;},getCampusScheduleWeek:()=>{calls.push('week');return week.promise;},
  };
  const feature=create({document:doc,api,translate:key=>key,escapeHtml:String,openDeepLink:()=>calls.push('open'),onCatalog:item=>{published.push(item);hooks.onCatalog?.();}});
  const targets=[doc,win,...nodes.values(),...['scheduleBody','loansBody','newsBody'].map(id=>nodes.get(id).shell)];
  return {feature,api,load,week,nodes,doc,win,observers,published,calls,hooks,listenerCount:()=>targets.reduce((n,t)=>n+t.count(),0)};
}

test('campus-data start is idempotent and disposal removes only owned listeners',()=>{
  const h=harness();const external=()=>{};h.doc.addEventListener('app-locale-changed',external);
  assert.equal(h.feature.start(),true);const count=h.listenerCount();
  assert.equal(h.feature.start(),false);assert.equal(h.listenerCount(),count);assert.equal(h.observers.length,1);
  assert.equal(h.feature.dispose(),true);assert.equal(h.feature.dispose(),false);assert.equal(h.feature.start(),false);
  assert.equal(h.listenerCount(),1);assert.equal(h.observers[0].disconnections,1);
  assert.equal(h.nodes.get('scheduleDetail').open,false);
});

test('pagehide retires pending loads and queued observer or DOM callbacks',async()=>{
  const h=harness();h.feature.start();const queued=[...h.nodes.get('scheduleRefresh').listeners.get('click')][0];
  const pending=h.feature.load();h.win.emit('pagehide');
  h.load.resolve(value());await pending;
  assert.equal(h.feature.snapshot(),null);assert.deepEqual(h.published,[]);
  const html=h.nodes.get('scheduleBody').innerHTML;
  queued();h.observers[0].callback([{contentRect:{width:900}}]);h.doc.emit('app-locale-changed');
  await h.feature.ensureLoaded();await h.feature.refreshSchedule();await h.feature.load(true);h.feature.render();h.feature.clearDisplay();
  assert.deepEqual(h.calls,['load']);assert.equal(h.nodes.get('scheduleBody').innerHTML,html);assert.equal(h.listenerCount(),0);
});

test('disposal clears cached data and prevents a late week result restoring it',async()=>{
  const h=harness();h.feature.start();h.load.resolve(value());await h.feature.load();
  const pending=h.feature.refreshSchedule();await Promise.resolve();
  h.feature.dispose();h.week.resolve(value());await pending;
  assert.equal(h.feature.snapshot(),null);assert.equal(h.nodes.get('scheduleBody').innerHTML,'');
  assert.equal(h.nodes.get('scheduleDetail').innerHTML,'');
  assert.equal(h.published.length,1);assert.equal(h.listenerCount(),0);
});

test('partial startup failure releases bindings and cannot be restarted',()=>{
  const h=harness();h.doc.addEventListener=()=>{throw new Error('synthetic binding failure');};
  assert.throws(()=>h.feature.start(),/synthetic binding failure/);
  assert.equal(h.listenerCount(),0);assert.equal(h.feature.start(),false);
  assert.equal(h.feature.snapshot(),null);
});

test('cleanup reports failure but continues retiring other resources',()=>{
  const h=harness();h.feature.start();
  h.observers[0].disconnect=()=>{throw new Error('synthetic observer cleanup');};
  assert.throws(()=>h.feature.dispose(),error=>error instanceof AggregateError && error.errors[0].message==='synthetic observer cleanup');
  assert.equal(h.listenerCount(),0);assert.equal(h.feature.snapshot(),null);
  assert.equal(h.nodes.get('scheduleBody').innerHTML,'');
  assert.equal(h.feature.dispose(),false);
});

test('late detail close remains inert after clear or dispose even when body cleanup fails', async()=>{
  for(const action of ['clear','pending-clear','dispose']) {
    const h=harness(),dialog=h.nodes.get('scheduleDetail'),body=h.nodes.get('scheduleBody');
    let focused=0;
    h.nodes.set('scheduleDate',{focus:()=>{focused++;}});
    Object.assign(dialog,{isConnected:true,setAttribute(){},showModal(){this.open=true;}});
    try {
      h.feature.start();h.load.resolve(value());await h.feature.load();
      const card={dataset:{scheduleIndex:'0'},isConnected:false};
      body.shell.emit('click',{target:{closest:selector=>selector==='[data-schedule-index]'?card:null}});
      const lateClose=dialog.onclose;
      assert.equal(typeof lateClose,'function');
      Object.defineProperty(body,'innerHTML',{configurable:true,get:()=>'',
        set:()=>{throw new Error('synthetic body cleanup failure');}});
      assert.throws(()=>action==='dispose'?h.feature.dispose():h.feature.clearDisplay(action==='pending-clear'),AggregateError);
      if(action==='pending-clear') assert.throws(()=>h.feature.clearDisplay(false),AggregateError);
      lateClose();
      assert.equal(focused,0,'retired detail must not move focus despite remaining DOM');
    } finally {
      Object.defineProperty(body,'innerHTML',{configurable:true,writable:true,value:''});
      h.feature.dispose();
    }
  }
});

test('dispose cancels automatic refresh and makes an already queued timer inert',async()=>{
  const savedSet=globalThis.setTimeout,savedClear=globalThis.clearTimeout,timers=new Set();
  let callback;
  globalThis.setTimeout=fn=>{callback=fn;const timer={unref(){}};timers.add(timer);return timer;};
  globalThis.clearTimeout=timer=>timers.delete(timer);
  const h=harness();try {
    h.feature.start();h.load.resolve(value());await h.feature.load();assert.equal(timers.size,1);
    h.feature.dispose();assert.equal(timers.size,0);callback();await Promise.resolve();
    assert.deepEqual(h.calls,['load']);assert.equal(h.feature.snapshot(),null);
  } finally {h.feature.dispose();globalThis.setTimeout=savedSet;globalThis.clearTimeout=savedClear;}
});

test('dialog close failure does not retain personal detail markup or skip other cleanup',()=>{
  const h=harness();h.feature.start();
  const dialog=h.nodes.get('scheduleDetail');
  dialog.innerHTML='Synthetic private event detail';
  dialog.close=()=>{throw new Error('synthetic dialog close failure');};
  assert.throws(()=>h.feature.dispose(),error=>error instanceof AggregateError &&
    error.errors.some(cause=>cause.message==='synthetic dialog close failure'));
  assert.equal(dialog.innerHTML,'');
  assert.equal(h.listenerCount(),0);
  assert.equal(h.observers[0].disconnections,1);
  assert.equal(h.feature.snapshot(),null);
  assert.equal(h.feature.dispose(),false);
});

test('catalog publication can retire the owner without retaining or returning its data afterwards',async()=>{
  const h=harness(),reply=value(),modules=reply.modules;let retired=false,readsAfterRetirement=0;
  Object.defineProperty(reply,'modules',{get(){if(retired)readsAfterRetirement++;return modules;}});
  h.hooks.onCatalog=()=>{h.feature.dispose();retired=true;};
  h.feature.start();h.load.resolve(reply);const result=await h.feature.load();
  assert.equal(result,null);assert.equal(readsAfterRetirement,0);
  assert.equal(h.feature.snapshot(),null);assert.equal(h.listenerCount(),0);
});

test('account display clearing retires every surface and pending result even when dialog close fails',async()=>{
  const h=harness();h.feature.start();h.load.resolve(value());await h.feature.load();
  const pending=h.feature.refreshSchedule();await Promise.resolve();
  const dialog=h.nodes.get('scheduleDetail');
  for(const id of ['scheduleBody','loansBody','newsBody','scheduleDetail']) {
    h.nodes.get(id).innerHTML='Synthetic prior account content';
  }
  dialog.close=()=>{throw new Error('synthetic clear dialog failure');};
  try {
    assert.throws(()=>h.feature.clearDisplay(true),error=>error instanceof AggregateError &&
      error.errors.some(cause=>cause.message==='synthetic clear dialog failure'));
    assert.equal(h.feature.snapshot(),null);
    assert.equal(dialog.innerHTML,'');
    for(const id of ['scheduleBody','loansBody','newsBody']) {
      assert.doesNotMatch(h.nodes.get(id).innerHTML,/Synthetic prior account content/);
    }
    assert.equal(h.published.at(-1),null);
    assert.equal(h.nodes.get('scheduleRefresh').disabled,true);
    h.week.resolve(value());await pending;
    assert.equal(h.feature.snapshot(),null);
    assert.equal(await h.feature.ensureLoaded(),null);
  } finally {dialog.close=()=>{dialog.open=false;};h.feature.dispose();}
});

test('an unconfigured school shows inert empty cards and never retries on workspace re-entry', async()=>{
  const h=harness();
  const labels=[];
  for(const id of ['scheduleBody','loansBody','newsBody']) {
    const label={hidden:false}; labels.push(label);
    h.nodes.get(id).shell.querySelector=()=>label;
  }
  const empty={portalUrl:null,sessionState:'unknown',catalog:{state:'source-unavailable',items:[]},
    modules:Object.fromEntries(['schedule','loans','news'].map(id=>[id,{
      state:'source-unavailable',source:'official-api-not-configured',items:[],
    }]))};
  try {
    h.feature.start(); h.load.resolve(empty); await h.feature.load();
    for(const lang of ['en','zh-CN']) {
      h.doc.documentElement.lang=lang; h.doc.emit('app-locale-changed');
      for(const id of ['scheduleBody','loansBody','newsBody']) {
        assert.match(h.nodes.get(id).innerHTML,/workspace.portalNotConfigured/u);
        assert.doesNotMatch(h.nodes.get(id).innerHTML,/data-campus-data-action|data-week-move|scheduleDate|portalFailed/u);
      }
      assert.equal(h.nodes.get('scheduleRefresh').hidden,true);
      assert.ok(labels.every(label=>label.hidden));
      await h.feature.ensureLoaded(); await h.feature.refreshSchedule();
    }
    h.nodes.get('scheduleBody').shell.emit('click',{target:{closest:selector=>
      selector==='[data-campus-data-action]'?{dataset:{campusDataAction:'login'}}:null}});
    assert.deepEqual(h.calls,['load']);
    // The same module states must redraw when the portal becomes available again.
    h.api.refreshCampusData=async()=>({...empty,portalUrl:'https://portal.example.test/',sessionState:'authenticated'});
    await h.feature.load(true);
    assert.match(h.nodes.get('scheduleBody').innerHTML,/data-week-move/u);
    assert.equal(h.nodes.get('scheduleRefresh').hidden,false);
    assert.ok(labels.every(label=>!label.hidden));
    h.api.refreshCampusData=async()=>empty;
    await h.feature.load(true);
    assert.doesNotMatch(h.nodes.get('scheduleBody').innerHTML,/data-week-move/u);
    assert.ok(labels.every(label=>label.hidden));
  } finally {h.feature.dispose();}
});


for (const method of ['load', 'refreshSchedule']) {
  for (const state of ['not-authenticated', 'session-expired', 'forbidden']) {
    test(method + ' retires the catalog on confirmed ' + state + ' and publishes later recovery', async () => {
      const h=harness(),ready=value();
      try {
        h.load.resolve(ready); await h.feature.load();
        const denied={...ready,catalog:{state},
          modules:{schedule:{state:'empty',items:[]}}};
        h.api.refreshCampusData=async()=>denied; h.week.resolve(denied);
        await h.feature[method](true);
        assert.deepEqual(h.published,[ready.catalog,null]);
        const recovered={...value(),catalog:{state:'ready',applications:[{id:'synthetic-recovered'}]}};
        h.api.refreshCampusData=async()=>recovered;
        h.api.getCampusScheduleWeek=async()=>recovered;
        await h.feature.load(true);
        assert.deepEqual(h.published,[ready.catalog,null,recovered.catalog]);
      } finally {h.feature.dispose();}
    });
  }
}

test('transient or absent full-load catalogs do not retire the last-good catalog', async () => {
  const h=harness(),ready=value();
  try {
    h.load.resolve(ready); await h.feature.load();
    for (const catalog of [undefined,{state:'failed'},{state:'source-unavailable'}]) {
      h.api.refreshCampusData=async()=>({...value(),catalog});
      await h.feature.load(true);
    }
    h.api.refreshCampusData=async()=>{throw Error('synthetic offline');};
    await h.feature.load(true);
    assert.deepEqual(h.published,[ready.catalog]);
  } finally {h.feature.dispose();}
});

test('retirement publication fences a full result and a pending week from restoring the catalog', async () => {
  const h=harness(),late=deferred();
  try {
    h.load.resolve(value()); await h.feature.load();
    const week=h.feature.refreshSchedule(); await Promise.resolve();
    h.api.getCampusData=()=>late.promise;
    const full=h.feature.load(false);
    h.week.resolve({sessionState:'unauthenticated',catalog:{state:'not-authenticated'},
      modules:{schedule:{state:'not-authenticated',items:[]}}});
    await week;
    late.resolve(value()); await full;
    assert.equal(h.published.at(-1),null);
    assert.equal(h.published.length,2);
  } finally {h.feature.dispose();}
});

test('week catalog publication cannot restore data after synchronous owner retirement', async () => {
  const h=harness();
  try {
    h.load.resolve(value()); await h.feature.load();
    h.hooks.onCatalog=()=>{h.hooks.onCatalog=null;h.feature.clearDisplay(true);};
    const pending=h.feature.refreshSchedule();
    h.week.resolve({...value(),sessionState:'unauthenticated'}); await pending;
    assert.equal(h.feature.snapshot(),null);
    assert.equal(h.published.at(-1),null);
  } finally {h.feature.dispose();}
});

test('a schedule-only permission refusal does not revoke an authenticated ready catalog', async () => {
  const h=harness(),ready=value();
  try {
    h.load.resolve(ready); await h.feature.load();
    const limited={...value(),modules:{schedule:{state:'forbidden',items:[]}}};
    h.api.refreshCampusData=async()=>limited; await h.feature.load(true);
    h.week.resolve(limited); await h.feature.refreshSchedule();
    assert.ok(h.published.every(catalog=>catalog?.state==='ready'));
    assert.equal(h.published.at(-1),limited.catalog);
  } finally {h.feature.dispose();}
});

test('explicit catalog expiry retires the catalog even while the probe and schedule remain authenticated', async () => {
  const h=harness();
  try {
    h.load.resolve(value()); await h.feature.load();
    h.api.refreshCampusData=async()=>({...value(),catalog:{state:'session-expired'}});
    await h.feature.load(true);
    assert.equal(h.published.at(-1),null);
  } finally {h.feature.dispose();}
});

test('weekly cached ready catalogs cannot replace a newer full-load catalog', async () => {
  const h=harness(),old=value(),newCatalog={state:'ready',applications:[{id:'synthetic-new'}]};
  try {
    h.load.resolve(old); await h.feature.load();
    h.api.refreshCampusData=async()=>({...value(),catalog:newCatalog});
    await h.feature.load(true);
    h.week.resolve(old); await h.feature.refreshSchedule();
    assert.deepEqual(h.published,[old.catalog,newCatalog]);
  } finally {h.feature.dispose();}
});

for (const method of ['load','refreshSchedule']) {
  test(method + ' retires on isolated schedule session-expired without treating forbidden as expiry', async () => {
    const h=harness(),ready=value();
    try {
      h.load.resolve(ready); await h.feature.load();
      const expired={...ready,modules:{schedule:{state:'session-expired',items:[]}}};
      h.api.refreshCampusData=async()=>expired; h.week.resolve(expired);
      await h.feature[method](true);
      assert.deepEqual(h.published,[ready.catalog,null]);
    } finally {h.feature.dispose();}
  });
}

test('an unauthenticated snapshot retires even a carried ready catalog', async () => {
  const h=harness(),ready=value();
  try {
    h.load.resolve(ready); await h.feature.load();
    h.api.refreshCampusData=async()=>({...ready,sessionState:'unauthenticated'});
    await h.feature.load(true);
    assert.deepEqual(h.published,[ready.catalog,null]);
  } finally {h.feature.dispose();}
});

for (const [reason, replacement] of [
  ['a full empty catalog', { catalog: { state: 'empty' } }],
  ['a school without a portal', { portalUrl: null, catalog: { state: 'source-unavailable' } }],
]) {
  test(reason + ' retires prior school entries', async () => {
    const h = harness(), ready = value();
    try {
      h.load.resolve(ready);
      await h.feature.load();
      h.api.refreshCampusData = async () => ({ ...value(), ...replacement });
      await h.feature.load(true);
      assert.deepEqual(h.published, [ready.catalog, null]);
    } finally { h.feature.dispose(); }
  });
}

test('a cached empty catalog on the weekly response cannot clear newer entries', async () => {
  const h = harness(), ready = value();
  try {
    h.load.resolve(ready);
    await h.feature.load();
    h.week.resolve({ ...value(), catalog: { state: 'empty' } });
    await h.feature.refreshSchedule(true);
    assert.deepEqual(h.published, [ready.catalog]);
  } finally { h.feature.dispose(); }
});

test('a schedule breakpoint paints once outside ResizeObserver and never after disposal', () => {
  const h = harness(), body = h.nodes.get('scheduleBody'), frames = new Map();
  let next = 0;
  h.win.requestAnimationFrame = fn => { frames.set(++next, fn); return next; };
  h.win.cancelAnimationFrame = id => frames.delete(id);
  h.feature.start();
  const resize = width => {
    body.clientWidth = width;
    h.observers[0].callback([{ contentRect: { width } }]);
  };
  resize(800); resize(900);
  assert.equal(body.shell.dataset.weekSize, 'mini');
  assert.equal(frames.size, 1);
  frames.get(next)(); frames.clear();
  assert.equal(body.shell.dataset.weekSize, 'full');
  assert.equal(body.shell.dataset.state, 'loading');
  assert.match(body.innerHTML, /workspace.scheduleLoadingWeek/);
  resize(400);
  const queued = frames.get(next);
  h.feature.dispose();
  assert.equal(frames.size, 0);
  queued();
  assert.equal(body.innerHTML, '');
});

test('a queued schedule resize uses the current loading state after clearing a ready week', async () => {
  const h = harness(), body = h.nodes.get('scheduleBody');
  let frame;
  h.win.requestAnimationFrame = fn => { frame = fn; return 1; };
  try {
    h.feature.start();
    h.load.resolve(value()); await h.feature.load();
    assert.equal(body.shell.dataset.state, 'ready');
    body.clientWidth = 800;
    h.observers[0].callback([{ contentRect: { width: body.clientWidth } }]);
    h.feature.clearDisplay(true);
    frame();
    assert.equal(body.shell.dataset.state, 'loading');
    assert.match(body.innerHTML, /workspace.scheduleLoadingWeek/);
  } finally { h.feature.dispose(); }
});
