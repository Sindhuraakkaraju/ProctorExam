import { useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { api, getToken } from '../../api.js';
import { Badge, Card, Empty, ErrorBox, FlagBadge, Loading, PageHeader, Stat, useApi, useToast } from '../../components/ui.jsx';
import ResultView from '../../components/ResultView.jsx';
import { fmtDate, fmtPct, SUBMIT_REASON } from '../../format.js';

const STATUS_OPTIONS = [
  ['all', 'All attempts'], ['submitted', 'All submitted'], ['manual', 'Submitted by student'], ['exit', 'Submitted on exit'],
  ['auto', 'Auto-submitted (any)'], ['timeout', 'Auto · time up'], ['violation_threshold', 'Auto · violation limit'],
  ['in_progress', 'In progress'], ['passed', 'Passed'], ['failed', 'Not passed'], ['flagged', 'Flagged for review'],
];
const FILTER_KEYS = ['departmentId', 'sectionId', 'batchId', 'examId', 'from', 'to', 'q', 'status', 'sort', 'page', 'pageSize'];

// Local calendar day → ISO bounds, so "from"/"to" mean the faculty member's own days.
const dayStart = (d) => (d ? new Date(`${d}T00:00:00`).toISOString() : '');
const dayEnd = (d) => (d ? new Date(`${d}T23:59:59.999`).toISOString() : '');

export default function AdminResults() {
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const f = Object.fromEntries(FILTER_KEYS.map((k) => [k, params.get(k) || '']));
  if (!f.status) f.status = params.get('outcome') === 'flagged' ? 'flagged' : 'all';
  if (!f.examId && params.get('exam')) f.examId = params.get('exam');
  const [search, setSearch] = useState(f.q);
  const opts = useApi(() => api('/results/options'));
  const query = new URLSearchParams(Object.entries({ ...f, from: dayStart(f.from), to: dayEnd(f.to), page: f.page || '1', pageSize: f.pageSize || '25' }).filter(([, v]) => v && v !== 'all')).toString();
  const r = useApi(() => api(`/results?${query}`), [query]);

  // Debounced search box → URL.
  useEffect(() => {
    const t = setTimeout(() => { if (search !== f.q) update({ q: search }); }, 350);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);

  function update(patch) {
    const next = { ...f, ...patch };
    if (!('page' in patch)) next.page = '';
    if ('departmentId' in patch) next.sectionId = '';
    setParams(Object.fromEntries(Object.entries(next).filter(([, v]) => v && v !== 'all')), { replace: true });
  }

  const exportCsv = async () => {
    try {
      const res = await fetch(`/api/results/export.csv?${query}`, { headers: { Authorization: `Bearer ${getToken()}` } });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `Export failed (${res.status})`);
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement('a');
      a.href = url;
      a.download = `exam-results-${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      toast({ tone: 'error', title: 'Export failed', text: err.message });
    }
  };

  if (opts.error) return <ErrorBox error={opts.error} />;
  const o = opts.data;
  const dep = o?.departments.find((d) => d._id === f.departmentId);
  const data = r.data;
  const sel = (id, label, value, onChange, options, disabled) => (
    <div className="field"><label htmlFor={id}>{label}</label><select id={id} className="select" value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>{options}</select></div>
  );

  return (
    <>
      <PageHeader title="Results & analytics" subtitle={o ? (o.allDepartments ? 'All departments and sections.' : `Your assigned classes: ${o.departments.map((d) => `${d.code}${d.sections.length && d.sections.length < 10 ? ` (${d.sections.map((s) => s.name).join(', ')})` : ''}`).join('; ')}`) : ' '}
        actions={<><button className="btn" onClick={() => window.print()}>Print</button><button className="btn" onClick={exportCsv} disabled={!data?.total}>Export CSV</button></>} />
      <Card>
        <div className="filter-grid">
          {sel('rf-dep', 'Department', f.departmentId, (v) => update({ departmentId: v }), [<option key="" value="">{o?.allDepartments ? 'All departments' : 'All my departments'}</option>, ...(o?.departments || []).map((d) => <option key={d._id} value={d._id}>{d.code} — {d.name}{d.active ? '' : ' (inactive)'}</option>)])}
          {sel('rf-sec', 'Section', f.sectionId, (v) => update({ sectionId: v }), [<option key="" value="">All sections</option>, ...(dep?.sections || []).map((s) => <option key={s._id} value={s._id}>Section {s.name}</option>)], !dep)}
          {sel('rf-bat', 'Batch / academic year', f.batchId, (v) => update({ batchId: v }), [<option key="" value="">All batches</option>, ...(o?.batches || []).map((b) => <option key={b._id} value={b._id}>{b.label}</option>)])}
          {sel('rf-exam', 'Exam', f.examId, (v) => update({ examId: v }), [<option key="" value="">All exams</option>, ...(o?.exams || []).map((e) => <option key={e._id} value={e._id}>{e.title}</option>)])}
          {sel('rf-status', 'Submission status', f.status || 'all', (v) => update({ status: v }), STATUS_OPTIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>))}
          <div className="field"><label htmlFor="rf-from">From (attempt date)</label><input id="rf-from" type="date" className="input" value={f.from} onChange={(e) => update({ from: e.target.value })} /></div>
          <div className="field"><label htmlFor="rf-to">To</label><input id="rf-to" type="date" className="input" value={f.to} min={f.from || undefined} onChange={(e) => update({ to: e.target.value })} /></div>
          <div className="field wide"><label htmlFor="rf-q">Student name or roll number</label><input id="rf-q" className="input" value={search} placeholder="Search…" onChange={(e) => setSearch(e.target.value)} /></div>
          {sel('rf-sort', 'Sort by', f.sort || 'started_desc', (v) => update({ sort: v }), [['started_desc', 'Newest first'], ['started_asc', 'Oldest first'], ['percentage_desc', 'Highest %'], ['percentage_asc', 'Lowest %'], ['name_asc', 'Name A–Z'], ['violations_desc', 'Most violations']].map(([v, l]) => <option key={v} value={v}>{l}</option>))}
          <div><button className="btn btn-ghost" onClick={() => { setSearch(''); setParams({}, { replace: true }); }}>Reset filters</button></div>
        </div>
      </Card>

      {r.error ? <div className="mt"><ErrorBox error={r.error} /></div> : !data ? <Loading /> : (
        <>
          <div className="stats mt">
            <Stat label="Matching attempts" value={data.total} hint={`${data.summary.attempts} submitted · ${data.summary.inProgress} in progress`} />
            <Stat label="Average score" value={fmtPct(data.summary.averagePercentage)} hint={data.summary.attempts ? `range ${fmtPct(data.summary.lowestPercentage)} – ${fmtPct(data.summary.highestPercentage)}` : 'no submitted attempts'} />
            <Stat label="Pass rate" value={fmtPct(data.summary.passRate)} hint={`${data.summary.passed} passed`} />
            <Stat label="Auto-submitted" value={data.summary.autoSubmittedByViolations + data.summary.autoSubmittedByTimer} hint={`${data.summary.autoSubmittedByViolations} violation limit · ${data.summary.autoSubmittedByTimer} time up`} />
            <Stat label="Flagged for review" value={data.summary.flagged} hint={`avg ${data.summary.averageViolations ?? 0} violations / attempt`} />
          </div>

          {data.byClass.length > 0 && (
            <Card title="Class-wise performance" pad={false} className="mt">
              <div className="table-wrap"><table>
                <thead><tr><th>Department</th><th>Section</th><th>Batch</th><th className="right">Submitted</th><th className="right">Average</th><th className="right">Pass rate</th><th className="right">Auto (violations)</th><th className="right">Avg violations</th></tr></thead>
                <tbody>{data.byClass.map((c, i) => (
                  <tr key={i}>
                    <td>{c.department || <span className="muted">Not recorded</span>}</td><td>{c.section || '—'}</td><td>{c.batch || '—'}</td>
                    <td className="right tabular">{c.attempts}</td><td className="right tabular">{fmtPct(c.averagePercentage)}</td><td className="right tabular">{fmtPct(c.passRate)}</td>
                    <td className="right tabular">{c.autoSubmittedByViolations}</td><td className="right tabular">{c.averageViolations ?? 0}</td>
                  </tr>
                ))}</tbody>
              </table></div>
              <p className="xs muted" style={{ padding: '8px 14px' }}>Grouped by the class each student was in when they took the exam. "Not recorded": attempts from before academic details were collected.</p>
            </Card>
          )}

          <Card pad={false} className="mt">
            {data.rows.length === 0 ? <Empty title="No attempts match these filters" text="Try widening the filters." /> : (
              <>
                <div className="table-wrap"><table>
                  <thead><tr><th>Student</th><th>Class</th><th>Exam</th><th>Attempt date</th><th>Status</th><th className="right">Marks</th><th className="right">%</th><th className="right">Violations</th><th /></tr></thead>
                  <tbody>{data.rows.map((a) => {
                    const [tone, label] = a.status === 'in_progress' ? ['amber', 'In progress'] : (SUBMIT_REASON[a.submitReason] || SUBMIT_REASON.manual);
                    return (
                      <tr key={a._id} className={a.flagged ? 'flagged-row' : ''}>
                        <td><div className="cell-title">{a.studentName || '—'}</div><div className="xs muted mono">{a.studentCode}</div></td>
                        <td className="small">{a.department ? <>{a.department}<div className="xs muted">Sec {a.section} · {a.batch}</div></> : <span className="muted">—</span>}</td>
                        <td><div>{a.examTitle}</div><div className="xs muted">Attempt {a.attemptNumber}</div></td>
                        <td className="small nowrap">{fmtDate(a.startedAt)}</td>
                        <td><div className="row" style={{ gap: 4 }}><Badge tone={tone}>{label}</Badge>{a.status === 'submitted' && <Badge tone={a.passed ? 'green' : 'red'}>{a.passed ? 'Pass' : 'Fail'}</Badge>}<FlagBadge attempt={{ flagged: a.flagged, review: { status: a.reviewStatus } }} /></div></td>
                        <td className="right tabular">{a.status === 'submitted' ? `${a.score}/${a.totalMarks}` : '—'}</td>
                        <td className="right tabular">{a.status === 'submitted' ? fmtPct(a.percentage) : '—'}</td>
                        <td className="right"><Badge tone={a.qualifyingViolationCount ? 'red' : 'green'}>{a.qualifyingViolationCount}</Badge>{a.violationCount > a.qualifyingViolationCount && <div className="xs muted">{a.violationCount} events</div>}</td>
                        <td className="right nowrap">
                          {a.status === 'submitted' && <Link className="btn btn-sm" to={`/admin/results/${a._id}`}>Result & timeline</Link>}{' '}
                          <Link className="btn btn-sm btn-ghost" to={`/admin/candidates/${a.studentId}`}>History</Link>
                        </td>
                      </tr>
                    );
                  })}</tbody>
                </table></div>
                <div className="pager no-print">
                  <span className="small muted">Showing {(data.page - 1) * data.pageSize + 1}–{(data.page - 1) * data.pageSize + data.rows.length} of {data.total}</span>
                  <div className="row" style={{ gap: 6 }}>
                    <label className="xs muted" htmlFor="rf-size">Per page</label>
                    <select id="rf-size" className="select" style={{ width: 80 }} value={data.pageSize} onChange={(e) => update({ pageSize: e.target.value })}>{[10, 25, 50, 100].map((n) => <option key={n} value={n}>{n}</option>)}</select>
                    <button className="btn btn-sm" disabled={data.page <= 1} onClick={() => update({ page: String(data.page - 1) })}>← Previous</button>
                    <span className="small tabular">Page {data.page} of {data.pages}</span>
                    <button className="btn btn-sm" disabled={data.page >= data.pages} onClick={() => update({ page: String(data.page + 1) })}>Next →</button>
                  </div>
                </div>
              </>
            )}
          </Card>
        </>
      )}
    </>
  );
}

export function AdminResultDetail() {
  const { id } = useParams();
  const r = useApi(() => api(`/attempts/${id}`), [id]);
  if (r.loading) return <Loading />;
  if (r.error) return <ErrorBox error={r.error} />;
  return (
    <>
      <div className="page-head no-print">
        <Link to="/admin/results" className="small">← Results</Link>
        <button className="btn" onClick={() => window.print()}>Print</button>
      </div>
      <ResultView result={r.data} showStudent isAdmin />
    </>
  );
}
