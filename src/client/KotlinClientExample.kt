package com.maxplay.ghostflix

import android.content.Context
import android.net.Uri
import androidx.media3.common.MediaItem
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.hls.HlsMediaSource
import androidx.media3.exoplayer.source.ProgressiveMediaSource

/**
 * GhostFlix Universal Stream & Proxy Client Helper for Android ExoPlayer (Media3)
 * Handles VidBolt's 6 Sub-Engines:
 * - Orion, Dracula, Luna, Quantum, Vega -> HlsMediaSource with VidBolt Referer/Origin
 * - Callisto -> ProgressiveMediaSource (HTTP 206 Byte-Range MP4, prefers H.264 if device lacks HEVC)
 */
object GhostFlixStreamHelper {

    private const val USER_AGENT =
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"

    fun buildDataSourceFactory(referer: String = "https://vidbolt.st/"): DefaultHttpDataSource.Factory {
        val headers = mapOf(
            "Referer" to referer,
            "Origin" to "https://vidbolt.st"
        )
        return DefaultHttpDataSource.Factory()
            .setUserAgent(USER_AGENT)
            .setDefaultRequestProperties(headers)
            .setAllowCrossProtocolRedirects(true)
    }

    fun isHlsStream(url: String, kind: String? = null): Boolean {
        if (kind.equals("hls", ignoreCase = true)) return true
        val lower = url.lowercase()
        return lower.contains(".m3u8") ||
            lower.contains("proxy.vidbolt.xyz/m/") ||
            lower.contains("stream.vidbolt.xyz/v/") ||
            lower.contains("rousav.tech/media/")
    }

    fun buildMediaSource(context: Context, streamUrl: String, kind: String? = null): androidx.media3.exoplayer.source.MediaSource {
        val factory = buildDataSourceFactory()
        val item = MediaItem.fromUri(Uri.parse(streamUrl))
        return if (isHlsStream(streamUrl, kind)) {
            HlsMediaSource.Factory(factory).setAllowChunklessPreparation(true).createMediaSource(item)
        } else {
            ProgressiveMediaSource.Factory(factory).createMediaSource(item)
        }
    }

    fun playInExoPlayer(context: Context, player: ExoPlayer, streamUrl: String, kind: String? = null) {
        val source = buildMediaSource(context, streamUrl, kind)
        player.setMediaSource(source)
        player.prepare()
        player.playWhenReady = true
    }
}
