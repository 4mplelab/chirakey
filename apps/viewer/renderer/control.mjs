import './host.mjs';
import {renderBatteries} from './battery-view.mjs';
import {normalWindow} from './window-chrome.mjs';
import {profileStore} from './appearance-runtime.mjs';
import {createZmkSource} from '@4mplelab/keebline-zmk';
import {selectTarget,openNativeSession,refreshNativeTarget} from './native-source.mjs';
import {demoSnapshot,mergeBattery,batteryText} from '@4mplelab/keebline';
const $=s=>document.querySelector(s),source=createZmkSource({open:selected=>openNativeSession(selected,battery=>{batteryLevels=mergeBattery(batteryLevels,battery);window.viewer.event({type:'battery',batteries:batteryLevels});syncConnection();}),autoRegisterInput:true,runtimeNames:true,runtimeCombos:true,yieldToOthers:true,diagnostics:value=>diagnostic(value)});
let target=null,paused=false,connecting=false,shuttingDown=false,notBefore=0,demo=false,intent=0;
let sourceState='disconnected',sourceMessage='',sourceCanReload=false,refreshing=false,picking=false,disconnecting=false;
let retryDelay=2000,lastReadyIntent=-1,handoffWaiting=false,yielded='';
let rememberQueue=Promise.resolve();
function rememberTarget(value){const selected=value?{id:value.id,name:value.name,profileKey:value.profileKey||value.id,kind:value.kind,...(/^[0-9A-F]{1,64}$/i.test(value.serial||'')?{serial:value.serial}:{})}:null;rememberQueue=rememberQueue.catch(()=>{}).then(()=>window.viewer.rememberTarget?.(selected)).then(()=>{if(selected)void loadKnown();});return rememberQueue.catch(error=>diagnostic({phase:'settings',level:'error',message:String(error.message||error)}));}
let firmware='',batteryLevels=[],previousTarget=null;
let inputState=null,snapshotLoaded=false,snapshotName='',keymapSummary='',choosing=false,uiMessage='';
function diagnostic(value){try{void window.viewer.log?.({device:target?.name||'',transport:target?.kind||'',...value})?.catch(console.error);}catch(error){console.error(error);}}
function message(text,level='info'){uiMessage=String(text||'');diagnostic({phase:'ui',level,message:uiMessage});syncConnection();}
function syncConnection(){
 const connected=!!target&&['ready','locked'].includes(sourceState),busy=connecting||picking||disconnecting||shuttingDown,recovering=!!target&&paused;
 const state=demo?'demo':connected?'ready':connecting||picking?'connecting':recovering?'recovering':sourceState==='error'?'error':'disconnected';
 $('#status').textContent=({demo:'デモ',ready:'接続済み',connecting:connecting?'接続中…':'検索中…',recovering:'再接続待ち',error:'接続できませんでした',disconnected:'未接続'})[state];
 if($('#status').dataset)$('#status').dataset.state=state;
 $('#firmware').hidden=!connected||!firmware;$('#firmware').textContent=firmware;
 renderBatteries($('#battery'),connected?batteryLevels:[]);
 const saved=target&&known.find(k=>k.id===target.id);
 $('#keyboard-name').textContent=demo?'デモキーボード':target?(saved?keyboardLabel(saved):target.name):snapshotName||'キーボードを選択';
 $('#keyboard-meta').textContent=target&&!demo?keyboardDetail(saved||target):'';
 $('#rename-current').hidden=!saved||demo;$('#rename-current').disabled=busy;
 $('#connection-message').textContent=uiMessage||(demo?'実機に接続せず、表示を確認しています。':connected?`${target.kind==='ble'?'BLE':'USB'}で接続しています。`:recovering?'同じキーボードの復帰を待っています。':connecting?'キーボードへ接続しています…':picking?'接続先を検索しています…':sourceState==='error'?sourceMessage:known.length?'下のカードから選ぶか、新しいキーボードを追加してください。':'BLEかUSBでキーボードを追加してください。');
 $('#connect-options').hidden=busy;
 $('#current-card').classList?.toggle('connected',connected);
 $('#disconnect').hidden=!target||!connected&&!recovering&&!connecting;$('#disconnect').disabled=disconnecting||shuttingDown;
 $('#disconnect').textContent=recovering?'自動再接続をやめる':connecting?'接続を中止':'切断';
 for(const id of ['ble','usb','demo'])$('#'+id).disabled=busy;
 $('#demo').textContent=demo?'デモを終了':connected?'デモに切り替える':'接続せずデモを見る';
 $('#keyboard-details').hidden=!connected&&!demo;$('#reload').hidden=demo||!snapshotLoaded;
 $('#keymap-state').textContent=snapshotLoaded?keymapSummary:'取得待ち';
 const descriptions={credentials:document.documentElement?.dataset?.platform==='macos'?'Macに保存した接続情報を確認中。キーチェーンの確認が出たら許可してください。':'PCに保存した接続情報を確認しています…',live:$('#highlight').checked?'押下とレイヤーを表示中':'レイヤーを表示中',needs_unlock:'キーボード側でStudioを解除してください。解除後は自動で準備します。',registering:'このアプリへの送信を許可しています…',authenticating:'キーボードを確認しています…',unsupported:'このFWは操作の表示に対応していません。',revoked:'このアプリへの送信許可を取り消しました。'};
 $('#input-state').textContent=demo?'デモの表示':inputState?.state==='error'?`操作情報を受信できません：${inputState.message}`:descriptions[inputState?.state]||(sourceState==='locked'?'キーボード側でStudioを解除してください。':'準備中');
 $('#access-management').hidden=!connected||!inputState?.secure||!inputState?.registered;
 for(const id of ['revoke-input','revoke-all-input'])$('#'+id).disabled=busy||sourceState!=='ready';
 $('#layer').disabled=!snapshotLoaded||$('#follow').checked;$('#layer-hint').textContent=!snapshotLoaded?'キーマップ取得後に選べます。':$('#follow').checked?'自動切替をOFFにすると選べます。':'';
 const normal=normalWindow(config());$('#edit').hidden=normal;$('#placement-hint').textContent=normal?'タイトルバーで移動、ウィンドウの端でサイズ変更できます。':'表示窓の調整アイコンからも変更できます。';
 const linked=$('#link-opacity').checked;$('#keymap-opacity').disabled=linked;$('#keymap-opacity').value=String(Math.round((linked?Number($('#opacity').value)/100:separateOpacity)*100));$('#keymap-opacity-value').textContent=`${$('#keymap-opacity').value}%`;
 $('#opacity-value').textContent=`${$('#opacity').value}%`;
 renderKnown();
}
function scheduleRetry(){paused=true;notBefore=Date.now()+retryDelay;retryDelay=Math.min(30000,retryDelay*2);}
const targets=new Map();
// Keyboards connected before (saved by the app). One not found in this session is marked saved: its
// handle or port is looked up again when it is chosen.
let known=[];
async function loadKnown(){
 try{known=(await window.viewer.knownTargets?.())||[];}catch(error){diagnostic({phase:'settings',level:'error',message:String(error.message||error)});return;}
 for(const [id,t]of targets)if(t.saved&&!known.some(k=>k.id===id))targets.delete(id);
 for(const k of known)if(!targets.has(k.id))targets.set(k.id,{...k,saved:true});
 syncDevices();
}
// A keyboard's label: the name the user gave it, else its own. Same-named ones show their serial's end
// (the same for its USB and BLE connections), so two LisM are told apart; the transport is always shown.
function keyboardLabel(k){return k.alias||k.name;}
// The menu's entry: the same label, with the serial's end when names repeat (the menu adds the transport).
function menuEntry(t){const k=known.find(o=>o.id===t.id)||t,serial=keyboardDetail(k).split(' · ')[1];return{id:t.id,kind:t.kind,name:keyboardLabel(k)+(serial?' '+serial:'')};}
function keyboardDetail(k){
 const kind=k.kind==='ble'?'BLE':'USB',same=known.some(o=>o.id!==k.id&&keyboardLabel(o)===keyboardLabel(k)&&(o.serial||o.id)!==(k.serial||'-'));
 return same?`${kind} · #${(k.serial||k.id.replace(/[^0-9a-z]/gi,'')).slice(-4).toUpperCase()}`:kind;
}
function dialogButtons(dialog,okText,danger,onOk){
 const footer=document.createElement('div'),cancel=document.createElement('button'),ok=document.createElement('button');footer.className='buttons dialog-buttons';
 cancel.textContent='キャンセル';ok.textContent=okText;if(danger)ok.className='danger';else ok.className='primary';
 cancel.onclick=()=>dialog.close();ok.onclick=async()=>{dialog.close();await onOk();};footer.append(cancel,ok);return{footer,cancel,ok};
}
const icons={
 trash:'<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/></svg>',
 pencil:'<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20h4L19 9l-4-4L4 16v4ZM13 7l4 4"/></svg>',
};
// The user's own name for a keyboard (also used for its other connection, same serial).
function renameKeyboard(k){
 const dialog=document.createElement('dialog'),title=document.createElement('h2'),text=document.createElement('p'),input=document.createElement('input');
 title.textContent='キーボードの名前';text.textContent=`「${k.name}」に表示する名前を付けます。空にすると元の名前に戻ります。`;
 input.type='text';input.maxLength=64;input.value=k.alias||'';input.placeholder=k.name;input.className='dialog-input';
 const save=async()=>{try{known=await window.viewer.renameTarget(k.id,input.value);syncDevices();}catch(error){message(String(error.message||error),'error');}};
 const {footer}=dialogButtons(dialog,'保存',false,save);
 input.onkeydown=event=>{if(event.key==='Enter'){event.preventDefault();dialog.close();void save();}};
 dialog.append(title,text,input,footer);dialog.onclose=()=>dialog.remove();document.body.append(dialog);dialog.showModal();input.focus();input.select?.();
}
// Removing asks first, in the window (a native confirm is easy to miss).
function confirmForget(k,kind){
 const dialog=document.createElement('dialog'),title=document.createElement('h2'),text=document.createElement('p');
 title.textContent='キーボードを一覧から削除';text.textContent=`「${keyboardLabel(k)}」（${kind}）を一覧から削除しますか？ 表示の設定（コンボなどの定義）と、OSのBluetoothの登録は残ります。`;
 const {footer,cancel}=dialogButtons(dialog,'削除する',true,async()=>{try{known=await window.viewer.forgetTarget(k.id);if(targets.get(k.id)?.saved)targets.delete(k.id);if(previousTarget?.id===k.id)previousTarget=null;syncDevices();}catch(error){message(String(error.message||error),'error');}});
 dialog.append(title,text,footer);dialog.onclose=()=>dialog.remove();document.body.append(dialog);dialog.showModal();cancel.focus();
}
function renderKnown(){
 const list=$('#known-keyboards');if(!list?.replaceChildren)return;
 const busy=connecting||picking||disconnecting||shuttingDown;
 // The keyboard in use is the card above; the others are listed here to switch to.
 const others=known.filter(k=>demo||k.id!==target?.id);list.hidden=!others.length;
 list.replaceChildren(...others.map(k=>{
  const kind=k.kind==='ble'?'BLE':'USB',label=keyboardLabel(k),card=document.createElement('li');card.className='known-card';
  const use=document.createElement('button');use.className='known-switch';use.disabled=busy;use.title=`${label}（${kind}）に切り替え`;
  const name=document.createElement('strong');name.textContent=label;const detail=document.createElement('span');detail.className='hint';detail.textContent=keyboardDetail(k);use.append(name,detail);
  use.onclick=()=>void switchTarget(targets.get(k.id)||{...k,saved:true}).catch(error=>message(String(error.message||error),'error'));
  const tools=document.createElement('span');tools.className='known-tools';
  const rename=document.createElement('button');rename.className='known-icon';rename.disabled=busy;rename.title='名前を変更';rename.setAttribute('aria-label',`${label}（${kind}）の名前を変更`);rename.innerHTML=icons.pencil;rename.onclick=()=>renameKeyboard(k);
  const remove=document.createElement('button');remove.className='known-icon known-remove';remove.disabled=busy;remove.title='一覧から削除';remove.setAttribute('aria-label',`${label}（${kind}）を一覧から削除`);remove.innerHTML=icons.trash;remove.onclick=()=>confirmForget(k,kind);
  tools.append(rename,remove);card.append(use,tools);return card;
 }));
}
function syncDevices(){syncConnection();void window.viewer.connectionState?.({phase:paused&&handoffWaiting?'handoff':connecting||picking?'connecting':paused?'recovering':sourceState==='locked'?'ready':sourceState,visible:!!previousTarget||!!target&&!demo,connected:!!target&&!demo,busy:connecting||picking||disconnecting||shuttingDown,name:target?.name||previousTarget?.name||''}).catch(console.error);void window.viewer.devices({devices:[...targets.values()].map(menuEntry),selected:target?.id||null,busy:connecting||picking||disconnecting||shuttingDown}).catch(console.error);}
let placement={width:780,height:270,x:null,y:null},separateOpacity=1;
let appliedHighlight=true,configuration=Promise.resolve(),inputChanging=false,preferencesLoaded=false;
const preferencesReady=window.viewer.preferences().then(async value=>{placement={...placement,...value};$('#enabled').checked=value.enabled;$('#opacity').value=String(Math.round(value.opacity*100));$('#link-opacity').checked=value.keymap_opacity==null;separateOpacity=value.keymap_opacity??1;$('#window-mode').value=value.window_mode||'auto';$('#follow').checked=value.follow;appliedHighlight=value.highlight!==false;$('#highlight').checked=appliedHighlight;await source.setKeyEventsEnabled(appliedHighlight);preferencesLoaded=true;syncInputControl();syncConnection();});
window.viewer.onVisibility(value=>{$('#enabled').checked=value;});
function config(editing=false){return{...placement,enabled:$('#enabled').checked,opacity:Number($('#opacity').value)/100,keymap_opacity:$('#link-opacity').checked?null:Number($('#keymap-opacity').value)/100,window_mode:$('#window-mode').value,follow:$('#follow').checked,highlight:$('#highlight').checked,layer:Number($('#layer').value)||0,editing};}
function configure(editing=false){
 const task=configuration.catch(()=>{}).then(async()=>{await preferencesReady;const value=config(editing);await source.setKeyEventsEnabled(value.highlight);await window.viewer.configure(value);appliedHighlight=value.highlight;});
 configuration=task;return task;
}
function syncInputControl(){ $('#highlight').disabled=!preferencesLoaded||inputChanging; }
$('#highlight').onchange=async()=>{
 const previous=appliedHighlight;inputChanging=true;syncInputControl();
 try{await configure();}catch(error){await source.setKeyEventsEnabled(previous);$('#highlight').checked=previous;message(String(error.message||error),'error');}
 finally{inputChanging=false;syncInputControl();syncConnection();}
};
window.viewer.onPlacement(value=>{for(const key of ['width','height','x','y'])placement[key]=value[key];});
function event(value){
 // Another app (a settings app without the hand-off) started talking to the keyboard over the same BLE link: this
 // side has closed its connection so that app works. No automatic retry: reconnecting would disturb it again.
 if(value.type==='foreign'){if(target&&!demo){paused=true;notBefore=Infinity;}yielded='ほかのアプリ（4mple Keeb Studio など）がキーボードを使い始めたので、接続を譲りました。使い終わったら、接続し直してください。';message(yielded);return;}
 if(value.type==='status'&&['disconnected','connecting','error'].includes(value.state)){firmware='';batteryLevels=[];}
 if(value.firmware)firmware=value.firmware;
 if(value.type==='snapshot')firmware=value.snapshot.firmware||'';
 if(value.type==='status'){
  sourceState=value.state;sourceMessage=value.message||'';sourceCanReload=value.canReload===true;inputState=value.input||null;
  // The note about stepping aside stays after the disconnection it causes, until the next connection.
  if(value.state==='connecting')yielded='';uiMessage=value.state==='disconnected'&&yielded?yielded:'';
  diagnostic({phase:'connection',state:value.state,message:value.message||value.input?.message||value.input?.state||value.state,level:value.state==='error'?'error':'info'});
  if(['ready','locked'].includes(value.state)&&target&&!demo)lastReadyIntent=intent;
  if(value.state==='connecting'){snapshotLoaded=false;snapshotName='';keymapSummary='';$('#layer').replaceChildren();}
 }
 window.viewer.event(value);
 if(value.type==='status'&&value.state==='disconnected'&&target&&!connecting&&!demo&&!shuttingDown&&notBefore!==Infinity){retryDelay=2000;scheduleRetry();}
 if(value.type==='snapshot'){
  window.dispatchEvent?.(new CustomEvent('viewer:snapshot',{detail:value.snapshot}));
  if(value.snapshot.deviceId&&!demo){void profileStore.identify(value.snapshot.deviceId).catch(console.error);if(target&&target.serial!==value.snapshot.deviceId){target.serial=value.snapshot.deviceId;if(['ready','locked'].includes(sourceState))void rememberTarget(target);}}
  snapshotLoaded=true;snapshotName=value.snapshot.deviceName||'';keymapSummary=`${value.snapshot.keys?.length||0}キー・${value.snapshot.layers.length}レイヤー`;
  $('#layer').replaceChildren(...value.snapshot.layers.map((layer,index)=>{const option=document.createElement('option');option.value=index;option.textContent=`${index}: ${layer.name}`;return option;}));
 }
 if(value.type==='status')syncDevices();else syncConnection();
}
source.subscribe(value=>{event(value);syncInputControl();});
// A USB keyboard may have more than one serial port (target.ports, same serial); only one answers Studio.
// When the chosen one does not answer, try the others, and keep the one that did.
async function connectPorts(epoch){
 const ports=[target.id,...(target.ports||[]).filter(p=>p!==target.id)];
 for(let i=0;i<ports.length;i++){
  const previous=target;target={...previous,id:ports[i],ports:ports.filter(p=>p!==ports[i])};
  if(i){targets.delete(previous.id);diagnostic({phase:'connection',action:'other-port',message:'同じキーボードの別のポートで接続を試します'});await profileStore.setTarget(target).catch(console.error);}
  targets.set(target.id,target);
  try{await source.connect(target);if(!['ready','locked'].includes(sourceState))throw Error(sourceMessage||'接続できませんでした');return;}
  catch(error){if(i===ports.length-1||epoch!==intent||shuttingDown)throw error;await source.disconnect();}
 }
}
async function start(retry=false){
 if(connecting||disconnecting||shuttingDown||!target||demo)return;
 connecting=true;syncDevices();const epoch=intent;
 try{
  await preferencesReady;await profileStore.setTarget(target).catch(console.error);if(epoch!==intent||shuttingDown)return;
  if(!await window.viewer.acquire()){paused=true;handoffWaiting=true;notBefore=Date.now()+2000;message('別の設定画面を使用中です。終了後に自動で再接続します。');return;}
  handoffWaiting=false;
  if(epoch!==intent||shuttingDown)return;
  if(retry){
   // A reset invalidates BLE handles and may rename a USB port. Re-discover
   // the selected identity without opening another device or showing a picker.
   await source.disconnect();if(epoch!==intent||shuttingDown)return;
   const previous=target,next=await refreshNativeTarget(previous);if(epoch!==intent||shuttingDown)return;
   target=next;targets.delete(previous.id);targets.set(next.id,next);syncDevices();
  }
  paused=false;handoffWaiting=false;diagnostic({phase:'connection',action:retry?'reconnect':'connect',message:retry?'同じ機器へ再接続を開始':'接続を開始'});await connectPorts(epoch);
  if(epoch!==intent||shuttingDown)return;
  if(!['ready','locked'].includes(sourceState))throw Error(sourceMessage||'接続を維持できませんでした');
  retryDelay=2000;previousTarget={...target};await rememberTarget(target);
 }catch(error){
  if(epoch!==intent||shuttingDown)return;
  let message=String(error.message||error);
  try{await source.disconnect();await window.viewer.release();}catch(cleanup){message+=' ／ 通信の解放を確認できません：'+String(cleanup.message||cleanup);}
  if(epoch!==intent||shuttingDown)return;
  paused=false;
  if((retry||lastReadyIntent===epoch)&&target&&!demo){const seconds=retryDelay/1000;scheduleRetry();message+=` ／ ${seconds}秒後に同じ機器へ再接続します`;}
  event({type:'status',state:'error',message:message.slice(0,600)});
 }finally{connecting=false;syncDevices();}
}
async function switchTarget(selected){
 if(connecting||disconnecting||shuttingDown)throw Error('接続処理中です');
 if(target?.id===selected.id&&!demo&&['ready','locked'].includes(sourceState))return;
 // A keyboard from the saved list is looked up again (as when reconnecting) instead of using an old handle.
 const recover=!!selected.saved,{saved,...chosen}=selected;
 intent++;target=chosen;demo=false;choosing=false;uiMessage='';paused=recover;notBefore=recover?Date.now():0;retryDelay=2000;
 targets.set(chosen.id,recover?selected:chosen);if(targets.size>32)targets.delete(targets.keys().next().value);
 event({type:'status',state:'connecting'});await start(recover);
 if(sourceState==='error')throw Error(sourceMessage||'接続先を切り替えられませんでした');
}
async function connect(kind){
 if(connecting||picking||disconnecting||shuttingDown)return;picking=true;uiMessage='';syncDevices();diagnostic({phase:'discovery',transport:kind,message:'キーボードの検索を開始'});
 try{const began=Date.now(),selected=await selectTarget(kind);diagnostic({phase:'discovery',device:selected.name,transport:kind,message:'接続先を選択',elapsedMs:Date.now()-began});await switchTarget(selected);}catch(error){message(String(error.message||error),'error');}
 finally{picking=false;syncDevices();}
}
$('#usb').onclick=()=>connect('usb');$('#ble').onclick=()=>connect('ble');
$('#rename-current').onclick=()=>{const saved=target&&known.find(k=>k.id===target.id);if(saved)renameKeyboard(saved);};
$('#disconnect').onclick=async()=>{if(disconnecting)return;disconnecting=true;diagnostic({phase:'connection',action:'disconnect',message:'手動で切断'});intent++;target=null;paused=false;demo=false;choosing=false;uiMessage='';snapshotLoaded=false;snapshotName='';syncDevices();try{await rememberTarget(null);await profileStore.setTarget(null).catch(console.error);await source.disconnect();await window.viewer.release();}finally{disconnecting=false;syncDevices();}};
$('#reload').onclick=()=>window.viewer.reload().catch(error=>{message(String(error.message||error),'error');});
window.viewer.onReload(value=>{const button=$('#reload');button.disabled=!value.enabled;button.textContent=value.busy?'再読み込み中…':'再読み込み';if(value.message)message(value.message);syncConnection();});
$('#demo').onclick=async()=>{if(disconnecting)return;if(demo)return $('#disconnect').onclick();disconnecting=true;intent++;target=null;paused=false;syncDevices();try{await rememberTarget(null);await profileStore.setTarget(null).catch(console.error);await source.disconnect();await window.viewer.release();if(shuttingDown)return;demo=true;event({type:'snapshot',snapshot:demoSnapshot()});event({type:'status',state:'ready',message:'デモ・実機の配列ではありません',live:false});}finally{disconnecting=false;syncDevices();}};
$('#edit').onclick=()=>{ $('#enabled').checked=true;void configure(true);};
$('#reset').onclick=()=>{placement={width:780,height:270,x:null,y:null};void configure();};
for(const id of ['enabled','opacity','link-opacity','window-mode','follow','layer'])$('#'+id).oninput=()=>{syncConnection();return configure();};
$('#keymap-opacity').oninput=()=>{separateOpacity=Number($('#keymap-opacity').value)/100;syncConnection();return configure();};
window.viewer.onCommand(async({id,action})=>{
 try{
 if(action==='toggle-connection'){
  if(connecting||picking||disconnecting||shuttingDown)throw Error('接続処理中です');
  if(target&&!demo)await $('#disconnect').onclick();
  else{
   const selected=previousTarget||await window.viewer.previousTarget?.();if(!selected)throw Error('前回の接続先がありません');
   intent++;target={...selected};targets.set(target.id,target);demo=false;choosing=false;uiMessage='';paused=true;notBefore=Date.now();retryDelay=2000;await start(true);
  }
  window.viewer.reply(id);return;
 }
 if(action.startsWith('switch:')){if(picking)throw Error('接続先を選択中です');const selected=targets.get(action.slice(7));if(!selected)throw Error('未登録の接続先です');await switchTarget(selected);window.viewer.reply(id);return;}
 if(action==='reload'){
   if(refreshing)throw Error('キーマップを再読み込み中です');
   if(!target||demo||paused||connecting||shuttingDown||!(sourceState==='ready'||sourceState==='locked'&&sourceCanReload))throw Error('再読み込みできる接続がありません');
   refreshing=true;
   try{await source.reload();if(!(sourceState==='ready'||sourceState==='locked'&&sourceCanReload))throw Error(sourceMessage||'キーマップを再読み込みできませんでした');}finally{refreshing=false;}
   window.viewer.reply(id);return;
 }
 diagnostic({phase:action==='shutdown'?'shutdown':'handoff',action:'received',message:'接続終了の要求を受信'});
 if(action==='resume-update'){shuttingDown=false;paused=!!target&&!demo;notBefore=Date.now();syncDevices();window.viewer.reply(id);return;}
 intent++;if(!['yield','shutdown','prepare-update'].includes(action))throw Error('Unknown command');if(action==='prepare-update')shuttingDown=true;if(action==='shutdown'){shuttingDown=true;target=null;syncDevices();}
 paused=action==='yield'&&!!target&&!demo;handoffWaiting=paused;notBefore=Infinity;await profileStore.setTarget(paused?target:null).catch(console.error);await source.disconnect();notBefore=action==='prepare-update'?Infinity:Date.now()+2000;
 if(paused)message('別の設定画面へ接続を切り替えています。');syncDevices();diagnostic({phase:action==='shutdown'?'shutdown':'handoff',action:'source-closed',message:'表示側の通信を終了'});window.viewer.reply(id);
 }catch(error){window.viewer.reply(id,String(error.message||error));}
});
let lastPoll=Date.now();
setInterval(()=>{
 const now=Date.now(),interrupted=now-lastPoll>10000;lastPoll=now;
 if(interrupted&&target&&!demo&&!connecting&&!disconnecting&&!shuttingDown&&!picking&&notBefore!==Infinity&&(['ready','locked'].includes(sourceState)||sourceState==='error'&&lastReadyIntent===intent)){
  paused=true;notBefore=now;retryDelay=2000;
 }
 if(paused&&now>=notBefore&&!picking)return start(true);
},2000);
window.viewer.onPicker(value=>{const dialog=$('#picker');if(!value){dialog.close();return;}$('#picker-status').textContent=value.devices.length?'接続するキーボードを選んでください。':value.kind==='ble'?'見つかりませんでした。OS側（Bluetoothの設定）でキーボードが接続されているか確認し、もう一度検索してください。':'USB機器が見つかりませんでした。ケーブルと接続先を確認してください。';$('#devices').replaceChildren(...value.devices.map(device=>{const button=document.createElement('button');button.textContent=device.name;button.onclick=()=>window.viewer.choose(device.id);return button;}));if(!dialog.open)dialog.showModal();});
$('#cancel-picker').onclick=()=>window.viewer.choose('');$('#picker').onclose=()=>window.viewer.choose('');

for(const [id,all] of [['revoke-input',false],['revoke-all-input',true]]){
 const button=$('#'+id);button.onclick=async()=>{
  const text=all?'このキーボードから、登録済みのすべてのアプリへの操作情報の送信許可を取り消しますか？':'このキーボードから、このアプリへの操作情報の送信許可を取り消しますか？';
  const dialog=document.createElement('dialog'),body=document.createElement('p');body.textContent=text;
  const {footer,cancel}=dialogButtons(dialog,'取り消す',true,async()=>{button.disabled=true;
   try{await source.revokeClient(all);diagnostic({phase:'access',action:all?'revoke-all':'revoke',message:'操作情報の送信許可を取り消しました'});}catch(error){message(String(error.message||error),'error');}finally{syncConnection();}
  });
  dialog.append(body,footer);dialog.onclose=()=>dialog.remove();document.body.append(dialog);dialog.showModal();cancel.focus();
 };
}
$('#open-logs').onclick=async()=>{try{await window.viewer.revealLogs?.();$('#log-status').textContent='ログフォルダを開きました';}catch(error){$('#log-status').textContent=String(error.message||error);}};
void window.viewer.logPath?.().then(path=>{$('#log-path').textContent=path;}).catch(error=>{$('#log-path').textContent=String(error.message||error);});
window.addEventListener?.('error',value=>diagnostic({phase:'app',level:'error',message:value.message||'画面でエラーが発生しました'}));
window.addEventListener?.('unhandledrejection',value=>diagnostic({phase:'app',level:'error',message:String(value.reason?.message||value.reason)}));
syncDevices();

void loadKnown();
void (async()=>{const history=await window.viewer.previousTarget?.();if(history&&!previousTarget){previousTarget=history;syncDevices();}return window.viewer.startupTarget?.();})().then(async selected=>{
 if(!selected||intent!==0||picking||connecting||demo||shuttingDown)return;
 intent++;target=selected;targets.set(selected.id,selected);paused=true;notBefore=Date.now();diagnostic({phase:'connection',action:'startup-resume',message:'前回のキーボードへの接続を再開'});await start(true);
}).catch(error=>diagnostic({phase:'settings',level:'error',message:String(error.message||error)}));
