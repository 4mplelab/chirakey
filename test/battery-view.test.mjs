import {test} from 'node:test';import assert from 'node:assert/strict';import {renderBatteries} from '../apps/viewer/renderer/battery-view.mjs';
test('battery icons preserve multiple devices, zero, unknown and accessible descriptions',()=>{
 class Node{dataset={};attributes={};children=[];classes=new Set();classList={add:n=>this.classes.add(n)};setAttribute(k,v){this.attributes[k]=v;}append(...nodes){this.children.push(...nodes);}replaceChildren(...nodes){this.children=nodes;}}
 globalThis.document={createElement:()=>new Node(),createElementNS:()=>new Node()};try{
  const root=new Node(),b=[{id:'c',name:'Central',level:64},{id:'p0',name:'Peripheral 0',level:0},{id:'p1',name:'Peripheral 1',level:null}];renderBatteries(root,b);assert.equal(root.children.length,3);assert.equal(root.hidden,false);assert.match(root.attributes['aria-label'],/Central 64%.*Peripheral 0 0%.*Peripheral 1 —/);
  assert.equal(root.children[1].children[0].children[2].attributes.width,0);assert.equal(root.children[2].children[0].children[2].textContent,'?');const prior=root.children;renderBatteries(root,b);assert.equal(root.children,prior);
  renderBatteries(root,[{...b[0],level:65}]);assert.equal(root.children.length,1);assert.match(root.children[0].children[1].textContent,/65%/);renderBatteries(root,[]);assert.equal(root.hidden,true);
 }finally{delete globalThis.document;}
});
