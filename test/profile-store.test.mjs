import {test} from 'node:test';import assert from 'node:assert/strict';
import {createProfileStore} from '../apps/viewer/renderer/profile-store.mjs';
import {initialProfiles,normalizeProfiles} from '../apps/viewer/renderer/appearance.mjs';
import {parseDisplayYaml} from '../keebline/packages/zmk/display-config.mjs';
const a={id:'ble:lism-1',name:'LisM'},b={id:'ble:pro-1',name:'LisM Pro'};
function sample(){const data=initialProfiles();data.profiles.push({id:"other",name:"Other",style:structuredClone(data.profiles[0].style)});return data;}
function fixture(raw=sample()){
 let disk=structuredClone(raw);const writes=[];
 const open=()=>createProfileStore({read:async()=>structuredClone(disk),write:async value=>{disk=structuredClone(value);writes.push(disk);},delay:60_000});
 return{open,writes,get disk(){return disk;}};
}
test('generic defaults migrate the old built-in name without losing custom settings, device definitions or user names',async()=>{
 const raw=initialProfiles();assert.deepEqual(raw.profiles.map(p=>[p.id,p.name]),[['standard','標準'],['symbols','記号表示（US）']]);
 const old=raw.profiles[1];old.id='lism';old.name='LisM・記号';old.style.keyFill='#123456';old.style.hold.size=9;
 old.style.rules=[{key:'zmk:kp:458756:0',input:'A',tap:'Alpha'}];
 raw.profiles.push({id:'my-custom',name:'LisM・drawer',style:structuredClone(old.style)});
 const definitions=parseDisplayYaml('combos: [{p: [0, 1], k: Esc}]').definitions;
 raw.selected='lism';raw.activeKey=a.id;raw.bindings=[{key:a.id,profileId:'lism',definitions}];
 const f=fixture(raw),s=f.open();await s.ready;
 assert.equal(f.disk.profiles[1].name,'記号表示');assert.equal(f.disk.profiles[2].name,'LisM・drawer');
 assert.equal(f.disk.selected,'lism');assert.deepEqual(f.disk.bindings,raw.bindings);
 assert.equal(f.disk.profiles[1].style.keyFill,'#123456');assert.equal(f.disk.profiles[1].style.hold.size,9);assert.deepEqual(f.disk.profiles[1].style.rules,old.style.rules);
 await s.setTarget(a);assert.deepEqual(s.definitions,definitions);assert.equal(s.data.selected,'lism');
});
test('remembers independent LisM / Pro presets through switch, reconnect and app restart',async()=>{
 const f=fixture(),s=f.open();await s.ready;
 await s.setTarget(a);assert.equal(s.data.selected,'standard');await s.setTarget(b);s.choose('symbols');await s.flush();
 await s.setTarget(a);assert.equal(s.data.selected,'standard');assert.equal(f.writes.at(-1).selected,'standard');
 await s.setTarget(b);assert.equal(s.data.selected,'symbols');await s.setTarget(null);assert.equal(s.target,null);
 // Changing the disconnected preview must not replace a keyboard's saved choice.
 s.choose('other');await s.flush();await s.setTarget(b);assert.equal(s.data.selected,'symbols');
 const restarted=f.open();await restarted.ready;await restarted.setTarget(a);assert.equal(restarted.data.selected,'standard');await restarted.setTarget(b);assert.equal(restarted.data.selected,'symbols');
});
test('keyboard definitions survive changing or deleting presets and restart, stay isolated and explicit clearing persists',async()=>{
 const defs=parseDisplayYaml('combos: [{p: [0, 1], k: Esc}]').definitions;
 const raw=sample();raw.profiles[1].style.definitions=defs;
 const f=fixture(raw),s=f.open();await s.ready;await s.setTarget(a);s.choose('symbols');await s.flush();
 assert.deepEqual(s.definitions,defs);s.choose('other');await s.flush();assert.deepEqual(s.definitions,defs);
 await s.setTarget(b);assert.equal(s.definitions.combos.length,0);s.choose('symbols');await s.flush();
 const other=parseDisplayYaml('combos: [{p: [2, 3], k: Tab}]').definitions;s.setDefinitions(other);await s.flush();
 await s.setTarget(a);assert.deepEqual(s.definitions,defs);s.remove('symbols');await s.flush();assert.deepEqual(s.definitions,defs);
 const reopened=f.open();await reopened.ready;await reopened.setTarget(a);assert.deepEqual(reopened.definitions,defs);await reopened.setTarget(b);assert.deepEqual(reopened.definitions,other);
 s.setDefinitions({});s.choose('other');await s.flush();assert.equal(s.definitions.combos.length,0);
 const cleared=f.open();await cleared.ready;await cleared.setTarget(a);assert.equal(cleared.definitions.combos.length,0);
});
test('an unfamiliar keyboard does not inherit another keyboard definitions just because the current preset contains them',async()=>{
 const raw=sample();raw.selected='symbols';raw.profiles[1].style.definitions=parseDisplayYaml('combos: [{p: [0, 1], k: Esc}]').definitions;
 raw.bindings=[{key:a.id,profileId:'symbols'}];raw.version=2;
 const f=fixture(raw),s=f.open();await s.ready;await s.setTarget(a);assert.equal(s.definitions.combos.length,1);
 await s.setTarget(b);assert.equal(s.definitions.combos.length,0);
 s.choose('standard');await s.flush();await s.setTarget(a);assert.equal(s.definitions.combos.length,1);
});
test('same names stay distinct, stable USB identity survives port changes and deleted presets fall back',async()=>{
 const f=fixture(),s=f.open();await s.ready;
 const usb={id:'usb:old-port',profileKey:'usb-serial:1234:5678:ABC',name:'ZMK'};
 await s.setTarget(usb);s.choose('symbols');await s.flush();await s.setTarget({...a,name:'ZMK'});s.choose('standard');
 // A delayed edit from the previous keyboard must be flushed together with the new selection.
 await s.setTarget({...usb,id:'usb:new-port'});assert.equal(s.data.selected,'symbols');assert.equal(s.target.key,usb.profileKey);
 s.remove('symbols');await s.flush();assert.equal(s.data.selected,'standard');assert.equal(s.data.bindings.find(b=>b.key===usb.profileKey).profileId,'standard');
 await s.setTarget(a);assert.equal(s.data.selected,'standard');
});
test('legacy files migrate without changing styles; only the latest target wins during initial load',async()=>{
 const raw=sample();raw.version=1;delete raw.bindings;raw.profiles[0].style.hold.size=9;
 let resolve;const writes=[];const s=createProfileStore({read:()=>new Promise(r=>resolve=r),write:async v=>writes.push(v)});
 const first=s.setTarget(a),last=s.setTarget(b);resolve(raw);await Promise.all([first,last]);
 assert.equal(s.target.key,b.id);assert.deepEqual(s.data.bindings,[{key:b.id,profileId:'standard'}]);assert.equal(s.data.profiles[0].style.hold.size,9);
 assert.deepEqual(normalizeProfiles(raw).bindings,[]);
 assert.throws(()=>normalizeProfiles({...raw,bindings:[{key:a.id,profileId:'missing'}]}));
 assert.throws(()=>normalizeProfiles({...raw,bindings:[{key:a.id,profileId:'standard'},{key:a.id,profileId:'symbols'}]}));
});
test('the same keyboard over USB and BLE shares one entry by its serial, keeping the definitions it had',async()=>{
 const ble={id:'ble:108c',name:'LisM'},usb={id:'usb-serial:1d50:615e:7FAA7503',name:'LisM'};
 const definitions=parseDisplayYaml('combos: [{p: [0, 1], k: Esc}]').definitions;
 const raw=sample();raw.selected='other';raw.bindings=[{key:ble.id,profileId:'other',definitions},{key:usb.id,profileId:'other'}];
 const f=fixture(raw),s=f.open();await s.ready;
 // USB first: no definitions of its own yet.
 await s.setTarget(usb);assert.equal(s.definitions.combos.length,0);
 await s.identify('7FAA7503');assert.equal(s.target.key,'zmk-serial:7FAA7503');assert.equal(s.definitions.combos.length,0);
 // BLE: the same serial brings its combos into the shared entry.
 await s.setTarget(ble);await s.identify('7FAA7503');
 assert.equal(s.target.key,'zmk-serial:7FAA7503');assert.equal(s.definitions.combos.length,1);
 assert.deepEqual(f.disk.bindings.map(b=>b.key),['zmk-serial:7FAA7503']);assert.deepEqual(f.disk.bindings[0].aliases.sort(),[ble.id,usb.id].sort());
 // Later connections by either key find the shared entry straight away.
 const again=fixture(f.disk).open();await again.ready;await again.setTarget(usb);
 assert.equal(again.target.key,'zmk-serial:7FAA7503');assert.equal(again.definitions.combos.length,1);
 // An invalid serial changes nothing.
 await again.identify('zz');assert.equal(again.target.key,'zmk-serial:7FAA7503');
});
test('reset: one preset returns to its built-in look; resetting all keeps or drops the keyboards\' definitions',async()=>{
 const f=fixture(),store=f.open();await store.ready;
 await store.setTarget(a);store.setDefinitions(parseDisplayYaml('combos: [{p: [0, 1], k: Esc}]').definitions);await store.flush();
 const initial=initialProfiles();
 for(const id of ['standard','symbols','other']){const p=store.data.profiles.find(p=>p.id===id);p.style.radius=31;p.name=p.name+'（変更）';}
 await store.resetProfile('symbols');await store.resetProfile('other');
 const by=id=>f.disk.profiles.find(p=>p.id===id);
 assert.deepEqual(by('symbols'),initial.profiles[1]);
 assert.equal(by('other').name,'Other（変更）');assert.deepEqual(by('other').style,initial.profiles[0].style);
 assert.equal(by('standard').style.radius,31);
 await store.resetAll({keepDefinitions:true});
 assert.deepEqual(f.disk.profiles,initial.profiles);assert.equal(f.disk.selected,'standard');
 assert.equal(f.disk.bindings.length,1);assert.equal(f.disk.bindings[0].profileId,'standard');assert.equal(f.disk.bindings[0].definitions.combos.length,1);
 await store.resetAll({keepDefinitions:false});
 assert.deepEqual(f.disk,normalizeProfiles(initial));
});
