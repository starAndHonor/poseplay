# 最终主图图注 / Final figure captions

## 中文

PosePlay 动作与面部表情模仿评估系统总览。(a) 输入参考视频与上传的玩家视频或摄像头视频流；示例展示相近的手臂姿态和不同强度的微笑。(b) 使用冻结的 MediaPipe Tasks 预训练模型估计 33 个人体关键点、478 个面部关键点、面部表情系数和头部旋转。(c) 利用估计的三维人体姿态进行上肢几何比较，并以面部关键点、选定的表情系数及头部旋转表征面部行为。青绿色与橙色分别表示参考与玩家。(d) 经归一化与观测质量掩码处理后进行比较：实时模式在对应参考时刻提供暂定评分；录制结束后，对完整序列执行受约束动态时间规整（DTW），并结合节奏项与幅度完成度项，计算最终动作、表情及综合评分。所有三维数据均为单目模型估计，而非实测深度。图中人物、关键点形态、表情系数柱及评分条均为示意，不代表实验测量结果。

## English

Overview of PosePlay for action and facial-expression imitation assessment. (a) A reference video and an uploaded player video or webcam stream provide RGB inputs; the example illustrates similar arm poses with different smile intensities. (b) Frozen MediaPipe Tasks models estimate 33 body landmarks, 478 face landmarks, facial blendshape coefficients, and head rotation. (c) The estimated 3D body configuration supports upper-body geometric comparison, while facial landmarks, selected expression coefficients, and head rotation characterize facial behavior. Teal and orange denote the reference and player, respectively. (d) Normalization and observation-quality masking precede comparison. Live mode provides provisional scores at the corresponding reference time; after recording, complete sequences are evaluated using constrained dynamic time warping (DTW) with temporal and amplitude-completion terms to produce final action, expression, and overall scores. All 3D data are monocular model estimates rather than measured depth. The people, landmark configurations, coefficient bars, and score bars are schematic illustrations, not experimental measurements.

## 导出说明

- 定稿来源：`poseplay_main_figure_imagegen_v3.png`。
- 原生图：`poseplay_main_figure_final_original.png`，1774 × 887。
- 高清导出：`poseplay_main_figure_final_hd.png`，5322 × 2661，300 dpi，Lanczos 三倍重采样；不增加原生细节。
- 排版文件：`poseplay_main_figure_final.pdf`，180 × 90 mm，内嵌位图，并非矢量重建。
- 推荐双栏通栏使用；实际评分通道以实现为准，图中的系数类别为示意。
