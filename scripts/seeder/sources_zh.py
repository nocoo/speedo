from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any, Literal

import httpx

from seeder.common import (
    HF_RESOLVE_BASE,
    SampleRecord,
    download_row_audio_wav,
    get_with_retry,
    iter_hf_rows,
    log,
    parse_wordvoice_alignments,
    stream_tar_members,
    strip_basic_punctuation,
    transcode_to_16k_mono_pcm,
    wav_duration_ms,
)

SPEECHIO_CONFIGS = [
    "SPEECHIO_ASR_ZH00000",
    "SPEECHIO_ASR_ZH00002",
    "SPEECHIO_ASR_ZH00004",
    "SPEECHIO_ASR_ZH00006",
    "SPEECHIO_ASR_ZH00008",
    "SPEECHIO_ASR_ZH00010",
    "SPEECHIO_ASR_ZH00012",
    "SPEECHIO_ASR_ZH00015",
    "SPEECHIO_ASR_ZH00018",
    "SPEECHIO_ASR_ZH00022",
]


def harvest_speechio_zh(target_count: int, client: httpx.Client) -> list[SampleRecord]:
    log(f"[ZH 1/5] Fetching yuekai/speechio_test across multi-domain subsets (target={target_count})...")
    records: list[SampleRecord] = []
    per_cfg = max(1, target_count // len(SPEECHIO_CONFIGS))

    for cfg_name in SPEECHIO_CONFIGS:
        if len(records) >= target_count:
            break
        picked_cfg = 0
        for row in iter_hf_rows(client, "yuekai/speechio_test", cfg_name, "test", page_size=25, max_rows=100):
            if len(records) >= target_count or picked_cfg >= per_cfg:
                break
            text = str(row.get("text") or "").strip()
            if len(text) < 6:
                continue
            wav_bytes = download_row_audio_wav(client, row["audio"])
            dur_ms = wav_duration_ms(wav_bytes)
            if dur_ms < 1800 or dur_ms > 35000:
                continue

            idx = len(records) + 1
            spk = str(row.get("speaker") or f"sio_{idx}")
            records.append(
                SampleRecord(
                    sample_id=f"zh_speechio_{idx:03d}",
                    tier="tier1_golden",
                    slice_id="zh_speechio",
                    subslice_id=cfg_name.lower(),
                    wav_bytes=wav_bytes,
                    language="zh",
                    ref_formatted=text,
                    ref_spoken=strip_basic_punctuation(text).lower(),
                    domain="speechio_broad",
                    acoustic="realworld_varied",
                    phenomena=["speechio_realworld", "spoken_only_gt"],
                    speaker_id=f"speechio_{spk}",
                    source_dataset=f"yuekai/speechio_test:{cfg_name}",
                )
            )
            picked_cfg += 1

    if len(records) != target_count:
        raise RuntimeError(f"Expected {target_count} SpeechIO samples, got {len(records)}")
    log(f"  -> Collected {len(records)}/{target_count} SpeechIO Mandarin samples.")
    return records


def harvest_wordvoice_human(
    lang: Literal["zh", "en"],
    target_count: int,
    client: httpx.Client,
    slice_id: str,
    subslice_id: str,
    sample_prefix: str | None = None,
    skip_count: int = 0,
    tier: str = "tier1_golden",
) -> list[SampleRecord]:
    prefix = sample_prefix or f"{lang}_wordvoice"
    log(f"Fetching XXH333/WordVoice-5A human-calibrated ({lang}, target={target_count}, skip={skip_count})...")
    jsonl_url = f"{HF_RESOLVE_BASE}/XXH333/WordVoice-5A/resolve/main/wordvoice-5a-human/test-{lang}.jsonl"
    resp = get_with_retry(client, jsonl_url)
    resp.raise_for_status()

    records: list[SampleRecord] = []
    skipped = 0
    for line in resp.text.splitlines():
        if len(records) >= target_count:
            break
        if not line.strip():
            continue
        row = json.loads(line)
        raw_words = row.get("mfa_words") or []
        text = str(row.get("text") or "").strip()
        audio_path = str(row.get("audio_path") or "").strip()
        if not text or not audio_path or len(raw_words) < 3:
            continue

        audio_url = f"{HF_RESOLVE_BASE}/XXH333/WordVoice-5A/resolve/main/wordvoice-5a-human/{audio_path}"
        audio_resp = get_with_retry(client, audio_url)
        if audio_resp.status_code != 200:
            continue
        wav_bytes = transcode_to_16k_mono_pcm(audio_resp.content)
        dur_ms = wav_duration_ms(wav_bytes)
        if dur_ms < 1800 or dur_ms > 30000:
            continue

        alignments = parse_wordvoice_alignments(raw_words, dur_ms)
        if len(alignments) < 3:
            continue

        if skipped < skip_count:
            skipped += 1
            continue

        idx = len(records) + 1
        spoken_src = str(row.get("mfa_text") or text).strip()
        phenomena = ["mfa_word_timestamps", "qwen3fa_verified"]
        if lang == "en" and text.isupper():
            phenomena.append("spoken_only_gt")

        records.append(
            SampleRecord(
                sample_id=f"{prefix}_{idx:03d}",
                tier=tier,
                slice_id=slice_id,
                subslice_id=subslice_id,
                wav_bytes=wav_bytes,
                language=lang,
                ref_formatted=text,
                ref_spoken=strip_basic_punctuation(spoken_src).lower(),
                word_alignments=alignments,
                speech_onset_ms=alignments[0].start_ms,
                speech_offset_ms=alignments[-1].end_ms,
                domain="annotated_speech",
                acoustic="clean_nearfield",
                phenomena=phenomena,
                speaker_id=f"wv5a_{row.get('utt', idx)}",
                source_dataset=f"XXH333/WordVoice-5A:wordvoice-5a-human-{lang}",
            )
        )

    if len(records) != target_count:
        raise RuntimeError(f"Expected {target_count} WordVoice-5A {lang} samples, got {len(records)}")
    log(f"  -> Collected {len(records)}/{target_count} human word-aligned {lang} samples.")
    return records


def harvest_kespeech_dialects(target_count: int, client: httpx.Client) -> list[SampleRecord]:
    log(f"[ZH 3/5] Fetching TwinkStart/KeSpeech Mandarin dialects (target={target_count})...")
    records: list[SampleRecord] = []
    dialect_counts: dict[str, int] = {}
    offsets = [0, 3000, 6000, 9000, 12000, 15000]

    for start_off in offsets:
        if len(records) >= target_count:
            break
        for row in iter_hf_rows(
            client, "TwinkStart/KeSpeech", "default", "test",
            page_size=50, max_rows=100, start_offset=start_off,
        ):
            if len(records) >= target_count:
                break
            dialect = str(row.get("Dialect") or "Mandarin").strip()
            cap = 3 if dialect == "Mandarin" else 4
            if dialect_counts.get(dialect, 0) >= cap:
                continue
            text = str(row.get("Text") or row.get("text") or "").strip()
            if len(text) < 4:
                continue
            wav_bytes = download_row_audio_wav(client, row["audio"])
            dur_ms = wav_duration_ms(wav_bytes)
            if dur_ms < 1800 or dur_ms > 25000:
                continue

            dialect_counts[dialect] = dialect_counts.get(dialect, 0) + 1
            dialect_slug = re.sub(r"[^a-z0-9]+", "_", dialect.lower()).strip("_") or "unknown"
            idx = len(records) + 1
            utter_id = str(row.get("ID") or f"ks_{idx}")
            spk = utter_id.split("_")[0]

            records.append(
                SampleRecord(
                    sample_id=f"zh_kespeech_{idx:03d}",
                    tier="tier2_stress" if dialect != "Mandarin" else "tier1_golden",
                    slice_id="zh_dialects",
                    subslice_id=f"kespeech_{dialect_slug}",
                    wav_bytes=wav_bytes,
                    language="zh",
                    ref_formatted=text,
                    ref_spoken=strip_basic_punctuation(text).lower(),
                    domain="dialect_subdialect",
                    acoustic="accented_nearfield",
                    phenomena=["chinese_dialect", "spoken_only_gt", f"dialect_{dialect_slug}"],
                    speaker_id=f"kespeech_{spk}_{idx}",
                    source_dataset=f"TwinkStart/KeSpeech:{dialect}",
                )
            )

    if len(records) != target_count:
        raise RuntimeError(f"Expected {target_count} KeSpeech samples, got {len(records)}")
    log(f"  -> Collected {len(records)}/{target_count} KeSpeech dialect samples ({dialect_counts}).")
    return records


def harvest_context_asr_generic(
    subset: Literal["Speech", "Dialogue"],
    lang_name: Literal["Mandarin", "English"],
    target_count: int,
    client: httpx.Client,
    slice_id: str,
    subslice_id: str,
    sample_prefix: str,
    min_dur_ms: int = 3000,
    max_dur_ms: int = 120000,
    skip_count: int = 0,
    tier: str = "tier1_golden",
    extra_phenomena: list[str] | None = None,
) -> list[SampleRecord]:
    iso_lang = "zh" if lang_name == "Mandarin" else "en"
    log(
        f"Fetching MrSupW/ContextASR-Bench ({subset}/{lang_name}, target={target_count}, "
        f"skip={skip_count}, dur={min_dur_ms}..{max_dur_ms}ms)..."
    )
    jsonl_url = f"{HF_RESOLVE_BASE}/MrSupW/ContextASR-Bench/resolve/main/ContextASR-{subset}_{lang_name}.jsonl"
    meta_by_id: dict[str, dict[str, Any]] = {}
    resp = get_with_retry(client, jsonl_url)
    resp.raise_for_status()
    for line in resp.text.splitlines():
        if not line.strip():
            continue
        item = json.loads(line)
        uid = str(item.get("uniq_id", "")).strip()
        if uid:
            meta_by_id[uid] = item

    records: list[SampleRecord] = []
    skipped = 0
    seen_stems: set[str] = set()

    for shard_idx in range(1, 7):
        if len(records) >= target_count:
            break
        tar_url = (
            f"{HF_RESOLVE_BASE}/MrSupW/ContextASR-Bench/resolve/main/"
            f"audio/ContextASR-{subset}/{lang_name}/ContextASR-{subset}_{lang_name}_{shard_idx}.tar"
        )
        log(f"  Streaming {Path(tar_url).name}...")
        try:
            for member_name, raw_bytes in stream_tar_members(tar_url):
                if len(records) >= target_count:
                    break
                if not member_name.endswith(".wav"):
                    continue
                stem = Path(member_name).stem
                if stem in seen_stems:
                    continue
                meta = meta_by_id.get(stem)
                if not meta:
                    continue
                text = str(meta.get("text", "")).strip()
                raw_entities = meta.get("entity_list") or []
                entities = [str(e).strip() for e in raw_entities if str(e).strip()]
                if not text or not entities:
                    continue

                est_dur = float(meta.get("duration") or 0) * 1000.0
                if est_dur > 0 and (est_dur < min_dur_ms * 0.8 or est_dur > max_dur_ms * 1.15):
                    continue

                wav_bytes = transcode_to_16k_mono_pcm(raw_bytes)
                dur_ms = wav_duration_ms(wav_bytes)
                if dur_ms < min_dur_ms or dur_ms > max_dur_ms:
                    continue

                seen_stems.add(stem)
                if skipped < skip_count:
                    skipped += 1
                    continue

                idx = len(records) + 1
                domain_label = str(
                    meta.get("domain_label") or meta.get("movie_name") or subset.lower()
                )
                phenomena = ["named_entities", "hotword_biasing"]
                if subset == "Dialogue":
                    phenomena.append("multi_turn_dialogue")
                if dur_ms > 30000:
                    phenomena.append("over_30s")
                if extra_phenomena:
                    phenomena.extend(extra_phenomena)

                records.append(
                    SampleRecord(
                        sample_id=f"{sample_prefix}_{idx:03d}",
                        tier=tier,
                        slice_id=slice_id,
                        subslice_id=subslice_id,
                        wav_bytes=wav_bytes,
                        language=iso_lang,
                        ref_formatted=text,
                        ref_spoken=strip_basic_punctuation(text).lower(),
                        entities=entities[:15],
                        domain=f"ctx_{domain_label[:32]}",
                        acoustic="clean_nearfield",
                        phenomena=phenomena,
                        speaker_id=f"ctx_{iso_lang}_{subset.lower()}_{stem}",
                        source_dataset=f"MrSupW/ContextASR-Bench:{subset}-{lang_name}",
                    )
                )
        except Exception as exc:
            log(f"  Warning on shard {shard_idx}: {exc}")

    if len(records) != target_count:
        raise RuntimeError(
            f"Expected {target_count} ContextASR {subset}/{lang_name} samples, got {len(records)}"
        )
    log(f"  -> Collected {len(records)}/{target_count} ContextASR {subset}/{lang_name} samples.")
    return records


def harvest_multimed(
    lang_cfg: Literal["Chinese", "English"],
    iso_lang: str,
    target_count: int,
    client: httpx.Client,
    slice_id: str,
    subslice_id: str,
    sample_prefix: str,
) -> list[SampleRecord]:
    log(f"Fetching leduckhai/MultiMed ({lang_cfg}/test, target={target_count})...")
    records: list[SampleRecord] = []

    for row in iter_hf_rows(client, "leduckhai/MultiMed", lang_cfg, "test", page_size=40, max_rows=200):
        if len(records) >= target_count:
            break
        text = str(row.get("text") or "").strip()
        if len(text) < 8:
            continue
        wav_bytes = download_row_audio_wav(client, row["audio"])
        dur_ms = wav_duration_ms(wav_bytes)
        if dur_ms < 2000 or dur_ms > 35000:
            continue

        idx = len(records) + 1
        records.append(
            SampleRecord(
                sample_id=f"{sample_prefix}_{idx:03d}",
                tier="tier1_golden",
                slice_id=slice_id,
                subslice_id=subslice_id,
                wav_bytes=wav_bytes,
                language=iso_lang,
                ref_formatted=text,
                ref_spoken=strip_basic_punctuation(text).lower(),
                domain="medical_clinical",
                acoustic="clinical_lecture",
                phenomena=["medical_terminology"],
                speaker_id=f"multimed_{iso_lang}_{idx:03d}",
                source_dataset=f"leduckhai/MultiMed:{lang_cfg}",
            )
        )

    if len(records) != target_count:
        raise RuntimeError(f"Expected {target_count} MultiMed {lang_cfg} samples, got {len(records)}")
    log(f"  -> Collected {len(records)}/{target_count} MultiMed {lang_cfg} medical samples.")
    return records


def build_zh_realworld_120(client: httpx.Client) -> list[SampleRecord]:
    records: list[SampleRecord] = []
    records.extend(harvest_speechio_zh(30, client))
    records.extend(
        harvest_wordvoice_human(
            lang="zh",
            target_count=25,
            client=client,
            slice_id="zh_word_aligned",
            subslice_id="wordvoice_5a_zh",
            sample_prefix="zh_wv5a",
            tier="tier1_golden",
        )
    )
    records.extend(harvest_kespeech_dialects(25, client))
    records.extend(
        harvest_context_asr_generic(
            subset="Dialogue",
            lang_name="Mandarin",
            target_count=20,
            client=client,
            slice_id="zh_dialogue_entity",
            subslice_id="contextasr_dialogue_zh",
            sample_prefix="zh_ctx_dlg",
            min_dur_ms=5000,
            max_dur_ms=180000,
            tier="tier1_golden",
        )
    )
    records.extend(
        harvest_multimed(
            lang_cfg="Chinese",
            iso_lang="zh",
            target_count=20,
            client=client,
            slice_id="zh_medical",
            subslice_id="multimed_zh",
            sample_prefix="zh_multimed",
        )
    )
    return records
