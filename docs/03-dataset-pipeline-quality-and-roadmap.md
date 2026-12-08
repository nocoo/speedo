# 03 · 测试资产建库管线、12 槽位质量门禁与实施路线图

> 本文档定义 `speedo` 的三级测试集金字塔与 `ManifestSample` 契约、从零自举的本地建库 CLI（含非语音红线夹具合成、`roso` 真实会议录音导入与 `~/workspace/references/` 离线物理词边界强制对齐）、`system1-quality` 12 槽位质量门禁契约，以及 Milestone 1–3 分阶段交付路线图。架构与计分细则见 [01-architecture.md](./01-architecture.md) 与 [02-providers-harness-and-scoring.md](./02-providers-harness-and-scoring.md)。

---

## 1. 目标

在当前本机尚无现成 MFA 标注语料的前提下，提供一条**可重复、可校验、离线建库与运行时彻底解耦**的数据资产自举流水线，并用确定性的 12 槽位质量门禁守护每一次迭代：

- 建库阶段允许调用本机 `ffmpeg` 与 `~/workspace/references/` 下的本地强制对齐工具一次性产出物理声学锚点；
- 数据集封版入库后，日常评测运行与 `Zero-Cost Rescore` 保持 **100% 纯 Bun / TypeScript 独立运行**；
- 自动化测试（`L1/L3/L4`）100% 跑在隔离的合成夹具与 `mkdtempSync` 临时目录上，零外部云 API 账单、零个人语料污染。

---

## 2. 测试资产三级金字塔与 Manifest 契约

### 2.1 三级数据集金字塔

所有样本采用统一的 `manifest.jsonl` 格式组织于 `data/datasets/<dataset_id>/` 下，按 `tier` 与 `tags` 灵活切片运行：

| 层级 | 样本规模与耗时目标 | 构成与核心评测职责 |
| :--- | :--- | :--- |
| **`tier0_smoke`** | 15–20 条（Batch `< 15s`，Streaming 并发 `< 30s`） | 连通性冒烟 + **对抗红线夹具**（30s 纯全零静音、60s 白噪/粉红底噪、极短单字/双字指令、典型中英混说短句）。每次新接入 Adapter 必跑。 |
| **`tier1_golden`** | 200–500 条（主力回归基线） | 覆盖中文、英文、中英混杂（Code-Switching）、不同信噪比（近场安静 / 远场混响 / 人声底噪）、核心技术与业务专名实体、ITN 数字与禁转习语（如“三心二意”）、句中自然思考长停顿。满足 P95/P99 延迟分位数与 2,000 次聚类 Bootstrap 显著性统计功效。 |
| **`tier2_stress`** | 1,000+ 条及 30min+ 长音频 | 发版定榜与压力测试专用：将已知短句按 300ms 间隔拼接为 30 分钟长音频，专测 `>30s` 窗口切分边界 `±3s` 丢词退化（`longform_mer_degradation`）与高并发吞吐容量。 |

### 2.2 `dataset.json` 与 `ManifestSample` 类型定义（`@speedo/shared`）

```typescript
export interface DatasetCard {
  datasetId: string;           // 如 "tier0-smoke-v1.0", "golden-v1.0"
  name: string;
  version: string;
  description: string;
  manifestSha256: string;      // manifest.jsonl 字节级 SHA-256，防篡改与同构对比硬锁
  sampleCount: number;
  speechSampleCount: number;
  nonSpeechCount: number;
  totalDurationMs: number;
  alignerInfo: string;         // 记录物理词边界生成工具版本，如 "ctc-forced-aligner-mms-300m" 或 "synthetic-exact"
  createdAt: string;
}

export interface WordAlignment {
  /** 原子单元（CJK 单字或拉丁整词，与 Normalized 轨分词单元严格对应） */
  unit: string;
  /** 外部强制对齐生成的物理发声起始偏移（毫秒） */
  startMs: number;
  /** 外部强制对齐生成的物理发声结束偏移（毫秒） */
  endMs: number;
}

export interface ManifestSample {
  sampleId: string;
  tier: "tier0_smoke" | "tier1_golden" | "tier2_stress";
  audio: {
    /** 相对当前数据集根目录的 WAV 路径（统一 16-bit Little-Endian Mono PCM WAV） */
    relativePath: string;
    sha256: string;
    durationMs: number;
    sampleRate: 16000 | 8000;
    /** 真实人声起音时间（锚定流式 TTFT）；非语音夹具为 null */
    speechOnsetMs: number | null;
    /** 真实人声收尾时间（锚定 Endpointing 与过早截断）；非语音夹具为 null */
    speechOffsetMs: number | null;
  };
  groundTruth: {
    /** 主语种或混语标签，如 "zh", "en", "zh-en" */
    language: string;
    /** 书面期望真值（含标准标点、大小写、ITN 阿拉伯数字） */
    refFormatted: string;
    /** 口语读音真值（纯口语展开，如 "我们在 cloudflare workers 上部署了 v 二点五 版本的接口"） */
    refSpoken: string;
    /** 核心业务实体/专有名词列表（核算 entityFnr） */
    entities: string[];
    /** ITN 专项标注（M2 激活 itnFspr 核算） */
    itnSpans?: {
      requireItn: string[];
      forbidItn: string[];
    };
    /** 是否为纯静音/纯底噪无语音红线夹具（参考字数 N = 0） */
    isNonSpeechFixture: boolean;
  };
  /** 建库阶段离线预生成的真实物理词边界（非语音夹具为空数组 []） */
  wordAlignments: WordAlignment[];
  tags: {
    domain: string;            // 如 "tech", "meeting", "daily", "adversarial"
    acoustic: string;          // 如 "clean_nearfield", "farfield", "babble_noise", "silence"
    phenomena: string[];       // 如 ["code_switching", "itn_version", "mid_sentence_pause"]
    speakerId: string;         // 说话人聚类 Bootstrap 检验键（非语音夹具固定为 "__fixture__"）
  };
}
```

---

## 3. 内置建库 CLI 与仓外工具链（`~/workspace/references/`）

### 3.1 `~/workspace/references/` 本地推理与对齐环境约定

为遵循个人仓库轻量化原则，所有需要下载开源权重或构建 Python/C++ 运行时的外部组件统一收敛在 **`~/workspace/references/`** 下管理（不写入 `speedo` 仓内）：

1. **本地 Whisper 推理服务（`~/workspace/references/whisper-local/`）**：
   - Apple Silicon 首选通过本机 `/opt/homebrew/bin/uv` 创建隔离环境运行 `mlx-whisper` / `faster-whisper` OpenAI 兼容 HTTP 服务，或编译 `whisper.cpp` 的 `whisper-server`（挂载 `large-v3-turbo` / `medium` 等模型权重）；
   - 向 `speedo` 暴露本地回环 HTTP 端点（如 `http://127.0.0.1:18080/v1/audio/transcriptions`）。
2. **离线强制对齐工具（`~/workspace/references/forced-aligner/`）**：
   - 通过 `uv` 隔离配置多语种音素/字级强制对齐脚本（如基于 `torchaudio` MMS-300M CTC Forced Alignment / `ctc-forced-aligner`，原生支持中文单字与英文单词混合对齐，比传统 Kaldi MFA 在 macOS Apple Silicon 上安装更轻量且无 Conda 污染）；
   - 输入标准 `16kHz Mono WAV` + `refSpoken` 文本，输出精确到毫秒的 `wordAlignments`、`speechOnsetMs = wordAlignments[0].startMs` 与 `speechOffsetMs = wordAlignments.at(-1).endMs`。

### 3.2 `speedo dataset` 建库流水线命令设计

`packages/core/src/cli/` 内置五个幂等建库子命令，打通从原始录音到封版数据集的全流程：

```sh
# 1. 初始化新数据集骨架并自动合成非语音对抗红线夹具（30s 全零静音、60s 底噪等）
bun run speedo -- dataset init --id tier0-smoke-v1.0 --name "Tier-0 Smoke & Redline"

# 2. 导入任意原始音频（m4a/mp3/wav/flac）：调用本机 ffmpeg 统一重采样为 16kHz 16-bit Mono PCM WAV 并计 SHA-256
bun run speedo -- dataset import-audio --dataset tier0-smoke-v1.0 --src ./raw_clips --speaker spk_01 --lang zh-en

# 3. 从兄弟项目 roso 会议目录一键切分导入真实会议语音片段与初稿文本
bun run speedo -- dataset import-roso --dataset golden-v1.0 --meeting-dir ~/Documents/Roso/meetings/2026-12-08_1400_arch-review

# 4. 调用 ~/workspace/references/forced-aligner 批量生成/刷新物理词边界 wordAlignments
bun run speedo -- dataset align --dataset golden-v1.0

# 5. 严格完整性校验（RIFF PCM 格式、音频 SHA-256、词边界单调递增且落在 [0, durationMs] 内）并锁定 dataset.json 哈希后注册入 eval.sqlite
bun run speedo -- dataset seal --dataset golden-v1.0
```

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
- **真实云端/本地大模型验收（`manual`）**：调用真实 Azure AI Foundry `MAI-Transcribe-2.5` / `2-Streaming` 或 `~/workspace/references/` 本地 Whisper 服务的端到端实测归为显式手动命令（如 `bun run speedo -- run ...`），绝不放入 pre-commit / pre-push 或 GitHub Actions CI。

---

## 5. 分阶段实施路线图（Implementation Roadmap）

### Milestone 1：内核闭环、标杆 Adapter 与 CLI 跑通

1. **Monorepo 与质量地基**：初始化 Bun Workspace（`@speedo/shared`、`@speedo/core`、`@speedo/web` 占位）、`tsconfig.json` Strict Mode、`biome.json`、`osv-scanner.toml`、`.githooks/` 与 `.github/workflows/{pipeline,quality-slots}.yml`。
2. **存储与纯 TS 计分内核**：实现 `bun:sqlite` 双库初始化（`data/app.sqlite` `0600` + `data/eval.sqlite` WAL 全量列 Schema）、标准 RIFF WAV 解析器、纯 TS 双态正则化器、中英混合 MER 编辑距离对齐器、流式 `TTFT / WFC / Stable Latency / NE` 分析器与 2,000 次说话人聚类 Bootstrap 检验器（配齐 `L1` 黄金单测，覆盖率达标 `90/85`）。
3. **双轨执行引擎（Harness）**：实现带并发池的 `BatchRunner`、带单调绝对时钟 Pacer + 1.0s 尾静音 + `2ms LoopLagProbe` 的 `StreamingRunner` 及不可变 Trace 读写器与 `Zero-Cost Rescore` 引擎。
4. **首批 Adapter 与冒烟建库**：实现 `deterministic-mock`、Azure AI Foundry 无密钥双擎（`MAI-Transcribe-2.5` Batch + `MAI-Transcribe-2-Streaming` WS）与本地 Whisper HTTP Adapter；在 `~/workspace/references/` 配好本地 Whisper 服务，用 `speedo dataset` 生成 20 条 `tier0_smoke` 数据集跑通完整评测与 CLI 榜单输出。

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
