import './host.mjs';

const KEY=/^(Key[A-Z]|Digit[0-9]|F([1-9]|1[0-9]|2[0-4])|Space|Arrow(Up|Down|Left|Right)|Minus|Equal|BracketLeft|BracketRight|Backslash|Semicolon|Quote|Comma|Period|Slash|Backquote)$/;
const ARROWS={ArrowUp:'↑',ArrowDown:'↓',ArrowLeft:'←',ArrowRight:'→'};
/** A recorded key as the app saves it ("Control+Alt+KeyK"), or a reason it can't be used. */
export function shortcutFromEvent(event){
 if(!KEY.test(event.code))return{error:'このキーは使えません。文字・数字・F1〜F24 などのキーを選んでください。'};
 const modifiers=[event.ctrlKey&&'Control',event.altKey&&'Alt',event.shiftKey&&'Shift',event.metaKey&&'Super'].filter(Boolean);
 if(!/^F\d/.test(event.code)&&!modifiers.some(m=>m!=='Shift'))return{error:'control・option（Alt）・command（Win）のどれかと組み合わせてください。'};
 return{value:[...modifiers,event.code].join('+')};
}
/** ⌃⌥K on macOS, Ctrl+Alt+K on Windows. */
export function formatShortcut(value,platform){
 if(!value)return'なし';
 const parts=value.split('+'),code=parts.pop(),key=ARROWS[code]||code.replace(/^(Key|Digit)/,'');
 const mac={Control:'⌃',Alt:'⌥',Shift:'⇧',Super:'⌘'},other={Control:'Ctrl',Alt:'Alt',Shift:'Shift',Super:'Win'};
 return platform==='macos'?parts.map(p=>mac[p]||p).join('')+key:[...parts.map(p=>other[p]||p),key].join('+');
}

// The settings window owns the display presets, so it resets them before the app resets its own files.
const resetProfiles=async scope=>{const {profileStore}=await import('./appearance-runtime.mjs');await profileStore.resetAll({keepDefinitions:scope==='display'});};
// Asks in the window: a native confirm on Windows is titled "tauri.localhost の内容".
function confirmInWindow(document,message,okText){
 return new Promise(resolve=>{
  const dialog=document.createElement('dialog'),text=document.createElement('p'),footer=document.createElement('div'),cancel=document.createElement('button'),ok=document.createElement('button');
  text.textContent=message;text.style.whiteSpace='pre-line';footer.className='buttons dialog-buttons';cancel.textContent='キャンセル';ok.textContent=okText;ok.className='primary';
  let answer=false;cancel.onclick=()=>dialog.close();ok.onclick=()=>{answer=true;dialog.close();};dialog.onclose=()=>{dialog.remove();resolve(answer);};
  footer.append(cancel,ok);dialog.append(text,footer);document.body.append(dialog);dialog.showModal();cancel.focus();
 });
}
export async function setupSystemSettings({document,viewer,confirm=(message,okText)=>confirmInWindow(document,message,okText),setInterval=globalThis.setInterval,resetDisplay=resetProfiles}){
 const $=id=>document.querySelector('#'+id),status=$('system-status'),updateStatus=$('update-status');
 const fields=[['tray-visible','trayVisible'],['launch-at-login','launchAtLogin'],['auto-check-updates','automaticUpdates']];
 let preferences,busy=false,available=false,loggingBusy=false;
 function render(value){
  preferences=value;document.documentElement.dataset.platform=value.platform;
  $('tray-label').textContent=value.platform==='macos'?'メニューバーに表示':value.platform==='windows'?'通知領域に表示':'システムトレイに表示';
  $('tray-hint').textContent=value.platform==='macos'?'OFFのときはDockから設定を開けます。':'OFFのときはタスクバーから設定を開けます。';
  for(const[id,key]of fields){$(id).checked=value[key];$(id).disabled=false;}
  if($('shortcut-record')){$('shortcut-record').textContent=formatShortcut(value.displayShortcut,value.platform);for(const id of ['shortcut-record','shortcut-clear','shortcut-default'])$(id).disabled=false;$('shortcut-clear').disabled=!value.displayShortcut;$('shortcut-default').disabled=value.displayShortcut===value.defaultShortcut;if(value.shortcutError)$('shortcut-status').textContent=value.shortcutError;}
  const logging=value.logging||{enabled:true,level:'info'};$('logging-enabled').checked=logging.enabled;$('logging-enabled').disabled=loggingBusy;$('logging-level').value=logging.level;$('logging-level').disabled=loggingBusy||!logging.enabled;
 }
 function updateBusy(value){busy=value;$('check-update').disabled=value;$('install-update').disabled=value;}
 async function check(automatic=false){
  if(busy)return;updateBusy(true);available=false;$('install-update').hidden=true;updateStatus.textContent='更新を確認しています…';$('update-notes').hidden=true;
  try{const result=await viewer.checkUpdate();available=result.status==='available';updateStatus.textContent=result.message;if(available&&automatic)void viewer.promptUpdate?.().catch(console.error);$('install-update').hidden=!available;$('update-notes').textContent=result.notes||'';$('update-notes').hidden=!result.notes;}
  catch(error){updateStatus.textContent=String(error.message||error);}
  finally{updateBusy(false);}
 }
 for(const[id,key]of fields)$(id).onchange=async()=>{
  const node=$(id),feedback=id==='auto-check-updates'?$('update-preference-status'):status;node.disabled=true;feedback.textContent='';
  try{render(await viewer.setSystemSetting(key,node.checked));if(key==='automaticUpdates'&&preferences.automaticUpdates)void check(true);}
  catch(error){feedback.textContent=String(error.message||error);try{render(await viewer.systemSettings());}catch{}node.disabled=false;}
 };
 const saveLogging=async()=>{
  if(loggingBusy)return;loggingBusy=true;const value={enabled:$('logging-enabled').checked,level:$('logging-level').value};$('logging-enabled').disabled=true;$('logging-level').disabled=true;
  try{const next=await viewer.setLogging(value);loggingBusy=false;render(next);$('logging-status').textContent=value.enabled?(value.level==='debug'||value.level==='trace'?'詳しい接続経過を記録しています。':''):'出力を停止しました。保存済みのログは残ります。';}
  catch(error){loggingBusy=false;render(preferences);$('logging-status').textContent=String(error.message||error);}
 };
 $('logging-enabled').onchange=saveLogging;$('logging-level').onchange=saveLogging;
 $('check-update').onclick=()=>check();
 // The shortcut field: click, then press the keys. Esc or clicking away keeps the old one.
 const record=$('shortcut-record'),shortcutStatus=$('shortcut-status');let recording=false;
 const saveShortcut=async value=>{shortcutStatus.textContent='';try{render(await viewer.setShortcut(value));}catch(error){shortcutStatus.textContent=String(error.message||error);await viewer.recordShortcut?.(false).catch(console.error);}};
 const stopRecording=async()=>{if(!recording)return;recording=false;record.classList.remove('recording');record.textContent=formatShortcut(preferences?.displayShortcut,preferences?.platform);await viewer.recordShortcut?.(false).catch(console.error);};
 if(record){
  record.onclick=async()=>{if(recording)return;recording=true;record.classList.add('recording');record.textContent='キーを押してください…';shortcutStatus.textContent='';await viewer.recordShortcut?.(true).catch(console.error);};
  record.addEventListener('keydown',async event=>{
   if(!recording)return;event.preventDefault();event.stopPropagation();
   if(event.key==='Escape'){await stopRecording();return;}
   if(['Control','Alt','Shift','Meta'].includes(event.key))return;
   const result=shortcutFromEvent(event);if(result.error){shortcutStatus.textContent=result.error;return;}
   recording=false;record.classList.remove('recording');await saveShortcut(result.value);
  });
  record.addEventListener('blur',()=>void stopRecording());
  $('shortcut-clear').onclick=()=>saveShortcut('');
  $('shortcut-default').onclick=()=>saveShortcut(preferences.defaultShortcut);
 }
 $('install-update').onclick=async()=>{
  if(busy||!available||!await confirm('更新を適用してアプリを再起動します。キーボードには再起動後に接続し直します。','更新して再起動'))return;
  updateBusy(true);$('update-progress').hidden=false;$('update-progress').removeAttribute('value');updateStatus.textContent='更新をダウンロードしています…';
  try{await viewer.installUpdate();}
  catch(error){updateStatus.textContent=String(error.message||error);updateBusy(false);$('update-progress').hidden=true;}
 };
 await viewer.onUpdateProgress?.(({downloaded,total})=>{const progress=$('update-progress');if(total){progress.value=Math.min(100,downloaded/total*100);if(downloaded>=total)updateStatus.textContent='署名を確認して更新を適用しています…';}else progress.removeAttribute('value');});
 for(const [id,scope,question]of [['reset-display','display','表示設定を初期化して、アプリを再起動しますか？\nコンボなどの表示用の定義は残ります。'],['reset-all','all','すべての設定を初期化して、アプリを再起動しますか？\nコンボなどの表示用の定義と、接続したキーボードの記録も消えます。']])if($(id))$(id).onclick=async()=>{
  if(!await confirm(question,'初期化して再起動'))return;
  for(const button of ['reset-display','reset-all'])$(button).disabled=true;$('reset-status').textContent='初期化しています…';
  try{await resetDisplay(scope);await viewer.resetSettings(scope);}
  catch(error){$('reset-status').textContent=`初期化できませんでした：${error.message||error}`;for(const button of ['reset-display','reset-all'])$(button).disabled=false;}
 };
 $('quit-app').onclick=()=>viewer.quit().catch(error=>{status.textContent=String(error.message||error);});
 try{render(await viewer.systemSettings());updateBusy(false);updateStatus.textContent='「今すぐ確認」で更新を確認できます。';if(preferences.automaticUpdates)void check(true);setInterval(()=>{if(preferences.automaticUpdates)void check(true);},6*60*60*1000);}
 catch(error){status.textContent=String(error.message||error);updateStatus.textContent='アプリ設定を読み込めませんでした。';}
 return{check};
}
if(globalThis.window?.viewer&&globalThis.document)void setupSystemSettings({document,viewer:window.viewer});
