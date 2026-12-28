// Isolated world: only a bounded control message crosses into the extension.
(()=>{
 const REQUEST='keymap-viewer:handoff-request',RESPONSE='keymap-viewer:handoff-response',LOST='keymap-viewer:handoff-lost';
 // Read now: after the extension is reloaded, this page can no longer ask for it.
 const UNAVAILABLE=chrome.i18n.getMessage('reload');
 let port;
 function getPort(){if(port)return port;port=chrome.runtime.connect({name:'studio-handoff-v1'});
  const current=port;
  current.onMessage.addListener(data=>{if(data.type==='lost')window.postMessage({type:LOST},location.origin);else window.postMessage({...data,type:RESPONSE},location.origin);});
  current.onDisconnect.addListener(()=>{void chrome.runtime.lastError;if(port===current)port=null;window.postMessage({type:LOST},location.origin);});return current;
 }
 window.addEventListener('message',event=>{
  if(event.source!==window||event.origin!==location.origin)return;
  const data=event.data;
  if(data?.type!==REQUEST||data.version!==1||!['acquire','release'].includes(data.action)||typeof data.id!=='string'||data.id.length>64||typeof data.lease!=='string'||data.lease.length>96)return;
  try{getPort().postMessage({version:1,id:data.id,action:data.action,lease:data.lease});}
  catch{window.postMessage({type:RESPONSE,id:data.id,ok:false,error:UNAVAILABLE},location.origin);}
 });
})();
