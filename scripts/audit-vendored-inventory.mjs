// Inventory only: restore registry identities for auditing local crate baselines.
// This output must never be used as the build lockfile or as proof of a backport.
import {readFile} from 'node:fs/promises';
const root=new URL('../',import.meta.url);
let lock=await readFile(new URL('src-tauri/Cargo.lock',root),'utf8');
for(const name of ['btleplug','glib','glib-macros','gtk3-macros','tauri-plugin-single-instance','keyring']){
 const manifest=await readFile(new URL(`vendor/${name}/Cargo.toml`,root),'utf8');
 const notes=await readFile(new URL(`vendor/${name}/KEYMAP-VIEWER-PATCH.md`,root),'utf8');
 const version=manifest.match(/^version = "([^"]+)"/m)?.[1];
 const checksum=notes.match(/\b[a-f0-9]{64}\b/)?.[0];
 if(!version||!checksum)throw Error(`Missing registry baseline: ${name}`);
 let count=0;
 lock=lock.split(/\n(?=\[\[package\]\])/).map(block=>{
  if(!block.includes(`\nname = "${name}"\n`)||!block.includes(`\nversion = "${version}"\n`))return block;
  if(/^source = /m.test(block))throw Error(`Local patch is not selected: ${name}`);
  count++;
  return block.replace(`version = "${version}"\n`,`version = "${version}"\nsource = "registry+https://github.com/rust-lang/crates.io-index"\nchecksum = "${checksum}"\n`);
 }).join('\n');
 if(count!==1)throw Error(`Expected one selected local crate: ${name}, found ${count}`);
}
process.stdout.write('# Audit-only registry baselines for local patches; never use for builds.\n'+lock);
