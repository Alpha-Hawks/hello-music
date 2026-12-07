package com.music.hellomusic.ui.player

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Album
import androidx.compose.material.icons.rounded.Business
import androidx.compose.material.icons.rounded.CalendarMonth
import androidx.compose.material.icons.rounded.Create
import androidx.compose.material.icons.rounded.Groups
import androidx.compose.material.icons.rounded.Info
import androidx.compose.material.icons.rounded.KeyboardArrowDown
import androidx.compose.material.icons.rounded.KeyboardArrowUp
import androidx.compose.material.icons.rounded.Language
import androidx.compose.material.icons.rounded.Memory
import androidx.compose.material.icons.rounded.Mic
import androidx.compose.material.icons.rounded.Movie
import androidx.compose.material.icons.rounded.MusicNote
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material.icons.rounded.Schedule
import androidx.compose.material.icons.rounded.Star
import androidx.compose.material.icons.rounded.Style
import androidx.compose.material.icons.rounded.Tune
import androidx.compose.material.icons.rounded.Verified
import androidx.compose.material.icons.rounded.Videocam
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.music.hellomusic.data.OFFICIAL_CREDIT_UNAVAILABLE
import com.music.hellomusic.data.OFFICIAL_RELEASE_DATE_UNAVAILABLE
import com.music.hellomusic.data.OfficialSongMetadata
import com.music.hellomusic.data.SongInfoRepository
import com.music.hellomusic.data.compactCount
import com.music.hellomusic.data.model.Song
import com.music.hellomusic.ui.haptics.Haptic
import com.music.hellomusic.ui.haptics.rememberHaptics
import dev.chrisbanes.haze.HazeState

/**
 * Compact frosted-glass pill strip shown on the Now Playing sleeve for instant
 * access to Verified Official Video mode (with Album-First safety + unavailable
 * notice & retry) and the OTT Song Information sheet.
 */
@Composable
internal fun OfficialVideoAndInfoBar(
    song: Song,
    onOpenSongInfo: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val officialVideo by PlayerPlatform.host.officialVideoState.collectAsStateWithLifecycle()
    val haptics = rememberHaptics()
    val matchesSong = officialVideo.trackVideoId == song.videoId
    val availability = if (matchesSong) officialVideo.availability else OfficialVideoAvailability.IDLE
    val videoOn = matchesSong && officialVideo.videoModeEnabled

    Column(
        modifier = modifier,
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Row(
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            if (PlayerPlatform.host.musicVideoSupported && song.localUri == null) {
                when (availability) {
                    OfficialVideoAvailability.AVAILABLE -> {
                        GlassActionPill(
                            icon = if (videoOn) Icons.Rounded.Album else Icons.Rounded.Videocam,
                            label = if (videoOn) "Show Album Art" else "Official Video",
                            highlighted = videoOn,
                            onClick = {
                                haptics.play(Haptic.Tap)
                                PlayerPlatform.host.setOfficialVideoMode(!videoOn)
                            },
                        )
                    }
                    OfficialVideoAvailability.DISCOVERING -> {
                        GlassStatusPill(
                            text = "Checking video…",
                            loading = true,
                        )
                    }
                    OfficialVideoAvailability.UNAVAILABLE -> {
                        GlassActionPill(
                            icon = Icons.Rounded.Refresh,
                            label = "Retry Video",
                            highlighted = false,
                            onClick = {
                                haptics.play(Haptic.Tap)
                                PlayerPlatform.host.retryOfficialVideoDiscovery()
                            },
                        )
                    }
                    OfficialVideoAvailability.IDLE -> Unit
                }
            }

            GlassActionPill(
                icon = Icons.Rounded.Info,
                label = "Song Info",
                highlighted = false,
                onClick = {
                    haptics.play(Haptic.Tap)
                    onOpenSongInfo()
                },
            )
        }

        if (PlayerPlatform.host.musicVideoSupported && song.localUri == null &&
            availability == OfficialVideoAvailability.UNAVAILABLE
        ) {
            Text(
                text = "Official music video not available.",
                color = Color.White.copy(alpha = 0.78f),
                fontSize = 11.sp,
                fontWeight = FontWeight.Medium,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier
                    .clip(CircleShape)
                    .background(Color.Black.copy(alpha = 0.48f))
                    .padding(horizontal = 10.dp, vertical = 3.dp),
            )
        }
    }
}

@Composable
private fun GlassActionPill(
    icon: ImageVector,
    label: String,
    highlighted: Boolean,
    onClick: () -> Unit,
) {
    Row(
        modifier = Modifier
            .clip(CircleShape)
            .background(
                if (highlighted) Color.White.copy(alpha = 0.24f) else Color.Black.copy(alpha = 0.44f),
            )
            .border(
                width = 0.75.dp,
                color = Color.White.copy(alpha = if (highlighted) 0.42f else 0.18f),
                shape = CircleShape,
            )
            .clickable(onClick = onClick)
            .padding(horizontal = 12.dp, vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(5.dp),
    ) {
        Icon(
            imageVector = icon,
            contentDescription = null,
            tint = Color.White,
            modifier = Modifier.size(14.dp),
        )
        Text(
            text = label,
            color = Color.White,
            fontSize = 12.sp,
            fontWeight = FontWeight.SemiBold,
            maxLines = 1,
        )
    }
}

@Composable
private fun GlassStatusPill(text: String, loading: Boolean) {
    Row(
        modifier = Modifier
            .clip(CircleShape)
            .background(Color.Black.copy(alpha = 0.44f))
            .border(0.75.dp, Color.White.copy(alpha = 0.16f), CircleShape)
            .padding(horizontal = 11.dp, vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        if (loading) {
            CircularProgressIndicator(
                color = Color.White.copy(alpha = 0.8f),
                strokeWidth = 1.5.dp,
                modifier = Modifier.size(11.dp),
            )
        }
        Text(
            text = text,
            color = Color.White.copy(alpha = 0.8f),
            fontSize = 11.5.sp,
            fontWeight = FontWeight.Medium,
            maxLines = 1,
        )
    }
}

/**
 * Premium OTT-style Song Information drawer opened directly from Now Playing.
 */
@Composable
internal fun OfficialSongInfoSheet(
    song: Song,
    hazeState: HazeState,
    onDismiss: () -> Unit,
) {
    PlayerDrawer(
        hazeState = hazeState,
        title = "Song Information",
        onDismiss = onDismiss,
    ) {
        OfficialSongInfoContent(song = song)
    }
}

/**
 * Reusable OTT-style verified 15-field Official Song Information content.
 * Shared between Now Playing's [OfficialSongInfoSheet] and the track menu's [SongInfoDialog].
 */
@Composable
fun OfficialSongInfoContent(
    song: Song,
    modifier: Modifier = Modifier,
) {
    var refreshCount by remember(song.videoId) { mutableIntStateOf(0) }
    var metadata by remember(song.videoId) { mutableStateOf(SongInfoRepository.peekOfficial(song)) }
    var loading by remember(song.videoId) { mutableStateOf(metadata == null) }
    var fullCreditsExpanded by remember(song.videoId) { mutableStateOf(false) }

    LaunchedEffect(song.videoId, song.albumName, refreshCount) {
        val force = refreshCount > 0
        if (!force) {
            val cached = SongInfoRepository.peekOfficial(song)
            if (cached != null) {
                metadata = cached
                loading = false
                return@LaunchedEffect
            }
        }
        loading = true
        metadata = runCatching { SongInfoRepository.loadOfficial(song, forceRefresh = force) }
            .getOrElse {
                OfficialSongMetadata(
                    trackId = song.videoId,
                    title = song.title,
                    albumOrMovie = song.albumName,
                    failed = true,
                )
            }
        loading = false
    }

    val info = metadata
    val displayTitle = info?.title?.takeIf(String::isNotBlank) ?: song.title
    val sourceCount = info?.sources?.size ?: 0

    Column(
        modifier = modifier.fillMaxWidth(),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        // Header strip: title, verified badge, refresh button
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Column(Modifier.weight(1f)) {
                Text(
                    text = displayTitle,
                    color = Color.White,
                    fontSize = 17.sp,
                    fontWeight = FontWeight.Bold,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
                Spacer(Modifier.height(4.dp))
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    if (sourceCount > 0) {
                        Row(
                            modifier = Modifier
                                .clip(CircleShape)
                                .background(Color(0xFF10B981).copy(alpha = 0.2f))
                                .border(0.75.dp, Color(0xFF34D399).copy(alpha = 0.35f), CircleShape)
                                .padding(horizontal = 8.dp, vertical = 2.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(4.dp),
                        ) {
                            Icon(
                                imageVector = Icons.Rounded.Verified,
                                contentDescription = null,
                                tint = Color(0xFF6EE7B7),
                                modifier = Modifier.size(12.dp),
                            )
                            Text(
                                text = "Officially Verified",
                                color = Color(0xFFA7F3D0),
                                fontSize = 11.sp,
                                fontWeight = FontWeight.SemiBold,
                            )
                        }
                    } else if (loading) {
                        Text(
                            text = "Verifying official sources…",
                            color = Color.White.copy(alpha = 0.65f),
                            fontSize = 11.5.sp,
                        )
                    }
                }
            }

            Box(
                modifier = Modifier
                    .size(34.dp)
                    .clip(CircleShape)
                    .background(Color.White.copy(alpha = 0.1f))
                    .clickable(enabled = !loading) { refreshCount++ },
                contentAlignment = Alignment.Center,
            ) {
                if (loading) {
                    CircularProgressIndicator(
                        color = Color.White.copy(alpha = 0.85f),
                        strokeWidth = 2.dp,
                        modifier = Modifier.size(15.dp),
                    )
                } else {
                    Icon(
                        imageVector = Icons.Rounded.Refresh,
                        contentDescription = "Refresh song information",
                        tint = Color.White.copy(alpha = 0.85f),
                        modifier = Modifier.size(18.dp),
                    )
                }
            }
        }

        // Section 1: SONG INFORMATION
        InfoSectionHeader("SONG INFORMATION")
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            OttMetaRow(
                icon = Icons.Rounded.MusicNote,
                label = "Song",
                value = displayTitle,
                loading = false,
            )
            OttMetaRow(
                icon = Icons.Rounded.CalendarMonth,
                label = "Release Date",
                value = info?.formattedReleaseDate,
                fallback = OFFICIAL_RELEASE_DATE_UNAVAILABLE,
                loading = loading && info == null,
                accentBg = Color(0xFF0EA5E9).copy(alpha = 0.18f),
                accentTint = Color(0xFFBAE6FD),
            )
            OttMetaRow(
                icon = Icons.Rounded.Movie,
                label = "Movie / Album",
                value = info?.albumOrMovie ?: song.albumName,
                loading = loading && info == null,
            )
            OttMetaRow(
                icon = Icons.Rounded.Language,
                label = "Language",
                value = info?.language,
                loading = loading && info == null,
            )
        }

        // Section 2: ARTISTS & CREDITS (distinct visual roles so Singer / Composer / Director / Lyricist never blur)
        InfoSectionHeader("ARTISTS & CREDITS")
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            OttMetaRow(
                icon = Icons.Rounded.Mic,
                label = "Singers / Vocalists",
                value = info?.singers?.takeIf { it.isNotEmpty() }?.joinToString(", "),
                loading = loading && info == null,
                accentBg = Color(0xFFF43F5E).copy(alpha = 0.20f),
                accentTint = Color(0xFFFECDD3),
            )
            OttMetaRow(
                icon = Icons.Rounded.MusicNote,
                label = "Music Composer",
                value = info?.composers?.takeIf { it.isNotEmpty() }?.joinToString(", "),
                loading = loading && info == null,
                accentBg = Color(0xFF8B5CF6).copy(alpha = 0.22f),
                accentTint = Color(0xFFDDD6FE),
            )
            OttMetaRow(
                icon = Icons.Rounded.Star,
                label = "Music Director",
                value = info?.musicDirectors?.takeIf { it.isNotEmpty() }?.joinToString(", "),
                loading = loading && info == null,
                accentBg = Color(0xFFF59E0B).copy(alpha = 0.20f),
                accentTint = Color(0xFFFDE68A),
            )
            OttMetaRow(
                icon = Icons.Rounded.Create,
                label = "Lyricist",
                value = info?.lyricists?.takeIf { it.isNotEmpty() }?.joinToString(", "),
                loading = loading && info == null,
                accentBg = Color(0xFF10B981).copy(alpha = 0.20f),
                accentTint = Color(0xFFA7F3D0),
            )
            OttMetaRow(
                icon = Icons.Rounded.Tune,
                label = "Music Producer",
                value = info?.musicProducers?.takeIf { it.isNotEmpty() }?.joinToString(", "),
                loading = loading && info == null,
                accentBg = Color(0xFF06B6D4).copy(alpha = 0.18f),
                accentTint = Color(0xFFA5F3FC),
            )
            OttMetaRow(
                icon = Icons.Rounded.Groups,
                label = "Featuring Artists",
                value = info?.featuringArtists?.takeIf { it.isNotEmpty() }?.joinToString(", "),
                loading = loading && info == null,
            )
        }

        // Section 3: ADDITIONAL DETAILS
        InfoSectionHeader("ADDITIONAL DETAILS")
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            OttMetaRow(
                icon = Icons.Rounded.Business,
                label = "Record Label",
                value = info?.recordLabel,
                loading = loading && info == null,
            )
            OttMetaRow(
                icon = Icons.Rounded.Movie,
                label = "Production House",
                value = info?.productionHouse,
                loading = loading && info == null,
            )
            OttMetaRow(
                icon = Icons.Rounded.Style,
                label = "Genre",
                value = info?.genre,
                loading = loading && info == null,
            )
            OttMetaRow(
                icon = Icons.Rounded.Schedule,
                label = "Duration",
                value = info?.formattedDuration ?: song.durationText?.takeIf(String::isNotBlank),
                loading = loading && info == null,
            )
        }

        // Section 4: EXPANDABLE FULL CREDITS & VERIFIED SOURCES
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(16.dp))
                .background(Color.White.copy(alpha = 0.055f))
                .border(0.75.dp, Color.White.copy(alpha = 0.12f), RoundedCornerShape(16.dp)),
        ) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .clickable { fullCreditsExpanded = !fullCreditsExpanded }
                    .padding(horizontal = 14.dp, vertical = 12.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Icon(
                    imageVector = Icons.Rounded.Memory,
                    contentDescription = null,
                    tint = Color.White.copy(alpha = 0.8f),
                    modifier = Modifier.size(16.dp),
                )
                Spacer(Modifier.width(8.dp))
                Text(
                    text = "Full Credits",
                    color = Color.White,
                    fontSize = 14.sp,
                    fontWeight = FontWeight.SemiBold,
                    modifier = Modifier.weight(1f),
                )
                Text(
                    text = "$sourceCount ${if (sourceCount == 1) "source" else "sources"}",
                    color = Color.White.copy(alpha = 0.55f),
                    fontSize = 11.5.sp,
                    fontWeight = FontWeight.Medium,
                )
                Spacer(Modifier.width(6.dp))
                Icon(
                    imageVector = if (fullCreditsExpanded) Icons.Rounded.KeyboardArrowUp else Icons.Rounded.KeyboardArrowDown,
                    contentDescription = null,
                    tint = Color.White.copy(alpha = 0.7f),
                    modifier = Modifier.size(20.dp),
                )
            }

            AnimatedVisibility(
                visible = fullCreditsExpanded,
                enter = expandVertically() + fadeIn(),
                exit = shrinkVertically() + fadeOut(),
            ) {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(start = 12.dp, end = 12.dp, bottom = 12.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    OttMetaRow(
                        icon = Icons.Rounded.Memory,
                        label = "Arranger / Programmer",
                        value = info?.arrangersProgrammers?.takeIf { it.isNotEmpty() }?.joinToString(", "),
                        loading = loading && info == null,
                    )
                    OttMetaRow(
                        icon = Icons.Rounded.Style,
                        label = "Release Version",
                        value = info?.releaseVersion ?: "Original",
                        loading = false,
                    )
                    OttMetaRow(
                        icon = Icons.Rounded.Verified,
                        label = "ISRC",
                        value = info?.isrc,
                        loading = loading && info == null,
                    )
                    if (info != null && (!info.views.isNullOrBlank() || !info.likes.isNullOrBlank())) {
                        val stats = listOfNotNull(
                            info.views?.let { "${compactCount(it)} views" },
                            info.likes?.let { "$it likes" },
                            info.comments?.let { "$it comments" },
                        ).joinToString(" • ")
                        if (stats.isNotBlank()) {
                            OttMetaRow(
                                icon = Icons.Rounded.Info,
                                label = "Track Stats",
                                value = stats,
                                loading = false,
                            )
                        }
                    }

                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(12.dp))
                            .background(Color.Black.copy(alpha = 0.28f))
                            .padding(horizontal = 12.dp, vertical = 10.dp),
                        verticalArrangement = Arrangement.spacedBy(4.dp),
                    ) {
                        Text(
                            text = "OFFICIAL VERIFICATION SOURCES",
                            color = Color.White.copy(alpha = 0.55f),
                            fontSize = 10.5.sp,
                            fontWeight = FontWeight.Bold,
                            letterSpacing = 0.8.sp,
                        )
                        val sources = info?.sources.orEmpty()
                        if (sources.isNotEmpty()) {
                            sources.forEach { src ->
                                Text(
                                    text = "• ${src.name}",
                                    color = Color.White.copy(alpha = 0.84f),
                                    fontSize = 12.sp,
                                    lineHeight = 16.sp,
                                )
                            }
                        } else {
                            Text(
                                text = if (loading) {
                                    "Checking official catalogs and distribution credits…"
                                } else {
                                    "No external official catalog sources verified yet."
                                },
                                color = Color.White.copy(alpha = 0.5f),
                                fontSize = 12.sp,
                                fontStyle = FontStyle.Italic,
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun InfoSectionHeader(title: String) {
    Text(
        text = title,
        color = Color.White.copy(alpha = 0.58f),
        fontSize = 11.sp,
        fontWeight = FontWeight.Bold,
        letterSpacing = 1.1.sp,
        modifier = Modifier.padding(horizontal = 4.dp),
    )
}

@Composable
private fun OttMetaRow(
    icon: ImageVector,
    label: String,
    value: String?,
    loading: Boolean,
    fallback: String = OFFICIAL_CREDIT_UNAVAILABLE,
    accentBg: Color = Color.White.copy(alpha = 0.10f),
    accentTint: Color = Color.White.copy(alpha = 0.82f),
) {
    val available = !value.isNullOrBlank()
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(13.dp))
            .background(Color.White.copy(alpha = 0.055f))
            .padding(horizontal = 12.dp, vertical = 10.dp),
        verticalAlignment = Alignment.Top,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Box(
            modifier = Modifier
                .size(28.dp)
                .clip(RoundedCornerShape(8.dp))
                .background(accentBg),
            contentAlignment = Alignment.Center,
        ) {
            Icon(
                imageVector = icon,
                contentDescription = null,
                tint = accentTint,
                modifier = Modifier.size(15.dp),
            )
        }
        Column(Modifier.weight(1f)) {
            Text(
                text = label.uppercase(),
                color = Color.White.copy(alpha = 0.55f),
                fontSize = 10.5.sp,
                fontWeight = FontWeight.SemiBold,
                letterSpacing = 0.6.sp,
            )
            Spacer(Modifier.height(2.dp))
            if (loading) {
                CircularProgressIndicator(
                    color = Color.White.copy(alpha = 0.5f),
                    strokeWidth = 1.5.dp,
                    modifier = Modifier.size(12.dp),
                )
            } else {
                Text(
                    text = if (available) value else fallback,
                    color = if (available) Color.White.copy(alpha = 0.95f) else Color.White.copy(alpha = 0.45f),
                    style = MaterialTheme.typography.bodyMedium.copy(
                        fontSize = 13.5.sp,
                        lineHeight = 18.sp,
                        fontWeight = if (available) FontWeight.Medium else FontWeight.Normal,
                        fontStyle = if (available) FontStyle.Normal else FontStyle.Italic,
                    ),
                )
            }
        }
    }
}
