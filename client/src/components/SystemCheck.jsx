// Pre-exam system check: webcam, camera permission, face visibility, lighting, connection
// to the server, browser compatibility and phone-detection model availability. Every item
// is measured on this device; nothing is assumed. `onReady(ok)` reports whether the checks
// that the exam REQUIRES have passed (blocking items), so the start button can wait.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Icon } from './ui.jsx';
import { modelFor } from '../proctoring/yolox.js';

const ITEM_ICON = { webcam: Icon.camera, permission: Icon.lock, face: Icon.user, light: Icon.sun, network: Icon.wifi, browser: Icon.globe, model: Icon.cpu };

function measureBrightness(video) {
  if (!video?.videoWidth) return null;
  const c = document.createElement('canvas');
  c.width = 64; c.height = 48;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(video, 0, 0, 64, 48);
  const d = ctx.getImageData(0, 0, 64, 48).data;
  let sum = 0;
  for (let i = 0; i < d.length; i += 4) sum += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
  return sum / (d.length / 4);
}

export default function SystemCheck({ proctor, vision, calibration, exam, onReady }) {
  const v = exam.vision || {};
  const [state, setState] = useState({});
  const videoRef = useRef(null);
  const set = (k, s, text) => setState((x) => ({ ...x, [k]: { s, text } }));

  // Browser features needed by the exam.
  useEffect(() => {
    const missing = [];
    if (!navigator.mediaDevices?.getUserMedia) missing.push('camera access (getUserMedia)');
    if (typeof WebAssembly !== 'object') missing.push('WebAssembly');
    if (typeof Worker !== 'function') missing.push('Web Workers');
    if (!window.fetch || !window.Promise) missing.push('modern JavaScript');
    if (missing.length) set('browser', 'fail', `Not supported: ${missing.join(', ')}. Use a current Chrome, Edge or Firefox.`);
    else set('browser', 'ok', `Compatible${window.crossOriginIsolated ? ' · multi-threaded detection available' : ' · detection runs single-threaded'}`);
  }, []);

  // Connection: a real request to the server (round-trip time measured).
  const checkNetwork = useCallback(async () => {
    if (!navigator.onLine) return set('network', 'fail', 'This device is offline.');
    const t0 = performance.now();
    try {
      const r = await fetch('/api/health', { cache: 'no-store' });
      const ms = Math.round(performance.now() - t0);
      if (!r.ok) return set('network', 'fail', `The exam server answered with an error (${r.status}).`);
      set('network', ms > 1500 ? 'warn' : 'ok', `Connected to the exam server · ${ms} ms round trip${ms > 1500 ? ' (slow — answers still save, with a delay)' : ''}`);
    } catch { set('network', 'fail', 'Cannot reach the exam server.'); }
  }, []);
  useEffect(() => { checkNetwork(); const t = setInterval(checkNetwork, 15000); return () => clearInterval(t); }, [checkNetwork]);

  // Camera permission (Permissions API where available) and webcam stream.
  useEffect(() => {
    let cancelled = false;
    // A working camera stream proves the permission was granted.
    if (proctor.camera === 'active') { set('permission', 'ok', 'Camera permission granted'); return undefined; }
    (async () => {
      try {
        const p = await navigator.permissions?.query({ name: 'camera' });
        if (!cancelled && p) set('permission', p.state === 'granted' ? 'ok' : p.state === 'denied' ? 'fail' : 'warn', p.state === 'granted' ? 'Camera permission granted' : p.state === 'denied' ? 'Camera permission is blocked — allow it in the address bar\'s site settings' : 'The browser will ask for camera permission');
      } catch {
        if (!cancelled) set('permission', proctor.camera === 'active' ? 'ok' : 'warn', proctor.camera === 'active' ? 'Camera permission granted' : 'Permission is requested when you allow the camera');
      }
    })();
    return () => { cancelled = true; };
  }, [proctor.camera]);

  useEffect(() => {
    if (proctor.camera === 'active') {
      const track = proctor.stream?.getVideoTracks?.()[0];
      const s = track?.getSettings?.() || {};
      set('webcam', 'ok', `Webcam working${s.width ? ` · ${s.width}×${s.height}` : ''}`);
      if (state.permission?.s !== 'ok') set('permission', 'ok', 'Camera permission granted');
    } else set('webcam', proctor.camera === 'lost' ? 'fail' : 'warn', proctor.camera === 'lost' ? 'The camera stopped — check that no other app is using it' : 'Not started yet — click "Allow camera & microphone"');
  }, [proctor.camera, proctor.stream]); // eslint-disable-line react-hooks/exhaustive-deps

  // Lighting from the live picture (average brightness of a small copy of the frame).
  useEffect(() => {
    if (proctor.camera !== 'active' || !proctor.stream) { set('light', 'pending', 'Waiting for the camera'); return undefined; }
    const video = document.createElement('video');
    video.muted = true; video.playsInline = true; video.srcObject = proctor.stream;
    video.play().catch(() => {});
    videoRef.current = video;
    const tick = () => {
      const b = measureBrightness(video);
      if (b === null) return;
      if (b < 45) set('light', 'fail', `Too dark (brightness ${Math.round(b)}/255) — face a window or turn on a light`);
      else if (b < 75) set('light', 'warn', `Dim (brightness ${Math.round(b)}/255) — more light improves face and phone detection`);
      else if (b > 225) set('light', 'warn', `Very bright (${Math.round(b)}/255) — avoid a light source behind or in front of the camera`);
      else set('light', 'ok', `Good lighting (brightness ${Math.round(b)}/255)`);
    };
    const t = setInterval(tick, 1500);
    setTimeout(tick, 600);
    return () => { clearInterval(t); video.srcObject = null; };
  }, [proctor.camera, proctor.stream]);

  // Face visibility: from the face model's latest check (it runs during calibration).
  useEffect(() => {
    if (!v.enabled) return set('face', 'skip', 'Camera checks are off for this exam');
    if (vision.status === 'unavailable') return set('face', 'warn', vision.error || 'Face detection is not available on this device');
    if (calibration?.ok) return set('face', 'ok', 'Your face was visible and calibrated');
    const L = vision.last;
    if (!L) return set('face', 'pending', proctor.camera === 'active' ? 'Run the calibration below — it checks that your face is visible' : 'Waiting for the camera');
    if (L.faces === 1) set('face', 'ok', 'One face visible');
    else if (L.faces === 0) set('face', 'fail', 'No face visible — sit centred in front of the camera');
    else set('face', 'warn', `${L.faces} faces visible — only you should be in view`);
  }, [v.enabled, vision.status, vision.last, vision.error, calibration, proctor.camera]);

  // Phone-detection model: the file must be downloadable from this server.
  useEffect(() => {
    if (!v.enabled || !v.phoneDetection) { set('model', 'skip', 'Phone detection is off for this exam'); return; }
    const m = modelFor(v.phoneModel);
    fetch(m.url, { method: 'HEAD', cache: 'no-store' })
      .then((r) => set('model', r.ok ? 'ok' : 'fail', r.ok ? `${m.name} model available${r.headers.get('content-length') ? ` (${Math.round(Number(r.headers.get('content-length')) / 1048576)} MB, loaded once)` : ''}` : `The ${m.name} model file is missing on the server (${r.status})`))
      .catch(() => set('model', 'fail', 'Could not check the phone-detection model'));
  }, [v.enabled, v.phoneDetection, v.phoneModel]);

  // Blocking items: browser and server connection always; camera items when the exam
  // requires media. Lighting / face / model problems are warnings the student can fix.
  const blocking = ['browser', 'network', ...(exam.requireMedia ? ['webcam'] : [])];
  const ready = blocking.every((k) => state[k]?.s === 'ok' || state[k]?.s === 'warn');
  useEffect(() => { onReady?.(ready); }, [ready, onReady]);

  const ITEMS = [['webcam', 'Webcam'], ['permission', 'Camera permission'], ['face', 'Face visibility'], ['light', 'Lighting'], ['network', 'Internet connection'], ['browser', 'Browser compatibility'], ['model', 'Phone detection model']];
  const BADGE = { ok: ['badge-green', 'Ready'], warn: ['badge-amber', 'Check'], fail: ['badge-red', 'Problem'], pending: ['badge-gray', 'Waiting'], skip: ['badge-gray', 'Not used'] };
  return (
    <div className="check-list" aria-live="polite">
      {ITEMS.map(([k, label]) => {
        const it = state[k] || { s: 'pending', text: 'Checking…' };
        const [cls, txt] = BADGE[it.s];
        return (
          <div key={k} className={`check-item ${it.s}`}>
            <div className="ci">{ITEM_ICON[k]}</div>
            <div><b>{label}{blocking.includes(k) && <span className="xs muted"> · required</span>}</b><span className="d">{it.text}</span></div>
            <span className={`badge ${cls}`}>{txt}</span>
          </div>
        );
      })}
    </div>
  );
}
