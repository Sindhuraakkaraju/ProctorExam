import ProctoringTimeline from './ProctoringTimeline.jsx';

const ESCALATION_TITLE = { warning: 'Warning shown', final_warning: 'Final warning shown', auto_submitted: 'Violation limit reached — submitted automatically', flagged: 'Flagged for review' };
import { useState } from 'react';
import { api, download, openPdf } from '../api.js';
import { Badge, BarList, Card, Empty, ErrorBox, FlagBadge, ScoreRing, SeverityBadge, Stat, toneFor } from './ui.jsx';
import { EXEC_STATUS, LANG_LABEL, REVIEW_LABEL, fmtDate, fmtDuration, fmtPct, fmtTime, VIOLATION_LABELS } from '../format.js';

const KEYS = 'ABCDEF';
const STATUS_TONE = { correct: 'green', incorrect: 'red', partial: 'amber', unanswered: 'gray' };

function ExecBadge({ status }) {
  const [tone, label] = EXEC_STATUS[status] || ['gray', status || '—'];
  return <Badge tone={tone}>{label}</Badge>;
}

function SubmissionDetail({ s, isAdmin }) {
  return (
    <details className="qr" style={{ padding: '10px 12px' }}>
      <summary style={{ cursor: 'pointer' }} className="row between">
        <span className="row" style={{ gap: 6 }}>
          <span className="small strong">{fmtTime(s.submittedAt)}</span>
          <Badge tone="outline">{LANG_LABEL[s.language] || s.language}</Badge>
          <ExecBadge status={s.status} />
        </span>
        <span className="small tabular">{s.status === 'service_error' ? 'not graded' : `${s.passed}/${s.total} tests · ${s.score}/${s.marks}`}</span>
      </summary>
      <pre className="block mt-s" style={{ maxHeight: 320 }}>{s.code}</pre>
      <div className="mt-s">
        {s.results.map((r, i) => (
          <div key={i} className="test-row" style={{ padding: '6px 0' }}>
            <span className={`test-icon ${r.skipped ? 'skip' : r.passed ? 'pass' : 'fail'}`}>{r.skipped ? '–' : r.passed ? '✓' : '✕'}</span>
            <div className="small" style={{ minWidth: 0 }}>
              <strong>{r.name}</strong> {r.hidden && <Badge tone="gray">hidden</Badge>} {r.status && r.status !== 'ok' && <ExecBadge status={r.status} />}
              {(!r.hidden || isAdmin) && r.input !== undefined && !r.compileOutput && (
                <div className="io-grid">
                  <div><div className="xs muted">Input</div><pre className="block light">{r.input || '(empty)'}</pre></div>
                  <div><div className="xs muted">Expected</div><pre className="block light">{r.expected}</pre></div>
                  <div><div className="xs muted">Output</div><pre className="block light">{r.stdout || '(no output)'}</pre></div>
                </div>
              )}
              {r.compileOutput && <pre className="block">{r.compileOutput}</pre>}
              {(!r.hidden || isAdmin) && r.stderr && <pre className="block">{r.stderr}</pre>}
            </div>
            <span />
          </div>
        ))}
      </div>
    </details>
  );
}

function ReviewPanel({ result, onSaved }) {
  const [status, setStatus] = useState(result.review?.status || 'pending');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await api(`/attempts/${result._id}/review`, { method: 'PATCH', body: { status, note } });
      onSaved(r.review);
      setNote('');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };
  const history = result.review?.history || [];
  return (
    <Card title="Faculty review" className="no-print">
      <p className="small muted mb">Record the outcome of your review. Proctoring signals are risk indicators; flagging does not change marks.</p>
      <div className="form-grid">
        <div className="field">
          <label htmlFor="review-status">Review outcome</label>
          <select id="review-status" className="select" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="pending">Pending review</option>
            <option value="no_concern">Reviewed — no concern</option>
            <option value="concern_noted">Reviewed — concern noted</option>
          </select>
        </div>
        <div className="field span-all">
          <label htmlFor="review-note">Note (visible to faculty only)</label>
          <textarea id="review-note" className="textarea" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Reviewed timestamps; events coincide with a reported network issue." />
        </div>
      </div>
      <ErrorBox error={error} />
      <button className="btn btn-primary mt" onClick={save} disabled={busy}>{busy ? 'Saving…' : 'Save review'}</button>
      {history.length > 0 && (
        <>
          <hr className="divider" />
          <h3 className="mb">Audit history</h3>
          <ul className="timeline">
            {[...history].reverse().map((h, i) => (
              <li key={i}><div><strong>{REVIEW_LABEL[h.status]}</strong> · {h.by} · <span className="muted">{fmtDate(h.at)}</span>{h.note && <div className="small muted">{h.note}</div>}</div></li>
            ))}
          </ul>
        </>
      )}
    </Card>
  );
}

export default function ResultView({ result: initial, showStudent = false, isAdmin = false }) {
  const [result, setResult] = useState(initial);
  const [tab, setTab] = useState('questions');
  const [filter, setFilter] = useState('all');

  if (result.status !== 'submitted') {
    return <Card><Empty title="Attempt in progress" text="Results are available after the attempt is submitted." /></Card>;
  }
  const qs = result.questionResults.filter((r) => filter === 'all' || r.status === filter);
  const subsFor = (qid) => (result.codeSubmissions || []).filter((s) => s.questionId === qid);
  const hasCoding = result.questionResults.some((r) => r.type === 'coding');
  const counts = (s) => result.questionResults.filter((r) => r.status === s).length;

  return (
    <div className="stack">
      <div className="card card-pad">
        <div className="row between" style={{ alignItems: 'center' }}>
          <div className="row" style={{ gap: 18 }}>
            <ScoreRing value={result.percentage} />
            <div>
              <h1>{result.examTitle}</h1>
              <p className="muted small mt-s">
                {showStudent && result.student && <>{result.student.name} ({result.student.studentId}) · </>}
                Attempt {result.attemptNumber} · Submitted {fmtDate(result.submittedAt)}
                {result.submitReason === 'timeout' && ' · submitted automatically when time ran out'}
                {result.submitReason === 'violation_threshold' && ' · submitted automatically: proctoring violation limit reached'}
                {result.submitReason === 'exit' && ' · submitted when the student left the exam'}
              </p>
              <div className="row mt-s">
                <Badge tone={result.passed ? 'green' : 'red'}>{result.passed ? 'Passed' : 'Not passed'}</Badge>
                <Badge tone={result.qualifyingViolationCount ? 'red' : result.violationCount ? 'amber' : 'green'}>{result.qualifyingViolationCount ?? result.violationCount} violation{(result.qualifyingViolationCount ?? result.violationCount) === 1 ? '' : 's'}{result.violationCount > (result.qualifyingViolationCount ?? result.violationCount) ? ` · ${result.violationCount} events` : ''}</Badge>
                {isAdmin && result.academicSnapshot?.department && <Badge tone="gray">{result.academicSnapshot.department} · {result.academicSnapshot.section} · {result.academicSnapshot.batch}</Badge>}
                <FlagBadge attempt={result} />
              </div>
            </div>
          </div>
          <div className="row no-print">
            <button className="btn" onClick={() => openPdf(`/reports/attempt/${result._id}/pdf`, 'report.pdf').catch(() => {})}>View PDF report</button>
            <button className="btn btn-primary" onClick={() => download(`/reports/attempt/${result._id}/pdf?download=1`, 'report.pdf').catch(() => {})}>Download PDF</button>
          </div>
        </div>
      </div>

      <div className="stats" style={{ marginBottom: 0 }}>
        <Stat label="Score" value={`${result.score} / ${result.totalMarks}`} hint={hasCoding ? `MCQ ${result.mcqScore ?? result.score} · coding ${result.codingScore ?? 0}` : `${result.totalQuestions} questions`} />
        <Stat label="Percentage" value={fmtPct(result.percentage)} hint={result.passed ? 'Pass' : 'Below pass mark'} />
        <Stat label="Accuracy" value={fmtPct(result.accuracy)} hint={`fully correct of ${result.attemptedCount} attempted`} />
        <Stat label="Correct / incorrect" value={`${result.correctCount} / ${result.incorrectCount}`} hint={`${result.partialCount ? `${result.partialCount} partial · ` : ''}${result.unansweredCount} unanswered`} />
        <Stat label="Time taken" value={fmtDuration(result.timeTaken)} hint={`${fmtDuration(result.timeRemaining)} remaining`} />
      </div>

      {result.flagged && (
        <Card title={<div className="row"><h2>Integrity review</h2><FlagBadge attempt={result} /></div>}>
          <p className="small">{result.submitReason === 'violation_threshold' ? 'This attempt was submitted automatically when the qualifying proctoring violation limit was reached' : 'This attempt reached the flag threshold for repeated proctoring events'} ({result.flagReason}). {isAdmin ? 'Review the event log and context before drawing any conclusion.' : 'Faculty will review the recorded events. Flagging is not a finding of misconduct and does not change your marks.'}</p>
          {result.escalationHistory?.length > 0 && (
            <ul className="timeline mt">
              {result.escalationHistory.map((h, i) => (
                <li key={i} className={h.key === 'auto_submitted' || h.level >= 4 ? 'l4' : h.key === 'final_warning' || h.level === 3 ? 'l3' : ''}><div><strong>{ESCALATION_TITLE[h.key] || `Level ${h.level}`}</strong> at qualifying violation {h.count} · {VIOLATION_LABELS[h.type] || h.type} · <span className="muted">{fmtTime(h.at)}</span></div></li>
              ))}
            </ul>
          )}
        </Card>
      )}
      {isAdmin && <ReviewPanel result={result} onSaved={(review) => setResult({ ...result, review })} />}

      <Card title="Topic-wise performance">
        <BarList threshold={70} items={result.topicPerformance.map((t) => ({ label: t.topic, sub: `${t.correct}/${t.total} correct${t.partial ? `, ${t.partial} partial` : ''}`, value: t.scorePercent }))} />
        <p className="xs faint mt">Dashed line marks the 70% threshold. Topics below it are improvement areas.</p>
      </Card>

      <div className="card">
        <div className="card-head" style={{ borderBottom: 'none', paddingBottom: 0 }}>
          <div className="tabs" style={{ marginBottom: 0, width: '100%' }} role="tablist">
            <button role="tab" aria-selected={tab === 'questions'} className={`tab ${tab === 'questions' ? 'active' : ''}`} onClick={() => setTab('questions')}>Question-wise analysis</button>
            <button role="tab" aria-selected={tab === 'proctoring'} className={`tab ${tab === 'proctoring' ? 'active' : ''}`} onClick={() => setTab('proctoring')}>Proctoring timeline ({result.violations.length})</button>
          </div>
        </div>
        <div className="card-body">
          {tab === 'questions' && (
            <>
              <div className="row mb">
                {['all', 'correct', 'partial', 'incorrect', 'unanswered'].filter((f) => f !== 'partial' || counts('partial')).map((f) => (
                  <button key={f} className={`btn btn-sm ${filter === f ? 'btn-primary' : ''}`} onClick={() => setFilter(f)}>
                    {f[0].toUpperCase() + f.slice(1)} ({f === 'all' ? result.questionResults.length : counts(f)})
                  </button>
                ))}
              </div>
              {qs.length === 0 && <Empty title="No questions in this filter" />}
              {qs.map((r) => (
                <div className="qr" key={r.questionId}>
                  <div className="row between">
                    <div className="row">
                      <strong>Q{r.number}.</strong>
                      {r.type === 'coding' && <Badge tone="violet">Coding</Badge>}
                      <Badge tone="blue">{r.topic}</Badge>
                      <Badge tone={STATUS_TONE[r.status]}>{r.status}</Badge>
                      {r.markedForReview && <Badge tone="violet">marked for review</Badge>}
                    </div>
                    <span className="small muted tabular">{r.marksAwarded} / {r.marks}</span>
                  </div>
                  {r.type === 'coding' ? (
                    <>
                      <p className="mt-s strong">{r.title}</p>
                      <p className="small muted">
                        {r.submissionCount ? `${r.submissionCount} submission(s) · best: ${r.testsPassed}/${r.testsTotal} tests` : 'No code was submitted.'}
                        {r.draftNotSubmitted && ' A draft was saved but never submitted, so it was not graded.'}
                      </p>
                      {subsFor(r.questionId).length > 0 && (
                        <div className="mt-s stack" style={{ gap: 6 }}>
                          {subsFor(r.questionId).map((s) => <SubmissionDetail key={s._id} s={s} isAdmin={isAdmin} />)}
                        </div>
                      )}
                      {!subsFor(r.questionId).length && r.code && <pre className="block mt-s">{r.code}</pre>}
                    </>
                  ) : (
                    <>
                      <p className="mt-s" style={{ fontWeight: 550 }}>{r.questionText}</p>
                      <div className="grid grid-2 mt-s" style={{ gap: 6 }}>
                        {r.options.map((o, i) => (
                          <div key={i} className={`qr-opt ${i === r.correctAnswer ? 'correct' : i === r.selected ? 'wrong' : ''}`}>
                            <strong>{KEYS[i]}.</strong> {o}
                            {i === r.selected && <span className="xs">(your answer)</span>}
                            {i === r.correctAnswer && <span className="xs">✓ correct</span>}
                          </div>
                        ))}
                      </div>
                      {r.explanation && <p className="small muted mt-s"><strong>Explanation:</strong> {r.explanation}</p>}
                    </>
                  )}
                </div>
              ))}
            </>
          )}
          {tab === 'proctoring' && (
            <>
              <p className="small muted mb">Everything recorded during the attempt, in order. Events marked <strong>counts</strong> are qualifying violations (they count towards automatic submission); <strong>info</strong> entries are context only. Repeats of a continuing event are merged. Camera signals are risk indicators for review, not proof of misconduct.</p>
              <ProctoringTimeline result={result} isAdmin={isAdmin} />
            </>
          )}
        </div>
      </div>
    </div>
  );
}

export { toneFor };
