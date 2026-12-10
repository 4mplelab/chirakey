import {openSettingsHelp} from './settings-navigation.mjs';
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
const root=document.querySelector('#appearance-settings'),conversionRoot=document.querySelector('#conversion-settings')||root;
const el=(tag,text,parent=root)=>{const n=document.createElement(tag);if(text)n.textContent=text;parent?.append(n);return n;};
const status=el('p','表示プリセットを読み込み中…'),conversionSaveStatus=conversionRoot===root?status:el('p','表示プリセットを読み込み中…',conversionRoot);
for(const node of new Set([status,conversionSaveStatus])){node.setAttribute('role','status');node.className='hint settings-feedback';}
function saveStatus(message){for(const node of new Set([status,conversionSaveStatus])){node.hidden=!message||['保存しました','保存済み'].includes(message);node.setAttribute('data-state',/できません|失敗/.test(message)?'error':'saving');node.textContent=node.hidden?'':message==='保存待ち…'?'変更を保存中…':message;}}
let data,current,connectedSnapshot=null,definitionStatus=null;let automaticColors=[],layoutToggle,layoutHint;
window.addEventListener?.('viewer:snapshot',event=>{connectedSnapshot=event.detail;definitionStatus?.();});
function save(){profileStore.save();}
function changed(){preview();save();updateLayoutHint();}
function field(parent,label,path,type='number',extra={}){
 const wrap=el('label',label,parent),n=el(type==='select'?'select':'input','',wrap);
 wrap.className=`appearance-field appearance-field-${type==='checkbox'?'toggle':type}`;
 const scale=extra.scale??1;
 const [first,second]=path.split('.'),read=()=>second?current.style[first][second]:current.style[first];
 if(type==='select')for(const [value,text]of extra.options){const o=el('option',text,n);o.value=value;}
 else n.type=type;if(type==='checkbox'){n.className='switch';n.setAttribute('role','switch');}
 for(const k of ['min','max','step'])if(extra[k]!==undefined)n[k]=extra[k];
 if(type==='color'){
  const update=()=>{const style=resolveStyle(normalizeStyle(current.style),currentTheme());n.value=second?style[first][second]:style[first];n.disabled=current.style.paletteMode!=='custom';};automaticColors.push(update);update();
 }else if(type==='checkbox')n.checked=read();else n.value=type==='number'?Number((read()*scale).toFixed(6)):read();
 n.addEventListener('input',()=>{if(type==='number'&&(String(n.value).trim()===''||!Number.isFinite(Number(n.value))))return;const value=type==='checkbox'?n.checked:type==='number'?Number(n.value)/scale:n.value;if(second)current.style[first][second]=value;else current.style[first]=value;if(type==='color')current.style.customEdited=true;changed();});return n;
}
function group(title,parent=root,help){const wrap=el('div','',parent);wrap.className='settings-group';const heading=el('div','',wrap);heading.className='section-heading';el('h2',title,heading);if(help){const button=el('button','ⓘ',heading);button.className='info';button.setAttribute('aria-label',title+'について');button.onclick=()=>openSettingsHelp(help);}const body=el('div','',wrap);body.className='settings-group-body';return body;}
function disclosure(title,parent){const details=el('details','',parent);el('summary',title,details);const body=el('div','',details);body.className='disclosure-body';return body;}
function hint(text,parent){const node=el('p',text,parent);node.className='hint';return node;}
function section(title){const d=el('details','',designBody||root);d.className='settings-disclosure';el('summary',title,d);const grid=el('div','',d);grid.className='appearance-grid';return grid;}
function colorFields(parent,fields){const group=el('div','',parent);group.className='appearance-colors';for(const [label,path]of fields)field(group,label,path,'color');colorNote(parent);}
// Color inputs are disabled with the theme palette; say why next to them.
function colorNote(parent){if(current.style.paletteMode==='custom')return;const node=hint('標準配色のため、色は変更できません。上の「配色」で「カスタム配色」を選ぶと変更できます。',parent);node.className+=' wide palette-locked';}
const percent={min:0,max:100,step:1,scale:100};
const positions=[['center','中央'],['top','上'],['bottom','下'],['left','左'],['right','右']];
let previewPanel,previewNodes,previewLayer,designBody;
const sample=drawerPreview();
function preview(){if(!previewNodes)return;for(const update of automaticColors)update();const s=resolveStyle(normalizeStyle({...current.style,definitions:profileStore.definitions}),currentTheme());panelStyle(previewPanel,s);previewNodes.forEach((n,i)=>paintKey(n,presentation(sample,Number(previewLayer.value),i,s,null,currentLayout()),s));}
function render(){
 automaticColors=[];root.replaceChildren(status);if(conversionRoot!==root)conversionRoot.replaceChildren();current=data.profiles.find(p=>p.id===data.selected);
 if(current.style.paletteMode==='custom'){const frozen=setPaletteMode(current.style,'custom',currentTheme());if(JSON.stringify(frozen)!==JSON.stringify(current.style)){current.style=frozen;save();}}
 const preset=group('表示プリセット',root,'presets');const tools=el('div','',preset);tools.className='buttons preset-tools';const select=el('select','',tools);select.setAttribute('aria-label','表示プリセット');for(const p of data.profiles){const o=el('option',p.name,select);o.value=p.id;}select.value=data.selected;
 select.onchange=()=>profileStore.choose(select.value);
 const duplicate=el('button','複製',tools);duplicate.disabled=data.profiles.length>=64;duplicate.onclick=()=>{const id=crypto.randomUUID(),p={id,name:`${current.name} のコピー`,style:normalizeStyle(current.style)};data.profiles.push(p);profileStore.choose(id);};
 const reset=el('button','初期値に戻す',tools);reset.onclick=()=>{const dialog=el('dialog');el('p',`「${current.name}」の見た目と文字の変換ルールを初期値に戻しますか？`,dialog);hint(['standard','symbols','lism'].includes(current.id)?'元に戻せません。':'元に戻せません。自分で作ったプリセットは「標準」の初期値になります。',dialog);const buttons=el('div','',dialog);buttons.className='buttons';const cancel=el('button','キャンセル',buttons),ok=el('button','初期値に戻す',buttons);cancel.onclick=()=>dialog.close();ok.onclick=()=>{dialog.close();void profileStore.resetProfile(current.id).catch(error=>{status.textContent=String(error.message||error);});};dialog.onclose=()=>dialog.remove();dialog.showModal();};
 const remove=el('button','削除',tools);remove.disabled=data.profiles.length<=1;remove.onclick=()=>{const dialog=el('dialog');el('p',`「${current.name}」を削除しますか？`,dialog);const buttons=el('div','',dialog);buttons.className='buttons';const cancel=el('button','キャンセル',buttons),ok=el('button','削除する',buttons);cancel.onclick=()=>dialog.close();ok.onclick=()=>{dialog.close();profileStore.remove(current.id);};dialog.onclose=()=>dialog.remove();dialog.showModal();};
 const nameLabel=el('label','名前',preset),name=el('input','',nameLabel);nameLabel.className='preset-field';name.type='text';name.maxLength=80;name.value=current.name;name.onchange=()=>{current.name=name.value.trim()||current.name;name.value=current.name;select.selectedOptions[0].textContent=current.name;save();};
 hint(profileStore.target?`「${profileStore.target.name}」で使うプリセットです。変更は自動保存されます。`:'未接続時の初期プリセットです。変更は自動保存されます。',preset);preset.append(status);
 const paletteBody=group('配色'),paletteLabel=el('label','色の指定方法',paletteBody),palette=el('select','',paletteLabel);paletteLabel.className='preset-field';palette.setAttribute('aria-label','配色');
 for(const [value,text]of [['theme','テーマに合わせた標準配色'],['custom','カスタム配色']]){const option=el('option',text,palette);option.value=value;}
 palette.value=current.style.paletteMode;palette.onchange=()=>{current.style=setPaletteMode(current.style,palette.value,currentTheme());save();render();};
 hint('カスタム配色は現在のテーマの色から編集できます。一度編集した色は、標準配色へ切り替えても残ります。',paletteBody);

 const previewBody=group('プレビュー'),previewChoice=el('label','表示例',previewBody);previewChoice.className='preset-field';previewLayer=el('select','',previewChoice);previewLayer.setAttribute('aria-label','プレビューの表示例');for(const [value,text]of [['0','通常キーの例'],['1','透過キーを含む例']]){const o=el('option',text,previewLayer);o.value=value;}previewLayer.onchange=preview;
 hint('見た目を確認するサンプルです。実際のキーマップやレイヤーは切り替わりません。',previewBody);previewPanel=el('div','',previewBody);previewPanel.className='appearance-preview';const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');svg.setAttribute('viewBox','0 0 400 100');svg.setAttribute('aria-label','表示設定のプレビュー');previewPanel.append(svg);previewNodes=Array.from({length:4},(_,i)=>{const n=createKey({x:i*100,y:0,width:100,height:100,r:0,rx:0,ry:0});svg.append(n.group);return n;});
 if(conversionRoot!==root){const presetBody=group('編集するプリセット',conversionRoot);const label=el('label','プリセット',presetBody),choice=el('select','',label);label.className='preset-field';choice.setAttribute('aria-label','文字・記号のプリセット');for(const profile of data.profiles){const option=el('option',profile.name,choice);option.value=profile.id;}choice.value=data.selected;choice.onchange=()=>profileStore.choose(choice.value);hint('デザインと共通のプリセットです。各項目は自動保存、YAMLは編集後に保存します。',presetBody);presetBody.append(conversionSaveStatus);}
 const osBody=group('OSの入力配列',conversionRoot);
 layoutToggle=field(osBody,'OS配列に合わせて文字を表示','useSystemLayout','checkbox');layoutToggle.setAttribute('aria-describedby','os-layout-help os-layout-state');
 const osHelp=hint('OSで選んだUS・JISなどに合わせます。下の「文字の変換ルール」に指定があるキーは、その表示を優先します。IMEの変換結果は扱いません。',osBody);osHelp.id='os-layout-help';
 layoutHint=hint('',osBody);layoutHint.id='os-layout-state';updateLayoutHint();
 const conversion=group('文字の変換ルール',conversionRoot,'labels');conversion.className+=' conversion-section';
 hint("指定したキーの表示文字を置き換えます。例：Shift+' → \"。OS配列より、このルールを優先します。",conversion);
 const importButton=el('button','keymap-drawerの設定YAMLを読み込む…',conversion),file=el('input','',conversion);file.type='file';file.accept='.yaml,.yml';file.hidden=true;let importTarget=current;importButton.onclick=()=>{importTarget=current;file.click();};
 const importStatus=el('p',`${current.style.rules.length}件の変換ルール`,conversion);importStatus.className='conversion-status';
 const ruleDetails=disclosure('登録済みルールをYAMLで編集',conversion);
 hint('tap：主ラベル、hold：長押しラベル、shifted：補助ラベル（上段）。表示だけを変更し、キーの動作は変わりません。',ruleDetails);
 const editor=el('textarea','',ruleDetails);editor.className='yaml-editor';editor.spellcheck=false;editor.setAttribute('aria-label','変換ルールのYAML');
 const drawRules=()=>{editor.value=exportRuleYaml(current.style.rules);};drawRules();
 const yamlButtons=el('div','',ruleDetails);yamlButtons.className='buttons';
 const apply=el('button','YAMLを保存',yamlButtons),restore=el('button','保存済みに戻す',yamlButtons);
 apply.onclick=async()=>{try{const rules=parseRuleYaml(editor.value);current.style.rules=rules;changed();await profileStore.flush();importStatus.textContent=`${rules.length}件の変換ルールを保存しました`;}catch(error){importStatus.textContent=`保存できません：${error.message||error}`;}};
 restore.onclick=()=>{drawRules();importStatus.textContent='保存済みのルールに戻しました';};
 const docs=el('a','keymap-drawerの変換設定について ↗',conversion);docs.href='https://github.com/caksoylar/keymap-drawer/blob/main/CONFIGURATION.md#parse-configuration';docs.onclick=event=>{event.preventDefault();void window.viewer.openConversionDocs?.().catch(error=>{importStatus.textContent=String(error);});};
 file.onchange=async()=>{try{const selected=file.files?.[0];if(!selected)return;if(selected.size>1_000_000)throw Error('変換設定が大きすぎます');const imported=importDrawerConfig(await selected.text());const destination=importTarget;if(!data.profiles.some(p=>p===destination))throw Error('取込先のプリセットがありません');destination.style.rules=imported.rules;if(current===destination){drawRules();changed();}else save();
 const missing=imported.rules.flatMap(r=>['tap','hold','shifted'].map(k=>r[k])).filter(v=>v?.includes('$$mdi:')&&!glyphPath(v));
 importStatus.textContent=`${selected.name}：${imported.rules.length}件を取り込みました`+(imported.warnings.length?` ／ 未対応 ${imported.warnings.length}件`:'')+(missing.length?` ／ 未収録のアイコン ${missing.length}件`:'');
 if(imported.warnings.length)el('p',imported.warnings.join('、'),conversion);
 }catch(error){importStatus.textContent=String(error.message||error);}finally{file.value='';}};
 hint('読み込むのはファイルのコピーです。元のYAMLを編集した場合は、取り込み直してください。',conversion);
 const visual=group('キーと文字の見た目');designBody=visual;hint('サイズ・線・余白の基準pxは、1uキーの幅を100とした表示単位です。表示倍率に合わせて拡縮します。',visual);
 let grid=section('背景・キー');
 colorFields(grid,[['背景色','background'],['キーの色','keyFill'],['枠線の色','keyStroke'],['押下時の色','pressedFill'],['押下時の枠線','pressedStroke']]);
 for(const [label,path]of [['背景の不透明度（%）','backgroundOpacity'],['キーの不透明度（%）','keyOpacity']])field(grid,label,path,'number',percent);
 for(const [label,path,min,max,step]of [['枠線の太さ（基準px）','strokeWidth',0,10,0.5],['角丸（基準px）','radius',0,40,1],['キー間の余白（基準px）','padding',0,20,1]])field(grid,label,path,'number',{min,max,step});
 field(grid,'フォント','font','select',{options:[['system','標準'],['mono','等幅'],['serif','セリフ']]});field(grid,'キーボード名・レイヤー名を表示','showHeader','checkbox');field(grid,'記号に置換（⌘ ⇧ ⌥ ⇥ ↵ など）','symbols','checkbox');
 for(const [role,title]of [['tap','タップ時の文字'],['hold','長押し時の文字'],['shifted','補助ラベル（上段）']]){
  grid=section(title);field(grid,'位置',`${role}.position`,'select',{options:positions});field(grid,'サイズ（基準px）',`${role}.size`,'number',{min:6,max:48,step:1});field(grid,'色',`${role}.color`,'color');field(grid,'不透明度（%）',`${role}.opacity`,'number',percent);colorNote(grid);
 }
 grid=section('透過キー');field(grid,'表示方法','transparentMode','select',{options:[['symbol','透過記号を表示'],['reference','現在の下位レイヤーの割当を表示']]});field(grid,'透過記号','transparentLabel','text');field(grid,'未対応FWの固定参照レイヤー番号','referenceLayer','number',{min:0,max:31,step:1});field(grid,'参照した文字の色','inheritedColor','color');field(grid,'参照した文字の不透明度（%）','inheritedOpacity','number',percent);colorNote(grid);
 const note=el('p','対応FWでは、現在有効な下位レイヤーを参照します。固定参照の番号は旧FW用の参考表示です。参照先がない場合は透過記号を表示します。',grid);note.className='wide';
 grid=section('コンボの表示');field(grid,'コンボを表示','combo.enabled','checkbox');field(grid,'接続線','combo.lines','select',{options:[['auto','自動（離れたキーだけ）'],['always','すべて表示'],['never','表示しない']]});
 for(const [label,path,min,max,step]of [['ラベルの幅（基準px）','combo.width',16,160,2],['ラベルの高さ（基準px）','combo.height',16,100,2],['文字サイズ（基準px）','combo.size',6,36,1],['線の太さ（基準px）','combo.lineWidth',0,6,.5]])field(grid,label,path,'number',{min,max,step});
 field(grid,'不透明度（%）','combo.opacity','number',percent);
 colorFields(grid,[['ラベルの背景','combo.fill'],['ラベルと接続線','combo.stroke'],['ラベルの文字','combo.color']]);
 const comboNote=el('p','コンボは、対応FWならキーボードから読みます。そのほかは「文字・記号」の表示用YAMLで補います。色・線・表示ON/OFFはこのプリセットの設定です。',grid);comboNote.className='wide';
 grid=section('複合動作');field(grid,'表示方法','compositeMode','select',{options:[['actions','動作を並べる（1回・2回／通常・修飾時など）'],['name','名前のみ'],['off','元のラベル']]});
 el('p','Tap Dance・Mod Morph・マクロ・Hold Tapを表示します。内容を取得できないFWでは、表示用YAMLで定義してください。',grid).className='wide';
 grid=section('機能別の色分け');field(grid,'機能別にキーを色分け','colorByFunction','checkbox');colorFields(grid,categories.map(category=>[categoryNames[category],`categoryColors.${category}`]));
 grid=section('拡大・表示範囲');field(grid,'表示倍率（倍）','viewport.zoom','number',{min:1,max:5,step:.1});field(grid,'横位置（%・0=左／100=右）','viewport.x','number',percent);field(grid,'縦位置（%・0=上／100=下）','viewport.y','number',percent);
 const fit=el('button','全体を表示',grid);fit.onclick=()=>{current.style.viewport={zoom:1,x:.5,y:.5};changed();render();};
 el('p','通常窓ではピンチ／Ctrl＋スクロールで拡大、ドラッグ／2本指スクロールで移動。ダブルクリックで全体表示。オーバーレイではこの設定を使えます。',grid).className='wide';
 const definitionBody=group('コンボ・複合動作',conversionRoot);hint('コンボは、FWが読み出しに対応していれば（runtime-combo）、キーボードから読んで表示します。',definitionBody);hint('ここでは、FWから読めないコンボや動作の内容を、表示用に定義します。同じキーのコンボは、ここの定義の表示を使います。FWの動作は変更しません。',definitionBody);const definitions=disclosure('表示用YAMLを編集',definitionBody);
 el('p',profileStore.target?`「${profileStore.target.name}」の定義です。プリセットを切り替えても使います。`:'未接続：このプリセットの定義を編集します。接続後にこのプリセットを選ぶと、未登録のキーボードへ引き継げます。',definitions);
 el('p','FWのコンボや動作は変更しません。コンボはkeymap-drawerの番号指定（p／k／l／a／o）に対応。番号は0始まりで、レイヤーはFWのIDまたは名前です。',definitions);
 const displayEditor=el('textarea','',definitions);displayEditor.className='yaml-editor';displayEditor.spellcheck=false;displayEditor.setAttribute('aria-label','コンボ・複合動作のYAML');displayEditor.value=exportDisplayYaml(profileStore.definitions);
 const displayButtons=el('div','',definitions);displayButtons.className='buttons';const displayApply=el('button','表示用YAMLを保存',displayButtons),displayRestore=el('button','保存済みに戻す',displayButtons),displayExampleButton=el('button','記入例',displayButtons),displayImport=el('button','YAMLを読み込む…',displayButtons);
 const displayFile=el('input','',definitions);displayFile.type='file';displayFile.accept='.yaml,.yml';displayFile.hidden=true;const displayStatus=el('p','',definitions);displayStatus.setAttribute('role','status');
 const countDefinitions=()=>{const d=profileStore.definitions;displayStatus.textContent=`コンボ ${d.combos.length}件・動作定義 ${Object.keys(d.behaviors).length+d.keys.length}件`+(definitionIssues(d,connectedSnapshot).length?' ／ 要確認：'+definitionIssues(d,connectedSnapshot).join('、'):'');};definitionStatus=countDefinitions;countDefinitions();
 displayApply.onclick=async()=>{try{const parsed=parseDisplayYaml(displayEditor.value);profileStore.setDefinitions(parsed.definitions);changed();await profileStore.flush();countDefinitions();displayStatus.textContent+='：保存しました'+(parsed.warnings.length?' ／ '+parsed.warnings.join(' '):'');}catch(error){displayStatus.textContent=`保存できません：${error.message||error}`;}};
 displayRestore.onclick=()=>{displayEditor.value=exportDisplayYaml(profileStore.definitions);countDefinitions();};
 displayExampleButton.onclick=()=>{displayEditor.value=displayExample;displayStatus.textContent='記入例です。自分の配列に合わせて編集し、保存してください。';};
 let displayTarget;displayImport.onclick=()=>{displayTarget=current;displayFile.click();};displayFile.onchange=async()=>{try{const f=displayFile.files?.[0];if(!f)return;if(f.size>1_000_000)throw Error('YAMLが大きすぎます');const parsed=parseDisplayYaml(await f.text());if(current!==displayTarget)throw Error('プリセットが変わりました。もう一度読み込んでください');displayEditor.value=exportDisplayYaml(parsed.definitions);displayStatus.textContent='読み込みました。確認後「表示用YAMLを保存」で適用します。'+parsed.warnings.join(' ');}catch(e){displayStatus.textContent=String(e.message||e);}finally{displayFile.value='';}};
 const replacementBody=group('個別の置換',conversionRoot);hint('表示済みの文字列に一致したときだけ置き換えます。YAMLより優先されます。',replacementBody);const replacements=disclosure('文字列による置換を編集',replacementBody);el('p','YAMLはキーコード／動作で指定します。こちらは変換前のラベル文字列に完全一致するときに適用し、YAMLより優先します。例：⌘ / F → 主ラベルF・長押し⌘。補助ラベルは常時表示する追加文字です。',replacements);const rows=el('div','',replacements);
 const drawRows=()=>{rows.replaceChildren();current.style.replacements.forEach((r,i)=>{const row=el('div','',rows);row.className='replacement-row';for(const [key,title]of [['match','元のラベル'],['tap','タップ'],['hold','長押し'],['shifted','補助ラベル（上段）']]){const label=el('label',title,row),input=el('input','',label);input.value=r[key];input.maxLength=96;input.onchange=()=>{current.style.replacements[i][key]=input.value;changed();};}const del=el('button','削除',row);del.onclick=()=>{current.style.replacements.splice(i,1);drawRows();changed();};});};drawRows();
 const add=el('button','置換を追加',replacements);add.onclick=()=>{if(current.style.replacements.length>=256)return;current.style.replacements.push({match:'',tap:'',hold:'',shifted:''});drawRows();};
 preview();
}
profileStore.subscribe(value=>{if(value.data)data=value.data;if(value.render&&data)render();saveStatus(value.status);});

onThemeChange(()=>{if(current)preview();});

function updateLayoutHint(){if(!layoutToggle)return;const layout=currentLayout();layoutToggle.disabled=!layout.supported;const platform={macos:'macOS',windows:'Windows',linux:'Linux'}[layout.platform];layoutHint.textContent=layout.platform==='windows'&&!layoutToggle.checked?'OFFのため、OSの入力設定の確認を停止しています。':layout.supported&&layout.name?`表示文字の変換元：${layout.name}${platform?`（${platform}）`:''}`:(layout.reason||(layout.supported?'表示文字の変換元を取得中…':'現在の入力配列を取得できません。YAMLによる表示は利用できます。'));}
onLayoutChange(()=>{updateLayoutHint();if(current)preview();});
