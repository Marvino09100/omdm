package org.openmdm.agent.service

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import org.openmdm.agent.Prefs

/** Startet den Agenten nach dem Hochfahren und nach einem Agent-Update. */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val prefs = Prefs(context)
        if (intent.action == Intent.ACTION_BOOT_COMPLETED) prefs.kioskSuspended = false
        if (prefs.isEnrolled || prefs.hasPendingEnrollment) MdmService.start(context)
    }
}
