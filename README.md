<h1 align="center">Speedo</h1>
<p align="center">面向云端与本地语音识别（ASR）模型的本地双轨（Batch & Streaming）评估、统计显著性对比与听音诊断平台。</p>
<p align="center"><a href="docs/README.en.md">English</a></p>

## 这是什么

`speedo` 是一款纯本地运行（Local-First）、混合后端中立（Cloud API + Local Engine）的工业级语音识别评估与 Bad Case 诊断工作台，基于 **Bun + `bun:sqlite` (WAL) + React 19 + `@nocoo/basalt`** 构建：

- **多测试集分层分类与任意粒度运行**：`data/datasets/catalog.json` 统一纳管多个独立测试集（共享 `_audio_pool/` 硬链接零重复存储），内置 `slices.json` 八维分类索引，支持按 **整集 / 层级（`tier`） / 业务切片（`slice`） / 语种 / 现象标签 / 单条 `sampleId`** 任意粒度组合运行与同构对比锁定。
- **原始轨迹与离线计分彻底解耦**：运行期仅落盘微秒级单调时钟不可变 `Trace`（`.batch.json` / `.stream.jsonl`）；纯 TypeScript 双态（Normalized 声学轨 / Formatted 书面轨）计分引擎离线消费 Trace，修改正则词典或清洗真值后支持 **秒级全历史离线重算（Zero-Cost Rescore）**。
- **物理词边界锚定与防伪低延迟审计**：流式延迟统一锚定外部强制对齐生成的真实物理发声边界（`wordAlignments`），联合度量 `TTFT`、`WFC`、**`Stable Latency`（终稿前缀零回改锁定延迟）** 与双轨闪烁擦除率 `NE`。
- **统计显著性与听音闭环**：内置 2,000 次按说话人聚类的 Paired Bootstrap 检验（95% 置信区间），并在前端提供点击红绿错词即播 `±1.5s` 原声切片及流式时间轴逐帧重放器。

> 当前仓库已完成 **Milestone 1 MVP 内核与 Azure `MAI-Transcribe-2.5` 真实评测跑通**：已落地 `baseline-100-v1.0`（100 条）与 `smoke-v1.0`（16 条）多集管理、任意粒度选择器、`bun:sqlite` 双库、纯 TS 双态计分与 `8ms` 级离线重算；Milestone 2 Web 工作台按 `docs/01`–`03` 推进。

## 功能

- **已落地核心能力（Milestone 1 MVP）**：
  - 多测试集仓库（`data/datasets/catalog.json` + `_audio_pool/` 硬链接零拷贝）与 8 维 `DatasetRunSelector` 任意粒度筛选（整集 / 层级 / 一二级切片 / 语种 / 现象标签 / 单条 `sampleId`）。
  - 双轨物理隔离执行引擎（`BatchRunner` 并发池 + `StreamingRunner` 单调绝对时钟步进与 `2ms LoopLagProbe`）、标准 RIFF WAV 块解析与不可变 Trace 落盘。
  - 100% 纯 TS 双态正则化（`norm-ts-v1.0.0`）、后缀 DP 左贪心混合错误率 `MER` 池化计分、流式三维防作弊指标（`TTFT` / `WFC` / `Stable Latency` / 双轨 `NE`）、2,000 次说话人聚类 Paired Bootstrap 检验与毫秒级 `Zero-Cost Rescore`。
  - 纯 Entra ID（`az` 无密钥，支持 `sync-roso` 一键复用本机 `roso` 配置）的 Azure AI Foundry `MAI-Transcribe-2.5` 真实评测适配器与 `speedo` CLI。
- **规划中能力（Milestone 2–3）**：
  - 基于 `@nocoo/basalt` 的 MVVM 五大 Web 诊断视图（含点击错词即播 `±1.5s` 原声切片与流式时间轴重放器）、本地 Whisper / 流式 `MAI-2-Streaming` 适配器及 `roso` 真实会议录音导入。

## 使用

```sh
# 1. 安装工作区依赖与本地 Git 质量门禁（公司网按需加 BUN_CONFIG_REGISTRY 镜像环境变量）
bun install --frozen-lockfile
bun run hooks:install

# 2. 流式拉取 100 条五切片基线测试集与 16 条冒烟集（已落盘可跳过）
uv run scripts/seed_dataset.py --preset baseline-100

# 3. 同步本机 roso 的 Azure MAI (az 无密钥) 配置并运行任意粒度真实评测与零成本重算
bun run speedo -- sync-roso
bun run speedo -- run --provider azure-mai-2.5 --dataset smoke-v1.0 --mode batch --concurrency 3
bun run speedo -- rescore --all
```

## 开发

- 所有本地数据库（`data/app.sqlite` `0600`、`data/eval.sqlite` WAL）、数据集音频、运行 Trace 与 `.env` 均存放在仓内 `data/` 与 `.env` 中，由 `.gitignore` 严格排除，绝不提交 Git。
- 开源推理引擎、本地对齐工具与模型权重统一部署于仓外 `~/workspace/references/`，保持代码仓纯净轻量。
- Milestone 2 启动本地 Web 工作台后，统一通过 Caddy 开发域名 `https://speedo.dev.hexly.ai`（映射 `127.0.0.1:7069`，Daemon `127.0.0.1:37069`）访问。

## 测试

遵循 `system1-quality` 12 槽位质量体系（Milestone 1–2 逐步激活强制门禁）：

- **静态校验**：`bun run check` 执行 `Biome`（0 warning）与 `tsc --noEmit`（本地 `pre-commit` 强制拦截）。
- **分层隔离测试**：`bun run test:unit` 覆盖 RIFF 解析、纯 TS 双态正则化、MER 对齐、流式延迟、Bootstrap 与任意粒度选择器；`bun run test:integration` 在 `mkdtempSync` 临时目录完整验证双轨 Trace 落盘与保留 `audit_tag` 的 `Zero-Cost Rescore`。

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
