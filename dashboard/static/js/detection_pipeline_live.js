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
let fmaLiveRequestSeq = 0;
let fmaLiveInFlight = false;
let fmaLiveAbortController = null;
let fmaLiveRenderedHost = "";
let fmaLiveLastLogsSignature = "";
let fmaLiveFetchInFlightHost = "";
// Comandos ReadFmaLog em andamento por host: { [HOST_UP]: { id, status, startedAt, notice } }
const fmaLivePendingCommands = {};
// Buffer cumulativo persistente de detecções por hostname no cliente
const fmaLivePersistentDetections = {};

function _fmaAuthHeaders(withJson = false) {
    const token = (typeof getAuthToken === "function")
        ? getAuthToken()
        : ((typeof getFleetAuthToken === "function") ? getFleetAuthToken() : (localStorage.getItem("fleet_token") || ""));
    const headers = {};
    if (token) headers["Authorization"] = `Bearer ${token}`;
    if (withJson) headers["Content-Type"] = "application/json";
    return headers;
}

function _fmaSyncFetchButtonsState() {
    const hUp = (fmaLiveCurrentHost || "").toUpperCase().trim();
    const isPosting = Boolean(fmaLiveFetchInFlightHost && fmaLiveFetchInFlightHost === hUp);
    const pending = fmaLivePendingCommands[hUp];
    const isQueued = Boolean(pending && (pending.status === "pending" || pending.status === "processing"));

    document.querySelectorAll(".btn-fetch-real-fma").forEach(b => {
        if (isPosting) {
            b.disabled = true;
            b.innerHTML = `<span>⏳</span> Enviando ao agente...`;
        } else if (isQueued) {
            b.disabled = false;
            const sec = Math.max(0, Math.round((Date.now() - (pending.startedAt || Date.now())) / 1000));
            b.innerHTML = `<span>⏳</span> Aguardando agente (${sec}s)`;
        } else {
            b.disabled = false;
            b.innerHTML = `<span>📡</span> Ler fma.log Real do CS`;
        }
    });
}

function _fmaMergeDetections(hostname, incomingDets) {
    const hKey = String(hostname || "").toUpperCase().trim();
    const prevDets = fmaLivePersistentDetections[hKey] || [];
    const seenKeys = new Set();
    const merged = [];
    for (const d of (incomingDets || []).concat(prevDets)) {
        const k = `${d.spot_id || ""}_${d.air_utc || d.timestamp || ""}_${d.channel_raw || d.channel || ""}`;
        if (!seenKeys.has(k)) {
            seenKeys.add(k);
            merged.push(d);
        }
    }
    merged.sort((a, b) => String(b.timestamp || "").localeCompare(String(a.timestamp || "")));
    fmaLivePersistentDetections[hKey] = merged.slice(0, 60);
    return fmaLivePersistentDetections[hKey];
}

function filterDetectionsByChannel(channelName) {
    fmaLiveSelectedChannel = (channelName || "ALL").toUpperCase().trim();
    if (fmaLiveLastData) {
        renderFmaLiveDashboard(fmaLiveLastData);
    }
}
window.filterDetectionsByChannel = filterDetectionsByChannel;

async function fetchRealFmaLogFromHost(hostname) {
    const targetHost = (hostname || fmaLiveCurrentHost || "").trim();
    if (!targetHost) return;
    const hUp = targetHost.toUpperCase();
    if (fmaLiveFetchInFlightHost === hUp) return;

    fmaLiveFetchInFlightHost = hUp;
    _fmaSyncFetchButtonsState();

    try {
        const res = await fetch(`/api/detection/fma-live/${encodeURIComponent(targetHost)}/fetch-real`, {
            method: "POST",
            headers: _fmaAuthHeaders(true),
        });
        const data = await res.json();

        // Ignora se usuário já trocou de host durante a chamada
        if ((fmaLiveCurrentHost || "").toUpperCase().trim() !== hUp) return;

        if (data && data.success) {
            data.recent_detections = _fmaMergeDetections(data.hostname || targetHost, data.recent_detections || []);
            if (data.fetched_new_from_host) {
                delete fmaLivePendingCommands[hUp];
                if (typeof showToast === "function") {
                    showToast(`✅ fma.log fresco recebido agora de ${targetHost}!`, "success");
                }
            } else if (data.command_id) {
                fmaLivePendingCommands[hUp] = {
                    id: data.command_id,
                    status: data.command_status || "pending",
                    startedAt: Date.now(),
                    notice: data.fetch_notice || `Comando ${data.command_id} na fila do agente. Aguardando retorno automático...`,
                };
                if (typeof showToast === "function") {
                    showToast(fmaLivePendingCommands[hUp].notice, "info");
                }
            }
            fmaLiveLastData = data;
            _fmaUpdateHeaderAndFooter(data);
            renderFmaLiveDashboard(data);
            // Reagenda polling rápido (3s) enquanto comando estiver pendente
            scheduleNextFmaLivePoll();
        } else {
            const errMsg = (data && data.error) || "Não foi possível disparar leitura do fma.log.";
            if (typeof showToast === "function") showToast(errMsg, "warning");
        }
    } catch (e) {
        if (typeof showToast === "function") {
            showToast("Erro ao consultar fma.log remoto: " + e.message, "error");
        }
    } finally {
        if (fmaLiveFetchInFlightHost === hUp) {
            fmaLiveFetchInFlightHost = "";
        }
        _fmaSyncFetchButtonsState();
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
    fmaLiveRenderedHost = "";
    fmaLiveLastLogsSignature = "";
    fmaLiveSelectedChannel = "ALL";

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

    // 3. Primeira leitura imediata + inicia loop encadeado (sem empilhar requests)
    await refreshFmaLiveData(false);
    scheduleNextFmaLivePoll();
}
window.openDetectionPipelineLiveModal = openDetectionPipelineLiveModal;

function closeDetectionPipelineLiveModal() {
    stopFmaLiveAutoRefreshLoop();
    if (fmaLiveAbortController) {
        try { fmaLiveAbortController.abort(); } catch (e) {}
        fmaLiveAbortController = null;
    }
    const modal = document.getElementById("detectionPipelineLiveModal");
    if (modal) modal.style.display = "none";
}
window.closeDetectionPipelineLiveModal = closeDetectionPipelineLiveModal;

async function loadFmaLiveCs01Selector() {
    const selectEl = document.getElementById("fmaLiveHostSelect");
    if (!selectEl) return;

    try {
        const res = await fetch("/api/detection/fma-cs01-hosts", { headers: _fmaAuthHeaders() });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();

        const rawHosts = data.hosts || [];
        if (rawHosts.length === 0) {
            selectEl.innerHTML = `<option value="">Nenhum nó CS01 localizado</option>`;
            return;
        }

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
    if (fmaLiveAbortController) {
        try { fmaLiveAbortController.abort(); } catch (e) {}
        fmaLiveAbortController = null;
    }
    fmaLiveCurrentHost = newHost;
    fmaLiveSelectedChannel = "ALL";
    fmaLiveRenderedHost = "";
    fmaLiveLastLogsSignature = "";
    fmaLiveAutoScroll = true;

    const bodyEl = document.getElementById("fmaLiveModalBody");
    const subEl = document.getElementById("fmaLiveSubtitle");
    if (subEl) subEl.textContent = `Carregando dados de ${newHost}...`;
    if (bodyEl) {
        bodyEl.innerHTML = `
            <div style="text-align: center; padding: 60px 20px; color: #94a3b8;">
                <div style="font-size: 32px; animation: spin 1.5s linear infinite; margin-bottom: 12px;">📡</div>
                <div style="font-size: 15px; font-weight: 700; color: #f8fafc;">Sincronizando Nova Praça: ${escapeHtml(newHost)}...</div>
                <div style="font-size: 12px; margin-top: 6px; color: #cbd5e1;">Lendo telemetria do Firestore e fma.log coletado do Capture Site</div>
            </div>
        `;
    }
    refreshFmaLiveData(false).then(() => scheduleNextFmaLivePoll());
}
window.onFmaLiveHostChange = onFmaLiveHostChange;

function toggleFmaLiveAutoRefresh(enabled) {
    if (enabled) {
        scheduleNextFmaLivePoll();
    } else {
        stopFmaLiveAutoRefreshLoop();
    }
}
window.toggleFmaLiveAutoRefresh = toggleFmaLiveAutoRefresh;

function startFmaLiveAutoRefreshLoop() {
    scheduleNextFmaLivePoll();
}

function scheduleNextFmaLivePoll() {
    stopFmaLiveAutoRefreshLoop();
    const modal = document.getElementById("detectionPipelineLiveModal");
    if (!modal || modal.style.display === "none") return;
    const toggle = document.getElementById("fmaLiveAutoRefreshToggle");
    if (toggle && !toggle.checked) return;

    const hUp = (fmaLiveCurrentHost || "").toUpperCase().trim();
    const hasPending = Boolean(fmaLivePendingCommands[hUp]);
    const delayMs = hasPending ? 3000 : 5000;

    fmaLiveTimer = setTimeout(async () => {
        if (!fmaLiveInFlight) {
            await refreshFmaLiveData(true);
        }
        scheduleNextFmaLivePoll();
    }, delayMs);
}

function stopFmaLiveAutoRefreshLoop() {
    if (fmaLiveTimer) {
        clearTimeout(fmaLiveTimer);
        fmaLiveTimer = null;
    }
}

function _fmaFormatAge(ageSec) {
    if (ageSec === null || ageSec === undefined || isNaN(ageSec)) return "";
    const s = Math.max(0, Number(ageSec));
    if (s < 90) return "agora";
    if (s < 3600) return `há ${Math.round(s / 60)} min`;
    if (s < 86400) return `há ${Math.round(s / 3600)}h`;
    return `há ${Math.round(s / 86400)} dia(s)`;
}

function _fmaFreshnessBadgeInfo(data) {
    const fr = data.data_freshness || (data.is_live_disk ? "stale_cache" : "no_log");
    const ageLbl = _fmaFormatAge(data.log_age_seconds);
    if (fr === "live") {
        return { label: `🟢 AO VIVO (${ageLbl || "agora"})`, modeText: `🟢 Ao Vivo (${ageLbl || "agora"})`, color: "#4ade80", bg: "rgba(34, 197, 94, 0.2)", border: "rgba(34, 197, 94, 0.45)" };
    }
    if (fr === "recent_cache") {
        return { label: `🟡 CACHE RECENTE (${ageLbl})`, modeText: `🟡 Cache do CS (${ageLbl})`, color: "#facc15", bg: "rgba(234, 179, 8, 0.18)", border: "rgba(234, 179, 8, 0.45)" };
    }
    if (fr === "stale_cache") {
        return { label: `🟠 CACHE ANTIGO (${ageLbl || "desatualizado"})`, modeText: `🟠 Cache do CS (${ageLbl || "antigo"})`, color: "#fb923c", bg: "rgba(249, 115, 22, 0.18)", border: "rgba(249, 115, 22, 0.45)" };
    }
    return { label: "⚪ SEM FMA.LOG COLETADO", modeText: "⚡ Telemetria Firestore (sem fma.log)", color: "#94a3b8", bg: "rgba(148, 163, 184, 0.14)", border: "rgba(148, 163, 184, 0.35)" };
}

function _fmaUpdateHeaderAndFooter(data) {
    const subEl = document.getElementById("fmaLiveSubtitle");
    const footerEl = document.getElementById("fmaLiveFooterStatus");
    const btnHealRecon = document.getElementById("btnFmaHealRecon");
    const fresh = _fmaFreshnessBadgeInfo(data);
    const nowTimeStr = new Date().toLocaleTimeString("pt-BR");

    fmaLiveCurrentPraca = data.praca || fmaLiveCurrentPraca;
    if (subEl) {
        const agVer = data.agent_version ? ` • Agente v${escapeHtml(data.agent_version)}` : "";
        subEl.innerHTML = `Praça: <b>${escapeHtml(fmaLiveCurrentPraca)}</b> (CS01)${agVer} • Origem: ${escapeHtml(data.log_source)} • <span style="color:${fresh.color};font-weight:700;">${escapeHtml(fresh.label)}</span> <span style="color:#64748b;">(check ${nowTimeStr})</span>`;
    }
    if (footerEl) {
        const ramVal = (data.engine_performance && data.engine_performance.ram_working_set_mb != null) ? data.engine_performance.ram_working_set_mb : 0;
        const fingersVal = (data.engine_performance && data.engine_performance.num_fingers != null) ? Number(data.engine_performance.num_fingers).toLocaleString("pt-BR") : "N/A";
        const diskVal = (data.emu_status && data.emu_status.free_disk_gb != null) ? data.emu_status.free_disk_gb : "N/A";
        footerEl.innerHTML = `Modo: ${fresh.modeText} | RAM Motor: ${ramVal}MB | Fingers: ${fingersVal} | Disco D: ${diskVal} livres <span style="margin-left:8px;color:#38bdf8;font-size:10px;">● Atualizado ${nowTimeStr}</span>`;
    }
    if (btnHealRecon) {
        btnHealRecon.style.display = (data.diagnosis && data.diagnosis.status === "SEM_NOVOS_SPOTS") ? "inline-block" : "none";
    }
}

async function refreshFmaLiveData(isBackground = false, forceFirestore = false) {
    if (!fmaLiveCurrentHost) return;
    if (fmaLiveInFlight && isBackground) return;

    const reqHost = fmaLiveCurrentHost;
    const reqHostUp = reqHost.toUpperCase().trim();
    const mySeq = ++fmaLiveRequestSeq;
    fmaLiveInFlight = true;

    const bodyEl = document.getElementById("fmaLiveModalBody");
    const footerEl = document.getElementById("fmaLiveFooterStatus");

    if (!isBackground && bodyEl && !bodyEl.innerHTML.trim()) {
        bodyEl.innerHTML = `
            <div style="text-align: center; padding: 60px 20px; color: #94a3b8;">
                <div style="font-size: 32px; animation: spin 1.5s linear infinite; margin-bottom: 12px;">📡</div>
                <div style="font-size: 15px; font-weight: 700; color: #f8fafc;">Conectando ao Pipeline Live (${escapeHtml(reqHost)})...</div>
                <div style="font-size: 12px; margin-top: 6px;">Lendo telemetria real do Firestore e fma.log coletado do Capture Site</div>
            </div>
        `;
    }

    try {
        const pendingInfo = fmaLivePendingCommands[reqHostUp];
        const params = new URLSearchParams({ lines: "100" });
        if (pendingInfo && pendingInfo.id) params.set("pending_cmd", pendingInfo.id);
        if (forceFirestore) params.set("force", "true");

        const controller = (typeof AbortController !== "undefined") ? new AbortController() : null;
        fmaLiveAbortController = controller;
        const timeoutId = controller ? setTimeout(() => controller.abort(), 12000) : null;

        let res;
        try {
            res = await fetch(`/api/detection/fma-live/${encodeURIComponent(reqHost)}?${params.toString()}`, {
                headers: _fmaAuthHeaders(),
                signal: controller ? controller.signal : undefined,
            });
        } finally {
            if (timeoutId) clearTimeout(timeoutId);
            if (fmaLiveAbortController === controller) fmaLiveAbortController = null;
        }

        // Descarta resposta se o usuário trocou de host ou existe requisição mais nova
        if (mySeq !== fmaLiveRequestSeq || (fmaLiveCurrentHost || "").toUpperCase().trim() !== reqHostUp) {
            return;
        }

        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();

        if (!data.success) {
            if (bodyEl) bodyEl.innerHTML = `<div style="color: #f87171; padding: 24px; text-align: center;">${escapeHtml(data.error || "Erro ao obter telemetria do nó.")}</div>`;
            return;
        }

        // Atualiza rastreamento de comando ReadFmaLog pendente
        if (data.fetched_new_from_host) {
            delete fmaLivePendingCommands[reqHostUp];
            if (typeof showToast === "function") {
                showToast(`✅ Novo snapshot real do fma.log recebido de ${reqHost}!`, "success");
            }
        } else if (data.pending_command && (data.pending_command.status === "pending" || data.pending_command.status === "processing")) {
            const prevStarted = (fmaLivePendingCommands[reqHostUp] && fmaLivePendingCommands[reqHostUp].startedAt) || Date.now();
            fmaLivePendingCommands[reqHostUp] = {
                id: data.pending_command.id,
                status: data.pending_command.status,
                startedAt: prevStarted,
                notice: `Comando ${data.pending_command.id} (${data.pending_command.status}) aguardando ciclo do agente v${data.agent_version || "1.0.21.5"}...`,
            };
        } else if (pendingInfo && (!data.pending_command || data.pending_command.status === "completed" || data.pending_command.status === "failed")) {
            // Expira se ficou > 5 min sem resposta
            if ((Date.now() - (pendingInfo.startedAt || 0)) > 300000 || (data.pending_command && data.pending_command.status === "failed")) {
                delete fmaLivePendingCommands[reqHostUp];
            }
        }

        data.recent_detections = _fmaMergeDetections(data.hostname || reqHost, data.recent_detections || []);
        fmaLiveLastData = data;
        _fmaUpdateHeaderAndFooter(data);
        renderFmaLiveDashboard(data);
        _fmaSyncFetchButtonsState();
    } catch (e) {
        if (e && e.name === "AbortError") return; // Cancelamento intencional ao trocar de host/fechar
        console.warn("[FmaLive] Aviso na sincronização:", e);
        if (footerEl && !isBackground) {
            footerEl.textContent = `Erro na sincronização: ${e.message}`;
        }
    } finally {
        if (mySeq === fmaLiveRequestSeq) {
            fmaLiveInFlight = false;
        }
    }
}
window.refreshFmaLiveData = refreshFmaLiveData;
window.renderFmaLiveDashboard = renderFmaLiveDashboard;

function renderFmaLiveDashboard(data) {
    const bodyEl = document.getElementById("fmaLiveModalBody");
    if (!bodyEl) return;

    const hostKey = String(data.hostname || fmaLiveCurrentHost || "").toUpperCase().trim();
    const diag = data.diagnosis || {};
    const spots = data.spots_status || {};
    const emu = data.emu_status || {};
    const perf = data.engine_performance || {};
    const allDetections = data.recent_detections || [];
    const fresh = _fmaFreshnessBadgeInfo(data);
    const pending = fmaLivePendingCommands[hostKey];

    function _chMatch(detChannel, selectedName) {
        if (!selectedName || selectedName === "ALL") return true;
        const dc = String(detChannel || "").toUpperCase().trim();
        const sc = String(selectedName || "").toUpperCase().trim();
        if (!dc || !sc) return false;
        if (dc === sc || dc.includes(sc) || sc.includes(dc)) return true;
        const dcClean = dc.replace(/[^A-Z0-9]/g, "");
        const scClean = sc.replace(/[^A-Z0-9]/g, "");
        return Boolean(dcClean && scClean && (dcClean.includes(scClean) || scClean.includes(dcClean)));
    }

    const detections = (fmaLiveSelectedChannel === "ALL")
        ? allDetections
        : allDetections.filter(d => _chMatch(d.channel, fmaLiveSelectedChannel));

    const logs = data.raw_logs || [];
    const lastLogTs = data.last_log_timestamp || "";

    function formatDetTimestamp(ts) {
        const s = String(ts || "");
        const m = s.match(/^(\d{4})-(\d{2})-(\d{2})\s+(\d{2}:\d{2}:\d{2})/);
        if (m) return `${m[3]}/${m[2]} ${m[4]}`;
        return s;
    }

    // 1. Monta esqueleto DOM apenas 1x por host (ZERO destruição de input/scroll/botões no auto-refresh!)
    if (fmaLiveRenderedHost !== hostKey || !document.getElementById("fmaLiveLogTerminal")) {
        fmaLiveRenderedHost = hostKey;
        fmaLiveLastLogsSignature = "";
        bodyEl.innerHTML = `
            <div id="fmaDiagSlot"></div>
            <div id="fmaCardsSlot" style="display: grid; grid-template-columns: repeat(4, minmax(180px, 1fr)); gap: 8px;"></div>
            <div id="fmaChannelsSlot" style="background: rgba(15, 23, 42, 0.85); border: 1px solid rgba(56, 189, 248, 0.25); border-radius: 8px; padding: 8px 12px; display: flex; flex-direction: column; gap: 6px;"></div>

            <div style="display: grid; grid-template-columns: 2fr 1fr; gap: 10px;">
                <div style="background: rgba(15, 23, 42, 0.9); border: 1px solid rgba(255, 255, 255, 0.1); border-radius: 8px; padding: 10px 12px; display: flex; flex-direction: column;">
                    <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 5px; flex-wrap: wrap; gap: 6px;">
                        <div style="font-size: 11px; font-weight: 800; color: #4ade80; text-transform: uppercase; display: flex; align-items: center; gap: 6px;">
                            <span>🎯</span> Detecções no Ar (NEW DETECTION — fma.log Real)
                        </div>
                        <div id="fmaDetHeaderChannels" style="display: flex; align-items: center; gap: 5px; flex-wrap: wrap;"></div>
                    </div>
                    <div style="overflow-x: auto; max-height: 155px; overflow-y: auto;">
                        <table style="width: 100%; border-collapse: collapse; font-size: 11.5px; text-align: left;">
                            <thead>
                                <tr style="border-bottom: 1px solid rgba(255, 255, 255, 0.1); color: #94a3b8;">
                                    <th style="padding: 6px 8px;">Horário</th>
                                    <th style="padding: 6px 8px;">Canal</th>
                                    <th style="padding: 6px 8px;">ID / Spot (fma.log)</th>
                                    <th style="padding: 6px 8px;">Duração</th>
                                    <th style="padding: 6px 8px;">ProcTime</th>
                                    <th style="padding: 6px 8px; text-align: right;">Match</th>
                                </tr>
                            </thead>
                            <tbody id="fmaDetTbody"></tbody>
                        </table>
                    </div>
                    <div style="background: rgba(14, 165, 233, 0.08); border-left: 3px solid #38bdf8; border-radius: 4px; padding: 5px 8px; margin-top: 6px; font-size: 10px; color: #cbd5e1; line-height: 1.3;">
                        💡 <strong>NEW DETECTION:</strong> Match acústico real extraído diretamente do <code>fma.log</code> do FastMatchingSvc no Capture Site (zero simulação).
                    </div>
                </div>

                <div id="fmaEmuSlot" style="background: rgba(15, 23, 42, 0.9); border: 1px solid rgba(255, 255, 255, 0.1); border-radius: 8px; padding: 10px 12px; display: flex; flex-direction: column; justify-content: space-between;"></div>
            </div>

            <div style="background: #020617; border: 1px solid rgba(255, 255, 255, 0.12); border-radius: 8px; overflow: hidden; display: flex; flex-direction: column;">
                <div id="fmaPendingBannerSlot"></div>
                <div style="background: #0f172a; padding: 6px 12px; border-bottom: 1px solid rgba(255, 255, 255, 0.08); display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px;">
                    <div id="fmaTermHeaderSlot" style="font-size: 11px; font-weight: 700; color: #cbd5e1; display: flex; align-items: center; gap: 8px; font-family: monospace; flex-wrap: wrap;"></div>
                    <div style="display: flex; align-items: center; gap: 10px;">
                        <input type="text" id="fmaLiveLogFilter" placeholder="Filtrar log (ex: NEW DETECTION, SearchStats)..." value="${escapeHtml(fmaLiveLogSearchKw)}" oninput="onFmaLiveFilterChange(this.value)" style="background: #1e293b; color: #fff; border: 1px solid rgba(255, 255, 255, 0.15); padding: 3px 8px; border-radius: 4px; font-size: 11px; outline: none; width: 240px;">
                        <label style="font-size: 10.5px; color: #94a3b8; display: inline-flex; align-items: center; gap: 4px; cursor: pointer;">
                            <input type="checkbox" id="fmaLiveAutoScrollCheckbox" ${fmaLiveAutoScroll ? "checked" : ""} onchange="fmaLiveAutoScroll = this.checked"> Auto-scroll
                        </label>
                    </div>
                </div>
                <div id="fmaLiveLogTerminal" style="font-family: Consolas, 'Courier New', monospace; font-size: 11px; line-height: 1.45; color: #e2e8f0; padding: 8px 12px; height: 140px; overflow-y: auto; background: #00040f;"></div>
            </div>
        `;

        const termInit = document.getElementById("fmaLiveLogTerminal");
        if (termInit) {
            termInit.onscroll = function () {
                const distFromBottom = termInit.scrollHeight - termInit.scrollTop - termInit.clientHeight;
                if (distFromBottom > 35 && fmaLiveAutoScroll) {
                    const toggle = document.getElementById("fmaLiveAutoScrollCheckbox");
                    if (toggle) toggle.checked = false;
                    fmaLiveAutoScroll = false;
                }
            };
        }
    }

    // 2. Patch incremental — Barra de Diagnóstico
    const diagBorder = diag.color === "green" ? "rgba(34, 197, 94, 0.4)" : (diag.color === "yellow" ? "rgba(234, 179, 8, 0.4)" : "rgba(239, 68, 68, 0.4)");
    const diagBg = diag.color === "green" ? "rgba(34, 197, 94, 0.1)" : (diag.color === "yellow" ? "rgba(234, 179, 8, 0.1)" : "rgba(239, 68, 68, 0.1)");
    const diagBadgeCol = diag.color === "green" ? "#4ade80" : (diag.color === "yellow" ? "#facc15" : "#f87171");
    const diagSlot = document.getElementById("fmaDiagSlot");
    if (diagSlot) {
        diagSlot.innerHTML = `
            <div style="background: ${diagBg}; border: 1px solid ${diagBorder}; border-left: 5px solid ${diagBadgeCol}; border-radius: 8px; padding: 7px 14px; display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px;">
                <div>
                    <div style="font-size: 12px; font-weight: 800; color: ${diagBadgeCol}; text-transform: uppercase; display: flex; align-items: center; gap: 6px;">
                        <span>${diag.color === "green" ? "✅" : (diag.color === "yellow" ? "⚠️" : "🚨")}</span>
                        ${escapeHtml(diag.title || "Status do Pipeline")}
                    </div>
                    <div style="font-size: 11px; color: #cbd5e1; margin-top: 1px;">${escapeHtml(diag.description || "")}</div>
                </div>
                <div style="text-align: right; display: flex; flex-direction: column; align-items: flex-end; gap: 4px;">
                    <div style="font-size: 9.5px; color: #94a3b8; font-weight: 700; text-transform: uppercase;">Ação Recomendada:</div>
                    <div style="font-size: 11px; color: #f8fafc; font-weight: 700; max-width: 380px;">${escapeHtml(diag.recommended_action || "Nenhuma intervenção necessária.")}</div>
                    <button onclick="openFmaLiveAiDiagnosis()" style="background: linear-gradient(135deg, #7c3aed, #6d28d9); color: #fff; border: 1px solid rgba(192, 132, 252, 0.4); padding: 3px 10px; border-radius: 5px; font-size: 10.5px; font-weight: 700; cursor: pointer; display: inline-flex; align-items: center; gap: 5px; margin-top: 2px;">
                        <span>🤖</span> Diagnóstico IA &amp; Plano de Ação
                    </button>
                </div>
            </div>
        `;
    }

    // 3. Patch incremental — 4 Cards Analíticos
    const cardsSlot = document.getElementById("fmaCardsSlot");
    if (cardsSlot) {
        const showReconSuffix = !spots.is_ram_partial && !spots.is_synchronized && spots.recon_count !== null && spots.recon_count !== undefined;
        cardsSlot.innerHTML = `
            <div style="background: rgba(15, 23, 42, 0.85); border: 1px solid rgba(255, 255, 255, 0.1); border-radius: 8px; padding: 8px 10px;">
                <div style="font-size: 9.5px; font-weight: 800; color: #94a3b8; text-transform: uppercase;">Motor de Detecção C++</div>
                <div style="font-size: 15px; font-weight: 800; color: ${perf.is_running ? "#4ade80" : "#f87171"}; margin-top: 2px; display: flex; align-items: center; gap: 5px;">
                    <span>${perf.is_running ? "🟢" : "🔴"}</span> ${perf.is_running ? "FastMatching" : "Parado"}
                </div>
                <div style="font-size: 10.5px; color: #94a3b8; margin-top: 2px;">
                    Status: <strong style="color: #f8fafc;">${escapeHtml(perf.status_text || "Desconhecido")}</strong> • CPU: ${escapeHtml(perf.host_cpu || "N/A")}
                </div>
            </div>

            <div style="background: rgba(15, 23, 42, 0.85); border: 1px solid ${spots.loaded ? "rgba(56, 189, 248, 0.4)" : "rgba(239, 68, 68, 0.4)"}; border-radius: 8px; padding: 8px 10px;">
                <div style="display: flex; justify-content: space-between; align-items: center; gap: 4px;">
                    <div style="font-size: 9.5px; font-weight: 800; color: #38bdf8; text-transform: uppercase; white-space: nowrap;">Catálogo SGG (RAM)</div>
                    <span style="font-size: 8.5px; background: rgba(56, 189, 248, 0.15); color: #38bdf8; padding: 1px 5px; border-radius: 4px; font-weight: 700;">Biblioteca</span>
                </div>
                <div style="font-size: 15px; font-weight: 800; color: #f8fafc; margin-top: 2px;">
                    ${spots.total_spots_loaded !== null && spots.total_spots_loaded !== undefined ? `${(Number(spots.total_spots_loaded) || 0).toLocaleString("pt-BR")} <span style="font-size: 10.5px; color: #94a3b8; font-weight: 600;">spots</span>` : (spots.loaded ? `<span style="font-size: 13px; color: #4ade80;">Ativo em Memória</span>` : `<span style="font-size: 13px; color: #f87171;">Não Carregado</span>`)}
                </div>
                <div style="font-size: 10.5px; color: ${spots.status_color === "green" ? "#4ade80" : (spots.status_color === "yellow" ? "#facc15" : "#f87171")}; margin-top: 2px; font-weight: 700;">
                    ${escapeHtml(spots.status_label || "Aguardando")} ${showReconSuffix ? `(recon=${spots.recon_count})` : ""}
                </div>
            </div>

            <div style="background: rgba(15, 23, 42, 0.85); border: 1px solid ${emu.flow_color === "green" ? "rgba(34, 197, 94, 0.3)" : "rgba(239, 68, 68, 0.3)"}; border-radius: 8px; padding: 8px 10px;">
                <div style="font-size: 9.5px; font-weight: 800; color: #facc15; text-transform: uppercase;">Geração de .EMU (1 min)</div>
                <div style="font-size: 15px; font-weight: 800; color: #f8fafc; margin-top: 2px;">
                    ${emu.generation_rate_cpm !== null && emu.generation_rate_cpm !== undefined ? `${Number(emu.generation_rate_cpm).toFixed(0)} <span style="font-size: 11px; color: #94a3b8; font-weight: 600;">arquivos .emu</span>` : (emu.flow_status === "FLOWING" ? `<span style="font-size: 13px; color: #4ade80;">Atria em Gravação</span>` : `<span style="font-size: 13px; color: #f87171;">Parado</span>`)}
                </div>
                <div style="font-size: 10.5px; color: ${emu.flow_color === "green" ? "#4ade80" : "#f87171"}; margin-top: 2px; font-weight: 700;">
                    ${escapeHtml(emu.flow_label || "Sem dados")}
                </div>
            </div>

            <div style="background: rgba(15, 23, 42, 0.85); border: 1px solid rgba(255, 255, 255, 0.1); border-radius: 8px; padding: 8px 10px;">
                <div style="font-size: 9.5px; font-weight: 800; color: #c084fc; text-transform: uppercase;">Varredura &amp; Memória</div>
                <div style="font-size: 15px; font-weight: 800; color: #f8fafc; margin-top: 2px;">
                    ${perf.proc_time_ms_avg !== null && perf.proc_time_ms_avg !== undefined ? `${perf.proc_time_ms_avg} ms <span style="font-size: 11px; color: #94a3b8; font-weight: 600;">ProcTime</span>` : (perf.search_time_ms != null ? `${perf.search_time_ms} ms <span style="font-size: 11px; color: #94a3b8; font-weight: 600;">Search</span>` : `<span style="font-size: 13px; color: #38bdf8;">Em Execução</span>`)}
                </div>
                <div style="font-size: 10.5px; color: #94a3b8; margin-top: 2px;">
                    RAM: <strong style="color: #38bdf8;">${perf.ram_working_set_mb || 0} MB</strong> • Fingers: ${perf.num_fingers !== null && perf.num_fingers !== undefined ? Number(perf.num_fingers).toLocaleString("pt-BR") : "N/A (Aguardando fma.log)"}
                </div>
            </div>
        `;
    }

    // 4. Patch incremental — Canais da Praça + Canais Detectados no fma.log (alinhamento 100%!)
    const chSlot = document.getElementById("fmaChannelsSlot");
    if (chSlot) {
        const baseChannels = (data.channels_detail && data.channels_detail.length > 0)
            ? data.channels_detail
            : (data.monitored_channels || []).map((ch, idx) => ({ name: ch, full_name: ch, prog: idx + 1 }));
        const extraDetectedChannels = (data.detected_channels || []).filter(dch => {
            return !baseChannels.some(bc => _chMatch(dch, bc.name || bc));
        });

        chSlot.innerHTML = `
            <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 6px;">
                <div style="font-size: 11px; font-weight: 800; color: #38bdf8; text-transform: uppercase; display: flex; align-items: center; gap: 6px;">
                    <span>📡</span> Emissoras &amp; Canais Monitorados (${escapeHtml(fmaLiveCurrentPraca)})
                </div>
                <div style="font-size: 10px; color: #94a3b8;">
                    Total de <strong>${baseChannels.length} canais</strong> na praça${extraDetectedChannels.length ? ` • <strong>${extraDetectedChannels.length} ID(s) MediaDNA no fma.log</strong>` : ""}
                </div>
            </div>
            <div style="display: flex; gap: 8px; flex-wrap: wrap;">
                <div onclick="filterDetectionsByChannel('ALL')" style="cursor: pointer; border-radius: 7px; padding: 6px 10px; display: flex; align-items: center; gap: 8px; min-width: 145px; ${fmaLiveSelectedChannel === "ALL" ? "border: 2px solid #38bdf8; background: rgba(14, 165, 233, 0.25);" : "border: 1px solid rgba(255, 255, 255, 0.12); background: rgba(30, 41, 59, 0.7);"}">
                    <div style="width: 26px; height: 26px; border-radius: 5px; background: rgba(56, 189, 248, 0.2); display: flex; align-items: center; justify-content: center; font-size: 13px;">🌐</div>
                    <div>
                        <div style="font-size: 11px; font-weight: 800; color: #38bdf8; display: flex; align-items: center; gap: 4px;">
                            TODOS <span style="font-size: 9px; background: #0284c7; color: #fff; padding: 1px 5px; border-radius: 3px;">${allDetections.length}</span>
                        </div>
                        <div style="font-size: 9.5px; color: #38bdf8; font-weight: 700;">● Exibir Tudo</div>
                    </div>
                </div>
                ${baseChannels.map(ch => {
                    const cNameUpper = String(ch.name || ch).toUpperCase();
                    const isSelected = fmaLiveSelectedChannel === cNameUpper;
                    const detCount = allDetections.filter(d => _chMatch(d.channel, cNameUpper)).length;
                    return `
                        <div onclick="filterDetectionsByChannel('${escapeHtml(cNameUpper)}')" style="cursor: pointer; border-radius: 7px; padding: 6px 10px; display: flex; align-items: center; gap: 8px; min-width: 135px; ${isSelected ? "border: 2px solid #4ade80; background: rgba(34, 197, 94, 0.22);" : "border: 1px solid rgba(255, 255, 255, 0.12); background: rgba(30, 41, 59, 0.7);"}">
                            <div style="width: 26px; height: 26px; border-radius: 5px; background: rgba(14, 165, 233, 0.2); display: flex; align-items: center; justify-content: center; font-size: 13px;">📺</div>
                            <div>
                                <div style="font-size: 11px; font-weight: 800; color: #f8fafc; display: flex; align-items: center; gap: 4px;">
                                    ${escapeHtml(ch.name || ch)}
                                    ${detCount > 0 ? `<span style="font-size: 9px; background: rgba(34, 197, 94, 0.3); color: #4ade80; padding: 1px 5px; border-radius: 3px;">${detCount}</span>` : ""}
                                </div>
                                <div style="font-size: 9.5px; color: ${isSelected ? "#4ade80" : "#86efac"}; font-weight: 700;">● Prog ${ch.prog || 1}</div>
                            </div>
                        </div>
                    `;
                }).join("")}
                ${extraDetectedChannels.map(dch => {
                    const cUpper = String(dch).toUpperCase();
                    const isSelected = fmaLiveSelectedChannel === cUpper;
                    const detCount = allDetections.filter(d => _chMatch(d.channel, cUpper)).length;
                    return `
                        <div onclick="filterDetectionsByChannel('${escapeHtml(cUpper)}')" style="cursor: pointer; border-radius: 7px; padding: 6px 10px; display: flex; align-items: center; gap: 8px; min-width: 135px; ${isSelected ? "border: 2px solid #4ade80; background: rgba(34, 197, 94, 0.25);" : "border: 1px solid rgba(74, 222, 128, 0.35); background: rgba(15, 23, 42, 0.85);"}">
                            <div style="width: 26px; height: 26px; border-radius: 5px; background: rgba(34, 197, 94, 0.2); display: flex; align-items: center; justify-content: center; font-size: 13px;">🎯</div>
                            <div>
                                <div style="font-size: 11px; font-weight: 800; color: #4ade80; display: flex; align-items: center; gap: 4px;">
                                    ${escapeHtml(dch)}
                                    <span style="font-size: 9px; background: #16a34a; color: #fff; padding: 1px 5px; border-radius: 3px;">${detCount} det</span>
                                </div>
                                <div style="font-size: 9.5px; color: #86efac; font-weight: 700;">● ID no fma.log</div>
                            </div>
                        </div>
                    `;
                }).join("")}
            </div>
        `;
    }

    // 5. Patch incremental — Tabela de Detecções
    const hdrChEl = document.getElementById("fmaDetHeaderChannels");
    if (hdrChEl) {
        hdrChEl.innerHTML = `<span style="font-size: 9.5px; color: #94a3b8; font-weight: 600;">Canais:</span>` +
            ((data.monitored_channels && data.monitored_channels.length > 0)
                ? data.monitored_channels.map(ch => `<span style="background: rgba(14, 165, 233, 0.18); color: #38bdf8; border: 1px solid rgba(56, 189, 248, 0.35); font-size: 9px; font-weight: 700; padding: 1px 5px; border-radius: 4px;">${escapeHtml(ch)}</span>`).join("")
                : `<span style="color: #64748b; font-size: 9.5px;">Padrão</span>`);
    }

    const detTbody = document.getElementById("fmaDetTbody");
    if (detTbody) {
        detTbody.innerHTML = detections.length === 0 ? `
            <tr>
                <td colspan="6" style="text-align: center; padding: 18px 14px; color: #94a3b8;">
                    <div style="font-size: 20px; margin-bottom: 5px;">📡</div>
                    <div style="font-weight: 700; color: #f1f5f9; font-size: 12px;">
                        ${fmaLiveSelectedChannel !== "ALL" && allDetections.length > 0
                            ? `Nenhuma detecção para ${escapeHtml(fmaLiveSelectedChannel)} (existem ${allDetections.length} em outros IDs)`
                            : (data.is_live_disk ? "Nenhuma linha NEW DETECTION no trecho coletado do fma.log" : "Aguardando leitura real do fma.log deste Capture Site")}
                    </div>
                    <div style="font-size: 11px; color: #94a3b8; margin-top: 4px; max-width: 520px; margin-left: auto; margin-right: auto; line-height: 1.4;">
                        ${data.is_live_disk
                            ? "Clique em 'Ler fma.log Real do CS' para varrer as últimas 2.500 linhas do disco físico e trazer novas detecções."
                            : `O agente v${escapeHtml(data.agent_version || "1.0.21.5")} de ${escapeHtml(data.hostname)} reporta status/RAM em tempo real e envia o fma.log sob demanda.`}
                    </div>
                    <button type="button" id="btnFetchRealFmaLog" class="btn-fetch-real-fma" onclick="fetchRealFmaLogFromHost('${escapeHtml(data.hostname)}')" style="margin-top: 9px; background: linear-gradient(135deg, #0284c7, #2563eb); color: #fff; border: 1px solid rgba(56, 189, 248, 0.5); padding: 6px 14px; border-radius: 6px; font-size: 11px; font-weight: 700; cursor: pointer;">
                        <span>📡</span> Ler fma.log Real do CS
                    </button>
                    ${fmaLiveSelectedChannel !== "ALL" ? `<div style="margin-top: 7px; font-size: 10.5px; color: #38bdf8; font-weight: 700; cursor: pointer;" onclick="filterDetectionsByChannel('ALL')">↩ Limpar filtro (${escapeHtml(fmaLiveSelectedChannel)}) e mostrar todas (${allDetections.length})</div>` : ""}
                </td>
            </tr>
        ` : detections.map(d => `
            <tr style="border-bottom: 1px solid rgba(255, 255, 255, 0.05);">
                <td style="padding: 6px 8px; font-family: monospace; color: #cbd5e1; white-space: nowrap;">${escapeHtml(formatDetTimestamp(d.timestamp))}</td>
                <td style="padding: 6px 8px; font-weight: 700; color: #38bdf8; white-space: nowrap;">${escapeHtml(d.channel)}</td>
                <td style="padding: 6px 8px;">
                    <div style="display: flex; align-items: center; gap: 6px; flex-wrap: wrap;">
                        <span style="font-weight: 800; color: #38bdf8; font-family: monospace; font-size: 12px;">#${escapeHtml(d.spot_id)}</span>
                        <span class="badge" style="background: rgba(14, 165, 233, 0.15); color: #38bdf8; border: 1px solid rgba(56, 189, 248, 0.35); font-size: 9px; padding: 1px 4px;">FMA.LOG REAL</span>
                    </div>
                    <div style="font-size: 11px; color: #cbd5e1; max-width: 340px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;" title="${escapeHtml(d.spot_name)}">${escapeHtml(d.spot_name)}</div>
                </td>
                <td style="padding: 6px 8px; color: #cbd5e1;">${d.duration_sec}s</td>
                <td style="padding: 6px 8px; font-family: monospace; color: ${d.proc_time_ms != null ? (d.proc_time_ms < 50 ? "#4ade80" : "#facc15") : "#64748b"};">${d.proc_time_ms != null ? `${d.proc_time_ms}ms` : "N/A"}</td>
                <td style="padding: 6px 8px; text-align: right; white-space: nowrap;">
                    <span class="badge" style="background: ${d.badge_color}22; color: ${d.badge_color}; border: 1px solid ${d.badge_color}66; font-size: 10px; font-weight: 800; padding: 2px 6px;">
                        ${d.confidence_score != null ? `${Number(d.confidence_score).toFixed(1)}%` : (d.bin_emu ? escapeHtml(d.bin_emu) : "CONFIRMED")}
                    </span>
                </td>
            </tr>
        `).join("");
    }

    // 6. Patch incremental — Painel EMU (remoto via agente)
    const emuSlot = document.getElementById("fmaEmuSlot");
    if (emuSlot) {
        emuSlot.innerHTML = `
            <div>
                <div style="font-size: 11px; font-weight: 800; color: #f8fafc; text-transform: uppercase; margin-bottom: 6px; display: flex; align-items: center; gap: 6px;">
                    <span>📦</span> Pipeline EMU (D:\\MediaDNA_V2\\Data\\emu)
                </div>
                <div style="display: flex; flex-direction: column; gap: 5px; font-size: 11px;">
                    <div style="background: rgba(0, 0, 0, 0.3); padding: 6px 8px; border-radius: 5px;">
                        <div style="color: #94a3b8; font-size: 9.5px; text-transform: uppercase;">Último .EMU Gravado no CS</div>
                        <div style="color: #38bdf8; font-weight: 700; font-family: monospace; margin-top: 1px; word-break: break-all;">
                            ${emu.last_emu_file ? escapeHtml(emu.last_emu_file) : `<span style="color: #94a3b8; font-weight: 400; font-family: sans-serif;">Coletado sob demanda ao ler o CS</span>`}
                        </div>
                        <div style="color: #64748b; font-size: 9.5px;">${emu.last_emu_timestamp ? `Gravado em: ${escapeHtml(formatDetTimestamp(emu.last_emu_timestamp))}` : `(Clique em "Ler fma.log Real do CS" para ler pasta .emu)`}</div>
                    </div>
                    <div style="background: rgba(0, 0, 0, 0.3); padding: 6px 8px; border-radius: 5px;">
                        <div style="color: #94a3b8; font-size: 9.5px; text-transform: uppercase;">Canais Emitindo .EMU</div>
                        <div style="color: #fff; font-weight: 700;">${emu.active_channels} canais simultâneos (1 min/bloco)</div>
                    </div>
                    <div style="background: rgba(0, 0, 0, 0.3); padding: 6px 8px; border-radius: 5px;">
                        <div style="color: #94a3b8; font-size: 9.5px; text-transform: uppercase;">Disco D:</div>
                        <div style="color: #4ade80; font-weight: 700;">${escapeHtml(emu.free_disk_gb)} Livres (Buffer Seguro)</div>
                    </div>
                </div>
            </div>
        `;
    }

    // 7. Patch incremental — Banner de comando pendente + Header do Terminal + Linhas (preservando scroll!)
    const bannerSlot = document.getElementById("fmaPendingBannerSlot");
    if (bannerSlot) {
        if (pending && (pending.status === "pending" || pending.status === "processing")) {
            const elapsed = Math.max(0, Math.round((Date.now() - (pending.startedAt || Date.now())) / 1000));
            bannerSlot.innerHTML = `
                <div style="background: rgba(14, 165, 233, 0.16); border-bottom: 1px solid rgba(56, 189, 248, 0.45); padding: 6px 12px; font-size: 11px; color: #7dd3fc; display: flex; justify-content: space-between; align-items: center; gap: 8px;">
                    <span>⏳ <b>Coleta em andamento (${escapeHtml(pending.id)} — ${escapeHtml(pending.status)}):</b> aguardando ciclo do agente v${escapeHtml(data.agent_version || "1.0.21.5")} (${elapsed}s decorridos). Atualização automática ao concluir.</span>
                </div>
            `;
        } else if (data.fetch_notice) {
            bannerSlot.innerHTML = `
                <div style="background: rgba(14, 165, 233, 0.14); border-bottom: 1px solid rgba(56, 189, 248, 0.35); padding: 6px 12px; font-size: 11px; color: #38bdf8;">
                    📡 ${escapeHtml(data.fetch_notice)}
                </div>
            `;
        } else {
            bannerSlot.innerHTML = "";
        }
    }

    const termHdr = document.getElementById("fmaTermHeaderSlot");
    if (termHdr) {
        termHdr.innerHTML = `
            <span style="color: ${fresh.color};">$</span>
            <span>${data.is_live_disk ? `fma.log Real (${logs.length} linhas)` : `Sem fma.log coletado`}</span>
            <span style="font-size: 9.5px; background: ${fresh.bg}; color: ${fresh.color}; border: 1px solid ${fresh.border}; padding: 1px 6px; border-radius: 3px; font-weight: 700;">${escapeHtml(fresh.label)}</span>
            <button type="button" class="btn-fetch-real-fma" onclick="fetchRealFmaLogFromHost('${escapeHtml(data.hostname)}')" style="background: linear-gradient(135deg, #0284c7, #2563eb); color: #fff; border: 1px solid rgba(56, 189, 248, 0.5); padding: 2px 9px; border-radius: 4px; font-size: 10px; font-weight: 700; cursor: pointer; display: inline-flex; align-items: center; gap: 4px;">
                <span>📡</span> Ler fma.log Real do CS
            </button>
            ${lastLogTs ? `<span style="font-size: 10px; color: #94a3b8; font-weight: 400; font-family: sans-serif;">• Última linha: <b style="color: #f8fafc;">${escapeHtml(formatDetTimestamp(lastLogTs))}</b></span>` : ""}
        `;
    }

    // Só reescreve o terminal se o conteúdo de logs mudou (preserva scroll manual do operador!)
    const term = document.getElementById("fmaLiveLogTerminal");
    if (term) {
        const logsSig = `${logs.length}|${logs[0] || ""}|${logs[logs.length - 1] || ""}|${fmaLiveLogSearchKw}`;
        if (logsSig !== fmaLiveLastLogsSignature) {
            const prevScrollTop = term.scrollTop;
            fmaLiveLastLogsSignature = logsSig;
            term.innerHTML = logs.length > 0 ? renderFmaLogLines(logs, fmaLiveLogSearchKw) : `
                <div style="color: #94a3b8; padding: 18px 10px; text-align: center; font-family: sans-serif;">
                    <div style="font-size: 20px; margin-bottom: 5px;">📡</div>
                    <div style="font-weight: 700; color: #f8fafc; font-size: 12px;">Arquivo fma.log no disco físico do Capture Site</div>
                    <div style="font-size: 11px; color: #94a3b8; margin-top: 4px; max-width: 500px; margin-left: auto; margin-right: auto; line-height: 1.4;">
                        Clique em <b>"Ler fma.log Real do CS"</b> para coletar as últimas 2.500 linhas (detecções, SearchStats e pasta .emu) diretamente deste host.
                    </div>
                </div>
            `;
            if (fmaLiveAutoScroll) {
                requestAnimationFrame(() => { term.scrollTop = term.scrollHeight; });
            } else {
                term.scrollTop = prevScrollTop;
            }
        }
    }

    _fmaSyncFetchButtonsState();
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

