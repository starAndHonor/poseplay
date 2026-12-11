# PosePlay 动作与表情模仿评分

普通电脑上的本地三维视觉课程项目。上传参考视频和模仿视频，复用 MediaPipe 官方预训练模型提取三维人体关节点、表情系数与头部姿态，通过受约束 DTW 生成动作、表情、节奏和综合相似度分数。

支持双视频分析、摄像头实时跟练、三维骨架与面部点云对比，以及同步回放。普通 RGB 摄像头即可使用，无需 RGBD 设备或自行训练模型。

- **动作与表情评分**：复用 MediaPipe 预训练模型，结合三维几何、表情系数与受约束 DTW。
- **实时稳定展示**：使用 OneEuroFilter 与四元数平滑，展示处理与评分数据保持独立。
- **可选深度辅助**：Depth Anything V2 Small 提供相对深度比较；默认开启，实验融合分单独显示。

## 系统总览 / System overview

![PosePlay 动作与表情模仿评估方法总览](docs/figures/poseplay_method_overview.png)

[方法主图 PNG](docs/figures/poseplay_method_overview.png) · [中英文图注](docs/figures/poseplay_method_overview_captions.md) · [生成提示词](docs/figures/poseplay_method_overview_prompt.txt)

图中上方展示 RGB 输入、共享模型、三维数据与评分；下方分别展示实时稳定显示和可选深度辅助。**人物、关键点、深度图、滤波曲线及评分条均为生成的示意，不是实验结果。**

<details>
<summary>展开中英文论文图注</summary>

**中文图注。** PosePlay 动作与面部表情模仿评估方法总览。(a) 输入参考视频和模仿视频或摄像头画面，示例展示相近的上肢姿态与不同强度的微笑。(b) 使用冻结的 MediaPipe Tasks 模型提取人体与面部数据。(c) 人体模型输出 33 个关键点，当前动作评分采用双肩、双肘与双腕；面部模型输出 478 个关键点、表情系数与头部旋转。(d) 经归一化、质量掩码和镜像处理，实时模式计算暂定分；录制结束后，对完整序列执行受约束 DTW，并结合节奏和完成度得到原始最终成绩。(e) 仅在实时展示分支中使用基于时间戳的 OneEuroFilter、四元数平滑及缺失观测重置，不改变评分输入。(f) 默认开启的深度辅助采用 Depth Anything V2 Small 估计相对逆深度，经前景约束采样与肩部基准归一化获得深度相似度，再按观测质量输出单独的实验融合动作分；深度不可用时回退原动作分，不覆盖原始综合成绩。三维数据均为单目估计，图中人物、关键点、深度图、滤波曲线和评分条均为方法示意，并非实验测量结果。

**English caption.** Overview of PosePlay for action and facial-expression imitation assessment. (a) Reference and player RGB videos or webcam frames illustrate similar upper-body poses with different smile intensities. (b) Frozen MediaPipe Tasks models provide body and facial observations. (c) The body estimator outputs 33 landmarks, with shoulders, elbows and wrists used for action scoring; the face estimator outputs 478 landmarks, blendshape coefficients and head rotation. (d) Normalization, quality masking and the selected mirror convention precede provisional live comparison and final full-sequence constrained DTW assessment with timing and completion terms. (e) Timestamp-aware One Euro filtering, quaternion smoothing and resets on missing observations stabilize live visualization only, without changing scoring inputs. (f) Optional depth assistance, enabled by default, uses Depth Anything V2 Small relative inverse-depth maps, foreground-constrained joint sampling and shoulder-relative normalization. Quality-weighted fusion produces a separate auxiliary action score and falls back to the original action score when unavailable; the original overall score is preserved. All 3D data are monocular estimates. People, landmarks, depth maps, filter traces and score bars are illustrative, not experimental measurements.

</details>

主图中的 “OFF by default” 是生成时的旧默认设置；当前功能默认开启，以本节和深度辅助说明为准。

构图参考 [BlazePose GHUM Holistic 的 Fig. 1](https://arxiv.org/pdf/2206.11678)，以本项目实际实现重绘。上方为原始评分流程，下方分别展示仅影响实时几何显示的稳定层，以及默认开启、单独输出融合动作分的深度辅助。

## 技术难点与解决方案

对应的研究问题、对照方案和实验待办见 [exp_todo.md](exp_todo.md)。

### 难点一：实时三维姿态的稳定性与响应速度权衡

> 本项目的一个核心难点是实时三维姿态展示中的抖动与延迟权衡。我们通过基于时间戳的自适应滤波、四元数旋转平滑和缺失观测重置机制改善展示稳定性，同时保持评分数据独立。该方法能够抑制噪声，但不能纠正单目模型本身的深度误判。

### 难点二：单目相对深度的跨视频比较与可靠融合

> 本项目的另一个核心难点是不同视频中的单目深度缺乏统一尺度，无法直接用于动作比较。我们通过人体前景约束、关节邻域稳健采样和肩部基准归一化提取相对深度特征，沿用动作时间对齐结果进行比较，并根据观测质量控制融合权重。深度不可用时回退原评分。该方法为动作前后关系提供了补充信息，但融合评分是否优于原方法，仍需通过人工标注实验验证。

## 启动

以下命令按 Linux 环境说明，需要 Python 3.12、Node 22，推荐使用 uv。实时录制和测试素材生成需要系统 FFmpeg。已经完成环境安装、模型准备及前端构建时，直接运行：

```bash
./scripts/start.sh
```

浏览器打开 [本地工作台](http://127.0.0.1:8000)。Ctrl+C 关闭服务。不要同时启动多个后端实例共享同一个 runtime 目录。

首次安装或在其他电脑准备环境：

```bash
uv sync --locked --group dev --group depth
npm --prefix frontend ci
uv run --no-sync python scripts/prepare_models.py
uv run --no-sync python scripts/prepare_depth_model.py
npm --prefix frontend run build
./scripts/start.sh
```

模型准备脚本仅在缺文件时下载；已有模型必须匹配清单 SHA-256。完成准备后可离线运行。平台为目前测试过的 Linux，尚未生成 Windows 可执行包。

## 使用

1. 选择两段各 3–15 秒、每段不超过 100 MB 的视频。
2. 选择动作、表情或综合模式。动作评分当前仅评估双肩、肘和手腕；综合模式应同时拍清上半身与脸部。
3. 同侧模仿为默认；如需左右相反跟练，在分析前勾选镜像规则。
4. 开始评分，等待本地模型提取与时间对齐。查看分项成绩、覆盖率、时间线、关键片段和同步回放；可下载完整 JSON。
5. 通过“历史记录”页面恢复结果或清理视频，包括失败的分析。任务与资源保存在 `runtime/`，重启后进行中的任务标为已中断。

建议使用 H.264 MP4 或 WebM。其他格式可能能分析但浏览器无法播放；当前不提供自动转码或裁剪。拍摄须单人、固定正面机位，双肩、肘、手腕可见，面部宽度至少约 60 像素。各必需分支覆盖率低于80%、首尾不可见或连续遮挡超过0.2秒会拒绝评分，界面显示具体原因，不给缺失分支编造分数。

## 摄像头实时跟练

1. 进入“实时跟练”页面，上传一段3–15秒参考视频并选择动作、表情或综合模式。
2. 等待参考分析完成，点击“开启摄像头”，允许浏览器访问。只使用摄像头，不请求麦克风。
3. 调整取景，使上半身和面部清晰，点击“开始实时跟练”。实时模型就绪并倒计时三秒后，参考播放与录制开始。
4. 界面持续更新动作分、表情分和即时相似度，显示检测提示和推理耗时。没有检测到的分支显示“—”，不伪造总分。摄像头预览默认镜像，评分仍使用原始画面；需要左右互换模仿时勾选“镜像跟练”。
5. 参考播放结束后自动停止摄像头、提交完整录制，再用原有三维特征、完整 DTW、节奏和完成度计算最终成绩，支持回放与下载。

实时分是当前参考时间附近采样帧的姿态相似度，不是最终分；不包含完整节奏或动态完成度，分数变化属正常。服务器和浏览器保持单帧在途，目标最多每100ms发一帧，实际更新速度取决于CPU与模型耗时；没有承诺固定帧率。图像只发送到本机服务，短暂实时JPEG帧不单独落盘；完整录制用于最终评分，保存在本机历史中，可清理。

“中止挑战”会丢弃未完成录制；切换挑战方式、页面卸载、进入后台、摄像头断开或实时连接断开都会停止摄像头。参考分析途中切换会取消并清理后台参考任务。刷新页面不会恢复尚未完成的实时录制，需要重新开始。

推荐桌面 Chrome/Edge，摄像头权限需要 localhost 或 HTTPS 安全上下文。某些内置浏览器不支持摄像头或 MediaRecorder，可改用桌面浏览器打开同一地址。最终录制的 WebM 自动用系统 FFmpeg 转为 H.264 MP4，以补齐浏览器录制常见的缺失时长；实时模式需要FFmpeg。

## 三维对比舞台与实时稳定显示

上传分析结果和摄像头实时跟练共用 Three.js 舞台，复用现有 MediaPipe 模型，无需额外训练或下载人体网格模型。

| 功能 | 使用方式 |
| --- | --- |
| 双人三维骨架 | 青绿表示参考，橙色表示玩家；展示肩、肘、腕，并显示左右肘角和角度差 |
| 面部点云与表情 | 切换“面部点云”查看 478 个面部关键点；下方比较八个实际表情评分通道，骨架视图另显示头部方向轴 |
| 空间对比 | 支持并排／重叠、正面／侧面／斜视、拖动旋转、滚轮缩放和复位；窄屏自动调整取景 |
| 同步回放 | 结果页播放、暂停、拖动进度或点击时间线时，视频与三维帧同步；“按动作对齐”使用现有 DTW 对应关系 |
| 实时稳定显示 | 实时舞台默认开启“稳定显示”，可取消勾选以比较原始显示；上传回放保持原始采样，不继承实时滤波历史 |

OneEuroFilter 按源帧时间戳平滑三维点，头部旋转使用自适应四元数球面插值。参考和玩家分别维护状态；缺失点立即隐藏并清除其历史，锚点无效时隐藏整组，时间回退、间隔超过 0.75 秒或重新挑战时重置。**稳定显示只作用于三维几何，评分、角度、表情数值及二维骨架均保留原有数据。**

人体与面部使用独立尺度，坐标转换和镜像只在约定的位置执行，避免重复翻转。三维坐标仍为单目估计，滤波不能纠正错误深度。老记录缺少三维数据时保留视频与二维骨架，可重新分析生成新数据；WebGL 不可用时保留二维流程。实现、坐标约定、滤波参数与接口版本见 [三维展示说明](docs/3D_VISUALIZATION.md)，算法来源与许可见 [第三方说明](THIRD_PARTY_NOTICES.md)。

## 可选深度辅助（实验功能，默认开启）

**双视频分析与实时跟练的深度辅助均默认开启**，可取消勾选关闭；API 省略 `depth` 时默认开启，传 `depth=false` 时关闭。纯表情模式不运行深度分支。实际深度推理需要可选依赖和本地权重；未准备资源、模型异常或质量不足时仍回退原评分。

若已有环境尚未准备深度资源，运行以下命令。动作或综合模式的「启用深度辅助」与实时模式的「实验性深度辅助」默认勾选，可手动关闭。

```bash
uv sync --locked --group dev --group depth
uv run --no-sync python scripts/prepare_depth_model.py
```

开启后会额外输出独立深度分与实验融合动作分，**不覆盖原始动作分、综合分或原 DTW 时间线**。融合基础权重默认 15%，实际权重按深度质量降低；模型缺失、推理异常或质量不足时回退原动作分。纯表情模式不启用深度。

结果页可并排查看单目相对深度图，点选肩、肘、腕对照双方深度、误差与动作提示。原始动作分、深度相似度和实验融合动作分分别显示。实时跟练另设开关，设备延迟过高时在录制结束后进行完整离线深度分析。小型模型估计的是相对远近，跨画面颜色没有共同的距离标尺。详见 [深度算法、CPU/CUDA 配置及实验复现](docs/DEPTH_ESTIMATION.md)。

## 课程实验结果

| 实验 | 结果 |
| --- | --- |
| **RQ1 · 三维姿态稳定性** | 两人保持姿势时，开启稳定显示后，手腕平均 RMS 从 **0.0279** 降到 **0.0202**，波动减少 **27.74%**。快速抬手的平均峰值滞后为 **150 ms**。 |
| **RQ2 · 深度辅助动作评分** | 两种评分下，四组正确动作得分均高于错误动作。加入深度辅助后，平均分差从 **24.60 分**增至 **26.28 分**。 |

完整分组数据、评估方法和评分公式见 [实验结果](docs/experiments/experiment_results.md)。

## 测试数据与验证

系统 FFmpeg 可用时生成静态管线样例：

```bash
uv run python scripts/prepare_test_data.py
```

`test_data/pose.mp4` 用动作模式；`portrait.mp4` 用表情模式；`business-person.mp4` 用综合模式。把同一个片段分别选入参考与模仿栏，可以检查模型、上传、评分和回放全链路。**它们只是官方测试照片生成的四秒重复帧视频，不是实际模仿数据；接近100分的自比较结果不能证明评分准确。** 数据来源和边界见 [测试数据说明](test_data/README.md) 与 [第三方来源](THIRD_PARTY_NOTICES.md)。

```bash
# 几何、遮挡、镜像、对齐、上传限额、队列、持久化测试
uv run pytest -q

# 三种模式都运行真实预训练模型和实际 multipart 上传
POSEPLAY_INTEGRATION=1 uv run pytest -q

# 滤波／坐标单元测试及浏览器测试：先运行服务，在 frontend 目录执行
cd frontend
npx playwright test
```

浏览器测试默认使用本机 `/opt/google/chrome/chrome`；其他环境设置 `CHROME_PATH` 指定浏览器，或安装 Playwright Chromium 后调整配置。测试包括真实综合上传、播放、刷新恢复、清理、移动端溢出、损坏视频错误，以及 Chrome 模拟摄像头的真实实时推理、录制最终评分、权限拒绝和资源释放。模拟摄像头使用静态测试图像生成的 camera.y4m，不会打开物理摄像头。浏览器截图保存在 `runtime/screenshots/`。

<details>
<summary>验证记录与测试范围</summary>

三维与实时稳定功能验证（2026-12-05）：真实模型后端测试 38 项通过；前端测试 18 项通过（8 项滤波／坐标单元测试、10 项浏览器流程测试）；生产构建通过。覆盖稳定显示切换、时间戳重置、丢点恢复、旋转矩阵有效性、上传三维交互、实时录制评分、回放和无障碍检查。合成抖动测试不作为真人姿态精度或评分准确率的证据。

深度分支合并验收（2026-12-10）：后端 47 项通过、3 项真实深度测试跳过；前端 19 项通过、1 项真实深度回放测试跳过；生产构建通过。本机尚未准备可选深度权重，未复测真实深度推理。验收区分默认流程与可选深度模型：默认流程检查上传／实时开关与 API 当时均为关闭状态（2026-12-11 起改为默认开启），验证已有分析、录制、三维回放和降级；真实深度权重相关测试需要另外准备可选资源。分支作者的 CPU／CUDA 实测记录见 [深度实验说明](docs/DEPTH_ESTIMATION.md#2026-12-09-实测)，不代表当前机器已复现，也不证明融合评分更准确。

</details>

## 真实动态测试视频

除静态冒烟样例外，项目还提供真实动作与表情素材的准备脚本：

```bash
uv run python scripts/prepare_dynamic_test_data.py
```

生成7个测试文件：真人动作参考、变速与冻结对照，以及RAVDESS演员的开心/惊讶各两次表演。按 [配对说明](test_data/dynamic/README.md) 选择动作或表情模式；素材来源、不同许可与观察分数都在说明中，不作为人工标注的评分标准。

## 仓库与本地文件

源码、依赖锁文件、设计文档、模型与测试数据清单纳入版本控制；环境目录、权重、视频、录制、构建和缓存由 `.gitignore` 排除，磁盘上的现有文件保留。新检出的源码需要按首次安装步骤准备资源。详见 [Git 工作说明](docs/GIT_WORKFLOW.md)。

## 系统架构

架构参见上方[方法主图](docs/figures/poseplay_method_overview.png)：共享预训练模型提取观测，原评分与三维展示分别处理；深度辅助默认开启，沿用原 DTW 对齐但不覆盖原成绩。详细坐标与滤波说明见 [三维展示说明](docs/3D_VISUALIZATION.md)，深度采样、质量门槛及融合策略见 [深度算法说明](docs/DEPTH_ESTIMATION.md)。

## 实现结构

- `backend/app/extraction.py`：独立视频跟踪状态、解码、时间戳采样、模型与质量数据。
- `backend/app/live.py`：参考准备、可取消清理、WebSocket串行推理、录制WebM规范化。
- `backend/app/visualization.py`：三维展示数据、质量掩码、镜像、源帧时间戳和坐标约定。
- `frontend/src/ThreeComparison.tsx`：共用三维舞台、骨架／面部切换、视角与表情差异展示。
- `frontend/src/visualFilters.ts`：坐标转换、展示归一化、OneEuroFilter 与四元数平滑。
- `frontend/src/LiveChallenge.tsx`：摄像头权限、倒计时、背压发送、即时分数、录制和资源生命周期。
- `backend/app/scoring.py`：三维几何、左右镜像、质量拒绝、短缺失惩罚、DTW、完成度和评分。
- `backend/app/main.py`：multipart 上传、解析前请求限额、最多三项活动任务、单 worker、持久化与媒体范围请求。
- `frontend/src/App.tsx`、`ui/AppShell.tsx`：工作台、分析、实时跟练和历史页面的组装与导航，以及主题设置。
- `frontend/src/analysis/useAnalysis.ts`：任务提交、进度轮询、历史恢复和同步回放状态。
- `frontend/src/pages/`、`analysis/Results.tsx`：页面布局、分项成绩、相似度曲线和结果回看。
- `backend/app/depth_estimation.py`、`depth_pipeline.py`：可选深度模型加载、关节采样和缓存。
- `backend/app/depth_scoring.py`、`live_depth.py`：相对深度评分、实验融合和低频实时深度。
- `frontend/src/analysis/DepthReview.tsx`：深度图联动、关节详情和误差提示。
- `models/models_manifest.json`、`models/depth_manifest.json`：MediaPipe 与可选深度模型的固定版本、来源和校验值。
- `uv.lock` 与 `frontend/package-lock.json`：环境锁文件。

本次直接复用 MediaPipe Tasks SDK 和预训练模型；模型初始化遵循官方示例。评分与工作台为本项目实现，未复制许可不明确的第三方学生项目。开源参考与复用边界见 [第三方说明](THIRD_PARTY_NOTICES.md)。

## 分数含义与当前限制

三维坐标是单目估计，面部系数不是情绪标签。上半身采用肩中心与片段中位肩宽归一化，不要求髋部入镜；角度与骨方向在三维空间比较，保留深度分量，固定正面机位是前提。表情只比较张嘴、微笑、眨眼、抬眉八个通道；活跃通道由参考变化/均值选取。头部姿态比较相机坐标中的旋转。

动作分由角度50%、骨方向35%、末端位置15%构成。时间对齐限制在归一化时长20%的带宽，最多连续3个非对角步，固定起终点。综合分为动作55%、表情25%、头部5%、节奏15%；检测不足时不调整权重凑总分。动态完成度目前比较幅度，尚无事件次数检测，不能保证防止重复动作刷分。时间线不含完成度和节奏扣分，可能高于总分。

当前分数是未做人工一致性校准的游戏相似度。还没有用真实高/中/低质量模仿视频评估排序或准确率。尚未实现：SQLite挑战库、任意格式自动转码、取消普通双视频分析任务、原生可执行打包。实时参考任务支持取消，WebM录制支持转码。上传分析采用单后台线程，实时会话另用独立串行线程（最多一个实时会话）；原生模型崩溃不会与API进程隔离；本机服务仅绑定127.0.0.1。最多三项任务排队，数据由用户清理。

完整设计：[设计文档](docs/superpowers/specs/2026-12-04-poseplay-design.md)。本里程碑实施范围和调整：[实施计划](docs/superpowers/plans/2026-12-04-two-video-pipeline.md)。
