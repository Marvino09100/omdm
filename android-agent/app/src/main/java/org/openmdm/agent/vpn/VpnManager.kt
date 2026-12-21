package org.openmdm.agent.vpn

import android.content.Context
import android.net.VpnService
import android.util.Log
import com.wireguard.android.backend.GoBackend
import com.wireguard.android.backend.Tunnel
import com.wireguard.config.Config
import com.wireguard.config.InetNetwork
import com.wireguard.config.Interface
import com.wireguard.config.Peer
import com.wireguard.crypto.Key
import com.wireguard.crypto.KeyPair
import org.openmdm.agent.Prefs
import org.openmdm.agent.admin.Admin
import org.openmdm.agent.net.Api
import org.json.JSONObject

/**
 * WireGuard-Tunnel zum MDM-Server.
 *  - Das Schlüsselpaar entsteht auf dem Gerät; nur der öffentliche Schlüssel geht an den Server.
 *  - Der Server liefert Adresse, Pre-Shared-Key, Endpunkt und die Netze, die durch den Tunnel gehen (Split-Tunnel:
 *    nur MDM-Verkehr, das restliche Internet läuft wie gewohnt).
 *  - Als Device Owner wird die App als „Durchgehend aktives VPN“ eingetragen (ohne Sperre). Android startet den
 *    Tunnel damit nach jedem Neustart selbst und die Nutzer können ihn nicht abschalten.
 */
object VpnManager {
    private const val TUNNEL_NAME = "mdm"
    private val lock = Any()
    @Volatile private var backend: GoBackend? = null
    @Volatile var state: Tunnel.State = Tunnel.State.DOWN
        private set
    @Volatile var lastError: String = ""
        private set
    @Volatile private var mdmUrl: String? = null
    /** Bis zu diesem Zeitpunkt den Server über die öffentliche Adresse ansprechen (VPN-Weg gestört) */
    @Volatile private var fallbackUntil = 0L
    @Volatile private var lastRefresh = 0L

    private val tunnel = object : Tunnel {
        override fun getName() = TUNNEL_NAME
        override fun onStateChange(newState: Tunnel.State) { state = newState }
    }

    private fun backend(context: Context): GoBackend =
        backend ?: synchronized(lock) { backend ?: GoBackend(context.applicationContext).also { backend = it } }

    /** Einmal beim Start der App: Android startet den Dienst bei „Durchgehend aktiv“ selbst – dann Tunnel aufbauen. */
    fun init(context: Context) {
        val app = context.applicationContext
        GoBackend.setAlwaysOnCallback { Thread { runCatching { up(app) } }.start() }
    }

    /** Basis-URL für die Geräte-API: durch den Tunnel, wenn er steht, sonst die öffentliche Adresse. */
    fun baseUrl(prefs: Prefs): String {
        val vpn = mdmUrl
        return if (vpn != null && state == Tunnel.State.UP && System.currentTimeMillis() > fallbackUntil) vpn else prefs.serverUrl
    }

    fun usingVpn(prefs: Prefs) = baseUrl(prefs) != prefs.serverUrl

    /** Verbindungsprobleme über den Tunnel: 5 Minuten die öffentliche Adresse versuchen. */
    fun reportUnreachable() {
        if (mdmUrl != null && state == Tunnel.State.UP) {
            fallbackUntil = System.currentTimeMillis() + 5 * 60_000
            Log.w(Admin.TAG, "MDM über VPN nicht erreichbar – vorübergehend öffentliche Adresse")
        }
    }

    /**
     * Konfiguration beim Server holen bzw. Schlüssel melden und den Tunnel aufbauen.
     * Muss im Hintergrund laufen (Netzwerk). Ohne Netz bleibt die gespeicherte Konfiguration aktiv.
     */
    fun refresh(context: Context, regenerate: Boolean = false) { synchronized(lock) {
        val prefs = Prefs(context)
        if (!prefs.isEnrolled) return
        if (regenerate || prefs.vpnPrivateKey.isEmpty()) prefs.vpnPrivateKey = KeyPair().privateKey.toBase64()
        val publicKey = KeyPair(Key.fromBase64(prefs.vpnPrivateKey)).publicKey.toBase64()
        val api = Api(prefs)
        try {
            var cfg = JSONObject(api.getPublic("/api/device/vpn"))
            lastRefresh = System.currentTimeMillis()
            if (!cfg.optBoolean("enabled")) {
                prefs.vpnConfig = ""
                down(context)
                lastError = ""
                return
            }
            if (!cfg.optBoolean("registered") || cfg.optString("publicKey") != publicKey) {
                cfg = JSONObject(api.postPublic("/api/device/vpn", JSONObject().put("publicKey", publicKey)))
            }
            if (cfg.toString() != prefs.vpnConfig || state != Tunnel.State.UP) {
                prefs.vpnConfig = cfg.toString()
                up(context)
            }
        } catch (e: Exception) {
            lastError = "VPN-Konfiguration: ${e.message}"
            Log.w(Admin.TAG, lastError)
            if (state != Tunnel.State.UP && prefs.vpnConfig.isNotEmpty()) up(context)
        }
    } }

    /** Konfiguration regelmäßig auffrischen (z. B. alle 6 Stunden aus dem Status-Takt). */
    fun refreshIfDue(context: Context) {
        if (System.currentTimeMillis() - lastRefresh > 6 * 3600_000L) refresh(context)
    }

    /** Tunnel mit der gespeicherten Konfiguration aufbauen. */
    fun up(context: Context) { synchronized(lock) {
        val prefs = Prefs(context)
        val cfg = prefs.vpnConfig.takeIf { it.isNotEmpty() }?.let { JSONObject(it) } ?: return
        if (!cfg.optBoolean("registered") || prefs.vpnPrivateKey.isEmpty()) return
        try {
            val iface = Interface.Builder()
                .parsePrivateKey(prefs.vpnPrivateKey)
                .addAddress(InetNetwork.parse(cfg.getString("address")))
                .build()
            val peer = Peer.Builder()
                .parsePublicKey(cfg.getString("serverPublicKey"))
                .parseEndpoint(cfg.getString("endpoint"))
                .setPersistentKeepalive(cfg.optInt("keepalive", 25))
                .apply {
                    cfg.optString("presharedKey").takeIf { it.isNotEmpty() }?.let { parsePreSharedKey(it) }
                    val ips = cfg.getJSONArray("allowedIps")
                    for (i in 0 until ips.length()) addAllowedIp(InetNetwork.parse(ips.getString(i)))
                }
                .build()
            val config = Config.Builder().setInterface(iface).addPeer(peer).build()

            // Als Device Owner: durchgehend aktives VPN (erteilt zugleich die VPN-Erlaubnis), ohne Sperre des übrigen Verkehrs
            if (Admin.isDeviceOwner(context)) {
                runCatching { Admin.dpm(context).setAlwaysOnVpnPackage(Admin.component(context), context.packageName, false) }
                    .onFailure { Log.w(Admin.TAG, "Durchgehendes VPN nicht setzbar: ${it.message}") }
            }
            if (VpnService.prepare(context) != null) {
                lastError = "VPN-Erlaubnis fehlt (App ist kein Device Owner)"
                return
            }
            backend(context).setState(tunnel, Tunnel.State.UP, config)
            mdmUrl = cfg.optString("mdmUrl").takeIf { it.isNotEmpty() }
            fallbackUntil = 0
            lastError = ""
        } catch (e: Exception) {
            lastError = "VPN-Start fehlgeschlagen: ${e.message}"
            Log.e(Admin.TAG, lastError, e)
        }
    } }

    fun down(context: Context) { synchronized(lock) {
        mdmUrl = null
        runCatching { backend(context).setState(tunnel, Tunnel.State.DOWN, null) }
        if (Admin.isDeviceOwner(context)) {
            runCatching {
                val dpm = Admin.dpm(context)
                if (dpm.getAlwaysOnVpnPackage(Admin.component(context)) == context.packageName) {
                    dpm.setAlwaysOnVpnPackage(Admin.component(context), null, false)
                }
            }
        }
    } }

    /** Für den Statusbericht an den Server */
    fun status(context: Context): JSONObject {
        val prefs = Prefs(context)
        val cfg = prefs.vpnConfig.takeIf { it.isNotEmpty() }?.let { runCatching { JSONObject(it) }.getOrNull() }
        return JSONObject()
            .put("configured", cfg?.optBoolean("registered") == true)
            .put("state", state.name.lowercase())
            .put("address", cfg?.optString("address") ?: JSONObject.NULL)
            .put("viaVpn", usingVpn(prefs))
            .put("error", lastError.ifEmpty { JSONObject.NULL })
    }
}
