# Git 仓库与本地资源

仓库根目录为项目目录 `3dcv`，默认分支为 `main`。初始提交保存当前可运行的项目快照，不重构或伪造开发历史。

## 版本控制范围

| 路径 | 纳入 Git | 说明 |
| --- | --- | --- |
| backend/app、backend/tests | 是 | 后端、推理适配、评分与测试 |
| frontend/src、frontend/tests | 是 | 界面、交互、浏览器测试 |
| pyproject.toml、uv.lock | 是 | Python 依赖及锁文件 |
| frontend/package.json、package-lock.json | 是 | 前端依赖及锁文件 |
| scripts | 是 | 模型准备、数据准备与本地启动 |
| models/models_manifest.json | 是 | 官方来源、版本、模型校验值 |
| test_data 的 README、manifest、validation JSON | 是 | 素材说明、来源、校验及已观察结果 |
| docs、README、THIRD_PARTY_NOTICES | 是 | 设计、实现、运行与第三方说明 |
| .venv、node_modules | 否 | 在本机安装的依赖 |
| models/*.task | 否 | 通过准备脚本下载的权重 |
| runtime | 否 | 用户上传、摄像头录制、任务、结果与截图 |
| test_data 中的视频、图片、Y4M、ZIP | 否 | 下载或生成的媒体，保持本地可用 |
| test_data/public_sources | 否 | 原始下载缓存 |
| frontend/dist、测试报告及工具缓存 | 否 | 可重新生成 |
| .env 与本机凭证文件 | 否 | 本地配置；示例文件可跟踪 |

忽略规则只影响版本控制，不删除磁盘文件。视频涉及不同许可，素材包应按 test_data/dynamic/README.md 单独附带署名和说明，不把整包媒体默认纳入源码仓库。模型与数据有校验清单和准备脚本，无需 Git LFS 即可复现当前工程。

## 从源码准备环境

需要 Python 3.12、uv、Node 22；生成测试片段和处理摄像头录制还需要系统 FFmpeg。

```bash
uv sync --group dev
npm --prefix frontend ci
uv run python scripts/prepare_models.py
uv run python scripts/prepare_test_data.py
uv run python scripts/prepare_dynamic_test_data.py
npm --prefix frontend run build
./scripts/start.sh
```

测试数据的许可证见对应 README；脚本下载失败时不要以来源不明的视频替换同名校验文件。

## 提交前检查

```bash
git status --short
uv run pytest -q
npm --prefix frontend run build
git diff --check
git diff --cached --stat
```

模型与样例准备完成后，可额外运行真实模型集成测试：

```bash
POSEPLAY_INTEGRATION=1 uv run pytest -q
```

服务启动后，在 frontend 中运行 `npx playwright test` 进行浏览器验证。Git 的忽略规则不能替代检查暂存内容；提交前确认没有录制、模型权重或本机私密配置。

## 日常分支与提交

```bash
git switch -c feat/your-change
# 修改并验证后，按需暂存具体文件
git add path/to/file
git diff --cached
git commit -m "feat: describe the change"
```

建议使用 feat、fix、docs、test、chore 等提交前缀。远程仓库地址由项目所有者提供；配置或推送远程应作为单独操作处理。
