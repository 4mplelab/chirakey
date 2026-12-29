import {test} from 'node:test';import assert from 'node:assert/strict';
// The pages as they run in the app, with a stand-in for its native side that starts in English.
const listeners={},writes=[];let saved={preference:'system',locale:'en'},refuse=false,callbacks=0;
class Node{constructor(attrs={},text=''){this.attrs=attrs;this.textContent=text;this.handlers={};}getAttribute(name){return this.attrs[name]??null;}setAttribute(name,value){this.attrs[name]=value;}addEventListener(name,fn){this.handlers[name]=fn;}}
const heading=new Node({'data-i18n':'language.heading'},'言語（Language）'),button=new Node({'data-i18n-title':'keymap.reload',title:'キーマップを再読み込み','data-i18n-aria-label':'keymap.reload','aria-label':'キーマップを再読み込み'}),name=new Node({'data-i18n':'language.label'},'表示する言語');
const field=new Node(),status=new Node(),nodes=[heading,button,name];
globalThis.document={documentElement:{lang:'ja'},querySelectorAll:selector=>nodes.filter(node=>node.getAttribute(selector.slice(1,-1))!==null),querySelector:selector=>({'#app-language':field,'#language-status':status})[selector]};
globalThis.window={__TAURI_INTERNALS__:{
 transformCallback(fn){const id=++callbacks;listeners[id]=fn;return id;},
 async invoke(command,args){
  if(command==='plugin:event|listen'){listeners[args.event]=listeners[args.handler];return 1;}
  if(command==='language_read')return{...saved};
  assert.equal(command,'language_write');writes.push(args.value);if(refuse)throw'一般設定を保存できません';
  saved={preference:args.value,locale:args.value==='ja'?'ja':'en'};return{...saved};
 }
}};
const i18n=await import('../apps/viewer/renderer/i18n-runtime.mjs');
const {presentation,normalizeStyle,comboLegend,profileName,initialProfiles}=await import('../apps/viewer/renderer/appearance.mjs');
const {catalogs}=await import('../apps/viewer/renderer/i18n.mjs');
const {en,ja}=catalogs,use=locale=>listeners['viewer:language']({payload:{preference:locale,locale}});

test('a page opens in the app language: texts, tooltips, accessible names and the document language',()=>{
 assert.equal(document.documentElement.lang,'en');assert.equal(heading.textContent,en['language.heading']);
 assert.equal(button.attrs.title,en['keymap.reload']);assert.equal(button.attrs['aria-label'],en['keymap.reload']);
});
test('a change reaches every window at once, including texts set by code',()=>{
 let keys=1,changes=0;const live=new Node();i18n.setText(live,()=>i18n.t('labels.count',{count:keys}));
 i18n.setText(name,()=>i18n.t('common.cancel'));const stop=i18n.onLanguageChange(()=>changes++);
 use('ja');assert.equal(document.documentElement.lang,'ja');assert.equal(heading.textContent,ja['language.heading']);assert.equal(live.textContent,i18n.t('labels.count',{count:1}));
 assert.equal(name.textContent,ja['common.cancel']);assert.equal(changes,1);
 use('ja');assert.equal(changes,1);
 use('en');assert.equal(name.textContent,en['common.cancel']);assert.equal(changes,2);stop();
 use('fr');assert.equal(document.documentElement.lang,'en');assert.equal(changes,2);use('en');
});
test('choosing a language saves it; a failed save explains itself and keeps the old choice',async()=>{
 await import('../apps/viewer/renderer/language-settings.mjs');assert.equal(field.value,'en');
 field.value='ja';await field.handlers.change();assert.deepEqual(writes,['ja']);assert.equal(i18n.currentLanguage().locale,'ja');assert.equal(field.value,'ja');
 refuse=true;field.value='en';await field.handlers.change();assert.equal(field.value,'ja');assert.equal(i18n.currentLanguage().locale,'ja');assert.equal(field.disabled,false);assert.equal(status.textContent,'一般設定を保存できません');
 refuse=false;use('en');
});
test('key labels written by the app follow the language; layer names and Japanese key names stay',()=>{
 const key=(legend,label=legend.tap)=>presentation({layers:[{id:0,name:'日本語レイヤー',labels:[label],legends:[legend]}]},0,0,normalizeStyle());
 const composite={kind:'tap-dance',name:'自分の動作',actions:[{label:'1回',tap:'Tab'},{label:'2回',tap:'Esc'}]};
 const legend={tap:'Tab / Esc',hold:'',shifted:'',kind:'custom',composite};
 const drawn=key(legend);assert.match(drawn.title,/1×: Tab \/ 2×: Esc/);assert.doesNotMatch(drawn.title,/回/);
 assert.equal(drawn.composite.actions[1].tap,'2×: Esc');assert.equal(composite.actions[1].label,'2回');
 assert.equal(key({tap:'変換',hold:'',shifted:'',kind:'normal'}).tap,'変換');
 assert.equal(comboLegend({tap:'Shift+'+ja['legend.mute'],category:'media'}).tap,'Shift+'+en['legend.mute']);
 assert.equal(comboLegend({tap:ja['legend.mute'],category:'normal'}).tap,ja['legend.mute']);
 use('ja');assert.match(key(legend).title,/1回：Tab/);use('en');
});
test('built-in preset names are translated only while the user has not renamed them',()=>{
 const [standard]=initialProfiles().profiles;assert.equal(standard.name,ja['presets.standard']);
 assert.equal(profileName(standard),en['presets.standard']);assert.equal(profileName({...standard,name:'仕事用'}),'仕事用');
 assert.equal(profileName({id:'copy-1',name:standard.name}),standard.name);
});
