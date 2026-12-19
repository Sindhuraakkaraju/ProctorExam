import { useEffect, useRef, useState } from 'react';
import { Card } from './ui.jsx';

// Calibration: the student looks at the dot for a few seconds; the median head direction
// and iris position become their personal "looking at the screen" baseline.
//
// Before calibration can run, a live readiness check (the same face models, one frame about
// every second) must pass: camera stream live, face models loaded, exactly one face, face
// centred, at a usable distance, facing the camera, and enough light. Every item is
// measured on this device — nothing is shown as passed unless it was measured.
const DOT_POS = { center: ['50%', '50%'], left: ['4%', '50%'], right: ['96%', '50%'], top: ['50%', '6%'], bottom: ['50%', '94%'] };

const CALIBRATION_FALLBACK_AFTER = 3; // failed attempts before the student may continue without gaze calibration
const PROBE_MS = 1000;
const DEG = 180 / Math.PI;

// Readiness from one probe reading → [{ key, label, s: ok|warn|fail|pending, text, required }]
export function readiness({ camera, streamLive, modelStatus, modelError, probe }) {
  const items = [];
  const add = (key, label, s, text, required = true) => items.push({ key, label, s, text, required });
  if (camera !== 'active' || !streamLive) {
    add('stream', 'Camera stream', camera === 'lost' ? 'fail' : 'pending', camera === 'lost' ? 'The camera stopped or was disconnected — check the cable / other apps, then click “Re-check camera & microphone”.' : 'Allow the camera first (Device check).');
    return items;
  }
  add('stream', 'Camera stream', 'ok', `Live${probe?.width ? ` · ${probe.width}×${probe.height}` : ''}`);
  if (modelStatus === 'unavailable' || probe?.model === false) { add('model', 'Face models', 'fail', probe?.error || modelError || 'The face models could not be loaded on this device.'); return items; }
  if (modelStatus === 'loading' || !probe) { add('model', 'Face models', 'pending', 'Loading the face models (the first time can take up to a minute)…'); return items; }
  add('model', 'Face models', 'ok', 'Loaded');
  if (!probe.frames) { add('face', 'Face visible', 'pending', 'Waiting for camera frames…'); return items; }
  const b = probe.brightness;
  add('light', 'Lighting', b < 45 ? 'fail' : b < 75 || b > 225 ? 'warn' : 'ok',
    b < 45 ? `Too dark (${Math.round(b)}/255) — face a window or turn on a light` : b < 75 ? `Dim (${Math.round(b)}/255) — more light in front of you helps` : b > 225 ? `Very bright (${Math.round(b)}/255) — avoid a light behind or in front of the camera` : `Good (${Math.round(b)}/255)`);
  if (probe.faces === 0) { add('face', 'Face visible', 'fail', 'No face detected — sit in front of the camera with your whole face visible.'); return items; }
  if (probe.faces > 1) { add('face', 'Face visible', 'fail', `${probe.faces} faces detected — only you may be in the camera view.`); return items; }
  add('face', 'Face visible', 'ok', `Exactly one face (confidence ${Math.round(probe.face.score * 100)}%)`);
  const { cx, cy, size, yaw, pitch } = probe.face;
  // The camera picture is not mirrored: a face on the picture's left is on the student's right.
  const off = cx < 0.25 ? 'move a little to your left' : cx > 0.75 ? 'move a little to your right' : cy < 0.2 ? 'move down / tilt the camera up' : cy > 0.8 ? 'move up / tilt the camera down' : null;
  add('position', 'Position in frame', off ? 'fail' : 'ok', off ? `Your face is near the edge of the picture — ${off} so it is centred.` : 'Centred');
  add('distance', 'Distance', size < 0.12 ? 'fail' : size > 0.7 ? 'fail' : 'ok', size < 0.12 ? 'Too far from the camera — move closer.' : size > 0.7 ? 'Too close to the camera — move back a little.' : 'Good');
  const y = Number.isFinite(yaw) ? Math.abs(yaw * DEG) : null, p = Number.isFinite(pitch) ? Math.abs(pitch * DEG) : null;
  add('align', 'Facing the camera', y === null ? 'warn' : y > 25 || p > 25 ? 'fail' : 'ok', y === null ? 'Head direction could not be measured yet' : y > 25 || p > 25 ? 'Your head is turned away — face the screen with the camera in front of you.' : 'Aligned');
  return items;
}

export default function Calibration({ proctor, vision, settings, result, onResult }) {
  const [progress, setProgress] = useState(null); // { p, target }
  const [failures, setFailures] = useState(0);
  const [probe, setProbe] = useState(null);
  const [checkedAt, setCheckedAt] = useState(0);
  const busy = progress !== null;
  const busyRef = useRef(false);
  busyRef.current = busy;

  const track = proctor.stream?.getVideoTracks?.()[0];
  const streamLive = Boolean(track && track.readyState === 'live');

  // A new camera stream invalidates the previous readiness reading.
  useEffect(() => { setProbe(null); }, [proctor.stream]);

  // Live readiness check (stopped while calibrating; the exam itself uses its own loop).
  useEffect(() => {
    if (proctor.camera !== 'active' || !proctor.stream || vision.status === 'unavailable') return undefined;
    let cancelled = false;
    let timer;
    let failed = 0;
    const tick = async () => {
      if (cancelled) return;
      if (!busyRef.current) {
        try {
          const r = await vision.probe(proctor.stream, settings);
          failed = 0;
          if (!cancelled && r) { setProbe(r); setCheckedAt(Date.now()); }
        } catch (err) {
          // one failed frame is retried; repeated failures mean the models are not usable
          failed += 1;
          if (failed >= 3 && !cancelled) setProbe({ stream: true, model: false, error: `The face models are not working on this device (${err?.message || 'detection failed'}).` });
        }
      }
      if (!cancelled) timer = setTimeout(tick, PROBE_MS);
    };
    tick();
    return () => { cancelled = true; clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [proctor.camera, proctor.stream, vision.status === 'unavailable']);

  const items = readiness({ camera: proctor.camera, streamLive, modelStatus: vision.status, modelError: vision.error, probe });
  const keysNeeded = ['stream', 'model', 'light', 'face', 'position', 'distance', 'align'];
  const ready = keysNeeded.every((k) => items.find((i) => i.key === k && (i.s === 'ok' || i.s === 'warn')));
  const faceSeen = items.some((i) => i.key === 'face' && i.s === 'ok');
  const modelFailed = items.some((i) => i.key === 'model' && i.s === 'fail');

  const run = async () => {
    setProgress({ p: 0, target: 'center' });
    try { await document.documentElement.requestFullscreen?.(); } catch { /* optional */ }
    // Overall time limit (model warm-up + the dot plan, which is itself capped at 4× its length).
    const limit = ((settings.calibrationSeconds || 7) * 4 + 30) * 1000;
    let timer;
    const timeout = new Promise((resolve) => { timer = setTimeout(() => resolve({ ok: false, timeout: true, reason: 'Calibration timed out. Close other programs that use the camera or the processor and try again.' }), limit); });
    let r;
    try {
      r = await Promise.race([vision.calibrate(proctor.stream, settings, (p, target) => setProgress({ p, target })), timeout]);
    } catch (err) {
      r = { ok: false, reason: `Calibration failed: ${err?.message || 'unknown error'}. Try again.` };
    }
    clearTimeout(timer);
    if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
    setProgress(null);
    // Success only when the measurement passed AND the camera is still live now.
    const stillLive = proctor.stream?.getVideoTracks?.().some((t) => t.readyState === 'live');
    if (r?.ok && !stillLive) r = { ok: false, reason: 'The camera stopped during calibration. Allow the camera again and recalibrate.' };
    if (!r?.ok && !r?.unavailable) setFailures((n) => n + 1);
    onResult({ ...r, at: new Date().toISOString() });
  };
  // Never lock a student out of gaze calibration (the exam timer may already be running on
  // resume): after repeated failures they can continue — but only while the mandatory
  // readiness checks (live camera, one well-placed face) pass. Eye gaze is then not
  // monitored; face, phone, head-direction (default limits) and browser checks continue,
  // and the failed calibration is shown to faculty on the attempt timeline.
  const skip = () => onResult({ ok: false, skipped: true, failures, reason: result?.reason, gaze: false, quality: 'failed', at: new Date().toISOString() });
  const [x, y] = DOT_POS[progress?.target || 'center'];
  const BADGE = { ok: ['badge-green', 'Ready'], warn: ['badge-amber', 'Check'], fail: ['badge-red', 'Fix'], pending: ['badge-gray', 'Waiting'] };
  return (
    <Card title="Camera calibration">
      <p className="small">Sit as you will during the exam, with the camera in front of you. When every check below is ready, press <strong>Calibrate</strong> and follow the yellow dot with your eyes as it moves to the centre and the four edges of the screen (about {settings.calibrationSeconds || 7} seconds). This records where your eyes and head point when you look at <em>your own</em> screen, so reading anywhere on it is never counted.</p>
      <div className="check-list mt-s" aria-live="polite" data-testid="calib-readiness">
        {items.map((it) => (
          <div key={it.key} className={`check-item ${it.s}`} data-check={it.key} data-state={it.s}>
            <div className="ci" aria-hidden="true">{it.s === 'ok' ? '✓' : it.s === 'fail' ? '!' : it.s === 'warn' ? '•' : '…'}</div>
            <div><b>{it.label}</b><span className="d">{it.text}</span></div>
            <span className={`badge ${BADGE[it.s][0]}`}>{BADGE[it.s][1]}</span>
          </div>
        ))}
      </div>
      {checkedAt > 0 && proctor.camera === 'active' && <p className="xs muted mt-s">Checked live on this device · updated every second</p>}
      {modelFailed && (
        <button className="btn btn-sm btn-block mt-s" onClick={() => { setProbe(null); vision.load(settings); }} disabled={vision.status === 'loading'}>Retry loading the face models</button>
      )}
      <div className="calib-target mt" aria-hidden="true">
        <span style={{ color: '#9fb0cf' }} className="small">{result?.ok ? '✓ Calibrated' : 'The dot appears full-screen during calibration'}</span>
      </div>
      {busy && (
        <div className="calib-overlay" role="dialog" aria-label="Calibration: follow the dot">
          <span className="dot" style={{ left: x, top: y }} />
          <span className="calib-hint">Follow the dot with your eyes · keep your head still</span>
          <span className="progress" style={{ width: `${Math.round(progress.p * 100)}%` }} />
        </div>
      )}
      {result && !busy && !result.skipped && (result.ok
        ? <div className={`${result.quality === 'good' ? 'success-box' : 'info-box'} xs mt-s`} role="status" data-testid="calib-result" data-ok="true">Calibration complete — {result.gaze ? `eye gaze and head direction will be monitored (quality: ${result.quality}${result.edges !== undefined ? `, ${result.edges}/4 screen edges measured` : ''})` : 'head direction will be monitored'}.{result.note ? ` ${result.note}` : ''}{result.gaze && result.quality !== 'good' ? ' For best results calibrate again with steady lighting and follow the dot closely.' : ''}</div>
        : <div className="warn-box xs mt-s" role="alert" data-testid="calib-result" data-ok="false">Calibration failed: {result.reason}</div>)}
      <button className="btn btn-block mt" onClick={run} disabled={busy || !ready || vision.status === 'loading'} data-testid="calibrate-btn">
        {busy ? 'Calibrating — look at the dot…' : vision.status === 'loading' ? 'Loading face models…' : !ready ? 'Complete the checks above to calibrate' : result?.ok ? 'Calibrate again' : 'Calibrate'}
      </button>
      {!busy && !result?.ok && !result?.skipped && failures >= CALIBRATION_FALLBACK_AFTER && (
        <div className="mt-s">
          <p className="xs muted">Calibration did not succeed {failures} times. Check your lighting and that your face is fully visible, or continue without eye-gaze calibration: eye gaze will then not be monitored, all other checks continue, and faculty will see that calibration failed.{!faceSeen ? ' This option needs your face to be visible in the camera first.' : ''}</p>
          <button className="btn btn-sm btn-block" onClick={skip} disabled={!faceSeen || !streamLive}>Continue without gaze calibration</button>
        </div>
      )}
      {result?.skipped && <div className="info-box xs mt-s" role="status">Continuing without gaze calibration — eye gaze will not be monitored. This is recorded for faculty.</div>}
    </Card>
  );
}
