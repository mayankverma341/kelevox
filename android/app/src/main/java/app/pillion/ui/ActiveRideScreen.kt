package app.pillion.ui

import android.os.SystemClock
import androidx.annotation.DrawableRes
import androidx.annotation.StringRes
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pillion.R
import app.pillion.data.Order
import app.pillion.ui.components.GlobeLevel
import app.pillion.ui.components.PillButton
import app.pillion.ui.components.cssShadows
import app.pillion.ui.components.glass
import app.pillion.ui.theme.CssShadow
import app.pillion.ui.theme.MicGradientEnd
import app.pillion.ui.theme.MicGradientStart
import app.pillion.ui.theme.MicRing
import app.pillion.ui.theme.Motion
import app.pillion.ui.theme.Pillion
import app.pillion.ui.theme.RideType
import app.pillion.ui.theme.SosCenter
import app.pillion.ui.theme.SosEdge
import app.pillion.ui.theme.SosMid
import app.pillion.ui.theme.SosShadow
import app.pillion.ui.theme.Space
import app.pillion.ui.theme.Targets
import kotlinx.coroutines.delay
import java.text.NumberFormat
import java.util.Locale

internal data class ShownStatus(@StringRes val label: Int, val dot: Dot, @StringRes val orbDescription: Int)

internal enum class Dot { Idle, Listening, Thinking, Speaking, Alert }

internal fun rideStatusOf(
    status: RideStatus,
    voice: RideVoiceState,
    alertOn: Boolean,
    muted: Boolean,
    inRide: Boolean,
    serverWaking: Boolean,
): ShownStatus = when {
    !inRide -> ShownStatus(R.string.status_idle, Dot.Idle, R.string.orb_dormant)
    alertOn -> ShownStatus(R.string.status_alert, Dot.Alert, R.string.orb_alert)
    status == RideStatus.VoiceOffline -> ShownStatus(R.string.status_voice_offline, Dot.Idle, R.string.orb_offline)
    status == RideStatus.Reconnecting -> ShownStatus(R.string.status_reconnecting, Dot.Idle, R.string.orb_offline)
    status == RideStatus.Connecting && serverWaking -> ShownStatus(R.string.status_waking, Dot.Idle, R.string.orb_connecting)
    status == RideStatus.Connecting -> ShownStatus(R.string.status_connecting, Dot.Idle, R.string.orb_connecting)
    status == RideStatus.Ending -> ShownStatus(R.string.ending_ride, Dot.Idle, R.string.orb_offline)
    status == RideStatus.FamilyOnLine -> ShownStatus(R.string.status_family, Dot.Idle, R.string.orb_family)
    voice == RideVoiceState.Thinking -> ShownStatus(R.string.status_thinking, Dot.Thinking, R.string.orb_thinking)
    voice == RideVoiceState.Speaking -> ShownStatus(R.string.status_speaking, Dot.Speaking, R.string.orb_speaking)
    muted -> ShownStatus(R.string.status_mic_off, Dot.Idle, R.string.orb_muted)
    voice == RideVoiceState.Listening -> ShownStatus(R.string.status_listening, Dot.Listening, R.string.orb_listening)
    else -> ShownStatus(R.string.status_ready, Dot.Idle, R.string.orb_ready)
}

@Composable
internal fun VoicePill(status: ShownStatus) {
    val colors = Pillion.colors
    val (dot, glow) = when (status.dot) {
        Dot.Idle -> colors.dotIdle to null
        Dot.Listening -> colors.dotListening to CssShadow(colors.dotListeningGlow, 0f, 10f)
        Dot.Thinking -> colors.dotThinking to CssShadow(colors.dotThinkingGlow, 0f, 10f)
        Dot.Speaking -> colors.dotSpeaking to colors.dotSpeakingGlow
        Dot.Alert -> colors.alert to null
    }
    val dotColor by animateColorAsState(dot, Motion.color(Pillion.reducedMotion), label = "pillDot")
    val breathing = status.dot == Dot.Listening && !Pillion.reducedMotion
    val alpha = if (breathing) {
        rememberInfiniteTransition(label = "pillDot").animateFloat(
            initialValue = 0.45f,
            targetValue = 1f,
            animationSpec = infiniteRepeatable(tween(1000, easing = CubicBezierEasing(0.42f, 0f, 0.58f, 1f)), RepeatMode.Reverse),
            label = "pillDotAlpha",
        )
    } else {
        null
    }
    val shape = RoundedCornerShape(18.dp)
    Row(
        modifier = Modifier
            .height(36.dp)
            .glass(colors, shape)
            .padding(horizontal = 14.dp)
            .semantics(mergeDescendants = true) { liveRegion = LiveRegionMode.Polite },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Box(
            Modifier
                .size(8.dp)
                .graphicsLayer { this.alpha = alpha?.value ?: 1f }
                .cssShadows(CircleShape, listOfNotNull(glow))
                .background(dotColor, CircleShape),
        )
        Text(stringResource(status.label), style = RideType.pill, color = colors.ink, maxLines = 1)
    }
}

@Composable
internal fun RideClock(startedAt: Long, demoVoiceClock: DemoVoiceClock?) {
    val colors = Pillion.colors
    val seconds by produceState(0L, startedAt, demoVoiceClock) {
        do {
            val elapsed = demoVoiceClock?.elapsedAt(SystemClock.elapsedRealtime()) ?: (System.currentTimeMillis() - startedAt)
            value = (elapsed / 1_000).coerceAtLeast(0)
            if (demoVoiceClock != null && demoVoiceClock.runningSince == null) break
            delay(1_000 - elapsed.coerceAtLeast(0) % 1_000)
        }
        while (true)
    }
    val text = if (seconds >= 3_600) {
        "%d:%02d:%02d".format(seconds / 3_600, seconds / 60 % 60, seconds % 60)
    } else {
        "%02d:%02d".format(seconds / 60, seconds % 60)
    }
    val description = pluralStringResource(R.plurals.ride_time_description, (seconds / 60).toInt(), (seconds / 60).toInt())
    Column(horizontalAlignment = Alignment.End, modifier = Modifier.clearAndSetSemantics { contentDescription = description }) {
        Text(text, style = RideType.figure, color = colors.ink)
        Text(stringResource(if (demoVoiceClock == null) R.string.on_ride else R.string.demo_voice_time), style = RideType.caption.copy(fontSize = 12.sp, lineHeight = 16.sp), color = colors.inkSecondary)
    }
}

/** ₹ with Indian digit grouping (₹1,23,456). */
fun rupees(amount: Int): String = "₹" + NumberFormat.getIntegerInstance(Locale("en", "IN")).format(amount)

@Composable
internal fun AlertBanner(onOpen: () -> Unit) {
    PillButton(
        text = stringResource(R.string.safety_alert_banner),
        onClick = onOpen,
        icon = R.drawable.ic_warning,
        container = Pillion.colors.alertScreen,
        content = Color.White,
        minHeight = Targets.rideSmall,
        style = MaterialTheme.typography.titleMedium,
        modifier = Modifier.fillMaxWidth(),
    )
}

@Composable
internal fun NextDropCard(
    order: Order,
    navigationActive: Boolean,
    navigationStatus: String,
    directionsEnabled: Boolean,
    onDirections: () -> Unit,
    onStopDirections: () -> Unit,
    onOpenMaps: () -> Unit,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val colors = Pillion.colors
    val shape = RoundedCornerShape(24.dp)
    Column(
        modifier
            .fillMaxWidth()
            .background(colors.surface, shape)
            .border(1.dp, colors.hairline, shape),
    ) {
        Row(
            Modifier.fillMaxWidth().padding(end = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Row(
                Modifier.weight(1f).clip(shape)
                    .clickable(onClickLabel = stringResource(R.string.order_open), onClick = onClick)
                    .padding(start = 14.dp, top = 12.dp, bottom = 12.dp, end = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Box(Modifier.size(36.dp).background(colors.chipFill, CircleShape), contentAlignment = Alignment.Center) {
                    Icon(painterResource(R.drawable.ic_line_route), contentDescription = null, tint = colors.chipIcon, modifier = Modifier.size(20.dp))
                }
                Column {
                    Text(stringResource(R.string.next_drop_for, order.customerName), style = RideType.caption, color = colors.inkSecondary, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Text(order.dropArea.ifBlank { order.dropAddress }, style = RideType.figure, color = colors.ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
            }
            TextButton(
                enabled = directionsEnabled && !navigationStatus.endsWith("…"),
                onClick = if (navigationActive) onStopDirections else onDirections,
            ) {
                Text(stringResource(if (navigationActive) R.string.ride_stop_directions else R.string.ride_directions))
            }
        }
        if (navigationStatus.isNotBlank() || navigationActive) {
            Text(
                navigationStatus.ifBlank { stringResource(R.string.ride_directions_active) },
                Modifier.padding(start = 16.dp, end = 16.dp, bottom = 12.dp)
                    .semantics { liveRegion = LiveRegionMode.Polite },
                style = RideType.caption,
                color = colors.inkSecondary,
            )
        }
        if (!navigationActive && navigationStatus.isNotBlank() && !navigationStatus.endsWith("…") && order.dropAddress.isNotBlank()) {
            TextButton(onClick = onOpenMaps, modifier = Modifier.padding(horizontal = 8.dp)) {
                Text(stringResource(R.string.open_google_maps))
            }
        }
    }
}

@Composable
internal fun VoiceOfflinePanel(problem: String, onRetry: () -> Unit, modifier: Modifier = Modifier) {
    val colors = Pillion.colors
    Column(
        modifier.fillMaxWidth(),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Space.s)) {
            Icon(painterResource(R.drawable.ic_cloud_off), contentDescription = null, tint = colors.inkSecondary, modifier = Modifier.size(22.dp))
            Text(stringResource(R.string.voice_offline_title), style = RideType.latest.copy(fontSize = 24.sp, lineHeight = 32.sp), color = colors.ink)
        }
        Text(problem, style = RideType.subtitle, color = colors.inkSecondary)
        GlassPill(
            text = stringResource(R.string.retry_voice),
            onClick = onRetry,
            icon = R.drawable.ic_refresh,
            height = 56.dp,
        )
    }
}

@Composable
internal fun RideControls(
    ending: Boolean,
    alertOn: Boolean,
    muted: Boolean,
    listening: Boolean,
    globeLevel: GlobeLevel,
    onEndRide: () -> Unit,
    onSos: () -> Unit,
    onToggleMute: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val haptics = LocalHapticFeedback.current
    val largeText = LocalDensity.current.fontScale > 1.3f
    val main = @Composable { buttonModifier: Modifier ->
        GlassPill(
            text = stringResource(if (ending) R.string.ending_ride else R.string.end_ride),
            onClick = {
                haptics.performHapticFeedback(HapticFeedbackType.Confirm)
                onEndRide()
            },
            enabled = !ending && !alertOn,
            stopSquare = true,
            modifier = buttonModifier,
        )
    }
    val mic = @Composable {
        MicButton(muted = muted, listening = listening, level = globeLevel, enabled = !ending, onToggle = onToggleMute)
    }
    val sos = @Composable { SosButton(enabled = !alertOn, onClick = onSos) }
    if (largeText) {
        Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(Space.m)) {
            main(Modifier.fillMaxWidth())
            Row(horizontalArrangement = Arrangement.spacedBy(14.dp), verticalAlignment = Alignment.CenterVertically) {
                mic()
                sos()
            }
        }
    } else {
        Row(
            modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(14.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            mic()
            main(Modifier.weight(1f))
            sos()
        }
    }
}

@Composable
private fun GlassPill(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    @DrawableRes icon: Int? = null,
    stopSquare: Boolean = false,
    enabled: Boolean = true,
    height: Dp = Targets.ride,
) {
    val colors = Pillion.colors
    val shape = RoundedCornerShape(50)
    Row(
        modifier
            .heightIn(min = height)
            .alpha(if (enabled) 1f else 0.45f)
            .glass(colors, shape)
            .clip(shape)
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .padding(horizontal = Space.m),
        horizontalArrangement = Arrangement.spacedBy(10.dp, Alignment.CenterHorizontally),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (stopSquare) Box(Modifier.size(14.dp).background(colors.ink, RoundedCornerShape(3.dp)))
        if (icon != null) Icon(painterResource(icon), contentDescription = null, tint = colors.ink, modifier = Modifier.size(24.dp))
        Text(text, style = RideType.control, color = colors.ink, textAlign = TextAlign.Center)
    }
}

private fun css135(size: Size): Brush {
    val half = (size.width + size.height) * 0.7071f / 2f
    val center = Offset(size.width / 2, size.height / 2)
    val step = Offset(half * 0.7071f, half * 0.7071f)
    return Brush.linearGradient(listOf(MicGradientStart, MicGradientEnd), start = center - step, end = center + step)
}

@Composable
private fun MicButton(muted: Boolean, listening: Boolean, level: GlobeLevel, enabled: Boolean, onToggle: () -> Unit) {
    val colors = Pillion.colors
    val description = stringResource(R.string.mute_description)
    val stateText = stringResource(if (muted) R.string.mute_state_on else R.string.mute_state_off)
    val ring = remember { listOf(CssShadow(MicRing, 0f, 0f)) }
    Box(
        contentAlignment = Alignment.Center,
        modifier = Modifier
            .size(Targets.rideSmall)
            .graphicsLayer()
            .then(
                if (muted) {
                    Modifier.glass(colors, CircleShape)
                } else {
                    Modifier
                        .cssShadows(CircleShape, listOf(colors.micShadow))
                        .cssShadows(CircleShape, ring, spread = { if (listening) (4f + level.value * 14f).dp else 0.dp })
                        .drawBehind { drawCircle(css135(size)) }
                },
            )
            .clip(CircleShape)
            .toggleable(value = muted, enabled = enabled, role = Role.Switch, onValueChange = { onToggle() })
            .semantics {
                contentDescription = description
                stateDescription = stateText
            },
    ) {
        Icon(
            painterResource(if (muted) R.drawable.ic_line_mic_off else R.drawable.ic_line_mic),
            contentDescription = null,
            tint = if (muted) colors.ink else Color.White,
            modifier = Modifier.size(28.dp),
        )
    }
}

@Composable
private fun SosButton(enabled: Boolean, onClick: () -> Unit) {
    val haptics = LocalHapticFeedback.current
    val description = stringResource(R.string.sos_button_description)
    Box(
        contentAlignment = Alignment.Center,
        modifier = Modifier
            .size(Targets.ride)
            .alpha(if (enabled) 1f else 0.45f)
            .cssShadows(CircleShape, listOf(SosShadow))
            .drawBehind {
                val focus = Offset(size.width * 0.35f, size.height * 0.30f)
                val radius = (Offset(size.width, size.height) - focus).getDistance()
                drawCircle(Brush.radialGradient(0f to SosCenter, 0.6f to SosMid, 1f to SosEdge, center = focus, radius = radius))
            }
            .clip(CircleShape)
            .clickable(enabled = enabled, role = Role.Button) {
                haptics.performHapticFeedback(HapticFeedbackType.LongPress)
                onClick()
            }
            .semantics { contentDescription = description },
    ) {
        Text(
            stringResource(R.string.sos_button),
            style = RideType.control.copy(fontWeight = FontWeight.Bold),
            color = Color.White,
            modifier = Modifier.clearAndSetSemantics {},
        )
    }
}
