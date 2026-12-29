import {test} from 'node:test';import assert from 'node:assert/strict';
import {normalizeStyle,presentation,normalizeProfiles,initialProfiles} from '../apps/viewer/renderer/appearance.mjs';
import {bindingLegend,bindingLabel} from '../keebline/packages/zmk/model.mjs';
import * as i18n from '../apps/viewer/renderer/i18n-runtime.mjs';
const behaviors={1:{alias:'kp'},2:{alias:'mt'}};
const binding={behaviorId:1,param1:34013236,param2:0};
const snapshot=b=>({layers:[{id:0,labels:[bindingLabel(b,behaviors)],legends:[bindingLegend(b,behaviors)]}]});
const layout={supported:true,name:'Test',characters:{'zmk:kp:34013236:0':'"','zmk:kp:458756:0':'Q'}};
test('OS layout is optional, explicit rules win and unsupported characters retain their source label',()=>{
 assert.equal(presentation(snapshot(binding),0,0,normalizeStyle(),null,layout).tap,"Shift+'");
 const style=normalizeStyle({useSystemLayout:true});assert.equal(presentation(snapshot(binding),0,0,style,null,layout).tap,'"');
 assert.equal(presentation(snapshot(binding),0,0,style,null,{supported:false}).tap,"Shift+'");
 assert.equal(presentation(snapshot(binding),0,0,style,null,{supported:true,characters:{}}).tap,"Shift+'");
 const explicit=normalizeStyle({...style,rules:[{input:'DOUBLE_QUOTES',key:'zmk:kp:34013236:0',tap:'quote'}]});assert.equal(presentation(snapshot(binding),0,0,explicit,null,layout).tap,'quote');
 explicit.replacements=[{match:"Shift+'",tap:'Custom'}];assert.equal(presentation(snapshot(binding),0,0,explicit,null,layout).tap,'Custom');
 const mt={behaviorId:2,param1:0x700e3,param2:0x70004};assert.equal(presentation(snapshot(mt),0,0,style,null,layout).tap,'Q');assert.equal(presentation(snapshot(mt),0,0,style,null,layout).hold,'⌘');
 const data=initialProfiles();data.profiles[0].style.useSystemLayout=true;assert.equal(normalizeProfiles(JSON.parse(JSON.stringify(data))).profiles[0].style.useSystemLayout,true);
});

test('input-source notifications replace the cached table and a late initial read cannot undo them',async()=>{
 const fs=await import('node:fs'),vm=await import('node:vm');let signal,finish;
 const initial=new Promise(resolve=>finish=resolve);
 const code=fs.readFileSync(new URL('../apps/viewer/renderer/keyboard-layout.mjs',import.meta.url),'utf8').replace(/^import .*;\n/gm,'').replace(/export /g,'');
 const runtime=vm.runInNewContext(`(async()=>{${code};return{currentLayout,onLayoutChange};})()`,{...i18n,window:{__TAURI_INTERNALS__:{}},invoke:()=>initial,listen:async(_name,fn)=>{signal=fn;},console});
 await new Promise(resolve=>setImmediate(resolve));signal({payload:{supported:true,name:'German',characters:{'zmk:kp:458803:0':'Ö'}}});finish({supported:true,name:'ABC',characters:{}});
 const api=await runtime;assert.equal(api.currentLayout().name,'German');const seen=[];api.onLayoutChange(v=>seen.push(v.name));signal({payload:{supported:true,name:'ABC',characters:{}}});assert.deepEqual(seen,['German','ABC']);
 signal({payload:{supported:false,name:'',characters:{},reason:'WaylandではYAMLを利用'}});assert.equal(api.currentLayout().supported,false);assert.equal(api.currentLayout().reason,'WaylandではYAMLを利用');assert.equal(presentation(snapshot(binding),0,0,normalizeStyle({useSystemLayout:true}),null,api.currentLayout()).tap,"Shift+'");
});

test('the resident main view follows preset changes, serializes activation and does not keep polling after OFF',async()=>{
 const fs=await import('node:fs'),vm=await import('node:vm');const {createProfileStore}=await import('../apps/viewer/renderer/profile-store.mjs');
 const code=fs.readFileSync(new URL('../apps/viewer/renderer/keyboard-layout.mjs',import.meta.url),'utf8').replace(/^import .*;\n/gm,'').replace(/export /g,'');
 const calls=[];let finishStart;
 const api=await vm.runInNewContext(`(async()=>{${code};return{watchLayoutPreference,setLayoutEnabled};})()`,{
  ...i18n,window:{__TAURI_INTERNALS__:{}},listen:async()=>{},console,
  invoke:async(command,args)=>{
   if(command==='keyboard_layout_read')return{supported:true,name:'',characters:{},platform:'windows'};
   assert.equal(command,'keyboard_layout_set_enabled');calls.push(args.enabled);
   if(args.enabled)await new Promise(resolve=>finishStart=resolve);
  }
 });
 const raw=initialProfiles();raw.profiles[0].style.useSystemLayout=false;raw.profiles[1].style.useSystemLayout=true;
 const store=createProfileStore({read:async()=>raw,write:async()=>{},delay:60_000});
 const stop=api.watchLayoutPreference(store);await store.ready;await new Promise(resolve=>setImmediate(resolve));assert.deepEqual(calls,[false]);
 store.choose('symbols');await new Promise(resolve=>setImmediate(resolve));assert.deepEqual(calls,[false,true]);
 store.choose('standard');store.save();await new Promise(resolve=>setImmediate(resolve));assert.deepEqual(calls,[false,true]);
 finishStart();await new Promise(resolve=>setImmediate(resolve));assert.deepEqual(calls,[false,true,false]);
 store.choose('symbols');await new Promise(resolve=>setImmediate(resolve));assert.deepEqual(calls,[false,true,false,true]);finishStart();
 await new Promise(resolve=>setImmediate(resolve));stop();await store.flush();
});
