import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../../api.js';
import { Badge, Card, ErrorBox, Loading, Modal, useApi, useToast } from '../../components/ui.jsx';
import { useAiStatus } from '../../components/useAiStatus.js';
import { LANG_LABEL } from '../../format.js';
import ExamPreview from './ExamPreview.jsx';
import { DEFAULT_VISION } from '../../proctoring/defaults.js';

const KEYS = 'ABCDEF';
const LANGS = ['python', 'java', 'javascript'];
const DEFAULT_POLICY = { autoSubmitAt: 3, warnAt: 1, reminderAt: 2, strongWarningAt: 3, flagAt: 3, dedupeSeconds: 10 };

const STARTERS = {
  python: '# Read from standard input, write to standard output\n',
  java: 'import java.util.*;\n\npublic class Main {\n    public static void main(String[] args) {\n        Scanner sc = new Scanner(System.in);\n        \n    }\n}\n',
  javascript: "const input = require('fs').readFileSync(0, 'utf8');\n",
};

let tempId = 0;
const nextKey = () => `new-${++tempId}`;
const blankMcq = (topic = '') => ({ key: nextKey(), type: 'mcq', questionText: '', options: ['', '', '', ''], correctAnswer: null, marks: 1, topic, difficulty: 'medium', explanation: '' });
const blankCoding = (topic = '') => ({
  key: nextKey(), type: 'coding', title: '', questionText: '', inputFormat: '', outputFormat: '', constraints: '', marks: 10, topic, difficulty: 'medium',
  examples: [{ input: '', output: '', explanation: '' }], hiddenTests: [{ input: '', output: '' }], languages: [...LANGS], starterCode: { ...STARTERS }, timeLimitSec: 2, memoryLimitMb: 128,
});
const toLocalInput = (iso) => {
  if (!iso) return '';
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};

// Client-side validation mirrors the server (which re-validates everything).
function validate(exam, questions, publish) {
  const errs = [];
  if (!exam.title.trim()) errs.push('Exam title is required.');
  const d = Number(exam.duration);
  if (!Number.isInteger(d) || d < 1 || d > 300) errs.push('Duration must be 1–300 minutes.');
  if (publish && !questions.length) errs.push('Add at least one question before publishing.');
  questions.forEach((q, i) => {
    const n = `Question ${i + 1}`;
    if (!q.questionText.trim()) errs.push(`${n}: ${q.type === 'coding' ? 'problem statement' : 'question text'} is required.`);
    if (!q.topic.trim()) errs.push(`${n}: topic is required.`);
    if (!(Number(q.marks) > 0)) errs.push(`${n}: marks must be positive.`);
    if (q.type === 'mcq') {
      if (q.options.some((o) => !o.trim())) errs.push(`${n}: fill in every option.`);
      if (!Number.isInteger(q.correctAnswer)) errs.push(`${n}: select the correct answer.`);
    } else {
      if (!q.title.trim()) errs.push(`${n}: problem title is required.`);
      if (!q.languages.length) errs.push(`${n}: select at least one language.`);
      if (!q.examples.length || q.examples.some((e) => !e.output.trim())) errs.push(`${n}: every example needs an expected output.`);
      if (!q.hiddenTests.length || q.hiddenTests.some((e) => !e.output.trim())) errs.push(`${n}: add hidden tests with expected outputs.`);
    }
  });
  return errs;
}

function CaseList({ label, cases, onChange, withExplanation }) {
  const set = (i, patch) => onChange(cases.map((c, j) => (j === i ? { ...c, ...patch } : c)));
  return (
    <div className="mt">
      <div className="row between"><span className="label">{label}</span><button type="button" className="btn btn-sm" onClick={() => onChange([...cases, { input: '', output: '', ...(withExplanation ? { explanation: '' } : {}) }])}>+ Add</button></div>
      {cases.map((c, i) => (
        <div key={i} className="mt-s">
          <div className="case-row">
            <textarea className="textarea code" rows={2} placeholder="Input (stdin)" value={c.input} onChange={(e) => set(i, { input: e.target.value })} aria-label={`${label} ${i + 1} input`} />
            <textarea className="textarea code" rows={2} placeholder="Expected output" value={c.output} onChange={(e) => set(i, { output: e.target.value })} aria-label={`${label} ${i + 1} expected output`} />
            <button type="button" className="btn btn-sm btn-danger" disabled={cases.length <= 1} onClick={() => onChange(cases.filter((_, j) => j !== i))}>Remove</button>
          </div>
          {withExplanation && <input className="input mt-s" placeholder="Explanation (optional)" value={c.explanation || ''} onChange={(e) => set(i, { explanation: e.target.value })} />}
        </div>
      ))}
    </div>
  );
}

function VerifyPanel({ question, initial }) {
  const [sol, setSol] = useState(initial || { language: 'python', code: '' });
  const [state, setState] = useState({ busy: false, result: null, error: null });
  const exec = useApi(() => api('/health').then((h) => h.execution));
  const verify = async () => {
    setState({ busy: true, result: null, error: null });
    try {
      const { key, aiGenerated, referenceSolution, ...q } = question;
      setState({ busy: false, result: await api('/exams/verify-coding', { method: 'POST', body: { question: q, solution: sol } }), error: null });
    } catch (err) {
      setState({ busy: false, result: null, error: err.message });
    }
  };
  return (
    <details className="mt">
      <summary className="small strong" style={{ cursor: 'pointer' }}>Verify test cases with a reference solution</summary>
      <div className="mt-s">
        <p className="xs muted">Runs your solution against every example and hidden test in the execution service, so wrong expected outputs are caught before students see them. The solution is not saved.</p>
        {exec.data && !exec.data.enabled && <div className="warn-box mt-s">Code execution is not configured, so test cases cannot be verified automatically. Check them manually.</div>}
        <div className="row mt-s">
          <select className="select" style={{ width: 'auto' }} value={sol.language} onChange={(e) => setSol({ ...sol, language: e.target.value })} aria-label="Reference solution language">
            {LANGS.map((l) => <option key={l} value={l}>{LANG_LABEL[l]}</option>)}
          </select>
          <button type="button" className="btn btn-sm" onClick={verify} disabled={state.busy || !sol.code.trim() || (exec.data && !exec.data.enabled)}>{state.busy ? 'Running…' : 'Run verification'}</button>
        </div>
        <textarea className="textarea code mt-s" rows={6} value={sol.code} onChange={(e) => setSol({ ...sol, code: e.target.value })} placeholder="Reference solution" aria-label="Reference solution code" />
        <ErrorBox error={state.error} />
        {state.result && (
          <div className={state.result.allPassed ? 'success-box mt-s' : 'warn-box mt-s'}>
            <strong>{state.result.allPassed ? 'All test cases verified.' : 'Some expected outputs do not match the reference solution.'}</strong>
            <ul className="xs" style={{ margin: '6px 0 0', paddingLeft: 18 }}>
              {state.result.results.map((r, i) => (
                <li key={i}>{r.passed ? '✓' : '✕'} {r.name}{!r.passed && ` — ${r.status === 'ok' ? `got "${(r.stdout || '').trim().slice(0, 80)}", expected "${(r.expected || '').trim().slice(0, 80)}"` : r.status}`}</li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </details>
  );
}

function QuestionEditor({ q, index, total, onChange, onRemove, onMove, onDuplicate }) {
  const set = (patch) => onChange({ ...q, ...patch });
  const common = (
    <div className="form-grid mt">
      <div className="field"><label>Topic</label><input className="input" value={q.topic} onChange={(e) => set({ topic: e.target.value })} placeholder="e.g. Trees" /></div>
      <div className="field"><label>Difficulty</label>
        <select className="select" value={q.difficulty} onChange={(e) => set({ difficulty: e.target.value })}><option value="easy">Easy</option><option value="medium">Medium</option><option value="hard">Hard</option></select>
      </div>
      <div className="field"><label>Marks</label><input className="input" type="number" min="0.5" step="0.5" value={q.marks} onChange={(e) => set({ marks: e.target.value })} /></div>
    </div>
  );
  return (
    <div className="q-editor" id={`q-${q.key}`}>
      <div className="q-editor-head">
        <div className="row">
          <strong>Question {index + 1}</strong>
          <Badge tone={q.type === 'coding' ? 'violet' : 'blue'}>{q.type === 'coding' ? 'Coding' : 'MCQ'}</Badge>
          {q.aiGenerated && <Badge tone="violet">AI draft — reviewed</Badge>}
        </div>
        <div className="row" style={{ gap: 4 }}>
          <button type="button" className="btn btn-sm btn-ghost" disabled={index === 0} onClick={() => onMove(-1)} aria-label="Move up">↑</button>
          <button type="button" className="btn btn-sm btn-ghost" disabled={index === total - 1} onClick={() => onMove(1)} aria-label="Move down">↓</button>
          <button type="button" className="btn btn-sm btn-ghost" onClick={onDuplicate}>Duplicate</button>
          <button type="button" className="btn btn-sm btn-danger" onClick={onRemove}>Remove</button>
        </div>
      </div>
      <div className="q-editor-body">
        {q.type === 'mcq' ? (
          <>
            <div className="field"><label>Question text</label><textarea className="textarea" value={q.questionText} onChange={(e) => set({ questionText: e.target.value })} placeholder="Enter the question" /></div>
            <div className="row between mt"><span className="label">Options <span className="xs muted" style={{ fontWeight: 400 }}>— select the correct answer</span></span>
              <div className="row" style={{ gap: 4 }}>
                <button type="button" className="btn btn-sm" disabled={q.options.length >= 6} onClick={() => set({ options: [...q.options, ''] })}>+ Option</button>
              </div>
            </div>
            <div className="stack mt-s" style={{ gap: 8 }}>
              {q.options.map((o, i) => (
                <div className="opt-row" key={i}>
                  <input type="radio" name={`correct-${q.key}`} checked={q.correctAnswer === i} onChange={() => set({ correctAnswer: i })} aria-label={`Option ${KEYS[i]} is correct`} />
                  <input className="input" value={o} placeholder={`Option ${KEYS[i]}`} onChange={(e) => set({ options: q.options.map((x, j) => (j === i ? e.target.value : x)) })} />
                  <button type="button" className="btn btn-sm btn-ghost" disabled={q.options.length <= 2} aria-label={`Remove option ${KEYS[i]}`}
                    onClick={() => set({ options: q.options.filter((_, j) => j !== i), correctAnswer: q.correctAnswer === i ? null : q.correctAnswer > i ? q.correctAnswer - 1 : q.correctAnswer })}>✕</button>
                </div>
              ))}
            </div>
            {common}
            <div className="field mt"><label>Explanation (optional, shown after submission)</label><input className="input" value={q.explanation} onChange={(e) => set({ explanation: e.target.value })} /></div>
          </>
        ) : (
          <>
            <div className="field"><label>Problem title</label><input className="input" value={q.title} onChange={(e) => set({ title: e.target.value })} placeholder="e.g. Balanced Brackets" /></div>
            <div className="field mt"><label>Problem statement</label><textarea className="textarea" rows={4} value={q.questionText} onChange={(e) => set({ questionText: e.target.value })} /></div>
            <div className="form-grid mt">
              <div className="field"><label>Input format</label><textarea className="textarea" rows={2} value={q.inputFormat} onChange={(e) => set({ inputFormat: e.target.value })} /></div>
              <div className="field"><label>Output format</label><textarea className="textarea" rows={2} value={q.outputFormat} onChange={(e) => set({ outputFormat: e.target.value })} /></div>
              <div className="field"><label>Constraints</label><textarea className="textarea" rows={2} value={q.constraints} onChange={(e) => set({ constraints: e.target.value })} /></div>
            </div>
            {common}
            <div className="form-grid mt">
              <div className="field"><label>Time limit (seconds)</label><input className="input" type="number" min="1" max="10" value={q.timeLimitSec} onChange={(e) => set({ timeLimitSec: Number(e.target.value) })} /></div>
              <div className="field"><label>Memory limit (MB)</label><input className="input" type="number" min="32" max="512" value={q.memoryLimitMb} onChange={(e) => set({ memoryLimitMb: Number(e.target.value) })} /></div>
              <div className="field"><span className="label">Languages</span>
                <div className="row">{LANGS.map((l) => (
                  <label key={l} className="checkbox small"><input type="checkbox" checked={q.languages.includes(l)} onChange={(e) => set({ languages: e.target.checked ? [...q.languages, l] : q.languages.filter((x) => x !== l), starterCode: { ...STARTERS, ...q.starterCode } })} /> {LANG_LABEL[l]}</label>
                ))}</div>
              </div>
            </div>
            <CaseList label="Visible examples" cases={q.examples} withExplanation onChange={(examples) => set({ examples })} />
            <CaseList label="Hidden test cases (never shown to students)" cases={q.hiddenTests} onChange={(hiddenTests) => set({ hiddenTests })} />
            <details className="mt">
              <summary className="small strong" style={{ cursor: 'pointer' }}>Starter code</summary>
              {q.languages.map((l) => (
                <div className="field mt-s" key={l}><label>{LANG_LABEL[l]}</label>
                  <textarea className="textarea code" rows={5} value={q.starterCode?.[l] ?? ''} onChange={(e) => set({ starterCode: { ...q.starterCode, [l]: e.target.value } })} />
                </div>
              ))}
            </details>
            <VerifyPanel question={q} initial={q.referenceSolution} />
          </>
        )}
      </div>
    </div>
  );
}

function AiGenerator({ subject, onAdd }) {
  const ai = useAiStatus();
  const [kind, setKind] = useState('mcq');
  const [form, setForm] = useState({ topic: '', difficulty: 'medium', count: 5, language: 'python' });
  const [drafts, setDrafts] = useState([]);
  const [reviewed, setReviewed] = useState({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  if (!ai) return null;
  const title = <div className="row"><h2>Draft questions with Gemini</h2>{ai.enabled ? <Badge tone="violet">{ai.model}</Badge> : <Badge tone="gray">Not configured</Badge>}</div>;
  if (!ai.enabled) {
    return <Card title={title}><p className="small muted">Set <span className="mono">GEMINI_API_KEY</span> in <span className="mono">server/.env</span> and restart the server to draft MCQs and coding problems. Manual question entry works without AI.</p></Card>;
  }
  const generate = async () => {
    setBusy(true);
    setError(null);
    try {
      if (kind === 'mcq') {
        const r = await api('/ai/generate-questions', { method: 'POST', body: { subject: subject || 'Computer Science', ...form } });
        setDrafts(r.questions.map((q) => ({ ...q, key: nextKey() })));
        if (!r.questions.length) setError('Gemini did not return any valid questions. Try again or adjust the topic.');
      } else {
        const r = await api('/ai/generate-coding', { method: 'POST', body: form });
        setDrafts([{ ...r.draft, key: nextKey(), starterCode: { ...STARTERS } }]);
      }
      setReviewed({});
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };
  const add = () => {
    onAdd(drafts.filter((d) => reviewed[d.key]).map((d) => ({ ...d, aiGenerated: true })));
    setDrafts(drafts.filter((d) => !reviewed[d.key]));
    setReviewed({});
  };
  return (
    <Card title={title}>
      <div className="filters">
        <div className="field" style={{ flex: '0 0 auto' }}><span className="label">Type</span>
          <div className="segmented"><button type="button" className={kind === 'mcq' ? 'on' : ''} onClick={() => { setKind('mcq'); setDrafts([]); }}>MCQ</button><button type="button" className={kind === 'coding' ? 'on' : ''} onClick={() => { setKind('coding'); setDrafts([]); }}>Coding</button></div>
        </div>
        <div className="field grow"><label htmlFor="ai-topic">Topic</label><input id="ai-topic" className="input" value={form.topic} onChange={(e) => setForm({ ...form, topic: e.target.value })} placeholder={kind === 'mcq' ? 'e.g. Binary Search Trees' : 'e.g. Two-pointer techniques'} /></div>
        <div className="field"><label htmlFor="ai-diff">Difficulty</label><select id="ai-diff" className="select" value={form.difficulty} onChange={(e) => setForm({ ...form, difficulty: e.target.value })}><option>easy</option><option>medium</option><option>hard</option></select></div>
        {kind === 'mcq'
          ? <div className="field" style={{ flex: '0 0 90px' }}><label htmlFor="ai-count">Count</label><input id="ai-count" className="input" type="number" min="1" max="10" value={form.count} onChange={(e) => setForm({ ...form, count: e.target.value })} /></div>
          : <div className="field"><label htmlFor="ai-lang">Solution language</label><select id="ai-lang" className="select" value={form.language} onChange={(e) => setForm({ ...form, language: e.target.value })}>{LANGS.map((l) => <option key={l} value={l}>{LANG_LABEL[l]}</option>)}</select></div>}
        <button className="btn btn-primary" onClick={generate} disabled={busy || !form.topic.trim()}>{busy ? 'Generating…' : 'Generate drafts'}</button>
      </div>
      <div className="mt"><ErrorBox error={error} /></div>
      {drafts.length > 0 && (
        <div className="mt">
          <div className="warn-box mb">AI-generated content can be wrong. Check every question{kind === 'coding' ? ', its test cases and the reference solution — after adding, use "Verify test cases" to run the reference solution against all tests' : ' and its marked answer'}. Tick "Reviewed" to add a draft; you can still edit it afterwards.</div>
          {drafts.map((d, i) => (
            <div key={d.key} className="qr">
              {d.type === 'coding' ? (
                <>
                  <div className="row between"><strong>{d.title}</strong><Badge tone="gray">suggested: {d.difficulty}</Badge></div>
                  <p className="small mt-s pre">{d.questionText}</p>
                  <p className="xs muted mt-s">{d.examples.length} example(s) · {d.hiddenTests.length} hidden test(s) · reference solution in {LANG_LABEL[d.referenceSolution.language]}</p>
                  <details className="mt-s"><summary className="xs strong" style={{ cursor: 'pointer' }}>Show tests and reference solution</summary>
                    {[...d.examples.map((e) => ({ ...e, kind: 'Example' })), ...d.hiddenTests.map((e) => ({ ...e, kind: 'Hidden' }))].map((c, j) => (
                      <div key={j} className="io-grid" style={{ gridTemplateColumns: '80px 1fr 1fr' }}><span className="xs strong">{c.kind}</span><pre className="block light">{c.input}</pre><pre className="block light">{c.output}</pre></div>
                    ))}
                    <pre className="block mt-s">{d.referenceSolution.code}</pre>
                  </details>
                </>
              ) : (
                <>
                  <p style={{ fontWeight: 550 }}>{i + 1}. {d.questionText}</p>
                  <div className="grid grid-2 mt-s" style={{ gap: 6 }}>
                    {d.options.map((o, j) => <div key={j} className={`qr-opt ${j === d.correctAnswer ? 'correct' : ''}`}><strong>{KEYS[j]}.</strong> {o}</div>)}
                  </div>
                  {d.explanation && <p className="small muted mt-s">{d.explanation}</p>}
                </>
              )}
              <label className="checkbox mt-s"><input type="checkbox" checked={Boolean(reviewed[d.key])} onChange={(e) => setReviewed({ ...reviewed, [d.key]: e.target.checked })} /> Reviewed — I have checked this content for accuracy</label>
            </div>
          ))}
          <div className="row mt">
            <button className="btn btn-primary" disabled={!Object.values(reviewed).some(Boolean)} onClick={add}>Add reviewed drafts to exam</button>
            <button className="btn" onClick={() => setDrafts([])}>Discard drafts</button>
          </div>
        </div>
      )}
    </Card>
  );
}

function NumberField({ label, value, onChange, min, max, step = 1, hint }) {
  return (
    <div className="field"><label>{label}</label>
      <input className="input" type="number" min={min} max={max} step={step} value={value} onChange={(e) => onChange(e.target.value === '' ? '' : Number(e.target.value))} />
      {hint && <span className="hint">{hint}</span>}
    </div>
  );
}

// Subject: only the subjects management assigned to this faculty member (management: all
// active subjects). The server checks the same rule. An exam created before the subject
// catalogue keeps its free-text subject until a catalogue subject is chosen; an exam whose
// subject is not one of yours keeps it unless you change it.
function SubjectField({ exam, mine, onChange }) {
  const list = mine?.subjects || [];
  const current = exam.subjectId && !list.some((s) => s._id === exam.subjectId)
    ? { _id: exam.subjectId, name: exam.subject, departmentCode: '', code: '', notMine: true } : null;
  const options = current ? [current, ...list] : list;
  const groups = {};
  for (const s of options) (groups[s.departmentName || s.departmentCode || 'Current subject'] ||= []).push(s);
  const none = mine && !mine.error && list.length === 0;
  return (
    <div className="field">
      <label htmlFor="exam-subject">Subject *</label>
      <select id="exam-subject" className="select" value={exam.subjectId || ''} disabled={!mine || none} onChange={(e) => onChange(options.find((s) => s._id === e.target.value) || null)} data-testid="exam-subject">
        <option value="">{!mine ? 'Loading your subjects…' : none ? 'No subjects assigned to you' : exam.subjectId ? 'Choose a subject' : exam.subject ? `${exam.subject} (not linked — choose a subject)` : 'Choose one of your subjects'}</option>
        {Object.entries(groups).map(([g, items]) => (
          <optgroup key={g} label={g}>
            {items.map((s) => <option key={s._id} value={s._id}>{s.name}{s.code ? ` (${s.code})` : ''}{s.notMine ? ' — current, not assigned to you' : ''}</option>)}
          </optgroup>
        ))}
      </select>
      {none ? <span className="hint">Management has not assigned any subjects to you yet, so you cannot create an exam. Ask management to assign your subjects.</span>
        : mine?.scope === 'all' ? <span className="hint">Management: all active subjects</span>
        : <span className="hint">Only subjects management assigned to you{list.length ? ` (${list.length})` : ''}</span>}
      {mine?.error && <span className="err">{mine.error}</span>}
    </div>
  );
}

export default function ExamEditor() {
  const { id } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const editing = Boolean(id);
  const [exam, setExam] = useState(editing ? null : {
    title: '', subject: '', description: '', instructions: '', duration: 30, passPercentage: 40, maxAttempts: 1,
    requireMedia: true, scheduledAt: '', status: 'draft', aiAssistance: 'disabled', aiCodeFeedback: false, codeSubmissionLimit: 5,
    violationPolicy: DEFAULT_POLICY, vision: DEFAULT_VISION,
  });
  const [questions, setQuestions] = useState(editing ? [] : [blankMcq()]);
  const [attemptCount, setAttemptCount] = useState(0);
  const [errors, setErrors] = useState([]);
  const [saving, setSaving] = useState(false);
  const [preview, setPreview] = useState(false);
  // Subjects this faculty member may create exams for (assigned by management).
  const [mySubjects, setMySubjects] = useState(null);
  useEffect(() => { api('/subjects/mine').then(setMySubjects).catch((err) => setMySubjects({ subjects: [], error: err.message })); }, []);

  useEffect(() => {
    if (!editing) return;
    api(`/exams/${id}`).then((e) => {
      setExam({ ...e, scheduledAt: toLocalInput(e.scheduledAt) });
      setQuestions(e.questions.map((q) => ({ ...q, type: q.type || 'mcq', difficulty: q.difficulty || 'medium', key: q._id })));
      setAttemptCount(e.attemptCount);
    }).catch((err) => setErrors([err.message]));
  }, [editing, id]);

  if (!exam) return errors.length ? <ErrorBox error={errors[0]} /> : <Loading />;

  const set = (patch) => setExam({ ...exam, ...patch });
  const setPolicy = (patch) => set({ violationPolicy: { ...exam.violationPolicy, ...patch } });
  const setVision = (patch) => set({ vision: { ...exam.vision, ...patch } });
  const totalMarks = questions.reduce((s, q) => s + (Number(q.marks) || 0), 0);
  const passMarks = Math.round((totalMarks * (Number(exam.passPercentage) || 0)) / 100 * 100) / 100;
  const codingCount = questions.filter((q) => q.type === 'coding').length;

  const save = async (status) => {
    const errs = validate(exam, questions, status === 'published');
    if (!exam.subjectId && !editing) errs.unshift('Choose the subject of this exam (one of your assigned subjects)');
    setErrors(errs);
    if (errs.length) return window.scrollTo({ top: 0, behavior: 'smooth' });
    setSaving(true);
    try {
      const body = {
        ...exam, status,
        duration: Number(exam.duration), passPercentage: Number(exam.passPercentage), maxAttempts: Number(exam.maxAttempts),
        codeSubmissionLimit: Number(exam.codeSubmissionLimit),
        scheduledAt: exam.scheduledAt ? new Date(exam.scheduledAt).toISOString() : null,
        questions: questions.map(({ key, aiGenerated, referenceSolution, examId, order, ...q }) => ({ ...q, marks: Number(q.marks) })),
      };
      await api(editing ? `/exams/${id}` : '/exams', { method: editing ? 'PUT' : 'POST', body });
      toast({ tone: 'success', text: `Exam saved${status === 'published' ? ' and published' : ' as draft'}.` });
      navigate('/admin/exams', { replace: true });
    } catch (err) {
      setErrors([err.message]);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } finally {
      setSaving(false);
    }
  };

  const update = (i, q) => setQuestions(questions.map((x, j) => (j === i ? q : x)));
  const move = (i, d) => {
    const next = [...questions];
    [next[i], next[i + d]] = [next[i + d], next[i]];
    setQuestions(next);
  };
  const add = (q) => {
    setQuestions([...questions, q]);
    setTimeout(() => document.getElementById(`q-${q.key}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
  };

  return (
    <>
      <div className="page-head">
        <div>
          <Link to="/admin/exams" className="crumb">← Examinations</Link>
          <h1>{editing ? 'Edit examination' : 'Create examination'}</h1>
          <p className="muted small">{questions.length} question(s){codingCount ? ` · ${codingCount} coding` : ''} · {totalMarks} total marks · pass at {passMarks} marks</p>
        </div>
        <div className="row">
          <button className="btn" onClick={() => setPreview(true)} disabled={!questions.length}>Preview</button>
          <button className="btn" disabled={saving} onClick={() => save('draft')}>Save as draft</button>
          <button className="btn btn-primary" disabled={saving} onClick={() => save('published')}>{saving ? 'Saving…' : 'Save & publish'}</button>
        </div>
      </div>
      {errors.length > 0 && <div className="error-box mb" role="alert"><strong>Please fix the following:</strong><ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>{errors.slice(0, 8).map((e, i) => <li key={i}>{e}</li>)}</ul></div>}
      {attemptCount > 0 && <div className="warn-box mb">This exam has {attemptCount} attempt(s). Submitted results keep a snapshot of the questions as answered. Questions cannot be changed while a candidate is mid-exam.</div>}

      <div className="stack">
        <Card title="Exam details">
          <div className="form-grid">
            <div className="field span-all"><label>Title *</label><input className="input" value={exam.title} onChange={(e) => set({ title: e.target.value })} placeholder="e.g. Operating Systems — Mid Term" /></div>
            <SubjectField exam={exam} mine={mySubjects} onChange={(sub) => set({ subjectId: sub?._id || null, subject: sub?.name || exam.subject, departmentId: sub?.departmentId || exam.departmentId })} />
            <NumberField label="Duration (minutes) *" value={exam.duration} min={1} max={300} onChange={(v) => set({ duration: v })} />
            <NumberField label="Pass percentage" value={exam.passPercentage} min={0} max={100} onChange={(v) => set({ passPercentage: v })} hint={`= ${passMarks} of ${totalMarks} marks`} />
            <NumberField label="Attempts allowed" value={exam.maxAttempts} min={1} max={10} onChange={(v) => set({ maxAttempts: v })} />
            <div className="field"><label>Opens at (optional)</label><input className="input" type="datetime-local" value={exam.scheduledAt || ''} onChange={(e) => set({ scheduledAt: e.target.value })} /></div>
            <div className="field span-all"><label>Description</label><textarea className="textarea" value={exam.description} onChange={(e) => set({ description: e.target.value })} /></div>
            <div className="field span-all"><label>Additional instructions (shown before the exam)</label><textarea className="textarea" value={exam.instructions} onChange={(e) => set({ instructions: e.target.value })} /></div>
          </div>
        </Card>

        <div className="grid grid-2">
          <Card title="AI and coding settings">
            <div className="stack" style={{ gap: 12 }}>
              <div className="field"><label htmlFor="ai-policy">AI assistant during the exam</label>
                <select id="ai-policy" className="select" value={exam.aiAssistance} onChange={(e) => set({ aiAssistance: e.target.value })}>
                  <option value="disabled">Disabled (recommended for restricted exams)</option>
                  <option value="concepts">Conceptual help only — never answers exam questions</option>
                </select>
              </div>
              <label className="checkbox"><input type="checkbox" checked={exam.aiCodeFeedback} onChange={(e) => set({ aiCodeFeedback: e.target.checked })} /><span>Allow AI hints on coding questions (explains errors without giving solutions). Off by default.</span></label>
              <NumberField label="Code submissions allowed per question" value={exam.codeSubmissionLimit} min={1} max={50} onChange={(v) => set({ codeSubmissionLimit: v })} hint="Best submission counts. Runs against examples are unlimited (rate-limited)." />
            </div>
          </Card>
          <Card title="Violation policy">
            <p className="xs muted mb">Counted on the server. <strong>Qualifying violations:</strong> tab switch, leaving the window, camera off (after the grace period), no face, multiple faces, head turned away, eyes looking away, repeated glances, phone. Microphone, audio, tracking quality, navigation and connection events are recorded but never counted. Repeats of the same event within the de-duplication window are merged.</p>
            <div className="form-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))' }}>
              <NumberField label="Submit automatically after (violations)" value={exam.violationPolicy.autoSubmitAt ?? 3} min={0} max={20} onChange={(v) => setPolicy({ autoSubmitAt: v, ...(v > 0 ? { flagAt: v } : {}) })} hint="Default 3. 0 = never submit automatically (flag only). 1 is not allowed." />
              {!(exam.violationPolicy.autoSubmitAt > 0) && <NumberField label="Flag for review at" value={exam.violationPolicy.flagAt} min={1} onChange={(v) => setPolicy({ flagAt: v })} />}
              <NumberField label="De-duplication window (s)" value={exam.violationPolicy.dedupeSeconds} min={0} max={300} onChange={(v) => setPolicy({ dedupeSeconds: v })} />
            </div>
            <p className="xs muted mt-s">At the limit the attempt is evaluated with the saved answers, submitted, and flagged for your review. Students see a warning after each violation and a final warning one before the limit. Students already writing the exam keep the limit that applied when they started.</p>
          </Card>
        </div>

        <Card title="Proctoring settings">
          <label className="checkbox"><input type="checkbox" checked={exam.requireMedia} onChange={(e) => set({ requireMedia: e.target.checked })} /><span>Require camera and microphone permission to start (recommended).</span></label>
          <hr className="divider" />
          <label className="checkbox"><input type="checkbox" checked={exam.vision.enabled} onChange={(e) => setVision({ enabled: e.target.checked })} /><span><strong>Camera-based checks</strong> — on-device face detection (BlazeFace) for face presence and multiple faces.</span></label>
          {exam.vision.enabled && (
            <div className="form-grid mt" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))' }}>
              <NumberField label="No face for (s)" value={exam.vision.faceMissingSeconds} min={1} onChange={(v) => setVision({ faceMissingSeconds: v })} />
              <NumberField label="Multiple faces for (s)" value={exam.vision.multipleFacesSeconds} min={1} onChange={(v) => setVision({ multipleFacesSeconds: v })} />
              <NumberField label="Face confidence (0–1)" value={exam.vision.minFaceConfidence} min={0.1} max={1} step={0.05} onChange={(v) => setVision({ minFaceConfidence: v })} />
              <NumberField label="Check every (ms)" value={exam.vision.intervalMs} min={300} step={100} onChange={(v) => setVision({ intervalMs: v })} />
            </div>
          )}
          {exam.vision.enabled && (
            <>
              <label className="checkbox mt"><input type="checkbox" checked={exam.vision.headTurnDetection} onChange={(e) => setVision({ headTurnDetection: e.target.checked })} /><span><strong>Head direction</strong> (FaceMesh head pose, relative to the student's calibration).</span></label>
              {exam.vision.headTurnDetection && (
                <div className="form-grid mt-s" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))' }}>
                  <NumberField label="Yaw limit (°)" value={exam.vision.headYawDegrees} min={10} max={90} onChange={(v) => setVision({ headYawDegrees: v })} />
                  <NumberField label="Pitch limit (°)" value={exam.vision.headPitchDegrees} min={10} max={90} onChange={(v) => setVision({ headPitchDegrees: v })} />
                  <NumberField label="Sustained for (s)" value={exam.vision.lookAwaySeconds} min={1} onChange={(v) => setVision({ lookAwaySeconds: v })} />
                </div>
              )}
              <label className="checkbox mt"><input type="checkbox" checked={exam.vision.gazeDetection !== false} onChange={(e) => setVision({ gazeDetection: e.target.checked })} /><span><strong>Eye gaze</strong> (MediaPipe Iris: iris position between the eye corners, relative to the student's calibration; blinks are ignored). Approximate with ordinary webcams.</span></label>
              {exam.vision.gazeDetection !== false && (
                <div className="form-grid mt-s" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))' }}>
                  <NumberField label="Sideways margin beyond the screen (eye width)" value={exam.vision.gazeHorizontalThreshold} min={0.05} max={0.5} step={0.01} onChange={(v) => setVision({ gazeHorizontalThreshold: v })} hint="Default 0.12" />
                  <NumberField label="Up/down margin (eye width)" value={exam.vision.gazeVerticalThreshold} min={0.05} max={0.5} step={0.01} onChange={(v) => setVision({ gazeVerticalThreshold: v })} hint="Default 0.16" />
                  <NumberField label="Eyes away for (s)" value={exam.vision.gazeAwaySeconds} min={2} max={60} onChange={(v) => setVision({ gazeAwaySeconds: v })} />
                  <NumberField label="Grace for blinks/gaps (s)" value={exam.vision.gazeGraceSeconds} min={0} max={5} step={0.5} onChange={(v) => setVision({ gazeGraceSeconds: v })} />
                  <NumberField label="A glance lasts at least (s)" value={exam.vision.glanceSeconds} min={0.5} max={10} step={0.1} onChange={(v) => setVision({ glanceSeconds: v })} />
                  <NumberField label="Repeated glances" value={exam.vision.repeatedGlances} min={2} max={50} onChange={(v) => setVision({ repeatedGlances: v })} />
                  <NumberField label="…within (s)" value={exam.vision.repeatedGlanceWindowSeconds} min={10} max={600} onChange={(v) => setVision({ repeatedGlanceWindowSeconds: v })} />
                  <NumberField label="Calibration length (s)" value={exam.vision.calibrationSeconds} min={3} max={20} onChange={(v) => setVision({ calibrationSeconds: v })} />
                </div>
              )}
              <div className="form-grid mt-s" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))' }}>
                <NumberField label="Camera-off grace (s)" value={exam.vision.cameraLostSeconds} min={3} max={300} onChange={(v) => setVision({ cameraLostSeconds: v })} hint="A camera glitch shorter than this is not a violation" />
              </div>
            </>
          )}
          <hr className="divider" />
          <label className="checkbox"><input type="checkbox" checked={exam.vision.phoneDetection} onChange={(e) => setVision({ phoneDetection: e.target.checked })} /><span><strong>Mobile phone detection</strong> — on-device YOLOX object detector (COCO "cell phone" class). Independent of the face checks.</span></label>
          {exam.vision.phoneDetection && (
            <>
              <div className="field mt-s" style={{ maxWidth: 420 }}>
                <label htmlFor="phone-model">Detection model</label>
                <select id="phone-model" className="select" value={exam.vision.phoneModel || 'yolox-s'} onChange={(e) => setVision({ phoneModel: e.target.value })}>
                  <option value="yolox-s">YOLOX-S — more accurate (recommended, 35 MB)</option>
                  <option value="yolox-tiny">YOLOX-Tiny — faster, for slow computers (20 MB)</option>
                </select>
              </div>
              <div className="form-grid mt-s" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))' }}>
                <NumberField label="Phone confidence (0–1)" value={exam.vision.minPhoneConfidence} min={0.1} max={1} step={0.05} onChange={(v) => setVision({ minPhoneConfidence: v })} hint="Lower = more sensitive, more false alarms" />
                <NumberField label="Detections required" value={exam.vision.phoneHits} min={1} max={10} onChange={(v) => setVision({ phoneHits: v })} />
                <NumberField label="…out of last N checks" value={exam.vision.phoneWindow} min={1} max={10} onChange={(v) => setVision({ phoneWindow: v })} />
                <NumberField label="Sustained for (s)" value={exam.vision.phoneSeconds} min={0} onChange={(v) => setVision({ phoneSeconds: v })} />
                <NumberField label="Check every (ms)" value={exam.vision.phoneIntervalMs} min={500} step={100} onChange={(v) => setVision({ phoneIntervalMs: v })} />
              </div>
              <p className="xs muted mt-s">Measured on COCO val2017 photos with YOLOX-S at 0.35: a phone covering 2 % or more of the picture (roughly within 60 cm of a laptop camera) is found in about 8 of 10 single frames; one covering under 1 % (about 1 m away) in fewer than 4 of 10. 0.5 % of phone-free images gave a false detection. Requiring repeated detections reduces false alarms further. Only what the camera sees can be detected.</p>
            </>
          )}
          <hr className="divider" />
          <label className="checkbox mt"><input type="checkbox" checked={exam.vision.audioMonitoring} onChange={(e) => setVision({ audioMonitoring: e.target.checked })} /><span><strong>Sustained audio level</strong> — records loud microphone input lasting longer than the threshold. Does not analyse speech content.</span></label>
          {exam.vision.audioMonitoring && (
            <div className="form-grid mt-s" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))' }}>
              <NumberField label="Level threshold (0–100)" value={exam.vision.audioLevelThreshold} min={1} max={100} onChange={(v) => setVision({ audioLevelThreshold: v })} />
              <NumberField label="Sustained for (s)" value={exam.vision.audioSeconds} min={1} onChange={(v) => setVision({ audioSeconds: v })} />
            </div>
          )}
        </Card>

        <AiGenerator subject={exam.subject} onAdd={(qs) => setQuestions([...questions.filter((q) => q.questionText.trim()), ...qs])} />

        <Card title={`Questions (${questions.length})`} actions={<>
          <button className="btn btn-sm" onClick={() => add(blankMcq(questions.at(-1)?.topic))}>+ MCQ</button>
          <button className="btn btn-sm" onClick={() => add(blankCoding(questions.at(-1)?.topic))}>+ Coding question</button>
        </>}>
          {questions.length === 0 && <p className="small muted">No questions yet. Add one manually or generate drafts with Gemini.</p>}
          {questions.map((q, i) => (
            <QuestionEditor key={q.key} q={q} index={i} total={questions.length}
              onChange={(nq) => update(i, nq)} onRemove={() => setQuestions(questions.filter((_, j) => j !== i))} onMove={(d) => move(i, d)}
              onDuplicate={() => { const copy = { ...structuredClone(q), _id: undefined, key: nextKey() }; setQuestions([...questions.slice(0, i + 1), copy, ...questions.slice(i + 1)]); }} />
          ))}
          {questions.length > 0 && (
            <div className="row mt">
              <button className="btn" onClick={() => add(blankMcq(questions.at(-1)?.topic))}>+ Add MCQ</button>
              <button className="btn" onClick={() => add(blankCoding(questions.at(-1)?.topic))}>+ Add coding question</button>
            </div>
          )}
        </Card>
      </div>

      {preview && (
        <Modal wide title="Student preview" onClose={() => setPreview(false)} footer={<button className="btn" onClick={() => setPreview(false)}>Close preview</button>}>
          <ExamPreview exam={exam} questions={questions} />
        </Modal>
      )}
    </>
  );
}
