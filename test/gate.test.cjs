const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {createGate}=require('./fixtures/node-connection-gate.cjs');
test('settings waits for viewer disconnect; viewer cannot take connection from active settings; resumes on release',async()=>{
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'kv-gate-'));let releaseTransport,disconnected=false;
 const viewer=createGate({directory,owner:'viewer',canYield:true,onYield:()=>new Promise(resolve=>releaseTransport=()=>{disconnected=true;resolve();})});
 const settings=createGate({directory,owner:'settings'});
 try{
 await viewer.acquire();let acquired=false;const request=settings.acquire().then(()=>acquired=true);
 while(!releaseTransport)await new Promise(resolve=>setImmediate(resolve));assert.equal(acquired,false);assert.equal(viewer.owns(),true);
 releaseTransport();await request;assert.equal(disconnected,true);assert.equal(settings.owns(),true);assert.equal(viewer.owns(),false);
 await assert.rejects(viewer.acquire(),error=>error.code==='BUSY');await settings.release();await viewer.acquire();assert.equal(viewer.owns(),true);
 }finally{await viewer.release();await settings.release();await fs.rm(directory,{recursive:true,force:true});}
});
test('failed transport release never hands off ownership',async()=>{
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'kv-failed-'));
 const viewer=createGate({directory,owner:'viewer',canYield:true,onYield:async()=>{throw Error('Still connected');}}),settings=createGate({directory,owner:'settings'});
 try{await viewer.acquire();await assert.rejects(settings.acquire(),error=>error.code==='BUSY');assert.equal(viewer.owns(),true);assert.equal(settings.owns(),false);}
 finally{await viewer.release();await settings.release();await fs.rm(directory,{recursive:true,force:true});}
});
