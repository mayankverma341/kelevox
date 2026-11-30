package app.pillion.navigation

import android.app.Activity
import android.app.Service
import android.content.Intent
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.Messenger
import android.util.Log
import app.pillion.BuildConfig
import app.pillion.data.DropLocation
import app.pillion.data.Order
import app.pillion.pillion
import com.google.android.libraries.mapsplatform.turnbyturn.TurnByTurnManager
import com.google.android.libraries.navigation.AudioGuidanceSettings
import com.google.android.libraries.navigation.NavigationApi
import com.google.android.libraries.navigation.Navigator
import com.google.android.libraries.navigation.RoutingOptions
import com.google.android.libraries.navigation.Waypoint
import java.lang.ref.WeakReference
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONObject

class NavigationUnavailable(val code: String) : Exception(code)

class RideNavigation {
    private var activity: WeakReference<Activity>? = null
    private var navigator: Navigator? = null
    private val lock = Mutex()
    private var version = 0
    private var instruction: String? = null
    private val _destination = MutableStateFlow<String?>(null)
    val destination = _destination.asStateFlow()

    fun attach(host: Activity) { activity = WeakReference(host) }

    suspend fun start(order: Order, drop: DropLocation.Found): JSONObject = withContext(Dispatchers.Main.immediate) {
        lock.withLock {
            if (!BuildConfig.NAVIGATION_CONFIGURED) throw NavigationUnavailable("navigation_key_not_set")
            val generation = ++version
            val current = navigator ?: connect().also { navigator = it }
            if (generation != version) throw NavigationUnavailable("navigation_stopped")
            val targetName = if (drop.approximate) drop.label.ifBlank { order.dropArea.ifBlank { "Approximate drop" } } else order.dropAddress
            val target = Waypoint.builder().setLatLng(drop.lat, drop.lng).setTitle(targetName).build()
            val options = RoutingOptions().travelMode(RoutingOptions.TravelMode.TWO_WHEELER)
            var result: Navigator.RouteStatus? = null
            for (attempt in 0..1) {
                result = withTimeoutOrNull(15_000) {
                    suspendCancellableCoroutine { done ->
                        current.setDestination(target, options).setOnResultListener { code ->
                            if (done.isActive) done.resume(code)
                        }
                    }
                }
                if (generation != version) throw NavigationUnavailable("navigation_stopped")
                if (result != Navigator.RouteStatus.NETWORK_ERROR || attempt == 1) break
                delay(800)
                if (generation != version) throw NavigationUnavailable("navigation_stopped")
            }
            if (result != Navigator.RouteStatus.OK) {
                val code = when (result) {
                    Navigator.RouteStatus.LOCATION_DISABLED -> "navigation_location_off"
                    Navigator.RouteStatus.LOCATION_UNKNOWN -> "navigation_no_location_fix"
                    null -> "navigation_timeout"
                    Navigator.RouteStatus.NETWORK_ERROR -> "navigation_network_error"
                    Navigator.RouteStatus.QUOTA_CHECK_FAILED -> "navigation_quota"
                    Navigator.RouteStatus.NO_ROUTE_FOUND -> "navigation_no_route"
                    else -> "navigation_route_unavailable"
                }
                Log.w("KelevoxNavigation", "Google route result: ${result ?: "timed out"}")
                if (_destination.value == null) current.clearDestinations()
                throw NavigationUnavailable(code)
            }
            instruction = null
            _destination.value = if (drop.approximate) "Approximate drop · " + targetName else targetName
            val host = activity?.get()
            if (host != null) current.registerServiceForNavUpdates(host.packageName, NavigationUpdates::class.java.name, 1)
            current.setAudioGuidanceSettings(
                AudioGuidanceSettings.builder()
                    .setVibrationEnabled(false)
                    .setVolumeLevel(AudioGuidanceSettings.VolumeLevel.NORMAL)
                    .build()
            )
            current.startGuidance()
            routeStatus("navigation_started").put("approximate", drop.approximate)
        }
    }

    private suspend fun connect(): Navigator {
        val host = activity?.get()?.takeUnless { it.isFinishing || it.isDestroyed }
            ?: throw NavigationUnavailable("navigation_open_app")
        if (!NavigationApi.areTermsAccepted(host.application)) {
            val accepted = withTimeoutOrNull(60_000) {
                suspendCancellableCoroutine { done ->
                    NavigationApi.showTermsAndConditionsDialog(host, host.getString(app.pillion.R.string.app_name)) { accepted ->
                        if (done.isActive) done.resume(accepted)
                    }
                }
            }
            if (accepted != true) throw NavigationUnavailable("navigation_terms_required")
        }
        for (attempt in 0..1) {
            try {
                return withTimeoutOrNull(15_000) {
                    suspendCancellableCoroutine { done ->
                        NavigationApi.getNavigator(host.application, object : NavigationApi.NavigatorListener {
                            override fun onNavigatorReady(ready: Navigator) {
                                if (done.isActive) done.resume(ready)
                            }

                            override fun onError(errorCode: Int) {
                                Log.w("KelevoxNavigation", "Google Navigator initialization error: $errorCode")
                                val code = when (errorCode) {
                                    NavigationApi.ErrorCode.TERMS_NOT_ACCEPTED -> "navigation_terms_required"
                                    NavigationApi.ErrorCode.LOCATION_PERMISSION_MISSING -> "navigation_location_required"
                                    NavigationApi.ErrorCode.NOT_AUTHORIZED -> "navigation_not_authorized"
                                    NavigationApi.ErrorCode.NETWORK_ERROR -> "navigation_network_error"
                                    else -> "navigation_unavailable"
                                }
                                if (done.isActive) done.resumeWithException(NavigationUnavailable(code))
                            }
                        })
                    }
                } ?: throw NavigationUnavailable("navigation_unavailable")
            } catch (error: NavigationUnavailable) {
                if (error.code != "navigation_network_error" || attempt == 1) throw error
                delay(800)
            }
        }
        throw NavigationUnavailable("navigation_unavailable")
    }

    fun updateInstruction(value: String?) { instruction = value }

    suspend fun routeStatus(status: String = "navigation_active"): JSONObject = withContext(Dispatchers.Main.immediate) {
        if (_destination.value == null) throw NavigationUnavailable("no_active_navigation")
        JSONObject().put("status", status).apply {
            instruction?.let { put("instruction", it) }
            navigator?.currentTimeAndDistance?.let {
                put("minutes", (it.seconds / 60f).toInt().coerceAtLeast(1))
                put("distance_km", it.meters / 1000.0)
            }
        }
    }

    suspend fun stop(): JSONObject = withContext(Dispatchers.Main.immediate) {
        version++
        if (_destination.value != null) {
            navigator?.unregisterServiceForNavUpdates()
            navigator?.stopGuidance()
        }
        navigator?.clearDestinations()
        _destination.value = null
        instruction = null
        JSONObject().put("status", "navigation_stopped")
    }
}

class NavigationUpdates : Service() {
    override fun onBind(intent: Intent?): IBinder {
        val manager = TurnByTurnManager.createInstance()
        return Messenger(Handler(Looper.getMainLooper()) { message ->
            if (message.what != TurnByTurnManager.MSG_NAV_INFO) return@Handler false
            val step = manager.readNavInfoFromBundle(message.data)?.currentStep
            val instruction = step?.let {
                val maneuver = when (it.maneuver.toString()) {
                    "TURN_LEFT", "TURN_SLIGHT_LEFT", "TURN_SHARP_LEFT" -> "Turn left"
                    "TURN_RIGHT", "TURN_SLIGHT_RIGHT", "TURN_SHARP_RIGHT" -> "Turn right"
                    "FORK_LEFT", "TURN_KEEP_LEFT" -> "Keep left"
                    "FORK_RIGHT", "TURN_KEEP_RIGHT" -> "Keep right"
                    "DESTINATION", "DESTINATION_LEFT", "DESTINATION_RIGHT" -> "Your destination is ahead"
                    "STRAIGHT" -> "Continue straight"
                    else -> null
                }
                if (maneuver == null) null else {
                    val road = it.fullRoadName?.takeIf(String::isNotBlank)
                    if (road == null) maneuver else "$maneuver toward $road"
                }
            }
            applicationContext.pillion.navigation.updateInstruction(instruction)
            true
        }).binder
    }
}
