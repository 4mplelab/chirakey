import {bindViewControls,settingsAnchor} from '../apps/viewer/renderer/view-controls.mjs';
import {test} from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import vm from 'node:vm';
import {normalWindow,indicatorState,keymapOpacity} from '../apps/viewer/renderer/window-chrome.mjs';
import * as i18n from '../apps/viewer/renderer/i18n-runtime.mjs';
test('keymap opacity follows the background until explicitly separated',()=>{
 assert.equal(keymapOpacity({opacity:.3}),.3);
 assert.equal(keymapOpacity({opacity:.3,keymap_opacity:null}),.3);
 assert.equal(keymapOpacity({opacity:0,keymap_opacity:1}),1);
 assert.equal(keymapOpacity({opacity:1,keymap_opacity:0}),0);
 assert.equal(keymapOpacity({opacity:.4,keymap_opacity:NaN}),.4);
 assert.equal(keymapOpacity({keymap_opacity:2}),1);
});
test('healthy display needs no lock/status text; only actionable missing updates are indicated',()=>{
 const snapshot={demo:false};
 for(const status of ['ready','locked'])assert.equal(indicatorState({status,live:true,snapshot,options:{follow:true,highlight:true}}),null);
 assert.equal(indicatorState({status:'locked',live:false,snapshot,options:{follow:false,highlight:false}}),null);
 assert.equal(indicatorState({status:'locked',live:false,snapshot,options:{follow:true}}).kind,'warning');
 assert.equal(indicatorState({status:'disconnected',live:false,snapshot}).kind,'disconnected');
 assert.equal(indicatorState({status:'connecting',live:false,snapshot}).kind,'connecting');
 assert.equal(indicatorState({status:'error',live:false,snapshot}).kind,'error');
 assert.equal(indicatorState({status:'locked',live:false,snapshot:{demo:true}}),null);
 assert.equal(normalWindow({opacity:1}),true);assert.equal(normalWindow({opacity:.99}),false);
 assert.equal(normalWindow({window_mode:'overlay',opacity:1}),false);assert.equal(normalWindow({window_mode:'normal',opacity:.3}),true);
});
test('gear opens settings; separate resize control is available only for overlays',async()=>{
 const events={},calls=[],nodes=new Map();let normal;
 const node=id=>{if(!nodes.has(id))nodes.set(id,{handlers:{},classList:{toggle(){}},setAttribute(key,value){this[key]=value;},addEventListener(event,fn){this.handlers[event]=fn;}});return nodes.get(id);};
 const document={querySelector:node,documentElement:{},body:{style:{},classList:{toggle(_name,value){normal=value;}}}};
 const source=fs.readFileSync(new URL('../apps/viewer/renderer/gear.mjs',import.meta.url),'utf8').replace(/^import .*;\n/gm,'');
 await vm.runInNewContext(`(async()=>{${source}})()`,{...i18n,bindViewControls,keymapOpacity,document,normalizeStyle:()=>({}),resolveStyle:()=>({}),applyChrome(){},currentTheme:()=> 'dark',onThemeChange(){},invoke:async name=>{calls.push(name);},listen:async(name,handler)=>{events[name]=handler;}});
 events['viewer:gear']({payload:{normal:true,editing:false}});assert.equal(normal,true);assert.equal(node('#adjust').hidden,true);
 await node('#gear').handlers.click();assert.equal(calls.at(-1),'open_settings');assert.equal(calls.includes('gear_toggle'),false);
 events['viewer:gear']({payload:{normal:false,editing:false}});assert.equal(node('#adjust').hidden,false);
 await node('#adjust').handlers.click();assert.equal(calls.at(-1),'gear_toggle');
 events['viewer:gear']({payload:{normal:false,editing:true}});assert.equal(node('#adjust')['aria-pressed'],'true');assert.match(node('#adjust').title,/終了/);
 events['viewer:gear']({payload:{normal:false,editing:false,options:{opacity:.2,keymap_opacity:.9}}});assert.equal(document.body.style.opacity,'0.9');assert.match(node('#adjust').title,/移動/);
});

test('settings anchor uses the clicked button position independently of display DPI',async()=>{
 const button={ownerDocument:{defaultView:{innerWidth:1000,innerHeight:500}},getBoundingClientRect:()=>({left:950,top:10,width:28,height:28})};
 assert.deepEqual(settingsAnchor(button),{x:.964,y:.048});
 const handlers={},gear={...button,addEventListener:(event,fn)=>handlers[event]=fn};
 const passive={addEventListener(){},classList:{toggle(){}},setAttribute(){}};
 let anchor;
 bindViewControls({querySelector:selector=>selector==='#gear'?gear:selector==='#connection'?null:passive},{reload:async()=>{},openSettings:async value=>{anchor=value;}});
 await handlers.click();assert.deepEqual(anchor,{x:.964,y:.048});
 assert.equal(settingsAnchor({}),undefined);
 assert.equal(settingsAnchor({...button,ownerDocument:{defaultView:{innerWidth:0,innerHeight:500}}}),undefined);
});


test('display status explains connection and input preparation without relying on color',()=>{
 const base={status:'ready',snapshot:{demo:false},live:false,options:{follow:true}};
 const cases=[
  [{status:'connecting'},'connecting','接続中…'],
  [{status:'disconnected'},'disconnected','未接続'],
  [{status:'error',message:'応答タイムアウト'},'error','接続失敗'],
  [{status:'error',connectionPhase:'recovering'},'warning','再接続待ち'],
  [{status:'disconnected',connectionPhase:'handoff'},'warning','別アプリで使用中'],
  [{status:'locked'},'warning','Studio解除待ち'],
  [{input:{state:'credentials'}},'warning','保存情報の確認待ち'],
  [{input:{state:'registering'}},'connecting','送信許可を準備中…'],
  [{input:{state:'authenticating'}},'connecting','接続を確認中…'],
  [{input:{state:'unsupported'}},'disconnected','操作表示に未対応'],
  [{input:{state:'error',message:'受信が停止しました'}},'error','操作情報の受信失敗'],
  [{live:true,message:'キーマップを再取得できません：通信エラー'},'error','再取得失敗'],
 ];
 for(const [extra,kind,text] of cases){const actual=indicatorState({...base,...extra});assert.equal(actual.kind,kind);assert.equal(actual.text,text);assert.ok(actual.label);}
 assert.equal(indicatorState({...base,status:'locked',live:true,input:{state:'needs_unlock'}}),null);
 assert.equal(indicatorState({...base,status:'locked',options:{follow:false,highlight:false}}),null);
});
