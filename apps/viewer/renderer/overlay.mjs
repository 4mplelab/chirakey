import {currentLayout,onLayoutChange} from './keyboard-layout.mjs';
import {renderBatteries} from './battery-view.mjs';
import {t,onLanguageChange} from './i18n-runtime.mjs';
import {snapshotComboLayouts,comboShape} from '@4mplelab/keebline-render/display-model';
import {createCombos} from '@4mplelab/keebline-render/combo-svg';
import {viewportBox,zoomAt,panBy} from './viewport.mjs';
import './host.mjs';
import {bindViewControls,settingsAnchor} from './view-controls.mjs';
import {normalWindow,indicatorState,keymapOpacity} from './window-chrome.mjs';
import {onThemeChange,currentTheme} from './theme-runtime.mjs';
import {resolveStyle,chromeColors} from './theme.mjs';
import {normalizeStyle,presentation,comboLegend} from './appearance.mjs';
import {createKey,paintKey,panelStyle,applyChrome} from '@4mplelab/keebline-render/key-svg';
import {validateSnapshot,bounds,validBatteries,batteryText} from '@4mplelab/keebline';
const $=s=>document.querySelector(s),nodes=[],pressed=new Map(),timers=new Map();let snapshot=null,activeLayer=null,layerState=null,options={},status='off',live=false,editing=false,input=null,message='',connectionPhase=null;
const controls=bindViewControls(document,{toggleConnection:()=>window.keymapView.toggleConnection(),reload:()=>window.keymapView.reload(),openSettings:anchor=>window.keymapView.openSettings(anchor),switchKeyboard:()=>window.keymapView.keyboardMenu()});
window.keymapView.onReload?.(controls.updateReload);
// 「更新あり」 sits next to the connection state and opens the update window.
const updateBadge=$('#update-indicator');
if(updateBadge){window.keymapView.onUpdateState?.(available=>{updateBadge.hidden=!available;});void window.keymapView.updateState?.().then(available=>{updateBadge.hidden=!available;}).catch(console.error);updateBadge.addEventListener('click',()=>void window.keymapView.openUpdate?.().catch(console.error));}
window.keymapView.onConnection?.(value=>{controls.updateConnection(value);const phase=value.phase??null;if(phase!==connectionPhase){connectionPhase=phase;render();}});
function clearKeys(){for(const timer of timers.values())clearTimeout(timer);timers.clear();pressed.clear();for(const node of nodes)node.group.classList.remove('pressed');}
function key(position,down){if(options.highlight===false)return;const node=nodes[position];if(!node)return;clearTimeout(timers.get(position));timers.delete(position);node.group.classList.toggle('pressed',down);if(down){pressed.set(position,Date.now());if(!layerState)timers.set(position,setTimeout(()=>key(position,false),2000));}else pressed.delete(position);}
let contentBounds=null,view={zoom:1,x:.5,y:.5},viewTimer=null;
function applyView(){if(!contentBounds)return;const b=viewportBox(contentBounds,view);$('#keys').setAttribute('viewBox',`${b.x} ${b.y} ${b.width} ${b.height}`);}
function changedView(){applyView();clearTimeout(viewTimer);viewTimer=setTimeout(()=>{void window.keymapView.saveViewport?.({...view}).catch(console.error);},160);}
function draw(){clearKeys();nodes.length=0;$('#keys').replaceChildren();if(!snapshot)return;layout();
 for(const shape of snapshot.keys){const node=createKey(shape);$('#keys').append(node.group);nodes.push(node);}
}
let rawStyle=normalizeStyle(),style=resolveStyle(rawStyle,currentTheme());
let shownLayer=null,batteries=[],comboGroup=null,comboLayouts=[];
function layout(){if(!snapshot)return;comboLayouts=snapshotComboLayouts(snapshot,style);contentBounds=bounds([...snapshot.keys,...comboLayouts.flatMap(items=>items.map(comboShape))]);applyView();}
function render(){
 renderBatteries($('#battery-levels'),batteries);
 const index=options.follow&&Number.isInteger(activeLayer)?activeLayer:options.layer||0,layer=snapshot?.layers[index];
 $('#title').textContent=layer?t('overlay.title',{keyboard:snapshot.demo?t('status.demo'):snapshot.deviceName,index,layer:layer.name}):t('keymap.title');
 const opacity=options.opacity??.8,keyOpacity=String(keymapOpacity(options));
 if($('.panel').style) $('.panel').style.opacity='1';
 for(const selector of ['#keys','header','.overlay-footer','#window-controls','#resize-handle']){
  const element=$(selector);if(element?.style)element.style.opacity=keyOpacity;
 }
 applyChrome(document.documentElement,style);
 const normal=normalWindow(options),adjusting=editing&&!normal;
 const border=chromeColors(style.background).border;
 $('.panel').style.borderColor=adjusting?'':border.slice(0,7)+Math.round(parseInt(border.slice(7),16)*opacity).toString(16).padStart(2,'0');
 // The opaque surface belongs to the rounded panel; never fill its outside corners.
 if(document.body.style)document.body.style.background=normal&&(options.opacity??0.8)>=1?style.background:'transparent';
 $('#window-controls').hidden=!normal;
 document.body.classList.toggle('normal-window',normal);document.body.classList.toggle('editing',adjusting);$('#resize-handle').hidden=!adjusting;
 const indicator=indicatorState({status,live,snapshot,options,input,message,connectionPhase});
 const badge=$('#status-indicator');badge.hidden=!indicator;
 if(indicator){$('#status-text').textContent=indicator.text;badge.title=indicator.label;badge.setAttribute('aria-label',indicator.label);if(badge.dataset){badge.dataset.kind=indicator.kind;badge.dataset.surface=chromeColors(style.background).text==='#202124'?'light':'dark';}}
 if(updateBadge?.dataset)updateBadge.dataset.surface=chromeColors(style.background).text==='#202124'?'light':'dark';
 $('#hint').textContent=adjusting?t('overlay.adjustHint'):'';
 panelStyle($('.panel'),{...style,backgroundOpacity:opacity>=1?1:style.backgroundOpacity*opacity});document.querySelector('header').hidden=!style.showHeader&&!adjusting;$('#hint').hidden=!adjusting;
 if(layer&&shownLayer!==layer){shownLayer=layer;nodes.forEach((node,i)=>paintKey(node,presentation(snapshot,index,i,style,layerState,currentLayout()),style));comboGroup?.remove();comboGroup=null;const items=(comboLayouts[index]||[]).map(item=>snapshot.combos?.includes(item.combo)?{...item,combo:{...item.combo,key:comboLegend(item.combo.key)}}:item),combos=items.length?createCombos(items,snapshot.keys,style):{shapes:[]};if(combos.shapes.length){combos.group.querySelectorAll?.('title').forEach((node,i)=>{const {positions,key}=items[i].combo;node.textContent=t('overlay.comboTitle',{keys:positions.join(' + '),label:key.tap});});comboGroup=combos.group;$('#keys').append(comboGroup);}}
}
window.keymapView.onData(value=>{
 if(value.appearance){rawStyle=normalizeStyle(value.appearance);view={...rawStyle.viewport};style=resolveStyle(rawStyle,currentTheme());shownLayer=null;layout();}
 if(value.options){options=value.options;if(options.highlight===false)clearKeys();}if(value.editing!==undefined)editing=value.editing;
 if(value.batteries&&validBatteries(value.batteries))batteries=value.batteries;
 if(value.reset){batteries=[];snapshot=null;activeLayer=null;layerState=null;shownLayer=null;draw();}
 if(value.snapshot){try{snapshot=validateSnapshot(value.snapshot);activeLayer=null;layerState=null;shownLayer=null;draw();}catch{snapshot=null;status='error';draw();}}
 if(value.live!==undefined){live=value.live;if(!live){activeLayer=null;layerState=null;shownLayer=null;clearKeys();}}
 if(value.status){input=value.input??null;message=value.message||'';status=value.status;if(status!=='ready'&&!(status==='locked'&&live)){activeLayer=null;clearKeys();}}
 if(value.activeLayer!==undefined)activeLayer=value.activeLayer;
 if(Object.hasOwn(value,'layerState')){if(JSON.stringify(layerState)!==JSON.stringify(value.layerState))shownLayer=null;layerState=value.layerState;}
 if(value.currentPressed){clearKeys();for(const position of value.currentPressed)key(position,true);}
 const acceptsInput=status==='ready'||status==='locked'&&live;
 if(value.event?.kind==='layer'&&acceptsInput&&snapshot?.layers[value.event.index])activeLayer=value.event.index;
 if(value.event?.kind==='key'&&acceptsInput)key(value.event.position,value.event.pressed);
 if(value.pressed)for(const item of value.pressed)if(Date.now()-item.at<2000)key(item.position,true);
 // A key-only delta already updated its existing SVG node. No surface/chrome work is needed.
 if(value.event?.kind==='key'&&Object.keys(value).length===1)return;
 render();
});
const state={get editing(){return editing&&!normalWindow(options);}};
$('#status-indicator').addEventListener('click',()=>{void window.keymapView.openSettings(settingsAnchor($('#status-indicator'))).catch(error=>{console.error(error);});});
document.querySelector('header').addEventListener('pointerdown',event=>{
 if(!state.editing||event.button!==0||event.target.closest('button'))return;
 event.preventDefault();void window.keymapView.adjust({mode:'move'});
});
const handle=$('#resize-handle');let pointer=null;
handle.addEventListener('pointerdown',event=>{if(!state.editing||event.button!==0)return;pointer=event.pointerId;handle.setPointerCapture(pointer);event.preventDefault();void window.keymapView.adjust({action:'resize-start',x:event.screenX,y:event.screenY});});
handle.addEventListener('pointermove',event=>{if(pointer===event.pointerId)void window.keymapView.adjust({action:'resize',x:event.screenX,y:event.screenY});});
const end=event=>{if(pointer!==event.pointerId)return;pointer=null;void window.keymapView.adjust({action:'resize-end'});};
for(const type of ['pointerup','pointercancel','lostpointercapture'])handle.addEventListener(type,end);

onThemeChange(()=>{style=resolveStyle(rawStyle,currentTheme());shownLayer=null;layout();render();});

// SVG coordinates account for letterboxing, window size and the current viewBox.
const canvas=$('#keys');let pan=null;
function point(event){const p=canvas.createSVGPoint();p.x=event.clientX;p.y=event.clientY;return p.matrixTransform(canvas.getScreenCTM().inverse());}
function interactive(){return normalWindow(options)&&!!snapshot;}
canvas.addEventListener('wheel',event=>{if(!interactive()||!contentBounds)return;event.preventDefault();
 if(event.ctrlKey||event.metaKey){const p=point(event),b=viewportBox(contentBounds,view);view=zoomAt(contentBounds,view,Math.exp(-event.deltaY*.01),(p.x-b.x)/b.width,(p.y-b.y)/b.height);}
 else{const scale=canvas.getScreenCTM().a;view=panBy(contentBounds,view,-event.deltaX/scale,-event.deltaY/scale);}changedView();
},{passive:false});
canvas.addEventListener('pointerdown',event=>{if(!interactive()||event.button!==0||view.zoom<=1)return;pan={id:event.pointerId,point:point(event)};canvas.setPointerCapture(event.pointerId);canvas.classList.add('panning');event.preventDefault();});
canvas.addEventListener('pointermove',event=>{if(pan?.id!==event.pointerId)return;const next=point(event),dx=next.x-pan.point.x,dy=next.y-pan.point.y;view=panBy(contentBounds,view,dx,dy);applyView();pan.point=point(event);changedView();});
for(const type of ['pointerup','pointercancel','lostpointercapture'])canvas.addEventListener(type,event=>{if(pan?.id===event.pointerId){pan=null;canvas.classList.remove('panning');}});
canvas.addEventListener('dblclick',()=>{if(interactive()){view={zoom:1,x:.5,y:.5};changedView();}});

onLayoutChange(()=>{shownLayer=null;render();});
onLanguageChange(()=>{shownLayer=null;render();});
