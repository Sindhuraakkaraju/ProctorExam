import { useEffect, useMemo, useRef, useState } from 'react';
import CodeMirror from '@uiw/react-codemirror';
import { python } from '@codemirror/lang-python';
import { java } from '@codemirror/lang-java';
import { javascript } from '@codemirror/lang-javascript';
import { api } from '../../api.js';
import { Badge, ErrorBox } from '../../components/ui.jsx';
import { EXEC_STATUS, LANG_LABEL } from '../../format.js';

const LANG_EXT = { python: () => python(), java: () => java(), javascript: () => javascript() };

export function ExecStatus({ status }) {
  const [tone, label] = EXEC_STATUS[status] || ['gray', status || '—'];
  return <Badge tone={tone}>{label}</Badge>;
}

export function TestResults({ results }) {
  if (!results?.length) return null;
  return (
    <div>
      {results.map((r, i) => (
        <div className="test-row" key={i}>
          <span className={`test-icon ${r.skipped ? 'skip' : r.passed ? 'pass' : 'fail'}`} aria-hidden="true">{r.skipped ? '–' : r.passed ? '✓' : '✕'}</span>
          <div style={{ minWidth: 0 }}>
            <div className="row" style={{ gap: 6 }}>
              <strong>{r.name}</strong>
              {r.hidden && <Badge tone="gray">hidden</Badge>}
              {r.status && r.status !== 'ok' && <ExecStatus status={r.status} />}
              {r.skipped && <span className="xs muted">not run (compilation failed)</span>}
            </div>
            {r.hidden ? (
              <div className="xs muted">Input and expected output are hidden.</div>
            ) : (
              <>
                {r.compileOutput && <pre className="block">{r.compileOutput}</pre>}
                {r.message && !r.compileOutput && <div className="xs muted">{r.message}</div>}
                {!r.compileOutput && (
                  <div className="io-grid">
                    <div><div className="xs muted">Input</div><pre className="block light">{r.input || '(empty)'}</pre></div>
                    {r.expected !== undefined && <div><div className="xs muted">Expected</div><pre className="block light">{r.expected}</pre></div>}
                    <div><div className="xs muted">Your output</div><pre className="block light">{r.stdout || '(no output)'}</pre></div>
                  </div>
                )}
                {r.stderr && <><div className="xs muted mt-s">Error output</div><pre className="block">{r.stderr}</pre></>}
              </>
            )}
          </div>
          <span className="xs muted tabular">{r.timeSec !== null && r.timeSec !== undefined ? `${r.timeSec}s` : ''}</span>
        </div>
      ))}
    </div>
  );
}

export default function CodingWorkspace({ attemptId, question, answer, onDraft, submissionInfo, onSubmitted, execution, settings, submitLimit }) {
  const initialLang = answer?.language && question.languages.includes(answer.language) ? answer.language : question.languages[0];
  const [language, setLanguage] = useState(initialLang);
  const [codeByLang, setCodeByLang] = useState(() => ({ ...question.starterCode, ...(answer?.code ? { [initialLang]: answer.code } : {}) }));
  const [customInput, setCustomInput] = useState('');
  const [useCustom, setUseCustom] = useState(false);
  const [busy, setBusy] = useState(null); // 'run' | 'submit' | 'hint'
  const [output, setOutput] = useState(null);
  const [error, setError] = useState(null);
  const [hint, setHint] = useState(null);
  const saveTimer = useRef(null);
  const code = codeByLang[language] ?? '';
  const extensions = useMemo(() => [LANG_EXT[language]()], [language]);

  useEffect(() => () => clearTimeout(saveTimer.current), []);

  const change = (value) => {
    setCodeByLang((c) => ({ ...c, [language]: value }));
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => onDraft({ code: value, language }), 1200); // autosave draft
  };
  const switchLang = (l) => {
    setLanguage(l);
    onDraft({ code: codeByLang[l] ?? question.starterCode?.[l] ?? '', language: l });
  };

  const run = async (kind) => {
    setBusy(kind);
    setError(null);
    setOutput(null);
    try {
      const body = { language, code, ...(kind === 'run' && useCustom ? { customInput } : {}) };
      const r = await api(`/attempts/${attemptId}/code/${question._id}/${kind}`, { method: 'POST', body });
      setOutput(r);
      if (kind === 'submit') onSubmitted(r);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(null);
    }
  };

  const askHint = async () => {
    setBusy('hint');
    setHint(null);
    try {
      const lastErr = output?.results?.find((r) => r.compileOutput || r.stderr);
      setHint(await api(`/attempts/${attemptId}/code/${question._id}/feedback`, { method: 'POST', body: { language, code, errorOutput: lastErr ? lastErr.compileOutput || lastErr.stderr : '' } }));
    } catch (err) {
      setHint({ error: err.message });
    } finally {
      setBusy(null);
    }
  };

  const used = submissionInfo?.count || 0;
  const remaining = submitLimit - used;

  return (
    <div className="coding-grid">
      <article className="card problem" aria-label="Problem statement">
        <div className="row between">
          <div className="row"><Badge tone="violet">Coding</Badge><Badge tone="blue">{question.topic}</Badge><Badge tone="gray">{question.difficulty}</Badge></div>
          <span className="small muted">{question.marks} marks</span>
        </div>
        <h2 className="mt">{question.title}</h2>
        <p className="mt-s pre small">{question.questionText}</p>
        {question.inputFormat && <><h4>Input format</h4><p className="small pre">{question.inputFormat}</p></>}
        {question.outputFormat && <><h4>Output format</h4><p className="small pre">{question.outputFormat}</p></>}
        {question.constraints && <><h4>Constraints</h4><p className="small pre">{question.constraints}</p></>}
        <h4>Examples</h4>
        {question.examples.map((ex, i) => (
          <div className="sample" key={i}>
            <div className="xs strong">Example {i + 1}</div>
            <div className="io-grid" style={{ gridTemplateColumns: '1fr 1fr' }}>
              <div><div className="xs muted">Input</div><pre>{ex.input || '(empty)'}</pre></div>
              <div><div className="xs muted">Output</div><pre>{ex.output}</pre></div>
            </div>
            {ex.explanation && <p className="xs muted mt-s">{ex.explanation}</p>}
          </div>
        ))}
        <p className="xs muted mt">Limits: {question.timeLimitSec}s CPU time, {question.memoryLimitMb} MB memory. {question.hiddenTestCount} hidden test case(s) are used when you submit.</p>
        <p className="xs muted">Scoring: marks × tests passed ÷ total tests ({question.examples.length + question.hiddenTestCount}). Your best submission counts.</p>
      </article>

      <div className="stack" style={{ gap: 12 }}>
        <div className="card editor-card">
          <div className="editor-toolbar">
            <div className="row" style={{ gap: 8 }}>
              <label htmlFor={`lang-${question._id}`} className="xs strong">Language</label>
              <select id={`lang-${question._id}`} className="select" style={{ width: 'auto', padding: '4px 8px' }} value={language} onChange={(e) => switchLang(e.target.value)}>
                {question.languages.map((l) => <option key={l} value={l}>{LANG_LABEL[l]}</option>)}
              </select>
              {language === 'java' && <span className="xs muted">class must be named <span className="mono">Main</span></span>}
            </div>
            <span className="xs muted">Submissions: {used}/{submitLimit}{submissionInfo?.count ? ` · best ${submissionInfo.bestScore}/${question.marks}` : ''}</span>
          </div>
          <div className="editor-wrap">
            <CodeMirror value={code} height="360px" extensions={extensions} onChange={change} basicSetup={{ autocompletion: false, foldGutter: false }} aria-label="Code editor" />
          </div>
          <div style={{ padding: '10px 12px' }}>
            <label className="checkbox xs"><input type="checkbox" checked={useCustom} onChange={(e) => setUseCustom(e.target.checked)} /> Run with custom input</label>
            {useCustom && <textarea className="textarea code mt-s" rows={3} value={customInput} onChange={(e) => setCustomInput(e.target.value)} placeholder="Standard input for your program" aria-label="Custom input" />}
            {!execution.enabled && (
              <div className="warn-box mt-s">Code execution is not configured on this server, so code cannot be run or graded. Your code is still saved as a draft. Please inform the invigilator.</div>
            )}
            <div className="row between mt-s">
              <div className="row">
                <button className="btn" onClick={() => run('run')} disabled={Boolean(busy) || !execution.enabled || !code.trim()}>{busy === 'run' ? 'Running…' : useCustom ? 'Run with input' : 'Run examples'}</button>
                {settings.aiCodeFeedback && <button className="btn btn-ghost" onClick={askHint} disabled={Boolean(busy) || !code.trim()}>{busy === 'hint' ? 'Thinking…' : 'AI hint'}</button>}
              </div>
              <button className="btn btn-success" onClick={() => run('submit')} disabled={Boolean(busy) || !execution.enabled || !code.trim() || remaining <= 0}>
                {busy === 'submit' ? 'Running all tests…' : remaining <= 0 ? 'Limit reached' : 'Submit code'}
              </button>
            </div>
          </div>
        </div>

        {(output || error || busy) && (
          <div className="card" aria-live="polite">
            <div className="card-head">
              <h3>{output?.kind === 'submit' ? 'Submission result' : 'Run result'}</h3>
              {output && <div className="row">
                <ExecStatus status={output.status} />
                {output.kind === 'submit' && output.counted && <Badge tone="blue">{output.passed}/{output.total} tests · {output.score}/{output.marks} marks</Badge>}
                {output.kind === 'run' && <span className="xs muted">Not graded</span>}
              </div>}
            </div>
            {busy && !output && <div className="loading" style={{ padding: 20 }}><div className="spinner sm" /> Executing in the sandboxed service…</div>}
            {error && <div className="card-body"><ErrorBox error={error.message} /></div>}
            {output && output.kind === 'submit' && !output.counted && <div className="card-body"><div className="warn-box">The execution service failed, so this submission was not graded or counted. Try again.</div></div>}
            {output && <TestResults results={output.results} />}
            {output?.kind === 'submit' && output.counted && <div className="card-body xs muted">{output.remainingSubmissions} submission(s) remaining for this question.</div>}
          </div>
        )}

        {hint && (
          <div className="card card-pad">
            <div className="row between"><h3>AI hint</h3><Badge tone="violet">AI-generated · not graded</Badge></div>
            {hint.error ? <div className="error-box mt-s">{hint.error}</div> : (
              <>
                <p className="small mt-s pre">{hint.feedback}</p>
                {hint.hints?.length > 0 && <ul className="instructions-list small">{hint.hints.map((h, i) => <li key={i}>{h}</li>)}</ul>}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
