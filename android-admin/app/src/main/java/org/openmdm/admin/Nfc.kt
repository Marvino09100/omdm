package org.openmdm.admin

import android.app.Activity
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.media.AudioManager
import android.media.ToneGenerator
import android.nfc.NfcAdapter
import android.provider.Settings

/**
 * NFC-Lesemodus: liefert die UID jedes Ausweises als Hex (wie der Agent auf den Tablets).
 * Prüft, ob das Telefon NFC hat und ob es eingeschaltet ist, und meldet Änderungen live.
 */
class NfcReader(private val activity: Activity, private val onCard: (String) -> Unit) {

    enum class State { MISSING, OFF, READY }

    private val hasFeature = activity.packageManager.hasSystemFeature(PackageManager.FEATURE_NFC)
    private val adapter: NfcAdapter? = if (hasFeature) NfcAdapter.getDefaultAdapter(activity) else null
    private var active = false
    private var wanted = false
    private var lastUid = ""
    private var lastAt = 0L
    private var receiverOn = false
    private val beep by lazy { runCatching { ToneGenerator(AudioManager.STREAM_NOTIFICATION, 80) }.getOrNull() }

    /** Wird aufgerufen, wenn NFC ein- oder ausgeschaltet wird. */
    var onStateChanged: ((State) -> Unit)? = null

    private val receiver = object : BroadcastReceiver() {
        override fun onReceive(c: Context, i: Intent) {
            if (i.action != NfcAdapter.ACTION_ADAPTER_STATE_CHANGED) return
            val s = i.getIntExtra(NfcAdapter.EXTRA_ADAPTER_STATE, NfcAdapter.STATE_OFF)
            if (s != NfcAdapter.STATE_ON && s != NfcAdapter.STATE_OFF) return
            if (s == NfcAdapter.STATE_ON && wanted) start() else if (s == NfcAdapter.STATE_OFF) active = false
            onStateChanged?.invoke(state)
        }
    }

    val state: State get() = when {
        adapter == null -> State.MISSING
        !adapter.isEnabled -> State.OFF
        else -> State.READY
    }
    val available get() = adapter != null
    val enabled get() = state == State.READY

    /** Startet den Lesemodus; ist NFC aus, startet er automatisch, sobald es eingeschaltet wird. */
    fun start() {
        wanted = true
        watch()
        val a = adapter ?: return
        if (active || !a.isEnabled) return
        val flags = NfcAdapter.FLAG_READER_NFC_A or NfcAdapter.FLAG_READER_NFC_B or NfcAdapter.FLAG_READER_NFC_F or
            NfcAdapter.FLAG_READER_NFC_V or NfcAdapter.FLAG_READER_NFC_BARCODE or NfcAdapter.FLAG_READER_SKIP_NDEF_CHECK or
            NfcAdapter.FLAG_READER_NO_PLATFORM_SOUNDS
        runCatching {
            a.enableReaderMode(activity, { tag ->
                val uid = tag.id?.joinToString("") { "%02X".format(it) }.orEmpty()
                val now = System.currentTimeMillis()
                // Derselbe Ausweis mehrfach hintereinander (liegt noch auf) -> ignorieren
                if (uid.isEmpty() || (uid == lastUid && now - lastAt < 2500)) return@enableReaderMode
                lastUid = uid; lastAt = now
                beep?.startTone(ToneGenerator.TONE_PROP_BEEP, 120)
                activity.runOnUiThread { onCard(uid) }
            }, flags, null)
            active = true
        }
    }

    fun stop() {
        wanted = false
        if (receiverOn) { runCatching { activity.unregisterReceiver(receiver) }; receiverOn = false }
        if (!active) return
        runCatching { adapter?.disableReaderMode(activity) }
        active = false
    }

    private fun watch() {
        if (receiverOn || adapter == null) return
        runCatching { activity.registerReceiver(receiver, IntentFilter(NfcAdapter.ACTION_ADAPTER_STATE_CHANGED)); receiverOn = true }
    }

    /** Öffnet die NFC-Einstellungen (oder die allgemeinen Verbindungseinstellungen). */
    fun openSettings() {
        val intents = listOf(Intent(Settings.ACTION_NFC_SETTINGS), Intent(Settings.ACTION_WIRELESS_SETTINGS))
        for (i in intents) if (runCatching { activity.startActivity(i) }.isSuccess) return
    }

    fun statusText(): String? = when (state) {
        State.MISSING -> "Dieses Telefon hat keinen NFC-Leser. Ausweisnummern können von Hand eingegeben werden."
        State.OFF -> "NFC ist ausgeschaltet – bitte in den Einstellungen aktivieren."
        State.READY -> null
    }

    companion object {
        /** Von Hand eingegebene Ausweisnummer vereinheitlichen: Hex ohne Trennzeichen, Großbuchstaben. */
        fun normalizeUid(input: String): String? {
            val s = input.trim().replace(Regex("[\\s:\\-]"), "").uppercase()
            return s.takeIf { it.length in 4..32 && it.all { c -> c in '0'..'9' || c in 'A'..'F' } }
        }
    }
}
