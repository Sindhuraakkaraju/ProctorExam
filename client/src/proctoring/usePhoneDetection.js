// Real mobile-phone detection on webcam frames with YOLOX-S (default) or YOLOX-Tiny (COCO
// class 67 "cell phone"), running in a Web Worker via ONNX Runtime Web (WebAssembly).
//
// Flow: video frame -> letterboxed square canvas (640 or 416) -> worker inference -> phone boxes.
// A PHONE_DETECTED event is emitted only when a phone is seen with confidence ≥
// minPhoneConfidence in at least `phoneHits` of the last `phoneWindow` rounds AND that
// condition persists for `phoneSeconds` (see signals.js). One event per episode, 20 s
// cooldown. Frames never leave the device. A detection is a review signal, not proof.
import { useCallback, useEffect, useRef, useState } from 'react';
import { brightness, letterbox, modelFor } from './yolox.js';
import { createSignalTracker } from './signals.js';

const DARK_MEAN = 35; // below this mean luma the image is too dark for reliable detection
const BLOCKED_STD = 6; // nearly uniform image: lens covered or camera blocked
const SLOW_MS = 2500; // median YOLOX-S inference slower than this → use YOLOX-Tiny
const PHONE_MIN_GAP_MS = 150;

// Draws `source` (video/image) letterboxed onto a size×size canvas, padded with gray 114,
// exactly like YOLOX preprocessing. Returns { pixels, r, light }.
export function captureFrame(source, canvas, INPUT_SIZE = 640) {
  const sw = source.videoWidth || source.naturalWidth || source.width;
  const sh = source.videoHeight || source.naturalHeight || source.height;
  if (!sw || !sh) return null;
  const { r, w, h } = letterbox(sw, sh, INPUT_SIZE);
  canvas.width = INPUT_SIZE;
  canvas.height = INPUT_SIZE;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = 'rgb(114,114,114)';
  ctx.fillRect(0, 0, INPUT_SIZE, INPUT_SIZE);
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(source, 0, 0, w, h);
  const data = ctx.getImageData(0, 0, INPUT_SIZE, INPUT_SIZE).data;
  const content = ctx.getImageData(0, 0, w, h).data;
  return { pixels: data.buffer, r, light: brightness(content, w, h) };
}

export function usePhoneDetection() {
  const [status, setStatus] = useState('off'); // off | loading | active | paused | unavailable
  const [info, setInfo] = useState(null); // verified model info from the worker
  const [error, setError] = useState(null);
  const [last, setLast] = useState(null); // { phone: bool, confidence, ms, lighting }
  const [note, setNote] = useState(null); // e.g. switched to the faster model on a slow computer
  const workerRef = useRef(null);
  const genRef = useRef(0);
  const pendingRef = useRef(new Map());

  const call = (msg, transfer) => new Promise((resolve, reject) => {
    const w = workerRef.current;
    if (!w) return reject(new Error('detector stopped'));
    const id = Math.random().toString(36).slice(2);
    pendingRef.current.set(id, { resolve, reject });
    w.postMessage({ ...msg, id }, transfer || []);
  });

  // The worker with its loaded model is kept between "start" calls of one page (and can be
  // loaded in advance with preload() while the student reads the instructions), so detection
  // begins with the first exam frame instead of after a model download and initialisation.
  const loadedRef = useRef(null); // { key, worker, ready: Promise<info> }
  const terminate = () => {
    const l = loadedRef.current;
    loadedRef.current = null;
    workerRef.current = null;
    for (const p of pendingRef.current.values()) p.reject(new Error('detector stopped'));
    pendingRef.current.clear();
    if (l?.worker) {
      // Release the ONNX session, then terminate the worker (frees all model memory).
      l.worker.postMessage({ type: 'dispose' });
      setTimeout(() => l.worker.terminate(), 500);
    }
  };
  const ensureWorker = (key) => {
    if (loadedRef.current?.key === key) return loadedRef.current;
    terminate();
    const worker = new Worker(new URL('./phoneWorker.js', import.meta.url), { type: 'module' });
    let readyResolve, readyReject;
    const ready = new Promise((res, rej) => { readyResolve = res; readyReject = rej; });
    ready.catch(() => {});
    worker.onmessage = ({ data }) => {
      if (data.type === 'ready') return readyResolve(data.info);
      if (data.type === 'error' && !data.id) return readyReject(new Error(data.message));
      const p = pendingRef.current.get(data.id);
      if (!p) return;
      pendingRef.current.delete(data.id);
      if (data.type === 'error') p.reject(new Error(data.message));
      else p.resolve(data);
    };
    worker.onerror = (e) => readyReject(new Error(e.message || 'worker failed to start'));
    worker.postMessage({ type: 'load', model: key });
    loadedRef.current = { key, worker, ready };
    workerRef.current = worker;
    return loadedRef.current;
  };
  // Load the model before the exam starts (no detection runs, nothing is recorded).
  const preload = useCallback((v) => {
    if (!v?.phoneDetection || typeof Worker === 'undefined' || typeof WebAssembly !== 'object') return;
    try { ensureWorker(modelFor(fellBackRef.current && v.phoneModel !== 'yolox-tiny' ? 'yolox-tiny' : v.phoneModel).key); } catch { /* start() reports problems */ }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Stops detection; the loaded model stays ready for this page (released when it closes).
  const stop = useCallback(() => {
    genRef.current += 1;
    for (const p of pendingRef.current.values()) p.reject(new Error('detector stopped'));
    pendingRef.current.clear();
    setStatus('off');
    setLast(null);
  }, []);
  const startRef = useRef(null);
  const fellBackRef = useRef(false); // once too slow for YOLOX-S, stay on YOLOX-Tiny for this session

  // stream: live camera MediaStream; v: exam vision settings; onEvent(e) logs an event.
  const start = useCallback(async (stream, v, onEvent) => {
    stop();
    const gen = genRef.current;
    if (!v?.phoneDetection) return;
    if (!stream?.getVideoTracks().some((t) => t.readyState === 'live')) {
      setStatus('unavailable');
      return setError('Camera is not active, so phone detection is not running.');
    }
    if (typeof Worker === 'undefined' || typeof WebAssembly !== 'object') {
      setStatus('unavailable');
      return setError('This browser cannot run on-device phone detection (Web Workers/WebAssembly unavailable).');
    }
    setStatus('loading');
    setError(null);
    const model = modelFor(fellBackRef.current && v.phoneModel !== 'yolox-tiny' ? 'yolox-tiny' : v.phoneModel);
    const loaded = ensureWorker(model.key);
    let modelInfo;
    try {
      modelInfo = await loaded.ready;
    } catch (err) {
      if (gen !== genRef.current) return;
      stop();
      terminate(); // a failed load is never reused
      setStatus('unavailable');
      return setError(`Phone detection model could not be loaded (${err.message}). Other monitoring continues.`);
    }
    if (gen !== genRef.current) return;
    setInfo(modelInfo);

    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.srcObject = new MediaStream(stream.getVideoTracks());
    await video.play().catch(() => {});
    const canvas = document.createElement('canvas');
    const tracker = createSignalTracker({ PHONE_DETECTED: { minSeconds: v.phoneSeconds } }, { cooldownSeconds: 20 });
    const recent = []; // per-round phone confidence (0 when no phone)
    const timings = [];
    setStatus('active');

    // Frames are handed to the worker as ImageBitmaps and prepared there (letterbox, pixel
    // read-back, lighting), so the exam page's thread only takes a snapshot of the frame.
    const offThread = Boolean(modelInfo.offscreen) && typeof createImageBitmap === 'function';
    const loop = async () => {
      if (gen !== genRef.current) return;
      const t0 = performance.now();
      const live = video.srcObject?.getVideoTracks().some((t) => t.readyState === 'live');
      if (document.visibilityState === 'visible' && live && video.readyState >= 2) {
        let frame = null;
        let bitmap = null;
        if (offThread) { try { bitmap = await createImageBitmap(video); } catch { bitmap = null; } }
        if (!bitmap) frame = captureFrame(video, canvas, model.size);
        if (frame || bitmap) {
          try {
            const minScore = Math.min(0.25, v.minPhoneConfidence);
            const res = bitmap
              ? await call({ type: 'detect', bitmap, minScore }, [bitmap])
              : await call({ type: 'detect', pixels: frame.pixels, r: frame.r, minScore }, [frame.pixels]);
            if (gen !== genRef.current) return;
            frame = frame || { light: res.light || { mean: 128, std: 50 } };
            const best = res.dets.reduce((m, d) => Math.max(m, d.score), 0);
            recent.push(best >= v.minPhoneConfidence ? best : 0);
            while (recent.length > v.phoneWindow) recent.shift();
            const hits = recent.filter(Boolean).length;
            const lighting = frame.light.std < BLOCKED_STD ? 'blocked' : frame.light.mean < DARK_MEAN ? 'dark' : 'ok';
            const active = hits >= Math.min(v.phoneHits, v.phoneWindow);
            for (const e of tracker.update({ PHONE_DETECTED: { active, confidence: Math.max(...recent), label: 'cell phone' } }, Date.now())) onEvent({ ...e, model: model.key });
            // A computer too slow for the accurate model would check only every few seconds:
            // switch to the faster model and say so (never silently stop checking).
            timings.push(res.ms);
            if (model.key === 'yolox-s' && timings.length === 4) {
              const median = [...timings].sort((a, b) => a - b)[2];
              if (median > SLOW_MS) {
                fellBackRef.current = true;
                setNote(`This computer took about ${(median / 1000).toFixed(1)} s per phone check with YOLOX-S, so the faster YOLOX-Tiny model is used instead (it misses more distant phones).`);
                onEvent({ type: 'PHONE_MODEL_FALLBACK', medianMs: median, model: 'yolox-tiny' });
                startRef.current?.(stream, { ...v, phoneModel: 'yolox-tiny' }, onEvent);
                return;
              }
            }
            setLast({ phone: best >= v.minPhoneConfidence, confidence: best, ms: res.ms, lighting, hits,
              boxes: res.dets.filter((d) => d.score >= Math.min(0.25, v.minPhoneConfidence)).map((d) => ({ score: d.score, box: d.box })),
              frameW: video.videoWidth, frameH: video.videoHeight });
            setStatus('active');
          } catch (err) {
            if (gen === genRef.current) setError(`Phone detection error: ${err.message}`);
          }
        }
      } else if (gen === genRef.current) {
        setStatus(live ? 'paused' : 'unavailable');
        tracker.reset();
        recent.length = 0;
      }
      // Next check as soon as the worker is free (it runs on its own thread), with a short
      // pause so it never monopolises the processor; never later than phoneIntervalMs.
      const took = performance.now() - t0;
      setTimeout(loop, Math.min(Math.max(PHONE_MIN_GAP_MS, took * 0.5), Math.max(PHONE_MIN_GAP_MS, v.phoneIntervalMs - took)));
    };
    loop();
  }, [stop]); // eslint-disable-line react-hooks/exhaustive-deps
  startRef.current = start;

  useEffect(() => () => { stop(); terminate(); }, [stop]); // eslint-disable-line react-hooks/exhaustive-deps

  // An explicit model choice (Camera check page) clears the automatic fallback.
  const clearFallback = useCallback(() => { fellBackRef.current = false; setNote(null); }, []);

  return { status, info, error, last, note, start, stop, preload, clearFallback };
}
