package org.openmdm.agent.admin

import android.app.Activity
import android.app.admin.DevicePolicyManager
import android.content.Intent
import android.os.Bundle
import android.os.PersistableBundle
import org.openmdm.agent.service.MdmService

/**
 * Android 10+: Der Setup-Assistent fragt, welcher Modus gewünscht ist.
 * Wir verlangen immer ein vollständig verwaltetes Gerät (Device Owner).
 */
class ProvisioningModeActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        @Suppress("DEPRECATION")
        MdmAdminReceiver.storeProvisioningExtras(this, intent.getParcelableExtra<PersistableBundle>(DevicePolicyManager.EXTRA_PROVISIONING_ADMIN_EXTRAS_BUNDLE))
        val result = Intent().putExtra(DevicePolicyManager.EXTRA_PROVISIONING_MODE, DevicePolicyManager.PROVISIONING_MODE_FULLY_MANAGED_DEVICE)
        setResult(RESULT_OK, result)
        finish()
    }
}

/** Android 10+: Letzter Schritt der Einrichtung – Richtlinien anwenden und registrieren. */
class PolicyComplianceActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        @Suppress("DEPRECATION")
        MdmAdminReceiver.storeProvisioningExtras(this, intent.getParcelableExtra<PersistableBundle>(DevicePolicyManager.EXTRA_PROVISIONING_ADMIN_EXTRAS_BUNDLE))
        Admin.grantOwnPermissions(this)
        MdmService.start(this)
        setResult(RESULT_OK)
        finish()
    }
}
