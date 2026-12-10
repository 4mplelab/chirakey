import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
async function fixture({platform='macos',automaticUpdates=false}={}){
 const nodes=new Map(),writes=[],calls={check:0,install:0,quit:0};
 const node=id=>{if(!nodes.has(id))nodes.set(id,{disabled:true,hidden:true,removeAttribute(key){delete this[key];}});return nodes.get(id);};
 let prefs={platform,trayVisible:true,launchAtLogin:false,automaticUpdates,logging:{enabled:true,level:'info'}},failWrite=false,failInstall=false,progress,interval,answer=true,result={status:'unavailable',message:'配布先が未公開です。'};
 const viewer={setLogging:async value=>{writes.push(['logging',value]);if(failWrite)throw Error('ログ設定を保存できません');prefs.logging={...value};return{...prefs};},systemSettings:async()=>({...prefs}),setSystemSetting:async(key,value)=>{writes.push([key,value]);if(failWrite)throw Error('OSの変更に失敗');prefs[key]=value;return{...prefs};},checkUpdate:async()=>{calls.check++;return result;},installUpdate:async()=>{calls.install++;if(failInstall)throw Error('署名が一致しません');},quit:async()=>{calls.quit++;},onUpdateProgress:async fn=>progress=fn};
 const document={querySelector:selector=>node(selector.slice(1)),documentElement:{dataset:{}}};
 const code=fs.readFileSync(new URL('../apps/viewer/renderer/system-settings.mjs',import.meta.url),'utf8').replace(/^import .*;\n/gm,'').replace('export async function','async function');
 await vm.runInNewContext(`(async()=>{${code}\nreturn setupSystemSettings({document,viewer,confirm:()=>answer(),setInterval:fn=>interval(fn)});})()`,{document,viewer,answer:()=>answer,interval:fn=>interval=fn});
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
