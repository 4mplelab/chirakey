/** Visual chrome only; connection and input permissions stay in settings. */
export function keymapOpacity(options={}){
 const value=Number.isFinite(options.keymap_opacity)?options.keymap_opacity:Number.isFinite(options.opacity)?options.opacity:.8;
 return Math.max(0,Math.min(1,value));
}
export function normalWindow(options={}){
 return options.window_mode==='normal'||((options.window_mode??'auto')==='auto'&&options.opacity>=1);
}
export function indicatorState({status,live,snapshot,options={},input,connectionPhase,message}){
 if(snapshot?.demo)return null;
 const state=(kind,text,detail)=>({kind,text,label:detail?`${text}。${detail}`:`${text}。設定で詳細を確認`});
 if(connectionPhase==='handoff')return state('warning','別アプリで使用中');
 if(connectionPhase==='recovering')return state('warning','再接続待ち',message);
 if(status==='connecting'||connectionPhase==='connecting')return state('connecting','接続中…');
 if(status==='error')return state('error','接続失敗',message);
 if(['off','disconnected'].includes(status))return state('disconnected','未接続');
 if(message?.startsWith('キーマップを再取得できません'))return state('error','再取得失敗',message);
 if(!live&&(options.follow!==false||options.highlight!==false)){
  const stages={credentials:['warning','保存情報の確認待ち'],registering:['connecting','送信許可を準備中…'],authenticating:['connecting','接続を確認中…'],needs_unlock:['warning','Studio解除待ち'],unsupported:['disconnected','操作表示に未対応'],revoked:['warning','操作表示は未許可'],error:['error','操作情報の受信失敗']};
  const [kind,text]=stages[input?.state]||(status==='locked'?['warning','Studio解除待ち']:['warning','操作情報の受信待ち']);
  return state(kind,text,input?.message||message);
 }
 return null;
}
