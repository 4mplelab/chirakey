import {spawnSync} from 'node:child_process';
const args=process.argv.slice(2);
const command=process.platform==='darwin'?'python3':process.execPath;
const options=process.platform==='darwin'?['scripts/macos-self-sign.py','build',...args]:['node_modules/@tauri-apps/cli/tauri.js','build',...args];
const result=spawnSync(command,options,{stdio:'inherit'});
if(result.error)throw result.error;
process.exitCode=result.status??1;
