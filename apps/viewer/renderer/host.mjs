import {invoke} from '@tauri-apps/api/core';
import {getVersion} from '@tauri-apps/api/app';
import {listen} from '@tauri-apps/api/event';
import {getCurrentWindow} from '@tauri-apps/api/window';
import {t,setText} from './i18n-runtime.mjs';
// Test DOMs inject these interfaces. Production always uses Tauri, with no Node sidecar.
if(!window.viewer&&!window.keymapView){
 const overlay=getCurrentWindow().label==='overlay';
 if(overlay){
  let receive,reload,connection,updateState;
  window.keymapView={toggleConnection:()=>invoke('connection_toggle'),onConnection:listener=>connection=listener,saveViewport:value=>invoke('viewport_change',{value}),reload:()=>invoke('reload_keymap'),onReload:listener=>reload=listener,openSettings:anchor=>invoke('open_settings',{anchor:anchor??null}),keyboardMenu:()=>invoke('keyboard_menu'),updateState:()=>invoke('update_state'),onUpdateState:listener=>updateState=listener,openUpdate:()=>invoke('update_prompt',{automatic:false}),onData:listener=>{receive=listener;void invoke('overlay_ready');},adjust:value=>value.mode==='move'?getCurrentWindow().startDragging():invoke('adjust',{action:value.action,x:value.x??null,y:value.y??null})};
  await listen('keymap:data',event=>receive?.(event.payload));
  await listen('viewer:reload',event=>reload?.(event.payload));
  await listen('viewer:connection',event=>connection?.(event.payload));
  await listen('app:update-state',event=>updateState?.(event.payload));
 }else{
  getVersion().then(version=>{document.querySelector('#version').textContent=`v${version}`;}).catch(error=>{setText(document.querySelector('#version'),()=>t('system.versionError'));console.error(error);});
  let commands,placement,visibility,reload,picker,pending,viewport;
  if(globalThis.navigator?.locks)void navigator.locks.request('keymap-viewer-runtime',()=>new Promise(()=>{})).catch(console.error);
  await listen('source:command',event=>commands?.(event.payload));
  await listen('viewer:viewport',event=>viewport?.(event.payload));
  await listen('viewer:placement',event=>placement?.(event.payload));
  await listen('viewer:visibility',event=>visibility?.(event.payload));
  await listen('viewer:reload',event=>reload?.(event.payload));
  let events=Promise.resolve();
  window.viewer={
   systemSettings:()=>invoke('app_settings_read'),setLogging:value=>invoke('diagnostic_settings_write',{value}),setSystemSetting:(field,enabled)=>invoke('app_settings_write',{field,enabled}),rememberTarget:target=>invoke('remember_target',{target}),previousTarget:()=>invoke('previous_target'),connectionState:value=>invoke('connection_state',{value}),startupTarget:()=>invoke('startup_target'),quit:()=>invoke('quit_app'),resetSettings:scope=>invoke('reset_settings',{scope}),knownTargets:()=>invoke('known_targets'),forgetTarget:id=>invoke('forget_target',{id}),renameTarget:(id,alias)=>invoke('rename_target',{id,alias}),checkUpdate:()=>invoke('check_update'),promptUpdate:()=>invoke('update_prompt',{automatic:true}),setShortcut:value=>invoke('shortcut_write',{value}),recordShortcut:active=>invoke('shortcut_recording',{active}),installUpdate:()=>invoke('install_update'),onUpdateProgress:listener=>listen('app:update-progress',event=>listener(event.payload)),
   openConversionDocs:()=>invoke('open_conversion_docs'),
   log:value=>invoke('diagnostic_log',{value}),logPath:()=>invoke('diagnostic_path'),revealLogs:()=>invoke('diagnostic_reveal'),
   event:value=>{events=events.catch(console.error).then(()=>invoke('source_event',{value}));},
   acquire:()=>invoke('acquire_connection'),release:()=>invoke('release_connection'),
   configure:value=>invoke('configure',{value}),preferences:()=>invoke('preferences'),
   onViewport:listener=>viewport=listener,profiles:()=>invoke('profiles_read'),saveProfiles:value=>invoke('profiles_write',{value}),
   reload:()=>invoke('reload_keymap'),onReload:listener=>reload=listener,
   devices:value=>invoke('device_menu',value),
   reply:(id,error)=>invoke('command_reply',{id,error:error||null}),
   onCommand:listener=>commands=listener,onPlacement:listener=>placement=listener,onVisibility:listener=>visibility=listener,
   onPicker:listener=>picker=listener,
   async pick(kind){const devices=await invoke('list_devices',{kind});return new Promise((resolve,reject)=>{pending={kind,devices,resolve,reject};picker?.({kind,devices});});},
   choose(id){if(!pending)return;const current=pending;pending=null;picker?.(null);const device=current.devices.find(d=>d.id===id);device?current.resolve({...device,kind:current.kind}):current.reject(Error(t('errors.pickCanceled')));}
  };
 }
}
