"""Official MediaPipe Tasks adapters. Each video owns independent tracking state."""

from contextlib import ExitStack
from pathlib import Path
import hashlib
import json
import time
import cv2
import numpy as np
from app.scoring import FACE_NAMES

ROOT = Path(__file__).resolve().parents[2]
MODEL_DIR = ROOT / "models"


class VideoError(ValueError):
    pass


def verify_models(mode):
    names = (
        ["pose_landmarker_full.task"]
        if mode == "body"
        else ["face_landmarker.task"]
        if mode == "face"
        else ["pose_landmarker_full.task", "face_landmarker.task"]
    )
    manifest = MODEL_DIR / "models_manifest.json"
    if not manifest.exists():
        raise VideoError("模型未准备好，请运行 scripts/prepare_models.py。")
    rows = {r["file"]: r for r in json.loads(manifest.read_text())}
    for name in names:
        p = MODEL_DIR / name
        if not p.exists() or name not in rows:
            raise VideoError("缺少模型：" + name)
        if hashlib.sha256(p.read_bytes()).hexdigest() != rows[name]["sha256"]:
            raise VideoError("模型校验失败：" + name)
    return {name: rows[name]["sha256"] for name in names}


def extract_video(path: Path, mode: str, progress=lambda p: None, *, depth=None):
    cap = cv2.VideoCapture(str(path))
    start = time.monotonic()
    try:
        if not cap.isOpened():
            raise VideoError("视频无法解码，请使用 MP4/H.264 或 WebM。")
        fps = cap.get(cv2.CAP_PROP_FPS)
        count = cap.get(cv2.CAP_PROP_FRAME_COUNT)
        w, h = cap.get(cv2.CAP_PROP_FRAME_WIDTH), cap.get(cv2.CAP_PROP_FRAME_HEIGHT)
        if fps <= 0 or count <= 0:
            raise VideoError("视频时间信息不可用，无法解码。")
        duration = count / fps
        if not 3 <= duration <= 15.1:
            raise VideoError(f"视频应为 3–15 秒，当前 {duration:.1f} 秒。")
        if w * h > 3840 * 2160 or count > 18000:
            raise VideoError("视频分辨率或帧数过大，请压缩后重试。")
        hashes = verify_models(mode)
        times = []
        poses = []
        visibilities = []
        faces = []
        rotations = []
        face_valid = []
        image_poses = []
        face_points = []
        try:
            extractor = FrameExtractor(mode, depth_mask=True) if depth else FrameExtractor(mode)
        except Exception:
            if depth is None:
                raise
            depth.stop("无法开启 MediaPipe 人体分割。")
            extractor = FrameExtractor(mode)
        depth_time = 0.0
        with extractor:
            frame_no = 0
            next_t = 0.0
            last_ms = -1
            while True:
                ok, frame = cap.read()
                if not ok:
                    break
                t = cap.get(cv2.CAP_PROP_POS_MSEC) / 1000
                # Some backends omit timestamps. Fall back only when unusable.
                if not np.isfinite(t) or (
                    frame_no > 0 and t <= times[-1] if times else False
                ):
                    t = frame_no / fps
                frame_no += 1
                if t + 1e-5 < next_t:
                    continue
                next_t = t + 1 / 15
                if t > 15.1:
                    raise VideoError("视频实际时长超过 15 秒。")
                if time.monotonic() - start - depth_time > 180:
                    raise VideoError("视频分析超时，请降低分辨率后重试。")
                output = extractor.infer(frame, t)
                pp = output["pose"]
                ip = output["pose_image"]
                vv = output["visibility"]
                ff = output["face"]
                rr = output["rotations"]
                good = output["face_valid"]
                times.append(t)
                poses.append(pp)
                image_poses.append(ip)
                visibilities.append(vv)
                faces.append(ff)
                face_points.append(output["face_points"])
                rotations.append(rr)
                face_valid.append(good)
                if depth is not None:
                    begin = time.monotonic()
                    depth.capture(frame, t, output)
                    depth_time += time.monotonic() - begin
                progress(min(t / duration, 1))
        if len(times) < 30 or times[-1] < 2.8 or frame_no < count * 0.95:
            raise VideoError("视频解码不完整，或有效时长不足 3 秒。")
        return dict(
            times=np.array(times),
            pose=np.array(poses),
            pose_image=np.array(image_poses),
            visibility=np.array(visibilities),
            face=np.array(faces),
            face_points=np.array(face_points),
            rotations=np.array(rotations),
            face_valid=np.array(face_valid),
            metadata=dict(
                duration=duration,
                width=int(w),
                height=int(h),
                model_hashes=hashes,
                extraction_seconds=round(time.monotonic() - start, 3),
                sampling_hz=15,
            ),
        )
    finally:
        cap.release()


class FrameExtractor:
    """Shared, stateful Tasks video inference. Create/use/close on one worker thread."""

    def __init__(self, mode, *, depth_mask=False):
        self.hashes = verify_models(mode)
        import mediapipe as mp
        from mediapipe.tasks.python import vision

        self.mp = mp
        self.stack = ExitStack()
        self.pose = self.face = None
        self.last_ms = -1
        self.depth_mask = depth_mask
        try:
            if mode in ("body", "combined"):
                self.pose = self.stack.enter_context(
                    vision.PoseLandmarker.create_from_options(
                        vision.PoseLandmarkerOptions(
                            base_options=mp.tasks.BaseOptions(
                                model_asset_path=str(
                                    MODEL_DIR / "pose_landmarker_full.task"
                                )
                            ),
                            running_mode=vision.RunningMode.VIDEO,
                            num_poses=1,
                            output_segmentation_masks=depth_mask,
                        )
                    )
                )
            if mode in ("face", "combined"):
                self.face = self.stack.enter_context(
                    vision.FaceLandmarker.create_from_options(
                        vision.FaceLandmarkerOptions(
                            base_options=mp.tasks.BaseOptions(
                                model_asset_path=str(MODEL_DIR / "face_landmarker.task")
                            ),
                            running_mode=vision.RunningMode.VIDEO,
                            num_faces=1,
                            output_face_blendshapes=True,
                            output_facial_transformation_matrixes=True,
                        )
                    )
                )
        except Exception:
            self.close()
            raise

    def close(self):
        self.stack.close()

    def __enter__(self):
        return self

    def __exit__(self, *args):
        self.close()

    def infer(self, frame, t):
        scale = min(1, 960 / max(frame.shape[:2]))
        if scale < 1:
            frame = cv2.resize(frame, None, fx=scale, fy=scale)
        image = self.mp.Image(
            image_format=self.mp.ImageFormat.SRGB,
            data=cv2.cvtColor(frame, cv2.COLOR_BGR2RGB),
        )
        ms = max(self.last_ms + 1, round(t * 1000))
        self.last_ms = ms
        pp = np.full((33, 3), np.nan)
        ip = pp.copy()
        vv = np.zeros(33)
        mask = None
        if self.pose:
            result = self.pose.detect_for_video(image, ms)
            if result.pose_world_landmarks:
                pp = np.array([[p.x, p.y, p.z] for p in result.pose_world_landmarks[0]])
                ip = np.array([[p.x, p.y, p.z] for p in result.pose_landmarks[0]])
                vv = np.array(
                    [min(p.visibility, p.presence) for p in result.pose_landmarks[0]]
                )
            if self.depth_mask and result.segmentation_masks:
                mask = result.segmentation_masks[0].numpy_view().copy()
        face_points = np.full((478, 3), np.nan)
        ff = np.full(len(FACE_NAMES), np.nan)
        rr = np.full((3, 3), np.nan)
        good = False
        if self.face:
            result = self.face.detect_for_video(image, ms)
            if (
                result.face_landmarks
                and result.face_blendshapes
                and result.facial_transformation_matrixes
            ):
                lm = result.face_landmarks[0]
                face_points = np.array([[p.x, p.y, p.z] for p in lm])
                face_points[:, 1] *= frame.shape[0] / frame.shape[1]
                xx = [p.x for p in lm]
                yy = [p.y for p in lm]
                good = (
                    (max(xx) - min(xx)) * frame.shape[1] >= 60
                    and min(xx) > 0.005
                    and max(xx) < 0.995
                    and min(yy) > 0.005
                    and max(yy) < 0.995
                )
                values = {p.category_name: p.score for p in result.face_blendshapes[0]}
                ff = np.array([values.get(name, np.nan) for name in FACE_NAMES])
                u, _, vt = np.linalg.svd(
                    np.array(result.facial_transformation_matrixes[0])[:3, :3]
                )
                rr = u @ np.diag([1, 1, np.linalg.det(u @ vt)]) @ vt
        output = dict(
            pose=pp,
            pose_image=ip,
            visibility=vv,
            face=ff,
            face_points=face_points,
            rotations=rr,
            face_valid=good,
        )
        if self.depth_mask:
            output["foreground"] = mask
        return output
