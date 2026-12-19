// Chronological proctoring timeline of one attempt: start, calibration, every recorded
// event (qualifying violations vs informational entries, authorized-faculty presence),
// warning milestones and how the attempt ended (manual, timer or automatic submission).
// Faculty can review each event (confirm / dismiss) — recorded with their name and time.
// Signals are review evidence, not proof of misconduct.
import { useState } from 'react';
import { api } from '../api.js';
import { fmtTime, fmtDate, QUALIFYING_TYPES, VIOLATION_LABELS } from '../format.js';
import { Badge, useToast } from './ui.jsx';

const pct = (x) => `${Math.round(x * 100)}%`;
function metaText(m = {}) {
  const parts = [];
  if (m.durationSec !== undefined) parts.push(`${m.durationSec}s`);
  if (m.confidence !== undefined) parts.push(`confidence ${pct(m.confidence)}`);
  if (m.yawDeg !== undefined) parts.push(`head yaw ${m.yawDeg}°`);
  if (m.pitchDeg !== undefined) parts.push(`pitch ${m.pitchDeg}°`);
  if (m.gazeX !== undefined) parts.push(`gaze offset ${m.gazeX >= 0 ? '+' : ''}${m.gazeX}${m.gazeY !== undefined ? ` / ${m.gazeY >= 0 ? '+' : ''}${m.gazeY}` : ''}`);
  if (m.glances !== undefined) parts.push(`${m.glances} glances in ${m.windowSec || '?'}s`);
  if (m.offlineSec !== undefined) parts.push(`offline ${m.offlineSec}s`);
  if (m.model) parts.push(m.model);
  return parts.join(' · ');
}

// Same rule as the server (routes/violations.js certainty()).
export function certaintyOf(v) {
  const c = v.meta?.confidence;
  if ((v.type === 'PHONE_DETECTED' || v.type === 'PROHIBITED_OBJECT') && Number.isFinite(c) && c < 0.6) return 'uncertain';
  return 'confirmed';
}

const END = {
  manual: ['Manual submission', 'Submitted by the student'],
  exit: ['Manual submission (exit)', 'The student confirmed leaving the exam'],
  timeout: ['Timer-based submission', 'Submitted automatically when the time ran out'],
  violation_threshold: ['Automatic submission', 'Submitted automatically after the violation limit'],
};
const REVIEW = { confirmed: ['red', 'Confirmed'], dismissed: ['gray', 'Dismissed'] };

function ReviewControls({ v, onChange }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const set = async (status) => {
    setBusy(true);
    try { const r = await api(`/violations/${v._id}/review`, { method: 'PATCH', body: { status } }); onChange(r); } catch (e) { toast({ tone: 'error', title: 'Review not saved', text: e.message }); } finally { setBusy(false); }
  };
  if (v.reviewStatus) {
    return <span className="row xs" style={{ gap: 6 }}><Badge tone={REVIEW[v.reviewStatus][0]}>{REVIEW[v.reviewStatus][1]}</Badge><span className="muted">{v.reviewedByName}</span><button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => set('unreviewed')}>Undo</button></span>;
  }
  return (
    <span className="row" style={{ gap: 4 }}>
      <Badge tone="amber">Unreviewed</Badge>
      <button className="btn btn-sm" disabled={busy} onClick={() => set('confirmed')}>Confirm</button>
      <button className="btn btn-sm btn-ghost" disabled={busy} onClick={() => set('dismissed')}>Dismiss</button>
    </span>
  );
}

export default function ProctoringTimeline({ result, isAdmin }) {
  const [events, setEvents] = useState(result.violations || []);
  const update = (r) => setEvents((list) => list.map((x) => (x._id === r._id ? { ...x, ...r } : x)));
  const items = [{ at: result.startedAt, cls: 'mile', title: 'Exam started', text: [result.academicSnapshot?.department, result.academicSnapshot?.section && `Section ${result.academicSnapshot.section}`, result.academicSnapshot?.batch].filter(Boolean).join(' · ') }];
  if (isAdmin && result.calibration?.at) {
    const c = result.calibration;
    if (c.skipped) items.push({ at: c.at, cls: 'info', q: false, title: 'Calibration failed — continued without it', text: `${c.failures || 'several'} failed attempts${c.reason ? ` (${c.reason})` : ''}; eye gaze was not monitored, other checks continued` });
    else items.push({ at: c.at, cls: 'mile', title: 'Camera calibration', text: `${c.quality || 'completed'}${c.gaze ? ' · eye-gaze baseline recorded' : ' · head-pose baseline only'}${c.samples ? ` · ${c.samples} samples` : ''}` });
  }
  for (const v of events) {
    const q = v.qualifying ?? QUALIFYING_TYPES.has(v.type);
    const faculty = v.type === 'FACULTY_PRESENT';
    items.push({
      at: v.timestamp, cls: faculty ? 'faculty' : q ? 'q' : 'info', q, v, faculty,
      title: VIOLATION_LABELS[v.type] || v.type,
      text: [v.description, metaText(v.meta)].filter(Boolean).join(' — '),
      extra: [v.questionNumber && `Q${v.questionNumber}`, v.repeatCount > 0 && `continued ×${v.repeatCount + 1}${v.lastSeenAt ? ` until ${fmtTime(v.lastSeenAt)}` : ''}`].filter(Boolean).join(' · '),
    });
  }
  for (const h of result.escalationHistory || []) {
    items.push({ at: h.at, cls: 'mile', title: h.key === 'auto_submitted' ? 'Violation limit reached' : h.key === 'final_warning' ? 'Final warning shown' : 'Warning shown', text: `after qualifying violation ${h.count}` });
  }
  if (result.submittedAt) {
    const [title, text] = END[result.submitReason] || END.manual;
    items.push({ at: result.submittedAt, cls: 'end', title, text: `${text} · ${result.score} / ${result.totalMarks} marks (${result.percentage}%)` });
  }
  items.sort((a, b) => String(a.at).localeCompare(String(b.at)));
  const qualifying = events.filter((v) => v.qualifying ?? QUALIFYING_TYPES.has(v.type));
  const unreviewed = qualifying.filter((v) => !v.reviewStatus).length;
  return (
    <div>
      <div className="row mb" style={{ gap: 8 }}>
        <Badge tone={qualifying.length ? 'red' : 'green'}>{qualifying.length} qualifying violation{qualifying.length === 1 ? '' : 's'}</Badge>
        <Badge tone="gray">{events.length - qualifying.length} informational</Badge>
        {isAdmin && qualifying.length > 0 && <Badge tone={unreviewed ? 'amber' : 'green'}>{unreviewed ? `${unreviewed} unreviewed` : 'all reviewed'}</Badge>}
        {result.autoSubmitAt > 0 && <span className="xs muted">Limit for this attempt: {result.autoSubmitAt}</span>}
      </div>
      <ol className="ptimeline" aria-label="Proctoring timeline">
        {items.map((it, i) => (
          <li key={i} className={it.cls}>
            <div className="row" style={{ gap: 8 }}>
              <span className="t-time" title={fmtDate(it.at)}>{fmtTime(it.at)}</span>
              <strong className="small">{it.title}</strong>
              {it.faculty && <Badge tone="green">authorized · not counted</Badge>}
              {!it.faculty && it.q === true && <Badge tone="red">counts</Badge>}
              {!it.faculty && it.q === false && <Badge tone="gray">info</Badge>}
              {it.v && it.q && <Badge tone={certaintyOf(it.v) === 'uncertain' ? 'amber' : 'blue'} title={certaintyOf(it.v) === 'uncertain' ? 'Detected with low confidence — check carefully' : 'Detected by a rule-based check (browser event, or sustained camera signal)'}>{certaintyOf(it.v)}</Badge>}
            </div>
            {it.text && <div className="xs muted">{it.text}</div>}
            {it.extra && <div className="xs muted">{it.extra}</div>}
            {isAdmin && it.v && it.q && <div className="mt-s"><ReviewControls v={it.v} onChange={update} /></div>}
            {isAdmin && it.v?.reviewNote && <div className="xs muted">Note: {it.v.reviewNote}</div>}
          </li>
        ))}
      </ol>
    </div>
  );
}
