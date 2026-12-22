<p align="center">
  <img src="assets/brand/icon-rounded.png" width="128" height="128" alt="Speedo" />
</p>
<h1 align="center">Speedo</h1>
<p align="center">面向云端与本地语音识别（ASR）模型的本地双轨（Batch & Streaming）评估、统计显著性对比与听音诊断平台。</p>
<p align="center"><a href="docs/README.en.md">English</a></p>

## 这是什么

`speedo` 是一款纯本地运行（Local-First）、混合后端中立（Cloud API + Local Engine）的工业级语音识别评估与 Bad Case 诊断工作台，基于 **Bun + `bun:sqlite` (WAL) + React 19 + `@nocoo/basalt`** 构建：

- **内置 + 外置多源测试集与任意粒度运行**：`suites/` 内置开源 `smoke-v1.0` 与 `baseline-100-v1.0`；支持在界面或 CLI 挂载任意本地评测集仓库（如私有 `teams-eval-cases`），通过 `catalog.json` 与 `slices.json` 八维分类索引实现按 **整集 / 层级（`tier`） / 业务切片（`slice`） / 语种 / 现象标签 / 单条 `sampleId`** 任意粒度组合运行与同构对比锁定。
- **原始轨迹与离线计分彻底解耦**：运行期仅落盘微秒级单调时钟不可变 `Trace`（`.batch.json` / `.stream.jsonl`）；纯 TypeScript 双态（Normalized 声学轨 / Formatted 书面轨）计分引擎离线消费 Trace，修改正则词典或清洗真值后支持 **秒级全历史离线重算（Zero-Cost Rescore）**。
- **物理词边界锚定与防伪低延迟审计**：流式延迟统一锚定外部强制对齐生成的真实物理发声边界（`wordAlignments`），联合度量 `TTFT`、`WFC`、**`Stable Latency`（终稿前缀零回改锁定延迟）** 与双轨闪烁擦除率 `NE`。
- **统计显著性与听音闭环**：内置 2,000 次按说话人聚类的 Paired Bootstrap 检验（95% 置信区间），并在前端提供点击红绿错词即播 `±1.5s` 原声切片及流式时间轴逐帧重放器。

> 当前仓库已完成 **Milestone 1–2 全链路落地**：包含本地 100 条基线数据集、Azure `MAI-Transcribe-2.5`（Batch）+ `MAI-Transcribe-2-Streaming`（Realtime WS）双擎真实评测、`@nocoo/basalt` 六大工作区 Web 诊断台、以及本机 **Magpie `group/workflow`** AI 评审归档。

## 功能

- **已落地核心能力（Milestone 1–2）**：
  - **层级化 Cases Explorer（只读）**：基于内置 `suites/` 与外挂多源 `catalog.json` 浏览 `tier` / `slice` / `subslice` / 语种，支持 `HTTP 206 Range` 整句播放与点击词界试听；外置目录可在 **Suites → 数据集目录** 或 CLI 实时挂载切换。
  - **Model Hub & 交互式 Playground**：支持内置 Case、上传 WAV、浏览器麦克风（纯 TS 转码 16kHz Mono PCM16）三类输入，多模型同台对比并自动持久化全部试跑会话。
  - **Live & Runs 单任务 / `EvalGroup` 实验组**：任意粒度 `DatasetRunSelector` 调度单次或串行实验组，SSE 实时推流逐句 Diff、`LoopLagProbe` 健康监控与 `8ms` 级纯 TS `Zero-Cost Rescore`。
  - **Replay & Compare · Bad Case Studio**：Pareto 效率前沿、2,000 次说话人聚类 Paired Bootstrap 95% CI、点词秒播 `±1.5s` 原声切片、流式 `.stream.jsonl` 时间轴逐帧回放器，以及 4 桶故障聚类与可保留打标。
  - **Magpie `group/workflow` AI 评估中心**：对接本机 `http://127.0.0.1:3425/v1` 对单次 Run 或整组 Group 给出结构化结论与样本引用并永久落盘回放。
- **规划中能力（Milestone 3）**：
  - `roso` 真实多轨会议录音一键导入及自动化基准扩展。

## 使用

```sh
# 1. 安装工作区依赖与本地 Git 质量门禁（公司网按需加 BUN_CONFIG_REGISTRY 镜像环境变量）
bun install --frozen-lockfile
bun run hooks:install

# 2. 挂载外置私有评测集目录（可选；smoke-v1.0 与 baseline-100-v1.0 已随仓内置于 suites/）
bun run speedo -- sources add /path/to/teams-eval-cases --label "Teams Eval Cases"

# 3. 同步 roso 的 Larky MAI / Magpie 配置（存入 ~/.speedo/app.sqlite），启动本地 Web 工作台 (https://speedo.dev.hexly.ai)
bun run speedo -- sync-roso
bun run start   # 单进程生产模式（低内存，直接监听 :7069 托管静态产物 + API）
# bun run dev   # 开发热更新模式（Vite :7069 + watch daemon :37069）

# 4. 或通过 CLI 直接运行 Batch / Streaming 评测与离线重算
bun run speedo -- run --provider azure-mai-2-stream --dataset smoke-v1.0 --mode streaming
bun run speedo -- rescore --all
```

## 开发

- 仓库无 `./data/` 目录：开源内置集（`suites/smoke-v1.0`、`suites/baseline-100-v1.0`）随仓入库；私有集独立托管于外置 Git 仓并按需挂载；运行态数据库（`~/.speedo/app.sqlite` `0600`、`~/.speedo/eval.sqlite` WAL）、运行 Trace 与 `.env` 均留在仓外。
- 本地 ASR 与强制对齐运行时统一由仓外 Kiwy 网关（`http://127.0.0.1:37070/v1`）承载，保持代码仓纯净轻量。
- Milestone 2 启动本地 Web 工作台后，统一通过 Caddy 开发域名 `https://speedo.dev.hexly.ai`（映射 `127.0.0.1:7069`，Daemon `127.0.0.1:37069`）访问。

## 测试

遵循 `system1-quality` 12 槽位质量体系（Milestone 1–2 逐步激活强制门禁）：

- **静态校验与构建**：`bun run check` 执行 `Biome`（0 warning）与 `tsc --noEmit`；`bun run build` 编译前端生产包。
- **分层隔离测试**：`bun run test:unit` 覆盖 core 引擎与 web 纯 TS ViewModels；`bun run test:integration` 验证双轨 Trace、`HTTP 206 Range` 与 SSE 服务；`bun run test:e2e` 使用 Playwright 在隔离端口 `27069` 对 6 大工作区进行桌面端冒烟回归。

## 技术栈

- **运行时与存储**：Bun (`>= 1.4`) · TypeScript (Strict Mode) · `bun:sqlite` (WAL Mode) · Biome
- **前端工作台**：React 19 · Vite · Tailwind CSS v4 · `@nocoo/basalt` (`>= 3.6.3`) · Recharts · Web Audio API
- **模型与资产管线**：Azure MAI 双擎（经 Larky Gateway `api-key` 代理转发） · 本地 Whisper HTTP 服务 · `ffmpeg`

## 文档

- [01 · 总体架构、分层契约与本地存储设计](docs/01-architecture.md)
- [02 · 混合模型适配、双轨执行引擎与双态计分规范](docs/02-providers-harness-and-scoring.md)
- [03 · 测试资产建库管线、12 槽位质量门禁与实施路线图](docs/03-dataset-pipeline-quality-and-roadmap.md)
- [项目 AI 协作契约（AGENTS.md）](AGENTS.md)
- [事故复盘记录（Retrospective.md）](Retrospective.md)

## 许可证

基于 [MIT License](LICENSE) 开源。
