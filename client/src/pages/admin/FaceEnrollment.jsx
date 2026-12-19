// Faculty: optional face enrolment so that ProctorExam can recognise you as AUTHORIZED
// FACULTY when you appear in a student's exam camera (e.g. an invigilator walking past).
// Photos are analysed in this browser; only face descriptors and one small thumbnail are
// sent, stored encrypted, and used only after an administrator has verified them.
import { useEffect, useRef, useState } from 'react';
import { api } from '../../api.js';
import { Badge, Card, ErrorBox, Loading, PageHeader, useToast } from '../../components/ui.jsx';
import { analyzeFace, fileToImage, loadRecognizer } from '../../proctoring/faceEnroll.js';
import { fmtDate } from '../../format.js';
import { cameraErrorMessage } from '../../components/PhotoPicker.jsx';
import StudentFaceAdmin from '../../components/StudentFaceAdmin.jsx';

const STATUS = { pending: ['amber', 'Waiting for administrator verification'], approved: ['green', 'Verified — used in exams'], rejected: ['red', 'Not approved'] };

export default function FaceEnrollment() {
  const toast = useToast();
  const [info, setInfo] = useState(null);
  const [error, setError] = useState(null);
  const [samples, setSamples] = useState([]); // { id, ok, reason, sample, thumbnail, source }
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [modelState, setModelState] = useState('idle'); // idle | loading | ready | error
  const [camOn, setCamOn] = useState(false);
  const videoRef = useRef(null);
  const streamRef = useRef(null);

  const load = () => api('/faces/me').then(setInfo).catch((e) => setError(e.message));
  useEffect(() => { load(); return () => streamRef.current?.getTracks().forEach((t) => t.stop()); }, []);

  const ensureModels = async () => {
    if (modelState === 'ready') return true;
    setModelState('loading');
    try { await loadRecognizer(); setModelState('ready'); return true; } catch (e) { setModelState('error'); setError(`Face models could not be loaded: ${e.message}`); return false; }
  };
  const max = info?.limits?.max ?? 5;
  const add = async (source, kind) => {
    if (samples.length >= max) return;
    if (!(await ensureModels())) return;
    const r = await analyzeFace(source).catch((e) => ({ ok: false, reason: e.message }));
    setSamples((list) => [...list, { id: Math.random().toString(36).slice(2), source: kind, ...r }]);
  };
  const onFiles = async (e) => {
    const files = [...(e.target.files || [])].slice(0, max - samples.length);
    e.target.value = '';
    for (const f of files) {
      try { await add(await fileToImage(f), 'upload'); } catch (err) { setSamples((l) => [...l, { id: Math.random().toString(36).slice(2), ok: false, reason: err.message, source: 'upload' }]); }
    }
  };
  const startCam = async () => {
    setError(null);
    try {
      const s = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
      streamRef.current = s;
      setCamOn(true); // the stream is attached by the effect below once the <video> is rendered
      ensureModels();
    } catch (e) { setError(cameraErrorMessage(e)); }
  };
  useEffect(() => {
    const v = videoRef.current;
    if (!camOn || !v || !streamRef.current) return;
    if (v.srcObject !== streamRef.current) v.srcObject = streamRef.current;
    v.play().catch(() => {});
  }, [camOn]);
  const stopCam = () => { streamRef.current?.getTracks().forEach((t) => t.stop()); streamRef.current = null; setCamOn(false); };
  const capture = async () => {
    const v = videoRef.current;
    if (!v?.videoWidth || v.readyState < 2) { setError('The camera picture is not ready yet — wait until you see yourself, then capture.'); return; }
    const c = document.createElement('canvas');
    c.width = v.videoWidth; c.height = v.videoHeight;
    c.getContext('2d').drawImage(v, 0, 0);
    await add(c, 'webcam');
  };

  const good = samples.filter((s) => s.ok);
  const canSubmit = consent && good.length >= (info?.limits?.min ?? 2) && !busy;
  const submit = async () => {
    setBusy(true); setError(null);
    try {
      const kinds = new Set(good.map((s) => s.source));
      const r = await api('/faces/me', { method: 'PUT', body: { consent: true, source: kinds.size > 1 ? 'mixed' : [...kinds][0], thumbnail: good[0].thumbnail, samples: good.map((s) => ({ ...s.sample, source: s.source })) } });
      toast({ tone: 'success', title: 'Face enrolment saved', text: r.message });
      setSamples([]); setConsent(false); stopCam(); load();
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  };
  const withdraw = async () => {
    if (!window.confirm('Delete your face data and withdraw consent? You will no longer be recognised in exam cameras.')) return;
    await api('/faces/me', { method: 'DELETE' });
    toast({ tone: 'success', title: 'Face data deleted', text: 'Your descriptors and thumbnail were removed.' });
    load();
  };

  if (!info && !error) return <Loading />;
  const e = info?.enrollment;
  return (
    <>
      <PageHeader title="Face recognition (optional)" subtitle="Let exam cameras recognise you as authorized faculty, so your presence beside a student is not reported as a second person." />
      <ErrorBox error={error} />
      <div className="grid grid-2">
        <Card title="Your enrolment">
          {!e ? <p className="small muted">You are not enrolled. Nothing about your face is stored.</p> : (
            <div className="row" style={{ gap: 16, alignItems: 'flex-start' }}>
              {e.thumbnail && <img src={e.thumbnail} alt="Your enrolled face thumbnail" width="96" height="96" style={{ borderRadius: 8 }} />}
              <div className="stack" style={{ gap: 6 }}>
                <Badge tone={STATUS[e.status]?.[0]}>{STATUS[e.status]?.[1] || e.status}</Badge>
                <span className="xs muted">{e.sampleCount} photos ({e.source}) · consent given {fmtDate(e.consentAt)}</span>
                {e.reviewedBy && <span className="xs muted">{e.status === 'approved' ? 'Verified' : 'Reviewed'} by {e.reviewedBy}{e.selfApproved ? ' (self-approved: only administrator)' : ''} on {fmtDate(e.reviewedAt)}{e.reviewNote ? ` — “${e.reviewNote}”` : ''}</span>}
                <div><button className="btn btn-sm btn-danger" onClick={withdraw}>Delete my face data</button></div>
              </div>
            </div>
          )}
          <hr className="divider" />
          <ul className="small muted" style={{ paddingLeft: 18, margin: 0 }}>
            <li>Used only when <strong>more than one face</strong> appears in a student's exam camera. Matching happens on the server; your data never reaches students' computers.</li>
            <li>You are recognised only when the match is clear and repeated; if the system is unsure, the second face is reported as usual and faculty review it.</li>
            <li>Phone, eye-gaze and tab checks are not affected by your presence.</li>
            <li>Stored encrypted; deleted when you press <em>Delete my face data</em> or your account is deleted.</li>
          </ul>
        </Card>

        <Card title={e ? 'Replace your photos' : 'Enrol'}>
          <p className="small">Add <strong>{info?.limits?.min ?? 2}–{max}</strong> clear photos of <strong>yourself only</strong>, facing the camera, in good light (e.g. straight, slightly left, slightly right). Each photo is checked here first.</p>
          <div className="row mt-s" style={{ gap: 8, flexWrap: 'wrap' }}>
            {!camOn ? <button className="btn" onClick={startCam}>Use webcam</button> : <><button className="btn btn-primary" onClick={capture} disabled={samples.length >= max || modelState === 'loading'}>Capture photo</button><button className="btn btn-ghost" onClick={stopCam}>Close camera</button></>}
            <label className="btn" htmlFor="face-files">Upload photos</label>
            <input id="face-files" type="file" accept="image/jpeg,image/png,image/webp" multiple hidden onChange={onFiles} />
          </div>
          {modelState === 'loading' && <p className="xs muted mt-s">Loading face models (about 10 MB, first time only)…</p>}
          {camOn && <video ref={videoRef} autoPlay muted playsInline className="mt-s" style={{ width: '100%', borderRadius: 8, background: '#0b1428' }} aria-label="Your camera" />}
          {samples.length > 0 && (
            <div className="face-samples mt">
              {samples.map((s) => (
                <div key={s.id} className={`face-sample ${s.ok ? 'ok' : 'bad'}`}>
                  {s.thumbnail ? <img src={s.thumbnail} alt="" width="80" height="80" /> : <div className="face-sample-empty">✕</div>}
                  <span className="xs">{s.ok ? `✓ ${s.source === 'webcam' ? 'webcam' : 'photo'} · quality ${Math.round(s.sample.score * 100)}%` : s.reason}</span>
                  <button className="btn btn-sm btn-ghost" onClick={() => setSamples((l) => l.filter((x) => x.id !== s.id))} aria-label="Remove this photo">Remove</button>
                </div>
              ))}
            </div>
          )}
          <label className="checkbox mt"><input type="checkbox" checked={consent} onChange={(ev) => setConsent(ev.target.checked)} /><span className="small">{info?.consentText}</span></label>
          <button className="btn btn-primary btn-block mt" disabled={!canSubmit} onClick={submit}>{busy ? 'Saving…' : `Submit ${good.length} photo${good.length === 1 ? '' : 's'} for verification`}</button>
          {!canSubmit && !busy && <p className="xs muted mt-s">{good.length < (info?.limits?.min ?? 2) ? `Add at least ${info?.limits?.min ?? 2} good photos. ` : ''}{!consent ? 'Tick the consent box.' : ''}</p>}
        </Card>
      </div>
      <div className="mt"><StudentFaceAdmin /></div>
    </>
  );
}
