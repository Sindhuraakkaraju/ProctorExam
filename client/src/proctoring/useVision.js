// Camera-based proctoring signals using real in-browser models (@vladmandic/human):
//  - BlazeFace face detector  -> face presence (NO_FACE) and face count (MULTIPLE_FACES)
//  - FaceMesh landmarks       -> head direction (yaw/pitch)              → LOOKING_AWAY
//  - Iris landmarks           -> eye-gaze direction (iris between corners) → GAZE_AWAY,
//                                REPEATED_LOOKING_AWAY; blink detection from the eyelids
// Head and eye directions are compared with the student's CALIBRATION baseline, recorded
// before the exam while they look at the screen. Phone detection is a separate model
// (YOLOX-Tiny) in usePhoneDetection.js.
//
// Frames are processed locally in the browser; no images or video are uploaded or stored.
// A normal webcam sees the eyes at low resolution, so gaze is approximate: events require a
// sustained condition (see signals.js) and are risk indicators for faculty review, not proof.
import { useCallback, useEffect, useRef, useState } from 'react';
import { CALIBRATION_TARGETS, computeBaseline, createGazeTracker, createSignalTracker, eyeMetrics, faceRules, observe } from './signals.js';

const MODEL_BASE = '/models/';

// Which TensorFlow.js backend runs the face models. WebGL (the GPU) is fastest when the
// computer has GPU acceleration. When the browser only has a SOFTWARE WebGL renderer (no GPU,
// or GPU acceleration switched off — SwiftShader, llvmpipe, Microsoft Basic Render), WebGL is
// emulated on the processor and is several times slower than the WebAssembly backend, so
// that backend is used instead. Both run the same models with the same results.
// Diagnostics override: localStorage "proctorexam_face_backend" = "webgl" | "wasm".
const SOFTWARE_GL = /swiftshader|llvmpipe|softpipe|software|basic render/i;
let chosenBackend = null;
export function faceBackend() {
  if (chosenBackend) return chosenBackend;
  let forced = null;
  try { forced = localStorage.getItem('proctorexam_face_backend'); } catch { /* storage unavailable */ }
  if (forced === 'webgl' || forced === 'wasm') return (chosenBackend = { backend: forced, reason: 'set on this computer' });
  let renderer = '';
  try {
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl2') || c.getContext('webgl');
    if (gl) {
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      renderer = String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    }
  } catch { renderer = ''; }
  if (!renderer) return (chosenBackend = { backend: 'wasm', reason: 'WebGL is not available' });
  if (SOFTWARE_GL.test(renderer)) return (chosenBackend = { backend: 'wasm', reason: `software graphics (${renderer.slice(0, 60)})` });
  return (chosenBackend = { backend: 'webgl', reason: 'GPU' });
}
// The WebAssembly files are copied to /tfjs-wasm/ by `npm run dev` / `npm run build`
// (client/scripts/copy-ort.mjs). If they are missing (packages not reinstalled), WebGL is used.
export async function ensureBackend() {
  if (faceBackend().backend !== 'wasm') return chosenBackend;
  try {
    const r = await fetch('/tfjs-wasm/tfjs-backend-wasm-simd.wasm', { method: 'HEAD' });
    if (r.ok && !(r.headers.get('content-type') || '').includes('text/html')) return chosenBackend;
  } catch { /* fall through */ }
  console.warn('[vision] /tfjs-wasm/ files are missing (run "npm run install:all"); using WebGL for the face models');
  chosenBackend = { backend: 'webgl', reason: 'WebAssembly files missing' };
  return chosenBackend;
}

// The multi-threaded WebAssembly build's worker script does not survive bundling (it fails
// with "e is not defined"), so the single-threaded SIMD build is used.
export function prepareBackend(human) {
  if (faceBackend().backend === 'wasm') { try { human.tf.env().set('WASM_HAS_MULTITHREAD_SUPPORT', false); } catch { /* older TF.js */ } }
}
export const backendConfig = (base = '') => (faceBackend().backend === 'wasm' ? { backend: 'wasm', wasmPath: `${base}/tfjs-wasm/` } : { backend: 'webgl' });
const LOAD_TIMEOUT_MS = 90000;

// Loaded detectors are kept for the whole page session and shared by every exam page:
// disposing them (and the TensorFlow.js variables) when one exam page closed left the shared
// TensorFlow.js engine unusable, so the NEXT exam opened in the same browser tab could never
// load the models again ("Cannot read properties of undefined (reading 'backend')") and its
// calibration never started. Reusing the loaded models also makes the next exam start faster.
const detectors = new Map(); // settings key -> Promise<Human>
function getDetector(v) {
  const key = JSON.stringify([v.gazeDetection !== false, v.headTurnDetection !== false, Math.min(0.3, v.minFaceConfidence)]);
  if (!detectors.has(key)) detectors.set(key, createDetector(v).catch((err) => { detectors.delete(key); throw err; }));
  return detectors.get(key);
}

// Human configuration shared by the worker and the page-thread detector.
function humanConfig(v, base) {
  const gaze = v.gazeDetection !== false;
  return {
    modelBasePath: `${base}/models/`,
    ...backendConfig(base),
    warmup: 'none',
    cacheSensitivity: 0, // always run the models; skipping frames could hide changes
    debug: false,
    filter: { enabled: false },
    face: {
      enabled: true,
      detector: { enabled: true, modelPath: 'blazeface.json', maxDetected: 5, minConfidence: Math.min(0.3, v.minFaceConfidence), rotation: false, return: false },
      mesh: { enabled: v.headTurnDetection !== false || gaze, modelPath: 'facemesh.json' },
      iris: { enabled: gaze, modelPath: 'iris.json' },
      // Face descriptors (FaceRes) + anti-spoofing + liveness: only for recognising
      // authorized faculty / the student's identity, switched on per frame when needed.
      description: { enabled: false, modelPath: 'faceres.json' }, emotion: { enabled: false },
      antispoof: { enabled: false, modelPath: 'antispoof.json' }, liveness: { enabled: false, modelPath: 'liveness.json' }, attention: { enabled: false },
    },
    body: { enabled: false }, hand: { enabled: false }, gesture: { enabled: false }, segmentation: { enabled: false },
    object: { enabled: false },
  };
}
const neededModels = (v) => {
  const gaze = v.gazeDetection !== false;
  return [['blazeface', true], ['facemesh', v.headTurnDetection !== false || gaze], ['iris', gaze]].filter(([, on]) => on).map(([n]) => n);
};
// Human logs (instead of rejecting) when a model file cannot be loaded; a detector without its
// models would then fail on every frame. Verify that every model the exam needs is loaded.
function assertLoaded(v, loadedList) {
  const loaded = (loadedList || []).join(' ');
  const missing = neededModels(v).filter((n) => !loaded.includes(n));
  if (missing.length) throw new Error(`model file(s) not loaded: ${missing.join(', ')}`);
}

const DETECT_OPTS = (recognize) => ({ face: { description: { enabled: recognize }, antispoof: { enabled: recognize }, liveness: { enabled: recognize } } });

// Detector interface: { mode, detect(video, padFraction, recognize) -> Promise<{ face: [...] }> }.
// The frame is padded by `padFraction` of its size on every side (grey), as before.
async function createDetector(v) {
  await ensureBackend();
  // Fail fast with a clear message when a model file cannot be downloaded (Human itself would
  // wait without ever finishing; the overall LOAD_TIMEOUT_MS is the last resort).
  await Promise.all(neededModels(v).map(async (n) => {
    const f = `${n}.json`;
    let r;
    try { r = await fetch(`${MODEL_BASE}${f}`, { cache: 'force-cache' }); } catch { throw new Error(`model file ${f} could not be downloaded — check the connection`); }
    if (!r.ok) throw new Error(`model file ${f} is missing on the server (${r.status})`);
  }));
  // Preferred: the models run in a Web Worker, so face analysis never blocks the exam page.
  // Browsers without module workers / OffscreenCanvas use the page thread as before.
  if (typeof Worker !== 'undefined' && typeof OffscreenCanvas !== 'undefined' && typeof createImageBitmap === 'function') {
    try { return await createWorkerDetector(v); } catch (err) { console.warn(`[vision] face models in a worker failed (${err.message}); using the page thread`); }
  }
  return createPageDetector(v);
}

async function createWorkerDetector(v) {
  const worker = new Worker(new URL('./faceWorker.js', import.meta.url), { type: 'module' });
  const pending = new Map();
  let seq = 0;
  let readyResolve, readyReject;
  const ready = new Promise((res, rej) => { readyResolve = res; readyReject = rej; });
  worker.onmessage = ({ data }) => {
    if (data.type === 'ready') return readyResolve(data.loaded);
    if (data.type === 'error' && data.id === undefined) return readyReject(new Error(data.message));
    const p = pending.get(data.id);
    if (!p) return;
    pending.delete(data.id);
    if (data.type === 'error') p.reject(new Error(data.message)); else p.resolve(data);
  };
  worker.onerror = (e) => { readyReject(new Error(e.message || 'worker failed to start')); for (const p of pending.values()) p.reject(new Error('face worker stopped')); pending.clear(); };
  worker.postMessage({ type: 'load', config: humanConfig(v, location.origin), multithread: false });
  let timer;
  try {
    const loaded = await Promise.race([ready, new Promise((_, rej) => { timer = setTimeout(() => rej(new Error('timed out')), LOAD_TIMEOUT_MS - 5000); })]);
    assertLoaded(v, loaded);
  } catch (err) {
    worker.terminate();
    throw err;
  } finally { clearTimeout(timer); }
  return {
    mode: 'worker',
    async detect(video, frac, recognize = false) {
      const bitmap = await createImageBitmap(video);
      const id = (seq += 1);
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        worker.postMessage({ type: 'detect', id, bitmap, frac, recognize }, [bitmap]);
      });
    },
  };
}

let padCanvas = null;
function padFrame(video, frac) {
  const w = video.videoWidth, h = video.videoHeight;
  if (!w || !h) return video;
  const m = Math.round(Math.max(w, h) * frac);
  const c = padCanvas || (padCanvas = document.createElement('canvas'));
  if (c.width !== w + 2 * m || c.height !== h + 2 * m) { c.width = w + 2 * m; c.height = h + 2 * m; }
  const ctx = c.getContext('2d');
  ctx.fillStyle = 'rgb(128,128,128)';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(video, m, m, w, h);
  return c;
}

async function createPageDetector(v) {
  const { Human } = await import('@vladmandic/human');
  const human = new Human(humanConfig(v, ''));
  prepareBackend(human);
  await human.load();
  await human.tf.ready();
  assertLoaded(v, human.models.loaded?.());
  return { mode: 'page', detect: (video, frac, recognize = false) => human.detect(padFrame(video, frac), DETECT_OPTS(recognize)) };
}

// One detection → the per-frame reading used by calibration and tracking.
function reading(r, v) {
  const faces = r.face.map((f) => ({ score: f.score, yaw: f.rotation?.angle?.yaw ?? null, pitch: f.rotation?.angle?.pitch ?? null, mesh: f.mesh }));
  const confident = faces.filter((f) => f.score >= v.minFaceConfidence);
  const f = confident.length === 1 ? confident[0] : null;
  return {
    faces,
    frame: { faces: confident.length, faceScore: f?.score, yaw: f?.yaw ?? null, pitch: f?.pitch ?? null, eyes: f ? eyeMetrics(f.mesh) : null },
  };
}

async function attachVideo(stream) {
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.srcObject = new MediaStream(stream.getVideoTracks());
  await video.play().catch(() => {});
  // Count camera frames as they arrive, so the monitoring loop never analyses the same frame
  // twice (requestVideoFrameCallback; browsers without it simply skip this optimisation).
  video.frameSeq = 0;
  if (typeof video.requestVideoFrameCallback === 'function') {
    const onFrame = () => { video.frameSeq += 1; video.frameSeqLive = true; if (video.srcObject) video.requestVideoFrameCallback(onFrame); };
    video.requestVideoFrameCallback(onFrame);
  }
  return video;
}

// Monitoring cadence. The face models are analysed as often as this device allows instead of
// once a second: the next frame starts PACE_GAP_RATIO × the last analysis time after the previous
// one (≈ 60 % of one core at most; the UI keeps the rest), never sooner than MIN_GAP_MS and never
// later than the exam's intervalMs. A faster cadence detects the START and END of a condition
// sooner; every rule still needs the same number of seconds (faceMissingSeconds, …), so the
// thresholds — and with them the false-positive behaviour — are unchanged.
export const MIN_GAP_MS = 100;
export const PACE_GAP_RATIO = 0.65;
export const nextDelay = (elapsedMs, intervalMs) => Math.min(Math.max(MIN_GAP_MS, elapsedMs * PACE_GAP_RATIO), Math.max(MIN_GAP_MS, intervalMs - elapsedMs));

export function useVision() {
  const [status, setStatus] = useState('off'); // off | loading | ready | calibrating | active | paused | unavailable
  const [error, setError] = useState(null);
  const [last, setLast] = useState(null); // { faces, state, ms, at }
  const humanRef = useRef(null);
  const loadingRef = useRef(null);
  const videoRef = useRef(null);
  const runRef = useRef(0); // generation counter; incrementing stops a running loop
  const inflightRef = useRef(null); // promise of a detection currently running

  const halt = () => {
    runRef.current += 1; // stops the running loop
    if (videoRef.current) {
      videoRef.current.pause();
      videoRef.current.srcObject = null;
      videoRef.current = null;
    }
  };

  // Loads (once) the face / mesh / iris models. Returns the detector or null if this device
  // cannot run them (the exam can still be taken; browser-level checks continue).
  const load = useCallback(async (settings) => {
    if (humanRef.current) return humanRef.current;
    if (!loadingRef.current) {
      setStatus('loading');
      setError(null);
      // Model initialization is bounded: a device that cannot compile the models within
      // LOAD_TIMEOUT_MS gets a clear error (and may retry) instead of waiting forever.
      let timer;
      const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('loading the face models took too long')), LOAD_TIMEOUT_MS); });
      const created = getDetector(settings);
      loadingRef.current = Promise.race([created, timeout])
        .then((h) => { clearTimeout(timer); humanRef.current = h; setStatus('ready'); return h; })
        .catch((err) => {
          clearTimeout(timer);
          setError(`Camera checks could not be loaded on this device (${err.message}).`); setStatus('unavailable'); loadingRef.current = null; return null;
        });
    }
    return loadingRef.current;
  }, []);

  // `recognize` turns the descriptor / anti-spoofing / liveness models on for this frame only.
  // Every frame is drawn onto a canvas with a grey margin before detection. The face
  // detector misses or mis-boxes faces that touch the picture edge — e.g. a second person
  // standing behind the student with the top of the head out of frame (measured: 1 face
  // found instead of 2 without a margin; 2 with 10 %). Recognition frames use 25 %, which
  // also restores the descriptor of an edge face (similarity 0.57 → 0.73 for the same
  // person). Pixel scale is unchanged, so eye width, head pose and gaze are not affected.
  // One analysis at a time (calibration, readiness check and monitoring share the detector).
  const detect = async (detector, video, recognize = false) => {
    inflightRef.current = detector.detect(video, recognize ? 0.25 : 0.1, recognize);
    return inflightRef.current.finally(() => { inflightRef.current = null; });
  };

  // Calibration: the student follows a dot to the centre and the four screen edges
  // (`calibrationSeconds` in total). Frames are tagged with the dot position; the first
  // 400 ms after each move are skipped while the eyes settle. Returns computeBaseline().
  const calibrate = useCallback(async (stream, settings, onProgress = () => {}) => {
    halt();
    closeProbe();
    const gen = runRef.current;
    if (!stream?.getVideoTracks().length) return { ok: false, reason: 'The camera is not active.' };
    const human = await load(settings);
    if (!human) return { ok: false, unavailable: true, reason: 'Camera checks are not available on this device.' };
    if (inflightRef.current) await inflightRef.current.catch(() => {});
    const video = await attachVideo(stream);
    videoRef.current = video;
    setStatus('calibrating');
    const frames = [];
    const total = Math.max(3, settings.calibrationSeconds || 7) * 1000;
    const targets = settings.gazeDetection === false ? ['center'] : CALIBRATION_TARGETS;
    const slot = total / (targets.length + 1); // the centre gets two slots
    const plan = targets.flatMap((t, i) => (i === 0 ? [t, t] : [t]));
    // Warm-up: the first inference on a device compiles the models and can take seconds.
    // It is not timed, so slow devices still get the full calibration window.
    for (let i = 0; i < 50 && video.readyState < 2 && gen === runRef.current; i += 1) await new Promise((r) => setTimeout(r, 100));
    try { await detect(human, video); } catch { /* measured below */ }
    // Each dot stays at least `slot` ms AND until enough settled frames were measured there,
    // so slow devices (a few frames per second) are not failed for lack of samples. Capped
    // at 4× the normal duration.
    const minPerSlot = 2;
    const t0 = performance.now();
    let idx = 0;
    let slotStart = t0;
    let inSlot = 0;
    const trackLive = () => stream.getVideoTracks().some((t) => t.readyState === 'live');
    let lostStream = false;
    while (idx < plan.length && gen === runRef.current && performance.now() - t0 < total * 4) {
      if (!trackLive()) { lostStream = true; break; } // camera disconnected during calibration
      const now = performance.now();
      if (now - slotStart >= slot && inSlot >= minPerSlot) {
        idx += 1; slotStart = now;
        if (!(idx === 1 && plan[0] === plan[1])) inSlot = 0;
        else inSlot = minPerSlot; // the second centre slot continues the first
        if (idx >= plan.length) break;
      }
      const target = plan[idx];
      const settled = now - slotStart > 400 || (idx === 1 && plan[0] === plan[1]);
      onProgress(Math.min(1, (idx + Math.min(1, (now - slotStart) / slot)) / plan.length), target);
      if (video.readyState >= 2 && settled) {
        try {
          const { frame } = reading(await detect(human, video), settings);
          frames.push({ ...frame, target });
          inSlot += 1;
        } catch { /* one failed frame */ }
      }
      await new Promise((r) => setTimeout(r, 120));
    }
    halt();
    setStatus('ready');
    if (gen + 1 !== runRef.current) return { ok: false, reason: 'Calibration was interrupted.' };
    if (lostStream) return { ok: false, reason: 'The camera stopped during calibration. Check the camera connection, allow the camera again and recalibrate.' };
    if (idx < plan.length) return { ok: false, timeout: true, reason: 'Calibration timed out: not enough camera frames could be measured. Close other programs using the camera or the processor and try again.' };
    return computeBaseline(frames, { minEyeWidthPx: settings.minEyeWidthPx ?? 0, compensation: settings.gazeHeadCompensation });
  }, [load]);

  // Pre-calibration readiness check (one frame): face count, face position / size, head
  // direction and lighting, measured with the same models. Runs only while nothing else
  // (calibration, exam monitoring) uses the detector, and never produces proctoring events.
  const probeRef = useRef(null); // { stream, video }
  const statusRef = useRef(status);
  statusRef.current = status;
  const closeProbe = () => {
    if (probeRef.current) { probeRef.current.video.pause(); probeRef.current.video.srcObject = null; probeRef.current = null; }
  };
  // { recognize: true } also returns the face descriptor + anti-spoofing / liveness scores of
  // a single face (pre-exam identity check); descriptors are sent to the server, never stored.
  const probe = useCallback(async (stream, settings, { recognize = false } = {}) => {
    if (!stream?.getVideoTracks().some((t) => t.readyState === 'live')) return { stream: false };
    const human = await load(settings);
    if (!human) return { stream: true, model: false };
    if (['calibrating', 'active'].includes(statusRef.current) || inflightRef.current) return null; // busy: skip this tick
    const gen = runRef.current;
    if (probeRef.current?.stream !== stream) { closeProbe(); probeRef.current = { stream, video: await attachVideo(stream) }; }
    const video = probeRef.current.video;
    if (video.readyState < 2 || !video.videoWidth) return { stream: true, model: true, frames: false };
    const r = await detect(human, video, recognize);
    if (gen !== runRef.current) return null;
    const conf = r.face.filter((f) => f.score >= settings.minFaceConfidence);
    const w = video.videoWidth, h = video.videoHeight;
    const m = Math.round(Math.max(w, h) * (recognize ? 0.25 : 0.1)); // detect() pads the frame
    const f = conf.length === 1 ? conf[0] : null;
    const c = document.createElement('canvas');
    c.width = 64; c.height = 48;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(video, 0, 0, 64, 48);
    const d = ctx.getImageData(0, 0, 64, 48).data;
    let sum = 0;
    for (let i = 0; i < d.length; i += 4) sum += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
    const out = {
      stream: true, model: true, frames: true, faces: conf.length, width: w, height: h, brightness: sum / (d.length / 4),
      face: f ? { cx: (f.box[0] - m + f.box[2] / 2) / w, cy: (f.box[1] - m + f.box[3] / 2) / h, size: f.box[2] / w, yaw: f.rotation?.angle?.yaw ?? null, pitch: f.rotation?.angle?.pitch ?? null, score: f.score } : null,
      at: Date.now(),
    };
    if (recognize && f?.embedding?.length === 1024) out.sample = { descriptor: Array.from(f.embedding, (x) => Math.round(x * 1e5) / 1e5), score: f.score, real: f.real ?? 0, live: f.live ?? 0 };
    setLast({ faces: conf.length, state: 'probe', at: out.at, probe: true });
    return out;
  }, [load]);

  // Final cleanup (exam submitted / page left): stop the loop and release the camera video.
  // The loaded models stay cached for the page session (see getDetector).
  const stop = useCallback(() => {
    halt();
    closeProbe();
    humanRef.current = null;
    loadingRef.current = null;
    setStatus('off');
    setLast(null);
  }, []);

  // stream: live camera MediaStream; settings: exam vision settings; onEvent: logger;
  // baseline: calibration result. Calling start() again (camera re-enabled) re-uses the
  // loaded models and a fresh tracker, so time while the camera was off is never counted.
  // recognition: { onFaces(faces), minFaces } — when given, frames with at least minFaces
  // faces (2 in an exam: only when someone else appears) also yield face descriptors, which
  // are passed to onFaces for server-side matching. Descriptors are never stored here.
  const start = useCallback(async (stream, settings, onEvent, baseline = {}, recognition = null) => {
    halt();
    closeProbe();
    const gen = runRef.current;
    if (!settings?.enabled) return setStatus('off');
    if (!stream?.getVideoTracks().length) {
      setError('Camera is not active, so camera-based checks are not running.');
      return setStatus('unavailable');
    }
    setError(null);
    const human = await load(settings);
    if (!human || gen !== runRef.current) return;
    if (inflightRef.current) await inflightRef.current.catch(() => {});
    if (gen !== runRef.current) return;
    const video = await attachVideo(stream);
    videoRef.current = video;
    const faceTracker = createSignalTracker(faceRules(settings), { cooldownSeconds: 20 });
    const gazeTracker = createGazeTracker(settings, baseline?.ok ? baseline : { gaze: false });
    setStatus('active');

    let lastFaces = 0;
    let identityAt = Date.now() - (recognition?.identity?.firstAfterMs ?? 0);
    let lastSeq = -1;
    let shown = { at: 0, key: '' }; // last values published to the UI (see below)
    const loop = async () => {
      if (gen !== runRef.current || !humanRef.current) return;
      // Same camera frame as last time (camera slower than the analysis): wait for a new one.
      if (video.frameSeqLive && video.frameSeq === lastSeq) { setTimeout(loop, 30); return; }
      lastSeq = video.frameSeq;
      const t0 = performance.now();
      const live = video.srcObject?.getVideoTracks().some((t) => t.readyState === 'live');
      if (document.visibilityState === 'visible' && live && video.readyState >= 2) {
        try {
          // Identity check (student's own registration, 1:1 on the server): about once every
          // identity.everyMs while exactly one face is visible. The same frame is still used for
          // the face / head / gaze checks below (only the margin differs, not the pixel scale).
          const identityDue = Boolean(recognition?.identity) && lastFaces === 1 && Date.now() - identityAt >= recognition.identity.everyMs;
          const recognize = (Boolean(recognition?.onFaces) && lastFaces >= (recognition?.minFaces ?? 2)) || identityDue;
          const r = await detect(human, video, recognize);
          if (gen !== runRef.current) return;
          const now = Date.now();
          const { faces, frame } = reading(r, settings);
          lastFaces = r.face.filter((f) => f.score >= Math.min(0.3, settings.minFaceConfidence)).length;
          if (recognize) {
            const described = r.face.filter((f) => f.score >= settings.minFaceConfidence && f.embedding?.length === 1024)
              .map((f) => ({ descriptor: Array.from(f.embedding, (x) => Math.round(x * 1e5) / 1e5), score: f.score, real: f.real, live: f.live, box: f.box }));
            if (recognition.onFaces && described.length >= (recognition.minFaces ?? 2)) recognition.onFaces(described, now);
            if (identityDue && described.length === 1) { identityAt = now; recognition.identity.onFace(described[0], now); }
          }
          const obs = observe({ faces }, settings);
          const events = [
            ...faceTracker.update({ NO_FACE: obs.NO_FACE, MULTIPLE_FACES: obs.MULTIPLE_FACES }, now),
            ...gazeTracker.update(frame, now),
          ];
          // Events first (they drive the alerts), then the status display. The display is
          // re-rendered only when what it shows changes, or every 500 ms, so the faster
          // analysis does not re-render the exam page on every frame.
          for (const e of events) onEvent(e);
          const state = gazeTracker.state();
          const key = `${frame.faces}|${state}|${Boolean(frame.eyes?.valid)}`;
          if (key !== shown.key || now - shown.at >= 500 || events.length) {
            shown = { at: now, key };
            setLast({ faces: frame.faces, state, gaze: Boolean(frame.eyes?.valid), ms: Math.round(performance.now() - t0), at: now,
              detail: gazeTracker.detail(), box: gazeTracker.box, useGaze: gazeTracker.useGaze, faceScore: frame.faceScore, eyes: frame.eyes ? { width: frame.eyes.width, openness: frame.eyes.openness, valid: frame.eyes.valid } : null });
          }
          setStatus('active');
        } catch (err) {
          if (gen === runRef.current) setError(`Vision check failed: ${err.message}`);
        }
      } else if (gen === runRef.current) {
        setStatus(live ? 'paused' : 'unavailable');
        faceTracker.reset(); // never accumulate durations while paused or camera off
        gazeTracker.reset();
      }
      setTimeout(loop, nextDelay(performance.now() - t0, settings.intervalMs));
    };
    loop();
  }, [load]);

  useEffect(() => stop, [stop]);

  return { status, error, last, load, probe, calibrate, start, stop };
}
