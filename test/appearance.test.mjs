import {test} from 'node:test';import assert from 'node:assert/strict';
import {normalizeStyle,normalizeProfiles,initialProfiles,presentation} from '../apps/viewer/renderer/appearance.mjs';
import {bindingLegend} from '../keebline/packages/zmk/model.mjs';
import {validateSnapshot,demoSnapshot} from '../keebline/packages/api/index.mjs';
test('MT and LT produce firmware-neutral split legends on standard and fast paths',()=>{
 const b={behaviorId:1,param1:0x700e3,param2:0x70009};
 assert.deepEqual(bindingLegend(b,{1:{alias:'mt'}}),{tap:'F',hold:'⌘',shifted:'',kind:'dual',lookupKeys:['zmk:mt:458979:458761'],tapKey:'zmk:kp:458761:0',holdKey:'zmk:kp:458979:0',category:'modifier'});
 assert.deepEqual(bindingLegend(b,{1:{name:'Mod-Tap'}}),{tap:'F',hold:'⌘',shifted:'',kind:'dual',lookupKeys:['zmk:mt:458979:458761'],tapKey:'zmk:kp:458761:0',holdKey:'zmk:kp:458979:0',category:'modifier'});
 assert.equal(bindingLegend({...b,param1:2},{1:{name:'Layer Tap'}}).hold,'L2');
 const s=demoSnapshot();s.layers[0].legends[0].tap='test';assert.equal(validateSnapshot(s).layers[0].legends[0].tap,'test');
 assert.throws(()=>validateSnapshot({...s,layers:[{...s.layers[0],legends:[]}]}));
});
test('profiles round-trip independently and reject invalid selection and duplication',()=>{
 const data=initialProfiles();data.profiles[0].style.hold.size=9;
 const copy=normalizeProfiles(JSON.parse(JSON.stringify(data)));
 assert.equal(copy.profiles[0].style.hold.size,9);assert.equal(copy.profiles[1].style.hold.size,12);
 assert.throws(()=>normalizeProfiles({...data,selected:'missing'}));assert.throws(()=>normalizeProfiles({...data,profiles:[data.profiles[0],data.profiles[0]]}));
 const s=normalizeStyle({tap:{size:Infinity,color:'url(bad)',position:'invalid'},padding:-1,replacements:[{match:'a',tap:'<svg>'}]});
 assert.equal(s.tap.size,24);assert.equal(s.tap.color,'auto');assert.equal(s.tap.position,'center');assert.equal(s.padding,0);assert.equal(s.replacements[0].tap,'<svg>');
});
test('transparent rendering uses an explicit reference, never a guessed lower active layer',()=>{
 const snapshot={layers:[{labels:['⌘ / F'],legends:[{tap:'F',hold:'⌘',shifted:'',kind:'dual',lookupKeys:['zmk:mt:458979:458761'],tapKey:'zmk:kp:458761:0',holdKey:'zmk:kp:458979:0',category:'modifier'}]},{labels:['X']},{labels:['▽']}]};
 let s=normalizeStyle({transparentLabel:'↓'});assert.equal(presentation(snapshot,2,0,s).tap,'↓');
 s=normalizeStyle({transparentMode:'reference',referenceLayer:0});const p=presentation(snapshot,2,0,s);assert.equal(p.tap,'F');assert.equal(p.hold,'⌘');assert.equal(p.inherited,true);assert.match(p.title,/参照レイヤー 0/);
 s.referenceLayer=2;assert.equal(presentation(snapshot,2,0,s).tap,'▽');s.referenceLayer=31;assert.equal(presentation(snapshot,2,0,s).tap,'▽');
 s=normalizeStyle({symbols:true,replacements:[{match:'⌘ / F',tap:'F',hold:'Alt',shifted:'!'}]});const custom=presentation(snapshot,0,0,s);assert.equal(custom.hold,'⌥');assert.equal(custom.shifted,'!');
});

 test('conversion YAML roundtrip preserves aliases, empty labels, unknown canonical entries and deletion',async()=>{
  const {importDrawerConfig,exportRuleYaml,parseRuleYaml}=await import('../keebline/packages/zmk/drawer-config.mjs');
  const rules=importDrawerConfig(`parse_config:
  zmk_keycode_map:
    DOUBLE_QUOTES: {tap: '"', hold: '', shifted: quote}
  raw_binding_map:
    '&mt LGUI F': {tap: F, hold: GUI}
`).rules;
  rules.push({key:'zmk:custom:42:0',input:'zmk:custom:42:0',tap:'Custom'});
  assert.deepEqual(parseRuleYaml(exportRuleYaml(rules)),rules);
  assert.deepEqual(parseRuleYaml(exportRuleYaml([])),[]);
  assert.throws(()=>parseRuleYaml('parse_config: {zmk_keycode_map: {UNKNOWN_CODE: x}}'));
  assert.throws(()=>parseRuleYaml('parse_config: {raw_binding_map: {"&kp A": x, "&kp A": y}}'));
 });
test('turning the rules off keeps them and shows the keys as if there were none',()=>{
 const snapshot={layers:[{id:0,labels:['Shift+1'],legends:[{tap:'Shift+1',hold:'',shifted:'',kind:'normal',tapKey:'zmk:kp:34013214:0',lookupKeys:['zmk:kp:34013214:0']}]}]};
 const rules=[{key:'zmk:kp:34013214:0',input:'EXCL',tap:'!'}],layout={supported:true,characters:{'zmk:kp:34013214:0':'!'}};
 assert.equal(normalizeStyle({}).rulesEnabled,true);
 assert.equal(presentation(snapshot,0,0,normalizeStyle({rules})).tap,'!');
 const off=normalizeStyle({rules,rulesEnabled:false});assert.equal(off.rules.length,1);
 assert.equal(presentation(snapshot,0,0,off).tap,'Shift+1');
 // With the rules off, the OS layout is no longer held back by them.
 assert.equal(presentation(snapshot,0,0,normalizeStyle({rules,rulesEnabled:false,useSystemLayout:true}),null,layout).tap,'!');
 assert.equal(presentation(snapshot,0,0,normalizeStyle({rules,rulesEnabled:false,symbols:true})).tap,'⇧+1');
});
