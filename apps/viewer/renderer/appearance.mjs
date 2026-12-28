import {commonDisplayRules,usDisplayRules} from '@4mplelab/keebline-render/default-display-rules';
import {displayDefinitions,categories} from '@4mplelab/keebline/display';
import {compositeFor,compositeText,categoryFor,applyDisplayRules} from '@4mplelab/keebline-render/display-model';
import {translate,SOURCE_LOCALE} from './i18n.mjs';
import {t,currentLanguage} from './i18n-runtime.mjs';
// Pure display settings shared by the overlay and the preferences preview.
const positions=['center','top','bottom','left','right'];
const hasCustomColors=raw=>['background','keyFill','keyStroke','pressedFill','pressedStroke','inheritedColor'].some(k=>/^#[0-9a-f]{6}$/i.test(raw[k]||''))||['tap','hold','shifted'].some(k=>/^#[0-9a-f]{6}$/i.test(raw[k]?.color||''))||['fill','stroke','color'].some(k=>/^#[0-9a-f]{6}$/i.test(raw.combo?.[k]||''))||Object.values(raw.categoryColors||{}).some(v=>/^#[0-9a-f]{6}$/i.test(v));
export const defaults={background:'auto',backgroundOpacity:1,keyFill:'auto',keyOpacity:1,keyStroke:'auto',strokeWidth:2,radius:8,padding:4,pressedFill:'auto',pressedStroke:'auto',font:'system',showHeader:true,showHint:true,tap:{position:'center',size:24,color:'auto',opacity:1},hold:{position:'top',size:12,color:'auto',opacity:0.8},shifted:{position:'bottom',size:12,color:'auto',opacity:0.8},transparentMode:'symbol',transparentLabel:'▽',referenceLayer:0,inheritedColor:'auto',inheritedOpacity:0.45,symbols:false,useSystemLayout:false,rulesEnabled:true,rules:[],replacements:[],combo:{enabled:true,lines:'auto',width:44,height:32,size:16,opacity:1,fill:'auto',stroke:'auto',color:'auto',lineWidth:1.5},compositeMode:'actions',colorByFunction:false,categoryColors:Object.fromEntries(categories.map(k=>[k,'auto'])),viewport:{zoom:1,x:0.5,y:0.5},definitions:{combos:[],behaviors:{},keys:[]}};
const number=(v,d,min,max)=>typeof v==='number'&&Number.isFinite(v)?Math.min(max,Math.max(min,v)):d;
const color=(v,d)=>v==='auto'||/^#[0-9a-f]{6}$/i.test(v)?v:d;
const text=v=>String(v??'').slice(0,96);
export function normalizeStyle(raw={}){
 const s={...defaults};
 s.paletteMode=['theme','custom'].includes(raw.paletteMode)?raw.paletteMode:hasCustomColors(raw)?'custom':'theme';
 s.customInitialized=typeof raw.customInitialized==='boolean'?raw.customInitialized:hasCustomColors(raw);
 s.customEdited=typeof raw.customEdited==='boolean'?raw.customEdited:hasCustomColors(raw);
 for(const k of ['background','keyFill','keyStroke','pressedFill','pressedStroke','inheritedColor'])s[k]=color(raw[k],defaults[k]);
 for(const [k,min,max]of [['backgroundOpacity',0,1],['keyOpacity',0,1],['strokeWidth',0,10],['radius',0,40],['padding',0,20],['inheritedOpacity',0,1],['referenceLayer',0,31]])s[k]=number(raw[k],defaults[k],min,max);
 s.referenceLayer=Math.floor(s.referenceLayer);
 for(const k of ['showHeader','showHint','symbols','useSystemLayout','rulesEnabled'])s[k]=typeof raw[k]==='boolean'?raw[k]:defaults[k];
 s.font=['system','mono','serif'].includes(raw.font)?raw.font:'system';
 for(const k of ['tap','hold','shifted']){const r=raw[k]||{},d=defaults[k];s[k]={position:positions.includes(r.position)?r.position:d.position,size:number(r.size,d.size,6,48),color:color(r.color,d.color),opacity:number(r.opacity,d.opacity,0,1)};}
 s.transparentMode=raw.transparentMode==='reference'?'reference':'symbol';s.transparentLabel=raw.transparentLabel===undefined?'▽':text(raw.transparentLabel);
 s.replacements=Array.isArray(raw.replacements)?raw.replacements.slice(0,256).filter(r=>r&&typeof r.match==='string'&&r.match.length).map(r=>({match:text(r.match),tap:text(r.tap),hold:text(r.hold),shifted:text(r.shifted)})):[];
 s.rules=Array.isArray(raw.rules)?raw.rules.slice(0,1024).filter(r=>r&&typeof r.key==='string'&&r.key.length>0&&r.key.length<=96).map(r=>{const v={key:r.key,input:text(r.input||r.key)};for(const k of ['tap','hold','shifted'])if(Object.hasOwn(r,k))v[k]=text(r[k]);return v;}):[];
 s.combo={...defaults.combo};const c=raw.combo||{};
 s.combo.enabled=typeof c.enabled==='boolean'?c.enabled:true;s.combo.lines=['auto','always','never'].includes(c.lines)?c.lines:'auto';
 for(const [k,min,max]of [['width',16,160],['height',16,100],['size',6,36],['opacity',0,1],['lineWidth',0,6]])s.combo[k]=number(c[k],defaults.combo[k],min,max);
 for(const k of ['fill','stroke','color'])s.combo[k]=color(c[k],'auto');
 s.compositeMode=['actions','name','off'].includes(raw.compositeMode)?raw.compositeMode:'actions';
 s.colorByFunction=raw.colorByFunction===true;s.categoryColors=Object.fromEntries(categories.map(k=>[k,color(raw.categoryColors?.[k],'auto')]));
 s.viewport={zoom:number(raw.viewport?.zoom,1,1,5),x:number(raw.viewport?.x,0.5,0,1),y:number(raw.viewport?.y,0.5,0,1)};
 s.definitions=displayDefinitions(raw.definitions);
 return s;
}
// Names the app itself gave to presets. They are saved as they are and only shown in the app's language, so switching
// the language never rewrites a preset; a name the user typed is shown unchanged.
const builtinNames={standard:['標準','presets.standard'],symbols:['記号表示（US）','presets.symbolsUs'],lism:['記号表示','presets.symbols'],dark:['標準','presets.standard'],light:['標準（旧ライト）','presets.oldLight']};
export function profileName({id,name}){const [saved,key]=Object.hasOwn(builtinNames,id)?builtinNames[id]:[];return name===saved?t(key):name;}
export function initialProfiles(){return{version:3,selected:'standard',activeKey:null,bindings:[],profiles:[{id:'standard',name:'標準',style:normalizeStyle({rules:commonDisplayRules()})},{id:'symbols',name:'記号表示（US）',style:normalizeStyle({symbols:true,rules:usDisplayRules()})}]};}
function migrateStyle(raw){
 const s=normalizeStyle(raw),legacy={background:['#202124','#f5f5f2'],keyFill:['#3e4146','#ffffff'],keyStroke:['#c5c8cc','#5b6068'],pressedFill:['#a50018'],pressedStroke:['#ffc8cf'],inheritedColor:['#9bcfff']};
 for(const [k,values]of Object.entries(legacy))if(values.includes(s[k]))s[k]='auto';
 for(const [k,values]of Object.entries({tap:['#ffffff','#202124'],hold:['#8ecfff','#165a88'],shifted:['#ffc880','#975900']}))if(values.includes(s[k].color))s[k].color='auto';delete s.paletteMode;delete s.customInitialized;delete s.customEdited;return normalizeStyle(s);
}
export function normalizeProfiles(raw){
 if(raw==null)return initialProfiles();
 if(![1,2,3].includes(raw.version)||!Array.isArray(raw.profiles)||!raw.profiles.length||raw.profiles.length>64)throw Error(t('source.profiles.format'));
 const profiles=raw.profiles.map(p=>{if(!p||typeof p.id!=='string'||!/^[a-zA-Z0-9_-]{1,64}$/.test(p.id)||typeof p.name!=='string'||!p.name.trim())throw Error(t('presets.nameInvalid'));return{id:p.id,name:p.id==='lism'&&p.name==='LisM・記号'?'記号表示':raw.version===1&&p.id==='dark'&&p.name==='ダーク'?'標準':raw.version===1&&p.id==='light'&&p.name==='ライト'?'標準（旧ライト）':p.name.trim().slice(0,80),style:raw.version===1?migrateStyle(p.style):normalizeStyle(p.style)};});
 if(new Set(profiles.map(p=>p.id)).size!==profiles.length||!profiles.some(p=>p.id===raw.selected))throw Error(t('presets.selectionInvalid'));
 const bindings=raw.bindings??[];
 if(!Array.isArray(bindings)||bindings.length>256)throw Error(t('source.profiles.bindings'));
 const entries=bindings.map(b=>{if(!b||typeof b.key!=='string'||!b.key.length||b.key.length>512||!profiles.some(p=>p.id===b.profileId))throw Error(t('source.profiles.bindingPreset'));const entry={key:b.key,profileId:b.profileId};if(b.definitions!==undefined)entry.definitions=displayDefinitions(b.definitions);if(b.aliases!==undefined){if(!Array.isArray(b.aliases)||b.aliases.length>8||b.aliases.some(a=>typeof a!=='string'||!a.length||a.length>512))throw Error(t('presets.aliasInvalid'));entry.aliases=[...new Set(b.aliases)];}return entry;});
 {const all=entries.flatMap(b=>[b.key,...(b.aliases||[])]);if(new Set(all).size!==all.length)throw Error(t('presets.duplicateKeyboard'));}
 const activeKey=raw.version===3?raw.activeKey??null:null;
 if(activeKey!==null&&!entries.some(b=>b.key===activeKey&&b.profileId===raw.selected))throw Error(t('source.profiles.activeKeyboard'));
 return{version:3,selected:raw.selected,activeKey,bindings:entries,profiles};
}
const symbols={Enter:'↵',Esc:'⎋',Tab:'⇥',Space:'␣',Del:'⌦',Shift:'⇧',Ctrl:'⌃',Alt:'⌥',Caps:'⇪',PgUp:'⇞',PgDn:'⇟',Home:'↖',End:'↘'};
function legend(layer,i){return layer?.legends?.[i]||{tap:layer?.labels[i]||'',hold:'',shifted:'',kind:layer?.labels[i]==='▽'?'transparent':'normal'};}
// Keebline names media keys and the parts of a composite in the source language. Only those names are translated: a
// media key is told from a label the user wrote by its key code, a part by its default name.
const source=(key,params)=>translate(SOURCE_LOCALE,key,params);
const mediaKeys={0xe9:'legend.volumeUp',0xea:'legend.volumeDown',0xe2:'legend.mute',0xcd:'legend.playPause',0xb5:'legend.next',0xb6:'legend.previous',0xb7:'legend.stop',0x6f:'legend.brighter',0x70:'legend.dimmer'};
function mediaLabel(text,code){
 const usage=Number(/^zmk:kp:(\d+):0$/.exec(code||'')?.[1]),key=(usage>>>16&255)===0x0c?mediaKeys[usage&0xffff]:undefined,name=key&&source(key);
 return name&&text.endsWith(name)?text.slice(0,-name.length)+t(key):text;
}
/** A combo read from the keyboard keeps no key code, only that its key is a media key. */
export function comboLegend(legend){
 if(legend.category!=='media')return legend;
 const key=Object.values(mediaKeys).find(key=>legend.tap===source(key)||legend.tap.endsWith('+'+source(key)));
 return key?{...legend,tap:legend.tap.slice(0,-source(key).length)+t(key)}:legend;
}
function partName(kind,label,index){
 const key=kind==='tap-dance'?'legend.times':kind==='mod-morph'?index?'legend.modified':'legend.normal':kind==='hold-tap'?index?'legend.hold':'legend.tap':null;
 return key&&label===source(key,{count:index+1})?t(key,{count:index+1}):label;
}
const partKeys=a=>[a.tap,a.hold,a.shifted].filter(Boolean).join(' / ');
/** The composite as it is drawn, and its one-line description for the tooltip. */
function compositeView(composite){
 if(currentLanguage().locale===SOURCE_LOCALE)return{composite,text:compositeText(composite)};
 const actions=composite.actions.map((a,i)=>({...a,label:partName(composite.kind,a.label,i)}));
 const text=actions.map(a=>t('legend.action',{label:a.label,keys:partKeys(a)})).join(t('common.partSeparator'));
 // The key drawing puts a full-width colon after a label; write the label into the text to follow the language.
 return{text,composite:composite.kind==='macro'?{...composite,name:composite.name||t('legend.macro')}:{...composite,actions:actions.map(a=>a.label?{...a,label:'',tap:t('legend.action',{label:a.label,keys:a.tap})}:a)}};
}
export function presentation(snapshot,layerIndex,i,style,layerState=null,systemLayout=null){
 const layer=snapshot.layers[layerIndex];let label=legend(layer,i),original=layer?.labels[i]||'',inherited=false,reference=false;
 if(label.kind==='transparent'){
  if(style.transparentMode==='reference'){
   const ids=layerState?.layerOrder,active=layerState?.activeLayerIds,selected=layer?.id;
   const candidates=ids&&active&&active.includes(selected)?ids.slice(Math.max(0,ids.indexOf(layerState.defaultLayerId)),ids.indexOf(selected)).reverse().filter(id=>active.includes(id)).map(id=>snapshot.layers.find(l=>l.id===id)).filter(Boolean):layerState?[]:[snapshot.layers[style.referenceLayer]].filter(other=>other&&other!==layer);
   for(const other of candidates){const next=legend(other,i);if(next.kind!=='transparent'){label=next;original=other.labels[i];inherited=true;reference=snapshot.layers.indexOf(other);break;}}
  }
  if(reference===false)label={...label,tap:style.transparentLabel,hold:'',shifted:'',kind:'transparent'};
 }
 const shown=mediaLabel(original,label.tapKey);label={...label,tap:mediaLabel(label.tap||'',label.tapKey),hold:mediaLabel(label.hold||'',label.holdKey)};const composite=compositeFor(label,style.definitions||{keys:[],behaviors:{}},i,reference!==false?snapshot.layers[reference]:layer);
 const view=composite&&style.compositeMode!=='off'?compositeView(composite):null;
 if(view){label.composite=view.composite;label.tap=composite.name||label.tap;label.hold='';label.shifted='';}
 // Turning the rules off keeps them saved and shows the keys as if there were none.
 const rules=style.rulesEnabled===false?[]:style.rules||[],applied=applyDisplayRules(label,rules),whole=applied.whole;label=applied.legend;
 if(style.useSystemLayout&&systemLayout?.supported&&!whole){for(const role of ['tap','hold']){const key=label[role+'Key'];if(key&&!rules.some(rule=>rule.key===key)){const text=systemLayout.characters[key];if(typeof text==='string'&&text.length<=16)label[role]=text;}}}
 const replace=style.replacements.find(r=>r.match===original||r.match===shown);
 const result={...label,...replace,inherited,title:reference!==false?t(layerState?'legend.inherited':'legend.reference',{layer:reference,label:shown}):shown};
 if(view)result.title+=t('common.partSeparator')+view.text;
 result.category=categoryFor(result);
 if(style.symbols)for(const k of ['tap','hold','shifted'])result[k]=String(result[k]||'').split('+').map(t=>symbols[t]||t).join('+');
 return result;
}
