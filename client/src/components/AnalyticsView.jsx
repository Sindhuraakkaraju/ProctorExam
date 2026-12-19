import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import { Badge, BarList, Card, Empty, ErrorBox, Stat, TrendChart } from './ui.jsx';
import { SUBMIT_REASON, fmtDateShort, fmtPct } from '../format.js';
import { useAiStatus } from './useAiStatus.js';

export function AiSummary({ endpoint, body, label = 'Generate AI summary', disabledReason }) {
  const ai = useAiStatus();
  const [state, setState] = useState({ loading: false, data: null, error: null });
  const run = async () => {
    setState({ loading: true, data: null, error: null });
    try {
      setState({ loading: false, data: await api(endpoint, { method: 'POST', body }), error: null });
    } catch (error) {
      setState({ loading: false, data: null, error });
    }
  };
  return (
    <Card title={<div className="row"><h2>AI performance summary</h2><Badge tone="violet">Gemini</Badge></div>}
      actions={ai?.enabled && <button className="btn btn-sm" onClick={run} disabled={state.loading || Boolean(disabledReason)}>{state.loading ? 'Generating…' : label}</button>}>
      {!ai?.enabled ? (
        <p className="small muted">Gemini is not configured on the server, so AI summaries are unavailable. All scores, analytics and recommendations on this page are calculated deterministically from actual attempts and work without AI. To enable, set <span className="mono">GEMINI_API_KEY</span> in <span className="mono">server/.env</span>.</p>
      ) : disabledReason ? (
        <p className="small muted">{disabledReason}</p>
      ) : (
        <>
          <ErrorBox error={state.error} />
          {!state.data && !state.error && <p className="small muted">Gemini writes a narrative summary from the already-computed analytics. It does not change any scores.</p>}
          {state.data && (
            <div className="stack" style={{ gap: 12 }}>
              <p>{state.data.summary}</p>
              {state.data.keyPoints?.length > 0 && <div><h3>Key points</h3><ul className="instructions-list small">{state.data.keyPoints.map((k, i) => <li key={i}>{k}</li>)}</ul></div>}
              {state.data.recommendations?.length > 0 && <div><h3>Suggested actions</h3><ul className="instructions-list small">{state.data.recommendations.map((k, i) => <li key={i}>{k}</li>)}</ul></div>}
              <p className="xs faint">AI-generated text — verify before relying on it.</p>
            </div>
          )}
        </>
      )}
    </Card>
  );
}

export default function AnalyticsView({ data, resultLink, aiBody }) {
  if (!data.completedExams) {
    return (
      <Card>
        <Empty title="No completed exams yet" text="Analytics, strengths, weak areas and recommendations are calculated from real exam attempts and will appear after the first submission." action={resultLink === '/student/result' && <Link className="btn btn-primary" to="/student/exams">Go to examinations</Link>} />
      </Card>
    );
  }
  return (
    <div className="stack">
      <div className="stats" style={{ marginBottom: 0 }}>
        <Stat label="Completed exams" value={data.completedExams} />
        <Stat label="Average score" value={fmtPct(data.averageScore)} />
        <Stat label="Best score" value={fmtPct(data.bestScore)} />
        <Stat label="Overall accuracy" value={fmtPct(data.accuracy)} hint="correct ÷ attempted" />
        <Stat label="Proctoring events" value={data.totalViolations} hint="across all attempts" />
      </div>

      <div className="grid grid-2">
        <Card title="Score trend"><TrendChart points={[...data.history].reverse().map((h) => ({ label: h.examTitle, value: h.percentage }))} /></Card>
        <Card title="Topic-wise performance">
          <BarList threshold={data.threshold} items={data.topicStats.map((t) => ({ label: t.topic, sub: `${t.correct}/${t.total} correct · accuracy ${fmtPct(t.accuracy)}`, value: t.scorePercent }))} />
        </Card>
      </div>

      <div className="grid grid-2">
        <Card title="Strengths">
          {data.strengths.length === 0 ? <p className="small muted">No topics at or above {data.threshold}% yet.</p> : (
            <div className="row">{data.strengths.map((t) => <Badge key={t.topic} tone="green">{t.topic} · {fmtPct(t.scorePercent)}</Badge>)}</div>
          )}
        </Card>
        <Card title={`Improvement areas (below ${data.threshold}%)`}>
          {data.weaknesses.length === 0 ? <p className="small muted">No weak topics — every topic is at or above {data.threshold}%.</p> : (
            <div className="row">{data.weaknesses.map((t) => <Badge key={t.topic} tone={t.scorePercent < 40 ? 'red' : 'amber'}>{t.topic} · {fmtPct(t.scorePercent)}</Badge>)}</div>
          )}
        </Card>
      </div>

      <Card title="Personalised recommendations">
        <p className="xs faint mb">Generated from your actual topic results and exam behaviour.</p>
        {data.recommendations.map((r, i) => (
          <div key={i} className={`rec ${r.priority}`}>
            <div className="row between"><strong>{r.title}</strong><Badge tone={r.priority === 'high' ? 'red' : r.priority === 'medium' ? 'amber' : 'blue'}>{r.priority}</Badge></div>
            <p className="small mt-s">{r.detail}</p>
          </div>
        ))}
      </Card>

      <AiSummary endpoint="/ai/student-summary" body={aiBody} />

      <Card title="Exam history" pad={false}>
        <HistoryTable history={data.history} resultLink={resultLink} />
      </Card>
    </div>
  );
}

export function HistoryTable({ history, resultLink }) {
  if (!history.length) return <Empty title="No exams completed yet" />;
  return (
    <div className="table-wrap">
      <table>
        <thead><tr><th>Exam</th><th>Date</th><th className="right">Score</th><th className="right">Percentage</th><th className="right">Accuracy</th><th className="right">Events</th><th>Status</th><th /></tr></thead>
        <tbody>
          {history.map((h) => (
            <tr key={h.attemptId}>
              <td className="cell-title">{h.examTitle}</td>
              <td className="nowrap">{fmtDateShort(h.submittedAt)}</td>
              <td className="right tabular">{h.score} / {h.totalMarks}</td>
              <td className="right tabular">{fmtPct(h.percentage)}</td>
              <td className="right tabular">{fmtPct(h.accuracy)}</td>
              <td className="right"><Badge tone={h.violationCount ? 'amber' : 'green'}>{h.violationCount}</Badge></td>
              <td>
                <Badge tone={h.passed ? 'green' : 'red'}>{h.passed ? 'Passed' : 'Not passed'}</Badge>
                {(h.submitReason === 'timeout' || h.submitReason === 'violation_threshold' || h.submitReason === 'exit') && <> <Badge tone={SUBMIT_REASON[h.submitReason][0]}>{SUBMIT_REASON[h.submitReason][1]}</Badge></>}
              </td>
              <td className="right"><Link className="btn btn-sm" to={`${resultLink}/${h.attemptId}`}>View</Link></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
