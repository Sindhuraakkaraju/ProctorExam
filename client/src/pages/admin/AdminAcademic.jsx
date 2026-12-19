// Academic structure management (administrators with all-department access): departments,
// their sections, and batches. These lists drive registration, profile completion and every
// results filter. Entries in use are deactivated rather than deleted so past results keep
// their class names.
import { useState } from 'react';
import { api } from '../../api.js';
import { Badge, Card, ErrorBox, Loading, PageHeader, useApi, useToast } from '../../components/ui.jsx';

export default function AdminAcademic() {
  const toast = useToast();
  const r = useApi(() => api('/academic/structure/manage'));
  const [dep, setDep] = useState({ code: '', name: '' });
  const [secName, setSecName] = useState({});
  const [batch, setBatch] = useState({ startYear: '', endYear: '' });
  const call = async (path, method, body, ok) => {
    try {
      await api(path, { method, body });
      toast({ tone: 'success', text: ok });
      r.reload();
      return true;
    } catch (err) {
      toast({ tone: 'error', title: 'Not saved', text: err.message, duration: 7000 });
      return false;
    }
  };
  if (r.loading) return <Loading />;
  if (r.error) return <ErrorBox error={r.error} />;
  const { departments, batches } = r.data;
  return (
    <>
      <PageHeader title="Academic structure" subtitle="Departments, sections and batches used for registration, student profiles and results filters." />
      <Card title="Departments and sections" pad={false}>
        <div className="table-wrap"><table>
          <thead><tr><th>Department</th><th>Sections</th><th className="right">In use</th><th /></tr></thead>
          <tbody>{departments.map((d) => (
            <tr key={d._id} className={d.active ? '' : 'muted'}>
              <td><div className="cell-title">{d.code}</div><div className="xs muted">{d.name}</div>{!d.active && <Badge tone="gray">inactive</Badge>}</td>
              <td>
                <div className="chips">{d.sections.map((s) => (
                  <button key={s._id} type="button" className="chip" title={s.active ? 'Click to deactivate' : 'Click to reactivate'} style={{ border: 0, cursor: 'pointer', opacity: s.active ? 1 : 0.5 }}
                    onClick={() => call(`/academic/sections/${s._id}`, 'PATCH', { active: !s.active }, `Section ${d.code}-${s.name} ${s.active ? 'deactivated' : 'reactivated'}.`)}>
                    {s.name}{s.inUse ? <span className="xs muted">({s.inUse})</span> : null}{!s.active && ' ✕'}
                  </button>
                ))}</div>
                <form className="row mt-s" style={{ gap: 6 }} onSubmit={async (e) => { e.preventDefault(); if (await call('/academic/sections', 'POST', { departmentId: d._id, name: secName[d._id] || '' }, `Section added to ${d.code}.`)) setSecName({ ...secName, [d._id]: '' }); }}>
                  <label className="sr-only" htmlFor={`sec-${d._id}`}>New section for {d.code}</label>
                  <input id={`sec-${d._id}`} className="input" style={{ width: 90 }} placeholder="e.g. D" value={secName[d._id] || ''} onChange={(e) => setSecName({ ...secName, [d._id]: e.target.value })} />
                  <button className="btn btn-sm" type="submit">Add section</button>
                </form>
              </td>
              <td className="right tabular">{d.inUse}</td>
              <td className="right"><button className="btn btn-sm" onClick={() => call(`/academic/departments/${d._id}`, 'PATCH', { active: !d.active }, `${d.code} ${d.active ? 'deactivated' : 'reactivated'}.`)}>{d.active ? 'Deactivate' : 'Reactivate'}</button></td>
            </tr>
          ))}</tbody>
        </table></div>
        <form className="filter-grid" style={{ padding: 14, borderTop: '1px solid var(--border)' }} onSubmit={async (e) => { e.preventDefault(); if (await call('/academic/departments', 'POST', dep, `Department ${dep.code.toUpperCase()} added.`)) setDep({ code: '', name: '' }); }}>
          <div className="field"><label htmlFor="dep-code">Code</label><input id="dep-code" className="input" placeholder="e.g. AIML" value={dep.code} onChange={(e) => setDep({ ...dep, code: e.target.value })} /></div>
          <div className="field wide"><label htmlFor="dep-name">Department name</label><input id="dep-name" className="input" placeholder="e.g. Artificial Intelligence and Machine Learning" value={dep.name} onChange={(e) => setDep({ ...dep, name: e.target.value })} /></div>
          <div><button className="btn btn-primary" type="submit">Add department</button></div>
        </form>
      </Card>
      <Card title="Batches" className="mt">
        <div className="chips">{batches.map((b) => (
          <button key={b._id} type="button" className="chip" style={{ border: 0, cursor: 'pointer', opacity: b.active ? 1 : 0.5 }} title={b.active ? 'Click to deactivate' : 'Click to reactivate'}
            onClick={() => call(`/academic/batches/${b._id}`, 'PATCH', { active: !b.active }, `Batch ${b.label} ${b.active ? 'deactivated' : 'reactivated'}.`)}>
            {b.label}{b.inUse ? <span className="xs muted">({b.inUse})</span> : null}{!b.active && ' ✕'}
          </button>
        ))}</div>
        <form className="row mt" style={{ gap: 8 }} onSubmit={async (e) => { e.preventDefault(); if (await call('/academic/batches', 'POST', batch, 'Batch added.')) setBatch({ startYear: '', endYear: '' }); }}>
          <label className="sr-only" htmlFor="b-start">Start year</label><input id="b-start" className="input" style={{ width: 110 }} inputMode="numeric" placeholder="Start year" value={batch.startYear} onChange={(e) => setBatch({ ...batch, startYear: e.target.value })} />
          <label className="sr-only" htmlFor="b-end">End year</label><input id="b-end" className="input" style={{ width: 110 }} inputMode="numeric" placeholder="End year" value={batch.endYear} onChange={(e) => setBatch({ ...batch, endYear: e.target.value })} />
          <button className="btn" type="submit">Add batch</button>
        </form>
        <p className="xs muted mt-s">Numbers in brackets show how many students and attempts use an entry. Inactive entries are hidden from registration but kept for past results.</p>
      </Card>
    </>
  );
}
