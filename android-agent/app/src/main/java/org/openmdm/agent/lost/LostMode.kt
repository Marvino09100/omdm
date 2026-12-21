package org.openmdm.agent.lost

import android.app.admin.DevicePolicyManager
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.util.Log
import org.openmdm.agent.Prefs
import org.openmdm.agent.admin.Admin
import org.openmdm.agent.kiosk.KioskManager
import org.openmdm.agent.location.LocationTracker
import org.openmdm.agent.service.MdmService

/**
 * Verloren-Modus: sperrt das Gerät auf einen Hinweisbildschirm (Nachricht + Kontakt),
 * lässt es optional klingeln und meldet jede Minute den Standort. Bleibt über Neustarts aktiv.
 */
object LostMode {
    const val ACTION_EXIT = "org.openmdm.agent.LOST_EXIT"
    const val ACTION_UPDATE = "org.openmdm.agent.LOST_UPDATE"

    fun enable(context: Context, message: String, phone: String, ring: Boolean) {
        val prefs = Prefs(context)
        prefs.lostMode = true
        prefs.lostMessage = message
        prefs.lostPhone = phone
        lockDown(context)
        context.sendBroadcast(Intent(ACTION_UPDATE).setPackage(context.packageName))
        show(context)
        if (ring) Ringer.start(context, 300)
        LocationTracker.refresh(context)
        MdmService.instance?.sendStatus()
    }

    /** Erlaubt nur noch den Agenten selbst im Lock-Task-Modus, ohne Start-/Übersichtstaste und Statusleiste. */
    fun lockDown(context: Context) {
        if (!Admin.isDeviceOwner(context)) return
        val dpm = Admin.dpm(context)
        val admin = Admin.component(context)
        runCatching {
            dpm.setLockTaskPackages(admin, arrayOf(context.packageName))
            if (Build.VERSION.SDK_INT >= 28) dpm.setLockTaskFeatures(admin, DevicePolicyManager.LOCK_TASK_FEATURE_NONE)
            KioskManager.lockHome(context)
        }.onFailure { Log.e(Admin.TAG, "Verloren-Modus: Sperre fehlgeschlagen", it) }
    }

    fun show(context: Context) {
        runCatching {
            context.startActivity(Intent(context, LostModeActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP))
        }.onFailure { Log.e(Admin.TAG, "Verloren-Bildschirm nicht startbar", it) }
    }

    fun disable(context: Context) {
        val prefs = Prefs(context)
        val was = prefs.lostMode
        prefs.lostMode = false
        Ringer.stop(context)
        context.sendBroadcast(Intent(ACTION_EXIT).setPackage(context.packageName))
        LocationTracker.refresh(context)
        if (!was) return
        // Nach dem Schließen des Hinweisbildschirms den normalen Zustand (Kiosk oder Startbildschirm) wiederherstellen
        Handler(Looper.getMainLooper()).postDelayed({
            KioskManager.apply(context)
        }, 600)
        MdmService.instance?.sendStatus()
    }
}
