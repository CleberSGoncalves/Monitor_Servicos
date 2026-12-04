import json
import subprocess
import sys
from pathlib import Path
from unittest.mock import patch

ROOT_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT_DIR / "dashboard"))


def test_signals_analysis_js_syntax_and_no_mojibake():
    js_path = ROOT_DIR / "dashboard" / "static" / "js" / "signals_analysis.js"
    res = subprocess.run(["node", "-c", str(js_path)], capture_output=True, text=True)
    assert res.returncode == 0, f"Erro de sintaxe JS: {res.stderr}"
    txt = js_path.read_text(encoding="utf-8")
    for bad in ("Ã§", "Ã£", "ðŸ"):
        assert bad not in txt, f"Mojibake encontrado em signals_analysis.js: {bad}"


def test_api_fleet_channels_preserves_udp_streaming_for_cs02():
    from fastapi.testclient import TestClient
    import app as dashboard_app

    mock_cache = {
        "hosts": {},
        "services": [],
        "channels": [
            {
                "cidade": "G Valadares",
                "cs": 1,
                "id_cs": 1,
                "canal": "Record TV",
                "meio": "Digital Terrestre",
                "tuner_id": 0,
                "qualidade_sinal": 80,
                "forca_sinal": 49,
                "status_tuner": "Connected with tuner. WORKING.",
                "gravando_mp4": "Sim (~40h rest)",
            },
            {
                "cidade": "G Valadares",
                "cs": 2,
                "id_cs": 2,
                "canal": "SBT",
                "meio": "Streaming(UDP)",
                "url_streaming": "udp://225.0.0.1:5001",
                "tuner_id": -1,
                "qualidade_sinal": 0,
                "forca_sinal": 0,
                "status_tuner": "Connected with tuner. WORKING.",
                "gravando_mp4": "Gravando (.ASF BKP)",
            },
            {
                "cidade": "G Valadares",
                "cs": 2,
                "id_cs": 2,
                "canal": "Record TV",
                "meio": "Streaming(UDP)",
                "url_streaming": "udp://225.0.0.2:5002",
                "tuner_id": -1,
                "qualidade_sinal": 0,
                "forca_sinal": 0,
                "status_tuner": "Connecting with tuner...",
                "gravando_mp4": "Gravando (.ASF BKP)",
            },
            {
                "cidade": "G Valadares",
                "cs": 2,
                "id_cs": 2,
                "canal": "RECORD (TV LESTE HD - 575000)",
                "meio": "Digital Terrestre",
                "tuner_id": -1,
                "qualidade_sinal": 0,
                "forca_sinal": 0,
                "status_tuner": "N/A",
                "gravando_mp4": "Não",
            },
        ],
    }

    dashboard_app.app.dependency_overrides[dashboard_app.get_current_user] = lambda: {"username": "test", "role": "admin"}
    try:
        with patch.object(dashboard_app, "get_cached_data", return_value=mock_cache):
            client = TestClient(dashboard_app.app)
            resp = client.get("/api/fleet/channels?city=G%20Valadares")
            assert resp.status_code == 200
            rows = resp.json()
            cs_set = {r.get("cs") for r in rows}
            assert 1 in cs_set and 2 in cs_set, f"CS02 ausente! cs_set={cs_set}"
            cs2_names = {r.get("canal") for r in rows if r.get("cs") == 2}
            assert "SBT" in cs2_names and "Record TV" in cs2_names
            assert "RECORD (TV LESTE HD - 575000)" not in cs2_names
    finally:
        dashboard_app.app.dependency_overrides.clear()


def test_merge_firestore_preserves_cs1_rf_and_adds_cs2_udp():
    import gcp_sync

    fake_hosts_map = {
        "G_VALADARES-SMME-260-CS1": {
            "hostname": "G_Valadares-SMME-260-CS1",
            "raw_hostname": "BRMG-GVS-DT01",
            "praca": "G Valadares",
            "cs": 1,
            "agent_version": "1.0.21.5",
            "updated_at": "2026-12-04T19:32:52Z",
            "channels_updated_at": "2026-12-04T19:32:54Z",
            "channels_json": json.dumps([
                {"canal": "Record TV", "meio": "Digital Terrestre", "tuner_id": 0, "qualidade_sinal": 80, "forca_sinal": 49, "status_tuner": "Connected with tuner. WORKING."},
                {"canal": "Record TV", "meio": "Streaming(UDP)", "tuner_id": -1, "qualidade_sinal": 0, "forca_sinal": 0, "url_streaming": "udp://225.0.0.2:5002"},
            ]),
        },
        "G_VALADARES-SMME-260-CS2": {
            "hostname": "G_Valadares-SMME-260-CS2",
            "raw_hostname": "BRMG-GVS-DT02",
            "praca": "G Valadares",
            "cs": 2,
            "agent_version": "1.0.21.5",
            "updated_at": "2026-12-04T19:46:41Z",
            "channels_updated_at": "2026-12-04T19:46:44Z",
            "channels_json": json.dumps([
                {"canal": "SBT", "meio": "Streaming(UDP)", "tuner_id": -1, "qualidade_sinal": 0, "forca_sinal": 0, "status_tuner": "Connected with tuner. WORKING.", "gravando_mp4": "Gravando (.ASF BKP)", "url_streaming": "udp://225.0.0.1:5001"},
                {"canal": "Record TV", "meio": "Streaming(UDP)", "tuner_id": -1, "qualidade_sinal": 0, "forca_sinal": 0, "status_tuner": "Connecting with tuner...", "gravando_mp4": "Gravando (.ASF BKP)", "url_streaming": "udp://225.0.0.2:5002"},
            ]),
        },
    }

    services_list = []
    channels_list = [
        {"cidade": "G Valadares", "cs": 1, "hostname": "G_Valadares-SMME-260-CS1", "canal": "Record TV", "tuner_id": 0, "qualidade_sinal": 70},
    ]

    with patch.object(gcp_sync, "get_firestore_client", return_value=None), \
         patch.object(gcp_sync, "_fetch_firestore_hosts_rest", return_value=fake_hosts_map):
        gcp_sync.merge_firestore_hosts_into_cache(services_list, channels_list, force=True)

    chans = [c for c in channels_list if "valadares" in str(c.get("cidade") or "").lower()]
    cs1_rf = [c for c in chans if c.get("cs") == 1 and "terrestre" in str(c.get("meio") or "").lower()]
    cs2_ch = [c for c in chans if c.get("cs") == 2]
    assert len(cs1_rf) == 1 and cs1_rf[0].get("qualidade_sinal") == 80
    assert {c.get("canal") for c in cs2_ch} == {"SBT", "Record TV"}
