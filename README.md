# GhostFlix Hybrid Playback & Stream Extraction Laboratory

Dedicated multi-server extraction, HEVC black-screen mitigation, and real playback verification laboratory for **`https://ghostflix.st/`**.

## Supported GhostFlix & VidBolt Engines
- **Tier 1A — Orion** (`img.rousav.tech/media/<hash>/index.m3u8`): Adaptive Multi-Audio HLS (English/Hindi/Subtitles) with PNG-disguised MPEG-TS segment streaming.
- **Tier 1B — Dracula** (`proxy.vidbolt.xyz/m/...`): Multi-Audio Adaptive HLS (English, Hindi, Tamil, Telugu, Malayalam, Kannada + WebVTT subtitles).
- **Tier 1C — Luna & Quantum** (`stream.vidbolt.xyz/v/...`, `proxy.vidbolt.xyz/m/...`): Adaptive HLS with demuxed audio renditions.
- **Tier 2 — Vega** (`proxy.vidbolt.xyz/m/...` & `/s/*.mp4`): HLS with JPEG-disguised MPEG-TS segments (`0x47` sync unwrap -> `video/mp2t`).
- **Tier 3 — Callisto** (`macdn.hakunaymatata.com/...mp4`): Direct Progressive MP4 with HTTP `206 Partial Content` byte-range seeking and strict **H.264 vs HEVC H.265** scoring (`hevc: true` streams demoted so browsers never encounter `0x0` black screen).

## Quick Start
```bash
npm start
# Open http://localhost:3004
```

## Automated E2E Verification
```bash
npm test
```
