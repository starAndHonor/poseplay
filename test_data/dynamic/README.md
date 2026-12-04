# PosePlay 真实动态测试视频包

本包有7个MP4文件，分为动作与表情两组，均已通过当前PosePlay模型的有效性检查。不是之前重复照片生成的静态冒烟测试包；只有 `body_attempt_frozen.mp4` 是刻意冻结的负对照。

## 最快试用

打开 http://127.0.0.1:8000 ，选择“上传两段视频”，按下表选择文件与模式。同一个参考视频也可以放进“摄像头实时跟练”，自己跟着模仿。

| 测试 | 参考视频 | 模仿／对照视频 | 模式 | 本次实测总分 |
| --- | --- | --- | --- | --- |
| 速度有差异但动作相同 | body_reference.mp4 | body_attempt_faster.mp4 | 动作挑战 | 95.2 |
| 动态动作与不动对照 | body_reference.mp4 | body_attempt_frozen.mp4 | 动作挑战 | 19.6 |
| 同一演员两次开心表演 | face_happy_reference.mp4 | face_happy_repeat.mp4 | 表情挑战 | 65.6 |
| 同一演员两次惊讶表演 | face_surprise_reference.mp4 | face_surprise_repeat.mp4 | 表情挑战 | 50.9 |
| 不同表情对照 | face_happy_reference.mp4 | face_surprise_reference.mp4 | 表情挑战 | 39.5 |

这些分数是当前0.1.0评分算法的观察结果，不是标准答案；模型、平台或评分参数变化后可能不同。“同类情绪”不等于“相同面部动作”，独立表演的幅度与时序本来就有差异，因此重复表演并不保证高分。本包没有人工模仿质量标注，不能据此声称评分准确率或跨人公平性。

请明确选择表中“动作挑战”或“表情挑战”，不要沿用默认“动作+表情”模式。这些素材分别用于两个分支，尚未验证能满足综合模式同时看到双手和面部的取景要求。动作模式当前只评估上半身，不会对深蹲的膝关节或蹲下深度给专业评价。

## 文件内容与处理

- body_reference.mp4：8秒真人动态动作片段，从TensorFlow.js官方测试视频的前8秒裁剪；源片实际为5fps，转为15fps只是兼容处理，不会恢复新的运动细节。
- body_attempt_faster.mp4：参考片段的1.15倍速版本，约6.93秒。属于算法控制变量测试，不是真人重新模仿。
- body_attempt_frozen.mp4：取参考第2秒的一帧，保持8秒。是人工构造的不动负对照，不是该演员表现差。
- face_happy_reference.mp4 / face_happy_repeat.mp4：RAVDESS演员01、强烈开心、相同语句的两次独立表演，约3.67/3.60秒。
- face_surprise_reference.mp4 / face_surprise_repeat.mp4：同一演员强烈惊讶的两次独立表演，约3.40/3.53秒。
- 所有发布片段去掉音频并转为H.264/yuv420p MP4，最长边不超过960像素，便于网页回放。

当前7个文件的所需分支有效覆盖率均为100%；完整检测信息、配对输出见 validation.json。100%指模型在该片段的检测覆盖率，不是三维位置准确率。

## 来源和许可

### 动作视频

作者：Anna Shvets。原素材：Pexels “Woman Doing Squats”，编号4838220。

- 原页面：https://www.pexels.com/video/woman-doing-squats-4838220/
- 实际下载：TensorFlow官方 tfjs-models 仓库 `pose-detection/test_data/pose_squats.mp4`。
- 官方测试代码明确记录该视频的Pexels来源：https://github.com/tensorflow/tfjs-models/blob/master/pose-detection/src/blazepose_mediapipe/mediapipe_test.ts
- 适用媒体许可：Pexels License，https://www.pexels.com/license/ 。不能将仓库代码的Apache许可直接套给素材视频。
- 本包对原素材进行了裁剪、重编码；两份动作对照分别变速和冻结。素材人物不为本项目背书。

### 表情视频

原数据：Steven R. Livingstone 与 Frank A. Russo，The Ryerson Audio-Visual Database of Emotional Speech and Song (RAVDESS)，2018。

- 原数据与许可：https://zenodo.org/records/1188976
- DOI：https://doi.org/10.5281/zenodo.1188976
- 本次访问镜像：https://huggingface.co/datasets/mteb/RAVDESS_AV
- 许可：Creative Commons Attribution-NonCommercial-ShareAlike 4.0，CC BY-NC-SA 4.0，https://creativecommons.org/licenses/by-nc-sa/4.0/
- 原文件编号：01-01-03-02-01-01-01.mp4、01-01-03-02-01-02-01.mp4、01-01-08-02-01-01-01.mp4、01-01-08-02-01-02-01.mp4。
- 本包去掉音频、缩放与重编码；保留来源署名，表情片段的再分发与修改应遵循上述非商业与相同方式共享条款。

本包适合非商业课程测试。不要将整包宣称为CC0或无条件商用素材；两组视频许可不同。

## 复现

`scripts/prepare_dynamic_test_data.py` 可下载这五个来源文件并生成7个测试片段；下载会核对已记录的SHA-256。`manifest.json` 记录原文件、处理说明和输出校验值。
