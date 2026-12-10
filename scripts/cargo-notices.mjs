// Licence notices of the Rust crates built into the app (the Tauri side), for licenses.txt.
// Walks `cargo metadata` from the app crate through its normal dependencies for this computer's target
// (build scripts and dev dependencies are not shipped), and copies each crate's licence and notice files.
// The same text (Apache-2.0, most often) is written once, under the list of the crates that use it.
import {execFileSync} from 'node:child_process';
import {readdirSync, readFileSync, statSync} from 'node:fs';
import {dirname, join} from 'node:path';

const NOTICE_FILE = /^(licen[cs]e|copying|notice)/i;

export function cargoNotices(manifestPath) {
  const host = execFileSync('rustc', ['-vV'], {encoding: 'utf8'}).match(/^host: (.+)$/m)[1];
  const meta = JSON.parse(execFileSync('cargo', ['metadata', '--format-version', '1', '--locked', '--filter-platform', host, '--manifest-path', manifestPath],
    {encoding: 'utf8', maxBuffer: 256 * 1024 * 1024}));
  const packages = new Map(meta.packages.map(p => [p.id, p]));
  const nodes = new Map(meta.resolve.nodes.map(n => [n.id, n]));
  const root = meta.resolve.root;

  // Crates reached through normal dependencies only.
  const shipped = new Set();
  const visit = id => {
    if (shipped.has(id)) return;
    shipped.add(id);
    for (const dep of nodes.get(id)?.deps ?? [])
      if (dep.dep_kinds.some(k => k.kind === null)) visit(dep.pkg);
  };
  visit(root);
  shipped.delete(root);

  // Licence text -> the crates that carry it.
  const byText = new Map();
  const add = (text, label) => { const list = byText.get(text) ?? []; list.push(label); byText.set(text, list); };
  for (const id of shipped) {
    const p = packages.get(id);
    const dir = dirname(p.manifest_path);
    const files = readdirSync(dir).filter(f => NOTICE_FILE.test(f) && statSync(join(dir, f)).isFile()).sort();
    if (p.license_file) files.push(p.license_file);
    // MPL-2.0 asks to tell where the source of the covered files is: crates.io keeps every published version.
    const source = /MPL/.test(p.license ?? '') ? `, source: https://crates.io/crates/${p.name}/${p.version}` : '';
    const label = `${p.name}@${p.version} (${p.license ?? 'see below'}${source})`;
    const texts = [...new Set(files.map(f => readFileSync(join(dir, f), 'utf8').trim()))];
    if (!texts.length) add(`${p.license ?? 'Unknown'} licence${p.authors?.length ? `, by ${p.authors.join(', ')}` : ''} (the crate has no licence file).`, label);
    for (const text of texts) add(text, label);
  }
  return [...byText.entries()]
    .sort(([, a], [, b]) => a[0].localeCompare(b[0]))
    .map(([text, labels]) => `Rust crates:\n${labels.sort().map(l => `  ${l}`).join('\n')}\n\n${text}`);
}
