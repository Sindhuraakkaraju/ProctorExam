// Eye-gaze / head-direction tracking logic with synthetic camera readings (1 per second),
// covering the false-positive and interruption scenarios: normal reading, blinks, brief
// glances, sustained side-looking, head turns, temporary face loss, poor tracking, camera
// placed off-centre, repeated glances, and recovery after an interruption.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeBaseline, createGazeTracker, eyeMetrics, BLINK_OPENNESS, HEAD_COMPENSATION } from './signals.js';

const V = { intervalMs: 1000, headTurnDetection: true, headYawDegrees: 30, headPitchDegrees: 25, lookAwaySeconds: 5, gazeDetection: true, gazeHorizontalThreshold: 0.12, gazeVerticalThreshold: 0.16, gazeAwaySeconds: 4, gazeGraceSeconds: 1, glanceSeconds: 1.2, repeatedGlances: 5, repeatedGlanceWindowSeconds: 60, trackingPoorSeconds: 20, minFaceConfidence: 0.5 };
const R = Math.PI / 180;
const look = (gazeX = 0, gazeY = 0, o = {}) => ({ faces: 1, faceScore: 0.9, yaw: (o.yawDeg ?? 0) * R, pitch: (o.pitchDeg ?? 0) * R, eyes: o.blink ? { valid: false, gazeX: null, gazeY: null, openness: 0.05, width: 30 } : { valid: true, gazeX, gazeY, openness: 0.3, width: o.width ?? 30 }, target: o.target, ...o.frame });
const noFace = { faces: 0, yaw: null, pitch: null, eyes: null };

// Feeds frames 1 s apart; returns all events.
function run(frames, { v = V, baseline = { gaze: true }, start = 0 } = {}) {
  const tr = createGazeTracker(v, baseline);
  const out = [];
  frames.forEach((f, i) => out.push(...tr.update(f, start + i * 1000)));
  return out;
}
const repeat = (n, f) => Array.from({ length: n }, () => f);
const types = (evs) => evs.map((e) => e.type);

test('normal reading (small eye movements across the screen) and blinks produce no events', () => {
  const frames = [];
  for (let i = 0; i < 120; i += 1) frames.push(i % 7 === 3 ? look(0, 0, { blink: true }) : look(Math.sin(i / 2) * 0.08, 0.04 * Math.cos(i / 3)));
  assert.deepEqual(run(frames), []);
});

test('a single brief glance (or a single odd frame) is never a violation', () => {
  assert.deepEqual(run([...repeat(10, look()), look(0.3), ...repeat(10, look())]), []);
  assert.deepEqual(run([...repeat(10, look()), look(0.3), look(0.3), ...repeat(10, look())]), [], '2 s glance');
  assert.deepEqual(run([...repeat(5, look()), look(0, 0, { yawDeg: 50 }), ...repeat(5, look())]), [], 'one head-turn frame');
});

test('sustained looking sideways with the head still → one GAZE_AWAY event per episode', () => {
  const ev = run([...repeat(5, look()), ...repeat(12, look(0.25)), ...repeat(5, look())]);
  assert.deepEqual(types(ev), ['GAZE_AWAY']);
  assert.equal(ev[0].durationSec, 4);
  assert.equal(ev[0].gazeX, 0.13, 'distance beyond the allowed area (0.25 − 0.12)');
  assert.match(ev[0].label, /sideways/);
});

test('looking down at the desk (sustained) is detected; up/down use their own threshold', () => {
  assert.deepEqual(types(run([...repeat(3, look()), ...repeat(6, look(0, 0.3))])), ['GAZE_AWAY']);
  assert.deepEqual(run([...repeat(3, look()), ...repeat(10, look(0, 0.12))]), [], 'within the vertical threshold');
});

test('head turned away is reported as LOOKING_AWAY (head), not as eye gaze', () => {
  const ev = run([...repeat(3, look()), ...repeat(8, look(0.3, 0, { yawDeg: 45 }))]);
  assert.deepEqual(types(ev), ['LOOKING_AWAY']);
  assert.equal(ev[0].yawDeg, 45);
});

test('blinks and a missed frame during a sustained look-away do not restart the timer', () => {
  const frames = [...repeat(3, look()), look(0.25), look(0.25), look(0, 0, { blink: true }), look(0.25), noFace, look(0.25), look(0.25)];
  const ev = run(frames);
  assert.deepEqual(types(ev), ['GAZE_AWAY']);
});

test('one "on screen" frame inside a look-away (within the 1 s grace) does not split it; a real return does', () => {
  assert.deepEqual(types(run([...repeat(2, look()), look(0.3), look(0.3), look(0), look(0.3), look(0.3)])), ['GAZE_AWAY']);
  assert.deepEqual(run([...repeat(2, look()), look(0.3), look(0.3), look(0), look(0), look(0), look(0.3), look(0.3)]), [], 'two 2-second glances');
});

test('temporary face loss: long gaps end the episode instead of bridging unrelated looks', () => {
  assert.deepEqual(run([...repeat(2, look()), look(0.3), look(0.3), ...repeat(5, noFace), look(0.3), look(0.3)]), []);
});

test('repeated glances: 5 glances of ~2 s within a minute → one REPEATED_LOOKING_AWAY', () => {
  const frames = [];
  for (let g = 0; g < 5; g += 1) frames.push(...repeat(6, look()), look(0.3), look(0.3));
  frames.push(...repeat(4, look()));
  const ev = run(frames);
  assert.deepEqual(types(ev), ['REPEATED_LOOKING_AWAY']);
  assert.equal(ev[0].glances, 5);
  const spread = [];
  for (let g = 0; g < 5; g += 1) spread.push(...repeat(20, look()), look(0.3), look(0.3));
  assert.deepEqual(run(spread), [], 'the same glances spread over 2 minutes are normal');
});

test('camera placed off-centre: the calibration baseline makes the student\'s normal position "on screen"', () => {
  const baseline = { gaze: true, yaw: 20 * R, pitch: 5 * R, gazeX: 0.15, gazeY: 0.05 };
  assert.deepEqual(run(repeat(30, look(0.15, 0.05, { yawDeg: 20, pitchDeg: 5 })), { baseline }), []);
  assert.deepEqual(types(run(repeat(10, look(0.15, 0.05, { yawDeg: 20, pitchDeg: 5 }))), { baseline: { gaze: true } }).length, 1, 'without calibration this would be flagged');
});

test('gaze off (glasses glare at calibration): head direction is still monitored, eyes are ignored', () => {
  assert.deepEqual(run(repeat(10, look(0.4)), { baseline: { gaze: false } }), []);
  assert.deepEqual(types(run(repeat(10, look(0, 0, { yawDeg: 45 })), { baseline: { gaze: false } })), ['LOOKING_AWAY']);
});

test('continuously unmeasurable eyes → one informational TRACKING_DEGRADED, not a violation', () => {
  const ev = run(repeat(45, look(0, 0, { blink: true })));
  assert.deepEqual(types(ev), ['TRACKING_DEGRADED']);
});

test('reset() after an interruption: time while not watching is never counted', () => {
  const tr = createGazeTracker(V, { gaze: true });
  for (let i = 0; i < 3; i += 1) tr.update(look(0.3), i * 1000);
  tr.reset();
  const out = [];
  for (let i = 0; i < 2; i += 1) out.push(...tr.update(look(0.3), 60000 + i * 1000));
  assert.deepEqual(out, []);
});

test('eyeMetrics: iris position between the eye corners, blink detection', () => {
  const mesh = Array.from({ length: 478 }, () => [0, 0, 0]);
  const eye = (a, b, up, low, iris, x0, irisDx, open) => {
    mesh[a] = [x0, 100, 0]; mesh[b] = [x0 + 40, 100, 0];
    mesh[up] = [x0 + 20, 100 - open * 20, 0]; mesh[low] = [x0 + 20, 100 + open * 20, 0];
    mesh[iris] = [x0 + 20 + irisDx, 102, 0];
  };
  eye(33, 133, 159, 145, 468, 100, 0, 0.3);
  eye(362, 263, 386, 374, 473, 200, 0, 0.3);
  let m = eyeMetrics(mesh);
  assert.ok(Math.abs(m.gazeX) < 1e-9);
  assert.equal(m.gazeY, 0.05);
  assert.ok(m.valid);
  eye(33, 133, 159, 145, 468, 100, 10, 0.3);
  eye(362, 263, 386, 374, 473, 200, 10, 0.3);
  m = eyeMetrics(mesh);
  assert.equal(m.gazeX, 0.25, 'iris moved a quarter of the eye width');
  eye(33, 133, 159, 145, 468, 100, 10, BLINK_OPENNESS / 4);
  eye(362, 263, 386, 374, 473, 200, 10, BLINK_OPENNESS / 4);
  m = eyeMetrics(mesh);
  assert.equal(m.valid, false, 'closed eyes: no gaze reading');
  assert.equal(eyeMetrics(mesh.slice(0, 468)), null, 'no iris landmarks → null');
});

test('eyeMetrics: iris centres are matched to the eye they lie in (model packages number them differently)', () => {
  const mesh = Array.from({ length: 478 }, () => [0, 0, 0]);
  const eye = (a, b, up, low, iris, x0, irisDx, open) => {
    mesh[a] = [x0, 100, 0]; mesh[b] = [x0 + 40, 100, 0];
    mesh[up] = [x0 + 20, 100 - open * 20, 0]; mesh[low] = [x0 + 20, 100 + open * 20, 0];
    mesh[iris] = [x0 + 20 + irisDx, 100, 0];
  };
  // @vladmandic/human numbering (measured): 468 is in the 362/263 eye.
  eye(33, 133, 159, 145, 473, 100, 8, 0.3);
  eye(362, 263, 386, 374, 468, 200, 8, 0.3);
  assert.equal(eyeMetrics(mesh).gazeX, 0.2);
  // One eye closed: the reading comes from the open eye alone and must still be correct
  // (with a wrong pairing it would be about ±2.5 eye widths).
  eye(33, 133, 159, 145, 473, 100, 8, BLINK_OPENNESS / 4);
  const m = eyeMetrics(mesh);
  assert.ok(m.valid);
  assert.equal(m.gazeX, 0.2);
});

test('calibration: good baseline, no face, two faces, head turned, eyes not measurable', () => {
  const good = computeBaseline(repeat(8, look(0.05, 0.02, { yawDeg: 5 })));
  assert.equal(good.ok, true);
  assert.equal(good.gaze, true);
  assert.equal(good.quality, 'fair', 'centre only: the screen edges were not measured');
  assert.ok(Math.abs(good.yaw - 5 * R) < 1e-9);
  assert.match(computeBaseline(repeat(8, noFace)).reason, /not detected/);
  assert.match(computeBaseline(repeat(8, { faces: 2 })).reason, /More than one face/);
  assert.match(computeBaseline(repeat(8, look(0, 0, { yawDeg: 40 }))).reason, /turned too far/);
  const glare = computeBaseline(repeat(8, look(0, 0, { blink: true })));
  assert.equal(glare.ok, true);
  assert.equal(glare.gaze, false);
  assert.equal(glare.quality, 'head-only');
});

// ---- Head turns and the eye reading ----
// Real-model check (README "Eye-gaze validation"): with the iris centres correctly paired,
// faces looking at the camera read ≈0 whatever the head yaw (−20°: −0.03), so by default no
// head-turn compensation is applied (HEAD_COMPENSATION = 0). Large head turns are reported
// separately as LOOKING_AWAY from the head pose. Faculty can set a compensation per exam.
test('default: no head-turn compensation; a head turn with an on-screen eye reading is not counted', () => {
  assert.equal(HEAD_COMPENSATION, 0);
  assert.deepEqual(run(repeat(15, look(0, 0, { yawDeg: 15 }))), []);
  assert.deepEqual(run(repeat(15, look(0.02, 0, { yawDeg: -20 }))), []);
});

test('an exam-configured compensation is applied: k × yaw is removed from the eye reading', () => {
  const k = 0.02;
  const v = { ...V, gazeHeadCompensation: k };
  assert.deepEqual(run(repeat(15, look(k * 15, 0, { yawDeg: 15 })), { v }), [], 'eyes counter-rotate → compensated reading 0');
  assert.deepEqual(types(run([...repeat(2, look()), ...repeat(8, look(0, 0, { yawDeg: 15 }))], { v })), ['GAZE_AWAY'], 'eyes fixed in the head → compensated reading −0.30');
});

test('a 5-point calibration gives each student their own on-screen range: reading the edges is normal', () => {
  const cal = [];
  for (const [t, x, y] of [['center', 0, 0], ['left', -0.18, 0], ['right', 0.2, 0], ['top', 0, -0.1], ['bottom', 0, 0.14]]) cal.push(...repeat(4, look(x, y, { target: t })));
  const b = computeBaseline(cal);
  assert.equal(b.ok, true);
  assert.equal(b.edges, 4);
  assert.equal(b.quality, 'good');
  assert.deepEqual(b.range, { xMin: -0.18, xMax: 0.2, yMin: -0.1, yMax: 0.14 });
  const reading = [];
  for (let i = 0; i < 90; i += 1) reading.push(look(Math.sin(i / 4) * 0.25, ((i % 9) / 9) * 0.2 - 0.05));
  assert.deepEqual(run(reading, { baseline: b }), [], 'scanning the whole screen (even a little past the edges) is fine');
  assert.deepEqual(types(run(repeat(8, look(0.45)), { baseline: b })), ['GAZE_AWAY'], 'well beyond the right edge');
  assert.deepEqual(types(run(repeat(8, look(0, 0.45)), { baseline: b })), ['GAZE_AWAY'], 'looking down at the desk');
});

test('eyes too small in the image (sitting far away / low resolution): gaze is not used, never a violation', () => {
  const v = { ...V, minEyeWidthPx: 20 };
  assert.deepEqual(types(run(repeat(30, look(0.5, 0, { width: 12 })), { v })), ['TRACKING_DEGRADED']);
  const b = computeBaseline(repeat(8, look(0, 0, { width: 12 })), { minEyeWidthPx: 20 });
  assert.equal(b.gaze, false);
  assert.match(b.note, /too small/);
});

test('calibration without the edge points still works (fair quality, minimum range around the centre)', () => {
  const b = computeBaseline(repeat(8, look(0.02, 0.01)));
  assert.equal(b.ok, true);
  assert.equal(b.quality, 'fair');
  assert.deepEqual(b.range, { xMin: 0.02 - 0.06, xMax: 0.02 + 0.06, yMin: 0.01 - 0.06, yMax: 0.01 + 0.06 });
});
