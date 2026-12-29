import {definitionIssues} from '../keebline/packages/api/display.mjs';
import {parseDisplayYaml,exportDisplayYaml,displayExample} from '../keebline/packages/zmk/display-config.mjs';
import {categories} from '../keebline/packages/render/display-model.mjs';
import {resolveStyle,setPaletteMode} from '../apps/viewer/renderer/theme.mjs';
import {importDrawerConfig,compileBinding,exportRuleYaml,parseRuleYaml,drawerPreview} from '../keebline/packages/zmk/drawer-config.mjs';
import {glyphPath} from '../keebline/packages/render/glyphs.mjs';
import {test} from 'node:test';import assert from 'node:assert/strict';import vm from 'node:vm';import fs from 'node:fs';
import {initialProfiles,normalizeProfiles,normalizeStyle,presentation,profileName} from '../apps/viewer/renderer/appearance.mjs';import {createProfileStore} from '../apps/viewer/renderer/profile-store.mjs';
import {createKey,paintKey,panelStyle} from '../keebline/packages/render/key-svg.mjs';
import {infoButton} from '../apps/viewer/renderer/popover.mjs';
import * as i18n from '../apps/viewer/renderer/i18n-runtime.mjs';
test('preferences can duplicate, customize, switch, delete and restore persisted profiles independently',async()=>{
 class Node{constructor(tag){this.tag=tag;this.children=[];this.attrs={};this.style={setProperty(){}};this.handlers={};}append(n){this.children.push(n);}replaceChildren(...nodes){this.children=nodes;}setAttribute(k,v){this.attrs[k]=v;}addEventListener(k,fn){this.handlers[k]=fn;}get selectedOptions(){return this.children.filter(n=>n.value===this.value);}showModal(){this.open=true;}close(){this.open=false;this.onclose?.();}remove(){this.removed=true;}}
 const page=new Node('page'),root=new Node('root'),conversion=new Node('conversion'),saved=[],timers=new Map();page.append(root);page.append(conversion);let timer=0,store,failWrite=false,layoutChanged;const layout={supported:true,name:'',characters:{},platform:'windows'};
 const doc={querySelector:selector=>selector==='#conversion-settings'?conversion:root,createElement:tag=>new Node(tag),createElementNS:(_ns,tag)=>new Node(tag)};
 // The SVG helper intentionally uses the real DOM boundary, with no webview or FW dependency.
 globalThis.document=doc;
 const find=(test,n=page)=>test(n)?n:n.children.map(c=>find(test,c)).find(Boolean);
 const all=(test,n=page)=>[...(test(n)?[n]:[]),...n.children.flatMap(c=>all(test,c))];
 const code=fs.readFileSync(new URL('../apps/viewer/renderer/appearance-settings.mjs',import.meta.url),'utf8').replace(/^import .*;\n/gm,'');
 const run=async raw=>{const profileStore=createProfileStore({read:async()=>raw,write:async v=>{if(failWrite)throw Error('テスト用の保存失敗');saved.push(JSON.parse(JSON.stringify(v)));},delay:0});await vm.runInNewContext(`(async()=>{${code}\n})()`,{...i18n,infoButton,currentLayout:()=>layout,onLayoutChange:fn=>{layoutChanged=fn;fn();},definitionIssues,parseDisplayYaml,exportDisplayYaml,displayExample,categories,resolveStyle,setPaletteMode,importDrawerConfig,compileBinding,exportRuleYaml,parseRuleYaml,drawerPreview,glyphPath,currentTheme:()=> 'light',onThemeChange:fn=>{fn({theme:'light',preference:'light'});},profileStore,document:doc,window:{viewer:{profiles:async()=>raw,saveProfiles:async v=>saved.push(JSON.parse(JSON.stringify(v)))}},normalizeProfiles,normalizeStyle,presentation,profileName,createKey,paintKey,panelStyle,structuredClone,crypto:{randomUUID:()=>`copy-${timer+1}`},setTimeout:fn=>{const id=++timer;timers.set(id,fn);return id;},clearTimeout:id=>timers.delete(id)});await profileStore.ready;return profileStore;};
 const flush=async()=>{await store.flush();for(const fn of timers.values())fn();timers.clear();for(let i=0;i<8;i++)await Promise.resolve();};
 try{
  store=await run(initialProfiles());
  const byLabel=(label,n=page)=>find(x=>x.attrs['aria-label']===label,n);
  assert.ok(find(n=>n.tag==='button'&&n.textContent==='通常のキー'));
  assert.ok(find(n=>n.tag==='button'&&n.textContent==='透過キーあり'));
  // Every design sub-tab is there, and 「全体」 opens first.
  for(const name of ['全体','キー','文字','透過キー','コンボ・複合動作','機能別の色','拡大と位置'])assert.ok(find(n=>n.attrs.role==='tab'&&n.textContent===name,root));
  assert.equal(find(n=>n.attrs.role==='tab'&&n.textContent==='全体',root).attrs['aria-selected'],'true');
  const os=byLabel('OS の入力配列に合わせる',conversion);assert.equal(os.type,'checkbox');assert.equal(os.attrs['aria-describedby'],'os-layout-state');
  assert.equal(os.disabled,false);assert.ok(find(n=>n.id==='os-layout-state'&&n.textContent.includes('確認を止め'),conversion));
  os.checked=true;os.handlers.input();await flush();assert.ok(find(n=>n.id==='os-layout-state'&&n.textContent.includes('確認しています'),conversion));
  layout.name='US';layoutChanged();assert.ok(find(n=>n.id==='os-layout-state'&&n.textContent==='今の入力配列：US（Windows）',conversion));
  os.checked=false;os.handlers.input();await flush();assert.ok(find(n=>n.id==='os-layout-state'&&n.textContent.includes('確認を止め'),conversion));
  // The order diagram: Shift+1 has no replacement, no rule and the OS layout is off, so the FW's name is used.
  const traces=()=>all(n=>n.className==='trace-steps',conversion),states=()=>traces().flatMap(l=>l.children).map(li=>li.attrs['data-state']);
  const result=i=>find(n=>n.className==='trace-result',traces()[0].children[i]).textContent;
  assert.deepEqual(states(),['skip','skip','skip','used']);assert.equal(result(3),'「Shift+1」で決まり');
  // A key with a hold part is traced twice (tap and hold); the settings themselves carry no per-key result.
  find(n=>n.tag==='button'&&n.textContent==='長押しのあるキー',conversion).onclick();assert.equal(traces().length,2);
  find(n=>n.tag==='button'&&n.textContent==='マウスのキー',conversion).onclick();assert.equal(traces().length,1);
  find(n=>n.tag==='button'&&n.textContent==='Shift+1',conversion).onclick();
  assert.equal(all(n=>n.className==='step-result',conversion).length,0);
  find(n=>n.tag==='button'&&n.textContent==='複製').onclick();await flush();
  assert.equal(all(n=>n.attrs['aria-label']?.includes('テーマに合わせる')).length,0);
  let palette=byLabel('配色');assert.equal(palette.value,'theme');assert.ok(all(n=>n.type==='color').every(n=>n.disabled));
  assert.equal(find(n=>n.className?.includes('lock-note'),root).hidden,true);
  palette.value='custom';palette.onchange();await flush();assert.ok(all(n=>n.type==='color').every(n=>!n.disabled));
  const background=byLabel('背景の色');background.value='#123456';background.handlers.input();await flush();
  assert.equal(saved.at(-1).profiles.find(p=>p.id===saved.at(-1).selected).style.customEdited,true);
  palette=byLabel('配色');palette.value='theme';palette.onchange();await flush();
  palette=byLabel('配色');palette.value='custom';palette.onchange();await flush();
  assert.equal(byLabel('背景の色').value,'#123456');
  const opacity=byLabel('背景の不透明度');
  assert.equal(Number(opacity.value),100);assert.equal(opacity.min,0);assert.equal(opacity.max,100);
  opacity.value='92';opacity.handlers.input();await flush();
  assert.equal(saved.at(-1).profiles.find(p=>p.id===saved.at(-1).selected).style.backgroundOpacity,.92);
  opacity.value='';opacity.handlers.input();await flush();assert.equal(saved.at(-1).profiles.find(p=>p.id===saved.at(-1).selected).style.backgroundOpacity,.92);
  const inherited=byLabel('下のレイヤーの文字の不透明度');assert.equal(Number(inherited.value),45);
  inherited.value='35';inherited.handlers.input();await flush();assert.equal(saved.at(-1).profiles.find(p=>p.id===saved.at(-1).selected).style.inheritedOpacity,.35);
  const x=byLabel('横の位置');assert.equal(Number(x.value),50);x.value='25';x.handlers.input();await flush();assert.equal(saved.at(-1).profiles.find(p=>p.id===saved.at(-1).selected).style.viewport.x,.25);
  const copyId=saved.at(-1).selected;assert.match(copyId,/copy-/);assert.equal(saved.at(-1).profiles.length,3);
  // Sizes are sliders with the value beside them, no unit.
  const size=byLabel('長押しの大きさ');assert.equal(size.type,'range');size.value='9';size.handlers.input();
  find(n=>n.tag==='button'&&n.textContent==='置き換えを追加').onclick();const row=find(n=>n.className==='replacement-row');const fields=all(n=>n.tag==='input',row);
  for(const [i,v]of ['⌘ / F','F','Alt','!'].entries()){fields[i].value=v;fields[i].onchange();}await flush();
  const editor=byLabel('変換ルールのYAML');
  editor.value='parse_config:\n  zmk_keycode_map:\n    EXCL: \'!\'\n';
  find(n=>n.tag==='button'&&n.textContent==='YAMLを保存').onclick();await flush();
  assert.equal(saved.at(-1).profiles.find(p=>p.id===copyId).style.rules[0].tap,'!');
  // Now ② decides Shift+1; turning the rules off keeps them and falls through to ④.
  assert.deepEqual(states(),['skip','used','unreached','unreached']);
  const rules=byLabel('変換ルールを使う',conversion);rules.checked=false;rules.handlers.input();await flush();
  assert.equal(saved.at(-1).profiles.find(p=>p.id===copyId).style.rulesEnabled,false);assert.equal(saved.at(-1).profiles.find(p=>p.id===copyId).style.rules.length,1);
  assert.deepEqual(states(),['skip','skip','skip','used']);assert.equal(result(1),'オフ → 次へ');
  rules.checked=true;rules.handlers.input();await flush();
  editor.value='parse_config:\n  zmk_keycode_map:\n    WRONG_CODE: x\n';
  find(n=>n.tag==='button'&&n.textContent==='YAMLを保存').onclick();await flush();
  assert.equal(saved.at(-1).profiles.find(p=>p.id===copyId).style.rules[0].tap,'!');
  const displayEditor=byLabel('コンボ・複合動作のYAML');
  displayEditor.value='combos: [{p: [0, 1], k: Esc}]';find(n=>n.tag==='button'&&n.textContent==='表示用YAMLを保存').onclick();await flush();
  assert.equal(saved.at(-1).profiles.find(p=>p.id===copyId).style.definitions.combos[0].key.tap,'Esc');
  displayEditor.value='combos: [{p: [0, 0], k: invalid}]';find(n=>n.tag==='button'&&n.textContent==='表示用YAMLを保存').onclick();await flush();
  assert.equal(saved.at(-1).profiles.find(p=>p.id===copyId).style.definitions.combos[0].key.tap,'Esc');
  const copy=saved.at(-1).profiles.find(p=>p.id===copyId);assert.equal(copy.style.hold.size,9);assert.deepEqual(copy.style.replacements,[{match:'⌘ / F',tap:'F',hold:'Alt',shifted:'!'}]);assert.equal(saved.at(-1).profiles[0].style.hold.size,12);
  let select=find(n=>n.attrs['aria-label']==='表示プリセット');select.value='symbols';select.onchange();await flush();assert.equal(saved.at(-1).selected,'symbols');
  store=await run(saved.at(-1));select=find(n=>n.attrs['aria-label']==='表示プリセット');assert.equal(select.value,'symbols');
  select.value=copyId;select.onchange();assert.equal(Number(find(n=>n.attrs['aria-label']==='背景の不透明度').value),92);find(n=>n.tag==='button'&&n.textContent==='削除…').onclick();const dialog=find(n=>n.tag==='dialog');assert.equal(dialog.open,true);find(n=>n.tag==='button'&&n.textContent==='削除する',dialog).onclick();await flush();assert.equal(saved.at(-1).profiles.length,2);assert.equal(saved.at(-1).selected,'standard');
  const feedback=all(n=>n.className==='hint settings-feedback');assert.ok(feedback.every(n=>n.hidden));
  failWrite=true;store.save();await assert.rejects(store.flush(),/保存失敗/);
  for(const panel of [root,conversion])assert.ok(find(n=>n.className==='hint settings-feedback'&&!n.hidden&&n.textContent.includes('保存できませんでした'),panel));
  failWrite=false;await flush();assert.ok(feedback.every(n=>n.hidden));
 }finally{delete globalThis.document;}
});
