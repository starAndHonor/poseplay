# Current method overview

The README now uses `poseplay_method_overview.png`, which includes live display stabilization and optional depth assistance (OFF by default). See [Chinese and English captions](poseplay_method_overview_captions.md) and [generation prompt](poseplay_method_overview_prompt.txt). Composition reference: [BlazePose GHUM Holistic, Figure 1](https://arxiv.org/pdf/2206.11678). All depicted observations and scores are illustrative.

The earlier approved figure and vector drafts below are retained as historical alternatives. Their captions describe those versions, not the current depth-assisted pipeline.

# Earlier approved figure

The approved main figure is the expression-aware imagegen v3, exported without content changes. Use `poseplay_main_figure_final_hd.png` or `poseplay_main_figure_final.pdf`. Captions and export details: [Chinese and English captions](poseplay_main_figure_final_captions.md). LaTeX: `poseplay_main_figure_final.tex`. Original-resolution copy: `poseplay_main_figure_final_original.png`.

The earlier vector figure below is retained as an alternative, not the approved final figure.

# PosePlay paper overview figure

- `poseplay_main_figure.pdf`: vector PDF, recommended for LaTeX.
- `poseplay_main_figure.svg`: editable vector artwork; labels remain text.
- `poseplay_main_figure.png`: 4200 × 2160 pixels, 300 dpi, white background.
- `poseplay_main_figure.tex`: figure insertion snippet with English caption.
- Generator: `scripts/generate_main_figure.py`; requires matplotlib as an optional figure-generation dependency.

## English caption

**Overview of PosePlay for video-based imitation assessment.** (a) A reference clip and a player performance, captured by webcam or uploaded as a video, are processed under a fixed left/right convention. (b) Frozen MediaPipe models estimate body landmarks, face landmarks, expression coefficients and head pose. (c) Shared geometric features encode normalized 3D body configuration, reference-active expression channels and head rotation; observation-quality masks and the selected mirror rule are applied consistently. (d) Live feedback compares the current player observation with the corresponding reference time, while final assessment uses the complete video sequences with constrained dynamic time warping, temporal penalties and an amplitude-based completion term. Aligned replay and segment feedback support repeated practice. All 3D coordinates are monocular estimates rather than measured depth.

## 中文图注

**PosePlay 视频模仿评估系统总览。** (a) 输入参考短视频与摄像头录制或上传的玩家视频，并固定左右对应规则。(b) 使用冻结的 MediaPipe 预训练模型估计人体关键点、面部关键点、表情系数和头部姿态。(c) 提取经尺度归一化的三维人体几何特征、参考视频活跃表情通道和头部旋转差异，并统一处理观测质量掩码与镜像规则。(d) 实时反馈比较当前观测与对应参考时刻；最终评分对完整视频序列执行受约束动态时间规整，并结合节奏误差与基于幅度的完成度。对齐回放和分段反馈支持反复练习。三维坐标为单目模型估计，不代表实测深度。

## Representation and use

The skeleton, face mesh and DTW path are schematic vector illustrations, not experimental measurements. No actor photos, third-party video frames, fabricated accuracy values or latency claims are included. The figure reflects the implemented upper-body scoring preset; the body model outputs 33 landmarks, but current body scoring uses shoulders, elbows and wrists. Eight expression channels are retained from the model output before reference-active selection. The final score uses amplitude completion, not event-count completion or a trained quality regressor.

The feedback loop indicates a new attempt. The transition between live and final assessment indicates the end of recording; final evaluation uses the complete recorded video and does not aggregate displayed live scores.

Rebuild from the project root:

```bash
uv run --with matplotlib python scripts/generate_main_figure.py
```

SVG text uses DejaVu Sans and can be edited in Inkscape, Illustrator or Figma. PDF embeds fonts. Generated files are local artifacts; no Git commit or remote push is performed by the generator.
