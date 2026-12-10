import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {manifest,platforms} from '../scripts/update-manifest.mjs';
test('release manifest requires every target and version-bound signatures',()=>{
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'keymap-manifest-'));
 try{
  const version='0.10.0';assert.throws(()=>manifest({directory,version}),/Missing artifact/);
  for(const platform of platforms){const suffix=platform.startsWith('darwin')?'.app.tar.gz':platform.startsWith('windows')?'.exe':'.AppImage';const file=path.join(directory,`Chirakey-${version}-${platform}${suffix}`);fs.writeFileSync(file,'artifact');fs.writeFileSync(`${file}.sig`,Buffer.from(`untrusted comment: test\nNOT-A-REAL-SIGNATURE\ntrusted comment: timestamp:1\tversion:${version}\n`).toString('base64'));}
  const result=manifest({directory,version});assert.deepEqual(Object.keys(result.platforms),platforms);assert.match(result.platforms['windows-x86_64'].url,/^https:\/\/github.com\/4mplelab\/chirakey\/releases\/download\/v0.10.0\/.*\.exe$/);
  const sig=path.join(directory,'Chirakey-0.10.0-darwin-aarch64.app.tar.gz.sig');fs.writeFileSync(sig,Buffer.from('trusted comment: version:0.10.01').toString('base64'));assert.throws(()=>manifest({directory,version}),/mismatched signed version/);
 }finally{fs.rmSync(directory,{recursive:true,force:true});}
});
