import {t} from './i18n-runtime.mjs';
// Re-discovery may change a USB port, but must never choose a different keyboard.
export function refreshedTarget(previous,devices){
 const serial=previous.kind==='usb'&&previous.profileKey?.startsWith('usb-serial:');
 const matches=devices.filter(device=>serial?device.profileKey===previous.profileKey:device.id===previous.id);
 if(matches.length!==1)throw Error(t(matches.length?'errors.duplicateTarget':'errors.waitingTarget'));
 return{...matches[0],kind:previous.kind};
}
