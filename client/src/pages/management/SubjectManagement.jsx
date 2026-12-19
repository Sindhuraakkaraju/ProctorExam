// Management → Subjects & faculty.
//   Faculty allocation: every faculty member with department, specialization and assigned
//     subjects; filter by department / specialization / subject, search by name or employee ID;
//     assign, edit or remove subjects.
//   Subject catalogue: departments → specializations → subjects; add departments,
//     specializations and subjects, edit, deactivate/reactivate, and see who teaches each subject.
// Only management can change anything here (the server enforces it); faculty see only their
// own subjects when they create an exam.
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../api.js';
import { Badge, Card, Empty, ErrorBox, Loading, Modal, PageHeader, useApi, useToast } from '../../components/ui.jsx';

const STATUS_TONE = { active: 'green', pending: 'amber', rejected: 'red', suspended: 'red', deactivated: 'gray' };

export default function SubjectManagement() {
  const [tab, setTab] = useState('faculty');
  const cat = useApi(() => api('/subjects/catalogue?includeInactive=true'), []);
  return (
    <div>
      <PageHeader title="Subjects & faculty" subtitle="Department-wise subject catalogue and the subjects each faculty member is authorized to teach and examine. Faculty can create exams only for their assigned subjects."
        actions={<div className="segmented" role="tablist">{[['faculty', 'Faculty allocation'], ['catalogue', 'Subject catalogue']].map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>)}</div>} />
      {cat.data && (
        <div className="xs muted mb" data-testid="catalogue-totals">
          {cat.data.totals.departments} departments · {cat.data.totals.specializations} specializations · {cat.data.totals.subjects} subjects · {cat.data.totals.assignments} faculty-subject assignments
        </div>
      )}
      {/* keep the page (and its selections) on screen while the catalogue reloads after a change */}
      {!cat.data && cat.loading ? <Loading /> : cat.error && !cat.data ? <ErrorBox error={cat.error} /> : tab === 'faculty'
        ? <FacultyAllocation catalogue={cat.data} onChanged={cat.reload} />
        : <Catalogue catalogue={cat.data} onChanged={cat.reload} />}
    </div>
  );
}

// ---------------- faculty allocation ----------------
function FacultyAllocation({ catalogue, onChanged }) {
  const toast = useToast();
  const [f, setF] = useState({ q: '', departmentId: '', specializationId: '', subjectId: '', status: '' });
  const qs = new URLSearchParams(Object.entries(f).filter(([, v]) => v)).toString();
  const r = useApi(() => api(`/subjects/faculty${qs ? `?${qs}` : ''}`), [qs]);
  const [edit, setEdit] = useState(null);
  const deps = catalogue.departments;
  const dep = deps.find((d) => d._id === f.departmentId);
  const allSubjects = useMemo(() => deps.flatMap((d) => d.subjects.map((s) => ({ ...s, dep: d }))), [deps]);
  const subjectOptions = dep ? dep.subjects : allSubjects;
  const remove = async (fac, s) => {
    if (!window.confirm(`Remove "${s.name}" from ${fac.name}? They will no longer be able to create exams for it.`)) return;
    try { await api(`/subjects/faculty/${fac._id}/subjects/${s._id}`, { method: 'DELETE' }); toast({ tone: 'success', text: `${s.name} removed from ${fac.name}.` }); r.reload(); onChanged(); } catch (err) { toast({ tone: 'error', title: 'Not removed', text: err.message }); }
  };
  return (
    <>
      <div className="card card-pad mb">
        <div className="filter-grid">
          <div className="field wide"><label htmlFor="sf-q">Search</label><input id="sf-q" className="input" placeholder="Name or employee ID" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} /></div>
          <div className="field"><label htmlFor="sf-dep">Department</label>
            <select id="sf-dep" className="select" value={f.departmentId} onChange={(e) => setF({ ...f, departmentId: e.target.value, specializationId: '', subjectId: '' })}>
              <option value="">All departments</option>{deps.map((d) => <option key={d._id} value={d._id}>{d.code} — {d.name}</option>)}
            </select></div>
          <div className="field"><label htmlFor="sf-spec">Specialization</label>
            <select id="sf-spec" className="select" value={f.specializationId} disabled={!dep} onChange={(e) => setF({ ...f, specializationId: e.target.value })}>
              <option value="">{dep ? 'All specializations' : 'Choose a department first'}</option>{(dep?.specializations || []).map((x) => <option key={x._id} value={x._id}>{x.name}</option>)}
            </select></div>
          <div className="field"><label htmlFor="sf-sub">Subject</label>
            <select id="sf-sub" className="select" value={f.subjectId} onChange={(e) => setF({ ...f, subjectId: e.target.value })}>
              <option value="">All subjects</option>{subjectOptions.map((s) => <option key={s._id} value={s._id}>{s.name} ({s.code})</option>)}
            </select></div>
          <div className="field"><label htmlFor="sf-st">Status</label>
            <select id="sf-st" className="select" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}>
              <option value="">All</option>{['active', 'pending', 'rejected', 'suspended', 'deactivated'].map((s) => <option key={s} value={s}>{s}</option>)}
            </select></div>
        </div>
      </div>
      <Card pad={false}>
        {!r.data && r.loading ? <Loading /> : r.error && !r.data ? <ErrorBox error={r.error} /> : !r.data.faculty.length ? <Empty title="No faculty match these filters" /> : (
          <div className="table-wrap"><table data-testid="faculty-allocation">
            <thead><tr><th>Faculty</th><th>Department</th><th>Specialization</th><th>Assigned subjects</th><th /></tr></thead>
            <tbody>{r.data.faculty.map((x) => (
              <tr key={x._id}>
                <td><div className="cell-title">{x.name}{x.demo && <> <Badge tone="gray">demo</Badge></>}</div><div className="xs muted">{x.employeeId || x.email} · <Badge tone={STATUS_TONE[x.status] || 'gray'}>{x.status}</Badge></div></td>
                <td className="small">{x.departmentCode ? <span title={x.departmentName}>{x.departmentCode}</span> : <span className="muted">—</span>}</td>
                <td className="small">{x.specializationName || <span className="muted">—</span>}</td>
                <td style={{ maxWidth: 460 }}>
                  {x.subjects.length ? <div className="subject-chips">{x.subjects.map((s) => (
                    <span key={s._id} className={`subject-chip${s.active ? '' : ' inactive'}`} title={`${s.code}${s.active ? '' : ' (deactivated)'}`}>{s.name}<button type="button" aria-label={`Remove ${s.name}`} onClick={() => remove(x, s)}>×</button></span>
                  ))}</div> : <span className="xs muted">No subjects assigned</span>}
                </td>
                <td><button className="btn btn-sm" onClick={() => setEdit(x)}>Assign subjects</button></td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </Card>
      {edit && <AssignModal faculty={edit} catalogue={catalogue} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); r.reload(); onChanged(); }} />}
    </>
  );
}

function AssignModal({ faculty, catalogue, onClose, onSaved }) {
  const toast = useToast();
  const deps = catalogue.departments;
  const [departmentId, setDepartmentId] = useState(faculty.departmentId || '');
  const [specializationId, setSpecializationId] = useState(faculty.specializationId || '');
  const [chosen, setChosen] = useState(() => new Set(faculty.subjects.map((s) => s._id)));
  const [browse, setBrowse] = useState(faculty.departmentId || deps[0]?._id || '');
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const dep = deps.find((d) => d._id === departmentId);
  const browseDep = deps.find((d) => d._id === browse);
  const byId = useMemo(() => Object.fromEntries(deps.flatMap((d) => d.subjects.map((s) => [s._id, { ...s, depCode: d.code }]))), [deps]);
  const list = (browseDep?.subjects || []).filter((s) => (s.active || chosen.has(s._id)) && (!q || s.name.toLowerCase().includes(q.toLowerCase()) || s.code.toLowerCase().includes(q.toLowerCase())));
  const toggle = (id) => setChosen((c) => { const n = new Set(c); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const save = async () => {
    setBusy(true); setError(null);
    try {
      await api(`/subjects/faculty/${faculty._id}`, { method: 'PUT', body: { departmentId: departmentId || undefined, specializationId: specializationId || null, subjectIds: [...chosen] } });
      toast({ tone: 'success', text: `Subjects of ${faculty.name} saved (${chosen.size}).` });
      onSaved();
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  };
  return (
    <Modal wide title={`Subjects — ${faculty.name}`} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn btn-primary" onClick={save} disabled={busy || !departmentId} data-testid="assign-save">{busy ? 'Saving…' : `Save ${chosen.size} subject${chosen.size === 1 ? '' : 's'}`}</button></>}>
      <ErrorBox error={error} />
      <div className="form-grid">
        <div className="field"><label htmlFor="am-dep">Department</label>
          <select id="am-dep" className="select" value={departmentId} onChange={(e) => { setDepartmentId(e.target.value); setSpecializationId(''); setBrowse(e.target.value); }}>
            <option value="">Choose a department</option>{deps.filter((d) => d.active || d._id === departmentId).map((d) => <option key={d._id} value={d._id}>{d.code} — {d.name}</option>)}
          </select></div>
        <div className="field"><label htmlFor="am-spec">Sub-department / specialization</label>
          <select id="am-spec" className="select" value={specializationId} disabled={!dep} onChange={(e) => setSpecializationId(e.target.value)}>
            <option value="">None</option>{(dep?.specializations || []).filter((x) => x.active || x._id === specializationId).map((x) => <option key={x._id} value={x._id}>{x.name}</option>)}
          </select></div>
      </div>
      <div className="mt">
        <div className="small"><strong>Assigned ({chosen.size}):</strong></div>
        {chosen.size ? <div className="subject-chips mt-s">{[...chosen].map((id) => byId[id] && <span key={id} className="subject-chip">{byId[id].name} <span className="xs muted">{byId[id].depCode}</span><button type="button" aria-label={`Remove ${byId[id].name}`} onClick={() => toggle(id)}>×</button></span>)}</div> : <p className="xs muted">None yet — tick subjects below.</p>}
      </div>
      <div className="filters mt">
        <div className="field"><label htmlFor="am-browse">Show subjects of</label>
          <select id="am-browse" className="select" value={browse} onChange={(e) => setBrowse(e.target.value)}>{deps.map((d) => <option key={d._id} value={d._id}>{d.code}</option>)}</select></div>
        <div className="field grow"><label htmlFor="am-q">Find subject</label><input id="am-q" className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name or code" /></div>
      </div>
      <div className="subject-pick mt-s" data-testid="subject-pick">
        {list.length ? list.map((s) => (
          <label key={s._id} className="checkbox">
            <input type="checkbox" checked={chosen.has(s._id)} onChange={() => toggle(s._id)} />
            <span className="small">{s.name} <span className="xs muted">{s.code}{s.specializationName ? ` · ${s.specializationName}` : ''}{s.active ? '' : ' · deactivated'}</span></span>
          </label>
        )) : <p className="xs muted">No subjects match.</p>}
      </div>
    </Modal>
  );
}

// ---------------- catalogue ----------------
function Catalogue({ catalogue, onChanged }) {
  const toast = useToast();
  const deps = catalogue.departments;
  const [depId, setDepId] = useState(deps[0]?._id || '');
  const [q, setQ] = useState('');
  const [specFilter, setSpecFilter] = useState('');
  const [subjectModal, setSubjectModal] = useState(null); // {} new | subject
  const [teachers, setTeachers] = useState(null);
  const [newSpec, setNewSpec] = useState('');
  const [newDep, setNewDep] = useState({ code: '', name: '' });
  const [busy, setBusy] = useState(false);
  const dep = deps.find((d) => d._id === depId);
  const run = async (fn, ok) => { setBusy(true); try { await fn(); if (ok) toast({ tone: 'success', text: ok }); onChanged(); } catch (err) { toast({ tone: 'error', title: 'Not saved', text: err.message }); } finally { setBusy(false); } };
  const subjects = (dep?.subjects || []).filter((s) => (!specFilter || (specFilter === 'core' ? !s.specializationId : s.specializationId === specFilter)) && (!q || `${s.name} ${s.code}`.toLowerCase().includes(q.toLowerCase())));
  const showTeachers = async (s) => { try { setTeachers(await api(`/subjects/${s._id}/faculty`)); } catch (err) { toast({ tone: 'error', text: err.message }); } };
  return (
    <div className="stack">
      <div className="card card-pad">
        <div className="filters">
          <div className="field grow"><label htmlFor="sc-dep">Department</label>
            <select id="sc-dep" className="select" value={depId} onChange={(e) => { setDepId(e.target.value); setSpecFilter(''); }}>
              {deps.map((d) => <option key={d._id} value={d._id}>{d.code} — {d.name} ({d.subjects.filter((s) => s.active).length} subjects){d.active ? '' : ' — inactive'}</option>)}
            </select></div>
          <div className="field"><label htmlFor="sc-new-code">New department code</label><input id="sc-new-code" className="input" value={newDep.code} onChange={(e) => setNewDep({ ...newDep, code: e.target.value.toUpperCase() })} placeholder="e.g. AERO" maxLength={20} /></div>
          <div className="field grow"><label htmlFor="sc-new-name">New department name</label><input id="sc-new-name" className="input" value={newDep.name} onChange={(e) => setNewDep({ ...newDep, name: e.target.value })} placeholder="e.g. Aeronautical Engineering" /></div>
          <button className="btn" disabled={busy || !newDep.code || !newDep.name} onClick={() => run(async () => { const d = await api('/academic/departments', { method: 'POST', body: newDep }); setNewDep({ code: '', name: '' }); setDepId(d._id); }, 'Department added (with no sections yet — add sections in Academic structure).')}>Add department</button>
        </div>
        <p className="xs muted mt-s">Departments, sections and batches are also managed in <Link to="/admin/academic">Academic structure</Link>.</p>
      </div>

      {dep && (
        <div className="grid-2">
          <Card title={`Specializations — ${dep.code}`}>
            {dep.specializations.length ? (
              <ul className="spec-list">{dep.specializations.map((x) => (
                <li key={x._id} className={x.active ? '' : 'muted'}>
                  <span>{x.name} <span className="xs muted">({dep.subjects.filter((s) => s.specializationId === x._id).length} subjects)</span>{!x.active && <> <Badge tone="gray">inactive</Badge></>}</span>
                  <span className="row" style={{ gap: 6 }}>
                    <button className="btn btn-sm btn-ghost" disabled={busy} onClick={() => { const name = window.prompt('Rename specialization', x.name); if (name && name !== x.name) run(() => api(`/subjects/specializations/${x._id}`, { method: 'PATCH', body: { name } }), 'Specialization renamed.'); }}>Rename</button>
                    <button className="btn btn-sm" disabled={busy} onClick={() => run(() => api(`/subjects/specializations/${x._id}`, { method: 'PATCH', body: { active: !x.active } }), x.active ? 'Specialization deactivated.' : 'Specialization reactivated.')}>{x.active ? 'Deactivate' : 'Reactivate'}</button>
                  </span>
                </li>
              ))}</ul>
            ) : <p className="xs muted">No specializations yet.</p>}
            <div className="filters mt">
              <div className="field grow"><label htmlFor="sc-spec">New specialization</label><input id="sc-spec" className="input" value={newSpec} onChange={(e) => setNewSpec(e.target.value)} placeholder="e.g. Quantum Computing" /></div>
              <button className="btn" disabled={busy || newSpec.trim().length < 2} onClick={() => run(async () => { await api('/subjects/specializations', { method: 'POST', body: { departmentId: dep._id, name: newSpec } }); setNewSpec(''); }, 'Specialization added.')}>Add</button>
            </div>
          </Card>
          <Card title="Subject-wise allocation">
            <p className="xs muted">Subjects of {dep.code} with the number of faculty assigned. Click a number to see who teaches it.</p>
            <div className="xs mt-s">
              <div>Subjects with at least one faculty member: <strong>{dep.subjects.filter((s) => s.facultyCount > 0).length}</strong> of {dep.subjects.filter((s) => s.active).length}</div>
              <div>Assignments in this department: <strong>{dep.subjects.reduce((a, s) => a + s.facultyCount, 0)}</strong></div>
            </div>
          </Card>
        </div>
      )}

      {dep && (
        <Card pad={false} title={`Subjects — ${dep.name}`} actions={<button className="btn btn-sm btn-primary" onClick={() => setSubjectModal({ departmentId: dep._id })}>Add subject</button>}>
          <div className="filters card-pad" style={{ paddingBottom: 0 }}>
            <div className="field grow"><label htmlFor="sc-q">Find</label><input id="sc-q" className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Subject name or code" /></div>
            <div className="field"><label htmlFor="sc-sf">Specialization</label>
              <select id="sc-sf" className="select" value={specFilter} onChange={(e) => setSpecFilter(e.target.value)}>
                <option value="">All</option><option value="core">Core (no specialization)</option>{dep.specializations.map((x) => <option key={x._id} value={x._id}>{x.name}</option>)}
              </select></div>
          </div>
          {!subjects.length ? <Empty title="No subjects" /> : (
            <div className="table-wrap"><table data-testid="catalogue-subjects">
              <thead><tr><th>Code</th><th>Subject</th><th>Specialization</th><th>Faculty</th><th>Status</th><th /></tr></thead>
              <tbody>{subjects.map((s) => (
                <tr key={s._id} className={s.active ? '' : 'muted'}>
                  <td className="small nowrap">{s.code}</td>
                  <td><div className="cell-title">{s.name}</div>{s.description && <div className="xs muted">{s.description}</div>}</td>
                  <td className="small">{s.specializationName || <span className="muted">Core</span>}</td>
                  <td>{s.facultyCount ? <button className="btn btn-sm btn-ghost" onClick={() => showTeachers(s)}>{s.facultyCount}</button> : <span className="xs muted">0</span>}</td>
                  <td>{s.active ? <Badge tone="green">active</Badge> : <Badge tone="gray">deactivated</Badge>}</td>
                  <td className="nowrap"><div className="actions">
                    <button className="btn btn-sm" onClick={() => setSubjectModal(s)}>Edit</button>
                    <button className="btn btn-sm" disabled={busy} onClick={() => run(() => api(`/subjects/subjects/${s._id}`, { method: 'PATCH', body: { active: !s.active } }), s.active ? `${s.name} deactivated (existing exams and assignments are kept).` : `${s.name} reactivated.`)}>{s.active ? 'Deactivate' : 'Reactivate'}</button>
                  </div></td>
                </tr>
              ))}</tbody>
            </table></div>
          )}
        </Card>
      )}
      {subjectModal && <SubjectModal subject={subjectModal} catalogue={catalogue} onClose={() => setSubjectModal(null)} onSaved={() => { setSubjectModal(null); onChanged(); }} />}
      {teachers && (
        <Modal title={`Faculty teaching ${teachers.subject.name}`} onClose={() => setTeachers(null)} footer={<button className="btn" onClick={() => setTeachers(null)}>Close</button>}>
          {teachers.faculty.length ? <ul>{teachers.faculty.map((u) => <li key={u._id} className="small">{u.name} <span className="xs muted">{u.employeeId || ''} · {u.status}</span></li>)}</ul> : <p className="small muted">Nobody is assigned.</p>}
        </Modal>
      )}
    </div>
  );
}

function SubjectModal({ subject, catalogue, onClose, onSaved }) {
  const toast = useToast();
  const isNew = !subject._id;
  const [form, setForm] = useState({ departmentId: subject.departmentId || '', specializationId: subject.specializationId || '', name: subject.name || '', code: subject.code || '', description: subject.description || '' });
  const [errors, setErrors] = useState({});
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const dep = catalogue.departments.find((d) => d._id === form.departmentId);
  const save = async () => {
    setBusy(true); setError(null); setErrors({});
    try {
      const body = { ...form, specializationId: form.specializationId || null, code: form.code || undefined };
      await api(isNew ? '/subjects/subjects' : `/subjects/subjects/${subject._id}`, { method: isNew ? 'POST' : 'PATCH', body });
      toast({ tone: 'success', text: isNew ? `Subject "${form.name}" added.` : 'Subject saved.' });
      onSaved();
    } catch (err) { setError(err.message); setErrors(err.details?.fields || {}); } finally { setBusy(false); }
  };
  return (
    <Modal title={isNew ? 'Add subject' : `Edit ${subject.name}`} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn btn-primary" onClick={save} disabled={busy || form.name.trim().length < 2 || !form.departmentId} data-testid="subject-save">{busy ? 'Saving…' : 'Save'}</button></>}>
      <ErrorBox error={error} />
      <div className="form-grid">
        <div className="field"><label htmlFor="sm-dep">Department</label>
          <select id="sm-dep" className="select" value={form.departmentId} onChange={(e) => setForm({ ...form, departmentId: e.target.value, specializationId: '' })}>
            <option value="">Choose</option>{catalogue.departments.map((d) => <option key={d._id} value={d._id}>{d.code} — {d.name}</option>)}
          </select>{errors.departmentId && <span className="err">{errors.departmentId}</span>}</div>
        <div className="field"><label htmlFor="sm-spec">Specialization</label>
          <select id="sm-spec" className="select" value={form.specializationId} disabled={!dep} onChange={(e) => setForm({ ...form, specializationId: e.target.value })}>
            <option value="">Core (none)</option>{(dep?.specializations || []).map((x) => <option key={x._id} value={x._id}>{x.name}</option>)}
          </select>{errors.specializationId && <span className="err">{errors.specializationId}</span>}</div>
        <div className="field span-all"><label htmlFor="sm-name">Subject name</label><input id="sm-name" className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} maxLength={160} />{errors.name && <span className="err">{errors.name}</span>}</div>
        <div className="field"><label htmlFor="sm-code">Code</label><input id="sm-code" className="input" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })} placeholder={isNew ? 'automatic, e.g. CSE-41' : ''} maxLength={24} />{errors.code && <span className="err">{errors.code}</span>}</div>
        <div className="field span-all"><label htmlFor="sm-desc">Description (optional)</label><input id="sm-desc" className="input" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} maxLength={500} /></div>
      </div>
      <p className="xs muted mt-s">A department cannot have two subjects with the same name (spelling, case and punctuation variants count as the same).</p>
    </Modal>
  );
}
