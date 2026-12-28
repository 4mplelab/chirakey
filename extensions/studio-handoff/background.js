const HOST='works.simplelab.keymap_viewer.studio_bridge';
// Texts follow the browser's language: _locales/*/messages.json.
const t=(key,...values)=>chrome.i18n.getMessage(key,values);
// The ZMK settings apps handed the connection (the same sites as the manifest's content_scripts).
// DYA Studio only: 4mple Keeb Studio talks to Chirakey itself (a WebSocket on 127.0.0.1, see src-tauri/src/studio_ws.rs).
const ORIGINS=new Set(['https://studio.dya.cormoran.works']);
const clients=new Set(),pending=new Map();let nativePort=null,sequence=0;
function native(action,lease){
 if(!nativePort){
  const port=chrome.runtime.connectNative(HOST);nativePort=port;
  port.onMessage.addListener(response=>{const item=pending.get(response?.id);if(!item)return;clearTimeout(item.timer);pending.delete(response.id);response.ok?item.resolve():item.reject(Error(response.error||t('releaseUnconfirmed')));});
  port.onDisconnect.addListener(()=>{
   const reason=chrome.runtime.lastError?.message||t('hostClosed');if(nativePort===port)nativePort=null;
   for(const item of pending.values()){clearTimeout(item.timer);item.reject(Error(reason));}pending.clear();
   for(const client of clients){client.leases.clear();try{client.port.postMessage({type:'lost'});}catch{}}
   chrome.action.setBadgeText({text:'!'});chrome.action.setTitle({title:t('checkHost',reason)});
  });
 }
 const id=String(++sequence),port=nativePort;
 return new Promise((resolve,reject)=>{
  const timer=setTimeout(()=>{pending.delete(id);reject(Error(t('releaseTimeout')));},22000);
  pending.set(id,{resolve,reject,timer});
  try{port.postMessage({version:1,id,action,lease});}catch(error){clearTimeout(timer);pending.delete(id);reject(error);}
 });
}
function badge(){const count=[...clients].reduce((n,c)=>n+c.leases.size,0);chrome.action.setBadgeText({text:count?String(count):''});chrome.action.setTitle({title:t(count?'inUse':'idle')});}
chrome.runtime.onConnect.addListener(port=>{
 let origin;try{origin=new URL(port.sender?.url||'').origin;}catch{}
 if(port.name!=='studio-handoff-v1'||!ORIGINS.has(origin)||port.sender?.frameId!==0){port.disconnect();return;}
 const client={id:crypto.randomUUID(),port,closed:false,pending:0,leases:new Set(),queue:Promise.resolve()};clients.add(client);
 port.onMessage.addListener(message=>{
  if(message?.version!==1||!['acquire','release'].includes(message.action)||typeof message.id!=='string'||!/^[a-zA-Z0-9-]{1,64}$/.test(message.id)||typeof message.lease!=='string'||!/^[a-zA-Z0-9-]{1,96}$/.test(message.lease))return;
  if(client.pending>=32)return;client.pending++;
  client.queue=client.queue.catch(()=>{}).then(async()=>{
   const lease=client.id+'-'+message.lease;
   try{
    if(message.action==='acquire'){
     if(client.closed)throw Error(t('tabClosed'));
     await native('acquire',lease);client.leases.add(lease);
     if(client.closed){await native('release',lease);client.leases.delete(lease);return;}
    }else if(client.leases.has(lease)){await native('release',lease);client.leases.delete(lease);}
    badge();if(!client.closed)port.postMessage({id:message.id,ok:true});
   }catch(error){if(message.action==='acquire'&&nativePort){try{await native('release',lease);}catch{}}if(!client.closed)port.postMessage({id:message.id,ok:false,error:String(error.message||error)});}
   finally{client.pending--;}
  });
 });
 port.onDisconnect.addListener(()=>{
  client.closed=true;clients.delete(client);
  client.queue=client.queue.catch(()=>{}).then(async()=>{for(const lease of client.leases){try{await native('release',lease);}catch{}}client.leases.clear();badge();if(!clients.size&&nativePort){const port=nativePort;nativePort=null;port.disconnect();}});
 });
});
