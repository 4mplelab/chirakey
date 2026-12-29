import {invoke} from '@tauri-apps/api/core';
import {listen} from '@tauri-apps/api/event';
import {t} from './i18n-runtime.mjs';
let layout={supported:false,name:'',characters:{}},revision=0;
const callbacks=new Set();
export const currentLayout=()=>layout;
export function onLayoutChange(callback){callbacks.add(callback);callback(layout);return()=>callbacks.delete(callback);}
function apply(value){if(!value||typeof value.supported!=='boolean'||typeof value.name!=='string'||!value.characters||typeof value.characters!=='object')return;layout=value;for(const cb of callbacks)cb(layout);}
if(window.__TAURI_INTERNALS__){
 await listen('keyboard:layout',event=>{revision++;apply(event.payload);});
 const before=revision;try{const value=await invoke('keyboard_layout_read');if(before===revision)apply(value);}catch(error){console.error(error);}
}

// Only the main view binds the active preset; overlay views just consume tables.
let requestedEnabled,monitorQueue=Promise.resolve();
export function setLayoutEnabled(value){
 if(!window.__TAURI_INTERNALS__||layout.platform!=='windows')return Promise.resolve();
 const enabled=!!value;
 if(requestedEnabled===enabled)return monitorQueue;
 requestedEnabled=enabled;
 const task=monitorQueue.catch(()=>{}).then(()=>invoke('keyboard_layout_set_enabled',{enabled}));
 monitorQueue=task.catch(error=>{if(requestedEnabled===enabled)requestedEnabled=undefined;throw error;});
 return monitorQueue;
}
export function watchLayoutPreference(store){
 return store.subscribe(({data})=>{
  if(!data)return;
  const style=data.profiles.find(profile=>profile.id===data.selected)?.style;
  void setLayoutEnabled(style?.useSystemLayout===true).catch(error=>console.error(t('log.layoutSwitch'),error));
 });
}
