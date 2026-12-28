import {infoButton} from './popover.mjs';
import {t,localize,errorText,onLanguageChange} from './i18n-runtime.mjs';
import {currentLayout,onLayoutChange} from './keyboard-layout.mjs';
import {definitionIssues} from '@4mplelab/keebline/display';
import {parseDisplayYaml,exportDisplayYaml,displayExample} from '@4mplelab/keebline-zmk/display-config';
import {categories} from '@4mplelab/keebline-render/display-model';
import {importDrawerConfig,exportRuleYaml,parseRuleYaml,drawerPreview} from '@4mplelab/keebline-zmk/drawer-config';
import {glyphPath} from '@4mplelab/keebline-render/glyphs';
import {onThemeChange,currentTheme} from './theme-runtime.mjs';
import {resolveStyle,setPaletteMode} from './theme.mjs';
import {profileStore} from './appearance-runtime.mjs';
import {normalizeStyle,presentation,profileName} from './appearance.mjs';
import {createKey,paintKey,panelStyle} from '@4mplelab/keebline-render/key-svg';
// The 「デザイン」 tab (root) and the 「文字・記号」 tab (conversionRoot) edit the same preset.
const root=document.querySelector('#appearance-settings'),conversionRoot=document.querySelector('#conversion-settings')||root;
const el=(tag,text,parent=root)=>{const n=document.createElement(tag);if(text)n.textContent=text;parent?.append(n);return n;};
const status=el('p',t('presets.loading')),conversionSaveStatus=conversionRoot===root?status:el('p',t('presets.loading'),conversionRoot);
for(const node of new Set([status,conversionSaveStatus])){node.setAttribute('role','status');node.className='hint settings-feedback';}
function saveStatus({state,key,error}){for(const node of new Set([status,conversionSaveStatus])){node.hidden=!key;node.setAttribute('data-state',state==='error'?'error':'saving');node.textContent=key?t(key,{error:error&&errorText(error)}):'';}}
let data,current,connectedSnapshot=null,definitionStatus=null;let automaticColors=[],layoutToggle,layoutHint,updateExample=()=>{},updateLock=()=>{};
let designTab='all',previewIndex=0,exampleIndex=0,previewPanel,previewNodes,uid=0,openMenu=null;
window.addEventListener?.('viewer:snapshot',event=>{connectedSnapshot=event.detail;definitionStatus?.();});
document.addEventListener?.('click',event=>{if(openMenu&&!openMenu.wrap.contains(event.target)){openMenu.menu.hidden=true;openMenu.button.setAttribute('aria-expanded','false');openMenu=null;}});
function save(){profileStore.save();}
function changed(){preview();save();updateLayoutHint();updateExample();}
const nextId=()=>`appearance-${++uid}`;
const percent={min:0,max:100,step:1,scale:100,unit:'%'};
const positions=['center','top','bottom','left','right'];
// Choices of a select: the saved values with the message that names each.
const choices=(...pairs)=>pairs.map(([value,key])=>[value,t(key)]);
const sample=drawerPreview();

/** One control bound to a style path. The row around it shows the name; the control carries it as aria-label. */
function control(parent,name,path,type='number',extra={}){
 const n=el(type==='select'?'select':'input','',parent);n.id=nextId();n.setAttribute('aria-label',name);
 const scale=extra.scale??1,numeric=['number','range'].includes(type);
 const [first,second]=path.split('.'),read=()=>second?current.style[first][second]:current.style[first];
 if(type==='select')for(const [value,text]of extra.options){const o=el('option',text,n);o.value=value;}
 else n.type=type;
 if(type==='checkbox'){n.className='switch';n.setAttribute('role','switch');}
 for(const k of ['min','max','step'])if(extra[k]!==undefined)n[k]=extra[k];
 let output;if(type==='range'){output=el('output','',parent);output.className='slider-value';output.setAttribute('for',n.id);}
 const show=()=>{if(output)output.textContent=String(n.value);};
 if(type==='color'){const update=()=>{const style=resolveStyle(normalizeStyle(current.style),currentTheme());n.value=second?style[first][second]:style[first];n.disabled=current.style.paletteMode!=='custom';};automaticColors.push(update);update();}
 else if(type==='checkbox')n.checked=read();else n.value=numeric?Number((read()*scale).toFixed(6)):read();
 show();
 n.addEventListener('input',()=>{
  if(numeric&&(String(n.value).trim()===''||!Number.isFinite(Number(n.value))))return;
  const value=type==='checkbox'?n.checked:numeric?Number(n.value)/scale:n.value;
  if(second)current.style[first][second]=value;else current.style[first]=value;
  if(type==='color')current.style.customEdited=true;show();changed();
 });
 return n;
}
/** A card: an optional heading with its (i), then the body. */
function card(parent,title,info){
 const wrap=el('section','',parent);wrap.className='settings-card';
 if(title){const heading=el('div','',wrap);heading.className='card-heading';el('h2',title,heading);if(info)heading.append(infoButton(title,info));}
 return wrap;
}
/** Name on the left (fixed width, with its (i)), the value right next to it. */
function row(parent,name,info,id){
 const r=el('div','',parent);r.className='design-row';const box=el('span','',r);box.className='design-name';const label=el(id?'label':'span',name,box);if(id)label.htmlFor=id;
 if(info)box.append(infoButton(name,info));
 const value=el('span','',r);value.className='design-value';return value;
}
function setting(parent,name,path,type,extra={},info){
 const value=row(parent,name,info,`appearance-${uid+1}`);const n=control(value,name,path,type,extra);
 if(extra.unit)el('span',extra.unit,value).className='unit';return n;
}
/** A switch with its name on the right. */
function toggle(parent,name,path,info){
 const r=el('div','',parent);r.className='switch-row';const n=control(r,name,path,'checkbox');
 const label=el('label',name,r);label.htmlFor=n.id;label.className='switch-name';if(info)r.append(infoButton(name,info));return n;
}
function swatches(parent,fields){const grid=el('div','',parent);grid.className='swatches';for(const [name,path]of fields){const item=el('label','',grid);item.className='swatch';control(item,name,path,'color');el('span',name,item);}return grid;}
function hint(text,parent){const node=el('p',text,parent);node.className='hint';return node;}
function segmented(parent,label,options,selected,pick){
 const group=el('div','',parent);group.className='segmented';group.setAttribute('role','group');group.setAttribute('aria-label',label);
 const buttons=options.map((text,i)=>{const b=el('button',text,group);b.type='button';b.onclick=()=>{pick(i);for(const [j,other]of buttons.entries())other.setAttribute('aria-pressed',String(j===i));};b.setAttribute('aria-pressed',String(i===selected));return b;});
 return group;
}
function confirmDialog(message,note,action,label,run){
 const dialog=el('dialog');el('p',message,dialog);if(note)hint(note,dialog);const buttons=el('div','',dialog);buttons.className='buttons dialog-buttons';
 const cancel=el('button',t('common.cancel'),buttons),ok=el('button',action,buttons);if(label)ok.className=label;
 cancel.onclick=()=>dialog.close();ok.onclick=()=>{dialog.close();run();};dialog.onclose=()=>dialog.remove();dialog.showModal();return dialog;
}
const texts=(...keys)=>keys.map(key=>t(key));
/** プリセット + its (i); in the design tab also the ⋯ menu (rename, duplicate, reset, delete). */
function presetRow(parent,ariaLabel,withMenu){
 const value=row(parent,t('presets.heading'),texts('presets.help1','presets.help2','presets.help3'));
 const select=el('select','',value);select.setAttribute('aria-label',ariaLabel);for(const p of data.profiles){const o=el('option',profileName(p),select);o.value=p.id;}select.value=data.selected;select.onchange=()=>profileStore.choose(select.value);
 if(withMenu){
  const wrap=el('span','',value);wrap.className='menu-wrap';const button=el('button','⋯',wrap);button.type='button';button.className='icon-button';button.setAttribute('aria-label',t('presets.actions'));button.setAttribute('aria-haspopup','menu');button.setAttribute('aria-expanded','false');
  const menu=el('div','',wrap);menu.className='menu';menu.setAttribute('role','menu');menu.hidden=true;
  const close=()=>{menu.hidden=true;button.setAttribute('aria-expanded','false');openMenu=null;};
  button.onclick=event=>{event?.stopPropagation?.();if(!menu.hidden)return close();menu.hidden=false;button.setAttribute('aria-expanded','true');openMenu={wrap,menu,button};};
  const item=(text,run,className='')=>{const b=el('button',text,menu);b.type='button';b.setAttribute('role','menuitem');b.className=`menu-item ${className}`.trim();b.onclick=()=>{close();run();};return b;};
  item(t('presets.rename'),()=>{const dialog=el('dialog'),name=profileName(current);el('h2',t('presets.nameTitle'),dialog);const input=el('input','',dialog);input.type='text';input.maxLength=80;input.value=name;input.className='dialog-input';input.setAttribute('aria-label',t('presets.nameTitle'));const buttons=el('div','',dialog);buttons.className='buttons dialog-buttons';const cancel=el('button',t('common.cancel'),buttons),ok=el('button',t('presets.renameConfirm'),buttons);ok.className='primary';cancel.onclick=()=>dialog.close();ok.onclick=()=>{const next=input.value.trim();if(next&&next!==name)current.name=next;dialog.close();render();save();};dialog.onclose=()=>dialog.remove();dialog.showModal();});
  item(t('presets.duplicate'),()=>{const id=crypto.randomUUID(),p={id,name:t('presets.copyName',{name:profileName(current)}).slice(0,80),style:normalizeStyle(current.style)};data.profiles.push(p);profileStore.choose(id);}).disabled=data.profiles.length>=64;
  el('div','',menu).className='menu-separator';
  item(t('presets.restore'),()=>confirmDialog(t('presets.restoreQuestion',{name:profileName(current)}),t(['standard','symbols','lism'].includes(current.id)?'presets.restoreNote':'presets.restoreNoteCustom'),t('presets.restoreConfirm'),'',()=>{void profileStore.resetProfile(current.id).catch(error=>{status.textContent=errorText(error);});}));
  item(t('presets.delete'),()=>confirmDialog(t('presets.deleteQuestion',{name:profileName(current)}),'',t('presets.deleteConfirm'),'danger',()=>profileStore.remove(current.id)),'menu-danger').disabled=data.profiles.length<=1;
 }
 return select;
}
function preview(){
 if(!previewNodes)return;for(const update of automaticColors)update();
 const s=resolveStyle(normalizeStyle({...current.style,definitions:profileStore.definitions}),currentTheme());panelStyle(previewPanel,s);
 previewNodes.forEach((n,i)=>paintKey(n,presentation(sample,previewIndex,i,s,null,currentLayout()),s));
}
function editorBlock(parent){const block=el('div','',parent);block.className='editor-block';block.hidden=true;return block;}
function openToggle(button,block){button.setAttribute('aria-expanded','false');button.onclick=()=>{block.hidden=!block.hidden;button.setAttribute('aria-expanded',String(!block.hidden));};}

// Example keys for 「キーに出す文字の決まり方」: the FW's name and the key the rules look up.
// Example keys for 「例のキーで確かめる」, as the FW gives them: one per way a key's text gets decided.
const kp=(tap,code)=>({label:tap,name:tap,legend:{tap,hold:'',shifted:'',kind:'normal',tapKey:`zmk:kp:${code}:0`,lookupKeys:[`zmk:kp:${code}:0`]}});
const exampleKeys=()=>[kp('Shift+1',34013214),kp('Shift+2',34013215),kp('Ctrl+C',17235974),
 {label:t('labels.exampleHold'),name:'Ctrl / A',legend:{tap:'A',hold:'Ctrl',shifted:'',kind:'dual',tapKey:'zmk:kp:458756:0',holdKey:'zmk:kp:458976:0',lookupKeys:['zmk:mt:458976:458756']}},
 {label:t('labels.exampleMouse'),name:'&mmv 64936',legend:{tap:'&mmv 64936',hold:'',shifted:'',kind:'custom',behavior:'&mmv',lookupKeys:['zmk:mmv:64936:0','zmk:mmv:up']}}];
/** The examples, plus the first 「文字列の置き換え」 when there is one (it only applies to that exact name). */
function examples(){const r=current.style.replacements.find(x=>x.match);return r?[...exampleKeys(),{label:t('labels.exampleReplace',{match:r.match}),name:r.match,legend:{tap:r.match,hold:'',shifted:'',kind:'normal'}}]:exampleKeys();}
/** How ①→④ decide each part (tap, and hold when there is one) of `example` — mirrors presentation(). */
function traceExample(example,style,layout){
 const legend=example.legend,rulesOn=style.rulesEnabled!==false,rules=rulesOn?style.rules:[];
 const replace=style.replacements.find(r=>r.match&&r.match===example.name);
 const whole=(legend.lookupKeys||[]).map(key=>rules.find(r=>r.key===key)).find(Boolean);
 return (legend.hold?['tap','hold']:['tap']).map(role=>{
  const key=legend[`${role}Key`],own=key&&rules.find(r=>r.key===key);
  const rule=whole?(Object.hasOwn(whole,role)?whole[role]:undefined):own&&Object.hasOwn(own,'tap')?own.tap:undefined;
  const os=!style.useSystemLayout?{miss:'labels.missOff'}:!layout.supported?{miss:'labels.missUnavailable'}:!key?{miss:'labels.missNotCharacter'}:whole||own?{miss:'labels.missRule'}:typeof layout.characters?.[key]==='string'&&layout.characters[key].length<=16?{value:layout.characters[key]}:{miss:'labels.missNoCharacter'};
  const checks=[replace?{value:replace[role]}:{miss:'labels.missNone'},rule!==undefined?{value:rule}:{miss:rulesOn?'labels.missNoRule':'labels.missOff'},os,{value:legend[role]}];
  let decided;const steps=checks.map(check=>{if(decided!==undefined)return{state:'unreached'};if(check.value!==undefined){decided=check.value;return{state:'used',value:check.value};}return{state:'skip',miss:check.miss};});
  return{role,steps,decided};
 });
}
const shown=text=>/\$\$mdi:/.test(text??'')?t('labels.icon'):text===''?t('labels.empty'):text;

function renderLabels(){
 const presetCard=card(conversionRoot);presetRow(presetCard,t('presets.labelsLabel'),false);
 hint(t('labels.autosave'),presetCard);presetCard.append(conversionSaveStatus);

 const order=card(conversionRoot,t('labels.order'),texts('labels.orderHelp1','labels.orderHelp2','labels.orderHelp3'));
 hint(t('labels.orderHint'),order);
 const steps=el('ol','',order);steps.className='steps';
 const step=number=>{const li=el('li','',steps);li.className='step';el('span',String(number),li).className='step-badge';const body=el('div','',li);body.className='step-body';return{li,body};};
 const title=(parent,text,info,extra)=>{const t=el('div','',parent);t.className='step-title';if(extra)t.append(extra);el('span',text,t).className='step-name';t.append(infoButton(text,info));return t;};

 // ① Whole-label replacements (applied over everything below).
 const s1=step(1);const t1=title(s1.body,t('labels.replace'),texts('labels.replaceHelp1','labels.replaceHelp2'));
 const replacementCount=el('span','',t1);replacementCount.className='step-count';
 const replacementButtons=el('div','',s1.body);replacementButtons.className='buttons';const editReplacements=el('button',t('labels.edit'),replacementButtons);
 const replacementBlock=editorBlock(s1.body);openToggle(editReplacements,replacementBlock);
 hint(t('labels.replaceHint'),replacementBlock);const rows=el('div','',replacementBlock);
 const drawRows=()=>{rows.replaceChildren();replacementCount.textContent=t('labels.count',{count:current.style.replacements.length});current.style.replacements.forEach((r,i)=>{const line=el('div','',rows);line.className='replacement-row';for(const [key,name]of choices(['match','labels.match'],['tap','labels.tap'],['hold','labels.hold'],['shifted','labels.shiftedTop'])){const label=el('label',name,line),input=el('input','',label);input.value=r[key];input.maxLength=96;input.onchange=()=>{current.style.replacements[i][key]=input.value;changed();};}const del=el('button',t('labels.remove'),line);del.onclick=()=>{current.style.replacements.splice(i,1);drawRows();changed();};});};drawRows();
 const add=el('button',t('labels.addReplacement'),replacementBlock);add.onclick=()=>{if(current.style.replacements.length>=256)return;current.style.replacements.push({match:'',tap:'',hold:'',shifted:''});drawRows();};

 // ② Rules by key code (keymap-drawer).
 const s2=step(2);const docs=el('a',t('labels.drawerDocs'),null);docs.href='https://github.com/caksoylar/keymap-drawer/blob/main/CONFIGURATION.md#parse-configuration';docs.onclick=event=>{event.preventDefault();void window.viewer?.openConversionDocs?.().catch(error=>{importStatus.textContent=errorText(error);});};
 const rulesRow=el('div','',s2.body);rulesRow.className='step-title';const rulesSwitch=control(rulesRow,t('labels.rulesUse'),'rulesEnabled','checkbox');
 const rulesName=el('label',t('labels.rules'),rulesRow);rulesName.htmlFor=rulesSwitch.id;rulesName.className='step-name';
 rulesRow.append(infoButton(t('labels.rules'),[...texts('labels.rulesHelp1','labels.rulesHelp2','labels.rulesHelp3'),docs]));
 const ruleCount=el('span','',rulesRow);ruleCount.className='step-count';
 const ruleButtons=el('div','',s2.body);ruleButtons.className='buttons';const importButton=el('button',t('labels.importYaml'),ruleButtons),editRules=el('button',t('labels.edit'),ruleButtons);
 const file=el('input','',s2.body);file.type='file';file.accept='.yaml,.yml';file.hidden=true;let importTarget=current;importButton.onclick=()=>{importTarget=current;file.click();};
 const importStatus=el('p','',s2.body);importStatus.className='hint';importStatus.setAttribute('role','status');
 const ruleBlock=editorBlock(s2.body);openToggle(editRules,ruleBlock);
 hint(t('labels.rulesHint'),ruleBlock);
 const editor=el('textarea','',ruleBlock);editor.className='yaml-editor';editor.spellcheck=false;editor.setAttribute('aria-label',t('labels.rulesYaml'));
 const drawRules=()=>{editor.value=exportRuleYaml(current.style.rules);ruleCount.textContent=t('labels.count',{count:current.style.rules.length});};drawRules();
 const yamlButtons=el('div','',ruleBlock);yamlButtons.className='buttons';const apply=el('button',t('labels.saveYaml'),yamlButtons),restore=el('button',t('labels.restoreSaved'),yamlButtons);
 apply.onclick=async()=>{try{const rules=parseRuleYaml(editor.value);current.style.rules=rules;ruleCount.textContent=t('labels.count',{count:rules.length});changed();await profileStore.flush();importStatus.textContent=t('labels.rulesSaved',{count:rules.length});}catch(error){importStatus.textContent=t('labels.saveError',{error:errorText(error)});}};
 restore.onclick=()=>{drawRules();importStatus.textContent=t('labels.rulesRestored');};
 file.onchange=async()=>{try{const selected=file.files?.[0];if(!selected)return;if(selected.size>1_000_000)throw Error(t('source.rules.tooLarge'));const imported=importDrawerConfig(await selected.text());const destination=importTarget;if(!data.profiles.some(p=>p===destination))throw Error(t('labels.importTargetMissing'));destination.style.rules=imported.rules;if(current===destination){drawRules();changed();}else save();
  const missing=imported.rules.flatMap(r=>['tap','hold','shifted'].map(k=>r[k])).filter(v=>v?.includes('$$mdi:')&&!glyphPath(v));
  importStatus.textContent=[t('labels.imported',{name:selected.name,count:imported.rules.length}),imported.warnings.length&&t('labels.importUnsupported',{count:imported.warnings.length,list:imported.warnings.map(localize).join(t('common.listSeparator'))}),missing.length&&t('labels.importMissingIcons',{count:missing.length})].filter(Boolean).join(t('common.partSeparator'));
 }catch(error){importStatus.textContent=errorText(error);}finally{file.value='';}};

 // ③ The OS input source.
 const s3=step(3);const osRow=el('div','',s3.body);osRow.className='step-title';layoutToggle=control(osRow,t('labels.layout'),'useSystemLayout','checkbox');layoutToggle.setAttribute('aria-describedby','os-layout-state');
 const osName=el('label',t('labels.layout'),osRow);osName.htmlFor=layoutToggle.id;osName.className='step-name';
 osRow.append(infoButton(t('labels.layoutTitle'),texts('labels.layoutHelp1','labels.layoutHelp2','labels.layoutHelp3')));
 layoutHint=hint('',s3.body);layoutHint.id='os-layout-state';

 // ④ Nothing: the FW's name.
 const s4=step(4);title(s4.body,t('labels.asIs'),texts('labels.asIsHelp1','labels.asIsHelp2'));
 hint(t('labels.asIsHint'),s4.body);

 // Last: names to symbols, over whichever step decided.
 const finish=el('div','',order);finish.className='step-finish';
 toggle(finish,t('labels.symbols'),'symbols',texts('labels.symbolsHelp1','labels.symbolsHelp2'));
 hint(t('labels.symbolsHint'),finish);
 // 「例のキーで確かめる」: kept apart from the settings above, which apply to every key.
 const checkCard=card(conversionRoot,t('labels.check'));
 hint(t('labels.checkHint1'),checkCard);hint(t('labels.checkHint2'),checkCard);
 const exampleChoices=examples();if(exampleIndex>=exampleChoices.length)exampleIndex=0;
 const exampleRow=el('div','',checkCard);exampleRow.className='example-row';segmented(exampleRow,t('labels.example'),exampleChoices.map(k=>k.label),exampleIndex,i=>{exampleIndex=i;updateExample();});
 const trace=el('div','',checkCard);trace.className='trace';const traceList=el('div','',trace);traceList.className='trace-list';
 const resultBox=el('div','',trace);resultBox.className='trace-key';const resultPanel=el('div','',resultBox);resultPanel.className='result-key';const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');svg.setAttribute('viewBox','0 0 100 100');svg.setAttribute('aria-label',t('labels.exampleView'));resultPanel.append(svg);
 const resultNode=createKey({x:0,y:0,width:100,height:100,r:0,rx:0,ry:0});svg.append(resultNode.group);el('span',t('labels.exampleCaption'),resultBox).className='hint';
 const resultNote=hint('',checkCard);resultNote.className+=' trace-note';
 const stepNames=texts('labels.replace','labels.rules','labels.layoutTitle','labels.stepAsIs');
 updateExample=()=>{
  const example=examples()[exampleIndex]||examples()[0],s=current.style,layout=currentLayout(),parts=traceExample(example,s,layout);
  traceList.replaceChildren();
  for(const part of parts){
   if(parts.length>1)el('p',t(part.role==='tap'?'labels.roleTap':'labels.roleHold',{text:example.legend[part.role]}),traceList).className='trace-role';
   const list=el('ol','',traceList);list.className='trace-steps';
   part.steps.forEach((step,i)=>{const li=el('li','',list);li.setAttribute('data-state',step.state);el('span',String(i+1),li).className='trace-badge';el('span',stepNames[i],li).className='trace-name';
    el('span',step.state==='used'?t('labels.decided',{text:shown(step.value)}):step.state==='skip'?t('labels.next',{reason:t(step.miss)}):t('labels.unreached'),li).className='trace-result';});
  }
  const snapshot={layers:[{id:0,labels:[example.name],legends:[example.legend]}]};
  const style=resolveStyle(normalizeStyle({...s,definitions:{combos:[],behaviors:{},keys:[]}}),currentTheme());panelStyle(resultPanel,style);
  const legend=presentation(snapshot,0,0,style,null,layout);paintKey(resultNode,legend,style);
  const renamed=s.symbols&&parts.some(part=>legend[part.role]!==part.decided);
  resultNote.textContent=renamed?t('labels.renamed'):'';
 };
 updateExample();

 // Combos and composite behaviours: kept per keyboard, not per preset.
 const combo=card(conversionRoot,t('definitions.heading'),texts('definitions.help1','definitions.help2','definitions.help3'));
 const displayStatus=el('p','',combo);displayStatus.className='hint';displayStatus.setAttribute('role','status');
 const comboButtons=el('div','',combo);comboButtons.className='buttons';const editDefinitions=el('button',t('definitions.edit'),comboButtons);
 const definitions=editorBlock(combo);openToggle(editDefinitions,definitions);
 hint(profileStore.target?t('definitions.forKeyboard',{name:profileStore.target.name}):t('definitions.forPreset'),definitions);
 hint(t('definitions.hint'),definitions);
 const displayEditor=el('textarea','',definitions);displayEditor.className='yaml-editor';displayEditor.spellcheck=false;displayEditor.setAttribute('aria-label',t('definitions.yaml'));displayEditor.value=exportDisplayYaml(profileStore.definitions);
 const displayButtons=el('div','',definitions);displayButtons.className='buttons';const displayApply=el('button',t('definitions.save'),displayButtons),displayRestore=el('button',t('labels.restoreSaved'),displayButtons),displayExampleButton=el('button',t('definitions.example'),displayButtons),displayImport=el('button',t('definitions.import'),displayButtons);
 const displayFile=el('input','',definitions);displayFile.type='file';displayFile.accept='.yaml,.yml';displayFile.hidden=true;const editStatus=el('p','',definitions);editStatus.className='hint';editStatus.setAttribute('role','status');
 const countDefinitions=()=>{const d=profileStore.definitions,issues=definitionIssues(d,connectedSnapshot);displayStatus.textContent=[t('definitions.summary',{owner:profileStore.target?t('definitions.ownerKeyboard',{name:profileStore.target.name}):t('definitions.ownerPreset'),combos:d.combos.length,actions:Object.keys(d.behaviors).length+d.keys.length}),issues.length&&t('definitions.issues',{list:issues.map(localize).join(t('common.listSeparator'))})].filter(Boolean).join(t('common.partSeparator'));};definitionStatus=countDefinitions;countDefinitions();
 displayApply.onclick=async()=>{try{const parsed=parseDisplayYaml(displayEditor.value);profileStore.setDefinitions(parsed.definitions);changed();await profileStore.flush();countDefinitions();editStatus.textContent=[t('definitions.saved'),parsed.warnings.map(localize).join(' ')].filter(Boolean).join(t('common.partSeparator'));}catch(error){editStatus.textContent=t('labels.saveError',{error:errorText(error)});}};
 displayRestore.onclick=()=>{displayEditor.value=exportDisplayYaml(profileStore.definitions);editStatus.textContent=t('definitions.restored');};
 displayExampleButton.onclick=()=>{displayEditor.value=localize(displayExample);editStatus.textContent=t('definitions.exampleLoaded');};
 let displayTarget;displayImport.onclick=()=>{displayTarget=current;displayFile.click();};displayFile.onchange=async()=>{try{const f=displayFile.files?.[0];if(!f)return;if(f.size>1_000_000)throw Error(t('definitions.tooLarge'));const parsed=parseDisplayYaml(await f.text());if(current!==displayTarget)throw Error(t('definitions.presetChanged'));displayEditor.value=exportDisplayYaml(parsed.definitions);editStatus.textContent=[t('definitions.imported'),...parsed.warnings.map(localize)].join(' ');}catch(error){editStatus.textContent=errorText(error);}finally{displayFile.value='';}};
}

function renderDesign(){
 const presetCard=card(root);presetRow(presetCard,t('presets.designLabel'),true);
 hint(profileStore.target?t('presets.usedBy',{name:profileStore.target.name}):t('presets.usedDisconnected'),presetCard);presetCard.append(status);

 const previewCard=card(root);const heading=el('div','',previewCard);heading.className='card-heading';el('h2',t('design.preview'),heading);
 segmented(heading,t('design.previewChoice'),texts('design.previewNormal','design.previewTransparent'),previewIndex,i=>{previewIndex=i;preview();});
 previewPanel=el('div','',previewCard);previewPanel.className='appearance-preview';const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');svg.setAttribute('viewBox','0 0 400 100');svg.setAttribute('aria-label',t('design.previewLabel'));previewPanel.append(svg);
 previewNodes=Array.from({length:4},(_,i)=>{const n=createKey({x:i*100,y:0,width:100,height:100,r:0,rx:0,ry:0});svg.append(n.group);return n;});
 hint(t('design.previewHint'),previewCard);

 const tabsCard=card(root);const tablist=el('div','',tabsCard);tablist.className='subtabs';tablist.setAttribute('role','tablist');tablist.setAttribute('aria-label',t('design.tabs'));
 const lockNote=hint(t('design.locked'),tabsCard);lockNote.className+=' lock-note';
 const defs=choices(['all','design.tabAll'],['key','design.tabKey'],['text','design.tabText'],['trans','design.tabTransparent'],['combo','design.tabCombo'],['cat','design.tabCategory'],['view','design.tabView']);
 const panels={},buttons={};
 const show=id=>{designTab=id;for(const [key,panel]of Object.entries(panels)){panel.hidden=key!==id;buttons[key].setAttribute('aria-selected',String(key===id));buttons[key].tabIndex=key===id?0:-1;}updateLock();};
 for(const [id,name]of defs){const b=el('button',name,tablist);b.type='button';b.setAttribute('role','tab');b.id=`design-tab-${id}`;b.setAttribute('aria-controls',`design-panel-${id}`);b.onclick=()=>show(id);buttons[id]=b;const panel=el('div','',tabsCard);panel.className='subtab-panel';panel.id=`design-panel-${id}`;panel.setAttribute('role','tabpanel');panel.setAttribute('aria-labelledby',b.id);panels[id]=panel;}
 updateLock=()=>{lockNote.hidden=current.style.paletteMode==='custom'||['all','view'].includes(designTab);};

 // 全体: everything that is not one key.
 let p=panels.all;
 const paletteValue=row(p,t('design.palette'),texts('design.paletteHelp1','design.paletteHelp2','design.paletteHelp3'));
 const palette=el('select','',paletteValue);palette.setAttribute('aria-label',t('design.palette'));for(const [value,text]of choices(['theme','design.paletteTheme'],['custom','design.paletteCustom'])){const option=el('option',text,palette);option.value=value;}
 palette.value=current.style.paletteMode;palette.onchange=()=>{current.style=setPaletteMode(current.style,palette.value,currentTheme());save();render();};
 setting(p,t('design.background'),'background','color');
 setting(p,t('design.backgroundOpacity'),'backgroundOpacity','number',percent);
 setting(p,t('design.font'),'font','select',{options:choices(['system','design.fontSystem'],['mono','design.fontMono'],['serif','design.fontSerif'])});
 toggle(p,t('design.showHeader'),'showHeader');

 // キー
 p=panels.key;
 const colors=row(p,t('design.colors'));swatches(colors,[[t('design.colorKey'),'keyFill'],[t('design.colorBorder'),'keyStroke'],[t('design.colorPressed'),'pressedFill'],[t('design.colorPressedBorder'),'pressedStroke']]);
 setting(p,t('design.keyOpacity'),'keyOpacity','number',percent);
 setting(p,t('design.borderWidth'),'strokeWidth','range',{min:0,max:10,step:0.5},texts('design.sizeHelp1','design.sizeHelp2','design.sizeHelp3'));
 setting(p,t('design.radius'),'radius','range',{min:0,max:40,step:1});
 setting(p,t('design.gap'),'padding','range',{min:0,max:20,step:1});

 // 文字: one line per label, the same columns.
 p=panels.text;const table=el('div','',p);table.className='label-table';
 for(const head of ['',...texts('design.columnPosition','design.columnSize','design.columnColor','design.columnOpacity')])el('span',head,table).className='label-table-head';
 for(const [role,name,info]of [['tap',t('design.labelTap')],['hold',t('design.labelHold')],['shifted',t('design.labelShifted'),texts('design.shiftedHelp1','design.shiftedHelp2')]]){
  const cell=el('span','',table);cell.className='label-table-name';el('span',name,cell);if(info)cell.append(infoButton(name,info));
  control(el('span','',table),t('design.labelPosition',{label:name}),`${role}.position`,'select',{options:positions.map(value=>[value,t(`design.${value}`)])});
  const size=el('span','',table);size.className='label-table-size';control(size,t('design.labelSize',{label:name}),`${role}.size`,'range',{min:6,max:48,step:1});
  control(el('span','',table),t('design.labelColor',{label:name}),`${role}.color`,'color');
  const op=el('span','',table);op.className='label-table-opacity';control(op,t('design.labelOpacity',{label:name}),`${role}.opacity`,'number',percent);el('span','%',op).className='unit';
 }

 // 透過キー
 p=panels.trans;
 setting(p,t('design.transparentMode'),'transparentMode','select',{options:choices(['reference','design.transparentReference'],['symbol','design.transparentSymbol'])},texts('design.transparentHelp1','design.transparentHelp2'));
 setting(p,t('design.transparentLabel'),'transparentLabel','text');
 setting(p,t('design.inheritedColor'),'inheritedColor','color');
 setting(p,t('design.inheritedOpacity'),'inheritedOpacity','number',percent);
 setting(p,t('design.referenceLayer'),'referenceLayer','number',{min:0,max:31,step:1,unit:t('design.referenceUnit')},texts('design.referenceHelp'));

 // コンボ・複合動作
 p=panels.combo;
 toggle(p,t('design.comboShow'),'combo.enabled');
 setting(p,t('design.comboLines'),'combo.lines','select',{options:choices(['auto','design.linesAuto'],['always','design.linesAlways'],['never','design.linesNever'])});
 setting(p,t('design.comboWidth'),'combo.width','range',{min:16,max:160,step:2});
 setting(p,t('design.comboHeight'),'combo.height','range',{min:16,max:100,step:2});
 setting(p,t('design.comboText'),'combo.size','range',{min:6,max:36,step:1});
 setting(p,t('design.comboLineWidth'),'combo.lineWidth','range',{min:0,max:6,step:0.5});
 setting(p,t('design.comboOpacity'),'combo.opacity','number',percent);
 const comboColors=row(p,t('design.colors'));swatches(comboColors,[[t('design.colorBadge'),'combo.fill'],[t('design.colorLine'),'combo.stroke'],[t('design.colorText'),'combo.color']]);
 el('div','',p).className='panel-separator';
 setting(p,t('design.compositeMode'),'compositeMode','select',{options:choices(['actions','design.compositeActions'],['name','design.compositeName'],['off','design.compositeOff'])},texts('design.compositeHelp1','design.compositeHelp2'));

 // 機能別の色
 p=panels.cat;
 toggle(p,t('design.colorByFunction'),'colorByFunction');
 const catGrid=swatches(p,categories.map(category=>[t(`category.${category}`),`categoryColors.${category}`]));catGrid.className+=' category-swatches';

 // 拡大と位置
 p=panels.view;
 hint(t('design.viewHint'),p);
 setting(p,t('design.zoom'),'viewport.zoom','number',{min:1,max:5,step:.1,unit:t('design.zoomUnit')},texts('design.zoomHelp1','design.zoomHelp2'));
 setting(p,t('design.viewX'),'viewport.x','number',{...percent,unit:t('design.viewXUnit')});
 setting(p,t('design.viewY'),'viewport.y','number',{...percent,unit:t('design.viewYUnit')});
 const fitValue=row(p,'');const fit=el('button',t('design.fit'),fitValue);fit.onclick=()=>{current.style.viewport={zoom:1,x:.5,y:.5};changed();render();};

 show(defs.some(([id])=>id===designTab)?designTab:'all');
}

function render(){
 automaticColors=[];root.replaceChildren();if(conversionRoot!==root)conversionRoot.replaceChildren();openMenu=null;
 current=data.profiles.find(p=>p.id===data.selected);
 if(current.style.paletteMode==='custom'){const frozen=setPaletteMode(current.style,'custom',currentTheme());if(JSON.stringify(frozen)!==JSON.stringify(current.style)){current.style=frozen;save();}}
 renderDesign();renderLabels();updateLayoutHint();preview();
}
profileStore.subscribe(value=>{if(value.data)data=value.data;if(value.render&&data)render();saveStatus(value.status);});

onThemeChange(()=>{if(current){preview();updateExample();}});
// The tabs are built again in the new language; YAML that is being edited stays.
onLanguageChange(()=>{
 const editors=()=>[...conversionRoot.querySelectorAll('.yaml-editor')],drafts=editors().map(editor=>editor.value);
 if(data)render();editors().forEach((editor,i)=>{if(drafts[i]!==undefined)editor.value=drafts[i];});saveStatus(profileStore.status);
});

function updateLayoutHint(){if(!layoutToggle)return;const layout=currentLayout();layoutToggle.disabled=!layout.supported;const platform={macos:'macOS',windows:'Windows',linux:'Linux'}[layout.platform];layoutHint.textContent=layout.platform==='windows'&&!layoutToggle.checked?t('labels.layoutOff'):layout.supported&&layout.name?t(platform?'labels.layoutNowOn':'labels.layoutNow',{name:layout.name,platform}):layout.reason?localize(layout.reason):t(layout.supported?'labels.layoutChecking':'labels.layoutUnavailable');}
onLayoutChange(()=>{updateLayoutHint();if(current){preview();updateExample();}});
