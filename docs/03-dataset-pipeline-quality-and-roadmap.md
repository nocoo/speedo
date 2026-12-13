# 03 · 测试资产建库管线、12 槽位质量门禁与实施路线图

> 本文档定义 `speedo` 的三级测试集金字塔与 `ManifestSample` 契约、从零自举的本地建库 CLI（含非语音红线夹具合成、`roso` 真实会议录音导入与 `~/workspace/references/` 离线物理词边界强制对齐）、`system1-quality` 12 槽位质量门禁契约，以及 Milestone 1–3 分阶段交付路线图。架构与计分细则见 [01-architecture.md](./01-architecture.md) 与 [02-providers-harness-and-scoring.md](./02-providers-harness-and-scoring.md)。

---

## 1. 目标

在当前本机尚无现成 MFA 标注语料的前提下，提供一条**可重复、可校验、离线建库与运行时彻底解耦**的数据资产自举流水线，并用确定性的 12 槽位质量门禁守护每一次迭代：

- 建库阶段允许调用本机 `ffmpeg` 与 `~/workspace/references/` 下的本地强制对齐工具一次性产出物理声学锚点；
- 数据集封版入库后，日常评测运行与 `Zero-Cost Rescore` 保持 **100% 纯 Bun / TypeScript 独立运行**；
- 自动化测试（`L1/L3/L4`）100% 跑在隔离的合成夹具与 `mkdtempSync` 临时目录上，零外部云 API 账单、零个人语料污染。

---

## 2. 多测试集分类分层管理与任意粒度运行契约

### 2.1 多测试集注册表与共享音频池（`data/datasets/`）

系统支持在 `data/datasets/` 下**同时管理多个独立版本化测试集**（如 `smoke-v1.0`、`baseline-100-v1.0`、`golden-200-v1.0`、`roso-meetings-v1.0`），通过顶层 `catalog.json` 统一发现，并通过 `_audio_pool/` 内容寻址硬链接（`os.link`）实现跨集零重复磁盘占用：

- **`data/datasets/catalog.json`**：维护本地全部已封版测试集的清单、样本规模、分层/切片/语种分布与 `manifestSha256`；
- **`data/datasets/_audio_pool/<sha256[:2]>/<sha256>.wav`**：全局唯一的 `16kHz 16-bit Mono PCM WAV` 物理音频池；
- **`data/datasets/<dataset_id>/`**：自包含测试集包，内含 `dataset.json`（版本卡）、`manifest.jsonl`（样本明细）、`slices.json`（8 维预构建倒排索引）与硬链接至共享池的 `audio/` 子目录。

### 2.2 三级分层（Tiers）× 五大评测切片（Slices）分类体系

每条样本同时携带**纵向测试层级（`tier`）**与**横向业务切片（`tags.slice` / `tags.subslice`）**，构成正交矩阵：

| 一级切片 (`tags.slice`) | 二级子切片 (`tags.subslice`) | 权威开源数据源 / 生成方式 | `baseline-100` 配比 | `golden-200` 配比 | 核心评测职责 |
| :--- | :--- | :--- | :---: | :---: | :--- |
| **`en_mfa_latency`** | `librispeech_clean` / `librispeech_other` | `openslr/librispeech_asr` + `Holger1997/LibriSpeech-Alignments` | **25** (13+12) | **50** (25+25) | 英文基准 + **100% 真实 MFA 词级物理时间戳**（Streaming `TTFT / WFC / Stable Latency` 核心锚点） |
| **`zhen_codeswitch`** | `ascend_spontaneous` | `CAiRE/ASCEND` (`test` split, `mixed`) | **20** | **40** | 真实自发中英混说口语、停顿与语气词（混合错误率 `MER` 主战场） |
| **`entity_and_itn`** | `zh_named_entity` / `en_strict_itn` | `MrSupW/ContextASR-Bench` (Mandarin) + `besimple-ai/voice-code-bench` | **25** (13+12) | **50** (25+25) | 高密中文专名实体（`entityFnr` / 热词 `B-WER`）+ 严苛英文电话/编号/拼写双态真值（`canonical` vs `acoustic`） |
| **`multilingual_parallel`** | `fleurs_zh` / `ja` / `fr` / `es` | `google/fleurs` (`cmn_hans_cn`, `ja_jp`, `fr_fr`, `es_419`) | **20** (4×5) | **40** (4×10) | 同一百科语义下的多语种平行横向对比（原生书面与口语双字段） |
| **`redline_and_longform`** | `redline_nonspeech` / `longform_chunking_60s` | `ffmpeg` 静音/粉噪/白噪/嗡声/保持音 + `Earnings-22` ~60s 拼接 | **10** (7+3) | **20** (15+5) | 跨 30s 临界区静音防幻觉红线（`falseEmissionRate`）+ `>30s` 窗口切分边界丢词压测 |

在 100 条 `baseline-100-v1.0` 中，跨上述切片自动精选 **16 条代表性样本**（含 5 条静音/噪声红线夹具）标记为 `tier0_smoke`，并同步物化为独立的 `smoke-v1.0` 数据集，供新 Adapter 20 秒极速自检。

### 2.3 任意粒度运行选择器契约（`DatasetRunSelector`）

每个数据集目录下的 `slices.json` 预先按 `byTier`、`bySlice`、`bySubslice`、`byLanguage`、`byDomain`、`byAcoustic`、`byPhenomenon` 与 `special`（`mfaWordAligned`、`nonSpeechFixtures`、`speechOnly`、`hasEntities`、`over30s`）构建好 `sampleId` 倒排表。CLI 与 Web 工作台通过统一的 `DatasetRunSelector` 支持**从全集到单条样本的任意粒度筛选运行**：

```typescript
export interface DatasetRunSelector {
  /** 目标测试集 ID（可从 catalog.json 动态选择任意测试集） */
  datasetId: string;
  /** 按金字塔层级过滤，如 ["tier0_smoke"] */
  tiers?: Array<"tier0_smoke" | "tier1_golden" | "tier2_stress">;
  /** 按一级业务切片过滤，如 ["zhen_codeswitch", "entity_and_itn"] */
  slices?: string[];
  /** 按二级子切片过滤，如 ["en_strict_itn", "redline_nonspeech"] */
  subslices?: string[];
  /** 按语种过滤，如 ["zh", "zh-en"] */
  languages?: string[];
  /** 按声学或领域标签过滤 */
  domains?: string[];
  acoustics?: string[];
  /** 必须包含的现象标签（交集或并集），如 ["mfa_word_timestamps"] */
  phenomena?: string[];
  /** 仅筛选带物理词级时间戳的样本（专跑 Streaming WFC / Stable Latency 时一键开启） */
  requireWordAlignments?: boolean;
  /** 包含 / 仅跑 / 排除非语音防幻觉夹具 */
  fixtureMode?: "include" | "exclude" | "only";
  /** 精确指定单条或若干条 sampleId（用于 Bad Case 定向重跑调优） */
  sampleIds?: string[];
  /** 每个命中的切片最多抽取前 K 条（快速均衡抽样探路） */
  limitPerSlice?: number;
  /** 全局最多运行条数上限 */
  maxSamples?: number;
}
```

> **同构对比安全锁**：每次运行将解析后的有序 `sampleIds` 列表与 `manifestSha256` 计算复合指纹写入 `eval_runs.selected_samples_sha256`；仅当两次 Run 跑在完全相同的样本粒度集合上时，`Head-to-Head Compare` 才放行直接对比与 Bootstrap 检验。

### 2.4 `dataset.json` 与 `ManifestSample` 类型定义（`@speedo/shared`）

```typescript
export interface DatasetCard {
  datasetId: string;           // 如 "baseline-100-v1.0", "smoke-v1.0", "golden-200-v1.0"
  name: string;
  version: string;
  description: string;
  manifestFile: string;
  slicesIndexFile: string;
  manifestSha256: string;      // manifest.jsonl 字节级 SHA-256，防篡改与同构对比硬锁
  sampleCount: number;
  speechSampleCount: number;
  nonSpeechCount: number;
  mfaWordAlignedSamples: number;
  totalDurationMs: number;
  audioFormat: "16000Hz_16bit_mono_pcm_wav";
  alignerInfo: string;
  tierBreakdown: Record<string, number>;
  sliceBreakdown: Record<string, number>;
  subsliceBreakdown: Record<string, number>;
  languageBreakdown: Record<string, number>;
  createdAt: string;
}

export interface WordAlignment {
  unit: string;
  startMs: number;
  endMs: number;
}

export interface ManifestSample {
  sampleId: string;
  tier: "tier0_smoke" | "tier1_golden" | "tier2_stress";
  audio: {
    relativePath: string;
    sha256: string;
    durationMs: number;
    sampleRate: 16000 | 8000;
    speechOnsetMs: number | null;
    speechOffsetMs: number | null;
  };
  groundTruth: {
    language: string;
    refFormatted: string;
    refSpoken: string;
    entities: string[];
    itnSpans?: {
      requireItn: string[];
      forbidItn: string[];
    };
    isNonSpeechFixture: boolean;
  };
  wordAlignments: WordAlignment[];
  tags: {
    slice: string;             // 一级分类切片，如 "zhen_codeswitch"
    subslice: string;          // 二级子切片，如 "ascend_spontaneous"
    domain: string;
    acoustic: string;
    phenomena: string[];
    speakerId: string;
    source: string;
    hasWordAlignments: boolean;
  };
}
```

---

## 3. 自动化种子建库脚本与仓外工具链

### 3.1 零手工标注开源流式种子构建器（`scripts/seed_dataset.py`）

采用 PEP 723 单文件 `uv` 隔离脚本（不在仓内建 `.venv`，评测与 Rescore 运行时零 Python 依赖），按需流式拉取开源权威基准集、合并 MFA 词级物理时间戳、经 `ffmpeg` 标准化为 `16kHz 16-bit Mono PCM WAV` 并执行字节级 RIFF 完整性校验：

```sh
# 1. 一键流式构建 100 条五切片等比基线集（baseline-100-v1.0）与硬链接派生的 16 条冒烟集（smoke-v1.0）
uv run scripts/seed_dataset.py --preset baseline-100

# 2. 按需扩容构建 200 条黄金全集（golden-200-v1.0，自动复用 _audio_pool 已有音频）
uv run scripts/seed_dataset.py --preset golden-200

# 3. 单独对任意本地测试集执行 RIFF PCM 头、SHA-256 指纹与词边界单调性校验
uv run scripts/seed_dataset.py --verify-only ./data/datasets/baseline-100-v1.0
```

### 3.2 `~/workspace/references/` 本地推理与自定义录音对齐环境

所有需要下载大模型权重或构建本地服务的重型组件统一收敛在 **`~/workspace/references/`** 下管理：

1. **本地 Whisper 推理服务（`~/workspace/references/asr-study/engines/whisper/`）**：通过 `uv` 隔离运行 `mlx-whisper` / `faster-whisper` OpenAI 兼容 HTTP 服务，或编译 `whisper.cpp` `whisper-server`，向 `speedo` 暴露回环 HTTP 端点。
2. **自定义私有录音导入与强制对齐（`~/workspace/references/forced-aligner/`）**：开源基线集已通过 `Holger1997/LibriSpeech-Alignments` 零成本获得真实 MFA 词边界；后续在 Milestone 3 从兄弟项目 `roso` 导入私有会议录音时，再按需调用仓外 CTC 强制对齐脚本补充中文/混语私有样本的词级物理边界，并注册为新测试集 `roso-meetings-v1.0` 进入 `catalog.json`。

### 3.3 人工盲听洗库与数据集版本升级闭环

1. 初版数据集跑通 Azure MAI 与本地 Whisper 双模型后，在 Web 工作台 **`Audio Diff Inspector`** 中筛选“双模型共同判错”或“A/B 分歧最大”的前 20 条样本，点击红绿错词直接听 `±1.5s` 原声切片；
2. 若确认是人工真值标错，一键打标 `dirty_ground_truth`；
3. 运行 `speedo dataset fork --from golden-v1.0 --to golden-v1.1` 修正对应样本真值（必要时仅对该条重跑 `align`）并 `seal`；
4. 点击 **One-Click Rescore**（或 `speedo rescore --dataset golden-v1.1`），直接复用原 `traces/` 在 3 秒内产出清洗后的干净榜单。

---

## 4. `system1-quality` 12 槽位质量体系与本地门禁

`speedo` 为纯本地运行平台（无公网云端自动 CD 部署工作流，满足 `system1-quality`“纯本地服务无 CD”规范），CI 收敛为 `.github/workflows/pipeline.yml` 调用 `.github/workflows/quality-slots.yml`，受保护分支 `main` 绑定 `quality / Z1: Gate`。

### 4.1 12 槽位职责映射与去重矩阵

| 槽位 | 状态 | 执行内容与核心约束 |
| :--- | :--- | :--- |
| **`S1: Types`** | `planned` (M1 `enforced`) | 全仓 `tsc --noEmit` 严格类型检查（不夹带 `vite build`）。 |
| **`S2: Lint`** | `planned` (M1 `enforced`) | `biome check --error-on-warnings`（启用 `noFocusedTests`、`noSkippedTests`，`0 error / 0 warning`）。 |
| **`S3: Workflow`** | `planned` (M1 `enforced`) | `nocoo/base-ci/.github/actions/lint-workflows`（`actionlint` + 外部 Action 40 位 commit SHA 校验）。 |
| **`G1: Secrets`** | `planned` (M1 `enforced`) | 本地 `pre-commit` 扫描暂存快照；CI 浅克隆执行 `nocoo/base-ci/.github/actions/scan-secrets`（`--redact`）。 |
| **`G2: Dependencies`** | `planned` (M1 `enforced`) | `nocoo/base-ci/.github/actions/scan-dependencies` 扫描 `bun.lock`（配置文件统一命名为 `osv-scanner.toml`）。 |
| **`B1: Build`** | `planned` (M2 `enforced`) | 单次构建 `@speedo/web` 静态产物与 `@speedo/core` CLI/Server 入口并上传 `b1-dist` artifact，严禁重复 `tsc`。 |
| **`L1: Unit`** | `planned` (M1 `enforced`) | 覆盖 `@speedo/shared`、`@speedo/core`（RIFF 解析、纯 TS Normalizer、MER 对齐、流式回溯、Bootstrap、Pacer、DAO）与 `@speedo/web/src/viewmodels/*.state.ts`。使用 `v8` 覆盖率，门槛 **`lines / statements / functions >= 90%`、`branches >= 85%`**（排除纯展示 `.tsx`、薄 `use*` 胶水、纯类型与 CLI/Server 顶层入口）。**严禁 DOM `render()` 测试、严禁刷分支补丁测试、严禁在 CI 自测本地 Git hook**。 |
| **`L2: Runtime`** | `N/A` | 纯本地 Bun 进程，无 Cloudflare `workerd` 等异构沙箱绑定。 |
| **`L3: Integration`** | `planned` (M1/M2 `enforced`) | 启动真实 `Bun.serve` Daemon（绑定端口 `0` + `mkdtempSync` 隔离目录），基于合成 WAV 与 `deterministic-mock` Adapter 完整跑通 Batch & Streaming 双轨执行、Trace 落盘、SQLite 入库、SSE 进度流、HTTP Range 音频切片与 `Zero-Cost Rescore`。 |
| **`L4: E2E`** | `planned` (M2 `enforced`) | 单一 **Desktop Chromium** 项目（3–5 个核心冒烟 spec，10–20 个测试），通过 `needs: [b1-build]` 消费 `B1` 产物在隔离端口 `27068`（`SPEEDO_MOCK_PROVIDERS=1`）验证：总榜与帕累托切换、双模型 Bootstrap 对比、点击错词触发音频切片加载与流式时间轴拖动、发起评测与一键 Rescore。采用 `ldd` 感知的 `setup-playwright`，零 `apt-get` 媒体包安装。 |
| **`P1: Package`** | `planned` (M1/M2 `enforced`) | 消费 `B1` 产物在全新临时目录下执行 `speedo --help`、`speedo dataset init` 与离线合成冒烟干跑，确认 CLI 与静态资产打包路径完整可用（`P1` 内禁止启动 Playwright）。 |
| **`Z1: Gate`** | `planned` (M1 `enforced`) | 无检出调用 `nocoo/base-ci/.github/actions/z1-gate`，汇总全部必需槽位并校验 `tested-sha === github.sha`。 |

### 4.2 本地 Git Hooks 与手动真模型回放边界

- **本地门禁（`.githooks/`）**：通过 `bun run hooks:install` 绑定 `core.hooksPath`：
  - `pre-commit`（目标 `< 30s`）：针对 Git staged index 快照运行 `S2 Lint`、`S1 Types`、`G1 Secrets` 与 `L1 Unit`；
  - `pre-push`（目标 `< 2.5m`）：针对待推送 OID 运行 `G2 Dependencies`、`B1 Build`、`L3 Integration`、`L4 E2E` 与 `P1 Package`。
- **真实云端/本地大模型验收（`manual`）**：经 Larky Gateway 调用真实 Azure MAI `MAI-Transcribe-2.5` / `2-Streaming` 或 `~/workspace/references/` 本地 Whisper 服务的端到端实测归为显式手动命令（如 `bun run speedo -- run ...`），绝不放入 pre-commit / pre-push 或 GitHub Actions CI。

---

## 5. 分阶段实施路线图（Implementation Roadmap）

### Milestone 1：内核闭环、标杆 Adapter 与 CLI 跑通

1. **Monorepo 与质量地基**：初始化 Bun Workspace（`@speedo/shared`、`@speedo/core`、`@speedo/web` 占位）、`tsconfig.json` Strict Mode、`biome.json`、`osv-scanner.toml`、`.githooks/` 与 `.github/workflows/{pipeline,quality-slots}.yml`。
2. **存储与纯 TS 计分内核**：实现 `bun:sqlite` 双库初始化（`data/app.sqlite` `0600` + `data/eval.sqlite` WAL 全量列 Schema）、标准 RIFF WAV 解析器、纯 TS 双态正则化器、中英混合 MER 编辑距离对齐器、流式 `TTFT / WFC / Stable Latency / NE` 分析器与 2,000 次说话人聚类 Bootstrap 检验器（配齐 `L1` 黄金单测，覆盖率达标 `90/85`）。
3. **双轨执行引擎（Harness）**：实现带并发池的 `BatchRunner`、带单调绝对时钟 Pacer + 1.0s 尾静音 + `2ms LoopLagProbe` 的 `StreamingRunner` 及不可变 Trace 读写器与 `Zero-Cost Rescore` 引擎。
4. **首批 Adapter 与冒烟建库**：实现 `deterministic-mock`、经 Larky Gateway 代理的 Azure MAI 双擎（`MAI-Transcribe-2.5` Batch + `MAI-Transcribe-2-Streaming` WS）与本地 Whisper HTTP Adapter；在 `~/workspace/references/` 配好本地 Whisper 服务，用 `speedo dataset` 生成 20 条 `tier0_smoke` 数据集跑通完整评测与 CLI 榜单输出。

### Milestone 2：`@nocoo/basalt` Web 诊断工作台、Caddy 域名与 L4 门禁

1. **本地服务与域名接入**：在 `system0-machine-caddy` 登记 `https://speedo.dev.hexly.ai`（端口 `7068 / 37068 / 27068`）；实现 `Bun.serve` REST API、SSE 实时进度与 `LoopLag` 推送、脱敏设置读写及支持 `HTTP 206 Partial Content (Range)` 的 WAV 切片流接口。
2. **MVVM 前端五大视图**：基于 `@nocoo/basalt` (`>= 3.6.3`) 完成 `Leaderboard & Pareto`、`Head-to-Head Compare`、`Audio Diff Inspector`（点击错词播 `±1.5s` 原声 + 流式时间轴重放器）、`Runs & Rescore Manager` 与 `Providers & Settings`。
3. **M2 专项指标与全门禁闭环**：激活 `B-WER / U-WER`、`punctF1`、`itnFspr`、`wbeMaeMs / wtsF1` 计算器；补齐 `B1`、`L3`、`L4`（Playwright Desktop Chromium 冒烟）与 `P1` 门禁。

### Milestone 3：离线对齐工具链、`tier1_golden` 黄金集与盲听定榜

1. **仓外强制对齐与 `roso` 联动**：在 `~/workspace/references/forced-aligner/` 部署本地多语种 CTC 强制对齐脚本，打通 `speedo dataset import-roso` 与 `speedo dataset align`，构建首批 250+ 条涵盖中英混说、技术专名、ITN 陷阱与自然停顿的 `tier1_golden` 测试集。
2. **真值清洗与选型定榜**：跑完云端与本地候选模型矩阵，通过 `Audio Diff Inspector` 完成 Top-20 错例盲听洗库，切出 `golden-v1.1` 并执行 `One-Click Rescore` 产出首份正式基准选型报告。

---

## 6. 验证标准

- 建库校验器 `speedo dataset seal` 能 100% 拦截采样率非 `8k/16k`、非单声道 16-bit PCM、音频 SHA-256 不匹配或 `wordAlignments` 越界的脏样本；
- 全仓通过 `S1`、`S2`、`S3`、`G1`、`G2`、`B1`、`L1`（`>= 90/85`）、`L3`、`L4`、`P1`、`Z1` 质量门禁校验，且在断开外网与无云凭据的干净环境中 100% 绿灯通过。

---

## 7. 待定事项

1. **强制对齐模型细选**：进入 Milestone 3 部署 `~/workspace/references/forced-aligner/` 时，在 `mms-300m` CTC Forced Aligner 与 `sherpa-onnx` / `Qwen3-ForcedAligner` 之间做一次 10 条中英混说样本的边界精度小样实测，择优固化为默认对齐后端。
