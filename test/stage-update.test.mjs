import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {manifest,platforms} from '../scripts/update-manifest.mjs';
const script=fileURLToPath(new URL('../scripts/stage-update.mjs',import.meta.url));
const version='0.17.2';
function fixture(platform,withZip=true){
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'keymap-stage-'));
 fs.writeFileSync(path.join(directory,'package.json'),JSON.stringify({version}));
 const bundle=path.join(directory,'bundle','macos');fs.mkdirSync(bundle,{recursive:true});
 const suffix=platform.startsWith('darwin')?'.app.tar.gz':platform.startsWith('windows')?'.exe':'.AppImage';
 const source=path.join(bundle,'Example App'+suffix);
 fs.writeFileSync(source,'signed updater bytes');
 fs.writeFileSync(source+'.sig',Buffer.from(`untrusted comment: fixture\nNOT-A-REAL-SIGNATURE\ntrusted comment: timestamp:1\tversion:${version}\n`).toString('base64'));
 if(platform.startsWith('darwin')&&withZip)fs.writeFileSync(path.join(bundle,'Example App.app.zip'),'manual installer bytes');
 return {directory,bundle,suffix};
}
for(const platform of platforms)test(`release staging preserves updater format and includes manual ZIP only for ${platform}`,()=>{
 const {directory,bundle,suffix}=fixture(platform);
 try{
  const result=spawnSync(process.execPath,[script,platform,bundle],{cwd:directory,encoding:'utf8'});
  assert.equal(result.status,0,result.stderr);
  const output=path.join(directory,'release-assets');
  const files=fs.readdirSync(output);
  const updater=`Chirakey-${version}-${platform}${suffix}`;
  assert.equal(fs.readFileSync(path.join(output,updater),'utf8'),'signed updater bytes');
  assert.equal(files.length,platform.startsWith('darwin')?3:2);
  if(platform.startsWith('darwin'))assert.equal(fs.readFileSync(path.join(output,`Chirakey-${version}-${platform}.app.zip`),'utf8'),'manual installer bytes');
  const update=manifest({directory:output,version,required:[platform]});
  assert.ok(update.platforms[platform].url.endsWith(suffix));
 }finally{fs.rmSync(directory,{recursive:true,force:true});}
});
test('missing macOS manual ZIP prevents release staging',()=>{
 const {directory,bundle}=fixture('darwin-aarch64',false);
 try{
  const result=spawnSync(process.execPath,[script,'darwin-aarch64',bundle],{cwd:directory,encoding:'utf8'});
  assert.notEqual(result.status,0);assert.match(result.stderr,/Missing macOS manual-install ZIP/);
  assert.equal(fs.existsSync(path.join(directory,'release-assets')),false);
 }finally{fs.rmSync(directory,{recursive:true,force:true});}
});
