# 02 · 混合模型适配、双轨执行引擎与双态计分规范

> 本文档定义 `speedo` 的 `AsrModelAdapter` 强类型契约、首批标杆模型（经 Larky Gateway 代理的 Azure MAI 双擎与本地 Whisper 服务）协议细则、六阶段双轨执行生命周期（含标准 RIFF WAV 解析、单调绝对时钟 Pacer 与 2ms 滞后探针）、100% 纯 TypeScript 双态正则化引擎、全量指标数学定义及按说话人聚类的 Paired Bootstrap 统计检验算法。总体拓扑与 SQLite Schema 见 [01-architecture.md](./01-architecture.md)。

---

## 1. 目标

建立一套**跨云端与本地推理后端完全公平、计时与文本口径绝对无歧义、且支持毫秒级纯 TS 离线重算**的执行与计分内核：

- 消除不同流式协议（全句覆盖 vs 多段 `segmentId` 增量 vs Token Delta）在计分层的语义分歧；
- 消除含扩展元数据块的 WAV 文件硬切 44 字节导致的音频头噪音污染；
- 消除句内同形重复字词在流式中间态下的 `WFC` 错配歧义；
- 在零 Python 运行时依赖的前提下实现中英混杂双态正则化与 2,000 次聚类 Bootstrap 显著性检验。

---

## 2. 混合模型统一接入契约（Provider Adapter）

无论是商业云端 API（REST Multipart / WebSocket）还是运行在本机 `~/workspace/references/` 下的本地推理服务，均统一实现 `AsrModelAdapter` 接口（单个 Adapter 控制在 80–160 行纯 TypeScript）。

### 2.1 核心 TypeScript 接口契约（`@speedo/shared`）

```typescript
export type DeploymentLocation = "cloud" | "local";

export interface ProviderCapabilities {
  supportsBatch: boolean;
  supportsStreaming: boolean;
  /** 是否实时推送中间假设（Partial）；仅句末吐唯一终包的伪流式须设为 false */
  supportsPartials: boolean;
  /** 是否原生返回词级时间戳 */
  supportsWordTimestamps: boolean;
  /** 是否支持注入上下文热词或 Prompt 偏置 */
  supportsContextualBiasing: boolean;
  /** 是否原生输出带标点、大小写与 ITN 的书面格式文本 */
  outputsFormattedText: boolean;
}

export interface EvalInvokeConfig {
  language?: string;
  hotwords?: string[];
  enableItn?: boolean;
  /** Batch 并发度（默认 1 测单流延迟；8/16/32 测吞吐极限） */
  concurrency?: number;
  /** Streaming 推流分块毫秒数（默认 100ms，可选 160ms / 320ms） */
  chunkMs?: number;
  /** 单样本硬超时毫秒数 */
  timeoutMs?: number;
  /** 模型特定透传超参（如 beam_size, temperature），自动计入 configFingerprint */
  extraParams?: Record<string, string | number | boolean>;
}

export interface ReportedWordTiming {
  word: string;
  startMs: number;
  endMs: number;
  confidence?: number;
}

export interface BatchRawOutput {
  text: string;
  words?: ReportedWordTiming[];
  /** 本地引擎或云端响应报文自报的纯解码耗时（剥离公网上传 I/O 开销） */
  engineReportedDecodeMs?: number;
  /** 完整保留模型原始响应报文以便审计与离线重解析 */
  rawPayload: unknown;
}

export type StreamEventType = "partial" | "final" | "endpoint" | "error";

export interface StreamNormalizedEvent {
  type: StreamEventType;
  /**
   * 【契约收敛约束】Adapter 内置 segment 状态机维护的「整条音频截至当前的全句累积拼接文本」
   * 下游 NE 闪烁率、WFC 与 Stable Latency 统一且仅消费此全句视图
   */
  cumulativeText: string;
  /** 当前活跃段（segmentId）自身的局部文本，供调试审计 */
  segmentText?: string;
  segmentId?: string;
  /** 标识当前段或整句是否已固化不再回改 */
  isFinal: boolean;
  words?: ReportedWordTiming[];
  /** Adapter 在底层 Socket 回调收到报文第一时间、任何重解析前打下的 performance.now() */
  receivedAtMonoMs: number;
  rawPayload: unknown;
}

export interface StreamSessionHandle {
  /** 推入一帧裸 PCM 字节（16-bit Little-Endian Mono，采样率与 sampleMeta 一致） */
  sendAudioChunk(pcmChunk: Uint8Array, seq: number): Promise<void>;
  /** 发送音频流结束信号（EOS），触发服务端冲刷剩余缓冲并返回最终终包 */
  finishAudio(): Promise<void>;
  /** 异常或超时时立即销毁底层连接 */
  abort(): Promise<void>;
  /** 异步产出标准化流式事件序列 */
  events(): AsyncIterable<StreamNormalizedEvent>;
}

export interface AsrModelAdapter {
  readonly providerId: string;
  readonly displayName: string;
  readonly modelName: string;
  readonly modelVersion: string;
  readonly location: DeploymentLocation;
  readonly capabilities: ProviderCapabilities;

  /** 环境预检与无计分热身（本地模型加载显存权重 / 云端建立 TLS 连接池与 Token 预取） */
  warmup?(sampleWavBuffer: Uint8Array, config: EvalInvokeConfig): Promise<void>;

  /** 离线批量转写（supportsBatch === true 时实现） */
  transcribeBatch?(
    wavBuffer: Uint8Array,
    sampleMeta: { sampleId: string; durationMs: number; sampleRate: 8000 | 16000 },
    config: EvalInvokeConfig,
    signal: AbortSignal,
  ): Promise<BatchRawOutput>;

  /** 实时流式会话工厂（supportsStreaming === true 时实现） */
  openStreamSession?(
    sampleMeta: { sampleId: string; durationMs: number; sampleRate: 8000 | 16000 },
    config: EvalInvokeConfig,
    signal: AbortSignal,
  ): Promise<StreamSessionHandle>;
}
```

### 2.2 首批标杆 Provider 协议细则（Milestone 1 落地范围）

#### 1. 云端标杆：经 Larky Gateway 转发的 Azure MAI 双擎（`MAI-Transcribe-2.5` + `MAI-Transcribe-2-Streaming`）

全部 Azure MAI 流量统一经 **Larky Gateway** 转发（由 Larky 网关侧使用 Managed Identity 换取 Entra ID 令牌，本地客户端无需直接持有 Azure 登录态）：

- **统一认证与路由契约**：通过 `LARKY_MAI_BASE_URL`（如 `https://larky.example.com/mai`）与 `LARKY_API_KEY`（`lky_...`）配置，顺序为 **`~/.speedo/app.sqlite` > 环境变量 > `~/.config/larky/keys/speedo.env`（仅测试外自动读取）**。所有请求均校验网关 URL 合法性（允许 `https://` 或回环 `http://127.0.0.1` / `localhost`，拒绝云元数据 IP 与 URL 内嵌凭据），携带 Header **`api-key: <LARKY_API_KEY>`** 并设置 `redirect: "manual"`。
- **Batch 适配器（`azure-mai-2.5` / `azure-mai-2`）**：
  - 能力声明：`supportsBatch: true`, `supportsStreaming: false`, `supportsPartials: false`, `supportsWordTimestamps: false`, `supportsContextualBiasing: true`, `outputsFormattedText: true`。
  - 调用协议：`POST ${LARKY_MAI_BASE_URL}/speechtotext/transcriptions:transcribe?api-version=2025-10-15`（`multipart/form-data` 上传 `audio` WAV 与 `definition` JSON，Header `api-key: <LARKY_API_KEY>`，`redirect: "manual"`）。
  - **接口避坑硬约束**：
    1. `definition.enhancedMode` 固定传 `{ "enabled": true, "model": "MAI-Transcribe-2.5" }`；
    2. **省略多语种 `locales` 数组**（`enhancedMode` 指定模型时传多个 locale 会触发 HTTP 400；省略即原生开启 65 语种 LID 与中英混说 Code-Switching；仅当用户在 `EvalInvokeConfig.language` 显式锁定单一 locale 时才传单元素数组）；
    3. 开启多人会议评测时 `diarization` 仅传 `{ "enabled": true }`，**严禁传 `maxSpeakers`**（接口不支持会报 HTTP 400）；
    4. 热词表 `config.hotwords` 映射至 `definition.phraseList.phrases`（最高支持 10,000 词）。
- **Streaming 适配器（`azure-mai-2-stream`）**：
  - 能力声明：`supportsBatch: false`, `supportsStreaming: true`, `supportsPartials: true`, `supportsWordTimestamps: false`, `supportsContextualBiasing: false`, `outputsFormattedText: true`。
  - 调用协议：连接 `${LARKY_MAI_WS_BASE_URL}/mai/v1/realtime?intent=transcription`（`https://` 映射为 `wss://`，`http://` 映射为 `ws://`，Header `api-key: <LARKY_API_KEY>`）。
  - 会话状态机：
    1. `onopen` 发送 `session.update`（`type: "transcription"`, `format: { type: "audio/pcm", rate: sampleRate }`, `transcription: { model: streamingDeployment }`），等待 `session.updated` 确认后再返回 `StreamSessionHandle`（确保建连握手耗时不污染音频流零点 $t_0$）；
    2. `sendAudioChunk` 将 PCM16 帧编码为 Base64 发送 `input_audio_buffer.append`；
    3. `finishAudio` 发送 `input_audio_buffer.commit`（静默忽略空缓冲告警）并等待尾部 `*.completed` 收齐；
    4. Adapter 内部维护已固化前序段落列表 `committedSegments: string[]`：收到 `*.intermediate` / `*.delta` 时产出 `type: "partial"`, `cumulativeText = [...committedSegments, currentDraft].join("")`；收到 `*.completed` 时将定稿推入 `committedSegments` 并产出 `type: "final"`。

#### 2. 本地标杆：Whisper 本地推理服务家族（`mlx-whisper` / `faster-whisper` / `whisper.cpp`）

- **部署与仓库隔离**：引擎源码、Python `uv` 虚拟环境或 C++ 编译产物以及 GGUF / MLX 权重统一放置在仓外 **`~/workspace/references/`**（例如 `~/workspace/references/asr-study/engines/whisper/`），作为本地常驻 HTTP 守护进程启动，消除每次 CLI 冷启动加载权重的开销。
- **能力诚实声明（严守原则 P3）**：Whisper 编码器原生基于 30 秒固定感受野窗口，不具备原生流式增量解码能力。因此 Adapter 显式声明：
  - `supportsBatch: true`
  - **`supportsStreaming: false`、`supportsPartials: false`**（严禁在 Adapter 外层用滑窗切块伪造流式参与 `Streaming Track` 排名）
  - `supportsWordTimestamps: true`（开启 `timestamp_granularities[]=word` 或 `whisper-server` DTW 词时间戳时）
  - `supportsContextualBiasing: true`（将 `hotwords` 组装进 `prompt` / `initial_prompt`）
  - `outputsFormattedText: true`
- **协议兼容**：对接标准 OpenAI Audio 兼容端点 `POST http://127.0.0.1:<port>/v1/audio/transcriptions`（`response_format=verbose_json`）或 `whisper.cpp` `whisper-server` `/inference` 端点；等待完整文本拷回宿主机内存后打下 `tEnd`，若本地响应报文或响应头（如 `x-decode-ms`）携带纯推理耗时则填入 `engineReportedDecodeMs`。

#### 3. 内置确定性仿真适配器（`deterministic-mock`）

- 同时实现 `Batch` 与 `Streaming`，支持按样本配置注入可控的 `partial` 抢先盲猜与回改闪烁（验证 `WFC < Stable Latency` 与 `NE > 0`）、可控词时间戳偏移、静音虚警吐字、5-gram 死循环与超时错误，支撑离线 `L1/L3/L4` 全链路自动化回归。

---

## 3. 六阶段模型评估生命周期与防失真执行细节

单次评测运行（`EvalRun`）严格按以下 6 个阶段顺序推进：

```mermaid
flowchart TD
    S1["阶段 1：运行指纹锁定\n(数据集 SHA-256 + 模型版本 + 超参 + 正则版本 + 宿主机快照)"] --> S2["阶段 2：无计分预热 Warm-up\n(取 tier0_smoke 2 条短样本预热显存/TLS 连接池，丢弃结果)"]
    S2 --> Branch{"执行模式 mode"}
    Branch -->|"batch"| S3A["阶段 3A：BatchRunner\n• 并发池调度 (Concurrency Pool)\n• 记录 wallElapsedMs 与 engineReportedDecodeMs\n• 区分 ok / empty / timeout / error\n• 落盘 <sample_id>.batch.json"]
    Branch -->|"streaming"| S3B["阶段 3B：StreamingRunner\n• 启动 2ms LoopLagProbe 自检探针\n• 标准 RIFF 解析提取裸 PCM16\n• 单调绝对时钟 Pacer 定速推流\n• 尾追 1.0s 全零静音测自然 Endpointing\n• 落盘 <sample_id>.stream.jsonl"]
    S3A & S3B --> S4["阶段 4：护栏审计 (Harness Audit)\n• 校验 loopLagP99 <= 5.0ms 且 lateChunkPct <= 2%\n• 超限标记 harness_saturated 拦截入榜"]
    S4 --> S5["阶段 5：纯 TS 双态正则化与多维离线计分\n• Normalized 声学轨 + Formatted 书面轨 MER 对齐\n• 实体 / 护栏 / 流式 TTFT · WFC · Stable Latency · NE"]
    S5 --> S6["阶段 6：SQLite 事务入库与多维切片聚合\n• 写入 sample_scores 与 run_slice_aggregates"]
```

### 3.1 标准 RIFF WAV 解析器（替代硬编码 44 字节偏移）

真实工业 WAV 文件常包含 `LIST`、`INFO`、`JUNK` 或扩展 `fmt ` 块，头部长度大于 44 字节。若硬跳过 44 字节直接切帧，会把元数据字节当作高频爆音推入流式模型并导致物理时间轴整体错位。`packages/core/src/audio/wav.ts` 严格执行以下校验与提取：

1. 校验前 4 字节为 `"RIFF"` 且第 8–12 字节为 `"WAVE"`；
2. 按小端序 `chunkId (4B) + chunkSize (uint32LE)` 顺序扫描全部子块（奇数 `chunkSize` 按 RIFF 规范补齐 1 字节 padding）：
   - 读取 `"fmt "` 块：强校验 `audioFormat === 1`（线性 PCM）、`numChannels === 1`（Mono）、`bitsPerSample === 16`、`sampleRate` 与 Manifest 声明（`16000` 或 `8000`）完全一致；不符则立即抛出格式校验错误阻断运行；
   - 定位 `"data"` 块：精确截取 `[dataOffset, dataOffset + dataByteLength)` 作为纯净 PCM16 载荷，并校验计算时长 `dataByteLength / (sampleRate * 2) * 1000` 与 Manifest `durationMs` 偏差 `<= 5ms`。

### 3.2 `StreamingRunner` 单调绝对时钟步进与 Trace 规范

1. **事件循环自检探针（`LoopLagProbe`）**：以 `2ms` 周期运行高精度定时器，持续对比实际唤醒时刻与期望间隔的差值 `lagMs`，汇总本次 Run 的 `clientLoopLagP50Ms / P99Ms / MaxMs`。
2. **音频分帧**：从纯净 PCM16 缓冲区按 `chunkMs`（记为 $c$，默认 `100`）切分为帧序列 $P_0, P_1, \dots, P_{K-1}$，每帧标准字节数为 $\text{sampleRate} \times 2 \times (c / 1000)$（尾帧不足整帧按原长发送并记录真实 `audioEndMs`）。
3. **单调绝对时钟锚定（严禁相对 `sleep(c)`）**：
   - 待 `openStreamSession()` 握手就绪后，打下音频流绝对零点 $t_0 = \text{performance.now()}$；
   - 第 $k$ 帧（对应音频物理结束时刻 `audioEndMs(k)`）的**绝对到期发送时刻**严格定义为：
     $$t_{\text{due}}(k) = t_0 + \text{audioEndMs}(k)$$
   - 每次迭代计算 $\Delta = t_{\text{due}}(k) - \text{performance.now()}$，当 $\Delta > 1\text{ ms}$ 时定时休眠并辅以尾段微调唤醒，随后立即调用 `sendAudioChunk(P_k, k)` 并打下实际发送时刻 $t_{\text{sent}}(k)$；
   - 若发包滞后 $t_{\text{sent}}(k) - t_{\text{due}}(k) > \max(10\text{ ms}, 0.1c)$，累加 `lateChunks++`，但**后续所有帧的 $t_{\text{due}}$ 始终死锁在原始 $t_0$ 上绝不顺延**，真实模拟麦克风硬件采集缓冲追赶。
4. **尾静音注入与收尾**：全部语音帧发完后，继续按同样绝对时钟节拍追加发送 **1.0 秒（1,000ms）全零静音 PCM 帧**（检验模型自然 VAD Endpointing 是否及时触发），随后调用 `finishAudio()` 等待最终 `final` 事件或超时收口。
5. **不可变 Trace 落盘格式**：
   - **Batch Trace（`<sample_id>.batch.json`）**：记录 `sampleId`、`startedAtMonoMs`、`wallElapsedMs`、`callStatus`、`errorMessage`、`output`（含 `text`、`words`、`engineReportedDecodeMs`、`rawPayload`）。
   - **Streaming Trace（`<sample_id>.stream.jsonl`）**：按事件发生顺序逐行追加：
     ```jsonl
     {"kind":"session_open","sampleId":"zh_en_0042","t0MonoMs":104520.12,"sampleRate":16000,"chunkMs":100}
     {"kind":"chunk_sent","seq":0,"audioEndMs":100,"dueOffsetMs":100.0,"sentOffsetMs":100.3,"lagMs":0.3,"isTailSilence":false}
     {"kind":"event_recv","seq":1,"recvOffsetMs":412.8,"eventType":"partial","isFinal":false,"segmentId":"0","cumulativeText":"我们在","rawPayload":{}}
     {"kind":"event_recv","seq":2,"recvOffsetMs":1520.3,"eventType":"partial","isFinal":false,"segmentId":"0","cumulativeText":"我们在 Cloudflare","rawPayload":{}}
     {"kind":"chunk_sent","seq":115,"audioEndMs":11600,"dueOffsetMs":11600.0,"sentOffsetMs":11600.4,"lagMs":0.4,"isTailSilence":true}
     {"kind":"eos_sent","sentOffsetMs":12500.2}
     {"kind":"event_recv","seq":38,"recvOffsetMs":12740.6,"eventType":"final","isFinal":true,"segmentId":"0","cumulativeText":"我们在 Cloudflare Workers 上部署了 v2.5 版本的接口。","rawPayload":{}}
     {"kind":"session_close","callStatus":"ok","totalSentChunks":125,"lateChunks":0}
     ```

---

## 4. 纯 TS 双态正则化与核心计分数学定义

### 4.1 双态纯 TS 正则化引擎（`normalizerVersion` 版本化）

为保障 **3 秒全量历史离线 Rescore** 且不引入任何 Python / Kaldi FST 运行时依赖，`packages/core/src/scoring/normalizer.ts` 采用 **100% 纯 TypeScript 确定性规则引擎 + 版本化 JSON 词典**（任何规则或词典改动递增 `normalizerVersion`，如 `"norm-ts-v1.0.0"`）：

1. **声学解码轨（Normalized Track）**：模型输出 `hyp` 与样本口语真值 `refSpoken` **执行完全相同的 `normalizeSpoken(text, language)`**：
   - Unicode `NFKC` 归一化 → 全角字符转半角 → 拉丁字母全部转小写；
   - 识别结构化数字模式（年份、小数/版本号如 `2.5`、百分比、货币符号、基数词與序数词）：**按数字相邻上下文字符语种确定性展开**——当数字紧邻 CJK 字符或样本主语种为 `zh` 且无紧邻英文前缀时展开为标准中文读音（如 `25%` → `百分之二十五`，`3.14` → `三点一四`）；当紧邻拉丁字母前缀/后缀（如英文语境中的版本号）或主语种为 `en` 时展开为英文读音，并通过版本化等价缩略词典统一英文常见缩写（`"we're"` → `"we are"`，`"don't"` → `"do not"`）与常见中英数字边界惯用读法；
   - 剥离全部中英文标点与多余空白。
2. **书面交付轨（Formatted Track）**：仅对 `hyp` 与 `refFormatted` 执行首尾空白裁剪、连续空白折叠与 `NFKC` 统一，完整保留大小写、标点符号与阿拉伯数字格式。

### 4.2 混合原子分词（MER Tokenization）与语料池化公式

- **统一计分单元切分 $U = [u_1, u_2, \dots, u_N]$**：
  - **CJK 字符**（汉字、假名、韩文音节）：每个字符独立作为一个原子单元；在 `Formatted` 轨中，每个标点符号同样作为独立原子单元参与对齐；
  - **拉丁/西里尔等空格分隔文字**：连续字母或数字组成的完整词作为一个原子单元。
  - *退化一致性*：纯英文语料自动等价于标准 **WER**；纯中文语料自动等价于标准 **CER**；中英混说语料即为工业界标准 **MER（Mixed Error Rate）**。
- **语料级池化错误率（严禁单句错误率求算术平均）**：
  对有效语音样本子集（`isNonSpeechFixture === false` 且 `callStatus in ('ok', 'empty')`，$N_i > 0$；注：`timeout` 与 `error` 独立计入 `failureRate`，不混入 MER 分母）：

  $$\text{Pooled MER} = \frac{\sum_{i=1}^{M} (S_i + D_i + I_i)}{\sum_{i=1}^{M} N_i} \times 100\%$$

  并同步输出替换率 $\text{SubRate} = \frac{\sum S_i}{\sum N_i}$、删除率 $\text{DelRate} = \frac{\sum D_i}{\sum N_i}$、插入率 $\text{InsRate} = \frac{\sum I_i}{\sum N_i}$。

### 4.3 通用护栏、实体与 Batch 专轨指标

1. **调用失败率（`failureRate`）与空返回率（`emptyRate`）**：分别统计 `callStatus in ('timeout', 'error')` 与语音样本返回空串 `callStatus === 'empty'` 占总测试样本的比例。
2. **核心业务实体漏识率（`entityFnr`）**：统计全部有效样本 `entities` 在参考真值中的总出现次数 $N_{\text{ent}}$ 与预测文本中完整精确命中次数 $H_{\text{ent}}$：
   $$\text{Entity FNR} = \left(1 - \frac{\sum H_{\text{ent}}}{\sum N_{\text{ent}}}\right) \times 100\%$$
3. **静音虚警发射率（`falseEmissionRate`）**：仅在 `isNonSpeechFixture === true`（$N=0$）的非语音夹具集 $F$ 上统计，剥离空白与纯标点后只要字符数 $>0$ 即计为虚警：
   $$\text{False Emission Rate} = \frac{|\{f \in F : \text{len}(\text{stripPunct}(y_f)) > 0\}|}{|F|} \times 100\%$$
4. **重复死循环率（`loopingRate`）**：检测任意 5-gram 原子序列连续重复出现 $\ge 4$ 次的退化样本占比。
5. **Batch 逆实时率（`rtfxThroughput` & `rtfxEngine`）**：
   $$\text{RTFx}_{\text{throughput}} = \frac{\sum_{i \in \text{ok}} \text{durationMs}_i}{T_{\text{batch\_wall}}}, \quad \text{RTFx}_{\text{engine}} = \frac{\sum_{i \in \text{ok}} \text{durationMs}_i}{\sum_{i \in \text{ok}} \text{engineDecodeMs}_i}$$

### 4.4 Streaming 三维防作弊指标与多段对齐规范

设单条流式样本在 `.stream.jsonl` 中收到的累积文本经 Normalized 分词后的原子序列为 $O_1, O_2, \dots, O_M$（对应相对 $t_0$ 的接收偏移为 $\tau_1, \tau_2, \dots, \tau_M$，$O_M$ 为最终定稿），参考真值原子序列为 $R = [r_1, \dots, r_N]$，外部物理词结束时间为 $t_{j,\text{end}} = \text{wordAlignments}[j].\text{endMs}$：

1. **首包感知延迟（`ttftMs`）**：当且仅当 `capabilities.supportsPartials === true` 且存在非空事件 $O_{\text{first}}$ 时：
   $$\text{TTFT} = \tau_{\text{first}} - \text{speechOnsetMs}$$
   若 `supportsPartials === false`，`ttftMs` 固定记为 `NULL`（前端展示 `N/A`），禁止伪流式模型混入首包榜。
2. **首次正确延迟（`wfcMs`）与稳定锁定延迟（`stableLatencyMs` / WFF）**：
   先将最终输出 $O_M$ 与参考序列 $R$ 做全局最小编辑距离对齐（当存在多条等价最优路径时，固定按 `eq > sub > del > ins` 优先级消歧以保证 100% 确定性），取出所有最终正确匹配（`op === 'eq'`）的词对 $(r_j, \text{index } \hat{k}_j \text{ in } O_M)$：
   - **首次正确延迟（WFC，消除同形重复词歧义的严格定义）**：对每个历史事件 $m \in [1, M]$，将中间序列 $O_m$ 与参考全句 $R$ 执行相同的确定性最小编辑距离对齐；找到参考位置 $j$ 第一次在对齐路径中被判为 `eq` 的事件下标 $m_{\text{first}}(j)$：
     $$\text{WFC}(r_j) = \tau_{m_{\text{first}}(j)} - t_{j,\text{end}}$$
   - **稳定锁定延迟（Stable Latency / WFF）**：从终稿 $M$ 向前倒推回溯，找到最小下标 $m_{\text{stable}}(j) \in [1, M]$，满足对任意 $m \in [m_{\text{stable}}(j), M]$，中间输出 $O_m$ 的长度均 $\ge \hat{k}_j + 1$ 且前缀子序列 $O_m[0 \dots \hat{k}_j]$ 与终稿前缀 $O_M[0 \dots \hat{k}_j]$ **逐单元完全相等、再无任何撤回或改写**：
     $$\text{Stable Latency}(r_j) = \tau_{m_{\text{stable}}(j)} - t_{j,\text{end}}$$
   - **全局分位数池化**：每条样本的逐词 `wfcMs` 与 `stableLatencyMs` 数组存入 `sample_scores.word_timings_json`；计算全局或切片的 `P50 / P90 / P95 / P99` 时，将该切片下**全部匹配词的延迟池化后求分位数**（而非对单句中位数再求分位数）。
3. **话轮端点延迟（`endpointLatencyMs`）与过早截断率（`prematureCutoffRate`）**：
   记最后一次改变文本内容或收到最终 `isFinal === true` / `endpoint` 的事件偏移为 $\tau_{\text{final}}$：
   - 若 $\tau_{\text{final}} < \text{speechOffsetMs} - 50\text{ ms}$，判定为**过早截断（Premature Cutoff）**，计入 `prematureCutoffRate` 且不混入正常 `endpointLatencyMs` 分位数；同时核算每句末尾 3 个参考单元全部被 `eq` 命中的比例 `tail3ExactMatchRate`；
   - 未截断样本计算 $\text{Endpoint Latency} = \tau_{\text{final}} - \text{speechOffsetMs}$。
4. **双轨归一化擦除率（`neFormatted` & `neNormalized`）**：
   分别在 Formatted 原子序列与 Normalized 原子序列上计算相邻事件的最长公共前缀 $\text{LCP}(O_{m-1}, O_m)$（当 $|O_M| > 0$ 时）：
   $$\text{NE} = \frac{\sum_{m=2}^{M} \left( |O_{m-1}| - |\text{LCP}(O_{m-1}, O_m)| \right)}{|O_M|}$$
   通过对比 `neFormatted` 与 `neNormalized` 的落差，自动区分“底层声学解码不稳”与“流式标点/大小写/ITN 反复改写”。
5. **流式-离线精度折损（`streamingOfflineGap`）**：同模型（或同家族配对模型，如 MAI `2-Streaming` vs `2.5`）在同一测试集上的 $\text{MER}_{\text{streaming}} - \text{MER}_{\text{batch}}$。

### 4.5 M1 与 M2 指标分期实装边界

SQLite 表结构在 M1 一次性建齐全部列；计分计算器按以下两期激活：

| 阶段 | 激活并测试验证的指标全集 |
| :--- | :--- |
| **Milestone 1（核心双轨闭环）** | 双态 `norm_mer / fmt_mer`（及 `sub/del/ins`）、`entity_fnr`、`tail3_exact_match_rate`、`failure_rate / empty_rate`、`false_emission_rate`、`looping_rate`、`rtfx_throughput / rtfx_sample_p50/p95 / rtfx_engine`、`ttft`、`wfc`、`stable_latency`、`endpoint_latency`、`premature_cutoff_rate`、`ne_formatted / ne_normalized`、Clustered Paired Bootstrap |
| **Milestone 2（精细诊断扩展）** | 热词偏置拆解 `b_wer / u_wer`、标点恢复 `punct_f1`、禁转数字习语保留率 `itn_fspr`、词级时间戳精度 `wbe_mae_ms` & `wts_f1@20/50/100ms`、30min 拼接长音频切分边界退化 `longform_mer_degradation` |

---

## 5. 按说话人聚类的配对 Bootstrap 显著性检验

对比同一测试集上的两个 Run（Baseline $A$ vs Candidate $B$）时，`packages/core/src/scoring/bootstrap.ts` 执行确定性聚类重采样：

1. **同构前置校验**：核对 `dataset_id`、`manifest_sha256` 与 `normalizer_version` 完全一致；不一致时拒绝输出显著性结论并提示先执行 `Rescore`。
2. **按 `speakerId` 建簇**：将两个 Run 共同参与计分的有效语音样本按 `speakerId` 聚合为 $G$ 个说话人簇 $\{C_1, \dots, C_G\}$，预先缓存每个簇的汇总四元组 $(E_{A,g}, N_g, E_{B,g})$（其中 $E = S + D + I$），使后续 2,000 次重采样简化为纯整数加法，在 Bun 中耗时 `< 5ms`。
3. **固定种子配对重采样（$B = 2000$）**：使用确定性伪随机数发生器（如 `xoshiro128**`，种子由 `runIdA + ":" + runIdB + ":" + sliceKey` 哈希派生）：
   - 第 $b$ 轮有放回地随机抽取 $G$ 个簇下标 $g_1, \dots, g_G \in \{1 \dots G\}$；
   - 计算配对池化差值：
     $$\Delta^{(b)} = \frac{\sum_{t=1}^{G} E_{B, g_t} - \sum_{t=1}^{G} E_{A, g_t}}{\sum_{t=1}^{G} N_{g_t}} \times 100\%$$
4. **置信区间与决策定级**：将 $\{\Delta^{(1)}, \dots, \Delta^{(2000)}\}$ 升序排列，取 2.5% 与 97.5% 分位组成 95% 置信区间 $[\Delta_{\text{low}}, \Delta_{\text{high}}]$：
   - $\Delta_{\text{high}} < 0$：**显著优于基线（`statistically_better`, $p < 0.05$）**；
   - $\Delta_{\text{low}} > 0$：**显著劣于基线（`statistically_worse`, $p < 0.05$）**；
   - $\Delta_{\text{low}} \le 0 \le \Delta_{\text{high}}$：**统计噪声 / 平手（`inconclusive_noise`）**。

---

## 6. 验证标准

- **确定性黄金夹具单测（`L1 Unit`）**：
  - 构造中英混杂、标点大小写差异、数字读音边界、同形重复字词、流式抢跑回改（`WFC = 80ms` 但 `Stable Latency = 620ms`）、多段 `segmentId` 推进、静音虚警、5-gram×4 死循环与含 `LIST/INFO` 扩展块的 WAV 二进制夹具，逐一断言计分结果精确到小数点后 4 位。
  - 验证同一对 Run 多次调用 Bootstrap 返回完全相同的置信区间与 $p$ 值。
- **Pacer 与 LoopLag 自检验证**：在单元测试与集成测试中注入人为事件循环阻塞（如同步自旋 `15ms`），验证 `LoopLagProbe` 准确捕获 `loopLagP99 > 5.0ms` 并将该 Run 状态自动置为 `harness_saturated`。

---

## 7. 待定与后续演进事项

1. **`MAI-Transcribe-2.5` 流式端点升级**：当前 Azure AI Foundry 实时流由 `MAI-Transcribe-2-Streaming` 承载，批量高精由 `MAI-Transcribe-2.5` 承载；待上游开放 `2.5` 实时流部署后，仅需在 `Providers & Settings` 新增一条配置即可同台测定 `2.5` 自身的 `Streaming-Offline Gap`。
2. **多人重叠语音 `tcpWER`（Time-Constrained Minimum Permutation WER）**：在 `tier2_stress` 引入多说话人会议长音频时，利用 `MAI-Transcribe-2.5` 返回的 `speaker` 标签扩展基于时间约束与说话人排列组合的 `tcpWER` 计分器。
