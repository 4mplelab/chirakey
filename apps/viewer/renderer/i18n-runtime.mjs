import {invoke} from '@tauri-apps/api/core';
import {listen} from '@tauri-apps/api/event';
import {SOURCE_LOCALE,supportedLocale,translate,localizeSource} from './i18n.mjs';
// The language of this window. The app resolves it (src-tauri/src/i18n.rs) and tells every window about a change.
// Outside the app (tests) it is the language the pages are written in.
let language={preference:'system',locale:SOURCE_LOCALE},revision=0;
const listeners=new Set(),live=new Map();
export const currentLanguage=()=>language;
/** The message `key` in the current language. */
export const t=(key,params)=>translate(language.locale,key,params);
/** A message from the native side or Keebline (always reported in the source language) in the current language. */
export const localize=text=>localizeSource(language.locale,text);
export const errorText=error=>localize(error?.message||error);
/** Called after the language changed and the page's own texts were replaced. */
export function onLanguageChange(callback){listeners.add(callback);return()=>listeners.delete(callback);}
/** Text of a lasting element that follows the language: `make` runs now and after every change. */
export function setText(node,make){live.set(node,make);node.textContent=make();}
const attributes={'data-i18n-title':'title','data-i18n-aria-label':'aria-label'};
function translatePage(){
 const root=document.documentElement;if(root)root.lang=language.locale;
 for(const node of document.querySelectorAll?.('[data-i18n]')||[])if(!live.has(node))node.textContent=t(node.getAttribute('data-i18n'));
 for(const [marker,name]of Object.entries(attributes))for(const node of document.querySelectorAll?.(`[${marker}]`)||[])node.setAttribute(name,t(node.getAttribute(marker)));
}
function apply(value){
 const next={preference:value?.preference,locale:supportedLocale(value?.locale)};
 if(next.preference===language.preference&&next.locale===language.locale)return;
 language=next;
 translatePage();for(const [node,make]of live)node.textContent=make();for(const callback of listeners)callback(language);
}
/** Saves the preference ('system' or a catalog's language); every window follows. */
export async function setLanguage(value){const next=await invoke('language_write',{value});revision++;apply(next);}
if(globalThis.window?.__TAURI_INTERNALS__){
 await listen('viewer:language',event=>{revision++;apply(event.payload);});
 const before=revision;
 try{const value=await invoke('language_read');if(before===revision)apply(value);}catch(error){console.error(error);}
}
