const fs=require('node:fs/promises'),path=require('node:path'),net=require('node:net');
async function requestDisplay(directory,action){
 if(!['status','show','hide'].includes(action))throw Error('許可されていない表示操作です');
 let record;try{const file=path.join(directory,'viewer-control-v1.json');if((await fs.stat(file)).size>4096)throw Error('Invalid display record');record=JSON.parse(await fs.readFile(file,'utf8'));}catch(error){if(error.code==='ENOENT')return{available:false,reason:'not-running'};throw error;}
 if(record.version!==1||!Number.isInteger(record.pid)||record.pid<=0||!Number.isInteger(record.port)||record.port<1||record.port>65535||typeof record.token!=='string'||!/^[a-f0-9]{64}$/.test(record.token))throw Error('表示アプリの情報を確認できません');
 try{process.kill(record.pid,0);}catch(error){if(error.code==='ESRCH')return{available:false,reason:'not-running'};if(error.code!=='EPERM')throw error;}
 return new Promise((resolve,reject)=>{
  const socket=net.connect({host:'127.0.0.1',port:record.port});let buffer='',settled=false;
  const done=(error,value)=>{if(settled)return;settled=true;socket.destroy();error?reject(error):resolve(value);};
  socket.setTimeout(1800,()=>done(Error('表示アプリから応答がありません')));
  socket.on('error',error=>done(error));socket.on('connect',()=>socket.write(JSON.stringify({version:1,token:record.token,action})+'\n'));
  socket.on('data',chunk=>{buffer+=chunk;if(buffer.length>2048)return done(Error('Invalid display response'));if(buffer.includes('\n')){try{const value=JSON.parse(buffer.split('\n')[0]);if(value.ok!==true||typeof value.visible!=='boolean')throw Error('表示アプリが操作を受け付けませんでした');done(null,{available:true,visible:value.visible});}catch(error){done(error);}}});
  socket.on('end',()=>{if(!settled)done(Error('表示アプリとの通信が途切れました'));});
 });
}
module.exports={requestDisplay};
