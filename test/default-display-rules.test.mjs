import {test} from 'node:test';
import assert from 'node:assert/strict';
import {commonDisplayRules,usDisplayRules} from '../keebline/packages/render/default-display-rules.mjs';
import {initialProfiles,normalizeProfiles,normalizeStyle,presentation} from '../apps/viewer/renderer/appearance.mjs';
import {compileBinding,exportRuleYaml,parseRuleYaml} from '../keebline/packages/zmk/drawer-config.mjs';
import {bindingLegend,bindingLabel} from '../keebline/packages/zmk/model.mjs';
import {glyphPath} from '../keebline/packages/render/glyphs.mjs';

test('initial rules are explicit, editable, valid and exclude personal shortcuts',()=>{
 for(const rules of [commonDisplayRules(),usDisplayRules()]){
  assert.equal(new Set(rules.map(r=>r.key)).size,rules.length);
  for(const rule of rules){
   assert.equal(compileBinding(rule.input.startsWith('&')?rule.input:`&kp ${rule.input}`),rule.key);
   for(const role of ['tap','hold','shifted'])if(rule[role]?.startsWith('$$'))assert.ok(glyphPath(rule[role]),rule[role]);
  }
  const sorted=value=>[...value].sort((a,b)=>a.key.localeCompare(b.key));
  assert.deepEqual(sorted(parseRuleYaml(exportRuleYaml(rules))),sorted(rules));
  for(const binding of ['&bkspc_del','&kp RG(LEFT)','&kp LG(UP)','&kp LS(LC(LALT))'])assert.equal(rules.some(r=>r.key===compileBinding(binding)),false);
 }
 const common=commonDisplayRules();
 assert.equal(common.find(r=>r.input==='LEFT_GUI').tap,'LGUI');
 assert.equal(common.find(r=>r.input==='RIGHT_ALT').tap,'RAlt');
 assert.equal(common.some(r=>r.input==='DOUBLE_QUOTES'),false);
 assert.equal(usDisplayRules().find(r=>r.input==='DOUBLE_QUOTES').tap,'"');
});

test('standard preserves layout-dependent Shift labels while US uses only its configured symbols',()=>{
 const profiles=initialProfiles();assert.equal(profiles.selected,'standard');
 assert.equal(profiles.profiles[1].name,'記号表示（US）');
 assert.equal(normalizeStyle().backgroundOpacity,1);
 const binding={behaviorId:1,param1:34013236,param2:0},behaviors={1:{alias:'kp'}},snapshot={layers:[{labels:[bindingLabel(binding,behaviors)],legends:[bindingLegend(binding,behaviors)]}]};
 assert.equal(presentation(snapshot,0,0,profiles.profiles[0].style).tap,"Shift+'");
 assert.equal(presentation(snapshot,0,0,profiles.profiles[1].style).tap,'"');
 const old=initialProfiles();old.profiles[0].style.rules=[];old.profiles[0].style.backgroundOpacity=.92;
 const restored=normalizeProfiles(JSON.parse(JSON.stringify(old)));
 assert.equal(restored.profiles[0].style.backgroundOpacity,.92);assert.deepEqual(restored.profiles[0].style.rules,[]);
 const another=initialProfiles();profiles.profiles[0].style.rules[0].tap='edited';assert.notEqual(another.profiles[0].style.rules[0].tap,'edited');
});
