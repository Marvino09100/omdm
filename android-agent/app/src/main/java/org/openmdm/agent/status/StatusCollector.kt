package org.openmdm.agent.status

import android.annotation.SuppressLint
import android.app.ActivityManager
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.net.ConnectivityManager
import android.net.wifi.WifiManager
import android.os.BatteryManager
import android.os.Build
import android.os.Environment
import android.os.StatFs
import android.os.SystemClock
import org.openmdm.agent.BuildConfig
import org.openmdm.agent.Prefs
import org.openmdm.agent.admin.Admin
import org.json.JSONArray
import org.json.JSONObject
import java.net.Inet4Address
import java.util.Locale
import java.util.TimeZone

/** Sammelt Geräteinformationen für den Statusbericht. */
object StatusCollector {

    fun collect(context: Context, includeApps: Boolean): JSONObject {
        val o = JSONObject()
        o.put("manufacturer", Build.MANUFACTURER)
        o.put("model", Build.MODEL)
        o.put("androidVersion", Build.VERSION.RELEASE)
        o.put("sdkInt", Build.VERSION.SDK_INT)
        o.put("serial", serial(context))
        o.put("agentVersion", BuildConfig.VERSION_NAME)
        o.put("securityPatch", Build.VERSION.SECURITY_PATCH)
        o.put("deviceOwner", Admin.isDeviceOwner(context))
        o.put("locale", Locale.getDefault().toLanguageTag())
        o.put("timezone", TimeZone.getDefault().id)
        o.put("uptimeSec", SystemClock.elapsedRealtime() / 1000)
        val dm = context.resources.displayMetrics
        o.put("screen", "${dm.widthPixels}×${dm.heightPixels} @ ${dm.densityDpi} dpi")

        // Akku
        context.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))?.let { b ->
            val level = b.getIntExtra(BatteryManager.EXTRA_LEVEL, -1)
            val scale = b.getIntExtra(BatteryManager.EXTRA_SCALE, 100)
            if (level >= 0) o.put("batteryLevel", level * 100 / scale)
            val status = b.getIntExtra(BatteryManager.EXTRA_STATUS, -1)
            o.put("batteryCharging", status == BatteryManager.BATTERY_STATUS_CHARGING || status == BatteryManager.BATTERY_STATUS_FULL)
        }

        // Speicher
        runCatching {
            val st = StatFs(Environment.getDataDirectory().path)
            o.put("storageFree", st.availableBytes)
            o.put("storageTotal", st.totalBytes)
        }

        // Netzwerk
        runCatching {
            val cm = context.getSystemService(ConnectivityManager::class.java)
            cm.getLinkProperties(cm.activeNetwork)?.linkAddresses
                ?.firstOrNull { it.address is Inet4Address && !it.address.isLoopbackAddress }
                ?.let { o.put("ipAddress", it.address.hostAddress) }
        }
        runCatching {
            @Suppress("DEPRECATION")
            val ssid = context.applicationContext.getSystemService(WifiManager::class.java).connectionInfo?.ssid
            if (ssid != null && ssid != "<unknown ssid>") o.put("wifiSsid", ssid.trim('"'))
        }

        // Kiosk
        val am = context.getSystemService(ActivityManager::class.java)
        o.put("kioskActive", am.lockTaskModeState != ActivityManager.LOCK_TASK_MODE_NONE)
        o.put("appliedPolicyVersion", Prefs(context).appliedPolicyVersion)
        o.put("lostMode", Prefs(context).lostMode)
        o.put("remoteInput", Admin.isRemoteInputEnabled(context))
        o.put("vpn", org.openmdm.agent.vpn.VpnManager.status(context))
        if (Build.VERSION.SDK_INT >= 28) runCatching {
            o.put("locationEnabled", context.getSystemService(android.location.LocationManager::class.java).isLocationEnabled)
        }
        Prefs(context).lastError.takeIf { it.isNotEmpty() }?.let { o.put("lastError", it) }

        if (includeApps) o.put("installedApps", installedApps(context))
        return o
    }

    @SuppressLint("HardwareIds", "MissingPermission")
    private fun serial(context: Context): String = runCatching {
        // Als Device Owner darf der Agent die Seriennummer lesen
        Build.getSerial()
    }.getOrDefault("unknown")

    fun installedApps(context: Context): JSONArray {
        val pm = context.packageManager
        val arr = JSONArray()
        @Suppress("DEPRECATION")
        val pkgs = pm.getInstalledPackages(0)
        for (p in pkgs) {
            val ai = p.applicationInfo ?: continue
            val system = (ai.flags and ApplicationInfo.FLAG_SYSTEM) != 0 && (ai.flags and ApplicationInfo.FLAG_UPDATED_SYSTEM_APP) == 0
            // Systemdienste ohne Startsymbol weglassen, um die Liste übersichtlich zu halten
            if (system && pm.getLaunchIntentForPackage(p.packageName) == null) continue
            arr.put(JSONObject().apply {
                put("packageName", p.packageName)
                put("label", ai.loadLabel(pm).toString())
                put("versionName", p.versionName ?: "")
                put("versionCode", if (Build.VERSION.SDK_INT >= 28) p.longVersionCode else @Suppress("DEPRECATION") p.versionCode.toLong())
                put("system", system)
            })
        }
        return arr
    }
}
