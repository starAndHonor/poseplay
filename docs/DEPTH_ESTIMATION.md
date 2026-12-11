# 单目相对深度与动作评分

## 实现顺序

1. 固定 Depth Anything V2 Small 权重、可选依赖和模型输入输出约定，先验证单图真实推理。
2. 在 MediaPipe 采样帧上提取有前景约束的六点深度，加入稳健归一化、质量门槛和深度相似度。
3. 将深度评分接在原始 DTW 后，保留旧结果结构与原始分数，缓存浮点图与预览。
4. 接入回放、关节详情和三维联动，之后在独立实时线程尝试低频推理。
5. 验证真实模型、浏览器流程、兼容与降级，提供二维、三维、深度和融合四种实验结果的导出工具。

## 启用

需要 Python 3.12、uv 和 Node.js。摄像头最终录制转码与测试素材准备还需要 FFmpeg。

```bash
uv sync --locked --group dev --group depth
uv run --no-sync python scripts/prepare_models.py
uv run --no-sync python scripts/prepare_depth_model.py
npm --prefix frontend ci
npm --prefix frontend run build
uv run --no-sync uvicorn app.main:app --app-dir backend --host 127.0.0.1 --port 8000
```

打开 `http://127.0.0.1:8000/#analysis`，选择动作或综合模式，保持「启用深度辅助」勾选（默认开启，可手动关闭）。表情模式继续走原有管线。权重准备默认访问 Hugging Face，也可传入 `--host https://hf-mirror.com`，所有来源均须匹配清单中的 SHA-256。深度默认开启；API 省略 `depth` 时启用，传 `depth=false` 可关闭。资源不可用时回退原评分。

Linux 和 Windows 的锁文件默认选择 CPU 版 PyTorch。具备相应 NVIDIA 驱动时，可在同步环境后切换到官方 CUDA 12.8 版，再用 `uv run --no-sync` 运行。

```bash
uv pip install --reinstall-package torch --index https://download.pytorch.org/whl/cu128 "torch==2.8.0+cu128"
```

| 配置 | 默认 | 用途 |
| --- | --- | --- |
| `POSEPLAY_DEPTH_DEVICE` | `auto` | 优先 CUDA，其次 CPU，可显式指定 `cpu` 或 `cuda` |
| `POSEPLAY_DEPTH_INPUT` | 392 | 模型输入目标短边，允许 168–518，长边至多为该设置的两倍 |
| `POSEPLAY_DEPTH_THREADS` | 4 | PyTorch CPU 线程数 |
| `POSEPLAY_LIVE_DEPTH_HZ` | 4 | 实时深度目标频率，上限 5 Hz，设为 0 时仅在录制完成后分析 |
| `depth_weight` | 0.15 | 双视频和实时参考上传的 multipart 参数，范围 0–0.30 |

## 模型、数据和时间同步

项目只需要普通 RGB 摄像头。Depth Anything V2 Small 使用 DINOv2 ViT-S 特征和 DPT 解码器，从单张 RGB 图像估计稠密相对逆深度，数值越大表示越近。跨视频没有统一标尺，稠密图不能直接给出公制距离或完整三维重建。约 99 MB 的 Safetensors 权重由模型作者发布，采用 Apache-2.0。推理仅加载本地校验过的文件。版本、来源与 SHA-256 见 [模型清单](../models/depth_manifest.json) 和 [官方仓库](https://github.com/DepthAnything/Depth-Anything-V2)。

```text
RGB 视频采样 ── MediaPipe 关节 ── 原动作／表情／节奏／综合评分
      │             │                    │
      │             └─ 人体分割          └─ 原 DTW 路径
      └─ Small 浮点逆深度 ── 六点深度特征 ── 深度相似度 ── 实验融合动作分
                       └─ WebP 同步回放
```

深度和姿态使用同一源帧和采集时刻。离线沿用原有最高约 15 Hz 的采样。推理保持长宽比，调整模型输入到 14 像素倍数，再双三次插值恢复到传入图像尺寸。视频缓存长边限制为 480 像素。浮点图和时间戳写入压缩 `.npz`，预览单独编码为 WebP。Turbo 颜色映射只用于展示，使用该图第 2–98 百分位表示亮度范围。评分使用未做颜色映射的浮点图。结果 JSON 包含六点特征和预览索引，浏览器按需加载图片。清理本机记录会同时清理两类缓存。

按动作对齐时沿用 DTW 玩家时间映射，原速回放使用共同时间。深度图、三维骨架和关节详情按当前模式推进。浏览器根据所选帧索引切换图像，加载中显示当前时刻的空背景。差值和反馈由后端生成。镜像先在原图采样，再交换玩家左右肩、肘、腕，逆深度正方向保持一致。

## 人体采样与质量

将 MediaPipe 六点的二维归一化坐标映射到深度图。越界或置信度低于 0.5 的点记为缺失。方形邻域半径为肩宽约 4.5%，限制在 2–9 像素并裁剪到图像边缘。使用同一次 MediaPipe 推理的人像分割，仅保留掩码至少 0.65 的像素。前景占比低于 35% 或可用像素少于 5 个时记为缺失。局部中位数为原始深度，P90–P10 衡量局部深度突变。

设双肩深度均值为 `b`。上半身区域由可定位的关节外接框向外扩展约 20% 肩宽得到。尺度 `s` 取该区域前景深度与有效关节点两组 P90–P10 的较大值。以 `zᵢ = (dᵢ − b) / s` 消除质量门槛内的正仿射深度变化。任一肩缺失、尺度小于数值下限、或肩部波动达到尺度的 55% 时，整帧归一化不可用。其他点达到同样的突变门槛时仅丢弃该点。数值下限为 `max(10⁻⁶, 0.003|b|)`。

单点质量 `qᵢ = 关键点置信度 × min(前景占比 / 0.75, 1) × (1 − 0.65 × 局部波动 / (0.55s))`，是工程质量指标。相邻时间差不超过 0.30 秒且归一化变化小于 0.16 时，以 0.09 秒时间常数做一阶平滑。缺失、间隔或变化过大时使用当前观测，缺失值保持为 null。

## 深度相似度和融合

深度评分沿用原三维 DTW 帧对。每对至少需要四个双方均有效的关节，比较左腕相对左肩、右腕相对右肩以及左右腕的深度差。三项的相对权重为 1、1、2。参考深度差绝对值从 0.10 到 0.20 时，该关系的权重由零线性增至全权。观测权重再乘以关系两端在双方画面中的最低关节质量。

- 腕肩关系同时比较方向和前伸幅度。将模仿的深度差投影到参考方向并截断到非负，记作 `a`，参考差的绝对值记作 `r`。一致度为 `2 × min(r, a) / (r + a)`。
- 左右腕关系比较前后顺序。用相同方式取参考深度差的绝对值 `r`，沿参考方向取有符号的模仿深度差 `a`。一致度从 `a = 0.05` 时的 0 线性增加，到 `a = min(r, 0.15)` 时达到 1，并截断在 0–1。

独立深度分 `S_depth` 为各关系的一致度按观测权重取均值后乘以 100。同一参考时刻对应多个匹配时，先均分权重。覆盖率是路径上六点中的配对有效比例。质量 `Q_depth` 用观测权重之和除以参考关系的预计权重之和，分母至少取 1。覆盖率至少 55% 且质量至少 0.30，才输出独立深度分。

`λ_eff = λ₀ × Q_depth`，基础权重 `λ₀` 默认为 0.15。以原动作分 `B` 和动作完成度 `C` 计算 `B + λ_eff × (S_depth − 50) × C`，融合结果限制在 0–100 分。实时暂定分使用 `C = 1`。模型权重缺失、推理异常或观测不足时，融合分回退到原动作分。结果的 `scoring_version` 记录评分规则版本。

关节反馈要求最低质量达到 0.55，且归一化偏差达到 0.25。有效的腕、肘、肩可查看方向提示，臂段和左右手腕顺序反馈也遵守这两个门槛。前景不足、局部突变等情况下提供缺失原因。

## 实时设计

开启实验性实时深度时，先用低频参考样本估计设备耗时。去掉首帧后，P95 达到 300 ms 或参考有效样本不足时，实时保留常规跟练，最终录制仍可计算离线深度。更快的设备最多以 5 Hz 为目标，按参考和在线耗时下调。若连续三次推理达到 300 ms，当前实时会话停用深度。独立线程每次处理一个在途帧，模型忙时跳过当前候选。MediaPipe 和 WebSocket 无需等待深度推理。

参考匹配最多相差 0.25 秒。即时消息携带采集时间、实际参考时间、推理耗时与有效期，超过 0.35 秒失效。即时深度独立显示其来源时刻的暂定分数。WebSocket 仅传送摘要。最终分析以完整录制重新提取并运行 DTW。

## 实验复现

用 JSON 数组登记视频配对。每项必需 `reference`、`attempt`，可选 `id`、`scenario`、`mirror`、`split`、`label`、`rating`、`stability_group`。路径相对 JSON。 `label` 为 1（正确）或 0（有指定偏差），`rating` 为人工评分，跨拍摄距离的同动作可共用 `stability_group`。

```bash
uv run --no-sync python scripts/evaluate_depth.py runtime/depth-cases.json --output runtime/depth-evaluation.json
```

输出 A（纯二维坐标、同一几何评分规则和独立 DTW）、B（现有三维）、C（原三维 DTW 上的独立深度分）、D（0%、5%、10%、15%、20%、30% 候选融合）。JSON 附单帧中位和 P95、处理时间、过程 CPU 时间、CUDA 峰值分配显存及相邻关节深度变化 RMS。CSV 提供配对表。各数据划分分别在各自可评分样本与共同可评分样本上汇总 AUC、Spearman 和跨距离组内标准差。缺少所需标签时输出空值。

| 待采集对照 | 拍摄与人工标注 |
| --- | --- |
| 正确前伸、幅度不足、侧伸 | 同人正面固定机位，分别照参考和改变方向拍摄，记录正确与偏差 |
| 左右腕前后关系、交叉双臂 | 指定两腕的前后顺序并交换顺序复拍，记录是否完成 |
| 跨人、跨距离 | 同动作由多人在两个或三个距离完成，固定镜头与焦距，记录距离及人工评分 |
| 局部遮挡 | 对同一动作复拍短遮挡和长遮挡，记录关节、时间及可评分比例 |
| 正常速度、变速 | 保持方向和幅度，只改变速度，比较动作分和节奏分 |
| 静止波动 | 保持静止数秒，统计关节深度 RMS、覆盖率和丢失区间 |

建议按被摄人员分开调参与最终评价，且让评审在看不到算法分数时标注。分别报告覆盖率、共同可评分样本的区分能力和排序一致性、以及缺失的样本。融合的效果取决于动作、视角和两模型误差。单目预测在肢体重叠、反光、出画、运动模糊及机位变化时仍可能出错。

## 2026-12-09 实测

Windows、Python 3.12、PyTorch 2.8.0、Intel Core i9-14900HX（4 线程）。默认模型短边 392。以下为真实模型输出。静态对照是 MediaPipe 示例照片生成的重复帧，动态对照是既有真人深蹲素材的变速或冻结版本，均没有人工模仿评分。

| 配对 | A 二维 | B 三维 | C 深度 | D 15% 候选 | 深度覆盖 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 4 秒静态片段自比 | 100.0 | 100.0 | 100.00 | 100.00 | 82.5% |
| 8 秒真人动作与同片段 1.15 倍速 | 97.8 | 97.1 | 97.36 | 97.05 | 81.4% |
| 8 秒真人动作与冻结帧 | 1.4 | 5.4 | — | 5.40 | 0% |

CPU 单帧推理中位数为 264.0–361.9 ms，P95 为 373.4–497.9 ms。四段视频各自提取用时 24.65–47.19 秒，进程 CPU 时间为 60.67–144.39 秒。默认尺寸下此设备的 CPU 路径触发实时性能降级。将输入短边设为 224 时，真实摄像头协议测试收到可用深度分并通过有效期检查。相同设置下，浏览器测试的两段 4 秒视频在 30.75 秒内完成上传后的分析并写出缓存，双方单帧中位数为 136.91 和 118.23 ms。静态对照 CPU 归一化深度的相邻帧差 RMS 为 0.00466。

同机 RTX 4060 Laptop GPU（CUDA 12.8）在默认尺寸下，单帧中位数为 25.23–31.70 ms，P95 为 32.34–37.05 ms。四段视频各自提取用时 6.11–11.54 秒，首段包含冷启动。PyTorch 记录的峰值分配显存为 194–212 MiB，未计入驱动与图形桌面的用量。GPU 产生的实验分与表格经舍入后的值一致。真实 WebSocket 测试在 3.27 秒收到 12 个不同源帧的有效深度结果，约 3.7 Hz，目标为 4 Hz。这些深度推理的中位耗时为 31.95 ms。测试使用本地录制画面作为摄像头输入。

冻结对照的深度特征通过质量门槛时才参与独立评分。本次冻结帧的肩部或关节邻域质量不足，融合分回退到原动作分。当前样本无法估计人工一致性或判断融合是否提高准确度。

## 测试命令

```bash
POSEPLAY_INTEGRATION=1 POSEPLAY_DEPTH_INTEGRATION=1 uv run --no-sync pytest -q
POSEPLAY_DEPTH_LIVE_INTEGRATION=1 POSEPLAY_DEPTH_INPUT=224 uv run --no-sync pytest -q backend/tests/test_depth.py
cd frontend
POSEPLAY_DEPTH_INTEGRATION=1 npx playwright test
```

真实集成测试需要 `scripts/prepare_test_data.py` 生成的样例、两个 MediaPipe 模型和固定深度权重。浏览器测试另需启动启用深度的服务。Windows 可用 PowerShell 设置同名环境变量，使用 `CHROME_PATH` 指定浏览器。

本地全量验收中，CPU 在 224 输入、CUDA 在默认输入各通过 49 个后端用例，另核对了默认 CPU 的实时降级。前端通过 20 个 Playwright 用例和 TypeScript／Vite 生产构建。回放测试覆盖暂停、拖动、关键片段、DTW 切换和上一帧请求延迟。

## 变更文件

| 范围 | 新增 | 修改 |
| --- | --- | --- |
| 后端 | `backend/app/depth_estimation.py`、`depth_pipeline.py`、`depth_scoring.py`、`live_depth.py` | `backend/app/extraction.py`、`main.py`、`scoring.py`、`live.py` |
| 前端 | `frontend/src/analysis/DepthReview.tsx` | `frontend/src/App.tsx`、`LiveChallenge.tsx`、`ThreeComparison.tsx`、`pages/Analysis.tsx`、`analysis/VideoPanel.tsx`、`analysis/Results.tsx`、`analysis/types.ts`、`analysis/useAnalysis.ts`、`workspace.css` |
| 模型、工具和测试 | `models/depth_manifest.json`、`scripts/prepare_depth_model.py`、`scripts/evaluate_depth.py`、`backend/tests/test_depth.py`、`frontend/tests/depth.spec.ts` | `.gitignore`、`pyproject.toml`、`uv.lock` |
| 文档 | `docs/DEPTH_ESTIMATION.md` | `README.md`、`docs/3D_VISUALIZATION.md`、`THIRD_PARTY_NOTICES.md` |
