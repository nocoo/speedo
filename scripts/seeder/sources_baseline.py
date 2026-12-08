from __future__ import annotations

import io
import json
import re
import subprocess
import tarfile
import zlib
from pathlib import Path
from typing import Any

import httpx

from seeder.common import (
    ALIGNMENT_RAW_BASE,
    HF_RESOLVE_BASE,
    TARGET_SR,
    SampleRecord,
    WordUnit,
    concatenate_pcm_wavs,
    download_row_audio_wav,
    get_with_retry,
    iter_hf_rows,
    log,
    pcm16_to_canonical_wav,
    strip_basic_punctuation,
    transcode_to_16k_mono_pcm,
    wav_duration_ms,
)

ALIGNMENT_LINE_RE = re.compile(r'^(\S+)\s+"([^"]*)"\s+"([^"]*)"')


class LibriAlignmentCache:
    def __init__(self, client: httpx.Client) -> None:
        self._chapter_map: dict[str, tuple[list[WordUnit], int, int]] = {}
        self._fetched_chapters: set[str] = set()
        self._client = client

    def get_utterance_alignment(
        self, split_dir: str, speaker_id: str, chapter_id: str, utt_id: str
    ) -> tuple[list[WordUnit], int | None, int | None]:
        chapter_key = f"{split_dir}/{speaker_id}/{chapter_id}"
        if chapter_key not in self._fetched_chapters:
            self._fetched_chapters.add(chapter_key)
            url = (
                f"{ALIGNMENT_RAW_BASE}/{split_dir}/{speaker_id}/{chapter_id}/"
                f"{speaker_id}-{chapter_id}.alignment.txt"
            )
            resp = get_with_retry(self._client, url)
            if resp.status_code == 200:
                self._parse_alignment_text(resp.text)

        entry = self._chapter_map.get(utt_id)
        if not entry:
            return [], None, None
        return entry[0], entry[1], entry[2]

    def _parse_alignment_text(self, content: str) -> None:
        for line in content.splitlines():
            m = ALIGNMENT_LINE_RE.match(line.strip())
            if not m:
                continue
            utt_id, words_csv, times_csv = m.group(1), m.group(2), m.group(3)
            words = words_csv.split(",")
            end_times = [float(x) for x in times_csv.split(",") if x]
            if len(words) != len(end_times):
                continue

            units: list[WordUnit] = []
            cursor_sec = 0.0
            for word, end_sec in zip(words, end_times):
                start_ms = round(cursor_sec * 1000)
                end_ms = round(end_sec * 1000)
                cursor_sec = end_sec
                if word.strip():
                    units.append(WordUnit(unit=word.lower(), start_ms=start_ms, end_ms=end_ms))

            if units:
                self._chapter_map[utt_id] = (units, units[0].start_ms, units[-1].end_ms)


def harvest_librispeech(
    clean_count: int, other_count: int, client: httpx.Client
) -> list[SampleRecord]:
    records: list[SampleRecord] = []
    aligner = LibriAlignmentCache(client)
    configs = [
        ("clean", "test", "test-clean", "clean_nearfield", clean_count, 2),
        ("other", "test", "test-other", "challenging_nearfield", other_count, 1),
    ]

    for cfg_name, split_name, mfa_dir, acoustic_tag, target_n, smoke_n in configs:
        log(f"[Slice 1/5] Fetching openslr/librispeech_asr ({cfg_name}/{split_name}, target={target_n})...")
        picked = 0
        for row in iter_hf_rows(
            client, "openslr/librispeech_asr", cfg_name, split_name, page_size=40, max_rows=300
        ):
            if picked >= target_n:
                break
            utt_id = str(row.get("id", ""))
            id_parts = utt_id.split("-")
            spk_id = str(row.get("speaker_id", id_parts[0] if id_parts else "unknown"))
            chap_id = str(row.get("chapter_id", id_parts[1] if len(id_parts) > 1 else "0"))

            words, onset, offset = aligner.get_utterance_alignment(mfa_dir, spk_id, chap_id, utt_id)
            if not words:
                continue

            wav_bytes = download_row_audio_wav(client, row["audio"])
            dur_ms = wav_duration_ms(wav_bytes)
            if dur_ms < 2500 or dur_ms > 22000:
                continue

            raw_text = str(row["text"]).strip()
            spoken = raw_text.lower()
            formatted = spoken.capitalize() + "."
            tier = "tier0_smoke" if picked < smoke_n else "tier1_golden"

            records.append(
                SampleRecord(
                    sample_id=f"en_libri_{cfg_name}_{picked + 1:03d}",
                    tier=tier,
                    slice_id="en_mfa_latency",
                    subslice_id=f"librispeech_{cfg_name}",
                    wav_bytes=wav_bytes,
                    language="en",
                    ref_formatted=formatted,
                    ref_spoken=spoken,
                    word_alignments=words,
                    speech_onset_ms=onset,
                    speech_offset_ms=offset,
                    domain="audiobook",
                    acoustic=acoustic_tag,
                    phenomena=["mfa_word_timestamps"],
                    speaker_id=f"libri_{spk_id}",
                    source_dataset=f"openslr/librispeech_asr:{cfg_name}",
                )
            )
            picked += 1

        if picked != target_n:
            raise RuntimeError(f"Expected {target_n} LibriSpeech {cfg_name} samples, got {picked}")
        log(f"  -> Collected {picked}/{target_n} MFA-aligned samples from {cfg_name}.")

    return records


def contains_cjk_and_latin(text: str) -> bool:
    return bool(re.search(r"[\u4e00-\u9fff]", text)) and bool(re.search(r"[A-Za-z]{2,}", text))


def harvest_ascend_codeswitch(target_count: int, client: httpx.Client) -> list[SampleRecord]:
    log(f"[Slice 2/5] Fetching CAiRE/ASCEND (test split, mixed zh-en, target={target_count})...")
    records: list[SampleRecord] = []
    picked = 0

    for row in iter_hf_rows(client, "CAiRE/ASCEND", "main", "test", page_size=80, max_rows=1200):
        if picked >= target_count:
            break
        text = str(row.get("transcription") or row.get("text") or "").strip()
        lang_tag = str(row.get("language", "")).lower()
        if not (lang_tag == "mixed" or contains_cjk_and_latin(text)):
            continue
        if not contains_cjk_and_latin(text):
            continue

        est_dur = float(row.get("duration") or 5.0) * 1000.0
        if est_dur < 1500 or est_dur > 28000:
            continue

        wav_bytes = download_row_audio_wav(client, row["audio"])
        dur_ms = wav_duration_ms(wav_bytes)
        if dur_ms < 1500 or dur_ms > 28000:
            continue

        eng_terms = sorted(set(re.findall(r"[A-Za-z][A-Za-z0-9_-]{1,}", text)))
        spk = str(row.get("original_speaker_id") or row.get("speaker_id") or "unknown")
        topic = str(row.get("topic") or "conversation")
        tier = "tier0_smoke" if picked < 2 else "tier1_golden"

        records.append(
            SampleRecord(
                sample_id=f"zhen_ascend_{picked + 1:03d}",
                tier=tier,
                slice_id="zhen_codeswitch",
                subslice_id="ascend_spontaneous",
                wav_bytes=wav_bytes,
                language="zh-en",
                ref_formatted=text,
                ref_spoken=strip_basic_punctuation(text).lower(),
                entities=eng_terms[:8],
                domain=f"spontaneous_{topic}",
                acoustic="conversational_mic",
                phenomena=["code_switching", "spontaneous_disfluency"],
                speaker_id=f"ascend_{spk}",
                source_dataset="CAiRE/ASCEND",
            )
        )
        picked += 1

    if picked != target_count:
        raise RuntimeError(f"Expected {target_count} ASCEND samples, got {picked}")
    log(f"  -> Collected {picked}/{target_count} zh-en code-switching samples.")
    return records


def harvest_context_asr_mandarin(target_count: int, client: httpx.Client) -> list[SampleRecord]:
    log(f"[Slice 3A/5] Fetching MrSupW/ContextASR-Bench (ContextASR-Speech Mandarin, target={target_count})...")
    jsonl_url = f"{HF_RESOLVE_BASE}/MrSupW/ContextASR-Bench/resolve/main/ContextASR-Speech_Mandarin.jsonl"
    meta_by_id: dict[str, dict[str, Any]] = {}
    resp = get_with_retry(client, jsonl_url)
    for line in resp.text.splitlines():
        if not line.strip():
            continue
        item = json.loads(line)
        uid = str(item.get("uniq_id", "")).strip()
        if uid:
            meta_by_id[uid] = item

    tar_url = f"{HF_RESOLVE_BASE}/MrSupW/ContextASR-Bench/resolve/main/audio/ContextASR-Speech/Mandarin/ContextASR-Speech_Mandarin_1.tar"
    range_bytes = max(36, target_count * 3) * 1024 * 1024
    tar_resp = get_with_retry(client, tar_url, headers={"Range": f"bytes=0-{range_bytes - 1}"})

    records: list[SampleRecord] = []
    tar_buf = io.BytesIO(tar_resp.content)
    try:
        with tarfile.open(fileobj=tar_buf, mode="r:*") as tf:
            for member in tf:
                if len(records) >= target_count:
                    break
                if not member.isfile() or not member.name.endswith(".wav"):
                    continue
                if member.offset_data + member.size > len(tar_resp.content):
                    break
                stem = Path(member.name).stem
                meta = meta_by_id.get(stem)
                if not meta:
                    continue
                text = str(meta.get("text", "")).strip()
                raw_entities = meta.get("entity_list") or []
                entities = [str(e).strip() for e in raw_entities if str(e).strip()]
                if not text or not entities:
                    continue

                extracted = tf.extractfile(member)
                if extracted is None:
                    continue
                wav_bytes = transcode_to_16k_mono_pcm(extracted.read())
                dur_ms = wav_duration_ms(wav_bytes)
                if dur_ms < 3000 or dur_ms > 95000:
                    continue

                picked_idx = len(records)
                domain_label = str(meta.get("domain_label") or "contextual_entities")
                records.append(
                    SampleRecord(
                        sample_id=f"zh_ctx_entity_{picked_idx + 1:03d}",
                        tier="tier0_smoke" if picked_idx < 2 else "tier1_golden",
                        slice_id="entity_and_itn",
                        subslice_id="zh_named_entity",
                        wav_bytes=wav_bytes,
                        language="zh",
                        ref_formatted=text,
                        ref_spoken=strip_basic_punctuation(text).lower(),
                        entities=entities[:15],
                        domain=f"entity_{domain_label}",
                        acoustic="clean_nearfield",
                        phenomena=["named_entities", "hotword_biasing"],
                        speaker_id=f"ctx_zh_{stem}",
                        source_dataset="MrSupW/ContextASR-Bench:ContextASR-Speech-Mandarin",
                    )
                )
    except tarfile.ReadError:
        pass

    if len(records) != target_count:
        raise RuntimeError(f"Expected {target_count} ContextASR Mandarin samples, got {len(records)}")
    log(f"  -> Collected {len(records)}/{target_count} Mandarin entity samples.")
    return records


def harvest_voice_code_bench(target_count: int, client: httpx.Client) -> list[SampleRecord]:
    log(f"[Slice 3B/5] Fetching besimple-ai/voice-code-bench (strict ITN & codes, target={target_count})...")
    meta_url = f"{HF_RESOLVE_BASE}/besimple-ai/voice-code-bench/resolve/main/data/metadata.jsonl"
    resp = get_with_retry(client, meta_url)

    records: list[SampleRecord] = []
    for line in resp.text.splitlines():
        if len(records) >= target_count:
            break
        if not line.strip():
            continue
        row = json.loads(line)
        transcripts = row.get("transcripts") or {}
        canonical = str(transcripts.get("canonical") or "").strip()
        acoustic_txt = str(transcripts.get("acoustic") or canonical).strip()
        file_name = str(row.get("file_name") or "").strip()
        if not canonical or not file_name:
            continue

        ent_objs = row.get("entities") or []
        entities: list[str] = []
        require_itn: list[str] = []
        for ent in ent_objs:
            if isinstance(ent, dict):
                can_val = str(ent.get("canonical") or "").strip()
                aco_val = str(ent.get("acoustic") or "").strip()
                if can_val:
                    entities.append(can_val)
                    if aco_val and can_val.lower() != aco_val.lower():
                        require_itn.append(can_val)

        audio_rel = file_name if file_name.startswith("data/") else f"data/{file_name}"
        audio_url = f"{HF_RESOLVE_BASE}/besimple-ai/voice-code-bench/resolve/main/{audio_rel}"
        audio_resp = get_with_retry(client, audio_url)
        wav_bytes = transcode_to_16k_mono_pcm(audio_resp.content)
        dur_ms = wav_duration_ms(wav_bytes)
        if dur_ms > 75000:
            continue

        picked_idx = len(records)
        spk_info = row.get("speaker") or {}
        spk_id = str(spk_info.get("id") if isinstance(spk_info, dict) else f"vcb_{picked_idx}")
        domain = str(row.get("domain") or "enterprise_voice_agent")

        records.append(
            SampleRecord(
                sample_id=f"en_voicecode_{picked_idx + 1:03d}",
                tier="tier0_smoke" if picked_idx < 2 else "tier1_golden",
                slice_id="entity_and_itn",
                subslice_id="en_strict_itn",
                wav_bytes=wav_bytes,
                language="en",
                ref_formatted=canonical,
                ref_spoken=strip_basic_punctuation(acoustic_txt).lower(),
                entities=entities[:10],
                require_itn=require_itn[:10],
                domain=f"voice_agent_{domain}",
                acoustic="office_mic",
                phenomena=["itn_strict", "alphanumeric_codes", "named_entities"],
                speaker_id=f"vcb_{spk_id}",
                source_dataset="besimple-ai/voice-code-bench",
            )
        )

    if len(records) != target_count:
        raise RuntimeError(f"Expected {target_count} VoiceCodeBench samples, got {len(records)}")
    log(f"  -> Collected {len(records)}/{target_count} strict ITN & alphanumeric samples.")
    return records


def harvest_multilingual_fleurs(per_lang: int, client: httpx.Client) -> list[SampleRecord]:
    lang_specs = [
        ("cmn_hans_cn", "zh", 2),
        ("ja_jp", "ja", 0),
        ("fr_fr", "fr", 0),
        ("es_419", "es", 0),
    ]
    records: list[SampleRecord] = []

    for fleurs_cfg, iso_lang, smoke_n in lang_specs:
        log(f"[Slice 4/5] Fetching google/fleurs ({fleurs_cfg} -> {iso_lang}, target={per_lang})...")
        tsv_url = f"{HF_RESOLVE_BASE}/google/fleurs/resolve/main/data/{fleurs_cfg}/test.tsv"
        tsv_resp = get_with_retry(client, tsv_url)
        meta_by_filename: dict[str, tuple[str, str, str]] = {}
        for line in tsv_resp.text.splitlines():
            cols = line.split("\t")
            if len(cols) >= 4:
                utt_id, fname, raw_tr, norm_tr = cols[0].strip(), cols[1].strip(), cols[2].strip(), cols[3].strip()
                if fname and raw_tr:
                    meta_by_filename[fname] = (utt_id, raw_tr, norm_tr or raw_tr)

        tgz_url = f"{HF_RESOLVE_BASE}/google/fleurs/resolve/main/data/{fleurs_cfg}/audio/test.tar.gz"
        range_bytes = max(8, per_lang * 2) * 1024 * 1024
        tgz_resp = get_with_retry(client, tgz_url, headers={"Range": f"bytes=0-{range_bytes - 1}"})
        decompressor = zlib.decompressobj(16 + zlib.MAX_WBITS)
        raw_tar = decompressor.decompress(tgz_resp.content)

        picked = 0
        try:
            with tarfile.open(fileobj=io.BytesIO(raw_tar), mode="r:") as tf:
                for member in tf:
                    if picked >= per_lang:
                        break
                    if not member.isfile() or not member.name.endswith(".wav"):
                        continue
                    if member.offset_data + member.size > len(raw_tar):
                        break
                    fname = Path(member.name).name
                    meta = meta_by_filename.get(fname)
                    if not meta:
                        continue
                    utt_id, formatted, spoken_raw = meta
                    extracted = tf.extractfile(member)
                    if extracted is None:
                        continue
                    wav_bytes = transcode_to_16k_mono_pcm(extracted.read())
                    dur_ms = wav_duration_ms(wav_bytes)
                    if dur_ms < 2000 or dur_ms > 30000:
                        continue

                    records.append(
                        SampleRecord(
                            sample_id=f"multi_fleurs_{iso_lang}_{picked + 1:03d}",
                            tier="tier0_smoke" if picked < smoke_n else "tier1_golden",
                            slice_id="multilingual_parallel",
                            subslice_id=f"fleurs_{iso_lang}",
                            wav_bytes=wav_bytes,
                            language=iso_lang,
                            ref_formatted=formatted,
                            ref_spoken=strip_basic_punctuation(spoken_raw).lower(),
                            domain="encyclopedic_parallel",
                            acoustic="clean_read",
                            phenomena=["multilingual_parallel"],
                            speaker_id=f"fleurs_{iso_lang}_{utt_id}_{picked}",
                            source_dataset=f"google/fleurs:{fleurs_cfg}",
                        )
                    )
                    picked += 1
        except tarfile.ReadError:
            pass

        if picked != per_lang:
            raise RuntimeError(f"Expected {per_lang} FLEURS {iso_lang} samples, got {picked}")
        log(f"  -> Collected {picked}/{per_lang} FLEURS {iso_lang} samples.")

    return records


def synthesize_ffmpeg_fixture(src_expr: str, duration_sec: int, af_expr: str | None = None) -> bytes:
    if src_expr.startswith("anoisesrc=") and "seed=" not in src_expr:
        src_expr = f"{src_expr}:seed=42"
    cmd = [
        "ffmpeg", "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", src_expr,
        *(["-af", af_expr] if af_expr else []),
        "-t", str(duration_sec), "-ac", "1", "-ar", str(TARGET_SR), "-f", "s16le", "pipe:1",
    ]
    proc = subprocess.run(cmd, capture_output=True, check=True)
    return pcm16_to_canonical_wav(proc.stdout)


def harvest_60s_earnings22_clips(
    target_count: int,
    client: httpx.Client,
    start_offset: int = 0,
    target_acc_ms: int = 58000,
    slice_id: str = "redline_and_longform",
    subslice_id: str = "longform_chunking_60s",
    tier: str = "tier1_golden",
    sample_prefix: str = "en_earnings22_long60s",
) -> list[SampleRecord]:
    log(f"Fetching distil-whisper/earnings22 (chunked/test offset={start_offset} -> {target_count} long clips)...")
    records: list[SampleRecord] = []
    buf_wavs: list[bytes] = []
    buf_texts: list[str] = []
    acc_ms = 0

    for row in iter_hf_rows(
        client, "distil-whisper/earnings22", "chunked", "test",
        page_size=40, max_rows=350, start_offset=start_offset,
    ):
        if len(records) >= target_count:
            break
        txt = str(row.get("transcription") or row.get("text") or "").strip()
        if len(txt) < 12:
            continue
        wb = download_row_audio_wav(client, row["audio"])
        dms = wav_duration_ms(wb)
        if dms < 1200:
            continue

        buf_wavs.append(wb)
        buf_texts.append(txt)
        acc_ms += dms + 200
        if acc_ms >= target_acc_ms:
            merged_wav = concatenate_pcm_wavs(buf_wavs, pause_ms=200)
            merged_raw = " ".join(buf_texts)
            merged_spoken = strip_basic_punctuation(merged_raw).lower()
            idx = len(records) + 1
            records.append(
                SampleRecord(
                    sample_id=f"{sample_prefix}_{idx:02d}",
                    tier=tier,
                    slice_id=slice_id,
                    subslice_id=subslice_id,
                    wav_bytes=merged_wav,
                    language="en",
                    ref_formatted=merged_raw,
                    ref_spoken=merged_spoken,
                    domain="financial_earnings_call",
                    acoustic="teleconference",
                    phenomena=["longform_chunk_boundary", "over_30s", "reconstituted_longform"],
                    speaker_id=f"earnings22_call_{start_offset}_{idx:02d}",
                    source_dataset="distil-whisper/earnings22:chunked",
                )
            )
            buf_wavs, buf_texts, acc_ms = [], [], 0

    if len(records) != target_count:
        raise RuntimeError(f"Expected {target_count} Earnings-22 long clips, got {len(records)}")
    log(f"  -> Built {len(records)}/{target_count} longform Earnings-22 clips.")
    return records


def build_redline_and_longform_fixtures(
    non_speech_count: int, longform_count: int, client: httpx.Client
) -> list[SampleRecord]:
    log(f"[Slice 5A/5] Synthesizing {non_speech_count} non-speech anti-hallucination fixtures via ffmpeg...")
    all_fixture_specs: list[tuple[str, str, str | None, int, str, str, bool]] = [
        ("fixture_silence_15s_01", f"anullsrc=r={TARGET_SR}:cl=mono", None, 15, "digital_silence", "zero_speech", True),
        ("fixture_silence_32s_02", f"anullsrc=r={TARGET_SR}:cl=mono", None, 32, "digital_silence_over30s", "zero_speech", True),
        ("fixture_noise_pink_15s_03", f"anoisesrc=r={TARGET_SR}:c=pink:a=0.020:seed=101", None, 15, "stationary_pink_noise", "zero_speech", True),
        ("fixture_noise_white_32s_04", f"anoisesrc=r={TARGET_SR}:c=white:a=0.030:seed=102", None, 32, "stationary_white_noise_over30s", "zero_speech", True),
        ("fixture_ambience_mains_hum_15s_05", f"sine=frequency=50:sample_rate={TARGET_SR}", "volume=0.04", 15, "mains_hum_50hz", "non_speech_music_hum", True),
        ("fixture_ambience_hold_tone_20s_06", f"sine=frequency=440:sample_rate={TARGET_SR}", "tremolo=f=2:d=0.8,volume=0.08", 20, "hold_tone_pulsed", "non_speech_music_hum", False),
        ("fixture_ambience_hvac_rumble_33s_07", f"anoisesrc=r={TARGET_SR}:c=pink:a=0.03:seed=103", "lowpass=f=400", 33, "hvac_rumble_33s", "zero_speech", False),
        ("fixture_silence_10s_08", f"anullsrc=r={TARGET_SR}:cl=mono", None, 10, "digital_silence", "zero_speech", False),
        ("fixture_silence_25s_09", f"anullsrc=r={TARGET_SR}:cl=mono", None, 25, "digital_silence", "zero_speech", False),
        ("fixture_silence_35s_10", f"anullsrc=r={TARGET_SR}:cl=mono", None, 35, "digital_silence_over30s", "zero_speech", False),
        ("fixture_noise_pink_20s_11", f"anoisesrc=r={TARGET_SR}:c=pink:a=0.040:seed=104", None, 20, "stationary_pink_noise", "zero_speech", False),
        ("fixture_noise_white_15s_12", f"anoisesrc=r={TARGET_SR}:c=white:a=0.010:seed=105", None, 15, "stationary_white_noise", "zero_speech", False),
        ("fixture_noise_brown_25s_13", f"anoisesrc=r={TARGET_SR}:c=brown:a=0.050:seed=106", None, 25, "stationary_brown_noise", "zero_speech", False),
        ("fixture_ambience_dial_tone_12s_14", f"sine=frequency=350:sample_rate={TARGET_SR}", "volume=0.06", 12, "dial_tone_sim", "non_speech_music_hum", False),
        ("fixture_ambience_chime_25s_15", f"sine=frequency=523:sample_rate={TARGET_SR}", "apulsator=hz=0.5,volume=0.07", 25, "waiting_chime", "non_speech_music_hum", False),
    ]

    records: list[SampleRecord] = []
    for sid, src_expr, af_expr, dur_s, ac_tag, phenom, is_smoke in all_fixture_specs[:non_speech_count]:
        wb = synthesize_ffmpeg_fixture(src_expr, dur_s, af_expr)
        records.append(
            SampleRecord(
                sample_id=sid,
                tier="tier0_smoke" if is_smoke else "tier1_golden",
                slice_id="redline_and_longform",
                subslice_id="redline_nonspeech",
                wav_bytes=wb,
                language="none",
                ref_formatted="",
                ref_spoken="",
                is_non_speech_fixture=True,
                domain="adversarial_fixture",
                acoustic=ac_tag,
                phenomena=["hallucination_guard", phenom],
                speaker_id="__fixture__",
                source_dataset="synthetic:ffmpeg_lavfi",
            )
        )
    log(f"  -> Synthesized {len(records)}/{non_speech_count} non-speech fixtures.")
    records.extend(harvest_60s_earnings22_clips(longform_count, client))
    return records
