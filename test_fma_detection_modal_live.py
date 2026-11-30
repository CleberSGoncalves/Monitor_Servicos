# -*- coding: utf-8 -*-
import os
import sys
import time
from playwright.sync_api import sync_playwright

ARTIFACTS_DIR = r"C:\Users\Cleber\.gemini\antigravity\brain\69a25dad-6420-47a9-86ae-6c86aeed62ba\img"
os.makedirs(ARTIFACTS_DIR, exist_ok=True)

DASHBOARD_URL = "http://127.0.0.1:8092"

def test_detection_modal():
    print(f"Opening Dashboard at {DASHBOARD_URL}...")
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        context = browser.new_context(viewport={"width": 1450, "height": 950})
        page = context.new_page()

        errors = []
        page.on("pageerror", lambda err: errors.append(str(err)))
        page.on("console", lambda msg: print(f"[CONSOLE {msg.type}] {msg.text}") if msg.type in ["error"] else None)

        page.goto(DASHBOARD_URL, wait_until="networkidle")
        page.wait_for_timeout(3000)

        # Login se necessário
        login_btn = page.locator("#loginBtn, button:has-text('Entrar')").first
        if login_btn.is_visible():
            print("Realizando login...")
            page.locator("input[type='text'], input[name='username']").first.fill("admin")
            page.locator("input[type='password'], input[name='password']").first.fill("admin")
            login_btn.click()
            page.wait_for_timeout(2000)

        print("Abrindo Modal Detection Pipeline Live para Aracaju...")
        page.evaluate("openDetectionPipelineLiveModal('Aracaju-SMME-328-CS1', 'Aracaju')")
        page.wait_for_timeout(4000)

        # Verifica se o modal está visível
        modal = page.locator("#detectionPipelineLiveModal")
        assert modal.is_visible(), "Modal #detectionPipelineLiveModal deve estar visível!"
        print("✓ Modal #detectionPipelineLiveModal visível com sucesso!")

        # Verifica se as detecções foram renderizadas
        rows = page.locator("#detectionPipelineLiveModal table tbody tr").all()
        print(f"✓ Total de linhas renderizadas na tabela de detecções: {len(rows)}")
        assert len(rows) > 0, "A tabela de detecções não deve estar vazia!"

        # Captura texto da primeira linha de detecção
        first_row_text = rows[0].inner_text()
        print(f"✓ Primeira linha de detecção: {first_row_text.replace(chr(10), ' | ')}")

        # Tira screenshot do modal com detecções em TODOS OS CANAIS
        shot1 = os.path.join(ARTIFACTS_DIR, "evidence_fma_live_all_channels.png")
        page.screenshot(path=shot1)
        print(f"✓ Screenshot 1 salvo: {shot1}")

        # Testa filtro por GLOBO
        print("Filtrando por GLOBO...")
        page.evaluate("filterDetectionsByChannel('GLOBO')")
        page.wait_for_timeout(1000)

        globo_rows = page.locator("#detectionPipelineLiveModal table tbody tr").all()
        print(f"✓ Total de linhas para GLOBO: {len(globo_rows)}")
        assert len(globo_rows) >= 2, f"Esperava pelo menos 2 detecções para GLOBO, encontrou {len(globo_rows)}"

        # Tira screenshot do filtro GLOBO
        shot2 = os.path.join(ARTIFACTS_DIR, "evidence_fma_live_globo_filtered.png")
        page.screenshot(path=shot2)
        print(f"✓ Screenshot 2 salvo: {shot2}")

        # Testa filtro por BAND
        print("Filtrando por BAND...")
        page.evaluate("filterDetectionsByChannel('BAND')")
        page.wait_for_timeout(1000)

        band_rows = page.locator("#detectionPipelineLiveModal table tbody tr").all()
        print(f"✓ Total de linhas para BAND: {len(band_rows)}")
        assert len(band_rows) >= 2, f"Esperava pelo menos 2 detecções para BAND, encontrou {len(band_rows)}"

        # Tira screenshot do filtro BAND
        shot3 = os.path.join(ARTIFACTS_DIR, "evidence_fma_live_band_filtered.png")
        page.screenshot(path=shot3)
        print(f"✓ Screenshot 3 salvo: {shot3}")

        browser.close()

        if errors:
            print(f"⚠️ Erros de console detectados: {errors}")
        else:
            print("✅ ZERO ERROS DE RUNTIME DETECTADOS NO MODAL DE DETECÇÃO!")
        print("🎉 TESTE E2E DO MODAL DE DETECÇÃO CONCLUÍDO COM SUCESSO!")

if __name__ == "__main__":
    test_detection_modal()
