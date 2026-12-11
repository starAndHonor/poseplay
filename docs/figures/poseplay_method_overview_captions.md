# PosePlay 方法主图

## 中文图注

PosePlay 动作与面部表情模仿评估方法总览。(a) 输入参考视频和模仿视频或摄像头画面，示例展示相近的上肢姿态与不同强度的微笑。(b) 使用冻结的 MediaPipe Tasks 模型提取人体与面部数据。(c) 人体模型输出 33 个关键点，当前动作评分采用双肩、双肘与双腕；面部模型输出 478 个关键点、表情系数与头部旋转。(d) 经归一化、质量掩码和镜像处理，实时模式计算暂定分；录制结束后，对完整序列执行受约束 DTW，并结合节奏和完成度得到原始最终成绩。(e) 仅在实时展示分支中使用基于时间戳的 OneEuroFilter、四元数平滑及缺失观测重置，不改变评分输入。(f) 可手动关闭的深度辅助采用 Depth Anything V2 Small 估计相对逆深度，经前景约束采样与肩部基准归一化获得深度相似度，再按观测质量输出单独的实验融合动作分；深度不可用时回退原动作分，不覆盖原始综合成绩。三维数据均为单目估计，图中人物、关键点、深度图、滤波曲线和评分条均为方法示意，并非实验测量结果。

## English caption

Overview of PosePlay for action and facial-expression imitation assessment. (a) Reference and player RGB videos or webcam frames illustrate similar upper-body poses with different smile intensities. (b) Frozen MediaPipe Tasks models provide body and facial observations. (c) The body estimator outputs 33 landmarks, with shoulders, elbows and wrists used for action scoring; the face estimator outputs 478 landmarks, blendshape coefficients and head rotation. (d) Normalization, quality masking and the selected mirror convention precede provisional live comparison and final full-sequence constrained DTW assessment with timing and completion terms. (e) Timestamp-aware One Euro filtering, quaternion smoothing and resets on missing observations stabilize live visualization only, without changing scoring inputs. (f) Optional depth assistance, enabled by default, uses Depth Anything V2 Small relative inverse-depth maps, foreground-constrained joint sampling and shoulder-relative normalization. Quality-weighted fusion produces a separate auxiliary action score and falls back to the original action score when unavailable; the original overall score is preserved. All 3D data are monocular estimates. People, landmarks, depth maps, filter traces and score bars are illustrative, not experimental measurements.

## 构图参考与生成说明

参考 BlazePose GHUM Holistic 的 Fig. 1，仅借鉴 RGB 输入、紧凑模型模块、三维关键点与应用输出的构图关系，未复制原图人物、GHUM 网格或算法分支。

原论文：https://arxiv.org/pdf/2206.11678

由内置 image_gen 工具生成。工具不提供具体模型版本选择。 [生成提示词](poseplay_method_overview_prompt.txt)

当前默认设置（2026-12-11）：上传与实时深度辅助默认开启，可关闭。图中的 “OFF by default” 是旧版配置标注，不代表当前行为。
