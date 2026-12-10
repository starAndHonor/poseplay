"""Publication overview of the implemented PosePlay pipeline (vector-native)."""

from pathlib import Path
import numpy as np
import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.patches import (
    FancyBboxPatch,
    FancyArrowPatch,
    Circle,
    Rectangle,
    Ellipse,
)

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "docs/figures"
C = dict(
    ink="#233649",
    muted="#657487",
    line="#ccd5dd",
    blue="#4d79a4",
    bluebg="#edf3f9",
    green="#397f73",
    greenbg="#eaf5f0",
    orange="#b47b43",
    orangebg="#fbf2e7",
    paper="#ffffff",
)
plt.rcParams.update(
    {
        "font.family": "DejaVu Sans",
        "font.size": 13,
        "pdf.fonttype": 42,
        "ps.fonttype": 42,
        "svg.fonttype": "none",
        "axes.unicode_minus": False,
    }
)
fig, ax = plt.subplots(figsize=(14, 7.2))
fig.patch.set_facecolor("white")
ax.set(xlim=(0, 140), ylim=(0, 72))
ax.axis("off")
fig.subplots_adjust(left=0, right=1, bottom=0, top=1)


def box(x, y, w, h, fill="white", edge=None, r=0.9, lw=1.1):
    p = FancyBboxPatch(
        (x, y),
        w,
        h,
        boxstyle=f"round,pad=0,rounding_size={r}",
        facecolor=fill,
        edgecolor=edge or C["line"],
        linewidth=lw,
    )
    ax.add_patch(p)
    return p


def text(x, y, s, size=13, color=None, weight="normal", ha="left", va="center"):
    return ax.text(
        x,
        y,
        s,
        fontsize=size,
        color=color or C["ink"],
        fontweight=weight,
        ha=ha,
        va=va,
        linespacing=1.5,
    )


def arrow(a, b, color=None, lw=1.3, style="-|>", connection="arc3,rad=0"):
    ax.add_patch(
        FancyArrowPatch(
            a,
            b,
            arrowstyle=style,
            mutation_scale=11,
            color=color or C["muted"],
            linewidth=lw,
            connectionstyle=connection,
            shrinkA=1,
            shrinkB=1,
        )
    )


def line(points, color=None, lw=1.25, **kw):
    a = np.array(points)
    ax.plot(
        a[:, 0], a[:, 1], color=color or C["muted"], lw=lw, solid_capstyle="round", **kw
    )


def skeleton(x, y, scale=1, color=None):
    color = color or C["blue"]
    p = np.array(
        [
            [0, 5],
            [0, 3.8],
            [-1.7, 3.3],
            [1.7, 3.3],
            [-2.8, 4.5],
            [2.8, 2],
            [-3.7, 5.5],
            [3.4, 0.5],
            [-0.9, 0],
            [0.9, 0],
            [-1.3, -2.6],
            [1.7, -2.4],
            [-1.6, -4.7],
            [2.1, -4.5],
        ]
    ) * scale + [x, y]
    for a, b in [
        (0, 1),
        (1, 2),
        (1, 3),
        (2, 4),
        (4, 6),
        (3, 5),
        (5, 7),
        (2, 8),
        (3, 9),
        (8, 9),
        (8, 10),
        (10, 12),
        (9, 11),
        (11, 13),
    ]:
        line([p[a], p[b]], color, lw=1.2)
    ax.scatter(p[:, 0], p[:, 1], s=7, color=color, zorder=3)


def face(x, y):
    for rad in [1.0, 0.67]:
        t = np.linspace(0, 2 * np.pi, 32)
        xx = x + 2 * rad * np.cos(t)
        yy = y + 3 * rad * np.sin(t)
        line(list(zip(xx, yy)), C["green"], 0.6)
        ax.scatter(xx, yy, s=3, color=C["green"])
    for off in [-1.3, 0, 1.3]:
        xx = np.linspace(-1.6, 1.6, 9)
        yy = off + 0.25 * (xx**2)
        line(np.c_[x + xx, y + yy], C["green"], 0.55)
    ax.scatter(
        [x - 0.8, x + 0.8, x], [y + 0.7, y + 0.7, y - 0.4], s=10, color=C["green"]
    )


def film(x, y, color):
    box(x, y, 17, 8.5, fill="#ffffff", edge=color, r=0.55)
    for k in range(3):
        ax.add_patch(
            Rectangle(
                (x + 1 + k * 5.2, y + 1),
                4.4,
                6.5,
                facecolor="#f4f7f9",
                edgecolor="#dbe2e7",
                lw=0.6,
            )
        )
        skeleton(x + 3.2 + k * 5.2, y + 4.2, 0.48, color)


# Panel headings establish a left-to-right method figure, rather than a product screenshot.
for x, w, label, title in [
    (2, 26, "(a)", "Input protocols"),
    (30, 31, "(b)", "Pretrained perception"),
    (63, 29, "(c)", "Shared representation"),
    (94, 44, "(d)", "Scoring and feedback"),
]:
    box(x, 8, w, 58, fill="#fcfdfe", edge="#d9e0e6", r=1.2, lw=0.9)
    text(x + 0.8, 68, label, 14, weight="bold")
    text(x + 4.4, 68, title, 14, weight="bold")

# Both input protocols feed the same RGB-frame bus.
box(4, 43, 21, 18, C["bluebg"], "#bfd0e1")
film(6, 50, C["blue"])
text(14.5, 47.1, "Reference video", 13, weight="bold", ha="center")
text(14.5, 44.8, "3–15 s RGB clip", 11.5, C["muted"], ha="center")
box(4, 22, 21, 18, C["greenbg"], "#bbd8cf")
film(6, 29, C["green"])
text(14.5, 26.1, "Player video", 13, weight="bold", ha="center")
text(14.5, 23.8, "Webcam or upload", 11.5, C["muted"], ha="center")
line([(25, 52), (27, 52), (27, 31), (25, 31)], C["muted"])
arrow((27, 41), (32, 41))
line([(32, 31), (32, 52)], C["muted"])
arrow((32, 52), (34, 52))
arrow((32, 31), (34, 31))
text(15, 15.3, "Timestamps + fixed", 12, C["muted"], ha="center")
text(15, 12.7, "left/right convention", 12, C["muted"], ha="center")

# Existing model outputs; illustrations show data structure, not measured results.
box(34, 43, 25, 18, C["bluebg"], "#bfd0e1")
skeleton(38.3, 51, 0.64)
text(43, 57.4, "MediaPipe Pose", 12.2, weight="bold")
text(43, 54.1, "33 body landmarks", 11.8)
text(43, 51, "Estimated 3D", 11.8)
text(43, 48, "+ visibility", 11.8, C["muted"])
box(34, 22, 25, 18, C["greenbg"], "#bbd8cf")
face(38.3, 31.7)
text(43, 36.6, "MediaPipe Face", 12.2, weight="bold")
text(43, 33.4, "478 landmarks", 11.8)
text(43, 30.3, "52 blendshapes", 11.8)
text(43, 27.2, "+ pose matrix", 11.8, C["muted"])
text(45.5, 15.3, "Frozen pretrained models", 11.7, C["muted"], ha="center")
text(45.5, 12.7, "No task-specific training", 11.7, C["muted"], ha="center")

# Geometry is genuinely used by the implementation.
arrow((59, 52), (65, 52), C["blue"])
arrow((59, 31), (65, 31), C["green"])
box(65, 43, 25, 18, C["bluebg"], "#bfd0e1")
text(77.5, 57.6, "Body geometry", 13.5, weight="bold", ha="center")
text(77.5, 53.6, "Shoulder-scale normalization", 11.3, ha="center")
text(77.5, 50.3, "3D angles + bone directions", 11.3, ha="center")
text(77.5, 47, "Relative wrist positions", 11.3, ha="center")
box(65, 22, 25, 18, C["greenbg"], "#bbd8cf")
text(77.5, 36.5, "Face representation", 13.1, weight="bold", ha="center")
text(77.5, 32.4, "8 selected expression channels", 11.1, ha="center")
text(77.5, 29.2, "Reference-active selection", 11.3, ha="center")
text(77.5, 26, "Head rotation discrepancy", 11.3, ha="center")
box(65, 10.6, 25, 7.2, "#f3f5f7", "#d8dfe5", r=0.6)
text(77.5, 15.2, "Quality masks + mirror rule", 11.5, weight="bold", ha="center")
text(77.5, 12.4, "Reject unreliable observations", 11, C["muted"], ha="center")
# A shared feature bus branches to the two scoring regimes.
line([(90, 52), (92, 52), (92, 31), (90, 31)], C["muted"])
arrow((92, 52), (96, 52), C["green"])
arrow((92, 31), (96, 31), C["orange"])

# Provisional path is intentionally distinguished from the final temporal score.
box(96, 43, 40, 18, C["greenbg"], "#9ec8b7", lw=1.2)
text(98, 57.8, "Live provisional scoring", 14, C["green"], weight="bold")
text(98, 53.9, "Current-time reference matching", 12)
text(98, 50.6, "Body + expression + head similarity", 12)
text(98, 47.3, "One frame in flight; no frame backlog", 11.4, C["muted"])
box(96, 22, 40, 18, C["orangebg"], "#dfc3a2", lw=1.2)
text(98, 36.9, "Final sequence scoring", 14, C["orange"], weight="bold")
# Schematic constrained alignment grid, with no purported experimental distances.
gx, gy, cell = 98, 25, 0.9
for i in range(9):
    for j in range(9):
        allowed = abs(i - j) <= 2
        ax.add_patch(
            Rectangle(
                (gx + i * cell, gy + j * cell),
                cell,
                cell,
                facecolor="#e9d9c6" if allowed else "#fffaf4",
                edgecolor="white",
                linewidth=0.45,
            )
        )
path = np.array(
    [[0, 0], [1, 1], [2, 1], [3, 2], [4, 3], [4, 4], [5, 5], [6, 6], [7, 7], [8, 8]]
)
line(path * cell + [gx + cell / 2, gy + cell / 2], C["orange"], 1.7)
text(108, 32.6, "Constrained DTW alignment", 11.8)
text(108, 29.2, "Pose / expression similarity", 11.8)
text(108, 25.8, "+ timing + amplitude completion", 11.2)
arrow((116, 43), (116, 40), C["muted"])
text(123, 41.4, "recording ends", 10.6, C["muted"])
arrow((116, 22), (116, 19.4), C["orange"])
box(96, 10.6, 40, 8.7, "#f2f5f8", "#ced9e2", r=0.65)
text(116, 16.4, "Aligned replay + segment feedback", 12.2, weight="bold", ha="center")
text(
    116,
    13.2,
    "Inspect differences and repeat the challenge",
    11.3,
    C["muted"],
    ha="center",
)
# Quality policy applies to both scoring branches through the shared bus.
line([(90, 14.2), (92, 14.2), (92, 29)], C["muted"], 0.9, ls="--")
arrow((92, 29), (92, 31), C["muted"], lw=0.9)
# An explicit return path connects feedback to another player attempt.
line([(136, 15), (139, 15), (139, 6.6), (1.1, 6.6), (1.1, 31)], C["muted"], 0.85)
arrow((1.1, 31), (4, 31), C["muted"], lw=0.85)
text(52, 4.6, "Practice again", 11.3, C["muted"], ha="center")
text(
    2,
    1.6,
    "Monocular 3D estimates, not measured depth. Live scores are provisional; final scores include temporal alignment.",
    11.1,
    C["muted"],
)

OUT.mkdir(parents=True, exist_ok=True)
for suffix in ["svg", "pdf", "png"]:
    fig.savefig(OUT / f"poseplay_main_figure.{suffix}", dpi=300, facecolor="white")
plt.close(fig)
print("Generated SVG, PDF and 4200 × 2160 PNG in", OUT)
