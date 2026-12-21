package org.openmdm.agent.login

import android.app.admin.DevicePolicyManager
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.util.Log
import org.openmdm.agent.Prefs
import org.openmdm.agent.admin.Admin
import org.openmdm.agent.kiosk.KioskActivity
import org.openmdm.agent.kiosk.KioskManager
import org.openmdm.agent.net.Api
import org.openmdm.agent.policy.toSet
import org.openmdm.agent.service.MdmService
import org.json.JSONObject

/**
 * Login-Modus: Personen melden sich per NFC-Ausweis oder Nutzername + PIN am Gerät an.
 * Die Sitzung legt fest, welche Apps im Kiosk-Launcher erscheinen (Apps der Nutzergruppe).
 */
object LoginSession {
    data class Session(
        val id: Long,
        val username: String,
        val displayName: String,
        val groupName: String?,
        val packages: List<String>,
        val startedAt: Long,
        val autoLogoutMin: Int,
        val maxSessionHours: Int,
        val clearDataOnLogout: List<String>,
    )

    private val main = Handler(Looper.getMainLooper())
    private var screenOffAt = 0L
    private val autoLogout = Runnable { MdmService.instance?.let { checkTimeouts(it, screenOff = true) } }

    fun config(context: Context): JSONObject? = Prefs(context).policy()?.optJSONObject("config")?.optJSONObject("login")

    fun enabled(context: Context): Boolean = config(context)?.optBoolean("enabled") == true

    fun current(context: Context): Session? {
        val json = Prefs(context).loginSession.takeIf { it.isNotEmpty() } ?: return null
        return runCatching {
            val o = JSONObject(json)
            Session(
                id = o.getLong("id"),
                username = o.getString("username"),
                displayName = o.optString("displayName").ifEmpty { o.getString("username") },
                groupName = o.optString("groupName").takeIf { it.isNotEmpty() && it != "null" },
                packages = o.optJSONArray("packages").toSet().toList(),
                startedAt = o.getLong("startedAt"),
                autoLogoutMin = o.optInt("autoLogoutMin", 5),
                maxSessionHours = o.optInt("maxSessionHours", 0),
                clearDataOnLogout = o.optJSONArray("clearDataOnLogout").toSet().toList(),
            )
        }.getOrNull()
    }

    /** Anmeldebildschirm nötig? */
    fun required(context: Context): Boolean = enabled(context) && current(context) == null

    /**
     * Anmeldung beim Server (blockierend, nicht im UI-Thread aufrufen).
     * @throws org.openmdm.agent.net.ApiException mit verständlicher Meldung vom Server
     */
    fun login(context: Context, body: JSONObject): Session {
        val prefs = Prefs(context)
        val r = JSONObject(Api(prefs).post("/api/device/login", body))
        val user = r.getJSONObject("user")
        val stored = JSONObject()
            .put("id", r.getLong("sessionId"))
            .put("username", user.getString("username"))
            .put("displayName", user.optString("displayName"))
            .put("groupName", if (user.isNull("groupName")) "" else user.optString("groupName"))
            .put("packages", r.optJSONArray("packages"))
            .put("startedAt", System.currentTimeMillis())
            .put("autoLogoutMin", r.optInt("autoLogoutMin", 5))
            .put("maxSessionHours", r.optInt("maxSessionHours", 0))
            .put("clearDataOnLogout", r.optJSONArray("clearDataOnLogout"))
        prefs.loginSession = stored.toString()
        main.post { KioskManager.apply(context) }
        scheduleMaxSession(context)
        return current(context)!!
    }

    /**
     * Abmelden: Sitzung lokal beenden, Server informieren, App-Daten löschen und zurück zum Anmeldebildschirm.
     * @param notifyServer false, wenn der Server die Abmeldung selbst ausgelöst hat
     */
    fun logout(context: Context, reason: String, notifyServer: Boolean = true) {
        val s = current(context) ?: return
        val prefs = Prefs(context)
        prefs.loginSession = ""
        main.removeCallbacks(autoLogout)
        main.removeCallbacks(maxSessionRunnable)
        Log.i(Admin.TAG, "Abmeldung ${s.username}: $reason")

        if (notifyServer) Thread {
            runCatching { Api(prefs).post("/api/device/logout", JSONObject().put("sessionId", s.id).put("reason", reason)) }
                .onFailure { Log.w(Admin.TAG, "Abmeldung nicht an Server gemeldet: ${it.message}") }
        }.start()

        clearAppData(context, s.clearDataOnLogout)

        main.post {
            // Erst den Launcher nach vorn holen, dann die Lock-Task-Freigaben auf den Anmeldebildschirm beschränken
            runCatching {
                context.startActivity(Intent(context, KioskActivity::class.java)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP))
            }
            KioskManager.apply(context)
        }
    }

    private fun clearAppData(context: Context, packages: List<String>) {
        if (packages.isEmpty() || Build.VERSION.SDK_INT < 28 || !Admin.isDeviceOwner(context)) return
        val dpm = context.getSystemService(DevicePolicyManager::class.java)
        for (pkg in packages) {
            if (pkg == context.packageName) continue
            runCatching {
                dpm.clearApplicationUserData(Admin.component(context), pkg, context.mainExecutor) { _, ok ->
                    if (!ok) Log.w(Admin.TAG, "Daten von $pkg konnten nicht gelöscht werden")
                }
            }
        }
    }

    /** Nach einer Richtlinienänderung: Login-Modus aus -> laufende Sitzung beenden. */
    fun onPolicyApplied(context: Context) {
        if (!enabled(context) && current(context) != null) logout(context, "Login-Modus ausgeschaltet")
        else scheduleMaxSession(context)
    }

    // ---------- Automatisches Abmelden ----------
    fun onScreenOff(context: Context) {
        val s = current(context) ?: return
        screenOffAt = System.currentTimeMillis()
        main.removeCallbacks(autoLogout)
        if (s.autoLogoutMin > 0) main.postDelayed(autoLogout, s.autoLogoutMin * 60_000L)
    }

    fun onScreenOn(context: Context) {
        main.removeCallbacks(autoLogout)
        checkTimeouts(context, screenOff = screenOffAt > 0)
        screenOffAt = 0
    }

    /** Prüft Bildschirm-aus-Zeit und Höchstdauer (auch nach Doze, wenn ein Timer verspätet kommt). */
    fun checkTimeouts(context: Context, screenOff: Boolean = false) {
        val s = current(context) ?: return
        val now = System.currentTimeMillis()
        if (screenOff && screenOffAt > 0 && s.autoLogoutMin > 0 && now - screenOffAt >= s.autoLogoutMin * 60_000L) {
            logout(context, "Automatisch abgemeldet (Bildschirm aus)")
        } else if (s.maxSessionHours > 0 && now - s.startedAt >= s.maxSessionHours * 3_600_000L) {
            logout(context, "Höchstdauer der Sitzung erreicht")
        }
    }

    private val maxSessionRunnable = Runnable { MdmService.instance?.let { checkTimeouts(it) } }

    private fun scheduleMaxSession(context: Context) {
        main.removeCallbacks(maxSessionRunnable)
        val s = current(context) ?: return
        if (s.maxSessionHours <= 0) return
        val left = s.startedAt + s.maxSessionHours * 3_600_000L - System.currentTimeMillis()
        main.postDelayed(maxSessionRunnable, left.coerceAtLeast(1_000))
    }
}
