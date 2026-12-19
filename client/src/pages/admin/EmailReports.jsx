// Email report management (faculty: own scope; management: all). Shows each result report's
// delivery status (pending / sent / failed / skipped), opens the PDF, and resends.
import { useState } from 'react';
import { api, openPdf } from '../../api.js';
import { Badge, Card, Empty, ErrorBox, Icon, Loading, PageHeader, Stat, useApi, useToast } from '../../components/ui.jsx';
import { fmtDate } from '../../format.js';

const TONE = { pending: 'amber', sent: 'green', failed: 'red', skipped: 'gray' };

export default function EmailReports() {
  const toast = useToast();
  const [status, setStatus] = useState('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const query = new URLSearchParams(Object.entries({ status, q, page }).filter(([, v]) => v)).toString();
  const r = useApi(() => api(`/reports?${query}`), [query]);
  const [busy, setBusy] = useState(null);
  const resend = async (row) => {
    setBusy(row.attemptId);
    try { const x = await api(`/reports/attempt/${row.attemptId}/resend`, { method: 'POST', body: {} }); toast({ tone: 'success', title: 'Queued', text: x.message }); r.reload(); } catch (ex) { toast({ tone: 'error', title: 'Not queued', text: ex.message }); } finally { setBusy(null); }
  };
  const view = (row) => openPdf(`/reports/attempt/${row.attemptId}/pdf`).catch((e) => toast({ tone: 'error', text: e.message }));
  const c = r.data?.counts;
  return (
    <div>
      <PageHeader title="Email reports" subtitle="After each submission the student's individual PDF report is emailed automatically. Track delivery and resend failed reports." actions={<button className="btn" onClick={r.reload}>{Icon.refresh} Refresh</button>} />
      {r.data && !r.data.email.configured && <div className="warn-box mb" style={{ marginBottom: 16 }}><strong>Email is not configured on the server.</strong> Reports wait as <em>pending</em> and are sent automatically once SMTP is set up (SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS and MAIL_FROM in <span className="mono">server/.env</span> — see README “Email setup”).</div>}
      {c && (
        <div className="stats">
          <Stat label="Sent" value={c.sent} icon={Icon.checkCircle} tone="green" />
          <Stat label="Pending" value={c.pending} icon={Icon.clock} tone="amber" />
          <Stat label="Failed" value={c.failed} icon={Icon.xCircle} tone="red" alert={c.failed > 0} />
          <Stat label="Skipped" value={c.skipped} icon={Icon.pause} hint="no email address or turned off by the student" />
        </div>
      )}
      <div className="card card-pad mb" style={{ marginBottom: 16 }}>
        <div className="filter-grid">
          <div className="field wide"><label htmlFor="rq">Search</label><input id="rq" className="input" placeholder="Student, exam or email address" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} /></div>
          <div className="field"><label htmlFor="rs">Status</label><select id="rs" className="select" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}><option value="">All</option>{Object.keys(TONE).map((s) => <option key={s} value={s}>{s}</option>)}</select></div>
        </div>
      </div>
      <Card pad={false}>
        {r.loading && !r.data ? <Loading /> : r.error ? <ErrorBox error={r.error} /> : r.data.rows.length === 0 ? <Empty title="No reports yet" text="A report is created for every exam submitted after this feature was enabled." /> : (
          <>
            <div className="table-wrap"><table>
              <thead><tr><th>Student</th><th>Exam</th><th>Email</th><th>Status</th><th>Tries</th><th>Updated</th><th /></tr></thead>
              <tbody>{r.data.rows.map((x) => (
                <tr key={x._id}>
                  <td className="cell-title">{x.studentName}</td>
                  <td className="small">{x.examTitle}</td>
                  <td className="small">{x.toEmail || '—'}</td>
                  <td><Badge tone={TONE[x.status]}>{x.status}</Badge>{x.lastError && <div className="xs muted" style={{ maxWidth: 260 }}>{x.lastError}</div>}</td>
                  <td className="tabular">{x.attempts || 0}</td>
                  <td className="small nowrap">{fmtDate(x.sentAt || x.updatedAt)}</td>
                  <td><div className="actions"><button className="btn btn-sm" onClick={() => view(x)}>{Icon.file} PDF</button>{(x.status === 'failed' || x.status === 'skipped') && <button className="btn btn-sm" disabled={busy === x.attemptId} onClick={() => resend(x)}>{Icon.send} Resend</button>}</div></td>
                </tr>
              ))}</tbody>
            </table></div>
            <div className="pager"><span className="xs muted">{r.data.total} reports · page {r.data.page} of {r.data.pages}</span><div className="row"><button className="btn btn-sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button><button className="btn btn-sm" disabled={page >= r.data.pages} onClick={() => setPage(page + 1)}>Next</button></div></div>
          </>
        )}
      </Card>
    </div>
  );
}
