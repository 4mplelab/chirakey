import {test} from 'node:test';import assert from 'node:assert/strict';
import {parseDisplayYaml,exportDisplayYaml} from '../keebline/packages/zmk/display-config.mjs';
import {displayDefinitions,definitionIssues} from '../keebline/packages/api/display.mjs';
import {demoSnapshot,validateSnapshot} from '../keebline/packages/api/index.mjs';
import {normalizeStyle,normalizeProfiles,initialProfiles,presentation} from '../apps/viewer/renderer/appearance.mjs';
import {resolveStyle} from '../apps/viewer/renderer/theme.mjs';
import {visibleCombos,comboGeometry,categoryFor,snapshotComboLayouts} from '../keebline/packages/render/display-model.mjs';
import {viewportBox,zoomAt,panBy} from '../apps/viewer/renderer/viewport.mjs';
import {bindingLegend} from '../keebline/packages/zmk/model.mjs';
import {createProfileStore} from '../apps/viewer/renderer/profile-store.mjs';
test('combo layout reuse preserves layer-specific visibility and recalculates after changing geometry',()=>{
 const snapshot=demoSnapshot();snapshot.layers.push({...snapshot.layers[0],id:30,name:'Third'});
 snapshot.combos=[];
 const style=normalizeStyle({definitions:{combos:[{positions:[0,1],key:'All'},{positions:[2,3],key:'Base only',layers:[10]}]}});
 const layouts=snapshotComboLayouts(snapshot,style);
 assert.deepEqual(layouts.map(items=>items.map(g=>g.combo.key.tap)),[['All','Base only'],['All'],['All']]);
 assert.deepEqual(layouts[1].map(g=>[g.x,g.y]),layouts[2].map(g=>[g.x,g.y]));
 style.combo.width=80;const changed=snapshotComboLayouts(snapshot,style);assert.equal(changed[1][0].width,80);assert.equal(layouts[1][0].width,44);
});

test('drawer position-based combos round-trip names/IDs, geometry, secondary labels and explicit hidden',()=>{
 const {definitions,warnings}=parseDisplayYaml(`layout: {zmk_keyboard: any}
combos:
  - {p: [0, 1], k: {t: Esc, h: hold, s: top}, l: [Base, 20], a: top, o: 0.4, s: -0.5, d: true, w: 50, h: 35, r: 15}
  - {p: [2, 3], k: '[', hidden: true}
`);
 assert.equal(warnings.length,1);assert.equal(definitions.combos[0].key.shifted,'top');assert.equal(definitions.combos[0].slide,-.5);
 assert.deepEqual(parseDisplayYaml(exportDisplayYaml(definitions)).definitions,definitions);
 const snapshot=demoSnapshot(),style=normalizeStyle({definitions});
 // The demo's own [0,1] combo is replaced by the definition for the same keys.
 assert.equal(visibleCombos(snapshot,0,style).length,3);assert.equal(visibleCombos(snapshot,1,style).length,1);
 style.combo.enabled=false;assert.deepEqual(visibleCombos(snapshot,0,style),[]);
});
test('bad definitions and unsupported drawer features cannot silently save partial data',()=>{
 for(const source of ['combos: [{p: [0, 0], k: a}]','combos: [{p: [0, 512], k: a}]','combos: [{tk: [A, B], k: a}]','combos: [{p: [0, 1], k: a, a: nope}]','combos: [{p: [0, 1], k: a, o: .inf}]','combos: []\ncombos: []','behaviors: {"&td": {kind: tap-dance, actions: []}}'])assert.throws(()=>parseDisplayYaml(source));
 const d=displayDefinitions({combos:[{positions:[0,100],key:'Esc',layers:['Missing']}]});
 assert.equal(definitionIssues(d,demoSnapshot()).length,2);
 assert.throws(()=>validateSnapshot({...demoSnapshot(),combos:d.combos}));
 assert.throws(()=>parseDisplayYaml('combos:\n'+('x'.repeat(1_000_001))));
});
test('combo geometry rotates trigger coordinates and keeps explicit placement separate from live press state',()=>{
 const keys=[{x:0,y:0,width:100,height:100,r:9000,rx:0,ry:0},{x:100,y:0,width:100,height:100,r:0,rx:0,ry:0}];
 const c=displayDefinitions({combos:[{positions:[0,1],key:'Esc',align:'top',offset:.3}]}).combos[0],s=normalizeStyle().combo;
 const g=comboGeometry(c,keys,s);assert.ok(Math.abs(g.points[0].x+50)<1e-8);assert.equal(g.x,50);assert.equal(g.y,-46);assert.equal(g.lines,true);
 assert.equal(comboGeometry(c,keys,{...s,lines:'never'}).lines,false);
});
test('composite definitions match opaque source behavior or explicit position/layer; transparency resolves before matching',()=>{
 const sample=demoSnapshot(),style=normalizeStyle({definitions:{behaviors:{'&td0':{kind:'tap-dance',name:'Dance',actions:[{tap:'Tab'},{tap:'Esc'}]}},keys:[{position:0,layers:[20],kind:'mod-morph',name:'Morph',actions:[{tap:'Esc'},{label:'Shift',tap:'Grave'}]}]}});
 sample.layers[0].legends[0]={tap:'td0',hold:'',shifted:'',kind:'custom',behavior:'&td0',category:'normal'};
 let p=presentation(sample,0,0,style);assert.equal(p.composite.actions[1].label,'2回');assert.equal(p.category,'composite');assert.match(p.title,/2回：Esc/);
 p=presentation(sample,1,0,style);assert.equal(p.composite.name,'Morph');assert.equal(p.composite.actions[0].label,'通常');
 style.compositeMode='off';assert.equal(presentation(sample,0,0,style).composite,undefined);style.compositeMode='actions';
 sample.layers[1].legends=sample.layers[0].legends.map(l=>({...l}));sample.layers[1].legends[1]={tap:'▽',hold:'',shifted:'',kind:'transparent'};
 sample.layers[0].legends[1]=sample.layers[0].legends[0];style.transparentMode='reference';
 p=presentation(sample,1,1,style,{activeLayerIds:[10,20],defaultLayerId:10,layerOrder:[10,20]});assert.equal(p.inherited,true);assert.equal(p.composite.name,'Dance');
 sample.layers[0].legends[0].behavior='constructor';assert.equal(presentation(sample,0,0,style).composite,undefined);
 const custom=bindingLegend({behaviorId:77,param1:0,param2:0},{77:{alias:'td0'}});assert.equal(custom.behavior,'&td0');assert.ok(custom.lookupKeys.includes('zmk:behavior:77'));
});
test('category colors are optional, theme-aware and do not modify labels or transparent text opacity',()=>{
 for(const [alias,param1,expected]of [['kp',0x700e1,'modifier'],['kp',0xc00e9,'media'],['kp',0x70004,'normal'],['msc',200,'mouse'],['mo',2,'layer'],['bt',1,'system']])assert.equal(categoryFor(bindingLegend({behaviorId:1,param1,param2:0},{1:{alias}})),expected);
 const raw=normalizeStyle({colorByFunction:true,categoryColors:{mouse:'#123456'}}),light=resolveStyle(raw,'light'),dark=resolveStyle(raw,'dark');assert.equal(light.categoryColors.mouse,'#123456');assert.notEqual(light.categoryColors.layer,dark.categoryColors.layer);
 assert.equal(normalizeStyle().colorByFunction,false);assert.equal(normalizeStyle({categoryColors:{mouse:'url(foo)'}}).categoryColors.mouse,'auto');
});
test('zoom anchors to the cursor, clamps edges, fits whole map and preserves range across preset save',async()=>{
 const box={x:-100,y:40,width:1000,height:400},view={zoom:1,x:.5,y:.5},next=zoomAt(box,view,2,.25,.75),shown=viewportBox(box,next);
 assert.equal(shown.x+shown.width*.25,box.x+box.width*.25);assert.equal(shown.y+shown.height*.75,box.y+box.height*.75);
 assert.equal(panBy(box,next,10000,-10000).x,0);assert.equal(panBy(box,next,10000,-10000).y,1);assert.equal(zoomAt(box,next,100).zoom,5);assert.deepEqual(viewportBox(box,{zoom:1,x:0,y:1}),box);
 let stored;const store=createProfileStore({read:async()=>initialProfiles(),write:async v=>stored=v,delay:10000});await store.ready;store.setViewport(next);await store.flush();assert.deepEqual(normalizeProfiles(stored).profiles[0].style.viewport,next);
});

test('overlapping outer combo spans get distinct lanes and badge collisions are separated',async()=>{
 const {layoutCombos,comboShape,comboLine}=await import('../keebline/packages/render/display-model.mjs');
 const keys=Array.from({length:10},(_,position)=>({position,x:position*100,y:0,width:100,height:100,r:0,rx:0,ry:0}));
 const combos=displayDefinitions({combos:[{positions:[3,6],key:'-',align:'top',slide:-.35},{positions:[2,7],key:'+',align:'top'},{positions:[1,8],key:'=',align:'top',slide:.25}]}).combos;
 const layout=layoutCombos(combos,keys,normalizeStyle().combo);
 assert.equal(new Set(layout.map(g=>g.y)).size,3);assert.ok(layout[0].y>layout[1].y&&layout[1].y>layout[2].y);
 assert.equal(layout[0].points[0].y,50);assert.match(comboLine(layout[0],0,keys),/^M 350 0 L/); // Starts at the key's edge, not its legend.
 assert.ok(!comboLine(layout[0],0,keys).includes('Q '));
 assert.ok(comboShape(layout[2]).y<comboShape(layout[0]).y);
 const same=displayDefinitions({combos:Array.from({length:6},()=>({positions:[3,4],key:'X'}))}).combos;
 const badges=layoutCombos(same,keys,normalizeStyle().combo);assert.equal(new Set(badges.map(g=>g.y)).size,6);
 for(let i=0;i<badges.length;i++)for(let j=0;j<i;j++)assert.ok(Math.abs(badges[i].y-badges[j].y)>=badges[i].height+8);
 assert.deepEqual(layoutCombos(combos,keys,normalizeStyle().combo),layout); // Stable across renders.
});
