// Faculty-only view of real service status from /api/health, with a live Gemini check.
import { useState } from 'react';
import { api } from '../api.js';
import { Badge, Card, useApi } from './ui.jsx';

export default function SystemStatus() {
  const h = useApi(() => fetch('/api/health').then((r) => r.json()));
  const [check, setCheck] = useState(null);
  const test = async () => {
    setCheck({ busy: true });
    try {
      const r = await api('/ai/check', { method: 'POST', body: {} });
      setCheck({ ok: true, text: `Working — ${r.model} replied in ${(r.latencyMs / 1000).toFixed(1)} s: “${r.sample}”` });
      h.reload?.();
    } catch (err) {
      setCheck({ ok: false, text: err.message });
    }
  };
  if (!h.data) return null;
  const { db, ai, execution } = h.data;
  const row = (label, tone, value, extra) => (
    <div className="row between" style={{ padding: '8px 0', borderBottom: '1px solid var(--border)' }}>
      <span className="small strong">{label}</span>
      <span className="row" style={{ gap: 6 }}>{extra}<Badge tone={tone}>{value}</Badge></span>
    </div>
  );
  return (
    <Card title="System status" className="mt">
      {row('Database', db.mode === 'mysql' && db.connected ? 'green' : db.mode === 'json' ? 'amber' : 'red',
        db.mode === 'mysql' ? (db.connected ? `MySQL connected · ${db.latencyMs} ms` : 'MySQL unreachable') : db.mode === 'json' ? 'Local demo file (not MySQL)' : 'Not connected')}
      {db.mode === 'mysql' && db.connected && <p className="xs muted mt-s">{db.description}{db.serverVersion ? ` · server ${db.serverVersion}` : ''}</p>}
      {row('AI assistant (Gemini)', !ai.enabled ? 'gray' : ai.verified ? 'green' : ai.lastError ? 'red' : 'amber',
        !ai.enabled ? 'Not configured' : ai.verified ? `Working · ${ai.model}` : ai.lastError ? `Error · ${ai.lastError.code}` : `Key set · not yet verified (${ai.model})`,
        ai.enabled && <button className="btn btn-sm" onClick={test} disabled={check?.busy}>{check?.busy ? 'Testing…' : 'Test connection'}</button>)}
      {check && !check.busy && <div className={check.ok ? 'success-box xs mt-s' : 'error-box xs mt-s'}>{check.text}</div>}
      {!check && ai.enabled && ai.lastError && <div className="error-box xs mt-s">Last AI request failed: {ai.lastError.message}</div>}
      {!check && ai.enabled && !ai.verified && !ai.lastError && <p className="xs muted mt-s">A key is configured but no successful Gemini reply has been received since the server started. Press <strong>Test connection</strong> (or run <span className="mono">npm run ai</span>).</p>}
      {row('Code execution', execution.enabled ? 'green' : 'gray', execution.enabled ? `${execution.provider}` : 'Not configured')}
      {db.mode === 'json' && <p className="xs muted mt-s">Run <span className="mono">npm run setup</span> (or set the <span className="mono">MYSQL_*</span> values in <span className="mono">server/.env</span>) and restart to store data in MySQL.</p>}
      {!ai.enabled && <p className="xs muted mt-s">Set <span className="mono">GEMINI_API_KEY</span> in <span className="mono">server/.env</span> and restart to enable the assistant.</p>}
    </Card>
  );
}
