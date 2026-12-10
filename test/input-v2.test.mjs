import {test} from 'node:test';import assert from 'node:assert/strict';
import {openInputV2,capabilities,registerInputClient} from '../keebline/packages/zmk/input-v2.mjs';
import {zmk} from '../keebline/packages/zmk/proto/wire.mjs';
import {presentation,normalizeStyle} from '../apps/viewer/renderer/appearance.mjs';
import {validEvent} from '../keebline/packages/api/index.mjs';
const tick=()=>new Promise(r=>setImmediate(r));
function fixture(){let listener,keys=true,seq=0,removed=false;const calls=[],events=[];
 const state=()=>({activeLayerIds:[0,2,6],defaultLayerId:0,layerOrder:[0,1,2,3,4,5,6],pressed:keys?new Uint8Array([1]):new Uint8Array(),keyCount:1,sequence:seq,epoch:12});
 const session={custom:async(_id,_codec,r)=>{calls.push(r);if(r.getCapabilities)return{capabilities:{version:2,secureRequired:false}};if(r.subscribe){keys=r.subscribe.keys;seq=0;return{state:state()};}if(r.getState)return{state:state()};return{ok:{}};},subscribe:(_id,fn)=>{listener=fn;return()=>removed=true;}};
 return{session,calls,events,setSeq(n){seq=n;},get removed(){return removed;},notify(n){listener(zmk.input_stream.Notification.encode(n).finish());}};
}
test('v2 initializes full state, independently switches keys, and keeps layer updates',async()=>{
 const f=fixture();let keys=true;const stop=await openInputV2(f.session,{onEvent:e=>f.events.push(e),keyEvents:()=>keys});
 assert.deepEqual(f.events[0].pressed,[0]);assert.deepEqual(f.events[0].activeLayerIds,[0,2,6]);
 keys=false;await stop.setKeys();assert.deepEqual(f.calls.at(-1),{subscribe:{keys:false,layers:true}});assert.deepEqual(f.events.at(-1).pressed,[]);
 f.notify({state:{activeLayerIds:[0,4,6],defaultLayerId:0,layerOrder:[0,1,2,3,4,5,6],keyCount:1,epoch:12,sequence:1},epoch:12,sequence:1});await tick();
 assert.deepEqual(f.events.at(-1).activeLayerIds,[0,4,6]);await stop({strict:true});assert.equal(f.removed,true);
});
test('missing release triggers full-state repair rather than leaving a key pressed',async()=>{
 const f=fixture();const stop=await openInputV2(f.session,{onEvent:e=>f.events.push(e),keyEvents:()=>true});
 f.setSeq(3);f.notify({keyEvent:{position:0,pressed:false},epoch:12,sequence:3});await tick();
 assert.equal(f.calls.at(-1).getState,true);assert.equal(f.events.at(-1).kind,'state');await stop();
});
test('locked plaintext receive-only mode never subscribes or requests protected state',async()=>{
 const f=fixture();const stop=await openInputV2(f.session,{onEvent:e=>f.events.push(e),keyEvents:()=>true,passive:true});
 assert.equal(stop.receiveOnly,true);await stop();assert.deepEqual(f.calls,[{getCapabilities:true}]);
});
test('enrolled keyboards refuse a silent fallback to plaintext or legacy protocol',async()=>{
 for(const reply of [{capabilities:{version:2,secureRequired:false}},{error:{message:'Unsupported'}}]){
  const s={custom:async()=>reply,security:async()=>({registered:true})};await assert.rejects(()=>capabilities(s),/暗号化が無効/);
 }
});
test('secure-required firmware never attempts legacy enable when no native authentication is available',async()=>{
 const f=fixture();f.session.inputCapabilities={version:2,secureRequired:true};
 await assert.rejects(()=>openInputV2(f.session,{onEvent:()=>{},keyEvents:()=>true}),/ネイティブ/);assert.deepEqual(f.calls,[]);
});
test('registration is explicit and requires a physical Studio unlock',async()=>{
 let count=0;const s={inputCapabilities:{version:2,secureRequired:true},security:async()=>{count++;return{};},rpc:async()=>({core:{getLockState:0}})};
 await assert.rejects(()=>registerInputClient(s),/Studioを解除/);assert.equal(count,0);
});
test('transparent legends follow actual stacked layers and ignore inactive Windows layers',()=>{
 const snapshot={layers:Array.from({length:7},(_,id)=>({id,labels:[id===2?'Mac':id===5?'Windows':'▽']}))};
 const style=normalizeStyle({transparentMode:'reference',referenceLayer:0});
 const state={activeLayerIds:[0,2,6],defaultLayerId:0,layerOrder:[0,1,2,3,4,5,6]};
 assert.equal(presentation(snapshot,6,0,style,state).tap,'Mac');
 snapshot.layers[4].labels[0]='Other';state.activeLayerIds=[0,2,4,6];assert.equal(presentation(snapshot,6,0,style,state).tap,'Other');
 state.activeLayerIds=[0,2,6];assert.equal(presentation(snapshot,6,0,style,state).tap,'Mac');
});
test('layer-state contract rejects duplicate, unknown, and missing-default IDs',()=>{
 const good={type:'state',activeLayerIds:[0,2],defaultLayerId:0,layerOrder:[0,1,2],pressed:[]};assert.ok(validEvent(good));
 assert.equal(validEvent({...good,activeLayerIds:[0,0]}),false);assert.equal(validEvent({...good,activeLayerIds:[2]}),false);assert.equal(validEvent({...good,pressed:[512]}),false);
});
test('transparent traversal never goes below the firmware default-layer priority',()=>{
 const snapshot={layers:[{id:0,labels:['Wrong']},{id:1,labels:['Wrong']},{id:2,labels:['▽']},{id:3,labels:['▽']}]};
 const state={activeLayerIds:[0,1,2,3],defaultLayerId:2,layerOrder:[0,1,2,3]};
 assert.equal(presentation(snapshot,3,0,normalizeStyle({transparentMode:'reference'}),state).kind,'transparent');
});
test('notifications arriving before subscribe reply wait for the initial authoritative state',async()=>{
 const f=fixture(),custom=f.session.custom;f.session.custom=async(id,codec,r)=>{if(r.subscribe)f.notify({keyEvent:{position:0,pressed:false},epoch:12,sequence:1});return custom(id,codec,r);};
 const stop=await openInputV2(f.session,{onEvent:e=>f.events.push(e),keyEvents:()=>true});await tick();
 assert.equal(f.events[0].kind,'state');assert.deepEqual(f.events[1],{kind:'key',position:0,pressed:false});await stop();
});
test('non-secure v2 keeps the original lock boundary and falls back to local key filtering',async()=>{
 const f=fixture();let keys=true;f.session.rpc=async()=>({core:{getLockState:0}});
 const stop=await openInputV2(f.session,{onEvent:e=>f.events.push(e),keyEvents:()=>keys});const count=f.calls.length;
 keys=false;await stop.setKeys();assert.equal(f.calls.length,count);
 f.notify({keyEvent:{position:0,pressed:true},epoch:12,sequence:1});await tick();assert.equal(f.events.length,1);await stop();
});

test('credential progress precedes an OS storage prompt, including cached capabilities',async()=>{
 for(const cached of [false,true]){
  const progress=[];
  const session={...(cached?{inputCapabilities:{version:2,secureRequired:true}}:{}),custom:async()=>({capabilities:{version:2,secureRequired:true,noiseProtocol:'Noise_IK_25519_ChaChaPoly_SHA256'}}),security:async()=>{assert.equal(progress.at(-1).state,'credentials');throw Error('Keychain prompt pending');}};
  await assert.rejects(()=>openInputV2(session,{onProgress:value=>progress.push(value)}),/Keychain prompt pending/);
  assert.ok(progress.length>0);
 }
});

test('native input receives the authoritative state and bypasses JS notification decoding',async()=>{
 const f=fixture();let signal,seeded=[],stopped=0;f.session.subscribe=()=>{throw Error('native mode must not install a JS notification reader');};
 f.session.nativeInput={start:async value=>{signal=value.onSignal;assert.equal(value.modern,true);return{state:async value=>seeded.push(value),stop:async()=>stopped++,retry:async()=>{}};}};
 let keys=true;const stop=await openInputV2(f.session,{onEvent:e=>f.events.push(e),keyEvents:()=>keys});
 assert.equal(seeded.length,1);assert.equal(f.events.length,0);assert.deepEqual(seeded[0].activeLayerIds,[0,2,6]);
 signal('live');assert.equal(f.events.at(-1).kind,'native-live');keys=false;await stop.setKeys();assert.equal(seeded.at(-1).pressed.length,0);
 signal('resync');await tick();assert.equal(f.calls.at(-1).getState,true);assert.equal(seeded.length,3);await stop({strict:true});assert.equal(stopped,1);
});
