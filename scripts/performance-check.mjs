// Reproducible model-only timings. These do not measure WebView rendering or BLE latency.
import {performance} from 'node:perf_hooks';
import {normalizeStyle,presentation} from '../apps/viewer/renderer/appearance.mjs';
import {snapshotComboLayouts} from '../keebline/packages/render/display-model.mjs';
const samples=(run,count)=>{
 run();const values=[];
 for(let i=0;i<count;i++){const start=performance.now();run();values.push(performance.now()-start);}
 values.sort((a,b)=>a-b);
 return {medianMs:+values[Math.floor(values.length/2)].toFixed(3),p95Ms:+values[Math.min(values.length-1,Math.floor(values.length*.95))].toFixed(3)};
};
const results=[];
for(const [keyCount,layerCount,comboCount,ruleCount,iterations]of [[48,5,9,85,50],[96,8,24,256,20],[512,32,256,1024,3]]){
 const keys=Array.from({length:keyCount},(_,i)=>({position:i,x:i%12*100,y:Math.floor(i/12)*100,width:100,height:100,r:0,rx:0,ry:0}));
 const layers=Array.from({length:layerCount},(_,id)=>({id,name:`Layer ${id}`,labels:keys.map((_,i)=>String.fromCharCode(65+i%26)),legends:keys.map((_,i)=>({tap:String.fromCharCode(65+i%26),hold:i%7===0?'Ctrl':'',shifted:'',kind:'normal',tapKey:`zmk:kp:${458756+i%26}:0`,lookupKeys:[`zmk:kp:${458756+i%26}:0`]}))}));
 const style=normalizeStyle({rules:Array.from({length:ruleCount},(_,i)=>({key:`zmk:kp:${458756+i}:0`,tap:`Key ${i}`})),definitions:{combos:Array.from({length:comboCount},(_,i)=>({positions:[i%(keyCount/2),keyCount-1-i%(keyCount/2)],key:{tap:String(i)},layers:[],align:'top'}))}});
 const snapshot={keys,layers};
 results.push({keys:keyCount,layers:layerCount,combos:comboCount,rules:ruleCount,labelsOneLayer:samples(()=>keys.forEach((_,i)=>presentation(snapshot,0,i,style)),iterations),comboLayoutAllLayers:samples(()=>snapshotComboLayouts(snapshot,style),iterations)});
}
console.log(JSON.stringify({scope:'synthetic model only; no DOM, IPC, Bluetooth or cryptography',runtime:process.version,platform:process.platform,arch:process.arch,results},null,2));
