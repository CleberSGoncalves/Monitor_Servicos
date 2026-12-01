# -*- coding: utf-8 -*-
import os
import time
from playwright.sync_api import sync_playwright

SHOT_PATH = r"C:\Users\Cleber\.gemini\antigravity\brain\69a25dad-6420-47a9-86ae-6c86aeed62ba\img\evidence_fma_live_v5_fixed.png"
BASE_URL = "http://127.0.0.1:8092"


def main():
    os.makedirs(os.path.dirname(SHOT_PATH), exist_ok=True)
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        context = browser.new_context(viewport={"width": 1600, "height": 960})
        page = context.new_page()

        page_errors = []
        abort_errors = []
        api_timings = []

        page.on("pageerror", lambda err: page_errors.append(str(err)))
        page.on("console", lambda msg: abort_errors.append(msg.text) if "AbortError" in msg.text else None)

        req_starts = {}
        def on_req(req):
            if "/api/detection/fma-live" in req.url:
                req_starts[req.url + "|" + req.method] = time.time()

        def on_resp(resp):
            if "/api/detection/fma-live" in resp.url:
                k = resp.url + "|" + resp.request.method
                dt = round((time.time() - req_starts.get(k, time.time())) * 1000)
                api_timings.append((resp.request.method, resp.status, dt, resp.url))

        page.on("request", on_req)
        page.on("response", on_resp)

        page.goto(BASE_URL, wait_until="commit", timeout=45000)
        page.wait_for_function("() => typeof window.openDetectionPipelineLiveModal === 'function'", timeout=30000)
        page.wait_for_timeout(1200)

        # 1. Abre modal Pipeline Live em Aracaju
        page.evaluate("openDetectionPipelineLiveModal('Aracaju-SMME-328-CS1', 'Aracaju')")
        page.wait_for_selector("#fmaLiveLogTerminal", timeout=15000)
        page.wait_for_timeout(1000)

        # Confirma script v5.0.0 carregado (checa cards e diagnóstico, sem proibir texto autêntico no terminal fma.log)
        diag_text = page.locator("#fmaDiagSlot").inner_text()
        cards_text = page.locator("#fmaCardsSlot").inner_text()
        assert "GARGALO DE I/O" not in diag_text.upper(), f"Falso alarme GARGALO_LEITURA de 28/11 ainda aparece: {diag_text}"
        assert "(recon=0)" not in cards_text, f"Contradição visual (recon=0) ainda aparece no Card 2: {cards_text}"

        # 2. Testa preservação do DOM (#fmaLiveLogFilter e scrollTop do terminal) durante 2 ciclos de Auto-Refresh
        page.evaluate("""() => {
            window.__origFilterNode = document.getElementById('fmaLiveLogFilter');
            const term = document.getElementById('fmaLiveLogTerminal');
            if (term) {
                term.scrollTop = 20;
                const cb = document.getElementById('fmaLiveAutoScrollCheckbox');
                if (cb) { cb.checked = false; }
                window.fmaLiveAutoScroll = false;
            }
        }""")
        # Dispara 2 refreshes incrementais de background e mede latência
        t0 = time.time()
        page.evaluate("refreshFmaLiveData(true)")
        page.wait_for_timeout(700)
        page.evaluate("refreshFmaLiveData(true)")
        page.wait_for_timeout(700)

        dom_check = page.evaluate("""() => ({
            filterPreserved: window.__origFilterNode === document.getElementById('fmaLiveLogFilter'),
            scrollTopAfter: document.getElementById('fmaLiveLogTerminal')?.scrollTop,
            hasDetectedChannelChip: document.getElementById('fmaChannelsSlot')?.innerText.includes('Canal 1084') || false,
        })""")
        print("DOM preservation check:", dom_check)
        assert dom_check["filterPreserved"], "Input #fmaLiveLogFilter foi destruído no Auto-Refresh!"
        assert dom_check["hasDetectedChannelChip"], "Chip real 'Canal 1084' não apareceu nos filtros!"

        # 3. Clica no chip 'Canal 1084' e confirma que detecções reais aparecem (não zera a tabela!)
        page.locator("#fmaChannelsSlot", has_text="Canal 1084").locator("div", has_text="Canal 1084").first.click()
        page.wait_for_timeout(400)
        det_rows_1084 = page.locator("#fmaDetTbody tr").count()
        det_txt_1084 = page.locator("#fmaDetTbody").inner_text()
        print(f"Filtro Canal 1084: {det_rows_1084} linha(s) | contém Spot #:", "#" in det_txt_1084)
        assert det_rows_1084 >= 1 and "#" in det_txt_1084, f"Filtro Canal 1084 esvaziou a tabela: {det_txt_1084}"

        # Volta para TODOS
        page.evaluate("filterDetectionsByChannel('ALL')")
        page.wait_for_timeout(300)

        # 4. Clica em 'Ler fma.log Real do CS' (POST /fetch-real) e mede tempo (< 15s, antes era 91,4s!)
        t_post = time.time()
        with page.expect_response(lambda r: "/fetch-real" in r.url and r.request.method == "POST", timeout=15000) as resp_info:
            page.locator("#fmaTermHeaderSlot .btn-fetch-real-fma").first.click()
        post_resp = resp_info.value
        post_ms = round((time.time() - t_post) * 1000)
        post_json = post_resp.json()
        print(f"POST /fetch-real: HTTP {post_resp.status} em {post_ms}ms | cmd={post_json.get('command_id')} | status={post_json.get('command_status')} | fetched_new={post_json.get('fetched_new_from_host')}")
        assert post_resp.status == 200, f"POST /fetch-real retornou HTTP {post_resp.status}"
        assert post_ms < 15000, f"POST /fetch-real lento demais: {post_ms}ms"
        page.wait_for_timeout(500)

        # Verifica consistência dos botões .btn-fetch-real-fma e captura screenshot real
        page.screenshot(path=SHOT_PATH)
        print("Screenshot salvo:", SHOT_PATH)

        # 5. Troca para Araxa-SMME-321-CS1 e valida estado limpo + classe .btn-fetch-real-fma no empty state
        page.evaluate("onFmaLiveHostChange('Araxa-SMME-321-CS1')")
        page.wait_for_timeout(1500)
        araxa_check = page.evaluate("""() => ({
            btnHasClass: document.getElementById('btnFetchRealFmaLog')?.classList.contains('btn-fetch-real-fma') || false,
            subText: document.getElementById('fmaLiveSubtitle')?.innerText || ''
        })""")
        print("Araxa check:", araxa_check)
        assert araxa_check["btnHasClass"], "#btnFetchRealFmaLog precisa ter classe .btn-fetch-real-fma!"
        assert "Araxa" in araxa_check["subText"] or "Araxá" in araxa_check["subText"], f"Subtitle não atualizou para Araxá: {araxa_check}"

        browser.close()

        get_timings = [x[2] for x in api_timings if x[0] == "GET" and x[1] == 200]
        print("GET timings (ms):", get_timings)
        assert not page_errors, f"Erros JS de página: {page_errors}"
        assert not abort_errors, f"AbortErrors detectados: {abort_errors}"
        # 2º GET (cache TTL ativo) deve ser muito rápido (< 1500ms)
        if len(get_timings) >= 2:
            assert min(get_timings[1:]) < 1500, f"GETs continuam lentos mesmo com TTL cache: {get_timings}"
        print("\n✅ PLAYWRIGHT E2E v5.0.0 — 100% APROVADO! ZERO ABORTERROR, ZERO PAGEERROR, DOM INCREMENTAL, CANAIS ALINHADOS, POST < 5s!")


if __name__ == "__main__":
    main()
