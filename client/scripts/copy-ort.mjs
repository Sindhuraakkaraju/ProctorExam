// Copies the ONNX Runtime Web WebAssembly runtime (used by phone detection) into
// public/ort so it is served from this site (no CDN). Runs automatically before
// `npm run dev` and `npm run build` in the client folder.
//
// The phone-detection worker imports `onnxruntime-web/wasm` and loads
// ort-wasm-simd-threaded.{mjs,wasm} from /ort/. Both files must come from the SAME
// installed onnxruntime-web version as the JavaScript bundle, so they are re-copied
// whenever the installed version changes.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dest = path.join(root, 'public/ort');
const FILES = ['ort-wasm-simd-threaded.wasm', 'ort-wasm-simd-threaded.mjs'];
const stop = (msg) => {
  console.error(`\n[copy-ort] ${msg}\n`);
  process.exit(1);
};

// Find the installed package the way Node does: client/node_modules, then parent folders
// (works when packages are hoisted). Its "exports" field does not expose package.json, so
// the folders are searched directly.
let pkgDir = null;
for (let dir = root; ; dir = path.dirname(dir)) {
  const candidate = path.join(dir, 'node_modules', 'onnxruntime-web');
  if (fs.existsSync(path.join(candidate, 'package.json'))) { pkgDir = candidate; break; }
  if (path.dirname(dir) === dir) break;
}
if (!pkgDir) {
  stop('The "onnxruntime-web" package is not installed, so phone detection cannot work.\n'
    + 'Install the website packages first:  npm install --prefix client   (or "npm run install:all" in the project folder).');
}
const { version } = JSON.parse(fs.readFileSync(path.join(pkgDir, 'package.json'), 'utf8'));
const src = path.join(pkgDir, 'dist');
const missing = FILES.filter((f) => !fs.existsSync(path.join(src, f)));
if (missing.length) {
  stop(`onnxruntime-web ${version} is installed but ${missing.join(', ')} ${missing.length > 1 ? 'are' : 'is'} missing from ${src}.\n`
    + 'The installation is incomplete or this version is not supported. Reinstall the website packages:\n'
    + '  delete the folder client/node_modules, then run  npm install --prefix client');
}

fs.mkdirSync(dest, { recursive: true });
const stamp = path.join(dest, 'VERSION');
const current = fs.existsSync(stamp) ? fs.readFileSync(stamp, 'utf8').trim() : null;
const upToDate = current === version && FILES.every((f) => {
  try { return fs.statSync(path.join(dest, f)).size === fs.statSync(path.join(src, f)).size; } catch { return false; }
});
if (!upToDate) {
  for (const f of FILES) fs.copyFileSync(path.join(src, f), path.join(dest, f));
  fs.writeFileSync(stamp, `${version}\n`);
  console.log(`[copy-ort] ONNX Runtime Web ${version} files copied to public/ort`);
} else {
  console.log(`[copy-ort] ONNX Runtime Web ${version} files are up to date`);
}

// ---- TensorFlow.js WebAssembly backend (face models on computers without GPU acceleration) ----
// The face models (@vladmandic/human, TF.js 4.22.0) normally run on the GPU (WebGL). When the
// browser only has a software WebGL renderer, the WebAssembly backend is much faster; its
// .wasm files are served from /tfjs-wasm/ (copied here from @tensorflow/tfjs-backend-wasm).
{
  const TF_FILES = ['tfjs-backend-wasm.wasm', 'tfjs-backend-wasm-simd.wasm', 'tfjs-backend-wasm-threaded-simd.wasm'];
  let tfDir = null;
  for (let dir = root; ; dir = path.dirname(dir)) {
    const candidate = path.join(dir, 'node_modules', '@tensorflow', 'tfjs-backend-wasm');
    if (fs.existsSync(path.join(candidate, 'package.json'))) { tfDir = candidate; break; }
    if (path.dirname(dir) === dir) break;
  }
  if (!tfDir) {
    console.warn('[copy-ort] @tensorflow/tfjs-backend-wasm is not installed: on computers without GPU acceleration the face checks use WebGL only (slower). Run  npm install --prefix client');
  } else {
    const tfVersion = JSON.parse(fs.readFileSync(path.join(tfDir, 'package.json'), 'utf8')).version;
    const tfDest = path.join(root, 'public/tfjs-wasm');
    fs.mkdirSync(tfDest, { recursive: true });
    const tfStamp = path.join(tfDest, 'VERSION');
    const have = fs.existsSync(tfStamp) ? fs.readFileSync(tfStamp, 'utf8').trim() : null;
    const ok = have === tfVersion && TF_FILES.every((f) => fs.existsSync(path.join(tfDest, f)));
    if (!ok) {
      for (const f of TF_FILES) fs.copyFileSync(path.join(tfDir, 'dist', f), path.join(tfDest, f));
      fs.writeFileSync(tfStamp, `${tfVersion}\n`);
      console.log(`[copy-ort] TensorFlow.js WebAssembly ${tfVersion} files copied to public/tfjs-wasm`);
    } else {
      console.log(`[copy-ort] TensorFlow.js WebAssembly ${tfVersion} files are up to date`);
    }
  }
}
