# Speedo Built-in Eval Suites

Public open-source smoke (`smoke-v1.0`) and multi-slice baseline (`baseline-100-v1.0`) ASR evaluation suites bundled directly with Speedo.

## Inventory Summary

- **Suites**: 2
- **Total Samples**: 116 (104 speech / 12 non-speech redline fixtures)
- **Word-Aligned Samples**: 104 (MFA Gold preserved + Qwen3-ForcedAligner-0.6B 80ms grid)
- **Total Audio Duration**: 0.67 hours (40.4 min)
- **Audio Footprint**: 74.0 MiB (`16kHz 16-bit Mono PCM WAV`)

| Suite ID | Name | Samples (Speech/Non-Speech) | Aligned | Duration | Audio Size | Manifest SHA-256 |
| --- | --- | :---: | ---: | ---: | ---: | --- |
| [`baseline-100-v1.0`](./baseline-100-v1.0/README.md) | Baseline-100 Multi-Slice Benchmark | 100 (93/7) | 93 | 34.9 min | 63.9 MiB | `45fac156aee6` |
| [`smoke-v1.0`](./smoke-v1.0/README.md) | Tier-0 Fast Smoke & Red-Line Suite | 16 (11/5) | 11 | 5.5 min | 10.1 MiB | `a82523cf94fb` |

## Directory Structure & Contract

```text
suites/
├── README.md
├── catalog.json              # Speedo DatasetCatalog v1.0.0
├── registry.json             # Collection-level schema & inventory summary
└── <dataset_id>/
    ├── README.md             # Per-suite summary, slices & language tables
    ├── dataset.json          # Authoritative DatasetCard + manifestSha256
    ├── manifest.jsonl        # Canonical ManifestSample lines (ground truth + timings)
    ├── slices.json           # Precomputed 8-axis slice index
    └── audio/<sha[:2]>/<sha>.wav
```

## Usage in Speedo

These suites load automatically whenever Speedo runs. Additional private or domain suites can be mounted in **Suites → Suite Folders** (or **Settings → Suite Folders**) or via `bun run speedo -- sources add <path>`.

## Integrity Verification

```sh
# From the Speedo repository:
bun run speedo -- datasets
bun run datasets:verify
```

## Metadata Contracts

- `catalog.json`: Machine-readable `DatasetCatalog` (`schemaVersion: "1.0.0"`) consumed directly by Speedo's multi-source loader.
- `registry.json`: Summary manifest for external scripts, CI checks, and AI agents.
- Every WAV file is content-addressed by its SHA-256 digest (`16kHz 16-bit Mono PCM WAV`) and validated against `manifest.jsonl` and `dataset.json`.
