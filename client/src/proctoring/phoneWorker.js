// Web Worker running YOLOX-Tiny (ONNX Runtime Web, WebAssembly) on webcam frames, so
// object detection never blocks the exam UI. Messages:
//   in : { type: 'load', model: 'yolox-s'|'yolox-tiny' }
//        | { type: 'detect', id, bitmap: ImageBitmap }            (frame prepared HERE, off the UI thread)
//        | { type: 'detect', id, pixels: ArrayBuffer(RGBA size×size), r }   (fallback: prepared by the page)
//        | { type: 'dispose' }
//   out: { type: 'ready', info } | { type: 'error', message } | { type: 'result', id, dets, ms, prepMs, r?, light? }
import * as ort from 'onnxruntime-web/wasm';
import { PHONE_CLASS, COCO_LABELS, NUM_CLASSES, anchorsFor, brightness, decode, letterbox, modelFor, rgbaToTensor } from './yolox.js';

ort.env.wasm.wasmPaths = '/ort/';
// Several threads when the page is cross-origin isolated (the app sends COOP/COEP headers);
// otherwise one thread, which works everywhere but is slower.
const CORES = self.navigator?.hardwareConcurrency || 2;
const THREADS = self.crossOriginIsolated && CORES >= 2 ? Math.min(4, Math.max(2, CORES - 2)) : 1; // measured: 2 threads ≈ 1.6× faster
ort.env.wasm.numThreads = THREADS;
let session = null;
let MODEL = modelFor();
let canvas = null; // OffscreenCanvas for preparing frames inside the worker

const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

async function load(key) {
  MODEL = modelFor(key);
  if (typeof WebAssembly !== 'object') throw new Error('WebAssembly is not supported on this device');
  // The runtime files are copied to /ort/ by client/scripts/copy-ort.mjs. A missing file is
  // answered with the HTML page by dev servers, which ONNX Runtime reports only as a vague
  // "failed to fetch module" — so check them explicitly and say what to do.
  for (const f of ['ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm']) {
    const r = await fetch(`/ort/${f}`, { method: 'HEAD' }).catch(() => null);
    const type = r?.headers.get('content-type') || '';
    if (!r?.ok || type.includes('text/html')) throw new Error(`ONNX Runtime file /ort/${f} is missing on the server — run "npm run dev" or "npm run build" again (they copy it), or reinstall the client packages`);
  }
  const res = await fetch(MODEL.url);
  if (!res.ok || (res.headers.get('content-type') || '').includes('text/html')) throw new Error(`model file ${MODEL.url} not found on the server (${res.status}) — it is part of client/public/models`);
  const bytes = await res.arrayBuffer();
  // Verify the weights are exactly the official release file.
  const digest = hex(await crypto.subtle.digest('SHA-256', bytes));
  if (digest !== MODEL.sha256) throw new Error('model file checksum mismatch');
  if (COCO_LABELS[PHONE_CLASS] !== 'cell phone') throw new Error('label map does not contain the cell-phone class');
  session = await ort.InferenceSession.create(bytes, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
  // Verify input/output shapes with a real inference on a blank frame.
  const t0 = performance.now();
  const out = await session.run({ [session.inputNames[0]]: new ort.Tensor('float32', new Float32Array(3 * MODEL.size * MODEL.size).fill(114), MODEL.inputShape) });
  const o = out[session.outputNames[0]];
  if (o.dims.join() !== [1, anchorsFor(MODEL.size), 5 + NUM_CLASSES].join()) throw new Error(`unexpected model output shape ${o.dims.join('×')}`);
  return { model: MODEL.name, key: MODEL.key, size: MODEL.size, threads: THREADS, offscreen: typeof OffscreenCanvas !== 'undefined', sha256: digest.slice(0, 12), input: MODEL.inputShape.join('×'), output: o.dims.join('×'), phoneClass: `${PHONE_CLASS}: ${COCO_LABELS[PHONE_CLASS]}`, warmupMs: Math.round(performance.now() - t0) };
}

self.onmessage = async ({ data }) => {
  try {
    if (data.type === 'load') {
      self.postMessage({ type: 'ready', info: await load(data.model) });
    } else if (data.type === 'detect') {
      if (!session) { data.bitmap?.close?.(); return self.postMessage({ type: 'result', id: data.id, dets: [], ms: 0 }); }
      const t0 = performance.now();
      let pixels = data.pixels ? new Uint8ClampedArray(data.pixels) : null;
      let { r } = data;
      let light;
      if (data.bitmap) {
        // Letterbox (gray 114 padding, as in YOLOX preprocessing) in this worker.
        const S = MODEL.size;
        const lb = letterbox(data.bitmap.width, data.bitmap.height, S);
        canvas ||= new OffscreenCanvas(S, S);
        if (canvas.width !== S) { canvas.width = S; canvas.height = S; }
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        ctx.fillStyle = 'rgb(114,114,114)';
        ctx.fillRect(0, 0, S, S);
        ctx.imageSmoothingEnabled = true;
        ctx.drawImage(data.bitmap, 0, 0, lb.w, lb.h);
        data.bitmap.close();
        pixels = ctx.getImageData(0, 0, S, S).data;
        light = brightness(ctx.getImageData(0, 0, lb.w, lb.h).data, lb.w, lb.h);
        r = lb.r;
      }
      const prepMs = performance.now() - t0;
      const tensor = new ort.Tensor('float32', rgbaToTensor(pixels, MODEL.size), MODEL.inputShape);
      const out = await session.run({ [session.inputNames[0]]: tensor });
      const dets = decode(out[session.outputNames[0]].data, { r, minScore: data.minScore ?? 0.25, classes: [PHONE_CLASS], size: MODEL.size });
      self.postMessage({ type: 'result', id: data.id, dets: dets.map(({ score, box, label }) => ({ score, box, label })), ms: Math.round(performance.now() - t0), prepMs: Math.round(prepMs), r, light });
    } else if (data.type === 'dispose') {
      await session?.release();
      session = null;
      self.postMessage({ type: 'disposed' });
    }
  } catch (err) {
    self.postMessage({ type: 'error', id: data.id, message: err.message || String(err) });
  }
};
