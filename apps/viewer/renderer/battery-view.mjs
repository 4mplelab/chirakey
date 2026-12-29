import {batteryText} from '@4mplelab/keebline';
import {t} from './i18n-runtime.mjs';
const NS='http://www.w3.org/2000/svg';
// No charging state is inferred from a percentage. Unknown stays unknown; 0 is valid.
export function renderBatteries(root,items){
 const label=t('overlay.batteryLevels',{levels:items.map(battery=>batteryText([battery])).join(t('common.partSeparator'))}),signature=label+JSON.stringify(items);if(root.dataset?.batteries===signature)return;
 if(root.dataset)root.dataset.batteries=signature;
 root.hidden=!items.length;root.setAttribute('aria-label',label);
 root.replaceChildren(...items.map(battery=>{
  const span=document.createElement('span');span.className='battery-item';span.title=batteryText([battery]);
  const icon=document.createElementNS(NS,'svg');icon.setAttribute('viewBox','0 0 26 16');icon.setAttribute('aria-hidden','true');icon.classList.add('battery-icon');
  const outline=document.createElementNS(NS,'rect');for(const[k,v]of Object.entries({x:1,y:2,width:21,height:12,rx:2,fill:'none',stroke:'currentColor','stroke-width':1.5}))outline.setAttribute(k,v);icon.append(outline);
  const tip=document.createElementNS(NS,'path');tip.setAttribute('d','M24 6v4');tip.setAttribute('stroke','currentColor');tip.setAttribute('stroke-width','2');icon.append(tip);
  if(battery.level!==null){const fill=document.createElementNS(NS,'rect');for(const[k,v]of Object.entries({x:3,y:4,width:17*battery.level/100,height:8,rx:1,fill:'currentColor'}))fill.setAttribute(k,v);icon.append(fill);if(battery.level<=20)span.classList.add('battery-low');}
  else{const question=document.createElementNS(NS,'text');question.setAttribute('x','11.5');question.setAttribute('y','12');question.setAttribute('text-anchor','middle');question.setAttribute('fill','currentColor');question.textContent='?';icon.append(question);}
  const label=document.createElement('span');label.textContent=batteryText([battery]);span.append(icon,label);return span;
 }));
}
