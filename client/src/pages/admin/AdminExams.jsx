import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../api.js';
import { Badge, Card, ConfirmModal, Empty, ErrorBox, Loading, useApi, useToast } from '../../components/ui.jsx';
import { fmtDate } from '../../format.js';

export default function AdminExams() {
  const toast = useToast();
  const r = useApi(() => api('/exams'));
  const [confirm, setConfirm] = useState(null);
  const [busy, setBusy] = useState(false);

  const toggle = async (e) => {
    try {
      const status = e.status === 'published' ? 'draft' : 'published';
      await api(`/exams/${e._id}/status`, { method: 'PATCH', body: { status } });
      toast({ tone: 'success', text: `"${e.title}" ${status === 'published' ? 'published' : 'unpublished'}.` });
      r.reload();
    } catch (err) {
      toast({ tone: 'error', title: 'Could not change status', text: err.message });
    }
  };

  const remove = async () => {
    setBusy(true);
    try {
      await api(`/exams/${confirm._id}`, { method: 'DELETE' });
      toast({ tone: 'success', text: `"${confirm.title}" deleted.` });
      setConfirm(null);
      r.reload();
    } catch (err) {
      toast({ tone: 'error', title: 'Could not delete', text: err.message, duration: 7000 });
      setConfirm(null);
    } finally {
      setBusy(false);
    }
  };

  if (r.loading) return <Loading />;
  if (r.error) return <ErrorBox error={r.error} />;
  return (
    <>
      <div className="page-head">
        <div><h1>Examinations</h1><p className="muted">Create, edit, schedule and publish examinations.</p></div>
        <Link className="btn btn-primary" to="/admin/exams/create">+ Create exam</Link>
      </div>
      <Card pad={false}>
        {r.data.length === 0 ? <Empty title="No examinations yet" action={<Link className="btn btn-primary" to="/admin/exams/create">Create your first exam</Link>} /> : (
          <div className="table-wrap"><table>
            <thead><tr><th>Exam</th><th>Status</th><th className="right">Questions</th><th className="right">Marks</th><th className="right">Duration</th><th>Schedule</th><th className="right">Attempts</th><th className="right">Actions</th></tr></thead>
            <tbody>{r.data.map((e) => (
              <tr key={e._id}>
                <td><div className="cell-title">{e.title}</div><div className="xs muted">{e.subject}</div></td>
                <td>{e.status === 'published' ? <Badge tone="green">Published</Badge> : <Badge tone="gray">Draft</Badge>}</td>
                <td className="right tabular">{e.questionCount}</td>
                <td className="right tabular">{e.totalMarks}</td>
                <td className="right tabular nowrap">{e.duration} min</td>
                <td className="small nowrap">{e.scheduledAt ? fmtDate(e.scheduledAt) : <span className="muted">Open now</span>}</td>
                <td className="right tabular">{e.submittedCount}{e.attemptCount > e.submittedCount && <span className="xs muted"> (+{e.attemptCount - e.submittedCount} live)</span>}</td>
                <td className="right">
                  <div className="row" style={{ justifyContent: 'flex-end', flexWrap: 'nowrap' }}>
                    <Link className="btn btn-sm" to={`/admin/exams/${e._id}/edit`}>Edit</Link>
                    <button className="btn btn-sm" onClick={() => toggle(e)}>{e.status === 'published' ? 'Unpublish' : 'Publish'}</button>
                    <Link className="btn btn-sm" to={`/admin/analytics?exam=${e._id}`}>Report</Link>
                    <button className="btn btn-sm btn-danger" onClick={() => setConfirm(e)}>Delete</button>
                  </div>
                </td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </Card>
      {confirm && (
        <ConfirmModal danger busy={busy} title="Delete examination?" confirmLabel="Delete"
          message={confirm.attemptCount > 0
            ? `"${confirm.title}" has ${confirm.attemptCount} attempt(s). Exams with attempts cannot be deleted so results and proctoring records are preserved — unpublish it instead.`
            : `"${confirm.title}" and its ${confirm.questionCount} question(s) will be permanently deleted.`}
          onConfirm={remove} onClose={() => setConfirm(null)} />
      )}
    </>
  );
}
