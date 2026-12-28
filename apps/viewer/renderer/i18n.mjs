import en from '../../../locales/en.json' with {type:'json'};
import ja from '../../../locales/ja.json' with {type:'json'};
// Translation without any state or DOM, shared by every window and the tests. The catalogs are also compiled into
// the app (src-tauri/src/i18n.rs); see docs/localization.md.
export const catalogs={en,ja};
/** The language of the texts in the code: the app's native side and Keebline report their messages in it. */
export const SOURCE_LOCALE='ja';
/** Used for languages without a catalog, and for a message a catalog lacks. */
export const FALLBACK_LOCALE='en';
export const supportedLocale=value=>Object.hasOwn(catalogs,value)?value:FALLBACK_LOCALE;
const plurals=new Map();
function plural(locale,count){if(!plurals.has(locale))plurals.set(locale,new Intl.PluralRules(locale));return plurals.get(locale).select(count);}
/** The message `key` with its {placeholders} filled in. Values are inserted as they are: use the result as text, never as HTML. */
export function translate(locale,key,params={}){
 for(const name of [supportedLocale(locale),FALLBACK_LOCALE]){
  if(!Object.hasOwn(catalogs[name],key))continue;
  const entry=catalogs[name][key],text=typeof entry==='string'?entry:entry[plural(name,params.count)]??entry.other;
  return text.replace(/\{(\w+)\}/g,(whole,param)=>Object.hasOwn(params,param)?String(params[param]):whole);
 }
 return key;
}

const japanese=/[\u3040-\u30ff\u3400-\u9fff]/;
const escape=text=>text.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
// Source messages: the fixed ones by their text, the ones with {placeholders} as patterns, the most specific first.
const fixed=new Map(),patterns=[];
for(const [key,text]of Object.entries(catalogs[SOURCE_LOCALE])){
 if(!key.startsWith('source.'))continue;
 const parts=text.split(/\{(\w+)\}/);
 if(parts.length===1){fixed.set(text,key);continue;}
 const names=parts.filter((_,i)=>i%2),literal=parts.filter((_,i)=>i%2===0);
 patterns.push({key,names,size:literal.join('').length,regex:new RegExp(`^${literal.map(escape).join('([\\s\\S]*?)')}$`)});
}
patterns.sort((a,b)=>b.size-a.size);
// Placeholders that hold another message. A {step} or a {reason} has to be a known one, otherwise the pattern does not apply.
const nested=new Set(['step','reason','error','cleanup']),known=new Set(['step','reason']);
function findSource(text){
 if(fixed.has(text))return{key:fixed.get(text),params:{}};
 for(const {key,names,regex}of patterns){
  const match=regex.exec(text);if(!match)continue;
  const params=Object.fromEntries(names.map((name,i)=>[name,match[i+1]]));
  if(names.every(name=>!known.has(name)||findSource(params[name])))return{key,params};
 }
 return null;
}
/** Whether `text`, as reported by the native side or Keebline, is the message `key`. */
export const isSource=(text,key)=>typeof text==='string'&&findSource(text)?.key===key;
/** A message reported in the source language, in `locale`. Anything else (names, system errors) stays as it is. */
export function localizeSource(locale,text){
 text=String(text??'');
 if(supportedLocale(locale)===SOURCE_LOCALE||!japanese.test(text))return text;
 const found=findSource(text);if(!found)return text;
 const params=Object.fromEntries(Object.entries(found.params).map(([name,value])=>[name,nested.has(name)?localizeSource(locale,value):value]));
 return translate(locale,found.key,params);
}
