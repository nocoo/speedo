# Retrospective

Accident narratives for this repo.

事故经过与根因只记在本文件；一次性事故到此为止。会复发的项目约束可往已有 `AGENTS.md` 追加一行；跨项目经验归全局规则，可确定性验证的预防措施落到测试或 hook。

## 2026-12-08: `ffmpeg -f wav pipe:1` writes `0xFFFFFFFF` RIFF/data chunk sizes

- **What:** During `baseline-100-v1.0` dataset seeding, `wav_duration_ms()` computed `67,108,864 ms` (~18.6 hours) for every transcoded clip, causing duration range filters (`2500..22000 ms`) to reject all samples.
- **Why:** Writing WAV containers to a non-seekable stdout pipe (`ffmpeg -f wav pipe:1`) prevents `ffmpeg` from back-patching RIFF and `data` chunk byte lengths at EOF, leaving `0xFFFFFFFF` (`4,294,967,295`) placeholder headers in memory.
- **Follow-up:** Emit raw PCM (`ffmpeg -f s16le pipe:1`) and wrap exact 44-byte RIFF/WAVE headers deterministically in memory (`pcm16_to_canonical_wav`), enforced by `verify_dataset_directory()` RIFF chunk length assertions in `scripts/seed_dataset.py`.

## 2026-12-08: Prefix DP backward trace matched repeated tokens to future sentence positions in WFC

- **What:** In `Streaming` WFC unit testing on `"我在家不在店"` (repeated `'在'` at index 1 and 4), an early partial prefix `"我在"` aligned `'在'` to index 4 instead of index 1 because backward trace from `(n, m)` preferred diagonal `eq` near the sentence tail over trailing deletions.
- **Why:** Prefix DP with backward tie-breaking (`eq > del` from `(n, m)`) is right-greedy on tied edit paths, causing short streaming prefixes to bind to the last occurrence of a repeated word.
- **Follow-up:** Switched `alignMerUnits()` to a suffix DP table with forward trace from `(0, 0) -> (n, m)`, making `eq` tie-breaking strictly left-greedy and covered by `scoring-and-audio.test.ts`.

## 2026-12-09: `AzureMaiStreamAdapter` global `deltas` hijacked by out-of-order empty `item_id` `.completed` events

- **What:** During live `azure-mai-2-stream` runs on `zh-realworld-120-v1.0`, `en-realworld-120-v1.0`, and `acoustic-redline-80-v1.0`, 5 of 47 samples (`zh_kespeech_003`, `zh_speechio_004`, `en_multimed_002`, `en_wv5a_002`, `snr_01_zh_clean`) emitted duplicated prefixes or full utterances (e.g., `84.62%`–`109.09%` Norm MER) even though Azure's server `.completed` transcripts were completely clean.
- **Why:** `openStreamSession` maintained a single shared `deltas`/`intermediate` buffer without tracking `msg.item_id`. When an auxiliary empty VAD/commit item emitted `.completed` with `transcript: ""` ~15–38ms before the primary speech `item_id` finished, the handler fell back to `deltas.join('')` from the active speech item and pushed it to `finalizedSegments`, and then pushed the full transcript again when the primary `item_id` completed.
- **Follow-up:** Isolated `deltas`/`intermediate`/`finalText` per `item_id` inside `openStreamSession()` and allowed empty-transcript fallback only on the matching item's own deltas, covered by the out-of-order multi-`item_id` regression test in `adapters-and-badcases.test.ts`.

## 2026-12-12: Streaming harness silently truncated >90s clips under fixed `timeoutMs = 90_000`

- **What:** During full `< 300` streaming sweeps on `acoustic-redline-80-v1.0` (6 clips 138–168s), `zh-realworld-120-v1.0` (20 clips 90–180s), and `enterprise-core-150-v1.0` (3 clips up to 390s), both `azure-mai-2-stream` and `gemini-transcribe-live-1` showed artificially inflated ~21–42% MER with `0%` failure rate because clips over 90s stopped streaming mid-sentence at `90,000ms` and were recorded as `callStatus: 'ok'`.
- **Why:** `runStreamingTrack()` applied a flat `timeoutMs = 90_000` timer regardless of `parsed.durationMs` under 1× real-time audio pacing, and its chunk send loop exited silently (`if (controller.signal.aborted) break`) without checking `timedOut` before calling `finishAudio()`.
- **Follow-up:** Added `resolveStreamingSampleTimeoutMs()` to scale normal streaming timeouts to `Math.max(timeoutMs, Math.ceil(durationMs * 1.35) + 45_000)` and throw an explicit `AbortError` when `timedOut` trips mid-stream, covered by regression tests in `harness-and-adapters-hardening.test.ts`.
