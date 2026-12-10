import {invoke,Channel} from '@tauri-apps/api/core';
import {createStudioSession} from '@4mplelab/keebline-zmk/studio-session';
import {refreshedTarget} from './target-selection.mjs';
export const selectTarget=kind=>window.viewer.pick(kind);
export async function refreshNativeTarget(previous){
 const device=await invoke('recover_device',{device:previous,kind:previous.kind});
 return refreshedTarget(previous,[device]);
}
export async function openNativeSession(target,onBattery=()=>{}){
 let input,ended=false,id,closePromise,connectionId=0,nativeStop;const counters={rxBytes:0,txBytes:0,rxChunks:0,txChunks:0};
 const diagnostics=value=>{void window.viewer.log?.({...value,...counters,connectionId})?.catch(console.error);};
 const abortController=new AbortController();
 const readable=new ReadableStream({start(controller){input=controller;}});
 const channel=new Channel();channel.onmessage=message=>{if(ended)return;if(message.type==='battery'){onBattery(message.battery);}else if(message.type==='data'){counters.rxBytes+=message.data.length;counters.rxChunks++;try{input.enqueue(new Uint8Array(message.data));}catch{ended=true;}}else if(message.type==='closed'){ended=true;try{input.close();}catch{/* already errored by a timeout */}}};
 const close=()=>{if(!closePromise)closePromise=(async()=>{try{await nativeStop?.();}finally{await invoke('close_transport',{id:id||null});}})().finally(()=>{if(!ended){ended=true;try{input.close();}catch{}}});return closePromise;};
 try{const connected=await invoke('open_transport',{id:target.id,onData:channel});id=connected.id;connectionId=connected.connectionId||0;
  const session=await createStudioSession({label:connected.label,readable,writable:new WritableStream({write:async bytes=>{await invoke('write_transport',{id,data:Array.from(bytes)});counters.txBytes+=bytes.length;counters.txChunks++;}}),abortController,close,diagnostics});
  const targetKey=target.profileKey||target.id;
  session.security=(action,data=[],packet={})=>invoke('secure_action',{command:{target:targetKey,action,data:Array.from(data),sessionId:packet.sessionId||0,counter:packet.counter||0}});
  session.nativeInput={async start({secure,modern,passive,onSignal}){
   const signals=new Channel();let stopped=false;signals.onmessage=value=>{if(!stopped&&value.connectionId===connectionId)onSignal(value.kind);};
   await invoke('native_input_start',{value:{connectionId,target:targetKey,subsystemIndex:session.find('zmk__input_stream').index,secure,modern,passive},onSignal:signals});
   const stop=async()=>{if(stopped)return;stopped=true;await invoke('native_input_stop',{connectionId});};nativeStop=stop;
   return {state:value=>invoke('native_input_state',{connectionId,value:value?{...value,pressed:Array.from(value.pressed||[])}:null}),retry:()=>invoke('native_input_retry',{connectionId}),stop};
  }};
  return session;
 }catch(error){diagnostics({phase:'transport',action:'open-failed',level:'error',message:String(error.message||error)});try{await close();}catch(cleanup){diagnostics({phase:'transport',action:'open-cleanup-failed',level:'error',message:String(cleanup.message||cleanup)});throw Error(`${error.message||error} ／ 接続の後始末：${cleanup.message||cleanup}`);}throw error;}
}
