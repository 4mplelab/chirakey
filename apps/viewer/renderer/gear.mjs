import {bindViewControls} from './view-controls.mjs';
import {onThemeChange,currentTheme} from './theme-runtime.mjs';
import {normalizeStyle} from './appearance.mjs';
import {resolveStyle} from './theme.mjs';
import {applyChrome} from '@4mplelab/keebline-render/key-svg';
import {keymapOpacity} from './window-chrome.mjs';
import {invoke} from '@tauri-apps/api/core';
import {listen} from '@tauri-apps/api/event';
const button=document.querySelector('#adjust');let rawStyle=normalizeStyle(),options={};
function paint(){applyChrome(document.documentElement,resolveStyle(rawStyle,currentTheme()));if(document.body.style)document.body.style.opacity=String(keymapOpacity(options));}
onThemeChange(paint);
await listen('keymap:data',event=>{if(event.payload.appearance){rawStyle=normalizeStyle(event.payload.appearance);paint();}});
const controls=bindViewControls(document,{toggleConnection:()=>invoke('connection_toggle'),reload:()=>invoke('reload_keymap'),openSettings:anchor=>invoke('open_settings',{anchor:anchor??null}),switchKeyboard:()=>invoke('keyboard_menu')});
await listen('viewer:reload',event=>controls.updateReload(event.payload));
await listen('viewer:connection',event=>controls.updateConnection(event.payload));
await listen('viewer:gear',event=>{
 if(event.payload.options){options=event.payload.options;paint();}
 if(event.payload.appearance){rawStyle=normalizeStyle(event.payload.appearance);paint();}
 document.body.classList.toggle('normal-window',!!event.payload.normal);button.hidden=!!event.payload.normal;
 const editing=!!event.payload.editing;button.setAttribute('aria-pressed',String(editing));
 const label=editing?'移動・サイズ調整を終了':'移動・サイズ調整';button.setAttribute('aria-label',label);button.title=label;
});
button.addEventListener('click',async()=>{button.disabled=true;try{await invoke('gear_toggle');}catch(error){button.title=String(error);}finally{button.disabled=false;}});
await invoke('gear_ready');
