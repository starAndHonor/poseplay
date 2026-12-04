# Two Video Pipeline Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox syntax for tracking.

**Goal:** Run two uploaded videos through real pretrained body and face models, constrained alignment and explainable scoring in a local browser.
**Architecture:** FastAPI serves a React workbench and processes one job at a time. MediaPipe Tasks produces cached landmark sequences; NumPy computes geometry and masked DTW. Uploaded files and persisted job results remain local.
**Tech Stack:** Python 3.12, MediaPipe, OpenCV, NumPy, FastAPI, React/TypeScript/Vite.
**Spec:** docs/superpowers/specs/2026-12-04-poseplay-design.md

## Global Constraints
- No training or cloud inference. Use official pretrained pose full and face task bundles.
- 3–15 second videos, maximum 100 MB each, 15 Hz analysis.
- Missing required branches reject scoring; never manufacture a combined score.
- Keep anatomical left/right fixed for the entire sequence; mirrored display is separate.
- This milestone implements uploads, scoring and results; recording, full challenge persistence and native packaging follow later.

## Review Focus
- Blank/corrupt/truncated videos must fail with clear errors and release resources.
- Missing face/body must reject requested modes without silent weight redistribution.
- Concurrent jobs must not mix tracking state, progress or results.
- Upload size/path and media serving must remain bounded and local.
- A score must use actual model outputs, not filename or fixture-specific shortcuts.

## Task 1: Geometry and alignment
**Files:** backend/app/scoring.py, backend/tests/test_scoring.py
**Interfaces:** compare_sequences(reference: dict, attempt: dict, mode: str, mirror: bool=False) -> dict; dtw_path(cost: ndarray) -> list.
- [x] Write tests for exact copy, changed depth, missing branches, incorrect pose, mirror, DTW speed variation and stationary attempts.
- [x] Run pytest and observe failure before implementation.
- [x] Implement geometry, branch validation, constrained DTW, completion and fixed mode aggregation.
- [x] Run tests and verify green.

## Task 2: Real model pipeline
**Files:** backend/app/extraction.py, scripts/prepare_models.py, backend/tests/test_pipeline.py
**Interfaces:** extract_video(path: Path, mode: str, progress: callable) -> dict; official model manifest with SHA256.
- [x] Write tests for corrupt/short videos and real-model extraction (integration opt-in).
- [x] Observe failures; implement timestamp-based sampling, resource limits, Tasks inference and output arrays.
- [x] Download official fixed-version models; run actual video extraction and self comparison.

## Task 3: API jobs and media
**Files:** backend/app/main.py, backend/tests/test_api.py
**Interfaces:** POST /api/compare multipart reference/attempt/mode/mirror -> job id; GET /api/jobs/{id}; GET /api/results/{id}; media file routes.
- [x] Write failing API tests for validation, persistence, upload limits and media access.
- [x] Implement bounded uploads, serialized background jobs, structured errors, persisted JSON and localhost frontend serving.
- [x] Run full pytest suite and actual multipart model inference.

## Task 4: Upload workbench and verification
**Files:** frontend/src/App.tsx, frontend/src/style.css, scripts/start.sh, README.md, THIRD_PARTY_NOTICES.md.
- [x] Implement accessible two-file form, local previews, modes, progress, errors, scores, timeline and aligned replay.
- [x] Build with TypeScript and Vite; verify desktop/mobile browser and real submission.
- [x] Document measured evidence, limits, run commands and open-source sources.

## Execution ledger
- Ruling: no Git repository exists; implement in the user-selected project directory, without creating unrelated worktrees or repository history.
- Ruling: user explicitly authorized implementation of the approved design; execute this bounded milestone without a new approval round.
- Task 1 complete: eight initial scoring tests RED→GREEN; upper-body/mirror regressions RED→GREEN. Current algorithm includes amplitude completion, not event-count completion.
- Task 2 complete: official float16 version 1 bundles downloaded and SHA-256 recorded; actual body/face/combined inference executed.
- Task 3 complete: upload, persistent statuses, media byte ranges and real multipart inference passed. Filesystem JSON replaces SQLite for this bounded milestone.
- Ruling: upper-body preset uses shoulder midpoint and median shoulder width, not hip center — common upper-body videos lack visible hips; this evaluates arms/shoulders but cannot assess whole-body translation or reliably measure torso flexion.
- Ruling: a single worker thread serializes native inference instead of a separate process — simpler first local loop, but a native model crash is not isolated from the API process.
- Ruling: reference active expression channels are inferred from variation/mean for this milestone; explicit static target editor, event counting and score calibration remain follow-up work and are disclosed in results.

- Task 4 complete: browser real-upload result and replay verified; refresh recovery and failure cleanup verified; 390px layout checked.
- Final review fixed: pre-parser 201 MB request cap plus streaming enforcement; maximum three active jobs; persistent history and cleanup for failures; unified result playback without competing native controls; confidence-masked overlays. Regression tests observed RED→GREEN.
- Verification: full real-model Python suite 24 passed; Playwright 2 passed; production TypeScript/Vite build passed.
- Scope remaining: recording, interactive 3D rendering, event counting, calibrated accuracy evaluation and native packaging remain outside this milestone.
