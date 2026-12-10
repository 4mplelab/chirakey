import './host.mjs';

// The settings window owns the display presets, so it resets them before the app resets its own files.
const resetProfiles=async scope=>{const {profileStore}=await import('./appearance-runtime.mjs');await profileStore.resetAll({keepDefinitions:scope==='display'});};
export async function setupSystemSettings({document,viewer,confirm=globalThis.confirm,setInterval=globalThis.setInterval,resetDisplay=resetProfiles}){
 const $=id=>document.querySelector('#'+id),status=$('system-status'),updateStatus=$('update-status');
 const fields=[['tray-visible','trayVisible'],['launch-at-login','launchAtLogin'],['auto-check-updates','automaticUpdates']];
 let preferences,busy=false,available=false,loggingBusy=false;
 function render(value){
  preferences=value;document.documentElement.dataset.platform=value.platform;
  $('tray-label').textContent=value.platform==='macos'?'メニューバーに表示':value.platform==='windows'?'通知領域に表示':'システムトレイに表示';
  $('tray-hint').textContent=value.platform==='macos'?'OFFのときはDockから設定を開けます。':'OFFのときはタスクバーから設定を開けます。';
  for(const[id,key]of fields){$(id).checked=value[key];$(id).disabled=false;}
  const logging=value.logging||{enabled:true,level:'info'};$('logging-enabled').checked=logging.enabled;$('logging-enabled').disabled=loggingBusy;$('logging-level').value=logging.level;$('logging-level').disabled=loggingBusy||!logging.enabled;
 }
 function updateBusy(value){busy=value;$('check-update').disabled=value;$('install-update').disabled=value;}
 async function check(){
  if(busy)return;updateBusy(true);available=false;$('install-update').hidden=true;updateStatus.textContent='更新を確認しています…';$('update-notes').hidden=true;
  try{const result=await viewer.checkUpdate();available=result.status==='available';updateStatus.textContent=result.message;$('install-update').hidden=!available;$('update-notes').textContent=result.notes||'';$('update-notes').hidden=!result.notes;}
  catch(error){updateStatus.textContent=String(error.message||error);}
  finally{updateBusy(false);}
 }
 for(const[id,key]of fields)$(id).onchange=async()=>{
  const node=$(id),feedback=id==='auto-check-updates'?$('update-preference-status'):status;node.disabled=true;feedback.textContent='';
  try{render(await viewer.setSystemSetting(key,node.checked));if(key==='automaticUpdates'&&preferences.automaticUpdates)void check();}
  catch(error){feedback.textContent=String(error.message||error);try{render(await viewer.systemSettings());}catch{}node.disabled=false;}
 };
 const saveLogging=async()=>{
  if(loggingBusy)return;loggingBusy=true;const value={enabled:$('logging-enabled').checked,level:$('logging-level').value};$('logging-enabled').disabled=true;$('logging-level').disabled=true;
  try{const next=await viewer.setLogging(value);loggingBusy=false;render(next);$('logging-status').textContent=value.enabled?(value.level==='debug'||value.level==='trace'?'詳しい接続経過を記録しています。':''):'出力を停止しました。保存済みのログは残ります。';}
  catch(error){loggingBusy=false;render(preferences);$('logging-status').textContent=String(error.message||error);}
 };
 $('logging-enabled').onchange=saveLogging;$('logging-level').onchange=saveLogging;
 $('check-update').onclick=check;
 $('install-update').onclick=async()=>{
  if(busy||!available||!confirm('更新を適用してアプリを再起動します。キーボードには再起動後に接続し直します。'))return;
  updateBusy(true);$('update-progress').hidden=false;$('update-progress').removeAttribute('value');updateStatus.textContent='更新をダウンロードしています…';
  try{await viewer.installUpdate();}
  catch(error){updateStatus.textContent=String(error.message||error);updateBusy(false);$('update-progress').hidden=true;}
 };
 await viewer.onUpdateProgress?.(({downloaded,total})=>{const progress=$('update-progress');if(total){progress.value=Math.min(100,downloaded/total*100);if(downloaded>=total)updateStatus.textContent='署名を確認して更新を適用しています…';}else progress.removeAttribute('value');});
 for(const [id,scope,question]of [['reset-display','display','表示設定を初期化して、アプリを再起動しますか？\nコンボなどの表示用の定義は残ります。'],['reset-all','all','すべての設定を初期化して、アプリを再起動しますか？\nコンボなどの表示用の定義と、接続したキーボードの記録も消えます。']])if($(id))$(id).onclick=async()=>{
  if(!confirm(question))return;
  for(const button of ['reset-display','reset-all'])$(button).disabled=true;$('reset-status').textContent='初期化しています…';
  try{await resetDisplay(scope);await viewer.resetSettings(scope);}
  catch(error){$('reset-status').textContent=`初期化できませんでした：${error.message||error}`;for(const button of ['reset-display','reset-all'])$(button).disabled=false;}
 };
 $('quit-app').onclick=()=>viewer.quit().catch(error=>{status.textContent=String(error.message||error);});
 try{render(await viewer.systemSettings());updateBusy(false);updateStatus.textContent='「今すぐ確認」で更新を確認できます。';if(preferences.automaticUpdates)void check();setInterval(()=>{if(preferences.automaticUpdates)void check();},6*60*60*1000);}
 catch(error){status.textContent=String(error.message||error);updateStatus.textContent='アプリ設定を読み込めませんでした。';}
 return{check};
}
if(globalThis.window?.viewer&&globalThis.document)void setupSystemSettings({document,viewer:window.viewer});
