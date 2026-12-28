import {normalizeProfiles,initialProfiles} from './appearance.mjs';
import {t} from './i18n-runtime.mjs';
import {displayDefinitions} from '@4mplelab/keebline/display';

/**
 * Shared preferences state for the connection controller and settings window. Listeners get the save state as
 * {state:'loading'|'saving'|'saved'|'error',key,error}: `key` is the message to show, if there is one.
 */
export function createProfileStore({read,write,delay=200}){
 let data=null,target=null,timer=null,queue=Promise.resolve(),targetRevision=0,lastStatus={state:'loading',key:'presets.loading'};
 const listeners=new Set();
 const current=()=>data.profiles.find(p=>p.id===data.selected);
 // A keyboard seen over USB and BLE has one entry: its key is the keyboard's serial (zmk-serial:…) and the
 // connection keys it was reached by are kept as aliases.
 const find=key=>data.bindings.find(b=>b.key===key||b.aliases?.includes(key));
 const hasDefinitions=value=>value.combos.length||value.keys.length||Object.keys(value.behaviors).length;
 const effectiveDefinitions=()=>target?data.bindings.find(b=>b.key===target.key)?.definitions||displayDefinitions():current().style.definitions;
 const notify=(render=false,status=lastStatus)=>{lastStatus=status;for(const listener of listeners)listener({data,target,render,status});};
 function remember(adopt=false){
  if(!target){data.activeKey=null;return;}
  const entry=data.bindings.find(b=>b.key===target.key);
  let binding=entry;
  if(binding)binding.profileId=data.selected;
  else{if(data.bindings.length>=256)throw Error(t('presets.tooManyKeyboards'));binding={key:target.key,profileId:data.selected};data.bindings.push(binding);}
  // Adopt an explicitly selected legacy preset once; never borrow another keyboard's definitions.
  if(adopt&&binding.definitions===undefined&&hasDefinitions(current().style.definitions))binding.definitions=displayDefinitions(current().style.definitions);
  data.activeKey=target.key;
 }
 function flush(){
  clearTimeout(timer);timer=null;
  const value=normalizeProfiles(data);
  const task=queue.catch(()=>{}).then(()=>write(value));queue=task;
  return task.then(()=>notify(false,{state:'saved'}),error=>{notify(false,{state:'error',key:'presets.saveError',error});throw error;});
 }
 function save(){clearTimeout(timer);notify(false,{state:'saving',key:'presets.saving'});timer=setTimeout(()=>{void flush().catch(()=>{});},delay);}
 const ready=(async()=>{
  try{const raw=await read();if(raw?.loadError)throw Error(raw.loadError);data=normalizeProfiles(raw);notify(true,{state:'saved'});if(raw==null||raw.version!==data.version||raw.profiles.some((p,i)=>p.name!==data.profiles[i].name))await flush();}
  catch(error){notify(false,{state:'error',key:'presets.loadError',error});throw error;}
 })();
 // Both consumers surface the error in the settings UI; do not create an unhandled rejection while hidden.
 void ready.catch(()=>{});
 return{
  ready,setViewport(value){if(!data)return;const style=current().style;style.viewport={...value};notify(true);save();},get data(){return data;},get target(){return target;},get status(){return lastStatus;},get definitions(){return effectiveDefinitions();},save,flush,
  setDefinitions(value){const definitions=displayDefinitions(value);if(target){remember();data.bindings.find(b=>b.key===target.key).definitions=definitions;}else current().style.definitions=definitions;notify(false);save();},
  subscribe(listener){listeners.add(listener);listener({data,target,render:!!data,status:lastStatus});return()=>listeners.delete(listener);},
  async setTarget(value){
   const revision=++targetRevision;await ready;if(revision!==targetRevision)return;
   const given=value?.profileKey||value?.id;
   if(value&&(typeof given!=='string'||!given.length||given.length>512))throw Error(t('source.profiles.keyboardId'));
   const key=value?find(given)?.key||given:given;
   if((target?.key||null)===(key||null)&&data.activeKey===(key||null))return;
   target=value?{key,name:String(value.name||t('connection.fallbackName')).slice(0,96)}:null;data.activeKey=target?.key||null;
   if(target){const saved=data.bindings.find(b=>b.key===target.key);if(saved)data.selected=saved.profileId;remember(!!saved);}
   notify(true);await flush();
  },
  /**
   * The keyboard's serial (Snapshot.deviceId) is known once connected: the entry for this connection joins the
   * keyboard's entry, so USB and BLE share the display definitions (combos and the like) and the preset.
   */
  async identify(deviceId){
   await ready;
   if(!target||typeof deviceId!=='string'||!/^[0-9A-F]{1,64}$/.test(deviceId))return;
   const id=`zmk-serial:${deviceId}`;if(target.key===id)return;
   const own=data.bindings.find(b=>b.key===target.key);let shared=data.bindings.find(b=>b.key===id);
   if(!shared){shared={key:id,profileId:own?.profileId??data.selected};data.bindings.push(shared);}
   if(own&&own!==shared){
    if(shared.definitions===undefined&&own.definitions!==undefined)shared.definitions=own.definitions;
    data.bindings=data.bindings.filter(b=>b!==own);
   }
   shared.aliases=[...new Set([...(shared.aliases||[]),target.key,...(own?.aliases||[])])].filter(a=>a!==id).slice(-8);
   target={...target,key:id};data.activeKey=id;data.selected=shared.profileId;
   notify(true);await flush();
  },
  choose(id){
   if(!data.profiles.some(p=>p.id===id))throw Error(t('presets.missing'));
   data.selected=id;remember(true);notify(true);save();
  },
  /** Back to the built-in look and conversion rules (a preset made by the user starts again from 標準). */
  async resetProfile(id){
   await ready;const profile=data.profiles.find(p=>p.id===id);if(!profile)throw Error(t('presets.missing'));
   // 'lism' is the old id of 記号表示（US）.
   const initial=initialProfiles().profiles,builtin=initial.find(p=>p.id===(id==='lism'?'symbols':id)),base=builtin||initial[0];
   profile.style=base.style;if(builtin)profile.name=base.name;
   notify(true);await flush();
  },
  /**
   * Every preset back to the initial ones. keepDefinitions keeps each keyboard's display definitions
   * (combos and the like), pointing it at the initial preset; otherwise the keyboards are forgotten too.
   */
  async resetAll({keepDefinitions}){
   await ready;const next=initialProfiles();
   if(keepDefinitions)next.bindings=data.bindings.filter(b=>b.definitions!==undefined).map(b=>({...b,profileId:next.selected}));
   target=null;data=next;notify(true);await flush();
  },
  remove(id){
   if(data.profiles.length<=1)return;
   data.profiles=data.profiles.filter(p=>p.id!==id);
   const fallback=data.profiles[0].id;
   for(const b of data.bindings)if(b.profileId===id)b.profileId=fallback;
   if(data.selected===id)data.selected=fallback;
   notify(true);save();
  }
 };
}
