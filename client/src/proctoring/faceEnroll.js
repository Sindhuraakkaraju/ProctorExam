// Face analysis for faculty enrolment (photo upload or webcam capture). Runs the same
// models as the exam (BlazeFace + FaceMesh + FaceRes descriptor + anti-spoofing +
// liveness, from /models) on one still image, in this browser. Returns the descriptor and
// quality figures; the photo itself is never uploaded — only the descriptor and a small
// face thumbnail (for the administrator's identity check) are sent.
import { backendConfig, ensureBackend, prepareBackend } from './useVision.js';

let humanPromise = null;

export function loadRecognizer() {
  if (!humanPromise) {
    humanPromise = (async () => {
      await ensureBackend();
      const { Human } = await import('@vladmandic/human');
      const human = new Human({
        modelBasePath: '/models/', ...backendConfig(), warmup: 'none', cacheSensitivity: 0, debug: false, filter: { enabled: false },
        face: {
          enabled: true,
          detector: { enabled: true, modelPath: 'blazeface.json', maxDetected: 3, minConfidence: 0.3, rotation: true, return: false },
          mesh: { enabled: true, modelPath: 'facemesh.json' }, iris: { enabled: false },
          description: { enabled: true, modelPath: 'faceres.json' },
          antispoof: { enabled: true, modelPath: 'antispoof.json' }, liveness: { enabled: true, modelPath: 'liveness.json' },
          emotion: { enabled: false }, attention: { enabled: false },
        },
        body: { enabled: false }, hand: { enabled: false }, gesture: { enabled: false }, segmentation: { enabled: false }, object: { enabled: false },
      });
      prepareBackend(human);
      await human.load();
      await human.tf.ready();
      return human;
    })().catch((err) => { humanPromise = null; throw err; });
  }
  return humanPromise;
}

export const MIN_FACE_PX = 96; // the face must be at least this wide in the photo

// source: HTMLImageElement | HTMLCanvasElement | HTMLVideoElement
// → { ok, reason?, sample?: { descriptor, score, real, live, box }, thumbnail? }
export async function analyzeFace(source) {
  const human = await loadRecognizer();
  // Same 25 % margin as in exams, so a face near the photo edge is measured correctly.
  const sw = source.videoWidth || source.naturalWidth || source.width;
  const sh = source.videoHeight || source.naturalHeight || source.height;
  const m = Math.round(Math.max(sw, sh) * 0.25);
  const pad = document.createElement('canvas');
  pad.width = sw + 2 * m; pad.height = sh + 2 * m;
  const pctx = pad.getContext('2d');
  pctx.fillStyle = 'rgb(128,128,128)';
  pctx.fillRect(0, 0, pad.width, pad.height);
  pctx.drawImage(source, m, m, sw, sh);
  const r = await human.detect(pad);
  const faces = r.face.filter((f) => f.score >= 0.5);
  if (!faces.length) return { ok: false, reason: 'No face found. Use a clear, well-lit photo of your face, looking at the camera.' };
  if (faces.length > 1) return { ok: false, reason: 'More than one face in this photo. Use a photo of you alone.' };
  const f = faces[0];
  const [px, py, w, h] = f.box;
  const x = px - m, y = py - m; // back to the original photo's coordinates
  if (w < MIN_FACE_PX) return { ok: false, reason: `The face is too small in this photo (${Math.round(w)} px wide; at least ${MIN_FACE_PX} px is needed). Move closer or use a larger photo.` };
  if (f.score < 0.8) return { ok: false, reason: 'The face is not clear enough (blurred, dark or turned away). Try another photo.' };
  if (!f.embedding || f.embedding.length !== 1024) return { ok: false, reason: 'The face could not be measured. Try another photo.' };
  return {
    ok: true,
    sample: { descriptor: Array.from(f.embedding, (v) => Math.round(v * 1e5) / 1e5), score: f.score, real: f.real ?? 0, live: f.live ?? 0, box: [x, y, w, h] },
    thumbnail: faceThumbnail(source, [x, y, w, h]),
  };
}

// Square crop around the face with a margin, 160×160 JPEG (small: only for the
// administrator to confirm who is enrolled).
export function faceThumbnail(source, [x, y, w, h], size = 160) {
  const sw = source.videoWidth || source.naturalWidth || source.width;
  const sh = source.videoHeight || source.naturalHeight || source.height;
  const side = Math.min(Math.max(w, h) * 1.6, sw, sh);
  const cx = x + w / 2, cy = y + h / 2;
  const sx = Math.max(0, Math.min(sw - side, cx - side / 2)), sy = Math.max(0, Math.min(sh - side, cy - side / 2));
  const c = document.createElement('canvas');
  c.width = size; c.height = size;
  c.getContext('2d').drawImage(source, sx, sy, side, side, 0, 0, size, size);
  return c.toDataURL('image/jpeg', 0.82);
}

export function fileToImage(file) {
  return new Promise((resolve, reject) => {
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) return reject(new Error('Choose a JPEG, PNG or WebP photo.'));
    if (file.size > 8 * 1024 * 1024) return reject(new Error('The photo is larger than 8 MB.'));
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('This file could not be opened as an image.')); };
    img.src = url;
  });
}

// ---------- student face registration (live webcam only) ----------
export function frameBrightness(source) {
  const c = document.createElement('canvas');
  c.width = 64; c.height = 48;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(source, 0, 0, 64, 48);
  const d = ctx.getImageData(0, 0, 64, 48).data;
  let sum = 0;
  for (let i = 0; i < d.length; i += 4) sum += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
  return sum / (d.length / 4);
}

// One LIVE video frame → quality checks + descriptor. Same models as analyzeFace, plus the
// checks a registration needs: exactly one face, lighting, face centred, size, head facing the
// camera, and the anti-spoofing / liveness scores.
// → { ok, checks: [{key,label,ok,text}], reason?, sample?, thumbnail? }
export async function analyzeLiveFrame(video) {
  if (!video?.videoWidth || video.readyState < 2) return { ok: false, reason: 'The camera picture is not ready yet.', checks: [] };
  const brightness = frameBrightness(video);
  const r = await analyzeFaceDetailed(video);
  const checks = [];
  const add = (key, label, ok, text) => checks.push({ key, label, ok, text });
  add('light', 'Lighting', brightness >= 60 && brightness <= 220, brightness < 60 ? `Too dark (${Math.round(brightness)}/255) — add light in front of you` : brightness > 220 ? `Too bright (${Math.round(brightness)}/255)` : `Good (${Math.round(brightness)}/255)`);
  add('one', 'Exactly one face', r.faces === 1, r.faces === 0 ? 'No face detected' : r.faces > 1 ? `${r.faces} faces — only you may be in view` : 'One face');
  if (r.faces === 1) {
    const [x, y, w, h] = r.box;
    const cx = (x + w / 2) / video.videoWidth, cy = (y + h / 2) / video.videoHeight;
    add('centre', 'Face centred', cx > 0.3 && cx < 0.7 && cy > 0.25 && cy < 0.75, cx > 0.3 && cx < 0.7 && cy > 0.25 && cy < 0.75 ? 'Centred' : 'Move so your face is in the middle of the picture');
    add('size', 'Distance', w >= MIN_FACE_PX && w / video.videoWidth <= 0.75, w < MIN_FACE_PX ? 'Too far — move closer' : w / video.videoWidth > 0.75 ? 'Too close — move back' : 'Good');
    const yaw = Math.abs((r.yaw ?? 0) * 57.3), pitch = Math.abs((r.pitch ?? 0) * 57.3);
    add('align', 'Facing the camera', yaw <= 15 && pitch <= 20, yaw <= 15 && pitch <= 20 ? 'Aligned' : 'Look straight at the camera');
    add('clear', 'Clear face', r.score >= 0.8 && Boolean(r.embedding), r.score >= 0.8 ? 'Clear' : 'Not clear — improve lighting, remove anything covering your face');
    add('live', 'Live-face check', (r.real ?? 0) >= 0.5 && (r.live ?? 0) >= 0.5, (r.real ?? 0) >= 0.5 && (r.live ?? 0) >= 0.5 ? 'Passed' : 'Did not pass — the picture may look like a photo or a screen');
  }
  const failed = checks.find((c) => !c.ok);
  if (failed) return { ok: false, reason: `${failed.label}: ${failed.text}`, checks, brightness };
  return {
    ok: true, checks, brightness,
    sample: { descriptor: Array.from(r.embedding, (v) => Math.round(v * 1e5) / 1e5), score: r.score, real: r.real ?? 0, live: r.live ?? 0, brightness: Math.round(brightness) },
    thumbnail: faceThumbnail(video, r.box),
  };
}

async function analyzeFaceDetailed(source) {
  const human = await loadRecognizer();
  const sw = source.videoWidth || source.naturalWidth || source.width;
  const sh = source.videoHeight || source.naturalHeight || source.height;
  const m = Math.round(Math.max(sw, sh) * 0.25);
  const pad = document.createElement('canvas');
  pad.width = sw + 2 * m; pad.height = sh + 2 * m;
  const pctx = pad.getContext('2d');
  pctx.fillStyle = 'rgb(128,128,128)';
  pctx.fillRect(0, 0, pad.width, pad.height);
  pctx.drawImage(source, m, m, sw, sh);
  const res = await human.detect(pad);
  const faces = res.face.filter((f) => f.score >= 0.5);
  if (faces.length !== 1) return { faces: faces.length };
  const f = faces[0];
  const [px, py, w, h] = f.box;
  return {
    faces: 1, box: [px - m, py - m, w, h], score: f.score, real: f.real, live: f.live,
    yaw: f.rotation?.angle?.yaw, pitch: f.rotation?.angle?.pitch,
    embedding: f.embedding?.length === 1024 ? f.embedding : null,
  };
}
