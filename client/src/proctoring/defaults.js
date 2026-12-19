// Default camera/proctoring settings (the same values as server/src/constants.js DEFAULT_VISION).
// Used by the exam editor for new exams and by the Camera check page.
export const DEFAULT_VISION = { enabled: true, intervalMs: 1000, minFaceConfidence: 0.5, faceMissingSeconds: 5, multipleFacesSeconds: 3, headTurnDetection: true, headYawDegrees: 30, headPitchDegrees: 25, lookAwaySeconds: 5,
  gazeDetection: true, calibrationSeconds: 7, gazeHorizontalThreshold: 0.12, gazeVerticalThreshold: 0.16, gazeHeadCompensation: 0, minEyeWidthPx: 20, gazeAwaySeconds: 4, gazeGraceSeconds: 1, glanceSeconds: 1.2, repeatedGlances: 5, repeatedGlanceWindowSeconds: 60, cameraLostSeconds: 15, trackingPoorSeconds: 20,
  facultyRecognition: true, phoneDetection: true, phoneModel: 'yolox-s', minPhoneConfidence: 0.35, phoneWindow: 3, phoneHits: 2, phoneSeconds: 2, phoneIntervalMs: 1500, audioMonitoring: true, audioLevelThreshold: 35, audioSeconds: 8 };
