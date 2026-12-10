import {test} from 'node:test';import assert from 'node:assert/strict';
import {chromeColors} from '../apps/viewer/renderer/theme.mjs';
import {demoSnapshot} from '../keebline/packages/api/index.mjs';
test('press/release changes only the existing key; geometry survives key and layer events',async()=>{
 let created=0,replacements=0,styleWrites=0,receive;const elements=new Map();
 class Node{constructor(){created++;this.dataset={};this.style={setProperty(key,value){styleWrites++;this[key]=value;}};this.children=[];this.attributes={};this.classes=new Set();this.classList={add:name=>this.classes.add(name),toggle:(name,value)=>value?this.classes.add(name):this.classes.delete(name),remove:name=>this.classes.delete(name)};}setAttribute(k,v){this.attributes[k]=v;}append(...nodes){this.children.push(...nodes);}replaceChildren(...nodes){replacements++;this.children=nodes;}addEventListener(){} remove(){for(const n of elements.values())n.children=n.children.filter(c=>c!==this);} }
 const get=id=>{if(!elements.has(id))elements.set(id,new Node());return elements.get(id);};
 globalThis.document={body:new Node(),documentElement:new Node(),querySelector:get,createElement:()=>new Node(),createElementNS:()=>new Node()};
 globalThis.window={keymapView:{onData:fn=>receive=fn,adjust:()=>{}}};
 try{
 await import('../apps/viewer/renderer/overlay.mjs');receive({snapshot:demoSnapshot(),status:'ready',live:true,options:{follow:true,layer:0}});
 const tree=get('#keys'),key=tree.children[3],baseline=created,fullRedraws=replacements;
 assert.equal(tree.children[5].children[1].textContent,'F');assert.equal(tree.children[5].children[2].textContent,'⌘');
 receive({appearance:{hold:{position:'top',size:10,color:'#123456',opacity:0.4}}});
 assert.equal(tree.children[5].children[2].attributes.fill,'#123456');assert.equal(tree.children[5].children[2].attributes.opacity,'0.4');assert.equal(tree.children[5].children[2].attributes.y,'13.5');
 const beforeKey=created,beforeLayout=replacements,beforeStyle=styleWrites;
 receive({event:{kind:'key',position:3,pressed:true}});assert.equal(key.classes.has('pressed'),true);assert.equal(created,beforeKey);assert.equal(replacements,beforeLayout);
 receive({event:{kind:'key',position:3,pressed:false}});assert.equal(key.classes.has('pressed'),false);
 assert.equal(styleWrites,beforeStyle); // No repeated palette/header updates per key.
 for(let i=0;i<2000;i++)receive({event:{kind:'key',position:3,pressed:i%2===0}});
 assert.equal(created,beforeKey);assert.equal(replacements,beforeLayout);assert.equal(styleWrites,beforeStyle);
 receive({event:{kind:'layer',index:1}});assert.equal(tree.children[3],key);assert.equal(key.children[1].textContent,'→');
 assert.equal(tree.children[3],key);
 receive({event:{kind:'key',position:3,pressed:true}});receive({status:'locked',live:true});
 assert.equal(key.classes.has('pressed'),true);assert.equal(key.children[1].textContent,'→');
 receive({event:{kind:'key',position:3,pressed:false}});assert.equal(key.classes.has('pressed'),false);
 receive({event:{kind:'key',position:3,pressed:true}});receive({event:{kind:'layer',index:0}});
 assert.equal(key.classes.has('pressed'),true);assert.equal(key.children[1].textContent,'D');
 assert.equal(get('#status-indicator').hidden,true);assert.equal(get('#hint').hidden,true);assert.equal(tree.children[3],key);
 receive({status:'locked',live:false});assert.equal(key.classes.has('pressed'),false);assert.equal(get('#status-indicator').hidden,true); // demo snapshot never produces an error indicator
 receive({event:{kind:'key',position:3,pressed:true}});receive({event:{kind:'layer',index:1}});
 assert.equal(key.classes.has('pressed'),false);assert.equal(key.children[1].textContent,'D');
 receive({event:{kind:'key',position:3,pressed:true}});receive({status:'disconnected'});assert.equal(key.classes.has('pressed'),false);
 receive({status:'ready',live:true,options:{highlight:true,follow:true,layer:0}});
 receive({event:{kind:'key',position:3,pressed:true}});assert.equal(key.classes.has('pressed'),true);
 receive({options:{highlight:false,follow:true,layer:0}});assert.equal(key.classes.has('pressed'),false);
 receive({event:{kind:'key',position:3,pressed:true}});assert.equal(key.classes.has('pressed'),false);
 receive({event:{kind:'layer',index:1}});assert.equal(key.children[1].textContent,'→');
 assert.equal(tree.children[3],key);
 receive({appearance:{background:'#112233',backgroundOpacity:0},options:{opacity:1}});assert.equal(get('.panel').style.background,'rgba(17,34,51,1)');assert.equal(document.body.style.background,'#112233');assert.equal(get('.panel').style.opacity,'1');
 receive({options:{opacity:0.99}});assert.equal(document.body.style.background,'transparent');assert.equal(get('.panel').style.background,'rgba(17,34,51,0)');
 receive({appearance:{background:'#f5f5f5'},options:{opacity:1}});assert.equal(document.documentElement.style['--chrome-text'],chromeColors('#f5f5f5').text);assert.equal(get('#window-controls').hidden,false);
 receive({options:{window_mode:'overlay',opacity:1}});assert.equal(get('#window-controls').hidden,true);assert.equal(document.body.style.background,'transparent');assert.equal(get('.panel').style.background,'rgba(245,245,245,1)');
 receive({options:{window_mode:'normal',opacity:1}});assert.equal(document.body.style.background,'#f5f5f5');
 receive({options:{window_mode:'overlay',opacity:0,keymap_opacity:1}});
 assert.equal(get('.panel').style.opacity,'1');assert.equal(get('.panel').style.background,'rgba(245,245,245,0)');assert.equal(get('.panel').style.borderColor,'#20212400');
 for(const selector of ['#keys','header','.overlay-footer','#window-controls','#resize-handle'])assert.equal(get(selector).style.opacity,'1');
 receive({options:{window_mode:'overlay',opacity:.2,keymap_opacity:.9}});
 assert.equal(get('#keys').style.opacity,'0.9');assert.equal(get('header').style.opacity,'0.9');assert.equal(get('.overlay-footer').style.opacity,'0.9');
 receive({options:{window_mode:'overlay',opacity:.2,keymap_opacity:null}});
 assert.equal(get('#keys').style.opacity,'0.2');assert.equal(get('#window-controls').style.opacity,'0.2');
 receive({batteries:[{id:'c',name:'Central',level:64},{id:'p0',name:'Peripheral 0',level:92},{id:'p1',name:'Peripheral 1',level:null}]});
 assert.equal(get('#battery-levels').hidden,false);assert.equal(get('#battery-levels').attributes['aria-label'],'バッテリー残量 Central 64% ／ Peripheral 0 92% ／ Peripheral 1 —');
 receive({batteries:[{id:'c',name:'Central',level:63}]});assert.equal(get('#battery-levels').attributes['aria-label'],'バッテリー残量 Central 63%');
 receive({appearance:{compositeMode:'actions'},options:{follow:false,layer:0,highlight:true}});
 assert.equal(tree.children[20].children[7].children[0].textContent,'1回：Tab');assert.equal(tree.children[20].children[7].children[1].textContent,'2回：Esc');
 assert.equal(tree.children.length,25);const beforeComboPress=created,beforeComboLayout=replacements;
 receive({event:{kind:'key',position:0,pressed:true}});receive({event:{kind:'key',position:1,pressed:true}});
 assert.equal(created,beforeComboPress);assert.equal(replacements,beforeComboLayout); // Never infer a fired combo from component presses.
 receive({appearance:{definitions:{combos:[{positions:[0,5],key:'wide',layers:[10],align:'top',offset:3}]}}});
 const stableBox=tree.attributes.viewBox;
 const combo=tree.children.at(-1);let badgeSeen=false;for(const child of combo.children){if(child.children.length)badgeSeen=true;else assert.equal(badgeSeen,false);} // All paths precede all badges.
 receive({options:{follow:false,layer:1}});assert.equal(tree.attributes.viewBox,stableBox);assert.equal(tree.children.length,24);
 receive({options:{follow:false,layer:0}});assert.equal(tree.attributes.viewBox,stableBox);assert.equal(tree.children[3],key);
 receive({appearance:{viewport:{zoom:2,x:.25,y:.75}}});const zoomBox=tree.attributes.viewBox;
 receive({options:{follow:false,layer:1}});assert.equal(tree.attributes.viewBox,zoomBox);
 receive({options:{follow:false,layer:0}});assert.equal(tree.attributes.viewBox,zoomBox);
 receive({appearance:{combo:{enabled:false},compositeMode:'name'}});assert.equal(tree.children.length,24);assert.equal(tree.children[20].children[1].textContent,'Tab / Esc');
 receive({snapshot:{...demoSnapshot(),demo:false},status:'locked',live:false,input:{state:'needs_unlock'}});
 assert.equal(get('#status-indicator').hidden,false);assert.equal(get('#status-text').textContent,'Studio解除待ち');assert.equal(get('#status-indicator').dataset.kind,'warning');
 receive({status:'ready',live:false,input:{state:'error',message:'受信できません'}});
 assert.equal(get('#status-text').textContent,'操作情報の受信失敗');assert.equal(get('#status-indicator').dataset.kind,'error');
 receive({status:'locked',live:true});assert.equal(get('#status-indicator').hidden,true);
 receive({status:'disconnected'});assert.equal(get('#status-text').textContent,'未接続');assert.equal(get('#status-indicator').attributes['aria-label'],'未接続。設定で詳細を確認');
 receive({status:'connecting',reset:true});assert.equal(get('#battery-levels').hidden,true);assert.equal(tree.children.length,0);
 }finally{delete globalThis.window;delete globalThis.document;}
});
