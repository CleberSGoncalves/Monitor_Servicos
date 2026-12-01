# -*- coding: utf-8 -*-
import os
import sys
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
        page.on("console", lambda msg: print(f"[CONSOLE {msg.type}] {msg.text}") if msg.type == "error" else None)

        page.goto(DASHBOARD_URL, wait_until="domcontentloaded")
        page.wait_for_timeout(3000)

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

        modal = page.locator("#detectionPipelineLiveModal")
        assert modal.is_visible(), "Modal #detectionPipelineLiveModal deve estar visível!"
        modal_text = modal.inner_text()

        # 1. Zero detecções sintéticas antigas
        assert "PROGRAMACAO GLOBO" not in modal_text, "Detecção falsa PROGRAMACAO GLOBO ainda aparece no modal!"
        assert "SGG OFICIAL" not in modal_text, "Selo falso SGG OFICIAL ainda aparece no modal!"
        assert "TIM BRASIL" not in modal_text, "Detecção falsa TIM BRASIL ainda aparece no modal!"

        # 2. Detecções reais do fma.log presentes com data real
        rows = page.locator("#detectionPipelineLiveModal table tbody tr").all()
        assert len(rows) >= 4, f"Esperava pelo menos 4 detecções reais do fma.log, encontrou {len(rows)}"
        print(f"✓ {len(rows)} detecções reais do fma.log renderizadas:")
        for i, r in enumerate(rows[:5]):
            print(f"  [{i+1}] {r.inner_text().replace(chr(10), ' | ')}")

        # 3. Botão de leitura sob demanda sempre visível
        fetch_btn = modal.locator(".btn-fetch-real-fma").first
        assert fetch_btn.is_visible(), "Botão .btn-fetch-real-fma deve estar sempre visível!"
        print("✓ Botão 'Ler fma.log Real Agora' sempre visível!")

        # 4. Terminal com logs reais sem falsificação de data para 2026-12-01
        term_text = page.locator("#fmaLiveLogTerminal").inner_text()
        assert len(term_text.strip()) > 100, "Terminal de logs não pode estar vazio!"
        assert "2026-12-01 08:26:00" not in term_text, "Timestamp de 30/11 falsificado para 2026-12-01!"
        print("✓ Terminal de logs com timestamps reais (sem falsificação de data)!")

        # 5. Cards coerentes (Disco D real, Catálogo SGG sincronizado, sem falso SEM_EMU)
        assert "183,3 GB" in modal_text or "183.3 GB" in modal_text, "Disco D real não exibido!"
        assert "AUSÊNCIA DE BUFFER .EMU" not in modal_text, "Falso alerta de ausência de EMU exibido!"
        assert "9.288" in modal_text, "Contagem real de fingers (9.288) não exibida!"
        print("✓ Cards de Disco D (183,3 GB), Catálogo SGG (9.288) e Diagnóstico NOMINAL validados!")

        shot = os.path.join(ARTIFACTS_DIR, "evidence_fma_real_fixed.png")
        page.screenshot(path=shot)
        print(f"✓ Screenshot salvo: {shot}")

        browser.close()
        assert not errors, f"Erros de runtime no console: {errors}"
        print("✅ ZERO ERROS DE RUNTIME! TESTE E2E 100% APROVADO!")


if __name__ == "__main__":
    test_detection_modal()
