'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { create } = require('../../../renderer/features/certificate-manager/index.mjs');
const pin = { origin:'https://synthetic.example.edu',fingerprint:'A'.repeat(64),updatedAt:10 };
const nextPin = { origin:'https://replacement.example.edu',fingerprint:'b'.repeat(64),updatedAt:20 };
const deferred = () => { let resolve,reject; const promise=new Promise((yes,no)=>{resolve=yes;reject=no;}); return {promise,resolve,reject}; };
const tick=()=>new Promise(resolve=>setImmediate(resolve));
class Element {
  constructor() { this.listeners=new Map();this.attributes=new Map();this.innerHTML='';this.textContent='';this.open=false; }
  addEventListener(type,fn) { if(!this.listeners.has(type))this.listeners.set(type,new Set());this.listeners.get(type).add(fn); }
  removeEventListener(type,fn) { this.listeners.get(type)?.delete(fn); }
  emit(type,event={}) { return Promise.all([...this.listeners.get(type)||[]].map(fn=>fn(event))); }
  setAttribute(key,value) {this.attributes.set(key,String(value));}
  showModal() {this.open=true;}
  close() {this.open=false;void this.emit('close');}
}
function fixture(overrides={}) {
  const document=new Element(),nodes=new Map(),timers=new Map(),calls=[],focus=[];
  let timerId=0;
  const node=id=>{if(!nodes.has(id)){const element=new Element();element.focus=()=>focus.push(id);nodes.set(id,element);}return nodes.get(id);};
  document.getElementById=node; document.documentElement={lang:'zh-CN'};
  const translate=key=>key;
  const api={listCertificatePins:async()=>{calls.push(['list']);return {ok:true,pins:[pin]};},
    deleteCertificatePin:async identity=>{calls.push(['delete',identity]);return {ok:true,pins:[]};},...overrides};
  const options={api,document,translate,
    setTimeoutFn:(fn,ms)=>{const id=++timerId;timers.set(id,{fn,ms});return id;},clearTimeoutFn:id=>timers.delete(id)};
  const owner=create(options);owner.start();
  return {owner,options,api,document,node,timers,calls,focus,
    action:(action,index=0)=>node('certificatePinList').emit('click',{target:{closest:()=>({dataset:{certificateAction:action,certificateIndex:String(index)}})}})};
}

test('certificate revocation retains two explicit clicks and the exact origin/fingerprint identity', async()=>{
  const f=fixture();await f.owner.open();
  assert.equal(f.node('certificatePinsDialog').open,true);assert.equal(f.focus.at(-1),'closeCertificatePinsDialog');
  assert.match(f.node('certificatePinList').innerHTML,/synthetic\.example\.edu/u);
  await f.action('delete');assert.deepEqual(f.calls,[['list']]);
  assert.match(f.node('certificatePinList').innerHTML,/confirmRevoke/u);
  assert.equal([...f.timers.values()][0].ms,4000);
  await f.action('delete');
  assert.deepEqual(f.calls[1],['delete',{origin:pin.origin,fingerprint:pin.fingerprint.toLowerCase()}]);
  assert.equal(f.node('certificatePinSaved').textContent,'certificates.revoked');
  assert.equal(f.node('certificatePinList').innerHTML,'');
});

test('certificate owner retires exact listeners, confirmation timer and rendered metadata', async()=>{
  const f=fixture(),external=()=>{};f.document.addEventListener('app-locale-changed',external);
  assert.equal(f.owner.start(),false);await f.owner.open();await f.action('delete');
  const late=[...f.timers.values()][0].fn;
  assert.equal(f.owner.dispose(),true);assert.equal(f.owner.dispose(),false);assert.equal(f.owner.start(),false);
  assert.equal(f.node('certificatePinsDialog').open,false);assert.equal(f.timers.size,0);
  assert.equal(f.node('certificatePinList').innerHTML,'');
  assert.equal(f.node('certificatePinList').listeners.get('click').size,0);
  assert.deepEqual([...f.document.listeners.get('app-locale-changed')],[external]);
  f.node('certificatePinList').innerHTML='replacement';late();await f.owner.open();f.owner.renderList();
  assert.equal(f.node('certificatePinList').innerHTML,'replacement');assert.equal(f.node('certificatePinsDialog').open,false);
});

test('old load cannot render, unlock or focus a closed and reopened certificate view', async()=>{
  for(const reject of [false,true]){
    const old=deferred(),current=deferred();let calls=0;
    const f=fixture({listCertificatePins:()=>++calls===1?old.promise:current.promise});
    const first=f.owner.open();f.node('certificatePinsDialog').close();const second=f.owner.open();
    if(reject)old.reject(new Error('retired load'));else old.resolve({ok:true,pins:[pin]});
    await first;
    assert.equal(f.node('certificatePinList').innerHTML,'');
    assert.equal(f.node('certificatePinList').attributes.get('aria-busy'),'true');
    assert.equal(f.node('certificatePinError').textContent,'');assert.deepEqual(f.focus,[]);
    current.resolve({ok:true,pins:[nextPin]});await second;
    assert.match(f.node('certificatePinList').innerHTML,/replacement\.example\.edu/u);
    assert.equal(f.focus.length,1);
  }
});

test('a pending load cannot overwrite a replacement feature owner', async()=>{
  const pending=deferred(),f=fixture({listCertificatePins:()=>pending.promise});
  const old=f.owner.open();f.owner.dispose();
  const replacement=create({...f.options,api:{...f.api,listCertificatePins:async()=>({ok:true,pins:[nextPin]})}});
  replacement.start();await replacement.open();const html=f.node('certificatePinList').innerHTML,focus=f.focus.length;
  pending.resolve({ok:true,pins:[pin]});await old;
  assert.equal(f.node('certificatePinList').innerHTML,html);assert.equal(f.focus.length,focus);
});

test('a late revocation reply neither reloads nor publishes into a reopened view', async()=>{
  const pending=deferred();let lists=0;
  const f=fixture({listCertificatePins:async()=>{lists++;return {ok:true,pins:lists===1?[pin]:[nextPin]};},deleteCertificatePin:()=>pending.promise});
  await f.owner.open();await f.action('delete');const deleting=f.action('delete');
  f.node('certificatePinsDialog').close();await f.owner.open();
  const html=f.node('certificatePinList').innerHTML;
  pending.resolve({ok:true});await deleting;
  assert.equal(lists,2);assert.equal(f.node('certificatePinList').innerHTML,html);
  assert.equal(f.node('certificatePinSaved').textContent,'');
});

test('cancelled confirmation timeout and queued close cannot revoke a newer confirmation', async()=>{
  const f=fixture();await f.owner.open();await f.action('delete');
  const old=[...f.timers.values()][0].fn;
  await f.action('cancel-delete');await f.action('delete');old();
  assert.match(f.node('certificatePinList').innerHTML,/confirmRevoke/u);
  await f.node('certificatePinsDialog').emit('close');
  await f.action('delete');assert.equal(f.calls.filter(([kind])=>kind==='delete').length,1);
});

test('native close failure on retirement still purges certificate metadata and listeners', async()=>{
  const f=fixture();await f.owner.open();f.node('certificatePinsDialog').close=()=>{throw new Error('synthetic close failure');};
  assert.throws(()=>f.owner.dispose(),/cleanup failed/u);
  assert.equal(f.node('certificatePinList').innerHTML,'');
  assert.equal(f.node('certificatePinList').listeners.get('click').size,0);
});
