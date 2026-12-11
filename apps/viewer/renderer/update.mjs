import './theme-runtime.mjs';
import {invoke} from '@tauri-apps/api/core';
import {listen} from '@tauri-apps/api/event';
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
  $('notes-count').textContent=`${info.notes.length} 件`;$('notes-toggle').hidden=!info.notes.length;
  $('notes').hidden=true;$('notes-toggle').setAttribute('aria-expanded','false');
  $('prompt-status').textContent='更新すると再起動します';
 }catch(error){$('prompt-status').textContent=String(error.message||error);}
 fit();
}
$('notes-toggle').onclick=()=>{const open=$('notes').hidden;$('notes').hidden=!open;$('notes-toggle').setAttribute('aria-expanded',String(open));fit();};
$('later').onclick=()=>invoke('update_dismiss').catch(console.error);
$('install').onclick=async()=>{
 if(busy)return;busy=true;$('install').disabled=$('later').disabled=true;
 $('progress').hidden=false;$('progress').removeAttribute('value');$('prompt-status').textContent='ダウンロードしています…';fit();
 try{await invoke('install_update');}
 catch(error){busy=false;$('install').disabled=$('later').disabled=false;$('progress').hidden=true;$('prompt-status').textContent=String(error.message||error);fit();}
};
await listen('app:update-progress',({payload:{downloaded,total}})=>{const progress=$('progress');if(total){progress.value=Math.min(100,downloaded/total*100);if(downloaded>=total)$('prompt-status').textContent='署名を確認して更新しています…';}else progress.removeAttribute('value');});
await listen('app:update-refresh',refresh);
await refresh();
