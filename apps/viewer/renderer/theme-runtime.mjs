import {invoke} from '@tauri-apps/api/core';
import {listen} from '@tauri-apps/api/event';
import {resolvedTheme} from './theme.mjs';
const listeners=new Set(),media=window.matchMedia?.('(prefers-color-scheme: dark)')||{matches:false,addEventListener(){}};let preference='system',revision=0;
export function currentTheme(){return resolvedTheme(preference,media.matches);}
function apply(){if(document.documentElement)document.documentElement.dataset.theme=currentTheme();for(const callback of listeners)callback({preference,theme:currentTheme()});}
export function onThemeChange(callback){listeners.add(callback);callback({preference,theme:currentTheme()});return()=>listeners.delete(callback);}
export async function setAppTheme(value){await invoke('theme_write',{value});preference=value;apply();}
if(window.__TAURI_INTERNALS__){
await listen('viewer:theme',event=>{revision++;preference=event.payload;apply();});
media.addEventListener('change',apply);
const before=revision;
try{const value=await invoke('theme_read');if(before===revision)preference=value;}catch(error){console.error(error);}
}
apply();
