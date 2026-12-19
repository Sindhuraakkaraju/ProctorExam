import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../api.js';
import { Badge, Card, Empty, ErrorBox, FlagBadge, Loading, PageHeader, SeverityBadge, Stat, useApi } from '../../components/ui.jsx';
import { downloadCsv, fmtDate, REVIEW_LABEL, VIOLATION_LABELS } from '../../format.js';

const IMPLEMENTED = [
  ['Tab visibility & window focus', 'Page Visibility API and window blur/focus.', 'Browser API'],
  ['Camera & microphone availability', 'Track ended/mute events, polling and device changes.', 'Browser API'],
  ['Face presence', 'No confident face for a sustained period.', 'BlazeFace model'],
  ['Multiple faces', 'Two or more confident faces for a sustained period.', 'BlazeFace model'],
  ['Head turned away (approximate)', 'Head yaw/pitch beyond limits for a sustained period.', 'FaceMesh model'],
  ['Sustained audio level', 'Microphone input level above a threshold; no speech analysis.', 'Web Audio API'],
  ['Mobile phone detection', 'Phone visible in repeated checks for a sustained period; confidence recorded.', 'YOLOX-Tiny model'],
];
const EXPERIMENTAL = [];
const PLANNED = [
  ['Face verification', 'Matching the candidate against a registered photo — not implemented.'],
  ['Gaze tracking', 'Eye-gaze direction — not implemented (head pose is used instead).'],
  ['Speech / voice analysis', 'Detecting speech content or multiple voices — not implemented.'],
];
const EMPTY = { q: '', examId: '', type: '', severity: '', source: '', flagged: '', from: '', to: '' };

export default function AdminProctoring() {
  const [f, setF] = useState(EMPTY);
  const [view, setView] = useState('attempts');
  const qs = new URLSearchParams(Object.entries(f).filter(([, v]) => v)).toString();
  const r = useApi(() => api(`/violations${qs ? `?${qs}` : ''}`), [qs]);
  const exams = useApi(() => api('/exams'));
  const set = (patch) => setF({ ...f, ...patch });

  const exportCsv = () => downloadCsv('proctoring-events.csv', r.data.violations.map((v) => ({
    timestamp: v.timestamp, student_id: v.studentCode, name: v.studentName, exam: v.examTitle, attempt_id: v.attemptId,
    type: v.type, source: v.source, severity: v.severity, question: v.questionNumber ?? '', repeats_merged: v.repeatCount || 0,
    confidence: v.meta?.confidence ?? '', duration_sec: v.meta?.durationSec ?? '', description: v.description, attempt_flagged: v.attemptFlagged ? 'YES' : 'NO',
  })));

  return (
    <>
      <PageHeader title="Proctoring" subtitle="Browser, device and camera signals recorded during examinations."
        actions={<><button className="btn" onClick={() => window.print()}>Print</button><button className="btn" onClick={exportCsv} disabled={!r.data?.violations.length}>Export CSV</button></>} />
      <div className="info-box mb">
        Events are <strong>risk signals for review</strong>, not proof of cheating. Tab switches can be caused by notifications; face checks can fail in poor lighting. Attempts that reach the flag threshold are marked for review — record your conclusion on the attempt's result page.
      </div>

      <Card>
        <div className="filters">
          <div className="field grow"><label htmlFor="pf-q">Search</label><input id="pf-q" className="input" value={f.q} onChange={(e) => set({ q: e.target.value })} placeholder="Candidate, ID, exam or description" /></div>
          <div className="field"><label htmlFor="pf-exam">Exam</label><select id="pf-exam" className="select" value={f.examId} onChange={(e) => set({ examId: e.target.value })}><option value="">All exams</option>{(exams.data || []).map((e) => <option key={e._id} value={e._id}>{e.title}</option>)}</select></div>
          <div className="field"><label htmlFor="pf-type">Event type</label><select id="pf-type" className="select" value={f.type} onChange={(e) => set({ type: e.target.value })}><option value="">All types</option>{Object.entries(VIOLATION_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
          <div className="field"><label htmlFor="pf-src">Source</label><select id="pf-src" className="select" value={f.source} onChange={(e) => set({ source: e.target.value })}><option value="">All</option><option value="browser">Browser / device</option><option value="vision">Camera (vision)</option><option value="audio">Audio level</option></select></div>
          <div className="field"><label htmlFor="pf-sev">Severity</label><select id="pf-sev" className="select" value={f.severity} onChange={(e) => set({ severity: e.target.value })}><option value="">All</option><option value="high">High</option><option value="medium">Medium</option><option value="low">Low</option></select></div>
          <div className="field"><label htmlFor="pf-flag">Attempt status</label><select id="pf-flag" className="select" value={f.flagged} onChange={(e) => set({ flagged: e.target.value })}><option value="">All attempts</option><option value="true">Flagged for review</option></select></div>
          <div className="field"><label htmlFor="pf-from">From</label><input id="pf-from" className="input" type="date" value={f.from} onChange={(e) => set({ from: e.target.value })} /></div>
          <div className="field"><label htmlFor="pf-to">To</label><input id="pf-to" className="input" type="date" value={f.to} onChange={(e) => set({ to: e.target.value })} /></div>
          {qs && <button className="btn btn-ghost" onClick={() => setF(EMPTY)}>Clear filters</button>}
        </div>
      </Card>

      {r.loading ? <Loading /> : r.error ? <ErrorBox error={r.error} /> : (
        <>
          <div className="stats mt">
            <Stat label="Events (filtered)" value={r.data.violations.length} />
            <Stat label="Attempts with events" value={r.data.attempts.length} />
            <Stat label="Flagged attempts" value={r.data.attempts.filter((a) => a.flagged).length} alert={r.data.attempts.some((a) => a.flagged && (a.reviewStatus || 'pending') === 'pending')} />
            <Stat label="Browser / device" value={r.data.violations.filter((v) => v.source !== 'vision' && v.source !== 'audio').length} />
            <Stat label="Camera (vision)" value={r.data.violations.filter((v) => v.source === 'vision').length} />
            <Stat label="Audio level" value={r.data.violations.filter((v) => v.source === 'audio').length} />
          </div>
          <div className="card">
            <div className="card-head" style={{ borderBottom: 'none', paddingBottom: 0 }}>
              <div className="tabs" style={{ marginBottom: 0, width: '100%' }} role="tablist">
                <button role="tab" aria-selected={view === 'attempts'} className={`tab ${view === 'attempts' ? 'active' : ''}`} onClick={() => setView('attempts')}>By attempt ({r.data.attempts.length})</button>
                <button role="tab" aria-selected={view === 'events'} className={`tab ${view === 'events' ? 'active' : ''}`} onClick={() => setView('events')}>Event log ({r.data.violations.length})</button>
              </div>
            </div>
            {view === 'events' && (r.data.violations.length === 0 ? <Empty title="No proctoring events" text={qs ? 'No events match these filters.' : 'Events are recorded when students switch tabs, lose focus, lose camera/microphone or trigger sustained camera checks.'} /> : (
              <div className="table-wrap"><table>
                <thead><tr><th>Timestamp</th><th>Candidate</th><th>Exam / attempt</th><th>Event</th><th>Severity</th><th>Q</th><th>Details</th></tr></thead>
                <tbody>{r.data.violations.map((v) => (
                  <tr key={v._id} className={v.attemptFlagged ? 'flagged-row' : ''}>
                    <td className="small nowrap tabular">{fmtDate(v.timestamp)}<div className="xs faint">{new Date(v.timestamp).toLocaleTimeString()}</div></td>
                    <td><div className="cell-title">{v.studentName}</div><div className="xs muted mono">{v.studentCode}</div></td>
                    <td><div className="small">{v.examTitle}</div><div className="xs muted">Attempt {v.attemptNumber ?? '—'} · {v.attemptStatus === 'in_progress' ? <Badge tone="amber">live</Badge> : <Link to={`/admin/results/${v.attemptId}`}>result</Link>}</div></td>
                    <td className="nowrap">{VIOLATION_LABELS[v.type] || v.type}<div className="xs muted">{v.source}{v.repeatCount > 0 && ` · ×${v.repeatCount + 1} merged`}</div></td>
                    <td><SeverityBadge severity={v.severity} /></td>
                    <td>{v.questionNumber ? `Q${v.questionNumber}` : '—'}</td>
                    <td className="small">{v.description}{v.meta?.confidence !== undefined && <div className="xs muted">confidence {Math.round(v.meta.confidence * 100)}%{v.meta.model ? ` · ${v.meta.model}` : ''}</div>}</td>
                  </tr>
                ))}</tbody>
              </table></div>
            ))}
            {view === 'attempts' && (r.data.attempts.length === 0 ? <Empty title="No attempts with events" /> : (
              <div className="table-wrap"><table>
                <thead><tr><th>Candidate</th><th>Exam</th><th className="right">Events</th><th className="right">High</th><th>Escalation</th><th>Types</th><th>Window</th><th /></tr></thead>
                <tbody>{r.data.attempts.map((a) => (
                  <tr key={a.attemptId} className={a.flagged ? 'flagged-row' : ''}>
                    <td><div className="cell-title">{a.studentName}</div><div className="xs muted mono">{a.studentCode}</div></td>
                    <td className="small">{a.examTitle}{a.attemptStatus === 'in_progress' && <> <Badge tone="amber">live</Badge></>}</td>
                    <td className="right tabular"><strong>{a.total}</strong></td>
                    <td className="right">{a.high ? <Badge tone="red">{a.high}</Badge> : '0'}</td>
                    <td><div className="row" style={{ gap: 4 }}><Badge tone={a.escalationLevel >= 4 ? 'red' : a.escalationLevel >= 3 ? 'amber' : 'gray'}>Level {a.escalationLevel}</Badge><FlagBadge attempt={{ flagged: a.flagged, reviewStatus: a.reviewStatus }} />{a.flagged && a.reviewStatus && a.reviewStatus !== 'pending' && <span className="xs muted">{REVIEW_LABEL[a.reviewStatus]}</span>}</div></td>
                    <td><div className="row" style={{ gap: 4 }}>{Object.entries(a.types).map(([t, n]) => <Badge key={t} tone="gray">{VIOLATION_LABELS[t]} × {n}</Badge>)}</div></td>
                    <td className="xs nowrap">{new Date(a.first).toLocaleTimeString()} – {new Date(a.last).toLocaleTimeString()}<div className="faint">{fmtDate(a.first).split(',')[0]}</div></td>
                    <td className="right">{a.attemptStatus === 'submitted' && <Link className="btn btn-sm" to={`/admin/results/${a.attemptId}`}>{a.flagged ? 'Review' : 'View'}</Link>}</td>
                  </tr>
                ))}</tbody>
              </table></div>
            ))}
          </div>
        </>
      )}

      <Card className="mt" title="Proctoring capabilities">
        <div className="grid grid-3" style={{ gap: 10 }}>
          {IMPLEMENTED.map(([t, d, how]) => (
            <div key={t} className="qr" style={{ margin: 0 }}><div className="row between"><strong className="small">{t}</strong><Badge tone="green">Active</Badge></div><p className="xs muted mt-s">{d}</p><p className="xs faint">{how}</p></div>
          ))}
          {EXPERIMENTAL.map(([t, d]) => (
            <div key={t} className="qr" style={{ margin: 0 }}><div className="row between"><strong className="small">{t}</strong><Badge tone="amber">Experimental · opt-in</Badge></div><p className="xs muted mt-s">{d}</p></div>
          ))}
          {PLANNED.map(([t, d]) => (
            <div key={t} className="qr" style={{ margin: 0 }}><div className="row between"><strong className="small">{t}</strong><Badge tone="gray">Planned</Badge></div><p className="xs muted mt-s">{d}</p></div>
          ))}
        </div>
        <p className="xs muted mt">Camera models run on the candidate's device; frames are never uploaded or stored. Detections require a sustained period and are de-duplicated before being recorded.</p>
      </Card>
    </>
  );
}
