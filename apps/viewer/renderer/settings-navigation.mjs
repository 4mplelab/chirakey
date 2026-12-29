import {attachPopover} from './popover.mjs';
import {t,setText} from './i18n-runtime.mjs';
const tabs=[...document.querySelectorAll('[role=tab]')];
function select(tab,focus=false){
 for(const item of tabs){const active=item===tab;item.setAttribute('aria-selected',String(active));item.tabIndex=active?0:-1;const panel=document.getElementById(item.getAttribute('aria-controls'));panel.hidden=!active;panel.setAttribute('aria-hidden',String(!active));}
 document.querySelector('.panel-host').scrollTop=0;if(focus)tab.focus();
}
for(const [index,tab]of tabs.entries()){
 tab.addEventListener('click',()=>select(tab));
 tab.addEventListener('keydown',event=>{let next;if(event.key==='ArrowRight')next=(index+1)%tabs.length;else if(event.key==='ArrowLeft')next=(index+tabs.length-1)%tabs.length;else if(event.key==='Home')next=0;else if(event.key==='End')next=tabs.length-1;else return;event.preventDefault();select(tabs[next],true);});
}
const help={connection:['help.connection1','help.connection2'],input:['help.input1','help.input2','help.input3','help.input4'],highlight:['help.highlight1','help.highlight2']};
// Each (i) opens its explanation in a bubble next to it.
for(const button of document.querySelectorAll('[data-help]'))attachPopover(button,()=>help[button.dataset.help].map(key=>t(key)));
// ライセンス：ビルドのときに作る licenses.txt（npm のパッケージ、Keebline が取り込んだもの、Rust の crate）を表示する。
{const dialog=document.querySelector('#licenses-dialog'),text=document.querySelector('#licenses-text');let loaded=false;
document.querySelector('#licenses').onclick=async()=>{dialog.showModal();if(loaded)return;try{const res=await fetch('/licenses.txt');if(!res.ok)throw Error(String(res.status));const list=await res.text();setText(text,()=>list);loaded=true;}catch{setText(text,()=>t('licenses.error'));}};
document.querySelector('#close-licenses').onclick=()=>dialog.close();}
