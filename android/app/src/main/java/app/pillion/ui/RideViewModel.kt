package app.pillion.ui

import android.app.Application
import android.graphics.BitmapFactory
import android.os.SystemClock
import android.util.Log
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import app.pillion.BuildConfig
import app.pillion.R
import app.pillion.data.BackendException
import app.pillion.data.EarningsDb
import app.pillion.data.Order
import app.pillion.data.RideCredentials
import app.pillion.data.TranscriptCaption
import app.pillion.data.VoiceLanguage
import app.pillion.device.RidePermission
import app.pillion.order.LoadedImage
import app.pillion.order.OrderDraft
import app.pillion.order.OrderLines
import app.pillion.order.ScanSource
import app.pillion.order.ScanState
import app.pillion.pillion
import app.pillion.ride.RideRepository
import app.pillion.ride.RideService
import app.pillion.ride.StartGate
import app.pillion.safety.SafetyState
import app.pillion.safety.SosTrigger
import app.pillion.voice.AgentState
import app.pillion.voice.ConnectionState
import app.pillion.voice.Speaker
import app.pillion.voice.TranscriptLine
import app.pillion.voice.VoiceEvent
import app.pillion.voice.VoiceException
import java.io.IOException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.transformLatest
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * What Pillion's voice is doing, for the globe and the status pill: the rider is talking
 * (listening), the agent is working on a reply (thinking) or saying it (speaking); anything else
 * (between turns, muted, connecting, voice offline, no ride) is idle.
 */
enum class RideVoiceState { Idle, Listening, Thinking, Speaking }

enum class RideStatus { Idle, Connecting, Listening, Thinking, Speaking, FamilyOnLine, Reconnecting, VoiceOffline, Ending, Ended }

data class RideUiState(
    val status: RideStatus = RideStatus.Idle,
    val transcript: List<TranscriptLine> = emptyList(),
    /** An action failed for lack of this permission; the screen offers to grant it. */
    val permissionNeeded: RidePermission? = null,
    /** The ride is on without Pillion's voice (server, Agora or internet down); safety still runs. */
    val voiceProblem: String? = null,
    /** Connecting takes long: the hosted server is starting up. */
    val serverWaking: Boolean = false,
) {
    val rideActive: Boolean
        get() = status in setOf(
            RideStatus.Connecting, RideStatus.Listening, RideStatus.Thinking,
            RideStatus.Speaking, RideStatus.FamilyOnLine, RideStatus.Reconnecting, RideStatus.VoiceOffline,
        )
}

/** What the rider sees after End Ride: the ride is logged as one trip at the active order's payout. */
data class TripSummary(
    val startedAt: Long,
    val endedAt: Long,
    val order: Order,
    val safetyEvents: List<EarningsDb.SafetyEvent>,
    val tripId: Long = -1L,
    val hasNextStop: Boolean = false,
)

internal data class DemoVoiceClock(val elapsedMs: Long = 0, val runningSince: Long? = null) {
    fun elapsedAt(now: Long): Long = elapsedMs + (runningSince?.let { now - it } ?: 0)
}

private fun isDevanagari(char: Char) = char in 'ऀ'..'ॿ'

/**
 * A ride = safety (crash detection, SOS, fatigue; on the phone, always on) + Pillion's voice
 * (backend + Agora; optional). Start Ride starts safety first, then tries the voice; if the voice
 * can't connect or drops, the ride carries on without it and the rider can retry.
 */
class RideViewModel(application: Application) : AndroidViewModel(application) {

    private sealed interface Phase {
        data object Idle : Phase
        data object Active : Phase
        data object Ending : Phase
        data object Ended : Phase
    }

    private val repository = RideRepository(application)
    private val voice = repository.voice
    private val safety = repository.safety
    private val phase = MutableStateFlow<Phase>(Phase.Idle)
    private val permissionNeeded = MutableStateFlow<RidePermission?>(null)
    private val voiceProblem = MutableStateFlow<String?>(null)
    private val voiceConnecting = MutableStateFlow(false)
    private var ride: RideCredentials? = null
    private var rideGeneration = 0
    private var voiceCleanup: Job? = null
    private var demoOrder: Order? = null
    private val _demoVoiceClock = MutableStateFlow<DemoVoiceClock?>(null)
    internal val demoVoiceClock = _demoVoiceClock.asStateFlow()
    /** Wall-clock start of the current ride (the ride screen's timer counts from it). */
    var rideStartedAt = 0L
        private set
    private var rideServices: Job? = null
    private val startGate = StartGate()

    private val scanner = application.pillion.scanner

    /** The scanned order, or the seeded demo order (whose number debug builds can set). */
    val order: StateFlow<Order> = repository.orders.order
    val deliveryQueue: StateFlow<List<Order>> = repository.orders.queue
    val demoPending = repository.orders.demoPending
    val navigationDestination = repository.navigationDestination
    private val _navigationStatus = MutableStateFlow("")
    val navigationStatus: StateFlow<String> = _navigationStatus.asStateFlow()
    private var directionsJob: Job? = null

    fun selectDelivery(id: String) {
        if (id != order.value.queueId) stopDirections()
        repository.orders.select(id)
    }
    fun moveDelivery(id: String, direction: Int) = repository.orders.move(id, direction)
    fun removeDelivery(id: String) {
        if (id == order.value.queueId) stopDirections()
        repository.orders.remove(id)
    }

    fun startDirections() {
        if (directionsJob?.isActive == true) return
        _navigationStatus.value = "Finding a route…"
        directionsJob = viewModelScope.launch {
            val outcome = runCatching { repository.directions("start") }
            val failure = outcome.exceptionOrNull()
            if (failure is CancellationException) throw failure
            _navigationStatus.value = when (failure?.message) {
                null -> ""
                "navigation_key_not_set" -> "Live directions need a Google Navigation key."
                "navigation_location_required" -> DIRECTIONS_PERMISSION_MESSAGE
                "navigation_terms_required" -> "Accept Google’s navigation terms to start."
                "navigation_not_authorized" -> "Google rejected this app’s navigation key. Check the key’s Android restrictions."
                "navigation_location_off" -> "Turn on your phone’s location to start directions."
                "navigation_no_location_fix" -> "Waiting for GPS. Try again with a clear view of the sky."
                "navigation_network_error" -> "Google Navigation couldn’t reach its routing service. Retry or open Google Maps."
                "navigation_timeout" -> "Google Navigation took too long. Retry or open Google Maps."
                "navigation_quota" -> "Google Navigation is temporarily unavailable. Open Google Maps for directions."
                "navigation_no_route" -> "Google couldn’t find a motorcycle route to this drop. Try a closer delivery."
                "navigation_address_is_approximate" -> "Add a more precise drop address for directions."
                "navigation_address_not_found" -> "Check the delivery address and try again."
                "navigation_lookup_unavailable" -> "Couldn’t check the drop with the maps service. Retry or open Google Maps."
                else -> "Directions could not start. Try again."
            }
        }
    }

    fun showDirectionsPermissionRequired() {
        _navigationStatus.value = DIRECTIONS_PERMISSION_MESSAGE
    }

    fun stopDirections() {
        directionsJob?.cancel()
        directionsJob = null
        viewModelScope.launch { repository.stopDirections() }
        _navigationStatus.value = ""
    }
    /** The scanned order the rider set aside for the demo order ("Back to … order"). */
    val setAsideOrder: StateFlow<Order?> = repository.orders.setAside
    val scanState: StateFlow<ScanState> = scanner.state
    private val _locatingDrop = MutableStateFlow(false)
    private var locatingDropJob: Job? = null
    /** The drop of a just-set order is being looked up on the map. */
    val locatingDrop: StateFlow<Boolean> = _locatingDrop.asStateFlow()
    private val _stopToScan = MutableStateFlow(false)
    /** Camera or gallery was refused because the rider is moving. */
    val stopToScan: StateFlow<Boolean> = _stopToScan.asStateFlow()

    val safetyState: StateFlow<SafetyState> = safety.state
    val emergencyContactCount: StateFlow<Int> = safety.contacts.contacts.map { it.size }
        .stateIn(viewModelScope, SharingStarted.Eagerly, safety.contacts.contacts.value.size)
    val gpsAvailable: StateFlow<Boolean> = safety.gpsAvailable
    val approximateLocation: StateFlow<Boolean> = safety.approximateLocation
    val debug = safety.debug

    /** Loudness of the rider's mic and of Pillion's voice, 0..1 (the orb follows them). */
    val riderLevel: StateFlow<Float> = voice.riderLevel
    val agentLevel: StateFlow<Float> = voice.agentLevel
    val micMuted: StateFlow<Boolean> = voice.micMuted
    val riderName: StateFlow<String> = safety.contacts.riderName

    private val db = application.pillion.db
    private val _today = MutableStateFlow<EarningsDb.DayTotal?>(null)
    /** Today's trips and earnings, for the greeting. */
    val today: StateFlow<EarningsDb.DayTotal?> = _today.asStateFlow()

    private val _tripSummary = MutableStateFlow<TripSummary?>(null)
    /** The ride that just ended, shown until the rider taps Done. */
    val tripSummary: StateFlow<TripSummary?> = _tripSummary.asStateFlow()

    private val subtitlesOn = application.pillion.uiPrefs.subtitles
    private val _captions = MutableStateFlow<Map<String, TranscriptCaption>>(emptyMap())
    val captions = _captions.asStateFlow()
    private val romanAsked = HashSet<String>()
    private val subtitlesAsked = HashSet<String>()

    val uiState: StateFlow<RideUiState> = combine(
        combine(phase, voice.familyPresent, ::Pair), voice.connection, voice.agentState, voice.agentPresent, voice.transcript,
    ) { (phase, family), connection, agentState, agentPresent, transcript ->
        RideUiState(
            status = statusFor(phase, connection, agentState, agentPresent, family),
            transcript = transcript,
        )
    }.combine(combine(permissionNeeded, voiceProblem, voiceConnecting, ::Triple)) { state, (permission, problem, connecting) ->
        val status = when {
            state.status !in VOICE_STATUSES -> state.status
            problem != null -> RideStatus.VoiceOffline
            connecting -> RideStatus.Connecting
            else -> state.status
        }
        state.copy(status = status, permissionNeeded = permission, voiceProblem = problem)
    }.combine(repository.serverWaking) { state, waking ->
        state.copy(serverWaking = waking && state.status == RideStatus.Connecting)
    }.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), RideUiState())

    /**
     * The rider talking comes from Agora's local VAD (reported every 100 ms); it's held for
     * [TALK_HOLD_MS] after the last voiced report so the globe and pill don't flicker between words.
     */
    @OptIn(ExperimentalCoroutinesApi::class)
    private val riderTalking = voice.riderSpeaking.transformLatest { talking ->
        if (!talking) delay(TALK_HOLD_MS)
        emit(talking)
    }

    private val _voicePreview = MutableStateFlow<RideVoiceState?>(null)
    /** Debug builds: a voice state shown without anyone talking (listening uses the design's demo voice). */
    val voicePreview: StateFlow<RideVoiceState?> = _voicePreview.asStateFlow()

    fun previewVoice(state: RideVoiceState?) {
        _voicePreview.value = state
    }

    val voiceState: StateFlow<RideVoiceState> = combine(uiState, riderTalking, _voicePreview) { state, talking, preview ->
        preview ?: when (state.status) {
            RideStatus.Thinking -> RideVoiceState.Thinking
            RideStatus.Speaking -> RideVoiceState.Speaking
            RideStatus.Listening -> if (talking) RideVoiceState.Listening else RideVoiceState.Idle
            else -> RideVoiceState.Idle
        }
    }.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), RideVoiceState.Idle)

    init {
        viewModelScope.launch {
            repository.permissionNeeded.collect { permissionNeeded.value = it }
        }
        // A safety check needs the rider's voice ("main theek hoon"): never leave Pillion muted then.
        viewModelScope.launch {
            safety.state.collect { if (it != SafetyState.Idle && voice.micMuted.value) voice.setMicMuted(false) }
        }
        // Live Guardian: family on the line must hear the rider.
        viewModelScope.launch {
            voice.familyPresent.collect { if (it && voice.micMuted.value) voice.setMicMuted(false) }
        }
        refreshToday()
        viewModelScope.launch {
            safety.actionLines.collect { voice.showActionLine(it.text, it.failed) }
        }
        // Subtitles run beside the voice loop, never in it: one backend call per final Hindi line.
        viewModelScope.launch {
            combine(voice.transcript, subtitlesOn) { lines, _ -> lines }.collect(::requestCaptions)
        }
        viewModelScope.launch {
            voice.events.collect { event ->
                if (phase.value != Phase.Active) return@collect
                dropVoice(
                    when (event) {
                        VoiceEvent.AgentLeft -> voice.timeLimitMinutes?.let {
                            "Demo rides have $it minutes of voice. Retry starts a new voice session."
                        } ?: "Pillion's voice disconnected."
                        is VoiceEvent.ConnectionFailed -> "Voice connection lost."
                    }
                )
            }
        }
        viewModelScope.launch {
            combine(voice.connection, voice.agentPresent) { _, _ -> Unit }.collect { updateDemoVoiceClock() }
        }
        if (BuildConfig.DEBUG) {
            viewModelScope.launch {
                voice.latency.collect { report ->
                    runCatching { repository.reportLatency(report.toString()) }
                }
            }
        }
    }

    /** The rider tapped Start Ride (or Allow microphone on its card); the permission prompts come next. */
    fun requestStart(caller: String) {
        startGate.request(SystemClock.elapsedRealtime())
        Log.i(TAG, "Start requested by $caller")
    }

    /**
     * Starts the ride, but only right after [requestStart]: never from a share, an activity
     * re-creation or a re-delivered permission result (each ride runs an Agora agent). Every call
     * is logged with its caller and call site (logcat tag RideViewModel), allowed or not.
     */
    fun startRide(caller: String) {
        val sinceRequest = startGate.consume(SystemClock.elapsedRealtime())
        val site = Throwable().stackTrace.drop(1).take(6).joinToString(" < ") { "${it.fileName}:${it.lineNumber}" }
        if (sinceRequest == null) {
            Log.w(TAG, "startRide from $caller REFUSED: no Start Ride tap before it · $site")
            return
        }
        Log.i(TAG, "startRide from $caller, $sinceRequest ms after the tap · $site")
        if (phase.value == Phase.Active || phase.value == Phase.Ending) return
        phase.value = Phase.Active
        _tripSummary.value = null
        _captions.value = emptyMap()
        romanAsked.clear()
        subtitlesAsked.clear()
        rideGeneration++
        rideStartedAt = System.currentTimeMillis()
        repository.resetRideTracking()
        demoOrder = order.value.takeIf { it.isDemo || it.isSample }
        _demoVoiceClock.value = demoOrder?.let { DemoVoiceClock() }
        repository.orders.startDemoOrder()
        voice.clearTranscript()
        // Safety first: it needs neither the backend nor the internet.
        RideService.start(getApplication())
        safety.onRideStarted()
        safety.announceIfNotSetUp()
        connectVoice()
    }

    /** After the voice dropped or couldn't connect. */
    fun retryVoice() {
        if (phase.value == Phase.Active && ride == null) connectVoice()
    }

    fun refreshRidePermissions() {
        if (phase.value == Phase.Active) RideService.start(getApplication())
    }

    private fun connectVoice() {
        if (voiceConnecting.value) return
        if (getApplication<Application>().checkSelfPermission(android.Manifest.permission.RECORD_AUDIO) !=
            android.content.pm.PackageManager.PERMISSION_GRANTED) {
            voiceProblem.value = getApplication<Application>().getString(R.string.mic_denied_body)
            return
        }
        val generation = rideGeneration
        voiceProblem.value = null
        voiceConnecting.value = true
        viewModelScope.launch {
            try {
                voiceCleanup?.join()
                if (generation == rideGeneration && phase.value == Phase.Active) {
                    val started = repository.start()
                    if (generation != rideGeneration || phase.value != Phase.Active) {
                        runCatching { repository.end(started) }
                    } else {
                        ride = started
                        updateDemoVoiceClock()
                        requestCaptions(voice.transcript.value)
                        rideServices = viewModelScope.launch { serveRide(started) }
                        safety.voice = repository.safetyVoice(started)
                        safety.liveGuardian = repository.liveGuardian(started)
                    }
                }
            } catch (error: TimeoutCancellationException) {
                onVoiceFailed(generation, error)
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                onVoiceFailed(generation, error)
            } finally {
                voiceConnecting.value = false
            }
            if (generation != rideGeneration) {
                // A new ride started while this (older) attempt was running: connect that one now.
                if (phase.value == Phase.Active && ride == null && voiceProblem.value == null) connectVoice()
                return@launch
            }
        }
    }

    private fun updateDemoVoiceClock() {
        val clock = _demoVoiceClock.value ?: return
        val ready = phase.value == Phase.Active && ride != null &&
            voice.connection.value == ConnectionState.Connected && voice.agentPresent.value
        val now = SystemClock.elapsedRealtime()
        if (ready && clock.runningSince == null) _demoVoiceClock.value = clock.copy(runningSince = now)
        if (!ready && clock.runningSince != null) _demoVoiceClock.value = DemoVoiceClock(clock.elapsedAt(now))
    }

    private fun onVoiceFailed(generation: Int, error: Exception) {
        Log.w(TAG, "Voice didn't connect; the ride goes on without it", error)
        if (generation == rideGeneration && phase.value == Phase.Active) voiceProblem.value = error.toUserMessage()
    }

    /** The voice is gone mid-ride; crash detection and SOS carry on. */
    private fun dropVoice(message: String) {
        val current = ride ?: return
        ride = null
        updateDemoVoiceClock()
        rideServices?.cancel()
        rideServices = null
        safety.voice = null
        if (safety.state.value == SafetyState.Idle) safety.liveGuardian = null
        voiceProblem.value = message
        voiceCleanup = stopVoiceOutsideViewModel(current)
    }

    /** Refused while a safety alert is on: the rider answers it first. */
    fun endRide() {
        if (phase.value != Phase.Active || safety.state.value != SafetyState.Idle) return
        finishRide()
    }

    /** The rider's mute button: Pillion stops hearing them until they tap again. */
    fun setMicMuted(muted: Boolean) {
        viewModelScope.launch { voice.setMicMuted(muted) }
    }

    fun dismissTripSummary() {
        _tripSummary.value = null
    }

    fun updateSummaryPayout(earnedRupees: Int) {
        val current = _tripSummary.value ?: return
        val amount = earnedRupees.coerceIn(0, 999_999)
        _tripSummary.value = current.copy(order = current.order.copy(payoutRupees = amount))
        if (current.tripId > 0L) {
            viewModelScope.launch {
                repository.updateTripPayout(current.tripId, amount)
                refreshToday()
            }
        }
    }

    private fun requestCaptions(lines: List<TranscriptLine>) {
        val current = ride ?: return
        val hinglish = current.language == VoiceLanguage.Hinglish.id
        lines.filter { it.isFinal && it.speaker != Speaker.Action && it.text.any(::isDevanagari) }.forEach { line ->
            val roman = hinglish && romanAsked.add(line.text)
            val english = subtitlesOn.value && subtitlesAsked.add(line.text)
            if (roman || english) viewModelScope.launch { caption(current, line.text, roman, english) }
        }
    }

    private suspend fun caption(ride: RideCredentials, text: String, roman: Boolean, english: Boolean) {
        try {
            val caption = repository.caption(ride, text, roman, english)
            if (this.ride?.rideToken != ride.rideToken) return
            val previous = _captions.value[text]
            _captions.value = _captions.value + (text to TranscriptCaption(caption.roman ?: previous?.roman, caption.english ?: previous?.english))
        } catch (error: CancellationException) {
            throw error
        } catch (error: Exception) {
            Log.d(TAG, "Caption unavailable (${error.message})")
        }
    }

    fun refreshToday() {
        viewModelScope.launch {
            _today.value = withContext(Dispatchers.IO) { runCatching { db.dailyTotals(1).single() }.getOrNull() }
        }
    }

    fun dismissPermission() {
        permissionNeeded.value = null
    }

    /**
     * Camera and gallery need the rider looking at the screen, so not while GPS says they're
     * moving; Pillion says so if the voice is on. (Sharing a screenshot isn't gated: one tap.)
     */
    fun scanAllowed(): Boolean {
        val speed = repository.riderSpeedKmh()
        if (speed == null || speed < MOVING_KMH) return true
        _stopToScan.value = true
        ride?.let { current -> viewModelScope.launch { repository.sayToRider(current, OrderLines::scanWhenStopped) } }
        return false
    }

    fun dismissStopToScan() {
        _stopToScan.value = false
    }

    fun scanImage(source: ScanSource, load: suspend () -> LoadedImage) {
        _stopToScan.value = false
        scanner.scan(source, load)
    }

    /** The built-in sample order screen (invented details) through the real OCR and parser. */
    fun scanSample() {
        val assets = getApplication<Application>().assets
        scanImage(ScanSource.Sample) {
            val bitmap = assets.open(SAMPLE_ORDER_SCREEN).use(BitmapFactory::decodeStream)
            LoadedImage(checkNotNull(bitmap) { "Unreadable sample image" }, 0)
        }
    }

    /** OCR found nothing usable: the rider types the order in. */
    fun enterOrderManually() = scanner.enterManually()

    fun dismissScan() = scanner.dismiss()

    /**
     * The rider checked the scanned order and set it: it's active at once (SMS and call work),
     * then its drop is looked up for ETA, and Pillion confirms by voice if connected.
     */
    fun confirmOrder(draft: OrderDraft) {
        val sample = (scanner.state.value as? ScanState.Review)?.source == ScanSource.Sample
        val order = repository.orders.set(draft.toOrder().copy(isSample = sample))
        scanner.dismiss()
        locatingDropJob?.cancel()
        _locatingDrop.value = true
        locatingDropJob = viewModelScope.launch(start = CoroutineStart.LAZY) {
            val located = try {
                val (drop, area) = repository.locateDrop(order)
                repository.orders.updateDrop(order, drop, area)
                order.copy(drop = drop, dropArea = area)
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                Log.w(TAG, "Drop lookup failed", error)
                order
            } finally {
                if (locatingDropJob === coroutineContext[Job]) _locatingDrop.value = false
            }
            ride?.let { current -> repository.sayToRider(current) { hindi -> OrderLines.orderSet(located, hindi) } }
        }
        locatingDropJob?.start()
    }

    fun useDemoOrder() = repository.orders.useDemo()

    fun backToScannedOrder() = repository.orders.restore()

    /** The on-screen SOS button: works with or without a ride, voice or internet. */
    fun sos() {
        safety.startManualSos(SosTrigger.Button)
    }

    /** Debug builds: the latest SOS live link (Live Guardian), to open it without the SMS. */
    val lastLiveLink: StateFlow<String?> = repository.lastLiveLink

    /** Debug builds: a synthetic crash trace through the ride's real detector. */
    fun simulateCrash(): Boolean = safety.simulateCrash()

    /** Debug builds: asks the live agent [text] without a microphone (the emulator's is silent). */
    fun debugAsk(text: String): Boolean {
        val current = ride ?: return false
        viewModelScope.launch(Dispatchers.IO) {
            runCatching { repository.debugThink(current, text) }.onFailure { Log.w(TAG, "Debug question not sent", it) }
        }
        return true
    }

    private suspend fun serveRide(started: RideCredentials) {
        try {
            repository.serveRide(started)
        } catch (error: CancellationException) {
            throw error
        } catch (error: Exception) {
            // Voice keeps working; only the phone-side actions stop.
            Log.e(TAG, "Ride actions stopped", error)
        }
    }

    private fun finishRide() {
        stopDirections()
        phase.value = Phase.Ending
        updateDemoVoiceClock()
        val current = ride
        ride = null
        rideServices?.cancel()
        rideServices = null
        voiceProblem.value = null
        safety.voice = null
        safety.onRideEnded() // stops the ride service and its sensors
        if (current != null) voiceCleanup = stopVoiceOutsideViewModel(current)
        val midRide = repository.consumeMidRideCompletion()
        val startedAt = rideStartedAt
        val completedDemo = demoOrder
        val activeNow = completedDemo ?: repository.orders.order.value
        val skipAutoComplete = midRide != null || (completedDemo == null && activeNow.isDemo)
        val order = midRide?.order ?: activeNow
        val demoDuration = _demoVoiceClock.value?.elapsedMs
        val endedAt = System.currentTimeMillis()
        val countedStart = demoDuration?.let { endedAt - it } ?: startedAt
        viewModelScope.launch {
            val tripId = when {
                midRide != null -> midRide.tripId
                skipAutoComplete || demoDuration == 0L -> -1L
                else -> runCatching { repository.recordTrip(countedStart, endedAt, order) }
                    .onFailure { Log.w(TAG, "Trip not recorded", it) }.getOrDefault(-1L)
            }
            val completed = !skipAutoComplete && (demoDuration == 0L || tripId > 0L)
            if (completed) repository.orders.completeOrder(order)
            val events = withContext(Dispatchers.IO) { runCatching { db.safetyEvents(startedAt, endedAt + 1) }.getOrDefault(emptyList()) }
            val summaryOrder = when {
                midRide != null -> midRide.order
                skipAutoComplete || !completed || demoDuration == 0L -> order.copy(payoutRupees = 0)
                else -> order
            }
            _tripSummary.value = TripSummary(
                startedAt = countedStart,
                endedAt = endedAt,
                order = summaryOrder,
                safetyEvents = events,
                tripId = tripId,
                hasNextStop = repository.orders.queue.value.isNotEmpty(),
            )
            refreshToday()
            voice.setMicMuted(false)
            voiceCleanup?.join()
            phase.value = Phase.Ended
        }
    }

    override fun onCleared() {
        // Activity finished mid-ride: clean up outside the (now cancelled) viewModelScope. A running
        // safety alert keeps the ride service (and its sensors) until it's over.
        if (phase.value == Phase.Active) {
            safety.voice = null
            safety.onRideEnded()
        }
        val current = ride ?: return
        ride = null
        stopVoiceOutsideViewModel(current)
    }

    private fun stopVoiceOutsideViewModel(current: RideCredentials): Job =
        CoroutineScope(Dispatchers.Main.immediate).launch {
            safety.state.first { it == SafetyState.Idle }
            runCatching { repository.end(current) }
                .onFailure { Log.w(TAG, "Agent stop failed", it) }
        }

    private fun statusFor(
        phase: Phase,
        connection: ConnectionState,
        agentState: AgentState,
        agentPresent: Boolean,
        familyPresent: Boolean,
    ): RideStatus = when (phase) {
        Phase.Idle -> RideStatus.Idle
        Phase.Ending -> RideStatus.Ending
        Phase.Ended -> RideStatus.Ended
        Phase.Active -> when {
            connection == ConnectionState.Reconnecting -> RideStatus.Reconnecting
            familyPresent -> RideStatus.FamilyOnLine
            agentState == AgentState.Speaking -> RideStatus.Speaking
            agentState == AgentState.Thinking -> RideStatus.Thinking
            agentState == AgentState.Unknown && !agentPresent -> RideStatus.Connecting
            else -> RideStatus.Listening
        }
    }

    private fun Throwable.toUserMessage(): String = when (this) {
        is BackendException, is VoiceException -> message ?: "Kelevox's voice couldn't connect."
        is TimeoutCancellationException -> "Voice connection timed out."
        is IOException -> "Can't reach the Kelevox server."
        else -> "Kelevox's voice couldn't connect."
    }

    private companion object {
        const val TAG = "RideViewModel"
        const val DIRECTIONS_PERMISSION_MESSAGE = "Allow precise location for Kelevox in Android settings, then try again."
        const val SAMPLE_ORDER_SCREEN = "order_samples/order_1_clean.png"
        const val MOVING_KMH = 10f
        const val TALK_HOLD_MS = 600L
        val VOICE_STATUSES = setOf(
            RideStatus.Connecting, RideStatus.Listening, RideStatus.Thinking, RideStatus.Speaking, RideStatus.Reconnecting,
            RideStatus.FamilyOnLine,
        )
    }
}
