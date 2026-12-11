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
FEEDBACK_ERROR = 0.25
MIN_FEEDBACK_QUALITY = 0.55
MIN_COVERAGE = 0.55
MIN_QUALITY = 0.30
DEFAULT_WEIGHT = 0.15
MAX_WEIGHT = 0.30
DEPTH_SCORING_VERSION = "directional-v2"
# Give wrist order the same total weight as the two wrist-to-shoulder relations.
DIRECTION_RELATIONS = ((0, 4, 1), (1, 5, 1), (5, 4, 2))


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


def _direction_evidence(reference, attempt, reliability):
    """Return agreement mass, observed evidence and expected reference evidence."""
    earned = observed = expected = 0.0
    for i, j, importance in DIRECTION_RELATIONS:
        if not reference[i]["valid"] or not reference[j]["valid"]:
            continue
        delta = reference[j]["relative"] - reference[i]["relative"]
        magnitude = abs(delta)
        activity = min(1.0, max(0.0, (magnitude - DEADBAND) / DEADBAND))
        if activity == 0:
            continue
        weight = activity * importance
        expected += weight
        quality = min(reliability[i], reliability[j])
        if quality == 0:
            continue
        actual = (attempt[j]["relative"] - attempt[i]["relative"]) * (1 if delta > 0 else -1)
        if i == 5:
            # Treat nearly equal wrists as ambiguous and saturate once order is clear.
            onset = DEADBAND / 2
            confident = min(magnitude, 1.5 * DEADBAND)
            agreement = min(1.0, max(0.0, (actual - onset) / (confident - onset)))
        else:
            # Judge reaching direction and relative extent symmetrically.
            extent = max(0.0, actual)
            agreement = 2 * min(magnitude, extent) / (magnitude + extent)
        weighted = quality * weight
        earned += agreement * weighted
        observed += weighted
    return earned, observed, expected


def compare_joints(reference, attempt, mirror=False, *, details=False):
    if not reference:
        return dict(score=None, coverage=0.0, quality=0.0, joints=[], feedback=[],
                    observed_direction=0.0, expected_direction=0.0)
    if not attempt:
        _, _, expected = _direction_evidence(reference, (), np.zeros(len(JOINTS)))
        return dict(score=None, coverage=0.0, quality=0.0, joints=[], feedback=[],
                    observed_direction=0.0, expected_direction=expected)
    if mirror:
        attempt = [attempt[i] for i in MIRROR]
    valid = np.zeros(len(JOINTS), dtype=bool)
    reliability = np.zeros(len(JOINTS))
    joints = []
    for i, (r, a) in enumerate(zip(reference, attempt)):
        valid[i] = r["valid"] and a["valid"]
        signed = a["relative"] - r["relative"] if valid[i] else None
        suggestion = None
        if valid[i]:
            reliability[i] = min(r["quality"], a["quality"])
            if details and abs(signed) >= FEEDBACK_ERROR and reliability[i] >= MIN_FEEDBACK_QUALITY:
                direction = "可再靠近镜头一些" if signed < 0 else "可略向远离镜头的方向调整"
                suggestion = f"{NAMES[i]}{direction}。"
        if details:
            joints.append(dict(id=JOINTS[i], reference=r["relative"], attempt=a["relative"],
                               error=abs(signed) if valid[i] else None, valid=bool(valid[i]),
                               reason=r["reason"] or a["reason"], suggestion=suggestion))

    feedback = []
    if details:
        for k, (i, j, label) in enumerate(RELATIONS):
            if min(reliability[i], reliability[j]) < MIN_FEEDBACK_QUALITY:
                continue
            r = reference[j]["relative"] - reference[i]["relative"]
            a = attempt[j]["relative"] - attempt[i]["relative"]
            if abs(r - a) >= FEEDBACK_ERROR and (order(r) != order(a) or 2 <= k <= 5):
                feedback.append(f"{label}的前后关系与参考动作有差异。")

    coverage = float(np.mean(valid))
    earned, observed, expected = _direction_evidence(reference, attempt, reliability)
    if valid.sum() < 4:
        observed = 0.0
    quality = float(observed / max(expected, 1.0))
    score = float(np.clip(100 * earned / observed, 0, 100)) if observed else None
    if details and (score is None or quality < MIN_QUALITY):
        for joint in joints:
            joint["suggestion"] = None
        feedback.clear()
    return dict(score=score, coverage=coverage, quality=quality, joints=joints, feedback=feedback,
                observed_direction=float(observed), expected_direction=expected)


def fuse(body, depth, quality, weight, completion=1.0):
    effective = weight * quality if depth is not None else 0.0
    if effective == 0:
        return body, 0.0
    # A neutral depth score contributes zero; disagreement can lower the pose score.
    adjustment = effective * (depth - 50) * completion
    return float(np.clip(body + adjustment, 0, 100)), effective


def sequence_score(reference, attempt, groups, mirror):
    """Apply the existing DTW mapping and average active direction evidence."""
    coverage_sum = expected = observed = earned = 0.0
    for i, indices in enumerate(groups):
        weight = 1 / len(indices)
        for j in indices:
            pair = compare_joints(reference[i], attempt[j], mirror)
            coverage_sum += pair["coverage"] * weight
            expected += pair["expected_direction"] * weight
            if pair["score"] is not None:
                observation = pair["observed_direction"] * weight
                observed += observation
                earned += observation * pair["score"]
    coverage = coverage_sum / len(groups) if groups else 0.0
    quality = observed / max(expected, 1.0)
    score = float(np.clip(earned / observed, 0, 100)) if (
        coverage >= MIN_COVERAGE and quality >= MIN_QUALITY and observed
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
