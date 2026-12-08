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
