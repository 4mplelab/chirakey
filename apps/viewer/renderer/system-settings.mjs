import './host.mjs';
import {t,localize,errorText,onLanguageChange,setText} from './i18n-runtime.mjs';

const KEY=/^(Key[A-Z]|Digit[0-9]|F([1-9]|1[0-9]|2[0-4])|Space|Arrow(Up|Down|Left|Right)|Minus|Equal|BracketLeft|BracketRight|Backslash|Semicolon|Quote|Comma|Period|Slash|Backquote)$/;
const ARROWS={ArrowUp:'↑',ArrowDown:'↓',ArrowLeft:'←',ArrowRight:'→'};
/** A recorded key as the app saves it ("Control+Alt+KeyK"), or a reason it can't be used. */
export function shortcutFromEvent(event){
 if(!KEY.test(event.code))return{error:t('shortcut.keyUnsupported')};
 const modifiers=[event.ctrlKey&&'Control',event.altKey&&'Alt',event.shiftKey&&'Shift',event.metaKey&&'Super'].filter(Boolean);
 if(!/^F\d/.test(event.code)&&!modifiers.some(m=>m!=='Shift'))return{error:t('shortcut.needsModifier')};
 return{value:[...modifiers,event.code].join('+')};
}
/** ⌃⌥K on macOS, Ctrl+Alt+K on Windows. */
export function formatShortcut(value,platform){
 if(!value)return t('common.none');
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
  text.textContent=message;text.style.whiteSpace='pre-line';footer.className='buttons dialog-buttons';cancel.textContent=t('common.cancel');ok.textContent=okText;ok.className='primary';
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
  $('tray-label').textContent=t(value.platform==='macos'?'system.trayMac':value.platform==='windows'?'system.trayWindows':'system.trayLinux');
  $('tray-hint').textContent=t(value.platform==='macos'?'system.trayHintMac':'system.trayHintOther');
  for(const[id,key]of fields){$(id).checked=value[key];$(id).disabled=false;}
  if($('shortcut-record')){$('shortcut-record').textContent=formatShortcut(value.displayShortcut,value.platform);for(const id of ['shortcut-record','shortcut-clear','shortcut-default'])$(id).disabled=false;$('shortcut-clear').disabled=!value.displayShortcut;$('shortcut-default').disabled=value.displayShortcut===value.defaultShortcut;if(value.shortcutError)setText($('shortcut-status'),()=>localize(value.shortcutError));}
  const logging=value.logging||{enabled:true,level:'info'};$('logging-enabled').checked=logging.enabled;$('logging-enabled').disabled=loggingBusy;$('logging-level').value=logging.level;$('logging-level').disabled=loggingBusy||!logging.enabled;
 }
 onLanguageChange(()=>{if(preferences)render(preferences);});
 function updateBusy(value){busy=value;$('check-update').disabled=value;$('install-update').disabled=value;}
 async function check(automatic=false){
  if(busy)return;updateBusy(true);available=false;$('install-update').hidden=true;setText(updateStatus,()=>t('update.checking'));$('update-notes').hidden=true;
  try{const result=await viewer.checkUpdate();available=result.status==='available';setText(updateStatus,()=>localize(result.message));if(available&&automatic)void viewer.promptUpdate?.().catch(console.error);$('install-update').hidden=!available;$('update-notes').textContent=result.notes||'';$('update-notes').hidden=!result.notes;}
  catch(error){setText(updateStatus,()=>errorText(error));}
  finally{updateBusy(false);}
 }
 for(const[id,key]of fields)$(id).onchange=async()=>{
  const node=$(id),feedback=id==='auto-check-updates'?$('update-preference-status'):status;node.disabled=true;setText(feedback,()=>'');
  try{render(await viewer.setSystemSetting(key,node.checked));if(key==='automaticUpdates'&&preferences.automaticUpdates)void check(true);}
  catch(error){setText(feedback,()=>errorText(error));try{render(await viewer.systemSettings());}catch{}node.disabled=false;}
 };
 const saveLogging=async()=>{
  if(loggingBusy)return;loggingBusy=true;const value={enabled:$('logging-enabled').checked,level:$('logging-level').value};$('logging-enabled').disabled=true;$('logging-level').disabled=true;
  try{const next=await viewer.setLogging(value);loggingBusy=false;render(next);setText($('logging-status'),()=>value.enabled?(value.level==='debug'||value.level==='trace'?t('logging.detailed'):''):t('logging.stopped'));}
  catch(error){loggingBusy=false;render(preferences);setText($('logging-status'),()=>errorText(error));}
 };
 $('logging-enabled').onchange=saveLogging;$('logging-level').onchange=saveLogging;
 $('check-update').onclick=()=>check();
 // The shortcut field: click, then press the keys. Esc or clicking away keeps the old one.
 const record=$('shortcut-record'),shortcutStatus=$('shortcut-status');let recording=false;
 const saveShortcut=async value=>{setText(shortcutStatus,()=>'');try{render(await viewer.setShortcut(value));}catch(error){setText(shortcutStatus,()=>errorText(error));await viewer.recordShortcut?.(false).catch(console.error);}};
 const stopRecording=async()=>{if(!recording)return;recording=false;record.classList.remove('recording');record.textContent=formatShortcut(preferences?.displayShortcut,preferences?.platform);await viewer.recordShortcut?.(false).catch(console.error);};
 if(record){
  record.onclick=async()=>{if(recording)return;recording=true;record.classList.add('recording');record.textContent=t('shortcut.press');setText(shortcutStatus,()=>'');await viewer.recordShortcut?.(true).catch(console.error);};
  record.addEventListener('keydown',async event=>{
   if(!recording)return;event.preventDefault();event.stopPropagation();
   if(event.key==='Escape'){await stopRecording();return;}
   if(['Control','Alt','Shift','Meta'].includes(event.key))return;
   const result=shortcutFromEvent(event);if(result.error){setText(shortcutStatus,()=>result.error);return;}
   recording=false;record.classList.remove('recording');await saveShortcut(result.value);
  });
  record.addEventListener('blur',()=>void stopRecording());
  $('shortcut-clear').onclick=()=>saveShortcut('');
  $('shortcut-default').onclick=()=>saveShortcut(preferences.defaultShortcut);
 }
 $('install-update').onclick=async()=>{
  if(busy||!available||!await confirm(t('update.confirm'),t('update.install')))return;
  updateBusy(true);$('update-progress').hidden=false;$('update-progress').removeAttribute('value');setText(updateStatus,()=>t('update.downloading'));
  try{await viewer.installUpdate();}
  catch(error){setText(updateStatus,()=>errorText(error));updateBusy(false);$('update-progress').hidden=true;}
 };
 await viewer.onUpdateProgress?.(({downloaded,total})=>{const progress=$('update-progress');if(total){progress.value=Math.min(100,downloaded/total*100);if(downloaded>=total)setText(updateStatus,()=>t('update.verifying'));}else progress.removeAttribute('value');});
 for(const [id,scope,question]of [['reset-display','display','reset.displayQuestion'],['reset-all','all','reset.allQuestion']])if($(id))$(id).onclick=async()=>{
  if(!await confirm(t(question),t('reset.confirm')))return;
  for(const button of ['reset-display','reset-all'])$(button).disabled=true;setText($('reset-status'),()=>t('reset.running'));
  try{await resetDisplay(scope);await viewer.resetSettings(scope);}
  catch(error){setText($('reset-status'),()=>t('reset.failed',{error:errorText(error)}));for(const button of ['reset-display','reset-all'])$(button).disabled=false;}
 };
 $('quit-app').onclick=()=>viewer.quit().catch(error=>{setText(status,()=>errorText(error));});
 try{render(await viewer.systemSettings());updateBusy(false);setText(updateStatus,()=>t('update.ready'));if(preferences.automaticUpdates)void check(true);setInterval(()=>{if(preferences.automaticUpdates)void check(true);},6*60*60*1000);}
 catch(error){setText(status,()=>errorText(error));setText(updateStatus,()=>t('system.loadError'));}
 return{check};
}
if(globalThis.window?.viewer&&globalThis.document)void setupSystemSettings({document,viewer:window.viewer});
