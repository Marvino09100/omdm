package org.openmdm.agent.admin

import android.app.admin.DeviceAdminReceiver
import android.app.admin.DevicePolicyManager
import android.content.Context
import android.content.Intent
import android.os.PersistableBundle
import android.util.Log
import org.openmdm.agent.Prefs
import org.openmdm.agent.service.MdmService

class MdmAdminReceiver : DeviceAdminReceiver() {

    override fun onEnabled(context: Context, intent: Intent) {
        Log.i(Admin.TAG, "Geräteadministrator aktiviert (Device Owner: ${Admin.isDeviceOwner(context)})")
        if (Admin.isDeviceOwner(context)) Admin.grantOwnPermissions(context)
    }

    /** Wird nach erfolgreicher Provisionierung (QR-Code) aufgerufen. */
    override fun onProfileProvisioningComplete(context: Context, intent: Intent) {
        Log.i(Admin.TAG, "Provisionierung abgeschlossen")
        @Suppress("DEPRECATION")
        val extras = intent.getParcelableExtra<PersistableBundle>(DevicePolicyManager.EXTRA_PROVISIONING_ADMIN_EXTRAS_BUNDLE)
        storeProvisioningExtras(context, extras)
        Admin.grantOwnPermissions(context)
        MdmService.start(context)
    }

    companion object {
        /** Übernimmt Server-URL und Registrierungscode aus dem QR-Code. */
        fun storeProvisioningExtras(context: Context, extras: PersistableBundle?) {
            if (extras == null) return
            val prefs = Prefs(context)
            extras.getString("server_url")?.takeIf { it.isNotBlank() }?.let { prefs.serverUrl = it }
            extras.getString("enrollment_token")?.takeIf { it.isNotBlank() }?.let { prefs.enrollmentToken = it }
            Log.i(Admin.TAG, "Provisionierungsdaten übernommen: ${prefs.serverUrl}")
        }
    }
}
