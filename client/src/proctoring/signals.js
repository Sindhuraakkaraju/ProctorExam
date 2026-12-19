// Sustained-condition tracker for proctoring signals (pure, no browser APIs, unit-tested).
//
// A condition (e.g. "no face visible") must hold continuously for `minSeconds` before one
// event is emitted. While it keeps holding, nothing more is emitted (no continuous
// duplicates). After it clears, a new episode may emit again, but not before
// `cooldownSeconds` since the previous emission for the same type.

export function createSignalTracker(rules, { cooldownSeconds = 20 } = {}) {
  const state = {};
  for (const type of Object.keys(rules)) state[type] = { since: null, reported: false, lastEmit: -Infinity, peak: 0 };

  // observations: { [type]: { active: boolean, confidence?: number, label?: string } }
  function update(observations, nowMs) {
    const events = [];
    for (const [type, rule] of Object.entries(rules)) {
      const s = state[type];
      const o = observations[type];
      if (!o) continue; // condition not evaluated this round (e.g. model disabled) — keep state
      if (!o.active) {
        s.since = null;
        s.reported = false;
        s.peak = 0;
        continue;
      }
      if (s.since === null) s.since = nowMs;
      s.peak = Math.max(s.peak, o.confidence ?? 0);
      const held = (nowMs - s.since) / 1000;
      if (!s.reported && held >= rule.minSeconds && (nowMs - s.lastEmit) / 1000 >= cooldownSeconds) {
        s.reported = true;
        s.lastEmit = nowMs;
        events.push({ type, durationSec: Math.round(held * 10) / 10, confidence: s.peak || undefined, label: o.label });
      }
    }
    return events;
  }

  function reset() {
    for (const s of Object.values(state)) Object.assign(s, { since: null, reported: false, peak: 0 });
  }

  return { update, reset, state };
}

const DEG = 180 / Math.PI;

// Converts one detection result into observations according to exam settings.
// `faces`: [{ score, yaw, pitch }] (radians). Phone detection is handled by usePhoneDetection.js.
export function observe({ faces }, v) {
  const confident = faces.filter((f) => f.score >= v.minFaceConfidence);
  const obs = {
    NO_FACE: { active: confident.length === 0, confidence: 1 - Math.max(0, ...faces.map((f) => f.score)) },
    MULTIPLE_FACES: { active: confident.length >= 2, confidence: confident.length >= 2 ? Math.min(...confident.map((f) => f.score)) : 0, label: `${confident.length} faces` },
  };
  if (v.headTurnDetection) {
    const f = confident.length === 1 ? confident[0] : null;
    const yaw = f && f.yaw !== null ? Math.abs(f.yaw * DEG) : 0;
    const pitch = f && f.pitch !== null ? Math.abs(f.pitch * DEG) : 0;
    obs.LOOKING_AWAY = { active: Boolean(f) && (yaw > v.headYawDegrees || pitch > v.headPitchDegrees), confidence: f?.score, label: f ? `yaw ${Math.round(yaw)}°, pitch ${Math.round(pitch)}°` : undefined };
  }
  return obs;
}

export const visionRules = (v) => ({
  NO_FACE: { minSeconds: v.faceMissingSeconds },
  MULTIPLE_FACES: { minSeconds: v.multipleFacesSeconds },
  LOOKING_AWAY: { minSeconds: v.lookAwaySeconds },
});

// ---------------------------------------------------------------------------------------
// Eye gaze + head direction relative to a calibrated baseline (pure, unit-tested).
//
// Inputs come from the FaceMesh + Iris models (478 landmarks). For each eye we measure where
// the iris centre sits between the eye corners, as a fraction of the eye width:
//   gazeX ≈ 0 when the iris is centred, ±0.5 at the corners (sign = direction in the image)
//   gazeY  > 0 when looking down, < 0 up      openness = eyelid gap / eye width (blink if small)
// A webcam sees only a small part of the eye, so these are approximate, per-person values —
// which is why everything is compared with the student's own calibration baseline.

// MediaPipe landmark indices: [corner, corner, upper lid, lower lid]. The two iris centres are
// 468 and 473, but which eye each belongs to differs between model packages (in the bundled
// @vladmandic/human models 468 is the 362/263 eye — the reverse of MediaPipe's documentation;
// measured on every test face). Each eye therefore uses the iris centre that lies inside it.
const EYES = [
  [33, 133, 159, 145], // subject's right eye
  [362, 263, 386, 374], // subject's left eye
];
const IRIS_CENTRES = [468, 473];
export const BLINK_OPENNESS = 0.12;

export function eyeMetrics(mesh) {
  if (!Array.isArray(mesh) || mesh.length < 478) return null;
  const eyes = [];
  const ok = (p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]);
  for (const [a, b, up, low] of EYES) {
    const A = mesh[a], B = mesh[b], U = mesh[up], L = mesh[low];
    if (![A, B, U, L].every(ok)) continue;
    const vx = B[0] - A[0], vy = B[1] - A[1];
    const w = Math.hypot(vx, vy);
    if (w < 4) continue; // eye too small in the image to measure
    const ux = vx / w, uy = vy / w; // along the eye
    const nx = -uy, ny = ux; // perpendicular (pointing down in the image)
    const cx = (A[0] + B[0]) / 2, cy = (A[1] + B[1]) / 2;
    const I = IRIS_CENTRES.map((i) => mesh[i]).filter(ok).sort((p, q) => Math.hypot(p[0] - cx, p[1] - cy) - Math.hypot(q[0] - cx, q[1] - cy))[0];
    if (!I || Math.hypot(I[0] - cx, I[1] - cy) > w) continue; // no iris point inside this eye
    const dx = I[0] - cx, dy = I[1] - cy;
    eyes.push({ x: (dx * ux + dy * uy) / w, y: (dx * nx + dy * ny) / w, openness: Math.hypot(U[0] - L[0], U[1] - L[1]) / w, width: w });
  }
  if (!eyes.length) return null;
  const open = eyes.filter((e) => e.openness >= BLINK_OPENNESS);
  const avg = (k, list) => list.reduce((s, e) => s + e[k], 0) / list.length;
  return {
    gazeX: open.length ? avg('x', open) : null,
    gazeY: open.length ? avg('y', open) : null,
    openness: Math.max(...eyes.map((e) => e.openness)),
    width: Math.min(...eyes.map((e) => e.width)), // eye width in pixels (small = too far / low resolution)
    eyes: eyes.length,
    valid: open.length > 0, // false = blink / eyes closed / not visible → no gaze reading this frame
  };
}

// Optional head-turn compensation: gazeX − k × (yaw − calibrated yaw, in degrees). With the
// bundled models and correctly paired iris centres, faces looking at the camera read ≈0 at
// head yaw up to ±20° (README "Eye-gaze validation"), so the default is 0. (An earlier
// measurement of ≈0.02/° was an artefact of mis-paired iris landmarks.) Exams may set
// `gazeHeadCompensation` (0–0.1) if their own testing shows a dependence.
export const HEAD_COMPENSATION = 0;
export const CALIBRATION_TARGETS = ['center', 'left', 'right', 'top', 'bottom'];
export const compensatedGaze = (eyes, yaw, baseYaw, k = HEAD_COMPENSATION) => ({
  x: eyes.gazeX - k * ((yaw - baseYaw) * DEG),
  y: eyes.gazeY,
});

const median = (arr) => {
  const s = [...arr].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

// Calibration. frames: [{ faces, yaw, pitch (radians), eyes: eyeMetrics() | null, target }]
// recorded while the student follows a dot to the CENTRE and the four EDGES of the screen
// (target = 'center' | 'left' | 'right' | 'top' | 'bottom'; frames without a target count as
// centre). Returns the head baseline (centre) and the student's own "eyes on screen" range,
// so that reading anywhere on the screen is normal and only looking beyond it counts.
export function computeBaseline(frames, { maxYawDegrees = 30, maxPitchDegrees = 30, minEyeWidthPx = 0, compensation = HEAD_COMPENSATION, minRange = 0.06 } = {}) {
  const total = frames.length;
  const single = frames.filter((f) => f.faces === 1 && Number.isFinite(f.yaw) && Number.isFinite(f.pitch));
  if (total < 3 || single.length < Math.max(3, 0.6 * total)) {
    const none = frames.filter((f) => f.faces === 0).length;
    const many = frames.filter((f) => f.faces > 1).length;
    return { ok: false, reason: many > none ? 'More than one face was visible. Make sure you are alone in the camera view.' : 'Your face was not detected reliably. Sit facing the camera with your whole face visible and good lighting in front of you.', samples: total };
  }
  const centre = single.filter((f) => !f.target || f.target === 'center');
  const headFrames = centre.length >= 2 ? centre : single;
  const yaw = median(headFrames.map((f) => f.yaw));
  const pitch = median(headFrames.map((f) => f.pitch));
  if (Math.abs(yaw * DEG) > maxYawDegrees || Math.abs(pitch * DEG) > maxPitchDegrees) {
    return { ok: false, reason: 'Your head is turned too far from the camera. Place the camera in front of you (on top of the screen) and follow the dot.', samples: total };
  }
  const eyeFrames = single.filter((f) => f.eyes?.valid && (f.eyes.width ?? Infinity) >= minEyeWidthPx);
  const gaze = eyeFrames.length >= Math.max(3, 0.5 * single.length);
  const base = { ok: true, yaw, pitch, samples: total, gaze };
  if (!gaze) {
    const small = single.some((f) => f.eyes?.valid && f.eyes.width < minEyeWidthPx);
    return { ...base, quality: 'head-only', note: small ? 'Your eyes are too small in the camera image to measure (sit closer to the camera). Head direction is still monitored.' : 'Your eyes could not be measured reliably (lighting, glasses glare or distance). Head direction is still monitored.' };
  }
  const comp = (f) => compensatedGaze(f.eyes, f.yaw, yaw, compensation);
  const at = (target) => {
    const fs = eyeFrames.filter((f) => (f.target || 'center') === target);
    return fs.length >= 2 ? { x: median(fs.map((f) => comp(f).x)), y: median(fs.map((f) => comp(f).y)), n: fs.length } : null;
  };
  const pts = Object.fromEntries(CALIBRATION_TARGETS.map((t) => [t, at(t)]).filter(([, v]) => v));
  const c = pts.center || { x: median(eyeFrames.map((f) => comp(f).x)), y: median(eyeFrames.map((f) => comp(f).y)) };
  const xs = Object.values(pts).map((p) => p.x).concat(c.x);
  const ys = Object.values(pts).map((p) => p.y).concat(c.y);
  // The on-screen range, never narrower than ±minRange around the centre.
  const range = {
    xMin: Math.min(...xs, c.x - minRange), xMax: Math.max(...xs, c.x + minRange),
    yMin: Math.min(...ys, c.y - minRange), yMax: Math.max(...ys, c.y + minRange),
  };
  const measuredEdges = ['left', 'right', 'top', 'bottom'].filter((t) => pts[t]).length;
  const spread = median(eyeFrames.filter((f) => (f.target || 'center') === 'center').map((f) => Math.abs(comp(f).x - c.x)).concat([0]));
  return {
    ...base, gazeX: c.x, gazeY: c.y, range, points: pts, edges: measuredEdges, spread,
    quality: measuredEdges === 4 && spread <= 0.06 ? 'good' : 'fair',
  };
}

// Continuous tracker. Frame states: head turned / eyes away / on screen / unknown (blink,
// eyes not measurable) / no single face. A look-away must last `gazeAwaySeconds` (eyes) or
// `lookAwaySeconds` (head) to become an event; gaps shorter than `gazeGraceSeconds` (a blink,
// a missed frame, one "on screen" frame) do not restart the timer. Shorter look-aways of at
// least `glanceSeconds` are glances; `repeatedGlances` within `repeatedGlanceWindowSeconds`
// produce one REPEATED_LOOKING_AWAY event. Continuous unreliable tracking is reported once
// as TRACKING_DEGRADED (informational).
export function createGazeTracker(v, baseline = {}, { cooldownSeconds = 20, maxGapSeconds = 3 } = {}) {
  const base = { yaw: baseline.yaw || 0, pitch: baseline.pitch || 0, gazeX: baseline.gazeX ?? 0, gazeY: baseline.gazeY ?? 0 };
  const k = v.gazeHeadCompensation ?? HEAD_COMPENSATION;
  // Allowed area: the calibrated on-screen range plus a margin. Without a range (older
  // baseline / head-only calibration) the centre ± the thresholds is used.
  const mH = v.gazeHorizontalThreshold ?? 0.12;
  const mV = v.gazeVerticalThreshold ?? 0.16;
  const r = baseline.range;
  const box = r
    ? { xMin: r.xMin - mH, xMax: r.xMax + mH, yMin: r.yMin - mV, yMax: r.yMax + mV }
    : { xMin: base.gazeX - mH, xMax: base.gazeX + mH, yMin: base.gazeY - mV, yMax: base.gazeY + mV };
  const useGaze = v.gazeDetection !== false && baseline.gaze !== false;
  const useHead = v.headTurnDetection !== false;
  const graceMs = (v.gazeGraceSeconds ?? 1) * 1000;
  const intervalMs = v.intervalMs || 1000;
  const eps = { LOOKING_AWAY: null, GAZE_AWAY: null };
  const minMs = { LOOKING_AWAY: (v.lookAwaySeconds ?? 5) * 1000, GAZE_AWAY: (v.gazeAwaySeconds ?? 4) * 1000 };
  const lastEmit = {};
  let glances = [];
  let poorSince = null;
  let lastState = 'ok';
  let lastDetail = { state: 'ok' }; // latest reading, for live displays (Camera check page)

  const canEmit = (type, now, cd = cooldownSeconds) => !(lastEmit[type] > -Infinity && now - lastEmit[type] < cd * 1000);

  function classify(f) {
    if (f.faces !== 1) return { state: 'skip' };
    const dYaw = Number.isFinite(f.yaw) ? (f.yaw - base.yaw) * DEG : null;
    const dPitch = Number.isFinite(f.pitch) ? (f.pitch - base.pitch) * DEG : null;
    if (useHead && dYaw !== null && (Math.abs(dYaw) > v.headYawDegrees || Math.abs(dPitch) > v.headPitchDegrees)) return { state: 'head', dYaw, dPitch };
    if (!useGaze) return { state: 'ok', dYaw, dPitch };
    if (!f.eyes?.valid || (f.eyes.width ?? Infinity) < (v.minEyeWidthPx ?? 0)) return { state: 'unknown', dYaw, dPitch };
    const g = Number.isFinite(f.yaw) ? compensatedGaze(f.eyes, f.yaw, base.yaw, k) : { x: f.eyes.gazeX, y: f.eyes.gazeY };
    // Signed distance outside the allowed area (0 inside).
    const dx = g.x < box.xMin ? g.x - box.xMin : g.x > box.xMax ? g.x - box.xMax : 0;
    const dy = g.y < box.yMin ? g.y - box.yMin : g.y > box.yMax ? g.y - box.yMax : 0;
    if (dx || dy) return { state: 'gaze', dx, dy, dYaw, dPitch, gx: g.x, gy: g.y };
    return { state: 'ok', dx, dy, dYaw, dPitch, gx: g.x, gy: g.y };
  }

  function endEpisode(type, ep, now, events) {
    eps[type] = null;
    const dur = ep.lastActive - ep.start + intervalMs;
    if (ep.reported || dur < (v.glanceSeconds ?? 1.2) * 1000) return;
    glances.push(ep.lastActive);
    const windowMs = (v.repeatedGlanceWindowSeconds ?? 60) * 1000;
    glances = glances.filter((t) => now - t <= windowMs);
    if (glances.length >= (v.repeatedGlances ?? 5) && canEmit('REPEATED_LOOKING_AWAY', now)) {
      events.push({ type: 'REPEATED_LOOKING_AWAY', durationSec: Math.round((now - glances[0]) / 100) / 10, glances: glances.length, windowSec: v.repeatedGlanceWindowSeconds ?? 60, label: `${glances.length} glances away within ${v.repeatedGlanceWindowSeconds ?? 60}s` });
      lastEmit.REPEATED_LOOKING_AWAY = now;
      glances = [];
    }
  }

  function update(frame, now) {
    const events = [];
    const c = classify(frame);
    lastState = c.state;
    lastDetail = c;
    for (const type of ['LOOKING_AWAY', 'GAZE_AWAY']) {
      const active = (type === 'LOOKING_AWAY' && c.state === 'head') || (type === 'GAZE_AWAY' && c.state === 'gaze');
      const ep = eps[type];
      if (active) {
        if (!ep) eps[type] = { start: now, lastActive: now, reported: false, peak: c };
        else {
          ep.lastActive = now;
          const mag = (x) => Math.abs(x?.dx ?? 0) + Math.abs(x?.dy ?? 0) + Math.abs(x?.dYaw ?? 0) / 100;
          if (mag(c) > mag(ep.peak)) ep.peak = c;
        }
        const e = eps[type];
        const held = now - e.start + intervalMs;
        if (!e.reported && held >= minMs[type] && canEmit(type, now)) {
          e.reported = true;
          lastEmit[type] = now;
          const p = e.peak;
          events.push({
            type, durationSec: Math.round(held / 100) / 10, confidence: frame.faceScore,
            yawDeg: p.dYaw !== undefined && p.dYaw !== null ? Math.round(p.dYaw * 10) / 10 : undefined,
            pitchDeg: p.dPitch !== undefined && p.dPitch !== null ? Math.round(p.dPitch * 10) / 10 : undefined,
            gazeX: p.dx !== undefined ? Math.round(p.dx * 1000) / 1000 : undefined,
            gazeY: p.dy !== undefined ? Math.round(p.dy * 1000) / 1000 : undefined,
            label: type === 'LOOKING_AWAY' ? `head turned ${Math.round(Math.abs(p.dYaw ?? 0))}° from your calibrated position` : `eyes looking ${Math.abs(p.dx ?? 0) >= Math.abs(p.dy ?? 0) ? 'sideways' : (p.dy ?? 0) > 0 ? 'down' : 'up'}, away from the screen`,
          });
        }
      } else if (ep) {
        // "on screen" frames end the episode after the grace period; unknown/skip frames
        // (blinks, a missed detection, brief face loss) only end it after a longer gap.
        const limit = c.state === 'ok' || c.state === (type === 'LOOKING_AWAY' ? 'gaze' : 'head') ? graceMs : Math.max(graceMs, maxGapSeconds * 1000);
        if (now - ep.lastActive > limit) endEpisode(type, ep, now, events);
      }
    }
    // Tracking quality (face present but eyes/head not measurable).
    const poor = c.state === 'unknown' || (frame.faces === 1 && (frame.faceScore ?? 1) < (v.minFaceConfidence ?? 0.5));
    if (poor) {
      poorSince ??= now;
      if (now - poorSince >= (v.trackingPoorSeconds ?? 20) * 1000 && canEmit('TRACKING_DEGRADED', now, 120)) {
        lastEmit.TRACKING_DEGRADED = now;
        events.push({ type: 'TRACKING_DEGRADED', durationSec: Math.round((now - poorSince) / 100) / 10, label: 'eyes could not be measured (lighting, glasses glare, distance or camera angle)' });
      }
    } else poorSince = null;
    return events;
  }

  // After a camera interruption / hidden tab: drop running episodes so time while not
  // watching is never counted.
  function reset() {
    eps.LOOKING_AWAY = null;
    eps.GAZE_AWAY = null;
    poorSince = null;
  }

  return { update, reset, state: () => lastState, detail: () => lastDetail, baseline: base, box, useGaze };
}

// Old behaviour kept for exams that disable gaze/head tracking: only face presence/count.
export const faceRules = (v) => ({
  NO_FACE: { minSeconds: v.faceMissingSeconds },
  MULTIPLE_FACES: { minSeconds: v.multipleFacesSeconds },
});
