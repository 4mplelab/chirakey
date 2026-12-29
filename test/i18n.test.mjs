import {test} from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';
import {catalogs,translate,supportedLocale,localizeSource,isSource} from '../apps/viewer/renderer/i18n.mjs';
import {stringLiterals} from './fixtures/string-literals.mjs';
const {en,ja}=catalogs,renderer='apps/viewer/renderer/',native='src-tauri/src/';
const read=file=>fs.readFileSync(file,'utf8'),files=(folder,type)=>fs.readdirSync(folder).filter(name=>name.endsWith(type)).map(name=>folder+name);
const japanese=/[\u3040-\u30ff\u3400-\u9fff]/;
const forms=entry=>typeof entry==='string'?{other:entry}:entry;
const placeholders=text=>[...new Set([...text.matchAll(/\{(\w+)\}/g)].map(match=>match[1]))].sort();

test('both catalogs have the same messages in the same order',()=>{
 assert.deepEqual(Object.keys(en),Object.keys(ja));
 for(const key of Object.keys(en))assert.match(key,/^[a-z][\w]*(\.[\w-]+)+$/);
});
test('every translation has text, the plural forms of its language and the same placeholders',()=>{
 for(const [locale,catalog]of Object.entries(catalogs))for(const [key,entry]of Object.entries(catalog)){
  if(typeof entry!=='string')assert.deepEqual(Object.keys(entry).sort(),[...new Intl.PluralRules(locale).resolvedOptions().pluralCategories].sort(),`${locale} ${key}`);
  const expected=placeholders(forms(ja[key]).other);
  for(const text of Object.values(forms(entry))){assert.ok(text.trim(),`${locale} ${key}`);assert.deepEqual(placeholders(text),expected,`${locale} ${key}`);}
 }
});
test('English texts contain no Japanese',()=>{
 // Readable for someone who opened the app in the wrong language.
 const allowed=new Set(['language.heading']);
 for(const [key,entry]of Object.entries(en))for(const text of Object.values(forms(entry)))if(!allowed.has(key))assert.doesNotMatch(text,japanese,key);
});
test('placeholders are inserted as plain text and never expanded again',()=>{
 assert.equal(translate('en','presets.copyName',{name:'<b>{name}</b>'}),en['presets.copyName'].replace('{name}',()=>'<b>{name}</b>'));
 assert.equal(translate('en','presets.copyName'),en['presets.copyName']);
 assert.notEqual(translate('en','labels.count',{count:1}),translate('en','labels.count',{count:2}).replace('2','1'));
});
test('unknown languages use English and unknown messages show their key',()=>{
 for(const value of ['fr','',null,undefined,'constructor','__proto__'])assert.equal(supportedLocale(value),'en');
 assert.equal(supportedLocale('ja'),'ja');
 assert.equal(translate('fr','common.cancel'),en['common.cancel']);
 assert.equal(translate('ja','no.such.message'),'no.such.message');assert.equal(translate('ja','toString'),'toString');
});
test('messages reported in Japanese are translated with their details, other text is kept',()=>{
 for(const key of Object.keys(ja).filter(key=>key.startsWith('source.'))){
  assert.equal(localizeSource('ja',ja[key]),ja[key]);
  if(!placeholders(ja[key]).length){assert.ok(isSource(ja[key],key)||Object.keys(ja).some(other=>other!==key&&ja[other]===ja[key]),key);assert.equal(localizeSource('en',ja[key]),en[key],key);}
 }
 for(const text of ['自宅のキーボード','自宅: 仕事','Access denied','',null])assert.equal(localizeSource('en',text),String(text??''));
});

test('the pages carry the Japanese catalog text, so nothing changes when they are first drawn',()=>{
 for(const file of files(renderer,'.html')){
  const html=read(file).replace(/<!--[\s\S]*?-->/g,'');
  const marked=/<(\w+)([^>]*\sdata-i18n="([^"]+)"[^>]*)>([^<]*)<\/\1>/g;
  for(const [,,,key,text]of html.matchAll(marked))assert.equal(text,ja[key],`${file} ${key}`);
  assert.equal([...html.matchAll(marked)].length,[...html.matchAll(/\sdata-i18n="/g)].length,`${file}: data-i18n replaces the whole content of an element`);
  let rest=html.replace(marked,'');
  for(const [marker,name]of [['data-i18n-title','title'],['data-i18n-aria-label','aria-label']])rest=rest.replace(/<[^>]+>/g,tag=>{
   const key=new RegExp(`\\s${marker}="([^"]+)"`).exec(tag)?.[1];if(!key)return tag;
   const value=new RegExp(`\\s${name}="([^"]*)"`).exec(tag);assert.equal(value?.[1],ja[key],`${file} ${key}`);return tag.replace(value[0],'');
  });
  // The names of the languages are the same in every language.
  assert.doesNotMatch(rest.replace('>日本語<','><'),japanese,`${file}: Japanese text without a data-i18n marker`);
 }
});
// Names saved in the settings file by earlier versions. They are compared, and shown through presets.*.
const savedNames=new Set(['LisM・記号','ダーク','ライト','標準','標準（旧ライト）','記号表示','記号表示（US）']);
const shape=text=>text.replace(/\{\w*\}/g,'{}');
const reported=new Set(Object.entries(ja).filter(([key])=>key.startsWith('source.')).map(([,text])=>shape(text)));
// native-source.mjs reports to Keebline, so its messages are in the source language too.
test('the settings, keymap and update windows contain no untranslated text',()=>{
 for(const file of files(renderer,'.mjs'))for(const {line,text}of stringLiterals(read(file)))
  assert.ok(!japanese.test(text)||savedNames.has(text)||(file.endsWith('/native-source.mjs')&&reported.has(shape(text))),`${file}:${line}: move "${text}" to locales/*.json`);
});
// Keebline modules the app does not use.
const unusedModules=new Set(['browser-session.mjs','editor.mjs','settings.mjs','zeroshift.mjs']);
// Texts of Keebline that are not messages, and where the app replaces them.
const mapped=new Set([
 ...Object.entries(ja).filter(([key])=>/^(category|legend)\./.test(key)).map(([,text])=>shape(text)), // appearance.mjs and the settings
 'デモ','架空の24キー配列', // the demo's names: control.mjs and overlay.mjs show demo.* and status.demo
 'コンボ：キー {} ／ {}', // the combo's tooltip: overlay.mjs sets its own
 '{}キーマップを表示中。操作の表示にはキーボード側でStudioを解除してください。','保存済み','取得した', // source.keymap.savedLocked and loadedLocked
 'タイムアウト', // compared, not shown
 'ろ','かな/カナ','変換','無変換','かな','英数', // what is printed on Japanese keys
]);
test('every message of the native side and Keebline has a translation',()=>{
 const known=new Set([...reported,...mapped]);
 const withoutTests=source=>source.replace(/^( *)#\[cfg\(test\)\]\n\1mod \w+ \{\n[\s\S]*?\n\1\}$/gm,'');
 const code=[
  ...files(native,'.rs').map(file=>[file,withoutTests(read(file)),true]),
  ...['api','render','zmk'].flatMap(name=>files(`keebline/packages/${name}/`,'.mjs')).filter(file=>!unusedModules.has(path.basename(file))).map(file=>[file,read(file),false]),
 ];
 const missing=[];
 for(const [file,source,rust]of code)for(const {line,text}of stringLiterals(source,rust))if(japanese.test(text)&&!known.has(shape(text)))missing.push(`${file}:${line}: ${text}`);
 assert.deepEqual(missing,[]);
});
test('used messages exist and existing messages are used',()=>{
 const sources=[...files(renderer,'.mjs').filter(file=>!/\/i18n(-runtime)?\.mjs$/.test(file)).map(file=>stringLiterals(read(file))),...files(native,'.rs').map(file=>stringLiterals(read(file),true))].flat().map(item=>item.text);
 const used=new Set([...sources,...files(renderer,'.html').flatMap(file=>[...read(file).matchAll(/data-i18n[\w-]*="([^"]+)"/g)].map(match=>match[1]))]);
 const groups=new Set(Object.keys(ja).map(key=>key.split('.')[0]));
 for(const text of used)if(/^[a-z]+\.[a-zA-Z]\w*$/.test(text)&&groups.has(text.split('.')[0])&&!/\.(json|mjs|html|css|rs)$/.test(text))assert.ok(Object.hasOwn(ja,text),`${text} is not in locales/*.json`);
 // `category.${name}` and the like use a whole group.
 const prefixes=[...used].filter(text=>/^[a-z]+\.\w*\{\}$/.test(text)).map(text=>text.slice(0,-2));
 const unused=Object.keys(ja).filter(key=>!key.startsWith('source.')&&!used.has(key)&&!prefixes.some(prefix=>key.startsWith(prefix)));
 assert.deepEqual(unused,[]);
});
