import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../../api.js';
import { Badge, BarList, Card, Empty, ErrorBox, Loading, Stat, useApi } from '../../components/ui.jsx';
import { AiSummary } from '../../components/AnalyticsView.jsx';
import { downloadCsv, fmtDate, fmtDuration, fmtPct, VIOLATION_LABELS } from '../../format.js';

function ExamReport({ examId }) {
  const r = useApi(() => api(`/analytics/exams/${examId}`), [examId]);
  if (r.loading) return <Loading />;
  if (r.error) return <ErrorBox error={r.error} />;
  const { exam, summary: s, topicPerformance, questionStats, candidates } = r.data;

  const exportCsv = () => downloadCsv(`${exam.title.replace(/\W+/g, '_')}_report.csv`, candidates.map((c) => ({
    student_id: c.studentCode, name: c.studentName, score: c.score, total_marks: c.totalMarks, percentage: c.percentage,
    accuracy: c.accuracy, correct: c.correctCount, incorrect: c.incorrectCount, unanswered: c.unansweredCount,
    time_taken_sec: c.timeTaken, proctoring_events: c.violationCount, flagged_for_review: c.flagged ? 'YES' : 'NO', review_status: c.reviewStatus || '',
    mcq_score: c.mcqScore, coding_score: c.codingScore, result: c.passed ? 'PASS' : 'FAIL', submitted_at: c.submittedAt,
  })));

  return (
    <div className="stack">
      <div className="card card-pad">
        <div className="row between">
          <div>
            <h2>{exam.title} — examination report</h2>
            <p className="small muted mt-s">{exam.subject} · {exam.questionCount} questions · {exam.totalMarks} marks · {exam.duration} min · pass mark {exam.passPercentage}% · generated {fmtDate(new Date())}</p>
          </div>
          <div className="row no-print">
            <button className="btn" onClick={exportCsv} disabled={!candidates.length}>Export CSV</button>
            <button className="btn" onClick={() => window.print()}>Print report</button>
          </div>
        </div>
      </div>
      {s.attempts === 0 ? <Card><Empty title="No submitted attempts yet" text="This report fills in from real attempts once candidates submit this exam." /></Card> : (
        <>
          <div className="stats" style={{ marginBottom: 0 }}>
            <Stat label="Submitted attempts" value={s.attempts} />
            <Stat label="Average score" value={fmtPct(s.averageScore)} hint={`Highest ${fmtPct(s.highestScore)} · lowest ${fmtPct(s.lowestScore)}`} />
            <Stat label="Pass rate" value={fmtPct(s.passRate)} hint={`${s.passCount} of ${s.attempts} passed`} />
            <Stat label="Average accuracy" value={fmtPct(s.averageAccuracy)} />
            <Stat label="Average time" value={fmtDuration(s.averageTimeTaken)} />
            <Stat label="Proctoring events" value={s.totalViolations} hint={`${s.attemptsWithEvents} attempt(s) with events`} />
            <Stat label="Flagged for review" value={s.flaggedAttempts} alert={s.flaggedAttempts > 0} />
          </div>
          <div className="grid grid-2">
            <Card title="Topic performance (all candidates)">
              <BarList threshold={70} items={topicPerformance.map((t) => ({ label: t.topic, sub: `${t.correct}/${t.total} responses correct`, value: t.scorePercent }))} />
            </Card>
            <Card title="Proctoring event types">
              {s.totalViolations === 0 ? <p className="small muted">No proctoring events for this exam.</p> : (
                <div className="stack" style={{ gap: 8 }}>
                  {Object.entries(VIOLATION_LABELS).map(([k, label]) => (
                    <div key={k} className="row between small"><span>{label}</span><Badge tone={s.violationTypes[k] ? 'amber' : 'gray'}>{s.violationTypes[k] || 0}</Badge></div>
                  ))}
                  <Link className="small mt-s no-print" to="/admin/proctoring">Open proctoring dashboard →</Link>
                </div>
              )}
            </Card>
          </div>
          <AiSummary endpoint="/ai/exam-summary" body={{ examId }} label="Generate report summary" />
          <Card title="Question difficulty (from actual responses)" pad={false}>
            <div className="table-wrap"><table>
              <thead><tr><th>#</th><th>Question</th><th>Topic</th><th className="right">Correct</th><th className="right">Partial</th><th className="right">Incorrect</th><th className="right">Unanswered</th><th style={{ width: 170 }}>Marks rate</th></tr></thead>
              <tbody>{questionStats.map((q) => (
                <tr key={q.questionId}>
                  <td>{q.number}</td>
                  <td className="small" style={{ maxWidth: 380 }}>{q.type === 'coding' && <Badge tone="violet">Coding</Badge>} {q.questionText}</td>
                  <td><Badge tone="blue">{q.topic}</Badge></td>
                  <td className="right tabular">{q.correct}</td>
                  <td className="right tabular">{q.partial || 0}</td>
                  <td className="right tabular">{q.incorrect}</td>
                  <td className="right tabular">{q.unanswered}</td>
                  <td><div className="row" style={{ flexWrap: 'nowrap' }}><div style={{ flex: 1 }}><BarListMini v={q.scoreRate ?? q.correctRate} /></div><span className="xs tabular">{fmtPct(q.scoreRate ?? q.correctRate)}</span></div></td>
                </tr>
              ))}</tbody>
            </table></div>
          </Card>
          <Card title="Candidate performance" pad={false}>
            <div className="table-wrap"><table>
              <thead><tr><th>Candidate</th><th className="right">Score</th><th className="right">%</th><th className="right">Accuracy</th><th className="right">C / I / U</th><th className="right">Time</th><th className="right">Events</th><th>Result</th><th className="no-print" /></tr></thead>
              <tbody>{candidates.map((c) => (
                <tr key={c.attemptId}>
                  <td><div className="cell-title">{c.studentName}</div><div className="xs muted mono">{c.studentCode}</div></td>
                  <td className="right tabular">{c.score}/{c.totalMarks}</td>
                  <td className="right tabular">{fmtPct(c.percentage)}</td>
                  <td className="right tabular">{fmtPct(c.accuracy)}</td>
                  <td className="right tabular">{c.correctCount} / {c.incorrectCount} / {c.unansweredCount}</td>
                  <td className="right tabular">{fmtDuration(c.timeTaken)}</td>
                  <td className="right"><Badge tone={c.violationCount ? 'amber' : 'green'}>{c.violationCount}</Badge></td>
                  <td><div className="row" style={{ gap: 4 }}><Badge tone={c.passed ? 'green' : 'red'}>{c.passed ? 'Pass' : 'Fail'}</Badge>{c.flagged && <Badge tone="red">Flagged</Badge>}</div></td>
                  <td className="right no-print"><Link className="btn btn-sm" to={`/admin/results/${c.attemptId}`}>View</Link></td>
                </tr>
              ))}</tbody>
            </table></div>
          </Card>
        </>
      )}
    </div>
  );
}

const BarListMini = ({ v }) => (
  <div className={`progress ${v >= 70 ? 'green' : v >= 40 ? 'amber' : 'red'}`}><span style={{ width: `${v}%` }} /></div>
);

export default function AdminAnalytics() {
  const [params, setParams] = useSearchParams();
  const all = useApi(() => api('/analytics/exams'));
  if (all.loading) return <Loading />;
  if (all.error) return <ErrorBox error={all.error} />;
  const selected = params.get('exam') || all.data.find((x) => x.summary.attempts > 0)?.exam._id || all.data[0]?.exam._id;

  return (
    <>
      <div className="page-head no-print">
        <div><h1>Analytics &amp; reports</h1><p className="muted">Examination statistics calculated from submitted attempts.</p></div>
      </div>
      <Card title="All examinations" pad={false} className="no-print">
        {all.data.length === 0 ? <Empty title="No examinations" /> : (
          <div className="table-wrap"><table>
            <thead><tr><th>Exam</th><th className="right">Attempts</th><th className="right">Average</th><th className="right">Pass rate</th><th>Weakest topic</th><th className="right">Events</th><th /></tr></thead>
            <tbody>{all.data.map(({ exam, summary, topicPerformance }) => (
              <tr key={exam._id} style={exam._id === selected ? { background: 'var(--blue-50)' } : undefined}>
                <td className="cell-title">{exam.title}</td>
                <td className="right tabular">{summary.attempts}</td>
                <td className="right tabular">{summary.attempts ? fmtPct(summary.averageScore) : '—'}</td>
                <td className="right tabular">{summary.attempts ? fmtPct(summary.passRate) : '—'}</td>
                <td className="small">{topicPerformance[0] ? `${topicPerformance[0].topic} (${fmtPct(topicPerformance[0].scorePercent)})` : '—'}</td>
                <td className="right">{summary.totalViolations}</td>
                <td className="right"><button className="btn btn-sm" onClick={() => setParams({ exam: exam._id })}>{exam._id === selected ? 'Viewing' : 'View report'}</button></td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </Card>
      {selected && <div className="mt"><ExamReport examId={selected} /></div>}
    </>
  );
}
