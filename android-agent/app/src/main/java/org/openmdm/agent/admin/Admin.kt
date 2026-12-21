package org.openmdm.agent.admin

import android.Manifest
import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import android.provider.Settings
import android.util.Log
import org.openmdm.agent.remote.RemoteControlService

/** Zentrale Helfer rund um den DevicePolicyManager. */
object Admin {
    const val TAG = "MdmAgent"

    fun component(context: Context) = ComponentName(context, MdmAdminReceiver::class.java)
    fun dpm(context: Context): DevicePolicyManager = context.getSystemService(DevicePolicyManager::class.java)

    fun isDeviceOwner(context: Context) = dpm(context).isDeviceOwnerApp(context.packageName)
    fun isAdminActive(context: Context) = dpm(context).isAdminActive(component(context))

    /** Als Device Owner erteilt sich der Agent die Berechtigungen, die er für Statusberichte braucht. */
    fun grantOwnPermissions(context: Context) {
        val perms = mutableListOf(
            Manifest.permission.READ_PHONE_STATE,
            Manifest.permission.ACCESS_FINE_LOCATION,
            Manifest.permission.ACCESS_COARSE_LOCATION,
        )
        if (Build.VERSION.SDK_INT >= 29) perms += Manifest.permission.ACCESS_BACKGROUND_LOCATION
        if (Build.VERSION.SDK_INT >= 33) perms += Manifest.permission.POST_NOTIFICATIONS
        for (p in perms) {
            runCatching {
                dpm(context).setPermissionGrantState(component(context), context.packageName, p, DevicePolicyManager.PERMISSION_GRANT_STATE_GRANTED)
            }.onFailure { Log.w(TAG, "Berechtigung $p nicht erteilt: ${it.message}") }
        }
    }

    /** Schaltet die Standortdienste ein (nur als Device Owner möglich). */
    fun ensureLocationEnabled(context: Context) {
        if (!isDeviceOwner(context)) return
        runCatching {
            if (Build.VERSION.SDK_INT >= 30) dpm(context).setLocationEnabled(component(context), true)
            else @Suppress("DEPRECATION") dpm(context).setSecureSetting(component(context), Settings.Secure.LOCATION_MODE, Settings.Secure.LOCATION_MODE_HIGH_ACCURACY.toString())
        }.onFailure { Log.w(TAG, "Standort konnte nicht eingeschaltet werden: ${it.message}") }
    }

    private fun remoteService(context: Context) = ComponentName(context, RemoteControlService::class.java).flattenToString()

    /** Ist die Eingabesteuerung (Bedienungshilfe) für die Fernsteuerung eingeschaltet? */
    fun isRemoteInputEnabled(context: Context): Boolean {
        val enabled = Settings.Secure.getString(context.contentResolver, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES) ?: return false
        return enabled.split(':').any { it.equals(remoteService(context), ignoreCase = true) }
    }

    /**
     * Schaltet die Eingabesteuerung ein, wenn der Agent WRITE_SECURE_SETTINGS hat
     * (einmalig per ADB: adb shell pm grant org.openmdm.agent android.permission.WRITE_SECURE_SETTINGS).
     * Ohne diese Berechtigung muss sie einmal in den Bedienungshilfen eingeschaltet werden.
     */
    fun ensureRemoteInput(context: Context): Boolean {
        if (isDeviceOwner(context)) runCatching { dpm(context).setPermittedAccessibilityServices(component(context), null) }
        if (isRemoteInputEnabled(context)) return true
        if (context.checkSelfPermission(Manifest.permission.WRITE_SECURE_SETTINGS) != PackageManager.PERMISSION_GRANTED) return false
        return runCatching {
            val cr = context.contentResolver
            val current = Settings.Secure.getString(cr, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES).orEmpty()
            val list = current.split(':').filter { it.isNotBlank() } + remoteService(context)
            Settings.Secure.putString(cr, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES, list.distinct().joinToString(":"))
            Settings.Secure.putInt(cr, Settings.Secure.ACCESSIBILITY_ENABLED, 1)
            true
        }.getOrElse { Log.w(TAG, "Eingabesteuerung nicht einschaltbar: ${it.message}"); false }
    }
}
