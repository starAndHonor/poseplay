"""Local-only upload API. One worker isolates per-video tracker lifetimes."""

from concurrent.futures import ThreadPoolExecutor
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Annotated, Literal
import json
import logging
import os
import re
import shutil
import time
import uuid
import threading
import numpy as np
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from app.extraction import extract_video, VideoError, verify_models
from app.scoring import compare_sequences, QualityError, VERSION
from app.live import register_live_routes, normalize_recording
from app.visualization import visual_sequence
from app.depth_pipeline import DepthCapture, augment_result
from app.depth_scoring import DEFAULT_WEIGHT, MAX_WEIGHT

ROOT = Path(__file__).resolve().parents[2]
MAX_UPLOAD = 100 * 1024 * 1024
MAX_REQUEST = 201 * 1024 * 1024
log = logging.getLogger("poseplay")
state_lock = threading.Lock()


def _save(path, value):
    contents = json.dumps(value, ensure_ascii=False, allow_nan=False)
    with state_lock:
        tmp = path.with_suffix(".tmp")
        tmp.write_text(contents)
        for delay in (0.01, 0.02, 0.04, 0.08):
            try:
                tmp.replace(path)
                return
            except PermissionError as exc:
                if getattr(exc, "winerror", None) not in (5, 32):
                    raise
                time.sleep(delay)
        tmp.replace(path)


def _load(path):
    # On Windows, a simultaneous read handle can prevent atomic replacement.
    with state_lock:
        contents = path.read_text()
    return json.loads(contents)


def _points(a, confidence=None):
    return [
        [
            None
            if not np.isfinite(p).all()
            or (confidence is not None and confidence[t, j] < 0.5)
            else [round(float(x), 5) for x in p]
            for j, p in enumerate(frame)
        ]
        for t, frame in enumerate(a)
    ]


class RequestLimitMiddleware:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http" or scope.get("path") not in (
            "/api/compare",
            "/api/live/references",
        ):
            return await self.app(scope, receive, send)
        headers = dict(scope.get("headers", []))
        try:
            length = int(headers.get(b"content-length", b"0"))
        except ValueError:
            length = 0
        if length > MAX_REQUEST:
            return await JSONResponse(
                {"detail": "上传请求超过 201 MB。"}, status_code=413
            )(scope, receive, send)
        size = 0

        async def limited_receive():
            nonlocal size
            message = await receive()
            size += len(message.get("body", b""))
            if size > MAX_REQUEST:
                raise HTTPException(413, "上传请求超过允许大小。")
            return message

        await self.app(scope, limited_receive, send)


def create_app(data_dir=None):
    data = Path(data_dir or os.environ.get("POSEPLAY_DATA", ROOT / "runtime"))
    data.mkdir(parents=True, exist_ok=True)
    executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="poseplay")
    depth_executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="live-depth")
    slots = threading.BoundedSemaphore(3)
    for file in data.glob("*/job.json"):
        job = _load(file)
        if job["status"] in ("queued", "processing"):
            job.update(
                status="interrupted", error="上次分析因程序关闭中断，请重新提交。"
            )
            _save(file, job)

    @asynccontextmanager
    async def lifespan(app):
        yield
        executor.shutdown(wait=True, cancel_futures=True)
        depth_executor.shutdown(wait=True, cancel_futures=True)

    app = FastAPI(title="PosePlay", lifespan=lifespan)
    app.add_middleware(RequestLimitMiddleware)
    app.state.data = data

    def folder(ident):
        if not re.fullmatch("[0-9a-f]{32}", ident):
            raise HTTPException(404, "记录不存在。")
        p = data / ident
        if not (p / "job.json").exists():
            raise HTTPException(404, "记录不存在。")
        return p

    def work(p, mode, mirror):
        started = time.monotonic()
        file = p / "job.json"
        job = _load(file)

        def update(**fields):
            job.update(fields)
            _save(file, job)

        try:
            update(status="processing", stage="分析参考视频", progress=0.02)
            sequences = []
            depth = {}
            for index, role in enumerate(("reference", "attempt")):
                update(stage="分析参考视频" if index == 0 else "分析玩家视频")
                last = [0.0]

                def progress(value):
                    if value - last[0] > 0.05:
                        last[0] = value
                        update(progress=round(0.02 + index * 0.43 + value * 0.43, 3))

                path = normalize_recording(p / job["files"][role])
                job["files"][role] = path.name
                if job.get("depth") and mode != "face":
                    capture = DepthCapture(p / "depth" / role)
                    depth[role] = capture
                    if index and depth["reference"].error:
                        capture.stop(depth["reference"].error)
                    seq = extract_video(path, mode, progress, depth=capture)
                else:
                    seq = extract_video(path, mode, progress)
                np.savez_compressed(
                    p / (role + ".npz"),
                    **{k: v for k, v in seq.items() if isinstance(v, np.ndarray)},
                )
                sequences.append(seq)
            update(stage="时间对齐与评分", progress=0.9)
            if depth:
                result, groups = compare_sequences(*sequences, mode, mirror, return_groups=True)
                try:
                    result["depth"] = augment_result(
                        result, depth, groups, [seq["times"].tolist() for seq in sequences],
                        job["depth_weight"], mirror, job["id"],
                    )
                except Exception:
                    log.exception("Depth scoring failed: %s", job["id"])
                    body = result["scores"]["body"]
                    result["depth"] = dict(
                        version=1, status="unavailable", reason="深度评分失败，可查看服务日志。",
                        body=body, score=None, fused=body, effective_weight=0.0,
                        coverage=0.0, performance={}, frames={}, pairs={},
                    )
            else:
                result = compare_sequences(*sequences, mode, mirror)
            result["videos"] = {
                role: f"/api/media/{job['id']}/{role}"
                for role in ("reference", "attempt")
            }
            result["metadata"] = {
                role: seq["metadata"]
                for role, seq in zip(("reference", "attempt"), sequences)
            }
            result["landmarks"] = {
                role: dict(
                    times=seq["times"].tolist(),
                    image=_points(seq["pose_image"], seq["visibility"]),
                    world=_points(seq["pose"], seq["visibility"]),
                )
                for role, seq in zip(("reference", "attempt"), sequences)
            }
            result["visualization"] = {role: visual_sequence(seq, mirror and role == "attempt") for role, seq in zip(("reference", "attempt"), sequences)}
            result["elapsed_seconds"] = round(time.monotonic() - started, 2)
            _save(p / "result.json", result)
            update(
                status="completed",
                stage="分析完成",
                progress=1,
                elapsed_seconds=result["elapsed_seconds"],
            )
        except (VideoError, QualityError) as exc:
            update(status="rejected", stage="需要调整视频", error=str(exc))
        except Exception:
            log.exception("Analysis failed: %s", job["id"])
            update(
                status="failed",
                stage="分析失败",
                error="分析发生技术错误，请查看终端日志并重试。",
            )
        finally:
            slots.release()

    @app.get("/api/health")
    def health():
        try:
            verify_models("combined")
            ready = True
        except VideoError:
            ready = False
        return dict(status="ok", models_ready=ready, scoring_version=VERSION)

    @app.post("/api/compare")
    async def compare(
        reference: Annotated[UploadFile, File()],
        attempt: Annotated[UploadFile, File()],
        mode: Annotated[Literal["body", "face", "combined"], Form()] = "combined",
        mirror: Annotated[bool, Form()] = False,
        depth: Annotated[bool, Form()] = False,
        depth_weight: Annotated[float, Form(ge=0, le=MAX_WEIGHT)] = DEFAULT_WEIGHT,
    ):
        if not slots.acquire(blocking=False):
            raise HTTPException(429, "已有三项分析排队，请稍后再试。")
        ident = uuid.uuid4().hex
        p = data / ident
        p.mkdir()
        files = {}
        try:
            for role, upload in [("reference", reference), ("attempt", attempt)]:
                suffix = Path(upload.filename or "").suffix.lower()
                if suffix not in (".mp4", ".webm", ".mov", ".mkv", ".avi"):
                    raise HTTPException(422, "请上传 MP4、WebM、MOV、MKV 或 AVI 视频。")
                name = role + suffix
                size = 0
                with (p / name).open("wb") as out:
                    while chunk := await upload.read(1024 * 1024):
                        size += len(chunk)
                        if size > MAX_UPLOAD:
                            raise HTTPException(413, "每段视频不能超过 100 MB。")
                        out.write(chunk)
                if not size:
                    raise HTTPException(422, "视频文件为空。")
                files[role] = name
            job = dict(
                id=ident,
                status="queued",
                stage="等待分析",
                progress=0,
                mode=mode,
                mirror=mirror,
                files=files,
            )
            if depth and mode != "face":
                job.update(depth=True, depth_weight=depth_weight)
            _save(p / "job.json", job)
            executor.submit(work, p, mode, mirror)
            return dict(id=ident)
        except Exception:
            shutil.rmtree(p, ignore_errors=True)
            slots.release()
            raise
        finally:
            await reference.close()
            await attempt.close()

    @app.get("/api/jobs")
    def list_jobs():
        jobs = []
        for file in data.glob("*/job.json"):
            try:
                row = _load(file)
                row["created_at"] = file.parent.stat().st_mtime
            except FileNotFoundError:
                continue  # A live reference can be cleaned concurrently.
            jobs.append(row)
        return sorted(jobs, key=lambda row: row["created_at"], reverse=True)

    @app.get("/api/jobs/{ident}")
    def job_status(ident: str):
        return _load(folder(ident) / "job.json")

    @app.get("/api/results/{ident}")
    def result(ident: str):
        p = folder(ident)
        if not (p / "result.json").exists():
            raise HTTPException(409, "分析尚未完成。")
        return FileResponse(p / "result.json", media_type="application/json")

    @app.get("/api/media/{ident}/{role}")
    def media(ident: str, role: Literal["reference", "attempt"]):
        p = folder(ident)
        job = _load(p / "job.json")
        if role not in job["files"]:
            raise HTTPException(404, "视频不存在。")
        return FileResponse(p / job["files"][role])

    @app.get("/api/depth/{ident}/{role}/{index}")
    def depth_preview(ident: str, role: Literal["reference", "attempt"], index: int):
        p = folder(ident)
        preview = p / "depth" / role / f"{index}.webp"
        if not (p / "result.json").exists() or not preview.is_file():
            raise HTTPException(404, "该帧深度图不可用。")
        return FileResponse(preview, media_type="image/webp",
                            headers={"Cache-Control": "private, max-age=3600"})

    @app.delete("/api/jobs/{ident}")
    def delete_job(ident: str):
        p = folder(ident)
        job = _load(p / "job.json")
        if job["status"] in ("queued", "processing"):
            raise HTTPException(409, "请等待分析结束后清理。")
        shutil.rmtree(p)
        return dict(deleted=True)

    register_live_routes(app, data, executor, depth_executor, slots, _save, _load, folder)

    dist = ROOT / "frontend/dist"
    if dist.exists():
        app.mount("/", StaticFiles(directory=dist, html=True), name="frontend")
    return app


app = create_app()
