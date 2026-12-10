/** Shared button behavior for in-window and click-through overlay controls. */
export function settingsAnchor(element){
 const view=element?.ownerDocument?.defaultView,rect=element?.getBoundingClientRect?.();
 if(!rect||!view||!Number.isFinite(view.innerWidth)||!Number.isFinite(view.innerHeight)||view.innerWidth<=0||view.innerHeight<=0)return undefined;
 const x=(rect.left+rect.width/2)/view.innerWidth,y=(rect.top+rect.height/2)/view.innerHeight;
 return Number.isFinite(x)&&Number.isFinite(y)?{x:Math.max(0,Math.min(1,x)),y:Math.max(0,Math.min(1,y))}:undefined;
}
export function bindViewControls(root,{reload,openSettings,toggleConnection,switchKeyboard}){
 const button=root.querySelector('#reload'),gear=root.querySelector('#gear'),connection=root.querySelector('#connection');let state={enabled:false,busy:false};
 function render(){
  button.disabled=!state.enabled;button.classList.toggle('busy',!!state.busy);
  const label=state.busy?'キーマップを再読み込み中':state.enabled?(state.message||'キーマップを再読み込み'):'接続後にキーマップを再読み込みできます';
  button.title=label;button.setAttribute('aria-label',label);button.setAttribute('aria-busy',String(!!state.busy));
 }
 button.addEventListener('click',async()=>{
  button.disabled=true;try{await reload();}catch(error){button.title=String(error);}finally{button.disabled=!state.enabled;}
 });
 const keyboards=root.querySelector('#keyboards');
 // The same list as the menu bar's 「接続先を切り替え」, shown at the button.
 keyboards?.addEventListener('click',async()=>{try{await switchKeyboard?.();}catch(error){keyboards.title=String(error);}});
 gear.addEventListener('click',async()=>{try{await openSettings(settingsAnchor(gear));}catch(error){gear.title=String(error);}});
 let connectionState={visible:false,busy:false,connected:false};
 function paintConnection(){if(!connection)return;connection.hidden=!connectionState.visible;connection.disabled=!!connectionState.busy;
  connection.classList.toggle('connected',!!connectionState.connected);connection.classList.toggle('busy',!!connectionState.busy);
  const label=connectionState.connected?'キーボードを切断':`前回のキーボード${connectionState.name?'（'+connectionState.name+'）':''}に接続`;
  connection.title=label;connection.setAttribute('aria-label',label);connection.setAttribute('aria-busy',String(!!connectionState.busy));
 }
 connection?.addEventListener('click',async()=>{connection.disabled=true;try{await toggleConnection();}catch(error){connection.title=String(error);}finally{paintConnection();}});
 render();paintConnection();return{updateReload(value){state=value;render();},updateConnection(value){connectionState=value;paintConnection();}};
}
