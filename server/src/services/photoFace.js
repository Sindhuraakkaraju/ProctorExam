// Face descriptor of a student's SAVED PROFILE PHOTO, computed on the SERVER (hall ticket).
//
// Why on the server: the profile photo is the reference the live webcam capture is compared
// with. Computing its descriptor here, from the photo stored in the database, means the
// student's browser can never supply or alter the reference. (The live capture's descriptor is
// computed in the browser, like the existing student/faculty face checks — see README.)
//
// Model: the FaceRes descriptor model of @vladmandic/human (the same model and the same 25 %
// frame padding the browser uses), run with the TensorFlow.js WebAssembly backend — pure
// JavaScript/WASM, no native build, works on Windows/macOS/Linux, in a worker thread
// (photoFaceWorker.js). Models are read from client/public/models (or FACE_MODELS_DIR). Loaded
// on first use; one photo takes ~0.1–0.3 s.
//
// The descriptor is AES-256-GCM encrypted (DATA_ENCRYPTION_KEY) in profile_photos.face_ref,
// tagged with the photo's updatedAt (face_ref_for): a new photo gets a new descriptor. It is
// never returned by any API.
import fs from 'node:fs';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { db } from '../db/index.js';
import { decryptField, encryptField } from './fieldCrypto.js';
import { parseDescriptor } from './faceRecognition.js';

const here = path.dirname(fileURLToPath(import.meta.url));

export function modelsDir() {
  const candidates = [process.env.FACE_MODELS_DIR, path.resolve(here, '../../../client/public/models'), path.resolve(here, '../../../client/dist/models')].filter(Boolean);
  return candidates.find((d) => fs.existsSync(path.join(d, 'faceres.json'))) || null;
}

// The model runs in a WORKER THREAD: face detection is CPU-heavy (~0.1–0.3 s per photo) and
// would otherwise block every other request of the server while it runs (measured: with 100
// photos being prepared at once, sign-ins took seconds). Jobs are queued to one worker; if the
// worker fails it is restarted and the pending jobs fail cleanly (status 'error').
let worker = null;
let seq = 0;
const pending = new Map(); // id -> { resolve, reject, timer }
function getWorker() {
  if (worker) return worker;
  worker = new Worker(new URL('./photoFaceWorker.js', import.meta.url), { workerData: { modelsDir: modelsDir() } });
  worker.unref(); // never keeps the process alive on its own
  worker.on('message', (m) => {
    const p = pending.get(m.id);
    if (!p) return;
    pending.delete(m.id); clearTimeout(p.timer);
    if (m.error) p.reject(Object.assign(new Error(m.error), { code: m.code }));
    else p.resolve({ ...m.result, descriptor: m.result.descriptor ? Float32Array.from(m.result.descriptor) : undefined });
  });
  const failAll = (err) => { for (const [id, p] of pending) { clearTimeout(p.timer); p.reject(err); pending.delete(id); } worker = null; };
  worker.on('error', failAll);
  worker.on('exit', (code) => { if (code !== 0) failAll(new Error(`face model worker stopped (${code})`)); else worker = null; });
  return worker;
}

// data URL → { status: 'ok'|'no_face'|'multiple_faces'|'unclear'|'unsupported', descriptor?, score?, faceWidth?, box? }
// Same preparation as the browser's recognition (25 % grey margin around the picture).
export function analyzePhoto(dataUrl) {
  return new Promise((resolve, reject) => {
    const id = (seq += 1);
    const w = getWorker();
    w.ref(); // keep the process alive while a job is running
    const done = (fn) => (v) => { if (!pending.size) w.unref(); fn(v); };
    const timer = setTimeout(() => { pending.delete(id); if (!pending.size) w.unref(); reject(new Error('face analysis timed out')); }, 120000);
    pending.set(id, { resolve: done(resolve), reject: done(reject), timer });
    w.postMessage({ id, dataUrl });
  });
}

// The reference descriptor of the user's current profile photo (computed once per photo).
// → { status: 'no_photo' | 'ok' | 'no_face' | 'multiple_faces' | 'unclear' | 'unsupported' | 'error', descriptor?, photoVersion? }
export async function profilePhotoReference(userId) {
  const row = await db().findOne('profilePhotos', { userId });
  if (!row?.data) return { status: 'no_photo' };
  const version = String(row.updatedAt || 'saved');
  if (row.faceRefFor === version && row.faceRefStatus) {
    if (row.faceRefStatus !== 'ok') return { status: row.faceRefStatus, photoVersion: version };
    try {
      const d = parseDescriptor(JSON.parse(decryptField(row.faceRef)));
      if (d) return { status: 'ok', descriptor: d, photoVersion: version };
    } catch { /* different DATA_ENCRYPTION_KEY: compute again */ }
  }
  let a;
  try { a = await analyzePhoto(row.data); } catch (err) { return { status: 'error', error: err.message, photoVersion: version }; }
  const latest = await db().findOne('profilePhotos', { _id: row._id });
  if (latest && String(latest.updatedAt || 'saved') === version && latest.faceRefFor !== version) { // not replaced or computed meanwhile
    await db().update('profilePhotos', row._id, {
      faceRefStatus: a.status, faceRefFor: version,
      faceRef: a.status === 'ok' ? encryptField(JSON.stringify(Array.from(a.descriptor, (x) => Math.round(x * 1e5) / 1e5))) : null,
    });
  }
  return { status: a.status, descriptor: a.descriptor, photoVersion: version };
}
