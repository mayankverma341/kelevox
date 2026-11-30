package app.pillion.ui

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.size
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import app.pillion.R
import app.pillion.pillion
import app.pillion.ui.components.PillButton
import app.pillion.ui.components.PillionCard
import app.pillion.ui.theme.Pillion
import app.pillion.ui.theme.Space

internal enum class MicPrompt { None, Rationale, Denied }

/** What keeps crash detection or the SOS from working fully; each has a fix. */
internal enum class SetupIssue { NoContacts, Sms, Location, Notifications, FullScreenAlerts, BatteryOptimization, HindiVoice }

/**
 * One quiet line ("Safety setup · 2 things to fix"); tap the card to see and fix each item. In
 * the ride's sheet it starts open.
 */
@Composable
internal fun SetupCard(
    issues: List<SetupIssue>,
    onFix: (SetupIssue) -> Unit,
    initiallyOpen: Boolean = false,
    onDismiss: (() -> Unit)?,
) {
    val colors = Pillion.colors
    var open by rememberSaveable { mutableStateOf(initiallyOpen) }
    val collapsible = !initiallyOpen
    PillionCard(
        onClick = if (!open) ({ open = true }) else null,
        onClickLabel = stringResource(R.string.expand),
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .clip(MaterialTheme.shapes.medium)
                .then(
                    if (open && collapsible) {
                        Modifier.clickable(onClickLabel = stringResource(R.string.collapse)) { open = false }
                    } else {
                        Modifier
                    }
                ),
            horizontalArrangement = Arrangement.spacedBy(14.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Icon(painterResource(R.drawable.ic_shield), contentDescription = null, tint = colors.danger, modifier = Modifier.size(24.dp))
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(stringResource(R.string.setup_title), style = MaterialTheme.typography.titleMedium, color = colors.ink, modifier = Modifier.semantics { heading() })
                Text(
                    pluralStringResource(R.plurals.setup_count, issues.size, issues.size),
                    style = MaterialTheme.typography.bodyMedium,
                    color = colors.inkSecondary,
                )
            }
            if (collapsible) {
                Icon(
                    painterResource(if (open) R.drawable.ic_expand_less else R.drawable.ic_expand_more),
                    contentDescription = null,
                    tint = colors.ink,
                    modifier = Modifier.size(24.dp),
                )
            }
        }
        if (!open) return@PillionCard
        Text(stringResource(R.string.setup_body), style = MaterialTheme.typography.bodyMedium, color = colors.inkSecondary)
        issues.forEach { issue ->
            HorizontalDivider(color = colors.hairline)
            val (text, action) = when (issue) {
                SetupIssue.NoContacts -> R.string.setup_no_contacts to R.string.add
                SetupIssue.Sms -> R.string.setup_sms to R.string.allow
                SetupIssue.Location -> R.string.setup_location to R.string.allow
                SetupIssue.Notifications -> R.string.setup_notifications to R.string.allow
                SetupIssue.FullScreenAlerts -> R.string.setup_full_screen to R.string.allow
                SetupIssue.BatteryOptimization -> R.string.setup_battery to R.string.fix
                SetupIssue.HindiVoice -> R.string.setup_hindi_voice to R.string.install
            }
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Space.m)) {
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text(stringResource(text), style = MaterialTheme.typography.bodyMedium, color = colors.ink)
                    if (issue == SetupIssue.BatteryOptimization && isColorOsFamily()) {
                        Text(stringResource(R.string.setup_battery_oem), style = MaterialTheme.typography.bodySmall, color = colors.inkSecondary)
                    }
                }
                PillButton(stringResource(action), onClick = { onFix(issue) }, minHeight = 48.dp, container = colors.surfaceHigh, content = colors.ink)
            }
        }
        if (onDismiss != null) {
            TextButton(onClick = onDismiss, modifier = Modifier.align(Alignment.End)) {
                Text(stringResource(R.string.dismiss), color = colors.inkSecondary)
            }
        }
    }
}

internal fun Context.safetySetupIssues(contactCount: Int): List<SetupIssue> = buildList {
    if (contactCount == 0) add(SetupIssue.NoContacts)
    if (!granted(Manifest.permission.SEND_SMS)) add(SetupIssue.Sms)
    if (!granted(Manifest.permission.ACCESS_FINE_LOCATION) && !granted(Manifest.permission.ACCESS_COARSE_LOCATION)) add(SetupIssue.Location)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && !granted(Manifest.permission.POST_NOTIFICATIONS)) add(SetupIssue.Notifications)
    if (!pillion.safety.canShowOverLockScreen()) add(SetupIssue.FullScreenAlerts)
    if (getSystemService(PowerManager::class.java)?.isIgnoringBatteryOptimizations(packageName) == false) add(SetupIssue.BatteryOptimization)
    if (pillion.safety.alarm.hindiVoiceMissing) add(SetupIssue.HindiVoice)
}

// Realme, OPPO and OnePlus (ColorOS) stop background apps beyond Android's own battery optimisation.
internal fun isColorOsFamily() = Build.MANUFACTURER.lowercase() in setOf("realme", "oppo", "oneplus")

internal fun Context.granted(permission: String) =
    ContextCompat.checkSelfPermission(this, permission) == PackageManager.PERMISSION_GRANTED

internal fun Context.hasMicPermission() = granted(Manifest.permission.RECORD_AUDIO)

internal fun Context.openAppSettings() {
    startSafely(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", packageName, null)))
}

internal fun Context.openFullScreenAlertSettings() {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
        startSafely(Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, Uri.fromParts("package", packageName, null)))
    }
}

/** Android's own "stop optimising battery usage?" dialog; the list screen if a phone lacks it. */
fun Context.askToIgnoreBatteryOptimization() {
    val ask = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.fromParts("package", packageName, null))
    if (!startSafely(ask)) startSafely(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
}

internal fun Context.startSafely(intent: Intent): Boolean =
    runCatching { startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }.isSuccess
