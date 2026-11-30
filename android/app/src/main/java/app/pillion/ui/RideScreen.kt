package app.pillion.ui

import android.Manifest
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.speech.tts.TextToSpeech
import android.widget.Toast
import androidx.activity.compose.BackHandler
import androidx.activity.compose.LocalActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.State
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import app.pillion.BuildConfig
import app.pillion.R
import app.pillion.data.DropLocation
import app.pillion.data.EarningsDb
import app.pillion.data.Order
import app.pillion.device.RidePermission
import app.pillion.order.ScanSource
import app.pillion.order.ScanState
import app.pillion.order.loadOrderImage
import app.pillion.pillion
import app.pillion.safety.SafetyState
import app.pillion.ui.components.GlassGlobe
import app.pillion.ui.components.NoticeCard
import app.pillion.ui.components.PillButton
import app.pillion.ui.components.PillionCard
import app.pillion.ui.components.ScreenHeader
import app.pillion.ui.components.pillionBackground
import app.pillion.ui.components.rememberGlobeLevel
import app.pillion.ui.theme.Pillion
import app.pillion.ui.theme.Space
import kotlinx.coroutines.delay

/** Screen entry point: owns the permission flows and wires the ViewModel. */
@Composable
fun RideRoute(
    onOpenSafety: () -> Unit,
    onOpenCamera: () -> Unit,
    onOpenSettings: () -> Unit,
    debugUnlocked: Boolean,
    viewModel: RideViewModel = viewModel(),
) {
    val state by viewModel.uiState.collectAsStateWithLifecycle()
    val order by viewModel.order.collectAsStateWithLifecycle()
    val queue by viewModel.deliveryQueue.collectAsStateWithLifecycle()
    val demoPending by viewModel.demoPending.collectAsStateWithLifecycle()
    val demoVoiceClock by viewModel.demoVoiceClock.collectAsStateWithLifecycle()
    val navigationDestination by viewModel.navigationDestination.collectAsStateWithLifecycle()
    val navigationStatus by viewModel.navigationStatus.collectAsStateWithLifecycle()
    val setAsideOrder by viewModel.setAsideOrder.collectAsStateWithLifecycle()
    val scanState by viewModel.scanState.collectAsStateWithLifecycle()
    val locatingDrop by viewModel.locatingDrop.collectAsStateWithLifecycle()
    val stopToScan by viewModel.stopToScan.collectAsStateWithLifecycle()
    val safetyState by viewModel.safetyState.collectAsStateWithLifecycle()
    val contactCount by viewModel.emergencyContactCount.collectAsStateWithLifecycle()
    val gpsAvailable by viewModel.gpsAvailable.collectAsStateWithLifecycle()
    val approximateLocation by viewModel.approximateLocation.collectAsStateWithLifecycle()
    val riderName by viewModel.riderName.collectAsStateWithLifecycle()
    val today by viewModel.today.collectAsStateWithLifecycle()
    val muted by viewModel.micMuted.collectAsStateWithLifecycle()
    val captions by viewModel.captions.collectAsStateWithLifecycle()
    val subtitlesOn by LocalContext.current.pillion.uiPrefs.subtitles.collectAsStateWithLifecycle()
    val tripSummary by viewModel.tripSummary.collectAsStateWithLifecycle()
    val riderLevel = viewModel.riderLevel.collectAsStateWithLifecycle()
    val voiceState by viewModel.voiceState.collectAsStateWithLifecycle()
    val voicePreview by viewModel.voicePreview.collectAsStateWithLifecycle()
    val context = LocalContext.current
    val activity = LocalActivity.current
    var micPrompt by rememberSaveable { mutableStateOf(MicPrompt.None) }
    var cameraRefused by rememberSaveable { mutableStateOf(false) }

    var gpsNoticeVisible by remember { mutableStateOf(false) }
    var gpsNoticeShown by remember(viewModel.rideStartedAt) { mutableStateOf(false) }
    val needsGpsNotice = state.rideActive && (demoVoiceClock == null || navigationDestination != null)
    LaunchedEffect(needsGpsNotice, gpsAvailable) {
        gpsNoticeVisible = false
        if (needsGpsNotice && !gpsAvailable && !gpsNoticeShown) {
            delay(20_000)
            gpsNoticeShown = true
            gpsNoticeVisible = true
            delay(8_000)
            gpsNoticeVisible = false
        }
    }

    val appContext = context.applicationContext
    val pickScreenshot = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri ->
        if (uri != null) viewModel.scanImage(ScanSource.Gallery) { loadOrderImage(appContext, uri) }
    }
    val cameraPermissionLauncher = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        cameraRefused = !granted
        if (granted) onOpenCamera()
    }
    BackHandler(enabled = scanState != ScanState.Idle, onBack = viewModel::dismissScan)

    val directionsPermissionLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { permissions ->
        if (permissions[Manifest.permission.ACCESS_FINE_LOCATION] == true) viewModel.startDirections()
        else viewModel.showDirectionsPermissionRequired()
    }
    val openMaps: () -> Unit = {
        val point = order.drop as? DropLocation.Found
        val uri = Uri.parse("https://www.google.com/maps/dir/").buildUpon()
            .appendQueryParameter("api", "1")
            .appendQueryParameter("destination", point?.let { "${it.lat},${it.lng}" } ?: order.dropAddress)
            .appendQueryParameter("travelmode", "two-wheeler")
            .appendQueryParameter("dir_action", "navigate")
            .build()
        context.startSafely(Intent(Intent.ACTION_VIEW, uri))
    }
    val onDirections: () -> Unit = {
        if (!BuildConfig.NAVIGATION_CONFIGURED) {
            openMaps()
        } else if (context.granted(Manifest.permission.ACCESS_FINE_LOCATION)) {
            viewModel.startDirections()
        } else {
            directionsPermissionLauncher.launch(
                arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)
            )
        }
    }

    val micPermissionLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted ->
        if (granted) {
            micPrompt = MicPrompt.None
            if (state.rideActive) {
                viewModel.refreshRidePermissions()
                viewModel.retryVoice()
            } else {
                viewModel.startRide(caller = "microphone granted after Start Ride")
            }
        } else {
            val canAskAgain = activity?.shouldShowRequestPermissionRationale(Manifest.permission.RECORD_AUDIO) == true
            micPrompt = if (canAskAgain) MicPrompt.Rationale else MicPrompt.Denied
            if (!state.rideActive) viewModel.startRide(caller = "microphone declined after Start Ride")
        }
    }

    val actionPermissionLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { results ->
        if (results.values.any { it }) viewModel.refreshRidePermissions()
        viewModel.dismissPermission()
    }

    var resumes by remember { mutableIntStateOf(0) }
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) {
        if (context.hasMicPermission()) micPrompt = MicPrompt.None
        viewModel.refreshRidePermissions()
        viewModel.refreshToday()
        resumes++
    }
    val setupIssues = remember(contactCount, resumes) { context.safetySetupIssues(contactCount) }

    val onFixSetup: (SetupIssue) -> Unit = { issue ->
        when (issue) {
            SetupIssue.NoContacts -> onOpenSafety()
            SetupIssue.Sms -> actionPermissionLauncher.launch(RidePermission.Sms.manifestNames)
            SetupIssue.Location -> actionPermissionLauncher.launch(RidePermission.Location.manifestNames)
            SetupIssue.Notifications ->
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    actionPermissionLauncher.launch(arrayOf(Manifest.permission.POST_NOTIFICATIONS))
                }
            SetupIssue.FullScreenAlerts -> context.openFullScreenAlertSettings()
            SetupIssue.BatteryOptimization -> context.askToIgnoreBatteryOptimization()
            SetupIssue.HindiVoice -> context.startSafely(Intent(TextToSpeech.Engine.ACTION_INSTALL_TTS_DATA))
        }
    }

    val notices = buildList<@Composable () -> Unit> {
        when (micPrompt) {
            MicPrompt.Rationale -> add {
                NoticeCard(
                    title = stringResource(R.string.mic_rationale_title),
                    body = stringResource(R.string.mic_rationale_body),
                    icon = R.drawable.ic_mic,
                    actionLabel = stringResource(R.string.mic_allow),
                    onAction = {
                        viewModel.requestStart(caller = "Allow microphone card")
                        micPermissionLauncher.launch(Manifest.permission.RECORD_AUDIO)
                    },
                    onDismiss = { micPrompt = MicPrompt.None },
                )
            }
            MicPrompt.Denied -> add {
                NoticeCard(
                    title = stringResource(R.string.mic_denied_title),
                    body = stringResource(R.string.mic_denied_body),
                    icon = R.drawable.ic_mic_off,
                    actionLabel = stringResource(R.string.open_settings),
                    onAction = { context.openAppSettings() },
                    onDismiss = { micPrompt = MicPrompt.None },
                )
            }
            MicPrompt.None -> Unit
        }
        if (gpsNoticeVisible) add {
            NoticeCard(
                title = stringResource(if (approximateLocation) R.string.gps_weak_title else R.string.gps_unavailable_title),
                body = stringResource(if (approximateLocation) R.string.gps_weak_body else R.string.gps_unavailable_body),
                icon = R.drawable.ic_location_on,
                safety = true,
                onDismiss = { gpsNoticeVisible = false },
            )
        }
        state.permissionNeeded?.let { permission ->
            add {
                val (title, body, icon) = when (permission) {
                    RidePermission.Location -> Triple(R.string.permission_location_title, R.string.permission_location_body, R.drawable.ic_location_on)
                    RidePermission.Sms -> Triple(R.string.permission_sms_title, R.string.permission_sms_body, R.drawable.ic_sms)
                    RidePermission.Call -> Triple(R.string.permission_call_title, R.string.permission_call_body, R.drawable.ic_call)
                }
                NoticeCard(
                    title = stringResource(title),
                    body = stringResource(body),
                    icon = icon,
                    actionLabel = stringResource(R.string.permission_allow),
                    onAction = { actionPermissionLauncher.launch(permission.manifestNames) },
                    onDismiss = viewModel::dismissPermission,
                )
            }
        }
        if (stopToScan) add {
            NoticeCard(
                title = stringResource(R.string.order_stop_to_scan_title),
                body = stringResource(R.string.order_stop_to_scan_body),
                icon = R.drawable.ic_two_wheeler,
                onDismiss = viewModel::dismissStopToScan,
            )
        }
        if (cameraRefused) add {
            NoticeCard(
                title = stringResource(R.string.camera_denied_title),
                body = stringResource(R.string.camera_denied_body),
                icon = R.drawable.ic_photo_camera,
                actionLabel = stringResource(R.string.allow),
                onAction = {
                    if (activity?.shouldShowRequestPermissionRationale(Manifest.permission.CAMERA) == true) {
                        cameraPermissionLauncher.launch(Manifest.permission.CAMERA)
                    } else {
                        context.openAppSettings()
                    }
                },
                onDismiss = { cameraRefused = false },
            )
        }
    }

    val onScanScreenshot = {
        if (viewModel.scanAllowed()) pickScreenshot.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly))
    }
    val onScanCamera = {
        if (viewModel.scanAllowed()) {
            if (context.granted(Manifest.permission.CAMERA)) onOpenCamera() else cameraPermissionLauncher.launch(Manifest.permission.CAMERA)
        }
    }
    val onAddDelivery = { if (viewModel.scanAllowed()) viewModel.enterOrderManually() }
    val onTrySample = { if (viewModel.scanAllowed()) viewModel.scanSample() }
    val startRideFlow = {
        viewModel.requestStart(caller = "Start Ride button")
        when {
            context.hasMicPermission() -> viewModel.startRide(caller = "Start Ride (mic granted)")
            activity?.shouldShowRequestPermissionRationale(Manifest.permission.RECORD_AUDIO) == true ->
                micPrompt = MicPrompt.Rationale
            else -> micPermissionLauncher.launch(Manifest.permission.RECORD_AUDIO)
        }
    }

    val queueCard: @Composable () -> Unit = {
        DeliveryQueueCard(
            orders = queue,
            demoPending = demoPending,
            active = order,
            addDelivery = onAddDelivery,
            selectDelivery = viewModel::selectDelivery,
            moveDelivery = viewModel::moveDelivery,
            removeDelivery = viewModel::removeDelivery,
        )
    }
    val displayedState = remember(state, captions) {
        state.copy(transcript = state.transcript.map { line ->
            captions[line.text]?.roman?.let { line.copy(text = it) } ?: line
        })
    }
    val subtitles = remember(captions, subtitlesOn) {
        if (subtitlesOn) captions.mapNotNull { (text, caption) -> caption.english?.let { (caption.roman ?: text) to it } }.toMap()
        else emptyMap()
    }
    RideScreen(
        state = displayedState,
        voiceState = voiceState,
        previewing = voicePreview != null,
        safetyState = safetyState,
        riderName = riderName,
        today = today,
        order = order,
        navigationActive = navigationDestination != null,
        navigationStatus = navigationStatus,
        onDirections = onDirections,
        onStopDirections = viewModel::stopDirections,
        onOpenMaps = openMaps,
        demoVoiceClock = demoVoiceClock,
        rideStartedAt = viewModel.rideStartedAt,
        muted = muted,
        riderLevel = riderLevel,
        subtitles = subtitles,
        tripSummary = tripSummary,
        onDoneSummary = viewModel::dismissTripSummary,
        onNextStopSummary = {
            viewModel.dismissTripSummary()
            startRideFlow()
        },
        onSaveSummaryPayout = viewModel::updateSummaryPayout,
        notices = notices,
        setupCard = if (setupIssues.isEmpty()) {
            null
        } else {
            { open -> SetupCard(setupIssues, onFixSetup, initiallyOpen = open, onDismiss = null) }
        },
        setupIssueCount = setupIssues.size,
        orderCard = {
            Column(verticalArrangement = Arrangement.spacedBy(Space.m)) {
                ActiveOrderCard(
                    order = order,
                    locatingDrop = locatingDrop,
                    onScanScreenshot = onScanScreenshot,
                    onScanCamera = onScanCamera,
                    onAddDelivery = onAddDelivery,
                    onUseDemo = viewModel::useDemoOrder,
                    setAside = setAsideOrder,
                    onRestore = viewModel::backToScannedOrder,
                    onTrySample = onTrySample,
                    queueHasRealOrder = queue.isNotEmpty(),
                )
                queueCard()
            }
        },
        homeOrderCard = {
            Column(verticalArrangement = Arrangement.spacedBy(Space.m)) {
                HomeOrderCard(
                    order = order,
                    locatingDrop = locatingDrop,
                    onScanScreenshot = onScanScreenshot,
                    onScanCamera = onScanCamera,
                    onAddDelivery = onAddDelivery,
                    onUseDemo = viewModel::useDemoOrder,
                    setAside = setAsideOrder,
                    onRestore = viewModel::backToScannedOrder,
                    onTrySample = onTrySample,
                    queueHasRealOrder = queue.isNotEmpty(),
                )
                queueCard()
            }
        },
        scanPanel = if (scanState == ScanState.Idle) {
            null
        } else {
            { modifier ->
                OrderScanPanel(
                    state = scanState,
                    onConfirm = viewModel::confirmOrder,
                    onTypeIn = viewModel::enterOrderManually,
                    onDismiss = viewModel::dismissScan,
                    modifier = modifier,
                )
            }
        },
        debugTools = if (BuildConfig.DEBUG && debugUnlocked) {
            {
                DebugSafetyCard(viewModel = viewModel, rideActive = state.rideActive)
                DebugScanCard(onScan = viewModel::scanImage)
            }
        } else {
            null
        },
        onStartRide = startRideFlow,
        onEndRide = viewModel::endRide,
        onSos = viewModel::sos,
        onOpenAlert = { SafetyAlertActivity.launch(context) },
        onRetryVoice = viewModel::retryVoice,
        onToggleMute = { viewModel.setMicMuted(!muted) },
        canRunCrashCheck = viewModel::scanAllowed,
        onOpenSettings = onOpenSettings,
    )
}

private enum class Sheet { None, Transcript, Order, Debug, Setup }

@Composable
private fun RideScreen(
    state: RideUiState,
    voiceState: RideVoiceState,
    previewing: Boolean,
    safetyState: SafetyState,
    riderName: String,
    today: EarningsDb.DayTotal?,
    order: Order,
    navigationActive: Boolean,
    navigationStatus: String,
    onDirections: () -> Unit,
    onStopDirections: () -> Unit,
    onOpenMaps: () -> Unit,
    demoVoiceClock: DemoVoiceClock?,
    rideStartedAt: Long,
    muted: Boolean,
    riderLevel: State<Float>,
    subtitles: Map<String, String>,
    tripSummary: TripSummary?,
    onDoneSummary: () -> Unit,
    onNextStopSummary: () -> Unit,
    onSaveSummaryPayout: (Int) -> Unit,
    notices: List<@Composable () -> Unit>,
    setupCard: (@Composable (Boolean) -> Unit)?,
    setupIssueCount: Int,
    orderCard: @Composable () -> Unit,
    homeOrderCard: @Composable () -> Unit,
    scanPanel: (@Composable (Modifier) -> Unit)?,
    debugTools: (@Composable () -> Unit)?,
    onStartRide: () -> Unit,
    onEndRide: () -> Unit,
    onSos: () -> Unit,
    onOpenAlert: () -> Unit,
    onRetryVoice: () -> Unit,
    onToggleMute: () -> Unit,
    canRunCrashCheck: () -> Boolean,
    onOpenSettings: () -> Unit,
) {
    val colors = Pillion.colors
    val alertOn = safetyState != SafetyState.Idle
    val inRide = state.rideActive || state.status == RideStatus.Ending
    val status = rideStatusOf(if (previewing) RideStatus.Listening else state.status, voiceState, alertOn, muted, inRide, state.serverWaking)
    val globeLevel = rememberGlobeLevel()
    var sheet by remember { mutableStateOf(Sheet.None) }
    LaunchedEffect(scanPanel != null) { if (scanPanel != null) sheet = Sheet.None }
    LaunchedEffect(setupCard == null) {
        if (setupCard == null && sheet == Sheet.Setup) sheet = Sheet.None
    }

    val home = !inRide && scanPanel == null && tripSummary == null
    if (home) {
        HomeScreen(
            riderName = riderName,
            today = today,
            setupIssueCount = setupIssueCount,
            onOpenSetup = { sheet = Sheet.Setup },
            alertBanner = if (alertOn) ({ AlertBanner(onOpenAlert) }) else null,
            notices = notices,
            orderCard = homeOrderCard,
            sosEnabled = !alertOn,
            onSos = onSos,
            onStartRide = onStartRide,
            onOpenSettings = onOpenSettings,
        )
    } else if (!inRide && scanPanel == null && tripSummary != null) {
        RideDoneScreen(
            summary = tripSummary,
            sosEnabled = !alertOn,
            onSos = onSos,
            onDone = onDoneSummary,
            onNextStop = onNextStopSummary,
            onSavePayout = onSaveSummaryPayout,
            onOpenSettings = onOpenSettings,
        )
    } else Box(
        Modifier
            .fillMaxSize()
            .pillionBackground(colors)
            .safeDrawingPadding(),
    ) {
        Column(Modifier.fillMaxSize()) {
            val gutter = Modifier.padding(horizontal = Space.gutter)
            if (inRide) {
                Row(gutter.padding(top = 20.dp).fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    VoicePill(status)
                    Box(Modifier.weight(1f))
                    RideClock(rideStartedAt, demoVoiceClock)
                }
            } else {
                ScreenHeader(stringResource(R.string.app_name), onOpenSettings = onOpenSettings)
            }

            when {
                scanPanel != null -> scanPanel(Modifier.weight(1f).then(gutter).padding(top = Space.m))
                inRide -> Column(Modifier.weight(1f)) {
                    GlassGlobe(
                        state = voiceState,
                        micLevel = if (previewing) null else ({ riderLevel.value }),
                        description = stringResource(status.orbDescription),
                        level = globeLevel,
                        modifier = Modifier.padding(top = Space.s).fillMaxWidth().weight(1f, fill = false).heightIn(max = 262.dp).fillMaxHeight(),
                    )
                    Column(gutter, verticalArrangement = Arrangement.spacedBy(Space.m)) {
                        if (alertOn) AlertBanner(onOpenAlert)
                        if (notices.isNotEmpty()) {
                            Column(
                                Modifier.heightIn(max = 128.dp).verticalScroll(rememberScrollState()),
                                verticalArrangement = Arrangement.spacedBy(Space.m),
                            ) { notices.forEach { it() } }
                        }
                    }
                    val problem = state.voiceProblem
                    if (problem != null && !previewing) {
                        VoiceOfflinePanel(problem, onRetryVoice, gutter.padding(top = 6.dp))
                    } else {
                        SayBlock(
                            lines = state.transcript,
                            subtitles = subtitles,
                            onExpand = { sheet = Sheet.Transcript },
                            onSetupChip = if (setupCard != null) ({ sheet = Sheet.Setup }) else null,
                            modifier = gutter.padding(top = 6.dp),
                        )
                    }
                    NextDropCard(
                        order = order,
                        navigationActive = navigationActive,
                        navigationStatus = navigationStatus,
                        directionsEnabled = state.status != RideStatus.Ending,
                        onDirections = onDirections,
                        onStopDirections = onStopDirections,
                        onOpenMaps = onOpenMaps,
                        onClick = { sheet = Sheet.Order },
                        modifier = gutter.padding(top = 14.dp),
                    )
                }
            }

            if (inRide) RideControls(
                ending = state.status == RideStatus.Ending,
                alertOn = alertOn,
                muted = muted,
                listening = voiceState == RideVoiceState.Listening,
                globeLevel = globeLevel,
                onEndRide = onEndRide,
                onSos = onSos,
                onToggleMute = onToggleMute,
                modifier = Modifier.padding(start = Space.gutter, end = Space.gutter, top = Space.m, bottom = Space.m),
            )
        }
    }

    when (sheet) {
        Sheet.None -> Unit
        Sheet.Transcript -> TranscriptSheet(
            lines = state.transcript,
            subtitles = subtitles,
            onSetupChip = if (setupCard != null) ({ sheet = Sheet.Setup }) else null,
            onDismiss = { sheet = Sheet.None },
        )
        Sheet.Order -> PillionSheet(onDismiss = { sheet = Sheet.None }) {
            orderCard()
            TryCrashCheck(onStarted = { sheet = Sheet.None }, canStart = canRunCrashCheck)
            if (debugTools != null) TextButton(onClick = { sheet = Sheet.Debug }) { Text(stringResource(R.string.debug_tools)) }
        }
        Sheet.Debug -> PillionSheet(onDismiss = { sheet = Sheet.None }) { debugTools?.invoke() }
        Sheet.Setup -> if (setupCard != null) PillionSheet(onDismiss = { sheet = Sheet.None }) { setupCard.invoke(true) }
    }
}

/** DEBUG BUILDS ONLY — Phase 3 test switches, clearly labelled. */
@Composable
internal fun DebugSafetyCard(viewModel: RideViewModel, rideActive: Boolean) {
    val context = LocalContext.current
    val demo by viewModel.debug.demoMode.collectAsStateWithLifecycle()
    val fatigue by viewModel.debug.fatigueInTwoMinutes.collectAsStateWithLifecycle()
    val recording by viewModel.debug.recording.collectAsStateWithLifecycle()
    val needsRide = stringResource(R.string.debug_simulate_needs_ride)
    PillionCard {
        Text(stringResource(R.string.debug_safety_title), style = MaterialTheme.typography.titleMedium)
        PillButton(
            text = stringResource(R.string.debug_simulate_crash),
            onClick = {
                if (!rideActive || !viewModel.simulateCrash()) Toast.makeText(context, needsRide, Toast.LENGTH_LONG).show()
            },
            icon = R.drawable.ic_car_crash,
            container = Pillion.colors.surfaceHigh,
            content = Pillion.colors.ink,
            minHeight = 48.dp,
        )
        val liveLink by viewModel.lastLiveLink.collectAsStateWithLifecycle()
        liveLink?.let { link ->
            val copied = stringResource(R.string.debug_live_link_copied)
            PillButton(
                text = stringResource(R.string.debug_copy_live_link),
                onClick = {
                    context.getSystemService(ClipboardManager::class.java)?.setPrimaryClip(ClipData.newPlainText("Live link", link))
                    Toast.makeText(context, copied, Toast.LENGTH_SHORT).show()
                },
                container = Pillion.colors.surfaceHigh,
                content = Pillion.colors.ink,
                minHeight = 48.dp,
            )
        }
        PillButton(
            text = stringResource(R.string.debug_ask),
            onClick = { if (!viewModel.debugAsk("नेक्स्ट ड्रॉप कितना दूर है?")) Toast.makeText(context, needsRide, Toast.LENGTH_LONG).show() },
            container = Pillion.colors.surfaceHigh,
            content = Pillion.colors.ink,
            minHeight = 48.dp,
        )
        val preview by viewModel.voicePreview.collectAsStateWithLifecycle()
        PillButton(
            text = stringResource(R.string.debug_voice_preview, preview?.name ?: stringResource(R.string.debug_voice_preview_off)),
            onClick = {
                val order = listOf(null) + RideVoiceState.entries
                viewModel.previewVoice(order[(order.indexOf(preview) + 1) % order.size])
            },
            container = Pillion.colors.surfaceHigh,
            content = Pillion.colors.ink,
            minHeight = 48.dp,
        )
        DebugSwitch(stringResource(R.string.debug_record), recording, viewModel.debug::setRecording)
        DebugSwitch(stringResource(R.string.debug_demo), demo, viewModel.debug::setDemoMode)
        DebugSwitch(stringResource(R.string.debug_fatigue), fatigue, viewModel.debug::setFatigueInTwoMinutes)
    }
}

@Composable
private fun DebugSwitch(label: String, checked: Boolean, onChange: (Boolean) -> Unit) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Text(label, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.weight(1f))
        Switch(checked = checked, onCheckedChange = onChange)
    }
}
