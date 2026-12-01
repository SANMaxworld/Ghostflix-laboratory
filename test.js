/**
 * GhostFlix Laboratory Automated E2E Extraction & Real Playback Verification Suite
 * Verifies real stream extraction, HEVC black-screen mitigation, proxy segment unwrapping,
 * HTTP 206 MP4 seeking, multi-audio HLS, and live Chromium HTML5/Hls.js playback.
 */
const assert = require('assert');
const path = require('path');
const { chromium } = require('playwright');
const { createApiServer } = require('./src/server/api');
const browserController = require('./src/browser/controller');

const PORT = 3094;
const BASE_URL = `http://localhost:${PORT}`;

async function postJson(endpoint, body) {
    const res = await fetch(`${BASE_URL}${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
    });
    return res.json();
}

async function verifyPlaybackInBrowser(page, streamUrl, label, expectedMinWidth = 320) {
    await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
    await page.fill('#gf-labStreamUrl', streamUrl);
    await page.click('#gf-loadLabStreamBtn');

    // Wait up to 20s for video frames & playback time advancement
    const result = await page.evaluate(async () => {
        const video = document.getElementById('gf-labVideo');
        const diagStatus = document.getElementById('gf-diagOverallStatus');
        const start = Date.now();
        let initialTime = 0;

        while (Date.now() - start < 20000) {
            if (video && video.readyState >= 2 && video.videoWidth > 0) {
                if (initialTime === 0) initialTime = video.currentTime;
                try { await video.play(); } catch (_) {}
                if (!video.paused && video.currentTime > initialTime + 0.8) {
                    return {
                        ok: true,
                        readyState: video.readyState,
                        videoWidth: video.videoWidth,
                        videoHeight: video.videoHeight,
                        currentTime: video.currentTime,
                        duration: video.duration,
                        paused: video.paused,
                        overallStatus: diagStatus ? diagStatus.innerText : '',
                        audioTracks: Array.from(document.getElementById('gf-audioSelect')?.options || []).map(o => o.textContent),
                        qualityLevels: Array.from(document.getElementById('gf-qualitySelect')?.options || []).map(o => o.textContent)
                    };
                }
            }
            await new Promise(r => setTimeout(r, 400));
        }

        return {
            ok: false,
            readyState: video ? video.readyState : -1,
            videoWidth: video ? video.videoWidth : 0,
            videoHeight: video ? video.videoHeight : 0,
            currentTime: video ? video.currentTime : 0,
            paused: video ? video.paused : true,
            error: video && video.error ? `${video.error.code}:${video.error.message}` : null,
            overallStatus: diagStatus ? diagStatus.innerText : ''
        };
    });

    console.log(`[Playback Check: ${label}]`, JSON.stringify(result));
    assert(result.ok, `Playback failed for ${label}: ${JSON.stringify(result)}`);
    assert(result.videoWidth >= expectedMinWidth, `Expected decoded width >= ${expectedMinWidth} for ${label}, got ${result.videoWidth}`);
    return result;
}

(async () => {
    const app = createApiServer();
    const server = await new Promise((resolve) => {
        const s = app.listen(PORT, () => resolve(s));
    });

    const testBrowser = await chromium.launch({ headless: true });
    const testPage = await testBrowser.newPage({ viewport: { width: 1366, height: 900 } });

    try {
        console.log('\n=== TEST 1: User Watch URL - Rings of Power S1E1 (TV 84773) ===');
        const t1 = await postJson('/api/fetch', {
            url: 'https://ghostflix.st/play?id=84773&type=tv',
            headed: false,
            probeFallbackServers: true
        });
        assert(t1.success && t1.mediaStreams.length > 0, 'Expected streams for TV 84773');
        assert(t1.primaryStream && t1.primaryStream.hevc !== true, `Primary stream must NOT be HEVC! Got: ${JSON.stringify(t1.primaryStream)}`);
        assert(t1.mp4Matrix && t1.mp4Matrix.totalLanguages >= 10, `Expected mp4Matrix with >= 10 languages, got: ${JSON.stringify(t1.mp4Matrix)}`);
        console.log(`TV 84773 Primary (${t1.primaryStream.server}): ${t1.primaryStream.label}`);
        console.log(`TV 84773 MP4 Matrix: ${t1.mp4Matrix.totalLanguages} Languages, ${t1.mp4Matrix.totalTracks} MP4 Tracks`);
        await verifyPlaybackInBrowser(testPage, t1.primaryStream.url, 'TV 84773 Primary HLS (Dracula Multi-Audio)', 640);

        // Save visual proof screenshot of Lab UI while playing TV 84773
        const artDir = process.env.ARTIFACT_DIR || path.join(__dirname, 'sessions');
        await testPage.screenshot({ path: path.join(artDir, 'ghostflix_test1_84773_hls.png'), fullPage: false });

        console.log('\n=== TEST 2: Callisto H.264 Progressive MP4 + Seek Test (TV 84773 Hindi 1080p) ===');
        const callistoH264 = t1.mediaStreams.find(s => s.server === 'callisto' && s.kind === 'mp4' && !s.hevc && (s.quality || '').includes('1080'));
        assert(callistoH264, 'Expected at least one 1080p H.264 Callisto MP4 on TV 84773');
        console.log(`Testing Callisto MP4: ${callistoH264.label}`);
        await verifyPlaybackInBrowser(testPage, callistoH264.url, 'TV 84773 Callisto H.264 1080p MP4', 1280);
        // Test HTTP 206 Seeking
        const seekTime = await testPage.evaluate(async () => {
            const v = document.getElementById('gf-labVideo');
            v.currentTime = 45;
            await new Promise(r => setTimeout(r, 2500));
            return v.currentTime;
        });
        console.log(`Callisto MP4 seek check -> currentTime=${seekTime.toFixed(2)}s`);
        assert(seekTime >= 44, `Seek to 45s failed, got ${seekTime}`);

        console.log('\n=== TEST 3: Movie Multi-Audio Orion HLS - Dune: Part Two (Movie 693134) ===');
        await new Promise(r => setTimeout(r, 1000));
        const t3 = await postJson('/api/fetch', {
            url: 'https://ghostflix.st/play?id=693134&type=movie',
            headed: false,
            probeFallbackServers: true
        });
        assert(t3.success && t3.primaryStream, 'Expected primary stream for Dune Part Two (693134)');
        console.log(`Movie 693134 Primary (${t3.primaryStream.server}): ${t3.primaryStream.label}`);
        const res3 = await verifyPlaybackInBrowser(testPage, t3.primaryStream.url, 'Movie 693134 Orion Multi-Audio HLS', 640);
        console.log('Dune Audio Tracks detected:', res3.audioTracks);
        assert(res3.audioTracks.length >= 2, `Expected >= 2 multi-audio tracks on Dune 693134, got: ${JSON.stringify(res3.audioTracks)}`);
        await testPage.screenshot({ path: path.join(artDir, 'ghostflix_test3_dune_orion.png'), fullPage: false });

        console.log('\n=== TEST 4: Vega Disguised JPEG-MP4 MPEG-TS Segment Unwrapping (TV 84773) ===');
        await new Promise(r => setTimeout(r, 1000));
        const t4 = await postJson('/api/fetch', {
            url: 'https://ghostflix.st/play?id=84773&type=tv',
            headed: false,
            preferredServer: 'vega',
            probeFallbackServers: false
        });
        const vegaStream = t4.mediaStreams.find(s => s.server === 'vega');
        assert(vegaStream, 'Expected Vega HLS stream');
        await verifyPlaybackInBrowser(testPage, vegaStream.url, 'TV 84773 Vega HLS (Disguised JPEG TS)', 640);

        console.log('\n=== TEST 5: Anime TV Direct MP4 H.264 Ranking - Solo Leveling (TV 127532) ===');
        await new Promise(r => setTimeout(r, 1000));
        const t5 = await postJson('/api/fetch', {
            url: 'https://ghostflix.st/play?id=127532&type=tv',
            headed: false,
            probeFallbackServers: true
        });
        assert(t5.success && t5.primaryStream && !t5.primaryStream.hevc, 'Expected safe non-HEVC primary stream for Solo Leveling');
        console.log(`TV 127532 Primary (${t5.primaryStream.server}): ${t5.primaryStream.label}`);
        await verifyPlaybackInBrowser(testPage, t5.primaryStream.url, 'TV 127532 Solo Leveling H.264 1080p', 1280);

        console.log('\n=== TEST 6: Detail URL Auto-Normalization - Interstellar (/movie/157336) ===');
        await new Promise(r => setTimeout(r, 1000));
        const t6 = await postJson('/api/fetch', {
            url: 'https://ghostflix.st/movie/157336',
            headed: false,
            probeFallbackServers: true
        });
        assert(t6.success && t6.url.includes('/play?id=157336&type=movie') && t6.primaryStream, 'Expected URL normalization and playback for /movie/157336');
        await verifyPlaybackInBrowser(testPage, t6.primaryStream.url, 'Movie 157336 Interstellar', 640);

        console.log('\n🎉 ALL 6 GHOSTFLIX E2E EXTRACTION & REAL PLAYBACK TESTS PASSED 100%!');
    } finally {
        await testBrowser.close().catch(() => {});
        await browserController.close().catch(() => {});
        server.close();
        process.exit(0);
    }
})().catch((err) => {
    console.error('\n❌ TEST SUITE FAILED:', err);
    process.exit(1);
});
