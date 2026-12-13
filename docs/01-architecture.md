# 01 · Speedo 总体架构、分层契约与本地存储设计

> 本文档定义 `speedo` 的产品定位、五大防失真工程原则、基于 **Bun + React 19 + `@nocoo/basalt`** 的 Monorepo 拓扑与严格 MVVM 分层、仓内非版本化存储模型（`data/`）与补齐后的 SQLite WAL Schema，以及五大核心诊断视图规范。配套模型适配、双轨执行与计分数学口径见 [02-providers-harness-and-scoring.md](./02-providers-harness-and-scoring.md)，建库管线、质量门禁与实施路线图见 [03-dataset-pipeline-quality-and-roadmap.md](./03-dataset-pipeline-quality-and-roadmap.md)。

---

## 1. 目标与核心工程原则

在同时评估商业云端语音模型（如 Azure AI Foundry `MAI-Transcribe-2.5` / `MAI-Transcribe-2-Streaming`、OpenAI、Deepgram 等）与本机推理服务（如部署于 `~/workspace/references/` 的 `mlx-whisper`、`faster-whisper`、`whisper.cpp`、`sherpa-onnx` 等）时，`speedo` 致力于从架构根源消除四类导致评测结论失真的工程陷阱：

1. **云端网络 I/O 与本地纯解码耗时口径混杂**；
2. **标点、大小写与数字书写（ITN）格式差异掩盖底层声学解码能力**；
3. **流式压测客户端自身事件循环卡顿或相对 `sleep` 累积漂移污染服务端真实延迟**；
4. **修订文本正则化词典或清洗脏真值后被迫重新调用模型 API 带来的高昂时间与金钱成本**。

为此，全系统严格执行以下五项架构不变量：

| 编号 | 核心原则 | 架构硬约束 |
| :--- | :--- | :--- |
| **P1** | **单底座、双执行轨**<br>*(Single Platform, Dual-Track Execution)* | 所有模型共享同一份版本化测试集（`manifest.jsonl`）与离线计分引擎；调度执行层严格物理拆分为 **`BatchRunner`**（并发池吞吐极限与长音频切分边界测试）与 **`StreamingRunner`**（单调绝对时钟步进推流，测物理锚定延迟与中间态闪烁）。 |
| **P2** | **采集与计分彻底解耦**<br>*(Immutable Raw Trace & Zero-Cost Rescore)* | Runner 运行期绝不计算业务指标，仅将微秒级单调时钟（`performance.now()`）收发事件流与原始报文落盘为不可变 `Trace` 文件。`ScoringEngine` 纯离线读取 `Trace + Manifest` 写入 SQLite；升级正则化规则或修订真值后支持 **秒级全历史离线重算（Zero-Cost Rescore）**。 |
| **P3** | **混合后端统一抽象与能力显式声明**<br>*(Capability-Explicit Adapter)* | 通过 TypeScript 强类型 `AsrModelAdapter` 屏蔽 REST Multipart、WebSocket 与本地服务差异。不支持的能力（如 Whisper 原生无实时流式、某引擎无词时间戳或不支持热词）必须显式声明 `false`，**严禁在评测侧用外部滑窗切块伪造流式推理**。 |
| **P4** | **外部物理声学真值锚定**<br>*(External Acoustic Ground-Truth Anchoring)* | 所有流式延迟指标（`TTFT`、`WFC`、`Stable Latency`、`Endpoint Latency`）统一锚定在建库阶段由外部强制对齐工具生成的**真实物理发声起止时间**（`speechOnsetMs`、`speechOffsetMs`、`wordAlignments`），绝不采信被测模型自报时间戳，也不以文件发包完毕时刻起算。 |
| **P5** | **压测端自审计与故障护栏剥离**<br>*(Harness Self-Audit & Guardrail Isolation)* | `StreamingRunner` 内置 2ms 周期事件循环滞后探针（`LoopLagProbe`）；一旦 `clientLoopLagP99 > 5.0ms` 或 `lateChunkPct > 2%`，自动标记该批次为 `harness_saturated` 并禁止延迟数据入榜。超时、报错、空返回及非语音夹具虚警独立计入刚性护栏指标，严禁充当空串混入 WER（算作 100% 删除）或拉偏延迟分位数。 |

---

## 2. 系统总体方案与 Monorepo 拓扑

### 2.1 技术栈选型

- **运行时与包管理**：**Bun `>= 1.4`**（Bun Workspaces、`bun:sqlite` 原生高性能 WAL 存储、`Bun.serve` 本地 HTTP / SSE / Range 音频流服务）。
- **语言与静态检查**：**TypeScript (Strict Mode)** + **Biome**（全仓统一 Format & Lint，`0 error / 0 warning`）。
- **前端工作台**：**React 19 + Vite + Tailwind CSS v4 + `@nocoo/basalt` (`>= 3.6.3`)** + **Recharts**（挂接于 `@nocoo/basalt/components/chart` 引擎无关壳层）+ **Web Audio API**（毫秒级原声切片即点即播与流式时间轴回放）。
- **外部引擎与权重隔离**：本地推理服务（如 `whisper.cpp`、`mlx-whisper`、`faster-whisper`）及离线建库强制对齐工具统一安装与缓存在仓外 **`~/workspace/references/`** 目录，`speedo` 仓库自身保持纯 TypeScript 零重型二进制污染。

### 2.2 逻辑分层拓扑

```mermaid
flowchart LR
    subgraph Refs["仓外本地引擎与工具链 (~/workspace/references/)"]
        LocalWhisper["mlx-whisper / faster-whisper / whisper.cpp 服务"]
        Aligner["离线强制对齐工具 + ffmpeg"]
    end

    subgraph Cloud["商业云端语音服务"]
        AzureMAI["Larky Gateway -> Azure MAI\nMAI-Transcribe-2.5 (Batch) & 2-Streaming (WS)"]
        OtherCloud["OpenAI / Deepgram / 其他扩展端点"]
    end

    subgraph Core["本地核心服务与 CLI (packages/core, Bun Runtime)"]
        Registry["Provider Registry & Capability Guard"]
        Batch["BatchRunner (并发池 + 双耗时记录)"]
        Stream["StreamingRunner (绝对时钟 Pacer + 2ms LoopLagProbe + RIFF Parser)"]
        Scorer["ScoringEngine (纯 TS 双态正则化 + MER + 流式回溯 + Bootstrap)"]
        Server["Bun.serve Daemon (REST + SSE 实时进度 + HTTP Range 音频流)"]
        Builder["Dataset Builder CLI (转码 / roso 录音导入 / 对齐建库)"]
    end

    subgraph Data["仓内本地数据区 (data/, Git Ignored)"]
        AppDB["data/app.sqlite (0600, Provider 配置与凭据)"]
        EvalDB["data/eval.sqlite (WAL, 样本索引/Run/计分/切片聚合)"]
        Datasets["data/datasets/<id>/ (dataset.json + manifest.jsonl + WAV)"]
        Traces["data/runs/<run_id>/traces/ (.batch.json & .stream.jsonl)"]
    end

    subgraph Web["Web 诊断工作台 (packages/web, React 19 + @nocoo/basalt MVVM)"]
        VM["ViewModels (纯 TS 状态机 + 薄 Hooks)"]
        Views["Views (双轨榜单/帕累托 · Bootstrap 对比 · 听音 Diff/时间轴 · Rescore · 设置)"]
    end

    Aligner --> Builder --> Datasets
    Datasets --> Batch & Stream
    Registry --> Batch & Stream
    Batch <-->|"HTTP Multipart"| AzureMAI & LocalWhisper & OtherCloud
    Stream <-->|"WebSocket PCM16"| AzureMAI & OtherCloud
    Batch & Stream -->|"只写不可变原始轨迹"| Traces
    Traces & Datasets --> Scorer --> EvalDB
    AppDB <--> Registry & Server
    EvalDB & Datasets & Traces <--> Server
    Server <-->|"HTTP / SSE / Audio Range"| VM <--> Views
```

### 2.3 Monorepo 目录结构规范

```text
speedo/
├── .gitignore                      # 严格忽略 data/、.env*（除 .env.example）、*.sqlite*、*.wav
├── .env.example                    # 环境变量种子模板（绝不含真实密钥或租户 ID）
├── AGENTS.md                       # AI 协作项目契约（英文，system1 v2 Profile A）
├── Retrospective.md                # 事故复盘记录
├── README.md                       # 中文项目主文档（英文对等版位于 docs/README.en.md）
├── biome.json                      # Biome 严格 Lint & Format 配置
├── osv-scanner.toml                # G2 依赖漏洞扫描配置
├── package.json                    # Bun Workspace 根配置与统一脚本入口
├── docs/                           # 编号架构设计文档与英文 README
│   ├── 01-architecture.md
│   ├── 02-providers-harness-and-scoring.md
│   └── 03-dataset-pipeline-quality-and-roadmap.md
├── scripts/
│   └── seed_dataset.py             # PEP 723 (uv) 开源流式抽样、MFA 词边界合并与多集索引构建器
├── data/                           # 仓内本地运行数据目录（Git 彻底忽略）
│   ├── app.sqlite                  # 本机设置与端点凭据库（文件权限强制 0600）
│   ├── eval.sqlite                 # 评测主数据库（WAL 模式）
│   ├── datasets/
│   │   ├── catalog.json            # 多测试集总注册表（记录本地全部可用测试集及其分层/切片摘要）
│   │   ├── _audio_pool/            # 内容寻址共享 WAV 池（跨数据集硬链接复用，零重复磁盘占用）
│   │   ├── smoke-v1.0/             # 独立极速冒烟测试集（16 条，20s 跑完连通性与静音红线）
│   │   └── baseline-100-v1.0/      # 100 条五切片等比基线集（可扩展并存 golden-200 / roso 专项集）
│   │       ├── dataset.json        # 数据集版本卡、分类统计与全局 SHA-256
│   │       ├── slices.json         # 8 维分类分层倒排索引（支撑 O(1) 任意粒度筛选运行）
│   │       ├── manifest.jsonl      # 样本双态真值、标签与物理强制对齐词边界
│   │       └── audio/              # 16kHz 16-bit Mono PCM WAV（按 sha256[:2]/ 分桶硬链接）
│   └── runs/
│       └── run_20261208_abc123/
│           ├── env_snapshot.json   # 宿主机硬件、推理参数指纹与 LoopLag 自检报告
│           └── traces/             # <sample_id>.batch.json 或 <sample_id>.stream.jsonl
└── packages/
    ├── shared/                     # @speedo/shared：前后端共享 TS 类型契约、Zod Schema、常量
    │   └── src/
    ├── core/                       # @speedo/core：后端引擎、SQLite DAO、Daemon 服务与 CLI
    │   └── src/
    │       ├── adapters/           # Azure MAI (Batch/Stream)、Local Whisper、Deterministic Mock
    │       ├── audio/              # 标准 RIFF WAV chunk 解析器与非语音夹具生成器
    │       ├── dataset/            # 数据集校验、ffmpeg 转码、roso 导入与对齐封装
    │       ├── db/                 # bun:sqlite 连接管理、Schema 迁移与事务 DAO
    │       ├── harness/            # BatchRunner、StreamingRunner (绝对时钟 Pacer)、LoopLagProbe
    │       ├── scoring/            # 纯 TS Normalizer、MER 对齐、流式回溯分析、Clustered Bootstrap
    │       ├── server/             # Bun.serve REST API、SSE 进度推送、WAV Range 流与脱敏设置接口
    │       └── cli/                # speedo CLI 入口（run / rescore / compare / dataset / serve）
    └── web/                        # @speedo/web：React 19 + Vite + @nocoo/basalt 前端工作台
        └── src/
            ├── viewmodels/         # 纯 TS 状态内核 (*.state.ts) + 薄 React Hooks (use*ViewModel.ts)
            ├── views/              # 五大顶层路由页面（纯展示 .tsx）
            ├── components/         # 领域可视化组件（帕累托图、红绿音频对齐条、流式时间轴滑块）
            └── api/                # 类型化 HTTP / SSE 客户端封装
```

### 2.4 本地端口、开发域名与测试隔离规划

遵循 `system0-machine-caddy` 个人项目 `7000` 系列端口规范（在 Milestone 2 Web 启动前登记入 `registry.json`）：

| 环境通道 | 域名 / 监听端点 | 存储路径 | 隔离边界 |
| :--- | :--- | :--- | :--- |
| **日常开发 (Dev)** | Web UI：`https://speedo.dev.hexly.ai` → `127.0.0.1:7068`<br>Daemon API：`127.0.0.1:37068` | 仓内 `./data/app.sqlite`、`./data/eval.sqlite`、`./data/datasets/`、`./data/runs/` | 开发者日常评测资产与历史榜单；自动化测试严禁读写该目录或占用日常端口 |
| **单测与集成 (`L1/L3`)** | 动态回环端口 `127.0.0.1:0` | 每次运行独立 `mkdtempSync` 临时目录 + 内存/临时 SQLite | 使用内置确定性 `MockAdapter` 与合成 WAV 夹具，运行完毕自动清理 |
| **浏览器冒烟 (`L4 E2E`)** | 预构建静态与隔离服务：`127.0.0.1:27068`（预留 E2E `17068`） | 独立临时目录 + `_test_marker` 校验（`SPEEDO_MOCK_PROVIDERS=1`） | 消费 `B1` 构建产物启动，零真实外部云 API 调用 |

---

## 3. 仓内本地存储契约与全量 SQLite Schema

所有本地状态集中在仓内 `data/` 目录（由 `.gitignore` 整体排除，不提交 Git），同时允许在设置中挂载仓外只读大体积音频数据集路径。

### 3.1 双 SQLite 物理职责划分

1. **`data/app.sqlite`（应用配置与凭据库，创建时强制 `chmod 0600`）**：
   - 存储 Provider 连接配置（如 Larky MAI 网关 `baseUrl`、`apiKey`、`streamingDeployment`、本地 Whisper 服务 `baseUrl`、其他云端 API Key、额外挂载的数据集扫描目录）。
   - 配置优先级：**`app.sqlite 用户保存配置 > 环境变量 (LARKY_MAI_BASE_URL / LARKY_API_KEY) > ~/.config/larky/keys/speedo.env（测试外自动回退）`**。
   - Web API `GET /api/settings` 严格执行脱敏，仅返回 `hasApiKey: boolean` 与掩码摘要，绝不向浏览器回传明文密钥。
2. **`data/eval.sqlite`（评测主数据库）**：
   - 初始化默认开启 `PRAGMA journal_mode = WAL;`、`PRAGMA synchronous = NORMAL;`、`PRAGMA foreign_keys = ON;`，确保后台高并发跑分写入与前端多维切片透视查询互不阻塞。
   - 相比原始草稿，以下 Schema **已一次性补齐第 6 节定义的全部基础与专项指标列**（含 `b_wer`、`u_wer`、`punct_f1`、`itn_fspr`、`wbe_mae_ms`、`wts_f1_*`、`tail3_exact_match`、`rtfx_engine`、`wfc_p95_ms` 等），确保 Milestone 1–3 演进期间无需破坏性改表。

### 3.2 `data/eval.sqlite` 完整建表契约

```sql
-- 1. 数据集版本注册表（不可变资产快照）
CREATE TABLE datasets (
  dataset_id TEXT PRIMARY KEY,          -- 如 'tier0-smoke-v1.0', 'golden-v1.0'
  name TEXT NOT NULL,
  version TEXT NOT NULL,
  manifest_sha256 TEXT NOT NULL,        -- 锁定 manifest.jsonl 内容 SHA-256
  sample_count INTEGER NOT NULL,
  speech_sample_count INTEGER NOT NULL, -- is_non_speech = 0 的有效语音样本数
  non_speech_count INTEGER NOT NULL,    -- is_non_speech = 1 的静音/底噪红线夹具数
  total_duration_ms INTEGER NOT NULL,
  manifest_path TEXT NOT NULL,          -- 支持相对 data/datasets/ 或外部绝对路径
  created_at TEXT NOT NULL
);

-- 2. 数据集样本索引表（镜像 manifest 元数据，支撑 SQL 快速多维切片过滤）
CREATE TABLE dataset_samples (
  dataset_id TEXT NOT NULL REFERENCES datasets(dataset_id) ON DELETE CASCADE,
  sample_id TEXT NOT NULL,
  tier TEXT NOT NULL CHECK (tier IN ('tier0_smoke', 'tier1_golden', 'tier2_stress')),
  speaker_id TEXT NOT NULL,
  language TEXT NOT NULL,
  duration_ms INTEGER NOT NULL,
  sample_rate INTEGER NOT NULL CHECK (sample_rate IN (8000, 16000)),
  speech_onset_ms REAL,
  speech_offset_ms REAL,
  is_non_speech INTEGER NOT NULL DEFAULT 0,
  tags_json TEXT NOT NULL,              -- JSON: { domain, acoustic, phenomena[] }
  ground_truth_json TEXT NOT NULL,      -- JSON: { refFormatted, refSpoken, entities[], itnSpans }
  word_alignments_json TEXT NOT NULL,   -- JSON: WordAlignment[] 物理强制对齐词边界
  audio_rel_path TEXT NOT NULL,
  audio_sha256 TEXT NOT NULL,
  PRIMARY KEY (dataset_id, sample_id)
);

-- 3. 模型与适配器注册表
CREATE TABLE providers (
  provider_id TEXT PRIMARY KEY,         -- 如 'azure-mai-2.5-batch', 'azure-mai-2-stream', 'local-whisper-http'
  adapter_kind TEXT NOT NULL,           -- 如 'azure-mai-fast', 'azure-mai-realtime', 'openai-whisper-http', 'mock'
  display_name TEXT NOT NULL,
  model_name TEXT NOT NULL,
  model_version TEXT NOT NULL,
  location TEXT NOT NULL CHECK (location IN ('cloud', 'local')),
  capabilities_json TEXT NOT NULL,      -- JSON: ProviderCapabilities (6 项显式布尔声明)
  default_config_json TEXT NOT NULL,    -- JSON: 默认 EvalInvokeConfig
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- 4. 评测运行批次表（每次跑模型生成一条记录，支持任意粒度样本子集运行）
CREATE TABLE eval_runs (
  run_id TEXT PRIMARY KEY,
  dataset_id TEXT NOT NULL REFERENCES datasets(dataset_id),
  provider_id TEXT NOT NULL REFERENCES providers(provider_id),
  mode TEXT NOT NULL CHECK (mode IN ('batch', 'streaming')),
  selector_json TEXT NOT NULL,          -- JSON: DatasetRunSelector（记录 tiers/slices/languages/tags/sampleIds/limit 过滤条件）
  selected_sample_count INTEGER NOT NULL, -- 本次粒度选择器实际命中的运行样本数（纳入同构可比性硬校验）
  selected_samples_sha256 TEXT NOT NULL,-- 命中样本有序 sampleId 列表 + manifestSha256 的复合指纹
  status TEXT NOT NULL CHECK (status IN ('running', 'completed', 'failed', 'aborted', 'harness_saturated')),
  config_fingerprint TEXT NOT NULL,     -- 数据集哈希 + 模型版本 + 推理超参 + 正则器版本 SHA-256
  invoke_config_json TEXT NOT NULL,     -- JSON: concurrency, chunkMs, hotwords, enableItn, extraParams
  normalizer_version TEXT NOT NULL,     -- 当前计分使用的纯 TS 正则化引擎版本号
  env_snapshot_json TEXT NOT NULL,      -- JSON: OS, CPU/RAM, Bun 版本, clientLoopLagP99Ms, lateChunkPct
  batch_wall_ms REAL,                   -- Batch 模式批次全局起止墙钟跨度（用于计算吞吐 RTFx）
  trace_dir TEXT NOT NULL,              -- 指向 data/runs/<run_id>/traces 不可变轨迹目录
  started_at TEXT NOT NULL,
  completed_at TEXT,
  scored_at TEXT
);

-- 5. 样本级计分与对齐明细表（支持 Zero-Cost Rescore 原地幂等覆盖更新）
CREATE TABLE sample_scores (
  run_id TEXT NOT NULL REFERENCES eval_runs(run_id) ON DELETE CASCADE,
  sample_id TEXT NOT NULL,
  call_status TEXT NOT NULL CHECK (call_status IN ('ok', 'empty', 'timeout', 'error')),
  error_message TEXT,

  -- 文本输出与编辑距离对齐路径
  hyp_raw TEXT,
  hyp_normalized TEXT,
  norm_alignment_json TEXT,             -- 声学轨对齐序列 [{op:'eq'|'sub'|'del'|'ins', ref, hyp, startMs, endMs}]
  fmt_alignment_json TEXT,              -- 书面轨对齐序列

  -- 声学轨（Normalized Track）原子计数
  norm_s INTEGER,
  norm_d INTEGER,
  norm_i INTEGER,
  norm_n INTEGER,
  norm_error_rate REAL,                 -- 仅用于单样本 Bad Case 排序，全局聚合严禁对此列求算术平均

  -- 书面轨（Formatted Track）原子计数
  fmt_s INTEGER,
  fmt_d INTEGER,
  fmt_i INTEGER,
  fmt_n INTEGER,
  fmt_error_rate REAL,

  -- 实体、热词偏置与格式化专项计数（M1 落地基础列，M2 激活 B-WER/标点/ITN/时间戳）
  entity_total INTEGER NOT NULL DEFAULT 0,
  entity_hits INTEGER NOT NULL DEFAULT 0,
  biased_err INTEGER,                   -- B-WER 分子（落入热词跨度的错误 + 误插热词）
  biased_n INTEGER,                     -- B-WER 分母
  unbiased_err INTEGER,                 -- U-WER 分子
  unbiased_n INTEGER,                   -- U-WER 分母
  punct_tp INTEGER,
  punct_fp INTEGER,
  punct_fn INTEGER,
  itn_forbid_total INTEGER,
  itn_forbid_preserved INTEGER,
  tail3_exact_match INTEGER,            -- 句尾最后 3 个参考单元是否精确匹配 (0/1/NULL)

  -- 词级时间戳精度计数（supportsWordTimestamps = true 时填充）
  wbe_abs_err_sum_ms REAL,              -- 匹配词对首尾绝对误差总和
  wbe_matched_count INTEGER,            -- 匹配词对数量
  wts_ref_count INTEGER,
  wts_hyp_count INTEGER,
  wts_tp_20ms INTEGER,
  wts_tp_50ms INTEGER,
  wts_tp_100ms INTEGER,

  -- 红线护栏标记
  false_emission INTEGER NOT NULL DEFAULT 0, -- 非语音夹具是否误吐非空文本 (0/1)
  has_looping INTEGER NOT NULL DEFAULT 0,    -- 是否触发 5-gram 连续 >=4 次死循环 (0/1)

  -- 时效与流式三维指标（毫秒）
  wall_elapsed_ms REAL,
  engine_decode_ms REAL,
  ttft_ms REAL,
  wfc_median_ms REAL,
  stable_latency_median_ms REAL,
  endpoint_latency_ms REAL,
  premature_cutoff INTEGER NOT NULL DEFAULT 0,
  ne_formatted REAL,
  ne_normalized REAL,
  word_timings_json TEXT,               -- JSON: 单样本逐词 {unit, wfcMs, stableLatencyMs} 供全局分位数池化

  -- 人工盲听审计标签（跨 Rescore 持久化保留，按 dataset_id + sample_id + hyp_raw 继承或独立落表保护）
  audit_tag TEXT CHECK (audit_tag IN ('dirty_ground_truth', 'norm_missing_rule', 'confirmed_model_bug')),
  audit_note TEXT,
  PRIMARY KEY (run_id, sample_id)
);

-- 6. 多维切片聚合缓存表（slice_key = 'ALL' 为全局大盘，其余如 'lang:zh-en', 'domain:tech', 'acoustic:farfield'）
CREATE TABLE run_slice_aggregates (
  run_id TEXT NOT NULL REFERENCES eval_runs(run_id) ON DELETE CASCADE,
  slice_key TEXT NOT NULL,
  sample_count INTEGER NOT NULL,
  speech_sample_count INTEGER NOT NULL,
  failure_rate REAL NOT NULL,
  empty_rate REAL NOT NULL,

  -- 池化准确度与子分量
  norm_mer REAL,                        -- 严格池化 Σ(S+D+I)/ΣN
  fmt_mer REAL,
  sub_rate REAL,
  del_rate REAL,
  ins_rate REAL,

  -- 业务实体、热词与格式专项聚合
  entity_fnr REAL,
  b_wer REAL,
  u_wer REAL,
  punct_f1 REAL,
  itn_fspr REAL,
  tail3_exact_match_rate REAL,

  -- 词时间戳聚合
  wbe_mae_ms REAL,
  wts_f1_20ms REAL,
  wts_f1_50ms REAL,
  wts_f1_100ms REAL,

  -- 红线护栏聚合
  false_emission_rate REAL,
  looping_rate REAL,

  -- Batch 速度与长音频退化
  rtfx_throughput REAL,
  rtfx_sample_p50 REAL,
  rtfx_sample_p95 REAL,
  rtfx_engine REAL,
  longform_mer_degradation REAL,

  -- Streaming 延迟分位数与闪烁均值
  ttft_p50_ms REAL,
  ttft_p90_ms REAL,
  ttft_p95_ms REAL,
  ttft_p99_ms REAL,
  wfc_p50_ms REAL,
  wfc_p90_ms REAL,
  wfc_p95_ms REAL,
  stable_latency_p50_ms REAL,
  stable_latency_p90_ms REAL,
  stable_latency_p95_ms REAL,
  stable_latency_p99_ms REAL,
  endpoint_p50_ms REAL,
  endpoint_p95_ms REAL,
  premature_cutoff_rate REAL,
  ne_formatted_mean REAL,
  ne_normalized_mean REAL,
  PRIMARY KEY (run_id, slice_key)
);

CREATE INDEX idx_runs_dataset_mode ON eval_runs(dataset_id, mode);
CREATE INDEX idx_runs_provider ON eval_runs(provider_id, started_at DESC);
CREATE INDEX idx_sample_scores_err ON sample_scores(run_id, norm_error_rate DESC);
```

> **Rescore 审计标签保护约定**：执行 `Rescore` 重建 `sample_scores` 时，先在事务内暂存该 `run_id` 已有的 `(sample_id, audit_tag, audit_note)`，重算写入后按 `sample_id` 自动回填人工盲听标注，避免离线重算冲掉人工审计结论。

---

## 4. MVVM 严格分层与 `@nocoo/basalt` 前端工作台设计

### 4.1 MVVM 三层职责隔离

`packages/web` 严格执行 **Model – ViewModel – View** 物理分层，确保全部业务逻辑可脱离浏览器 DOM 在 `L1 Unit` 中高速单测：

| 层级 | 目录归属 | 硬性边界与职责 | 质量槽位归属 |
| :--- | :--- | :--- | :--- |
| **Model** | `packages/shared/src/`、`packages/core/src/`、`packages/web/src/api/` | 共享领域类型与 Zod Schema、后端双轨引擎、计分器、SQLite DAO，以及前端纯异步 API / SSE 传输客户端。严禁引入 React。 | `L1 Unit` + `L3 Integration` |
| **ViewModel** | `packages/web/src/viewmodels/` | 1. 纯 TS 状态内核（`*.state.ts`）：排行榜过滤排序、帕累托前沿包络求解、同构对比告警计算、切片加权打分、音频片段 `[startMs - 1500, endMs + 1500]` 裁剪计算、流式时间轴帧插值回放状态机。<br>2. 薄 Hook 适配层（`use*ViewModel.ts`）：仅做 React 状态订阅与事件绑定，零直接 DOM 操作。 | `L1 Unit`（`v8` 覆盖率 `>= 90% lines / 85% branches`，严禁 `jsdom` / `@testing-library/react` `render()`） |
| **View** | `packages/web/src/views/`、`packages/web/src/components/` | 纯展示 `.tsx` 组件，基于 `@nocoo/basalt` Design Token 构建。禁止硬编码颜色/间距/圆角，禁止使用裸 `<button>`/`<input>`/`<select>`，正文与功能字号不小于 `11px`，**禁止在 `.tsx` 中直接调用 `fetch` 或 `EventSource`**。 | `L4 E2E`（单一 Desktop Chromium 核心冒烟旅程） |

### 4.2 `@nocoo/basalt` 壳层与五大核心视图规划

前端根部挂载 `ThemeProvider`（支持 Light / Dark 双主题切换，高密度深色工程视图零眩光）、`AccentProvider`、`TooltipProvider` 与全局单一 `<Toaster />`，主框架采用 `AppShell` + 可折叠 `Sidebar` + `PageHeader` + `LayerCard` 哑光表面层级，聚焦 **5 个高纵向信息密度视图**：

1. **`Leaderboard & Pareto`（双轨总榜与帕累托前沿视图）**
   - `PageHeader` 集成 `Batch Track / Streaming Track` 与 `Normalized 声学态 / Formatted 书面态` 顶层切换器及数据集选择器。
   - 上半区使用 `@nocoo/basalt/components/chart` 的 `ChartFrame` 包裹 Recharts 散点图：
     - **Batch 态**：X 轴 `RTFx Throughput`，Y 轴 `Normalized MER`，高亮右下方帕累托最优包络线与 `Cloud / Local` 勋章；
     - **Streaming 态**：X 轴 **`Stable Latency P90`**（拒绝易作弊的 `TTFT`），Y 轴 `Normalized MER`，气泡面积映射闪烁擦除率 `NE`。
   - 下半区使用 `@nocoo/basalt/components/data-table` 的 `DataTable` 呈现高密度多列排序总榜：红线超标项（`failureRate > 0.5%`、`loopingRate > 0%`、`falseEmissionRate > 0%`、`prematureCutoffRate > 2%`）及 `harness_saturated` 批次自动显示醒目状态徽章。
2. **`Head-to-Head Compare`（双模型显著性回归与业务加权决策台）**
   - 选定 `Baseline Run (A)` 与 `Candidate Run (B)` 后，首屏执行**同构可比性校验（Comparability Guard）**：数据集 SHA-256 或 `normalizer_version` 不一致时硬性阻断并引导一键 Rescore；`hotwords`、`chunkMs` 或 `Cloud vs Local` 不对称时悬浮软性差异勋章。
   - 展示 **2,000 次按说话人聚类 Paired Bootstrap 95% 置信区间卡片**（显著提升绿标 / 显著退化红标 / 跨零统计噪声灰标）及可自定义权重的业务切片加权总分。
   - 下方展开按 `language`、`domain`、`acoustic`、`phenomena` 分组的切片透视热力对比表与 `Win / Tie / Loss` 样本分布条。
3. **`Audio Diff Inspector`（Bad Case 听音室与流式时间轴重放器）**
   - 支持按单句错误率降序、“A 对 B 错”最大分歧或红线触发样本快速过滤。
   - **字符级对齐 Diff + 即点即播**：并排展示 `Reference` vs `Model A` vs `Model B` 红绿编辑距离对齐（替换、删除、插入分色标记）；**点击任意错词，基于物理 `wordAlignments` 通过 HTTP Range + Web Audio API 即刻播放该词前后 `±1.5s` 原声切片**。
   - **Streaming 专属流式时间轴重放器（Stream Timeline Scrubber）**：在同一毫秒时间轴上叠加音频波形、真实物理词边界条与 `.stream.jsonl` 中的历次 `partial / final` 气泡，拖动滑块逐帧重现模型“抢先猜词 → 几百毫秒后擦除重写”的动态过程。
   - 支持一键为样本打标 `dirty_ground_truth`、`norm_missing_rule` 或 `confirmed_model_bug`。
4. **`Runs & Rescore Manager`（评测任务调度与零成本重算中心）**
   - 勾选已注册 Provider、数据集与 `tier`、配置并发度或 `chunkMs` 发起评测；通过 SSE 实时展示样本进度条与 **`clientLoopLagMs` 压测端健康度指示灯**。
   - 提供 **One-Click Rescore** 按钮：升级纯 TS 正则化词典或发布修订版数据集后，基于本地 `data/runs/*/traces/` 在数秒内重刷全历史 Run 指标并更新 `scored_at`。
5. **`Providers & Settings`（混合模型与本地数据目录管理）**
   - 可视化配置 Larky MAI 网关（`baseUrl`、`apiKey` 脱敏前缀、`streamingDeployment`）、本地 Whisper HTTP 端点（指向 `~/workspace/references/` 启动的本地服务端口）及外挂数据集目录，存入 `data/app.sqlite`（`0600`），并提供一键 **Test Connection / Warm-up Probe**。

---

## 5. 验证标准

- **存储与隔离验证**：确认 `.gitignore` 完全覆盖 `data/`、`.env*`（除 `.env.example`）与 `*.sqlite*`；`git status` 在跑完完整评测与生成 Trace 后保持 100% 干净；`data/app.sqlite` 文件权限恒为 `0600`。
- **Schema 完整性验证**：在 `bun:sqlite` WAL 模式下执行建表、插入、级联删除与并发读写集成测试，确认 `sample_scores` 与 `run_slice_aggregates` 全部基础及专项列可无损完成 `Zero-Cost Rescore` 幂等覆盖并保留 `audit_tag`。
- **Basalt 设计与 MVVM 合规验证**：通过 `system1-design-basalt` D0–D6 标准核查双主题表面层级、零裸 HTML 表单控件、`>= 11px` 字号下限，且 `packages/web/src/viewmodels/*.state.ts` 在无 DOM 环境下达到 `90/85` 单元测试覆盖率。

---

## 6. 待定与后续演进事项

1. **Caddy 本地开发域名正式注册**：当前处于架构设计定稿阶段；进入 Milestone 2 启动 Web 服务前，通过 `system0-machine-caddy` 将 `speedo.dev.hexly.ai`（主端口 `7068`，派生 `17068 / 27068 / 37068`）正式写入 `registry.json` 并执行 `caddyctl.py apply`。
2. **本地真流式引擎扩展**：Milestone 1 本地侧聚焦 `mlx-whisper / faster-whisper / whisper.cpp`（`supportsBatch: true, supportsStreaming: false`）；后续若需对比本地真流式模型，可在 `~/workspace/references/` 部署 `sherpa-onnx`（Parakeet-TDT / Zipformer）WebSocket 服务并新增薄 Adapter，核心 Runner 与 SQLite Schema 无需任何改动。
