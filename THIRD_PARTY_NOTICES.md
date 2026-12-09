# Third party sources

## Direct dependencies and pretrained models

- MediaPipe: https://github.com/google-ai-edge/mediapipe — Apache-2.0 code. We use the installed Tasks Python SDK; we did not train the body/face networks. Official integration patterns: https://github.com/google-ai-edge/mediapipe-samples .
- Official model bundles: versioned Google-hosted `pose_landmarker_full/float16/1` and `face_landmarker/float16/1`; URLs and SHA-256 in `models/models_manifest.json`. Model card and distribution terms must be checked before redistributing a binary release. Current setup downloads resources for local use.
- NumPy, OpenCV, FastAPI, Uvicorn, python-multipart, React, Vite, Lucide: installed as dependencies; their source licenses remain with their packages. Lock files identify exact versions.
- Three.js 0.180.0: https://github.com/mrdoob/three.js — MIT. Used for local 3D landmark rendering and OrbitControls; installed via npm, with no CDN or external avatar assets.
- FFmpeg: optional system executable used only to prepare test clips; it is not bundled. Redistribution terms depend on the actual FFmpeg build.

## One Euro display filtering

- Algorithm: Casiez, Roussel and Vogel, “1 € Filter: A Simple Speed-based Low-pass Filter for Noisy Input in Interactive Systems”, CHI 2012. https://gery.casiez.net/1euro/
- Reference implementation: https://github.com/casiez/OneEuroFilter/blob/main/typescript/src/OneEuroFilter.ts — BSD-3-Clause, Copyright 2019 Inria, authors Alix Giguey and Gery Casiez. The reference notice is retained in [docs/licenses/OneEuroFilter-BSD-3-Clause.txt](docs/licenses/OneEuroFilter-BSD-3-Clause.txt).
- `frontend/src/visualFilters.ts` reimplements the scalar algorithm and adds PosePlay-specific quality resets, normalized coordinate handling and quaternion smoothing. Filtering is for live 3D display only; the existing scoring inputs are unchanged.
- MediaPipe Face Geometry coordinate conventions: https://chuoling.github.io/mediapipe/solutions/face_mesh.html#face-geometry-module . This is coordinate handling, not a new metric reconstruction model.

## Design references, no source copied

- Groovy: https://github.com/JoeyWangTW/groovy — game workflow, fixed mirror setting and replay inspiration. MIT as indicated by the repository.
- DanceCompare: https://github.com/TonyCQin/dance_video_comparison — inspiration for two-video upload, async job results and segmented feedback. No code copied; explicit code license was not found during design research.
- DTAIDistance: https://github.com/wannesm/dtaidistance — DTW baseline reference. The current bounded, masked DTW implementation is project code, not vendored from this library.
- MotionBERT: https://github.com/Walter0807/MotionBERT — future optional model, not installed or executed.

## Local smoke-test assets

`scripts/prepare_test_data.py` downloads `pose.jpg`, `portrait.jpg`, and `business-person.png` from https://storage.googleapis.com/mediapipe-assets/ . These are official MediaPipe test assets. Local generated videos repeat each still image for four seconds: they are clearly static pipeline fixtures, not real imitation performances and not an accuracy benchmark. Images/video are excluded from version control. Confirm asset-specific redistribution rights before including them in a public release; use consented team recordings for the course submission.

## Live-mode API references

- Browser MediaRecorder: https://developer.mozilla.org/en-US/docs/Web/API/MediaRecorder — recording API behavior and MIME type support.
- FastAPI WebSockets: https://fastapi.tiangolo.com/advanced/websockets/ — native websocket/disconnection handling.
- Live mode uses the same FrameExtractor/Tasks models as uploaded-video inference. Both paths optionally use the locally installed depth model.

## Optional monocular depth

- Depth Anything V2 Small (Apache-2.0): https://github.com/DepthAnything/Depth-Anything-V2 and https://huggingface.co/depth-anything/Depth-Anything-V2-Small-hf. We load the authors' pinned Safetensors release through the installed Transformers library and retain the artifact hashes in `models/depth_manifest.json`.
- PyTorch (BSD-style) and Hugging Face Transformers (Apache-2.0) provide the optional inference runtime. The model and dependencies remain in the local environment.
