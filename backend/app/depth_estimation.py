"""Local, lazy Depth Anything V2 Small relative inverse-depth inference."""

from dataclasses import dataclass
import hashlib
import json
import os
from pathlib import Path
from threading import Lock
from time import perf_counter

import cv2
import numpy as np


ROOT = Path(__file__).resolve().parents[2]
MANIFEST = ROOT / "models/depth_manifest.json"
MODEL_DIR = ROOT / "models/depth-anything-v2-small"
MEAN = np.array([0.485, 0.456, 0.406], np.float32)
STD = np.array([0.229, 0.224, 0.225], np.float32)


class DepthUnavailable(RuntimeError):
    pass


def verify_assets(directory=MODEL_DIR):
    manifest = json.loads(MANIFEST.read_text(encoding="utf-8"))
    for name, expected in manifest["files"].items():
        path = directory / name
        if not path.is_file():
            raise DepthUnavailable("深度模型尚未准备，请运行 scripts/prepare_depth_model.py。")
        with path.open("rb") as source:
            checksum = hashlib.file_digest(source, "sha256").hexdigest()
        if checksum != expected:
            raise DepthUnavailable(f"深度模型文件 {name} 的 SHA-256 校验失败。")
    return manifest


def validate_map(depth, shape):
    if depth.shape != shape or not np.isfinite(depth).all() or (depth < 0).any():
        raise DepthUnavailable("模型返回的深度图尺寸或数值无效。")


def colorize(depth):
    low, high = np.percentile(depth, [2, 98])
    if high <= low:
        level = np.full(depth.shape, 127, np.uint8)
    else:
        level = (np.clip((depth - low) / (high - low), 0, 1) * 255).astype(np.uint8)
    return cv2.applyColorMap(level, cv2.COLORMAP_TURBO)


def resize_image(image, edge):
    height, width = image.shape[:2]
    if max(height, width) <= edge:
        return image
    scale = edge / max(height, width)
    return cv2.resize(image, (max(1, round(width * scale)), max(1, round(height * scale))),
                      interpolation=cv2.INTER_AREA)


@dataclass(frozen=True)
class DepthMap:
    values: np.ndarray
    timestamp: float
    inference_ms: float
    model: str
    revision: str
    device: str


class DepthEstimator:
    def __init__(self, directory=MODEL_DIR):
        self.directory = directory
        self.lock = Lock()
        self.model = None

    def _load(self):
        manifest = verify_assets(self.directory)
        device = os.getenv("POSEPLAY_DEPTH_DEVICE", "auto").lower()
        try:
            short_edge = int(os.getenv("POSEPLAY_DEPTH_INPUT", "392"))
            threads = int(os.getenv("POSEPLAY_DEPTH_THREADS", "4"))
        except ValueError as exc:
            raise DepthUnavailable("深度输入尺寸和 CPU 线程数必须是整数。") from exc
        if device not in ("auto", "cpu", "cuda") or not 168 <= short_edge <= 518 or threads < 1:
            raise DepthUnavailable("深度设备、输入尺寸或 CPU 线程配置无效。")
        try:
            import torch
            from transformers import DepthAnythingForDepthEstimation
        except (ImportError, OSError) as exc:
            raise DepthUnavailable("深度运行依赖不可用，请安装可选依赖。") from exc
        if device == "cuda" and not torch.cuda.is_available():
            raise DepthUnavailable("当前 PyTorch 无法使用 CUDA，请检查驱动或选择 CPU。")
        torch.set_num_threads(threads)
        self.device = "cuda" if device == "auto" and torch.cuda.is_available() else device
        if self.device == "auto":
            self.device = "cpu"
        model = DepthAnythingForDepthEstimation.from_pretrained(
            str(self.directory), local_files_only=True, use_safetensors=True,
        ).eval()
        try:
            model.to(self.device)
        except RuntimeError:
            if device != "auto" or self.device != "cuda":
                raise
            self.device = "cpu"
            model.to(self.device)
        self.torch = torch
        self.short_edge = short_edge
        self.manifest = manifest
        self.model = model

    def estimate(self, image, timestamp, *, rgb=False, blocking=True):
        """Return model outputs in the input image coordinate system; busy returns None."""
        if image.ndim != 3 or image.shape[2] != 3 or not image.size or image.dtype != np.uint8:
            raise DepthUnavailable("深度模型需要有效的三通道 8 位图像。")
        if not self.lock.acquire(blocking=blocking):
            return None
        try:
            if self.model is None:
                self._load()
            begin = perf_counter()
            h, w = image.shape[:2]
            scale = min(self.short_edge / min(h, w), 2 * self.short_edge / max(h, w))
            size = tuple(max(14, round(length * scale / 14) * 14) for length in (w, h))
            resized = cv2.resize(image, size, interpolation=cv2.INTER_CUBIC)
            if not rgb:
                resized = cv2.cvtColor(resized, cv2.COLOR_BGR2RGB)
            normalized = (resized.astype(np.float32) / 255 - MEAN) / STD
            tensor = self.torch.from_numpy(normalized.transpose(2, 0, 1)[None]).to(self.device)
            with self.torch.inference_mode():
                prediction = self.model(pixel_values=tensor).predicted_depth
                values = self.torch.nn.functional.interpolate(
                    prediction[:, None], size=(h, w), mode="bicubic", align_corners=False,
                )[0, 0].cpu().numpy()
            # Bicubic upsampling can undershoot zero; preserve non-finite values for validation.
            np.maximum(values, 0, out=values, where=np.isfinite(values))
            validate_map(values, (h, w))
            return DepthMap(values, timestamp, (perf_counter() - begin) * 1000,
                            self.manifest["model"], self.manifest["revision"], self.device)
        finally:
            self.lock.release()

    def estimate_many(self, frames):
        """Consume (timestamp, BGR frame) pairs in order with bounded memory."""
        for timestamp, image in frames:
            yield self.estimate(image, timestamp)


estimator = DepthEstimator()
