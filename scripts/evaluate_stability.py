"""Run the PosePlay RQ1 display-filter experiment on four recorded MP4 clips."""

import argparse
import csv
import hashlib
from importlib.metadata import version
import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory

import numpy as np
from scipy.signal import find_peaks

ROOT = Path(__file__).resolve().parents[1]
FILTER_SOURCE = ROOT / "frontend/src/visualFilters.ts"
sys.path.insert(0, str(ROOT / "backend"))

from app.extraction import VideoError, extract_video
from app.visualization import visual_sequence


PARTICIPANTS = ("A", "B")
WRISTS = {"left": 15, "right": 16}
STATIC_WINDOW = (1.0, 3.5)
PEAK_RULES = {
    "raw_prominence_shoulder_widths": 0.18,
    "filtered_prominence_shoulder_widths": 0.08,
    "near_top_tolerance_shoulder_widths": 0.01,
    "max_near_top_span_s": 0.15,
    "max_gap_s": 0.20,
    "max_abs_lag_s": 0.35,
}


def sha256(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def load_clip(path):
    try:
        extracted = extract_video(path, "body")
    except VideoError as exc:
        raise ValueError(f"{path.name}: {exc}") from exc
    visual = visual_sequence(extracted)
    times = np.asarray(visual["times"])
    intervals = np.diff(times) * 1000
    if not np.isfinite(times).all() or not (intervals > 0).all():
        raise ValueError(f"{path.name}: sample timestamps must be finite and strictly increasing")
    metadata = {k: v for k, v in extracted["metadata"].items() if k != "extraction_seconds"}
    return {
        "file": path.name,
        "sha256": sha256(path),
        "source": metadata,
        "sample_interval_ms": {
            "min": float(intervals.min()),
            "median": float(np.median(intervals)),
            "max": float(intervals.max()),
        },
        "visualization": visual,
    }


def replay(clips):
    source = {name: clip["visualization"]["frames"] for name, clip in clips.items()}
    try:
        result = subprocess.run(
            ["node", "--experimental-transform-types", str(ROOT / "scripts/replay_visual_filter.mts")],
            cwd=ROOT,
            input=json.dumps(source, allow_nan=False),
            capture_output=True,
            encoding="utf-8",
            check=True,
        )
    except FileNotFoundError as exc:
        raise ValueError("Node.js 22.7+ is required to replay the production filter.") from exc
    except subprocess.CalledProcessError as exc:
        raise ValueError(f"Production filter replay failed:\n{exc.stderr.strip()}") from exc
    return json.loads(result.stdout)


def wrist_arrays(clip, index):
    def wrist(body):
        point = body[index] if index < len(body) else None
        return point if point is not None else [np.nan] * 3

    raw, filtered = (
        np.asarray([wrist(frame[method]) for frame in clip["display"]])
        for method in ("raw", "filtered")
    )
    times = np.asarray(clip["visualization"]["times"])
    return times, raw, filtered, np.isfinite(raw).all(axis=1) & np.isfinite(filtered).all(axis=1)


def rms(points):
    offset = points - points.mean(axis=0)
    return float(np.sqrt(np.mean(np.sum(offset**2, axis=1))))


def reduction(raw, filtered):
    return 100 * (1 - filtered / raw) if raw not in (None, 0) and filtered is not None else None


def static_metrics(clip, index):
    times, raw, filtered, valid = wrist_arrays(clip, index)
    window = (times >= STATIC_WINDOW[0]) & (times < STATIC_WINDOW[1])
    valid &= window
    used, total = int(valid.sum()), int(window.sum())
    if clip["source"]["duration"] < STATIC_WINDOW[1]:
        status = "incomplete_static_window"
    else:
        status = "ok" if used >= 2 else "insufficient_paired_frames"
    raw_rms = rms(raw[valid]) if status == "ok" else None
    filtered_rms = rms(filtered[valid]) if status == "ok" else None
    return {
        "status": status, "valid_frames": used, "window_frames": total,
        "coverage": used / total if total else None,
        "raw_rms": raw_rms, "filtered_rms": filtered_rms,
        "reduction_pct": reduction(raw_rms, filtered_rms),
    }


def near_top_span(times, heights, peak, start, stop):
    # Near-equal maxima can jump between samples on a broad or double top.
    near = np.flatnonzero(
        heights[start:stop + 1] >= heights[peak] - PEAK_RULES["near_top_tolerance_shoulder_widths"]
    )
    return float(times[start + near[-1]] - times[start + near[0]])


def peak_event(times, raw, filtered, peak, start, stop, raw_plateau_size):
    """Find a uniquely supported peak in this wrist's raw-defined action window."""
    peaks, props = find_peaks(
        filtered[start:stop + 1],
        prominence=PEAK_RULES["filtered_prominence_shoulder_widths"],
        plateau_size=True,
    )
    match = start + peaks[0] if len(peaks) == 1 else None
    lag_s = times[match] - times[peak] if match is not None else None
    raw_span = near_top_span(times, raw, peak, start, stop)
    filtered_span = near_top_span(times, filtered, match, start, stop) if match is not None else None
    if raw_plateau_size != 1 or raw_span > PEAK_RULES["max_near_top_span_s"]:
        status = "ambiguous_raw_plateau"
    elif not len(peaks):
        status = "no_interior_filtered_peak"
    elif (len(peaks) > 1 or props["plateau_sizes"][0] != 1
          or filtered_span > PEAK_RULES["max_near_top_span_s"]):
        status = "ambiguous_filtered_peak"
    elif abs(lag_s) > PEAK_RULES["max_abs_lag_s"]:
        status = "filtered_peak_too_far"
    else:
        status = "matched"
    return {
        "status": status,
        "window_start_s": float(times[start]), "window_end_s": float(times[stop]),
        "raw_peak_s": float(times[peak]), "raw_peak_y": float(raw[peak]),
        "raw_near_top_span_ms": raw_span * 1000,
        "filtered_peak_s": float(times[match]) if match is not None else None,
        "filtered_peak_y": float(filtered[match]) if match is not None else None,
        "filtered_near_top_span_ms": filtered_span * 1000 if filtered_span is not None else None,
        "lag_ms": float(lag_s * 1000) if status == "matched" else None,
    }


def fast_metrics(clip, index):
    times, raw, filtered, valid = wrist_arrays(clip, index)
    raw_y, filtered_y = raw[:, 1], filtered[:, 1]
    indices = np.flatnonzero(valid)
    breaks = (np.diff(indices) > 1) | (np.diff(times[indices]) > PEAK_RULES["max_gap_s"])
    events = []
    for span in np.split(indices, np.flatnonzero(breaks) + 1):
        peaks, props = find_peaks(
            raw_y[span], prominence=PEAK_RULES["raw_prominence_shoulder_widths"],
            plateau_size=True,
        )
        peaks = span[peaks]
        if not peaks.size:
            continue
        # Divide neighboring cycles at the intervening raw valley. A filtered
        # peak cannot be reused by two events, even if its timing shifts.
        valleys = [
            left + np.argmin(raw_y[left:right + 1])
            for left, right in zip(peaks, peaks[1:])
        ]
        for i, peak in enumerate(peaks):
            start = max(span[props["left_bases"][i]], valleys[i - 1] if i else span[0])
            stop = min(span[props["right_bases"][i]], valleys[i] if i < len(valleys) else span[-1])
            events.append(peak_event(
                times, raw_y, filtered_y, peak, start, stop, props["plateau_sizes"][i]
            ))
    lags = [event["lag_ms"] for event in events if event["lag_ms"] is not None]
    return {
        "status": "ok" if lags else "no_matched_peak" if events else "no_complete_raw_peak",
        "valid_frames": len(indices), "window_frames": len(times), "coverage": float(valid.mean()),
        "matched_peaks": len(lags), "unmatched_peaks": len(events) - len(lags),
        "mean_lag_ms": float(np.mean(lags)) if lags else None,
        "events": events,
    }


def complete_mean(values):
    return float(np.mean(values)) if all(value is not None for value in values) else None


def summarize(clips):
    participants = {}
    for person in PARTICIPANTS:
        static = clips[f"{person}_static"]["wrists"].values()
        fast = clips[f"{person}_fast"]["wrists"].values()
        raw_rms = complete_mean([w["raw_rms"] for w in static])
        filtered_rms = complete_mean([w["filtered_rms"] for w in static])
        lags = [
            event["lag_ms"] for w in fast for event in w["events"] if event["lag_ms"] is not None
        ]
        participants[person] = {
            "raw_rms": raw_rms, "filtered_rms": filtered_rms,
            "reduction_pct": reduction(raw_rms, filtered_rms),
            "static_coverage": complete_mean([w["coverage"] for w in static]),
            "mean_lag_ms": float(np.mean(lags)) if lags else None,
            "matched_peaks": len(lags),
            "unmatched_peaks": sum(w["unmatched_peaks"] for w in fast),
        }
    both = participants.values()
    raw_rms = complete_mean([p["raw_rms"] for p in both])
    filtered_rms = complete_mean([p["filtered_rms"] for p in both])
    overall = {
        "raw_rms": raw_rms, "filtered_rms": filtered_rms,
        "reduction_pct": reduction(raw_rms, filtered_rms),
        "mean_participant_reduction_pct": complete_mean([p["reduction_pct"] for p in both]),
        "static_coverage": complete_mean([p["static_coverage"] for p in both]),
        "mean_lag_ms": complete_mean([p["mean_lag_ms"] for p in both]),
        "matched_peaks": sum(p["matched_peaks"] for p in both),
        "unmatched_peaks": sum(p["unmatched_peaks"] for p in both),
    }
    return participants, overall


def write_csv(report, path):
    rows = [
        {"row": "participant", "participant": person, **summary}
        for person, summary in report["participants"].items()
    ]
    rows.append({"row": "overall", "participant": "A+B", **report["overall"]})
    for name, clip in report["clips"].items():
        person, condition = name.split("_")
        for wrist, metrics in clip["wrists"].items():
            key = {"participant": person, "clip": clip["file"], "condition": condition, "wrist": wrist}
            rows.append({
                "row": "wrist", **key,
                "median_sample_interval_ms": clip["sample_interval_ms"]["median"],
                **{k: v for k, v in metrics.items() if k != "events"},
            })
            for number, event in enumerate(metrics.get("events", []), 1):
                rows.append({"row": "peak", **key, "event": number, **event})
    fields = list(dict.fromkeys(key for row in rows for key in row))
    with path.open("w", encoding="utf-8-sig", newline="") as stream:
        writer = csv.DictWriter(stream, fieldnames=fields)
        writer.writeheader()
        writer.writerows(rows)


def plot_trajectory(plt, clips, path):
    from matplotlib.lines import Line2D

    fig, (static_axis, fast_axis) = plt.subplots(1, 2, figsize=(12, 5), layout="constrained")
    palette = ("#0067a5", "#008268", "#a04016", "#773da1")
    handles = []
    for person, colors in zip(PARTICIPANTS, (palette[:2], palette[2:])):
        for (wrist, index), color in zip(WRISTS.items(), colors):
            handles.append(Line2D([], [], color=color, label=f"{person} {wrist}"))
            times, raw, filtered, valid = wrist_arrays(clips[f"{person}_static"], index)
            valid &= (times >= STATIC_WINDOW[0]) & (times < STATIC_WINDOW[1])
            if valid.any():
                for points, style in ((raw, "--"), (filtered, "-")):
                    distance = np.full(times.shape, np.nan)
                    distance[valid] = np.linalg.norm(points[valid] - points[valid].mean(axis=0), axis=1)
                    static_axis.plot(times, distance, style, color=color, linewidth=1.2)
            fast = clips[f"{person}_fast"]
            times, raw, filtered, _ = wrist_arrays(fast, index)
            fast_axis.plot(times, raw[:, 1], "--", color=color, linewidth=1.2)
            fast_axis.plot(times, filtered[:, 1], "-", color=color, linewidth=1.2)
            for event in fast["wrists"][wrist]["events"]:
                if event["status"] == "matched":
                    fast_axis.plot(event["raw_peak_s"], event["raw_peak_y"], "x", color=color)
                    fast_axis.plot(event["filtered_peak_s"], event["filtered_peak_y"], "o",
                                   markersize=4, markerfacecolor="none", color=color)
    static_axis.set(title="(a) Wrist variation in static trials", ylabel="3D distance to mean (shoulder widths)",
                    xlim=STATIC_WINDOW)
    fast_axis.set(title="(b) Fast wrist raises", ylabel="Wrist height (shoulder widths)")
    for axis in (static_axis, fast_axis):
        axis.set_xlabel("Source video time (s)")
        axis.grid(alpha=0.22)
    handles.extend([
        Line2D([], [], linestyle="--", color="0.25", label="Raw"),
        Line2D([], [], color="0.25", label="Filtered"),
        Line2D([], [], marker="x", linestyle="none", color="0.25", label="Raw peak"),
        Line2D([], [], marker="o", linestyle="none", color="0.25",
               markerfacecolor="none", label="Filtered peak"),
    ])
    fig.legend(handles=handles, loc="outside lower center", ncols=4, frameon=False)
    fig.savefig(path, dpi=200)
    plt.close(fig)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", type=Path, required=True, help="Directory containing the four MP4 files")
    parser.add_argument("--output", type=Path, required=True, help="Destination JSON report")
    args = parser.parse_args()
    if args.output.suffix.lower() != ".json":
        parser.error("--output must be a .json path")
    paths = [args.input / f"{person}_{kind}.mp4" for person in PARTICIPANTS for kind in ("static", "fast")]
    missing = [str(path) for path in paths if not path.is_file()]
    if missing:
        parser.error("missing required real recordings: " + ", ".join(missing))
    try:
        import matplotlib
        matplotlib.use("Agg")
        import matplotlib.pyplot as plt
    except ImportError:
        parser.exit(1, "Install matplotlib in the evaluation Python environment (see docs/experiments/README.md).\n")

    clips = {}
    try:
        for path in paths:
            print(f"Extracting {path.name}", flush=True)
            clips[path.stem] = load_clip(path)
        replayed = replay(clips)
    except ValueError as exc:
        parser.exit(1, f"{exc}\n")
    for name, clip in clips.items():
        clip["display"] = replayed["display"][name]
        analysis = static_metrics if name.endswith("_static") else fast_metrics
        clip["wrists"] = {wrist: analysis(clip, index) for wrist, index in WRISTS.items()}
    participants, overall = summarize(clips)
    report = {
        "experiment": "RQ1",
        "method": {
            "static_window_s": list(STATIC_WINDOW),
            "static_interval": "[start, end)",
            "peak_rules": PEAK_RULES,
            "lag_definition": "Filtered minus raw peak time on the same source timestamps, not end-to-end latency.",
            "filter_source_sha256": sha256(FILTER_SOURCE),
            "filter": "Production prepareVisualFrame and LiveVisualFilter with defaults",
            "wrist_indices": WRISTS,
            "mediapipe_version": version("mediapipe"),
            "opencv_version": version("opencv-python-headless"),
            "node_version": replayed["node_version"],
        },
        "participants": participants, "overall": overall, "clips": clips,
    }
    outputs = [args.output, args.output.with_suffix(".csv"),
               args.output.with_name(args.output.stem.removesuffix("_results") + "_trajectory.png")]
    args.output.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(prefix="rq1-", dir=args.output.parent) as temp_dir:
        staged = [Path(temp_dir) / out.name for out in outputs]
        staged[0].write_text(json.dumps(report, indent=2, ensure_ascii=False, allow_nan=False) + "\n",
                             encoding="utf-8")
        write_csv(report, staged[1])
        plot_trajectory(plt, clips, staged[2])
        for source, destination in zip(staged, outputs):
            source.replace(destination)
    for path in outputs:
        print(path)


if __name__ == "__main__":
    main()
