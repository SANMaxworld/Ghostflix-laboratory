/**
 * GhostFlix Chromium-Based Fetch & Multi-Server Extraction Engine
 * Specializes in GhostFlix (ghostflix.st) + VidBolt (vidbolt.st) Architecture:
 * - Intercepts & parses VidBolt /api/resolve JSON across 6 internal sub-engines:
 *   1. Orion   (img.rousav.tech Multi-Audio Adaptive HLS)
 *   2. Dracula (proxy.vidbolt.xyz/m/ Multi-Audio Adaptive HLS)
 *   3. Luna    (stream.vidbolt.xyz/v/ Adaptive HLS)
 *   4. Quantum (proxy.vidbolt.xyz/m/ Adaptive HLS)
 *   5. Vega    (proxy.vidbolt.xyz/m/ + disguised JPEG MPEG-TS HLS)
 *   6. Callisto (macdn.hakunaymatata.com Direct MP4 with HEVC vs H.264 detection)
 * - Blocks popunder/ad scripts for fast, deterministic Playwright capture
 * - Prevents H.265/HEVC black-screen traps by prioritizing H.264 HLS & H.264 MP4
 */
const { EventEmitter } = require('events');
const browserController = require('../browser/controller');
const responseParser = require('../parser/extractor');
const sessionManager = require('../session/manager');
const logger = require('../utils/logger');

class GhostFlixFetchEngine extends EventEmitter {
    constructor() {
        super();
        this.fetchHistory = [];
        this.maxHistory = 50;
    }

    /**
     * Normalizes ghostflix.st /tv/<id> or /movie/<id> URLs to /play?id=<id>&type=<type>
     */
    normalizeGhostFlixUrl(rawUrl) {
        try {
            const u = new URL(rawUrl);
            if (u.hostname.includes('ghostflix')) {
                const tvMatch = u.pathname.match(/^\/tv\/(\d+)/);
                const movieMatch = u.pathname.match(/^\/movie\/(\d+)/);
                if (tvMatch) {
                    return `${u.origin}/play?id=${tvMatch[1]}&type=tv${u.search ? '&' + u.search.slice(1) : ''}`;
                }
                if (movieMatch) {
                    return `${u.origin}/play?id=${movieMatch[1]}&type=movie${u.search ? '&' + u.search.slice(1) : ''}`;
                }
            }
            return rawUrl;
        } catch (_) {
            return rawUrl;
        }
    }

    /**
     * Extracts TMDB ID, type (tv/movie), season, episode from GhostFlix URL
     */
    parseWatchParams(targetUrl) {
        try {
            const u = new URL(targetUrl);
            const id = u.searchParams.get('id') || (u.pathname.match(/\/(?:tv|movie)\/(\d+)/) || [])[1] || null;
            const type = u.searchParams.get('type') || (u.pathname.includes('/movie/') ? 'movie' : 'tv');
            const season = u.searchParams.get('season') || u.searchParams.get('s') || '1';
            const episode = u.searchParams.get('episode') || u.searchParams.get('e') || '1';
            return { id, type, season, episode };
        } catch (_) {
            return { id: null, type: 'tv', season: '1', episode: '1' };
        }
    }

    /**
     * Converts a VidBolt /api/resolve stream payload into standardized mediaStreams entries
     */
    ingestVidboltStreamPayload(payload, mediaStreams, defaultReferer = 'https://vidbolt.st/') {
        if (!payload || !payload.stream || !Array.isArray(payload.stream.sources)) return 0;

        const serverName = (payload.stream.server || 'vidbolt').toLowerCase();
        const serverCap = serverName.charAt(0).toUpperCase() + serverName.slice(1);
        const subtitles = Array.isArray(payload.stream.subtitles) ? payload.stream.subtitles : [];
        let added = 0;

        for (const src of payload.stream.sources) {
            const srcUrl = (src.url || '').trim();
            if (!srcUrl || srcUrl.startsWith('blob:')) continue;

            const isHevc = responseParser.isHevcStream(srcUrl, src.hevc === true);
            const kind = (src.kind || '').toLowerCase();
            const isHls = kind === 'hls' || srcUrl.includes('.m3u8') || srcUrl.includes('/m/') || srcUrl.includes('/v/');
            const quality = src.quality || (isHls ? 'Auto' : 'HD');
            const language = src.language || (serverName === 'orion' ? 'Multi-Audio' : 'Default');

            let type = isHls ? 'MASTER_HLS' : 'MP4_VIDEO';
            let isMaster = isHls;

            let label = '';
            if (isHls) {
                label = `⭐ GhostFlix [${serverCap}] ${quality} · ${language} (HLS)`;
            } else if (isHevc) {
                label = `⚠️ GhostFlix [${serverCap}] ${quality} · ${language} (MP4 HEVC H.265)`;
            } else {
                label = `🎥 GhostFlix [${serverCap}] ${quality} · ${language} (MP4 H.264)`;
            }

            const existing = mediaStreams.find(m => m.url === srcUrl);
            if (!existing) {
                mediaStreams.push({
                    type,
                    server: serverName,
                    kind: kind || (isHls ? 'hls' : 'mp4'),
                    quality,
                    language,
                    hevc: isHevc,
                    label,
                    isBlob: false,
                    isMaster,
                    isAudio: false,
                    isVideo: true,
                    url: srcUrl,
                    referer: (src.headers && (src.headers.Referer || src.headers.referer)) || defaultReferer,
                    headers: {
                        Referer: defaultReferer,
                        Origin: 'https://vidbolt.st',
                        ...(src.headers || {})
                    },
                    subtitles
                });
                added++;
            }
        }
        return added;
    }

    /**
     * Queries a specific VidBolt sub-server gently (rate-limit safe)
     */
    async queryVidboltServer(watchParams, serverOnly, refererUrl) {
        if (!watchParams || !watchParams.id) return null;
        const qs = new URLSearchParams({
            type: watchParams.type || 'tv',
            id: String(watchParams.id),
            hevc: '0'
        });
        if (watchParams.type === 'tv') {
            qs.set('season', String(watchParams.season || '1'));
            qs.set('episode', String(watchParams.episode || '1'));
        }
        if (serverOnly && serverOnly !== 'auto') {
            qs.set('only', serverOnly.toLowerCase());
        }

        const apiUrl = `https://vidbolt.st/api/resolve?${qs.toString()}`;
        try {
            const resp = await fetch(apiUrl, {
                headers: {
                    'User-Agent': browserController.userAgent,
                    'Accept': 'application/json',
                    'Referer': refererUrl || 'https://vidbolt.st/',
                    'Origin': 'https://vidbolt.st'
                }
            });
            if (resp.status === 429) {
                logger.error(`VidBolt rate limit (429) hit while checking '${serverOnly}'. Stopping fallback burst.`);
                return { rateLimited: true };
            }
            if (!resp.ok) return null;
            return await resp.json();
        } catch (err) {
            logger.error(`VidBolt direct resolve error (${serverOnly}): ${err.message}`);
            return null;
        }
    }

    /**
     * Executes a deep-crawl and media extraction session on a GhostFlix watch URL
     */
    async executeFetch(options = {}) {
        const {
            url: rawUrl,
            headed = false,
            timeout = 35000,
            autoInteractMedia = true,
            extractMedia = true,
            preferredServer = 'auto',
            probeFallbackServers = true
        } = options;

        const url = this.normalizeGhostFlixUrl(rawUrl);
        const watchParams = this.parseWatchParams(url);
        const startTime = Date.now();
        const interceptedRequests = [];
        const mediaStreams = [];
        const resolvedServers = new Set();
        const capturedSubtitles = [];

        logger.info(`Initiating GhostFlix fetch for: ${url} (TMDB ${watchParams.type}:${watchParams.id}, Preferred: ${preferredServer})`);

        try {
            const { page, context } = await browserController.ensureReady(headed);

            browserController.setStatus('NAVIGATING');
            browserController.currentUrl = url;

            page.removeAllListeners('response');
            page.removeAllListeners('request');
            try { await page.unroute('**/*'); } catch (_) {}

            // Wire network request interception & ad/popunder filtering
            await page.route('**/*', async (route) => {
                const req = route.request();
                const reqUrl = req.url();
                const resourceType = req.resourceType();

                // Block noisy ad/popunder/analytics scripts on GhostFlix/VidBolt
                if (responseParser.isAdOrNoise(reqUrl)) {
                    return route.abort().catch(() => {});
                }

                const category = responseParser.classifyResource(reqUrl, resourceType);
                const isBlob = reqUrl.startsWith('blob:');

                let streamType = null;
                let label = null;
                let isMaster = false;
                let serverHint = '';

                if (reqUrl.includes('img.rousav.tech/media/') && reqUrl.includes('index.m3u8')) {
                    streamType = 'MASTER_HLS';
                    label = '⭐ GhostFlix [Orion] Multi-Audio Master HLS';
                    isMaster = true;
                    serverHint = 'orion';
                } else if (reqUrl.includes('stream.vidbolt.xyz/v/') && !isBlob) {
                    streamType = 'MASTER_HLS';
                    label = '⭐ GhostFlix [Luna] Adaptive HLS';
                    isMaster = true;
                    serverHint = 'luna';
                } else if (reqUrl.includes('proxy.vidbolt.xyz/m/') && !isBlob) {
                    streamType = 'MASTER_HLS';
                    label = '⭐ GhostFlix [VidBolt Edge] HLS';
                    isMaster = true;
                } else if (reqUrl.includes('macdn.hakunaymatata.com') && reqUrl.includes('.mp4')) {
                    const hevc = responseParser.isHevcStream(reqUrl, false);
                    streamType = 'MP4_VIDEO';
                    label = hevc
                        ? '⚠️ GhostFlix [Callisto] Direct MP4 (HEVC H.265)'
                        : '🎥 GhostFlix [Callisto] Direct MP4 (H.264)';
                    isMaster = true;
                    serverHint = 'callisto';
                } else if (!reqUrl.includes('proxy.vidbolt.xyz/s/') && !reqUrl.includes('.png') && (reqUrl.includes('.m3u8') || reqUrl.includes('master.txt'))) {
                    streamType = responseParser.getMediaStreamType(reqUrl);
                    isMaster = streamType === 'MASTER_HLS';
                    label = isMaster ? '⭐ GhostFlix Master HLS (Embed)' : '🎬 GhostFlix Variant HLS';
                }

                const reqEntry = {
                    id: Date.now() + '-' + Math.random().toString(36).substr(2, 4),
                    timestamp: new Date().toISOString(),
                    method: req.method(),
                    url: reqUrl,
                    isBlob,
                    resourceType,
                    category,
                    status: null,
                    contentType: null,
                    headers: req.headers(),
                    count: 1,
                    streamType: streamType || null,
                    label: label || null,
                    isMaster: isMaster || false,
                    isAudio: streamType === 'AUDIO_TRACK' || false
                };

                interceptedRequests.push(reqEntry);
                this.emit('network_request', reqEntry);

                if (streamType && !isBlob && !mediaStreams.find(m => m.url === reqUrl)) {
                    // Only push raw URL if it's not an internal child tile/segment
                    const isChildSub = reqUrl.includes('rousav.tech') && (reqUrl.includes('/tiles.m3u8') || reqUrl.includes('/track_') || reqUrl.includes('/video_'));
                    if (!isChildSub) {
                        mediaStreams.push({
                            type: streamType,
                            server: serverHint || 'embed',
                            kind: streamType === 'MP4_VIDEO' ? 'mp4' : 'hls',
                            quality: 'Auto',
                            language: 'Auto',
                            hevc: responseParser.isHevcStream(reqUrl, false),
                            label: label || streamType,
                            isBlob: false,
                            isMaster,
                            isAudio: reqEntry.isAudio,
                            isVideo: !reqEntry.isAudio,
                            url: reqUrl,
                            referer: 'https://vidbolt.st/',
                            headers: req.headers()
                        });
                    }
                }

                await route.continue().catch(() => {});
            });

            // Intercept JSON payloads from vidbolt.st/api/resolve & subtitles DB
            page.on('response', async (res) => {
                const resUrl = res.url();
                if (responseParser.isAdOrNoise(resUrl)) return;

                const status = res.status();
                const headers = res.headers();
                const contentType = headers['content-type'] || '';
                const category = responseParser.classifyResource(resUrl, null, contentType);

                this.emit('network_response', {
                    id: Date.now() + '-' + Math.random().toString(36).substr(2, 4),
                    timestamp: new Date().toISOString(),
                    method: 'RESP',
                    url: resUrl,
                    status,
                    headers,
                    contentType,
                    category
                });

                // Parse VidBolt API Resolve JSON directly
                if (resUrl.includes('vidbolt.st/api/resolve') && status === 200) {
                    try {
                        const json = await res.json();
                        if (json?.stream?.server) {
                            resolvedServers.add(json.stream.server.toLowerCase());
                        }
                        const count = this.ingestVidboltStreamPayload(json, mediaStreams, 'https://vidbolt.st/');
                        if (count > 0) {
                            logger.success(`Captured ${count} structured source(s) from VidBolt [${json?.stream?.server || 'unknown'}]`);
                        }
                        if (Array.isArray(json?.stream?.subtitles)) {
                            for (const sub of json.stream.subtitles) {
                                if (sub.url && !capturedSubtitles.find(s => s.url === sub.url)) {
                                    capturedSubtitles.push(sub);
                                }
                            }
                        }
                    } catch (e) {
                        logger.error(`Failed to parse VidBolt resolve JSON: ${e.message}`);
                    }
                }
            });

            // Navigate to GhostFlix page
            const mainResponse = await page.goto(url, {
                waitUntil: 'domcontentloaded',
                timeout
            });

            if (autoInteractMedia) {
                await page.waitForTimeout(2000);
                await this.triggerMediaPlayback(page);
            }

            // Allow VidBolt iframe and /api/resolve to complete
            await page.waitForTimeout(3500);

            // Check if user requested a specific VidBolt server OR if we only got HEVC / zero streams
            const cleanBefore = responseParser.filterCleanStreams(mediaStreams, url);
            const hasPlayableNonHevc = cleanBefore.some(s => !responseParser.isHevcStream(s));
            const hasHls = cleanBefore.some(s => s.type === 'MASTER_HLS');

            const embedReferer = watchParams.type === 'tv'
                ? `https://vidbolt.st/tv/${watchParams.id}/${watchParams.season}/${watchParams.episode}?theme=E50914&autoPlay=true`
                : `https://vidbolt.st/movie/${watchParams.id}?theme=E50914&autoPlay=true`;

            // If user picked a specific VidBolt sub-server (orion, dracula, luna, quantum, vega, callisto)
            if (preferredServer && preferredServer !== 'auto' && !resolvedServers.has(preferredServer.toLowerCase())) {
                logger.info(`Resolving requested VidBolt server '${preferredServer}'...`);
                const data = await this.queryVidboltServer(watchParams, preferredServer, embedReferer);
                if (data && data.stream) {
                    resolvedServers.add(preferredServer.toLowerCase());
                    this.ingestVidboltStreamPayload(data, mediaStreams, 'https://vidbolt.st/');
                }
            }
            // Otherwise if no HLS stream yet or only HEVC MP4 was found (e.g., 84773 default Callisto HEVC English!),
            // gently query Dracula & Orion (with 650ms gap so we never hit 429) to unlock multi-audio H.264 HLS!
            else if (probeFallbackServers && (!hasHls || !hasPlayableNonHevc) && watchParams.id) {
                const candidates = ['dracula', 'orion', 'vega'].filter(s => !resolvedServers.has(s));
                for (const srv of candidates) {
                    await new Promise(r => setTimeout(r, 650));
                    logger.info(`Probing fallback GhostFlix/VidBolt engine '${srv}' for H.264 Multi-Audio HLS...`);
                    const data = await this.queryVidboltServer(watchParams, srv, embedReferer);
                    if (data?.rateLimited) break;
                    if (data && data.stream && Array.isArray(data.stream.sources) && data.stream.sources.length > 0) {
                        resolvedServers.add(srv);
                        const added = this.ingestVidboltStreamPayload(data, mediaStreams, 'https://vidbolt.st/');
                        logger.success(`Fallback '${srv}' unlocked ${added} H.264 HLS stream(s)!`);
                        // Once we unlock Dracula or Orion Multi-Audio HLS, stop immediately to preserve API rate budget!
                        if (srv === 'dracula' || srv === 'orion') break;
                    }
                }
            }

            // Parse final page metadata
            const pageData = await responseParser.extractPageData(page, mainResponse);
            pageData.resolvedServers = Array.from(resolvedServers);
            pageData.watchParams = watchParams;
            pageData.subtitles = capturedSubtitles;

            // Filter, deduplicate & strictly rank (HLS > H.264 MP4 > Demoted HEVC)
            const filteredStreams = responseParser.filterCleanStreams(mediaStreams, url);
            const primaryStream = responseParser.filterPrimaryPlayableStream(mediaStreams, url);
            const mp4Matrix = responseParser.buildMp4LanguageMatrix(filteredStreams);

            // Save session state
            await sessionManager.saveSession(context);
            browserController.setStatus('IDLE');

            const durationMs = Date.now() - startTime;
            const summary = {
                success: true,
                url,
                status: pageData.status,
                title: pageData.title,
                durationMs,
                mediaCount: filteredStreams.length,
                rawMediaCount: mediaStreams.length,
                primaryStream,
                mediaStreams: filteredStreams,
                mp4Matrix,
                resolvedServers: Array.from(resolvedServers),
                subtitles: capturedSubtitles,
                requestCount: interceptedRequests.length,
                pageData,
                requests: interceptedRequests,
                timestamp: new Date().toISOString()
            };

            this.fetchHistory.unshift({
                id: Date.now(),
                url,
                status: pageData.status,
                title: pageData.title,
                durationMs,
                mediaCount: filteredStreams.length,
                primaryServer: primaryStream?.server || 'none',
                timestamp: summary.timestamp
            });
            if (this.fetchHistory.length > this.maxHistory) {
                this.fetchHistory.pop();
            }

            logger.success(`GhostFlix fetch complete for ${url}: ${filteredStreams.length} playable streams (${resolvedServers.size} server(s)) in ${durationMs}ms`);
            return summary;
        } catch (err) {
            browserController.setStatus('ERROR');
            logger.error(`GhostFlix fetch failed for ${url}: ${err.message}`);
            return {
                success: false,
                url,
                error: err.message,
                durationMs: Date.now() - startTime,
                mediaStreams: responseParser.filterCleanStreams(mediaStreams, url),
                primaryStream: responseParser.filterPrimaryPlayableStream(mediaStreams, url),
                requests: interceptedRequests
            };
        }
    }

    /**
     * Triggers play interaction inside VidBolt or GhostFlix iframes if playback stalled
     */
    async triggerMediaPlayback(page) {
        try {
            for (const frame of page.frames()) {
                if (frame.url().includes('vidbolt') || frame.url().includes('vidcore')) {
                    await frame.evaluate(() => {
                        const playBtn = Array.from(document.querySelectorAll('button')).find(b =>
                            (b.getAttribute('aria-label') || '').toLowerCase() === 'play'
                        );
                        if (playBtn) playBtn.click();
                    }).catch(() => {});
                }
            }
        } catch (_) {}
    }

    getHistory() {
        return this.fetchHistory;
    }
}

module.exports = new GhostFlixFetchEngine();
