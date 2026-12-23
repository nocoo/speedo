export const tooltipsEn = {
	'badge.hotword.mech.phraseList': 'Native Phrase List',
	'badge.hotword.mech.customVocabulary': 'Custom Vocabulary',
	'badge.hotword.mech.initialPrompt': 'Decoder Initial Prompt',
	'badge.hotword.mech.prompt': 'Prompt Conditioning',
	'badge.hotword.mech.notSupported': 'Not Supported',
	'badge.hotword.noVocab': 'No Vocab',
	'badge.hotword.vocabCount': 'Vocab · {count}',
	'badge.hotword.vocabTokens': 'Vocab · 224 tok',
	'badge.hotword.vocabPrompt': 'Vocab · Prompt',
	'badge.hotword.vocabDefault': 'Vocab',
	'badge.hotword.upToTerms': 'Up to {count} terms',
	'badge.hotword.contextPrompt': 'Context Prompt',
	'badge.hotword.supportedWithMech': 'Supported · {limit} ({mech})',
	'badge.hotword.supported': 'Supported · {limit}',
	'badge.diarization.none': 'No',
	'badge.diarization.nativeBatch': 'Native (Batch)',
	'badge.diarization.nativeStreaming': 'Native (Stream)',
	'badge.diarization.nativeBoth': 'Native (Dual)',
	'badge.diarization.pairedLocal': 'Paired Local',
	'badge.diarization.pill': 'Spk',
	'badge.diarization.pillMax': 'Spk ≤{max}',
	'badge.diarization.pillPaired': 'Paired Spk',
	'badge.diarization.turn': 'Turn-level',
	'badge.diarization.word': 'Word-level',
	'badge.diarization.maxSpeakers': '≤{max} speakers',
	'badge.vad.serverVad': 'Server VAD',
	'badge.vad.clientRms': 'Client RMS',
	'badge.vad.serverEot': 'Server EoT',
	'badge.exclusion.hotwords': 'Hotwords',
	'badge.exclusion.wordTimestamps': 'Word Timestamps',
	'badge.exclusion.diarization': 'Diarization',
	'badge.exclusion.excludes': 'Excludes {targets}',
	'badge.runStatus.completed': 'Completed',
	'badge.runStatus.running': 'Running',
	'badge.runStatus.pending': 'Pending',
	'badge.runStatus.starting': 'Starting',
	'badge.runStatus.failed': 'Failed',
	'badge.runStatus.harnessSaturated': 'Harness Saturated',
	'badge.runStatus.idle': 'Idle',
	'badge.callStatus.ok': 'OK',
	'badge.callStatus.empty': 'Empty',
	'badge.callStatus.timeout': 'Timeout',
	'badge.callStatus.error': 'Error',
	'badge.evalMode.streaming': 'Streaming',
	'badge.evalMode.batch': 'Batch',
	'badge.evalMode.sync': 'Sync',
	'badge.evalMode.asyncLongform': 'Longform',
	'badge.location.local': 'Local',
	'badge.location.cloud': 'Cloud',
	'badge.language.nonSpeech': 'Non-Speech',
	'badge.sourceKind.datasetSample': 'Suite Case',
	'badge.sourceKind.uploadWav': 'WAV Upload',
	'badge.sourceKind.micRecording': 'Mic Recording',
	'badge.verdict.pass': 'Pass',
	'badge.verdict.conditional': 'Conditional',
	'badge.verdict.fail': 'Fail',
	'badge.verdict.comparative': 'Comparative',
	'badge.verdict.statisticallyBetter': 'Statistically Better',
	'badge.verdict.statisticallyWorse': 'Statistically Worse',
	'badge.verdict.notSignificant': 'Not Significant',
	'badge.verdict.win': 'Win',
	'badge.verdict.tie': 'Tie',
	'badge.verdict.loss': 'Loss',
	'badge.severity.high': 'High',
	'badge.severity.medium': 'Medium',
	'badge.severity.low': 'Low',
	'badge.evalScope.run': 'Run',
	'badge.evalScope.group': 'Group',
	'badge.streamEvent.partial': 'Partial',
	'badge.streamEvent.final': 'Final',
	'badge.streamEvent.endpoint': 'Endpoint',
	'badge.streamEvent.error': 'Error',
	'badge.keySource.notSet': 'Not Set',
	'badge.keySource.file': 'Larky File',
	'badge.keySource.magpie': 'Magpie',
	'badge.keySource.env': 'Env',
	'badge.keySource.settings': 'Settings',
	'badge.rootCause.acoustic': 'Acoustic',
	'badge.rootCause.codeswitch': 'Code-Switch',
	'badge.rootCause.entityHotword': 'Entity & Hotword',
	'badge.rootCause.itnPunctuation': 'ITN & Punctuation',
	'badge.rootCause.streamingEndpoint': 'Streaming Endpoint',
	'badge.rootCause.guardrail': 'Guardrail',
	'badge.vocab.baseline': 'Baseline',
	'badge.run.ariaWithModel': 'Run {runId} ({model})',
	'badge.run.aria': 'Run {runId}',
	'badge.run.speed': 'Speed',
	'badge.run.casesCount': '{count} cases',
	'badge.run.score': 'Score',
	'badge.run.excluded': 'Excluded',
	'badge.run.viewDetailsAria': 'View Run Details',
	'badge.run.details': 'Details',
	'badge.selector.oneSlice': '1 slice',
	'badge.selector.manySlices': '{count} slices',
	'badge.selector.allSlices': 'All slices',
	'badge.selector.mfaOnly': 'MFA only',
	'badge.selector.limit': 'Limit {count}',
	'tooltip.runPill.withModel':
		'Run: {runId} · {model} (ring color identifies the run; icon identifies the model)',
	'tooltip.runPill.base': 'Run: {runId} (ring color uniquely identifies this evaluation run)',
	'tooltip.redlineGuard.passShort': 'All safety redline guardrails passed',
	'tooltip.redlineGuard.failShort': 'Redlines triggered: {reasons}',
	'tooltip.metric.ttft':
		'Time To First Token (TTFT): elapsed time from physical first-word speech onset until the streaming model emits its first non-empty token.',
	'tooltip.metric.p90':
		'Stable Latency P90: 90th-percentile delay until the committed prefix stops revising, measuring perceived real-time stability.',
	'tooltip.metric.wfc':
		'Word Finalization Completion (WFC): latency from physical word boundary until streaming output stably matches that word.',
	'tooltip.metric.ne':
		'Normalized Erasure (NE): total erased/revised streaming units divided by final transcript units (can exceed 100%; e.g. 392.4% means 3.92 rewrites per final unit). Lower is steadier.',
	'tooltip.metric.wall':
		'Wall Elapsed: end-to-end duration from request start to final transcript.',
	'tooltip.metric.bestMer':
		'Best Mixed Error Rate (Best MER): lowest character-for-CJK / word-for-Latin error rate in this set. Lower is better.',
	'tooltip.metric.t': 'Timeline cursor position relative to total streaming session duration.',
	'tooltip.metric.sent':
		'Sent Audio End: cumulative audio duration streamed to the endpoint up to the current cursor.',
	'tooltip.metric.rev':
		'Partial Revisions: cumulative count of streaming partial hypothesis edits.',
	'tooltip.metric.erased':
		'Erased Chars: cumulative characters retracted or overwritten during streaming revisions.',
	'tooltip.slice.enMfaLatency':
		'English clean longform & MFA word-alignment latency slice: physical word timestamps anchor streaming latency and endpointing accuracy.',
	'tooltip.slice.zhenCodeswitch':
		'ZH-EN Code-Switching slice: tests bilingual transitions, English term spelling, and omissions in mixed speech.',
	'tooltip.slice.entityAndItn':
		'Entity & ITN slice: focuses on numbers, currencies, dates, brands, and named-entity restoration.',
	'tooltip.slice.multilingualParallel':
		'Multilingual parallel semantic slice: compares cross-language accuracy and formatting consistency.',
	'tooltip.slice.redlineAndLongform':
		'Non-speech redline & longform slice: silence, pink/white noise, hum fixtures, and long audio to catch hallucinations and looping.',
	'tooltip.slice.fallback':
		'Slice ({slice}): scenario bucket metrics to avoid masking weaknesses behind global averages.',
	'tooltip.unexpected.repeatingInput':
		'Repeating / Looping: model emits consecutive repeated 5-gram phrases or gets stuck in a loop.',
	'tooltip.unexpected.noMeaningfulOutput':
		'No Meaningful Output: speech case returned empty text, punctuation only, or placeholder characters.',
	'tooltip.unexpected.hallucination':
		'False Emission (Non-Speech Hallucination): model outputs fabricated words (e.g. "Thank you.") on pure silence or noise.',
	'tooltip.unexpected.incorrectLanguage':
		'Wrong Language / Script: utterance recognized in the wrong language or drifted between Simplified/Traditional scripts.',
	'tooltip.unexpected.prematureCutoff':
		'Premature Cutoff: trailing 3+ ground-truth words missing or streaming closed early.',
	'tooltip.unexpected.fallback':
		'Unexpected behavior bucket ({key}): surfaces recurring model failure modes.',
	'tooltip.auditTag.dirtyGroundTruth':
		'Dirty Ground Truth: human review found spelling/omission/annotation errors in reference text; preserved across zero-cost rescores.',
	'tooltip.auditTag.normMissingRule':
		'Normalizer Missing Rule: acoustic recognition was right, but normalization lexicon needs an equivalence rule.',
	'tooltip.auditTag.confirmedModelBug':
		'Confirmed Model Bug: verified by listening as a true model misrecognition, hallucination, entity miss, or cutoff.',
	'tooltip.auditTag.unaudited':
		'Unaudited: click a tag on the left to classify as Dirty Ground Truth, Normalizer Missing Rule, or Confirmed Model Bug.',
	'tooltip.auditTag.fallback':
		'Manual audit tag ({tag}), preserved across zero-cost offline rescoring.',
	'tooltip.redlineReason.emptyHypothesis':
		'Empty Hypothesis: speech sample returned empty transcript (redline failure), often due to VAD over-suppression or API failure.',
	'tooltip.redlineReason.falseEmission':
		'False Emission (Non-Speech Hallucination): silence or background noise fixture produced non-empty text.',
	'tooltip.redlineReason.looping':
		'5-Gram Looping: model collapsed into repeating identical 5-gram phrases.',
	'tooltip.redlineReason.prematureCutoff':
		'Premature Cutoff / Tail-3 Truncation: last 3+ ground-truth units are missing, indicating early stream closure.',
	'tooltip.redlineReason.callFailure':
		'Call Failure ({reason}): timeout or API error; verify credentials or concurrency settings.',
	'tooltip.redlineReason.fallback':
		'Redline violation ({reason}): production safety guardrail triggered; inspect in Replay.',
	'tooltip.verdict.pass':
		'AI Judge Pass: core metrics and safety redlines meet baseline requirements with no blocking defects.',
	'tooltip.verdict.conditional':
		'AI Judge Conditional: core accuracy is viable, but slice gaps or guardrail adjustments are needed before production.',
	'tooltip.verdict.fail':
		'AI Judge Fail: severe redline breaches, major entity omissions, or widespread transcription degradation.',
	'tooltip.verdict.comparative':
		'Comparative Evaluation: head-to-head ranking and routing guidance across accuracy, latency, entities, and redlines.',
	'tooltip.verdict.statisticallyBetter':
		'Statistically Better (Paired Bootstrap p < 0.05 with 95% CI strictly below zero): candidate error rate is significantly lower.',
	'tooltip.verdict.statisticallyWorse':
		'Statistically Worse (Paired Bootstrap p < 0.05 with 95% CI strictly above zero): candidate error rate is significantly higher.',
	'tooltip.verdict.notSignificant':
		'Not Significant: 95% CI crosses zero; sample count is insufficient to separate candidate from baseline.',
	'tooltip.verdict.win': 'Case Win: candidate error rate is lower than baseline on this case.',
	'tooltip.verdict.tie': 'Case Tie: candidate and baseline have equal error rate on this case.',
	'tooltip.verdict.loss': 'Case Loss: candidate error rate is higher than baseline on this case.',
	'tooltip.verdict.fallback': 'Verdict ({verdict})',
	'tooltip.rootCause.acoustic':
		'Acoustic Error: homophone confusion, accent mismatch, or noise-induced misrecognition.',
	'tooltip.rootCause.codeswitch':
		'Code-Switch Error: dropped bilingual transitions, forced transliteration, or wrong language.',
	'tooltip.rootCause.entityHotword':
		'Entity & Hotword Miss: proper nouns, brand names, or domain terms missed.',
	'tooltip.rootCause.itnPunctuation':
		'ITN & Punctuation Divergence: number, date, punctuation, or casing differs from reference formatting.',
	'tooltip.rootCause.streamingEndpoint':
		'Streaming Endpoint Issue: premature VAD segmentation, heavy partial flicker, or tail truncation.',
	'tooltip.rootCause.guardrail':
		'Guardrail & Reliability: silence hallucination, looping collapse, timeouts, or API failures.',
	'tooltip.rootCause.fallback': 'Root cause category ({category})',
	'tooltip.mer.trackUni':
		'Unified MER (dual-ruler): 40% Rule MER + 60% Magpie Semantic Judge (Sem-MER)',
	'tooltip.mer.trackRule':
		'Rule MER (norm-ts-v3.0.0): deterministic error rate after Whisper/SpeechIO/MeetEval rule normalization (preserves Trad/Simp script diffs)',
	'tooltip.mer.trackFmt':
		'Formatted MER (Fmt MER): end-to-end error rate enforcing strict punctuation, casing, and number formatting',
	'tooltip.mer.trackDefault':
		'Unified MER: 40% Rule MER + 60% Sem-MER (falls back to Rule MER until semantic judging completes)',
	'tooltip.mer.na':
		'{trackDesc}. Currently N/A (no valid speech references, all calls failed, or non-speech suite only).',
	'tooltip.mer.value': '{trackDesc}. Current: {pct}% ({level}; lower is better).',
	'tooltip.mer.levelExcellent': 'excellent ≤5%',
	'tooltip.mer.levelModerate': 'moderate 5%–15%',
	'tooltip.mer.levelHigh': 'high >15%',
	'tooltip.normalizer':
		'Text normalizer {version}: pure-TS offline rules (numbers, punctuation, CJK/Latin segmentation). Click Rescore All to recompute historical MERs in milliseconds at zero API cost.',
	'tooltip.loopLag.body': 'Event Loop Lag P99 (local host pressure sentinel): {value}{state}.',
	'tooltip.loopLag.p99': 'Current P99 lag {ms}ms. ',
	'tooltip.loopLag.saturated':
		'Scheduler overloaded (timestamps distorted; run marked harness_saturated)',
	'tooltip.loopLag.elevated': 'Event loop mildly busy; consider lowering concurrency',
	'tooltip.loopLag.healthy':
		'Event loop healthy (within timing threshold; latency metrics trustworthy)',
	'tooltip.loopLag.idle': 'No background evaluation running',
	'tooltip.mfa.base':
		'Physical Word Alignments (Montreal Forced Aligner 10ms + Qwen3-ForcedAligner 80ms): {detail}streaming latencies (TTFT / WFC / Stable) and batch word-boundary errors are anchored to true acoustic onset. Click any word to play its clip.',
	'tooltip.mfa.withCount': '{count} aligned units. ',
	'tooltip.pareto':
		'Pareto Frontier: optimal trade-off set on this track where no other run beats a member on both error rate and speed/latency simultaneously.',
	'tooltip.score5':
		'8-Dim Weighted Score ({score} / 5.0): weighted across Word Accuracy (24%), Format & ITN (14%), Completeness (12%), Tail Integrity (10%), Entity Recall (12%), Anti-Hallucination (10%), System Stability (10%), and Speed & Latency (8%) over observed dimensions. Higher is better.',
	'tooltip.rtfx':
		'Real-Time Factor RTFx ({rtfx}x): total audio duration ÷ end-to-end batch wall time. {rtfxShort}x processes 1 min of audio in ~{secPerMin}s. Higher is faster.',
	'tooltip.mode.streaming':
		'Streaming Track: pushes real-time PCM frames and measures TTFT, WFC, Stable P90, and Normalized Erasure (NE).',
	'tooltip.mode.batch':
		'Batch Track: uploads complete utterances to measure full-sentence accuracy, throughput (RTFx), and wall elapsed time.',
	'tooltip.hotwords.noVocab':
		'No Vocab Baseline: no external glossary or hotwords supplied, measuring pure raw model accuracy.',
	'tooltip.hotwords.sourceGlossary': 'Suite Glossary',
	'tooltip.hotwords.sourceGlossaryCustom': 'Suite Glossary + Custom',
	'tooltip.hotwords.sourceCustom': 'Custom Vocab',
	'tooltip.hotwords.preview': ' Examples: {terms}{ellipsis}.',
	'tooltip.hotwords.enabled':
		'Contextual Biasing enabled ({source} · {count} terms): boosts named-entity recall; compare carefully against No Vocab baselines.{preview}',
	'tooltip.location.local':
		'Local Runtime (Local): runs on a local or LAN endpoint (e.g. MLX Whisper); audio stays on device with zero cloud API cost.',
	'tooltip.location.cloud':
		'Cloud API (Cloud): invokes remote endpoints via Larky Gateway (Azure MAI), Google Gemini, or Spero.',
	'tooltip.cap.hotwordsUnsupported':
		'Vocabulary / Hotwords: this adapter does not support contextual biasing lists.',
	'tooltip.cap.hotwordsDefaultLimit': 'Context glossary supported',
	'tooltip.cap.hotwordsPhraseList':
		'Native phraseList decoder biasing with high precision and zero hallucination risk.',
	'tooltip.cap.hotwordsCustomVocabulary':
		'Native customVocabulary biasing (mutually exclusive with word timestamps/diarization in batch mode).',
	'tooltip.cap.hotwordsInitialPrompt':
		'Soft conditioning via initial_prompt, strictly bounded by the 224-token limit.',
	'tooltip.cap.hotwordsPrompt':
		'Soft conditioning via multimodal/system prompt injection for domain terms.',
	'tooltip.cap.hotwordsSupported': 'Vocabulary / Hotwords: Supported ({limit}). {mechNote}',
	'tooltip.cap.batchName': 'Batch',
	'tooltip.cap.batchYes': 'Supports concurrent full-utterance WAV batch transcription',
	'tooltip.cap.batchNo': 'Batch mode not supported',
	'tooltip.cap.streamingName': 'Streaming',
	'tooltip.cap.streamingYes': 'Supports real-time frame-by-frame PCM audio streaming',
	'tooltip.cap.streamingNo':
		'Native streaming unsupported (honest ProviderCapabilities declaration; never faked)',
	'tooltip.cap.partialsName': 'Partials',
	'tooltip.cap.partialsYes':
		'Emits revisable partial hypotheses during streaming for NE flicker measurement',
	'tooltip.cap.partialsNo': 'Does not emit streaming partial hypotheses',
	'tooltip.cap.hotwordsName': 'Hotwords',
	'tooltip.cap.hotwordsYes': 'Supports custom entity/hotword lists to improve recall',
	'tooltip.cap.hotwordsNo': 'Does not accept contextual biasing lists',
	'tooltip.cap.summary': '{name}: {desc}.',
	'tooltip.cap.diarizationName': 'Speaker Diarization',
	'tooltip.cap.diarizationYes': 'Mode: {mode}{extra}',
	'tooltip.cap.diarizationPaired': 'Paired pipeline ({id}); not native model diarization',
	'tooltip.cap.diarizationNo': 'Does not emit speaker labels',
	'tooltip.cap.wordTimestampsName': 'Word Timestamps',
	'tooltip.cap.wordTimestampsYes': 'Emits word-level start/end timestamps{extra}',
	'tooltip.cap.wordTimestampsNo': 'Does not emit word-level timestamps',
	'tooltip.cap.sampleRates': 'Supported audio sample rates: {rates}',
	'tooltip.cap.codeSwitching':
		'Code-switching: supports intra-utterance mixed languages (e.g. zh-en)',
	'tooltip.cap.cleanMode': 'Clean mode: strips spoken fillers and disfluencies per request',
	'tooltip.cap.itnToggleable': 'ITN toggle: switch smart formatting on/off per request',
	'tooltip.larkyKey.none':
		'No Larky API Key detected: enter it here, set LARKY_API_KEY, or configure ~/.config/larky/keys/speedo.env.',
	'tooltip.larkyKey.prefixNote': ' (prefix {prefix}; plaintext never sent back to browser)',
	'tooltip.larkyKey.settings':
		'Using the Larky API Key stored in Speedo local config DB (data/app.sqlite 0600){prefixNote}.',
	'tooltip.larkyKey.env':
		'Reading Larky gateway credentials from process env LARKY_API_KEY{prefixNote}.',
	'tooltip.larkyKey.file':
		'Automatically reading Larky gateway credentials from ~/.config/larky/keys/speedo.env{prefixNote}.',
	'tooltip.geminiKey.none':
		'No Gemini API Key detected: enter it here, set GEMINI_API_KEY, or configure ~/.config/magpie/providers.json.',
	'tooltip.geminiKey.settings':
		'Using the dedicated Gemini API Key stored in Speedo local config DB (data/app.sqlite 0600).',
	'tooltip.geminiKey.env': 'Reading Gemini credentials from process env GEMINI_API_KEY.',
	'tooltip.geminiKey.magpie':
		'Automatically reusing the Google Gemini API Key from ~/.config/magpie/providers.json.',
	'tooltip.callStatus.ok': 'OK: transcript received and scored normally.',
	'tooltip.callStatus.empty': 'Empty: endpoint succeeded but returned empty text.',
	'tooltip.callStatus.timeout':
		'Timeout: exceeded per-case deadline; excluded from MER denominator and tracked in failure rate.',
	'tooltip.callStatus.error':
		'Error: auth, parameter, or network failure; isolated from valid-case MER.',
	'tooltip.callStatus.completed':
		'Completed: all runs in this group finished and dual-ruler scoring completed.',
	'tooltip.callStatus.running':
		'Running: executing evaluation and writing traces in the background.',
	'tooltip.callStatus.failed': 'Failed: one or more tasks encountered an unrecoverable error.',
	'tooltip.callStatus.harnessSaturated':
		'Harness Saturated: host event loop lag exceeded threshold during run; latency metrics are advisory only.',
	'tooltip.callStatus.fallback': 'Status ({status}): current task or call state.',
	'tooltip.language.nonSpeech':
		'Non-Speech Fixture: silence, pink/white noise, or hum; ideal models return empty text (any output counts as False Emission).',
	'tooltip.language.en': 'English: scored primarily with word-level WER/MER.',
	'tooltip.language.zh':
		'Mandarin Chinese: scored with character-level CER/MER to avoid segmentation ambiguity.',
	'tooltip.language.zhEn':
		'ZH-EN Code-Switching: hybrid alignment scoring CJK by character and English by word.',
	'tooltip.language.ja': 'Japanese: scored with character-level normalized matching.',
	'tooltip.language.fr': 'French: scored primarily with word-level alignment.',
	'tooltip.language.es': 'Spanish: scored primarily with word-level alignment.',
	'tooltip.language.fallback':
		'Language tag ({lang}): used for language slice aggregation and model language hints.',
	'tooltip.sourceKind.datasetSample':
		'Source: annotated suite case (supports dual-ruler Rule + Semantic scoring).',
	'tooltip.sourceKind.uploadWav':
		'Source: locally uploaded audio file (resampled to 16kHz Mono PCM16).',
	'tooltip.sourceKind.micRecording':
		'Source: browser microphone recording (encoded in pure TS to 16kHz Mono PCM16 WAV).',
	'tooltip.sourceKind.fallback': 'Source: {sourceKind}',
	'tooltip.redlineGuard.pass':
		'Redline Guard PASS: no excessive call failures, non-speech hallucinations, 5-gram loops, or truncation.',
	'tooltip.redlineGuard.detail': 'Triggered: {reasons}. ',
	'tooltip.redlineGuard.fail':
		'Redline Guard FAIL: {detail}Models breaching production redlines cannot be default-routed regardless of low MER.',
	'tooltip.editOp.sub':
		'Substitution (SUB): reference word recognized as another word or homophone (acoustic/entity confusion).',
	'tooltip.editOp.del':
		'Deletion (DEL): spoken word omitted in output (often VAD clipping or streaming drop).',
	'tooltip.editOp.ins':
		'Insertion (INS): extra words emitted that were not spoken (hallucination or looping).',
	'tooltip.editOp.fallback': 'Edit operation ({op})',
	'tooltip.cerMode':
		'Character Error Rate Mode (CER): due to a high share of non-Latin characters such as Chinese, alignment runs per character instead of per word.',
	'tooltip.comparability.pass':
		'Comparability PASS: both runs share identical dataset version, selector, and sample SHA-256 fingerprint; statistical tests are valid.',
	'tooltip.comparability.detail': 'Blockers: {reasons}. ',
	'tooltip.comparability.fail':
		'Not directly comparable ({detail})Select runs from the same suite with an identical sample set.',
	'tooltip.disclosure.crossTrack':
		'Cross-track comparison: comparing Batch vs. Streaming modes, which differ fundamentally in latency and flicker mechanics.',
	'tooltip.disclosure.hotwords':
		'Hotword mismatch: baseline and candidate used different contextual biasing vocabularies; entity gains may reflect prompting.',
	'tooltip.disclosure.itn':
		'ITN mismatch: inverse text normalization settings differ; rely on Unified MER rather than Fmt MER.',
	'tooltip.disclosure.formatted':
		'Formatting capability mismatch: one run lacks native punctuation/ITN output; prefer dual-ruler Unified MER.',
	'tooltip.disclosure.fallback':
		'Comparison disclosure: {text} (advisory context only; does not block comparison).',
	'tooltip.winTieLoss.win':
		'Wins ({count}W): cases where candidate Unified MER is strictly lower than baseline.',
	'tooltip.winTieLoss.tie':
		'Ties ({count}T): cases where candidate and baseline Unified MER are equal.',
	'tooltip.winTieLoss.loss':
		'Losses ({count}L): cases where candidate Unified MER is higher than baseline.',
	'tooltip.severity.high':
		'High severity: directly violates redlines or strongly inflates error rate; fix before release.',
	'tooltip.severity.medium':
		'Medium severity: localized to specific slices or entities; targeted tuning recommended.',
	'tooltip.severity.low':
		'Low severity: occasional formatting or minor drift without breaking core reliability.',
	'tooltip.streamEvent.partial':
		'Partial frame: provisional hypothesis that may be revised or overwritten by later updates.',
	'tooltip.streamEvent.final':
		'Final frame: committed prefix or segment confirmed by the model as immutable.',
	'tooltip.streamEvent.endpoint':
		'Endpoint event: end-of-speech or silence segmentation signal emitted by the model.',
	'tooltip.streamEvent.error': 'Error frame: error event received during the streaming session.',
	'tooltip.streamEvent.fallback': 'Stream event ({eventType})',
	'tooltip.streamWord.current':
		'Currently spoken word "{unit}" (MFA window [{startMs}ms – {endMs}ms])',
	'tooltip.streamWord.spoken':
		'Already spoken before cursor "{unit}" (MFA window [{startMs}ms – {endMs}ms])',
	'tooltip.streamWord.upcoming':
		'Not yet spoken "{unit}" (Aligned window [{startMs}ms – {endMs}ms])',
	'tooltip.streamWord.latencyNote': ' · WFC {wfc} · Stable {stable} · Δ {lag}',
} as const

export const tooltipsZh: Record<keyof typeof tooltipsEn, string> = {
	'badge.hotword.mech.phraseList': '原生短语列表',
	'badge.hotword.mech.customVocabulary': '自定义词表',
	'badge.hotword.mech.initialPrompt': '解码器 Initial Prompt',
	'badge.hotword.mech.prompt': 'Prompt 上下文引导',
	'badge.hotword.mech.notSupported': '不支持',
	'badge.hotword.noVocab': '无词表',
	'badge.hotword.vocabCount': '词表 · {count}',
	'badge.hotword.vocabTokens': '词表 · 224 tok',
	'badge.hotword.vocabPrompt': '词表 · Prompt',
	'badge.hotword.vocabDefault': '词表',
	'badge.hotword.upToTerms': '最多 {count} 词',
	'badge.hotword.contextPrompt': '上下文 Prompt',
	'badge.hotword.supportedWithMech': '支持 · {limit}（{mech}）',
	'badge.hotword.supported': '支持 · {limit}',
	'badge.diarization.none': '不支持',
	'badge.diarization.nativeBatch': '原生 Batch',
	'badge.diarization.nativeStreaming': '原生流式',
	'badge.diarization.nativeBoth': '原生双轨',
	'badge.diarization.pairedLocal': '组合外挂',
	'badge.diarization.pill': '说话人',
	'badge.diarization.pillMax': '说话人 ≤{max}',
	'badge.diarization.pillPaired': '组合说话人',
	'badge.diarization.turn': '句段级',
	'badge.diarization.word': '词级',
	'badge.diarization.maxSpeakers': '最多 {max} 人',
	'badge.vad.serverVad': '服务端 VAD',
	'badge.vad.clientRms': '客户端 RMS',
	'badge.vad.serverEot': '服务端 EoT',
	'badge.exclusion.hotwords': '热词词表',
	'badge.exclusion.wordTimestamps': '词级时间戳',
	'badge.exclusion.diarization': '说话人区分',
	'badge.exclusion.excludes': '与 {targets} 互斥',
	'badge.runStatus.completed': '已完成',
	'badge.runStatus.running': '运行中',
	'badge.runStatus.pending': '排队中',
	'badge.runStatus.starting': '启动中',
	'badge.runStatus.failed': '失败',
	'badge.runStatus.harnessSaturated': '宿主过载',
	'badge.runStatus.idle': '空闲',
	'badge.callStatus.ok': '正常',
	'badge.callStatus.empty': '空输出',
	'badge.callStatus.timeout': '超时',
	'badge.callStatus.error': '报错',
	'badge.evalMode.streaming': 'Streaming',
	'badge.evalMode.batch': 'Batch',
	'badge.evalMode.sync': '同步',
	'badge.evalMode.asyncLongform': '长音频',
	'badge.location.local': '本地',
	'badge.location.cloud': '云端',
	'badge.language.nonSpeech': '非语音',
	'badge.sourceKind.datasetSample': '评测集用例',
	'badge.sourceKind.uploadWav': '上传 WAV',
	'badge.sourceKind.micRecording': '麦克风录音',
	'badge.verdict.pass': '通过',
	'badge.verdict.conditional': '有条件通过',
	'badge.verdict.fail': '未通过',
	'badge.verdict.comparative': '横向对比',
	'badge.verdict.statisticallyBetter': '统计显著更优',
	'badge.verdict.statisticallyWorse': '统计显著更差',
	'badge.verdict.notSignificant': '无显著差异',
	'badge.verdict.win': '胜',
	'badge.verdict.tie': '平',
	'badge.verdict.loss': '负',
	'badge.severity.high': '高',
	'badge.severity.medium': '中',
	'badge.severity.low': '低',
	'badge.evalScope.run': '单次运行',
	'badge.evalScope.group': '评测组',
	'badge.streamEvent.partial': '中间态',
	'badge.streamEvent.final': '定稿',
	'badge.streamEvent.endpoint': '端点',
	'badge.streamEvent.error': '异常',
	'badge.keySource.notSet': '未配置',
	'badge.keySource.file': 'Larky 文件',
	'badge.keySource.magpie': 'Magpie',
	'badge.keySource.env': '环境变量',
	'badge.keySource.settings': '本地设置',
	'badge.rootCause.acoustic': '声学识别',
	'badge.rootCause.codeswitch': '中英混说',
	'badge.rootCause.entityHotword': '实体与热词',
	'badge.rootCause.itnPunctuation': 'ITN 与标点',
	'badge.rootCause.streamingEndpoint': '流式端点',
	'badge.rootCause.guardrail': '安全红线',
	'badge.vocab.baseline': '无词表基线',
	'badge.run.ariaWithModel': '运行 {runId}（{model}）',
	'badge.run.aria': '运行 {runId}',
	'badge.run.speed': '速度',
	'badge.run.casesCount': '{count} 条用例',
	'badge.run.score': '综合分',
	'badge.run.excluded': '已排除',
	'badge.run.viewDetailsAria': '查看运行详情',
	'badge.run.details': '详情',
	'badge.selector.oneSlice': '1 个切片',
	'badge.selector.manySlices': '{count} 个切片',
	'badge.selector.allSlices': '全部切片',
	'badge.selector.mfaOnly': '仅 MFA',
	'badge.selector.limit': '上限 {count}',
	'tooltip.runPill.withModel':
		'Run：{runId} · {model}（圆环边框色标识同一次评测运行，图标标识所属模型）',
	'tooltip.runPill.base': 'Run：{runId}（圆环边框色在全局统一标识同一次评测运行）',
	'tooltip.redlineGuard.passShort': '全部安全红线检查通过',
	'tooltip.redlineGuard.failShort': '触发红线：{reasons}',
	'tooltip.metric.ttft':
		'首字延迟 (Time To First Token)：从音频覆盖真实首词起算，到流式模型吐出第一个有效字符的时间。',
	'tooltip.metric.p90':
		'P90 稳定延迟 (Stable Latency P90)：90% Case 的终稿前缀锁定延迟，衡量终稿真正不再回改的实时体验。',
	'tooltip.metric.wfc':
		'词定稿完成延迟 (Word Finalization Completion)：词界出现到流式输出稳定匹配该词的时间间隔。',
	'tooltip.metric.ne':
		'归一化擦除率 (Normalized Erasure)：流式中间结果累计擦除/回改单元数 ÷ 最终文本单元数（可超过 100%，如 392.4% 表示平均每个终稿词/字在流式阶段被回改 3.92 次），越低越稳。',
	'tooltip.metric.wall': '端到端总耗时 (Wall Elapsed)：从发起请求到收到完整转写结果的总耗时。',
	'tooltip.metric.bestMer':
		'本组最佳混合错误率 (Best Mixed Error Rate)：中文按字、英文按词统计的最低错误率，越低越好。',
	'tooltip.metric.t': '时间轴游标位置：当前回放时间点与流式会话总时长的相对进度。',
	'tooltip.metric.sent':
		'已送音时长 (Sent Audio End)：截至当前时间游标，客户端累计发送给流式接口的音频时长。',
	'tooltip.metric.rev':
		'中间结果修订次数 (Partial Revisions)：流式推流期间 Partial 假说发生文本修改的累计次数。',
	'tooltip.metric.erased':
		'累计擦除字符数 (Erased Chars)：流式推流期间因为回改而被撤回或覆盖的累计字符数。',
	'tooltip.slice.enMfaLatency':
		'英语清洗长句与 MFA 词边界延迟切片：自带物理词级时间戳，用于锚定流式延迟与断句质量。',
	'tooltip.slice.zhenCodeswitch':
		'中英夹杂 (Code-Switching) 切片：考察双语混合语境下的语种切换、词形拼写与漏译。',
	'tooltip.slice.entityAndItn':
		'专有名词与逆文本正则 (Entity & ITN) 切片：重点考察数字、货币、日期、品牌与人名实体还原。',
	'tooltip.slice.multilingualParallel':
		'多语种平行语义切片：对比模型在不同语种下的跨语种稳健性与格式一致度。',
	'tooltip.slice.redlineAndLongform':
		'静音噪声红线与长音频切片：含纯静音/粉红白噪/工频底噪及长段音频，用于拦截幻觉吐字与循环崩溃。',
	'tooltip.slice.fallback': 'Slice ({slice})：用于按场景分桶统计指标，避免全局平均掩盖短板。',
	'tooltip.unexpected.repeatingInput':
		'重复循环 (Repeating / Looping)：模型连续重复相同 5-gram 短语或死循环输出。',
	'tooltip.unexpected.noMeaningfulOutput':
		'空输出 / 无有效内容 (No Meaningful Output)：有效语音 Case 返回空串、纯标点或无意义占位字符。',
	'tooltip.unexpected.hallucination':
		'非语音幻觉误输出 (False Emission)：纯静音或背景噪声切片上凭空吐字（如 "Thank you."）。',
	'tooltip.unexpected.incorrectLanguage':
		'语种错判 / 繁简脚本漂移 (Wrong Language / Script)：整句被识别为错误语种或繁简体系错位。',
	'tooltip.unexpected.prematureCutoff':
		'过早截断 / 尾词丢失 (Premature Cutoff)：句尾连续 3 词缺失或流式提前闭流丢字。',
	'tooltip.unexpected.fallback': '异常行为诊断桶 ({key})：用于定位模型常见故障模式。',
	'tooltip.auditTag.dirtyGroundTruth':
		'真值待清洗 (Dirty Ground Truth)：人工复核认为参考文本本身存在拼写/漏词或标注错误，Zero-Cost 重算时将保留此标记。',
	'tooltip.auditTag.normMissingRule':
		'正则规则缺失 (Normalizer Missing Rule)：人工复核认为声学其实听对但写法不同，需要补充归一化词典规则。',
	'tooltip.auditTag.confirmedModelBug':
		'确认模型缺陷 (Confirmed Model Bug)：经人工听音核实，确实属于模型听错、幻觉、漏实体或流式截断问题。',
	'tooltip.auditTag.unaudited':
		'尚未人工打标 (Unaudited)：点击左侧标签可将该样本归类为“真值有误 / 正则规则缺口 / 模型真实缺陷”。',
	'tooltip.auditTag.fallback': '人工核验标签 ({tag})，将在 Zero-Cost 重算后永久保留。',
	'tooltip.redlineReason.emptyHypothesis':
		'有效语音返回空转写结果（红线失败），通常由 VAD 误杀或服务异常导致。',
	'tooltip.redlineReason.falseEmission':
		'非语音静音/噪声红线触发：静音或底噪片段产生了非空文字输出。',
	'tooltip.redlineReason.looping':
		'触发 5-Gram 循环检测：模型陷入连续重复相同词组/字段的生成崩溃。',
	'tooltip.redlineReason.prematureCutoff':
		'句尾截断红线：末尾连续 3 个及以上真值单元缺失，可能发生提前断流。',
	'tooltip.redlineReason.callFailure':
		'接口调用异常 ({reason})：模型或网络请求发生超时/报错，需排查凭据或并发设置。',
	'tooltip.redlineReason.fallback':
		'红线异常 ({reason})：命中生产安全门禁，建议点进 Replay 听音核实。',
	'tooltip.verdict.pass': 'AI 裁判通过 (Pass)：各项主指标与红线门禁均满足基线要求，无阻断性缺陷。',
	'tooltip.verdict.conditional':
		'AI 裁判有条件通过 (Conditional)：核心精度可用，但存在特定切片短板或需补充门禁/配置后再上生产。',
	'tooltip.verdict.fail': 'AI 裁判未通过 (Fail)：存在高危红线失守、明显实体漏识或大面积转写失真。',
	'tooltip.verdict.comparative':
		'多模型横向对比评估 (Comparative)：综合精度、延迟、实体、非语音红线给出同场对比与路由建议。',
	'tooltip.verdict.statisticallyBetter':
		'统计显著更优 (Paired Bootstrap p < 0.05 且 95% CI 全在零点以下)：候选模型错误率显著低于基线。',
	'tooltip.verdict.statisticallyWorse':
		'统计显著更差 (Paired Bootstrap p < 0.05 且 95% CI 全在零点以上)：候选模型错误率显著高于基线。',
	'tooltip.verdict.notSignificant':
		'无统计显著差异 (Not Significant)：95% 置信区间跨零，当前 Case 量下无法判定优于或劣于基线。',
	'tooltip.verdict.win': '单条胜出 (Win)：候选模型在该 Case 上的错误率低于基线模型。',
	'tooltip.verdict.tie': '单条平局 (Tie)：候选模型与基线模型在该 Case 上的错误率相同。',
	'tooltip.verdict.loss': '单条落败 (Loss)：候选模型在该 Case 上的错误率高于基线模型。',
	'tooltip.verdict.fallback': '裁决状态 ({verdict})',
	'tooltip.rootCause.acoustic': '声学识别误差：同音错别字、口音混淆或噪音环境下的声学辨识失误。',
	'tooltip.rootCause.codeswitch':
		'中英混说失误：双语切换边界漏词、英文词被硬音译为中文或语种跑偏。',
	'tooltip.rootCause.entityHotword': '命名实体与热词漏识：人名、品牌、专业术语未命中。',
	'tooltip.rootCause.itnPunctuation':
		'格式与逆文本正则差异：数字/日期/标点/大小写规范与参考格式不一致。',
	'tooltip.rootCause.streamingEndpoint':
		'流式断句与端点问题：VAD 过早断句、中间结果回改或尾词截断。',
	'tooltip.rootCause.guardrail':
		'安全红线与稳定性门禁：静音幻觉吐字、循环崩溃、接口超时或请求失败。',
	'tooltip.rootCause.fallback': '根因分类 ({category})',
	'tooltip.mer.trackUni':
		'双尺综合错误率 (Unified MER)：40% 权威规则尺 (Rule MER) + 60% Magpie 语义裁判尺 (Sem-MER)',
	'tooltip.mer.trackRule':
		'规则尺错误率 (Rule MER, norm-ts-v3.0.0)：Whisper/SpeechIO/MeetEval 权威规则归一化后的确定性错误率（保留繁简字形差异）',
	'tooltip.mer.trackFmt': '书面格式错误率 (Fmt MER)：严格比对标点、大小写与数字格式的端到端错误率',
	'tooltip.mer.trackDefault':
		'双尺综合错误率 (Unified MER)：40% Rule MER + 60% Sem-MER（未完成语义裁决时降级为 Rule MER）',
	'tooltip.mer.na': '{trackDesc}。当前为 N/A（无有效语音真值、全部调用失败或仅包含非语音 Suite）。',
	'tooltip.mer.value': '{trackDesc}。当前 {pct}%，处于{level}区间（越低越好）。',
	'tooltip.mer.levelExcellent': '优秀（绿色 ≤5%）',
	'tooltip.mer.levelModerate': '一般（黄色 5%~15%）',
	'tooltip.mer.levelHigh': '偏高（红色 >15%）',
	'tooltip.normalizer':
		'文本归一化引擎版本 {version}：纯 TS 离线规则库（数字/标点/中英切分）。点击 Rescore All 按钮可在零 API 费用下毫秒级重算全历史 Run 的 MER。',
	'tooltip.loopLag.body': 'Event Loop Lag P99（本地宿主压力哨兵）：{value}{state}。',
	'tooltip.loopLag.p99': '当前 P99 阻塞 {ms}ms。',
	'tooltip.loopLag.saturated': '调度器阻塞过载（结果时间戳已失真，Run 将标为 harness_saturated）',
	'tooltip.loopLag.elevated': '事件循环轻度拥挤，建议适当降低并发度',
	'tooltip.loopLag.healthy': '事件循环健康（延迟在采样门限内，测速可信）',
	'tooltip.loopLag.idle': '当前未运行后台评测任务',
	'tooltip.mfa.base':
		'物理词级时间对齐（MFA 10ms 金标 + Qwen3-ForcedAligner 80ms）：{detail}将流式延迟（TTFT / WFC / Stable）与 Batch 词界误差锚定到真实发声位置。点击任意词元可试听对应片段。',
	'tooltip.mfa.withCount': '当前已对齐 {count} 个单元。',
	'tooltip.pareto':
		'Pareto 最优前沿：在“错误率越低”与“速度越快 / 延迟越低”双目标下，没有任何其他同赛道 Run 能全面碾压它的最优折中模型集合。',
	'tooltip.score5':
		'8 维加权综合分 ({score} / 5.0)：基于 Word Accuracy (24%)、Format & ITN (14%)、Completeness (12%)、Tail Integrity (10%)、Entity Recall (12%)、Anti-Hallucination (10%)、System Stability (10%)、Speed & Latency (8%) 实测指标按已观测权重折算，越高越好。',
	'tooltip.rtfx':
		'实时倍速比 RTFx ({rtfx}x)：音频总时长 ÷ 端到端批处理墙钟耗时。{rtfxShort}x 表示 1 分钟音频约需 {secPerMin} 秒完成，越高越快。',
	'tooltip.mode.streaming':
		'Streaming 流式轨道：按帧实时推流音频，采集首字延迟 TTFT、定稿延迟 WFC、前缀锁定延迟 Stable 与回改擦除率 NE。',
	'tooltip.mode.batch':
		'Batch 批处理轨道：整句上传音频，重点评估全句精度、吞吐倍速 (RTFx) 与单句墙钟耗时。',
	'tooltip.hotwords.noVocab':
		'无词表基线 (No Vocab)：未向模型提供外部词表或热词，用于衡量纯裸模型识别能力。',
	'tooltip.hotwords.sourceGlossary': 'Suite 固定词表',
	'tooltip.hotwords.sourceGlossaryCustom': 'Suite 固定词表 + 自定义补充',
	'tooltip.hotwords.sourceCustom': '自定义词表',
	'tooltip.hotwords.preview': ' 示例：{terms}{ellipsis}。',
	'tooltip.hotwords.enabled':
		'已启用词表偏置 ({source} · {count} 词)：用于提升专有名词与人名命中率，对比时请留意与无词表基线区分。{preview}',
	'tooltip.location.local':
		'本地推理引擎 (Local)：运行在当前本机/局域网端口（如 MLX Whisper），数据不出本机，不产生云端 API 费用。',
	'tooltip.location.cloud':
		'云端 API (Cloud)：通过网络调用 Larky 网关（Azure MAI）或 Google Gemini / Spero 远端推理服务。',
	'tooltip.cap.hotwordsUnsupported':
		'词表偏置 (Vocabulary / Hotwords)：当前适配器不支持传入词表列表。',
	'tooltip.cap.hotwordsDefaultLimit': '支持上下文词表',
	'tooltip.cap.hotwordsPhraseList': '原生 phraseList 解码偏置，高精度、零幻觉风险。',
	'tooltip.cap.hotwordsCustomVocabulary':
		'原生 customVocabulary 偏置（批处理开启时与词级时间戳/说话人分离互斥）。',
	'tooltip.cap.hotwordsInitialPrompt': '经 initial_prompt 软引导，严格受 224 tokens 上限约束。',
	'tooltip.cap.hotwordsPrompt': '经多模态/系统 Prompt 软引导注入专有名词上下文。',
	'tooltip.cap.hotwordsSupported':
		'词表偏置 (Vocabulary / Hotwords)：支持（上限：{limit}）。{mechNote}',
	'tooltip.cap.batchName': 'Batch 批处理',
	'tooltip.cap.batchYes': '支持整段 WAV 并发批处理转写',
	'tooltip.cap.batchNo': '不支持 Batch 模式',
	'tooltip.cap.streamingName': 'Stream 实时流式',
	'tooltip.cap.streamingYes': '支持分帧实时推送 PCM 音频流',
	'tooltip.cap.streamingNo': '原生不支持流式接口（遵循诚实能力声明，禁止假流式）',
	'tooltip.cap.partialsName': 'Partials 中间态',
	'tooltip.cap.partialsYes': '实时推流期间可返回可回改的中间识别结果，用于度量 NE 闪烁',
	'tooltip.cap.partialsNo': '不返回流式中间结果',
	'tooltip.cap.hotwordsName': 'Hotwords 词表偏置',
	'tooltip.cap.hotwordsYes': '支持注入专有名词/人名词表以提升识别准确率',
	'tooltip.cap.hotwordsNo': '不支持传入词表偏置列表',
	'tooltip.cap.summary': '{name}：{desc}。',
	'tooltip.cap.diarizationName': '说话人区分',
	'tooltip.cap.diarizationYes': '模式：{mode}{extra}',
	'tooltip.cap.diarizationPaired': '组合外挂管线（{id}），非模型原生支持',
	'tooltip.cap.diarizationNo': '不输出说话人标签',
	'tooltip.cap.wordTimestampsName': '词级时间戳',
	'tooltip.cap.wordTimestampsYes': '输出词级起止时间戳{extra}',
	'tooltip.cap.wordTimestampsNo': '不输出词级时间戳',
	'tooltip.cap.sampleRates': '支持音频采样率：{rates}',
	'tooltip.cap.codeSwitching': '中英/多语混说：支持同一句内混合语言识别（如 zh-en）',
	'tooltip.cap.cleanMode': '规整模式：支持按请求开启 Clean 模式去除口癖/语气词',
	'tooltip.cap.itnToggleable': 'ITN 开关：支持按请求开启或关闭智能格式化',
	'tooltip.larkyKey.none':
		'未检测到 Larky API Key：可在当前输入框填入，或配置 LARKY_API_KEY / 本机 ~/.config/larky/keys/speedo.env。',
	'tooltip.larkyKey.prefixNote': '（前缀 {prefix}，明文永不回传浏览器）',
	'tooltip.larkyKey.settings':
		'当前使用 Speedo 本地配置库（data/app.sqlite 0600 权限）中保存的 Larky API Key{prefixNote}。',
	'tooltip.larkyKey.env': '当前从进程环境变量 LARKY_API_KEY 读取 Larky 网关凭据{prefixNote}。',
	'tooltip.larkyKey.file':
		'当前自动读取本机 ~/.config/larky/keys/speedo.env 中的 Larky 网关凭据{prefixNote}。',
	'tooltip.geminiKey.none':
		'未检测到 Gemini API Key：可在当前输入框填入，或配置环境变量 GEMINI_API_KEY / 本机 ~/.config/magpie/providers.json。',
	'tooltip.geminiKey.settings':
		'当前使用 Speedo 本地配置库（data/app.sqlite 0600 权限）中保存的独立 Gemini API Key。',
	'tooltip.geminiKey.env': '当前从进程环境变量 GEMINI_API_KEY 读取 Gemini 凭据。',
	'tooltip.geminiKey.magpie':
		'当前自动复用本机 ~/.config/magpie/providers.json 中的 Google Gemini API Key，无需重复配置。',
	'tooltip.callStatus.ok': '调用成功 (OK)：正常收到转写结果并完成自动计分。',
	'tooltip.callStatus.empty': '空返回 (Empty)：接口成功响应但输出文本为空。',
	'tooltip.callStatus.timeout':
		'请求超时 (Timeout)：超出单条 Case 超时门限，已从 MER 分母安全隔离并计入失败率。',
	'tooltip.callStatus.error':
		'调用报错 (Error)：鉴权失败、参数错误或网络异常，已隔离不污染正常 Case MER。',
	'tooltip.callStatus.completed':
		'已完成 (Completed)：本评测组全部成员均已运行结束并完成双轨计分。',
	'tooltip.callStatus.running': '运行中 (Running)：正在后台执行评测与 Trace 落盘。',
	'tooltip.callStatus.failed': '执行失败 (Failed)：部分或全部任务出现不可恢复异常。',
	'tooltip.callStatus.harnessSaturated':
		'宿主过载告警 (Harness Saturated)：执行期间本机事件循环阻塞超标，计时类延迟指标仅供参考。',
	'tooltip.callStatus.fallback': '状态 ({status})：当前任务的执行或调用状态。',
	'tooltip.language.nonSpeech':
		'非语音红线夹具 (Non-Speech Fixture)：纯静音、白噪/粉噪或工频底噪音频，理想模型应返回空文本（任何吐字计为 False Emission）。',
	'tooltip.language.en': '英语 (English)：主要采用词级 WER/MER 计分。',
	'tooltip.language.zh': '中文 (Mandarin Chinese)：采用逐字 CER/MER 计分，消除中文分词歧义。',
	'tooltip.language.zhEn': '中英混说 (ZH-EN Code-Switching)：中文按字、英文按词混合对齐计分。',
	'tooltip.language.ja': '日语 (Japanese)：采用字符级与规范化匹配计分。',
	'tooltip.language.fr': '法语 (French)：主要采用词级对齐计分。',
	'tooltip.language.es': '西班牙语 (Spanish)：主要采用词级对齐计分。',
	'tooltip.language.fallback': 'Case 语种标签 ({lang})：用于语言 Slice 聚合与提示模型主要语言。',
	'tooltip.sourceKind.datasetSample':
		'数据来源：Suite 内置标注 Case（支持双尺 Rule + Semantic 综合评测）。',
	'tooltip.sourceKind.uploadWav':
		'数据来源：浏览器本地上传的音频文件（自动重采样为 16kHz Mono PCM16）。',
	'tooltip.sourceKind.micRecording':
		'数据来源：浏览器麦克风实时录音（纯 TS 编码为标准 16kHz Mono PCM16 WAV）。',
	'tooltip.sourceKind.fallback': '数据来源：{sourceKind}',
	'tooltip.redlineGuard.pass':
		'安全红线通过 (PASS)：无超限调用失败、无非语音幻觉吐字、无 5-Gram 循环及大规模截断。',
	'tooltip.redlineGuard.detail': '触发项：{reasons}。',
	'tooltip.redlineGuard.fail':
		'安全红线未通过 (FAIL)：{detail}即使整体 MER 较低，触犯生产红线的模型也不能作为默认路由。',
	'tooltip.editOp.sub':
		'替换误差 (SUB, Substitution)：把原词听错成了另一个词或谐音词（多为声学/实体混淆）。',
	'tooltip.editOp.del':
		'删除漏词 (DEL, Deletion)：音频里说了该词但模型没输出（多为 VAD 截断或流式丢字）。',
	'tooltip.editOp.ins':
		'插入多词 (INS, Insertion)：原话没有但模型额外输出了文字（多为幻觉或重复吐字）。',
	'tooltip.editOp.fallback': '编辑操作类型 ({op})',
	'tooltip.cerMode':
		'字符错误率主导模式 (CER Mode)：由于当前测试集包含较高比例中文等非拉丁字符文本，系统默认以逐字对齐替代按词对齐。',
	'tooltip.comparability.pass':
		'同构可比校验通过 (PASS)：两次 Run 基于完全一致的数据集版本、筛选选择器与样本指纹 (SHA-256)，统计检验结论可靠。',
	'tooltip.comparability.detail': '阻断原因：{reasons}。',
	'tooltip.comparability.fail':
		'不可直接等价对比 ({detail})请优先选择同数据集且样本集合完全一致的 Run。',
	'tooltip.disclosure.crossTrack':
		'跨赛道对比提示：当前在比较 Batch 与 Streaming 两种不同运行模式，两者的延迟定义与抗闪烁机制存在本质差异。',
	'tooltip.disclosure.hotwords':
		'热词条件不一致提示：基线与候选使用的 Hotwords 热词表不同，实体命中率的提升可能受提示词加成影响。',
	'tooltip.disclosure.itn':
		'ITN 配置不一致提示：两者的逆文本正则开关设置不同，请以 Unified MER 而非 Fmt MER 为主参考。',
	'tooltip.disclosure.formatted':
		'格式输出能力差异：其中一方不支持原生带标点/格式化输出，请优先关注双尺 Unified MER。',
	'tooltip.disclosure.fallback': '对比差异披露：{text}（仅提示背景条件差异，不阻断对比）。',
	'tooltip.winTieLoss.win':
		'胜出 Case 数 ({count}W)：候选模型 Unified MER 严格低于基线的 Case 数。',
	'tooltip.winTieLoss.tie': '平局 Case 数 ({count}T)：候选与基线 Unified MER 完全相等的 Case 数。',
	'tooltip.winTieLoss.loss': '落败 Case 数 ({count}L)：候选模型 Unified MER 高于基线的 Case 数。',
	'tooltip.severity.high': '高严重度 (High)：直接违反红线或显著拉高核心错误率，需上线前优先修复。',
	'tooltip.severity.medium': '中严重度 (Medium)：集中在特定切片/实体上影响体验，建议针对性优化。',
	'tooltip.severity.low': '低严重度 (Low)：偶发格式或轻度偏差，不影响主链路可用性。',
	'tooltip.streamEvent.partial':
		'流式中间帧 (Partial)：临时识别文本，后续增量到来时可能被修订或回改。',
	'tooltip.streamEvent.final': '流式定稿帧 (Final)：模型已确认不再修改的前缀/分句结果。',
	'tooltip.streamEvent.endpoint': '端点事件 (Endpoint)：模型判定的说话结束/静音分句信号。',
	'tooltip.streamEvent.error': '流式异常帧 (Error)：实时会话期间收到的错误帧。',
	'tooltip.streamEvent.fallback': '流式事件类型 ({eventType})',
	'tooltip.streamWord.current':
		'当前正在发声词「{unit}」（MFA 物理窗口 [{startMs}ms – {endMs}ms]）',
	'tooltip.streamWord.spoken':
		'已在游标前完成发声「{unit}」（MFA 物理窗口 [{startMs}ms – {endMs}ms]）',
	'tooltip.streamWord.upcoming':
		'游标后尚未发声「{unit}」（物理对齐窗口 [{startMs}ms – {endMs}ms]）',
	'tooltip.streamWord.latencyNote': ' · WFC {wfc} · Stable {stable} · Δ {lag}',
}
