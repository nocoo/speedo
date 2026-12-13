import type { ProviderCapabilities } from '@speedo/shared'
import type { RunVocabInfo } from './run-identity.state.ts'

const METRIC_LABEL_TOOLTIPS: Record<string, string> = {
	TTFT: '首字延迟 (Time To First Token)：从音频覆盖真实首词起算，到流式模型吐出第一个有效字符的时间。',
	P90: 'P90 稳定延迟 (Stable Latency P90)：90% Case 的终稿前缀锁定延迟，衡量终稿真正不再回改的实时体验。',
	WFC: '词定稿完成延迟 (Word Finalization Completion)：词界出现到流式输出稳定匹配该词的时间间隔。',
	NE: '归一化擦除率 (Normalized Erasure)：流式中间结果累计擦除/回改单元数 ÷ 最终文本单元数（可超过 100%，如 392.4% 表示平均每个终稿词/字在流式阶段被回改 3.92 次），越低越稳。',
	Wall: '端到端总耗时 (Wall Elapsed)：从发起请求到收到完整转写结果的总耗时。',
	'Best MER':
		'本组最佳混合错误率 (Best Mixed Error Rate)：中文按字、英文按词统计的最低错误率，越低越好。',
	t: '时间轴游标位置：当前回放时间点与流式会话总时长的相对进度。',
	Sent: '已送音时长 (Sent Audio End)：截至当前时间游标，客户端累计发送给流式接口的音频时长。',
	Rev: '中间结果修订次数 (Partial Revisions)：流式推流期间 Partial 假说发生文本修改的累计次数。',
	Erased: '累计擦除字符数 (Erased Chars)：流式推流期间因为回改而被撤回或覆盖的累计字符数。',
}

const SLICE_TOOLTIPS: Record<string, string> = {
	en_mfa_latency:
		'英语清洗长句与 MFA 词边界延迟切片：自带物理词级时间戳，用于锚定流式延迟与断句质量。',
	zhen_codeswitch: '中英夹杂 (Code-Switching) 切片：考察双语混合语境下的语种切换、词形拼写与漏译。',
	entity_and_itn:
		'专有名词与逆文本正则 (Entity & ITN) 切片：重点考察数字、货币、日期、品牌与人名实体还原。',
	multilingual_parallel: '多语种平行语义切片：对比模型在不同语种下的跨语种稳健性与格式一致度。',
	redline_and_longform:
		'静音噪声红线与长音频切片：含纯静音/粉红白噪/工频底噪及长段音频，用于拦截幻觉吐字与循环崩溃。',
}

const UNEXPECTED_BEHAVIOR_TOOLTIPS: Record<string, string> = {
	RepeatingInput: '重复循环 (Repeating / Looping)：模型连续重复相同 5-gram 短语或死循环输出。',
	NoMeaningfulOutput:
		'空输出 / 无有效内容 (No Meaningful Output)：有效语音 Case 返回空串、纯标点或无意义占位字符。',
	Hallucination:
		'非语音幻觉误输出 (False Emission)：纯静音或背景噪声切片上凭空吐字（如 "Thank you."）。',
	IncorrectLanguage:
		'语种错判 / 繁简脚本漂移 (Wrong Language / Script)：整句被识别为错误语种或繁简体系错位。',
	PrematureCutoff: '过早截断 / 尾词丢失 (Premature Cutoff)：句尾连续 3 词缺失或流式提前闭流丢字。',
}

const AUDIT_TAG_TOOLTIPS: Record<string, string> = {
	dirty_ground_truth:
		'真值待清洗 (Dirty Ground Truth)：人工复核认为参考文本本身存在拼写/漏词或标注错误，Zero-Cost 重算时将保留此标记。',
	norm_missing_rule:
		'正则规则缺失 (Normalizer Missing Rule)：人工复核认为声学其实听对但写法不同，需要补充归一化词典规则。',
	confirmed_model_bug:
		'确认模型缺陷 (Confirmed Model Bug)：经人工听音核实，确实属于模型听错、幻觉、漏实体或流式截断问题。',
}

const REDLINE_REASON_TOOLTIPS: Record<string, string> = {
	'Empty Hypothesis': '有效语音返回空转写结果（红线失败），通常由 VAD 误杀或服务异常导致。',
	'False Emission (Non-Speech Hallucination)':
		'非语音静音/噪声红线触发：静音或底噪片段产生了非空文字输出。',
	'5-Gram Looping': '触发 5-Gram 循环检测：模型陷入连续重复相同词组/字段的生成崩溃。',
	'Premature Cutoff / Tail-3 Truncation':
		'句尾截断红线：末尾连续 3 个及以上真值单元缺失，可能发生提前断流。',
}

const VERDICT_TOOLTIPS: Record<string, string> = {
	pass: 'AI 裁判通过 (Pass)：各项主指标与红线门禁均满足基线要求，无阻断性缺陷。',
	conditional:
		'AI 裁判有条件通过 (Conditional)：核心精度可用，但存在特定切片短板或需补充门禁/配置后再上生产。',
	fail: 'AI 裁判未通过 (Fail)：存在高危红线失守、明显实体漏识或大面积转写失真。',
	comparative:
		'多模型横向对比评估 (Comparative)：综合精度、延迟、实体、非语音红线给出同场对比与路由建议。',
	statistically_better:
		'统计显著更优 (Paired Bootstrap p < 0.05 且 95% CI 全在零点以下)：候选模型错误率显著低于基线。',
	statistically_worse:
		'统计显著更差 (Paired Bootstrap p < 0.05 且 95% CI 全在零点以上)：候选模型错误率显著高于基线。',
	not_significant:
		'无统计显著差异 (Not Significant)：95% 置信区间跨零，当前 Case 量下无法判定优于或劣于基线。',
	win: '单条胜出 (Win)：候选模型在该 Case 上的错误率低于基线模型。',
	tie: '单条平局 (Tie)：候选模型与基线模型在该 Case 上的错误率相同。',
	loss: '单条落败 (Loss)：候选模型在该 Case 上的错误率高于基线模型。',
}

const ROOT_CAUSE_CATEGORY_TOOLTIPS: Record<string, string> = {
	acoustic: '声学识别误差：同音错别字、口音混淆或噪音环境下的声学辨识失误。',
	codeswitch: '中英混说失误：双语切换边界漏词、英文词被硬音译为中文或语种跑偏。',
	entity_hotword: '命名实体与热词漏识：人名、品牌、专业术语未命中。',
	itn_punctuation: '格式与逆文本正则差异：数字/日期/标点/大小写规范与参考格式不一致。',
	streaming_endpoint: '流式断句与端点问题：VAD 过早断句、中间结果回改或尾词截断。',
	guardrail: '安全红线与稳定性门禁：静音幻觉吐字、循环崩溃、接口超时或请求失败。',
}

export function describeMerTooltip(prefix?: string, pct?: number | null): string {
	const trackDesc =
		prefix === 'Uni'
			? '双尺综合错误率 (Unified MER)：40% 权威规则尺 (Rule MER) + 60% Magpie 语义裁判尺 (Sem-MER)'
			: prefix === 'Rule' || prefix === 'Norm'
				? '规则尺错误率 (Rule MER, norm-ts-v3.0.0)：Whisper/SpeechIO/MeetEval 权威规则归一化后的确定性错误率（保留繁简字形差异）'
				: prefix === 'Fmt'
					? '书面格式错误率 (Fmt MER)：严格比对标点、大小写与数字格式的端到端错误率'
					: '双尺综合错误率 (Unified MER)：40% Rule MER + 60% Sem-MER（未完成语义裁决时降级为 Rule MER）'

	if (pct === null || pct === undefined || !Number.isFinite(pct)) {
		return `${trackDesc}。当前为 N/A（无有效语音真值、全部调用失败或仅包含非语音 Suite）。`
	}
	const level =
		pct <= 5 ? '优秀（绿色 ≤5%）' : pct <= 15 ? '一般（黄色 5%~15%）' : '偏高（红色 >15%）'
	return `${trackDesc}。当前 ${pct.toFixed(2)}%，处于${level}区间（越低越好）。`
}

export function describeMetricLabelTooltip(label: string): string | undefined {
	return METRIC_LABEL_TOOLTIPS[label]
}

export function describeNormalizerTooltip(version: string): string {
	return `文本归一化引擎版本 ${version}：纯 TS 离线规则库（数字/标点/中英切分）。点击 Rescore All 按钮可在零 API 费用下毫秒级重算全历史 Run 的 MER。`
}

export function describeLoopLagTooltip(
	health: 'idle' | 'healthy' | 'elevated' | 'saturated',
	p99Ms: number | null,
): string {
	const stateText =
		health === 'saturated'
			? '调度器阻塞过载（结果时间戳已失真，Run 将标为 harness_saturated）'
			: health === 'elevated'
				? '事件循环轻度拥挤，建议适当降低并发度'
				: health === 'healthy'
					? '事件循环健康（延迟在采样门限内，测速可信）'
					: '当前未运行后台评测任务'
	const val = p99Ms !== null ? `当前 P99 阻塞 ${p99Ms.toFixed(1)}ms。` : ''
	return `Event Loop Lag P99（本地宿主压力哨兵）：${val}${stateText}。`
}

export function describeMfaTooltip(count?: number): string {
	const detail = count !== undefined ? `当前已对齐 ${count} 个单元。` : ''
	return `MFA 物理词边界 (Montreal Forced Aligner)：${detail}流式延迟（TTFT / WFC / Stable）均以真实物理发声时刻为基准，防止模型偷跑或虚报低延迟，点击词块可试听原声片段。`
}

export function describeParetoTooltip(): string {
	return 'Pareto 最优前沿：在“错误率越低”与“速度越快 / 延迟越低”双目标下，没有任何其他同赛道 Run 能全面碾压它的最优折中模型集合。'
}

export function describeScore5Tooltip(score5: number): string {
	return `8 维加权综合分 (${score5.toFixed(2)} / 5.0)：基于 Word Accuracy (24%)、Format & ITN (14%)、Completeness (12%)、Tail Integrity (10%)、Entity Recall (12%)、Anti-Hallucination (10%)、System Stability (10%)、Speed & Latency (8%) 实测指标按已观测权重折算，越高越好。`
}

export function describeRtfxTooltip(rtfx: number): string {
	return `实时倍速比 RTFx (${rtfx.toFixed(2)}x)：音频总时长 ÷ 端到端批处理墙钟耗时。${rtfx.toFixed(1)}x 表示 1 分钟音频约需 ${(60 / Math.max(rtfx, 0.01)).toFixed(1)} 秒完成，越高越快。`
}

export function describeModeTooltip(mode: string): string {
	if (mode === 'streaming' || mode === 'stream') {
		return 'Streaming 流式轨道：按帧实时推流音频，采集首字延迟 TTFT、定稿延迟 WFC、前缀锁定延迟 Stable 与回改擦除率 NE。'
	}
	return 'Batch 批处理轨道：整句上传音频，重点评估全句精度、吞吐倍速 (RTFx) 与单句墙钟耗时。'
}

export function describeHotwordsTooltip(info?: RunVocabInfo | null): string {
	if (!info || !info.hasVocab) {
		return '无词表基线 (No Vocab)：未向模型提供外部词表或热词，用于衡量纯裸模型识别能力。'
	}
	const srcLabel =
		info.source === 'suite_glossary'
			? 'Suite 固定词表'
			: info.source === 'suite_glossary+custom'
				? 'Suite 固定词表 + 自定义补充'
				: '自定义词表'
	const preview =
		info.previewTerms.length > 0
			? ` 示例：${info.previewTerms.join(', ')}${info.count > info.previewTerms.length ? '…' : ''}。`
			: ''
	return `已启用词表偏置 (${srcLabel} · ${info.count} 词)：用于提升专有名词与人名命中率，对比时请留意与无词表基线区分。${preview}`
}

export function describeLocationTooltip(location: 'cloud' | 'local'): string {
	return location === 'local'
		? '本地推理引擎 (Local)：运行在当前本机/局域网端口（如 MLX Whisper），数据不出本机，不产生云端 API 费用。'
		: '云端 API (Cloud)：通过网络调用 Larky 网关（Azure MAI）或 Google Gemini / Spero 远端推理服务。'
}

export function describeProviderCapabilityTooltip(
	cap: 'batch' | 'streaming' | 'partials' | 'hotwords',
	supported: boolean,
	capabilities?: ProviderCapabilities,
): string {
	if (cap === 'hotwords' && capabilities) {
		if (!supported || !capabilities.supportsContextualBiasing) {
			return '词表偏置 (Vocabulary / Hotwords)：当前适配器不支持传入词表列表。'
		}
		const limitText = capabilities.hotwordLimitLabel ?? '支持上下文词表'
		const mechNote =
			capabilities.hotwordMechanism === 'phrase_list'
				? '原生 phraseList 解码偏置，高精度、零幻觉风险。'
				: capabilities.hotwordMechanism === 'custom_vocabulary'
					? '原生 customVocabulary 偏置（批处理开启时与词级时间戳/说话人分离互斥）。'
					: capabilities.hotwordMechanism === 'initial_prompt'
						? '经 initial_prompt 软引导，严格受 224 tokens 上限约束。'
						: '经多模态/系统 Prompt 软引导注入专有名词上下文。'
		return `词表偏置 (Vocabulary / Hotwords)：支持（上限：${limitText}）。${mechNote}`
	}
	const labels: Record<typeof cap, { name: string; yes: string; no: string }> = {
		batch: {
			name: 'Batch 批处理',
			yes: '支持整段 WAV 并发批处理转写',
			no: '不支持 Batch 模式',
		},
		streaming: {
			name: 'Stream 实时流式',
			yes: '支持分帧实时推送 PCM 音频流',
			no: '原生不支持流式接口（遵循诚实能力声明，禁止假流式）',
		},
		partials: {
			name: 'Partials 中间态',
			yes: '实时推流期间可返回可回改的中间识别结果，用于度量 NE 闪烁',
			no: '不返回流式中间结果',
		},
		hotwords: {
			name: 'Hotwords 词表偏置',
			yes: '支持注入专有名词/人名词表以提升识别准确率',
			no: '不支持传入词表偏置列表',
		},
	}
	const item = labels[cap]
	return `${item.name}：${supported ? item.yes : item.no}。`
}

export function describeLarkyKeySourceTooltip(
	source: string | undefined,
	hasKey: boolean,
	maskedPrefix?: string,
): string {
	if (!hasKey || source === 'none' || !source) {
		return '未检测到 Larky API Key：可在当前输入框填入，或配置 LARKY_API_KEY / 本机 ~/.config/larky/keys/speedo.env。'
	}
	const prefixNote = maskedPrefix ? `（前缀 ${maskedPrefix}，明文永不回传浏览器）` : ''
	if (source === 'settings') {
		return `当前使用 Speedo 本地配置库（data/app.sqlite 0600 权限）中保存的 Larky API Key${prefixNote}。`
	}
	if (source === 'env') {
		return `当前从进程环境变量 LARKY_API_KEY 读取 Larky 网关凭据${prefixNote}。`
	}
	return `当前自动读取本机 ~/.config/larky/keys/speedo.env 中的 Larky 网关凭据${prefixNote}。`
}

export function describeKeySourceTooltip(source: string | undefined, hasKey: boolean): string {
	if (!hasKey || source === 'none' || !source) {
		return '未检测到 Gemini API Key：可在当前输入框填入，或配置环境变量 GEMINI_API_KEY / 本机 ~/.config/magpie/providers.json。'
	}
	if (source === 'settings') {
		return '当前使用 Speedo 本地配置库（data/app.sqlite 0600 权限）中保存的独立 Gemini API Key。'
	}
	if (source === 'env') {
		return '当前从进程环境变量 GEMINI_API_KEY 读取 Gemini 凭据。'
	}
	return '当前自动复用本机 ~/.config/magpie/providers.json 中的 Google Gemini API Key，无需重复配置。'
}

export function describeCallStatusTooltip(status: string): string {
	switch (status) {
		case 'ok':
			return '调用成功 (OK)：正常收到转写结果并完成自动计分。'
		case 'empty':
			return '空返回 (Empty)：接口成功响应但输出文本为空。'
		case 'timeout':
			return '请求超时 (Timeout)：超出单条 Case 超时门限，已从 MER 分母安全隔离并计入失败率。'
		case 'error':
			return '调用报错 (Error)：鉴权失败、参数错误或网络异常，已隔离不污染正常 Case MER。'
		case 'completed':
			return '已完成 (Completed)：本评测组全部成员均已运行结束并完成双轨计分。'
		case 'running':
			return '运行中 (Running)：正在后台执行评测与 Trace 落盘。'
		case 'failed':
			return '执行失败 (Failed)：部分或全部任务出现不可恢复异常。'
		case 'harness_saturated':
			return '宿主过载告警 (Harness Saturated)：执行期间本机事件循环阻塞超标，计时类延迟指标仅供参考。'
		default:
			return `状态 (${status})：当前任务的执行或调用状态。`
	}
}

export function describeLanguageTooltip(lang: string, isNonSpeech?: boolean): string {
	if (isNonSpeech || lang === 'none') {
		return '非语音红线夹具 (Non-Speech Fixture)：纯静音、白噪/粉噪或工频底噪音频，理想模型应返回空文本（任何吐字计为 False Emission）。'
	}
	const names: Record<string, string> = {
		en: '英语 (English)：主要采用词级 WER/MER 计分。',
		zh: '中文 (Mandarin Chinese)：采用逐字 CER/MER 计分，消除中文分词歧义。',
		'zh-en': '中英混说 (ZH-EN Code-Switching)：中文按字、英文按词混合对齐计分。',
		ja: '日语 (Japanese)：采用字符级与规范化匹配计分。',
		fr: '法语 (French)：主要采用词级对齐计分。',
		es: '西班牙语 (Spanish)：主要采用词级对齐计分。',
	}
	return names[lang] ?? `Case 语种标签 (${lang})：用于语言 Slice 聚合与提示模型主要语言。`
}

export function describeSliceTooltip(slice: string): string {
	return SLICE_TOOLTIPS[slice] ?? `Slice (${slice})：用于按场景分桶统计指标，避免全局平均掩盖短板。`
}

export function describeSourceKindTooltip(sourceKind: string): string {
	if (sourceKind === 'dataset_sample')
		return '数据来源：Suite 内置标注 Case（支持双尺 Rule + Semantic 综合评测）。'
	if (sourceKind === 'upload_wav')
		return '数据来源：浏览器本地上传的音频文件（自动重采样为 16kHz Mono PCM16）。'
	if (sourceKind === 'mic_recording')
		return '数据来源：浏览器麦克风实时录音（纯 TS 编码为标准 16kHz Mono PCM16 WAV）。'
	return `数据来源：${sourceKind}`
}

export function describeRedlineGuardTooltip(passed: boolean, reasons?: readonly string[]): string {
	if (passed) {
		return '安全红线通过 (PASS)：无超限调用失败、无非语音幻觉吐字、无 5-Gram 循环及大规模截断。'
	}
	const detail = reasons && reasons.length > 0 ? `触发项：${reasons.join('；')}。` : ''
	return `安全红线未通过 (FAIL)：${detail}即使整体 MER 较低，触犯生产红线的模型也不能作为默认路由。`
}

export function describeRedlineReasonTooltip(reason: string): string {
	if (REDLINE_REASON_TOOLTIPS[reason]) return REDLINE_REASON_TOOLTIPS[reason]
	if (reason.startsWith('Call Failure')) {
		return `接口调用异常 (${reason})：模型或网络请求发生超时/报错，需排查凭据或并发设置。`
	}
	return `红线异常 (${reason})：命中生产安全门禁，建议点进 Replay 听音核实。`
}

export function describeAuditTagTooltip(tag: string | null | undefined): string {
	if (!tag || tag === 'none') {
		return '尚未人工打标 (Unaudited)：点击左侧标签可将该样本归类为“真值有误 / 正则规则缺口 / 模型真实缺陷”。'
	}
	return AUDIT_TAG_TOOLTIPS[tag] ?? `人工核验标签 (${tag})，将在 Zero-Cost 重算后永久保留。`
}

export function describeEditOpTooltip(op: string): string {
	const norm = op.toLowerCase()
	if (norm === 'sub')
		return '替换误差 (SUB, Substitution)：把原词听错成了另一个词或谐音词（多为声学/实体混淆）。'
	if (norm === 'del')
		return '删除漏词 (DEL, Deletion)：音频里说了该词但模型没输出（多为 VAD 截断或流式丢字）。'
	if (norm === 'ins')
		return '插入多词 (INS, Insertion)：原话没有但模型额外输出了文字（多为幻觉或重复吐字）。'
	return `编辑操作类型 (${op})`
}

export function describeCerModeTooltip(): string {
	return '字符错误率主导模式 (CER Mode)：由于当前测试集包含较高比例中文等非拉丁字符文本，系统默认以逐字对齐替代按词对齐。'
}

export function describeUnexpectedBehaviorTooltip(key: string): string {
	return UNEXPECTED_BEHAVIOR_TOOLTIPS[key] ?? `异常行为诊断桶 (${key})：用于定位模型常见故障模式。`
}

export function describeComparabilityTooltip(
	comparable: boolean,
	hardBlocks?: readonly string[],
): string {
	if (comparable) {
		return '同构可比校验通过 (PASS)：两次 Run 基于完全一致的数据集版本、筛选选择器与样本指纹 (SHA-256)，统计检验结论可靠。'
	}
	const detail = hardBlocks && hardBlocks.length > 0 ? `阻断原因：${hardBlocks.join('；')}。` : ''
	return `不可直接等价对比 (${detail})请优先选择同数据集且样本集合完全一致的 Run。`
}

export function describeDisclosureTooltip(text: string): string {
	if (text.includes('Cross-track')) {
		return '跨赛道对比提示：当前在比较 Batch 与 Streaming 两种不同运行模式，两者的延迟定义与抗闪烁机制存在本质差异。'
	}
	if (text.includes('hotwords')) {
		return '热词条件不一致提示：基线与候选使用的 Hotwords 热词表不同，实体命中率的提升可能受提示词加成影响。'
	}
	if (text.includes('ITN')) {
		return 'ITN 配置不一致提示：两者的逆文本正则开关设置不同，请以 Unified MER 而非 Fmt MER 为主参考。'
	}
	if (text.includes('Formatted')) {
		return '格式输出能力差异：其中一方不支持原生带标点/格式化输出，请优先关注双尺 Unified MER。'
	}
	return `对比差异披露：${text}（仅提示背景条件差异，不阻断对比）。`
}

export function describeVerdictTooltip(verdict: string): string {
	return VERDICT_TOOLTIPS[verdict] ?? `裁决状态 (${verdict})`
}

export function describeWinTieLossTooltip(kind: 'win' | 'tie' | 'loss', count: number): string {
	if (kind === 'win')
		return `胜出 Case 数 (${count}W)：候选模型 Unified MER 严格低于基线的 Case 数。`
	if (kind === 'tie') return `平局 Case 数 (${count}T)：候选与基线 Unified MER 完全相等的 Case 数。`
	return `落败 Case 数 (${count}L)：候选模型 Unified MER 高于基线的 Case 数。`
}

export function describeRootCauseCategoryTooltip(category: string): string {
	return ROOT_CAUSE_CATEGORY_TOOLTIPS[category] ?? `根因分类 (${category})`
}

export function describeSeverityTooltip(severity: string): string {
	if (severity === 'high')
		return '高严重度 (High)：直接违反红线或显著拉高核心错误率，需上线前优先修复。'
	if (severity === 'medium')
		return '中严重度 (Medium)：集中在特定切片/实体上影响体验，建议针对性优化。'
	return '低严重度 (Low)：偶发格式或轻度偏差，不影响主链路可用性。'
}

export function describeStreamEventTypeTooltip(eventType: string): string {
	if (eventType === 'partial')
		return '流式中间帧 (Partial)：临时识别文本，后续增量到来时可能被修订或回改。'
	if (eventType === 'final') return '流式定稿帧 (Final)：模型已确认不再修改的前缀/分句结果。'
	if (eventType === 'endpoint') return '端点事件 (Endpoint)：模型判定的说话结束/静音分句信号。'
	if (eventType === 'error') return '流式异常帧 (Error)：实时会话期间收到的错误帧。'
	return `流式事件类型 (${eventType})`
}

export function describeStreamWordStateTooltip(
	state: 'current' | 'spoken' | 'upcoming',
	unit: string,
	startMs: number,
	endMs: number,
): string {
	const timing = `MFA 物理窗口 [${Math.round(startMs)}ms – ${Math.round(endMs)}ms]`
	if (state === 'current') return `当前正在发声词「${unit}」（${timing}）`
	if (state === 'spoken') return `已在游标前完成发声「${unit}」（${timing}）`
	return `游标后尚未发声「${unit}」（${timing}）`
}
