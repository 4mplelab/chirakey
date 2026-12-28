import {test} from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import vm from 'node:vm';import {randomUUID,createHash} from 'node:crypto';
const settle=()=>new Promise(r=>setImmediate(r));
class Events{handlers=new Map();addEventListener(type,fn,options){let list=this.handlers.get(type)||[];list.push({fn,once:options?.once});this.handlers.set(type,list);}removeEventListener(type,fn){this.handlers.set(type,(this.handlers.get(type)||[]).filter(v=>v.fn!==fn));}fire(type,event={}){for(const item of [...this.handlers.get(type)||[]]){item.fn(event);if(item.once)this.removeEventListener(type,item.fn);}}}
function page(){
 const window=new Events(),requests=[],calls=[];const location={origin:'https://studio.dya.cormoran.works'};
 window.postMessage=data=>{if(data.type==='keymap-viewer:handoff-request')requests.push(data);window.fire('message',{source:window,origin:location.origin,data});};
 class Gatt{device=new Events();connected=false;fail=false;async connect(){calls.push('connect');if(this.fail)throw Error('radio');this.connected=true;return this;}disconnect(){calls.push('disconnect');this.connected=false;this.device.fire('gattserverdisconnected');}}
 class Serial{opened=false;failClose=false;async open(){calls.push('open');this.opened=true;}async close(){calls.push('close');if(this.failClose)throw Error('writer busy');this.opened=false;}}
 const context={window,location,navigator:{serial:new Events()},BluetoothRemoteGATTServer:Gatt,SerialPort:Serial,crypto:{randomUUID},setTimeout,clearTimeout,console};
 vm.runInNewContext(fs.readFileSync('extensions/studio-handoff/page.js','utf8'),context);
 const ack=(r,ok=true,origin=location.origin)=>window.fire('message',{source:window,origin,data:{type:'keymap-viewer:handoff-response',id:r.id,ok,error:'blocked'}});
 return{window,requests,calls,Gatt,Serial,ack,async ackAll(){for(const r of [...requests])ack(r);await settle();for(const r of [...requests])ack(r);}};
}
test('DYA connects only after Viewer releases; duplicate connects and disconnect events do not leak leases',async()=>{
 const p=page(),g=new p.Gatt(),connected=g.connect();assert.equal(g.connect(),connected);assert.equal(p.requests.length,1);assert.equal(p.calls.length,0);
 p.ack(p.requests[0],true,'https://other.example');await settle();assert.equal(p.calls.length,0);
 p.ack(p.requests[0]);assert.equal(await connected,g);assert.equal(g.connected,true);g.disconnect();g.device.fire('gattserverdisconnected');assert.equal(p.requests.filter(r=>r.action==='release').length,1);await p.ackAll();
 const again=g.connect();p.ack(p.requests.at(-1));await again;g.disconnect();await p.ackAll();
});
test('failed connection and closing the tab both return ownership',async()=>{
 const p=page(),bad=new p.Gatt();bad.fail=true;const failed=bad.connect();p.ack(p.requests[0]);await assert.rejects(failed,/radio/);assert.equal(p.requests.at(-1).action,'release');await p.ackAll();
 const a=new p.Gatt(),b=new p.Gatt(),one=a.connect(),two=b.connect();for(const r of p.requests.filter(r=>r.action==='acquire'))p.ack(r);await Promise.all([one,two]);p.window.fire('pagehide');assert.equal(a.connected,false);assert.equal(b.connected,false);assert.equal(new Set(p.requests.filter(r=>r.action==='acquire').map(r=>r.lease)).size,3);await p.ackAll();
});
test('USB closes before returning ownership; failed close remains held',async()=>{
 const p=page(),serial=new p.Serial(),opening=serial.open({baudRate:115200});assert.equal(p.calls.length,0);p.ack(p.requests[0]);await opening;serial.failClose=true;await assert.rejects(serial.close(),/writer busy/);assert.equal(p.requests.length,1);
 serial.failClose=false;await serial.close();assert.equal(p.requests.at(-1).action,'release');await p.ackAll();
});
test('bridge loss stops DYA BLE communication instead of leaving two clients active',async()=>{
 const p=page(),g=new p.Gatt(),opening=g.connect();p.ack(p.requests[0]);await opening;p.window.fire('message',{source:p.window,origin:'https://studio.dya.cormoran.works',data:{type:'keymap-viewer:handoff-lost'}});assert.equal(g.connected,false);await p.ackAll();
});
test('extension is pinned, limited to the ZMK settings apps and needs no key-reading, tabs or remote-server permission',()=>{
 const m=JSON.parse(fs.readFileSync('extensions/studio-handoff/manifest.json'));assert.deepEqual(m.permissions,['nativeMessaging']);for(const c of m.content_scripts)assert.deepEqual(c.matches,['https://studio.dya.cormoran.works/*']);
 const id=[...createHash('sha256').update(Buffer.from(m.key,'base64')).digest('hex').slice(0,32)].map(c=>String.fromCharCode(97+parseInt(c,16))).join('');assert.equal(fs.readFileSync('extensions/studio-handoff/extension-id.txt','utf8').trim(),id);assert.ok(fs.readFileSync('src-tauri/src/browser_bridge.rs','utf8').includes('chrome-extension://'+id+'/'));
});
function background(){
 const onConnect=[],ports=[],badges=[];
 const hook=()=>({listeners:[],addListener(fn){this.listeners.push(fn);},fire(value){for(const fn of this.listeners)fn(value);}});
 const messages=JSON.parse(fs.readFileSync('extensions/studio-handoff/_locales/en/messages.json'));
 const chrome={i18n:{getMessage:key=>messages[key].message},runtime:{onConnect:{addListener:fn=>onConnect.push(fn)},connectNative(){const port={onMessage:hook(),onDisconnect:hook(),sent:[],postMessage(m){this.sent.push(m);queueMicrotask(()=>this.onMessage.fire({id:m.id,ok:true}));},disconnect(){this.onDisconnect.fire();}};ports.push(port);return port;}},action:{setBadgeText:v=>badges.push(v),setTitle(){}}};
 vm.runInNewContext(fs.readFileSync('extensions/studio-handoff/background.js','utf8'),{chrome,crypto:{randomUUID},setTimeout,clearTimeout,URL,console});
 function client(url='https://studio.dya.cormoran.works/') {const port={name:'studio-handoff-v1',sender:{url,frameId:0},onMessage:hook(),onDisconnect:hook(),received:[],postMessage(m){this.received.push(m);},disconnect(){this.disconnected=true;this.onDisconnect.fire();}};for(const f of onConnect)f(port);return port;}
 return{client,ports,badges};
}
test('different DYA tabs cannot release each other even when they supply the same page lease',async()=>{
 const b=background(),a=b.client(),c=b.client();a.onMessage.fire({version:1,id:'a',action:'acquire',lease:'same'});c.onMessage.fire({version:1,id:'b',action:'acquire',lease:'same'});await settle();assert.equal(b.ports.length,1);const acquisitions=b.ports[0].sent.filter(r=>r.action==='acquire');assert.equal(new Set(acquisitions.map(r=>r.lease)).size,2);
 a.onDisconnect.fire();await settle();assert.equal(b.ports[0].sent.filter(r=>r.action==='release').length,1);assert.equal(c.received.at(-1).ok,true);c.onDisconnect.fire();await settle();
 assert.equal(b.ports[0].sent.filter(r=>r.action==='release').length,2);assert.equal(b.client('https://other.example').disconnected,true);
});
test('DYA Studio is accepted; Keeb Studio (its own WebSocket), other sites and subframes are not',()=>{
 const b=background();
 assert.equal(b.client('https://4mple-keeb-studio.pages.dev/lism/keymap').disconnected,true);
 assert.notEqual(b.client('https://studio.dya.cormoran.works/').disconnected,true);
 assert.equal(b.client('https://4mple-keeb-studio.pages.dev.evil.example/').disconnected,true);
});
