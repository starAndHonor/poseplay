"""Bounded local webcam inference, sharing the exact video model adapter."""

import asyncio
from concurrent.futures import ThreadPoolExecutor
import io
import logging
from pathlib import Path
import shutil
import struct
import subprocess
import threading
import time
import uuid
from typing import Annotated, Literal
import cv2
import numpy as np
from PIL import Image
from fastapi import (
    File,
    Form,
    HTTPException,
    UploadFile,
    WebSocket,
    WebSocketDisconnect,
)
from app.extraction import FrameExtractor, VideoError, extract_video
from app.scoring import LiveScorer, QualityError, FACE_NAMES
from app.visualization import visual_frame, COORDINATES
from app.depth_pipeline import DepthCapture, live_hz
from app.depth_scoring import DEFAULT_WEIGHT, MAX_WEIGHT
from app.live_depth import LiveDepth, reference_policy

log = logging.getLogger("poseplay.live")


class ReferenceCancelled(Exception):
    pass


def normalize_recording(path: Path):
    """MediaRecorder WebM often has no duration; transcode before existing video analysis."""
    if path.suffix.lower() != ".webm":
        return path
    if not shutil.which("ffmpeg"):
        raise VideoError("摄像头录制分析需要系统 FFmpeg，请安装后重试。")
    target = path.with_name(path.stem + "-normalized.mp4")
    try:
        subprocess.run(
            [
                "ffmpeg",
                "-v",
                "error",
                "-y",
                "-threads",
                "2",
                "-i",
                str(path),
                "-t",
                "16",
                "-an",
                "-vf",
                "scale=960:960:force_original_aspect_ratio=decrease,pad=ceil(iw/2)*2:ceil(ih/2)*2,fps=15",
                "-c:v",
                "libx264",
                "-preset",
                "veryfast",
                "-threads",
                "2",
                "-pix_fmt",
                "yuv420p",
                "-movflags",
                "+faststart",
                str(target),
            ],
            check=True,
            capture_output=True,
            timeout=60,
        )
    except (subprocess.SubprocessError, OSError) as exc:
        target.unlink(missing_ok=True)
        raise VideoError("录制视频无法转码，请重新录制。") from exc
    return target


def decode_packet(packet, last_time, duration):
    if len(packet) < 12 or len(packet) > 250_000:
        raise ValueError("摄像头帧过大或数据不完整。")
    t = struct.unpack(">d", packet[:8])[0]
    if not np.isfinite(t) or t < 0 or t <= last_time or t > duration + 0.25:
        raise ValueError("摄像头帧时间无效，请重新开始挑战。")
    try:
        with Image.open(io.BytesIO(packet[8:])) as image:
            if image.format != "JPEG" or max(image.size) > 960 or min(image.size) < 32:
                raise ValueError("摄像头帧尺寸无效。")
        frame = cv2.imdecode(np.frombuffer(packet[8:], np.uint8), cv2.IMREAD_COLOR)
        if frame is None:
            raise ValueError("摄像头帧无法解码。")
    except (OSError, Image.DecompressionBombError) as exc:
        raise ValueError("摄像头帧无法解码。") from exc
    return t, frame


def register_live_routes(app, data, executor, depth_executor, slots, save, load, folder):
    live_slot = threading.BoundedSemaphore(1)

    def prepare(p):
        job = load(p / "job.json")

        def update(**fields):
            job.update(fields)
            save(p / "job.json", job)

        try:
            if (p / "cancel.request").exists():
                raise ReferenceCancelled()
            update(status="processing", stage="分析实时挑战参考", progress=0.05)
            path = normalize_recording(p / job["files"]["reference"])
            job["files"]["reference"] = path.name
            last = [0.0]

            def progress(v):
                if (p / "cancel.request").exists():
                    raise ReferenceCancelled()
                if v - last[0] > 0.1:
                    last[0] = v
                    update(progress=v * 0.9)

            hz = live_hz() if job.get("depth") else 0.0
            depth_status = {}
            if hz:
                capture = DepthCapture(hz=hz)
                seq = extract_video(path, job["mode"], progress, depth=capture)
                rate, reason = reference_policy(capture, hz)
                depth_status = dict(depth_hz=rate, depth_reason=reason)
                if rate and not (p / "cancel.request").exists():
                    save(p / "reference-depth.json", capture.frames)
            else:
                seq = extract_video(path, job["mode"], progress)
                if job.get("depth"):
                    depth_status = dict(depth_hz=0, depth_reason="服务已关闭实时深度推理。")
            if (p / "cancel.request").exists():
                raise ReferenceCancelled()
            LiveScorer(seq, job["mode"], job["mirror"])
            np.savez_compressed(
                p / "reference.npz",
                **{k: v for k, v in seq.items() if isinstance(v, np.ndarray)},
            )
            update(
                status="ready",
                stage="参考已准备，可以开启摄像头",
                progress=1,
                duration=seq["metadata"]["duration"],
                **depth_status,
            )
        except ReferenceCancelled:
            pass
        except (VideoError, QualityError) as exc:
            update(status="rejected", error=str(exc))
        except Exception:
            log.exception("Live reference failed")
            update(status="failed", error="参考视频分析失败，请查看终端日志。")
        finally:
            if (p / "cancel.request").exists():
                shutil.rmtree(p, ignore_errors=True)
            slots.release()

    @app.post("/api/live/references")
    async def reference_upload(
        reference: Annotated[UploadFile, File()],
        mode: Annotated[Literal["body", "face", "combined"], Form()] = "combined",
        mirror: Annotated[bool, Form()] = False,
        depth: Annotated[bool, Form()] = False,
        depth_weight: Annotated[float, Form(ge=0, le=MAX_WEIGHT)] = DEFAULT_WEIGHT,
    ):
        if not slots.acquire(blocking=False):
            raise HTTPException(429, "已有三项分析排队，请稍后再试。")
        p = data / uuid.uuid4().hex
        try:
            p.mkdir()
            suffix = Path(reference.filename or "").suffix.lower()
            if suffix not in (".mp4", ".webm", ".mov", ".mkv", ".avi"):
                raise HTTPException(422, "请上传视频文件。")
            name = "reference" + suffix
            size = 0
            with (p / name).open("wb") as out:
                while chunk := await reference.read(1024 * 1024):
                    size += len(chunk)
                    if size > 100 * 1024 * 1024:
                        raise HTTPException(413, "参考视频不能超过 100 MB。")
                    out.write(chunk)
            if not size:
                raise HTTPException(422, "视频文件为空。")
            job = dict(
                id=p.name,
                kind="live_reference",
                status="queued",
                stage="等待参考分析",
                progress=0,
                mode=mode,
                mirror=mirror,
                files={"reference": name},
            )
            if depth and mode != "face":
                job.update(depth=True, depth_weight=depth_weight)
            save(p / "job.json", job)
            executor.submit(prepare, p)
            return {"id": p.name}
        except Exception:
            shutil.rmtree(p, ignore_errors=True)
            slots.release()
            raise
        finally:
            await reference.close()

    @app.delete("/api/live/references/{ident}", status_code=202)
    def cancel_reference(ident: str):
        p = folder(ident)
        job = load(p / "job.json")
        if job.get("kind") != "live_reference":
            raise HTTPException(404, "实时参考不存在。")
        (p / "cancel.request").touch()
        # Re-read after marking: worker can have finished while cancellation arrived.
        try:
            status = load(p / "job.json")["status"]
        except FileNotFoundError:
            return {"cancelled": True}
        if status not in ("queued", "processing"):
            shutil.rmtree(p, ignore_errors=True)
        return {"cancelled": True}

    @app.websocket("/api/live/{ident}")
    async def live_socket(ws: WebSocket, ident: str):
        await ws.accept()
        try:
            p = folder(ident)
            job = load(p / "job.json")
            if job.get("kind") != "live_reference" or job["status"] != "ready":
                raise ValueError("参考尚未准备好。")
        except (ValueError, HTTPException) as exc:
            await ws.send_json({"type": "error", "message": str(exc)})
            await ws.close(code=1008)
            return
        if not live_slot.acquire(blocking=False):
            await ws.send_json(
                {"type": "error", "message": "已有实时挑战正在运行，请稍后重试。"}
            )
            await ws.close(code=1013)
            return
        worker = ThreadPoolExecutor(max_workers=1, thread_name_prefix="live-camera")
        loop = asyncio.get_running_loop()
        extractor = None
        depth = None
        depth_reason = job.get("depth_reason")
        try:
            with np.load(p / "reference.npz") as z:
                reference = {k: z[k] for k in z.files}
            scorer = LiveScorer(reference, job["mode"], job["mirror"])
            if job.get("depth_hz"):
                try:
                    rows = load(p / "reference-depth.json")
                    depth = LiveDepth(depth_executor, rows, job["depth_hz"], job["mirror"], job["depth_weight"])
                    extractor = await loop.run_in_executor(
                        worker, lambda: FrameExtractor(job["mode"], depth_mask=True),
                    )
                except Exception:
                    log.exception("Could not initialize live depth")
                    depth = None
                    depth_reason = "无法初始化实时深度。"
            if extractor is None:
                extractor = await loop.run_in_executor(worker, FrameExtractor, job["mode"])
            await ws.send_json(
                {"type": "ready", "duration": job["duration"], "provisional": True}
            )
            last = -1.0
            started = time.monotonic()
            while True:
                packet = await asyncio.wait_for(ws.receive_bytes(), timeout=25)
                if time.monotonic() - started > job["duration"] + 20:
                    raise ValueError("实时会话已超时，请重新挑战。")
                t, image = decode_packet(packet, last, job["duration"])
                last = t
                begin = time.monotonic()
                frame = await loop.run_in_executor(worker, extractor.infer, image, t)
                result = scorer.score(frame, t)
                points = [
                    None
                    if not np.isfinite(p).all() or frame["visibility"][j] < 0.5
                    else p.tolist()
                    for j, p in enumerate(frame["pose_image"])
                ]
                result.update(
                    type="score",
                    landmarks=points,
                    visualization=dict(version=2, coordinates=COORDINATES, expression_names=FACE_NAMES,
                        reference=visual_frame(reference, int(np.argmin(abs(reference["times"] - t)))),
                        attempt=visual_frame(frame, mirror=job["mirror"], timestamp=t)),
                    inference_ms=round((time.monotonic() - begin) * 1000, 1),
                )
                if depth:
                    result["depth"] = depth.update(image, t, frame, result["scores"].get("body"))
                elif job.get("depth"):
                    result["depth"] = dict(status="unavailable", reason=depth_reason)
                await ws.send_json(result)
        except WebSocketDisconnect:
            pass
        except (ValueError, VideoError, asyncio.TimeoutError) as exc:
            try:
                await ws.send_json(
                    {
                        "type": "error",
                        "message": str(exc) or "摄像头长时间未发送画面，请重新开始。",
                    }
                )
                await ws.close(code=1008)
            except (RuntimeError, WebSocketDisconnect):
                pass
        except Exception:
            log.exception("Live inference failed")
            try:
                await ws.send_json(
                    {"type": "error", "message": "实时推理失败，请重新开始。"}
                )
                await ws.close(code=1011)
            except (RuntimeError, WebSocketDisconnect):
                pass
        finally:
            if depth:
                depth.close()
            try:
                if extractor is not None:
                    await loop.run_in_executor(worker, extractor.close)
            finally:
                worker.shutdown(wait=True)
                live_slot.release()
