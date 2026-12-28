import {t} from './i18n-runtime.mjs';
// The (i) next to a setting: a short explanation in a bubble beside the icon. One bubble is open at a time;
// a click outside it or Esc closes it. The bubble never pushes the settings below it down.
let open=null;
export function closePopover(){if(!open)return;open.pop.hidden=true;open.button.setAttribute('aria-expanded','false');open=null;}
function paragraph(text){const p=document.createElement('p');p.textContent=text;return p;}
function place(pop){
 pop.style.left='';pop.style.right='';
 const rect=pop.getBoundingClientRect?.();if(!rect)return;
 const limit=(globalThis.innerWidth||0)-12;if(limit>0&&rect.right>limit)pop.style.left=`${Math.min(-10,-10-(rect.right-limit))}px`;
}
/** Wrap an existing (i) button so it opens `content` (strings become paragraphs, nodes are kept; a function makes it on opening). */
export function attachPopover(button,content){
 const wrap=document.createElement('span');wrap.className='info-wrap';
 const pop=document.createElement('div');pop.className='popover';pop.hidden=true;pop.setAttribute('role','note');
 const fill=parts=>{for(const part of parts)pop.append(typeof part==='string'?paragraph(part):part);};
 if(typeof content!=='function')fill(content);
 button.setAttribute('aria-expanded','false');
 button.onclick=event=>{event?.stopPropagation?.();const same=open?.button===button;closePopover();if(same)return;if(typeof content==='function'){pop.replaceChildren();fill(content());}pop.hidden=false;button.setAttribute('aria-expanded','true');open={button,pop};place(pop);};
 if(button.parentNode&&button.before){button.before(wrap);}
 wrap.append(button,pop);
 return wrap;
}
/** A new (i) for `label` (read out as "About …"). */
export function infoButton(label,content){
 const button=document.createElement('button');button.type='button';button.className='info';button.textContent='ⓘ';button.setAttribute('aria-label',t('common.about',{name:label}));
 return attachPopover(button,content);
}
globalThis.document?.addEventListener?.('click',event=>{if(open&&!open.pop.contains(event.target)&&!open.button.contains(event.target))closePopover();});
globalThis.document?.addEventListener?.('keydown',event=>{if(event.key==='Escape'&&open){const button=open.button;closePopover();button.focus?.();}});
