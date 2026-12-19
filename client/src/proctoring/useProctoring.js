// Browser-level proctoring (SRS FR-10/FR-11) using only real browser APIs:
//  - MediaDevices.getUserMedia for camera + microphone
//  - MediaStreamTrack ended/mute events + polling for camera/mic availability
//  - Page Visibility API (visibilitychange / document.visibilityState) for tab switches
//  - window blur/focus for loss of focus
// It does NOT do face, gaze, object, multi-person or audio-content detection.
import { useCallback, useEffect, useRef, useState } from 'react';

const POLL_MS = 2000;

// Set while the page is being reloaded/closed: the browser hides the page during unload,
// which must not be recorded as a tab switch.
let unloading = false;
if (typeof window !== 'undefined') {
  window.addEventListener('beforeunload', () => { unloading = true; setTimeout(() => { unloading = false; }, 3000); });
  window.addEventListener('pagehide', () => { unloading = true; });
}
export const isUnloading = () => unloading;

function stopStream(stream) {
  stream?.getTracks().forEach((t) => {
    t.onended = null;
    t.onmute = null;
    t.onunmute = null;
    t.stop();
  });
}

function mediaErrorMessage(err) {
  switch (err?.name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return 'Permission was denied. Allow camera and microphone for this site in your browser settings (lock icon in the address bar), then try again.';
    case 'NotFoundError':
    case 'OverconstrainedError':
      return 'No camera or microphone was found. Connect a device and try again.';
    case 'NotReadableError':
    case 'AbortError':
      return 'The camera or microphone is in use by another application. Close it and try again.';
    default:
      return err?.message || 'Could not access camera/microphone.';
  }
}

export function useProctoring() {
  const [stream, setStream] = useState(null);
  const [camera, setCamera] = useState('off'); // 'off' | 'active' | 'lost'
  const [microphone, setMicrophone] = useState('off');
  const [error, setError] = useState(null);
  const [requesting, setRequesting] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const [monitoring, setMonitoring] = useState(false);

  const streamRef = useRef(null);
  const handlerRef = useRef(() => {});
  const monitoringRef = useRef(false);
  const stateRef = useRef({ camera: 'off', microphone: 'off' });
  const suppressBlurUntil = useRef(0);
  const optsRef = useRef({ cameraLostSeconds: 15 });
  const cameraTimer = useRef(null);
  const [cameraLostAt, setCameraLostAt] = useState(null); // camera unavailable since (grace period running)
  const audioRef = useRef(null);

  const setDevice = useCallback((kind, value) => {
    stateRef.current[kind] = value;
    (kind === 'camera' ? setCamera : setMicrophone)(value);
  }, []);

  // Report a violation once per transition (active -> lost), only while monitoring.
  const report = useCallback((type, description) => {
    if (monitoringRef.current) handlerRef.current({ type, description, occurredAt: new Date().toISOString() });
  }, []);

  // Microphone loss is reported at once (informational). Camera loss counts as a violation
  // only if the camera stays unavailable for cameraLostSeconds (a short glitch is ignored).
  const markLost = useCallback((kind, reason) => {
    if (stateRef.current[kind] !== 'active') return;
    setDevice(kind, 'lost');
    if (kind === 'microphone') return report('MICROPHONE_DISABLED', reason);
    clearTimeout(cameraTimer.current);
    const since = Date.now();
    setCameraLostAt(since);
    const grace = optsRef.current.cameraLostSeconds;
    cameraTimer.current = setTimeout(() => {
      if (stateRef.current.camera !== 'active') report('CAMERA_DISABLED', `${reason} — still unavailable after ${grace} s`);
    }, grace * 1000);
  }, [report, setDevice]);

  const markRestored = useCallback((kind) => {
    setDevice(kind, 'active');
    if (kind === 'camera') { clearTimeout(cameraTimer.current); setCameraLostAt(null); }
  }, [setDevice]);

  const stopAudioMeter = () => {
    if (audioRef.current) {
      cancelAnimationFrame(audioRef.current.raf);
      audioRef.current.ctx.close().catch(() => {});
      audioRef.current = null;
    }
    setMicLevel(0);
  };

  // Real input-level meter so the student can see the microphone is live. No audio is
  // recorded, stored or analysed for content.
  const startAudioMeter = (s) => {
    stopAudioMeter();
    const track = s.getAudioTracks()[0];
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!track || !Ctx) return;
    try {
      const ctx = new Ctx();
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      ctx.createMediaStreamSource(new MediaStream([track])).connect(analyser);
      const buf = new Uint8Array(analyser.fftSize);
      let last = 0;
      const tick = (t) => {
        if (t - last > 150) {
          last = t;
          analyser.getByteTimeDomainData(buf);
          let sum = 0;
          for (const v of buf) sum += ((v - 128) / 128) ** 2;
          setMicLevel(Math.min(100, Math.round(Math.sqrt(sum / buf.length) * 400)));
        }
        audioRef.current.raf = requestAnimationFrame(tick);
      };
      audioRef.current = { ctx, raf: requestAnimationFrame(tick) };
    } catch { /* meter is optional */ }
  };

  const attachTrackListeners = useCallback((s) => {
    for (const track of s.getTracks()) {
      const kind = track.kind === 'video' ? 'camera' : 'microphone';
      const label = kind === 'camera' ? 'Camera' : 'Microphone';
      track.onended = () => markLost(kind, `${label} stream ended (device disconnected, permission revoked or stopped by the browser)`);
      track.onmute = () => markLost(kind, `${label} stopped delivering data (muted by the system or hardware)`);
      track.onunmute = () => { if (stateRef.current[kind] === 'lost' && track.readyState === 'live') markRestored(kind); };
    }
  }, [markLost, markRestored]);

  // Requests camera + microphone. Falls back to each device separately so we know
  // exactly which one is unavailable.
  const request = useCallback(async () => {
    setError(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setError('This browser does not support camera/microphone access, or the page is not served over HTTPS/localhost.');
      return { camera: false, microphone: false };
    }
    setRequesting(true);
    suppressBlurUntil.current = Date.now() + 15000; // the permission prompt can blur the window
    let s = null;
    let firstError = null;
    try {
      s = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 640 }, height: { ideal: 480 } }, audio: true });
    } catch (err) {
      firstError = err;
      const parts = await Promise.allSettled([
        navigator.mediaDevices.getUserMedia({ video: true }),
        navigator.mediaDevices.getUserMedia({ audio: true }),
      ]);
      const tracks = parts.filter((p) => p.status === 'fulfilled').flatMap((p) => p.value.getTracks());
      if (tracks.length) s = new MediaStream(tracks);
    } finally {
      setRequesting(false);
      suppressBlurUntil.current = Date.now() + 500;
    }

    stopStream(streamRef.current);
    streamRef.current = s;
    setStream(s);
    const hasCam = Boolean(s?.getVideoTracks().some((t) => t.readyState === 'live'));
    const hasMic = Boolean(s?.getAudioTracks().some((t) => t.readyState === 'live'));
    stateRef.current = { camera: hasCam ? 'active' : 'off', microphone: hasMic ? 'active' : 'off' };
    if (hasCam) { clearTimeout(cameraTimer.current); setCameraLostAt(null); }
    setCamera(stateRef.current.camera);
    setMicrophone(stateRef.current.microphone);
    if (s) {
      attachTrackListeners(s);
      startAudioMeter(s);
    }
    if (!hasCam || !hasMic) {
      const missing = [!hasCam && 'camera', !hasMic && 'microphone'].filter(Boolean).join(' and ');
      setError(`Could not access the ${missing}. ${mediaErrorMessage(firstError)}`);
    }
    return { camera: hasCam, microphone: hasMic };
  }, [attachTrackListeners]);

  // Stops every track and the audio meter. Called on submit, unmount and page hide.
  const stop = useCallback(() => {
    monitoringRef.current = false;
    clearTimeout(cameraTimer.current);
    setCameraLostAt(null);
    setMonitoring(false);
    stopAudioMeter();
    stopStream(streamRef.current);
    streamRef.current = null;
    setStream(null);
    stateRef.current = { camera: 'off', microphone: 'off' };
    setCamera('off');
    setMicrophone('off');
  }, []);

  const start = useCallback((onViolation, { logMissingMedia = true, cameraLostSeconds = 15 } = {}) => {
    handlerRef.current = onViolation;
    optsRef.current = { cameraLostSeconds };
    monitoringRef.current = true;
    setMonitoring(true);
    // Only possible on exams that allow starting without media: recorded, never counted.
    if (logMissingMedia && (stateRef.current.camera !== 'active' || stateRef.current.microphone !== 'active')) {
      const missing = [stateRef.current.camera !== 'active' && 'camera', stateRef.current.microphone !== 'active' && 'microphone'].filter(Boolean).join(' and ');
      onViolation({ type: 'MEDIA_UNAVAILABLE_AT_START', description: `Exam started without an active ${missing} (allowed by this exam)`, occurredAt: new Date().toISOString() });
    }
  }, []);

  // Tab visibility, window focus and periodic device checks while monitoring.
  useEffect(() => {
    if (!monitoring) return undefined;
    let blurTimer = null;
    let hideTimer = null;
    // A short delay lets a reload/close (beforeunload/pagehide) cancel the report: leaving by
    // reload is handled by the resume policy, not counted as a tab switch.
    const onVisibility = () => {
      clearTimeout(hideTimer);
      if (document.visibilityState === 'hidden' && !unloading) {
        const at = new Date().toISOString();
        hideTimer = setTimeout(() => { if (!unloading) handlerRef.current && monitoringRef.current && handlerRef.current({ type: 'TAB_SWITCH', description: 'Exam tab was hidden (switched tab, minimised or left the page)', occurredAt: at }); }, 400);
      }
    };
    const onBlur = () => {
      if (Date.now() < suppressBlurUntil.current || unloading) return;
      clearTimeout(blurTimer);
      // If the tab also became hidden, it is recorded as TAB_SWITCH instead.
      blurTimer = setTimeout(() => {
        if (document.visibilityState === 'visible' && !document.hasFocus() && !unloading) report('WINDOW_BLUR', 'Exam window lost focus (another window or application was activated)');
      }, 300);
    };
    const poll = setInterval(() => {
      const s = streamRef.current;
      const v = s?.getVideoTracks()[0];
      const a = s?.getAudioTracks()[0];
      if (v && (v.readyState === 'ended' || !v.enabled)) markLost('camera', 'Camera track is no longer live');
      if (a && (a.readyState === 'ended' || !a.enabled)) markLost('microphone', 'Microphone track is no longer live');
    }, POLL_MS);
    const onDeviceChange = async () => {
      try {
        const devices = await navigator.mediaDevices.enumerateDevices();
        if (!devices.some((d) => d.kind === 'videoinput')) markLost('camera', 'Camera device was disconnected');
        if (!devices.some((d) => d.kind === 'audioinput')) markLost('microphone', 'Microphone device was disconnected');
      } catch { /* ignore */ }
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('blur', onBlur);
    navigator.mediaDevices?.addEventListener?.('devicechange', onDeviceChange);
    return () => {
      clearTimeout(blurTimer);
      clearTimeout(hideTimer);
      clearInterval(poll);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('blur', onBlur);
      navigator.mediaDevices?.removeEventListener?.('devicechange', onDeviceChange);
    };
  }, [monitoring, report, markLost]);

  // Always release devices when the component using this hook unmounts or the page unloads.
  useEffect(() => {
    const onPageHide = () => stopStream(streamRef.current);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      window.removeEventListener('pagehide', onPageHide);
      stopAudioMeter();
      stopStream(streamRef.current);
      streamRef.current = null;
    };
  }, []);

  // Lets the page suppress focus-loss reports while it shows its own browser dialogs.
  const suppressBlur = useCallback((ms) => { suppressBlurUntil.current = Date.now() + ms; }, []);

  return { stream, camera, microphone, error, requesting, micLevel, monitoring, cameraLostAt, request, start, stop, suppressBlur };
}
