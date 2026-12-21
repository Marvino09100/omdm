package org.openmdm.agent.command

import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.UserManager
import android.util.Log
import org.openmdm.agent.Prefs
import org.openmdm.agent.admin.Admin
import org.openmdm.agent.kiosk.KioskManager
import org.openmdm.agent.location.LocationTracker
import org.openmdm.agent.login.LoginSession
import org.openmdm.agent.lost.LostMode
import org.openmdm.agent.lost.Ringer
import org.openmdm.agent.net.Api
import org.openmdm.agent.policy.AppInstaller
import org.openmdm.agent.policy.PolicyApplier
import org.openmdm.agent.service.MdmService
import org.openmdm.agent.ui.MessageActivity
import org.json.JSONObject
import java.io.File

/** Führt einen Befehl vom Server aus und meldet das Ergebnis zurück. */
class CommandExecutor(private val context: Context, private val api: Api) {
    private val dpm = Admin.dpm(context)
    private val admin = Admin.component(context)
    private val prefs = Prefs(context)

    fun execute(cmd: JSONObject) {
        val id = cmd.getLong("id")
        val type = cmd.getString("type")
        val payload = cmd.optJSONObject("payload") ?: JSONObject()
        Log.i(Admin.TAG, "Befehl $id: $type")
        val svc = MdmService.instance
        try {
            // Befehle, die das Gerät sofort beenden, melden vorher Erfolg
            when (type) {
                "reboot", "wipe" -> svc?.reportCommandResult(id, "done", null)
            }
            val result = run(type, payload)
            if (type != "reboot" && type != "wipe") report(id, "done", result)
        } catch (e: Exception) {
            Log.e(Admin.TAG, "Befehl $type fehlgeschlagen", e)
            report(id, "failed", e.message ?: e.javaClass.simpleName)
        }
    }

    private fun report(id: Long, status: String, result: Any?) {
        val svc = MdmService.instance
        if (svc != null) svc.reportCommandResult(id, status, result)
        else runCatching { api.commandResult(id, status, result) }
    }

    private fun requireOwner() {
        if (!Admin.isDeviceOwner(context)) throw IllegalStateException("Agent ist nicht Device Owner")
    }

    private fun run(type: String, p: JSONObject): Any? = when (type) {
        "sync" -> {
            val policy = api.policy()
            PolicyApplier(context, api).apply(policy)
            "Richtlinie ${policy.optString("policyName")} angewendet"
        }
        "refresh_status" -> { MdmService.instance?.sendStatus(); null }
        "lock" -> { dpm.lockNow(); null }
        "reboot" -> { requireOwner(); Thread.sleep(1500); dpm.reboot(admin); null }
        "wipe" -> { requireOwner(); Thread.sleep(1500); dpm.wipeData(0); null }
        "install_app" -> {
            requireOwner()
            val pkg = p.getString("packageName")
            val file = File(context.cacheDir, "cmd-$pkg.apk")
            MdmService.instance?.acquireWakeLock(10 * 60_000)
            api.download(p.getString("url"), file, p.optString("sha256"))
            try { AppInstaller.install(context, file, pkg) } finally { file.delete() }
            "$pkg installiert"
        }
        "uninstall_app" -> {
            requireOwner()
            val pkg = p.getString("packageName")
            if (pkg == context.packageName) throw IllegalArgumentException("Der Agent kann sich nicht selbst deinstallieren")
            if (!AppInstaller.isInstalled(context, pkg)) throw IllegalStateException("$pkg ist nicht installiert")
            AppInstaller.uninstall(context, pkg)
            "$pkg deinstalliert"
        }
        "clear_app_data" -> {
            requireOwner()
            if (Build.VERSION.SDK_INT < 28) throw UnsupportedOperationException("Erst ab Android 9 möglich")
            val pkg = p.getString("packageName")
            dpm.clearApplicationUserData(admin, pkg, context.mainExecutor) { _, ok ->
                MdmService.instance?.reportEvent(if (ok) "info" else "warn", "Daten von $pkg ${if (ok) "gelöscht" else "konnten nicht gelöscht werden"}")
            }
            null
        }
        "launch_app" -> {
            val pkg = p.getString("packageName")
            val intent = context.packageManager.getLaunchIntentForPackage(pkg) ?: throw IllegalStateException("$pkg hat keine startbare Oberfläche")
            context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            null
        }
        "kiosk_enable" -> {
            prefs.kioskSuspended = false
            KioskManager.config(context) ?: throw IllegalStateException("Keine Richtlinie vorhanden")
            if (!KioskManager.shouldBeActive(context)) throw IllegalStateException("Kiosk- und Login-Modus sind in der Richtlinie deaktiviert")
            KioskManager.apply(context)
            null
        }
        "kiosk_disable" -> {
            prefs.kioskSuspended = true
            KioskManager.disable(context)
            "Kiosk bis zum nächsten Neustart beendet"
        }
        "message" -> {
            context.startActivity(Intent(context, MessageActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_MULTIPLE_TASK)
                .putExtra("title", p.optString("title", "Hinweis"))
                .putExtra("text", p.optString("text")))
            null
        }
        "ring" -> {
            val seconds = p.optInt("seconds", 30)
            Ringer.start(context, seconds)
            "Klingelt für ${seconds}s"
        }
        "vpn_refresh" -> {
            val regenerate = p.optBoolean("regenerate", false)
            val svc = org.openmdm.agent.service.MdmService.instance
            if (svc != null) svc.vpnRefreshFromCommand(regenerate) else org.openmdm.agent.vpn.VpnManager.refresh(context, regenerate)
            if (regenerate) "Neuer VPN-Schlüssel wird erzeugt" else "VPN-Konfiguration wird aktualisiert"
        }
        "logout_user" -> {
            val s = LoginSession.current(context)
            if (s == null) "Niemand angemeldet" else {
                LoginSession.logout(context, p.optString("reason").ifEmpty { "Von der Verwaltung abgemeldet" })
                "${s.displayName} abgemeldet"
            }
        }
        "stop_ring" -> { Ringer.stop(context); null }
        "locate" -> {
            val loc = LocationTracker.locateOnce(context) ?: throw IllegalStateException("Kein Standort verfügbar")
            MdmService.instance?.reportLocation(loc)
            loc
        }
        "lost_mode_enable" -> {
            requireOwner()
            LostMode.enable(context, p.optString("message"), p.optString("phone"), p.optBoolean("ring", true))
            "Verloren-Modus aktiv"
        }
        "lost_mode_disable" -> { LostMode.disable(context); "Verloren-Modus beendet" }
        "set_volume" -> {
            val restricted = Admin.isDeviceOwner(context) && dpm.getUserRestrictions(admin).getBoolean(UserManager.DISALLOW_ADJUST_VOLUME)
            if (restricted) dpm.clearUserRestriction(admin, UserManager.DISALLOW_ADJUST_VOLUME)
            PolicyApplier.setVolume(context, p.optInt("percent", 50))
            if (restricted) dpm.addUserRestriction(admin, UserManager.DISALLOW_ADJUST_VOLUME)
            null
        }
        "update_agent" -> {
            requireOwner()
            val file = File(context.cacheDir, "agent-update.apk")
            api.download(p.getString("url"), file, null)
            // Erfolg vorab melden – die App wird bei der Installation neu gestartet
            MdmService.instance?.reportEvent("info", "Agent-Update wird installiert")
            AppInstaller.install(context, file, context.packageName)
            "Agent aktualisiert"
        }
        else -> throw IllegalArgumentException("Unbekannter Befehl: $type")
    }

}
