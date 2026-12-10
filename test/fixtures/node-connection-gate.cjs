// Protocol v1: local, per-user exclusive Studio ownership. No device/RPC logic.
const fs=require('node:fs/promises'),path=require('node:path'),net=require('node:net'),crypto=require('node:crypto');
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
class BusyError extends Error {constructor(message='別のアプリで設定中です'){super(message);this.code='BUSY';}}
function request(owner){return new Promise((resolve,reject)=>{
 const socket=net.connect({host:'127.0.0.1',port:owner.port});let data='';
 const done=(error,value)=>{socket.destroy();error?reject(error):resolve(value);};
 socket.setTimeout(15000,()=>done(new Error('接続の切替がタイムアウトしました')));
 socket.on('error',reject);socket.on('connect',()=>socket.write(JSON.stringify({version:1,token:owner.token,action:'yield'})+'\n'));
 socket.on('data',chunk=>{data+=chunk;if(data.length>2048)return done(new Error('Invalid response'));if(data.includes('\n')){try{done(null,JSON.parse(data.split('\n')[0]));}catch(error){done(error);}}});
 socket.on('end',()=>{if(!data.includes('\n'))reject(Error('接続の切替に失敗しました'));});
});}
function createGate({directory,owner,canYield=false,onYield=async()=>{}}){
 const filename=path.join(directory,'studio-owner-v1.json'),id=crypto.randomUUID(),token=crypto.randomBytes(32).toString('hex');let server,record,acquiring;
 const alive=pid=>{try{process.kill(pid,0);return true;}catch(error){return error.code!=='ESRCH';}};
 async function read(){try{return JSON.parse(await fs.readFile(filename,'utf8'));}catch(error){if(error.code==='ENOENT')return null;throw error;}}
 async function release(){const current=await read();if(current?.id===id)await fs.unlink(filename);if(server){const previous=server;server=null;await new Promise(resolve=>previous.close(resolve));}record=null;}
 async function acquireImpl(){
   if(record)return;
   await fs.mkdir(directory,{recursive:true,mode:0o700});
   for(let attempt=0;attempt<8;attempt++){
     const current=await read();
     if(current){
       if(!Number.isInteger(current.pid)||!Number.isInteger(current.port)||typeof current.token!=='string')throw Error('接続管理ファイルが不正です');
       if(!alive(current.pid)){const again=await read();if(again?.id===current.id)await fs.unlink(filename);continue;}
       const response=await request(current);if(!response.ok)throw new BusyError();continue;
     }
     const candidate=net.createServer(socket=>{
       socket.setTimeout(15000,()=>socket.destroy());let input='';
       socket.on('error',()=>{});socket.on('data',async chunk=>{
         input+=chunk;if(input.length>2048){socket.destroy();return;}if(!input.includes('\n'))return;
         socket.removeAllListeners('data');
         let value;try{value=JSON.parse(input.split('\n')[0]);}catch{socket.destroy();return;}
         if(value.version!==1||value.token!==token||value.action!=='yield'){socket.end(JSON.stringify({ok:false})+'\n');return;}
         if(!canYield){socket.end(JSON.stringify({ok:false})+'\n');return;}
         try{await onYield();
           // Respond before server.close waits for this socket to close.
           const active=await read();if(active?.id===id)await fs.unlink(filename);record=null;
           socket.end(JSON.stringify({ok:true})+'\n');const old=server;server=null;old?.close();
         }catch{socket.end(JSON.stringify({ok:false})+'\n');}
       });
     });
     await new Promise((resolve,reject)=>{candidate.once('error',reject);candidate.listen(0,'127.0.0.1',resolve);});
     const next={version:1,owner,id,token,pid:process.pid,port:candidate.address().port};
     const temporary=path.join(directory,`owner-${id}.tmp`);
     try{await fs.writeFile(temporary,JSON.stringify(next),{mode:0o600});await fs.link(temporary,filename);server=candidate;record=next;return;}
     catch(error){await new Promise(resolve=>candidate.close(resolve));if(error.code!=='EEXIST')throw error;await delay(30);}
     finally{await fs.unlink(temporary).catch(()=>{});}
   }
   throw new BusyError('接続の切替中です。もう一度お試しください');
 }
 return{acquire(){if(!acquiring)acquiring=acquireImpl().finally(()=>acquiring=null);return acquiring;},release,owns:()=>!!record};
}
module.exports={createGate,BusyError};
