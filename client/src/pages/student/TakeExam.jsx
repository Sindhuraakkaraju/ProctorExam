import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../../api.js';
import { useProctoring } from '../../proctoring/useProctoring.js';
import { useVision } from '../../proctoring/useVision.js';
import { usePhoneDetection } from '../../proctoring/usePhoneDetection.js';
import { createSignalTracker } from '../../proctoring/signals.js';
import { Badge, Card, ErrorBox, Loading, Modal, useToast } from '../../components/ui.jsx';
import ChatWidget from '../../components/ChatWidget.jsx';
import { fmtClock, fmtTime, QUALIFYING_TYPES, VIOLATION_LABELS } from '../../format.js';
import { createAnswerQueue } from '../../exam/answerQueue.js';
import Calibration from '../../components/Calibration.jsx';
import PhoneOverlay from '../../components/PhoneOverlay.jsx';
import SystemCheck from '../../components/SystemCheck.jsx';

const storage = (() => { try { return window.localStorage; } catch { return null; } })();
const HEARTBEAT_MS = 20000;

const CodingWorkspace = lazy(() => import('./CodingWorkspace.jsx'));
const HallTicketStep = lazy(() => import('./HallTicket.jsx'));
const KEYS = 'ABCDEF';

function VideoPreview({ stream, camera, vision, phone, phoneThreshold }) {
  const ref = useRef(null);
  useEffect(() => {
    if (ref.current) ref.current.srcObject = stream || null;
  }, [stream, camera]);
  return (
    <div className="video-box">
      {stream && camera === 'active' ? (
        <>
          <video ref={ref} autoPlay muted playsInline />
          {phone && <PhoneOverlay last={phone.last} threshold={phoneThreshold} fit="cover" mirror />}
          <span className="live">● LIVE</span>
          {phone?.last?.phone && <span className="phone-alert" role="alert">Phone detected in the camera frame · {Math.round(phone.last.confidence * 100)}%</span>}
          {vision && vision.status !== 'off' && (
            <span className="vision-chip">
              <span>{vision.status === 'active' ? (vision.last ? `${vision.last.faces} face${vision.last.faces === 1 ? '' : 's'} · ${GAZE_STATE[vision.last.state] || 'checking'}` : 'starting…') : vision.status === 'loading' ? 'Loading face models…' : vision.status === 'paused' ? 'Camera checks paused' : vision.status === 'ready' || vision.status === 'calibrating' ? 'Camera checks ready' : 'Camera checks unavailable'}</span>
              {vision.last && <span>{vision.last.ms} ms</span>}
            </span>
          )}
        </>
      ) : (
        <span>{camera === 'lost' ? 'Camera stopped' : 'Camera off'}</span>
      )}
    </div>
  );
}

const GAZE_STATE = { ok: 'eyes on screen', gaze: 'eyes away', head: 'head turned', unknown: 'eyes not measurable', skip: 'no single face' };

function DeviceStatus({ label, state }) {
  const map = { active: ['green', 'Active'], lost: ['red', 'Disabled'], off: ['gray', 'Not active'], loading: ['blue', 'Loading'], paused: ['amber', 'Paused'], unavailable: ['gray', 'Unavailable'] };
  const [tone, text] = map[state] || map.off;
  return <div><span>{label}</span><Badge tone={tone}>{text}</Badge></div>;
}

function Strikes({ count, limit }) {
  if (!limit) return null;
  return (
    <span className="strikes" role="img" aria-label={`${count} of ${limit} qualifying violations`} title={`${count} of ${limit} qualifying violations — the exam is submitted automatically at ${limit}`}>
      {Array.from({ length: limit }, (_, i) => <i key={i} className={i < count ? 'on' : ''} />)}
    </span>
  );
}

function EscalationBanner({ escalation, onDismiss }) {
  if (!escalation || escalation.level < 1) return null;
  return (
    <div className={`escalation l${Math.min(4, escalation.level)}`} role={escalation.key === 'final_warning' ? 'alert' : 'status'}>
      <span className="lvl" aria-hidden="true">{escalation.count}</span>
      <div>
        <strong>{escalation.title}</strong>
        {escalation.message}
        {escalation.threshold > 0 && <div className="xs mt-s"><Strikes count={escalation.count} limit={escalation.threshold} /> {escalation.count} of {escalation.threshold} qualifying violations</div>}
      </div>
      {onDismiss && <button className="btn btn-sm btn-ghost" onClick={onDismiss} aria-label="Hide message">Hide</button>}
    </div>
  );
}

const IDENTITY_LABEL = { verified: 'Verified', uncertain: 'Uncertain', spoof_suspected: 'Uncertain', mismatch: 'Mismatch', not_enrolled: 'Not registered' };

// Pre-exam identity verification: 3 live frames → server compares with the student's own
// registration (1:1). Only the decision comes back.
function IdentityCheck({ exam, proctor, vision, settings, calibrated, result, onResult }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [tries, setTries] = useState(0);
  const run = async () => {
    setBusy(true); setError(null);
    try {
      const faces = [];
      for (let i = 0; i < 10 && faces.length < 3; i += 1) {
        // eslint-disable-next-line no-await-in-loop
        const r = await vision.probe(proctor.stream, settings, { recognize: true });
        if (r?.faces > 1) throw new Error('More than one face is visible. Only you may be in the camera view.');
        if (r?.sample) faces.push(r.sample);
        await new Promise((res) => setTimeout(res, 500)); // eslint-disable-line no-await-in-loop
      }
      if (faces.length < 3) throw new Error('Your face could not be measured. Sit centred in front of the camera with good light and try again.');
      const r = await api('/student-faces/verify', { method: 'POST', body: { examId: exam._id, faces } });
      setTries((n) => n + 1);
      onResult(r);
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  };
  const tone = result?.decision === 'verified' ? 'success-box' : result?.decision === 'mismatch' ? 'error-box' : 'warn-box';
  return (
    <Card title="Identity verification">
      <p className="small">Your face is compared with your registered face (on the server, only with yours). Look at the camera and press <strong>Verify identity</strong>.</p>
      {result && <div className={`${tone} xs mt-s`} role="status" data-testid="identity-result" data-decision={result.decision}>{result.message}{result.decision !== 'verified' && tries >= 1 ? ' You may try again, or start the exam — this attempt will then be reviewed by faculty.' : ''}</div>}
      <ErrorBox error={error} />
      <button className="btn btn-block mt" onClick={run} disabled={busy || !calibrated || proctor.camera !== 'active' || vision.status === 'loading' || vision.status === 'unavailable'} data-testid="verify-identity-btn">
        {busy ? 'Verifying…' : !calibrated ? 'Complete the calibration first' : result?.decision === 'verified' ? 'Verify again' : 'Verify identity'}
      </button>
    </Card>
  );
}

// ---------- Instructions / consent / device check ----------
function Instructions({ exam, resumeAttempt, proctor, vision, calibration, onCalibrated, identityCheck, onIdentityChecked, onStart, starting, startError }) {
  const [consent, setConsent] = useState(false);
  const [systemReady, setSystemReady] = useState(false);
  const mediaOk = proctor.camera === 'active' && proctor.microphone === 'active';
  const v = exam.vision || {};
  const p = exam.violationPolicy || {};
  const limit = p.autoSubmitAt ?? 3;
  // Every exam with camera checks needs a fresh calibration (this exam, this camera stream,
  // this page) before start/resume. It is optional only when the exam may be taken without a
  // camera AND the camera is not on (that start is recorded as a proctoring event).
  const needsCalibration = Boolean(v.enabled) && (proctor.camera === 'active' || exam.requireMedia);
  const calibrated = !needsCalibration || calibration?.ok || calibration?.skipped;
  // Identity: a student with a face registration runs the pre-exam check (camera exams). Any
  // completed check lets them start — an uncertain or failed match is recorded for review.
  const [faceReg, setFaceReg] = useState(undefined);
  useEffect(() => { api('/student-faces/me').then((r) => setFaceReg(r.enrollment || null)).catch(() => setFaceReg(null)); }, []);
  const needsIdentity = Boolean(v.enabled) && Boolean(faceReg) && proctor.camera === 'active';
  const identityDone = !needsIdentity || Boolean(identityCheck?.decision && identityCheck.decision !== 'not_enrolled');
  const canStart = consent && systemReady && (mediaOk || !exam.requireMedia) && calibrated && identityDone && faceReg !== undefined && !starting;
  return (
    <div className="content" style={{ margin: '0 auto' }}>
      <div className="page-head">
        <div>
          <Link to="/student/exams" className="crumb">← Examinations</Link>
          <h1>{exam.title}</h1>
          <p className="muted small">{exam.subject} · {exam.questionCount} questions{exam.codingCount ? ` (${exam.codingCount} coding)` : ''} · {exam.totalMarks} marks · {exam.duration} minutes</p>
        </div>
        {resumeAttempt && <Badge tone="amber">Attempt in progress — resume</Badge>}
      </div>
      <div className="grid grid-2">
        <div className="stack">
          <Card title="Exam instructions">
            {exam.description && <p className="muted small mb">{exam.description}</p>}
            <ul className="instructions-list">
              <li>{resumeAttempt ? <>The timer of your attempt is already running and cannot be paused.</> : <><strong>Start exam</strong> opens identity verification: a live photo from your webcam is compared with your saved profile photograph, and your hall ticket is shown after a successful match. The timer starts only when you press <strong>Start Examination</strong> on the hall ticket and cannot be paused.</>} The exam is submitted automatically when time runs out.</li>
              <li>MCQs have one correct answer and no negative marking. Answers are saved to the server as you select them.</li>
              {exam.codingCount > 0 && <li>Coding questions: <strong>Run</strong> checks the visible examples (not graded). <strong>Submit code</strong> runs all tests including hidden ones; up to {exam.codeSubmissionLimit} submissions per question, and your best submission counts. Unsubmitted drafts are not graded.</li>}
              <li>Use <strong>Mark for review</strong> to flag questions and the palette to move between them.</li>
              <li>Pass mark: {exam.passPercentage}%. Attempts allowed: {exam.maxAttempts}.</li>
              <li>AI assistant: {exam.aiAssistance === 'concepts' ? 'available for general concepts only — it will not answer exam questions.' : 'disabled during this exam.'}</li>
            </ul>
            {exam.instructions && <div className="info-box mt pre">{exam.instructions}</div>}
          </Card>
          <Card title="Proctoring and privacy notice">
            <p className="small">While the exam is open, this platform monitors:</p>
            <ul className="instructions-list small">
              <li><strong>Browser:</strong> when the exam tab is hidden (tab switch, minimise) and when the window loses focus.</li>
              <li><strong>Devices:</strong> whether your camera and microphone stay available.</li>
              {v.enabled && <li><strong>Camera (on this device):</strong> face-detection models check that one face is visible{v.headTurnDetection ? ', estimate your head direction' : ''}{v.gazeDetection !== false ? ' and estimate where your eyes are looking (iris position)' : ''}, compared with your calibration. Blinks, brief glances and short tracking gaps are ignored; only sustained looking away ({v.gazeAwaySeconds ?? 4}+ s eyes, {v.lookAwaySeconds ?? 5}+ s head) or many glances in a short time are recorded. A webcam cannot see everything, so these are signals for faculty review, not proof.</li>}
              {v.phoneDetection && <li><strong>Phone detection (on this device):</strong> an object-detection model (YOLOX) checks camera frames for a mobile phone. A phone must be clearly visible for a few seconds before it is recorded. Only the visible camera frame is checked.</li>}
              {v.audioMonitoring && <li><strong>Microphone level:</strong> sustained loud audio is recorded as an event. Speech content is not analysed or recorded.</li>}
            </ul>
            <p className="small mt-s"><strong>Not collected:</strong> no video, images or audio leave your device or are stored — only the event type, time, duration and measured values (e.g. "eyes away 5 s"). {v.enabled && faceReg ? 'Identity: because you registered your face, face descriptors (numbers, not images) from your camera are compared with your own registration on the server before and about once a minute during the exam; the results are recorded for faculty review.' : 'Face identity is not analysed (you have no face registration).'} Camera and microphone are released when the exam ends.</p>
            {limit > 0 ? (
              <p className="small mt-s"><strong>Violation limit:</strong> these count as violations: tab switch, leaving the exam window, camera off for {v.cameraLostSeconds ?? 15}+ s, no face, more than one face, head turned away, eyes looking away, repeated glances away, and a phone in view. You are warned after each one; <strong>after {limit} violations your exam is submitted automatically</strong> with your saved answers and flagged for faculty review. Microphone noise, camera-quality problems and connection drops are recorded but never counted.</p>
            ) : (
              <p className="small mt-s"><strong>Repeated events</strong> are recorded and the attempt is flagged for faculty review after {p.flagAt || 4}; this exam is not submitted automatically.</p>
            )}
            <p className="small mt-s"><strong>Leaving the exam:</strong> <em>Exit exam</em> and your browser's Back button ask for confirmation and then submit your attempt. If the page reloads or your connection drops, reopen the exam: you can resume until the timer ends, and your answers are kept.</p>
          </Card>
        </div>
        <div className="stack">
          <Card title="Device check">
            <VideoPreview stream={proctor.stream} camera={proctor.camera} />
            <div className="status-list">
              <DeviceStatus label="Camera" state={proctor.camera} />
              <DeviceStatus label="Microphone" state={proctor.microphone} />
              <div><span>Microphone input level</span><div className="meter"><span style={{ width: `${proctor.micLevel}%` }} /></div></div>
            </div>
            {proctor.error && <div className="warn-box mt">{proctor.error}</div>}
            <button className="btn btn-block mt" onClick={proctor.request} disabled={proctor.requesting}>
              {proctor.requesting ? 'Waiting for permission…' : mediaOk ? 'Re-check camera & microphone' : 'Allow camera & microphone'}
            </button>
            {!exam.requireMedia && !mediaOk && <p className="xs muted mt-s">This exam may be started without camera/microphone; starting without them is recorded as a proctoring event.</p>}
            {exam.requireMedia && !mediaOk && <p className="xs muted mt-s">Camera and microphone access is required to start this exam.</p>}
            {proctor.camera === 'active' && vision.status === 'unavailable' && <p className="xs muted mt-s" role="alert">{vision.error || 'Camera checks are not available on this device.'} The camera calibration below must pass before this exam can start — retry loading the models, or use a current Chrome or Edge with hardware acceleration enabled.</p>}
          </Card>
          <Card title="System check">
            <p className="xs muted mb">Measured on this device before you start. Fix any problem now — items marked <em>required</em> must pass before the exam can begin.</p>
            <SystemCheck proctor={proctor} vision={vision} calibration={calibration} exam={exam} onReady={setSystemReady} />
          </Card>
          {needsCalibration && <Calibration proctor={proctor} vision={vision} settings={v} result={calibration} onResult={onCalibrated} />}
          {v.enabled && faceReg === null && <div className="info-box xs">Identity: you have not registered your face. This attempt will be recorded as <em>identity not verified</em>. You can register on your <Link to="/profile">profile</Link> page.</div>}
          {needsIdentity && <IdentityCheck exam={exam} proctor={proctor} vision={vision} settings={v} calibrated={calibrated} result={identityCheck} onResult={onIdentityChecked} />}
          <Card>
            <label className="checkbox">
              <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
              <span>I have read the instructions and the proctoring notice, and I consent to the monitoring described above during this exam.</span>
            </label>
            <div className="mt"><ErrorBox error={startError} /></div>
            <button className="btn btn-primary btn-lg btn-block mt" disabled={!canStart} onClick={onStart}>
              {starting ? 'Starting…' : resumeAttempt ? 'Resume exam' : 'Start exam'}
            </button>
            {consent && !calibrated && <p className="xs muted mt-s">Complete the camera calibration first.</p>}
            {consent && calibrated && !identityDone && <p className="xs muted mt-s">Complete the identity verification first.</p>}
            {consent && !systemReady && <p className="xs muted mt-s">Resolve the required items in the system check first.</p>}
          </Card>
        </div>
      </div>
    </div>
  );
}

// ---------- Exam runner ----------
// Rules (the server enforces all of them; the page only follows):
//  - Answers are autosaved through a retrying queue (survives short network outages/reloads).
//  - Every proctoring event goes to the server, which counts QUALIFYING violations and
//    submits the attempt automatically at the limit (default 3).
//  - "Exit exam" and the browser Back button ask for confirmation, then submit (reason exit).
//  - A reload / crash does not submit: reopening the exam resumes it until the deadline.
//  - Once the attempt is finalized (any reason, any tab) the page goes to the result.
// One page instance per exam: navigating from one exam to another remounts everything
// (camera, models, calibration), so no calibration or check result is reused across exams.
export default function TakeExamPage() {
  const { id } = useParams();
  return <TakeExam key={id} />;
}

function TakeExam() {
  const { id: examId } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const proctor = useProctoring();
  const vision = useVision();
  const phone = usePhoneDetection();
  const stopPhone = phone.stop;
  const stopProctoring = proctor.stop;
  const stopVision = vision.stop;

  const [exam, setExam] = useState(null);
  const [resumeId, setResumeId] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [attempt, setAttempt] = useState(null);
  const [answers, setAnswers] = useState({});
  const [subs, setSubs] = useState({});
  const [current, setCurrent] = useState(0);
  const [visited, setVisited] = useState(() => new Set([0]));
  const [remaining, setRemaining] = useState(null);
  const [saveState, setSaveState] = useState({ pending: 0, offline: false });
  const [lastSavedAt, setLastSavedAt] = useState(null);
  const prevPending = useRef(0);
  useEffect(() => {
    if (prevPending.current > 0 && saveState.pending === 0 && !saveState.offline) setLastSavedAt(new Date());
    prevPending.current = saveState.pending;
  }, [saveState.pending, saveState.offline]);
  const [violationCount, setViolationCount] = useState(0);
  const [qualifying, setQualifying] = useState(0);
  const [events, setEvents] = useState([]);
  const [escalation, setEscalation] = useState(null);
  const [bannerHidden, setBannerHidden] = useState(false);
  const [finalWarning, setFinalWarning] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [exitOpen, setExitOpen] = useState(null); // null | 'button' | 'back'
  const [submitting, setSubmitting] = useState(false);
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState(null);
  const [calibration, setCalibration] = useState(null);
  const [identityStatus, setIdentityStatus] = useState(null); // latest in-exam identity decision
  const [identityCheck, setIdentityCheck] = useState(null); // pre-exam check: { decision, message }
  const [stage, setStage] = useState('instructions'); // instructions | hallticket (before a new attempt)
  // A calibration belongs to one camera stream: a new or lost stream before the exam starts
  // requires calibrating again (never reuse a result measured on another stream).
  const calibratedStream = useRef(null);
  const onCalibrated = useCallback((r) => { calibratedStream.current = proctor.stream; setCalibration(r); }, [proctor.stream]);
  useEffect(() => {
    if (attemptRef.current) return; // during the exam the baseline stays (camera re-enabled → same student, same seat)
    if (calibration && (proctor.camera !== 'active' || proctor.stream !== calibratedStream.current)) setCalibration(null);
  }, [proctor.camera, proctor.stream, calibration]);
  // Authorized-faculty recognition (decided by the server): { authorized, faculty, votes, needed, at }
  const [faculty, setFaculty] = useState(null);
  const facultyRef = useRef(null);
  const faceCheckRef = useRef({ inflight: false, last: 0 });

  const offsetRef = useRef(0);
  const currentRef = useRef(0);
  const answersRef = useRef({});
  const submittedRef = useRef(false);
  const warnedRef = useRef({});
  const micRef = useRef(0);
  const queueRef = useRef(null);
  const attemptRef = useRef(null);
  currentRef.current = current;
  answersRef.current = answers;
  micRef.current = proctor.micLevel;
  attemptRef.current = attempt;

  useEffect(() => {
    (async () => {
      try {
        const [e, list] = await Promise.all([api(`/exams/${examId}`), api('/exams')]);
        const mine = list.find((x) => x._id === examId);
        if (mine?.availability === 'completed') return setLoadError({ message: 'You have used all attempts for this exam.', resultId: mine.lastSubmitted?._id });
        if (mine?.availability === 'upcoming') return setLoadError({ message: `This exam opens at ${new Date(mine.scheduledAt).toLocaleString()}.` });
        setResumeId(mine?.inProgressAttemptId || null);
        setExam({ ...e, questionCount: mine?.questionCount ?? e.questionCount });
      } catch (err) {
        setLoadError({ message: err.message });
      }
    })();
  }, [examId]);

  // Start loading the face/iris models while the student reads the instructions.
  useEffect(() => {
    if (exam?.vision?.enabled && proctor.camera === 'active') vision.load(exam.vision);
    // …and the phone-detection model, so phone checks run from the first exam frame.
    if (exam?.vision?.phoneDetection && proctor.camera === 'active' && !attemptRef.current) phone.preload(exam.vision);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [exam, proctor.camera]);

  // Leaves the exam for the result page once the server says the attempt is finalized.
  const finish = useCallback((attemptId, submitReason) => {
    if (submittedRef.current === 'done') return;
    submittedRef.current = 'done';
    queueRef.current?.stop();
    queueRef.current?.clearStorage();
    stopVision();
    stopPhone();
    stopProctoring();
    navigate(`/student/result/${attemptId}`, { replace: true, state: { fromExam: true, submitReason } });
  }, [navigate, stopProctoring, stopVision, stopPhone]);

  // Sends an event to the server, which de-duplicates, decides whether it counts, and may
  // submit the attempt automatically. Pending answers are flushed first so the evaluation
  // uses the latest answers.
  //
  // Alerts: a qualifying event is shown IMMEDIATELY ("detected — recording…", with its time and
  // the model's score), then replaced in place by the server's answer: the confirmed violation
  // with the official count, or removed when the server merged it into an incident that was
  // already recorded (no duplicate alerts). The count shown is always the server's.
  const qualifyingRef = useRef(0);
  qualifyingRef.current = qualifying;
  const logViolation = useCallback(async (attemptId, v) => {
    if (submittedRef.current) return;
    const questionNumber = currentRef.current + 1;
    const occurredAt = v.occurredAt || new Date().toISOString();
    const qualifyingType = QUALIFYING_TYPES.has(v.type);
    const key = `violation-${v.type}-${occurredAt}`;
    const when = new Date(occurredAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    // The detector's own score (face detector / YOLOX) where it exists; it is a model
    // confidence, not a measured accuracy. "No face" has no detection to score.
    const score = v.type !== 'NO_FACE' && Number.isFinite(v.meta?.confidence) && v.meta.confidence > 0 ? ` · model score ${Math.round(v.meta.confidence * 100)}%` : '';
    if (qualifyingType) toast({ key, violation: v.type, tone: 'warn', title: `${VIOLATION_LABELS[v.type]} — detected`, text: `At ${when}${score}. Recording…`, duration: 8000 });
    // Pending answers are saved first only when this event could be the one that submits the
    // exam automatically (so the evaluation uses the latest answers); otherwise the event is
    // sent at once. The server alone counts and enforces the limit.
    const limit = attemptRef.current?.autoSubmitAt;
    if (qualifyingType && limit && qualifyingRef.current + 1 >= limit) await queueRef.current?.drain().catch(() => {});
    try {
      const r = await api(`/attempts/${attemptId}/violations`, {
        method: 'POST',
        body: { type: v.type, description: v.description, occurredAt, questionNumber, meta: v.meta },
      });
      setViolationCount(r.violationCount);
      setQualifying(r.qualifyingCount);
      qualifyingRef.current = r.qualifyingCount;
      if (r.autoSubmitted) {
        toast({ key, violation: v.type, tone: 'error', title: 'Exam submitted automatically', text: `${VIOLATION_LABELS[v.type]} at ${when} was violation ${r.qualifyingCount}. The proctoring violation limit was reached. Your saved answers have been evaluated.`, duration: 10000 });
        return finish(attemptId, 'violation_threshold');
      }
      if (!r.counted) { if (qualifyingType) toast({ key, dismiss: true }); return; } // continuing event merged server-side; no new warning
      setEvents((list) => [...list.slice(-29), { type: v.type, timestamp: r.violation.timestamp, questionNumber, qualifying: r.qualifying }]);
      if (!r.qualifying) { if (qualifyingType) toast({ key, dismiss: true }); return; } // informational: shown in the list, no warning
      setEscalation(r.escalation);
      if (r.escalation.changed) setBannerHidden(false);
      if (r.escalation.changed && r.escalation.key === 'final_warning') setFinalWarning(true);
      toast({ key, violation: v.type, tone: r.escalation.key === 'final_warning' || v.notice ? 'error' : 'warn', title: `${VIOLATION_LABELS[v.type]} — violation ${r.qualifyingCount}${r.escalation.threshold ? ` of ${r.escalation.threshold}` : ''}`, text: `At ${when}${score}. ${v.notice ? `${v.notice} ` : ''}${r.escalation.message}`, duration: 8000 });
    } catch (err) {
      if (err.status === 409 && err.details?.code === 'ATTEMPT_FINALIZED') return finish(attemptId, err.details.submitReason);
      if (err.status !== 409) toast({ key, violation: v.type, tone: 'warn', title: VIOLATION_LABELS[v.type], text: `At ${when}${score}. Event noticed but could not be sent to the server.` });
      else if (qualifyingType) toast({ key, dismiss: true });
    }
  }, [toast, finish]);

  const start = async (hallTicketId) => {
    setStarting(true);
    setStartError(null);
    try {
      const a = await api('/attempts', { method: 'POST', body: { examId, ...(typeof hallTicketId === 'string' ? { hallTicketId } : {}), media: { camera: proctor.camera === 'active', microphone: proctor.microphone === 'active', vision: vision.status }, calibration: calibration?.ok || calibration?.skipped ? calibration : undefined } });
      offsetRef.current = new Date(a.serverNow).getTime() - Date.now();
      // Autosave queue; answers left unsent by a previous page load are re-sent now.
      const queue = createAnswerQueue({
        storage, key: `proctorexam_pending_${a._id}`,
        send: (qid, payload) => api(`/attempts/${a._id}/answers/${qid}`, { method: 'PUT', body: payload }),
        onState: (st) => {
          setSaveState(st);
          if (st.recoveredAfterMs > 3000) logViolation(a._id, { type: 'CONNECTION_LOST', description: `Connection to the server was interrupted for ${Math.round(st.recoveredAfterMs / 1000)} s; answers were kept and saved afterwards`, meta: { offlineSec: Math.round(st.recoveredAfterMs / 100) / 10 } });
        },
        onFinalized: (d) => finish(a._id, d.submitReason),
      });
      queueRef.current = queue;
      const recovered = queue.pendingAnswers();
      setAnswers({ ...(a.answers || {}), ...Object.fromEntries(Object.entries(recovered).map(([q, p]) => [q, { ...(a.answers?.[q] || {}), ...p }])) });
      if (Object.keys(recovered).length) { queue.flush(); toast({ tone: 'info', title: 'Unsaved answers recovered', text: `${Object.keys(recovered).length} answer(s) from before the reload are being saved.` }); }
      setSubs(a.codeSubmissions || {});
      setViolationCount(a.violationCount || 0);
      setQualifying(a.qualifyingViolationCount || 0);
      setEvents(a.recentViolations || []);
      setEscalation(a.escalation);
      setAttempt(a);
      const firstOpen = a.questions.findIndex((q) => !(q.type === 'coding' ? a.codeSubmissions?.[q._id]?.count : Number.isInteger(a.answers?.[q._id]?.selected)));
      const startAt = firstOpen === -1 ? 0 : firstOpen;
      setCurrent(startAt);
      setVisited(new Set([...Object.keys(a.answers || {}).map((qid) => a.questions.findIndex((q) => q._id === qid)).filter((i) => i >= 0), startAt]));
      proctor.start((v) => logViolation(a._id, v), { cameraLostSeconds: a.settings.vision.cameraLostSeconds ?? 15 });
      if (resumeId) toast({ tone: 'info', title: 'Exam resumed', text: 'Your saved answers have been restored. The timer kept running while you were away.' });
    } catch (err) {
      if (err.details?.code === 'PROFILE_INCOMPLETE') return navigate('/student/profile');
      if (err.details?.code === 'IDENTITY_CHECK_REQUIRED') setIdentityCheck(null); // expired: verify again
      setStartError(err.message);
    } finally {
      setStarting(false);
    }
  };

  // Camera-based checks run on the live stream; restart when the stream is replaced.
  useEffect(() => {
    if (!attempt || submittedRef.current) return undefined;
    const settings = attempt.settings.vision;
    if (proctor.stream && proctor.camera === 'active' && settings.enabled) {
      const send = (e) => logViolation(attempt._id, {
        type: e.type,
        description: `${VIOLATION_LABELS[e.type]}${e.durationSec !== undefined ? ` for ${e.durationSec}s` : ''}${e.label ? ` (${e.label})` : ''}`,
        meta: { durationSec: e.durationSec, confidence: e.confidence, label: e.label, model: e.type === 'GAZE_AWAY' || e.type === 'REPEATED_LOOKING_AWAY' ? 'facemesh+iris' : 'blazeface+facemesh', yawDeg: e.yawDeg, pitchDeg: e.pitchDeg, gazeX: e.gazeX, gazeY: e.gazeY, glances: e.glances, windowSec: e.windowSec },
        notice: e.type === 'GAZE_AWAY' || e.type === 'REPEATED_LOOKING_AWAY' ? 'Please keep your eyes on the exam screen.' : e.type === 'LOOKING_AWAY' ? 'Please face your screen.' : undefined,
      });
      const recognizing = attempt.facultyRecognition?.available && settings.facultyRecognition !== false;
      // With recognition, a "multiple faces" event waits while the server is still matching
      // the second face (frames keep matching an approved faculty member), up to 30 s. It is
      // then always sent — the server records it as not counted only if it has itself
      // verified authorized faculty. A face the server does not recognise is sent at once.
      const onVisionEvent = (e) => {
        if (!(recognizing && e.type === 'MULTIPLE_FACES')) return send(e);
        const t0 = Date.now();
        const wait = () => {
          if (submittedRef.current) return;
          const f = facultyRef.current;
          const fresh = f && f.at >= t0 - 3000;
          if ((f?.authorized && Date.now() - f.at < 15000) || (fresh && f.frameAuthorized === false) || Date.now() - t0 >= 30000) send(e);
          else setTimeout(wait, 500);
        };
        wait();
      };
      // Student identity (1:1 with their own face registration, decided by the server).
      const idCfg = attempt.identityVerification;
      const identity = idCfg?.enabled ? {
        everyMs: (idCfg.everySeconds || 60) * 1000,
        firstAfterMs: (idCfg.everySeconds || 60) * 1000 - 10000,
        onFace: (f) => {
          if (submittedRef.current) return;
          api(`/attempts/${attempt._id}/identity`, { method: 'POST', body: { face: { descriptor: f.descriptor, score: f.score, real: f.real, live: f.live } } })
            .then((r) => setIdentityStatus({ decision: r.decision, at: Date.now() }))
            .catch(() => {});
        },
      } : null;
      const recognition = recognizing || identity ? {
        identity,
        minFaces: 2,
        onFaces: recognizing ? (faces) => {
          const c = faceCheckRef.current;
          if (c.inflight || Date.now() - c.last < 1000 || submittedRef.current) return;
          c.inflight = true; c.last = Date.now();
          api(`/attempts/${attempt._id}/faces`, { method: 'POST', body: { faces: faces.map(({ descriptor, score, real, live }) => ({ descriptor, score, real, live })) } })
            .then((r) => {
              facultyRef.current = { ...r, at: Date.now() };
              setFaculty(facultyRef.current);
              if (Number.isInteger(r.qualifyingCount)) setQualifying(r.qualifyingCount); // after a re-classification
            })
            .catch(() => {})
            .finally(() => { c.inflight = false; });
        } : null,
      } : null;
      vision.start(proctor.stream, settings, onVisionEvent, calibration, recognition);
    }
    if (proctor.stream && proctor.camera === 'active' && settings.phoneDetection) {
      phone.start(proctor.stream, settings, (e) => {
        if (e.type === 'PHONE_MODEL_FALLBACK') {
          return logViolation(attempt._id, { type: e.type, description: `Phone detection switched from YOLOX-S to YOLOX-Tiny: median check time ${(e.medianMs / 1000).toFixed(1)} s on this computer`, meta: { model: e.model, durationSec: Math.round(e.medianMs / 100) / 10 } });
        }
        logViolation(attempt._id, {
          type: 'PHONE_DETECTED',
          description: `Mobile phone visible for ${e.durationSec}s (peak confidence ${Math.round((e.confidence || 0) * 100)}%)`,
          meta: { durationSec: e.durationSec, confidence: e.confidence, label: 'cell phone', model: e.model || 'yolox-s' },
          notice: 'A phone appears to be visible to your camera. Please put it away.',
        });
      });
    }
    return undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt, proctor.stream]);

  // Sustained-audio monitoring from the real microphone input level (no content analysis).
  useEffect(() => {
    if (!attempt || !attempt.settings.vision.audioMonitoring) return undefined;
    const v = attempt.settings.vision;
    const tracker = createSignalTracker({ AUDIO_ACTIVITY: { minSeconds: v.audioSeconds } }, { cooldownSeconds: 30 });
    const t = setInterval(() => {
      if (submittedRef.current || proctor.microphone !== 'active') return tracker.reset();
      for (const e of tracker.update({ AUDIO_ACTIVITY: { active: micRef.current >= v.audioLevelThreshold } }, Date.now())) {
        logViolation(attempt._id, { type: e.type, description: `Sustained microphone input above the threshold for ${e.durationSec}s`, meta: { durationSec: e.durationSec } });
      }
    }, 500);
    return () => clearInterval(t);
  }, [attempt, proctor.microphone, logViolation]);

  // Periodic save: every 20 s any answer still waiting (e.g. during a retry back-off after a
  // network problem) is sent again immediately, in addition to saving on every change.
  useEffect(() => {
    if (!attempt) return undefined;
    const t = setInterval(() => { if (!submittedRef.current && navigator.onLine) queueRef.current?.flush(); }, 20000);
    const online = () => queueRef.current?.flush();
    window.addEventListener('online', online);
    return () => { clearInterval(t); window.removeEventListener('online', online); };
  }, [attempt]);

  // reason: 'manual' | 'exit' | 'timeout'. Idempotent on the server; latest answers are
  // flushed first and any still unsent are included in the request.
  const submit = useCallback(async (reason) => {
    const a = attemptRef.current;
    if (submittedRef.current || !a) return;
    submittedRef.current = true;
    setSubmitting(true);
    setConfirmOpen(false);
    setExitOpen(null);
    const allSaved = await queueRef.current?.drain().catch(() => false);
    stopVision(); // dispose face models
    stopPhone(); // release the phone-detection worker and ONNX session
    stopProctoring(); // release camera & microphone immediately
    try {
      const r = await api(`/attempts/${a._id}/submit`, { method: 'POST', body: { reason, answers: allSaved ? undefined : { ...answersRef.current } } });
      submittedRef.current = false;
      finish(a._id, r.submitReason);
    } catch (err) {
      if (err.status === 409 && err.details?.code === 'ATTEMPT_FINALIZED') { submittedRef.current = false; return finish(a._id, err.details.submitReason); }
      submittedRef.current = false;
      setSubmitting(false);
      toast({ tone: 'error', title: 'Submission failed', text: `${err.message} Your answers are kept on this device — check your connection and try again.`, duration: 10000 });
    }
  }, [finish, stopProctoring, stopVision, stopPhone, toast]);

  // Countdown from the server deadline (corrected for clock offset).
  useEffect(() => {
    if (!attempt) return undefined;
    const deadline = new Date(attempt.expiresAt).getTime();
    const tick = () => {
      const left = (deadline - (Date.now() + offsetRef.current)) / 1000;
      setRemaining(left);
      const total = attempt.duration * 60;
      for (const [key, sec] of [['five', 300], ['one', 60]]) {
        if (left <= sec && left > 0 && total > sec && !warnedRef.current[key]) {
          warnedRef.current[key] = true;
          toast({ tone: 'warn', title: `${sec / 60} minute${sec > 60 ? 's' : ''} remaining`, text: 'The exam will be submitted automatically when the timer reaches zero.', duration: 7000 });
        }
      }
      if (left <= 0) submit('timeout');
    };
    tick();
    const t = setInterval(tick, 500);
    return () => clearInterval(t);
  }, [attempt, submit, toast]);

  // Heartbeat: the server is the authority on status — e.g. the attempt was submitted in
  // another tab or finalized by the deadline sweep while this page was asleep.
  useEffect(() => {
    if (!attempt) return undefined;
    const beat = async () => {
      try {
        const r = await api(`/attempts/${attempt._id}/heartbeat`, { method: 'POST', body: {} });
        if (r.status !== 'in_progress') finish(attempt._id, r.submitReason);
      } catch (err) {
        if (err.status === 409 || err.status === 404) finish(attempt._id, err.details?.submitReason);
      }
    };
    const t = setInterval(beat, HEARTBEAT_MS);
    const onOnline = () => queueRef.current?.flush();
    window.addEventListener('online', onOnline);
    return () => { clearInterval(t); window.removeEventListener('online', onOnline); };
  }, [attempt, finish]);

  // Reload/close: the browser's own "Leave site?" prompt. Not a submission — reopening the
  // exam resumes it until the deadline. The prompt itself must not count as leaving focus.
  useEffect(() => {
    if (!attempt) return undefined;
    const onBefore = (e) => { if (!submittedRef.current) { proctor.suppressBlur(5000); e.preventDefault(); e.returnValue = ''; } };
    window.addEventListener('beforeunload', onBefore);
    return () => window.removeEventListener('beforeunload', onBefore);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt]);

  // Browser Back button: stay on the exam page and ask (same dialog as "Exit exam").
  useEffect(() => {
    if (!attempt) return undefined;
    window.history.pushState({ examGuard: attempt._id }, '');
    const onPop = () => {
      if (submittedRef.current) return;
      window.history.pushState({ examGuard: attempt._id }, '');
      setExitOpen('back');
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [attempt]);

  const cancelExit = () => {
    if (exitOpen === 'back') logViolation(attempt._id, { type: 'NAVIGATION_ATTEMPT', description: 'Pressed the browser Back button during the exam and chose to stay' });
    setExitOpen(null);
  };

  const saveAnswer = useCallback((qid, next) => {
    if (submittedRef.current) return;
    const merged = { ...answersRef.current[qid], ...next };
    setAnswers((a) => ({ ...a, [qid]: { ...a[qid], ...next } }));
    const { savedAt, ...payload } = merged;
    queueRef.current?.enqueue(qid, payload);
  }, []);

  const goTo = (i) => {
    setCurrent(i);
    setVisited((v) => new Set(v).add(i));
    window.scrollTo({ top: 0 });
  };

  const stats = useMemo(() => {
    if (!attempt) return null;
    let answered = 0, marked = 0, codingUnsubmitted = 0;
    for (const q of attempt.questions) {
      const a = answers[q._id];
      const done = q.type === 'coding' ? (subs[q._id]?.count || 0) > 0 : Number.isInteger(a?.selected);
      if (done) answered += 1;
      else if (q.type === 'coding') codingUnsubmitted += 1;
      if (a?.markedForReview) marked += 1;
    }
    return { answered, marked, unanswered: attempt.questions.length - answered, codingUnsubmitted };
  }, [attempt, answers, subs]);

  if (loadError) return <div className="content"><ErrorBox error={loadError.message} /><div className="row mt"><Link className="btn" to="/student/exams">Back to examinations</Link>{loadError.resultId && <Link className="btn btn-primary" to={`/student/result/${loadError.resultId}`}>View your result</Link>}</div></div>;
  if (!exam) return <Loading />;
  // New attempt: "Start exam" → live face verification → hall ticket → "Start Examination"
  // (creates the attempt; the timer starts there). Resuming an attempt in progress continues it.
  if (!attempt && stage === 'hallticket' && !resumeId) {
    return (
      <Suspense fallback={<Loading text="Loading identity verification…" />}>
        <HallTicketStep exam={exam} proctor={proctor} vision={vision} settings={exam.vision || {}} onBack={() => { setStage('instructions'); setStartError(null); }} onStart={start} starting={starting} startError={startError} />
      </Suspense>
    );
  }
  if (!attempt) return <Instructions exam={exam} resumeAttempt={resumeId} proctor={proctor} vision={vision} calibration={calibration} onCalibrated={onCalibrated} identityCheck={identityCheck} onIdentityChecked={setIdentityCheck} onStart={resumeId ? start : () => { setStartError(null); setStage('hallticket'); }} starting={starting} startError={startError} />;
  if (submitting) return <Loading text="Submitting and evaluating your answers…" />;

  const q = attempt.questions[current];
  const ans = answers[q._id] || {};
  const total = attempt.questions.length;
  const timerClass = remaining !== null && remaining <= 60 ? 'danger' : remaining !== null && remaining <= 300 ? 'warn' : '';
  const nav = (
    <div className="row">
      <button className="btn" disabled={current === 0} onClick={() => goTo(current - 1)}>← Previous</button>
      {current < total - 1
        ? <button className="btn btn-primary" onClick={() => goTo(current + 1)}>{q.type === 'coding' ? 'Next →' : 'Save & next →'}</button>
        : <button className="btn btn-primary" onClick={() => setConfirmOpen(true)}>Review &amp; submit</button>}
    </div>
  );

  return (
    <div className="exam-shell">
      <header className="exam-top">
        <div>
          <h1>{attempt.examTitle}</h1>
          <div className={`save-state ${saveState.offline || saveState.lastError ? 'failed' : saveState.pending > 0 ? 'saving' : 'saved'}`} aria-live="polite">
            <span className="sdot" aria-hidden="true" />
            {saveState.offline
              ? `Save failed — offline, ${saveState.pending} answer${saveState.pending === 1 ? '' : 's'} kept on this device and retried automatically`
              : saveState.lastError && saveState.pending > 0 ? 'Save failed — retrying…'
                : saveState.pending > 0 ? 'Saving…'
                  : `Saved${lastSavedAt ? ` · ${lastSavedAt.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' })}` : ''}`}
          </div>
        </div>
        <div className="row">
          {attempt.autoSubmitAt > 0 && <span className="row xs" style={{ gap: 6, color: '#cdd7ea' }}>Violations <Strikes count={qualifying} limit={attempt.autoSubmitAt} /> {qualifying}/{attempt.autoSubmitAt}</span>}
          {!attempt.autoSubmitAt && escalation?.level > 0 && <Badge tone={escalation.flagged ? 'red' : 'amber'}>{qualifying} event{qualifying === 1 ? '' : 's'}{escalation.flagged ? ' · flagged for review' : ''}</Badge>}
          <button className="btn btn-sm" style={{ background: 'transparent', color: '#fff', borderColor: 'rgba(255,255,255,.3)' }} onClick={() => setExitOpen('button')}>Exit exam</button>
          <span className="xs" style={{ color: '#aebbd6' }}>Time left</span>
          <span className={`timer ${timerClass}`} role="timer" aria-label="Time remaining">{remaining === null ? '--:--' : fmtClock(remaining)}</span>
        </div>
      </header>

      {saveState.offline && <div className="offline-bar" role="status">Connection to the server lost. Keep working — your answers are kept on this device and saved automatically when the connection returns. The timer keeps running.</div>}
      <div className="exam-body">
        <div className="stack" style={{ minWidth: 0 }}>
          {proctor.cameraLostAt && <div className="warn-box" role="alert"><strong>Camera unavailable.</strong> Re-enable your camera (button on the right) within {attempt.settings.vision.cameraLostSeconds ?? 15} seconds, or it will count as a violation.</div>}
          {!bannerHidden && <EscalationBanner escalation={escalation} onDismiss={escalation?.key !== 'final_warning' ? () => setBannerHidden(true) : null} />}
          <div className="row between">
            <div className="row">
              <strong>Question {current + 1} of {total}</strong>
              {q.type === 'mcq' && <Badge tone="blue">{q.topic}</Badge>}
              {ans.markedForReview && <Badge tone="violet">Marked for review</Badge>}
              {q.type === 'coding' && subs[q._id]?.count > 0 && <Badge tone="green">Submitted · best {subs[q._id].bestScore}/{q.marks}</Badge>}
            </div>
            <div className="row">
              <button className="btn btn-sm" onClick={() => saveAnswer(q._id, { markedForReview: !ans.markedForReview })}>{ans.markedForReview ? 'Unmark review' : 'Mark for review'}</button>
            </div>
          </div>

          {q.type === 'coding' ? (
            <>
              <Suspense fallback={<Loading text="Loading code editor…" />}>
                <CodingWorkspace key={q._id} attemptId={attempt._id} question={q} answer={ans} execution={attempt.execution} settings={attempt.settings} submitLimit={attempt.settings.codeSubmissionLimit}
                  submissionInfo={subs[q._id]}
                  onDraft={(d) => saveAnswer(q._id, d)}
                  onSubmitted={(r) => r.counted && setSubs((s) => {
                    const prev = s[q._id] || { count: 0, bestScore: 0 };
                    return { ...s, [q._id]: { ...prev, count: prev.count + 1, bestScore: Math.max(prev.bestScore, r.score), lastStatus: r.status } };
                  })} />
              </Suspense>
              <div className="row between">{nav}</div>
            </>
          ) : (
            <div className="card question-card">
              <div className="q-meta">
                <span className="small muted">{q.difficulty && <span style={{ textTransform: 'capitalize' }}>{q.difficulty} · </span>}{q.marks} mark{q.marks === 1 ? '' : 's'}</span>
              </div>
              <div className="q-text">{q.questionText}</div>
              <div className="options" role="radiogroup" aria-label={`Options for question ${current + 1}`}>
                {q.options.map((opt, i) => (
                  <button key={i} type="button" role="radio" aria-checked={ans.selected === i} className={`option ${ans.selected === i ? 'selected' : ''}`} onClick={() => saveAnswer(q._id, { selected: i })}>
                    <span className="option-key">{KEYS[i]}</span>
                    <span>{opt}</span>
                  </button>
                ))}
              </div>
              <div className="q-actions">
                <button className="btn btn-ghost" disabled={!Number.isInteger(ans.selected)} onClick={() => saveAnswer(q._id, { selected: null })}>Clear response</button>
                {nav}
              </div>
            </div>
          )}
        </div>

        <aside className="exam-side">
          <div className="card card-pad">
            <div className="row between" style={{ marginBottom: 10 }}>
              <h3>Proctoring</h3>
              <Badge tone={proctor.monitoring ? 'green' : 'gray'}>{proctor.monitoring ? 'Monitoring' : 'Stopped'}</Badge>
            </div>
            <VideoPreview stream={proctor.stream} camera={proctor.camera} vision={vision} phone={phone} phoneThreshold={attempt.settings.vision.minPhoneConfidence} />
            <div className="status-list">
              <DeviceStatus label="Camera" state={proctor.camera} />
              <DeviceStatus label="Microphone" state={proctor.microphone} />
              {attempt.settings.vision.enabled && <DeviceStatus label="Face & gaze check" state={vision.status} />}
              {attempt.settings.vision.enabled && !calibration?.ok && vision.status === 'active' && <div className="xs muted">Not calibrated — eye gaze is not monitored, head direction uses defaults.</div>}
              {attempt.identityVerification?.enabled && <div><span>Identity check</span>{identityStatus ? <Badge tone={identityStatus.decision === 'verified' ? 'green' : identityStatus.decision === 'mismatch' ? 'red' : 'amber'}>{IDENTITY_LABEL[identityStatus.decision] || identityStatus.decision}</Badge> : <span className="xs muted">Every minute</span>}</div>}
              {attempt.settings.vision.phoneDetection && <DeviceStatus label="Phone check" state={phone.status} />}
              {attempt.settings.vision.phoneDetection && phone.status === 'active' && phone.last && <div><span>Camera frame</span>{phone.last.phone ? <Badge tone="red">Phone detected</Badge> : <span className="xs muted">No phone detected in the visible camera frame</span>}</div>}
              {phone.last?.phone && <div><span>Phone in view</span><Badge tone="red">{Math.round(phone.last.confidence * 100)}%</Badge></div>}
              <div><span>Mic level</span><div className="meter"><span style={{ width: `${proctor.micLevel}%` }} /></div></div>
              <div><span>Violations{attempt.autoSubmitAt ? ` (limit ${attempt.autoSubmitAt})` : ''}</span><Badge tone={qualifying ? (escalation?.key === 'final_warning' ? 'red' : 'amber') : 'green'}>{qualifying}</Badge></div>
              {violationCount > qualifying && <div><span className="xs muted">Other events (not counted)</span><span className="xs muted">{violationCount - qualifying}</span></div>}
            </div>
            {vision.error && <div className="xs muted mt-s">{vision.error}</div>}
            {phone.error && <div className="xs muted mt-s">{phone.error}</div>}
            {phone.note && <div className="info-box xs mt-s">{phone.note}</div>}
            {faculty?.authorized && Date.now() - faculty.at < 10000 && <div className="success-box xs mt-s" role="status"><strong>Authorized faculty detected</strong>{faculty.faculty?.length ? `: ${faculty.faculty.join(', ')}` : ''}. Their presence is not counted; all other checks continue.</div>}
            {faculty && !faculty.authorized && faculty.votes > 0 && Date.now() - faculty.at < 5000 && <div className="info-box xs mt-s" role="status">Checking the second person in the camera…</div>}
            {attempt.settings.vision.phoneDetection && phone.status === 'active' && phone.info && <div className="xs muted mt-s">Phone check: {phone.info.model}{phone.info.threads > 1 ? ` · ${phone.info.threads} threads` : ''}{phone.last?.ms ? ` · ${(phone.last.ms / 1000).toFixed(1)} s per check` : ''}. Only what your camera sees is checked.</div>}
            {phone.last?.lighting === 'dark' && <div className="warn-box xs mt-s">Your camera image is very dark. Improve the lighting so proctoring checks work reliably.</div>}
            {phone.last?.lighting === 'blocked' && <div className="warn-box xs mt-s">Your camera view appears to be covered or blocked. Make sure your face is visible.</div>}
            {events.length > 0 && (
              <details className="mt-s">
                <summary className="xs strong" style={{ cursor: 'pointer' }}>Recorded events ({events.length})</summary>
                <ul className="xs" style={{ margin: '6px 0 0', paddingLeft: 16, display: 'grid', gap: 3 }}>
                  {[...events].reverse().map((e, i) => <li key={i}>{fmtTime(e.timestamp)} · {VIOLATION_LABELS[e.type] || e.type}{e.questionNumber ? ` · Q${e.questionNumber}` : ''}{e.qualifying ? ' · counts' : ' · info'}</li>)}
                </ul>
              </details>
            )}
            {(proctor.camera !== 'active' || proctor.microphone !== 'active') && (
              <button className="btn btn-sm btn-block mt" onClick={proctor.request} disabled={proctor.requesting}>
                {proctor.requesting ? 'Waiting…' : 'Re-enable camera & microphone'}
              </button>
            )}
          </div>

          <div className="card card-pad">
            <div className="row between" style={{ marginBottom: 10 }}>
              <h3>Questions</h3>
              <span className="xs muted">{stats.answered}/{total} done</span>
            </div>
            <div className="palette">
              {attempt.questions.map((qq, i) => {
                const a = answers[qq._id];
                const done = qq.type === 'coding' ? (subs[qq._id]?.count || 0) > 0 : Number.isInteger(a?.selected);
                const cls = a?.markedForReview ? (done ? 'answered-review' : 'review') : done ? 'answered' : visited.has(i) ? 'visited' : '';
                return (
                  <button key={qq._id} className={`pal ${cls} ${i === current ? 'current' : ''}`} onClick={() => goTo(i)} aria-label={`Question ${i + 1}${qq.type === 'coding' ? ' (coding)' : ''}`} aria-current={i === current ? 'step' : undefined}>
                    {qq.type === 'coding' && <span className="code-mark">{'</>'}</span>}
                    {i + 1}
                  </button>
                );
              })}
            </div>
            <div className="legend">
              <span><i style={{ background: 'var(--green)', borderColor: 'var(--green)' }} /> Answered</span>
              <span><i style={{ background: '#fdecee', borderColor: '#eab3ba' }} /> Not answered</span>
              <span><i /> Not visited</span>
              <span><i style={{ background: 'var(--violet)', borderColor: 'var(--violet)' }} /> For review</span>
            </div>
            <button className="btn btn-primary btn-block mt" onClick={() => setConfirmOpen(true)}>Submit exam</button>
          </div>
        </aside>
      </div>

      {attempt.settings.aiAssistance !== 'disabled' ? <ChatWidget examPolicy={attempt.settings.aiAssistance} /> : null}

      {finalWarning && (
        <Modal title={escalation?.title || 'Final warning'} onClose={() => setFinalWarning(false)} footer={<button className="btn btn-primary" onClick={() => setFinalWarning(false)} autoFocus>I understand — continue exam</button>}>
          <p>{escalation?.message}</p>
          <p className="small muted mt-s">Violations so far: {qualifying} of {attempt.autoSubmitAt}. Stay on this tab, keep your face in view and your eyes on the screen, and keep phones away.</p>
        </Modal>
      )}

      {exitOpen && (
        <Modal title="Leave and submit this exam?" onClose={cancelExit} footer={<>
          <button className="btn btn-primary" onClick={cancelExit} autoFocus>Stay in the exam</button>
          <button className="btn btn-danger" onClick={() => submit('exit')}>Submit and leave</button>
        </>}>
          <p>{exitOpen === 'back' ? 'You pressed the browser Back button. ' : ''}Leaving now will <strong>submit your attempt</strong> with the answers saved so far. You will <strong>not</strong> be able to continue this attempt afterwards.</p>
          <p className="small muted mt-s">Answered {stats.answered} of {attempt.questions.length}. Time remaining: {fmtClock(remaining || 0)}.</p>
        </Modal>
      )}

      {confirmOpen && (
        <Modal title="Submit exam?" onClose={() => setConfirmOpen(false)} footer={<>
          <button className="btn" onClick={() => setConfirmOpen(false)}>Continue exam</button>
          <button className="btn btn-primary" onClick={() => submit('manual')}>Submit now</button>
        </>}>
          <div className="stats" style={{ gridTemplateColumns: 'repeat(3, 1fr)', marginBottom: 12 }}>
            <div className="card stat"><div className="stat-label">Answered</div><div className="stat-value">{stats.answered}</div></div>
            <div className="card stat"><div className="stat-label">Unanswered</div><div className="stat-value">{stats.unanswered}</div></div>
            <div className="card stat"><div className="stat-label">For review</div><div className="stat-value">{stats.marked}</div></div>
          </div>
          {stats.unanswered > 0 && <div className="warn-box">You have {stats.unanswered} unanswered question(s). Unanswered questions receive zero marks.</div>}
          {stats.codingUnsubmitted > 0 && <div className="warn-box mt-s">{stats.codingUnsubmitted} coding question(s) have no submitted code. Drafts are not graded — use <strong>Submit code</strong> first.</div>}
          <p className="small muted mt-s">After submission you cannot change your answers. Time remaining: {fmtClock(remaining || 0)}.</p>
        </Modal>
      )}
    </div>
  );
}
