# Tier-0 Fast Smoke & Red-Line Suite (`smoke-v1.0`)

Fast 20-second connectivity, code-switching, ITN, MFA latency, and silence/noise red-line suite.

## Suite Metadata

| Field | Value |
| --- | --- |
| Dataset ID | `smoke-v1.0` |
| Version | `1.0.0` |
| Visibility | Built-in (Public Open-Source) |
| Total Samples | 16 (11 speech, 5 non-speech) |
| Word Alignment | 3 MFA Gold + 8 Qwen3-FA (80ms) · 0 unaligned |
| Total Duration | 5.5 min (331,733 ms) |
| Audio Format | `16000Hz_16bit_mono_pcm_wav` |
| Aligner Info | Holger1997/LibriSpeech-Alignments (MFA) + 20ms RMS energy VAD + Qwen3-ForcedAligner-0.6B (80ms) |
| Manifest SHA-256 | `a82523cf94fba73d4e68c451f12184ec3f7a375d1f843756d2cfcbdadc0b60d5` |

## Slices

| Slice | Samples |
| --- | ---: |
| `redline_and_longform` | 5 |
| `entity_and_itn` | 4 |
| `en_mfa_latency` | 3 |
| `multilingual_parallel` | 2 |
| `zhen_codeswitch` | 2 |

## Languages

| Language | Samples |
| --- | ---: |
| `en` | 5 |
| `none` | 5 |
| `zh` | 4 |
| `zh-en` | 2 |

## Directory Files

- `dataset.json` — Authoritative dataset card and SHA-256 digest.
- `manifest.jsonl` — Line-delimited `ManifestSample` records (ground truth, tags, word alignments).
- `slices.json` — Precomputed 8-axis slice index.
- `audio/<sha[:2]>/<sha>.wav` — Content-addressed 16kHz 16-bit Mono PCM WAV fixtures.
