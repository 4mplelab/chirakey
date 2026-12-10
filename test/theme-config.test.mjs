import {test} from 'node:test';import assert from 'node:assert/strict';
import {normalizeStyle,normalizeProfiles,initialProfiles,presentation} from '../apps/viewer/renderer/appearance.mjs';
import {resolvedTheme,resolveStyle,chromeColors,setPaletteMode} from '../apps/viewer/renderer/theme.mjs';
import {bindingLabel,bindingLegend} from '../keebline/packages/zmk/model.mjs';
import {importDrawerConfig,compileBinding} from '../keebline/packages/zmk/drawer-config.mjs';
import {fitLabel} from '../keebline/packages/render/key-svg.mjs';
import {glyphPath} from '../keebline/packages/render/glyphs.mjs';
function display(binding,behaviors,style=normalizeStyle()){
 const label=bindingLabel(binding,behaviors),legend=bindingLegend(binding,behaviors);
 return presentation({layers:[{labels:[label],legends:[legend]}]},0,0,style);
}
test('symbols are substituted only by configured rules, not by the underlying Shift code',()=>{
 const b={behaviorId:1,param1:34013236,param2:0},behaviors={1:{alias:'kp',name:'Key Press'}};
 assert.equal(display(b,behaviors).tap,"Shift+'");
 const imported=importDrawerConfig('parse_config:\n  zmk_keycode_map:\n    DOUBLE_QUOTES: \'"\'\n');
 assert.equal(compileBinding('&kp DOUBLE_QUOTES'),compileBinding('&kp LS(SINGLE_QUOTE)'));
 const style=normalizeStyle({rules:imported.rules});assert.equal(display(b,behaviors,style).tap,'"');assert.equal(style.rules[0].input,'DOUBLE_QUOTES');
 assert.equal(display({...b,param1:0x02070026},behaviors,style).tap,'Shift+9');
 assert.equal(display({...b,param1:0x02070026},behaviors).tap,'Shift+9');
});
test('mouse button flags are not keyboard A/M/E; configured directional rules match FW scroll magnitudes',()=>{
 const behaviors={1:{alias:'mkp',name:'Mouse Key Press'},2:{alias:'msc',name:'Mouse Scroll'}};
 for(const [bits,key]of [[4,'MB3'],[8,'MB4'],[16,'MB5']])assert.equal(display({behaviorId:1,param1:bits,param2:0},behaviors).tap,`&mkp ${key}`);
 const config=importDrawerConfig('parse_config:\n  raw_binding_map:\n    "&mkp MB3": "$$mdi:mouse-scroll-wheel$$"\n    "&msc SCRL_UP": "$$mdi:pan-up$$"\n    "&msc SCRL_LEFT": "$$mdi:pan-left$$"\n');
 const style=normalizeStyle({rules:config.rules});
 assert.equal(display({behaviorId:1,param1:4,param2:0},behaviors,style).tap,'$$mdi:mouse-scroll-wheel$$');
 assert.equal(display({behaviorId:2,param1:200,param2:0},behaviors,style).tap,'$$mdi:pan-up$$');
 assert.equal(display({behaviorId:2,param1:4281860096,param2:0},behaviors,style).tap,'$$mdi:pan-left$$');
 assert.ok(glyphPath('$$mdi:pan-left$$'));
});
test('YAML maps support aliases, nested modifiers, last duplicate wins and MT sub-label mapping',()=>{
 const imported=importDrawerConfig('parse_config:\n  zmk_keycode_map:\n    LGUI: "Cmd"\n    LGUI: "$$mdi:apple-keyboard-command$$"\n  raw_binding_map:\n    "&kp RS(RC(TAB))": "Previous"\n    "&bad EVAL(1)": "Invalid"\n');
 assert.equal(imported.warnings.length,1);assert.equal(imported.rules.length,2);
 const p=display({behaviorId:1,param1:0x700e3,param2:0x70009},{1:{alias:'mt'}},normalizeStyle({rules:imported.rules}));
 assert.equal(p.tap,'F');assert.equal(p.hold,'$$mdi:apple-keyboard-command$$');
 assert.throws(()=>importDrawerConfig('parse_config: [broken'));assert.throws(()=>compileBinding('&kp process.exit(1)'));
});
test('theme palettes and chrome follow the surface; preset selection and custom colors remain independent',()=>{
 assert.equal(resolvedTheme('system',true),'dark');assert.equal(resolvedTheme('light',true),'light');
 const data=initialProfiles(),selected=data.selected,light=resolveStyle(data.profiles[0].style,'light'),dark=resolveStyle(data.profiles[0].style,'dark');
 assert.equal(data.selected,selected);assert.notEqual(light.background,dark.background);assert.equal(chromeColors(light.background).text,'#202124');assert.equal(chromeColors(dark.background).text,'#ffffff');
 const custom=resolveStyle(normalizeStyle({keyFill:'#123456',tap:{color:'#fedcba'}}),'light');assert.equal(custom.keyFill,'#123456');assert.equal(custom.tap.color,'#fedcba');
 assert.equal(chromeColors('#ffffff').button,'#fffffff0');assert.equal(chromeColors('#202124').button,'#292b30ec');
});
test('legacy palette presets migrate to automatic colors without dropping bindings or custom layout',()=>{
 const old={version:1,selected:'light',bindings:[{key:'ble:pro',profileId:'light'}],profiles:[{id:'light',name:'ライト',style:{background:'#f5f5f2',keyFill:'#ffffff',tap:{color:'#202124',position:'left'},hold:{size:9,color:'#123456'}}}]};
 const migrated=normalizeProfiles(old);assert.equal(migrated.version,3);assert.equal(migrated.selected,'light');assert.deepEqual(migrated.bindings,old.bindings);assert.equal(migrated.profiles[0].style.background,'auto');assert.equal(migrated.profiles[0].style.tap.position,'left');assert.equal(migrated.profiles[0].style.hold.color,'#123456');assert.equal(migrated.profiles[0].style.hold.size,9);
 assert.ok(!initialProfiles().profiles.some(p=>['ライト','ダーク'].includes(p.name)));
});
test('first custom palette captures the currently visible theme, all colors freeze and edited colors survive theme mode and restart',()=>{
 for(const theme of ['light','dark']){
  const original=normalizeStyle({hold:{position:'right',opacity:.35},combo:{width:60}}),visible=resolveStyle(original,theme);
  let custom=setPaletteMode(original,'custom',theme);
  assert.deepEqual(resolveStyle(custom,theme==='light'?'dark':'light'),{...visible,paletteMode:'custom',customInitialized:true});
  custom.keyFill='#123456';custom.combo.fill='#abcdef';custom.categoryColors.mouse='#654321';custom.customEdited=true;
  const standard=setPaletteMode(custom,'theme',theme);assert.equal(resolveStyle(standard,theme).keyFill,visible.keyFill);
  const restored=setPaletteMode(normalizeStyle(JSON.parse(JSON.stringify(standard))),'custom',theme==='light'?'dark':'light');
  assert.equal(restored.keyFill,'#123456');assert.equal(restored.combo.fill,'#abcdef');assert.equal(restored.categoryColors.mouse,'#654321');
  assert.equal(restored.hold.position,'right');assert.equal(restored.hold.opacity,.35);assert.equal(restored.combo.width,60);
 }
});
test('opening custom without editing does not keep an obsolete theme palette on the next entry',()=>{
 const opened=setPaletteMode(normalizeStyle(),'custom','light');assert.equal(opened.customEdited,false);
 const again=setPaletteMode(setPaletteMode(opened,'theme','dark'),'custom','dark');
 assert.equal(again.background,resolveStyle(normalizeStyle(),'dark').background);
 assert.equal(again.customEdited,false);
});
test('legacy custom colors are preserved and remaining automatic colors are captured on migration',()=>{
 const legacy=normalizeStyle({background:'#010203',hold:{color:'#112233'}});
 assert.equal(legacy.paletteMode,'custom');
 const migrated=setPaletteMode(legacy,'custom','dark');assert.equal(migrated.background,'#010203');assert.equal(migrated.hold.color,'#112233');
 assert.deepEqual(resolveStyle(migrated,'light'),resolveStyle(migrated,'dark'));
});
test('long labels fit small keys instead of overflowing adjacent scroll controls',()=>{
 const fitted=fitLabel('msc 4281860096',24,60,20);assert.ok(fitted.size<24);assert.ok(fitted.size>=6);
 const tiny=fitLabel('Long custom operation name repeated',24,20,10);assert.ok(tiny.text.endsWith('…'));assert.equal(fitLabel('F',24,80,60).size,24);
});

test('explicit transparent rules apply in symbol mode and do not invent a base-layer destination',()=>{
 const b={behaviorId:1,param1:0,param2:0},behaviors={1:{alias:'trans'}};
 assert.equal(display(b,behaviors).tap,'▽');
 const imported=importDrawerConfig('parse_config:\n  raw_binding_map:\n    "&trans": "↓"\n');
 assert.equal(display(b,behaviors,normalizeStyle({rules:imported.rules})).tap,'↓');
});
