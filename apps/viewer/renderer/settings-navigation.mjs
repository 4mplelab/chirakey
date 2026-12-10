const tabs=[...document.querySelectorAll('[role=tab]')];
function select(tab,focus=false){
 for(const item of tabs){const active=item===tab;item.setAttribute('aria-selected',String(active));item.tabIndex=active?0:-1;const panel=document.getElementById(item.getAttribute('aria-controls'));panel.hidden=!active;panel.setAttribute('aria-hidden',String(!active));}
 document.querySelector('.panel-host').scrollTop=0;if(focus)tab.focus();
}
for(const [index,tab]of tabs.entries()){
 tab.addEventListener('click',()=>select(tab));
 tab.addEventListener('keydown',event=>{let next;if(event.key==='ArrowRight')next=(index+1)%tabs.length;else if(event.key==='ArrowLeft')next=(index+tabs.length-1)%tabs.length;else if(event.key==='Home')next=0;else if(event.key==='End')next=tabs.length-1;else return;event.preventDefault();select(tabs[next],true);});
}
const help={
 connection:['キーボードへの接続','BLEは、MacなどのOS側（Bluetoothの設定）でキーボードを接続してから選択します。OSからBluetooth使用の確認が出たら許可し、その後に検索してください。DYA Studioなど別のアプリが使用中の場合は、その接続を先に切断してください。','キーマップは接続時に取得します。割当を変更した後は「再読み込み」で更新してください。'],
 input:['キーボードの操作を表示する','キーボードからこのアプリへ、押したキーや有効なレイヤーが届き、表示に反映されます。','認証・暗号化ONのFWでは、初回のみStudioを解除してください。このアプリへの送信許可を自動で保存します。登録後の再接続では解除不要です。暗号化OFFや従来FWでは、再起動後の受信開始に解除が必要です。','Macでは、同梱の「Keymap Viewer Authentication」が保存した接続情報を読みます。初回にキーチェーンの確認が出たら、Macのログインパスワードをその画面へ入力し、継続して使う場合は「常に許可」を選んでください。許可しない場合もキーマップは表示できますが、押下やレイヤーの表示は再開できません。','確認に時間がかかって待ち時間を超えた場合は、許可後に「再読み込み」を押してください。認証部品自体の更新・署名元の変更・開発版との切替では、再確認が必要になることがあります。'],
 highlight:['押したキーを光らせる','OFFにすると押下のハイライトを止めます。レイヤーに合わせた表示は続けられます。','対応FWではキーボードからのキー情報の送信も止めます。従来FWや、暗号化OFFでStudioがロック中の場合は、受け取ったキー情報をアプリ側で無視します。'],
 presets:['表示プリセット','背景・キー・文字の見た目と文字変換をまとめて保存します。配色は「標準配色」か「カスタム配色」を選びます。選んだプリセットはキーボードごとに覚えます。','コンボ・複合動作の定義はキーボードごとに保持するため、プリセットを変えても消えません。同じプリセットの編集内容は共有されます。キーボードごとに別の見た目にする場合は「複製」してください。FWの割当は変更しません。'],
 labels:['文字・記号の変換','例：「Shift+\'」を「\"」に変えるルールを設定できます。登録したルールだけを適用します。','keymap-drawerの設定YAMLから文字・アイコンの変換を取り込めます。ファイルはコピーとして取り込むため、元のYAMLを変更したときは取り込み直してください。配色や文字位置は「デザイン」で変更できます。']
};
const dialog=document.querySelector('#help-dialog');
export function openSettingsHelp(key){const [title,...paragraphs]=help[key];document.querySelector('#help-title').textContent=title;document.querySelector('#help-body').replaceChildren(...paragraphs.map(text=>{const p=document.createElement('p');p.textContent=text;return p;}));dialog.showModal();}
for(const button of document.querySelectorAll('[data-help]'))button.addEventListener('click',()=>openSettingsHelp(button.dataset.help));
document.querySelector('#close-help').onclick=()=>dialog.close();
// ライセンス：ビルドのときに作る licenses.txt（npm のパッケージ、Keebline が取り込んだもの、Rust の crate）を表示する。
{const dialog=document.querySelector('#licenses-dialog'),text=document.querySelector('#licenses-text');let loaded=false;
document.querySelector('#licenses').onclick=async()=>{dialog.showModal();if(loaded)return;try{const res=await fetch('/licenses.txt');if(!res.ok)throw Error(String(res.status));text.textContent=await res.text();loaded=true;}catch{text.textContent='ライセンスの一覧を読み込めませんでした。';}};
document.querySelector('#close-licenses').onclick=()=>dialog.close();}
