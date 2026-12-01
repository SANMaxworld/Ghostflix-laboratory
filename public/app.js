/**
 * GhostFlix Universal Hybrid Laboratory Controller
 * Supports GhostFlix + VidBolt 6-Server Architecture:
 * - Orion (img.rousav.tech Multi-Audio HLS)
 * - Dracula (proxy.vidbolt.xyz Multi-Audio HLS)
 * - Luna (stream.vidbolt.xyz Adaptive HLS)
 * - Quantum / Vega (proxy.vidbolt.xyz HLS)
 * - Callisto (macdn.hakunaymatata.com Direct MP4 with HEVC vs H.264 filtering)
 */

document.addEventListener('DOMContentLoaded', () => {
    const p = 'gf-';
    const defaultReferer = 'https://vidbolt.st/';
    const labName = 'GhostFlix';

    const el = (id) => document.getElementById(p + id);

    const state = {
        traffic: [],
        currentFilter: 'all',
        mediaStreams: [],
        activeStreamUrl: null,
        activeStreamMeta: null,
        activeReferer: defaultReferer,
        hls: null,
        audioContext: null,
        audioAnalyser: null,
        audioSourceNode: null,
        audioMeterAnimFrame: null,
        videoFragsCount: 0,
        audioFragsCount: 0,
        _fallbackAttempted: false,
        hevcCheckTimer: null
    };

    // DOM Elements
    const statusDot = el('statusDot');
    const statusText = el('statusText');
    const cookieCount = el('cookieCount');
    const clearSessionBtn = el('clearSessionBtn');
    const topResetDashboardBtn = el('topResetDashboardBtn');

    const fetchForm = el('fetchForm');
    const targetUrlInput = el('targetUrl');
    const serverSelect = el('serverSelect');
    const headedCheck = el('headedCheck');
    const autoMediaCheck = el('autoMediaCheck');
    const probeFallbackCheck = el('probeFallbackCheck');
    const fetchBtn = el('fetchBtn');
    const resetDashboardBtn = el('resetDashboardBtn');
    const activeUrlDisplay = el('activeUrlDisplay');

    const mediaStreamCount = el('mediaStreamCount');
    const mediaList = el('mediaList');
    const mp4MatrixCard = el('mp4MatrixCard');
    const mp4MatrixSummary = el('mp4MatrixSummary');
    const mp4LangPills = el('mp4LangPills');
    const mp4QualityChips = el('mp4QualityChips');
    const mp4SelectedLangLabel = el('mp4SelectedLangLabel');
    const copyMp4MatrixBtn = el('copyMp4MatrixBtn');

    const labStreamUrlInput = el('labStreamUrl');
    const loadLabStreamBtn = el('loadLabStreamBtn');
    const copyActiveStreamBtn = el('copyActiveStreamBtn');
    const analyzeManifestBtn = el('analyzeManifestBtn');
    const useProxyToggle = el('useProxyToggle');
    const labVideo = el('labVideo');
    const playerOverlay = el('playerOverlay');
    const playerSpinner = el('playerSpinner');
    const overlayMsg = el('overlayMsg');

    const qualitySelect = el('qualitySelect');
    const audioSelect = el('audioSelect');
    const subtitleSelect = el('subtitleSelect');

    const protoQualityBadge = el('protoQualityBadge');
    const protoQualityList = el('protoQualityList');
    const protoQualityLinkRow = el('protoQualityLinkRow');
    const protoQualityLinkInput = el('protoQualityLinkInput');
    const copyQualityLinkBtn = el('copyQualityLinkBtn');

    const protoAudioBadge = el('protoAudioBadge');
    const protoAudioList = el('protoAudioList');
    const protoAudioLinkRow = el('protoAudioLinkRow');
    const protoAudioLinkInput = el('protoAudioLinkInput');
    const copyAudioLinkBtn = el('copyAudioLinkBtn');

    const protoSyncStatus = el('protoSyncStatus');
    const protoDriftMs = el('protoDriftMs');
    const protoTimeReadout = el('protoTimeReadout');

    const diagPlaylistDetected = el('diagPlaylistDetected');
    const diagPlaylistLoaded = el('diagPlaylistLoaded');
    const diagManifestParsed = el('diagManifestParsed');
    const diagVideoVariants = el('diagVideoVariants');
    const diagAudioTracks = el('diagAudioTracks');
    const diagVideoFrags = el('diagVideoFrags');
    const diagAudioFrags = el('diagAudioFrags');
    const diagVideoDecoding = el('diagVideoDecoding');
    const diagAudioOutput = el('diagAudioOutput');
    const diagOverallStatus = el('diagOverallStatus');
    const audioLevelDb = el('audioLevelDb');
    const meterFill = el('meterFill');

    const trafficTableBody = el('trafficTableBody');
    const trafficFilterPills = el('trafficFilterPills');
    const countAll = el('countAll');
    const countMedia = el('countMedia');
    const countBlob = el('countBlob');
    const countXhr = el('countXhr');

    const consoleBox = el('consoleBox');
    const clearLogsBtn = el('clearLogsBtn');

    function isDirectVideo(url, streamMeta = null) {
        if (!url) return false;
        if (streamMeta && streamMeta.kind === 'hls') return false;
        if (streamMeta && streamMeta.kind === 'mp4') return true;
        const u = url.toLowerCase();
        if (u.includes('.m3u8') || u.includes('proxy.vidbolt.xyz/m/') || u.includes('stream.vidbolt.xyz/v/') || u.includes('rousav.tech/media/')) {
            return false;
        }
        return u.includes('hakunaymatata.com') || (u.includes('.mp4') && !u.includes('proxy.vidbolt.xyz/s/')) || u.includes('.mkv') || u.includes('.webm');
    }

    function isHevcStream(s) {
        if (!s) return false;
        if (s.hevc === true) return true;
        const u = (s.url || '').toLowerCase();
        const lbl = (s.label || '').toLowerCase();
        return u.includes('/resource/h265/') || lbl.includes('hevc') || lbl.includes('h265');
    }

    function formatDuration(sec) {
        if (isNaN(sec) || !isFinite(sec)) return '00:00.000';
        const m = Math.floor(sec / 60);
        const s = Math.floor(sec % 60);
        const ms = Math.floor((sec % 1) * 1000);
        return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(ms).padStart(3, '0')}`;
    }

    function setDiagState(element, stateType, text) {
        if (!element) return;
        element.className = 'diag-item ' + stateType;
        const val = element.querySelector('.diag-val');
        if (val) val.textContent = text;
    }

    function resetDiagnostics() {
        setDiagState(diagPlaylistDetected, '', 'No');
        setDiagState(diagPlaylistLoaded, '', 'No');
        setDiagState(diagManifestParsed, '', 'No');
        setDiagState(diagVideoVariants, '', '0');
        setDiagState(diagAudioTracks, '', '0');
        setDiagState(diagVideoFrags, '', '0 loaded');
        setDiagState(diagAudioFrags, '', '0 loaded');
        setDiagState(diagVideoDecoding, '', 'Waiting...');
        setDiagState(diagAudioOutput, '', 'Inactive');
        setDiagState(diagOverallStatus, '', 'IDLE');

        state.videoFragsCount = 0;
        state.audioFragsCount = 0;
        if (state.hevcCheckTimer) {
            clearTimeout(state.hevcCheckTimer);
            state.hevcCheckTimer = null;
        }

        if (meterFill) meterFill.style.width = '0%';
        if (audioLevelDb) audioLevelDb.textContent = 'Mute / No Audio';
        if (protoSyncStatus) {
            protoSyncStatus.className = 'sync-status in-sync';
            protoSyncStatus.textContent = 'Ready';
        }
        if (protoDriftMs) protoDriftMs.textContent = '(0x0 frame check)';
        if (protoTimeReadout) protoTimeReadout.textContent = '00:00.000 / 00:00.000';
    }

    function logConsole(message, level = 'info') {
        if (!consoleBox) return;
        const line = document.createElement('div');
        line.className = 'log-line';
        const ts = new Date().toLocaleTimeString();
        line.textContent = `[${ts}] [${labName}] ${message}`;
        if (level === 'error') line.style.color = '#ef4444';
        if (level === 'success') line.style.color = '#22c55e';
        if (level === 'warn') line.style.color = '#eab308';
        consoleBox.appendChild(line);
        consoleBox.scrollTop = consoleBox.scrollHeight;
    }

    function unlockAudio() {
        if (state.audioContext && state.audioContext.state === 'suspended') {
            state.audioContext.resume().catch(() => {});
        }
    }

    function initWebAudioMeter() {
        if (!labVideo) return;
        try {
            const AudioCtx = window.AudioContext || window.webkitAudioContext;
            if (!AudioCtx) return;

            if (!state.audioContext) state.audioContext = new AudioCtx();
            if (state.audioContext.state === 'suspended') state.audioContext.resume().catch(() => {});

            if (!state.audioAnalyser) {
                state.audioAnalyser = state.audioContext.createAnalyser();
                state.audioAnalyser.fftSize = 256;
                state.audioAnalyser.smoothingTimeConstant = 0.8;
            }

            if (!state.audioSourceNode) {
                try {
                    state.audioSourceNode = state.audioContext.createMediaElementSource(labVideo);
                    state.audioSourceNode.connect(state.audioAnalyser);
                    state.audioAnalyser.connect(state.audioContext.destination);
                } catch (_) {}
            }

            if (state.audioMeterAnimFrame) cancelAnimationFrame(state.audioMeterAnimFrame);

            const dataArray = new Uint8Array(state.audioAnalyser.frequencyBinCount);
            function updateMeter() {
                if (!labVideo || labVideo.paused || labVideo.ended) {
                    if (meterFill) meterFill.style.width = '0%';
                    if (audioLevelDb) audioLevelDb.textContent = 'Mute / Paused';
                    return;
                }

                state.audioAnalyser.getByteFrequencyData(dataArray);
                let sum = 0;
                for (let i = 0; i < dataArray.length; i++) sum += dataArray[i];
                const pct = Math.min(100, Math.round(((sum / dataArray.length) / 128) * 100));

                if (meterFill) {
                    meterFill.style.width = pct + '%';
                    meterFill.style.background = pct > 75
                        ? 'linear-gradient(90deg, #22c55e, #eab308, #ef4444)'
                        : (pct > 40 ? 'linear-gradient(90deg, #22c55e, #eab308)' : '#22c55e');
                }

                if (audioLevelDb) {
                    if (pct > 2) {
                        const dbEstimate = Math.round((pct / 100) * 40 - 40);
                        audioLevelDb.textContent = `${dbEstimate} dBFS (Audible Signal Active)`;
                        setDiagState(diagAudioOutput, 'pass', `Active (${pct}% Signal)`);
                    } else {
                        audioLevelDb.textContent = 'Low Signal / Quiet Passage';
                    }
                }
                state.audioMeterAnimFrame = requestAnimationFrame(updateMeter);
            }
            state.audioMeterAnimFrame = requestAnimationFrame(updateMeter);
        } catch (_) {}
    }

    if (labVideo) {
        labVideo.ontimeupdate = () => {
            if (protoTimeReadout) {
                protoTimeReadout.textContent = `${formatDuration(labVideo.currentTime)} / ${formatDuration(labVideo.duration)}`;
            }
            if (protoDriftMs && labVideo.videoWidth > 0) {
                protoDriftMs.textContent = `(${labVideo.videoWidth}x${labVideo.videoHeight} decoded)`;
            }
        };
    }

    // ═══════════════════════════════════════════════════════════════
    // HYBRID STREAM DISPATCHER (Adaptive HLS vs Progressive Range MP4)
    // ═══════════════════════════════════════════════════════════════
    function loadMediaStream(streamUrl, referer = '', streamMeta = null) {
        if (!streamUrl || !labVideo) return;
        unlockAudio();

        state.activeStreamMeta = streamMeta || state.mediaStreams.find(m => m.url === streamUrl) || null;
        if (isDirectVideo(streamUrl, state.activeStreamMeta)) {
            logConsole(`Dispatching to Callisto Progressive Range MP4 Engine: ${streamUrl}`);
            loadDirectVideoStream(streamUrl, referer, state.activeStreamMeta);
        } else {
            logConsole(`Dispatching to GhostFlix Adaptive Hls.js Engine: ${streamUrl}`);
            loadHlsStream(streamUrl, referer);
        }
    }

    function findSafeFallbackStream(excludeUrl) {
        return state.mediaStreams.find(m => m.url !== excludeUrl && !isHevcStream(m));
    }

    function loadDirectVideoStream(streamUrl, referer = '', streamMeta = null) {
        if (state.hls) {
            state.hls.destroy();
            state.hls = null;
        }

        labVideo.pause();
        labVideo.removeAttribute('src');
        labVideo.load();

        resetDiagnostics();

        state.activeStreamUrl = streamUrl;
        if (labStreamUrlInput) labStreamUrlInput.value = streamUrl;

        const effectiveRef = (streamMeta && streamMeta.referer) || referer || defaultReferer;
        const useProxy = useProxyToggle ? useProxyToggle.checked : true;
        const playUrl = useProxy
            ? `/api/proxy-hls?url=${encodeURIComponent(streamUrl)}&referer=${encodeURIComponent(effectiveRef)}`
            : streamUrl;

        const tag = streamMeta ? `${streamMeta.quality || 'HD'} ${streamMeta.language || ''}`.trim() : 'Direct MP4';
        setDiagState(diagPlaylistDetected, 'pass', `Yes (${tag})`);
        setDiagState(diagPlaylistLoaded, 'warn', 'Opening Range stream...');
        setDiagState(diagManifestParsed, 'warn', 'Reading MP4 container...');
        setDiagState(diagOverallStatus, 'warn', 'BUFFERING');

        if (playerOverlay) playerOverlay.classList.remove('hidden');
        if (playerSpinner) playerSpinner.style.display = 'block';
        if (overlayMsg) overlayMsg.textContent = `Loading Callisto MP4 (${tag})...`;

        labVideo.onloadedmetadata = () => {
            const width = labVideo.videoWidth || 0;
            const height = labVideo.videoHeight || 0;
            const resText = height > 0 ? `${width}x${height} (${height}p)` : '0x0 (Check HEVC!)';
            const duration = Math.round(labVideo.duration || 0);
            const mins = Math.floor(duration / 60);
            const secs = String(duration % 60).padStart(2, '0');

            setDiagState(diagPlaylistLoaded, 'pass', 'Loaded (HTTP 206 Range)');
            setDiagState(diagManifestParsed, 'pass', 'Progressive MP4');
            setDiagState(diagVideoVariants, width > 0 ? 'pass' : 'fail', `${resText} · ${mins}:${secs}`);
            setDiagState(diagAudioTracks, 'pass', streamMeta?.language || 'Embedded Audio');

            if (protoDriftMs) protoDriftMs.textContent = `(${width}x${height} active)`;

            if (qualitySelect) {
                qualitySelect.innerHTML = `<option value="0">Callisto Direct (${resText})</option>`;
                qualitySelect.disabled = false;
            }
            if (protoQualityBadge) protoQualityBadge.textContent = height > 0 ? `${height}p` : 'Audio-Only Risk';
            if (protoQualityList) {
                protoQualityList.innerHTML = `
                    <div class="selector-item selected">
                        <div class="item-left">
                            <span class="radio-circle"><span class="radio-dot"></span></span>
                            <span class="item-label">🎥 Callisto MP4 (${resText})</span>
                        </div>
                        <span class="item-meta">HTTP 206 Byte-Range</span>
                        <span class="active-check">✓ Active Direct</span>
                    </div>
                `;
            }
            if (protoQualityLinkRow && protoQualityLinkInput) {
                protoQualityLinkRow.style.display = 'flex';
                protoQualityLinkInput.value = streamUrl;
            }

            if (audioSelect) {
                audioSelect.innerHTML = `<option value="0">${streamMeta?.language || 'Integrated Audio'}</option>`;
                audioSelect.disabled = false;
            }
            if (protoAudioBadge) protoAudioBadge.textContent = streamMeta?.language || 'Embedded Audio';
            if (protoAudioList) {
                protoAudioList.innerHTML = `
                    <div class="selector-item selected audio-selected">
                        <div class="item-left">
                            <span class="radio-circle"><span class="radio-dot"></span></span>
                            <span class="item-label">🔊 ${streamMeta?.language || 'Integrated Audio'}</span>
                        </div>
                        <span class="item-meta">Muxed MP4 Audio</span>
                        <span class="active-check">✓ Active Voice</span>
                    </div>
                `;
            }
        };

        labVideo.onprogress = () => {
            if (labVideo.buffered.length > 0) {
                const bufferedSec = Math.round(labVideo.buffered.end(labVideo.buffered.length - 1));
                setDiagState(diagVideoFrags, 'pass', `${bufferedSec}s buffered`);
                setDiagState(diagAudioFrags, 'pass', `${bufferedSec}s buffered`);
            }
        };

        labVideo.onplaying = () => {
            const w = labVideo.videoWidth || 0;
            const h = labVideo.videoHeight || 0;

            if (w > 0) {
                if (playerOverlay) playerOverlay.classList.add('hidden');
                setDiagState(diagVideoDecoding, 'pass', `Active (${w}x${h} H.264)`);
                setDiagState(diagAudioOutput, 'pass', 'Active (Audible)');
                setDiagState(diagOverallStatus, 'pass', 'PLAYING (MP4)');
                if (protoSyncStatus) {
                    protoSyncStatus.className = 'sync-status in-sync';
                    protoSyncStatus.textContent = 'Hardware Decoded';
                }
            } else {
                // HEVC black-screen trap guard!
                setDiagState(diagVideoDecoding, 'fail', '0x0 Black Screen (HEVC H.265)');
                setDiagState(diagOverallStatus, 'fail', 'HEVC_NO_VIDEO');
                logConsole('⚠️ Detected 0x0 video frame (HEVC H.265 unsupported in browser). Checking H.264/HLS fallback...', 'warn');

                const safeAlt = findSafeFallbackStream(streamUrl);
                if (safeAlt && !state._fallbackAttempted) {
                    state._fallbackAttempted = true;
                    setTimeout(() => loadMediaStream(safeAlt.url, safeAlt.referer || referer, safeAlt), 400);
                }
            }
            initWebAudioMeter();
        };

        labVideo.onpause = () => {
            if (diagOverallStatus && !diagOverallStatus.textContent.includes('ERROR') && !diagOverallStatus.textContent.includes('HEVC')) {
                setDiagState(diagOverallStatus, 'warn', 'PAUSED');
            }
        };

        labVideo.onerror = () => {
            setDiagState(diagOverallStatus, 'fail', 'PLAYBACK_ERROR');
            if (overlayMsg) overlayMsg.textContent = 'Direct MP4 load error. Trying fallback or check proxy.';
            if (playerOverlay) playerOverlay.classList.remove('hidden');
            if (playerSpinner) playerSpinner.style.display = 'none';
        };

        labVideo.src = playUrl;
        labVideo.play().catch(() => {
            if (playerSpinner) playerSpinner.style.display = 'none';
            if (overlayMsg) overlayMsg.textContent = 'MP4 ready. Click Play to start.';
        });
        renderMediaStreams();
    }

    function loadHlsStream(streamUrl, referer = '') {
        if (!window.Hls || !window.Hls.isSupported()) {
            if (overlayMsg) overlayMsg.textContent = 'Hls.js is not supported in this browser.';
            return;
        }

        if (state.hls) {
            state.hls.destroy();
            state.hls = null;
        }

        labVideo.pause();
        labVideo.removeAttribute('src');
        labVideo.load();

        resetDiagnostics();

        state.activeStreamUrl = streamUrl;
        if (labStreamUrlInput) labStreamUrlInput.value = streamUrl;

        const effectiveRef = referer || defaultReferer;
        const useProxy = useProxyToggle ? useProxyToggle.checked : true;
        const playUrl = useProxy
            ? `/api/proxy-hls?url=${encodeURIComponent(streamUrl)}&referer=${encodeURIComponent(effectiveRef)}`
            : streamUrl;

        setDiagState(diagPlaylistDetected, 'pass', 'Yes (#EXTM3U)');
        setDiagState(diagPlaylistLoaded, 'warn', 'Loading manifest...');
        setDiagState(diagManifestParsed, 'warn', 'Parsing...');
        setDiagState(diagOverallStatus, 'warn', 'CONNECTING');

        if (playerOverlay) playerOverlay.classList.remove('hidden');
        if (playerSpinner) playerSpinner.style.display = 'block';
        if (overlayMsg) overlayMsg.textContent = 'Connecting to GhostFlix HLS stream...';

        const hls = new window.Hls({
            debug: false,
            enableWorker: true,
            lowLatencyMode: false,
            fragLoadingTimeOut: 45000,
            fragLoadingMaxRetry: 5,
            fragLoadingRetryDelay: 1000,
            manifestLoadingTimeOut: 25000,
            manifestLoadingMaxRetry: 4
        });
        state.hls = hls;

        hls.loadSource(playUrl);
        hls.attachMedia(labVideo);

        hls.on(window.Hls.Events.MANIFEST_LOADED, () => {
            setDiagState(diagPlaylistLoaded, 'pass', 'HTTP 200 OK');
            setDiagState(diagOverallStatus, 'warn', 'PARSING_MANIFEST');
        });

        function renderAudioControls(tracksList) {
            const tracks = tracksList || hls.audioTracks || [];
            setDiagState(diagAudioTracks, 'pass', `${Math.max(1, tracks.length)} track(s)`);
            if (audioSelect) {
                audioSelect.innerHTML = '';
                if (tracks.length === 0) {
                    audioSelect.innerHTML = '<option value="0">Muxed Default Audio</option>';
                    audioSelect.disabled = true;
                } else {
                    tracks.forEach((track, idx) => {
                        const opt = document.createElement('option');
                        opt.value = idx;
                        opt.textContent = `${track.name || 'Track ' + (idx + 1)} [${track.lang ? track.lang.toUpperCase() : 'DEF'}]`;
                        audioSelect.appendChild(opt);
                    });
                    audioSelect.value = hls.audioTrack >= 0 ? hls.audioTrack : 0;
                    audioSelect.disabled = tracks.length <= 1;
                    audioSelect.onchange = () => {
                        hls.audioTrack = parseInt(audioSelect.value, 10);
                        if (protoAudioBadge) protoAudioBadge.textContent = audioSelect.options[audioSelect.selectedIndex].textContent;
                    };
                }
            }

            if (protoAudioList) {
                protoAudioList.innerHTML = '';
                if (tracks.length === 0) {
                    protoAudioList.innerHTML = `
                        <div class="selector-item selected audio-selected">
                            <div class="item-left">
                                <span class="radio-circle"><span class="radio-dot"></span></span>
                                <span class="item-label">🔊 Multiplexed Audio</span>
                            </div>
                            <span class="item-meta">Embedded in TS</span>
                            <span class="active-check">✓ Active Voice</span>
                        </div>
                    `;
                    if (protoAudioBadge) protoAudioBadge.textContent = 'Multiplexed';
                } else {
                    tracks.forEach((track, idx) => {
                        const card = document.createElement('div');
                        card.className = `selector-item ${idx === hls.audioTrack ? 'selected audio-selected' : ''}`;
                        card.innerHTML = `
                            <div class="item-left">
                                <span class="radio-circle"><span class="radio-dot"></span></span>
                                <span class="item-label">${track.name || 'Audio ' + (idx + 1)}</span>
                            </div>
                            <span class="item-meta">${track.lang || 'Stereo'}</span>
                            <span class="active-check">✓ Active Voice</span>
                        `;
                        card.onclick = () => {
                            hls.audioTrack = idx;
                            if (audioSelect) audioSelect.value = idx;
                            if (protoAudioBadge) protoAudioBadge.textContent = track.name || track.lang || 'Audio';
                            protoAudioList.querySelectorAll('.selector-item').forEach(c => c.classList.remove('selected', 'audio-selected'));
                            card.classList.add('selected', 'audio-selected');
                        };
                        protoAudioList.appendChild(card);
                    });
                    const activeTrk = tracks[hls.audioTrack] || tracks[0];
                    if (protoAudioBadge && activeTrk) protoAudioBadge.textContent = activeTrk.name || activeTrk.lang || 'Audio';
                }
            }
        }

        function renderSubtitleControls(subsList) {
            const subs = subsList || hls.subtitleTracks || [];
            if (subtitleSelect) {
                subtitleSelect.innerHTML = '<option value="-1">Disabled</option>';
                subs.forEach((sub, idx) => {
                    const opt = document.createElement('option');
                    opt.value = idx;
                    opt.textContent = `${sub.name || 'Subtitle ' + (idx + 1)} [${sub.lang || 'und'}]`;
                    subtitleSelect.appendChild(opt);
                });
                subtitleSelect.disabled = subs.length === 0;
                subtitleSelect.onchange = () => {
                    hls.subtitleTrack = parseInt(subtitleSelect.value, 10);
                };
            }
        }

        hls.on(window.Hls.Events.AUDIO_TRACKS_UPDATED, () => {
            renderAudioControls(hls.audioTracks);
        });

        hls.on(window.Hls.Events.SUBTITLE_TRACKS_UPDATED, () => {
            renderSubtitleControls(hls.subtitleTracks);
        });

        hls.on(window.Hls.Events.MANIFEST_PARSED, (event, data) => {
            setDiagState(diagManifestParsed, 'pass', 'Parsed (#EXTM3U)');
            setDiagState(diagVideoVariants, 'pass', `${data.levels.length} variants`);
            setDiagState(diagOverallStatus, 'pass', 'READY');

            // Populate Video Quality Dropdown + Card
            if (qualitySelect) {
                qualitySelect.innerHTML = '<option value="-1">Auto (ABR Mode)</option>';
                data.levels.forEach((lvl, idx) => {
                    const opt = document.createElement('option');
                    opt.value = idx;
                    const res = lvl.height ? `${lvl.height}p` : (lvl.width ? `${lvl.width}x${lvl.height}` : `Level ${idx}`);
                    const kbps = Math.round((lvl.bitrate || 0) / 1000);
                    opt.textContent = kbps > 0 ? `${res} (${kbps} kbps)` : res;
                    qualitySelect.appendChild(opt);
                });
                qualitySelect.disabled = false;
                qualitySelect.onchange = () => {
                    hls.currentLevel = parseInt(qualitySelect.value, 10);
                    if (protoQualityBadge) protoQualityBadge.textContent = qualitySelect.value === '-1' ? 'Auto (ABR)' : qualitySelect.options[qualitySelect.selectedIndex].textContent;
                };
            }

            if (protoQualityList) {
                protoQualityList.innerHTML = '';
                const autoCard = document.createElement('div');
                autoCard.className = 'selector-item selected';
                autoCard.innerHTML = `
                    <div class="item-left">
                        <span class="radio-circle"><span class="radio-dot"></span></span>
                        <span class="item-label">Auto (Adaptive Bitrate)</span>
                    </div>
                    <span class="item-meta">Dynamic ABR</span>
                    <span class="active-check">✓ Active</span>
                `;
                autoCard.onclick = () => {
                    hls.currentLevel = -1;
                    if (qualitySelect) qualitySelect.value = '-1';
                    if (protoQualityBadge) protoQualityBadge.textContent = 'Auto (ABR)';
                    protoQualityList.querySelectorAll('.selector-item').forEach(c => c.classList.remove('selected'));
                    autoCard.classList.add('selected');
                };
                protoQualityList.appendChild(autoCard);

                data.levels.forEach((lvl, idx) => {
                    const card = document.createElement('div');
                    card.className = 'selector-item';
                    const res = lvl.height ? `${lvl.height}p` : `${lvl.width}x${lvl.height}`;
                    const kbps = Math.round((lvl.bitrate || 0) / 1000);
                    card.innerHTML = `
                        <div class="item-left">
                            <span class="radio-circle"><span class="radio-dot"></span></span>
                            <span class="item-label">${res}</span>
                        </div>
                        <span class="item-meta">${kbps > 0 ? kbps + ' kbps' : 'HLS'}</span>
                        <span class="active-check">✓ Active</span>
                    `;
                    card.onclick = () => {
                        hls.currentLevel = idx;
                        if (qualitySelect) qualitySelect.value = idx;
                        if (protoQualityBadge) protoQualityBadge.textContent = res;
                        protoQualityList.querySelectorAll('.selector-item').forEach(c => c.classList.remove('selected'));
                        card.classList.add('selected');
                    };
                    protoQualityList.appendChild(card);
                });
            }

            renderAudioControls(hls.audioTracks && hls.audioTracks.length ? hls.audioTracks : data.audioTracks);
            renderSubtitleControls(hls.subtitleTracks);

            if (playerSpinner) playerSpinner.style.display = 'none';
            labVideo.play().catch(() => {
                if (overlayMsg) overlayMsg.textContent = 'Stream parsed & ready. Click Play to start.';
            });
        });

        hls.on(window.Hls.Events.FRAG_LOADED, (event, d) => {
            if (d.frag.type === 'audio') {
                state.audioFragsCount++;
                setDiagState(diagAudioFrags, 'pass', `${state.audioFragsCount} frags`);
            } else {
                state.videoFragsCount++;
                setDiagState(diagVideoFrags, 'pass', `${state.videoFragsCount} frags`);
            }
        });

        hls.on(window.Hls.Events.ERROR, (event, d) => {
            if (d.fatal) {
                setDiagState(diagOverallStatus, 'fail', `FATAL: ${d.details}`);
                logConsole(`HLS Fatal Error (${d.type}): ${d.details}`, 'error');

                const altSafe = findSafeFallbackStream(streamUrl);
                if (altSafe && !state._fallbackAttempted) {
                    state._fallbackAttempted = true;
                    logConsole(`Auto-recovering via next GhostFlix stream: ${altSafe.label}`, 'warn');
                    if (overlayMsg) overlayMsg.textContent = 'Auto-recovering via next clean GhostFlix stream...';
                    setTimeout(() => loadMediaStream(altSafe.url, altSafe.referer || referer, altSafe), 300);
                    return;
                }

                if (overlayMsg) overlayMsg.textContent = `Playback error: ${d.details}`;
                if (playerOverlay) playerOverlay.classList.remove('hidden');
                if (playerSpinner) playerSpinner.style.display = 'none';

                if (d.type === window.Hls.ErrorTypes.NETWORK_ERROR) hls.startLoad();
                else if (d.type === window.Hls.ErrorTypes.MEDIA_ERROR) hls.recoverMediaError();
                else hls.destroy();
            }
        });

        labVideo.onplaying = () => {
            if (playerOverlay) playerOverlay.classList.add('hidden');
            const w = labVideo.videoWidth || 0;
            const h = labVideo.videoHeight || 0;
            setDiagState(diagVideoDecoding, 'pass', w > 0 ? `Active (${w}x${h} Hls.js)` : 'Active (Hls.js ABR)');
            setDiagState(diagAudioOutput, 'pass', 'Active (Audible)');
            setDiagState(diagOverallStatus, 'pass', 'PLAYING (HLS)');
            if (protoSyncStatus) {
                protoSyncStatus.className = 'sync-status in-sync';
                protoSyncStatus.textContent = 'Locked & Synced';
            }
            initWebAudioMeter();
        };

        labVideo.onpause = () => {
            if (diagOverallStatus && !diagOverallStatus.textContent.includes('ERROR')) {
                setDiagState(diagOverallStatus, 'warn', 'PAUSED');
            }
        };

        renderMediaStreams();
    }

    // ═══════════════════════════════════════════════════════════════
    // MEDIA STREAM SPOTLIGHT RENDERING
    // ═══════════════════════════════════════════════════════════════
    function getScore(s) {
        if (isHevcStream(s)) return 5;
        const srv = (s.server || '').toLowerCase();
        const u = (s.url || '').toLowerCase();
        const lang = (s.language || '').toLowerCase();
        const lbl = (s.label || '').toLowerCase();

        if (srv === 'orion' || (u.includes('rousav.tech') && u.includes('index.m3u8'))) return 100;
        if (srv === 'dracula') return 98;
        if (srv === 'luna' || u.includes('stream.vidbolt.xyz/v/')) return 92;
        if (srv === 'quantum') return 90;
        if (srv === 'vega' || (u.includes('proxy.vidbolt.xyz/m/') && s.type === 'MASTER_HLS')) {
            return 84 + (lang.includes('english') ? 3 : (lang.includes('hindi') ? 2 : 0));
        }
        if (s.isMaster || s.type === 'MASTER_HLS' || u.includes('.m3u8')) return 80;
        if (s.type === 'MP4_VIDEO' || u.includes('hakunaymatata.com') || u.includes('.mp4')) {
            let sc = 62;
            const q = (s.quality || lbl).toLowerCase();
            if (q.includes('1080')) sc += 8;
            else if (q.includes('720')) sc += 6;
            else if (q.includes('480')) sc += 3;
            else if (q.includes('360')) sc += 1;
            if (lang.includes('english')) sc += 5;
            else if (lang.includes('hindi')) sc += 4;
            return sc;
        }
        return 10;
    }

    function renderMediaStreams() {
        if (!mediaList) return;

        const seen = new Set();
        const clean = [];
        for (const s of state.mediaStreams) {
            const u = (s.url || '').trim();
            if (!u || u.startsWith('blob:')) continue;
            if (u.includes('.ts') || u.includes('.m4s') || u.includes('/tiles/0') || u.includes('/000') || u.includes('.png') || u.includes('proxy.vidbolt.xyz/s/') || u.includes('.vtt')) continue;
            if (seen.has(u)) continue;
            seen.add(u);
            clean.push(s);
        }

        clean.sort((a, b) => getScore(b) - getScore(a));
        if (mediaStreamCount) mediaStreamCount.textContent = `${clean.length} Streams`;

        if (clean.length === 0) {
            mediaList.innerHTML = '<div class="empty-state">No clean streaming media captured yet. Run a fetch operation above.</div>';
            return;
        }

        const primaryStream = clean[0];
        mediaList.innerHTML = '';

        clean.forEach((stream) => {
            const isPrimary = (primaryStream && stream.url === primaryStream.url);
            const isPlaying = (stream.url === state.activeStreamUrl);
            const isHevc = isHevcStream(stream);

            const card = document.createElement('div');
            card.className = `media-item ${isPrimary ? 'master-stream' : ''}`;

            if (isPlaying) {
                card.style.border = '2px solid #22c55e';
                card.style.background = 'rgba(34, 197, 94, 0.08)';
            } else if (isPrimary) {
                card.style.border = '2px solid #38bdf8';
                card.style.background = 'rgba(56, 189, 248, 0.06)';
            } else if (isHevc) {
                card.style.opacity = '0.72';
                card.style.border = '1px dashed #eab308';
            }

            let badgeClass = isHevc ? 'badge-warn' : (stream.type === 'MASTER_HLS' ? 'badge-master' : 'badge-emerald');
            let subNote = '';
            if (isPlaying) {
                subNote = '<span class="media-stream-subnote" style="color: #22c55e; font-weight: bold;">🟢 PLAYING IN LAB</span>';
            } else if (isPrimary) {
                subNote = '<span class="media-stream-subnote" style="color: #38bdf8; font-weight: bold;">⭐ #1 PRIORITY PLAYABLE STREAM</span>';
            } else if (isHevc) {
                subNote = '<span class="media-stream-subnote" style="color: #eab308;">⚠️ H.265/HEVC (Demoted: No Chrome video decode on some PCs)</span>';
            }

            card.innerHTML = `
                <div class="media-item-header">
                    <span class="media-type-badge ${badgeClass}">${stream.label || stream.type}</span>
                    ${subNote}
                    <span class="media-url truncate" title="${stream.url}">${stream.url}</span>
                </div>
                <div class="media-item-actions">
                    <button class="btn btn-sm ${isPlaying ? 'btn-success' : (isPrimary ? 'btn-success' : 'btn-primary')} test-stream-btn">
                        ${isPlaying ? '🟢 Playing' : '▶ Play in Lab'}
                    </button>
                    <button class="btn btn-sm btn-secondary copy-stream-btn">📋 Copy Link</button>
                </div>
            `;

            card.querySelector('.test-stream-btn').onclick = () => {
                state._fallbackAttempted = false;
                loadMediaStream(stream.url, stream.referer || state.activeReferer, stream);
            };
            card.querySelector('.copy-stream-btn').onclick = (e) => {
                navigator.clipboard.writeText(stream.url);
                e.target.textContent = 'Copied!';
                setTimeout(() => { e.target.textContent = '📋 Copy Link'; }, 1800);
            };

            mediaList.appendChild(card);
        });
    }

    function renderTraffic() {
        if (!trafficTableBody) return;
        const filtered = state.traffic.filter(r => {
            if (state.currentFilter === 'all') return true;
            if (state.currentFilter === 'media') return r.category === 'media';
            if (state.currentFilter === 'blob') return r.isBlob || r.category === 'blob';
            if (state.currentFilter === 'xhr') return r.category === 'xhr';
            return true;
        });

        if (countAll) countAll.textContent = state.traffic.length;
        if (countMedia) countMedia.textContent = state.traffic.filter(r => r.category === 'media').length;
        if (countBlob) countBlob.textContent = state.traffic.filter(r => r.isBlob || r.category === 'blob').length;
        if (countXhr) countXhr.textContent = state.traffic.filter(r => r.category === 'xhr').length;

        if (filtered.length === 0) {
            trafficTableBody.innerHTML = '<tr class="empty-row"><td colspan="4">No requests matching filter.</td></tr>';
            return;
        }

        trafficTableBody.innerHTML = '';
        filtered.slice(-50).reverse().forEach(req => {
            const tr = document.createElement('tr');
            let statusBadge = '<span class="status-pill status-wait">...</span>';
            if (req.status) {
                if (req.status === 200) statusBadge = '<span class="status-pill status-200">200</span>';
                else if (req.status === 206) statusBadge = '<span class="status-pill status-206">206</span>';
                else if (req.status === 403 || req.status === 429) statusBadge = `<span class="status-pill status-403">${req.status}</span>`;
                else statusBadge = `<span class="status-pill">${req.status}</span>`;
            }
            tr.innerHTML = `
                <td class="font-mono text-xs">${req.method}</td>
                <td><span class="category-tag tag-${req.category}">${req.category}</span></td>
                <td>${statusBadge}</td>
                <td class="url-cell truncate" title="${req.url}">${req.url}</td>
            `;
            trafficTableBody.appendChild(tr);
        });
    }

    if (trafficFilterPills) {
        trafficFilterPills.querySelectorAll('.pill').forEach(btn => {
            btn.addEventListener('click', () => {
                trafficFilterPills.querySelectorAll('.pill').forEach(p => p.classList.remove('active'));
                btn.classList.add('active');
                state.currentFilter = btn.getAttribute('data-filter') || 'all';
                renderTraffic();
            });
        });
    }

    // ═══════════════════════════════════════════════════════════════
    // FETCH FORM & CONTROLS
    // ═══════════════════════════════════════════════════════════════
    if (fetchForm) {
        fetchForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            const targetUrl = targetUrlInput ? targetUrlInput.value.trim() : '';
            if (!targetUrl) return;

            if (fetchBtn) {
                fetchBtn.disabled = true;
                fetchBtn.innerHTML = '<span class="spinner-sm"></span> Intercepting...';
            }
            if (activeUrlDisplay) activeUrlDisplay.textContent = targetUrl;
            state.activeReferer = defaultReferer;
            state.mediaStreams = [];
            state._fallbackAttempted = false;
            if (mediaList) mediaList.innerHTML = '<div class="empty-state"><span class="spinner-sm"></span> Crawling GhostFlix & resolving VidBolt servers...</div>';
            if (mediaStreamCount) mediaStreamCount.textContent = 'Scanning...';

            logConsole(`Fetching GhostFlix target: ${targetUrl} (Server: ${serverSelect ? serverSelect.value : 'auto'})...`);

            try {
                const res = await fetch('/api/fetch', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        url: targetUrl,
                        headed: headedCheck ? headedCheck.checked : false,
                        autoInteractMedia: autoMediaCheck ? autoMediaCheck.checked : true,
                        probeFallbackServers: probeFallbackCheck ? probeFallbackCheck.checked : true,
                        preferredServer: serverSelect ? serverSelect.value : 'auto',
                        extractMedia: true
                    })
                });

                    const data = await res.json();
                if (data.success) {
                    logConsole(`Fetch succeeded! ${data.mediaStreams?.length || 0} clean streams across server(s): [${(data.resolvedServers || []).join(', ')}]`, 'success');
                    if (data.mp4Matrix) renderMp4LanguageMatrix(data.mp4Matrix);
                    if (Array.isArray(data.mediaStreams) && data.mediaStreams.length > 0) {
                        state.mediaStreams = data.mediaStreams;
                        const best = data.primaryStream || data.mediaStreams[0];
                        if (best && best.url) {
                            logConsole(`🎯 Auto-Playing #1 Clean Stream: ${best.label}`, 'success');
                            loadMediaStream(best.url, best.referer || defaultReferer, best);
                            if (data.mp4Matrix) renderMp4LanguageMatrix(data.mp4Matrix);
                        }
                        renderMediaStreams();
                    } else {
                        logConsole('No streams extracted from VidBolt for this query.', 'warn');
                    }
                    if (Array.isArray(data.requests)) {
                        state.traffic = data.requests;
                        renderTraffic();
                    }
                } else {
                    logConsole(`Fetch error: ${data.error || 'Unknown error'}`, 'error');
                }
            } catch (err) {
                logConsole(`Fetch request failure: ${err.message}`, 'error');
            } finally {
                if (fetchBtn) {
                    fetchBtn.disabled = false;
                    fetchBtn.innerHTML = '<span id="gf-fetchBtnIcon">🚀</span> Intercept Stream';
                }
            }
        });
    }

    if (loadLabStreamBtn && labStreamUrlInput) {
        loadLabStreamBtn.addEventListener('click', () => {
            unlockAudio();
            const url = labStreamUrlInput.value.trim();
            if (url) {
                state._fallbackAttempted = false;
                loadMediaStream(url, state.activeReferer);
            }
        });
    }

    if (copyActiveStreamBtn) {
        copyActiveStreamBtn.addEventListener('click', (e) => {
            const url = labStreamUrlInput ? labStreamUrlInput.value.trim() : state.activeStreamUrl;
            if (url) {
                navigator.clipboard.writeText(url);
                e.target.textContent = 'Copied Link!';
                setTimeout(() => { e.target.textContent = '📋 Copy Active Link'; }, 2000);
            }
        });
    }

    if (analyzeManifestBtn && labStreamUrlInput) {
        analyzeManifestBtn.addEventListener('click', async () => {
            const url = labStreamUrlInput.value.trim();
            if (!url) return;
            logConsole(`Inspecting stream headers via /api/diagnose-403 for: ${url}`);
            try {
                const r = await fetch('/api/diagnose-403', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ url, referer: state.activeReferer })
                });
                const d = await r.json();
                logConsole(`Diagnostics HTTP ${d.status} (Server: ${d.server}): ${String(d.bodySample || '').slice(0, 180)}`, d.status < 400 ? 'success' : 'error');
            } catch (err) {
                logConsole(`Analyze failed: ${err.message}`, 'error');
            }
        });
    }

    if (copyQualityLinkBtn && protoQualityLinkInput) {
        copyQualityLinkBtn.addEventListener('click', (e) => {
            navigator.clipboard.writeText(protoQualityLinkInput.value);
            e.target.textContent = 'Copied!';
            setTimeout(() => { e.target.textContent = '📋 Copy'; }, 1800);
        });
    }

    if (clearLogsBtn && consoleBox) {
        clearLogsBtn.addEventListener('click', () => {
            consoleBox.innerHTML = '<div class="log-line">[SYSTEM] Console cleared.</div>';
        });
    }

    if (clearSessionBtn) {
        clearSessionBtn.addEventListener('click', async () => {
            try {
                await fetch('/api/clear-session', { method: 'POST' });
                if (cookieCount) cookieCount.textContent = '0';
                logConsole('Session cookies cleared.');
            } catch (_) {}
        });
    }

    function switchMp4TrackSeamless(track) {
        if (!track || !track.url) return;
        const resumeSec = (labVideo && labVideo.currentTime > 1) ? labVideo.currentTime : 0;
        logConsole(`🌐 Switching MP4 Track -> ${track.quality} ${state.selectedMp4Lang || ''} (${track.codec})${resumeSec > 0 ? ' @ ' + Math.round(resumeSec) + 's' : ''}`);
        loadDirectVideoStream(track.url, track.referer || state.activeReferer, {
            kind: 'mp4',
            quality: track.quality,
            language: state.selectedMp4Lang,
            hevc: track.hevc,
            referer: track.referer
        });
        if (resumeSec > 0 && labVideo) {
            const applySeek = () => {
                try {
                    if (labVideo.duration > resumeSec) labVideo.currentTime = resumeSec;
                } catch (_) {}
                labVideo.removeEventListener('loadedmetadata', applySeek);
            };
            labVideo.addEventListener('loadedmetadata', applySeek);
        }
        renderMp4LanguageMatrix(state.mp4Matrix);
    }

    function renderMp4LanguageMatrix(matrix) {
        if (!mp4MatrixCard) return;
        state.mp4Matrix = matrix;
        if (!matrix || !matrix.languages || matrix.languages.length === 0) {
            mp4MatrixCard.style.display = 'none';
            return;
        }
        mp4MatrixCard.style.display = 'block';
        if (mp4MatrixSummary) {
            mp4MatrixSummary.textContent = `${matrix.totalLanguages} Languages · ${matrix.totalTracks} MP4 Files`;
        }
        if (!state.selectedMp4Lang || !matrix.languages.find(l => l.language === state.selectedMp4Lang)) {
            const preferred = matrix.languages.find(l => l.hasH264 && (l.language.toLowerCase().includes('english') || l.language.toLowerCase().includes('hindi'))) || matrix.languages[0];
            state.selectedMp4Lang = preferred.language;
        }
        if (mp4LangPills) {
            mp4LangPills.innerHTML = '';
            matrix.languages.forEach(langObj => {
                const isSelected = langObj.language === state.selectedMp4Lang;
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = `btn btn-xs ${isSelected ? 'btn-success' : 'btn-secondary'}`;
                btn.style.cssText = isSelected ? 'border: 1px solid #34d399; font-weight:700;' : 'opacity:0.9;';
                btn.textContent = `${langObj.hasH264 ? '✅' : '⚠️'} ${langObj.language} (${langObj.tracks.length})`;
                btn.onclick = () => {
                    state.selectedMp4Lang = langObj.language;
                    renderMp4LanguageMatrix(matrix);
                    if (langObj.recommendedTrack) switchMp4TrackSeamless(langObj.recommendedTrack);
                };
                mp4LangPills.appendChild(btn);
            });
        }
        const activeLangObj = matrix.languages.find(l => l.language === state.selectedMp4Lang) || matrix.languages[0];
        if (mp4SelectedLangLabel) mp4SelectedLangLabel.textContent = activeLangObj ? activeLangObj.language : '-';
        if (mp4QualityChips && activeLangObj) {
            mp4QualityChips.innerHTML = '';
            activeLangObj.tracks.forEach(tr => {
                const isPlaying = state.activeStreamUrl === tr.url;
                const chip = document.createElement('button');
                chip.type = 'button';
                chip.className = `btn btn-xs ${isPlaying ? 'btn-primary' : 'btn-secondary'}`;
                chip.style.cssText = isPlaying
                    ? 'border: 1px solid #38bdf8; background:#0284c7; color:#fff; font-weight:700;'
                    : (tr.hevc ? 'border: 1px dashed #eab308; color:#fde047;' : '');
                chip.textContent = `${isPlaying ? '🟢 ' : ''}${tr.quality} · ${tr.codec}`;
                chip.onclick = () => switchMp4TrackSeamless(tr);
                mp4QualityChips.appendChild(chip);
            });
        }
    }

    if (copyMp4MatrixBtn) {
        copyMp4MatrixBtn.addEventListener('click', (e) => {
            if (state.mp4Matrix) {
                navigator.clipboard.writeText(JSON.stringify(state.mp4Matrix, null, 2));
                e.target.textContent = 'Copied JSON!';
                setTimeout(() => { e.target.textContent = '📋 Copy Language Matrix JSON'; }, 1800);
            }
        });
    }

    function resetLab() {
        if (state.hls) {
            state.hls.destroy();
            state.hls = null;
        }
        if (labVideo) {
            labVideo.pause();
            labVideo.removeAttribute('src');
            labVideo.load();
        }
        state.mediaStreams = [];
        state.mp4Matrix = null;
        state.selectedMp4Lang = null;
        state.activeStreamUrl = null;
        state.activeStreamMeta = null;
        if (mp4MatrixCard) mp4MatrixCard.style.display = 'none';
        renderMediaStreams();
        resetDiagnostics();
        if (overlayMsg) overlayMsg.textContent = 'Ready to load stream';
        if (playerOverlay) playerOverlay.classList.remove('hidden');
        if (labStreamUrlInput) labStreamUrlInput.value = '';
        logConsole('Reset GhostFlix Laboratory completely. Ready for new test.');
    }

    if (resetDashboardBtn) resetDashboardBtn.addEventListener('click', resetLab);
    if (topResetDashboardBtn) topResetDashboardBtn.addEventListener('click', resetLab);

    // ═══════════════════════════════════════════════════════════════
    // SSE LIVE EVENTS
    // ═══════════════════════════════════════════════════════════════
    const eventSource = new EventSource('/api/events');

    eventSource.addEventListener('log', (e) => {
        try {
            const entry = JSON.parse(e.data);
            logConsole(entry.message || entry, entry.level);
        } catch (_) {}
    });

    eventSource.addEventListener('network_request', (e) => {
        try {
            const req = JSON.parse(e.data);
            if (!state.traffic.find(r => r.url === req.url && r.method === req.method)) {
                state.traffic.push(req);
                renderTraffic();
            }
        } catch (_) {}
    });

    eventSource.addEventListener('browser_status', (e) => {
        try {
            const data = JSON.parse(e.data);
            if (statusText) statusText.textContent = data.status || 'IDLE';
            if (statusDot) {
                statusDot.className = 'dot ' + (data.status === 'ERROR' ? 'dot-error' : (data.status === 'NAVIGATING' ? 'dot-busy' : 'dot-active'));
            }
        } catch (_) {}
    });

    fetch('/api/status').then(r => r.json()).then(data => {
        if (statusText) statusText.textContent = data.status || 'READY';
        if (statusDot) statusDot.className = 'dot dot-active';
        if (cookieCount) cookieCount.textContent = data.cookieCount || data.cookiesCount || '0';
    }).catch(() => {
        if (statusText) statusText.textContent = 'OFFLINE';
    });
});
