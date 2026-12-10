import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
export const platforms=['darwin-aarch64','darwin-x86_64','windows-x86_64','linux-x86_64'];
export function manifest({directory,version,repository='4mplelab/chirakey',required=platforms,notes='',date=new Date().toISOString()}){
 if(!/^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(version)||!/^[-\w.]+\/[-\w.]+$/.test(repository))throw Error('Invalid version or repository');
 const result={version,notes,pub_date:date,platforms:{}};
 for(const platform of required){
  if(!platforms.includes(platform))throw Error('Unsupported platform');
  const suffix=platform.startsWith('darwin')?'.app.tar.gz':platform.startsWith('windows')?'.exe':'.AppImage';
  const name=`Chirakey-${version}-${platform}${suffix}`,file=path.join(directory,name),sig=`${file}.sig`;
  if(!fs.existsSync(file)||!fs.statSync(file).size||!fs.existsSync(sig))throw Error(`Missing artifact/signature: ${platform}`);
  const signature=fs.readFileSync(sig,'utf8').trim();
  const decoded=Buffer.from(signature,'base64').toString('utf8');
  // Signed version is verified cryptographically by the app; fail early on packaging mistakes.
  if(!decoded.split('\n').some(line=>line.startsWith('trusted comment:')&&line.split(/[\t ]+/).includes(`version:${version}`)))throw Error(`Missing or mismatched signed version: ${platform}`);
  result.platforms[platform]={signature,url:`https://github.com/${repository}/releases/download/v${version}/${name}`};
 }
 return result;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const [directory,version,repository,selected]=process.argv.slice(2);
 const value=manifest({directory,version,repository,required:selected?selected.split(','):platforms,notes:fs.existsSync('RELEASE-NOTES.md')?fs.readFileSync('RELEASE-NOTES.md','utf8'):''});
 fs.writeFileSync(path.join(directory,'latest.json'),JSON.stringify(value,null,2)+'\n');
}
