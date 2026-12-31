'use strict';
const assert = require('node:assert/strict');
const { getEventListeners } = require('node:events');
const test = require('node:test');
const { fixture, view, create } = require('./school-selector-fixture.cjs');
const deferred = () => { let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject}; };
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const confirmation = (origin='https://vpn.example.edu')=>({ok:true,confirmation:{confirmationHandle:`confirmation-${'a'.repeat(32)}`,normalizedOrigin:origin,reportedVersion:'M7.6.8R2',expiresAt:1_800_000_010_000,unverified:true,leafSha256:'b'.repeat(64),requiresTrust:true}});
function enterOther(f) { f.elements.get('schoolProfileSelect').value='__other_school__';f.elements.get('schoolProfileSelect').listeners.get('change')();f.elements.get('customGatewayOrigin').value='https://vpn.example.edu'; }

test('school selector starts once and retires exact DOM subscriptions, confirmation and draft fields', async()=>{
  const f=fixture(),foreign=()=>{};f.document.addEventListener('app-locale-changed',foreign);
  assert.equal(f.feature.start(),true);assert.equal(f.feature.start(),false);await tick();enterOther(f);await f.feature.probe();
  f.elements.get('customSchoolName').value='Synthetic school';f.elements.get('customGatewayLeafSha256').value='b'.repeat(64);
  assert.equal(f.feature.dispose(),true);assert.equal(f.feature.dispose(),false);assert.equal(f.feature.start(),false);
  assert.deepEqual(getEventListeners(f.document,'app-locale-changed'),[foreign]);assert.equal(getEventListeners(f.document,'app-state-refreshed').length,0);
  assert.equal(f.elements.get('probeCustomGateway').listeners.size,0);
  for(const id of ['customSchoolName','customGatewayOrigin','customGatewayLeafSha256'])assert.equal(f.elements.get(id).value,'');
  assert.equal(f.elements.get('customGatewayConfirmation').hidden,true);assert.equal(f.elements.get('schoolProfileSelect').children.length,0);
  for(const id of ['lgUser','lgPass','lgBtn'])assert.equal(f.elements.get(id).disabled,true);
  assert.equal(f.feature.credentialProfileId(),null);const calls=f.calls.length;await f.feature.probe();await f.feature.cancel();await f.feature.confirm();assert.equal(f.calls.length,calls);
});

test('a pending school list cannot publish into a replacement owner after disposal', async()=>{
  for(const reject of [false,true]){
    const pending=deferred(),f=fixture();f.api.listSchoolProfiles=()=>pending.promise;f.feature.start();f.feature.dispose();
    const replacement=create({...f.options,api:{...f.api,listSchoolProfiles:async()=>({ok:true,profiles:[view('replacement',{active:true,custom:true})],customGatewayEnabled:true})}});
    replacement.start();await tick();const options=f.elements.get('schoolProfileSelect').children;
    if(reject)pending.reject(new Error('retired list'));else pending.resolve({ok:true,profiles:[view('hkustgz',{active:true})]});await tick();
    assert.equal(f.elements.get('schoolProfileSelect').children,options);assert.equal(replacement.credentialProfileId(),'replacement');replacement.dispose();
  }
});

test('late probe completion cannot reveal a retired confirmation or replace the next owner draft', async()=>{
  const pending=deferred(),f=fixture();f.feature.start();await tick();enterOther(f);f.api.probeCustomGateway=()=>pending.promise;const probing=f.feature.probe();
  f.feature.dispose();const cancelCount=f.calls.filter(([kind])=>kind==='cancel').length;
  const replacement=create(f.options);replacement.start();await tick();enterOther(f);f.elements.get('customGatewayOrigin').value='https://replacement.example.edu';
  pending.resolve(confirmation());await probing;
  assert.equal(f.elements.get('customGatewayConfirmation').hidden,true);assert.equal(f.elements.get('customGatewayOrigin').value,'https://replacement.example.edu');
  assert.equal(f.calls.filter(([kind])=>kind==='cancel').length,cancelCount+1);replacement.dispose();
});

test('an old cancel acknowledgement cannot close a new school confirmation', async()=>{
  const pending=deferred(),f=fixture();f.feature.start();await tick();enterOther(f);await f.feature.probe();
  f.api.cancelCustomGateway=()=>pending.promise;const cancelling=f.feature.cancel();
  f.api.probeCustomGateway=async()=>confirmation('https://replacement.example.edu');await f.feature.probe();
  pending.resolve({ok:true});await cancelling;
  assert.equal(f.elements.get('schoolProfileSelect').value,'__other_school__');assert.equal(f.elements.get('customGatewayConfirmation').hidden,false);
  assert.match(f.elements.get('customGatewaySummary').textContent,/replacement\.example\.edu/u);assert.equal(f.feature.credentialProfileId(),null);
});

test('expired or cancelled timers cannot cancel a newer confirmation and never run after disposal', async()=>{
  const f=fixture();f.feature.start();await tick();enterOther(f);await f.feature.probe();const old=f.scheduledCallbacks.at(-1);
  await f.feature.cancel({closePanel:false});await f.feature.probe();const cancels=f.calls.filter(([kind])=>kind==='cancel').length;
  old();assert.equal(f.calls.filter(([kind])=>kind==='cancel').length,cancels);assert.equal(f.elements.get('customGatewayConfirmation').hidden,false);
  const late=f.scheduledCallbacks.at(-1);f.feature.dispose();const total=f.calls.length;
  f.elements.get('customGatewaySummary').textContent='replacement';late();assert.equal(f.calls.length,total);assert.equal(f.elements.get('customGatewaySummary').textContent,'replacement');
});

test('confirming owns the expiry timer and a retired confirmation never starts a profile switch', async()=>{
  const pending=deferred(),f=fixture();f.feature.start();await tick();enterOther(f);await f.feature.probe();const old=f.scheduledCallbacks.at(-1);
  f.api.confirmCustomGateway=()=>pending.promise;const confirming=f.feature.confirm();const calls=f.calls.length;old();assert.equal(f.calls.length,calls);
  f.feature.dispose();pending.resolve({ok:true,profileId:`custom-${'c'.repeat(32)}`});await confirming;
  assert.equal(f.calls.some(([kind])=>kind==='switch'),false);assert.equal(f.elements.get('lgBtn').disabled,true);
});

test('late deletion or switch replies cannot reload or unlock a replacement school UI', async()=>{
  for(const operation of ['delete','switch']){
    const pending=deferred(),f=fixture();f.feature.start();await tick();f.elements.get('schoolProfileSelect').value=`custom-${'a'.repeat(32)}`;f.elements.get('schoolProfileSelect').listeners.get('change')();
    let reads=0;f.api.listSchoolProfiles=async()=>{reads++;return {ok:true,profiles:[]};};
    let result;if(operation==='delete'){f.api.deleteSchoolProfile=()=>pending.promise;await f.feature.deleteExisting();result=f.feature.deleteExisting();}else{f.api.switchSchoolProfile=()=>pending.promise;result=f.feature.switchExisting();}
    f.feature.dispose();f.elements.get('schoolProfileError').textContent='replacement';f.elements.get('schoolProfileStatus').textContent='replacement status';
    pending.resolve(operation==='delete'?{ok:true}:{ok:false,code:'PROFILE_SWITCH_FAILED'});await result;
    assert.equal(reads,0);assert.equal(f.elements.get('schoolProfileError').textContent,'replacement');assert.equal(f.elements.get('schoolProfileStatus').textContent,'replacement status');
  }
});

test('an actual active-school change retires a pending probe without changing its new context', async()=>{
  const pending=deferred(),f=fixture();f.feature.start();await tick();enterOther(f);f.api.probeCustomGateway=()=>pending.promise;const probing=f.feature.probe();
  f.feature.setActiveProfile(view(`custom-${'a'.repeat(32)}`,{active:true,custom:true}));pending.resolve(confirmation());await probing;
  assert.equal(f.elements.get('customGatewayConfirmation').hidden,true);assert.equal(f.elements.get('schoolProfileSelect').value,`custom-${'a'.repeat(32)}`);
  assert.equal(f.feature.credentialProfileId(),`custom-${'a'.repeat(32)}`);
});

test('failed listener cleanup still erases school confirmation and closes credential admission', async()=>{
  const f=fixture();f.feature.start();await tick();enterOther(f);await f.feature.probe();
  f.document.removeEventListener=()=>{throw new Error('synthetic removal failure');};assert.throws(()=>f.feature.dispose(),/cleanup failed/u);
  assert.equal(f.elements.get('customGatewaySummary').textContent,'');assert.equal(f.elements.get('customGatewayOrigin').value,'');assert.equal(f.elements.get('lgBtn').disabled,true);
});

for (const includeCurrentCandidate of [true, false]) {
  test(`a first Main context wins over an older initial list (${includeCurrentCandidate ? 'present' : 'absent'} current candidate)`, async()=>{
    const pending=deferred(),f=fixture();f.api.listSchoolProfiles=()=>pending.promise;
    f.feature.start();const activeId=`custom-${'a'.repeat(32)}`,active=view(activeId,{active:true,custom:true});
    f.document.dispatchEvent(new CustomEvent('app-state-refreshed',{detail:{schoolProfile:active}}));
    const old=[view('hkustgz',{active:true})];
    if(includeCurrentCandidate)old.push(view(activeId,{custom:true}));
    pending.resolve({ok:true,profiles:old,customGatewayEnabled:true});await tick();
    assert.equal(f.feature.credentialProfileId(),activeId);
    assert.equal(f.elements.get('schoolProfileSelect').value,activeId);
    assert.ok(f.elements.get('brandSub').textContent.startsWith(active.schoolName));
    assert.equal(f.calls.some(([kind])=>kind==='switch'),false);
    f.elements.get('schoolProfileSelect').value='hkustgz';f.elements.get('schoolProfileSelect').listeners.get('change')();
    assert.equal(f.feature.credentialProfileId(),null);assert.equal(f.elements.get('lgBtn').disabled,true);
    f.feature.dispose();
  });
}
