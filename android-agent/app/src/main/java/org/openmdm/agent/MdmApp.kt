package org.openmdm.agent

import android.app.Application
import android.app.NotificationChannel
import android.app.NotificationManager
import org.openmdm.agent.admin.Admin
import org.openmdm.agent.service.MdmService
import org.openmdm.agent.vpn.VpnManager

class MdmApp : Application() {
    override fun onCreate() {
        super.onCreate()
        val nm = getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(
            NotificationChannel(CHANNEL_SERVICE, "MDM-Verbindung", NotificationManager.IMPORTANCE_MIN).apply {
                description = "Dauerhafte Verbindung zum Verwaltungsserver"
                setShowBadge(false)
            }
        )
        nm.createNotificationChannel(
            NotificationChannel(CHANNEL_MESSAGES, "Nachrichten der Verwaltung", NotificationManager.IMPORTANCE_HIGH)
        )
        if (Admin.isDeviceOwner(this)) Admin.grantOwnPermissions(this)
        VpnManager.init(this)
        if (Prefs(this).isEnrolled || Prefs(this).hasPendingEnrollment) MdmService.start(this)
    }

    companion object {
        const val CHANNEL_SERVICE = "mdm_service"
        const val CHANNEL_MESSAGES = "mdm_messages"
    }
}
