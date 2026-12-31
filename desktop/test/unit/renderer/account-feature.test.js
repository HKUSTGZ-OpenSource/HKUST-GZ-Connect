'use strict';
const assert=require('node:assert/strict');
const test=require('node:test');
const { create }=require('../../../renderer/features/account/index.mjs');
const deferred=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};};
const tick=()=>new Promise(resolve=>setImmediate(resolve));
class Element {
  constructor(){this.listeners=new Map();this.value='';this.textContent='';this.disabled=false;}
  addEventListener(type,fn){if(!this.listeners.has(type))this.listeners.set(type,new Set());this.listeners.get(type).add(fn);}
  removeEventListener(type,fn){this.listeners.get(type)?.delete(fn);}
  emit(type,event={}){return Promise.all([...this.listeners.get(type)||[]].map(fn=>fn(event)));}
  click(){return this.disabled?Promise.resolve():this.emit('click');}
}
function fixture(overrides={}){
  const nodes=new Map(),calls=[],views=[],pages=[],published=[],focus=[],toasts=[],flashes=[];
  let credentialId='hkustgz',owner;
  const state={connected:false,connecting:false,loggedIn:false,schoolProfile:{profileId:'hkustgz'}};
  const node=id=>{if(!nodes.has(id)){const element=new Element();element.focus=()=>focus.push(id);nodes.set(id,element);}return nodes.get(id);};
  const api={save:async payload=>{calls.push(['save',payload]);return {ok:true};},connect:async()=>{calls.push(['connect']);return {ok:true};},disconnect:async()=>{calls.push(['disconnect']);return {ok:true};},logout:async()=>{calls.push(['logout']);return {ok:true};},getLoginAccount:async()=>{calls.push(['account']);return {ok:true,username:'fixture'};},...overrides.api};
  const options={document:{getElementById:node},api,translate:key=>key,getCredentialProfileId:()=>credentialId,getConnectionState:()=>state,
    refreshState:async request=>{calls.push(['refresh']);const next=overrides.refresh?await overrides.refresh(request):{...state};if(request?.isCurrent&&!request.isCurrent(next))return undefined;Object.assign(state,next);published.push(next);owner.renderStatus(next);return next;},
    showView:view=>views.push(view),openPage:page=>pages.push(page),toast:(...args)=>toasts.push(args),flash:(...args)=>flashes.push(args)};
  owner=create(options);
  return {owner,options,api,node,state,calls,views,pages,published,focus,toasts,flashes,
    selectProfile:id=>{credentialId=id;},mainProfile:id=>{state.schoolProfile={profileId:id};},
    start:async()=>{owner.start();await tick();},login:()=>node('lgBtn').emit('click'),logout:()=>node('logoutBtn').emit('click')};
}

test('account validates fields and preserves keyboard, IME and repeat semantics',async()=>{
  const f=fixture();await f.start();f.node('lgUser').value='';await f.login();assert.equal(f.focus.at(-1),'lgUser');
  f.node('lgUser').value='fixture';await f.login();assert.equal(f.focus.at(-1),'lgPass');
  f.focus.length=0;for(const event of [{key:'Enter',isComposing:true},{key:'Enter',repeat:true}])await f.node('lgUser').emit('keydown',event);assert.equal(f.focus.length,0);
  let prevented=0;await f.node('lgUser').emit('keydown',{key:'Enter',preventDefault(){prevented++;}});assert.equal(prevented,1);assert.equal(f.focus.at(-1),'lgPass');
  f.selectProfile(null);await f.login();assert.equal(f.node('lgErr').textContent,'school.activateBeforeLogin');assert.equal(f.calls.some(([kind])=>kind==='save'),false);
});

test('one current login saves the exact profile-bound payload and waits for connected status before clearing',async()=>{
  const saving=deferred(),f=fixture({api:{save:payload=>{f.calls.push(['save',payload]);return saving.promise;}}});await f.start();
  f.node('lgUser').value=' fixture ';f.node('lgPass').value='synthetic-password';const first=f.login();await f.login();
  f.owner.renderStatus({connecting:false,lastError:'stale'});assert.equal(f.node('lgBtn').disabled,true);assert.equal(f.calls.filter(([kind])=>kind==='save').length,1);
  saving.resolve({ok:true,outcome:'saved_memory_only',warning:'Synthetic memory-only warning'});await first;
  assert.deepEqual(f.calls.find(([kind])=>kind==='save')[1],{username:'fixture',password:'synthetic-password',expectedProfileId:'hkustgz'});
  assert.equal(f.calls.filter(([kind])=>kind==='connect').length,1);assert.equal(f.toasts[0][1],'info');assert.equal(f.node('lgPass').value,'synthetic-password');
  f.owner.renderStatus({connected:true,connecting:false});assert.equal(f.node('lgPass').value,'');assert.equal(f.views.at(-1),'dash');assert.equal(f.pages.at(-1),'connect');
});

test('save rejection or a changed school preserves the draft without starting a connection',async()=>{
  for(const changed of [false,true]){
    const saving=deferred(),f=fixture({api:{save:()=>saving.promise}});await f.start();f.node('lgPass').value='synthetic-password';const logging=f.login();
    if(changed){f.selectProfile(null);saving.resolve({ok:true});}else saving.reject(new Error('Synthetic save failure'));await logging;
    assert.equal(f.node('lgPass').value,'synthetic-password');assert.equal(f.calls.some(([kind])=>kind==='connect'),false);assert.equal(f.node('lgBtn').disabled,changed);
    if(!changed)assert.equal(f.node('lgErr').textContent,'Synthetic save failure');
  }
});

test('account owner has a terminal lifecycle and removes only its own field and action handlers',async()=>{
  const f=fixture(),foreign=()=>{};f.node('lgUser').addEventListener('keydown',foreign);
  assert.equal(f.owner.start(),true);assert.equal(f.owner.start(),false);await tick();f.node('lgPass').value='synthetic-password';
  assert.equal(f.owner.dispose(),true);assert.equal(f.owner.dispose(),false);assert.equal(f.owner.start(),false);
  assert.deepEqual([...f.node('lgUser').listeners.get('keydown')],[foreign]);assert.equal(f.node('logoutBtn').listeners.get('click').size,0);assert.equal(f.node('power').listeners.get('click').size,0);
  assert.equal(f.node('lgPass').value,'');assert.equal(f.node('lgUser').value,'');assert.equal(f.node('lgBtn').disabled,true);
});

test('late initial account lookup cannot fill or reveal a retired or changed-context login form',async()=>{
  for(const retired of [false,true]){
    const pending=deferred(),f=fixture({api:{getLoginAccount:()=>pending.promise}});await f.start();
    if(retired)f.owner.dispose();else{f.mainProfile('replacement');f.selectProfile('replacement');}
    f.node('lgUser').value='replacement';const views=f.views.length;pending.resolve({ok:true,username:'retired synthetic account'});await tick();
    assert.equal(f.node('lgUser').value,'replacement');assert.equal(f.views.length,views);
  }
});

test('a late initial state cannot publish after retirement',async()=>{
  const pending=deferred(),f=fixture({refresh:()=>pending.promise});f.owner.start();f.owner.dispose();
  pending.resolve({...f.state});await tick();assert.equal(f.published.length,0);assert.equal(f.calls.some(([kind])=>kind==='account'),false);
});

test('a late logout cannot refresh or overwrite replacement fields after owner retirement',async()=>{
  for(const ok of [false,true]){
    const pending=deferred(),f=fixture({api:{logout:()=>pending.promise}});await f.start();const loggingOut=f.logout();f.owner.dispose();
    f.node('lgUser').value='replacement';f.node('lgErr').textContent='replacement feedback';f.node('lgBtn').disabled=false;
    const reads=f.calls.filter(([kind])=>kind==='refresh').length;pending.resolve({ok,error:'Synthetic logout failure'});await loggingOut;
    assert.equal(f.calls.filter(([kind])=>kind==='refresh').length,reads);assert.equal(f.node('lgUser').value,'replacement');assert.equal(f.node('lgErr').textContent,'replacement feedback');assert.equal(f.node('lgBtn').disabled,false);
  }
});

test('logout retires an in-flight save and coalesces repeated logout clicks',async()=>{
  const saving=deferred(),loggingOut=deferred();let logouts=0;
  const f=fixture({api:{save:()=>saving.promise,logout:()=>{logouts++;return loggingOut.promise;}}});await f.start();f.node('lgPass').value='synthetic-password';
  const login=f.login(),logout=f.logout(),repeat=f.logout();saving.resolve({ok:true});await login;assert.equal(f.calls.some(([kind])=>kind==='connect'),false);assert.equal(logouts,1);
  loggingOut.resolve({ok:true});await Promise.all([logout,repeat]);assert.equal(f.node('lgPass').value,'');assert.equal(f.node('lgErr').textContent,'');assert.equal(f.views.at(-1),'login');
});

test('a retired login never publishes a pending state refresh or unlocks a replacement button',async()=>{
  const pending=deferred();let reads=0;const f=fixture({refresh:()=>++reads===1?{...f.state}:pending.promise});await f.start();f.node('lgPass').value='synthetic-password';
  const logging=f.login();await tick();f.owner.dispose();f.node('lgBtn').disabled=true;const published=f.published.length;
  pending.resolve({...f.state,connected:true,loggedIn:true});await logging;assert.equal(f.published.length,published);assert.equal(f.node('lgBtn').disabled,true);
});

test('logout failure respects the refreshed logged-in state and retains safe fallback feedback',async()=>{
  for(const loggedIn of [false,true]){
    const f=fixture({api:{logout:async()=>({ok:false,error:'Synthetic logout failure'})}});await f.start();f.state.loggedIn=loggedIn;
    f.node('lgUser').value='fixture';f.node('lgPass').value='synthetic-password';await f.logout();
    if(loggedIn){assert.deepEqual(f.flashes.at(-1),['Synthetic logout failure',true]);assert.equal(f.node('lgPass').value,'synthetic-password');}
    else{assert.equal(f.node('lgUser').value,'');assert.equal(f.node('lgPass').value,'');assert.equal(f.node('lgErr').textContent,'Synthetic logout failure');}
  }
});

test('power commands coalesce before status arrives and become inert on disposal',async()=>{
  const pending=deferred();let connects=0;const f=fixture({api:{connect:()=>{connects++;return pending.promise;}}});await f.start();
  const first=f.node('power').emit('click'),second=f.node('power').emit('click');assert.equal(connects,1);f.owner.dispose();
  pending.resolve({ok:true});await Promise.all([first,second]);await f.node('power').emit('click');assert.equal(connects,1);
});

test('failed listener cleanup still purges transient account fields',async()=>{
  const f=fixture();await f.start();f.node('lgPass').value='synthetic-password';f.node('lgUser').removeEventListener=()=>{throw new Error('Synthetic cleanup failure');};
  assert.throws(()=>f.owner.dispose(),/cleanup failed/u);assert.equal(f.node('lgPass').value,'');assert.equal(f.node('lgBtn').disabled,true);
});

test('rejected logout reports only to the still-current account owner',async()=>{
  for(const retired of [false,true]){
    const pending=deferred(),f=fixture({api:{logout:()=>pending.promise}});await f.start();const loggingOut=f.logout();
    if(retired)f.owner.dispose();pending.reject(new Error('Synthetic logout rejection'));await loggingOut;
    assert.deepEqual(f.flashes,retired?[]:[['Synthetic logout rejection',true]]);
  }
});

test('power preserves connecting admission and disconnects only the current live connection',async()=>{
  const pending=deferred();let disconnects=0;const f=fixture({api:{disconnect:()=>{disconnects++;return pending.promise;}}});await f.start();
  f.state.connecting=true;await f.node('power').emit('click');assert.equal(f.calls.some(([kind])=>kind==='connect'),false);
  f.state.connecting=false;f.state.connected=true;const disconnecting=f.node('power').emit('click');assert.equal(disconnects,1);
  f.owner.dispose();pending.reject(new Error('Synthetic disconnect failure'));await disconnecting;assert.deepEqual(f.toasts,[]);
});

test('initial state cannot replace a newer Main school, including an initially unknown context',async()=>{
  for(const known of [false,true]){
    const pending=deferred(),f=fixture({refresh:()=>pending.promise});
    const oldSnapshot={...f.state};if(!known)f.state.schoolProfile=null;
    f.owner.start();f.mainProfile('replacement');f.selectProfile('replacement');
    f.node('lgUser').value='replacement account';f.node('lgPass').value='replacement draft';
    pending.resolve(oldSnapshot);await tick();
    assert.equal(f.state.schoolProfile.profileId,'replacement');assert.equal(f.published.length,0);
    assert.equal(f.calls.some(([kind])=>kind==='account'),false);assert.deepEqual(f.views,[]);
    assert.equal(f.node('lgUser').value,'replacement account');assert.equal(f.node('lgPass').value,'replacement draft');
    f.owner.dispose();
  }
});

test('an initially unknown Main context accepts its first matching state and account presentation',async()=>{
  for(const currentBeforeReply of [null,'hkustgz']){
    const pending=deferred(),f=fixture({refresh:()=>pending.promise});
    const snapshot={...f.state};f.state.schoolProfile=null;f.owner.start();
    if(currentBeforeReply)f.mainProfile(currentBeforeReply);
    pending.resolve(snapshot);await tick();
    assert.equal(f.published.length,1);assert.equal(f.state.schoolProfile.profileId,'hkustgz');
    assert.equal(f.node('lgUser').value,'fixture');assert.equal(f.views.at(-1),'login');
    f.owner.dispose();
  }
});

test('post-connect state requested in A cannot publish or write fields after Main switches to B',async()=>{
  const pending=deferred();let reads=0;
  const f=fixture({refresh:()=>++reads===1?{...f.state}:pending.promise});await f.start();
  const oldSnapshot={...f.state,connected:true,loggedIn:true};f.node('lgPass').value='synthetic A draft';
  const logging=f.login();await tick();assert.equal(reads,2);
  f.mainProfile('replacement');f.selectProfile('replacement');
  f.node('lgUser').value='replacement account';f.node('lgPass').value='replacement draft';
  f.node('lgErr').textContent='replacement feedback';f.node('lgBtn').disabled=false;
  const published=f.published.length,views=f.views.length;
  pending.resolve(oldSnapshot);await logging;
  assert.equal(f.state.schoolProfile.profileId,'replacement');assert.equal(f.published.length,published);
  assert.equal(f.node('lgUser').value,'replacement account');assert.equal(f.node('lgPass').value,'replacement draft');
  assert.equal(f.node('lgErr').textContent,'replacement feedback');assert.equal(f.node('lgBtn').disabled,false);
  assert.equal(f.views.length,views);
  // The retired A request must release its private admission state for B.
  f.api.save=async()=>({ok:false,error:'replacement save rejection'});await f.login();
  assert.equal(f.node('lgErr').textContent,'replacement save rejection');f.owner.dispose();
});

test('a changed-context status push cannot complete the previous school login or clear its replacement form',async()=>{
  const connecting=deferred(),f=fixture({api:{connect:()=>connecting.promise}});await f.start();
  f.node('lgPass').value='synthetic A draft';const logging=f.login();await tick();
  f.mainProfile('replacement');f.selectProfile('replacement');
  f.node('lgUser').value='replacement account';f.node('lgPass').value='replacement draft';
  f.node('lgBtn').disabled=false;const views=f.views.length;
  f.owner.renderStatus({connected:true,loggedIn:true,schoolProfile:{profileId:'replacement'}});
  assert.equal(f.node('lgPass').value,'replacement draft');assert.equal(f.node('lgBtn').disabled,false);
  assert.equal(f.views.length,views);
  const reads=f.calls.filter(([kind])=>kind==='refresh').length;connecting.resolve({ok:true});await logging;
  assert.equal(f.calls.filter(([kind])=>kind==='refresh').length,reads);f.owner.dispose();
});

test('pending logout closes power command admission until its result is reconciled',async()=>{
  for(const connected of [false,true]){
    const pending=deferred(),f=fixture({api:{logout:()=>pending.promise}});await f.start();
    f.state.loggedIn=true;f.state.connected=connected;const loggingOut=f.logout();
    await f.node('power').emit('click');
    assert.equal(f.calls.some(([kind])=>kind==='connect'||kind==='disconnect'),false);
    pending.resolve({ok:false,error:'synthetic logout failure'});await loggingOut;
    await f.node('power').emit('click');
    assert.equal(f.calls.filter(([kind])=>kind===(connected?'disconnect':'connect')).length,1);
    f.owner.dispose();
  }
});

test('notification reconnect shares account admission and never disconnects an existing connection',async()=>{
  const pending=deferred(),f=fixture({api:{connect:()=>{f.calls.push(['connect']);return pending.promise;}}});
  await f.owner.reconnect();assert.equal(f.calls.length,0);
  await f.start();f.state.connected=true;await f.owner.reconnect();
  assert.equal(f.calls.some(([kind])=>kind==='connect'||kind==='disconnect'),false);
  f.state.connected=false;f.state.connecting=true;await f.owner.reconnect();
  assert.equal(f.calls.some(([kind])=>kind==='connect'),false);
  f.state.connecting=false;const reconnecting=f.owner.reconnect();
  await f.owner.reconnect();await f.node('power').emit('click');
  assert.equal(f.calls.filter(([kind])=>kind==='connect').length,1);
  f.owner.dispose();pending.resolve({ok:true});await reconnecting;await f.owner.reconnect();
  assert.equal(f.calls.filter(([kind])=>kind==='connect').length,1);
  assert.equal(f.calls.some(([kind])=>kind==='disconnect'),false);
});

test('pending logout blocks notification reconnect until the current account result settles',async()=>{
  const pending=deferred(),f=fixture({api:{logout:()=>pending.promise}});await f.start();
  f.state.loggedIn=true;const loggingOut=f.logout();await f.owner.reconnect();
  assert.equal(f.calls.some(([kind])=>kind==='connect'),false);
  pending.resolve({ok:false,error:'synthetic logout failure'});await loggingOut;
  await f.owner.reconnect();assert.equal(f.calls.filter(([kind])=>kind==='connect').length,1);f.owner.dispose();
});
