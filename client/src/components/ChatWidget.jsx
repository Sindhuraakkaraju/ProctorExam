// Floating AI assistant (Gemini via the backend). Rendered after login. During a live
// exam the server enforces the exam's policy; the exam page also passes `examPolicy` so
// the UI explains the restriction instead of offering a chat box.
import { Fragment, useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { Icon } from './ui.jsx';

// Minimal, safe markdown: code fences, inline code, bold, paragraphs and bullet lists.
function inline(text, key) {
  const parts = text.split(/(`[^`]+`|\*\*[^*]+\*\*)/g).filter(Boolean);
  return parts.map((p, i) => {
    if (p.startsWith('`') && p.endsWith('`')) return <code key={`${key}-${i}`}>{p.slice(1, -1)}</code>;
    if (p.startsWith('**') && p.endsWith('**')) return <strong key={`${key}-${i}`}>{p.slice(2, -2)}</strong>;
    return <Fragment key={`${key}-${i}`}>{p}</Fragment>;
  });
}
function RichText({ text }) {
  const blocks = text.split(/```(\w*)\n?([\s\S]*?)```/g);
  const out = [];
  for (let i = 0; i < blocks.length; i += 3) {
    const prose = blocks[i];
    prose.split(/\n{2,}/).filter((p) => p.trim()).forEach((para, j) => {
      const lines = para.split('\n');
      if (lines.every((l) => /^\s*([-*]|\d+\.)\s/.test(l))) {
        out.push(<ul key={`l${i}-${j}`} style={{ margin: '4px 0', paddingLeft: 18 }}>{lines.map((l, k) => <li key={k}>{inline(l.replace(/^\s*([-*]|\d+\.)\s/, ''), `${i}-${j}-${k}`)}</li>)}</ul>);
      } else out.push(<p key={`p${i}-${j}`}>{lines.map((l, k) => <Fragment key={k}>{k > 0 && <br />}{inline(l, `${i}-${j}-${k}`)}</Fragment>)}</p>);
    });
    if (blocks[i + 2] !== undefined) out.push(<pre key={`c${i}`}><code>{blocks[i + 2].replace(/\n$/, '')}</code></pre>);
  }
  return out;
}

const SUGGESTIONS = {
  student: ['How do I start an exam?', 'Explain my weak topics', 'What does a NullPointerException mean?', 'How is my score calculated?'],
  admin: ['How do I create a coding question?', 'How should I review a flagged attempt?', 'Explain the exam report metrics'],
};

export default function ChatWidget({ examPolicy }) {
  const { user } = useAuth();
  const location = useLocation();
  const [open, setOpen] = useState(false);
  const [state, setState] = useState({ loaded: false, messages: [], ai: null, restricted: null });
  const [input, setInput] = useState('');
  const [pending, setPending] = useState(null); // message being sent
  const [error, setError] = useState(null);
  const logRef = useRef(null);
  const inputRef = useRef(null);

  const restrictedByExam = examPolicy === 'disabled';

  useEffect(() => {
    if (!open || restrictedByExam) return;
    api('/chat').then((d) => setState({ loaded: true, ...d })).catch((e) => setState((s) => ({ ...s, loaded: true, loadError: e.message })));
  }, [open, restrictedByExam]);

  useEffect(() => {
    logRef.current?.scrollTo({ top: logRef.current.scrollHeight });
  }, [state.messages, pending, error]);

  useEffect(() => {
    if (open) setTimeout(() => inputRef.current?.focus(), 50);
    const onKey = (e) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  const send = async (text = input) => {
    const message = text.trim();
    if (!message || pending) return;
    setInput('');
    setError(null);
    setPending(message);
    try {
      const r = await api('/chat', { method: 'POST', body: { message, page: location.pathname } });
      setState((s) => ({ ...s, messages: [...s.messages, { role: 'user', text: message, at: new Date().toISOString() }, r.reply] }));
    } catch (err) {
      const code = err.details?.code;
      const restricted = code === 'EXAM_RESTRICTED';
      // Retry is offered only for temporary problems (network, timeout, overload, rate limit).
      const retryable = !restricted && (err.status === 0 || err.details?.retryable === true);
      setError({ message: err.message, code, retry: message, restricted, retryable, setup: ['AI_NOT_CONFIGURED', 'AI_BAD_KEY', 'AI_KEY_BLOCKED', 'AI_API_DISABLED', 'AI_MODEL_UNAVAILABLE', 'AI_QUOTA_EXCEEDED', 'AI_PERMISSION_DENIED', 'AI_PRECONDITION'].includes(code) });
      if (restricted) setState((s) => ({ ...s, restricted: s.restricted || { examTitle: null } }));
      else setInput((cur) => cur || message); // keep the question so it is not lost
    } finally {
      setPending(null);
    }
  };

  const clear = async () => {
    await api('/chat', { method: 'DELETE' }).catch(() => {});
    setState((s) => ({ ...s, messages: [] }));
    setError(null);
  };

  const aiOff = state.loaded && state.ai && !state.ai.enabled;
  const restricted = restrictedByExam || state.restricted;

  return (
    <>
      <button className="chat-fab no-print" onClick={() => setOpen((o) => !o)} aria-label={open ? 'Close assistant' : 'Open AI assistant'} aria-expanded={open} title="AI assistant">
        {open ? Icon.close : Icon.chat}
      </button>
      {open && (
        <section className="chat-panel" role="dialog" aria-label="AI assistant">
          <div className="chat-head">
            <div>
              <h2>ProctorExam Assistant</h2>
              <div className="xs" style={{ color: '#9fb0cf' }}>AI-generated answers · not official results</div>
            </div>
            <div className="row" style={{ gap: 6 }}>
              {state.messages.length > 0 && !restricted && <button className="btn btn-sm" onClick={clear}>Clear</button>}
              <button className="btn btn-sm btn-icon" onClick={() => setOpen(false)} aria-label="Close">{Icon.close}</button>
            </div>
          </div>
          <div className="chat-log" ref={logRef} aria-live="polite">
            {restricted ? (
              <div className="warn-box">
                <strong>Assistant unavailable during this exam.</strong>
                <div className="mt-s">AI assistance is disabled while you take {state.restricted?.examTitle ? `"${state.restricted.examTitle}"` : 'a restricted exam'}. It will be available again after you submit.</div>
              </div>
            ) : !state.loaded ? (
              <div className="row muted small"><div className="spinner sm" /> Loading…</div>
            ) : state.loadError ? (
              <div className="error-box">{state.loadError}</div>
            ) : aiOff ? (
              <div className="info-box">The AI assistant is not configured on this server. An administrator can enable it by setting <span className="mono">GEMINI_API_KEY</span>.</div>
            ) : (
              <>
                {state.conceptsOnly && <div className="info-box xs">This exam allows conceptual help only. The assistant will not answer exam questions.</div>}
                {state.messages.length === 0 && !pending && (
                  <div className="stack" style={{ gap: 10 }}>
                    <div className="msg assistant">
                      <p>Hi {user.name.split(' ')[0]}! I can explain how to use ProctorExam{user.role === 'student' ? ', help with concepts and error messages, and talk through your analytics' : ', help draft questions and interpret reports'}.</p>
                    </div>
                    <div className="chat-suggest">{SUGGESTIONS[user.role].map((s) => <button key={s} onClick={() => send(s)}>{s}</button>)}</div>
                  </div>
                )}
                {state.messages.map((m, i) => (
                  <div key={i} className={`msg ${m.role}`}>
                    {m.role === 'assistant' ? <RichText text={m.text} /> : m.text}
                    {m.role === 'assistant' && <div className="msg-tag">AI suggestion</div>}
                  </div>
                ))}
                {pending && <><div className="msg user">{pending}</div><div className="msg assistant"><span className="typing" aria-label="Assistant is typing"><i /><i /><i /></span></div></>}
                {error && (
                  <div className={error.restricted ? 'warn-box' : 'error-box'} role="alert">
                    {error.message}
                    {error.setup && <div className="xs mt-s">{user.role !== 'student' ? 'Run "npm run ai" on the server for a detailed diagnosis.' : 'Please let your faculty or administrator know.'}</div>}
                    {error.retryable && <div className="mt-s"><button className="btn btn-sm" onClick={() => { setInput(''); send(error.retry); }}>Retry</button></div>}
                  </div>
                )}
              </>
            )}
          </div>
          {!restricted && !aiOff && state.loaded && !state.loadError && (
            <form className="chat-input" onSubmit={(e) => { e.preventDefault(); send(); }}>
              <label htmlFor="chat-input" className="sr-only">Message</label>
              <textarea id="chat-input" ref={inputRef} className="textarea" rows={1} value={input} placeholder="Ask a question…" maxLength={4000}
                onChange={(e) => setInput(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }} />
              <button className="btn btn-primary" type="submit" disabled={!input.trim() || Boolean(pending)} aria-label="Send">{Icon.send}</button>
            </form>
          )}
        </section>
      )}
    </>
  );
}
