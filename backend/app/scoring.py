"""Deterministic 3D comparison; model estimates are not measured depth."""

import copy
import numpy as np

VERSION = "0.1.0"
FACE_NAMES = [
    "jawOpen",
    "mouthSmileLeft",
    "mouthSmileRight",
    "eyeBlinkLeft",
    "eyeBlinkRight",
    "browInnerUp",
    "browOuterUpLeft",
    "browOuterUpRight",
]
JOINTS = [11, 12, 13, 14, 15, 16]
BONES = [(11, 13), (13, 15), (12, 14), (14, 16), (11, 12)]
ANGLES = [(11, 13, 15), (12, 14, 16), (12, 11, 13), (11, 12, 14)]
BODY_FRAMING = "请让双肩、双肘和双腕全程清晰入镜。"
FACE_FRAMING = "请面向镜头，让脸部全程清晰入镜。"


class QualityError(ValueError):
    pass


def dtw_path(cost):
    """Exact banded DTW with at most three consecutive non-diagonal steps."""
    n, m = cost.shape
    d = np.full((n, m, 7), np.inf)
    prev = np.full((n, m, 7), -1, dtype=np.int8)
    d[0, 0, 0] = cost[0, 0]
    for i in range(n):
        for j in range(m):
            if (i == 0 and j == 0) or abs(i / max(n - 1, 1) - j / max(m - 1, 1)) > 0.2:
                continue
            c = cost[i, j]
            if i and j:
                k = int(np.argmin(d[i - 1, j - 1]))
                d[i, j, 0] = d[i - 1, j - 1, k] + c
                prev[i, j, 0] = k
            if i:
                candidates = [0, 4, 5, 6]
                k = min(candidates, key=lambda k: d[i - 1, j, k])
                d[i, j, 1] = d[i - 1, j, k] + c + 0.02
                prev[i, j, 1] = k
                for k in (2, 3):
                    d[i, j, k] = d[i - 1, j, k - 1] + c + 0.02
                    prev[i, j, k] = k - 1
            if j:
                candidates = [0, 1, 2, 3]
                k = min(candidates, key=lambda k: d[i, j - 1, k])
                d[i, j, 4] = d[i, j - 1, k] + c + 0.02
                prev[i, j, 4] = k
                for k in (5, 6):
                    d[i, j, k] = d[i, j - 1, k - 1] + c + 0.02
                    prev[i, j, k] = k - 1
    k = int(np.argmin(d[-1, -1]))
    if not np.isfinite(d[-1, -1, k]):
        raise QualityError("两段视频无法在允许的速度范围内对齐，请检查时长与动作顺序。")
    i, j = n - 1, m - 1
    path = []
    while True:
        path.append((i, j))
        if i == j == 0:
            break
        pk = int(prev[i, j, k])
        if k == 0:
            i -= 1
            j -= 1
        elif k <= 3:
            i -= 1
        else:
            j -= 1
        k = pk
    return path[::-1]


def _quality(valid, times, label, framing):
    valid = np.asarray(valid, dtype=bool)
    coverage = float(valid.mean())
    if coverage < 0.8:
        raise QualityError(
            f"{label}有效覆盖率 {coverage:.0%}，需要至少 80%。{framing}"
        )
    missing_edges = "和".join(
        edge for edge, ok in (("开头", valid[0]), ("结尾", valid[-1])) if not ok
    )
    if missing_edges:
        raise QualityError(
            f"{label}在{missing_edges}检测不完整（有效覆盖率 {coverage:.0%}）。"
            f"可裁掉这部分后重试，裁剪后需保留至少 3 秒。{framing}"
        )
    longest = run = 0
    for ok in valid:
        run = 0 if ok else run + 1
        longest = max(run, longest)
    step = float(np.median(np.diff(times)))
    if longest * step > 0.20001:
        raise QualityError(f"{label}连续检测不到超过 0.2 秒。{framing}")
    return coverage


def _fill(values, valid):
    out = np.array(values, dtype=float, copy=True)
    for idx in np.ndindex(out.shape[1:]):
        v = out[(slice(None),) + idx]
        good = valid & np.isfinite(v)
        if good.sum() < 2:
            raise QualityError("有效数据不足，无法评分。")
        v[~good] = np.interp(np.flatnonzero(~good), np.flatnonzero(good), v[good])
    return out


def _body(s, label, framing=BODY_FRAMING):
    p = np.asarray(s["pose"])
    v = np.asarray(s["visibility"])
    valid = np.isfinite(p[:, JOINTS]).all(axis=(1, 2)) & (v[:, JOINTS] >= 0.5).all(
        axis=1
    )
    coverage = _quality(valid, s["times"], f"{label}的上半身", framing)
    p = np.array(p, copy=True)
    p[:, JOINTS] = _fill(p[:, JOINTS], valid)
    center = (p[:, 11] + p[:, 12]) / 2
    scale = np.median(np.linalg.norm(p[:, 11] - p[:, 12], axis=1))
    if scale < 1e-5:
        raise QualityError(f"{label}的上半身骨架无法判断。{framing}")
    p = (p - center[:, None]) / scale
    directions = []
    angles = []
    for a, b in BONES:
        u = p[:, b] - p[:, a]
        norm = np.linalg.norm(u, axis=1)
        if np.any(norm < 1e-6):
            raise QualityError(f"{label}的肢体关键点重合，无法可靠评分。{framing}")
        directions.append(u / norm[:, None])
    for a, b, c in ANGLES:
        u = p[:, a] - p[:, b]
        w = p[:, c] - p[:, b]
        angles.append(
            np.arccos(
                np.clip(
                    np.sum(u * w, axis=1)
                    / (np.linalg.norm(u, axis=1) * np.linalg.norm(w, axis=1)),
                    -1,
                    1,
                )
            )
        )
    return dict(
        angles=np.stack(angles, 1),
        directions=np.stack(directions, 1),
        positions=p[:, [15, 16]],
        valid=valid,
        coverage=coverage,
    )


def _pair_error(r, a, tolerance, angular=False):
    if angular:
        e = np.arccos(np.clip(np.einsum("ifc,jfc->ijf", r, a), -1, 1)) / tolerance
    else:
        e = abs(r[:, None] - a[None, :]) / tolerance
    return np.clip(e, 0, 1)


def _mask_error(e, rvalid, avalid):
    reliability = np.where(rvalid[:, None] & avalid[None, :], 1.0, 0.5)
    return np.maximum(e, 1 - reliability)


def _completion(r, a):
    rr = np.ptp(r, axis=0)
    aa = np.ptp(a, axis=0)
    active = rr > 0.12
    if not np.any(active):
        return 1.0
    return float(np.mean(np.minimum(aa[active] / rr[active], 1)))


def mirror_sequence(attempt):
    a = copy.deepcopy(attempt)
    perm = list(range(33))
    for left, right in [(11, 12), (13, 14), (15, 16), (23, 24), (25, 26), (27, 28)]:
        perm[left], perm[right] = perm[right], perm[left]
    a["pose"] = np.asarray(a["pose"])[:, perm].copy()
    a["pose"][:, :, 0] *= -1
    a["visibility"] = np.asarray(a["visibility"])[:, perm]
    a["face"] = np.asarray(a["face"])[:, [0, 2, 1, 4, 3, 5, 7, 6]].copy()
    M = np.diag([-1.0, 1, 1])
    a["rotations"] = M @ np.asarray(a["rotations"]) @ M
    return a


def compare_sequences(reference, attempt, mode, mirror=False, *, return_groups=False, body_dimensions=3):
    if mode not in ("body", "face", "combined"):
        raise ValueError("Unknown mode")
    if body_dimensions == 2:
        def image_pose(sequence):
            pose = np.asarray(sequence["pose_image"])[:, :, :2].copy()
            metadata = sequence["metadata"]
            pose[:, :, 1] *= metadata["height"] / metadata["width"]
            return dict(sequence, pose=pose)

        reference, attempt = image_pose(reference), image_pose(attempt)
    r = reference
    a = mirror_sequence(attempt) if mirror else attempt
    costs = []
    branches = {}
    completion = {}
    quality = {}
    if mode in ("body", "combined"):
        framing = BODY_FRAMING
        if mode == "combined":
            framing += "如果只练表情，可以切换到「表情挑战」。"
        rb = _body(r, "参考视频", framing)
        ab = _body(a, "模仿视频", framing)
        angle = _pair_error(rb["angles"], ab["angles"], np.pi / 4).mean(2)
        direction = _pair_error(
            rb["directions"], ab["directions"], np.pi / 3, True
        ).mean(2)
        position = np.clip(
            np.linalg.norm(rb["positions"][:, None] - ab["positions"][None, :], axis=3)
            / 0.5,
            0,
            1,
        ).mean(2)
        branches["body"] = _mask_error(
            0.5 * angle + 0.35 * direction + 0.15 * position, rb["valid"], ab["valid"]
        )
        costs.append((0.7 if mode == "combined" else 1) * branches["body"])
        completion["body"] = _completion(
            np.concatenate(
                [rb["angles"], rb["directions"].reshape(len(rb["angles"]), -1)], 1
            ),
            np.concatenate(
                [ab["angles"], ab["directions"].reshape(len(ab["angles"]), -1)], 1
            ),
        )
        quality["body"] = {"reference": rb["coverage"], "attempt": ab["coverage"]}
    if mode in ("face", "combined"):
        rv = np.asarray(r["face_valid"])
        av = np.asarray(a["face_valid"])
        quality["face"] = {
            "reference": _quality(rv, r["times"], "参考视频的面部", FACE_FRAMING),
            "attempt": _quality(av, a["times"], "模仿视频的面部", FACE_FRAMING),
        }
        rf, af = _fill(r["face"], rv), _fill(a["face"], av)
        active = np.ptp(rf, axis=0) > 0.12
        if not active.any():
            active = rf.mean(0) > 0.15
        if not active.any():
            raise QualityError("参考视频没有明确表情，请使用张嘴、微笑或抬眉片段。")
        expression = _pair_error(rf[:, active], af[:, active], 0.4).mean(2)
        branches["expression"] = _mask_error(expression, rv, av)
        # trace(Rr^T Ra) equals Frobenius dot product.
        rr = _fill(r["rotations"], rv)
        ar = _fill(a["rotations"], av)
        trace = np.einsum("iab,jab->ij", rr, ar)
        head = np.clip(np.arccos(np.clip((trace - 1) / 2, -1, 1)) / (np.pi / 3), 0, 1)
        branches["head"] = _mask_error(head, rv, av)
        costs.append(
            (0.3 if mode == "combined" else 1)
            * (0.9 * branches["expression"] + 0.1 * branches["head"])
        )
        completion["expression"] = _completion(rf[:, active], af[:, active])
    path = dtw_path(sum(costs))
    n = len(r["times"])
    groups = [[j for i, j in path if i == k] for k in range(n)]
    errors = {
        name: np.array([np.mean(e[i, js]) for i, js in enumerate(groups)])
        for name, e in branches.items()
    }
    scores = {
        name: float(100 * (1 - e.mean()) * completion.get(name, 1))
        for name, e in errors.items()
    }
    rt = np.asarray(r["times"])
    at = np.asarray(a["times"])
    mapping = np.array([np.median(at[js]) for js in groups])
    duration_r = rt[-1] - rt[0]
    duration_a = at[-1] - at[0]
    warp = (
        np.mean(abs((mapping - at[0]) / duration_a - (rt - rt[0]) / duration_r)) / 0.2
    )
    ratio = abs(np.log(duration_a / duration_r)) / np.log(1.5)
    scores["timing"] = float(100 * (1 - min(0.6 * warp + 0.4 * min(ratio, 1), 1)))
    weights = (
        {"body": 0.85, "timing": 0.15}
        if mode == "body"
        else {"expression": 0.75, "head": 0.1, "timing": 0.15}
        if mode == "face"
        else {"body": 0.55, "expression": 0.25, "head": 0.05, "timing": 0.15}
    )
    scores["total"] = round(sum(scores[k] * w for k, w in weights.items()), 1)
    scores = {k: round(v, 1) for k, v in scores.items()}
    combined_error = sum(errors[k] * weights[k] for k in errors) / sum(
        weights[k] for k in errors
    )
    timeline = [
        dict(
            reference_time=round(float(rt[i]), 3),
            attempt_time=round(float(mapping[i]), 3),
            score=round(float(100 * (1 - combined_error[i])), 1),
        )
        for i in range(n)
    ]
    feedback = []
    for i in np.argsort(combined_error)[::-1]:
        if any(abs(float(rt[i]) - f["time"]) < 0.6 for f in feedback):
            continue
        branch = max(errors, key=lambda k: errors[k][i])
        label = {"body": "上半身姿态", "expression": "表情幅度", "head": "头部朝向"}[
            branch
        ]
        feedback.append(
            {
                "time": round(float(rt[i]), 2),
                "message": f"{label}差异较大，建议对照回放练习。"
                if combined_error[i] > 0.1
                else "这一段模仿接近参考，可继续保持。",
            }
        )
        if len(feedback) == 3:
            break
    result = dict(
        scores=scores,
        timeline=timeline,
        feedback=feedback,
        quality=quality,
        completion=completion,
        mode=mode,
        mirror=mirror,
        scoring_version=VERSION,
        notes=[
            "三维坐标为单目模型估计，并非实测深度。",
            "当前动作评估范围为上半身；分数为未校准的游戏相似度。",
            "动态完成度采用幅度比较，事件计数尚未实现。",
        ],
    )
    return (result, groups) if return_groups else result


class LiveScorer:
    """Current-time provisional similarity. Final scores still use compare_sequences."""

    def __init__(self, reference, mode, mirror=False):
        compare_sequences(
            reference, reference, mode
        )  # Validate complete reference first.
        self.reference = reference
        self.mode = mode
        self.mirror = mirror
        self.body = _body(reference, "参考视频") if mode in ("body", "combined") else None
        self.active = None
        if mode in ("face", "combined"):
            face = _fill(reference["face"], reference["face_valid"])
            self.active = np.ptp(face, axis=0) > 0.12
            if not self.active.any():
                self.active = face.mean(0) > 0.15

    def score(self, frame, reference_time):
        times = self.reference["times"]
        if (
            not np.isfinite(reference_time)
            or reference_time < 0
            or reference_time > times[-1] + 0.25
        ):
            raise ValueError("参考时间超出视频范围。")
        index = int(np.argmin(abs(times - reference_time)))
        attempt = {k: np.stack([v, v]) for k, v in frame.items()}
        attempt["times"] = np.array([0.0, 1.0])
        if self.mirror:
            attempt = mirror_sequence(attempt)
        scores = {}
        messages = []
        if self.body is not None:
            try:
                if not self.body["valid"][index]:
                    raise QualityError("参考当前帧不可用。")
                b = _body(attempt, "摄像头画面")
                r = self.body
                angle = _pair_error(
                    r["angles"][index : index + 1], b["angles"][:1], np.pi / 4
                ).mean()
                direction = _pair_error(
                    r["directions"][index : index + 1],
                    b["directions"][:1],
                    np.pi / 3,
                    True,
                ).mean()
                position = np.clip(
                    np.linalg.norm(r["positions"][index] - b["positions"][0], axis=1)
                    / 0.5,
                    0,
                    1,
                ).mean()
                scores["body"] = round(
                    float(
                        100 * (1 - (0.5 * angle + 0.35 * direction + 0.15 * position))
                    ),
                    1,
                )
            except QualityError:
                scores["body"] = None
                messages.append(BODY_FRAMING)
        if self.active is not None:
            if (
                not bool(frame["face_valid"])
                or not self.reference["face_valid"][index]
                or not np.isfinite(attempt["face"][0]).all()
                or not np.isfinite(attempt["rotations"][0]).all()
            ):
                scores.update(expression=None, head=None)
                messages.append("请面向摄像头，让面部清晰入镜。")
            else:
                e = _pair_error(
                    self.reference["face"][index : index + 1, self.active],
                    attempt["face"][:1, self.active],
                    0.4,
                ).mean()
                trace = np.sum(
                    self.reference["rotations"][index] * attempt["rotations"][0]
                )
                h = np.clip(
                    np.arccos(np.clip((trace - 1) / 2, -1, 1)) / (np.pi / 3), 0, 1
                )
                scores.update(
                    expression=round(float(100 * (1 - e)), 1),
                    head=round(float(100 * (1 - h)), 1),
                )
        weights = (
            {"body": 1}
            if self.mode == "body"
            else {"expression": 0.75, "head": 0.1}
            if self.mode == "face"
            else {"body": 0.55, "expression": 0.25, "head": 0.05}
        )
        scores["total"] = (
            None
            if any(scores[k] is None for k in weights)
            else round(
                sum(scores[k] * w for k, w in weights.items()) / sum(weights.values()),
                1,
            )
        )
        return dict(
            scores=scores,
            reference_time=float(reference_time),
            matched_time=float(times[index]),
            messages=messages,
            provisional=True,
        )
