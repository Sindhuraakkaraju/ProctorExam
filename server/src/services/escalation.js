// Proctoring escalation, derived ONLY from the server-side count of QUALIFYING violations
// (see constants.js QUALIFYING_TYPES; duplicates of a continuing event are merged first).
//
// With automatic submission (default threshold 3):
//   1 … threshold-2  → warning      "Warning n of N"
//   threshold-1      → final warning "one more will submit your exam"
//   threshold        → the attempt is submitted automatically and flagged for faculty review
// With automatic submission disabled (threshold 0, e.g. attempts started before the rule
// existed) the older notice/flag levels are used and the attempt is only flagged.
// Neither path changes marks or labels anyone as cheating: faculty review the evidence.
import { DEFAULT_VIOLATION_POLICY } from '../constants.js';

export function escalationView(count, threshold, policy = DEFAULT_VIOLATION_POLICY, { autoSubmitted = false } = {}) {
  const p = { ...DEFAULT_VIOLATION_POLICY, ...policy };
  const base = { count, threshold, policy: p };
  if (threshold > 0) {
    const remaining = Math.max(0, threshold - count);
    if (autoSubmitted || count >= threshold) {
      return { ...base, level: 4, key: 'auto_submitted', flagged: true, autoSubmitted: true, remaining: 0, remainingBeforeFlag: 0,
        title: 'Exam submitted automatically',
        message: `Your exam was submitted automatically because ${threshold} qualifying proctoring violations were recorded. Your saved answers have been evaluated, and faculty will review the recorded events.` };
    }
    if (count === 0) return { ...base, level: 0, key: 'none', flagged: false, autoSubmitted: false, remaining, remainingBeforeFlag: remaining, title: '', message: '' };
    if (remaining === 1) {
      return { ...base, level: 3, key: 'final_warning', flagged: false, autoSubmitted: false, remaining, remainingBeforeFlag: remaining,
        title: `Final warning — violation ${count} of ${threshold}`,
        message: 'One more qualifying proctoring violation will submit your exam automatically. Keep this exam tab focused, stay in view of your camera, look at the screen, and keep phones away.' };
    }
    return { ...base, level: count >= Math.ceil(threshold / 2) ? 2 : 1, key: 'warning', flagged: false, autoSubmitted: false, remaining, remainingBeforeFlag: remaining,
      title: `Proctoring warning — violation ${count} of ${threshold}`,
      message: `A qualifying proctoring violation was recorded. After ${threshold} violations your exam is submitted automatically (${remaining} remaining).` };
  }
  // Automatic submission disabled: notices, then "flagged for review" at flagAt.
  const flagAt = p.flagAt || 4;
  if (count >= flagAt) {
    return { ...base, level: 4, key: 'flagged', flagged: true, autoSubmitted: false, remaining: null, remainingBeforeFlag: 0,
      title: 'Attempt flagged for faculty review',
      message: 'This attempt has been flagged for faculty review because of repeated proctoring events. You may continue your exam. Flagging is not a finding of misconduct.' };
  }
  if (count === 0) return { ...base, level: 0, key: 'none', flagged: false, autoSubmitted: false, remaining: null, remainingBeforeFlag: flagAt, title: '', message: '' };
  return { ...base, level: Math.min(3, count), key: 'warning', flagged: false, autoSubmitted: false, remaining: null, remainingBeforeFlag: flagAt - count,
    title: 'Proctoring notice',
    message: 'A proctoring event was recorded for faculty review. Please keep this exam window active and stay in view of your camera.' };
}
