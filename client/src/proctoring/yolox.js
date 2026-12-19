// YOLOX (Megvii, Apache-2.0) pre/post-processing for the official ONNX release models.
// Pure functions (no browser APIs) shared by the detection Web Worker and the tests.
// Mirrors YOLOX demo/ONNXRuntime/onnx_inference.py: letterbox to the model's square input
// padded with 114, BGR channel order, raw 0–255 values, grid/stride decoding,
// score = objectness × class.

export const INPUT_SIZE = 416; // YOLOX-Tiny; YOLOX-S uses 640 (see MODELS)
export const NUM_CLASSES = 80;
export const STRIDES = [8, 16, 32];
export const anchorsFor = (size) => STRIDES.reduce((n, s) => n + (size / s) ** 2, 0);
export const NUM_ANCHORS = anchorsFor(INPUT_SIZE); // 3549 for 416, 8400 for 640

// COCO-80 label order used by YOLOX. Index 67 must be "cell phone".
export const COCO_LABELS = ['person', 'bicycle', 'car', 'motorcycle', 'airplane', 'bus', 'train', 'truck', 'boat', 'traffic light', 'fire hydrant', 'stop sign', 'parking meter', 'bench', 'bird', 'cat', 'dog', 'horse', 'sheep', 'cow', 'elephant', 'bear', 'zebra', 'giraffe', 'backpack', 'umbrella', 'handbag', 'tie', 'suitcase', 'frisbee', 'skis', 'snowboard', 'sports ball', 'kite', 'baseball bat', 'baseball glove', 'skateboard', 'surfboard', 'tennis racket', 'bottle', 'wine glass', 'cup', 'fork', 'knife', 'spoon', 'bowl', 'banana', 'apple', 'sandwich', 'orange', 'broccoli', 'carrot', 'hot dog', 'pizza', 'donut', 'cake', 'chair', 'couch', 'potted plant', 'bed', 'dining table', 'toilet', 'tv', 'laptop', 'mouse', 'remote', 'keyboard', 'cell phone', 'microwave', 'oven', 'toaster', 'sink', 'refrigerator', 'book', 'clock', 'vase', 'scissors', 'teddy bear', 'hair drier', 'toothbrush'];
export const PHONE_CLASS = COCO_LABELS.indexOf('cell phone');

// Official release files (https://github.com/Megvii-BaseDetection/YOLOX/releases/tag/0.1.1rc0),
// verified by SHA-256 before use. Measured on COCO val2017 (214 images with phones, 1,000
// without; see README section 10): at confidence 0.35, YOLOX-S finds the phone in 53 % of
// images (38 % when the phone covers < 1 % of the picture) vs. 36 % / 16 % for YOLOX-Tiny,
// with the same false-alarm rate (0.5 %), at about 2.3× the computation.
const model = (key, name, file, sha256, size) => ({
  key, name, url: `/models/${file}`, sha256, size,
  inputShape: [1, 3, size, size], outputShape: [1, anchorsFor(size), 5 + NUM_CLASSES],
});
export const MODELS = {
  'yolox-s': model('yolox-s', 'YOLOX-S', 'yolox_s.onnx', 'c5c2d13e59ae883e6af3b45daea64af4833a4951c92d116ec270d9ddbe998063', 640),
  'yolox-tiny': model('yolox-tiny', 'YOLOX-Tiny', 'yolox_tiny.onnx', '427cc366d34e27ff7a03e2899b5e3671425c262ea2291f88bb942bc1cc70b0f7', 416),
};
export const DEFAULT_PHONE_MODEL = 'yolox-s';
export const modelFor = (key) => MODELS[key] || MODELS[DEFAULT_PHONE_MODEL];
export const MODEL = MODELS['yolox-tiny']; // kept for existing imports

// Letterbox geometry: scale to fit, pad right/bottom (like YOLOX preproc).
export function letterbox(width, height, size = INPUT_SIZE) {
  const r = Math.min(size / width, size / height);
  return { r, w: Math.round(width * r), h: Math.round(height * r) };
}

// RGBA pixels of an already-letterboxed size×size image -> BGR CHW float32 (0–255).
export function rgbaToTensor(rgba, size = INPUT_SIZE) {
  const plane = size * size;
  const t = new Float32Array(3 * plane);
  for (let i = 0, p = 0; p < plane; p += 1, i += 4) {
    t[p] = rgba[i + 2]; // B
    t[plane + p] = rgba[i + 1]; // G
    t[2 * plane + p] = rgba[i]; // R
  }
  return t;
}

// Mean luma (0–255) and its standard deviation: used to report "too dark" / "camera blocked".
export function brightness(rgba, w, h, stride = 4) {
  let sum = 0, sq = 0, n = 0;
  for (let y = 0; y < h; y += stride) {
    for (let x = 0; x < w; x += stride) {
      const i = (y * w + x) * 4;
      const l = 0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2];
      sum += l; sq += l * l; n += 1;
    }
  }
  const mean = n ? sum / n : 0;
  return { mean, std: n ? Math.sqrt(Math.max(0, sq / n - mean * mean)) : 0 };
}

const iou = (a, b) => {
  const x1 = Math.max(a[0], b[0]), y1 = Math.max(a[1], b[1]), x2 = Math.min(a[2], b[2]), y2 = Math.min(a[3], b[3]);
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  return inter / ((a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - inter + 1e-9);
};

// Decodes the raw [1, 3549, 85] output. Boxes are returned in letterboxed-input pixels
// divided by r (i.e. original frame pixels). Per-class NMS at 0.45 IoU.
export function decode(output, { r = 1, minScore = 0.25, classes = null, size = INPUT_SIZE } = {}) {
  const C = 5 + NUM_CLASSES;
  const dets = [];
  let k = 0;
  for (const s of STRIDES) {
    const g = size / s;
    for (let gy = 0; gy < g; gy += 1) {
      for (let gx = 0; gx < g; gx += 1, k += 1) {
        const b = k * C;
        const obj = output[b + 4];
        if (obj < minScore) continue;
        let best = 0, cls = 0;
        for (let c = 0; c < NUM_CLASSES; c += 1) {
          if (classes && !classes.includes(c)) continue;
          if (output[b + 5 + c] > best) { best = output[b + 5 + c]; cls = c; }
        }
        const score = obj * best;
        if (score < minScore) continue;
        const cx = (output[b] + gx) * s, cy = (output[b + 1] + gy) * s;
        const w = Math.exp(output[b + 2]) * s, h = Math.exp(output[b + 3]) * s;
        dets.push({ cls, label: COCO_LABELS[cls], score, box: [(cx - w / 2) / r, (cy - h / 2) / r, (cx + w / 2) / r, (cy + h / 2) / r] });
      }
    }
  }
  dets.sort((a, b) => b.score - a.score);
  const keep = [];
  for (const d of dets) if (!keep.some((x) => x.cls === d.cls && iou(x.box, d.box) > 0.45)) keep.push(d);
  return keep;
}
