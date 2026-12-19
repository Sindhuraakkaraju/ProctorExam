// Monitoring cadence: faster than the exam's interval when the device allows it, never busier
// than the gap ratio, never slower than the interval, and the detection rules (seconds a
// condition must hold) are unaffected by the cadence.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MIN_GAP_MS, PACE_GAP_RATIO, nextDelay } from './useVision.js';
import { createSignalTracker } from './signals.js';

test('cadence adapts to the analysis time and stays within the exam interval', () => {
  for (const ms of [10, 50, 95, 200, 400, 700]) {
    const d = nextDelay(ms, 1000);
    assert.ok(d >= MIN_GAP_MS, 'always a pause for the page');
    assert.ok(ms + d <= Math.max(1000, ms + MIN_GAP_MS), 'never slower than the exam interval');
    assert.ok(d >= Math.min(ms * PACE_GAP_RATIO, 1000 - ms) - 1e-9, 'never busier than the gap ratio allows');
  }
  assert.equal(95 + nextDelay(95, 1000), 95 + MIN_GAP_MS, 'a fast device analyses ~5 frames a second instead of 1');
  assert.equal(nextDelay(1500, 1000), MIN_GAP_MS, 'a device slower than the interval still pauses');
});

test('a faster cadence does not change when an event fires (rules are in seconds)', () => {
  const fire = (stepMs) => {
    const tr = createSignalTracker({ NO_FACE: { minSeconds: 5 } }, { cooldownSeconds: 20 });
    for (let t = 0; t <= 20000; t += stepMs) {
      const e = tr.update({ NO_FACE: { active: t >= 1000 } }, t);
      if (e.length) return t;
    }
    return null;
  };
  const slow = fire(1000), fast = fire(200);
  assert.equal(slow, 6000);
  assert.equal(fast, 6000);
  // with a condition starting between two frames, the faster cadence notices it sooner
  const fireAt = (stepMs, start) => {
    const tr = createSignalTracker({ NO_FACE: { minSeconds: 5 } }, { cooldownSeconds: 20 });
    for (let t = 0; t <= 20000; t += stepMs) if (tr.update({ NO_FACE: { active: t >= start } }, t).length) return t - start;
    return null;
  };
  assert.ok(fireAt(1000, 1100) > fireAt(200, 1100), 'faster cadence → shorter overrun beyond the 5 s rule');
  assert.ok(fireAt(200, 1100) - 5000 <= 200);
});
