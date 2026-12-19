import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSignalTracker, observe, visionRules } from './signals.js';

const V = { minFaceConfidence: 0.5, faceMissingSeconds: 5, multipleFacesSeconds: 3, headTurnDetection: true, headYawDegrees: 35, headPitchDegrees: 30, lookAwaySeconds: 6, };

test('emits only after the condition is sustained, once per episode', () => {
  const t = createSignalTracker({ NO_FACE: { minSeconds: 5 } }, { cooldownSeconds: 0 });
  assert.deepEqual(t.update({ NO_FACE: { active: true } }, 0), []);
  assert.deepEqual(t.update({ NO_FACE: { active: true } }, 4000), []);
  const e = t.update({ NO_FACE: { active: true } }, 5000);
  assert.equal(e.length, 1);
  assert.equal(e[0].durationSec, 5);
  assert.deepEqual(t.update({ NO_FACE: { active: true } }, 9000), [], 'no continuous duplicates');
  t.update({ NO_FACE: { active: false } }, 10000);
  assert.deepEqual(t.update({ NO_FACE: { active: true } }, 11000), []);
  assert.equal(t.update({ NO_FACE: { active: true } }, 16000).length, 1, 'new episode after clearing');
});

test('a brief interruption resets the timer (debounce)', () => {
  const t = createSignalTracker({ NO_FACE: { minSeconds: 5 } }, { cooldownSeconds: 0 });
  t.update({ NO_FACE: { active: true } }, 0);
  t.update({ NO_FACE: { active: false } }, 3000);
  t.update({ NO_FACE: { active: true } }, 3500);
  assert.deepEqual(t.update({ NO_FACE: { active: true } }, 7000), []);
  assert.equal(t.update({ NO_FACE: { active: true } }, 8500).length, 1);
});

test('cooldown prevents rapid re-emission of flapping conditions', () => {
  const t = createSignalTracker({ X: { minSeconds: 1 } }, { cooldownSeconds: 30 });
  t.update({ X: { active: true } }, 0);
  assert.equal(t.update({ X: { active: true } }, 1000).length, 1);
  t.update({ X: { active: false } }, 2000);
  t.update({ X: { active: true } }, 3000);
  assert.equal(t.update({ X: { active: true } }, 10000).length, 0, 'within cooldown');
  assert.equal(t.update({ X: { active: true } }, 31000).length, 1, 'after cooldown');
});

test('missing observations keep state (model disabled for that round)', () => {
  const t = createSignalTracker({ X: { minSeconds: 2 } }, { cooldownSeconds: 0 });
  t.update({ X: { active: true } }, 0);
  t.update({}, 1000);
  assert.equal(t.update({ X: { active: true } }, 2000).length, 1);
});

test('observe maps detections using thresholds', () => {
  const r = (deg) => deg * Math.PI / 180;
  let o = observe({ faces: [] }, V);
  assert.equal(o.NO_FACE.active, true);
  o = observe({ faces: [{ score: 0.3, yaw: 0, pitch: 0 }] }, V);
  assert.equal(o.NO_FACE.active, true, 'low-confidence face does not count');
  o = observe({ faces: [{ score: 0.9, yaw: r(10), pitch: r(5) }] }, V);
  assert.equal(o.NO_FACE.active, false);
  assert.equal(o.LOOKING_AWAY.active, false);
  o = observe({ faces: [{ score: 0.9, yaw: r(-50), pitch: 0 }] }, V);
  assert.equal(o.LOOKING_AWAY.active, true);
  o = observe({ faces: [{ score: 0.9, yaw: 0, pitch: 0 }, { score: 0.8, yaw: 0, pitch: 0 }] }, V);
  assert.equal(o.MULTIPLE_FACES.active, true);
  assert.equal(o.LOOKING_AWAY.active, false, 'head pose only judged for a single face');
  o = observe({ faces: [] }, { ...V, headTurnDetection: false });
  assert.equal(o.LOOKING_AWAY, undefined);
  assert.deepEqual(Object.keys(visionRules(V)), ['NO_FACE', 'MULTIPLE_FACES', 'LOOKING_AWAY']);
});
