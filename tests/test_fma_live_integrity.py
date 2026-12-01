# -*- coding: utf-8 -*-
import json
import os
import sys
import urllib.request
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "dashboard"))

from tracking_detection_monitor import (
    _extract_and_update_fma_detections,
    _normalize_log_timestamp_to_local,
    clean_channel_code,
    decode_compact_fma_output,
    parse_fma_log_content,
    resolve_exact_hostname_case,
)


def test_normalize_timestamp_never_falsifies_past_date():
    now_local = datetime(2026, 12, 1, 11, 0, 0)
    # Log de 30/11 ou 28/11 NUNCA pode ser reescrito para 2026-12-01
    assert _normalize_log_timestamp_to_local("2026-11-30 08:26:00", now_local) == "2026-11-30 08:26:00"
    assert _normalize_log_timestamp_to_local("2026-11-28 05:32:01", now_local) == "2026-11-28 05:32:01"
    # Log 3h adiantado em UTC hoje -> ajusta para horário local de hoje
    assert _normalize_log_timestamp_to_local("2026-12-01 14:00:00", now_local) == "2026-12-01 11:00:00"


def test_extract_real_fma_detection_no_fake_sgg_or_channel_guess():
    sample_lines = [
        "2026-11-28 05:32:01: [1084,328,001](V101) NEW DETECTION 17999327,0,1795854643808,56304ms,'2026-11-28T08:30:43.808'(UTC),Bin=78/Emu=74(0),V101    ProcTimeMs 1065, ValidationLenSecs '59'",
        "2026-11-28 03:34:01: [1086,328,001](V101) NEW DETECTION 17873852,0,1795847615456,4816ms,'2026-11-28T06:33:35.456'(UTC),Bin=85/Emu=71(1),V101    ProcTimeMs 1020",
    ]
    dets = _extract_and_update_fma_detections("__TEST_HOST_UNIT__", sample_lines)
    assert len(dets) == 2
    d0 = dets[0]
    assert d0["spot_id"] == "17999327"
    assert d0["timestamp"] == "2026-11-28 05:32:01"
    assert d0["channel"] == "Canal 1084"
    assert d0["bin_emu"] == "Bin=78/Emu=74(0)"
    assert d0["proc_time_ms"] == 1065
    assert d0["confidence_score"] is None
    assert d0["has_sgg_title"] is False
    assert d0["source"] == "fma_log_real"
    # Limpa chave temporária de teste
    from tracking_detection_monitor import _FMA_DETECTIONS_HISTORY, _save_fma_detections_to_disk
    _FMA_DETECTIONS_HISTORY.pop("__TEST_HOST_UNIT__", None)
    _save_fma_detections_to_disk()


def test_resolve_exact_hostname_case_for_aracaju():
    resolved = resolve_exact_hostname_case("ARACAJU-SMME-328-CS1")
    assert resolved == "Aracaju-SMME-328-CS1"


def test_live_api_aracaju_integrity():
    url = "http://127.0.0.1:8092/api/fleet/detection/fma-live/Aracaju-SMME-328-CS1?lines=80"
    with urllib.request.urlopen(url, timeout=15) as resp:
        assert resp.status == 200
        d = json.loads(resp.read().decode("utf-8"))

    assert d["success"] is True
    assert d["hostname"] == "Aracaju-SMME-328-CS1"
    assert d["emu_status"]["free_disk_gb"] != "N/A"
    assert d["spots_status"]["loaded"] is True
    assert d["engine_performance"]["ram_working_set_mb"] >= 100
    assert d["diagnosis"]["status"] not in ("SEM_EMU", "GARGALO_LEITURA")
    assert d["data_freshness"] in ("live", "recent_cache", "stale_cache", "no_log")
    assert isinstance(d.get("detected_channels"), list)
    assert not (d["spots_status"]["is_synchronized"] and d["spots_status"]["recon_count"] == 0)

    for det in d["recent_detections"]:
        assert det.get("source") == "fma_log_real"
        assert det.get("has_sgg_title") is False
        assert "PROGRAMACAO GLOBO" not in str(det.get("spot_name", ""))
        assert det.get("confidence_score") is None or det.get("status") == "DELAYED"

    for line in d["raw_logs"]:
        if "30/11/2026" in line or "28/11/2026" in line:
            assert not line.startswith("2026-12-01"), f"Data falsificada detectada: {line}"


def test_decode_compact_fma_output_and_parse_truncated_detection():
    compact = "\n".join([
        "S|2026-12-01 20:05:00|8420|42.5|9288|12",
        "E|3|ch1084_20261201_200500.emu|2026-12-01 20:05:01",
        "D|2026-12-01 20:04:55|1084,328,001|18112233|30000|2026-12-01T23:04:20.100|Bin=80/Emu=77(0)|",
        "L|2026-12-01 20:05:00: [1084,328,001](V101) New file mark received!",
    ])
    lines, emu = decode_compact_fma_output(compact)
    assert emu is not None
    assert emu["emu_files_count"] == 3
    assert emu["last_emu_file"] == "ch1084_20261201_200500.emu"

    parsed = parse_fma_log_content(lines)
    assert parsed["has_detections"] is True
    assert parsed["last_detection"]["spot_id"] == "18112233"
    assert parsed["last_detection"]["proc_time_ms"] is None
    assert parsed["search_stats"]["num_fingers"] == 8420
    assert parsed["search_stats"]["search_ms"] == 42.5


def test_old_delayed_warning_does_not_trigger_false_alarm_today():
    old_lines = [
        "2026-11-28 06:40:56: [1084,328,001](V30) *WARNING* DELAYED NEW DETECTION CANDIDATE 18007290,0,1795855881296,30928ms,'2026-11-28T08:51:21.296'(UTC),85"
    ]
    parsed = parse_fma_log_content(old_lines)
    assert parsed["has_delayed_warning"] is False
    assert parsed["delayed_candidates_count"] == 0


def test_clean_channel_code_does_not_truncate_tv_prefix():
    assert clean_channel_code("TV InterTV Alto Litoral") != "TV"
    assert clean_channel_code("TV Serra Sul") == "TV SERRA"


def test_ps_cmd_executes_cleanly_in_real_powershell51_under_1000_chars(tmp_path):
    import subprocess
    logp = tmp_path / "fma.log"
    logp.write_text(
        "\n".join([
            "2026-12-01 19:50:00: XmlUpdate: Updated '9288' spots in 3 seconds. (recon=12)",
            "2026-12-01 19:54:01: [1085,328,001](V101) NEW DETECTION 18011400,0,1796165576048,23800ms,'2026-12-01T22:52:56.048'(UTC),Bin=85/Emu=94(2),V101    ProcTimeMs 952, ValidationLenSecs '24'",
            "2026-12-01 19:56:01: [1086,328,001](V101) NEW DETECTION 17391103,0,1796165724767,11600ms,'2026-12-01T22:55:24.767'(UTC),Bin=80/Emu=97(2),V101    ProcTimeMs 936, ValidationLenSecs '12'",
            "2026-12-01 19:57:00: FromRecon [1086,328,001](V30): SearchStats V30: 3 cod packets searched with 120208ms of content in 44.12ms. OptLevel=5. NumFingers=9288",
            "2026-12-01 19:58:00: [1085,328,001](V101) New file mark received! t=1796166000, '01/12/2026 22:58:00 UTC'",
        ]),
        encoding="utf-8",
    )
    emud = tmp_path / "emu"
    emud.mkdir()
    (emud / "ch1086_test.emu").write_bytes(b"123")

    app_src = (Path(__file__).resolve().parent.parent / "dashboard" / "app.py").read_text(encoding="utf-8")
    s0 = app_src.index("ps_cmd = (")
    s1 = app_src.index("# Enfileira SOMENTE", s0)
    ns = {}
    exec(app_src[s0:s1], ns)
    cmd = (
        ns["ps_cmd"]
        .replace(r"D:\MediaDNA_V2\Applications\DTVCapture64\FastMatchingSvc\fma.log", str(logp))
        .replace(r"D:\MediaDNA_V2\Data\emu", str(emud))
    )

    stdin_payload = (
        "[Console]::InputEncoding=[Text.Encoding]::UTF8; "
        "[Console]::OutputEncoding=[Text.Encoding]::UTF8; "
        "$ProgressPreference='SilentlyContinue'; $ErrorActionPreference='Continue';\r\n"
        "& {\r\n" + cmd + "\r\n} | Out-String -Width 220\r\n\r\n"
    )
    r = subprocess.run(
        ["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", "-"],
        input=stdin_payload,
        text=True,
        capture_output=True,
        encoding="utf-8",
        timeout=20,
    )
    assert r.returncode == 0, f"PowerShell falhou: {r.stderr}"
    assert "ParserError" not in r.stderr and "ParserError" not in r.stdout, f"Erro sintaxe PS: {r.stderr} {r.stdout}"
    out = r.stdout.strip()
    assert 100 < len(out) <= 990, f"Output fora do limite de 1000 chars: len={len(out)} -> {out}"

    lines, emu = decode_compact_fma_output(out)
    assert emu is not None and emu["emu_files_count"] == 1 and emu["last_emu_file"] == "ch1086_test.emu"
    parsed = parse_fma_log_content(lines)
    assert parsed["has_detections"] is True
    assert parsed["last_detection"]["spot_id"] == "17391103"
    assert parsed["last_detection"]["proc_time_ms"] == 936
    assert parsed["search_stats"]["num_fingers"] == 9288
    assert parsed["search_stats"]["search_ms"] == 44.12
