package app.pillion.ui

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.os.PowerManager
import android.provider.Settings
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.clickable
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pillion.BuildConfig
import app.pillion.R
import app.pillion.data.ThemeMode
import app.pillion.data.VoiceLanguage
import app.pillion.safety.SafetyState
import app.pillion.pillion
import app.pillion.ui.components.PillButton
import app.pillion.ui.components.PillionCard
import app.pillion.ui.components.ScreenHeader
import app.pillion.ui.components.SectionTitle
import app.pillion.ui.theme.Pillion
import app.pillion.ui.theme.Space
import kotlinx.coroutines.delay

private enum class SettingsDetail { Battery, WhatsApp, DemoOrder, CrashCheck, About, Debug }

@Composable
fun SettingsRoute(onBack: () -> Unit, onOpenRide: () -> Unit, viewModel: RideViewModel, debugUnlocked: Boolean, onUnlockDebug: () -> Unit) {
    val context = LocalContext.current
    val prefs = context.pillion.uiPrefs
    val contacts = context.pillion.contacts
    val themeMode by prefs.themeMode.collectAsStateWithLifecycle()
    val voiceLanguage by prefs.voiceLanguage.collectAsStateWithLifecycle()
    val subtitles by prefs.subtitles.collectAsStateWithLifecycle()
    val savedName by contacts.riderName.collectAsStateWithLifecycle()
    var name by rememberSaveable(savedName) { mutableStateOf(savedName) }
    var detail by rememberSaveable { mutableStateOf<SettingsDetail?>(null) }
    var versionTaps by remember { mutableIntStateOf(0) }
    LaunchedEffect(versionTaps) {
        if (versionTaps == 0) return@LaunchedEffect
        delay(450)
        versionTaps = 0
        detail = SettingsDetail.About
    }
    // Battery settings change outside the app; re-check on every return.
    var resumes by remember { mutableIntStateOf(0) }
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { resumes++ }
    val batteryOk = remember(resumes) {
        context.getSystemService(PowerManager::class.java)?.isIgnoringBatteryOptimizations(context.packageName) ?: true
    }
    val colors = Pillion.colors
    val saveAndBack = {
        if (name.trim() != savedName) contacts.setRiderName(name)
        onBack()
    }
    BackHandler(onBack = saveAndBack)

    Column(Modifier.fillMaxSize().safeDrawingPadding()) {
        ScreenHeader(stringResource(R.string.settings), saveAndBack)
        Column(
            Modifier
                .verticalScroll(rememberScrollState())
                .padding(start = Space.gutter, end = Space.gutter, top = Space.s, bottom = Space.xl),
            verticalArrangement = Arrangement.spacedBy(Space.m),
        ) {
            val focusManager = LocalFocusManager.current
            var nameHadFocus by remember { mutableStateOf(false) }
            SectionTitle(stringResource(R.string.settings_name))
            OutlinedTextField(
                value = name,
                onValueChange = { name = it },
                label = { Text(stringResource(R.string.settings_name_field)) },
                singleLine = true,
                shape = MaterialTheme.shapes.medium,
                keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Words, imeAction = ImeAction.Done),
                keyboardActions = KeyboardActions(onDone = {
                    contacts.setRiderName(name)
                    focusManager.clearFocus()
                }),
                modifier = Modifier
                    .fillMaxWidth()
                    .onFocusChanged { state ->
                        if (state.isFocused) nameHadFocus = true
                        else if (nameHadFocus && name.trim() != savedName) contacts.setRiderName(name)
                    },
            )

            SectionTitle(stringResource(R.string.settings_theme))
            ThemeChoice(themeMode, prefs::setThemeMode)

            SectionTitle(stringResource(R.string.settings_language))
            FlowRow(horizontalArrangement = Arrangement.spacedBy(Space.s)) {
                VoiceLanguage.entries.forEach { language ->
                    FilterChip(
                        selected = language == voiceLanguage,
                        onClick = { prefs.setVoiceLanguage(language) },
                        label = { Text(language.label) },
                        colors = FilterChipDefaults.filterChipColors(
                            selectedContainerColor = colors.accent,
                            selectedLabelColor = colors.onAccent,
                        ),
                    )
                }
            }

            PillionCard {
                Row(
                    Modifier.fillMaxWidth().heightIn(min = 48.dp)
                        .toggleable(value = subtitles, role = Role.Switch, onValueChange = prefs::setSubtitles),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(Space.m),
                ) {
                    Column(Modifier.weight(1f)) {
                        Text(stringResource(R.string.settings_subtitles), style = MaterialTheme.typography.titleSmall)
                        SettingsSubtitle(stringResource(R.string.settings_subtitles_note))
                    }
                    Switch(checked = subtitles, onCheckedChange = null)
                }
            }
            AnswerCallsSwitch()

            PillionCard {
                SettingsRow(
                    stringResource(R.string.settings_battery),
                    stringResource(if (batteryOk) R.string.settings_battery_ready else R.string.settings_battery_short),
                    action = if (batteryOk) null else stringResource(R.string.fix),
                    onClick = { detail = SettingsDetail.Battery },
                )
                if (BuildConfig.DEBUG) {
                    HorizontalDivider(color = colors.hairline)
                    SettingsRow(stringResource(R.string.whatsapp_hands_free), stringResource(R.string.settings_whatsapp_short)) { detail = SettingsDetail.WhatsApp }
                }
                HorizontalDivider(color = colors.hairline)
                SettingsRow(stringResource(R.string.test_order_title), stringResource(R.string.settings_test_number_short)) { detail = SettingsDetail.DemoOrder }
                HorizontalDivider(color = colors.hairline)
                SettingsRow(stringResource(R.string.settings_try_crash), stringResource(R.string.settings_crash_short)) { detail = SettingsDetail.CrashCheck }
                HorizontalDivider(color = colors.hairline)
                SettingsRow(stringResource(R.string.settings_version, BuildConfig.VERSION_NAME), stringResource(R.string.settings_credits_short)) {
                    when {
                        !BuildConfig.DEBUG || debugUnlocked -> detail = SettingsDetail.About
                        versionTaps == 4 -> {
                            versionTaps = 0
                            onUnlockDebug()
                            detail = SettingsDetail.Debug
                        }
                        else -> versionTaps++
                    }
                }
                if (BuildConfig.DEBUG && debugUnlocked) {
                    HorizontalDivider(color = colors.hairline)
                    SettingsRow(stringResource(R.string.debug_tools), stringResource(R.string.settings_debug_short)) { detail = SettingsDetail.Debug }
                }
            }
        }
    }

    detail?.let { item ->
        val title = when (item) {
            SettingsDetail.Battery -> R.string.settings_battery
            SettingsDetail.WhatsApp -> R.string.whatsapp_hands_free
            SettingsDetail.DemoOrder -> R.string.test_order_title
            SettingsDetail.CrashCheck -> R.string.settings_try_crash
            SettingsDetail.About -> R.string.settings_about
            SettingsDetail.Debug -> R.string.debug_tools
        }
        PillionSheet(onDismiss = { detail = null }) {
            SectionTitle(stringResource(title))
            when (item) {
                SettingsDetail.Battery -> {
                    Text(stringResource(if (batteryOk) R.string.settings_battery_ok else R.string.setup_battery))
                    if (isColorOsFamily()) Text(stringResource(R.string.setup_battery_oem), color = colors.inkSecondary)
                    if (!batteryOk) PillButton(stringResource(R.string.fix), { context.askToIgnoreBatteryOptimization() },
                        container = colors.accent, content = colors.onAccent, minHeight = 48.dp)
                }
                SettingsDetail.WhatsApp -> {
                    Text(stringResource(R.string.whatsapp_accessibility_description), color = colors.inkSecondary)
                    TextButton(onClick = { context.startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)) }) {
                        Text(stringResource(R.string.whatsapp_accessibility_open))
                    }
                }
                SettingsDetail.DemoOrder -> DemoOrderNumber()
                SettingsDetail.CrashCheck -> TryCrashCheck(onStarted = onOpenRide)
                SettingsDetail.About -> {
                    Text(stringResource(R.string.settings_version, BuildConfig.VERSION_NAME), style = MaterialTheme.typography.titleMedium)
                    Text(stringResource(R.string.settings_about_body), color = colors.inkSecondary)
                    Text(stringResource(R.string.settings_licences), color = colors.inkSecondary)
                }
                SettingsDetail.Debug -> {
                    Text(stringResource(R.string.settings_debug_backend, BuildConfig.BACKEND_URL), color = colors.inkSecondary)
                    PillButton(stringResource(R.string.settings_debug_first_run), { prefs.setFirstRunDone(false) },
                        container = colors.surfaceHigh, content = colors.ink, minHeight = 48.dp)
                    DebugSafetyCard(viewModel, rideActive = viewModel.uiState.value.rideActive)
                    DebugScanCard { source, load -> viewModel.scanImage(source, load); onOpenRide() }
                }
            }
        }
    }
}

@Composable
private fun SettingsRow(title: String, subtitle: String, action: String? = null, onClick: () -> Unit) {
    val colors = Pillion.colors
    Row(
        Modifier.fillMaxWidth().heightIn(min = 48.dp).clickable(role = Role.Button, onClick = onClick).padding(vertical = Space.xs),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Space.s),
    ) {
        Column(Modifier.weight(1f)) {
            Text(title, style = MaterialTheme.typography.titleSmall, color = colors.ink)
            SettingsSubtitle(subtitle)
        }
        if (action != null) Text(action, style = MaterialTheme.typography.labelMedium, color = colors.accent,
            modifier = Modifier.background(colors.surfaceHigh, MaterialTheme.shapes.small).padding(horizontal = Space.s, vertical = Space.xs))
    }
}

@Composable
private fun SettingsSubtitle(text: String) {
    Text(text, style = MaterialTheme.typography.bodySmall, color = Pillion.colors.inkSecondary, maxLines = 1, overflow = TextOverflow.Ellipsis)
}

/** The permissions "Answer calls by voice" needs: call state, the caller's number, answer / decline. */
private val CALL_PERMISSIONS = arrayOf(
    Manifest.permission.READ_PHONE_STATE,
    Manifest.permission.ANSWER_PHONE_CALLS,
)

/** Off by default; turning it on asks for [CALL_PERMISSIONS] and stays off unless all are granted. */
@Composable
private fun AnswerCallsSwitch() {
    val context = LocalContext.current
    val prefs = context.pillion.uiPrefs
    val on by prefs.answerCalls.collectAsStateWithLifecycle()
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) {
        if (prefs.answerCalls.value && CALL_PERMISSIONS.any { context.checkSelfPermission(it) != PackageManager.PERMISSION_GRANTED }) {
            prefs.setAnswerCalls(false)
        }
    }
    var denied by rememberSaveable { mutableStateOf(false) }
    val request = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { result ->
        val granted = CALL_PERMISSIONS.all { result[it] == true || context.checkSelfPermission(it) == PackageManager.PERMISSION_GRANTED }
        denied = !granted
        prefs.setAnswerCalls(granted)
    }
    val colors = Pillion.colors
    PillionCard {
        Row(
            Modifier
                .fillMaxWidth()
                .toggleable(value = on, role = Role.Switch) { turnOn ->
                    when {
                        !turnOn -> prefs.setAnswerCalls(false)
                        CALL_PERMISSIONS.all { context.checkSelfPermission(it) == PackageManager.PERMISSION_GRANTED } -> prefs.setAnswerCalls(true)
                        else -> request.launch(CALL_PERMISSIONS + Manifest.permission.READ_CALL_LOG)
                    }
                },
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Space.m),
        ) {
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(stringResource(R.string.settings_calls_switch), style = MaterialTheme.typography.titleSmall, color = colors.ink)
                SettingsSubtitle(stringResource(R.string.settings_calls_note))
            }
            Switch(checked = on, onCheckedChange = null)
        }
        if (denied && !on) {
            Text(stringResource(R.string.settings_calls_denied), style = MaterialTheme.typography.bodySmall, color = colors.inkSecondary)
        }
    }
}

/**
 * The demo order has no customer number (so it can't reach a stranger). To try "message the
 * customer" and "call the customer", the rider gives it a number they own. Kept on this phone.
 */
@Composable
private fun DemoOrderNumber() {
    val orders = LocalContext.current.pillion.orders
    val order by orders.order.collectAsStateWithLifecycle()
    var saved by rememberSaveable { mutableStateOf(orders.demoCustomerPhone()) }
    var phone by rememberSaveable { mutableStateOf(saved) }
    val colors = Pillion.colors
    PillionCard {
        Text(stringResource(R.string.test_order_body), style = MaterialTheme.typography.bodyMedium, color = colors.ink)
        OutlinedTextField(
            value = phone,
            onValueChange = { phone = it },
            label = { Text(stringResource(R.string.test_order_phone)) },
            singleLine = true,
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Phone),
            modifier = Modifier.fillMaxWidth(),
        )
        if (!order.isDemo) Text(stringResource(R.string.test_order_not_active), style = MaterialTheme.typography.bodySmall, color = colors.inkSecondary)
        PillButton(
            stringResource(R.string.save),
            onClick = {
                orders.setDemoCustomerPhone(phone)
                saved = phone.trim()
            },
            enabled = phone.trim() != saved,
            container = colors.surfaceHigh,
            content = colors.ink,
            minHeight = 48.dp,
        )
    }
}

/**
 * Exercises the detector and alert countdown on a synthetic trace, without contacting anyone.
 */
@Composable
internal fun TryCrashCheck(onStarted: () -> Unit, canStart: () -> Boolean = { true }) {
    val context = LocalContext.current
    val safety = context.pillion.safety
    val safetyState by safety.state.collectAsStateWithLifecycle()
    var needsRide by remember { mutableStateOf(false) }
    val colors = Pillion.colors
    PillionCard {
        Text(stringResource(R.string.settings_try_crash_body), style = MaterialTheme.typography.bodyMedium, color = colors.ink)
        if (needsRide) Text(stringResource(R.string.settings_try_crash_needs_ride), style = MaterialTheme.typography.bodyMedium, color = colors.caution)
        PillButton(
            stringResource(R.string.settings_try_crash_button),
            onClick = {
                if (!canStart()) return@PillButton
                if (safety.simulateCrash()) onStarted() else needsRide = true
            },
            enabled = safetyState == SafetyState.Idle,
            container = colors.surfaceHigh,
            content = colors.ink,
            minHeight = 48.dp,
        )
    }
}

/** System / Light / Dark as three round choices; the chosen one is filled. */
@Composable
private fun ThemeChoice(selected: ThemeMode, onSelect: (ThemeMode) -> Unit) {
    val colors = Pillion.colors
    FlowRow(
        modifier = Modifier.selectableGroup(),
        horizontalArrangement = Arrangement.spacedBy(Space.s),
        verticalArrangement = Arrangement.spacedBy(Space.s),
    ) {
        ThemeMode.entries.forEach { mode ->
            val (label, icon) = when (mode) {
                ThemeMode.System -> R.string.theme_system to R.drawable.ic_brightness_auto
                ThemeMode.Light -> R.string.theme_light to R.drawable.ic_light_mode
                ThemeMode.Dark -> R.string.theme_dark to R.drawable.ic_dark_mode
            }
            val on = mode == selected
            PillButton(
                text = stringResource(label),
                onClick = { onSelect(mode) },
                icon = icon,
                container = if (on) colors.ink else colors.surfaceHigh,
                content = if (on) colors.background else colors.ink,
                minHeight = 48.dp,
                modifier = Modifier.semantics { this.selected = on },
            )
        }
    }
}
