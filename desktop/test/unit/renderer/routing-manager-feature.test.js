'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { create } = require('../../../renderer/features/routing-manager/index.mjs');
const rule = { host:'synthetic.example.edu',includeSubdomains:true,route:'campus',updatedAt:10 };
const replacementRule = { host:'replacement.example.edu',includeSubdomains:false,route:'direct',updatedAt:20 };
const deferred = () => { let resolve,reject; const promise=new Promise((yes,no)=>{resolve=yes;reject=no;}); return {promise,resolve,reject}; };
const tick=()=>new Promise(resolve=>setImmediate(resolve));
class Element {
  constructor() { this.listeners=new Map();this.attributes=new Map();this.innerHTML='';this.textContent='';this.value='';this.open=false;this.disabled=false;this.hidden=false;this.dataset={};this.classes=new Set();this.width=500;this.hiddenParent=false;
    this.classList={add:name=>this.classes.add(name),remove:name=>this.classes.delete(name)};this.style={setProperty(){},removeProperty(){}}; }
  addEventListener(type,fn) { if(!this.listeners.has(type))this.listeners.set(type,new Set());this.listeners.get(type).add(fn); }
  removeEventListener(type,fn) { this.listeners.get(type)?.delete(fn); }
  emit(type,event={}) { return Promise.all([...this.listeners.get(type)||[]].map(fn=>fn(event))); }
  setAttribute(key,value) {this.attributes.set(key,String(value));}
  getAttribute(key) {return this.attributes.get(key)??null;}
  removeAttribute(key) {this.attributes.delete(key);}
  showModal() {this.open=true;}
  close() {this.open=false;void this.emit('close');}
  closest(selector) {return selector==='[hidden]'&&this.hiddenParent?{}:null;}
  getBoundingClientRect() {return {width:this.width};}
  querySelectorAll() {return [];}
}
function fixture(overrides={}) {
  const document=new Element(),nodes=new Map(),timers=new Map(),frames=new Map(),calls=[],focus=[],observers=[];
  let timerId=0,frameId=0,openListener=null,unsubscribed=0;
  const node=id=>{if(!nodes.has(id)){const element=new Element();element.focus=()=>focus.push(id);element.scrollIntoView=options=>calls.push(['scroll',options]);nodes.set(id,element);}return nodes.get(id);};
  document.getElementById=node;document.documentElement={lang:'en'};
  const controls=['routingOriginalHost','routingOriginalScope','routingRuleHost','routingRuleScope','routingRuleRoute','deleteRoutingRule','cancelRoutingRule','saveRoutingRule'].map(node);
  node('routingRuleForm').querySelectorAll=()=>controls;
  const translate=key=>key;
  const api={listRoutingRules:async()=>{calls.push(['list']);return {ok:true,rules:[rule]};},
    previewRoutingTarget:async target=>({ok:true,target:{host:target},resolution:{route:'campus',source:'default'}}),
    saveRoutingRule:async payload=>{calls.push(['save',payload]);return {ok:true,rules:[replacementRule]};},
    deleteRoutingRule:async identity=>{calls.push(['delete',identity]);return {ok:true,rules:[]};},
    onOpenRoutingRules:callback=>{openListener=callback;return ()=>{unsubscribed++;};},...overrides};
  const options={api,document,translate,i18n:{createT:()=>translate,resolveLocale:value=>value},openTower:()=>calls.push(['tower']),
    setTimeoutFn:(fn,ms)=>{const id=++timerId;timers.set(id,{fn,ms});return id;},clearTimeoutFn:id=>timers.delete(id),
    requestAnimationFrameFn:fn=>{const id=++frameId;frames.set(id,fn);return id;},cancelAnimationFrameFn:id=>frames.delete(id),
    createResizeObserver:callback=>{const observer={callback,observe:target=>{observer.target=target;},disconnect:()=>{observer.disconnected=true;}};observers.push(observer);return observer;},
    prefersReducedMotion:()=>true};
  const owner=create(options);owner.start();
  return {owner,options,api,document,node,timers,frames,calls,focus,observers,controls,
    externalOpen:()=>openListener?.(),unsubscribed:()=>unsubscribed,
    edit:(index=0)=>node('routingRuleStacks').emit('click',{target:{closest:selector=>selector==='[data-routing-index]'?{dataset:{routingIndex:String(index)}}:null}}),
    tab:(route='direct')=>node('routingRuleStacks').emit('click',{target:{closest:selector=>selector==='[data-routing-stack-activate]'?{dataset:{routingStackActivate:route}}:null}}),
    submit:()=>node('routingRuleForm').emit('submit',{preventDefault(){}}),
    remove:()=>node('deleteRoutingRule').emit('click')};
}

test('routing CRUD preserves edited stable identity and the explicit second delete click', async()=>{
  const f=fixture();await tick();await f.edit();
  f.node('routingRuleHost').value='https://replacement.example.edu/path';f.node('routingRuleScope').value='exact';f.node('routingRuleRoute').value='direct';
  await f.submit();assert.deepEqual(f.calls.find(([kind])=>kind==='save')[1],{target:'https://replacement.example.edu/path',includeSubdomains:false,route:'direct',previous:{host:rule.host,includeSubdomains:true}});
  await f.edit();await f.remove();assert.equal(f.calls.some(([kind])=>kind==='delete'),false);
  assert.equal([...f.timers.values()].find(timer=>timer.ms===4000).ms,4000);
  await f.remove();assert.deepEqual(f.calls.find(([kind])=>kind==='delete')[1],{host:replacementRule.host,includeSubdomains:false});
  assert.equal(f.node('routingRuleSaved').textContent,'routing.deleted');
});

test('routing owner retires exact listeners, subscription, observer, timers and rendered values', async()=>{
  const f=fixture(),external=()=>{};await tick();f.document.addEventListener('app-locale-changed',external);
  assert.equal(f.owner.start(),false);await f.edit();await f.remove();await f.tab();
  const late=[...f.timers.values()].map(timer=>timer.fn);
  assert.equal(f.owner.dispose(),true);assert.equal(f.owner.dispose(),false);assert.equal(f.owner.start(),false);
  assert.equal(f.unsubscribed(),1);assert.equal(f.observers[0].disconnected,true);assert.equal(f.timers.size,0);assert.equal(f.frames.size,0);
  assert.equal(f.node('routingRulesDialog').open,false);assert.equal(f.node('routingRuleHost').value,'');assert.equal(f.node('routingRuleStacks').innerHTML,'');
  assert.equal(f.node('routingRuleForm').listeners.get('submit').size,0);assert.deepEqual([...f.document.listeners.get('app-locale-changed')],[external]);
  f.node('routingRuleStacks').innerHTML='replacement';for(const callback of late)callback();f.externalOpen();await f.owner.load();f.owner.renderStacks();f.owner.open();
  assert.equal(f.node('routingRuleStacks').innerHTML,'replacement');assert.equal(f.node('routingRulesDialog').open,false);
});

test('a late routing list reply cannot replace a newer read or mutation', async()=>{
  const first=deferred(),second=deferred();let reads=0;
  const f=fixture({listRoutingRules:()=>++reads===1?first.promise:second.promise});
  const loading=f.owner.load();second.resolve({ok:true,rules:[replacementRule]});await loading;
  const html=f.node('routingRuleStacks').innerHTML;first.resolve({ok:true,rules:[rule]});await tick();
  assert.equal(f.node('routingRuleStacks').innerHTML,html);
  const old=deferred(),g=fixture({listRoutingRules:()=>old.promise});g.owner.open();g.node('routingRuleHost').value=rule.host;
  await g.submit();const saved=g.node('routingRuleStacks').innerHTML;old.resolve({ok:true,rules:[rule]});await tick();
  assert.equal(g.node('routingRuleStacks').innerHTML,saved);
});

test('typing and closing invalidate previews before the next debounce starts', async()=>{
  const pending=deferred(),f=fixture({previewRoutingTarget:()=>pending.promise});await tick();f.owner.open();
  f.node('routingRuleHost').value='old.example.edu';const old=f.node('routingRuleHost').emit('blur');
  f.node('routingRuleHost').value='new.example.edu';await f.node('routingRuleHost').emit('input');
  pending.resolve({ok:true,target:{host:'old.example.edu'},resolution:{route:'direct'}});await old;
  assert.equal(f.node('routingRulePreview').textContent,'');assert.equal(f.node('routingRulePreview').hidden,true);
  const late=[...f.timers.values()][0].fn;f.node('routingRulesDialog').close();f.owner.open();
  f.node('routingRulePreview').textContent='new draft';late();await tick();
  assert.equal(f.node('routingRulePreview').textContent,'new draft');
});

test('late routing mutation cannot reload, publish or unlock a replacement owner', async()=>{
  for(const reject of [false,true]){
    const pending=deferred(),f=fixture({saveRoutingRule:()=>pending.promise});await tick();f.owner.open();f.node('routingRuleHost').value=rule.host;
    const old=f.submit();assert.equal(f.node('manageRoutingRules').disabled,true);f.owner.dispose();
    assert.equal(f.node('manageRoutingRules').disabled,false);assert.equal(f.node('routingRuleForm').getAttribute('aria-busy'),null);
    const replacement=create({...f.options,api:{...f.api,listRoutingRules:async()=>({ok:true,rules:[replacementRule]})}});replacement.start();await tick();replacement.open();
    const html=f.node('routingRuleStacks').innerHTML;f.node('routingRuleError').textContent='replacement';f.node('manageRoutingRules').disabled=true;
    if(reject)pending.reject(new Error('retired'));else pending.resolve({ok:true});await old;
    assert.equal(f.calls.filter(([kind])=>kind==='list').length,1);assert.equal(f.node('routingRuleStacks').innerHTML,html);
    assert.equal(f.node('routingRuleError').textContent,'replacement');assert.equal(f.node('manageRoutingRules').disabled,true);replacement.dispose();
  }
});

test('committed routing save still reconciles the inline model after its draft closes', async()=>{
  const pending=deferred(),f=fixture({saveRoutingRule:()=>pending.promise});await tick();f.owner.open();f.node('routingRuleHost').value=rule.host;
  const saving=f.submit();f.node('routingRulesDialog').close();pending.resolve({ok:true,rules:[replacementRule]});await saving;
  assert.match(f.node('routingRuleStacks').innerHTML,/replacement\.example\.edu/u);assert.equal(f.node('routingRuleSaved').textContent,'');
  assert.equal(f.node('routingRuleHost').value,'');assert.equal(f.node('manageRoutingRules').disabled,false);
});

test('cancelled delete and reorder timers cannot alter a newer confirmation or replacement view', async()=>{
  const f=fixture();await tick();await f.edit();await f.remove();const old=[...f.timers.values()].find(timer=>timer.ms===4000).fn;
  await f.node('cancelRoutingRule').emit('click');await f.edit();await f.remove();old();
  assert.equal(f.node('deleteRoutingRule').textContent,'routing.confirmDelete');
  await f.node('routingRulesDialog').emit('close');await f.remove();assert.equal(f.calls.filter(([kind])=>kind==='delete').length,1);
  await f.tab();const reorder=[...f.timers.values()].find(timer=>timer.ms===280).fn;f.owner.dispose();f.node('routingRuleStacks').classList.add('reordering');reorder();
  assert.equal(f.node('routingRuleStacks').classes.has('reordering'),true);
});

test('external routing requests own their scroll frame and never scroll a retired or hidden page', async()=>{
  const f=fixture();await tick();f.externalOpen();await tick();
  assert.equal(f.calls.some(([kind])=>kind==='tower'),true);const frame=[...f.frames.values()][0];assert.equal(typeof frame,'function');
  f.node('towerRoutingSection').hiddenParent=true;frame();assert.equal(f.calls.some(([kind])=>kind==='scroll'),false);
  f.externalOpen();await tick();const late=[...f.frames.values()].at(-1);f.owner.dispose();f.node('towerRoutingSection').hiddenParent=false;late();
  assert.equal(f.calls.some(([kind])=>kind==='scroll'),false);
});

test('resize delivery owns its frame, skips hidden geometry and preserves stable markup', async()=>{
  const f=fixture();await tick();const observer=f.observers[0];assert.ok(observer);const container=f.node('routingRuleStacks');
  observer.callback([{target:container,contentRect:{width:439}}]);assert.equal(f.frames.size,1);const callback=[...f.frames.values()][0];
  container.hiddenParent=true;container.getBoundingClientRect=()=>{throw new Error('hidden geometry');};callback();
  container.hiddenParent=false;container.getBoundingClientRect=()=>({width:439});f.owner.renderStacks();const html=container.innerHTML;assert.equal(f.owner.renderStacks(),false);assert.equal(container.innerHTML,html);
  observer.callback([{target:container,contentRect:{width:500}}]);const late=[...f.frames.values()].at(-1);f.owner.dispose();container.innerHTML='replacement';late();
  assert.equal(container.innerHTML,'replacement');
});

test('routing cleanup continues after a failing unsubscribe and purges owned draft data', async()=>{
  const f=fixture({onOpenRoutingRules:()=>()=>{throw new Error('synthetic unsubscribe failure');}});await tick();await f.edit();
  assert.throws(()=>f.owner.dispose(),/cleanup failed/u);assert.equal(f.node('routingRuleHost').value,'');
  assert.equal(f.observers[0].disconnected,true);assert.equal(f.node('routingRuleStacks').innerHTML,'');assert.equal(f.node('routingRuleForm').listeners.get('submit').size,0);
});


test('saving a routing draft cancels its earlier preview before starting the next draft', async()=>{
  const pending=deferred(),f=fixture({previewRoutingTarget:()=>pending.promise});await tick();f.owner.open();
  f.node('routingRuleHost').value=rule.host;const preview=f.node('routingRuleHost').emit('blur');await f.submit();
  pending.resolve({ok:true,target:{host:rule.host},resolution:{route:'direct'}});await preview;
  assert.equal(f.node('routingRuleHost').value,'');assert.equal(f.node('routingRulePreview').textContent,'');assert.equal(f.node('routingRulePreview').hidden,true);
});
