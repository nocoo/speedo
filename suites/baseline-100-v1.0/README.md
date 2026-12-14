# Baseline-100 Multi-Slice Benchmark (`baseline-100-v1.0`)

100-sample proportional baseline across LibriSpeech+MFA (25), ASCEND zh-en (20), ContextASR+VoiceCodeBench (25), FLEURS zh/ja/fr/es (20), and Redline/60s-Chunking (10).

## Suite Metadata

| Field | Value |
| --- | --- |
| Dataset ID | `baseline-100-v1.0` |
| Version | `1.0.0` |
| Visibility | Built-in (Public Open-Source) |
| Total Samples | 100 (93 speech, 7 non-speech) |
| Word Alignment | 25 MFA Gold + 68 Qwen3-FA (80ms) · 0 unaligned |
| Total Duration | 34.9 min (2,094,297 ms) |
| Audio Format | `16000Hz_16bit_mono_pcm_wav` |
| Aligner Info | Holger1997/LibriSpeech-Alignments (MFA) + 20ms RMS energy VAD + Qwen3-ForcedAligner-0.6B (80ms) |
| Manifest SHA-256 | `45fac156aee6cadfa20da6203ce039ddfae1ed4e60fcb41144577ad334233cf2` |

## Slices

| Slice | Samples |
| --- | ---: |
| `en_mfa_latency` | 25 |
| `entity_and_itn` | 25 |
| `multilingual_parallel` | 20 |
| `zhen_codeswitch` | 20 |
| `redline_and_longform` | 10 |

## Languages

| Language | Samples |
| --- | ---: |
| `en` | 40 |
| `zh-en` | 20 |
| `zh` | 18 |
| `none` | 7 |
| `es` | 5 |
| `fr` | 5 |
| `ja` | 5 |

## Directory Files

- `dataset.json` — Authoritative dataset card and SHA-256 digest.
- `manifest.jsonl` — Line-delimited `ManifestSample` records (ground truth, tags, word alignments).
- `slices.json` — Precomputed 8-axis slice index.
- `audio/<sha[:2]>/<sha>.wav` — Content-addressed 16kHz 16-bit Mono PCM WAV fixtures.
