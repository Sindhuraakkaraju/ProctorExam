export const ROLES = { STUDENT: 'student', ADMIN: 'admin' };

export const VIOLATION_TYPES = {
  TAB_SWITCH: { severity: 'high', label: 'Tab switch / page hidden' },
  WINDOW_BLUR: { severity: 'medium', label: 'Exam window lost focus' },
  CAMERA_DISABLED: { severity: 'high', label: 'Camera unavailable or stopped' },
  MICROPHONE_DISABLED: { severity: 'medium', label: 'Microphone unavailable or stopped' },
};

export const WEAK_TOPIC_THRESHOLD = 70; // SRS FR-13: topics below 70% are improvement areas
export const SUBMIT_GRACE_SECONDS = 30; // network grace period after the timer hits zero
export const SESSION_HOURS = 12;

// Browser + computer-vision event types. Severity is always assigned server-side.
Object.assign(VIOLATION_TYPES, {
  NO_FACE: { severity: 'medium', label: 'No face visible', source: 'vision' },
  MULTIPLE_FACES: { severity: 'high', label: 'Multiple faces visible', source: 'vision' },
  LOOKING_AWAY: { severity: 'medium', label: 'Head turned away from screen', source: 'vision' },
  GAZE_AWAY: { severity: 'medium', label: 'Eyes looking away from the screen', source: 'vision' },
  REPEATED_LOOKING_AWAY: { severity: 'medium', label: 'Repeated glances away from the screen', source: 'vision' },
  PHONE_DETECTED: { severity: 'high', label: 'Mobile phone detected', source: 'vision' },
  PROHIBITED_OBJECT: { severity: 'high', label: 'Phone or book detected (legacy)', source: 'vision' }, // older releases only
  AUDIO_ACTIVITY: { severity: 'low', label: 'Sustained audio activity', source: 'audio' },
  // Informational events: recorded on the timeline for faculty, never counted as violations.
  TRACKING_DEGRADED: { severity: 'info', label: 'Camera tracking unreliable (lighting, position or camera quality)', source: 'vision' },
  FACULTY_PRESENT: { severity: 'info', label: 'Authorized faculty present (identity verified by face recognition)', source: 'vision' },
  PHONE_MODEL_FALLBACK: { severity: 'info', label: 'Phone detection switched to the faster model (slow computer)', source: 'vision' },
  MEDIA_UNAVAILABLE_AT_START: { severity: 'info', label: 'Exam started without camera or microphone (allowed by this exam)', source: 'browser' },
  NAVIGATION_ATTEMPT: { severity: 'info', label: 'Tried to leave the exam page (cancelled)', source: 'browser' },
  CONNECTION_LOST: { severity: 'info', label: 'Connection to the server was interrupted', source: 'browser' },
  SESSION_RESUMED: { severity: 'info', label: 'Exam page reloaded and resumed', source: 'browser' },
  // Student identity (face registration, 1:1 verification on the server). Recorded for faculty
  // review; never counted towards automatic submission.
  IDENTITY_VERIFIED: { severity: 'info', label: 'Identity verified (face matches the registered student)', source: 'vision' },
  IDENTITY_UNCERTAIN: { severity: 'medium', label: 'Identity uncertain (face could not be confirmed) — review', source: 'vision' },
  IDENTITY_MISMATCH: { severity: 'high', label: 'Identity mismatch (face does not match the registered student) — review', source: 'vision' },
  IDENTITY_NOT_ENROLLED: { severity: 'info', label: 'Student has no face registration (identity not verified)', source: 'vision' },
});

// The ONE policy for what counts towards automatic submission (used by the server when
// recording events, by the student's counter and by faculty reports). Everything else is
// recorded on the timeline but never counted: device/audio noise, tracking quality,
// navigation and connection events.
export const QUALIFYING_TYPES = new Set([
  'TAB_SWITCH', 'WINDOW_BLUR', 'CAMERA_DISABLED', 'NO_FACE', 'MULTIPLE_FACES',
  'LOOKING_AWAY', 'GAZE_AWAY', 'REPEATED_LOOKING_AWAY', 'PHONE_DETECTED', 'PROHIBITED_OBJECT',
]);
export const isQualifying = (type) => QUALIFYING_TYPES.has(type);

export const SUPPORTED_LANGUAGES = ['python', 'java', 'javascript'];
export const QUESTION_TYPES = ['mcq', 'coding'];
export const DIFFICULTIES = ['easy', 'medium', 'hard'];
export const AI_ASSISTANCE_POLICIES = ['disabled', 'concepts']; // chatbot policy during a live attempt

// Escalation policy (SRS extension): the level is derived from the server-side count of
// distinct (de-duplicated) proctoring events. Reaching flagAt marks the attempt
// "Flagged for faculty review". It never fails the student or labels them as cheating.
// autoSubmitAt: the attempt is automatically submitted (and flagged for faculty review) when
// this many QUALIFYING violations have been recorded. 0 disables automatic submission.
// flagAt is kept for older exams/clients and always equals autoSubmitAt when that is set.
export const DEFAULT_AUTO_SUBMIT_AT = 3;
export const DEFAULT_VIOLATION_POLICY = { autoSubmitAt: DEFAULT_AUTO_SUBMIT_AT, warnAt: 1, reminderAt: 2, strongWarningAt: 3, flagAt: 3, dedupeSeconds: 10 };

// Client-side computer-vision settings, sent to the browser with each attempt.
export const DEFAULT_VISION = {
  enabled: true,
  intervalMs: 1000,
  minFaceConfidence: 0.5,
  faceMissingSeconds: 5,
  multipleFacesSeconds: 3,
  headTurnDetection: true,
  headYawDegrees: 30, // head turn relative to the calibrated position
  headPitchDegrees: 25,
  lookAwaySeconds: 5,
  // Eye gaze (iris landmarks, relative to the calibrated baseline). Values are fractions of
  // the eye width; brief glances below gazeAwaySeconds are only counted as "glances".
  gazeDetection: true,
  calibrationSeconds: 7, // 5-point calibration: centre + the four screen edges
  gazeHorizontalThreshold: 0.12, // margin beyond the calibrated on-screen range (fraction of eye width)
  gazeVerticalThreshold: 0.16,
  gazeHeadCompensation: 0, // optional: subtract k × head yaw (degrees) from the eye reading; 0 = off (see README)
  minEyeWidthPx: 20, // eyes smaller than this in the camera image are not measured (too far away)
  gazeAwaySeconds: 4,
  gazeGraceSeconds: 1, // gaps (blinks, dropped frames) shorter than this do not reset a look-away
  glanceSeconds: 1.2, // a look-away at least this long (but shorter than gazeAwaySeconds) is a glance
  repeatedGlances: 5, // this many glances…
  repeatedGlanceWindowSeconds: 60, // …within this window is reported as REPEATED_LOOKING_AWAY
  cameraLostSeconds: 15, // camera must stay unavailable this long before it counts
  trackingPoorSeconds: 20, // continuous poor tracking reported (informational) after this
  // Mobile-phone detection: YOLOX-S (default) or YOLOX-Tiny (COCO "cell phone"), run on-device
  // in a Web Worker. Measured on COCO val2017 — see README section 10.
  // Recognise approved, enrolled faculty when a second face appears (server-side matching);
  // a verified faculty member is logged as information instead of a multiple-faces violation.
  facultyRecognition: true,
  phoneDetection: true,
  phoneModel: 'yolox-s', // 'yolox-s' (more accurate, 35 MB) | 'yolox-tiny' (faster, 20 MB, for slow computers)
  minPhoneConfidence: 0.35, // per-frame score threshold (YOLOX-S: 0.5 % of phone-free COCO images flagged)
  phoneWindow: 3, // look at the last N inference rounds…
  phoneHits: 2, // …and require the phone in at least this many of them
  phoneSeconds: 2, // and for this long before recording an event
  phoneIntervalMs: 1500,
  audioMonitoring: true,
  audioLevelThreshold: 35,
  audioSeconds: 8,
};

export const DEFAULT_EXAM_SETTINGS = {
  aiAssistance: 'disabled',
  aiCodeFeedback: false,
  codeSubmissionLimit: 5,
  violationPolicy: DEFAULT_VIOLATION_POLICY,
  vision: DEFAULT_VISION,
};

// Fills in defaults for exams created before these settings existed.
export function examSettings(exam = {}) {
  return {
    aiAssistance: AI_ASSISTANCE_POLICIES.includes(exam.aiAssistance) ? exam.aiAssistance : 'disabled',
    aiCodeFeedback: exam.aiCodeFeedback === true,
    codeSubmissionLimit: Number.isInteger(exam.codeSubmissionLimit) ? exam.codeSubmissionLimit : DEFAULT_EXAM_SETTINGS.codeSubmissionLimit,
    violationPolicy: violationPolicyOf(exam),
    vision: { ...DEFAULT_VISION, ...(exam.vision || {}) },
  };
}

// Exams created before automatic submission existed have no autoSubmitAt: they get the
// default (3). flagAt follows autoSubmitAt so every screen uses the same number.
export function violationPolicyOf(exam = {}) {
  const p = { ...DEFAULT_VIOLATION_POLICY, ...(exam?.violationPolicy || {}) };
  if (!Number.isInteger(p.autoSubmitAt) || p.autoSubmitAt < 0) p.autoSubmitAt = DEFAULT_AUTO_SUBMIT_AT;
  if (p.autoSubmitAt > 0) p.flagAt = p.autoSubmitAt;
  return p;
}
