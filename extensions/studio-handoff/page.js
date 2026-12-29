// Runs only on the ZMK settings app in the manifest (DYA Studio; 4mple Keeb Studio hands off by itself), before their scripts. No key data, RPCs or credentials
// are inspected. The Web Bluetooth picker still runs in the user's gesture.
(()=>{
 'use strict';
 const REQUEST='keymap-viewer:handoff-request',RESPONSE='keymap-viewer:handoff-response',LOST='keymap-viewer:handoff-lost';
 // This script runs in the page's world, without chrome.i18n.
 const TEXT=/^ja\b/i.test(navigator.language||'')?{
  timeout:'Chirakeyとの連携がタイムアウトしました。拡張と連携部品を確認してください。',unavailable:'Viewer連携部品に接続できません。',cancelled:'接続が取り消されました'
 }:{
  timeout:'The handoff with Chirakey timed out. Check the extension and the Chirakey helper.',unavailable:'Could not reach the Chirakey helper.',cancelled:'The connection was cancelled'
 };
 const waiting=new Map(),active=new Set(),gattStates=new WeakMap(),serialStates=new WeakMap();
 function request(action,lease){
  const id=crypto.randomUUID();
  return new Promise((resolve,reject)=>{
   const timer=setTimeout(()=>{waiting.delete(id);reject(Error(TEXT.timeout));},25000);
   waiting.set(id,{resolve,reject,timer});window.postMessage({type:REQUEST,version:1,id,action,lease},location.origin);
  });
 }
 window.addEventListener('message',event=>{
  if(event.source!==window||event.origin!==location.origin)return;
  const data=event.data;if(data?.type===LOST){for(const state of active)state.close();return;}
  if(data?.type!==RESPONSE)return;const pending=waiting.get(data.id);if(!pending)return;
  clearTimeout(pending.timer);waiting.delete(data.id);data.ok?pending.resolve():pending.reject(Error(data.error||TEXT.unavailable));
 });
 function release(state){if(state.released)return;state.released=true;active.delete(state);void request('release',state.lease).catch(()=>{});}
 function patch(proto,name,method){if(!proto)return;const descriptor=Object.getOwnPropertyDescriptor(proto,name);if(!descriptor||typeof descriptor.value!=='function')return;Object.defineProperty(proto,name,{...descriptor,value:method(descriptor.value)});}
 if(typeof BluetoothRemoteGATTServer!=='undefined'){
  const proto=BluetoothRemoteGATTServer.prototype,disconnect=proto.disconnect;
  patch(proto,'connect',original=>function(...args){
   const old=gattStates.get(this);if(old&&!old.released)return old.promise;
   const server=this,state={lease:crypto.randomUUID(),released:false,close:()=>{try{disconnect.call(server);}finally{release(state);}}};
   gattStates.set(server,state);active.add(state);
   const lost=()=>release(state);server.device.addEventListener('gattserverdisconnected',lost,{once:true});
   state.promise=(async()=>{
    try{await request('acquire',state.lease);if(state.released)throw Error(TEXT.cancelled);return await original.apply(server,args);}
    catch(error){server.device.removeEventListener('gattserverdisconnected',lost);release(state);throw error;}
   })();return state.promise;
  });
  patch(proto,'disconnect',original=>function(...args){const result=original.apply(this,args);const state=gattStates.get(this);if(state)release(state);return result;});
 }
 if(typeof SerialPort!=='undefined'){
  const proto=SerialPort.prototype,close=proto.close;
  patch(proto,'open',original=>function(...args){
   const port=this,old=serialStates.get(port);if(old&&!old.released)return old.promise;
   const state={lease:crypto.randomUUID(),released:false,close:()=>{void close.call(port).then(()=>release(state)).catch(()=>{});}};
   serialStates.set(port,state);active.add(state);
   state.promise=(async()=>{try{await request('acquire',state.lease);if(state.released)throw Error(TEXT.cancelled);return await original.apply(port,args);}catch(error){release(state);throw error;}})();return state.promise;
  });
  patch(proto,'close',original=>async function(...args){const result=await original.apply(this,args);const state=serialStates.get(this);if(state)release(state);return result;});
  navigator.serial?.addEventListener('disconnect',event=>{const state=serialStates.get(event.target);if(state)release(state);});
 }
 window.addEventListener('pagehide',()=>{for(const state of [...active])state.close();});
})();
