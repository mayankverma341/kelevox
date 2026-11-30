package app.pillion.device

import android.accessibilityservice.AccessibilityService
import android.app.KeyguardManager
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import app.pillion.MainActivity
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull

/** Main-thread only. Holds one explicitly approved message while WhatsApp opens. */
internal object WhatsAppSend {
    private val packages = listOf("com.whatsapp", "com.whatsapp.w4b")
    private const val WINDOW_MS = 10_000L
    private var pending: Request? = null
    var serviceConnected = false
    var activityVisible = false

    class Request(
        val targetPackage: String,
        val number: String,
        val message: String,
        val deadline: Long,
        val canSend: () -> Boolean,
        val result: CompletableDeferred<String> = CompletableDeferred(),
        var clicked: Boolean = false,
    )

    suspend fun open(context: Context, number: String, message: String, auto: Boolean, canSend: () -> Boolean): String =
        withContext(Dispatchers.Main.immediate) {
            if (!activityVisible) return@withContext "whatsapp_open_kelevox"
            if (auto && context.getSystemService(KeyguardManager::class.java)?.isKeyguardLocked == true) {
                return@withContext "whatsapp_unlock_required"
            }
            if (pending != null) return@withContext "whatsapp_action_in_progress"
            val uri = Uri.parse("https://wa.me/" + number).buildUpon()
                .appendQueryParameter("text", message).build()
            val nativeUri = Uri.parse("https://api.whatsapp.com/send").buildUpon()
                .appendQueryParameter("phone", number).appendQueryParameter("text", message).build()
            val native = packages.asSequence()
                .map { Intent(Intent.ACTION_VIEW, nativeUri).setPackage(it).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK) }
                .firstOrNull { it.resolveActivity(context.packageManager) != null }
            val target = native?.`package`
            val request = if (auto && serviceConnected && target != null) {
                Request(target, number, message, SystemClock.elapsedRealtime() + WINDOW_MS, canSend)
            } else null
            pending = request
            try {
                val intent = native ?: Intent(Intent.ACTION_VIEW, uri).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                try {
                    context.startActivity(intent)
                } catch (_: ActivityNotFoundException) {
                    return@withContext "whatsapp_unavailable"
                }
                if (request == null) {
                    return@withContext if (auto) "whatsapp_draft_needs_setup" else "whatsapp_draft_opened"
                }
                withTimeoutOrNull(WINDOW_MS + 1000) { request.result.await() }
                    ?: if (request.clicked) "whatsapp_send_requested" else "whatsapp_draft_unverified"
            } finally {
                if (pending === request) pending = null
            }
        }

    fun armedFor(packageName: String): Request? = pending?.takeIf {
        it.targetPackage == packageName && !it.clicked && !it.result.isCompleted &&
            SystemClock.elapsedRealtime() < it.deadline && it.canSend()
    }

    fun disarm() {
        pending?.let { it.result.complete(if (it.clicked) "whatsapp_send_requested" else "whatsapp_draft_unverified") }
    }
}

/** Enabled by the user. Reads only WhatsApp's recipient and composer for the armed request. */
class WhatsAppAccessibilityService : AccessibilityService() {
    private val handler = Handler(Looper.getMainLooper())

    override fun onServiceConnected() {
        super.onServiceConnected()
        WhatsAppSend.serviceConnected = true
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        val target = event?.packageName?.toString() ?: return
        val request = WhatsAppSend.armedFor(target) ?: return
        if (getSystemService(KeyguardManager::class.java)?.isKeyguardLocked == true) return
        val root = rootInActiveWindow ?: return
        if (root.packageName?.toString() != target) return
        val unavailable = root.findAccessibilityNodeInfosByViewId("android:id/message")
            .any { it.isVisibleToUser && Regex("is(?:n't|n’t| not) on WhatsApp", RegexOption.IGNORE_CASE)
                .containsMatchIn(it.text?.toString().orEmpty()) }
        if (unavailable) {
            request.result.complete("whatsapp_not_registered")
            returnToRide()
            return
        }
        val title = listOf("conversation_contact_name", "conversation_contact_number")
            .flatMap { root.findAccessibilityNodeInfosByViewId("$target:id/$it") }
            .any { it.isVisibleToUser && (displayedNumber(it.text?.toString()) == request.number ||
                displayedNumber(it.contentDescription?.toString()) == request.number) }
        if (!title) return
        val composer = root.findAccessibilityNodeInfosByViewId("$target:id/entry")
            .singleOrNull { it.isVisibleToUser && it.isEditable && it.text?.toString() == request.message }
            ?: return
        val send = root.findAccessibilityNodeInfosByViewId("$target:id/send")
            .singleOrNull { it.isVisibleToUser && it.isEnabled && it.isClickable && it.windowId == composer.windowId }
            ?: return
        request.clicked = true
        if (!send.performAction(AccessibilityNodeInfo.ACTION_CLICK)) {
            request.result.complete("whatsapp_draft_unverified")
            return
        }
        handler.postDelayed({
            returnToRide()
            request.result.complete("whatsapp_send_requested")
        }, 500)
    }

    private fun returnToRide() {
        val intent = Intent(this, MainActivity::class.java).addFlags(
            Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_REORDER_TO_FRONT or Intent.FLAG_ACTIVITY_SINGLE_TOP,
        )
        runCatching { startActivity(intent) }
    }

    override fun onInterrupt() = WhatsAppSend.disarm()

    override fun onUnbind(intent: Intent?): Boolean {
        handler.removeCallbacksAndMessages(null)
        WhatsAppSend.serviceConnected = false
        WhatsAppSend.disarm()
        return super.onUnbind(intent)
    }
}

/** A contact label without a displayed number is insufficient to authorize a click. */
internal fun displayedNumber(label: String?): String? {
    val value = label?.trim() ?: return null
    if (!value.matches(Regex("\\+?[0-9() .-]+"))) return null
    val digits = value.filter { it in '0'..'9' }
    return when {
        value.startsWith('+') && digits.matches(Regex("[1-9][0-9]{9,14}")) -> digits
        !value.startsWith('+') && digits.matches(Regex("91[0-9]{10}")) -> digits
        !value.startsWith('+') && digits.matches(Regex("[6-9][0-9]{9}")) -> "91" + digits
        else -> null
    }
}
