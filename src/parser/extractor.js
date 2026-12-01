/**
 * GhostFlix Response & Media Extractor Parser
 * Supports GhostFlix + VidBolt Multi-Server Streaming Architecture:
 * - Tier 1A: Orion Adaptive Multi-Audio HLS (img.rousav.tech/media/.../index.m3u8)
 * - Tier 1B: Dracula Multi-Audio Adaptive HLS (proxy.vidbolt.xyz/m/...)
 * - Tier 1C: Luna / Quantum Adaptive HLS (stream.vidbolt.xyz/v/, proxy.vidbolt.xyz/m/)
 * - Tier 2:  Vega Language-Specific HLS (proxy.vidbolt.xyz/m/ + /s/*.mp4 disguised JPEG TS)
 * - Tier 3:  Callisto Direct H.264 Progressive MP4 (macdn.hakunaymatata.com, hevc: false)
 * - Tier 4:  Callisto HEVC H.265 MP4 (hevc: true -> strictly demoted to prevent black screen in Chrome)
 */
class ResponseParser {
    /**
     * Checks if URL belongs to known ad, analytics, popunder, or tracking noise
     */
    static isAdOrNoise(url) {
        const lower = (url || '').toLowerCase();
        return (
            lower.includes('ping.gif') ||
            lower.includes('analytics') ||
            lower.includes('telemetry') ||
            lower.includes('favicon') ||
            lower.includes('scutagestriperantonia') ||
            lower.includes('halesrevenge') ||
            lower.includes('uidsync.net') ||
            lower.includes('stats.vidbolt') ||
            lower.includes('stats.ghostflix') ||
            lower.includes('bircherlycium') ||
            lower.includes('vinnyvower') ||
            lower.includes('doubleclick') ||
            lower.includes('googlesyndication')
        );
    }

    /**
     * Determines if a request/response is a streaming media or playlist
     */
    static isMediaOrPlaylist(url, contentType = '') {
        const lowerUrl = (url || '').toLowerCase();
        const lowerType = (contentType || '').toLowerCase();

        if (!lowerUrl || this.isAdOrNoise(lowerUrl)) {
            return false;
        }

        // Ignore TMDB posters/stills/backdrops unless it's a disguised video segment
        if (lowerUrl.includes('image.tmdb.org') || lowerUrl.includes('themoviedb.org')) {
            return false;
        }

        return (
            lowerUrl.includes('.m3u8') ||
            lowerUrl.includes('/hls/') ||
            lowerUrl.includes('img.rousav.tech/media/') ||
            lowerUrl.includes('stream.vidbolt.xyz/v/') ||
            lowerUrl.includes('proxy.vidbolt.xyz/m/') ||
            lowerUrl.includes('proxy.vidbolt.xyz/s/') ||
            lowerUrl.includes('macdn.hakunaymatata.com') ||
            lowerUrl.includes('hakunaymatata.com') ||
            lowerUrl.includes('master.txt') ||
            lowerUrl.includes('.mp4') ||
            lowerUrl.includes('.webm') ||
            lowerUrl.includes('.mkv') ||
            lowerType.includes('application/vnd.apple.mpegurl') ||
            lowerType.includes('application/x-mpegurl') ||
            lowerType.includes('video/mp4') ||
            lowerType.includes('video/webm') ||
            lowerType.includes('video/mp2t') ||
            (lowerType.includes('video/') && !lowerType.includes('image/'))
        );
    }

    /**
     * Checks if an MP4 URL or label is HEVC / H.265
     */
    static isHevcStream(streamOrUrl, hevcFlag = false) {
        if (hevcFlag === true) return true;
        if (typeof streamOrUrl === 'object' && streamOrUrl) {
            if (streamOrUrl.hevc === true) return true;
            const u = (streamOrUrl.url || '').toLowerCase();
            const lbl = (streamOrUrl.label || '').toLowerCase();
            return u.includes('/resource/h265/') || lbl.includes('hevc') || lbl.includes('h265') || lbl.includes('h.265');
        }
        const u = String(streamOrUrl || '').toLowerCase();
        return u.includes('/resource/h265/');
    }

    /**
     * Classifies media stream specificity
     */
    static getMediaStreamType(url, contentType = '') {
        const lowerUrl = (url || '').toLowerCase();
        const lowerType = (contentType || '').toLowerCase();

        if (
            lowerUrl.includes('img.rousav.tech/media/') && lowerUrl.includes('index.m3u8') ||
            lowerUrl.includes('proxy.vidbolt.xyz/m/') ||
            lowerUrl.includes('stream.vidbolt.xyz/v/') ||
            lowerUrl.includes('master.m3u8') ||
            lowerUrl.includes('master.txt') ||
            lowerUrl.includes('index.m3u8')
        ) {
            return 'MASTER_HLS';
        }

        if (lowerUrl.includes('.m3u8') || lowerType.includes('mpegurl')) {
            return 'HLS_VARIANT';
        }

        if (lowerUrl.includes('macdn.hakunaymatata.com') || lowerUrl.includes('.mp4') || lowerType.includes('video/mp4')) {
            if (!lowerUrl.includes('proxy.vidbolt.xyz/s/')) {
                return 'MP4_VIDEO';
            }
        }

        if (lowerUrl.includes('track_') || lowerUrl.includes('audio') || lowerType.includes('audio/')) {
            return 'AUDIO_TRACK';
        }

        return 'MEDIA_STREAM';
    }

    /**
     * Classifies network resource category
     */
    static classifyResource(url, resourceType, contentType = '') {
        if (this.isMediaOrPlaylist(url, contentType)) return 'media';
        if (resourceType === 'media' && !url.includes('.gif') && !url.includes('.png')) return 'media';
        if (resourceType === 'xhr' || resourceType === 'fetch' || contentType.includes('application/json')) return 'xhr';
        if (resourceType === 'document') return 'document';
        if (resourceType === 'stylesheet' || resourceType === 'script') return 'asset';
        return resourceType || 'other';
    }

    /**
     * Parses structured metadata from page DOM and responses
     */
    static async extractPageData(page, response) {
        let title = '';
        let url = page.url();
        let status = response ? response.status() : 200;
        let headers = response ? response.headers() : {};
        let htmlPreview = '';
        let rawHtml = '';
        let json = null;

        try {
            title = await page.title();
        } catch (_) {}

        try {
            rawHtml = await page.content();
            htmlPreview = rawHtml.length > 2000 ? rawHtml.substring(0, 2000) + '... [truncated]' : rawHtml;
        } catch (_) {}

        const contentType = headers['content-type'] || '';
        if (contentType.includes('application/json')) {
            try {
                json = JSON.parse(await response.text());
            } catch (_) {}
        }

        return {
            title,
            url,
            status,
            contentType,
            headers,
            rawHtml,
            htmlPreview,
            json
        };
    }

    /**
     * Calculates priority score for stream ranking:
     * - 100: Orion Adaptive Multi-Audio HLS (img.rousav.tech/media/.../index.m3u8)
     * - 98:  Dracula Adaptive Multi-Audio HLS
     * - 92:  Luna / Quantum Adaptive HLS
     * - 85:  Vega HLS (single language, English/Hindi get +2)
     * - 80:  Generic Master HLS (Embed fallbacks: vidcore, vidrift, screenscape, etc.)
     * - 62-75: Callisto H.264 Direct MP4 (hevc: false, ranked by resolution + English/Hindi preference)
     * - 20: Child HLS variants
     * - 5:  HEVC H.265 MP4 (strictly demoted because Chrome/Chromium lacks native HEVC video decoding -> black screen!)
     */
    static getStreamPriorityScore(s) {
        const u = (s.url || '').toLowerCase();
        const srv = (s.server || '').toLowerCase();
        const lang = (s.language || '').toLowerCase();
        const lbl = (s.label || '').toLowerCase();
        const isHevc = this.isHevcStream(s);

        // Strictly demote HEVC H.265 so browsers never get tricked into audio-only black screens!
        if (isHevc) {
            return 5;
        }

        // Priority 100: Orion Multi-Audio HLS
        if (srv === 'orion' || (u.includes('rousav.tech') && u.includes('index.m3u8'))) {
            return 100;
        }

        // Priority 98: Dracula Multi-Audio HLS (English, Hindi, Tamil, Telugu...)
        if (srv === 'dracula') {
            return 98;
        }

        // Priority 92: Luna Adaptive HLS (stream.vidbolt.xyz/v/)
        if (srv === 'luna' || u.includes('stream.vidbolt.xyz/v/')) {
            return 92;
        }

        // Priority 90: Quantum Adaptive HLS
        if (srv === 'quantum') {
            return 90;
        }

        // Priority 85-87: Vega Direct HLS (English / Hindi preferred)
        if (srv === 'vega' || (u.includes('proxy.vidbolt.xyz/m/') && s.type === 'MASTER_HLS')) {
            let bonus = 0;
            if (lang.includes('english') || lbl.includes('english')) bonus = 3;
            else if (lang.includes('hindi') || lbl.includes('hindi')) bonus = 2;
            return 84 + bonus;
        }

        // Priority 80: Generic Master HLS from any Embed fallback
        if (s.isMaster || s.type === 'MASTER_HLS' || u.includes('index.m3u8') || u.includes('master.m3u8') || u.includes('master.txt')) {
            return 80;
        }

        // Priority 62-76: Callisto / Direct H.264 Progressive MP4 (hevc: false)
        if (s.type === 'MP4_VIDEO' || u.includes('hakunaymatata.com') || u.includes('.mp4')) {
            let score = 62;
            const q = (s.quality || lbl).toLowerCase();
            if (q.includes('1080')) score += 8;
            else if (q.includes('720')) score += 6;
            else if (q.includes('480')) score += 3;
            else if (q.includes('360')) score += 1;

            // Language bonus so English / Hindi surface above obscure dubs
            if (lang.includes('english') || lbl.includes('english')) score += 5;
            else if (lang.includes('hindi') || lbl.includes('hindi')) score += 4;
            else if (lang.includes('japanese') || lbl.includes('japanese')) score += 2;
            return score;
        }

        // Priority 20: Child HLS video variants
        if (s.type === 'HLS_VARIANT' || u.includes('.m3u8')) {
            return 20;
        }

        // Priority 1: Audio-only tracks
        if (s.isAudio || u.includes('track_')) {
            return 1;
        }

        return 10;
    }

    /**
     * Filters and isolates clean, playable streams from raw captured media requests.
     * Rejects blobs, individual TS/M4S/PNG/disguised JPEG segments, subtitle files, and duplicates.
     */
    static filterCleanStreams(streams, pageUrl = '') {
        if (!Array.isArray(streams)) return [];

        const seenUrls = new Set();
        const clean = [];

        for (const s of streams) {
            const u = (s.url || '').trim();
            if (!u || u.startsWith('blob:')) continue;
            if (this.isAdOrNoise(u)) continue;

            // Reject individual segment chunks, disguised images, and raw subtitle files
            if (
                u.includes('.ts') ||
                u.includes('.m4s') ||
                u.includes('/tiles/0') ||
                u.includes('/000') ||
                u.includes('.png') ||
                u.includes('proxy.vidbolt.xyz/s/') ||
                u.includes('.vtt') ||
                u.includes('.srt') ||
                u.includes('subtitles_')
            ) {
                continue;
            }

            // Also reject child playlists inside rousav (tiles.m3u8, track_*.m3u8, video_720p.m3u8, video_480p.m3u8) when index.m3u8 is the parent
            if (u.includes('rousav.tech') && (u.includes('/tiles.m3u8') || u.includes('/track_') || u.includes('/video_'))) {
                continue;
            }

            if (seenUrls.has(u)) continue;
            seenUrls.add(u);

            clean.push(s);
        }

        clean.sort((a, b) => this.getStreamPriorityScore(b) - this.getStreamPriorityScore(a));
        return clean;
    }

    /**
     * Identifies the single primary playable stream for direct player injection.
     * Automatically skips HEVC streams whenever ANY HLS or H.264 stream exists!
     */
    static filterPrimaryPlayableStream(streams, pageUrl = '') {
        const clean = this.filterCleanStreams(streams, pageUrl);
        if (clean.length === 0) return null;
        return clean[0];
    }

    /**
     * Groups multi-language Direct MP4 streams (Callisto) into a clean Language -> Quality matrix.
     */
    static buildMp4LanguageMatrix(streams) {
        const mp4s = (streams || []).filter(s => s.kind === 'mp4' || s.type === 'MP4_VIDEO' || (s.url && s.url.includes('hakunaymatata.com')));
        const langMap = new Map();

        const qRank = (q = '') => {
            const s = q.toLowerCase();
            if (s.includes('4k') || s.includes('2160')) return 2160;
            if (s.includes('1080')) return 1080;
            if (s.includes('720')) return 720;
            if (s.includes('480')) return 480;
            if (s.includes('360')) return 360;
            return 0;
        };

        for (const item of mp4s) {
            const lang = (item.language || 'Unknown').trim();
            if (!langMap.has(lang)) langMap.set(lang, []);
            langMap.get(lang).push({
                quality: item.quality || 'HD',
                hevc: this.isHevcStream(item),
                codec: this.isHevcStream(item) ? 'HEVC (H.265)' : 'H.264 (Safe)',
                url: item.url,
                referer: item.referer || 'https://vidbolt.st/',
                server: item.server || 'callisto',
                label: item.label || `${item.quality} ${lang}`
            });
        }

        const langOrder = ['english', 'hindi', 'tamil', 'telugu', 'kannada', 'malayalam', 'japanese', 'spanish', 'arabic', 'french', 'portuguese'];
        const languages = Array.from(langMap.entries()).map(([language, tracks]) => {
            tracks.sort((a, b) => {
                if (a.hevc !== b.hevc) return a.hevc ? 1 : -1;
                return qRank(b.quality) - qRank(a.quality);
            });
            return {
                language,
                hasH264: tracks.some(t => !t.hevc),
                hasHevc: tracks.some(t => t.hevc),
                recommendedTrack: tracks[0] || null,
                tracks
            };
        });

        languages.sort((a, b) => {
            const ia = langOrder.findIndex(x => a.language.toLowerCase().includes(x));
            const ib = langOrder.findIndex(x => b.language.toLowerCase().includes(x));
            if (ia !== -1 && ib !== -1) return ia - ib;
            if (ia !== -1) return -1;
            if (ib !== -1) return 1;
            if (a.hasH264 !== b.hasH264) return a.hasH264 ? -1 : 1;
            return a.language.localeCompare(b.language);
        });

        return {
            totalLanguages: languages.length,
            totalTracks: mp4s.length,
            languages
        };
    }
}

module.exports = ResponseParser;
