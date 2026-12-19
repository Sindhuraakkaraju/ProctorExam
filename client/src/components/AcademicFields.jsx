// Department → section → batch selection. Options always come from the server's academic
// structure (GET /api/academic/structure), never from hard-coded lists.
import { useEffect, useState } from 'react';
import { api } from '../api.js';

export function useAcademicStructure(url = '/academic/structure') {
  const [state, setState] = useState({ loading: true, data: null, error: null });
  useEffect(() => {
    let live = true;
    api(url).then((data) => live && setState({ loading: false, data, error: null })).catch((error) => live && setState({ loading: false, data: null, error }));
    return () => { live = false; };
  }, [url]);
  return state;
}

// value: { departmentId, sectionId, batchId }; fields: which selects to show.
// locked / hints (optional): per-field lock and hint text, used by sequential forms.
export default function AcademicFields({ structure, value, onChange, errors = {}, idPrefix = 'acad', fields = ['departmentId', 'sectionId', 'batchId'], labels = {}, locked = {}, hints = {} }) {
  const deps = structure?.departments || [];
  const dep = deps.find((d) => d._id === value.departmentId);
  const set = (k) => (e) => {
    const next = { ...value, [k]: e.target.value };
    if (k === 'departmentId') next.sectionId = ''; // sections belong to a department
    onChange(next, k);
  };
  const field = (k, label, options, placeholder, disabled) => (
    <div className={`field${locked[k] ? ' field-locked' : ''}`} key={k}>
      <label htmlFor={`${idPrefix}-${k}`}>{label}</label>
      <select id={`${idPrefix}-${k}`} className="select" value={value[k] || ''} onChange={set(k)} disabled={disabled || Boolean(locked[k])} aria-invalid={Boolean(errors[k])} aria-describedby={`${idPrefix}-${k}-msg`}>
        <option value="">{placeholder}</option>
        {options}
      </select>
      {errors[k] ? <span id={`${idPrefix}-${k}-msg`} className="err" role="alert">{errors[k]}</span> : hints[k] ? <span id={`${idPrefix}-${k}-msg`} className="hint">{hints[k]}</span> : null}
    </div>
  );
  return (
    <div className={fields.length > 1 ? 'acad-grid' : undefined}>
      {fields.includes('departmentId') && field('departmentId', labels.departmentId || 'Department', deps.map((d) => <option key={d._id} value={d._id}>{d.name} ({d.code})</option>), 'Select department')}
      {fields.includes('sectionId') && field('sectionId', labels.sectionId || 'Section', (dep?.sections || []).map((s) => <option key={s._id} value={s._id}>Section {s.name}</option>), dep ? 'Select section' : 'Select a department first', !dep)}
      {fields.includes('batchId') && field('batchId', labels.batchId || 'Batch (academic years)', (structure?.batches || []).map((b) => <option key={b._id} value={b._id}>{b.label}</option>), 'Select batch')}
    </div>
  );
}

export const validateAcademic = (v, fields = ['departmentId', 'sectionId', 'batchId']) => {
  const e = {};
  if (fields.includes('departmentId') && !v.departmentId) e.departmentId = 'Select your department';
  if (fields.includes('sectionId') && !v.sectionId) e.sectionId = 'Select your section';
  if (fields.includes('batchId') && !v.batchId) e.batchId = 'Select your batch (academic year)';
  return e;
};
