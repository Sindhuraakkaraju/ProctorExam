// Worker thread for services/photoFace.js: loads the FaceRes model (@vladmandic/human,
// TensorFlow.js WebAssembly backend) once and analyses profile photos one at a time, so the
// server's main thread is never blocked by face detection.
// Message in: { id, dataUrl } → out: { id, result } | { id, error, code }
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parentPort, workerData } from 'node:worker_threads';

const require = createRequire(import.meta.url);

let humanPromise = null;
function loadServerFaceModel() {
  if (!humanPromise) {
    humanPromise = (async () => {
      const dir = workerData.modelsDir;
      if (!dir) throw Object.assign(new Error('Face models were not found on the server (client/public/models). Set FACE_MODELS_DIR.'), { code: 'FACE_MODELS_MISSING' });
      const wasmDir = path.dirname(require.resolve('@tensorflow/tfjs-backend-wasm')) + path.sep; // …/dist/ (holds the .wasm files)
      // human.node-wasm is not listed in the package's "exports": load the file directly.
      const humanDist = path.join(path.dirname(require.resolve('@vladmandic/human')), 'human.node-wasm.js'); // main is dist/human.node.js
      const { Human } = require(humanDist);
      require('@tensorflow/tfjs-backend-wasm').setWasmPaths(wasmDir);
      const human = new Human({
        backend: 'wasm', wasmPath: wasmDir, modelBasePath: pathToFileURL(dir).href + '/', debug: false, warmup: 'none', cacheSensitivity: 0, filter: { enabled: false },
        face: {
          enabled: true,
          detector: { enabled: true, modelPath: 'blazeface.json', maxDetected: 3, minConfidence: 0.3, rotation: true, return: false },
          mesh: { enabled: true, modelPath: 'facemesh.json' }, iris: { enabled: false },
          description: { enabled: true, modelPath: 'faceres.json' },
          antispoof: { enabled: false }, liveness: { enabled: false }, emotion: { enabled: false }, attention: { enabled: false },
        },
        body: { enabled: false }, hand: { enabled: false }, gesture: { enabled: false }, segmentation: { enabled: false }, object: { enabled: false },
      });
      // Models are local files. Node's fetch() cannot read file:// URLs and the library loads
      // models with fetch(), so file:// URLs INSIDE the models folder are answered from disk;
      // every other request goes to the original fetch unchanged.
      if (!globalThis.fetch.__faceModels) {
        const netFetch = globalThis.fetch;
        const wrapped = async (url, init) => {
          const u = String(url?.url || url);
          if (!u.startsWith('file://')) return netFetch(url, init);
          const file = path.resolve(fileURLToPath(u));
          if (!file.startsWith(path.resolve(dir) + path.sep)) throw new TypeError('fetch: file access outside the face models folder is not allowed');
          return new Response(fs.readFileSync(file), { status: 200, headers: { 'content-type': u.endsWith('.json') ? 'application/json' : 'application/octet-stream' } });
        };
        wrapped.__faceModels = true;
        globalThis.fetch = wrapped;
      }
      await human.load();
      await human.tf.ready();
      return human;
    })().catch((err) => { humanPromise = null; throw err; });
  }
  return humanPromise;
}

// data URL → { width, height, rgba }
async function decodePhoto(dataUrl) {
  const m = /^data:(image\/(?:jpeg|png|webp));base64,(.+)$/.exec(dataUrl || '');
  if (!m) return null;
  const buf = Buffer.from(m[2], 'base64');
  if (m[1] === 'image/jpeg') { const j = require('jpeg-js').decode(buf, { useTArray: true, formatAsRGBA: true, maxMemoryUsageInMB: 256 }); return { width: j.width, height: j.height, rgba: j.data }; }
  if (m[1] === 'image/png') { const { PNG } = require('pngjs'); const p = PNG.sync.read(buf); return { width: p.width, height: p.height, rgba: p.data }; }
  return null; // WebP: no decoder on the server (the app itself always saves JPEG)
}

let queue = Promise.resolve(); // one detection at a time (single-threaded WASM)
const serial = (fn) => { const run = queue.then(fn, fn); queue = run.catch(() => {}); return run; };

// Same preparation as the browser's recognition (25 % grey margin around the frame).
// → { status: 'ok'|'no_face'|'multiple_faces'|'unclear'|'unsupported', descriptor?, score?, faceWidth? }
async function analyzePhoto(dataUrl) {
  const img = await decodePhoto(dataUrl);
  if (!img) return { status: 'unsupported' };
  const human = await loadServerFaceModel();
  return serial(async () => {
    const m = Math.round(Math.max(img.width, img.height) * 0.25);
    const W = img.width + 2 * m, H = img.height + 2 * m;
    const rgb = new Uint8Array(W * H * 3).fill(128);
    for (let y = 0; y < img.height; y += 1) {
      for (let x = 0; x < img.width; x += 1) {
        const i = (y * img.width + x) * 4, j = ((y + m) * W + x + m) * 3;
        rgb[j] = img.rgba[i]; rgb[j + 1] = img.rgba[i + 1]; rgb[j + 2] = img.rgba[i + 2];
      }
    }
    const t = human.tf.tensor4d(rgb, [1, H, W, 3], 'int32');
    let r;
    try { r = await human.detect(t); } finally { t.dispose(); }
    const faces = r.face.filter((f) => f.score >= 0.5);
    if (!faces.length) return { status: 'no_face' };
    if (faces.length > 1) return { status: 'multiple_faces' };
    const f = faces[0];
    if (f.score < 0.8 || f.embedding?.length !== 1024 || f.box[2] < 48) return { status: 'unclear', score: f.score, faceWidth: f.box[2] };
    return { status: 'ok', descriptor: Float32Array.from(f.embedding), score: f.score, faceWidth: f.box[2], box: [f.box[0] - m, f.box[1] - m, f.box[2], f.box[3]] };
  });
}

parentPort.on('message', async ({ id, dataUrl }) => {
  try {
    const r = await analyzePhoto(dataUrl);
    parentPort.postMessage({ id, result: { ...r, descriptor: r.descriptor ? Array.from(r.descriptor) : undefined } });
  } catch (err) {
    parentPort.postMessage({ id, error: err.message, code: err.code });
  }
});
