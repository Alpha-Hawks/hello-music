package com.music.hellomusic.ui.components

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.MutableTransitionState
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.CheckCircle
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.scale
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.music.hellomusic.R
import com.music.hellomusic.data.AppUpdateChecker
import com.music.hellomusic.data.settings.AppSettings
import dev.chrisbanes.haze.HazeState
import dev.chrisbanes.haze.materials.ExperimentalHazeMaterialsApi
import dev.chrisbanes.haze.materials.HazeMaterials

/** UIAlertController's own metrics: fixed narrow width, 14pt corner, 44pt rows. */
internal val ALERT_WIDTH = 270.dp
internal val ALERT_CORNER = 14.dp
internal val ACTION_HEIGHT = 44.dp

/**
 * The dim behind the alert. Flat on purpose — the glass is the card, and
 * blurring the wallpaper *behind* it too leaves nothing for the card to be
 * frosted against, which is what made this read as a grey box before.
 */
internal val SCRIM_COLOR = Color.Black.copy(alpha = 0.28f)

// The update card is always dark glass, whatever the app's theme: it is an
// announcement over the app, like macOS's update notice, not part of a page.
private val CARD_TINT = Color(0xFF1C1C1E)
private val CARD_STROKE = Color.White.copy(alpha = 0.12f)
private val TEXT = Color.White.copy(alpha = 0.94f)
private val TEXT_MUTED = Color.White.copy(alpha = 0.62f)
private val KEY = Color(0xFFFA2D48)
private val KEY_HI = Color(0xFFFB5C74)
private val CARD_CORNER = 28.dp
private val CARD_MAX_WIDTH = 380.dp
private const val FEATURES_COLLAPSED = 3
private val EXPANDED_MAX_HEIGHT = 260.dp

/**
 * The update popup: a frosted dark card that springs in over the app.
 *
 * Header: the app's icon, "NEW UPDATE AVAILABLE" and the version. Then the
 * release's title and description, and its "what's new" list (the first few,
 * all of them after Explore What's New). Actions: Update Now (downloads the
 * APK with its progress inside the button, then opens the installer), Explore
 * What's New, Remind Me Later, and a close button that hides this release for
 * good.
 *
 * A mandatory update has no close button, no Remind Me Later, and ignores
 * taps outside: the only way on is to update.
 *
 * Sits over the whole app as an overlay rather than an Android Dialog so its
 * glass can sample the same [HazeState] the rest of the app's frosted surfaces use.
 */
@OptIn(ExperimentalHazeMaterialsApi::class)
@Composable
fun UpdateAvailableDialog(
    update: AppUpdateChecker.UpdateInfo,
    hazeState: HazeState,
    onRemindLater: () -> Unit,
    onClose: () -> Unit,
    onUpdateNow: () -> Unit,
    onCancelDownload: () -> Unit,
    onOpenReleasePage: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val reduceDynamicBlur by AppSettings.reduceDynamicBlur.collectAsStateWithLifecycle()
    val state by AppUpdateChecker.download.collectAsStateWithLifecycle()
    var expanded by rememberSaveable(update.version) { mutableStateOf(false) }

    // Enter on first composition; on the way out, play the exit, then report
    // the choice — so the card animates away instead of vanishing.
    val visible = remember { MutableTransitionState(false).apply { targetState = true } }
    var pending by remember { mutableStateOf<(() -> Unit)?>(null) }
    fun leave(action: () -> Unit) {
        if (pending != null) return
        pending = action
        visible.targetState = false
    }
    LaunchedEffect(visible.isIdle, visible.currentState) {
        if (visible.isIdle && !visible.currentState) pending?.let { pending = null; it() }
    }

    val scrimAlpha by animateFloatAsState(if (visible.targetState) 0.55f else 0f, tween(220), label = "scrim")
    Box(
        modifier = modifier
            .fillMaxSize()
            .background(Color.Black.copy(alpha = scrimAlpha))
            .clickable(
                indication = null,
                interactionSource = remember { MutableInteractionSource() },
                // Outside the card reads as Remind Me Later; a mandatory update stays put.
                onClick = { if (!update.mandatory) leave(onRemindLater) },
            )
            .systemBarsPadding(),
        contentAlignment = Alignment.Center,
    ) {
        AnimatedVisibility(
            visibleState = visible,
            enter = fadeIn(tween(220)) +
                scaleIn(spring(dampingRatio = 0.78f, stiffness = Spring.StiffnessMediumLow), initialScale = 0.9f) +
                slideInVertically(spring(stiffness = Spring.StiffnessMediumLow)) { it / 10 },
            exit = fadeOut(tween(160)) + scaleOut(tween(180), targetScale = 0.94f) +
                slideOutVertically(tween(180)) { it / 14 },
        ) {
            val shape = RoundedCornerShape(CARD_CORNER)
            Column(
                modifier = Modifier
                    .padding(horizontal = 20.dp)
                    .widthIn(max = CARD_MAX_WIDTH)
                    .fillMaxWidth()
                    .clip(shape)
                    .then(
                        if (reduceDynamicBlur) {
                            Modifier.background(CARD_TINT.copy(alpha = 0.97f))
                        } else {
                            Modifier.optimizedHazeEffect(
                                state = hazeState,
                                style = HazeMaterials.thick(CARD_TINT),
                            )
                        },
                    )
                    // The soft key-coloured light along the top edge.
                    .background(
                        Brush.verticalGradient(
                            0f to KEY.copy(alpha = 0.22f),
                            0.45f to Color.Transparent,
                        ),
                    )
                    .border(0.8.dp, CARD_STROKE, shape)
                    // Swallow taps so touching the card never reaches the scrim.
                    .clickable(indication = null, interactionSource = remember { MutableInteractionSource() }, onClick = {})
                    .padding(22.dp),
            ) {
                Header(update, onClose = { leave(onClose) })

                Spacer(Modifier.height(16.dp))
                if (update.title.isNotBlank()) {
                    Text(
                        update.title,
                        style = MaterialTheme.typography.titleMedium.copy(fontSize = 18.sp, fontWeight = FontWeight.W700),
                        color = TEXT,
                    )
                    Spacer(Modifier.height(4.dp))
                }
                Text(
                    text = when {
                        update.mandatory -> stringResource(R.string.update_required_body)
                        else -> stringResource(R.string.update_tagline)
                    },
                    style = MaterialTheme.typography.bodyMedium.copy(fontSize = 14.sp, lineHeight = 19.sp),
                    color = TEXT_MUTED,
                )

                Features(update, expanded)

                DownloadProgress(state)

                Spacer(Modifier.height(18.dp))
                PrimaryButton(
                    label = when (val s = state) {
                        is AppUpdateChecker.DownloadState.Downloading ->
                            stringResource(R.string.update_downloading_percent, (s.fraction * 100).toInt())
                        is AppUpdateChecker.DownloadState.Ready -> stringResource(R.string.install_now)
                        is AppUpdateChecker.DownloadState.Failed -> stringResource(R.string.try_again)
                        else -> stringResource(R.string.update_now)
                    },
                    onClick = {
                        if (state is AppUpdateChecker.DownloadState.Downloading) onCancelDownload() else onUpdateNow()
                    },
                )
                if (state is AppUpdateChecker.DownloadState.Downloading) {
                    TextAction(stringResource(R.string.cancel), onCancelDownload)
                }
                if (state is AppUpdateChecker.DownloadState.Failed && update.apkUrl != null) {
                    TextAction(stringResource(R.string.update_browser_download), onOpenReleasePage)
                }

                val hasMore = update.features.size > FEATURES_COLLAPSED || !update.description.isNullOrBlank()
                if (hasMore) {
                    Spacer(Modifier.height(10.dp))
                    SecondaryButton(
                        label = stringResource(if (expanded) R.string.update_show_less else R.string.update_explore),
                        onClick = { expanded = !expanded },
                    )
                }
                if (!update.mandatory) {
                    TextAction(stringResource(R.string.remind_me_later)) { leave(onRemindLater) }
                }
                Text(
                    stringResource(R.string.update_keeps_data),
                    modifier = Modifier.fillMaxWidth().padding(top = 6.dp),
                    style = MaterialTheme.typography.bodySmall.copy(fontSize = 11.sp),
                    color = TEXT_MUTED.copy(alpha = 0.7f),
                    textAlign = TextAlign.Center,
                )
            }
        }
    }
}

@Composable
private fun Header(update: AppUpdateChecker.UpdateInfo, onClose: () -> Unit) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        // The app's own icon, as macOS puts the app's icon on its update notice.
        Box(
            Modifier
                .size(56.dp)
                .clip(RoundedCornerShape(14.dp))
                .background(Brush.verticalGradient(listOf(KEY_HI, KEY))),
            contentAlignment = Alignment.Center,
        ) {
            Image(
                painter = painterResource(R.drawable.ic_logo),
                contentDescription = null,
                colorFilter = ColorFilter.tint(Color.White),
                modifier = Modifier.size(width = 27.dp, height = 30.dp),
            )
        }
        Column(Modifier.padding(start = 14.dp).weight(1f)) {
            Text(
                stringResource(if (update.mandatory) R.string.update_required_label else R.string.update_new_available),
                style = MaterialTheme.typography.labelSmall.copy(fontSize = 11.sp, fontWeight = FontWeight.W700, letterSpacing = 1.2.sp),
                color = if (update.mandatory) Color(0xFFFF9F0A) else KEY_HI,
            )
            Text(
                "v${update.version}",
                style = MaterialTheme.typography.headlineSmall.copy(fontSize = 28.sp, fontWeight = FontWeight.W800, letterSpacing = (-0.5).sp),
                color = TEXT,
            )
        }
        if (!update.mandatory) {
            Box(
                Modifier
                    .size(30.dp)
                    .clip(CircleShape)
                    .background(Color.White.copy(alpha = 0.1f))
                    .clickable(onClick = onClose),
                contentAlignment = Alignment.Center,
            ) {
                Icon(Icons.Rounded.Close, contentDescription = stringResource(R.string.close), tint = TEXT_MUTED, modifier = Modifier.size(18.dp))
            }
        }
    }
}

@Composable
private fun Features(update: AppUpdateChecker.UpdateInfo, expanded: Boolean) {
    if (update.features.isEmpty() && update.description.isNullOrBlank()) return
    Spacer(Modifier.height(16.dp))
    Text(
        stringResource(R.string.whats_new),
        style = MaterialTheme.typography.labelMedium.copy(fontSize = 13.sp, fontWeight = FontWeight.W700),
        color = TEXT,
    )
    Spacer(Modifier.height(8.dp))
    val shown = if (expanded) update.features else update.features.take(FEATURES_COLLAPSED)
    Column(
        Modifier
            .heightIn(max = if (expanded) EXPANDED_MAX_HEIGHT else 1000.dp)
            .verticalScroll(rememberScrollState()),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        shown.forEach { feature ->
            Row(verticalAlignment = Alignment.Top) {
                Icon(Icons.Rounded.CheckCircle, contentDescription = null, tint = KEY_HI, modifier = Modifier.padding(top = 1.dp).size(17.dp))
                Text(
                    feature,
                    modifier = Modifier.padding(start = 10.dp),
                    style = MaterialTheme.typography.bodyMedium.copy(fontSize = 14.sp, lineHeight = 19.sp),
                    color = TEXT,
                )
            }
        }
        if (!expanded && update.features.size > FEATURES_COLLAPSED) {
            Text(
                stringResource(R.string.update_more_features, update.features.size - FEATURES_COLLAPSED),
                modifier = Modifier.padding(start = 27.dp),
                style = MaterialTheme.typography.bodySmall.copy(fontSize = 13.sp),
                color = TEXT_MUTED,
            )
        }
        // The release's longer description, under Explore What's New.
        AnimatedVisibility(
            visible = expanded && !update.description.isNullOrBlank(),
            enter = fadeIn() + expandVertically(),
            exit = fadeOut() + shrinkVertically(),
        ) {
            Text(
                update.description.orEmpty(),
                modifier = Modifier.padding(top = 4.dp),
                style = MaterialTheme.typography.bodyMedium.copy(fontSize = 13.sp, lineHeight = 18.sp),
                color = TEXT_MUTED,
            )
        }
    }
}

@Composable
private fun DownloadProgress(state: AppUpdateChecker.DownloadState) {
    val downloading = state as? AppUpdateChecker.DownloadState.Downloading
    if (downloading != null) {
        val fraction by animateFloatAsState(downloading.fraction, label = "download")
        Spacer(Modifier.height(16.dp))
        Box(
            Modifier
                .fillMaxWidth()
                .height(4.dp)
                .clip(RoundedCornerShape(2.dp))
                .background(Color.White.copy(alpha = 0.12f)),
        ) {
            Box(
                Modifier
                    .fillMaxWidth(fraction.coerceAtLeast(0.02f))
                    .height(4.dp)
                    .clip(RoundedCornerShape(2.dp))
                    .background(Brush.horizontalGradient(listOf(KEY_HI, KEY))),
            )
        }
    }
    if (state is AppUpdateChecker.DownloadState.Failed) {
        Spacer(Modifier.height(12.dp))
        Text(
            state.message,
            style = MaterialTheme.typography.bodySmall.copy(fontSize = 12.sp),
            color = Color(0xFFFF6B6B),
        )
    }
}

@Composable
private fun PrimaryButton(label: String, onClick: () -> Unit) {
    val interaction = remember { MutableInteractionSource() }
    val pressed by interaction.collectIsPressedAsState()
    val scale by animateFloatAsState(if (pressed) 0.97f else 1f, label = "press")
    Box(
        Modifier
            .scale(scale)
            .fillMaxWidth()
            .height(50.dp)
            .clip(RoundedCornerShape(25.dp))
            .background(Brush.verticalGradient(listOf(KEY_HI, KEY)))
            .clickable(interactionSource = interaction, indication = null, onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        Text(label, style = MaterialTheme.typography.titleMedium.copy(fontSize = 16.sp, fontWeight = FontWeight.W700), color = Color.White)
    }
}

@Composable
private fun SecondaryButton(label: String, onClick: () -> Unit) {
    val interaction = remember { MutableInteractionSource() }
    val pressed by interaction.collectIsPressedAsState()
    Box(
        Modifier
            .fillMaxWidth()
            .height(46.dp)
            .clip(RoundedCornerShape(23.dp))
            .background(Color.White.copy(alpha = if (pressed) 0.16f else 0.09f))
            .border(0.6.dp, CARD_STROKE, RoundedCornerShape(23.dp))
            .clickable(interactionSource = interaction, indication = null, onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        Text(label, style = MaterialTheme.typography.titleMedium.copy(fontSize = 15.sp, fontWeight = FontWeight.W600), color = TEXT)
    }
}

@Composable
private fun TextAction(label: String, onClick: () -> Unit) {
    val interaction = remember { MutableInteractionSource() }
    val pressed by interaction.collectIsPressedAsState()
    Box(
        Modifier
            .fillMaxWidth()
            .padding(top = 6.dp)
            .height(40.dp)
            .clip(RoundedCornerShape(20.dp))
            .clickable(interactionSource = interaction, indication = null, onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            label,
            style = MaterialTheme.typography.bodyLarge.copy(fontSize = 15.sp, fontWeight = FontWeight.W500),
            color = if (pressed) TEXT_MUTED.copy(alpha = 0.35f) else TEXT_MUTED,
        )
    }
}

/**
 * Full-bleed action row. Tinted rather than filled, so the two read as equals
 * in weight and only the font differentiates the default action — the alert's
 * whole point is that neither choice is a trap.
 *
 * [destructive] is the one exception to that: an action that deletes something
 * is red in this lineage, because the point there *is* to break the symmetry.
 * It stays a plain row rather than a filled button, so it reads as a warning
 * and not as the thing to press.
 */
@Composable
internal fun AlertAction(
    label: String,
    emphasised: Boolean,
    onClick: () -> Unit,
    enabled: Boolean = true,
    destructive: Boolean = false,
) {
    val interactionSource = remember { MutableInteractionSource() }
    val pressed by interactionSource.collectIsPressedAsState()
    Box(
        modifier = Modifier
            .fillMaxWidth()
            .height(ACTION_HEIGHT)
            // iOS washes the whole row instead of drawing a ripple inside it.
            .background(
                if (pressed) MaterialTheme.colorScheme.onSurface.copy(alpha = 0.09f) else Color.Transparent,
            )
            .clickable(
                enabled = enabled,
                indication = null,
                interactionSource = interactionSource,
                onClick = onClick,
            ),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            text = label,
            style = MaterialTheme.typography.bodyLarge.copy(
                fontSize = 17.sp,
                fontWeight = if (emphasised) FontWeight.W600 else FontWeight.W400,
            ),
            color = (if (destructive) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.primary)
                .copy(alpha = if (enabled) 1f else 0.4f),
        )
    }
}

/** Hairline separator — [HorizontalDivider][androidx.compose.material3.HorizontalDivider]'s 1dp reads as a bar at this scale. */
@Composable
internal fun AlertRule(modifier: Modifier = Modifier) {
    Box(
        modifier
            .fillMaxWidth()
            .height(0.5.dp)
            .background(MaterialTheme.colorScheme.onSurface.copy(alpha = 0.14f)),
    )
}
