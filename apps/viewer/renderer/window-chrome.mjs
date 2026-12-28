import {t,localize} from './i18n-runtime.mjs';
import {isSource} from './i18n.mjs';
/** Visual chrome only; connection and input permissions stay in settings. */
export function keymapOpacity(options={}){
 const value=Number.isFinite(options.keymap_opacity)?options.keymap_opacity:Number.isFinite(options.opacity)?options.opacity:.8;
 return Math.max(0,Math.min(1,value));
}
export function normalWindow(options={}){
 return options.window_mode==='normal'||((options.window_mode??'auto')==='auto'&&options.opacity>=1);
}
export function indicatorState({status,live,snapshot,options={},input,connectionPhase,message}){
 if(snapshot?.demo)return null;
 const state=(kind,key,detail)=>{const text=t(key);return{kind,text,label:detail?t('indicator.detail',{text,detail:localize(detail)}):t('indicator.openSettings',{text})};};
 if(connectionPhase==='handoff')return state('warning','indicator.handoff');
 if(connectionPhase==='recovering')return state('warning','status.recovering',message);
 if(status==='connecting'||connectionPhase==='connecting')return state('connecting','status.connecting');
 if(status==='error')return state('error','indicator.failed',message);
 if(['off','disconnected'].includes(status))return state('disconnected','status.disconnected');
 if(isSource(message,'source.keymap.reloadFailed'))return state('error','indicator.reloadFailed',message);
 if(!live&&(options.follow!==false||options.highlight!==false)){
  const stages={credentials:['warning','indicator.credentials'],registering:['connecting','indicator.registering'],authenticating:['connecting','indicator.authenticating'],needs_unlock:['warning','indicator.needsUnlock'],unsupported:['disconnected','indicator.unsupported'],revoked:['warning','indicator.revoked'],error:['error','indicator.error']};
  const [kind,key]=stages[input?.state]||(status==='locked'?['warning','indicator.needsUnlock']:['warning','indicator.waiting']);
  return state(kind,key,input?.message||message);
 }
 return null;
}
