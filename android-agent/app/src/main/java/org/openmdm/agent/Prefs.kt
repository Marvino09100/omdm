package org.openmdm.agent

import android.content.Context
import org.json.JSONObject

/** Persistente Einstellungen des Agenten (gerätegeschützter Speicher, damit sie auch vor dem Entsperren verfügbar sind). */
class Prefs(context: Context) {
    private val sp = context.createDeviceProtectedStorageContext()
        .getSharedPreferences("mdm", Context.MODE_PRIVATE)

    var serverUrl: String
        get() = sp.getString("server_url", "") ?: ""
        set(v) = sp.edit().putString("server_url", v.trimEnd('/')).apply()

    var enrollmentToken: String
        get() = sp.getString("enrollment_token", "") ?: ""
        set(v) = sp.edit().putString("enrollment_token", v).apply()

    var deviceId: String
        get() = sp.getString("device_id", "") ?: ""
        set(v) = sp.edit().putString("device_id", v).apply()

    var deviceToken: String
        get() = sp.getString("device_token", "") ?: ""
        set(v) = sp.edit().putString("device_token", v).apply()

    var deviceName: String
        get() = sp.getString("device_name", "") ?: ""
        set(v) = sp.edit().putString("device_name", v).apply()

    /** Zuletzt empfangene Richtlinie (JSON), damit sie offline und nach Neustart sofort gilt. */
    var policyJson: String
        get() = sp.getString("policy", "") ?: ""
        set(v) = sp.edit().putString("policy", v).apply()

    var appliedPolicyVersion: String
        get() = sp.getString("applied_version", "") ?: ""
        set(v) = sp.edit().putString("applied_version", v).apply()

    /** Kiosk vorübergehend per PIN/Befehl beendet (gilt bis zum nächsten Neustart oder Kiosk-Befehl). */
    var kioskSuspended: Boolean
        get() = sp.getBoolean("kiosk_suspended", false)
        set(v) = sp.edit().putBoolean("kiosk_suspended", v).apply()

    var hiddenApps: Set<String>
        get() = sp.getStringSet("hidden_apps", emptySet()) ?: emptySet()
        set(v) = sp.edit().putStringSet("hidden_apps", v).apply()

    var lastError: String
        get() = sp.getString("last_error", "") ?: ""
        set(v) = sp.edit().putString("last_error", v).apply()

    var lastSync: Long
        get() = sp.getLong("last_sync", 0)
        set(v) = sp.edit().putLong("last_sync", v).apply()

    /** Verloren-Modus (bleibt über Neustarts aktiv, bis der Server ihn beendet) */
    var lostMode: Boolean
        get() = sp.getBoolean("lost_mode", false)
        set(v) = sp.edit().putBoolean("lost_mode", v).apply()

    var lostMessage: String
        get() = sp.getString("lost_message", "") ?: ""
        set(v) = sp.edit().putString("lost_message", v).apply()

    var lostPhone: String
        get() = sp.getString("lost_phone", "") ?: ""
        set(v) = sp.edit().putString("lost_phone", v).apply()

    /** Laufende Sitzung im Login-Modus (JSON, leer = niemand angemeldet) */
    var loginSession: String
        get() = sp.getString("login_session", "") ?: ""
        set(v) = sp.edit().putString("login_session", v).commit().let { }

    /** Privater WireGuard-Schlüssel des Geräts (verlässt das Gerät nie) */
    var vpnPrivateKey: String
        get() = sp.getString("vpn_private_key", "") ?: ""
        set(v) { sp.edit().putString("vpn_private_key", v).commit() }

    /** Zuletzt vom Server erhaltene VPN-Konfiguration (JSON), damit der Tunnel auch offline nach dem Start steht */
    var vpnConfig: String
        get() = sp.getString("vpn_config", "") ?: ""
        set(v) { sp.edit().putString("vpn_config", v).commit() }

    val isEnrolled get() = deviceToken.isNotEmpty() && serverUrl.isNotEmpty()
    val hasPendingEnrollment get() = !isEnrolled && serverUrl.isNotEmpty() && enrollmentToken.isNotEmpty()

    fun policy(): JSONObject? = policyJson.takeIf { it.isNotEmpty() }?.let { runCatching { JSONObject(it) }.getOrNull() }

    fun clearEnrollment() {
        sp.edit().remove("device_id").remove("device_token").remove("policy").remove("applied_version").remove("login_session").remove("vpn_config").apply()
    }
}
