import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import * as i18n from '../apps/viewer/renderer/i18n-runtime.mjs';
async function fixture({platform='macos',automaticUpdates=false}={}){
 const nodes=new Map(),writes=[],calls={check:0,install:0,quit:0};
 const node=id=>{if(!nodes.has(id))nodes.set(id,{disabled:true,hidden:true,removeAttribute(key){delete this[key];},classList:{add(){},remove(){}},listeners:{},addEventListener(type,fn){this.listeners[type]=fn;}});return nodes.get(id);};
 let prefs={platform,trayVisible:true,launchAtLogin:false,automaticUpdates,logging:{enabled:true,level:'info'},displayShortcut:'Control+Alt+KeyK',defaultShortcut:'Control+Alt+KeyK'},failWrite=false,failInstall=false,progress,interval,answer=true,result={status:'unavailable',message:'配布先が未公開です。'};
 const viewer={setLogging:async value=>{writes.push(['logging',value]);if(failWrite)throw Error('ログ設定を保存できません');prefs.logging={...value};return{...prefs};},systemSettings:async()=>({...prefs}),setSystemSetting:async(key,value)=>{writes.push([key,value]);if(failWrite)throw Error('OSの変更に失敗');prefs[key]=value;return{...prefs};},checkUpdate:async()=>{calls.check++;return result;},promptUpdate:async()=>{calls.prompt=(calls.prompt||0)+1;},setShortcut:async value=>{writes.push(['shortcut',value]);if(value==='Taken')throw Error('ほかのアプリが使っているため');prefs.displayShortcut=value;return{...prefs};},recordShortcut:async active=>{writes.push(['recording',active]);},installUpdate:async()=>{calls.install++;if(failInstall)throw Error('署名が一致しません');},quit:async()=>{calls.quit++;},onUpdateProgress:async fn=>progress=fn};
 const document={querySelector:selector=>node(selector.slice(1)),documentElement:{dataset:{}}};
 const code=fs.readFileSync(new URL('../apps/viewer/renderer/system-settings.mjs',import.meta.url),'utf8').replace(/^import .*;\n/gm,'').replace(/^export /gm,'');
 await vm.runInNewContext(`(async()=>{${code}\nreturn setupSystemSettings({document,viewer,confirm:()=>answer(),setInterval:fn=>interval(fn)});})()`,{...i18n,document,viewer,answer:()=>answer,interval:fn=>interval=fn});
 return{node,writes,calls,document,progress:value=>progress(value),periodic:()=>interval(),failWrite:()=>failWrite=true,failInstall:()=>failInstall=true,answer:value=>answer=value,result:value=>result=value};
}
test('tray labels follow OS, saving applies and failure restores actual OS state',async()=>{
 for(const[platform,label]of[['macos','メニューバー'],['windows','通知領域'],['linux','システムトレイ']]){
  const f=await fixture({platform});assert.equal(f.document.documentElement.dataset.platform,platform);assert.match(f.node('tray-label').textContent,new RegExp(label));
  const tray=f.node('tray-visible');tray.checked=false;await tray.onchange();assert.equal(tray.checked,false);assert.deepEqual(f.writes.at(-1),['trayVisible',false]);
  f.failWrite();const login=f.node('launch-at-login');login.checked=true;await login.onchange();assert.equal(login.checked,false);assert.equal(login.disabled,false);assert.match(f.node('system-status').textContent,/OSの変更/);
 }
});
test('automatic checks respect preference and unavailable feed is never called current',async()=>{
 const f=await fixture();assert.equal(f.calls.check,0);await f.periodic();assert.equal(f.calls.check,0);
 await f.node('check-update').onclick();assert.match(f.node('update-status').textContent,/未公開/);assert.equal(f.node('install-update').hidden,true);
 const auto=f.node('auto-check-updates');auto.checked=true;await auto.onchange();assert.equal(f.calls.check,2);await new Promise(resolve=>setImmediate(resolve));await f.periodic();assert.equal(f.calls.check,3);
});
test('installation requires available release and confirmation; errors allow retry',async()=>{
 const f=await fixture();await f.node('install-update').onclick();assert.equal(f.calls.install,0);
 f.result({status:'available',message:'0.11.0が利用できます',notes:'<b>literal notes</b>'});await f.node('check-update').onclick();assert.equal(f.node('install-update').hidden,false);assert.equal(f.node('update-notes').textContent,'<b>literal notes</b>');
 f.answer(false);await f.node('install-update').onclick();assert.equal(f.calls.install,0);f.answer(true);f.failInstall();await f.node('install-update').onclick();assert.equal(f.calls.install,1);assert.match(f.node('update-status').textContent,/署名/);assert.equal(f.node('check-update').disabled,false);
 f.progress({downloaded:50,total:100});assert.equal(f.node('update-progress').value,50);f.progress({downloaded:60,total:null});assert.equal(f.node('update-progress').value,undefined);
 await f.node('quit-app').onclick();assert.equal(f.calls.quit,1);
});

test('logging output and threshold save independently and failed saves restore persisted options',async()=>{
 const f=await fixture();assert.equal(f.node('logging-enabled').checked,true);assert.equal(f.node('logging-level').value,'info');
 f.node('logging-level').value='debug';await f.node('logging-level').onchange();assert.deepEqual(JSON.parse(JSON.stringify(f.writes.at(-1))),['logging',{enabled:true,level:'debug'}]);
 f.node('logging-enabled').checked=false;await f.node('logging-enabled').onchange();assert.equal(f.node('logging-level').disabled,true);assert.match(f.node('logging-status').textContent,/出力を停止/);
 f.failWrite();f.node('logging-enabled').checked=true;await f.node('logging-enabled').onchange();assert.equal(f.node('logging-enabled').checked,false);assert.equal(f.node('logging-level').value,'debug');assert.match(f.node('logging-status').textContent,/保存できません/);
});

const helpers=()=>{const code=fs.readFileSync(new URL('../apps/viewer/renderer/system-settings.mjs',import.meta.url),'utf8').replace(/^import .*;\n/gm,'').replace(/^export /gm,'').replace(/^if\(globalThis.*$/m,'');return vm.runInNewContext(`${code}\n({shortcutFromEvent,formatShortcut})`,{...i18n});};
test('shortcuts read the same on both OSes and need a modifier',()=>{
 const {shortcutFromEvent,formatShortcut}=helpers();
 assert.equal(formatShortcut('Control+Alt+KeyK','macos'),'⌃⌥K');assert.equal(formatShortcut('Control+Alt+KeyK','windows'),'Ctrl+Alt+K');
 assert.equal(formatShortcut('Control+Shift+Super+ArrowUp','macos'),'⌃⇧⌘↑');assert.equal(formatShortcut('','windows'),'なし');
 assert.equal(shortcutFromEvent({code:'KeyK',ctrlKey:true,altKey:true}).value,'Control+Alt+KeyK');
 assert.equal(shortcutFromEvent({code:'F9'}).value,'F9');
 assert.match(shortcutFromEvent({code:'KeyK',shiftKey:true}).error,/組み合わせ/);
 assert.match(shortcutFromEvent({code:'IntlYen',ctrlKey:true}).error,/使えません/);
});
test('the shortcut field records keys, lets go while listening and keeps the old one on failure',async()=>{
 const f=await fixture({platform:'windows'});const record=f.node('shortcut-record');
 assert.equal(record.textContent,'Ctrl+Alt+K');assert.equal(f.node('shortcut-default').disabled,true);
 await record.onclick();assert.deepEqual(f.writes.at(-1),['recording',true]);
 await record.listeners.keydown({code:'KeyJ',key:'j',ctrlKey:true,shiftKey:true,preventDefault(){},stopPropagation(){}});
 assert.deepEqual(f.writes.at(-1),['shortcut','Control+Shift+KeyJ']);assert.equal(record.textContent,'Ctrl+Shift+J');assert.equal(f.node('shortcut-default').disabled,false);
 await f.node('shortcut-clear').onclick();assert.equal(record.textContent,'なし');
 await f.node('shortcut-default').onclick();assert.equal(record.textContent,'Ctrl+Alt+K');
 await record.onclick();await record.listeners.keydown({key:'Escape',code:'Escape',preventDefault(){},stopPropagation(){}});assert.deepEqual(f.writes.at(-1),['recording',false]);assert.equal(record.textContent,'Ctrl+Alt+K');
});
test('only the background check opens the update window',async()=>{
 const f=await fixture();f.result({status:'available',message:'1.0.1 を利用できます。'});
 await f.node('check-update').onclick();assert.equal(f.calls.prompt,undefined);
 const auto=f.node('auto-check-updates');auto.checked=true;await auto.onchange();await new Promise(resolve=>setImmediate(resolve));assert.equal(f.calls.prompt,1);
});
