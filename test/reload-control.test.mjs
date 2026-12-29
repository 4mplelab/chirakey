import {normalWindow} from '../apps/viewer/renderer/window-chrome.mjs';
import {mergeBattery,batteryText} from '../keebline/packages/api/index.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import * as i18n from '../apps/viewer/renderer/i18n-runtime.mjs';

async function fixture(options={}){
 const connectionStates=[],logs=[],nodes=new Map(),events=[],replies=[],calls={connect:0,disconnect:0,reload:0,acquire:0},menus=[],connections=[],profileTargets=[];
 const node=id=>{if(!nodes.has(id))nodes.set(id,{value:'0',checked:true,replaceChildren(){},close(){}});return nodes.get(id);};
 let receive,command,finish,rejectInput=false,connectError=null,closeError=null,discoveryError=null,deferredDiscovery=false,finishDiscovery,holdCleanup=false,finishCleanup,connectionState='ready',dropOnConnect=false,acquireAllowed=true,poll,now=0;const saved=[],discoveries=[],remembered=[];
 const source={setKeyEventsEnabled:async enabled=>{if(rejectInput)throw Error('Studioを解除してください');calls.input=enabled;},subscribe:fn=>receive=fn,connect:async target=>{calls.connect++;connections.push(target.id);if(connectError)throw connectError;if(options.failIds?.includes(target.id))throw Error('通信がタイムアウトしました');assert.equal(calls.profileTarget,target.id);receive({type:'snapshot',snapshot:{layers:[{id:0,name:'Base',labels:['A']}]}});receive({type:'status',state:connectionState});if(dropOnConnect)receive({type:'status',state:'disconnected'});},disconnect:async()=>{calls.disconnect++;if(closeError)throw closeError;receive({type:'status',state:'disconnected'});if(holdCleanup)await new Promise(resolve=>finishCleanup=resolve);},reload:async()=>{calls.reload++;if(finish)await new Promise(resolve=>finish=resolve);else{receive({type:'snapshot',snapshot:{layers:[{id:0,name:'Base',labels:['B']}]}});receive({type:'status',state:'ready'});}}};
 const viewer={knownTargets:async()=>options.known||[],previousTarget:async()=>options.previous||null,connectionState:async value=>connectionStates.push(value),startupTarget:()=>options.startup||Promise.resolve(null),rememberTarget:async target=>{remembered.push(target);if(options.known&&target)options.known=[target,...options.known.filter(k=>k.id!==target.id&&!(k.kind==='usb'&&k.profileKey===target.profileKey))];},log:async value=>logs.push(value),configure:async value=>saved.push(value),devices:async value=>menus.push(value),preferences:async()=>({enabled:true,opacity:.78,follow:true}),onVisibility(){},onPlacement(){},onReload(){},onPicker(){},onCommand:fn=>command=fn,event:ev=>events.push(ev),acquire:async()=>{calls.acquire++;return acquireAllowed;},release:async()=>{calls.release=(calls.release||0)+1;},reply:(id,error)=>replies.push({id,error}),reload:async()=>command({id:'settings-button',action:'reload'})};
 const profileStore={setTarget:async target=>{profileTargets.push(target?.id||null);calls.profileTarget=target?.id||null;}};
 const code=fs.readFileSync(new URL('../apps/viewer/renderer/control.mjs',import.meta.url),'utf8').replace(/^import .*;\n/gm,'');
 vm.runInNewContext(code,{...i18n,renderBatteries:(root,items)=>{root.textContent=batteryText(items);root.hidden=!items.length;},normalWindow,mergeBattery,batteryText,profileStore,window:{viewer},document:{querySelector:node,createElement:()=>({append(){},setAttribute(){},classList:{toggle(){}}})},createZmkSource:options=>{calls.autoRegister=options.autoRegisterInput;return source;},selectTarget:async kind=>({id:kind==='ble'?'ble:test':'usb:test',name:'Test',kind}),openNativeSession(){},refreshNativeTarget:async previous=>{discoveries.push(previous.id);if(deferredDiscovery)await new Promise(resolve=>finishDiscovery=resolve);if(discoveryError)throw discoveryError;return {...previous};},Date:{now:()=>now},demoSnapshot:()=>({demo:true,layers:[{name:'Demo'}]}),setInterval(fn){poll=fn;},console});
 await Promise.resolve();
 return{connectionStates,remembered,settle:()=>new Promise(resolve=>setImmediate(resolve)),logs,nodes,events,replies,calls,menus,connections,profileTargets,saved,discoveries,poll:async ms=>{while(ms>0){const step=Math.min(ms,2000);now+=step;ms-=step;await poll();}},wake:async ms=>{now+=ms;await poll();},failDiscovery(error){discoveryError=error;},deferDiscovery(){deferredDiscovery=true;},finishDiscovery(){deferredDiscovery=false;finishDiscovery();},holdCleanup(){holdCleanup=true;},finishCleanup(){holdCleanup=false;finishCleanup();},connectionState(value){connectionState=value;},dropOnConnect(value){dropOnConnect=value;},partnerBusy(value){acquireAllowed=!value;},disconnect:()=>node('#disconnect').onclick(),failConnection(error){connectError=error;},failCleanup(error){closeError=error;},refuseInput(value){rejectInput=value;},command:(id,action)=>command({id,action}),emit:ev=>receive(ev),connect:()=>node('#usb').onclick(),connectBle:()=>node('#ble').onclick(),deferReload(){finish=true;},finishReload(){finish();},demo:()=>node('#demo').onclick()};
}

test('hidden settings can reload current source without reconnecting or disconnecting',async()=>{
 const f=await fixture();await f.connect();await f.command('tray','reload');
 assert.equal(f.calls.reload,1);assert.equal(f.calls.connect,1);assert.equal(f.calls.disconnect,0);assert.equal(f.calls.acquire,1);
 assert.equal(f.events.filter(e=>e.type==='snapshot').at(-1).snapshot.layers[0].labels[0],'B');
 assert.deepEqual(f.replies.at(-1),{id:'tray',error:undefined});
});

test('reload refuses demo and lock; a handoff during reload still closes and reports cancellation',async()=>{
 const f=await fixture();await f.connect();f.emit({type:'status',state:'locked',live:true});await f.command('locked','reload');
 assert.equal(f.calls.reload,0);assert.match(f.replies.at(-1).error,/接続/);
 f.emit({type:'status',state:'ready'});f.deferReload();const reloading=f.command('reload','reload');
 await f.command('duplicate','reload');assert.equal(f.calls.reload,1);assert.match(f.replies.at(-1).error,/再読み込み中/);
 await f.command('handoff','yield');assert.equal(f.calls.disconnect,1);f.finishReload();await reloading;
 assert.match(f.replies.find(x=>x.id==='reload').error,/再読み込み/);
 await f.demo();const before=f.calls.reload;await f.command('demo','reload');assert.equal(f.calls.reload,before);assert.match(f.replies.at(-1).error,/接続/);
});

test('manual menu switching reuses only registered targets and resumes from demo',async()=>{
 const f=await fixture();await f.connect();await f.connectBle();
 assert.deepEqual(f.connections,['usb:test','ble:test']);assert.equal(f.menus.at(-1).selected,'ble:test');
 await f.command('switch-a','switch:usb:test');assert.deepEqual(f.connections,['usb:test','ble:test','usb:test']);
 assert.equal(f.menus.at(-1).selected,'usb:test');assert.equal(f.menus.at(-1).busy,false);
 const count=f.calls.connect;await f.command('same','switch:usb:test');assert.equal(f.calls.connect,count);
 await f.command('bad','switch:missing');assert.equal(f.calls.connect,count);assert.match(f.replies.at(-1).error,/未登録/);
 await f.demo();await f.command('return','switch:ble:test');assert.equal(f.connections.at(-1),'ble:test');assert.equal(f.menus.at(-1).selected,'ble:test');
 assert.deepEqual(f.profileTargets,['usb:test','ble:test','usb:test',null,'ble:test']);
});


test('highlight filtering can change while locked and leaves layer following available',async()=>{
 const f=await fixture();await f.connect();
 const highlight=f.nodes.get('#highlight');highlight.checked=false;await highlight.onchange();
 assert.equal(f.calls.input,false);assert.equal(f.saved.at(-1).highlight,false);
 assert.notEqual(f.nodes.get('#follow').disabled,true);assert.equal(f.nodes.get('#follow').checked,true);
 f.emit({type:'status',state:'locked',live:true});assert.equal(highlight.disabled,false);
 f.emit({type:'status',state:'ready',live:false});assert.equal(highlight.disabled,false);
 highlight.checked=true;await highlight.onchange();assert.equal(f.calls.input,true);assert.equal(f.saved.at(-1).highlight,true);
});

test('failed connection returns controls to idle and can retry; uncertain cleanup keeps the lease',async()=>{
 const f=await fixture();f.failConnection(Error('Bluetooth接続がタイムアウトしました：DYA Studioを切断してください'));
 await f.connectBle();
 assert.equal(f.events.at(-1).state,'error');assert.match(f.events.at(-1).message,/DYA Studio/);
 assert.equal(f.menus.at(-1).busy,false);assert.equal(f.calls.release,1);
 f.failConnection(null);await f.connectBle();assert.equal(f.events.at(-1).state,'ready');
 f.failConnection(Error('接続タイムアウト'));f.failCleanup(Error('切断確認がタイムアウト'));
 await f.connect();assert.equal(f.menus.at(-1).busy,false);assert.equal(f.calls.release,1);
 assert.match(f.events.at(-1).message,/接続タイムアウト.*解放.*切断確認/);
});

test('reset recovery rediscovers only the selected target and keeps retrying until it returns',async()=>{
 const f=await fixture();await f.connectBle();f.emit({type:'status',state:'disconnected'});
 f.failDiscovery(Error('まだ起動中'));await f.poll(1999);assert.equal(f.discoveries.length,0);
 await f.poll(1);assert.deepEqual(f.discoveries,['ble:test']);assert.equal(f.calls.connect,1);
 assert.match(f.events.at(-1).message,/4秒後/);assert.equal(f.menus.at(-1).busy,false);
 await f.poll(3999);assert.equal(f.discoveries.length,1);await f.poll(1);assert.equal(f.discoveries.length,2);
 assert.match(f.events.at(-1).message,/8秒後/);
 f.failDiscovery(null);await f.poll(8000);assert.deepEqual(f.connections,['ble:test','ble:test']);
 assert.equal(f.events.at(-1).state,'ready');const attempts=f.discoveries.length;await f.poll(60000);assert.equal(f.discoveries.length,attempts);
});

test('a failed reconnect keeps retrying and a locked reconnect waits without looping',async()=>{
 const f=await fixture();await f.connectBle();f.emit({type:'status',state:'disconnected'});
 f.failConnection(Error('再接続失敗'));await f.poll(2000);assert.equal(f.calls.connect,2);assert.match(f.events.at(-1).message,/4秒後/);
 f.failConnection(null);f.connectionState('locked');await f.poll(4000);assert.equal(f.calls.connect,3);assert.equal(f.events.at(-1).state,'locked');
 await f.poll(60000);assert.equal(f.calls.connect,3);
});

test('manual failure does not retry automatically and disconnect/demo cancel reset recovery',async()=>{
 const f=await fixture();f.failConnection(Error('初回接続失敗'));await f.connectBle();await f.poll(60000);assert.equal(f.calls.connect,1);
 f.failConnection(null);await f.connectBle();f.emit({type:'status',state:'disconnected'});await f.disconnect();await f.poll(60000);assert.equal(f.discoveries.length,0);
 await f.connectBle();f.emit({type:'status',state:'disconnected'});await f.demo();await f.poll(60000);assert.equal(f.discoveries.length,0);
});

test('cancelling during rediscovery discards the result and never reconnects afterward',async()=>{
 const f=await fixture();await f.connectBle();f.emit({type:'status',state:'disconnected'});f.deferDiscovery();
 const attempt=f.poll(2000);while(!f.discoveries.length)await new Promise(resolve=>setImmediate(resolve));
 await f.demo();f.finishDiscovery();await attempt;assert.equal(f.calls.connect,1);assert.equal(f.events.at(-1).snapshot?.demo??f.events.some(e=>e.snapshot?.demo),true);
 await f.poll(60000);assert.equal(f.calls.connect,1);assert.equal(f.menus.at(-1).busy,false);
});

test('handoff cleanup never triggers a reconnect before release acknowledgement',async()=>{
 const f=await fixture();await f.connectBle();f.holdCleanup();const yielding=f.command('handoff','yield');
 while(f.calls.disconnect===0)await new Promise(resolve=>setImmediate(resolve));
 await f.poll(60000);assert.equal(f.calls.acquire,1);assert.equal(f.discoveries.length,0);
 f.finishCleanup();await yielding;await f.poll(2000);assert.equal(f.discoveries.length,1);assert.equal(f.calls.connect,2);
});

test('a reset at the end of connection establishment is recovered instead of losing the retry',async()=>{
 const f=await fixture();f.dropOnConnect(true);await f.connectBle();assert.equal(f.calls.connect,1);
 f.dropOnConnect(false);await f.poll(2000);assert.equal(f.calls.connect,2);assert.equal(f.events.at(-1).state,'ready');
});

test('reconnect waits while a partner app owns the connection and resumes after release',async()=>{
 const f=await fixture();await f.connectBle();await f.command('yield','yield');f.partnerBusy(true);
 assert.equal(f.profileTargets.at(-1),'ble:test');
 await f.poll(2000);await f.poll(2000);assert.equal(f.discoveries.length,0);assert.equal(f.calls.connect,1);
 f.partnerBusy(false);await f.poll(2000);assert.equal(f.discoveries.length,1);assert.equal(f.calls.connect,2);
});

test('switching targets or shutting down cancels recovery of the previous keyboard',async()=>{
 const f=await fixture();await f.connect();await f.connectBle();f.emit({type:'status',state:'disconnected'});
 await f.command('switch','switch:usb:test');await f.poll(60000);assert.deepEqual(f.connections,['usb:test','ble:test','usb:test']);
 f.emit({type:'status',state:'disconnected'});await f.command('quit','shutdown');await f.poll(60000);assert.equal(f.calls.connect,3);
});

test('PC sleep interruption refreshes the selected connection without manual reconnect',async()=>{
 const f=await fixture();await f.connectBle();await f.wake(120000);
 assert.equal(f.discoveries.length,1);assert.equal(f.calls.connect,2);assert.equal(f.events.at(-1).state,'ready');
 f.connectionState('locked');await f.wake(120000);assert.equal(f.calls.connect,3);assert.equal(f.events.at(-1).state,'locked');
 await f.disconnect();await f.wake(120000);assert.equal(f.calls.connect,3);
});

test('a locked source explicitly permitting read-only reload can refresh without an unlock',async()=>{
 const f=await fixture();await f.connect();f.emit({type:'status',state:'locked',canReload:true,live:false});
 await f.command('locked-read','reload');assert.equal(f.calls.reload,1);assert.equal(f.replies.at(-1).error,undefined);
});


test('settings show only valid connection actions and keep a first-time unlock wait connected',async()=>{
 const f=await fixture();assert.equal(f.calls.autoRegister,true);
 assert.equal(f.nodes.get('#disconnect').hidden,true);assert.equal(f.nodes.get('#reload').hidden,true);
 await f.connectBle();assert.equal(f.nodes.get('#disconnect').hidden,false);// Adding another keyboard stays available while connected (the cards replace 「接続先を変更」).
 assert.equal(f.nodes.get('#connect-options').hidden,false);
 f.emit({type:'status',state:'locked',canReload:true,input:{state:'needs_unlock',secure:true,registered:false}});
 assert.equal(f.nodes.get('#status').textContent,'接続済み');assert.match(f.nodes.get('#input-state').textContent,/Studioを解除/);assert.equal(f.calls.disconnect,0);
 await f.disconnect();assert.equal(f.nodes.get('#disconnect').hidden,true);
 await f.demo();assert.equal(f.nodes.get('#disconnect').hidden,true);assert.equal(f.nodes.get('#reload').hidden,true);
 assert.equal(f.nodes.get('#demo').textContent,'デモを終了');await f.demo();assert.equal(f.nodes.get('#status').textContent,'未接続');
});
test('diagnostics trace connection failures and recovery without recording key events',async()=>{
 const f=await fixture();await f.connectBle();const before=f.logs.length;
 f.emit({type:'key',position:12,pressed:true});assert.equal(f.logs.length,before);
 f.emit({type:'status',state:'disconnected'});assert.equal(f.nodes.get('#disconnect').textContent,'自動再接続をやめる');
 await f.poll(2000);assert.ok(f.logs.some(e=>e.action==='reconnect'));
 f.failConnection(Error('GATT準備がタイムアウト'));await f.connect();
 assert.ok(f.logs.some(e=>e.level==='error'&&e.message.includes('GATT')));
});


test('app startup restores a stable selected identity, without opening a picker',async()=>{
 const target={id:'ble:previous',profileKey:'ble:previous',name:'Previous',kind:'ble'};
 const f=await fixture({startup:Promise.resolve(target)});await f.settle();assert.deepEqual(f.discoveries,['ble:previous']);assert.deepEqual(f.connections,['ble:previous']);assert.equal(f.remembered.at(-1).id,'ble:previous');
});
test('a late startup lookup cannot replace a device chosen by the user',async()=>{
 let finish;const f=await fixture({startup:new Promise(resolve=>finish=resolve)});await f.connect();finish({id:'ble:previous',name:'Previous',kind:'ble'});await f.settle();assert.deepEqual(f.connections,['usb:test']);
});
test('update preparation stops communication until failure recovery, while retaining saved target',async()=>{
 const f=await fixture();await f.connectBle();const remembered=f.remembered.length;await f.command('prepare','prepare-update');assert.equal(f.remembered.length,remembered);assert.equal(f.calls.disconnect,1);await f.poll(60000);assert.equal(f.calls.connect,1);
 await f.command('resume','resume-update');await f.poll(2000);assert.equal(f.connections.at(-1),'ble:test');assert.equal(f.calls.connect,2);
 await f.command('quit','shutdown');assert.equal(f.remembered.at(-1).id,'ble:test');
});
test('explicit disconnect and demo opt out of next login reconnection',async()=>{
 const f=await fixture();await f.connectBle();await f.disconnect();assert.equal(f.remembered.at(-1),null);await f.connect();await f.demo();assert.equal(f.remembered.at(-1),null);
});


test('credential confirmation has a visible status while the keymap remains available',async()=>{
 const f=await fixture();await f.connectBle();f.emit({type:'status',state:'locked',canReload:true,input:{state:'credentials',secure:true}});assert.match(f.nodes.get('#input-state').textContent,/PCに保存した接続情報/);assert.equal(f.nodes.get('#status').textContent,'接続済み');assert.equal(f.nodes.get('#reload').hidden,false);
});

 test('firmware badge requires confirmed protocol metadata and disappears after disconnect',async()=>{
  const f=await fixture();await f.connectBle();assert.equal(f.nodes.get('#firmware').hidden,true);
  f.emit({type:'status',state:'locked',firmware:'ZMK'});assert.equal(f.nodes.get('#firmware').textContent,'ZMK');assert.equal(f.nodes.get('#firmware').hidden,false);
  await f.disconnect();assert.equal(f.nodes.get('#firmware').hidden,true);
 });

test('display connection toggle hides without history and reconnects the same keyboard after disconnect',async()=>{
 const f=await fixture();await f.settle();assert.equal(f.connectionStates.at(-1).visible,false);
 await f.connectBle();assert.equal(f.connectionStates.at(-1).connected,true);
 await f.command('cut','toggle-connection');assert.equal(f.connectionStates.at(-1).connected,false);assert.equal(f.connectionStates.at(-1).visible,true);
 await f.poll(60000);assert.equal(f.calls.connect,1);
 await f.command('back','toggle-connection');assert.equal(f.connections.at(-1),'ble:test');assert.equal(f.calls.connect,2);assert.equal(f.discoveries.at(-1),'ble:test');
});
test('saved previous target remains available without enabling startup reconnect',async()=>{
 const f=await fixture({previous:{id:'ble:remembered',profileKey:'ble:remembered',name:'Old',kind:'ble'}});await f.settle();assert.equal(f.calls.connect,0);assert.equal(f.connectionStates.at(-1).visible,true);
 await f.command('return','toggle-connection');assert.deepEqual(f.connections,['ble:remembered']);
});


test('display connection phase distinguishes reconnect wait and another app without periodic keymap reads',async()=>{
 const f=await fixture();await f.connectBle();assert.equal(f.connectionStates.at(-1).phase,'ready');
 await f.poll(60000);assert.equal(f.calls.reload,0);assert.equal(f.calls.connect,1);
 f.emit({type:'status',state:'disconnected'});assert.equal(f.connectionStates.at(-1).phase,'recovering');
 await f.poll(2000);assert.equal(f.connectionStates.at(-1).phase,'ready');
 await f.command('handoff','yield');assert.equal(f.connectionStates.at(-1).phase,'handoff');
 f.partnerBusy(true);await f.poll(2000);assert.equal(f.connectionStates.at(-1).phase,'handoff');
 f.partnerBusy(false);await f.poll(2000);assert.equal(f.connectionStates.at(-1).phase,'ready');
 await f.disconnect();assert.equal(f.connectionStates.at(-1).phase,'disconnected');
});

test('a keyboard from the saved list is in the menu and is looked up again when chosen',async()=>{
 const pro={id:'ble:pro',name:'Pro',profileKey:'ble:pro',kind:'ble'};
 const f=await fixture({known:[pro]});await f.settle();
 assert.ok(f.menus.at(-1).devices.some(d=>d.id==='ble:pro'));
 await f.connect();assert.deepEqual(f.connections,['usb:test']);
 await f.command('switch','switch:ble:pro');
 assert.deepEqual(f.discoveries,['ble:pro']);assert.equal(f.connections.at(-1),'ble:pro');assert.equal(f.menus.at(-1).selected,'ble:pro');
 assert.equal(f.replies.at(-1).error,undefined);
});

test('same-named keyboards show their serial end in the menu; a name the user gave is used',async()=>{
 const known=[{id:'ble:a',name:'LisM',profileKey:'ble:a',kind:'ble',serial:'00007FAA'},{id:'usb:b',name:'LisM',profileKey:'usb:b',kind:'usb',serial:'000012C4'},{id:'usb:c',name:'Pro',profileKey:'usb:c',kind:'usb',alias:'会社'}];
 const f=await fixture({known});await f.settle();
 const names=Object.fromEntries(f.menus.at(-1).devices.filter(d=>d.id!=='usb:test'&&d.id!=='ble:test').map(d=>[d.id,d.name]));
 assert.deepEqual(names,{'ble:a':'LisM #7FAA','usb:b':'LisM #12C4','usb:c':'会社'});
});

test('a USB keyboard with two ports tries the other one when the first does not answer, and keeps it',async()=>{
 const lism={id:'usb:COM3',name:'LisM',profileKey:'usb-serial:ABC',kind:'usb',ports:['usb:COM4']};
 const f=await fixture({known:[lism],failIds:['usb:COM3']});await f.settle();
 await f.command('switch','switch:usb:COM3');
 assert.deepEqual(f.discoveries,['usb:COM3']);assert.deepEqual(f.connections.slice(-2),['usb:COM3','usb:COM4']);
 assert.equal(f.replies.at(-1).error,undefined);assert.equal(f.remembered.at(-1).id,'usb:COM4');
 assert.equal(f.menus.at(-1).selected,'usb:COM4');assert.ok(!f.menus.at(-1).devices.some(d=>d.id==='usb:COM3'));
});
