import {infoButton} from './popover.mjs';
import {currentLayout,onLayoutChange} from './keyboard-layout.mjs';
import {definitionIssues} from '@4mplelab/keebline/display';
import {parseDisplayYaml,exportDisplayYaml,displayExample} from '@4mplelab/keebline-zmk/display-config';
import {categories,categoryNames} from '@4mplelab/keebline-render/display-model';
import {importDrawerConfig,exportRuleYaml,parseRuleYaml,drawerPreview} from '@4mplelab/keebline-zmk/drawer-config';
import {glyphPath} from '@4mplelab/keebline-render/glyphs';
import {onThemeChange,currentTheme} from './theme-runtime.mjs';
import {resolveStyle,setPaletteMode} from './theme.mjs';
import {profileStore} from './appearance-runtime.mjs';
import {normalizeStyle,presentation} from './appearance.mjs';
import {createKey,paintKey,panelStyle} from '@4mplelab/keebline-render/key-svg';
// The 「デザイン」 tab (root) and the 「文字・記号」 tab (conversionRoot) edit the same preset.
const root=document.querySelector('#appearance-settings'),conversionRoot=document.querySelector('#conversion-settings')||root;
const el=(tag,text,parent=root)=>{const n=document.createElement(tag);if(text)n.textContent=text;parent?.append(n);return n;};
const status=el('p','表示プリセットを読み込み中…'),conversionSaveStatus=conversionRoot===root?status:el('p','表示プリセットを読み込み中…',conversionRoot);
for(const node of new Set([status,conversionSaveStatus])){node.setAttribute('role','status');node.className='hint settings-feedback';}
function saveStatus(message){for(const node of new Set([status,conversionSaveStatus])){node.hidden=!message||['保存しました','保存済み'].includes(message);node.setAttribute('data-state',/できません|失敗/.test(message)?'error':'saving');node.textContent=node.hidden?'':message==='保存待ち…'?'変更を保存中…':message;}}
let data,current,connectedSnapshot=null,definitionStatus=null;let automaticColors=[],layoutToggle,layoutHint,updateExample=()=>{},updateLock=()=>{};
let designTab='all',previewIndex=0,exampleIndex=0,previewPanel,previewNodes,uid=0,openMenu=null;
window.addEventListener?.('viewer:snapshot',event=>{connectedSnapshot=event.detail;definitionStatus?.();});
document.addEventListener?.('click',event=>{if(openMenu&&!openMenu.wrap.contains(event.target)){openMenu.menu.hidden=true;openMenu.button.setAttribute('aria-expanded','false');openMenu=null;}});
function save(){profileStore.save();}
function changed(){preview();save();updateLayoutHint();updateExample();}
const nextId=()=>`appearance-${++uid}`;
const percent={min:0,max:100,step:1,scale:100,unit:'%'};
const positions=[['center','中央'],['top','上'],['bottom','下'],['left','左'],['right','右']];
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
 const cancel=el('button','キャンセル',buttons),ok=el('button',action,buttons);if(label)ok.className=label;
 cancel.onclick=()=>dialog.close();ok.onclick=()=>{dialog.close();run();};dialog.onclose=()=>dialog.remove();dialog.showModal();return dialog;
}
/** プリセット + its (i); in the design tab also the ⋯ menu (rename, duplicate, reset, delete). */
function presetRow(parent,ariaLabel,withMenu){
 const value=row(parent,'プリセット',['背景・キー・文字の見た目と、文字の変換ルールをまとめて保存します。「デザイン」と「文字・記号」のタブで共通です。','どのプリセットを使うかは、キーボードごとに覚えます。同じプリセットを使うキーボードは、変更も共有します。','キーボードごとに別の見た目にしたいときは「複製」してください。']);
 const select=el('select','',value);select.setAttribute('aria-label',ariaLabel);for(const p of data.profiles){const o=el('option',p.name,select);o.value=p.id;}select.value=data.selected;select.onchange=()=>profileStore.choose(select.value);
 if(withMenu){
  const wrap=el('span','',value);wrap.className='menu-wrap';const button=el('button','⋯',wrap);button.type='button';button.className='icon-button';button.setAttribute('aria-label','プリセットの操作');button.setAttribute('aria-haspopup','menu');button.setAttribute('aria-expanded','false');
  const menu=el('div','',wrap);menu.className='menu';menu.setAttribute('role','menu');menu.hidden=true;
  const close=()=>{menu.hidden=true;button.setAttribute('aria-expanded','false');openMenu=null;};
  button.onclick=event=>{event?.stopPropagation?.();if(!menu.hidden)return close();menu.hidden=false;button.setAttribute('aria-expanded','true');openMenu={wrap,menu,button};};
  const item=(text,run,className='')=>{const b=el('button',text,menu);b.type='button';b.setAttribute('role','menuitem');b.className=`menu-item ${className}`.trim();b.onclick=()=>{close();run();};return b;};
  item('名前を変える…',()=>{const dialog=el('dialog');el('h2','プリセットの名前',dialog);const input=el('input','',dialog);input.type='text';input.maxLength=80;input.value=current.name;input.className='dialog-input';input.setAttribute('aria-label','プリセットの名前');const buttons=el('div','',dialog);buttons.className='buttons dialog-buttons';const cancel=el('button','キャンセル',buttons),ok=el('button','変更する',buttons);ok.className='primary';cancel.onclick=()=>dialog.close();ok.onclick=()=>{current.name=input.value.trim()||current.name;dialog.close();render();save();};dialog.onclose=()=>dialog.remove();dialog.showModal();});
  item('複製',()=>{const id=crypto.randomUUID(),p={id,name:`${current.name} のコピー`,style:normalizeStyle(current.style)};data.profiles.push(p);profileStore.choose(id);}).disabled=data.profiles.length>=64;
  el('div','',menu).className='menu-separator';
  item('初期値に戻す…',()=>confirmDialog(`「${current.name}」の見た目と文字の変換ルールを初期値に戻しますか？`,['standard','symbols','lism'].includes(current.id)?'元に戻せません。':'元に戻せません。自分で作ったプリセットは「標準」の初期値になります。','初期値に戻す','',()=>{void profileStore.resetProfile(current.id).catch(error=>{status.textContent=String(error.message||error);});}));
  item('削除…',()=>confirmDialog(`「${current.name}」を削除しますか？`,'','削除する','danger',()=>profileStore.remove(current.id)),'menu-danger').disabled=data.profiles.length<=1;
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
const exampleKeys=[kp('Shift+1',34013214),kp('Shift+2',34013215),kp('Ctrl+C',17235974),
 {label:'長押しのあるキー',name:'Ctrl / A',legend:{tap:'A',hold:'Ctrl',shifted:'',kind:'dual',tapKey:'zmk:kp:458756:0',holdKey:'zmk:kp:458976:0',lookupKeys:['zmk:mt:458976:458756']}},
 {label:'マウスのキー',name:'&mmv 64936',legend:{tap:'&mmv 64936',hold:'',shifted:'',kind:'custom',behavior:'&mmv',lookupKeys:['zmk:mmv:64936:0','zmk:mmv:up']}}];
/** The examples, plus the first 「文字列の置き換え」 when there is one (it only applies to that exact name). */
function examples(){const r=current.style.replacements.find(x=>x.match);return r?[...exampleKeys,{label:`置き換え：${r.match}`,name:r.match,legend:{tap:r.match,hold:'',shifted:'',kind:'normal'}}]:exampleKeys;}
/** How ①→④ decide each part (tap, and hold when there is one) of `example` — mirrors presentation(). */
function traceExample(example,style,layout){
 const legend=example.legend,rulesOn=style.rulesEnabled!==false,rules=rulesOn?style.rules:[];
 const replace=style.replacements.find(r=>r.match&&r.match===example.name);
 const whole=(legend.lookupKeys||[]).map(key=>rules.find(r=>r.key===key)).find(Boolean);
 return (legend.hold?['tap','hold']:['tap']).map(role=>{
  const key=legend[`${role}Key`],own=key&&rules.find(r=>r.key===key);
  const rule=whole?(Object.hasOwn(whole,role)?whole[role]:undefined):own&&Object.hasOwn(own,'tap')?own.tap:undefined;
  const os=!style.useSystemLayout?{miss:'オフ'}:!layout.supported?{miss:'使えません'}:!key?{miss:'文字のキーではない'}:whole||own?{miss:'ルールがあるので使わない'}:typeof layout.characters?.[key]==='string'&&layout.characters[key].length<=16?{value:layout.characters[key]}:{miss:'文字なし'};
  const checks=[replace?{value:replace[role]}:{miss:'なし'},rule!==undefined?{value:rule}:{miss:rulesOn?'ルールなし':'オフ'},os,{value:legend[role]}];
  let decided;const steps=checks.map(check=>{if(decided!==undefined)return{state:'unreached'};if(check.value!==undefined){decided=check.value;return{state:'used',value:check.value};}return{state:'skip',miss:check.miss};});
  return{role,steps,decided};
 });
}
const shown=text=>/\$\$mdi:/.test(text??'')?'アイコン':text===''?'（空欄）':text;

function renderLabels(){
 const presetCard=card(conversionRoot);presetRow(presetCard,'文字・記号のプリセット',false);
 hint('変更は自動で保存します。YAML は「保存」を押したときに保存します。',presetCard);presetCard.append(conversionSaveStatus);

 const order=card(conversionRoot,'キーに出す文字の決まり方',['キーボードの割り当て（FW）から、キーに出す文字を ①→④ の順に決めます。','最後に「名前を記号に置き換える」がオンなら、Shift などの名前を記号にします。','どれも表示だけを変えます。キーの動作は変わりません。']);
 hint('すべてのキーで、①から順に調べて、最初に見つかった文字を出します。',order);
 const steps=el('ol','',order);steps.className='steps';
 const step=number=>{const li=el('li','',steps);li.className='step';el('span',String(number),li).className='step-badge';const body=el('div','',li);body.className='step-body';return{li,body};};
 const title=(parent,text,info,extra)=>{const t=el('div','',parent);t.className='step-title';if(extra)t.append(extra);el('span',text,t).className='step-name';t.append(infoButton(text,info));return t;};

 // ① Whole-label replacements (applied over everything below).
 const s1=step(1);const t1=title(s1.body,'文字列の置き換え',['表示された名前が、ここに書いた文字列とすべて一致したキーだけを置き換えます。②〜④より優先します。','キーコードで指定するなら、②の変換ルールが向いています。']);
 const replacementCount=el('span','',t1);replacementCount.className='step-count';
 const replacementButtons=el('div','',s1.body);replacementButtons.className='buttons';const editReplacements=el('button','編集…',replacementButtons);
 const replacementBlock=editorBlock(s1.body);openToggle(editReplacements,replacementBlock);
 hint('例：「⌘ / F」→ タップ F・長押し ⌘。空欄にした部分には何も出しません。',replacementBlock);const rows=el('div','',replacementBlock);
 const drawRows=()=>{rows.replaceChildren();replacementCount.textContent=`${current.style.replacements.length} 件`;current.style.replacements.forEach((r,i)=>{const line=el('div','',rows);line.className='replacement-row';for(const [key,name]of [['match','元の表示'],['tap','タップ'],['hold','長押し'],['shifted','補助ラベル（上段）']]){const label=el('label',name,line),input=el('input','',label);input.value=r[key];input.maxLength=96;input.onchange=()=>{current.style.replacements[i][key]=input.value;changed();};}const del=el('button','削除',line);del.onclick=()=>{current.style.replacements.splice(i,1);drawRows();changed();};});};drawRows();
 const add=el('button','置き換えを追加',replacementBlock);add.onclick=()=>{if(current.style.replacements.length>=256)return;current.style.replacements.push({match:'',tap:'',hold:'',shifted:''});drawRows();};

 // ② Rules by key code (keymap-drawer).
 const s2=step(2);const docs=el('a','keymap-drawer の変換設定 ↗',null);docs.href='https://github.com/caksoylar/keymap-drawer/blob/main/CONFIGURATION.md#parse-configuration';docs.onclick=event=>{event.preventDefault();void window.viewer?.openConversionDocs?.().catch(error=>{importStatus.textContent=String(error);});};
 const rulesRow=el('div','',s2.body);rulesRow.className='step-title';const rulesSwitch=control(rulesRow,'変換ルールを使う','rulesEnabled','checkbox');
 const rulesName=el('label','変換ルール',rulesRow);rulesName.htmlFor=rulesSwitch.id;rulesName.className='step-name';
 rulesRow.append(infoButton('変換ルール',['キーごとに、出す文字やアイコンを決めます。','keymap-drawer の設定 YAML から取り込めます。取り込むのはコピーなので、元の YAML を変えたら取り込み直してください。','オフにすると、ルールを消さずに使うのをやめます。',docs]));
 const ruleCount=el('span','',rulesRow);ruleCount.className='step-count';
 const ruleButtons=el('div','',s2.body);ruleButtons.className='buttons';const importButton=el('button','YAML を読み込む…',ruleButtons),editRules=el('button','編集…',ruleButtons);
 const file=el('input','',s2.body);file.type='file';file.accept='.yaml,.yml';file.hidden=true;let importTarget=current;importButton.onclick=()=>{importTarget=current;file.click();};
 const importStatus=el('p','',s2.body);importStatus.className='hint';importStatus.setAttribute('role','status');
 const ruleBlock=editorBlock(s2.body);openToggle(editRules,ruleBlock);
 hint('tap：キーの中央の文字、hold：長押しの文字、shifted：補助ラベル（上段）です。',ruleBlock);
 const editor=el('textarea','',ruleBlock);editor.className='yaml-editor';editor.spellcheck=false;editor.setAttribute('aria-label','変換ルールのYAML');
 const drawRules=()=>{editor.value=exportRuleYaml(current.style.rules);ruleCount.textContent=`${current.style.rules.length} 件`;};drawRules();
 const yamlButtons=el('div','',ruleBlock);yamlButtons.className='buttons';const apply=el('button','YAMLを保存',yamlButtons),restore=el('button','保存済みに戻す',yamlButtons);
 apply.onclick=async()=>{try{const rules=parseRuleYaml(editor.value);current.style.rules=rules;ruleCount.textContent=`${rules.length} 件`;changed();await profileStore.flush();importStatus.textContent=`${rules.length}件の変換ルールを保存しました`;}catch(error){importStatus.textContent=`保存できません：${error.message||error}`;}};
 restore.onclick=()=>{drawRules();importStatus.textContent='保存済みのルールに戻しました';};
 file.onchange=async()=>{try{const selected=file.files?.[0];if(!selected)return;if(selected.size>1_000_000)throw Error('変換設定が大きすぎます');const imported=importDrawerConfig(await selected.text());const destination=importTarget;if(!data.profiles.some(p=>p===destination))throw Error('取込先のプリセットがありません');destination.style.rules=imported.rules;if(current===destination){drawRules();changed();}else save();
  const missing=imported.rules.flatMap(r=>['tap','hold','shifted'].map(k=>r[k])).filter(v=>v?.includes('$$mdi:')&&!glyphPath(v));
  importStatus.textContent=`${selected.name}：${imported.rules.length}件を取り込みました`+(imported.warnings.length?` ／ 未対応 ${imported.warnings.length}件：${imported.warnings.join('、')}`:'')+(missing.length?` ／ 未収録のアイコン ${missing.length}件`:'');
 }catch(error){importStatus.textContent=String(error.message||error);}finally{file.value='';}};

 // ③ The OS input source.
 const s3=step(3);const osRow=el('div','',s3.body);osRow.className='step-title';layoutToggle=control(osRow,'OS の入力配列に合わせる','useSystemLayout','checkbox');layoutToggle.setAttribute('aria-describedby','os-layout-state');
 const osName=el('label','OS の入力配列に合わせる',osRow);osName.htmlFor=layoutToggle.id;osName.className='step-name';
 osRow.append(infoButton('OS の入力配列',['OS で選んでいる入力配列（US・JIS など）で、そのキーを押したときに出る文字を使います。','②にルールがあるキーは、ルールを優先します。','IME の変換結果は使いません。']));
 layoutHint=hint('',s3.body);layoutHint.id='os-layout-state';

 // ④ Nothing: the FW's name.
 const s4=step(4);title(s4.body,'変換しない（FW の名前のまま）',['①〜③で決まらないキーは、何も変換せず、FW から読んだキーの名前をそのまま出します。','例：Shift を押しながら 1 のキー → Shift+1']);
 hint('①〜③で決まらないときは、何もしません。',s4.body);

 // Last: names to symbols, over whichever step decided.
 const finish=el('div','',order);finish.className='step-finish';
 toggle(finish,'名前を記号に置き換える','symbols',['Shift・Ctrl・Alt・Tab・Enter などの名前を ⇧ ⌃ ⌥ ⇥ ↵ にします。','①〜④のどれで決まった文字にもかかります。']);
 hint('Shift → ⇧、Ctrl → ⌃ など。決まった文字の最後にかけます。',finish);
 // 「例のキーで確かめる」: kept apart from the settings above, which apply to every key.
 const checkCard=card(conversionRoot,'例のキーで確かめる');
 hint('上の設定は、すべてのキーに共通です。',checkCard);hint('例のキーを選ぶと、①〜④のどこで決まるかと、キーマップでの見え方が分かります。',checkCard);
 const choices=examples();if(exampleIndex>=choices.length)exampleIndex=0;
 const exampleRow=el('div','',checkCard);exampleRow.className='example-row';segmented(exampleRow,'例のキー',choices.map(k=>k.label),exampleIndex,i=>{exampleIndex=i;updateExample();});
 const trace=el('div','',checkCard);trace.className='trace';const traceList=el('div','',trace);traceList.className='trace-list';
 const resultBox=el('div','',trace);resultBox.className='trace-key';const resultPanel=el('div','',resultBox);resultPanel.className='result-key';const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');svg.setAttribute('viewBox','0 0 100 100');svg.setAttribute('aria-label','例のキーの表示');resultPanel.append(svg);
 const resultNode=createKey({x:0,y:0,width:100,height:100,r:0,rx:0,ry:0});svg.append(resultNode.group);el('span','キーマップでの表示',resultBox).className='hint';
 const resultNote=hint('',checkCard);resultNote.className+=' trace-note';
 const stepNames=['文字列の置き換え','変換ルール','OS の入力配列','変換しない'];
 updateExample=()=>{
  const example=examples()[exampleIndex]||exampleKeys[0],s=current.style,layout=currentLayout(),parts=traceExample(example,s,layout);
  traceList.replaceChildren();
  for(const part of parts){
   if(parts.length>1)el('p',part.role==='tap'?`タップ（${example.legend.tap}）`:`長押し（${example.legend.hold}）`,traceList).className='trace-role';
   const list=el('ol','',traceList);list.className='trace-steps';
   part.steps.forEach((step,i)=>{const li=el('li','',list);li.setAttribute('data-state',step.state);el('span',String(i+1),li).className='trace-badge';el('span',stepNames[i],li).className='trace-name';
    el('span',step.state==='used'?`「${shown(step.value)}」で決まり`:step.state==='skip'?`${step.miss} → 次へ`:'調べない',li).className='trace-result';});
  }
  const snapshot={layers:[{id:0,labels:[example.name],legends:[example.legend]}]};
  const style=resolveStyle(normalizeStyle({...s,definitions:{combos:[],behaviors:{},keys:[]}}),currentTheme());panelStyle(resultPanel,style);
  const legend=presentation(snapshot,0,0,style,null,layout);paintKey(resultNode,legend,style);
  const renamed=s.symbols&&parts.some(part=>legend[part.role]!==part.decided);
  resultNote.textContent=renamed?'最後に「名前を記号に置き換える」で、Shift などの名前を記号にしています。':'';
 };
 updateExample();

 // Combos and composite behaviours: kept per keyboard, not per preset.
 const combo=card(conversionRoot,'コンボ・複合動作の表示',['コンボは、FW が対応していれば（runtime-combo）キーボードから読んで表示します。','FW から読めないコンボや、Tap Dance などの中身は、ここで表示用に書きます。','キーボードごとに覚えるので、プリセットを変えても消えません。FW の動作は変わりません。']);
 const displayStatus=el('p','',combo);displayStatus.className='hint';displayStatus.setAttribute('role','status');
 const comboButtons=el('div','',combo);comboButtons.className='buttons';const editDefinitions=el('button','YAML を編集…',comboButtons);
 const definitions=editorBlock(combo);openToggle(editDefinitions,definitions);
 hint(profileStore.target?`「${profileStore.target.name}」の定義です。プリセットを切り替えても使います。`:'未接続：このプリセットの定義を編集します。接続後にこのプリセットを選ぶと、未登録のキーボードへ引き継げます。',definitions);
 hint('コンボは keymap-drawer の番号指定（p／k／l／a／o）に対応します。番号は 0 から数え、レイヤーは FW の ID か名前で書きます。',definitions);
 const displayEditor=el('textarea','',definitions);displayEditor.className='yaml-editor';displayEditor.spellcheck=false;displayEditor.setAttribute('aria-label','コンボ・複合動作のYAML');displayEditor.value=exportDisplayYaml(profileStore.definitions);
 const displayButtons=el('div','',definitions);displayButtons.className='buttons';const displayApply=el('button','表示用YAMLを保存',displayButtons),displayRestore=el('button','保存済みに戻す',displayButtons),displayExampleButton=el('button','記入例',displayButtons),displayImport=el('button','YAMLを読み込む…',displayButtons);
 const displayFile=el('input','',definitions);displayFile.type='file';displayFile.accept='.yaml,.yml';displayFile.hidden=true;const editStatus=el('p','',definitions);editStatus.className='hint';editStatus.setAttribute('role','status');
 const countDefinitions=()=>{const d=profileStore.definitions,issues=definitionIssues(d,connectedSnapshot);displayStatus.textContent=`${profileStore.target?`「${profileStore.target.name}」`:'このプリセット'}の表示用の定義：コンボ ${d.combos.length} 件・動作 ${Object.keys(d.behaviors).length+d.keys.length} 件`+(issues.length?` ／ 要確認：${issues.join('、')}`:'');};definitionStatus=countDefinitions;countDefinitions();
 displayApply.onclick=async()=>{try{const parsed=parseDisplayYaml(displayEditor.value);profileStore.setDefinitions(parsed.definitions);changed();await profileStore.flush();countDefinitions();editStatus.textContent='保存しました'+(parsed.warnings.length?` ／ ${parsed.warnings.join(' ')}`:'');}catch(error){editStatus.textContent=`保存できません：${error.message||error}`;}};
 displayRestore.onclick=()=>{displayEditor.value=exportDisplayYaml(profileStore.definitions);editStatus.textContent='保存済みに戻しました';};
 displayExampleButton.onclick=()=>{displayEditor.value=displayExample;editStatus.textContent='記入例です。自分の配列に合わせて編集し、保存してください。';};
 let displayTarget;displayImport.onclick=()=>{displayTarget=current;displayFile.click();};displayFile.onchange=async()=>{try{const f=displayFile.files?.[0];if(!f)return;if(f.size>1_000_000)throw Error('YAMLが大きすぎます');const parsed=parseDisplayYaml(await f.text());if(current!==displayTarget)throw Error('プリセットが変わりました。もう一度読み込んでください');displayEditor.value=exportDisplayYaml(parsed.definitions);editStatus.textContent='読み込みました。確認後「表示用YAMLを保存」で適用します。'+parsed.warnings.join(' ');}catch(e){editStatus.textContent=String(e.message||e);}finally{displayFile.value='';}};
}

function renderDesign(){
 const presetCard=card(root);presetRow(presetCard,'表示プリセット',true);
 hint(profileStore.target?`「${profileStore.target.name}」で使うプリセットです。変更は自動で保存します。`:'未接続のときのプリセットです。変更は自動で保存します。',presetCard);presetCard.append(status);

 const previewCard=card(root);const heading=el('div','',previewCard);heading.className='card-heading';el('h2','プレビュー',heading);
 segmented(heading,'プレビューの例',['通常のキー','透過キーあり'],previewIndex,i=>{previewIndex=i;preview();});
 previewPanel=el('div','',previewCard);previewPanel.className='appearance-preview';const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');svg.setAttribute('viewBox','0 0 400 100');svg.setAttribute('aria-label','表示設定のプレビュー');previewPanel.append(svg);
 previewNodes=Array.from({length:4},(_,i)=>{const n=createKey({x:i*100,y:0,width:100,height:100,r:0,rx:0,ry:0});svg.append(n.group);return n;});
 hint('見本です。実際のキーマップは切り替わりません。',previewCard);

 const tabsCard=card(root);const tablist=el('div','',tabsCard);tablist.className='subtabs';tablist.setAttribute('role','tablist');tablist.setAttribute('aria-label','デザインの項目');
 const lockNote=hint('標準配色のため、色は変えられません。「全体」の配色で変えられます。',tabsCard);lockNote.className+=' lock-note';
 const defs=[['all','全体'],['key','キー'],['text','文字'],['trans','透過キー'],['combo','コンボ・複合動作'],['cat','機能別の色'],['view','拡大と位置']];
 const panels={},buttons={};
 const show=id=>{designTab=id;for(const [key,panel]of Object.entries(panels)){panel.hidden=key!==id;buttons[key].setAttribute('aria-selected',String(key===id));buttons[key].tabIndex=key===id?0:-1;}updateLock();};
 for(const [id,name]of defs){const b=el('button',name,tablist);b.type='button';b.setAttribute('role','tab');b.id=`design-tab-${id}`;b.setAttribute('aria-controls',`design-panel-${id}`);b.onclick=()=>show(id);buttons[id]=b;const panel=el('div','',tabsCard);panel.className='subtab-panel';panel.id=`design-panel-${id}`;panel.setAttribute('role','tabpanel');panel.setAttribute('aria-labelledby',b.id);panels[id]=panel;}
 updateLock=()=>{lockNote.hidden=current.style.paletteMode==='custom'||['all','view'].includes(designTab);};

 // 全体: everything that is not one key.
 let p=panels.all;
 const paletteValue=row(p,'配色',['背景・キー・文字・透過キー・コンボ・機能別の色の、すべての色に効きます。','「標準配色」は、アプリのテーマ（ライト・ダーク）に合わせた色です。','「カスタム配色」にすると、色を変えられます。一度変えた色は、標準配色に戻しても残ります。']);
 const palette=el('select','',paletteValue);palette.setAttribute('aria-label','配色');for(const [value,text]of [['theme','テーマに合わせた標準配色'],['custom','カスタム配色']]){const option=el('option',text,palette);option.value=value;}
 palette.value=current.style.paletteMode;palette.onchange=()=>{current.style=setPaletteMode(current.style,palette.value,currentTheme());save();render();};
 setting(p,'背景の色','background','color');
 setting(p,'背景の不透明度','backgroundOpacity','number',percent);
 setting(p,'フォント','font','select',{options:[['system','標準'],['mono','等幅'],['serif','セリフ']]});
 toggle(p,'キーボード名・レイヤー名を出す','showHeader');

 // キー
 p=panels.key;
 const colors=row(p,'色');swatches(colors,[['キー','keyFill'],['枠線','keyStroke'],['押したとき','pressedFill'],['押したときの枠線','pressedStroke']]);
 setting(p,'キーの不透明度','keyOpacity','number',percent);
 setting(p,'枠線の太さ','strokeWidth','range',{min:0,max:10,step:0.5},['大きさの数値は、1u のキーの幅を 100 としたときの目盛りです。','2U などの大きいキーでも、同じ大きさで出ます。文字が入りきらないときだけ、自動で小さくなります。','窓の大きさや倍率に合わせて、全体が拡大・縮小します。']);
 setting(p,'角丸','radius','range',{min:0,max:40,step:1});
 setting(p,'キーの間の余白','padding','range',{min:0,max:20,step:1});

 // 文字: one line per label, the same columns.
 p=panels.text;const table=el('div','',p);table.className='label-table';
 for(const head of ['','位置','大きさ','色','不透明度'])el('span',head,table).className='label-table-head';
 for(const [role,name,info]of [['tap','タップ'],['hold','長押し'],['shifted','補助ラベル',['変換ルールの shifted に書いた文字です（keymap-drawer と同じ）。キーの上の段に出ます。','Shift を押しているかどうかとは関係なく、いつも出ます。']]]){
  const cell=el('span','',table);cell.className='label-table-name';el('span',name,cell);if(info)cell.append(infoButton(name,info));
  control(el('span','',table),`${name}の位置`,`${role}.position`,'select',{options:positions});
  const size=el('span','',table);size.className='label-table-size';control(size,`${name}の大きさ`,`${role}.size`,'range',{min:6,max:48,step:1});
  control(el('span','',table),`${name}の色`,`${role}.color`,'color');
  const op=el('span','',table);op.className='label-table-opacity';control(op,`${name}の不透明度`,`${role}.opacity`,'number',percent);el('span','%',op).className='unit';
 }

 // 透過キー
 p=panels.trans;
 setting(p,'表示のしかた','transparentMode','select',{options:[['reference','下のレイヤーの割り当てを出す'],['symbol','透過記号を出す']]},['対応している FW では、今オンになっている下のレイヤーの割り当てを出します。','下のレイヤーが分からないときは、透過記号を出します。']);
 setting(p,'透過記号','transparentLabel','text');
 setting(p,'下のレイヤーの文字の色','inheritedColor','color');
 setting(p,'下のレイヤーの文字の不透明度','inheritedOpacity','number',percent);
 setting(p,'古い FW で見るレイヤー','referenceLayer','number',{min:0,max:31,step:1,unit:'番'},['今オンのレイヤーを読めない古い FW のときに、透過キーの下として見るレイヤーの番号です。']);

 // コンボ・複合動作
 p=panels.combo;
 toggle(p,'コンボを出す','combo.enabled');
 setting(p,'つなぐ線','combo.lines','select',{options:[['auto','離れたキーだけ'],['always','すべて'],['never','出さない']]});
 setting(p,'札の幅','combo.width','range',{min:16,max:160,step:2});
 setting(p,'札の高さ','combo.height','range',{min:16,max:100,step:2});
 setting(p,'文字の大きさ','combo.size','range',{min:6,max:36,step:1});
 setting(p,'線の太さ','combo.lineWidth','range',{min:0,max:6,step:0.5});
 setting(p,'不透明度','combo.opacity','number',percent);
 const comboColors=row(p,'色');swatches(comboColors,[['札','combo.fill'],['線','combo.stroke'],['文字','combo.color']]);
 el('div','',p).className='panel-separator';
 setting(p,'複合動作の表示','compositeMode','select',{options:[['actions','動作を並べる（1回・2回など）'],['name','名前だけ'],['off','元の名前']]},['Tap Dance・Mod Morph・マクロ・Hold Tap のキーの出し方です。','中身を FW から読めないときは、「文字・記号」のタブで表示用に書けます。']);

 // 機能別の色
 p=panels.cat;
 toggle(p,'機能ごとにキーの色を分ける','colorByFunction');
 const catGrid=swatches(p,categories.map(category=>[categoryNames[category],`categoryColors.${category}`]));catGrid.className+=' category-swatches';

 // 拡大と位置
 p=panels.view;
 hint('キーマップを拡大して、窓のどこに見せるかを決めます。1 倍で全体が収まります。',p);
 setting(p,'倍率','viewport.zoom','number',{min:1,max:5,step:.1,unit:'倍'},['ふつうの窓では、ピンチや Ctrl＋スクロールで拡大、ドラッグや 2 本指スクロールで動かせます。ダブルクリックで全体に戻ります。動かすと、ここの値も変わります。','オーバーレイは窓を直接動かせないので、ここの値で合わせます。']);
 setting(p,'横の位置','viewport.x','number',{...percent,unit:'%（0＝左、100＝右）'});
 setting(p,'縦の位置','viewport.y','number',{...percent,unit:'%（0＝上、100＝下）'});
 const fitValue=row(p,'');const fit=el('button','全体を表示',fitValue);fit.onclick=()=>{current.style.viewport={zoom:1,x:.5,y:.5};changed();render();};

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

function updateLayoutHint(){if(!layoutToggle)return;const layout=currentLayout();layoutToggle.disabled=!layout.supported;const platform={macos:'macOS',windows:'Windows',linux:'Linux'}[layout.platform];layoutHint.textContent=layout.platform==='windows'&&!layoutToggle.checked?'オフのため、OS の入力配列の確認を止めています。':layout.supported&&layout.name?`今の入力配列：${layout.name}${platform?`（${platform}）`:''}`:(layout.reason||(layout.supported?'入力配列を確認しています…':'今の入力配列を読めません。②の変換ルールは使えます。'));}
onLayoutChange(()=>{updateLayoutHint();if(current){preview();updateExample();}});
