import './theme-runtime.mjs';
import {invoke} from '@tauri-apps/api/core';
import {listen} from '@tauri-apps/api/event';
import {t,errorText,onLanguageChange,setText} from './i18n-runtime.mjs';
const $=id=>document.querySelector('#'+id);
let busy=false;
// The window takes its height from the page, so opening the notes grows it in place.
// Some systems count the title bar in the size: what the page comes up short is learned once and added.
let extra=0;const needed=()=>Math.ceil($('prompt').getBoundingClientRect().height);
const fit=()=>invoke('update_fit',{height:needed()+extra}).catch(console.error);
window.addEventListener('resize',()=>{const short=needed()-window.innerHeight;if(short>1&&extra<120){extra+=short;void fit();}});
async function refresh(){
 if(busy)return;
 try{
  const info=await invoke('update_info');
  $('current').textContent=info.current;$('next').textContent=info.version;
  $('notes').replaceChildren(...info.notes.map(text=>Object.assign(document.createElement('li'),{textContent:text})));
  setText($('notes-count'),()=>t('update.notesCount',{count:info.notes.length}));$('notes-toggle').hidden=!info.notes.length;
  $('notes').hidden=true;$('notes-toggle').setAttribute('aria-expanded','false');
  setText($('prompt-status'),()=>t('update.restartHint'));
 }catch(error){setText($('prompt-status'),()=>errorText(error));}
 fit();
}
$('notes-toggle').onclick=()=>{const open=$('notes').hidden;$('notes').hidden=!open;$('notes-toggle').setAttribute('aria-expanded',String(open));fit();};
$('later').onclick=()=>invoke('update_dismiss').catch(console.error);
$('install').onclick=async()=>{
 if(busy)return;busy=true;$('install').disabled=$('later').disabled=true;
 $('progress').hidden=false;$('progress').removeAttribute('value');setText($('prompt-status'),()=>t('update.promptDownloading'));fit();
 try{await invoke('install_update');}
 catch(error){busy=false;$('install').disabled=$('later').disabled=false;$('progress').hidden=true;setText($('prompt-status'),()=>errorText(error));fit();}
};
await listen('app:update-progress',({payload:{downloaded,total}})=>{const progress=$('progress');if(total){progress.value=Math.min(100,downloaded/total*100);if(downloaded>=total)setText($('prompt-status'),()=>t('update.promptVerifying'));}else progress.removeAttribute('value');});
await listen('app:update-refresh',refresh);
onLanguageChange(()=>void fit());
await refresh();
