<h1 align="center">Speedo</h1>
<p align="center">面向云端与本地语音识别（ASR）模型的本地双轨（Batch & Streaming）评估、统计显著性对比与听音诊断平台。</p>
<p align="center"><a href="docs/README.en.md">English</a></p>

## 这是什么

`speedo` 是一款纯本地运行（Local-First）、混合后端中立（Cloud API + Local Engine）的工业级语音识别评估与 Bad Case 诊断工作台，基于 **Bun + `bun:sqlite` (WAL) + React 19 + `@nocoo/basalt`** 构建：

- **多测试集分层分类与任意粒度运行**：`data/datasets/catalog.json` 统一纳管多个独立测试集（共享 `_audio_pool/` 硬链接零重复存储），内置 `slices.json` 八维分类索引，支持按 **整集 / 层级（`tier`） / 业务切片（`slice`） / 语种 / 现象标签 / 单条 `sampleId`** 任意粒度组合运行与同构对比锁定。
- **原始轨迹与离线计分彻底解耦**：运行期仅落盘微秒级单调时钟不可变 `Trace`（`.batch.json` / `.stream.jsonl`）；纯 TypeScript 双态（Normalized 声学轨 / Formatted 书面轨）计分引擎离线消费 Trace，修改正则词典或清洗真值后支持 **秒级全历史离线重算（Zero-Cost Rescore）**。
- **物理词边界锚定与防伪低延迟审计**：流式延迟统一锚定外部强制对齐生成的真实物理发声边界（`wordAlignments`），联合度量 `TTFT`、`WFC`、**`Stable Latency`（终稿前缀零回改锁定延迟）** 与双轨闪烁擦除率 `NE`。
- **统计显著性与听音闭环**：内置 2,000 次按说话人聚类的 Paired Bootstrap 检验（95% 置信区间），并在前端提供点击红绿错词即播 `±1.5s` 原声切片及流式时间轴逐帧重放器。

> 当前仓库处于 **架构设计定稿阶段**：核心工程规范、接口契约、SQLite 全量 Schema、计分数学口径与三阶段实施路线图已固化于 `docs/01`–`03`，即将推进 Milestone 1 内核与 CLI 实现。

## 功能

- **规划中核心能力（见编号设计文档 `01`–`03`）**：
  - **Milestone 1（内核、标杆 Adapter 与 CLI）**：Bun Monorepo 骨架、`data/` 本地双 SQLite 存储（Git 忽略）、标准 RIFF WAV 解析、纯 TS 双态正则化与混合错误率 `MER` 池化计分、流式三维延迟与 Bootstrap 检验、Azure AI Foundry 无密钥双擎（`MAI-Transcribe-2.5` + `MAI-Transcribe-2-Streaming`）与本地 Whisper（`mlx-whisper` / `faster-whisper` / `whisper.cpp`，显式声明非流式）适配器及 `tier0_smoke` 建库 CLI。
  - **Milestone 2（Web 诊断工作台与门禁）**：基于 `@nocoo/basalt` 的 MVVM 五大视图（双轨总榜与帕累托图、双模型显著性对比台、Bad Case 听音与流式时间轴重放室、运行调度与一键 Rescore 中心、模型设置页）及 `system1-quality` 全槽位自动化门禁。
  - **Milestone 3（离线强制对齐与黄金集定榜）**：联动 `~/workspace/references/` 本地强制对齐工具与 `roso` 真实会议录音导入管线，构建 250+ 条 `tier1_golden` 回归集并完成盲听洗库定榜。

## 使用

本地开源流式种子建库脚本现已就绪，可一键生成 100 条基线集与 16 条冒烟集；Milestone 1 落地后通过 Bun 执行任意粒度评测与离线重算：

```sh
# 1. 一键流式拉取并校验 100 条五切片基线测试集（baseline-100-v1.0）与 16 条冒烟集（smoke-v1.0）
uv run scripts/seed_dataset.py --preset baseline-100

# 2. Milestone 1+：安装依赖并按任意粒度（全集 / 层级 / 切片 / 单条样本）运行评测与离线重算
bun install --frozen-lockfile
bun run speedo -- run --provider azure-mai-2.5-batch --dataset baseline-100-v1.0 --slice zhen_codeswitch --mode batch
bun run speedo -- rescore --all
```

## 开发

- 所有本地数据库（`data/app.sqlite`、`data/eval.sqlite`）、数据集音频、运行 Trace 与 `.env` 均存放在仓内 `data/` 与 `.env` 中，由 `.gitignore` 严格排除，绝不提交 Git。
- 开源推理引擎、本地对齐工具与模型权重统一部署于仓外 `~/workspace/references/`，保持代码仓纯净轻量。
- Milestone 2 启动本地 Web 工作台后，统一通过 Caddy 开发域名 `https://speedo.dev.hexly.ai`（映射 `127.0.0.1:7068`，Daemon `127.0.0.1:37068`）访问。

## 测试

遵循 `system1-quality` 12 槽位质量体系（Milestone 1–2 逐步激活强制门禁）：

- **静态校验**：当前文档阶段运行 `git diff --check`；代码阶段运行 `Biome`（0 warning）与 `tsc --noEmit`。
- **分层隔离测试**：`L1 Unit` 覆盖纯 TS 计分内核与 ViewModel 状态机（`v8` `>= 90% lines / 85% branches`，零 DOM 依赖）；`L3 Integration` 在 `mkdtempSync` 临时目录与动态端口 `0` 验证完整双轨落盘与 Rescore；`L4 E2E` 使用单一 Desktop Chromium 在隔离端口 `27068` 验证核心交互旅程。

## 技术栈

- **运行时与存储**：Bun (`>= 1.4`) · TypeScript (Strict Mode) · `bun:sqlite` (WAL Mode) · Biome
- **前端工作台**：React 19 · Vite · Tailwind CSS v4 · `@nocoo/basalt` (`>= 3.6.3`) · Recharts · Web Audio API
- **模型与资产管线**：Azure AI Foundry (`@azure/identity` Entra ID 无密钥 MAI 双擎) · 本地 Whisper HTTP 服务 · `ffmpeg`

## 文档

- [01 · 总体架构、分层契约与本地存储设计](docs/01-architecture.md)
- [02 · 混合模型适配、双轨执行引擎与双态计分规范](docs/02-providers-harness-and-scoring.md)
- [03 · 测试资产建库管线、12 槽位质量门禁与实施路线图](docs/03-dataset-pipeline-quality-and-roadmap.md)
- [项目 AI 协作契约（AGENTS.md）](AGENTS.md)
- [事故复盘记录（Retrospective.md）](Retrospective.md)

## 许可证

基于 [MIT License](LICENSE) 开源。
