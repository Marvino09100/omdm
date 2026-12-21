package org.openmdm.agent.remote

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.GestureDescription
import android.graphics.Path
import android.os.Build
import android.os.Bundle
import android.util.DisplayMetrics
import android.util.Log
import android.view.WindowManager
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import org.openmdm.agent.admin.Admin
import org.json.JSONObject

/**
 * Bedienungshilfe für die Fernsteuerung: führt Tippen, Wischen und Systemtasten aus
 * und bestätigt auf Wunsch den Freigabedialog der Bildschirmübertragung.
 */
class RemoteControlService : AccessibilityService() {

    companion object {
        @Volatile var instance: RemoteControlService? = null
            private set
        private const val SYSTEM_UI = "com.android.systemui"
        /** Beschriftungen der Bestätigungsschaltfläche im Freigabedialog */
        private val ACCEPT_LABELS = listOf("Jetzt starten", "Start now", "Starten", "Start", "Teilen", "Share screen", "Bildschirm teilen")
        private val ENTIRE_SCREEN_LABELS = listOf("Gesamter Bildschirm", "Gesamten Bildschirm teilen", "Entire screen", "Share entire screen")
    }

    override fun onServiceConnected() {
        super.onServiceConnected()
        instance = this
        Log.i(Admin.TAG, "Eingabesteuerung aktiv")
    }

    override fun onDestroy() {
        instance = null
        super.onDestroy()
    }

    override fun onInterrupt() {}

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        if (event?.packageName != SYSTEM_UI) return
        if (!RemoteSession.awaitingConsent || !RemoteSession.autoAccept) return
        if (System.currentTimeMillis() - RemoteSession.consentRequestedAt > 30_000) return
        tryAcceptConsent()
    }

    /** Sucht im Freigabedialog die Option „gesamter Bildschirm“ und die Bestätigung und tippt sie an. */
    private fun tryAcceptConsent() {
        val roots = buildList {
            rootInActiveWindow?.let { add(it) }
            runCatching { windows.mapNotNull { it.root } }.getOrNull()?.let { addAll(it) }
        }.filter { it.packageName == SYSTEM_UI }
        for (root in roots) {
            // Android 14+: Auswahl zwischen einzelner App und ganzem Bildschirm
            for (label in ENTIRE_SCREEN_LABELS) {
                root.findAccessibilityNodeInfosByText(label).firstOrNull()?.let { clickNode(it) }
            }
            val button = root.findAccessibilityNodeInfosByViewId("android:id/button1").firstOrNull()
                ?: ACCEPT_LABELS.firstNotNullOfOrNull { l ->
                    root.findAccessibilityNodeInfosByText(l).firstOrNull { it.text?.toString().equals(l, ignoreCase = true) }
                }
            if (button != null && clickNode(button)) {
                Log.i(Admin.TAG, "Freigabedialog automatisch bestätigt")
                return
            }
        }
    }

    private fun clickNode(node: AccessibilityNodeInfo): Boolean {
        var n: AccessibilityNodeInfo? = node
        while (n != null) {
            if (n.isClickable && n.isEnabled) return n.performAction(AccessibilityNodeInfo.ACTION_CLICK)
            n = n.parent
        }
        return false
    }

    @Suppress("DEPRECATION")
    private fun metrics(): DisplayMetrics {
        val dm = DisplayMetrics()
        getSystemService(WindowManager::class.java).defaultDisplay.getRealMetrics(dm)
        return dm
    }

    /** Führt eine Eingabe aus. Koordinaten kommen normiert (0..1) bezogen auf den aktuellen Bildschirm. */
    fun handle(msg: JSONObject) {
        val dm = metrics()
        fun px(k: String) = (msg.optDouble(k, 0.0).coerceIn(0.0, 1.0) * dm.widthPixels).toFloat().coerceAtMost(dm.widthPixels - 1f)
        fun py(k: String) = (msg.optDouble(k, 0.0).coerceIn(0.0, 1.0) * dm.heightPixels).toFloat().coerceAtMost(dm.heightPixels - 1f)
        when (msg.optString("action")) {
            "tap" -> gesture(px("x"), py("y"), px("x"), py("y"), 60)
            "long_press" -> gesture(px("x"), py("y"), px("x"), py("y"), 800)
            "swipe" -> gesture(px("x"), py("y"), px("x2"), py("y2"), msg.optLong("duration", 300).coerceIn(50, 5000))
            "key" -> key(msg.optString("key"))
            "text" -> typeText(msg.optString("text"))
        }
    }

    private fun gesture(x1: Float, y1: Float, x2: Float, y2: Float, duration: Long) {
        val path = Path().apply { moveTo(x1, y1); lineTo(x2, y2) }
        val g = GestureDescription.Builder().addStroke(GestureDescription.StrokeDescription(path, 0, duration)).build()
        dispatchGesture(g, null, null)
    }

    private fun key(key: String) {
        val action = when (key) {
            "back" -> GLOBAL_ACTION_BACK
            "home" -> GLOBAL_ACTION_HOME
            "recents" -> GLOBAL_ACTION_RECENTS
            "notifications" -> GLOBAL_ACTION_NOTIFICATIONS
            "quick_settings" -> GLOBAL_ACTION_QUICK_SETTINGS
            "power" -> GLOBAL_ACTION_POWER_DIALOG
            "lock" -> if (Build.VERSION.SDK_INT >= 28) GLOBAL_ACTION_LOCK_SCREEN else return
            "backspace" -> { editFocused { it.dropLast(1) }; return }
            "enter" -> { enter(); return }
            else -> return
        }
        performGlobalAction(action)
    }

    private fun focusedInput(): AccessibilityNodeInfo? = rootInActiveWindow?.findFocus(AccessibilityNodeInfo.FOCUS_INPUT)

    private fun editFocused(change: (String) -> String) {
        val node = focusedInput() ?: return
        // Platzhaltertext nicht als Inhalt übernehmen
        val current = if (Build.VERSION.SDK_INT >= 26 && node.isShowingHintText) "" else node.text?.toString().orEmpty()
        val args = Bundle().apply { putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, change(current)) }
        node.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)
    }

    private fun typeText(text: String) {
        if (text.isEmpty()) return
        editFocused { it + text }
    }

    private fun enter() {
        val node = focusedInput() ?: return
        if (Build.VERSION.SDK_INT >= 30) node.performAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_IME_ENTER.id)
    }
}
