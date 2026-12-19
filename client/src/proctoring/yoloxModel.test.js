// Phone detection with the REAL model files and the same pre/post-processing code as the
// browser (yolox.js), run by the same ONNX Runtime Web package (WebAssembly) in Node.
// Test photos: client/test-assets/phone (COCO 2017, CC BY 2.0 — see ATTRIBUTION.md).
//  - the bundled model files are the verified official releases (SHA-256);
//  - each phone photo gives a "cell phone" box at the true position (IoU ≥ 0.5) above the
//    exam threshold — this checks letterboxing, channel order, decoding and box mapping;
//  - phone-free photos with people give no phone above the threshold.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import jpeg from 'jpeg-js';
import { MODELS, PHONE_CLASS, decode, letterbox, rgbaToTensor } from './yolox.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const assets = path.join(root, 'test-assets/phone');
const manifest = JSON.parse(fs.readFileSync(path.join(assets, 'manifest.json'), 'utf8'));
const THRESHOLD = 0.35; // exam default (server/src/constants.js minPhoneConfidence)

let ortPromise = null;
const ort = () => (ortPromise ||= import(path.join(root, 'node_modules/onnxruntime-web/dist/ort.wasm.min.mjs')).then((m) => { m.env.wasm.numThreads = 1; return m; }));
const sessions = {};
async function session(key) {
  if (!sessions[key]) {
    const m = await ort();
    sessions[key] = await m.InferenceSession.create(fs.readFileSync(path.join(root, 'public', MODELS[key].url)), { executionProviders: ['wasm'] });
  }
  return sessions[key];
}

// Letterbox into size×size RGBA padded with grey 114 — as captureFrame() does with a canvas
// (bilinear resampling here; the browser's canvas smoothing is very similar).
function letterboxRgba(img, size) {
  const { r, w, h } = letterbox(img.width, img.height, size);
  const out = new Uint8ClampedArray(size * size * 4).fill(114);
  for (let i = 3; i < out.length; i += 4) out[i] = 255;
  for (let y = 0; y < h; y += 1) {
    const sy = Math.min(img.height - 1, (y + 0.5) / r - 0.5), y0 = Math.max(0, Math.floor(sy)), y1 = Math.min(img.height - 1, y0 + 1), fy = Math.max(0, sy - y0);
    for (let x = 0; x < w; x += 1) {
      const sx = Math.min(img.width - 1, (x + 0.5) / r - 0.5), x0 = Math.max(0, Math.floor(sx)), x1 = Math.min(img.width - 1, x0 + 1), fx = Math.max(0, sx - x0);
      for (let c = 0; c < 3; c += 1) {
        const p = (yy, xx) => img.data[(yy * img.width + xx) * 4 + c];
        out[(y * size + x) * 4 + c] = (p(y0, x0) * (1 - fx) + p(y0, x1) * fx) * (1 - fy) + (p(y1, x0) * (1 - fx) + p(y1, x1) * fx) * fy;
      }
    }
  }
  return { rgba: out, r };
}

async function detect(key, file) {
  const img = jpeg.decode(fs.readFileSync(path.join(assets, file)), { useTArray: true, formatAsRGBA: true });
  const m = await ort();
  const s = await session(key);
  const { size } = MODELS[key];
  const { rgba, r } = letterboxRgba(img, size);
  const out = await s.run({ [s.inputNames[0]]: new m.Tensor('float32', rgbaToTensor(rgba, size), MODELS[key].inputShape) });
  return decode(out[s.outputNames[0]].data, { r, minScore: 0.2, classes: [PHONE_CLASS], size });
}

const iou = (a, [x, y, w, h]) => {
  const b = [x, y, x + w, y + h];
  const ix = Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])), iy = Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
  return (ix * iy) / ((a[2] - a[0]) * (a[3] - a[1]) + w * h - ix * iy);
};

test('bundled model files are the official releases (checksums)', () => {
  for (const m of Object.values(MODELS)) {
    const digest = crypto.createHash('sha256').update(fs.readFileSync(path.join(root, 'public', m.url))).digest('hex');
    assert.equal(digest, m.sha256, `${m.url} has been changed or is incomplete`);
  }
});

for (const key of ['yolox-s', 'yolox-tiny']) {
  test(`${MODELS[key].name}: phones are found at the right place; phone-free photos give no alarm`, { timeout: 240000 }, async () => {
    const found = [];
    for (const item of manifest.images) {
      const dets = await detect(key, item.file);
      const best = dets.filter((d) => d.score >= THRESHOLD).sort((a, b) => b.score - a.score)[0];
      if (!item.phone) {
        assert.equal(best, undefined, `${item.file}: false phone at ${best && Math.round(best.score * 100)}%`);
        continue;
      }
      const hit = dets.find((d) => d.score >= THRESHOLD && iou(d.box, item.box) >= 0.5);
      found.push({ file: item.file, share: item.phoneShare, score: hit ? Math.round(hit.score * 100) / 100 : null, iou: hit ? Math.round(iou(hit.box, item.box) * 100) / 100 : null });
    }
    console.log(`${MODELS[key].name}:`, JSON.stringify(found));
    const hits = found.filter((f) => f.score !== null);
    if (key === 'yolox-s') assert.equal(hits.length, found.length, 'YOLOX-S (default) must find all four test phones, including the one covering under 1 % of the picture');
    else assert.ok(hits.length >= 2, 'YOLOX-Tiny finds at least the larger phones');
    for (const h of hits) assert.ok(h.iou >= 0.5, `${h.file}: box misplaced`);
  });
}
