import {defineConfig} from 'vite';
import path from 'node:path';
import {keeblineNotices, licenseNotices} from './keebline/scripts/license-notices.mjs';
import {cargoNotices} from './scripts/cargo-notices.mjs';
// licenses.txt (shown from the settings window): the npm packages in the bundle, what Keebline copies in, and
// the Rust crates built into the app.
export default defineConfig({root:'apps/viewer/renderer',base:'/',plugins:[licenseNotices({extra:()=>[...keeblineNotices(),...cargoNotices(path.resolve('src-tauri/Cargo.toml'))]})],build:{outDir:'../../../dist',emptyOutDir:true,rollupOptions:{input:{control:path.resolve('apps/viewer/renderer/index.html'),overlay:path.resolve('apps/viewer/renderer/overlay.html'),gear:path.resolve('apps/viewer/renderer/gear.html'),update:path.resolve('apps/viewer/renderer/update.html')}}}});
