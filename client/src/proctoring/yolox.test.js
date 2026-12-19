import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COCO_LABELS, NUM_ANCHORS, PHONE_CLASS, brightness, decode, letterbox, rgbaToTensor } from './yolox.js';

const C = 85;
const blank = () => new Float32Array(NUM_ANCHORS * C);
// anchor index for stride s at grid (gx, gy)
const anchor = (s, gx, gy) => {
  let k = 0;
  for (const st of [8, 16, 32]) {
    const g = 416 / st;
    if (st === s) return k + gy * g + gx;
    k += g * g;
  }
  throw new Error('bad stride');
};

test('label map: 80 COCO classes with "cell phone" at index 67', () => {
  assert.equal(COCO_LABELS.length, 80);
  assert.equal(PHONE_CLASS, 67);
  assert.equal(NUM_ANCHORS, 3549);
});

test('decode applies grid offsets, strides, exp() sizes and objectness × class score', () => {
  const o = blank();
  const b = anchor(16, 10, 5) * C;
  o[b] = 0.5; o[b + 1] = 0.25; o[b + 2] = Math.log(2); o[b + 3] = Math.log(3); // centre (10.5,5.25)*16, size 32×48
  o[b + 4] = 0.9; o[b + 5 + PHONE_CLASS] = 0.8; o[b + 5 + 0] = 0.3;
  const [d] = decode(o, { r: 0.5, minScore: 0.25 });
  assert.equal(d.label, 'cell phone');
  assert.ok(Math.abs(d.score - 0.72) < 1e-6);
  // centre x = 168, y = 84, w = 32, h = 48 in 416 space; divided by r = 0.5
  assert.deepEqual(d.box.map((v) => Math.round(v)), [304, 120, 368, 216]);
});

test('decode filters by score and class, and suppresses overlapping duplicates', () => {
  const o = blank();
  for (const [gx, sc] of [[3, 0.9], [4, 0.6]]) { // two overlapping phone boxes on neighbouring cells
    const b = anchor(32, gx, 2) * C;
    o[b + 2] = Math.log(4); o[b + 3] = Math.log(4); o[b + 4] = 1; o[b + 5 + PHONE_CLASS] = sc;
  }
  const weak = anchor(8, 1, 1) * C;
  o[weak + 4] = 0.3; o[weak + 5 + PHONE_CLASS] = 0.3; // 0.09 < minScore
  const person = anchor(8, 30, 30) * C;
  o[person + 4] = 0.9; o[person + 5] = 0.9;
  const phones = decode(o, { minScore: 0.25, classes: [PHONE_CLASS] });
  assert.equal(phones.length, 1, 'NMS keeps one of two overlapping boxes; class filter drops person');
  assert.ok(Math.abs(phones[0].score - 0.9) < 1e-6, 'higher-scoring box kept');
  assert.equal(decode(o, { minScore: 0.25 }).filter((d) => d.label === 'person').length, 1);
});

test('letterbox geometry and BGR CHW tensor layout', () => {
  assert.deepEqual(letterbox(640, 480), { r: 0.65, w: 416, h: 312 });
  assert.deepEqual(letterbox(480, 640), { r: 0.65, w: 312, h: 416 });
  const rgba = new Uint8ClampedArray(416 * 416 * 4);
  rgba.set([10, 20, 30, 255], 0); // pixel 0: R=10 G=20 B=30
  const t = rgbaToTensor(rgba);
  const plane = 416 * 416;
  assert.deepEqual([t[0], t[plane], t[2 * plane]], [30, 20, 10]);
});

test('brightness reports dark and uniform (blocked) frames', () => {
  const dark = new Uint8ClampedArray(64 * 64 * 4).fill(5);
  const d = brightness(dark, 64, 64);
  assert.ok(d.mean < 10 && d.std < 1);
  const noisy = new Uint8ClampedArray(64 * 64 * 4).map((_, i) => (i % 8 < 4 ? 200 : 40));
  assert.ok(brightness(noisy, 64, 64, 1).std > 20);
});

test('both bundled models are described consistently (YOLOX-S 640 → 8400 anchors, Tiny 416 → 3549)', async () => {
  const { MODELS, DEFAULT_PHONE_MODEL, anchorsFor, modelFor } = await import('./yolox.js');
  assert.equal(DEFAULT_PHONE_MODEL, 'yolox-s');
  assert.equal(anchorsFor(640), 8400);
  assert.deepEqual(MODELS['yolox-s'].outputShape, [1, 8400, 85]);
  assert.deepEqual(MODELS['yolox-tiny'].outputShape, [1, 3549, 85]);
  assert.equal(modelFor('unknown').key, 'yolox-s', 'unknown setting falls back to the default model');
  for (const m of Object.values(MODELS)) assert.match(m.sha256, /^[0-9a-f]{64}$/);
});

test('decode at 640: grid offsets use the 640 grid (80/40/20 cells)', () => {
  const C2 = 85, size = 640;
  const o = new Float32Array(8400 * C2);
  const k = 80 * 80 + 12 * 40 + 30; // stride 16, gx = 30, gy = 12
  o[k * C2] = 0.5; o[k * C2 + 1] = 0.5; o[k * C2 + 2] = 0; o[k * C2 + 3] = 0;
  o[k * C2 + 4] = 1; o[k * C2 + 5 + PHONE_CLASS] = 0.9;
  const [d] = decode(o, { r: 1, minScore: 0.25, size });
  assert.deepEqual(d.box.map((v) => Math.round(v)), [480, 192, 496, 208]); // centre (30.5, 12.5) × 16, size 16
});
