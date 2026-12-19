export const fmtDate = (d) => (d ? new Date(d).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '—');
export const fmtDateShort = (d) => (d ? new Date(d).toLocaleDateString(undefined, { dateStyle: 'medium' }) : '—');
export const fmtTime = (d) => (d ? new Date(d).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '—');
export const fmtPct = (n) => (n === null || n === undefined ? '—' : `${Number(n).toFixed(Number.isInteger(n) ? 0 : 1)}%`);
export function fmtDuration(sec) {
  if (sec === null || sec === undefined) return '—';
  const s = Math.max(0, Math.round(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return m ? `${m}m ${String(r).padStart(2, '0')}s` : `${r}s`;
}
export function fmtClock(sec) {
  const s = Math.max(0, Math.ceil(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(r).padStart(2, '0');
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

export const VIOLATION_LABELS = {
  TAB_SWITCH: 'Tab switch',
  WINDOW_BLUR: 'Window lost focus',
  CAMERA_DISABLED: 'Camera disabled',
  MICROPHONE_DISABLED: 'Microphone disabled',
  NO_FACE: 'No face visible',
  MULTIPLE_FACES: 'Multiple faces (unknown person)',
  LOOKING_AWAY: 'Head turned away',
  GAZE_AWAY: 'Eyes looking away',
  REPEATED_LOOKING_AWAY: 'Repeated glances away',
  PHONE_DETECTED: 'Mobile phone detected',
  PROHIBITED_OBJECT: 'Phone / book (legacy)',
  AUDIO_ACTIVITY: 'Sustained audio',
  TRACKING_DEGRADED: 'Camera tracking unreliable',
  PHONE_MODEL_FALLBACK: 'Phone check switched to faster model',
  FACULTY_PRESENT: 'Authorized faculty present',
  MEDIA_UNAVAILABLE_AT_START: 'Started without camera/microphone',
  NAVIGATION_ATTEMPT: 'Tried to leave the exam (cancelled)',
  CONNECTION_LOST: 'Connection interrupted',
  SESSION_RESUMED: 'Exam reloaded / resumed',
  IDENTITY_VERIFIED: 'Identity verified',
  IDENTITY_UNCERTAIN: 'Identity uncertain (review)',
  IDENTITY_MISMATCH: 'Identity mismatch (review)',
  IDENTITY_NOT_ENROLLED: 'Identity not verified (no face registration)',
};

// Same list as the server's QUALIFYING_TYPES (server/src/constants.js) — the server decides;
// this copy is only used for labels and the student's counter.
export const QUALIFYING_TYPES = new Set(['TAB_SWITCH', 'WINDOW_BLUR', 'CAMERA_DISABLED', 'NO_FACE', 'MULTIPLE_FACES', 'LOOKING_AWAY', 'GAZE_AWAY', 'REPEATED_LOOKING_AWAY', 'PHONE_DETECTED', 'PROHIBITED_OBJECT']);

export const SUBMIT_REASON = {
  manual: ['blue', 'Submitted'],
  exit: ['gray', 'Submitted on exit'],
  timeout: ['amber', 'Auto · time up'],
  violation_threshold: ['red', 'Auto · violation limit'],
};

export const EVENT_SOURCE = {
  TAB_SWITCH: 'browser', WINDOW_BLUR: 'browser', CAMERA_DISABLED: 'device', MICROPHONE_DISABLED: 'device',
  NO_FACE: 'vision', MULTIPLE_FACES: 'vision', LOOKING_AWAY: 'vision', GAZE_AWAY: 'vision', REPEATED_LOOKING_AWAY: 'vision', PHONE_DETECTED: 'vision', PROHIBITED_OBJECT: 'vision', AUDIO_ACTIVITY: 'audio',
  TRACKING_DEGRADED: 'vision', PHONE_MODEL_FALLBACK: 'vision', FACULTY_PRESENT: 'vision', MEDIA_UNAVAILABLE_AT_START: 'device', NAVIGATION_ATTEMPT: 'browser', CONNECTION_LOST: 'browser', SESSION_RESUMED: 'browser', IDENTITY_VERIFIED: 'vision', IDENTITY_UNCERTAIN: 'vision', IDENTITY_MISMATCH: 'vision', IDENTITY_NOT_ENROLLED: 'vision',
};

export const EXEC_STATUS = {
  accepted: ['green', 'Accepted'],
  partially_accepted: ['amber', 'Partially accepted'],
  wrong_answer: ['red', 'Wrong answer'],
  compile_error: ['red', 'Compilation error'],
  runtime_error: ['red', 'Runtime error'],
  time_limit_exceeded: ['red', 'Time limit exceeded'],
  internal_error: ['gray', 'Execution error'],
  service_error: ['gray', 'Service unavailable'],
  ok: ['green', 'Ran successfully'],
  compile: ['red', 'Compilation error'],
  timeout: ['red', 'Timed out'],
};

export const LANG_LABEL = { python: 'Python 3', java: 'Java', javascript: 'JavaScript (Node.js)' };
export const REVIEW_LABEL = { pending: 'Pending review', no_concern: 'No concern', concern_noted: 'Concern noted' };

export function downloadCsv(filename, rows) {
  if (!rows.length) return;
  const headers = Object.keys(rows[0]);
  const esc = (v) => {
    const s = v === null || v === undefined ? '' : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = [headers.join(','), ...rows.map((r) => headers.map((h) => esc(r[h])).join(','))].join('\n');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: filename });
  a.click();
  URL.revokeObjectURL(url);
}
