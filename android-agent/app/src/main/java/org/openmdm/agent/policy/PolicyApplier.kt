package org.openmdm.agent.policy

import android.app.admin.DevicePolicyManager
import android.app.admin.SystemUpdatePolicy
import android.content.Context
import android.media.AudioManager
import android.net.wifi.WifiConfiguration
import android.net.wifi.WifiManager
import android.os.Build
import android.os.UserManager
import android.provider.Settings
import android.util.Log
import org.openmdm.agent.Prefs
import org.openmdm.agent.admin.Admin
import org.openmdm.agent.kiosk.KioskManager
import org.openmdm.agent.net.Api
import org.openmdm.agent.service.MdmService
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

/** Wendet eine vom Server empfangene Richtlinie auf das Gerät an. */
class PolicyApplier(private val context: Context, private val api: Api) {
    private val prefs = Prefs(context)
    private val dpm = Admin.dpm(context)
    private val admin = Admin.component(context)
    private val errors = mutableListOf<String>()

    /** Zuordnung Richtlinien-Schlüssel -> Android-Benutzereinschränkung. */
    private val restrictionMap: Map<String, List<String>> = buildMap {
        put("disableFactoryReset", listOf(UserManager.DISALLOW_FACTORY_RESET))
        put("disableSafeBoot", listOf(UserManager.DISALLOW_SAFE_BOOT))
        put("disableAddUser", listOf(UserManager.DISALLOW_ADD_USER))
        put("disableInstallUnknownSources", buildList {
            add(UserManager.DISALLOW_INSTALL_UNKNOWN_SOURCES)
            if (Build.VERSION.SDK_INT >= 29) add(UserManager.DISALLOW_INSTALL_UNKNOWN_SOURCES_GLOBALLY)
        })
        put("disableUninstallApps", listOf(UserManager.DISALLOW_UNINSTALL_APPS))
        put("disableConfigWifi", listOf(UserManager.DISALLOW_CONFIG_WIFI))
        put("disableConfigBluetooth", listOf(UserManager.DISALLOW_CONFIG_BLUETOOTH))
        put("disableBluetooth", listOf(UserManager.DISALLOW_BLUETOOTH))
        put("disableMountMedia", listOf(UserManager.DISALLOW_MOUNT_PHYSICAL_MEDIA))
        put("disableAdjustVolume", listOf(UserManager.DISALLOW_ADJUST_VOLUME))
        put("disableDebugging", listOf(UserManager.DISALLOW_DEBUGGING_FEATURES))
        put("disableModifyAccounts", listOf(UserManager.DISALLOW_MODIFY_ACCOUNTS))
        if (Build.VERSION.SDK_INT >= 28) put("disableConfigDateTime", listOf(UserManager.DISALLOW_CONFIG_DATE_TIME))
        put("disableOutgoingCalls", listOf(UserManager.DISALLOW_OUTGOING_CALLS))
        put("disableSms", listOf(UserManager.DISALLOW_SMS))
        put("disableLocationSharing", listOf(UserManager.DISALLOW_SHARE_LOCATION))
        put("disableUsbFileTransfer", listOf(UserManager.DISALLOW_USB_FILE_TRANSFER))
    }

    fun apply(policy: JSONObject, offline: Boolean = false) {
        val version = policy.optString("version")
        if (!Admin.isDeviceOwner(context)) {
            Log.w(Admin.TAG, "Kein Device Owner – Richtlinie kann nur eingeschränkt angewendet werden")
        }
        prefs.policyJson = policy.toString()
        val cfg = policy.getJSONObject("config")
        Log.i(Admin.TAG, "Wende Richtlinie ${policy.optString("policyName")} ($version) an")

        if (Admin.isDeviceOwner(context)) {
            step("Einschränkungen") { applyRestrictions(cfg.getJSONObject("restrictions")) }
            step("System") { applySystem(cfg.getJSONObject("system"), cfg.getJSONObject("restrictions")) }
            step("Passwort") { applyPassword(cfg.getJSONObject("password")) }
            step("WLAN") { applyWifi(cfg.getJSONArray("wifi")) }
            step("Apps") { applyApps(cfg.getJSONObject("apps"), policy.optJSONArray("apps") ?: JSONArray(), offline) }
        }
        // Hintergrundbilder und Logo vor dem Kiosk laden, damit der Launcher sie gleich anzeigt
        if (!offline) step("Design") { org.openmdm.agent.appearance.MediaCache.sync(context, api, policy) }
        step("Kiosk") { KioskManager.apply(context) }
        step("Login") { org.openmdm.agent.login.LoginSession.onPolicyApplied(context) }

        if (!offline) {
            prefs.appliedPolicyVersion = version
            prefs.lastError = errors.joinToString("; ")
            MdmService.instance?.let { svc ->
                if (errors.isNotEmpty()) svc.reportEvent("warn", "Richtlinie mit Fehlern angewendet: ${errors.joinToString("; ")}")
                svc.sendStatus()
            }
        }
    }

    private inline fun step(name: String, block: () -> Unit) {
        try { block() } catch (e: Exception) {
            Log.e(Admin.TAG, "Fehler in $name", e)
            errors += "$name: ${e.message}"
        }
    }

    // ---------- Einschränkungen ----------
    private fun applyRestrictions(r: JSONObject) {
        for ((key, restrictions) in restrictionMap) {
            val on = r.optBoolean(key, false)
            for (res in restrictions) {
                runCatching { if (on) dpm.addUserRestriction(admin, res) else dpm.clearUserRestriction(admin, res) }
                    .onFailure { errors += "$res: ${it.message}" }
            }
        }
        dpm.setCameraDisabled(admin, r.optBoolean("disableCamera"))
        dpm.setScreenCaptureDisabled(admin, r.optBoolean("disableScreenCapture"))
        dpm.setStatusBarDisabled(admin, r.optBoolean("disableStatusBar"))
        dpm.setKeyguardDisabled(admin, r.optBoolean("disableKeyguard"))
    }

    // ---------- System ----------
    private fun applySystem(s: JSONObject, r: JSONObject) {
        // 7 = AC | USB | kabellos
        dpm.setGlobalSetting(admin, Settings.Global.STAY_ON_WHILE_PLUGGED_IN, if (s.optBoolean("stayOnWhilePluggedIn")) "7" else "0")

        if (Build.VERSION.SDK_INT >= 30) dpm.setAutoTimeEnabled(admin, s.optBoolean("autoTime", true))
        else @Suppress("DEPRECATION") dpm.setAutoTimeRequired(admin, s.optBoolean("autoTime", true))

        if (Build.VERSION.SDK_INT >= 28) {
            val timeout = s.optInt("screenTimeoutSec", 0)
            if (timeout > 0) dpm.setSystemSetting(admin, Settings.System.SCREEN_OFF_TIMEOUT, (timeout * 1000).toString())
            val tz = s.optString("timezone")
            if (tz.isNotBlank()) {
                if (Build.VERSION.SDK_INT >= 30) dpm.setAutoTimeZoneEnabled(admin, false)
                dpm.setTimeZone(admin, tz)
            }
            if (!s.isNull("brightnessPercent")) {
                val pct = s.optInt("brightnessPercent", 70).coerceIn(1, 100)
                dpm.setSystemSetting(admin, Settings.System.SCREEN_BRIGHTNESS_MODE, Settings.System.SCREEN_BRIGHTNESS_MODE_MANUAL.toString())
                dpm.setSystemSetting(admin, Settings.System.SCREEN_BRIGHTNESS, (pct * 255 / 100).toString())
            }
        }

        if (!s.isNull("volumePercent")) {
            // Lautstärke-Sperre kurz aufheben, damit der Agent die Lautstärke setzen darf
            val locked = r.optBoolean("disableAdjustVolume")
            if (locked) dpm.clearUserRestriction(admin, UserManager.DISALLOW_ADJUST_VOLUME)
            setVolume(context, s.optInt("volumePercent", 50))
            if (locked) dpm.addUserRestriction(admin, UserManager.DISALLOW_ADJUST_VOLUME)
        }

        val update = when (s.optString("systemUpdate")) {
            "automatic" -> SystemUpdatePolicy.createAutomaticInstallPolicy()
            "windowed" -> SystemUpdatePolicy.createWindowedInstallPolicy(s.optInt("updateWindowStart", 120), s.optInt("updateWindowEnd", 240))
            "postpone" -> SystemUpdatePolicy.createPostponeInstallPolicy()
            else -> null
        }
        dpm.setSystemUpdatePolicy(admin, update)
    }

    // ---------- Passwort ----------
    @Suppress("DEPRECATION")
    private fun applyPassword(p: JSONObject) {
        val quality = when (p.optString("quality")) {
            "something" -> DevicePolicyManager.PASSWORD_QUALITY_SOMETHING
            "numeric" -> DevicePolicyManager.PASSWORD_QUALITY_NUMERIC
            "alphanumeric" -> DevicePolicyManager.PASSWORD_QUALITY_ALPHANUMERIC
            "complex" -> DevicePolicyManager.PASSWORD_QUALITY_COMPLEX
            else -> DevicePolicyManager.PASSWORD_QUALITY_UNSPECIFIED
        }
        dpm.setPasswordQuality(admin, quality)
        if (quality != DevicePolicyManager.PASSWORD_QUALITY_UNSPECIFIED) dpm.setPasswordMinimumLength(admin, p.optInt("minLength", 0))
    }

    // ---------- WLAN ----------
    @Suppress("DEPRECATION")
    private fun applyWifi(list: JSONArray) {
        if (list.length() == 0) return
        val wm = context.applicationContext.getSystemService(WifiManager::class.java)
        if (!wm.isWifiEnabled) wm.isWifiEnabled = true
        val existing = runCatching { wm.configuredNetworks }.getOrNull().orEmpty()
        for (i in 0 until list.length()) {
            val w = list.getJSONObject(i)
            val ssid = w.optString("ssid").takeIf { it.isNotBlank() } ?: continue
            val quoted = "\"$ssid\""
            val conf = WifiConfiguration().apply {
                SSID = quoted
                hiddenSSID = w.optBoolean("hidden")
                when (w.optString("security", "WPA")) {
                    "NONE" -> allowedKeyManagement.set(WifiConfiguration.KeyMgmt.NONE)
                    "WEP" -> {
                        allowedKeyManagement.set(WifiConfiguration.KeyMgmt.NONE)
                        wepKeys[0] = "\"${w.optString("password")}\""
                        wepTxKeyIndex = 0
                    }
                    else -> preSharedKey = "\"${w.optString("password")}\""
                }
            }
            val old = existing.firstOrNull { it.SSID == quoted }
            val id = if (old != null) { conf.networkId = old.networkId; wm.updateNetwork(conf) } else wm.addNetwork(conf)
            if (id == -1) errors += "WLAN $ssid konnte nicht eingerichtet werden"
            else wm.enableNetwork(id, false)
        }
        wm.saveConfiguration()
    }

    // ---------- Apps ----------
    private fun applyApps(apps: JSONObject, library: JSONArray, offline: Boolean) {
        if (apps.optBoolean("autoGrantPermissions", true)) dpm.setPermissionPolicy(admin, DevicePolicyManager.PERMISSION_POLICY_AUTO_GRANT)
        else dpm.setPermissionPolicy(admin, DevicePolicyManager.PERMISSION_POLICY_PROMPT)

        // Ausblenden / wieder einblenden
        val hide = apps.optJSONArray("hide").toSet()
        for (pkg in prefs.hiddenApps - hide) runCatching { dpm.setApplicationHidden(admin, pkg, false) }
        for (pkg in hide) if (pkg != context.packageName) runCatching { dpm.setApplicationHidden(admin, pkg, true) }
        prefs.hiddenApps = hide

        // Deinstallieren
        for (pkg in apps.optJSONArray("remove").toSet()) {
            if (pkg == context.packageName) continue
            runCatching { AppInstaller.uninstall(context, pkg) }.onFailure { errors += "Deinstallation $pkg: ${it.message}" }
        }

        if (offline) return // Downloads nur mit frischer Richtlinie vom Server

        // Installieren / aktualisieren
        for (i in 0 until library.length()) {
            val a = library.getJSONObject(i)
            val pkg = a.getString("packageName")
            val wanted = a.optLong("versionCode")
            val have = AppInstaller.installedVersionCode(context, pkg)
            if (have != null && have >= wanted) continue
            try {
                MdmService.instance?.apply {
                    acquireWakeLock(10 * 60_000)
                    updateNotification("Installiere ${a.optString("label", pkg)} …")
                }
                val file = File(context.cacheDir, "dl-$pkg.apk")
                api.download(a.getString("url"), file, a.optString("sha256"))
                AppInstaller.install(context, file, pkg)
                file.delete()
                MdmService.instance?.reportEvent("info", "App ${a.optString("label", pkg)} ${a.optString("versionName")} installiert")
            } catch (e: Exception) {
                errors += "Installation $pkg: ${e.message}"
            } finally {
                MdmService.instance?.updateNotification(if (MdmService.connected) "Verbunden mit ${prefs.serverUrl}" else "Getrennt")
            }
        }
    }

    companion object {
        fun setVolume(context: Context, percent: Int) {
            val am = context.getSystemService(AudioManager::class.java)
            for (stream in intArrayOf(AudioManager.STREAM_MUSIC, AudioManager.STREAM_RING, AudioManager.STREAM_NOTIFICATION, AudioManager.STREAM_ALARM)) {
                runCatching {
                    val max = am.getStreamMaxVolume(stream)
                    am.setStreamVolume(stream, (max * percent.coerceIn(0, 100) / 100), 0)
                }
            }
        }
    }
}

fun JSONArray?.toSet(): Set<String> {
    if (this == null) return emptySet()
    return (0 until length()).map { getString(it) }.filter { it.isNotBlank() }.toSet()
}
