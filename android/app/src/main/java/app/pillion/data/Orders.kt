package app.pillion.data

import android.content.Context
import androidx.core.content.edit
import app.pillion.BuildConfig
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

/** Where the drop is on the map, for ETA. */
sealed interface DropLocation {
    /** Not looked up yet (the server was out of reach): the server looks it up when ETA is asked. */
    data object Unchecked : DropLocation

    /** [approximate]: only the drop's locality was found, not the building. */
    data class Found(val lat: Double, val lng: Double, val approximate: Boolean, val label: String = "") : DropLocation

    data class LookupFailed(val code: String) : DropLocation

    /** The map search found nothing, or several far-apart places: no ETA rather than a wrong one. */
    data object NotFound : DropLocation
}

/** The delivery the rider is on right now. */
data class Order(
    val customerName: String,
    /** Stays on the phone: SMS and calls are placed here, the backend never sees the number. */
    val customerPhone: String,
    val dropAddress: String,
    val dropArea: String,
    val payoutRupees: Int,
    val orderId: String = "",
    /** The delivery app masks the customer's number and the rider didn't type it in. */
    val phoneMasked: Boolean = false,
    val drop: DropLocation = DropLocation.Unchecked,
    /** The seeded sample order, not one the rider scanned. */
    val isDemo: Boolean = false,
    /** Scanned from the built-in sample order screen (invented customer): SMS and calls are off. */
    val isSample: Boolean = false,
    val queueId: String = "",
)

/** Where the active order comes from. */
interface OrderSource {
    fun activeOrder(): Order?
    fun pendingOrders(): List<Order> = listOfNotNull(activeOrder())
}

/**
 * SEEDED DEMO ORDER — delivery apps offer no API, so until the rider scans an order the active
 * order is this fixed sample in East Delhi. It has no customer number of its own (SMS/call fail
 * with `no_customer_number`), so nothing can reach a stranger: debug builds use the developer's
 * test phone from local.properties, or one typed into the debug card.
 */
class SeededOrderSource(context: Context) : OrderSource {

    private val prefs = context.applicationContext.getSharedPreferences("seeded_order", Context.MODE_PRIVATE)

    override fun activeOrder(): Order =
        SEEDED_ORDER.copy(customerPhone = prefs.getString(KEY_PHONE, null) ?: BuildConfig.TEST_CUSTOMER_PHONE)

    /** Point the seeded customer at a number the rider owns (Settings), for SMS/call tests. */
    fun setCustomerPhone(number: String) {
        prefs.edit { putString(KEY_PHONE, number.trim()) }
    }

    private companion object {
        const val KEY_PHONE = "customer_phone"

        val SEEDED_ORDER = Order(
            customerName = "Rahul Verma",
            customerPhone = "",
            // Worded so free geocoders resolve it exactly (adding "Vikas Marg, 110092" lands ~2 km off).
            dropAddress = "Laxmi Nagar Metro Station, Delhi",
            dropArea = "Laxmi Nagar",
            payoutRupees = 48,
            drop = DropLocation.Found(28.6305, 77.2776, false),
            isDemo = true,
        )
    }
}

/**
 * The order the rider scanned from their delivery app (kept on the phone only, until replaced),
 * else the seeded demo order. Switching to the demo keeps the scanned order so the rider can go
 * back to it without scanning again.
 */
class ActiveOrderSource(context: Context) : OrderSource {

    private val prefs = context.applicationContext.getSharedPreferences("active_order", Context.MODE_PRIVATE)
    private val seeded = SeededOrderSource(context)
    private val stored = load()?.withQueueId()
    private val demoChosen = prefs.getBoolean(KEY_DEMO, false)
    private val _order = MutableStateFlow(stored?.takeUnless { demoChosen } ?: seeded.activeOrder())
    val order: StateFlow<Order> = _order.asStateFlow()
    private val _setAside = MutableStateFlow(stored?.takeIf { demoChosen })
    /** The scanned order while the demo order is shown; null otherwise. */
    val setAside: StateFlow<Order?> = _setAside.asStateFlow()
    private val _queue = MutableStateFlow(loadQueue().ifEmpty { listOfNotNull(stored) })
    val queue: StateFlow<List<Order>> = _queue.asStateFlow()
    private val _demoPending = MutableStateFlow(false)
    val demoPending: StateFlow<Boolean> = _demoPending.asStateFlow()

    override fun activeOrder(): Order = _order.value
    override fun pendingOrders(): List<Order> = if (_demoPending.value) {
        listOf(seeded.activeOrder()) + _queue.value
    } else {
        _queue.value
    }

    @Synchronized fun startDemoOrder() { _demoPending.value = _order.value.isDemo }

    @Synchronized fun completeOrder(rideOrder: Order) {
        _demoPending.value = false
        if (rideOrder.isDemo && _order.value.isDemo) restore()
        if (rideOrder.queueId.isNotBlank() && _queue.value.any { it.queueId == rideOrder.queueId }) {
            remove(rideOrder.queueId)
        }
    }

    @Synchronized fun set(order: Order): Order {
        val saved = order.withQueueId()
        val orders = _queue.value
        val index = orders.indexOfFirst { it.queueId == saved.queueId }
        val updated = if (index < 0) orders + saved else orders.toMutableList().apply { set(index, saved) }
        prefs.edit {
            putString(KEY_ORDER, saved.toJson().toString())
            putString(KEY_QUEUE, queueJson(updated))
            remove(KEY_DEMO)
        }
        _queue.value = updated
        _order.value = saved
        _setAside.value = null
        return saved
    }

    @Synchronized fun select(queueId: String) {
        _queue.value.firstOrNull { it.queueId == queueId }?.let { set(it) }
    }

    @Synchronized fun move(queueId: String, direction: Int) {
        val updated = _queue.value.toMutableList()
        val index = updated.indexOfFirst { it.queueId == queueId }
        val destination = index + direction
        if (index < 0 || destination !in updated.indices) return
        updated.add(destination, updated.removeAt(index))
        prefs.edit { putString(KEY_QUEUE, queueJson(updated)) }
        _queue.value = updated
    }

    @Synchronized fun remove(queueId: String) {
        val updated = _queue.value.filterNot { it.queueId == queueId }
        val replaceCurrent = _order.value.queueId == queueId
        val replaceAside = _setAside.value?.queueId == queueId
        val replacement = updated.firstOrNull()
        prefs.edit {
            putString(KEY_QUEUE, queueJson(updated))
            if (replaceCurrent || replaceAside) {
                if (replacement == null) remove(KEY_ORDER)
                else putString(KEY_ORDER, replacement.toJson().toString())
            }
        }
        _queue.value = updated
        if (replaceCurrent) _order.value = replacement ?: seeded.activeOrder()
        if (replaceAside) _setAside.value = replacement
    }

    /** Update a queued drop without changing the rider's current selection. */
    @Synchronized fun updateDrop(of: Order, drop: DropLocation, area: String) {
        val saved = _queue.value.firstOrNull { it.queueId == of.queueId } ?: return
        if (saved.drop is DropLocation.Found && drop !is DropLocation.Found) return
        val located = saved.copy(drop = drop, dropArea = area)
        val updated = _queue.value.map { if (it.queueId == of.queueId) located else it }
        val current = _order.value.queueId == of.queueId
        val aside = _setAside.value?.queueId == of.queueId
        prefs.edit {
            putString(KEY_QUEUE, queueJson(updated))
            if (current || aside) putString(KEY_ORDER, located.toJson().toString())
        }
        _queue.value = updated
        if (current) _order.value = located
        if (aside) _setAside.value = located
    }

    /** The demo order; a scanned order is kept for [restore]. */
    @Synchronized fun useDemo() {
        val current = _order.value
        if (current.isDemo) return
        prefs.edit { putBoolean(KEY_DEMO, true) }
        _setAside.value = current
        _order.value = seeded.activeOrder()
    }

    /** Back from the demo order to the scanned one. */
    @Synchronized fun restore() {
        _setAside.value?.let(::set)
    }

    /** The demo order's customer number for SMS/call tests: the rider's own second phone (Settings). */
    fun demoCustomerPhone(): String = seeded.activeOrder().customerPhone

    @Synchronized fun setDemoCustomerPhone(number: String) {
        seeded.setCustomerPhone(number)
        if (_order.value.isDemo) _order.value = seeded.activeOrder()
    }

    private fun load(): Order? = prefs.getString(KEY_ORDER, null)?.let { runCatching { orderFrom(JSONObject(it)) }.getOrNull() }

    private fun loadQueue(): List<Order> = runCatching {
        val array = JSONArray(prefs.getString(KEY_QUEUE, "[]"))
        List(array.length()) { orderFrom(array.getJSONObject(it)).withQueueId() }
    }.getOrDefault(emptyList())

    private fun queueJson(orders: List<Order>) = JSONArray(orders.map { it.toJson() }).toString()

    private fun Order.withQueueId() = if (queueId.isBlank()) copy(queueId = UUID.randomUUID().toString()) else this

    private fun Order.toJson() = JSONObject()
        .put("name", customerName)
        .put("phone", customerPhone)
        .put("address", dropAddress)
        .put("area", dropArea)
        .put("payout", payoutRupees)
        .put("orderId", orderId)
        .put("queueId", queueId)
        .put("phoneMasked", phoneMasked)
        .put("sample", isSample)
        .apply {
            when (drop) {
                is DropLocation.Found -> put("drop", "found").put("lat", drop.lat).put("lng", drop.lng).put("approximate", drop.approximate).put("dropLabel", drop.label)
                is DropLocation.LookupFailed -> put("drop", "lookup_failed").put("dropError", drop.code)
                DropLocation.NotFound -> put("drop", "not_found")
                DropLocation.Unchecked -> put("drop", "unchecked")
            }
        }

    private fun orderFrom(json: JSONObject) = Order(
        customerName = json.getString("name"),
        customerPhone = json.getString("phone"),
        dropAddress = json.getString("address"),
        dropArea = json.getString("area"),
        payoutRupees = json.getInt("payout"),
        orderId = json.optString("orderId"),
        queueId = json.optString("queueId"),
        phoneMasked = json.optBoolean("phoneMasked"),
        isSample = json.optBoolean("sample"),
        drop = when (json.optString("drop")) {
            "found" -> DropLocation.Found(json.getDouble("lat"), json.getDouble("lng"), json.optBoolean("approximate"), json.optString("dropLabel"))
            "lookup_failed" -> DropLocation.LookupFailed(json.optString("dropError"))
            "not_found" -> DropLocation.NotFound
            else -> DropLocation.Unchecked
        },
    )

    private companion object {
        const val KEY_ORDER = "order"
        const val KEY_DEMO = "demo_chosen"
        const val KEY_QUEUE = "delivery_queue"
    }
}
