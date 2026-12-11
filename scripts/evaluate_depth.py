"""Evaluate paired RGB videos with 2D, 3D, relative depth and adaptive fusion."""

import argparse
import csv
import json
from pathlib import Path
import sys
from time import perf_counter, process_time

import numpy as np
from scipy.stats import rankdata, spearmanr

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))

from app.depth_estimation import estimator
from app.depth_pipeline import DepthCapture
from app.depth_scoring import DEPTH_SCORING_VERSION, fuse, sequence_score
from app.extraction import VideoError, extract_video
from app.scoring import QualityError, compare_sequences


WEIGHTS = (0, 0.05, 0.10, 0.15, 0.20, 0.30)
SCORES = ("A_2d", "B_3d", "C_depth", *(f"D_{w:.0%}" for w in WEIGHTS))


def jitter(capture):
    joints = [
        [p["relative"] if p["valid"] else np.nan for p in row]
        if row else [np.nan] * 6 for row in capture.joints()
    ]
    changes = np.diff(np.asarray(joints, dtype=float), axis=0)
    valid = np.isfinite(changes)
    return float(np.sqrt(np.mean(changes[valid] ** 2))) if valid.any() else None


def get_clip(path):
    start, cpu = perf_counter(), process_time()
    capture = DepthCapture()
    if getattr(estimator, "device", None) == "cuda":
        estimator.torch.cuda.reset_peak_memory_stats()
    sequence = extract_video(path, "body", depth=capture)
    cuda_peak = None
    if getattr(estimator, "device", None) == "cuda":
        cuda_peak = estimator.torch.cuda.max_memory_allocated() / 2**20
    profile = dict(
        **capture.summary(),
        analysis_seconds=round(perf_counter() - start, 3),
        process_cpu_seconds=round(process_time() - cpu, 3),
        cuda_peak_allocated_mib=cuda_peak,
        adjacent_depth_rms=jitter(capture),
    )
    return sequence, capture, profile


def evaluate(case, videos):
    reference, attempt = (videos[role][0] for role in ("reference", "attempt"))
    captures = [videos[role][1] for role in ("reference", "attempt")]
    mirror = case.get("mirror", False)
    baseline, groups = compare_sequences(reference, attempt, "body", mirror, return_groups=True)
    row = {**case, "B_3d": baseline["scores"]["body"], "timing": baseline["scores"]["timing"]}
    try:
        row["A_2d"] = compare_sequences(reference, attempt, "body", mirror, body_dimensions=2)["scores"]["body"]
    except QualityError as exc:
        row["A_2d_error"] = str(exc)
    depth, coverage, quality = sequence_score(captures[0].joints(), captures[1].joints(), groups, mirror)
    reason = next((capture.error for capture in captures if capture.error), None)
    if reason:
        depth = None
    if depth is None and reason is None:
        reason = "可用于前后方向比较的关节深度不足。"
    row.update(C_depth=depth, depth_coverage=coverage, depth_quality=quality, depth_reason=reason,
               profiles={role: videos[role][2] for role in ("reference", "attempt")})
    for weight in WEIGHTS:
        fused, observed = fuse(row["B_3d"], depth, quality, weight, baseline["completion"]["body"])
        row[f"D_{weight:.0%}"] = round(fused, 2)
        row[f"effective_{weight:.0%}"] = round(observed, 4)
    return row


def metrics(rows):
    result = {}
    for score in SCORES:
        scored = [row for row in rows if row.get(score) is not None]
        labeled = [(row["label"], row[score]) for row in scored if row.get("label") in (0, 1)]
        rated = [(row["rating"], row[score]) for row in scored if row.get("rating") is not None]
        auc = correlation = None
        if labeled:
            labels, values = (np.array(x) for x in zip(*labeled))
            positive = int(labels.sum())
            negative = len(labels) - positive
            if positive and negative:
                rank_sum = rankdata(values)[labels == 1].sum()
                auc = float((rank_sum - positive * (positive + 1) / 2) / (positive * negative))
        if len(rated) > 2:
            truth, values = zip(*rated)
            if len(set(truth)) > 1 and len(set(values)) > 1:
                correlation = float(spearmanr(truth, values).statistic)
        stability = {}
        for row in scored:
            group = row.get("stability_group")
            if group:
                stability.setdefault(group, []).append(row[score])
        result[score] = dict(
            samples=len(scored), labeled=len(labeled), rated=len(rated), auc=auc,
            spearman=correlation, distance_group_std={
                group: float(np.std(scores, ddof=1))
                for group, scores in stability.items() if len(scores) > 1
            },
        )
    return result


def summarize(rows):
    by_split = {}
    for split in sorted({row.get("split", "unassigned") for row in rows}):
        subset = [row for row in rows if row.get("split", "unassigned") == split]
        common = [row for row in subset if all(row.get(score) is not None for score in SCORES)]
        by_split[split] = dict(cases=len(subset), common_cases=len(common),
                              available=metrics(subset), common=metrics(common))
    return by_split


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("cases", type=Path, help="JSON array of paired videos and optional labels")
    parser.add_argument("--output", type=Path, required=True, help="Output JSON path with a CSV sibling")
    args = parser.parse_args()
    cases = json.loads(args.cases.read_text(encoding="utf-8"))
    clips, rows = {}, []
    for case in cases:
        try:
            videos = {}
            for role in ("reference", "attempt"):
                path = (args.cases.parent / case[role]).resolve()
                if path not in clips:
                    print("Analyzing", path.name, flush=True)
                    clips[path] = get_clip(path)
                videos[role] = clips[path]
            rows.append(evaluate(case, videos))
        except (VideoError, QualityError) as exc:
            rows.append(dict(case, error=str(exc)))
    args.output.parent.mkdir(parents=True, exist_ok=True)
    report = dict(depth_scoring_version=DEPTH_SCORING_VERSION,
                  cases=rows, metrics_by_split=summarize(rows))
    args.output.write_text(json.dumps(report, ensure_ascii=False, indent=2, allow_nan=False), encoding="utf-8")
    flat = [{key: value for key, value in row.items() if key != "profiles"} for row in rows]
    fields = list(dict.fromkeys(key for row in flat for key in row))
    with args.output.with_suffix(".csv").open("w", encoding="utf-8-sig", newline="") as out:
        writer = csv.DictWriter(out, fieldnames=fields)
        writer.writeheader()
        writer.writerows(flat)
    print(args.output, flush=True)


if __name__ == "__main__":
    main()
