package org.openmdm.agent.kiosk

import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.util.Log
import org.openmdm.agent.Prefs
import org.openmdm.agent.admin.Admin
import org.openmdm.agent.login.LoginSession
import org.openmdm.agent.lost.LostMode
import org.openmdm.agent.policy.toSet
import org.json.JSONObject

/**
 * Steuert den Kiosk-Modus über den Android Lock-Task-Modus:
 * erlaubte Apps festlegen, eigenen Launcher als Startbildschirm erzwingen, Systemoberfläche einschränken.
 */
object KioskManager {
    const val ACTION_EXIT = "org.openmdm.agent.KIOSK_EXIT"
    const val ACTION_REFRESH = "org.openmdm.agent.KIOSK_REFRESH"

    fun config(context: Context): JSONObject? = Prefs(context).policy()?.optJSONObject("config")?.optJSONObject("kiosk")

    /** Kiosk-Launcher aktiv: bei eingeschaltetem Kiosk oder Login-Modus. */
    fun shouldBeActive(context: Context): Boolean =
        (config(context)?.optBoolean("enabled") == true || LoginSession.enabled(context)) &&
            !Prefs(context).kioskSuspended && Admin.isDeviceOwner(context)

    /**
     * Freigegebene Apps. Im Login-Modus: ohne Anmeldung keine, sonst die Apps der Sitzung
     * (plus die Kiosk-Apps der Richtlinie, falls der Kiosk zusätzlich eingeschaltet ist).
     */
    fun allowedPackages(context: Context): List<String> {
        val cfg = config(context)
        val kiosk = if (cfg?.optBoolean("enabled") == true) cfg.optJSONArray("packages").toSet() else emptySet()
        if (!LoginSession.enabled(context)) return cfg?.optJSONArray("packages").toSet().toList()
        val session = LoginSession.current(context) ?: return emptyList()
        return (session.packages + kiosk).distinct()
    }

    private fun homeAlias(context: Context) = ComponentName(context.packageName, "org.openmdm.agent.kiosk.KioskHome")

    fun apply(context: Context) {
        // Der Verloren-Modus hat Vorrang vor Kiosk und Login
        if (Prefs(context).lostMode) { LostMode.lockDown(context); return }
        if (shouldBeActive(context)) enable(context, config(context) ?: JSONObject())
        else disable(context)
    }

    private fun enable(context: Context, cfg: JSONObject) {
        val dpm = Admin.dpm(context)
        val admin = Admin.component(context)
        val packages = allowedPackages(context).toSet() + context.packageName
        dpm.setLockTaskPackages(admin, packages.toTypedArray())

        if (Build.VERSION.SDK_INT >= 28) {
            var f = DevicePolicyManager.LOCK_TASK_FEATURE_NONE
            if (cfg.optBoolean("showStatusBar")) f = f or DevicePolicyManager.LOCK_TASK_FEATURE_SYSTEM_INFO
            if (cfg.optBoolean("allowHomeButton", true)) f = f or DevicePolicyManager.LOCK_TASK_FEATURE_HOME
            if (cfg.optBoolean("allowNotifications")) f = f or DevicePolicyManager.LOCK_TASK_FEATURE_NOTIFICATIONS or DevicePolicyManager.LOCK_TASK_FEATURE_HOME
            if (cfg.optBoolean("allowRecents")) f = f or DevicePolicyManager.LOCK_TASK_FEATURE_OVERVIEW or DevicePolicyManager.LOCK_TASK_FEATURE_HOME
            if (cfg.optBoolean("allowGlobalActions")) f = f or DevicePolicyManager.LOCK_TASK_FEATURE_GLOBAL_ACTIONS
            dpm.setLockTaskFeatures(admin, f)
        }

        lockHome(context)

        Log.i(Admin.TAG, "Kiosk aktiv mit ${packages.size} Apps")
        Handler(Looper.getMainLooper()).post {
            context.sendBroadcast(Intent(ACTION_REFRESH).setPackage(context.packageName))
            runCatching {
                context.startActivity(Intent(context, KioskActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP))
            }.onFailure { Log.e(Admin.TAG, "Kiosk-Launcher nicht startbar", it) }
        }
    }

    /** Kiosk-Launcher als festen Startbildschirm setzen (auch vom Verloren-Modus genutzt). */
    fun lockHome(context: Context) {
        context.packageManager.setComponentEnabledSetting(homeAlias(context), PackageManager.COMPONENT_ENABLED_STATE_ENABLED, PackageManager.DONT_KILL_APP)
        val filter = IntentFilter(Intent.ACTION_MAIN).apply {
            addCategory(Intent.CATEGORY_HOME)
            addCategory(Intent.CATEGORY_DEFAULT)
        }
        Admin.dpm(context).addPersistentPreferredActivity(Admin.component(context), filter, homeAlias(context))
    }

    /**
     * Erlaubt zusätzlich die Systemoberfläche im Lock-Task-Modus, damit der Freigabedialog
     * der Bildschirmübertragung erscheinen kann. Mit [allow] = false wird der vorige Zustand wiederhergestellt.
     */
    fun allowSystemUi(context: Context, allow: Boolean) {
        if (!Admin.isDeviceOwner(context)) return
        val dpm = Admin.dpm(context)
        val admin = Admin.component(context)
        val current = dpm.getLockTaskPackages(admin).toMutableSet()
        if (current.isEmpty()) return // kein Lock-Task aktiv
        if (allow) current += SYSTEM_UI else current -= SYSTEM_UI
        runCatching { dpm.setLockTaskPackages(admin, current.toTypedArray()) }
    }
    private const val SYSTEM_UI = "com.android.systemui"

    fun disable(context: Context) {
        if (!Admin.isDeviceOwner(context)) return
        val dpm = Admin.dpm(context)
        val admin = Admin.component(context)
        val wasActive = context.packageManager.getComponentEnabledSetting(homeAlias(context)) == PackageManager.COMPONENT_ENABLED_STATE_ENABLED
        dpm.clearPackagePersistentPreferredActivities(admin, context.packageName)
        context.packageManager.setComponentEnabledSetting(homeAlias(context), PackageManager.COMPONENT_ENABLED_STATE_DISABLED, PackageManager.DONT_KILL_APP)
        context.sendBroadcast(Intent(ACTION_EXIT).setPackage(context.packageName))
        // Lock-Task-Freigabe erst nach dem Verlassen entfernen
        Handler(Looper.getMainLooper()).postDelayed({
            runCatching { dpm.setLockTaskPackages(admin, emptyArray()) }
            if (wasActive) {
                // Zurück zum normalen Startbildschirm
                runCatching {
                    context.startActivity(Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                }
            }
        }, 500)
        if (wasActive) Log.i(Admin.TAG, "Kiosk beendet")
    }

    fun onPackagesChanged(context: Context) {
        context.sendBroadcast(Intent(ACTION_REFRESH).setPackage(context.packageName))
    }
}
