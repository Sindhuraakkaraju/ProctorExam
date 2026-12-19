// Web Worker running the face models (@vladmandic/human: BlazeFace, FaceMesh, Iris, and —
// on request — FaceRes descriptors, anti-spoofing and liveness) OFF the exam page's thread,
// so face analysis never blocks typing, scrolling or the timer. The page sends camera frames
// as ImageBitmaps; the worker pads them (as the page did before) and returns plain results.
//
//   in : { type: 'load', config, multithread: boolean }
//        | { type: 'detect', id, bitmap: ImageBitmap, frac: number, recognize: boolean }
//   out: { type: 'ready', loaded: string[] } | { type: 'error', id?, message }
//        | { type: 'result', id, ms, face: [{ score, box, rotation, mesh, embedding?, real?, live? }] }
import { Human } from '@vladmandic/human';

let human = null;
let canvas = null;

async function load(config, multithread) {
  human = new Human(config);
  if (config.backend === 'wasm' && !multithread) {
    try { human.tf.env().set('WASM_HAS_MULTITHREAD_SUPPORT', false); } catch { /* older TF.js */ }
  }
  await human.load();
  await human.tf.ready();
  return human.models.loaded?.() || [];
}

function pad(bitmap, frac) {
  const w = bitmap.width, h = bitmap.height;
  const m = Math.round(Math.max(w, h) * frac);
  canvas ||= new OffscreenCanvas(w + 2 * m, h + 2 * m);
  if (canvas.width !== w + 2 * m || canvas.height !== h + 2 * m) { canvas.width = w + 2 * m; canvas.height = h + 2 * m; }
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = 'rgb(128,128,128)';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, m, m, w, h);
  bitmap.close();
  return canvas;
}

self.onmessage = async ({ data }) => {
  try {
    if (data.type === 'load') {
      const loaded = await load(data.config, data.multithread);
      self.postMessage({ type: 'ready', loaded });
    } else if (data.type === 'detect') {
      if (!human) { data.bitmap?.close?.(); throw new Error('face models are not loaded'); }
      const t0 = performance.now();
      const r = await human.detect(pad(data.bitmap, data.frac), { face: { description: { enabled: data.recognize }, antispoof: { enabled: data.recognize }, liveness: { enabled: data.recognize } } });
      const face = r.face.map((f) => ({
        score: f.score,
        box: f.box,
        rotation: f.rotation ? { angle: { ...f.rotation.angle } } : null,
        mesh: f.mesh,
        ...(data.recognize ? { embedding: f.embedding ? Array.from(f.embedding) : null, real: f.real, live: f.live } : {}),
      }));
      self.postMessage({ type: 'result', id: data.id, ms: Math.round(performance.now() - t0), face });
    }
  } catch (err) {
    self.postMessage({ type: 'error', id: data?.id, message: err?.message || String(err) });
  }
};
