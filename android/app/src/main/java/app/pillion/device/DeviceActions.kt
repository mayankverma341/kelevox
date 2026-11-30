package app.pillion.device

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.util.Log
import androidx.core.content.ContextCompat
import app.pillion.data.DropLocation
import app.pillion.data.EarningsDb
import app.pillion.data.Order
import app.pillion.data.OrderSource
import app.pillion.navigation.NavigationUnavailable
import java.util.UUID
import org.json.JSONArray
import app.pillion.safety.ManualSosResult
import app.pillion.safety.SafetyMonitor
import app.pillion.safety.SafetyState
import app.pillion.safety.SosTrigger
import kotlin.math.roundToInt
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject

/** Runtime permissions a ride action can need; `wireName` is what the backend and LLM see. */
enum class RidePermission(val wireName: String, val manifestNames: Array<String>) {
    Location("location", arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)),
    Sms("sms", arrayOf(Manifest.permission.SEND_SMS)),
    Call("call", arrayOf(Manifest.permission.CALL_PHONE, Manifest.permission.READ_PHONE_STATE)),
}

private class DeviceActionException(val code: String, val permission: RidePermission? = null) : Exception(code)

/**
 * Does what the backend asks of the phone during a ride (the request arrives over RTM): read the
 * position, the active order or the earnings, send an SMS, place a call, start an SOS. Every answer
 * is real — from the location sensor, the local database, or Android's own "SMS sent" result.
 *
 * [onSmsDelivery] gets the network's delivery report (true = delivered) for a sent SMS. It comes
 * seconds to minutes after "sent", so it can't be part of the tool's answer.
 */
class DeviceActions(
    context: Context,
    private val orders: OrderSource,
    private val earnings: EarningsDb,
    private val safety: SafetyMonitor,
    private val onSmsDelivery: (customerName: String, delivered: Boolean) -> Unit,
    /** Answer calls by voice: when the phone started ringing (wall clock), 0 if it isn't ringing. */
    private val ringingSinceMs: () -> Long = { 0L },
    /** The rider's latest final transcript and when it came (wall clock), if any. */
    private val lastRiderTurn: () -> Pair<String, Long>? = { null },
    private val navigate: suspend (String) -> JSONObject = { throw NavigationUnavailable("navigation_unavailable") },
    private val updateDrop: (Order, DropLocation.Found, String) -> Unit = { _, _, _ -> },
    private val completeDelivery: suspend () -> JSONObject = { throw DeviceActionException("no_active_order") },
) {
    private val appContext = context.applicationContext
    private val location = RiderLocation(appContext)
    private val sms = SmsSender(appContext)
    private var orderIdentity: Pair<Order, String>? = null
    private var handledCall: Pair<Long, String>? = null

    /** Handles one `pillion.request`; returns the body for POST /ride/device-result. */
    suspend fun handle(request: JSONObject): JSONObject {
        val reply = try {
            val data = when (request.optString("action")) {
                "location" -> location()
                "order" -> order()
                "deliveries" -> deliveries()
                "complete_delivery" -> completeDelivery()
                "save_delivery_point" -> saveDeliveryPoint(request.optJSONObject("args"))
                "navigation" -> navigate(request.optJSONObject("args")?.optString("action").orEmpty())
                "earnings" -> withContext(Dispatchers.IO) { earnings.summary() }
                "sms" -> sendSms(request.optJSONObject("args"))
                "whatsapp" -> openWhatsApp(request.optJSONObject("args"))
                "call" -> placeCall(request.optJSONObject("args"))
                "sos" -> startSos()
                "call_answer" -> answerCall(request.optJSONObject("args")?.optString("action").orEmpty())
                else -> throw DeviceActionException("unknown_action")
            }
            JSONObject().put("ok", true).put("data", data)
        } catch (error: DeviceActionException) {
            JSONObject().put("ok", false).put("error", error.code).apply {
                error.permission?.let { put("permission", it.wireName) }
            }
        } catch (error: NavigationUnavailable) {
            JSONObject().put("ok", false).put("error", error.code)
        } catch (error: CancellationException) {
            throw error
        } catch (error: Exception) {
            Log.w(TAG, "Device action ${request.optString("action")} failed", error)
            JSONObject().put("ok", false).put("error", "device_error")
        }
        return reply.put("id", request.optString("id"))
    }

    private fun deliveries(): JSONObject {
        val orders = orders.pendingOrders()
        val stops = orders.take(5).map { order ->
            JSONObject().put("area", order.dropArea).put("address", order.dropAddress)
        }
        return JSONObject().put("count", orders.size).put("stops", JSONArray(stops))
    }

    @Synchronized
    private fun referenceFor(order: Order): String {
        val identity = order.copy(drop = DropLocation.Unchecked, dropArea = "")
        orderIdentity?.takeIf { it.first == identity }?.let { return it.second }
        return UUID.randomUUID().toString().also { orderIdentity = identity to it }
    }

    private suspend fun location(): JSONObject {
        if (!location.hasPermission()) throw DeviceActionException("permission_denied", RidePermission.Location)
        if (!location.isEnabled()) throw DeviceActionException("location_off")
        val fix = location.current() ?: throw DeviceActionException("location_unavailable")
        return JSONObject()
            .put("lat", fix.latitude)
            .put("lng", fix.longitude)
            .put("accuracy_m", if (fix.hasAccuracy()) fix.accuracy.roundToInt() else JSONObject.NULL)
            .put("age_s", location.ageMs(fix) / 1000)
    }

    // Name and drop only: the customer's number never leaves the phone. A scanned order also says
    // where its drop is. The demo order already has its destination point.
    private fun order(): JSONObject {
        val order = orders.activeOrder() ?: throw DeviceActionException("no_active_order")
        return JSONObject().put("customer_name", order.customerName).put("drop_address", order.dropAddress)
            .put("order_ref", referenceFor(order)).apply {
            if (order.isSample) put("sample_order", true)
            when (val drop = order.drop) {
                is DropLocation.Found -> {
                    put("drop_lat", drop.lat).put("drop_lng", drop.lng)
                    if (drop.approximate) put("drop_precision", "area").put("drop_label", drop.label)
                }
                DropLocation.NotFound -> put("drop_location", "not_found")
                DropLocation.Unchecked, is DropLocation.LookupFailed ->
                    put("drop_location", "unchecked").put("drop_area", order.dropArea)
            }
        }
    }

    private fun saveDeliveryPoint(args: JSONObject?): JSONObject {
        val order = orders.activeOrder() ?: throw DeviceActionException("no_active_order")
        if (args == null || args.optString("order_ref") != referenceFor(order)) throw DeviceActionException("order_changed")
        val lat = args.optDouble("lat")
        val lng = args.optDouble("lng")
        if (lat !in -90.0..90.0 || lng !in -180.0..180.0) throw DeviceActionException("invalid_drop_point")
        val label = args.optString("label").take(220)
        val area = args.optString("area").ifBlank { order.dropArea }
        updateDrop(order, DropLocation.Found(lat, lng, args.optBoolean("approximate"), label), area)
        return JSONObject().put("status", "saved")
    }

    private suspend fun sendSms(args: JSONObject?): JSONObject {
        val message = args?.optString("message").orEmpty()
        if (message.isBlank()) throw DeviceActionException("message_missing")
        if (!canContact()) throw DeviceActionException("call_or_safety_active")
        if (!sms.hasPermission()) throw DeviceActionException("permission_denied", RidePermission.Sms)
        val order = orders.activeOrder() ?: throw DeviceActionException("no_active_order")
        if (args?.optString("order_ref") != referenceFor(order)) throw DeviceActionException("draft_order_changed")
        val number = customerNumber(order)
        val sent = sms.send(number, message, SMS_TIMEOUT_MS) { delivered -> onSmsDelivery(order.customerName, delivered) }
        if (!sent) throw DeviceActionException("sms_failed")
        return JSONObject().put("status", "sent").put("customer_name", order.customerName)
    }

    private suspend fun openWhatsApp(args: JSONObject?): JSONObject {
        if (!canContact()) throw DeviceActionException("call_or_safety_active")
        val spoken = args?.optString("number").orEmpty()
        val number = if (spoken.isBlank()) whatsappRecipient(args) else {
            if (!spoken.matches(Regex("[1-9][0-9]{9,14}"))) throw DeviceActionException("invalid_phone_number")
            spoken
        }
        val message = args?.optString("message").orEmpty()
        if (message.isBlank()) throw DeviceActionException("message_missing")
        val status = WhatsAppSend.open(appContext, number, message, args?.optString("mode") == "auto_send", ::canContact)
        return JSONObject().put("status", status)
    }

    private fun whatsappRecipient(args: JSONObject?): String {
        val order = orders.activeOrder() ?: throw DeviceActionException("no_active_order")
        if (args?.optString("order_ref") != referenceFor(order)) throw DeviceActionException("draft_order_changed")
        val phone = customerNumber(order)
        return when {
            phone.matches(Regex("[6-9][0-9]{9}")) -> "91" + phone
            phone.matches(Regex("\\+[1-9][0-9]{7,14}")) -> phone.drop(1)
            phone.matches(Regex("91[6-9][0-9]{9}")) -> phone
            else -> throw DeviceActionException("no_customer_number")
        }
    }

    /**
     * The rider asked for help by voice: a 5-second cancel window on the phone, then the SOS. The
     * phone speaks the result itself; the LLM only says a short line after this answer.
     */
    private fun startSos(): JSONObject = when (val result = safety.startManualSos(SosTrigger.Voice)) {
        is ManualSosResult.Started -> JSONObject()
            .put("status", "countdown_started")
            .put("seconds_to_cancel", result.seconds)
            .put("emergency_contacts", result.contacts)
        ManualSosResult.AlreadyActive -> JSONObject().put("status", "sos_already_in_progress")
        ManualSosResult.NoContacts -> throw DeviceActionException("no_emergency_contacts")
        ManualSosResult.NoSmsPermission -> throw DeviceActionException("permission_denied", RidePermission.Sms)
    }

    private fun placeCall(args: JSONObject?): JSONObject {
        if (!canContact()) throw DeviceActionException("call_or_safety_active")
        if (!granted(Manifest.permission.CALL_PHONE)) throw DeviceActionException("permission_denied", RidePermission.Call)
        val spoken = args?.optString("number").orEmpty()
        val number = if (spoken.isNotEmpty()) {
            if (!spoken.matches(Regex("\\+[1-9][0-9]{9,14}"))) throw DeviceActionException("invalid_phone_number")
            spoken
        } else {
            val order = orders.activeOrder() ?: throw DeviceActionException("no_active_order")
            if (args?.optString("order_ref") != referenceFor(order)) throw DeviceActionException("draft_order_changed")
            customerNumber(order)
        }
        val placed = try {
            startPhoneCall(appContext, number)
        } catch (_: SecurityException) {
            throw DeviceActionException("permission_denied", RidePermission.Call)
        }
        if (!placed) throw DeviceActionException("call_failed")
        return JSONObject().put("status", "calling")
    }

    /**
     * Answer calls by voice: the LLM heard the rider say to answer or decline the ringing call.
     * Either action needs the rider's own clear and recent reply from after the phone rang.
     */
    private fun answerCall(action: String): JSONObject {
        val answer = when (action) {
            "answer" -> true
            "decline" -> false
            else -> throw DeviceActionException("action_missing")
        }
        val ringingSince = ringingSinceMs()
        if (ringingSince == 0L) throw DeviceActionException("call_not_ringing")
        handledCall?.takeIf { it.first == ringingSince }?.let { return JSONObject().put("status", it.second) }
        if (safety.state.value != SafetyState.Idle) throw DeviceActionException("safety_alert_active")
        if (!granted(Manifest.permission.ANSWER_PHONE_CALLS)) throw DeviceActionException("permission_denied")
        val (text, at) = lastRiderTurn() ?: (null to 0L)
        val fresh = text != null && at >= ringingSince && System.currentTimeMillis() - at <= ANSWER_REPLY_MAX_AGE_MS
        val reply = if (fresh) CallReplies.classify(text.orEmpty()) else CallReply.Unclear
        Log.i(TAG, "Call control: rider reply ${reply.name.lowercase()}")
        if (reply != (if (answer) CallReply.Answer else CallReply.Decline)) {
            throw DeviceActionException("rider_did_not_clearly_confirm")
        }
        val done = try {
            controlRingingCall(appContext, answer)
        } catch (_: SecurityException) {
            throw DeviceActionException("permission_denied")
        }
        if (!done) throw DeviceActionException("call_control_failed")
        val state = if (answer) "answered" else "declined"
        handledCall = ringingSince to state
        return JSONObject().put("status", state)
    }

    private fun customerNumber(order: Order): String =
        if (order.isSample) throw DeviceActionException("sample_order") else order.customerPhone.filter { it.isDigit() || it == '+' }.takeIf { it.length >= 7 }
            ?: throw DeviceActionException(if (order.phoneMasked) "customer_number_masked" else "no_customer_number")

    private fun granted(permission: String) =
        ContextCompat.checkSelfPermission(appContext, permission) == PackageManager.PERMISSION_GRANTED

    private fun canContact() = ringingSinceMs() == 0L && safety.state.value == SafetyState.Idle

    private companion object {
        const val TAG = "DeviceActions"
        const val SMS_TIMEOUT_MS = 12_000L
        const val ANSWER_REPLY_MAX_AGE_MS = 10_000L
    }
}
