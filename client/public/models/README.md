Model weights used by the in-browser proctoring (loaded by @vladmandic/human):

- blazeface.json/.bin  — BlazeFace face detector (Google MediaPipe, Apache-2.0)
- facemesh.json/.bin   — FaceMesh landmarks, used for head-pose (yaw/pitch) estimation (Google MediaPipe, Apache-2.0)
- iris.json/.bin       — MediaPipe Iris landmarks (Apache-2.0), used for eye-gaze direction relative to the
                         student's calibration (from @vladmandic/human 3.3.6, models folder)

Copied from the npm package @vladmandic/human-models@3.0.4 (see LICENSE-human-models.txt).

- yolox_s.onnx         — YOLOX-S COCO detector (Megvii, Apache-2.0), release 0.1.1rc0 ONNX export, 640×640 input.
                         SHA-256 c5c2d13e59ae883e6af3b45daea64af4833a4951c92d116ec270d9ddbe998063.
                         Default model for mobile-phone detection (COCO class 67 "cell phone").
                         Source: https://github.com/Megvii-BaseDetection/YOLOX/releases/tag/0.1.1rc0
- yolox_tiny.onnx      — YOLOX-Tiny COCO detector (Megvii, Apache-2.0), release 0.1.1rc0 ONNX export.
                         SHA-256 427cc366d34e27ff7a03e2899b5e3671425c262ea2291f88bb942bc1cc70b0f7.
                         Faster alternative for slow computers (exam setting, or automatic fallback) via onnxruntime-web.
                         Source: https://github.com/Megvii-BaseDetection/YOLOX (Apache License 2.0).
Inference runs entirely in the browser; no frames are uploaded or stored.
