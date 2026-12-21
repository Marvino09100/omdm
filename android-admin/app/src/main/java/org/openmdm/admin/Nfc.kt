package org.openmdm.admin

import android.app.Activity
import android.media.AudioManager
import android.media.ToneGenerator
import android.nfc.NfcAdapter

/** NFC-Lesemodus: liefert die UID jedes Ausweises als Hex (wie der Agent auf den Tablets). */
class NfcReader(private val activity: Activity, private val onCard: (String) -> Unit) {
    private val adapter: NfcAdapter? = NfcAdapter.getDefaultAdapter(activity)
    private var active = false
    private var lastUid = ""
    private var lastAt = 0L
    private val beep by lazy { runCatching { ToneGenerator(AudioManager.STREAM_NOTIFICATION, 80) }.getOrNull() }

    val available get() = adapter != null
    val enabled get() = adapter?.isEnabled == true

    fun start() {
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
        if (!active) return
        runCatching { adapter?.disableReaderMode(activity) }
        active = false
    }

    fun statusText(): String? = when {
        adapter == null -> "Dieses Gerät hat keinen NFC-Leser."
        !adapter.isEnabled -> "NFC ist ausgeschaltet – bitte in den Einstellungen aktivieren."
        else -> null
    }
}
