// Re-discovery may change a USB port, but must never choose a different keyboard.
export function refreshedTarget(previous,devices){
 const serial=previous.kind==='usb'&&previous.profileKey?.startsWith('usb-serial:');
 const matches=devices.filter(device=>serial?device.profileKey===previous.profileKey:device.id===previous.id);
 if(matches.length!==1)throw Error(matches.length?'同じ識別子の機器が複数あるため再接続を中止しました':'選択したキーボードの復帰を待っています。BLEの場合はStudio解除も確認してください');
 return{...matches[0],kind:previous.kind};
}
