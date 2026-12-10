import {test} from 'node:test';
import assert from 'node:assert/strict';
import {refreshedTarget} from '../apps/viewer/renderer/target-selection.mjs';

test('BLE rediscovery uses the same identity and refuses another keyboard with the same name',()=>{
 const before={id:'ble:a',profileKey:'ble:a',name:'Keyboard',kind:'ble'};
 const other={id:'ble:b',profileKey:'ble:b',name:'Keyboard'};
 assert.throws(()=>refreshedTarget(before,[other]),/復帰を待って/);
 assert.equal(refreshedTarget(before,[other,{...before,fresh:true}]).fresh,true);
 assert.throws(()=>refreshedTarget(before,[before,before]),/複数/);
});
test('USB rediscovery follows a stable serial across port renumbering and preserves its binding',()=>{
 const before={id:'usb:old',profileKey:'usb-serial:1234:5678:A',kind:'usb'};
 const next={id:'usb:new',profileKey:before.profileKey,name:'Keyboard'};
 const result=refreshedTarget(before,[{id:'usb:old',profileKey:'usb-serial:1234:5678:B'},next]);
 assert.equal(result.id,'usb:new');assert.equal(result.profileKey,before.profileKey);assert.equal(result.kind,'usb');
});
test('USB without a serial never falls back to a different port',()=>{
 const before={id:'usb:old',profileKey:'usb:old',kind:'usb'};
 assert.throws(()=>refreshedTarget(before,[{id:'usb:new',profileKey:'usb:new'}]),/復帰を待って/);
});
