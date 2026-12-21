package org.openmdm.agent.remote

import android.content.Context
import android.content.Intent
import android.util.Log
import org.openmdm.agent.Prefs
import org.openmdm.agent.admin.Admin
import org.openmdm.agent.kiosk.KioskManager
import org.openmdm.agent.service.MdmService
import org.json.JSONObject

/** Steuert eine Fernsteuerungs-Sitzung: Freigabe anfordern, Übertragung starten/stoppen, Zustand melden. */
object RemoteSession {
    @Volatile var quality = 60
    @Volatile var maxSize = 1280
    @Volatile var fps = 8
    @Volatile var autoAccept = false
    @Volatile var awaitingConsent = false
        private set
    @Volatile var consentRequestedAt = 0L
        private set

    fun start(context: Context, msg: JSONObject) {
        val remoteCfg = Prefs(context).policy()?.optJSONObject("config")?.optJSONObject("remote")
        if (remoteCfg?.optBoolean("enabled", true) == false) {
            state("error", "Fernsteuerung ist in der Richtlinie deaktiviert")
            return
        }
        quality = msg.optInt("quality", 60).coerceIn(10, 95)
        maxSize = msg.optInt("maxSize", 1280).coerceIn(320, 2560)
        fps = msg.optInt("fps", 8).coerceIn(1, 20)
        autoAccept = msg.optBoolean("autoAccept", false)

        ScreenCaptureService.instance?.let {
            it.applySettings()
            return
        }
        if (awaitingConsent && System.currentTimeMillis() - consentRequestedAt < 60_000) return

        val inputOk = Admin.ensureRemoteInput(context)
        awaitingConsent = true
        consentRequestedAt = System.currentTimeMillis()
        KioskManager.allowSystemUi(context, true)
        state("waiting_consent",
            if (autoAccept && inputOk) "Freigabe wird automatisch bestätigt …"
            else "Bitte auf dem Gerät die Bildschirmfreigabe bestätigen („Jetzt starten“)")
        runCatching {
            context.startActivity(Intent(context, RemoteConsentActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        }.onFailure {
            awaitingConsent = false
            KioskManager.allowSystemUi(context, false)
            Log.e(Admin.TAG, "Freigabedialog nicht startbar", it)
            state("error", "Freigabedialog konnte nicht geöffnet werden: ${it.message}")
        }
    }

    fun consentResult(context: Context, granted: Boolean, resultCode: Int, data: Intent?) {
        awaitingConsent = false
        KioskManager.allowSystemUi(context, false)
        if (granted && data != null) {
            ScreenCaptureService.start(context, resultCode, data)
            MdmService.instance?.reportEvent("info", "Bildschirmübertragung gestartet")
        } else {
            state("denied", "Die Freigabe wurde auf dem Gerät abgelehnt")
        }
    }

    fun stop(context: Context) {
        awaitingConsent = false
        ScreenCaptureService.stop(context)
    }

    fun keyframe() {
        ScreenCaptureService.instance?.sendKeyframe()
    }

    fun handleInput(context: Context, msg: JSONObject) {
        val svc = RemoteControlService.instance
        if (svc == null) {
            Admin.ensureRemoteInput(context)
            state("streaming", "Eingabesteuerung ist auf dem Gerät nicht eingeschaltet – nur Ansicht möglich", inputOverride = false)
            return
        }
        svc.handle(msg)
    }

    /** Meldet den Sitzungszustand an den Server (und von dort an die Zuschauer). */
    fun state(state: String, message: String, width: Int = 0, height: Int = 0, inputOverride: Boolean? = null) {
        val svc = MdmService.instance ?: return
        val o = JSONObject()
            .put("type", "remote_state")
            .put("state", state)
            .put("message", message)
            .put("inputAvailable", inputOverride ?: (RemoteControlService.instance != null))
        if (width > 0) o.put("width", width).put("height", height)
        svc.send(o)
    }
}
