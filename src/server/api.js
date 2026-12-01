/**
 * GhostFlix Laboratory Express API & Hybrid Streaming Proxy Server
 * Features:
 * - High-speed Node.js stream pipeline for Orion (img.rousav.tech), Dracula/Vega/Quantum (proxy.vidbolt.xyz), Luna (stream.vidbolt.xyz)
 * - Disguised MPEG-TS unwrapping (.png & image/jpeg .mp4 -> video/mp2t)
 * - HTTP 206 Partial Content Byte-Range streaming for Callisto Progressive MP4 (hakunaymatata.com)
 * - Automatic Referer & Origin header injection (https://vidbolt.st/ & https://ghostflix.st/)
 * - M3U8 manifest parser and sub-playlist + WebVTT subtitle rewriter
 */
const express = require('express');
const path = require('path');
const { Readable } = require('stream');
const browserController = require('../browser/controller');
const fetchEngine = require('../engine/fetcher');
const sessionManager = require('../session/manager');
const hlsParser = require('../parser/hlsParser');
const logger = require('../utils/logger');

function createApiServer() {
    const app = express();

    app.use(express.json());
    app.use(express.urlencoded({ extended: true }));

    // CORS headers for player, Hls.js, and WebVTT tracks
    app.use((req, res, next) => {
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Access-Control-Allow-Headers', '*');
        res.setHeader('Access-Control-Expose-Headers', 'Content-Length, Content-Range, Accept-Ranges, Content-Type');
        if (req.method === 'OPTIONS') return res.sendStatus(200);
        next();
    });

    const publicPath = path.join(__dirname, '../../public');
    app.use(express.static(publicPath));

    // SSE Clients Pool
    const sseClients = new Set();

    function broadcastEvent(eventType, data) {
        const payload = `event: ${eventType}\ndata: ${JSON.stringify(data)}\n\n`;
        for (const client of sseClients) {
            try {
                client.write(payload);
            } catch (_) {
                sseClients.delete(client);
            }
        }
    }

    fetchEngine.on('network_request', (req) => broadcastEvent('network_request', req));
    fetchEngine.on('network_response', (res) => broadcastEvent('network_response', res));
    browserController.on('status_change', (status) => broadcastEvent('browser_status', { status }));

    const origLogInfo = logger.info.bind(logger);
    const origLogSuccess = logger.success.bind(logger);
    const origLogError = logger.error.bind(logger);

    logger.info = (msg) => {
        origLogInfo(msg);
        broadcastEvent('log', { level: 'info', message: msg });
    };
    logger.success = (msg) => {
        origLogSuccess(msg);
        broadcastEvent('log', { level: 'success', message: msg });
    };
    logger.error = (msg) => {
        origLogError(msg);
        broadcastEvent('log', { level: 'error', message: msg });
    };

    app.get('/api/events', async (req, res) => {
        res.setHeader('Content-Type', 'text/event-stream');
        res.setHeader('Cache-Control', 'no-cache');
        res.setHeader('Connection', 'keep-alive');
        res.flushHeaders();

        sseClients.add(res);
        const cookies = await sessionManager.getCookies(browserController.context);
        res.write(`event: init\ndata: ${JSON.stringify({
            browserStatus: browserController.status,
            activeUrl: browserController.currentUrl,
            cookiesCount: cookies.length
        })}\n\n`);

        req.on('close', () => sseClients.delete(res));
    });

    app.get('/api/status', async (req, res) => {
        const status = await browserController.getStatus();
        res.json(status);
    });

    app.get('/api/history', (req, res) => {
        res.json({ success: true, history: fetchEngine.getHistory() });
    });

    app.post('/api/fetch', async (req, res) => {
        try {
            const {
                url,
                headed = false,
                timeout = 35000,
                autoInteractMedia = true,
                extractMedia = true,
                preferredServer = 'auto',
                probeFallbackServers = true
            } = req.body;

            if (!url) {
                return res.status(400).json({ success: false, error: 'url parameter is required' });
            }

            const result = await fetchEngine.executeFetch({
                url,
                headed,
                timeout,
                autoInteractMedia,
                extractMedia,
                preferredServer,
                probeFallbackServers
            });

            res.json(result);
        } catch (err) {
            res.status(500).json({ success: false, error: err.message });
        }
    });

    app.post('/api/clear-session', async (req, res) => {
        try {
            await sessionManager.clearSession(browserController.context);
            broadcastEvent('session_cleared', {});
            res.json({ success: true, message: 'Session cookies cleared successfully' });
        } catch (err) {
            res.status(500).json({ success: false, error: err.message });
        }
    });

    /**
     * GhostFlix Hybrid HLS & Range MP4 Streaming Proxy (/api/proxy-hls)
     */
    app.get('/api/proxy-hls', async (req, res) => {
        try {
            const targetUrl = req.query.url;
            const referer = req.query.referer || '';

            if (!targetUrl) {
                return res.status(400).send('url parameter required');
            }

            let targetHost = '';
            try {
                targetHost = new URL(targetUrl).hostname.toLowerCase();
            } catch (_) {}

            let effectiveReferer = referer || 'https://vidbolt.st/';
            let effectiveOrigin = 'https://vidbolt.st';
            if (targetHost.includes('ghostflix')) {
                effectiveReferer = 'https://ghostflix.st/';
                effectiveOrigin = 'https://ghostflix.st';
            } else if (
                targetHost.includes('vidbolt') ||
                targetHost.includes('rousav') ||
                targetHost.includes('hakunaymatata')
            ) {
                effectiveReferer = 'https://vidbolt.st/';
                effectiveOrigin = 'https://vidbolt.st';
            }

            const fetchHeaders = {
                'User-Agent': browserController.userAgent,
                'Accept': '*/*',
                'Referer': effectiveReferer,
                'Origin': effectiveOrigin
            };

            if (req.headers['range']) {
                fetchHeaders['Range'] = req.headers['range'];
            }

            const cookies = await sessionManager.getCookies(browserController.context);
            if (cookies && cookies.length > 0 && (targetHost.includes('ghostflix') || targetHost.includes('vidbolt.st'))) {
                fetchHeaders['Cookie'] = cookies.map(c => `${c.name}=${c.value}`).join('; ');
            }

            let response;
            try {
                response = await fetch(targetUrl, { headers: fetchHeaders });
            } catch (fetchErr) {
                logger.error(`Proxy fetch failed for ${targetUrl}: ${fetchErr.message}`);
                return res.status(502).json({ error: `Upstream fetch failed: ${fetchErr.message}` });
            }

            const contentType = (response.headers.get('content-type') || '').toLowerCase();
            const proto = req.headers['x-forwarded-proto'] || req.protocol || 'http';
            const host = req.headers['host'] || 'localhost:3004';
            const proxyBase = `${proto}://${host}`;

            // 1. Direct Progressive MP4 (Callisto hakunaymatata.com — NOT disguised vidbolt.xyz/s/ segments!)
            const isDisguisedSegment = targetUrl.includes('proxy.vidbolt.xyz/s/') ||
                (targetHost.includes('rousav') && (targetUrl.includes('/tiles/') || targetUrl.includes('.png')));

            const isTrueMp4 = !isDisguisedSegment && (
                targetHost.includes('hakunaymatata') ||
                contentType.includes('video/mp4') ||
                (targetUrl.includes('.mp4') && !targetUrl.includes('.m3u8'))
            );

            if (isTrueMp4) {
                res.status(response.status);
                const forwardHeaders = ['content-type', 'content-length', 'content-range', 'accept-ranges', 'etag', 'last-modified'];
                for (const h of forwardHeaders) {
                    const val = response.headers.get(h);
                    if (val) res.setHeader(h, val);
                }
                if (!response.headers.get('accept-ranges')) {
                    res.setHeader('Accept-Ranges', 'bytes');
                }
                if (!response.headers.get('content-type')) {
                    res.setHeader('Content-Type', 'video/mp4');
                }

                if (response.body) {
                    const nodeStream = Readable.fromWeb(response.body);
                    req.on('close', () => { try { nodeStream.destroy(); } catch (_) {} });
                    return nodeStream.pipe(res);
                }
            }

            // 2. HLS Manifest Detection (.m3u8, rousav, vidbolt.xyz/m/, stream.vidbolt.xyz/v/, or mpegurl content-type)
            const isManifestCandidate = !isDisguisedSegment && (
                targetUrl.includes('.m3u8') ||
                targetUrl.includes('proxy.vidbolt.xyz/m/') ||
                targetUrl.includes('stream.vidbolt.xyz/v/') ||
                contentType.includes('mpegurl') ||
                contentType.includes('x-mpegurl')
            );

            if (isManifestCandidate) {
                const text = await response.text();
                const trimmedStart = text.trimStart();

                // Check if upstream returned an HTML challenge/error
                if (trimmedStart.startsWith('<!DOCTYPE') || trimmedStart.startsWith('<html')) {
                    logger.error(`Upstream returned HTML challenge/error (${response.status}) for ${targetUrl}`);
                    return res.status(502).send('Upstream CDN returned HTML error instead of M3U8/VTT.');
                }

                // Subtitles WebVTT response delivered via /m/ route!
                if (trimmedStart.startsWith('WEBVTT') || targetUrl.includes('.vtt')) {
                    res.status(response.status);
                    res.setHeader('Content-Type', 'text/vtt; charset=utf-8');
                    return res.send(text);
                }

                // Rewrite #EXTM3U playlists
                if (trimmedStart.startsWith('#EXTM3U') || text.includes('#EXT-X-')) {
                    res.status(response.status);
                    const lines = text.split('\n');
                    const rewritten = lines.map(line => {
                        const trimmed = line.trim();
                        if (!trimmed) return line;

                        if (trimmed.startsWith('#')) {
                            if (trimmed.includes('URI="')) {
                                return trimmed.replace(/URI="([^"]+)"/, (match, subUri) => {
                                    const resolved = hlsParser.resolveUri(targetUrl, subUri);
                                    const proxied = `${proxyBase}/api/proxy-hls?url=${encodeURIComponent(resolved)}&referer=${encodeURIComponent(effectiveReferer)}`;
                                    return `URI="${proxied}"`;
                                });
                            }
                            return line;
                        }

                        const resolved = hlsParser.resolveUri(targetUrl, trimmed);
                        return `${proxyBase}/api/proxy-hls?url=${encodeURIComponent(resolved)}&referer=${encodeURIComponent(effectiveReferer)}`;
                    }).join('\n');

                    res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
                    return res.send(rewritten);
                }

                // Fallback: pass text as-is
                res.status(response.status);
                if (contentType) res.setHeader('Content-Type', contentType);
                return res.send(text);
            }

            // 3. Disguised VidBolt / Rousav / Generic MPEG-TS Media Segments -> Fast Stream Pipe!
            if (isDisguisedSegment && response.body) {
                res.status(response.status);
                res.setHeader('Content-Type', 'video/mp2t');
                const len = response.headers.get('content-length');
                if (len) res.setHeader('Content-Length', len);

                const nodeStream = Readable.fromWeb(response.body);
                req.on('close', () => { try { nodeStream.destroy(); } catch (_) {} });
                return nodeStream.pipe(res);
            }

            // 4. Generic binary / VTT / TS buffer inspection
            res.status(response.status);
            const arrayBuf = await response.arrayBuffer();
            const buf = Buffer.from(arrayBuf);
            if (buf.length > 0 && buf[0] === 0x47) {
                res.setHeader('Content-Type', 'video/mp2t');
            } else if (buf.length >= 6 && buf.slice(0, 6).toString('utf8') === 'WEBVTT') {
                res.setHeader('Content-Type', 'text/vtt; charset=utf-8');
            } else if (contentType) {
                res.setHeader('Content-Type', contentType);
            }

            res.send(buf);
        } catch (err) {
            logger.error(`Proxy stream error: ${err.message}`);
            if (!res.headersSent) {
                res.status(502).json({ error: err.message });
            }
        }
    });

    app.post('/api/diagnose-403', async (req, res) => {
        try {
            const { url, referer = 'https://vidbolt.st/' } = req.body;
            if (!url) return res.status(400).json({ error: 'url parameter required' });

            const response = await fetch(url, {
                headers: {
                    'User-Agent': browserController.userAgent,
                    'Referer': referer,
                    'Origin': 'https://vidbolt.st'
                }
            }).catch(e => ({ status: 0, headers: new Map(), text: async () => e.message }));

            const respHeaders = {};
            try { response.headers.forEach((v, k) => { respHeaders[k] = v; }); } catch (_) {}

            let sample = '';
            try { sample = (await response.text()).substring(0, 500); } catch (_) {}

            res.json({
                url,
                status: response.status,
                headers: respHeaders,
                bodySample: sample,
                hasCloudflareRay: !!respHeaders['cf-ray'],
                server: respHeaders['server'] || 'unknown'
            });
        } catch (err) {
            res.status(500).json({ error: err.message });
        }
    });

    return app;
}

module.exports = { createApiServer };
