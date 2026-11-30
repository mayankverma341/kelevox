package app.pillion.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.key
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.pillion.R
import app.pillion.ui.components.glass
import app.pillion.ui.theme.Pillion
import app.pillion.ui.theme.RideType
import app.pillion.ui.theme.Space
import app.pillion.voice.Speaker
import app.pillion.voice.TranscriptLine

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun PillionSheet(onDismiss: () -> Unit, content: @Composable () -> Unit) {
    ModalBottomSheet(onDismissRequest = onDismiss, containerColor = Pillion.colors.background) {
        Column(
            Modifier
                .verticalScroll(rememberScrollState())
                .padding(start = Space.gutter, end = Space.gutter, bottom = Space.xl),
            verticalArrangement = Arrangement.spacedBy(Space.m),
        ) { content() }
    }
}

/** A glanceable caption over the ride controls. Tap for the full conversation. */
@Composable
internal fun SayBlock(
    lines: List<TranscriptLine>,
    subtitles: Map<String, String>,
    onExpand: () -> Unit,
    onSetupChip: (() -> Unit)?,
    modifier: Modifier = Modifier,
) {
    val colors = Pillion.colors
    val latest = lines.lastOrNull { it.speaker != Speaker.Action }
    val action = lines.lastOrNull()?.takeIf { it.speaker == Speaker.Action && (it.failed || it.isSetupWarning()) }
    Column(
        modifier
            .fillMaxWidth()
            .heightIn(min = 48.dp)
            .clickable(onClickLabel = stringResource(R.string.transcript_expand), onClick = onExpand),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        if (latest == null) {
            Text(stringResource(R.string.transcript_listening_hint), style = RideType.secondary, color = colors.inkSecondary)
        } else {
            key(latest.key) {
                val interrupted = if (latest.interrupted) " — ${stringResource(R.string.interrupted)}" else ""
                val speaker = speakerName(latest)
                Text(
                    latest.text + interrupted,
                    style = RideType.latest,
                    color = colors.ink,
                    maxLines = 3,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier
                        .alpha(if (latest.isFinal) 1f else 0.72f)
                        .semantics { contentDescription = "$speaker: ${latest.text}$interrupted" },
                )
                subtitles[latest.text]?.let { subtitle ->
                    val subtitleDescription = stringResource(R.string.subtitle_description, subtitle)
                    Text(
                        subtitle,
                        style = RideType.subtitle,
                        color = colors.inkSecondary,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.semantics { contentDescription = subtitleDescription },
                    )
                }
            }
        }
        if (action != null) key(action.key) { ActionChip(action, onClick = onSetupChip.takeIf { action.isSetupWarning() }) }
    }
}

private fun TranscriptLine.isSetupWarning() = speaker == Speaker.Action && text.startsWith("⚠ SOS not set up")

@Composable
private fun ActionChip(line: TranscriptLine, onClick: (() -> Unit)? = null) {
    val colors = Pillion.colors
    val (icon, tint, meaning) = when {
        line.text.startsWith("↻") -> Triple(R.drawable.ic_sync, colors.inkSecondary, R.string.action_update)
        line.text.startsWith("☕") -> Triple(R.drawable.ic_bedtime, colors.ink, R.string.action_reminder)
        line.text.startsWith("👤") -> Triple(R.drawable.ic_call, colors.ink, R.string.action_family)
        line.text.startsWith("⚠") -> Triple(R.drawable.ic_warning, colors.danger, R.string.action_warning)
        line.failed || line.text.startsWith("✗") -> Triple(R.drawable.ic_error, colors.danger, R.string.action_failed)
        else -> Triple(R.drawable.ic_check_circle, colors.success, R.string.action_done)
    }
    val openLabel = stringResource(R.string.setup_open)
    Row(
        modifier = Modifier
            .glass(colors, CircleShape)
            .clip(CircleShape)
            .then(if (onClick != null) Modifier.clickable(onClickLabel = openLabel, role = Role.Button, onClick = onClick) else Modifier)
            .heightIn(min = if (onClick != null) 48.dp else 0.dp)
            .padding(horizontal = 14.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Space.s),
    ) {
        Icon(painterResource(icon), contentDescription = stringResource(meaning), tint = tint, modifier = Modifier.size(20.dp))
        Text(line.text.trimStart { !it.isLetterOrDigit() }, style = MaterialTheme.typography.labelLarge, color = colors.ink, modifier = Modifier.weight(1f, fill = false))
        if (onClick != null) Icon(painterResource(R.drawable.ic_chevron_right), contentDescription = null, tint = colors.ink, modifier = Modifier.size(20.dp))
    }
}

/** The whole conversation, following the newest line. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun TranscriptSheet(
    lines: List<TranscriptLine>,
    subtitles: Map<String, String>,
    onSetupChip: (() -> Unit)?,
    onDismiss: () -> Unit,
) {
    val colors = Pillion.colors
    val listState = rememberLazyListState(initialFirstVisibleItemIndex = lines.lastIndex.coerceAtLeast(0))
    LaunchedEffect(lines.size) { if (lines.isNotEmpty()) listState.animateScrollToItem(lines.lastIndex) }
    ModalBottomSheet(onDismissRequest = onDismiss, containerColor = colors.background) {
        Text(
            stringResource(R.string.transcript_title),
            style = MaterialTheme.typography.headlineSmall,
            color = colors.ink,
            modifier = Modifier
                .padding(horizontal = Space.gutter)
                .semantics { heading() },
        )
        LazyColumn(
            state = listState,
            modifier = Modifier.fillMaxWidth(),
            contentPadding = PaddingValues(start = Space.gutter, end = Space.gutter, top = Space.m, bottom = Space.xl),
            verticalArrangement = Arrangement.spacedBy(Space.m),
        ) {
            if (lines.isEmpty()) {
                item { Text(stringResource(R.string.transcript_empty), style = MaterialTheme.typography.bodyLarge, color = colors.inkSecondary) }
            }
            items(lines, key = { it.key }) { line ->
                if (line.speaker == Speaker.Action) {
                    ActionChip(line, onClick = onSetupChip.takeIf { line.isSetupWarning() })
                } else {
                    TranscriptBubble(line, subtitles[line.text])
                }
            }
        }
    }
}

@Composable
private fun TranscriptBubble(line: TranscriptLine, subtitle: String?) {
    val colors = Pillion.colors
    val rider = line.speaker == Speaker.Rider
    Column(Modifier.fillMaxWidth(), horizontalAlignment = if (rider) Alignment.End else Alignment.Start) {
        Text(
            stringResource(if (rider) R.string.speaker_rider else R.string.speaker_pillion),
            style = MaterialTheme.typography.labelMedium,
            color = colors.inkSecondary,
            modifier = Modifier.padding(horizontal = Space.xs, vertical = 2.dp),
        )
        Column(
            Modifier
                .widthIn(max = 320.dp)
                .background(if (rider) colors.surfaceHigh else colors.surface, RoundedCornerShape(20.dp))
                .padding(horizontal = Space.m, vertical = 12.dp)
                .alpha(if (line.isFinal) 1f else 0.72f),
            verticalArrangement = Arrangement.spacedBy(Space.xs),
        ) {
            val interrupted = if (line.interrupted) " — ${stringResource(R.string.interrupted)}" else ""
            Text(line.text + interrupted, style = MaterialTheme.typography.bodyLarge, color = colors.ink)
            if (subtitle != null) {
                val description = stringResource(R.string.subtitle_description, subtitle)
                Text(
                    subtitle,
                    style = MaterialTheme.typography.bodyMedium,
                    color = colors.inkSecondary,
                    modifier = Modifier.semantics { contentDescription = description },
                )
            }
        }
    }
}

@Composable
private fun speakerName(line: TranscriptLine): String = when {
    line.speaker != Speaker.Rider -> stringResource(R.string.speaker_pillion)
    line.text.any(::isDevanagari) -> stringResource(R.string.speaker_rider_hindi)
    else -> stringResource(R.string.speaker_rider)
}

private fun isDevanagari(char: Char) = char in 'ऀ'..'ॿ'
