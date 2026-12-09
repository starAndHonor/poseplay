"""Foreground joint sampling and scoring in a positive-near relative coordinate."""

from bisect import bisect_right
import numpy as np
import cv2

from app.scoring import JOINTS


NAMES = ["左肩", "右肩", "左肘", "右肘", "左手腕", "右手腕"]
MIRROR = (1, 0, 3, 2, 5, 4)
# Each difference is distal minus proximal, except the final left-minus-right wrists.
RELATIONS = (
    (0, 4, "左腕相对左肩"), (1, 5, "右腕相对右肩"),
    (0, 2, "左上臂"), (1, 3, "右上臂"),
    (2, 4, "左前臂"), (3, 5, "右前臂"),
    (5, 4, "左右手腕"),
)
DEADBAND = 0.10
TOLERANCE = 0.65
FEEDBACK_ERROR = 0.25
MIN_FEEDBACK_QUALITY = 0.55
MIN_COVERAGE = 0.55
MIN_QUALITY = 0.30
DEFAULT_WEIGHT = 0.15
MAX_WEIGHT = 0.30


def _missing(reason, raw=None, quality=0.0):
    return dict(raw=raw, relative=None, quality=quality, valid=False, reason=reason)


def sample_joints(depth, landmarks, confidence, mask):
    """Use only foreground pixels. Each invalid feature carries its own reason."""
    if mask is None:
        return [_missing("未检测到人体前景")] * len(JOINTS)
    h, w = depth.shape
    foreground = cv2.resize(mask, (w, h), interpolation=cv2.INTER_LINEAR) >= 0.65
    xy = np.asarray(landmarks)[JOINTS, :2]
    reliable = (
        np.isfinite(xy).all(axis=1) & ((xy >= 0) & (xy <= 1)).all(axis=1)
        & (np.asarray(confidence)[JOINTS] >= 0.5)
    )
    pixels = xy * (w - 1, h - 1)
    shoulder_width = np.linalg.norm(pixels[0] - pixels[1]) if reliable[:2].all() else 0
    radius = max(2, min(9, round(0.045 * shoulder_width)))
    samples = []
    for point, ok in zip(pixels, reliable):
        if not ok:
            samples.append(_missing("关键点置信度不足或超出画面"))
            continue
        x, y = np.rint(point).astype(int)
        rows = slice(max(0, y - radius), y + radius + 1)
        cols = slice(max(0, x - radius), x + radius + 1)
        region = foreground[rows, cols]
        values = depth[rows, cols][region]
        support = len(values) / region.size
        if len(values) < 5 or support < 0.35:
            samples.append(_missing("局部人体像素不足，可能被遮挡"))
            continue
        low, median, high = np.percentile(values, [10, 50, 90])
        samples.append(dict(raw=float(median), spread=float(high - low), support=support))

    def invalid_row(reason):
        return [point if "valid" in point else _missing(reason, point["raw"]) for point in samples]

    if not all("spread" in p for p in samples[:2]) or shoulder_width < 4:
        return invalid_row("双肩参考深度不可用")
    shoulder = (samples[0]["raw"] + samples[1]["raw"]) / 2
    # Restrict scale estimation to foreground within the tracked upper-body extent.
    valid_pixels = pixels[reliable]
    margin = max(2, round(0.2 * shoulder_width))
    left, top = np.maximum(np.floor(valid_pixels.min(axis=0)).astype(int) - margin, 0)
    right, bottom = np.ceil(valid_pixels.max(axis=0)).astype(int) + margin + 1
    area = depth[top:bottom, left:right][foreground[top:bottom, left:right]]
    joint_values = [p["raw"] for p in samples if "spread" in p]
    scale = max(np.ptp(np.percentile(area, [10, 90])),
                np.ptp(np.percentile(joint_values, [10, 90])))
    if scale <= max(1e-6, 0.003 * abs(shoulder)):
        return invalid_row("人体深度变化过小，无法稳定归一化")
    if any(p["spread"] / scale >= 0.55 for p in samples[:2]):
        return invalid_row("肩部邻域存在深度突变")
    result = []
    for point, joint in zip(samples, JOINTS):
        if "valid" in point:
            result.append(point)
            continue
        noise = point["spread"] / scale
        if noise >= 0.55:
            result.append(_missing("关节邻域存在深度突变", point["raw"]))
            continue
        quality = float(confidence[joint] * min(1, point["support"] / 0.75) * (1 - 0.65 * noise / 0.55))
        result.append(dict(raw=point["raw"], relative=float((point["raw"] - shoulder) / scale),
                           valid=True, reason=None, quality=quality))
    return result


class JointSmoother:
    """Damp small changes in normalized depth. Large movement and gaps reset history."""

    def __init__(self):
        self.previous = []
        self.timestamp = None

    def update(self, joints, time):
        dt = time - self.timestamp if self.timestamp is not None else 0
        current = [p["relative"] for p in joints]
        if 0 < dt <= 0.30:
            alpha = dt / (0.09 + dt)
            for i, (old, value) in enumerate(zip(self.previous, current)):
                if old is not None and value is not None and abs(old - value) < 0.16:
                    current[i] = old + alpha * (value - old)
                    joints[i] = dict(joints[i], relative=current[i])
        self.previous = current
        self.timestamp = time
        return joints


def order(value):
    return 1 if value > DEADBAND else -1 if value < -DEADBAND else 0


def compare_joints(reference, attempt, mirror=False, *, details=False):
    if not reference or not attempt:
        return {"score": None, "coverage": 0.0, "quality": 0.0, "joints": [], "feedback": []}
    if mirror:
        attempt = [attempt[i] for i in MIRROR]
    differences = np.full(len(JOINTS), np.nan)
    reliability = np.zeros(len(JOINTS))
    joints = []
    for i, (r, a) in enumerate(zip(reference, attempt)):
        valid = r["valid"] and a["valid"]
        signed = a["relative"] - r["relative"] if valid else None
        suggestion = None
        if valid:
            differences[i] = abs(signed)
            reliability[i] = min(r["quality"], a["quality"])
            if details and abs(signed) >= FEEDBACK_ERROR and reliability[i] >= MIN_FEEDBACK_QUALITY:
                direction = "可再靠近镜头一些" if signed < 0 else "可略向远离镜头的方向调整"
                suggestion = f"{NAMES[i]}{direction}。"
        if details:
            joints.append(dict(id=JOINTS[i], reference=r["relative"], attempt=a["relative"],
                               error=abs(signed) if valid else None, valid=valid,
                               reason=r["reason"] or a["reason"], suggestion=suggestion))

    ordinal, directions, feedback = [], [], []
    for k, (i, j, label) in enumerate(RELATIONS):
        q = min(reliability[i], reliability[j])
        if q <= 0:
            continue
        r = reference[j]["relative"] - reference[i]["relative"]
        a = attempt[j]["relative"] - attempt[i]["relative"]
        relation_error = abs(order(r) - order(a)) / 2
        ordinal.append((relation_error, q))
        if 2 <= k <= 5:
            directions.append((min(abs(r - a) / TOLERANCE, 1), q))
        if details and q >= MIN_FEEDBACK_QUALITY and abs(r - a) >= FEEDBACK_ERROR:
            if relation_error or 2 <= k <= 5:
                feedback.append(f"{label}的前后关系与参考动作有差异。")

    valid = np.isfinite(differences)
    coverage = float(np.mean(valid))
    quality = float(reliability.mean())
    score = None
    if valid.sum() >= 4 and len(ordinal) >= 2 and directions:
        def weighted(values):
            error, weight = np.array(values).T
            return np.average(error, weights=weight)

        joint_error = np.average(np.minimum(differences[valid] / TOLERANCE, 1),
                                 weights=reliability[valid])
        score = float(100 * (1 - 0.5 * joint_error - 0.3 * weighted(ordinal) - 0.2 * weighted(directions)))
        score = float(np.clip(score, 0, 100))
    if details and (score is None or quality < MIN_QUALITY):
        for joint in joints:
            joint["suggestion"] = None
        feedback.clear()
    return dict(score=score, coverage=coverage, quality=quality, joints=joints, feedback=feedback)


def fuse(body, depth, quality, weight, completion=1.0):
    effective = weight * quality if depth is not None else 0.0
    return (1 - effective) * body + effective * (depth or 0) * completion, effective


def sequence_score(reference, attempt, groups, mirror):
    """Weight each reference instant equally, as in the baseline DTW aggregation."""
    totals = np.zeros(2)
    scores, weights = [], []
    for i, indices in enumerate(groups):
        for j in indices:
            pair = compare_joints(reference[i], attempt[j], mirror)
            weight = 1 / len(indices)
            totals[0] += pair["coverage"] * weight
            if pair["score"] is not None:
                quality = pair["quality"]
                totals[1] += quality * weight
                scores.append(pair["score"])
                weights.append(weight * quality)
    coverage, quality = (float(x / len(groups)) for x in totals)
    score = float(np.clip(np.average(scores, weights=weights), 0, 100)) if (
        coverage >= MIN_COVERAGE and quality >= MIN_QUALITY and weights
    ) else None
    return score, coverage, quality


def replay_pairs(reference, attempt, times, timeline, mirror):
    """Precompute details for each pair that replay can actually select."""
    rt, at = times
    changes = sorted(set(rt) | set(at) | {row["reference_time"] for row in timeline})
    rows = [row["reference_time"] for row in timeline]
    out = {}
    for t in changes:
        i = max(0, bisect_right(rt, t) - 1)
        aligned_time = timeline[max(0, bisect_right(rows, t) - 1)]["attempt_time"]
        for target in (t, aligned_time):
            j = max(0, bisect_right(at, target) - 1)
            key = f"{i}:{j}"
            if key not in out:
                out[key] = compare_joints(reference[i], attempt[j], mirror, details=True)
    return out
