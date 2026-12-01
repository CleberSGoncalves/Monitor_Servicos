/**
 * Detection Pipeline Live (FastMatching fma.log, Ingestão de Spots & Fluxo de EMU)
 * Kantar IBOPE Media — Monitor_Servicos NOC LATAM
 */

let fmaLiveCurrentHost = "";
let fmaLiveCurrentPraca = "";
let fmaLiveTimer = null;
let fmaLiveLogSearchKw = "";
let fmaLiveAutoScroll = true;
let fmaLiveSelectedChannel = "ALL";
let fmaLiveLastData = null;
// Buffer cumulativo persistente de detecções por hostname no cliente
const fmaLivePersistentDetections = {};

function filterDetectionsByChannel(channelName) {
    fmaLiveSelectedChannel = (channelName || "ALL").toUpperCase().trim();
    if (fmaLiveLastData) {
        renderFmaLiveDashboard(fmaLiveLastData);
    }
}
window.filterDetectionsByChannel = filterDetectionsByChannel;

async function fetchRealFmaLogFromHost(hostname) {
    const btns = document.querySelectorAll(".btn-fetch-real-fma");
    btns.forEach(b => {
        b.disabled = true;
        b.innerHTML = `<span>⏳</span> Transmitindo do nó...`;
    });

    try {
        const token = (typeof getAuthToken === "function") ? getAuthToken() : ((typeof getFleetAuthToken === "function") ? getFleetAuthToken() : (localStorage.getItem("fleet_token") || ""));
        const headers = token ? { "Authorization": `Bearer ${token}`, "Content-Type": "application/json" } : { "Content-Type": "application/json" };
        const res = await fetch(`/api/detection/fma-live/${encodeURIComponent(hostname)}/fetch-real`, { method: "POST", headers });
        const data = await res.json();
        if (data && data.success) {
            fmaLiveLastData = data;
            renderFmaLiveDashboard(data);
            if (data.is_live_disk) {
                if (typeof showToast === 'function') showToast(`fma.log transmitido com sucesso de ${hostname}!`, 'success');
            } else if (data.fetch_notice) {
                if (typeof showToast === 'function') showToast(data.fetch_notice, 'info');
            }
        } else {
            if (typeof showToast === 'function') {
                showToast(data.error || "Não foi possível obter o fma.log deste nó no momento.", 'warning');
            } else {
                alert(data.error || "Não foi possível obter o fma.log deste nó no momento.");
            }
        }
    } catch (e) {
        if (typeof showToast === 'function') {
            showToast("Erro ao consultar fma.log remoto: " + e.message, 'error');
        } else {
            alert("Erro ao consultar fma.log remoto: " + e.message);
        }
    } finally {
        const resetBtns = document.querySelectorAll(".btn-fetch-real-fma");
        resetBtns.forEach(b => {
            b.disabled = false;
            b.innerHTML = `<span>📡</span> Transmitir fma.log Real do CS`;
        });
    }
}
window.fetchRealFmaLogFromHost = fetchRealFmaLogFromHost;

function escapeHtml(str) {
    if (!str) return "";
    return String(str)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");
}

async function openDetectionPipelineLiveModal(hostname, praca) {
    fmaLiveCurrentHost = hostname || "";
    fmaLiveCurrentPraca = praca || "";

    const modal = document.getElementById("detectionPipelineLiveModal");
    if (!modal) {
        console.error("[FmaLive] Elemento modal detectionPipelineLiveModal não encontrado no DOM.");
        return;
    }

    modal.style.display = "flex";

    // 1. Carregar lista de CS01 no dropdown seletor
    await loadFmaLiveCs01Selector();

    // 2. Se nenhum host foi fornecido, selecionar o primeiro disponível no dropdown
    const selectEl = document.getElementById("fmaLiveHostSelect");
    if (!fmaLiveCurrentHost && selectEl && selectEl.options.length > 0) {
        fmaLiveCurrentHost = selectEl.options[0].value;
    } else if (selectEl && fmaLiveCurrentHost) {
        selectEl.value = fmaLiveCurrentHost;
    }

    // 3. Primeira leitura imediata
    await refreshFmaLiveData();

    // 4. Iniciar loop de auto-refresh de 3s
    startFmaLiveAutoRefreshLoop();
}
window.openDetectionPipelineLiveModal = openDetectionPipelineLiveModal;

function closeDetectionPipelineLiveModal() {
    stopFmaLiveAutoRefreshLoop();
    const modal = document.getElementById("detectionPipelineLiveModal");
    if (modal) modal.style.display = "none";
}
window.closeDetectionPipelineLiveModal = closeDetectionPipelineLiveModal;

async function loadFmaLiveCs01Selector() {
    const selectEl = document.getElementById("fmaLiveHostSelect");
    if (!selectEl) return;

    try {
        const token = (typeof getAuthToken === "function") ? getAuthToken() : ((typeof getFleetAuthToken === "function") ? getFleetAuthToken() : (localStorage.getItem("fleet_token") || ""));
        const headers = token ? { "Authorization": `Bearer ${token}` } : {};

        const res = await fetch("/api/detection/fma-cs01-hosts", { headers });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();

        const rawHosts = data.hosts || [];
        if (rawHosts.length === 0) {
            selectEl.innerHTML = `<option value="">Nenhum nó CS01 localizado</option>`;
            return;
        }

        // Deduplicação estrita de praças/hosts para o dropdown (elimina qualquer duplicata de praça ou nó legado)
        const seenPracas = new Set();
        const seenHosts = new Set();
        const hosts = [];
        for (const h of rawHosts) {
            const pKey = String(h.praca || "").trim().toLowerCase();
            const hKey = String(h.hostname || "").trim().toUpperCase();
            if (pKey && seenPracas.has(pKey)) continue;
            if (hKey && seenHosts.has(hKey)) continue;
            if (pKey) seenPracas.add(pKey);
            if (hKey) seenHosts.add(hKey);
            hosts.push(h);
        }

        selectEl.innerHTML = hosts.map(h => {
            const statusDot = h.fastmatching_running ? "🟢" : "🔴";
            const label = `${statusDot} ${h.praca} — ${h.hostname}`;
            return `<option value="${escapeHtml(h.hostname)}" ${h.hostname === fmaLiveCurrentHost ? "selected" : ""}>${escapeHtml(label)}</option>`;
        }).join("");

    } catch (e) {
        console.warn("[FmaLive] Falha ao listar hosts CS01:", e);
        if (fmaLiveCurrentHost) {
            selectEl.innerHTML = `<option value="${escapeHtml(fmaLiveCurrentHost)}">${escapeHtml(fmaLiveCurrentPraca || fmaLiveCurrentHost)}</option>`;
        }
    }
}

function onFmaLiveHostChange(newHost) {
    if (!newHost || newHost === fmaLiveCurrentHost) return;
    fmaLiveCurrentHost = newHost;
    fmaLiveSelectedChannel = "ALL";
    
    // Limpar imediatamente os dados da tela para evitar vazamento da praça anterior
    const bodyEl = document.getElementById("fmaLiveModalBody");
    const subEl = document.getElementById("fmaLiveSubtitle");
    if (subEl) subEl.textContent = `Carregando dados de ${escapeHtml(newHost)}...`;
    if (bodyEl) {
        bodyEl.innerHTML = `
            <div style="text-align: center; padding: 60px 20px; color: #94a3b8;">
                <div style="font-size: 32px; animation: spin 1.5s linear infinite; margin-bottom: 12px;">📡</div>
                <div style="font-size: 15px; font-weight: 700; color: #f8fafc;">Sincronizando Nova Praça: ${escapeHtml(newHost)}...</div>
                <div style="font-size: 12px; margin-top: 6px; color: #cbd5e1;">Lendo catálogo SGG em RAM, inspecionando buffer .EMU e canais da emissora</div>
            </div>
        `;
    }
    refreshFmaLiveData(false);
}
window.onFmaLiveHostChange = onFmaLiveHostChange;

function toggleFmaLiveAutoRefresh(enabled) {
    if (enabled) {
        startFmaLiveAutoRefreshLoop();
    } else {
        stopFmaLiveAutoRefreshLoop();
    }
}
window.toggleFmaLiveAutoRefresh = toggleFmaLiveAutoRefresh;

function startFmaLiveAutoRefreshLoop() {
    stopFmaLiveAutoRefreshLoop();
    const toggle = document.getElementById("fmaLiveAutoRefreshToggle");
    if (toggle && !toggle.checked) return;

    fmaLiveTimer = setInterval(() => {
        refreshFmaLiveData(true);
    }, 3000);
}

function stopFmaLiveAutoRefreshLoop() {
    if (fmaLiveTimer) {
        clearInterval(fmaLiveTimer);
        fmaLiveTimer = null;
    }
}

async function refreshFmaLiveData(isBackground = false) {
    if (!fmaLiveCurrentHost) return;

    const bodyEl = document.getElementById("fmaLiveModalBody");
    const footerEl = document.getElementById("fmaLiveFooterStatus");
    const subEl = document.getElementById("fmaLiveSubtitle");
    const btnHealRecon = document.getElementById("btnFmaHealRecon");

    if (!isBackground && bodyEl && !bodyEl.innerHTML.trim()) {
        bodyEl.innerHTML = `
            <div style="text-align: center; padding: 60px 20px; color: #94a3b8;">
                <div style="font-size: 32px; animation: spin 1.5s linear infinite; margin-bottom: 12px;">📡</div>
                <div style="font-size: 15px; font-weight: 700; color: #f8fafc;">Conectando ao Pipeline Live (${escapeHtml(fmaLiveCurrentHost)})...</div>
                <div style="font-size: 12px; margin-top: 6px;">Lendo fma.log, conferindo recargas de catálogo e inspecionando fluxo de arquivos .EMU</div>
            </div>
        `;
    }

    try {
        const token = (typeof getAuthToken === "function") ? getAuthToken() : ((typeof getFleetAuthToken === "function") ? getFleetAuthToken() : (localStorage.getItem("fleet_token") || ""));
        const headers = token ? { "Authorization": `Bearer ${token}` } : {};

        let res;
        if (typeof AbortController !== "undefined") {
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), 8000);
            try {
                res = await fetch(`/api/detection/fma-live/${encodeURIComponent(fmaLiveCurrentHost)}?lines=80`, { headers, signal: controller.signal });
            } finally {
                clearTimeout(timeoutId);
            }
        } else {
            res = await fetch(`/api/detection/fma-live/${encodeURIComponent(fmaLiveCurrentHost)}?lines=80`, { headers });
        }
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();

        if (!data.success) {
            if (bodyEl) bodyEl.innerHTML = `<div style="color: #f87171; padding: 24px; text-align: center;">${escapeHtml(data.error || "Erro ao obter telemetria do nó.")}</div>`;
            return;
        }

        fmaLiveCurrentPraca = data.praca || fmaLiveCurrentPraca;
        if (subEl) {
            const nowTimeStr = new Date().toLocaleTimeString('pt-BR');
            subEl.innerHTML = `Praça: <b>${escapeHtml(fmaLiveCurrentPraca)}</b> (CS01) • Origem: ${escapeHtml(data.log_source)} • <span style="display:inline-flex;align-items:center;gap:4px;color:#38bdf8;"><span>🔄</span> Polling ativo (${nowTimeStr})</span>`;
        }
        if (footerEl) {
            const ramVal = (data.engine_performance && data.engine_performance.ram_working_set_mb != null) ? data.engine_performance.ram_working_set_mb : 0;
            const fingersVal = (data.engine_performance && data.engine_performance.num_fingers != null) ? Number(data.engine_performance.num_fingers).toLocaleString('pt-BR') : 'N/A';
            const diskVal = (data.emu_status && data.emu_status.free_disk_gb != null) ? data.emu_status.free_disk_gb : 'N/A';
            const nowTimeStr = new Date().toLocaleTimeString('pt-BR');
            footerEl.innerHTML = `Modo: ${data.is_live_disk ? "🟢 Arquivo em Disco Vivo" : "⚡ Telemetria Real do Nó"} | RAM Motor: ${ramVal}MB | Fingers: ${fingersVal} | Disco D: ${diskVal} livres <span style="margin-left:8px;color:#4ade80;font-size:10px;">● Sincronizado ${nowTimeStr}</span>`;
        }

        // Exibe botão de auto-cura se recon=0
        if (btnHealRecon) {
            btnHealRecon.style.display = (data.diagnosis.status === "SEM_NOVOS_SPOTS") ? "inline-block" : "none";
        }

        // Gerenciamento cumulativo e persistente de detecções por host (nunca perde detecções confirmadas)
        const hKey = (data.hostname || fmaLiveCurrentHost || "").toUpperCase().trim();
        const incomingDets = data.recent_detections || [];
        const prevDets = fmaLivePersistentDetections[hKey] || [];
        const seenKeys = new Set();
        const mergedDets = [];

        for (const d of incomingDets.concat(prevDets)) {
            const k = (d.spot_id || '') + '_' + (d.timestamp || '') + '_' + (d.channel || '');
            if (!seenKeys.has(k)) {
                seenKeys.add(k);
                mergedDets.push(d);
            }
        }
        mergedDets.sort((a, b) => String(b.timestamp || '').localeCompare(String(a.timestamp || '')));
        fmaLivePersistentDetections[hKey] = mergedDets;
        data.recent_detections = mergedDets;

        fmaLiveLastData = data;
        renderFmaLiveDashboard(data);

    } catch (e) {
        console.warn("[FmaLive] Aviso na sincronização:", e);
        if (footerEl) {
            if (fmaLiveLastData && isBackground) {
                const ramVal = (fmaLiveLastData.engine_performance && fmaLiveLastData.engine_performance.ram_working_set_mb != null) ? fmaLiveLastData.engine_performance.ram_working_set_mb : 0;
                const fingersVal = (fmaLiveLastData.engine_performance && fmaLiveLastData.engine_performance.num_fingers != null) ? Number(fmaLiveLastData.engine_performance.num_fingers).toLocaleString('pt-BR') : 'N/A';
                const diskVal = (fmaLiveLastData.emu_status && fmaLiveLastData.emu_status.free_disk_gb != null) ? fmaLiveLastData.emu_status.free_disk_gb : 'N/A';
                footerEl.innerHTML = `Modo: ${fmaLiveLastData.is_live_disk ? "🟢 Arquivo em Disco Vivo" : "⚡ Telemetria Real do Nó"} | RAM Motor: ${ramVal}MB | Fingers: ${fingersVal} | Disco D: ${diskVal} livres <span style="color: #94a3b8; font-size: 10px; margin-left: 6px;">(sincronizando...)</span>`;
            } else {
                footerEl.textContent = `Erro na sincronização: ${e.message}`;
            }
        }
    }
}
window.refreshFmaLiveData = refreshFmaLiveData;
window.renderFmaLiveDashboard = renderFmaLiveDashboard;

function renderFmaLiveDashboard(data) {
    const bodyEl = document.getElementById("fmaLiveModalBody");
    if (!bodyEl) return;

    // Preservar foco e posição do cursor caso o usuário esteja filtrando logs
    const filterInput = document.getElementById("fmaLiveLogFilter");
    const isFilterFocused = (document.activeElement === filterInput);
    const selStart = filterInput ? filterInput.selectionStart : null;
    const selEnd = filterInput ? filterInput.selectionEnd : null;

    const diag = data.diagnosis || {};
    const spots = data.spots_status || {};
    const emu = data.emu_status || {};
    const perf = data.engine_performance || {};
    const allDetections = data.recent_detections || [];
    function _chMatch(detChannel, selectedName) {
        if (!selectedName || selectedName === 'ALL') return true;
        const dc = String(detChannel || '').toUpperCase().trim();
        const sc = String(selectedName || '').toUpperCase().trim();
        if (!dc || !sc) return false;
        if (dc === sc || dc.includes(sc) || sc.includes(dc)) return true;
        const dcClean = dc.replace(/[^A-Z]/g, '');
        const scClean = sc.replace(/[^A-Z]/g, '');
        if (dcClean && scClean && (dcClean.includes(scClean) || scClean.includes(dcClean))) return true;
        return false;
    }
    const detections = (fmaLiveSelectedChannel === 'ALL')
        ? allDetections
        : allDetections.filter(d => _chMatch(d.channel, fmaLiveSelectedChannel));
    const logs = data.raw_logs || [];
    let lastLogTs = '';
    let isSnapshotStale = true;
    let snapshotAgeLabel = '';
    for (let i = logs.length - 1; i >= 0; i--) {
        const m = String(logs[i] || '').match(/^(\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2})/);
        if (m) {
            lastLogTs = m[1];
            const parsedDt = new Date(lastLogTs.replace(' ', 'T'));
            if (!isNaN(parsedDt.getTime())) {
                const ageMin = Math.max(0, Math.round((Date.now() - parsedDt.getTime()) / 60000));
                if (ageMin <= 5) {
                    isSnapshotStale = false;
                    snapshotAgeLabel = ageMin <= 1 ? 'agora' : `há ${ageMin} min`;
                } else if (ageMin < 60) {
                    snapshotAgeLabel = `há ${ageMin} min`;
                } else if (ageMin < 1440) {
                    snapshotAgeLabel = `há ${Math.round(ageMin / 60)}h`;
                } else {
                    snapshotAgeLabel = `há ${Math.round(ageMin / 1440)} dia(s)`;
                }
            }
            break;
        }
    }

    function formatDetTimestamp(ts) {
        const s = String(ts || '');
        const m = s.match(/^(\d{4})-(\d{2})-(\d{2})\s+(\d{2}:\d{2}:\d{2})/);
        if (m) return `${m[3]}/${m[2]} ${m[4]}`;
        return s;
    }

    // Cores determinísticas do diagnóstico
    const diagBorder = diag.color === "green" ? "rgba(34, 197, 94, 0.4)" : (diag.color === "yellow" ? "rgba(234, 179, 8, 0.4)" : "rgba(239, 68, 68, 0.4)");
    const diagBg = diag.color === "green" ? "rgba(34, 197, 94, 0.1)" : (diag.color === "yellow" ? "rgba(234, 179, 8, 0.1)" : "rgba(239, 68, 68, 0.1)");
    const diagBadgeCol = diag.color === "green" ? "#4ade80" : (diag.color === "yellow" ? "#facc15" : "#f87171");

    bodyEl.innerHTML = `
        <!-- 1. BARRA DE DIAGNÓSTICO DO PIPELINE -->
        <div style="background: ${diagBg}; border: 1px solid ${diagBorder}; border-left: 5px solid ${diagBadgeCol}; border-radius: 8px; padding: 7px 14px; display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px;">
            <div>
                <div style="font-size: 12px; font-weight: 800; color: ${diagBadgeCol}; text-transform: uppercase; display: flex; align-items: center; gap: 6px;">
                    <span>${diag.color === 'green' ? '✅' : (diag.color === 'yellow' ? '⚠️' : '🚨')}</span>
                    ${escapeHtml(diag.title || 'Status do Pipeline')}
                </div>
                <div style="font-size: 11px; color: #cbd5e1; margin-top: 1px;">
                    ${escapeHtml(diag.description || '')}
                </div>
            </div>
            <div style="text-align: right; display: flex; flex-direction: column; align-items: flex-end; gap: 4px;">
                <div style="font-size: 9.5px; color: #94a3b8; font-weight: 700; text-transform: uppercase;">Ação Recomendada:</div>
                <div style="font-size: 11px; color: #f8fafc; font-weight: 700; max-width: 380px;">${escapeHtml(diag.recommended_action || 'Nenhuma intervenção necessária.')}</div>
                <button onclick="openFmaLiveAiDiagnosis()" style="background: linear-gradient(135deg, #7c3aed, #6d28d9); color: #fff; border: 1px solid rgba(192, 132, 252, 0.4); padding: 3px 10px; border-radius: 5px; font-size: 10.5px; font-weight: 700; cursor: pointer; display: inline-flex; align-items: center; gap: 5px; margin-top: 2px; box-shadow: 0 2px 6px rgba(124, 58, 237, 0.3);">
                    <span>🤖</span> Diagnóstico IA &amp; Plano de Ação
                </button>
            </div>
        </div>

        <!-- 2. GRID DE 4 CARDS ANALÍTICOS -->
        <div style="display: grid; grid-template-columns: repeat(4, minmax(180px, 1fr)); gap: 8px;">

            <!-- Card 1: Status Geral do Motor -->
            <div style="background: rgba(15, 23, 42, 0.85); border: 1px solid rgba(255, 255, 255, 0.1); border-radius: 8px; padding: 8px 10px;">
                <div style="font-size: 9.5px; font-weight: 800; color: #94a3b8; text-transform: uppercase;">Motor de Detecção C++</div>
                <div style="font-size: 15px; font-weight: 800; color: ${perf.is_running ? '#4ade80' : '#f87171'}; margin-top: 2px; display: flex; align-items: center; gap: 5px;">
                    <span>${perf.is_running ? '🟢' : '🔴'}</span> ${perf.is_running ? 'FastMatching' : 'Parado'}
                </div>
                <div style="font-size: 10.5px; color: #94a3b8; margin-top: 2px;">
                    Status: <strong style="color: #f8fafc;">${escapeHtml(perf.status_text || 'Desconhecido')}</strong> • CPU: ${escapeHtml(perf.host_cpu || 'N/A')}
                </div>
            </div>

            <!-- Card 2: Catálogo & Spots Carregados na RAM -->
            <div style="background: rgba(15, 23, 42, 0.85); border: 1px solid ${spots.loaded ? 'rgba(56, 189, 248, 0.4)' : 'rgba(239, 68, 68, 0.4)'}; border-radius: 8px; padding: 8px 10px; position: relative;">
                <div style="display: flex; justify-content: space-between; align-items: center; gap: 4px;">
                    <div style="font-size: 9.5px; font-weight: 800; color: #38bdf8; text-transform: uppercase; white-space: nowrap;">Catálogo SGG (RAM)</div>
                    <span style="font-size: 8.5px; background: rgba(56, 189, 248, 0.15); color: #38bdf8; padding: 1px 5px; border-radius: 4px; font-weight: 700; white-space: nowrap;">Biblioteca</span>
                </div>
                <div style="font-size: 15px; font-weight: 800; color: #f8fafc; margin-top: 2px;">
                    ${spots.total_spots_loaded !== null && spots.total_spots_loaded !== undefined ? `${(Number(spots.total_spots_loaded) || 0).toLocaleString('pt-BR')} <span style="font-size: 10.5px; color: #94a3b8; font-weight: 600;">spots</span>` : (spots.loaded ? `<span style="font-size: 13px; color: #4ade80;">Ativo em Memória</span>` : `<span style="font-size: 13px; color: #f87171;">Não Carregado</span>`)}
                </div>
                <div style="font-size: 10.5px; color: ${spots.status_color === 'green' ? '#4ade80' : (spots.status_color === 'yellow' ? '#facc15' : '#f87171')}; margin-top: 2px; font-weight: 700;">
                    ${escapeHtml(spots.status_label || 'Aguardando')} ${!spots.is_ram_partial && spots.recon_count !== null && spots.recon_count !== undefined ? `(recon=${spots.recon_count})` : ''}
                </div>
            </div>

            <!-- Card 3: Fluxo de Geração de .EMU -->
            <div style="background: rgba(15, 23, 42, 0.85); border: 1px solid ${emu.flow_color === 'green' ? 'rgba(34, 197, 94, 0.3)' : 'rgba(239, 68, 68, 0.3)'}; border-radius: 8px; padding: 8px 10px;">
                <div style="font-size: 9.5px; font-weight: 800; color: #facc15; text-transform: uppercase;">Geração de .EMU (1 min)</div>
                <div style="font-size: 15px; font-weight: 800; color: #f8fafc; margin-top: 2px;">
                    ${emu.generation_rate_cpm !== null && emu.generation_rate_cpm !== undefined ? `${(Number(emu.generation_rate_cpm)).toFixed(1)} <span style="font-size: 11px; color: #94a3b8; font-weight: 600;">arquivos/min</span>` : (emu.flow_status === 'FLOWING' ? `<span style="font-size: 13px; color: #4ade80;">Atria em Gravação</span>` : `<span style="font-size: 13px; color: #f87171;">Parado</span>`)}
                </div>
                <div style="font-size: 10.5px; color: ${emu.flow_color === 'green' ? '#4ade80' : '#f87171'}; margin-top: 2px; font-weight: 700;">
                    ${escapeHtml(emu.flow_label || 'Sem dados')}
                </div>
            </div>

            <!-- Card 4: Performance C++ & Busca -->
            <div style="background: rgba(15, 23, 42, 0.85); border: 1px solid rgba(255, 255, 255, 0.1); border-radius: 8px; padding: 8px 10px;">
                <div style="font-size: 9.5px; font-weight: 800; color: #c084fc; text-transform: uppercase;">Varredura &amp; Memória</div>
                <div style="font-size: 15px; font-weight: 800; color: #f8fafc; margin-top: 2px;">
                    ${perf.proc_time_ms_avg !== null && perf.proc_time_ms_avg !== undefined ? `${perf.proc_time_ms_avg} ms <span style="font-size: 11px; color: #94a3b8; font-weight: 600;">ProcTime</span>` : `<span style="font-size: 13px; color: #38bdf8;">Em Execução</span>`}
                </div>
                <div style="font-size: 10.5px; color: #94a3b8; margin-top: 2px;">
                    RAM: <strong style="color: #38bdf8;">${perf.ram_working_set_mb || 0} MB</strong> • Fingers: ${perf.num_fingers !== null && perf.num_fingers !== undefined ? Number(perf.num_fingers).toLocaleString('pt-BR') : 'N/A (Requer fma.log)'}
                </div>
            </div>

        </div>

        <!-- 2.5 QUADRO DEDICADO DE VEÍCULOS & EMISSORAS MONITORADAS NA PRAÇA -->
        <div style="background: rgba(15, 23, 42, 0.85); border: 1px solid rgba(56, 189, 248, 0.25); border-radius: 8px; padding: 8px 12px; display: flex; flex-direction: column; gap: 6px;">
            <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 6px;">
                <div style="font-size: 11px; font-weight: 800; color: #38bdf8; text-transform: uppercase; display: flex; align-items: center; gap: 6px;">
                    <span>📡</span> Emissoras & Veículos Monitorados na Praça (${escapeHtml(fmaLiveCurrentPraca)})
                </div>
                <div style="font-size: 10px; color: #94a3b8;">
                    Total de <strong>${(data.channels_detail || []).length || (data.monitored_channels || []).length} canais</strong> com gravação contínua e ingestão .EMU
                </div>
            </div>
            <div style="display: flex; gap: 8px; flex-wrap: wrap;">
                <!-- BOTÃO: TODOS OS CANAIS -->
                <div onclick="filterDetectionsByChannel('ALL')" style="cursor: pointer; transition: all 0.2s ease; border-radius: 7px; padding: 6px 10px; display: flex; align-items: center; gap: 8px; min-width: 150px; ${fmaLiveSelectedChannel === 'ALL' ? 'border: 2px solid #38bdf8; background: rgba(14, 165, 233, 0.25); box-shadow: 0 0 10px rgba(56, 189, 248, 0.4);' : 'border: 1px solid rgba(255, 255, 255, 0.12); background: rgba(30, 41, 59, 0.7);'}" title="Exibir detecções simultâneas de todos os canais da praça">
                    <div style="width: 28px; height: 28px; border-radius: 5px; background: rgba(56, 189, 248, 0.2); border: 1px solid rgba(56, 189, 248, 0.4); display: flex; align-items: center; justify-content: center; font-size: 14px;">
                        🌐
                    </div>
                    <div>
                        <div style="font-size: 11px; font-weight: 800; color: #38bdf8; display: flex; align-items: center; gap: 4px;">
                            TODOS OS CANAIS
                            <span style="font-size: 9px; background: #0284c7; color: #fff; padding: 1px 5px; border-radius: 3px; font-weight: 800;">${allDetections.length}</span>
                        </div>
                        <div style="font-size: 9.5px; color: #38bdf8; font-weight: 700;">● Exibir Tudo</div>
                    </div>
                </div>

                <!-- CARDS DE VEÍCULOS ESPECÍFICOS (CLICÁVEIS) -->
                ${((data.channels_detail && data.channels_detail.length > 0) ? data.channels_detail : (data.monitored_channels || []).map(ch => ({ name: ch, full_name: ch, prog: 1 }))).map(ch => {
                    const cNameUpper = String(ch.name || ch).toUpperCase();
                    const isSelected = fmaLiveSelectedChannel === cNameUpper;
                    const detCountForCh = allDetections.filter(d => _chMatch(d.channel, cNameUpper)).length;
                    return `
                        <div onclick="filterDetectionsByChannel('${cNameUpper}')" style="cursor: pointer; transition: all 0.2s ease; border-radius: 7px; padding: 6px 10px; display: flex; align-items: center; gap: 8px; min-width: 150px; ${isSelected ? 'border: 2px solid #4ade80; background: rgba(34, 197, 94, 0.22); box-shadow: 0 0 10px rgba(74, 222, 128, 0.4);' : 'border: 1px solid rgba(255, 255, 255, 0.12); background: rgba(30, 41, 59, 0.7);'}" title="Filtrar e acompanhar apenas detecções de ${cNameUpper}">
                            <div style="width: 28px; height: 28px; border-radius: 5px; background: rgba(14, 165, 233, 0.2); border: 1px solid rgba(56, 189, 248, 0.4); display: flex; align-items: center; justify-content: center; font-size: 14px;">
                                📺
                            </div>
                            <div>
                                <div style="font-size: 11.5px; font-weight: 800; color: #f8fafc; display: flex; align-items: center; gap: 4px;">
                                    ${escapeHtml(ch.name || ch)}
                                    ${detCountForCh > 0 ? `<span style="font-size: 9px; background: rgba(34, 197, 94, 0.3); color: #4ade80; border: 1px solid rgba(34, 197, 94, 0.5); padding: 1px 5px; border-radius: 3px; font-weight: 800;">${detCountForCh} det</span>` : ''}
                                    ${isSelected ? '<span style="font-size: 8.5px; background: #16a34a; color: #fff; padding: 1px 4px; border-radius: 3px;">FILTRADO</span>' : ''}
                                </div>
                                <div style="font-size: 9.5px; color: ${isSelected ? '#4ade80' : '#86efac'}; font-weight: 700;">
                                    ${isSelected ? `● Visualizando (${detCountForCh} detecções)` : `● Ativa (Prog ${ch.prog || 1})`}
                                </div>
                            </div>
                        </div>
                    `;
                }).join('')}
            </div>
        </div>

        <!-- 3. DETECÇÕES RECENTES EM TEMPO REAL & INDICADORES DE FLUXO -->
        <div style="display: grid; grid-template-columns: 2fr 1fr; gap: 10px;">

            <!-- Coluna Esquerda: Tabela de Detecções Automáticas -->
            <div style="background: rgba(15, 23, 42, 0.9); border: 1px solid rgba(255, 255, 255, 0.1); border-radius: 8px; padding: 10px 12px; display: flex; flex-direction: column;">
                <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 5px; flex-wrap: wrap; gap: 6px;">
                    <div style="font-size: 11px; font-weight: 800; color: #4ade80; text-transform: uppercase; display: flex; align-items: center; gap: 6px;">
                        <span>🎯</span> Detecções no Ar (NEW DETECTION — Match Acústico &gt; 98%)
                    </div>
                    <div style="display: flex; align-items: center; gap: 5px; flex-wrap: wrap;">
                        <span style="font-size: 9.5px; color: #94a3b8; font-weight: 600;">Canais:</span>
                        ${(data.monitored_channels && data.monitored_channels.length > 0) 
                            ? data.monitored_channels.map(ch => `<span style="background: rgba(14, 165, 233, 0.18); color: #38bdf8; border: 1px solid rgba(56, 189, 248, 0.35); font-size: 9px; font-weight: 700; padding: 1px 5px; border-radius: 4px;">${escapeHtml(ch)}</span>`).join('')
                            : `<span style="color: #64748b; font-size: 9.5px;">Padrão</span>`
                        }
                    </div>
                </div>

                <div style="overflow-x: auto; max-height: 145px; overflow-y: auto;">
                    <table style="width: 100%; border-collapse: collapse; font-size: 11.5px; text-align: left;">
                        <thead>
                            <tr style="border-bottom: 1px solid rgba(255, 255, 255, 0.1); color: #94a3b8;">
                                <th style="padding: 6px 8px;">Horário</th>
                                <th style="padding: 6px 8px;">Canal</th>
                                <th style="padding: 6px 8px;">ID / Título Comercial</th>
                                <th style="padding: 6px 8px;">Duração</th>
                                <th style="padding: 6px 8px;">ProcTime</th>
                                <th style="padding: 6px 8px; text-align: right;">Score</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${detections.length === 0 ? `
                                <tr>
                                    <td colspan="6" style="text-align: center; padding: 20px 16px; color: #94a3b8;">
                                        <div style="font-size: 20px; margin-bottom: 6px;">📡</div>
                                        <div style="font-weight: 700; color: #f1f5f9; font-size: 12px;">
                                            ${fmaLiveSelectedChannel !== 'ALL' && allDetections.length > 0
                                                ? `Nenhuma detecção recente para ${escapeHtml(fmaLiveSelectedChannel)} neste trecho do fma.log`
                                                : (data.is_live_disk ? 'Nenhuma linha NEW DETECTION no trecho recente do fma.log' : 'Telemetria de detecções aguardando leitura real do fma.log')}
                                        </div>
                                        <div style="font-size: 11px; color: #94a3b8; margin-top: 4px; max-width: 520px; margin-left: auto; margin-right: auto; line-height: 1.4;">
                                            ${data.is_live_disk
                                                ? 'O fma.log real foi lido com sucesso. Novas inserções aparecerão aqui automaticamente assim que ocorrerem.'
                                                : `O agente deste nó (${escapeHtml(data.hostname)}) reporta status e RAM em tempo real, mas não envia o arquivo fma.log continuamente. Clique abaixo para ler o fma.log real diretamente do Capture Site.`}
                                        </div>
                                        ${!data.is_live_disk ? `
                                            <button type="button" id="btnFetchRealFmaLog" onclick="fetchRealFmaLogFromHost('${escapeHtml(data.hostname)}')" style="margin-top: 10px; background: linear-gradient(135deg, #0284c7, #2563eb); color: #fff; border: 1px solid rgba(56, 189, 248, 0.5); padding: 6px 14px; border-radius: 6px; font-size: 11px; font-weight: 700; cursor: pointer;">
                                                📡 Ler fma.log Real do Capture Site Agora
                                            </button>
                                        ` : ''}
                                        ${fmaLiveSelectedChannel !== 'ALL' ? `<div style="margin-top: 8px; font-size: 10.5px; color: #38bdf8; font-weight: 700; cursor: pointer;" onclick="filterDetectionsByChannel('ALL')">↩ Filtro atual: ${escapeHtml(fmaLiveSelectedChannel)} (Clique aqui ou em 'TODOS OS CANAIS' para exibir tudo)</div>` : ''}
                                    </td>
                                </tr>
                            ` : detections.map(d => `
                                <tr style="border-bottom: 1px solid rgba(255, 255, 255, 0.05); transition: background 0.2s;" onmouseover="this.style.background='rgba(255,255,255,0.03)'" onmouseout="this.style.background='transparent'">
                                    <td style="padding: 6px 8px; font-family: monospace; color: #cbd5e1; white-space: nowrap;">${escapeHtml(formatDetTimestamp(d.timestamp))}</td>
                                    <td style="padding: 6px 8px; font-weight: 700; color: #38bdf8; white-space: nowrap;">${escapeHtml(d.channel)}</td>
                                    <td style="padding: 6px 8px;">
                                        <div style="display: flex; align-items: center; gap: 6px; flex-wrap: wrap;">
                                            <span style="font-weight: 800; color: #38bdf8; font-family: monospace; font-size: 12px;">#${escapeHtml(d.spot_id)}</span>
                                            <span class="badge" style="background: rgba(14, 165, 233, 0.15); color: #38bdf8; border: 1px solid rgba(56, 189, 248, 0.35); font-size: 9px; padding: 1px 4px;">FMA.LOG REAL</span>
                                        </div>
                                        <div style="font-size: 11px; font-weight: 500; color: #cbd5e1; max-width: 340px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;" title="${escapeHtml(d.spot_name)}">
                                            ${escapeHtml(d.spot_name)}
                                        </div>
                                    </td>
                                    <td style="padding: 6px 8px; color: #cbd5e1;">${d.duration_sec}s</td>
                                    <td style="padding: 6px 8px; font-family: monospace; color: ${d.proc_time_ms != null ? (d.proc_time_ms < 50 ? '#4ade80' : '#facc15') : '#64748b'};">${d.proc_time_ms != null ? `${d.proc_time_ms}ms` : 'N/A'}</td>
                                    <td style="padding: 6px 8px; text-align: right; white-space: nowrap;">
                                        <span class="badge" style="background: ${d.badge_color}22; color: ${d.badge_color}; border: 1px solid ${d.badge_color}66; font-size: 10px; font-weight: 800; padding: 2px 6px;">
                                            ${d.confidence_score != null ? `${Number(d.confidence_score).toFixed(1)}%` : (d.bin_emu ? escapeHtml(d.bin_emu) : 'CONFIRMED')}
                                        </span>
                                    </td>
                                </tr>
                            `).join('')}
                        </tbody>
                    </table>
                </div>

                <div style="background: rgba(14, 165, 233, 0.08); border-left: 3px solid #38bdf8; border-radius: 4px; padding: 5px 8px; margin-top: 6px; font-size: 10px; color: #cbd5e1; line-height: 1.3;">
                    💡 <strong>NEW DETECTION:</strong> FastMatching comparou o áudio da TV (.EMU) com os spots em RAM e deu Match positivo (&gt;98%).
                </div>
            </div>

            <!-- Coluna Direita: Detalhamento de Fluxo EMU & Buffer -->
            <div style="background: rgba(15, 23, 42, 0.9); border: 1px solid rgba(255, 255, 255, 0.1); border-radius: 8px; padding: 10px 12px; display: flex; flex-direction: column; justify-content: space-between;">
                <div>
                    <div style="font-size: 11px; font-weight: 800; color: #f8fafc; text-transform: uppercase; margin-bottom: 6px; display: flex; align-items: center; gap: 6px;">
                        <span>📦</span> Pipeline EMU (D:\\MediaDNA_V2\\Data\\emu)
                    </div>

                    <div style="display: flex; flex-direction: column; gap: 5px; font-size: 11px;">
                        <div style="background: rgba(0, 0, 0, 0.3); padding: 6px 8px; border-radius: 5px;">
                            <div style="color: #94a3b8; font-size: 9.5px; text-transform: uppercase;">Último .EMU Gravado</div>
                            <div style="color: #38bdf8; font-weight: 700; font-family: monospace; margin-top: 1px; word-break: break-all;">
                                ${emu.last_emu_file ? escapeHtml(emu.last_emu_file) : `<span style="color: #94a3b8; font-weight: 400; font-family: sans-serif;">Buffer remoto em D:\\MediaDNA_V2\\Data\\emu</span>`}
                            </div>
                            <div style="color: #64748b; font-size: 9.5px;">${emu.last_emu_timestamp ? `Timestamp: ${escapeHtml(emu.last_emu_timestamp)}` : `(Aguardando leitura de disco)`}</div>
                        </div>

                        <div style="background: rgba(0, 0, 0, 0.3); padding: 6px 8px; border-radius: 5px;">
                            <div style="color: #94a3b8; font-size: 9.5px; text-transform: uppercase;">Canais Emitindo .EMU</div>
                            <div style="color: #fff; font-weight: 700;">
                                ${emu.active_channels} canais simultâneos (1 min/bloco)
                            </div>
                        </div>

                        <div style="background: rgba(0, 0, 0, 0.3); padding: 6px 8px; border-radius: 5px;">
                            <div style="color: #94a3b8; font-size: 9.5px; text-transform: uppercase;">Disco D:</div>
                            <div style="color: #4ade80; font-weight: 700;">
                                ${escapeHtml(emu.free_disk_gb)} Livres (Buffer Seguro)
                            </div>
                        </div>
                    </div>
                </div>
            </div>

        </div>

        <!-- 4. TERMINAL AO VIVO DO fma.log -->
        <div style="background: #020617; border: 1px solid rgba(255, 255, 255, 0.12); border-radius: 8px; overflow: hidden; display: flex; flex-direction: column;">

            ${data.fetch_notice ? `
                <div style="background: rgba(14, 165, 233, 0.15); border-bottom: 1px solid rgba(14, 165, 233, 0.4); padding: 6px 12px; font-size: 11px; color: #38bdf8; display: flex; align-items: center; gap: 8px;">
                    <span style="font-size: 13px;">📡</span>
                    <span>${escapeHtml(data.fetch_notice)}</span>
                </div>
            ` : ''}

            <!-- Header do Terminal com Busca & Filtros -->
            <div style="background: #0f172a; padding: 6px 12px; border-bottom: 1px solid rgba(255, 255, 255, 0.08); display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px;">
                <div style="font-size: 11px; font-weight: 700; color: #cbd5e1; display: flex; align-items: center; gap: 8px; font-family: monospace; flex-wrap: wrap;">
                    <span style="color: ${data.is_live_disk && !isSnapshotStale ? '#4ade80' : '#f59e0b'};">$</span>
                    <span>${data.is_live_disk ? `fma.log Real (Capture Site — ${logs.length} linhas)` : `Telemetria do Nó (${logs.length} eventos)`}</span>
                    ${data.is_live_disk ? (
                        !isSnapshotStale
                            ? `<span style="font-size: 9.5px; background: rgba(34, 197, 94, 0.2); color: #4ade80; border: 1px solid rgba(34, 197, 94, 0.4); padding: 1px 6px; border-radius: 3px; font-weight: 700;">● SNAPSHOT AO VIVO (${escapeHtml(snapshotAgeLabel)})</span>`
                            : `<span style="font-size: 9.5px; background: rgba(245, 158, 11, 0.2); color: #fbbf24; border: 1px solid rgba(245, 158, 11, 0.4); padding: 1px 6px; border-radius: 3px; font-weight: 700;">● CACHE DO HOST (${escapeHtml(snapshotAgeLabel || 'antigo')})</span>`
                    ) : ''}
                    <button type="button" class="btn-fetch-real-fma" onclick="fetchRealFmaLogFromHost('${escapeHtml(data.hostname)}')" style="background: linear-gradient(135deg, #0284c7, #2563eb); color: #fff; border: 1px solid rgba(56, 189, 248, 0.5); padding: 2px 9px; border-radius: 4px; font-size: 10px; font-weight: 700; cursor: pointer; display: inline-flex; align-items: center; gap: 4px;" title="Disparar leitura sob demanda do fma.log diretamente do disco físico do Capture Site">
                        <span>📡</span> Ler fma.log Real Agora
                    </button>
                    ${lastLogTs ? `<span style="font-size: 10px; color: #94a3b8; font-weight: 400; font-family: sans-serif;">• Última linha: <b style="color: #f8fafc;">${escapeHtml(formatDetTimestamp(lastLogTs))}</b></span>` : ''}
                </div>

                <div style="display: flex; align-items: center; gap: 10px;">
                    <input type="text" id="fmaLiveLogFilter" placeholder="Filtrar log (ex: NEW DETECTION, recon, RAM)..." value="${escapeHtml(fmaLiveLogSearchKw)}" oninput="onFmaLiveFilterChange(this.value)" style="background: #1e293b; color: #fff; border: 1px solid rgba(255, 255, 255, 0.15); padding: 3px 8px; border-radius: 4px; font-size: 11px; outline: none; width: 230px;">
                    <label style="font-size: 10.5px; color: #94a3b8; display: inline-flex; align-items: center; gap: 4px; cursor: pointer;">
                        <input type="checkbox" id="fmaLiveAutoScrollCheckbox" ${fmaLiveAutoScroll ? 'checked' : ''} onchange="fmaLiveAutoScroll = this.checked"> Auto-scroll
                    </label>
                </div>
            </div>

            <!-- Corpo de Linhas Monospace Coloridas -->
            <div id="fmaLiveLogTerminal" style="font-family: Consolas, 'Courier New', monospace; font-size: 11px; line-height: 1.45; color: #e2e8f0; padding: 8px 12px; height: 125px; overflow-y: auto; background: #00040f;">
                ${logs.length > 0 ? renderFmaLogLines(logs, fmaLiveLogSearchKw) : `
                    <div style="color: #94a3b8; padding: 20px 10px; text-align: center; font-family: sans-serif;">
                        <div style="font-size: 20px; margin-bottom: 6px;">📡</div>
                        <div style="font-weight: 700; color: #f8fafc; font-size: 12px;">Arquivo fma.log no disco físico do Capture Site</div>
                        <div style="font-size: 11px; color: #94a3b8; margin-top: 4px; max-width: 500px; margin-left: auto; margin-right: auto; line-height: 1.4;">
                            A telemetria de processos (RAM, CPU, Uptime) é transmitida em tempo real pelo Agente via Firestore. Para carregar o stream de linhas brutas de correlação acústica diretamente do disco físico do host, clique no botão abaixo.
                        </div>
                        <button type="button" class="btn-fetch-real-fma" onclick="fetchRealFmaLogFromHost('${escapeHtml(data.hostname)}')" style="margin-top: 10px; background: linear-gradient(135deg, #0284c7, #2563eb); color: #fff; border: 1px solid rgba(56, 189, 248, 0.5); padding: 6px 14px; border-radius: 6px; font-size: 11px; font-weight: 700; cursor: pointer;">
                            <span>📡</span> Transmitir fma.log Real do CS
                        </button>
                    </div>
                `}
            </div>

        </div>
    `;

    // Restaurar foco do filtro se estava em uso
    if (isFilterFocused) {
        const newFilterInput = document.getElementById("fmaLiveLogFilter");
        if (newFilterInput) {
            newFilterInput.focus();
            if (selStart !== null && selEnd !== null) {
                newFilterInput.setSelectionRange(selStart, selEnd);
            }
        }
    }

    // Auto-scroll confiável com requestAnimationFrame e detecção de rolagem manual
    const term = document.getElementById("fmaLiveLogTerminal");
    if (term) {
        term.onscroll = function() {
            const distFromBottom = term.scrollHeight - term.scrollTop - term.clientHeight;
            if (distFromBottom > 35 && fmaLiveAutoScroll) {
                const toggle = document.getElementById("fmaLiveAutoScrollCheckbox");
                if (toggle) toggle.checked = false;
                fmaLiveAutoScroll = false;
            }
        };
        if (fmaLiveAutoScroll) {
            requestAnimationFrame(() => {
                term.scrollTop = term.scrollHeight;
            });
        }
    }
}

function onFmaLiveFilterChange(val) {
    fmaLiveLogSearchKw = val || "";
    const term = document.getElementById("fmaLiveLogTerminal");
    const logs = window._lastFmaLogsCache || [];
    if (term) {
        term.innerHTML = renderFmaLogLines(logs, fmaLiveLogSearchKw);
    }
}
window.onFmaLiveFilterChange = onFmaLiveFilterChange;

function renderFmaLogLines(lines, filterKw) {
    window._lastFmaLogsCache = lines;
    if (!lines || lines.length === 0) {
        return `<div style="color: #64748b;">Nenhuma linha registrada no fma.log recente.</div>`;
    }

    const kw = (filterKw || "").trim().toLowerCase();

    return lines.filter(l => !kw || l.toLowerCase().includes(kw)).map(line => {
        let col = "#94a3b8";
        if (line.includes("NEW DETECTION")) {
            col = "#4ade80"; // Verde match
        } else if (line.includes("DELAYED NEW DETECTION")) {
            col = "#facc15"; // Amarelo delayed
        } else if (line.includes("recon=0") || line.includes("ERROR") || line.includes("stopped")) {
            col = "#f87171"; // Vermelho erro
        } else if (line.includes("XmlUpdate") || line.includes("Loaded spots")) {
            col = "#38bdf8"; // Azul catálogo
        } else if (line.includes("RAM usage")) {
            col = "#c084fc"; // Roxo RAM
        } else if (line.includes("SearchStats")) {
            col = "#34d399"; // Verde água estatística
        }

        return `<div style="color: ${col}; white-space: pre-wrap; word-break: break-all;">${escapeHtml(line)}</div>`;
    }).join("");
}

function _showFmaConfirm(title, msg, onConfirm) {
    const pid = 'fma-confirm-modal-' + Date.now();
    const html = `
        <div id="${pid}" style="position:fixed;inset:0;background:rgba(0,0,0,0.75);z-index:10100;display:flex;align-items:center;justify-content:center;">
            <div style="background:#0f172a;border:1px solid rgba(239,68,68,0.5);border-radius:12px;max-width:440px;width:94%;padding:22px;box-shadow:0 20px 50px rgba(0,0,0,0.6);">
                <div style="font-size:14px;font-weight:800;color:#f87171;margin-bottom:10px;">${title}</div>
                <div style="font-size:12.5px;color:#cbd5e1;line-height:1.5;margin-bottom:18px;">${msg}</div>
                <div style="display:flex;gap:10px;justify-content:flex-end;">
                    <button onclick="document.getElementById('${pid}').remove()" style="background:#334155;color:#fff;border:none;padding:8px 18px;border-radius:6px;font-size:12px;cursor:pointer;">Cancelar</button>
                    <button onclick="document.getElementById('${pid}').remove();(${onConfirm})()" style="background:linear-gradient(135deg,#ef4444,#b91c1c);color:#fff;border:none;padding:8px 18px;border-radius:6px;font-size:12px;font-weight:700;cursor:pointer;">Confirmar</button>
                </div>
            </div>
        </div>
    `;
    document.body.insertAdjacentHTML('beforeend', html);
}
window._showFmaConfirm = _showFmaConfirm;

async function triggerFmaLiveHeal(mode) {
    if (!fmaLiveCurrentHost) return;
    const _notify = (msg, type) => typeof showToast === 'function' ? showToast(msg, type || 'info') : console.log(msg);

    if (mode === "recon") {
        _showFmaConfirm(
            '⚠️ Confirmar Auto-Cura',
            `Deseja disparar a Auto-Cura de Recon=0 e sincronização SGG para <strong>${escapeHtml(fmaLiveCurrentHost)}</strong>?`,
            `async function() {
                try {
                    const token = (typeof getAuthToken === 'function') ? getAuthToken() : ((typeof getFleetAuthToken === 'function') ? getFleetAuthToken() : (localStorage.getItem('fleet_token') || ''));
                    const res = await fetch('/api/fleet/detection/safe-heal', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + token },
                        body: JSON.stringify({ hostname: '${escapeHtml(fmaLiveCurrentHost)}', mode: 'fastmatching_recon_fix' })
                    });
                    const data = await res.json();
                    if (typeof showToast === 'function') showToast(data.message || 'Auto-Cura despachada com sucesso!', 'success');
                    refreshFmaLiveData();
                } catch (e) {
                    if (typeof showToast === 'function') showToast('Falha ao disparar auto-cura: ' + e.message, 'error');
                }
            }`
        );
    } else if (mode === "restart") {
        _showFmaConfirm(
            '⚠️ Confirmar Reinício',
            `Deseja reiniciar preventivamente o serviço FastMatchingSvc em <strong>${escapeHtml(fmaLiveCurrentHost)}</strong>?`,
            `function() {
                try {
                    if (typeof triggerFmRemoteRemediation === 'function') {
                        triggerFmRemoteRemediation('${escapeHtml(fmaLiveCurrentHost)}', 'restart_fastmatching');
                        if (typeof showToast === 'function') showToast('Reinício de FastMatchingSvc enviado para ${escapeHtml(fmaLiveCurrentHost)}.', 'success');
                    } else {
                        if (typeof showToast === 'function') showToast('Solicitação de reinício enviada para ${escapeHtml(fmaLiveCurrentHost)}.', 'info');
                    }
                } catch (e) {
                    if (typeof showToast === 'function') showToast('Erro ao reiniciar serviço: ' + e.message, 'error');
                }
            }`
        );
    }
}
window.triggerFmaLiveHeal = triggerFmaLiveHeal;

function copyFmaLiveLogs() {
    const term = document.getElementById("fmaLiveLogTerminal");
    if (!term) return;
    const text = term.innerText;
    navigator.clipboard.writeText(text).then(() => {
        if (typeof showToast === 'function') showToast('📋 Logs do fma.log copiados!', 'success');
    }).catch(err => {
        if (typeof showToast === 'function') showToast('Falha ao copiar logs: ' + err, 'error');
    });
}
window.copyFmaLiveLogs = copyFmaLiveLogs;

function openPipelineLiveGuideModal() {
    const guideModal = document.getElementById("pipelineLiveGuideModal");
    if (guideModal) {
        guideModal.style.display = "flex";
    }
}
window.openPipelineLiveGuideModal = openPipelineLiveGuideModal;

function closePipelineLiveGuideModal() {
    const guideModal = document.getElementById("pipelineLiveGuideModal");
    if (guideModal) {
        guideModal.style.display = "none";
    }
}
window.closePipelineLiveGuideModal = closePipelineLiveGuideModal;

async function openFmaLiveAiDiagnosis() {
    const targetHost = fmaLiveCurrentHost || "";
    if (!targetHost) {
        if (typeof showToast === 'function') showToast('Selecione um host CS01 para análise.', 'warning');
        return;
    }

    let modal = document.getElementById("fmaAiDiagnosisModal");
    if (!modal) {
        modal = document.createElement("div");
        modal.id = "fmaAiDiagnosisModal";
        modal.style.cssText = "display: none; position: fixed; inset: 0; background: rgba(0, 0, 0, 0.88); backdrop-filter: blur(8px); z-index: 10070; align-items: center; justify-content: center; padding: 18px;";
        modal.onclick = (e) => { if (e.target === modal) closeFmaLiveAiDiagnosis(); };
        document.body.appendChild(modal);
    }

    modal.style.display = "flex";
    modal.innerHTML = `
        <div style="background: #060b18; border: 1px solid rgba(192, 132, 252, 0.4); border-radius: 12px; max-width: 860px; width: 95%; max-height: 90vh; display: flex; flex-direction: column; overflow: hidden; box-shadow: 0 25px 70px rgba(0,0,0,0.85);">
            <div style="background: linear-gradient(135deg, #4c1d95, #6d28d9); padding: 14px 20px; display: flex; justify-content: space-between; align-items: center; color: #fff;">
                <div style="display: flex; align-items: center; gap: 10px;">
                    <span style="font-size: 22px;">🤖</span>
                    <div>
                        <div style="font-size: 15px; font-weight: 800;">Diagnóstico Inteligente &amp; Plano de Ação IA</div>
                        <div style="font-size: 11px; opacity: 0.9;">Auditoria em 4 estágios do Pipeline FastMatching &amp; EMU — Host: <strong>${escapeHtml(targetHost)}</strong></div>
                    </div>
                </div>
                <button onclick="closeFmaLiveAiDiagnosis()" style="background: none; border: none; color: #fff; font-size: 22px; cursor: pointer; line-height: 1;">✕</button>
            </div>
            <div id="fmaAiDiagnosisBody" style="padding: 20px; overflow-y: auto; display: flex; flex-direction: column; gap: 14px;">
                <div style="text-align: center; padding: 40px 20px; color: #94a3b8;">
                    <div style="font-size: 32px; animation: spin 1.5s linear infinite; margin-bottom: 12px;">🧠</div>
                    <div style="font-size: 14px; font-weight: 700; color: #f8fafc;">Consultando Especialista de IA e analisando esteira do CS01...</div>
                    <div style="font-size: 11.5px; color: #cbd5e1; margin-top: 4px;">Inspecionando Ingestão .EMU, Carga de Catálogo SGG em RAM, FastMatching C++ e Despacho WCF</div>
                </div>
            </div>
        </div>
    `;

    try {
        const token = (typeof getAuthToken === 'function') ? getAuthToken() : ((typeof getFleetAuthToken === 'function') ? getFleetAuthToken() : (localStorage.getItem('fleet_token') || ''));
        const headers = { 'Content-Type': 'application/json' };
        if (token) headers['Authorization'] = 'Bearer ' + token;

        const res = await fetch('/api/detection/fma-live/ai-diagnosis', {
            method: 'POST',
            headers,
            body: JSON.stringify({ hostname: targetHost })
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();

        if (!data.success) {
            document.getElementById('fmaAiDiagnosisBody').innerHTML = `
                <div style="color: #f87171; padding: 20px; text-align: center;">${escapeHtml(data.error || 'Falha ao processar diagnóstico IA.')}</div>
            `;
            return;
        }

        renderFmaAiDiagnosisModalContent(data);

    } catch (e) {
        console.error('[FmaAiDiag] Erro:', e);
        const bodyEl = document.getElementById('fmaAiDiagnosisBody');
        if (bodyEl) {
            bodyEl.innerHTML = `<div style="color: #f87171; padding: 20px; text-align: center;">Erro de conexão com o módulo de IA: ${escapeHtml(e.message)}</div>`;
        }
    }
}
window.openFmaLiveAiDiagnosis = openFmaLiveAiDiagnosis;

function closeFmaLiveAiDiagnosis() {
    const modal = document.getElementById("fmaAiDiagnosisModal");
    if (modal) modal.style.display = "none";
}
window.closeFmaLiveAiDiagnosis = closeFmaLiveAiDiagnosis;

function renderFmaAiDiagnosisModalContent(data) {
    const bodyEl = document.getElementById('fmaAiDiagnosisBody');
    if (!bodyEl) return;

    const stages = data.stages || [];
    const steps = data.solution_plan || [];
    const actions = data.quick_actions || [];
    const scoreColor = data.health_score >= 90 ? '#4ade80' : (data.health_score >= 60 ? '#facc15' : '#f87171');

    bodyEl.innerHTML = `
        <!-- KPI TOPO: SCORE E STATUS -->
        <div style="background: rgba(15, 23, 42, 0.9); border: 1px solid rgba(255, 255, 255, 0.1); border-radius: 8px; padding: 12px 16px; display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 10px;">
            <div>
                <div style="font-size: 11px; color: #94a3b8; text-transform: uppercase; font-weight: 700;">Status do Pipeline (${escapeHtml(data.praca)})</div>
                <div style="font-size: 16px; font-weight: 800; color: ${scoreColor}; margin-top: 2px;">
                    ${escapeHtml(data.status_title || 'Operação')}
                </div>
            </div>
            <div style="display: flex; align-items: center; gap: 14px;">
                <div style="text-align: right;">
                    <div style="font-size: 10px; color: #94a3b8; font-weight: 700; text-transform: uppercase;">Índice de Saúde</div>
                    <div style="font-size: 20px; font-weight: 900; color: ${scoreColor}; font-family: monospace;">${data.health_score}%</div>
                </div>
                <div style="background: rgba(255, 255, 255, 0.05); padding: 6px 10px; border-radius: 6px; font-size: 10.5px; color: #cbd5e1; font-family: monospace;">
                    Auditado: ${escapeHtml(data.timestamp)}
                </div>
            </div>
        </div>

        <!-- 4 ESTÁGIOS DA ESTEIRA -->
        <div>
            <div style="font-size: 11px; font-weight: 800; color: #cbd5e1; text-transform: uppercase; margin-bottom: 8px; display: flex; align-items: center; gap: 6px;">
                <span>⚙️</span> Rastreabilidade dos 4 Estágios do Pipeline
            </div>
            <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 8px;">
                ${stages.map(st => `
                    <div style="background: rgba(15, 23, 42, 0.85); border: 1px solid rgba(255, 255, 255, 0.08); border-top: 3px solid ${st.badge_color}; border-radius: 7px; padding: 8px 10px;">
                        <div style="display: flex; justify-content: space-between; align-items: center;">
                            <span style="font-size: 10px; font-weight: 700; color: #94a3b8;">${escapeHtml(st.stage)}</span>
                            <span style="background: ${st.badge_color}22; color: ${st.badge_color}; border: 1px solid ${st.badge_color}66; border-radius: 4px; font-size: 9px; font-weight: 800; padding: 1px 5px;">${escapeHtml(st.status)}</span>
                        </div>
                        <div style="font-size: 10px; color: #cbd5e1; margin-top: 5px; line-height: 1.35;">${escapeHtml(st.detail)}</div>
                    </div>
                `).join('')}
            </div>
        </div>

        <!-- PARECER TÉCNICO E CAUSA RAIZ -->
        <div style="background: rgba(124, 58, 237, 0.08); border: 1px solid rgba(192, 132, 252, 0.25); border-radius: 8px; padding: 12px 16px;">
            <div style="font-size: 12px; font-weight: 800; color: #c084fc; text-transform: uppercase; display: flex; align-items: center; gap: 6px; margin-bottom: 6px;">
                <span>🧠</span> Parecer Diagnóstico da IA &amp; Análise de Causa Raiz
            </div>
            <div style="font-size: 12px; color: #e2e8f0; line-height: 1.5;">
                ${escapeHtml(data.ai_verdict || data.technical_assessment || data.root_cause)}
            </div>
        </div>

        <!-- PLANO DE AÇÃO PASSO A PASSO -->
        <div>
            <div style="font-size: 11px; font-weight: 800; color: #cbd5e1; text-transform: uppercase; margin-bottom: 8px; display: flex; align-items: center; gap: 6px;">
                <span>🛠️</span> Plano de Resolução Operacional (Passo a Passo N1/N2)
            </div>
            <div style="display: flex; flex-direction: column; gap: 6px;">
                ${steps.map(s => `
                    <div style="background: rgba(15, 23, 42, 0.9); border: 1px solid rgba(255, 255, 255, 0.08); border-radius: 7px; padding: 10px 14px; display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px;">
                        <div style="display: flex; align-items: center; gap: 10px;">
                            <div style="background: #38bdf8; color: #020617; font-weight: 900; font-size: 11px; width: 22px; height: 22px; border-radius: 50%; display: flex; align-items: center; justify-content: center;">${s.step}</div>
                            <div>
                                <div style="font-size: 12px; font-weight: 700; color: #f8fafc;">${escapeHtml(s.title)}</div>
                                <div style="font-size: 11px; color: #94a3b8; margin-top: 1px;">${escapeHtml(s.desc)}</div>
                            </div>
                        </div>
                        <div style="display: flex; align-items: center; gap: 8px;">
                            <span style="font-size: 10px; color: #64748b; font-family: monospace;">⏱️ ${escapeHtml(s.estimated_time || 'Rápido')}</span>
                        </div>
                    </div>
                `).join('')}
            </div>
        </div>

        <!-- AÇÕES RÁPIDAS DE 1 CLIQUE NO RODAPÉ DO MODAL -->
        ${actions.length > 0 ? `
            <div style="background: rgba(30, 41, 59, 0.6); border: 1px solid rgba(255, 255, 255, 0.1); border-radius: 8px; padding: 10px 14px; display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px;">
                <div style="font-size: 11px; font-weight: 700; color: #f8fafc;">Ações Imediatas de 1-Clique Disponíveis:</div>
                <div style="display: flex; gap: 8px; flex-wrap: wrap;">
                    ${actions.map(act => `
                        <button onclick="closeFmaLiveAiDiagnosis(); triggerFmaLiveHeal('${act.mode}')" style="background: linear-gradient(135deg, #0284c7, #0369a1); color: #fff; border: none; padding: 6px 12px; border-radius: 6px; font-size: 11.5px; font-weight: 700; cursor: pointer;">
                            ${escapeHtml(act.label)}
                        </button>
                    `).join('')}
                </div>
            </div>
        ` : ''}
    `;
}
window.renderFmaAiDiagnosisModalContent = renderFmaAiDiagnosisModalContent;

