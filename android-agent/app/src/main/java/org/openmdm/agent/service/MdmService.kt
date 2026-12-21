package org.openmdm.agent.service

import android.app.Notification
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.net.ConnectivityManager
import android.net.Network
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.util.Log
import org.openmdm.agent.MdmApp
import org.openmdm.agent.Prefs
import org.openmdm.agent.admin.Admin
import org.openmdm.agent.command.CommandExecutor
import org.openmdm.agent.kiosk.KioskManager
import org.openmdm.agent.location.LocationTracker
import org.openmdm.agent.login.LoginSession
import org.openmdm.agent.lost.LostMode
import org.openmdm.agent.remote.RemoteSession
import org.openmdm.agent.net.Api
import org.openmdm.agent.net.ApiException
import org.openmdm.agent.policy.PolicyApplier
import org.openmdm.agent.status.StatusCollector
import org.openmdm.agent.vpn.VpnManager
import org.openmdm.agent.ui.MainActivity
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.ByteString.Companion.toByteString
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.Executors

/**
 * Dauerhaft laufender Dienst: hält die WebSocket-Verbindung zum Server, wendet Richtlinien an,
 * führt Befehle aus und sendet regelmäßig Statusberichte.
 */
class MdmService : Service() {

    companion object {
        private const val NOTIFICATION_ID = 1
        @Volatile var connected = false
            private set
        @Volatile var instance: MdmService? = null
            private set

        fun start(context: Context) {
            runCatching { context.startForegroundService(Intent(context, MdmService::class.java)) }
                .onFailure { Log.e(Admin.TAG, "Dienst konnte nicht gestartet werden", it) }
        }

        /** Löst eine sofortige Synchronisierung aus (z. B. aus der Oberfläche). */
        fun syncNow(context: Context) {
            context.startForegroundService(Intent(context, MdmService::class.java).setAction("sync"))
        }
    }

    private lateinit var prefs: Prefs
    private lateinit var api: Api
    private val main = Handler(Looper.getMainLooper())
    /** Ein Thread für Richtlinien (Reihenfolge wichtig), ein Pool für Befehle. */
    private val policyExecutor = Executors.newSingleThreadExecutor()
    private val commandExecutor = Executors.newFixedThreadPool(2)
    private var socket: WebSocket? = null
    private var reconnectDelay = 2_000L
    /** URL, mit der die aktuelle WebSocket-Verbindung aufgebaut wurde (VPN oder öffentlich) */
    private var socketBase = ""
    private var failures = 0
    private val vpnExecutor = Executors.newSingleThreadExecutor()
    private var stopped = false
    private var wakeLock: PowerManager.WakeLock? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        instance = this
        prefs = Prefs(this)
        api = Api(prefs)
        startForeground(NOTIFICATION_ID, buildNotification("Wird verbunden …"))

        // Bei Netzwechsel sofort neu verbinden
        getSystemService(ConnectivityManager::class.java).registerDefaultNetworkCallback(object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) {
                main.post { if (!connected) { reconnectDelay = 2_000; connect() } }
            }
        })
        // Installierte Apps geändert -> Kiosk aktualisieren & Status melden
        registerReceiver(object : BroadcastReceiver() {
            override fun onReceive(c: Context, i: Intent) {
                KioskManager.onPackagesChanged(c)
                main.removeCallbacks(statusRunnable)
                main.postDelayed(statusRunnable, 3_000)
            }
        }, IntentFilter().apply {
            addAction(Intent.ACTION_PACKAGE_ADDED)
            addAction(Intent.ACTION_PACKAGE_REMOVED)
            addAction(Intent.ACTION_PACKAGE_REPLACED)
            addDataScheme("package")
        })

        // Login-Modus: automatisches Abmelden bei ausgeschaltetem Bildschirm
        registerReceiver(object : BroadcastReceiver() {
            override fun onReceive(c: Context, i: Intent) {
                if (i.action == Intent.ACTION_SCREEN_OFF) LoginSession.onScreenOff(c) else LoginSession.onScreenOn(c)
            }
        }, IntentFilter().apply { addAction(Intent.ACTION_SCREEN_OFF); addAction(Intent.ACTION_SCREEN_ON) })
        // Sitzungen enden mit einem Neustart
        LoginSession.current(this)?.let { s ->
            if (s.startedAt < System.currentTimeMillis() - android.os.SystemClock.elapsedRealtime()) LoginSession.logout(this, "Gerät neu gestartet")
        }

        // Gespeicherte Richtlinie sofort anwenden (offline-fähig, z. B. nach Neustart)
        prefs.policy()?.let { p -> policyExecutor.execute { PolicyApplier(this, api).apply(p, offline = true) } }

        // Standortmeldungen und Verloren-Modus (bleibt über Neustarts aktiv)
        LocationTracker.onReport = { reportLocation(it) }
        LocationTracker.refresh(this)
        if (prefs.lostMode) main.postDelayed({ LostMode.lockDown(this); LostMode.show(this) }, 1500)
        commandExecutor.execute { org.openmdm.agent.admin.Admin.ensureRemoteInput(this) }
        start()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == "sync") {
            if (!prefs.isEnrolled) start() else fetchPolicy()
        }
        return START_STICKY
    }

    override fun onDestroy() {
        stopped = true
        instance = null
        RemoteSession.stop(this)
        socket?.close(1000, "stop")
        main.removeCallbacksAndMessages(null)
        super.onDestroy()
    }

    private fun start() {
        if (!prefs.isEnrolled) {
            if (prefs.hasPendingEnrollment) commandExecutor.execute { enroll() }
            else updateNotification("Nicht registriert")
            return
        }
        connect()
        main.removeCallbacks(statusRunnable)
        main.postDelayed(statusRunnable, 5_000)
        refreshVpn(false)
    }

    /** VPN-Konfiguration holen/anwenden und die Verbindung ggf. über den neuen Weg aufbauen. */
    private fun refreshVpn(regenerate: Boolean, ifDue: Boolean = false) {
        vpnExecutor.execute {
            VpnManager.up(this) // gespeicherte Konfiguration sofort (auch offline)
            if (ifDue) VpnManager.refreshIfDue(this) else VpnManager.refresh(this, regenerate)
            main.post { reconnectIfRouteChanged() }
        }
    }

    private fun reconnectIfRouteChanged() {
        val ws = socket ?: return
        if (VpnManager.baseUrl(prefs) != socketBase) {
            Log.i(Admin.TAG, "Verbindungsweg geändert – neu verbinden über ${VpnManager.baseUrl(prefs)}")
            ws.close(1000, "route")
        }
    }

    fun vpnRefreshFromCommand(regenerate: Boolean) = refreshVpn(regenerate)

    // ---------- Registrierung ----------
    private fun enroll() {
        try {
            updateNotification("Registrierung …")
            val r = api.enroll(prefs.enrollmentToken, null, StatusCollector.collect(this, includeApps = true))
            prefs.deviceId = r.getString("deviceId")
            prefs.deviceToken = r.getString("deviceToken")
            prefs.deviceName = r.optString("name")
            r.optString("serverUrl").takeIf { it.isNotEmpty() }?.let { prefs.serverUrl = it }
            prefs.lastError = ""
            Log.i(Admin.TAG, "Registriert als ${prefs.deviceName}")
            main.post { start() }
        } catch (e: Exception) {
            Log.e(Admin.TAG, "Registrierung fehlgeschlagen", e)
            prefs.lastError = "Registrierung: ${e.message}"
            updateNotification("Registrierung fehlgeschlagen – neuer Versuch …")
            // Ungültiger Code: nicht endlos wiederholen
            if (e is ApiException && e.code == 403) { prefs.enrollmentToken = ""; return }
            main.postDelayed({ commandExecutor.execute { enroll() } }, 30_000)
        }
    }

    // ---------- WebSocket ----------
    private fun connect() {
        if (stopped || !prefs.isEnrolled || socket != null) return
        socketBase = VpnManager.baseUrl(prefs)
        val wsUrl = socketBase.replaceFirst(Regex("^http"), "ws") + "/ws/device"
        val req = Request.Builder().url(wsUrl).header("Authorization", "Bearer ${prefs.deviceToken}").build()
        socket = Api.client.newWebSocket(req, object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) {
                connected = true
                reconnectDelay = 2_000
                failures = 0
                updateNotification(if (socketBase != prefs.serverUrl) "Verbunden über VPN" else "Verbunden mit ${prefs.serverUrl}")
                sendStatus()
                flushLocations()
            }

            override fun onMessage(webSocket: WebSocket, text: String) {
                runCatching { handleMessage(JSONObject(text)) }.onFailure { Log.e(Admin.TAG, "Nachricht fehlerhaft", it) }
            }

            override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
                webSocket.close(1000, null)
            }

            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) = onDisconnected(webSocket, code)

            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                Log.w(Admin.TAG, "WebSocket-Fehler: ${t.message} (HTTP ${response?.code})")
                onDisconnected(webSocket, response?.code ?: 0)
            }
        })
    }

    private fun onDisconnected(ws: WebSocket, code: Int) {
        main.post {
            if (socket !== ws) return@post
            socket = null
            connected = false
            // Ohne Verbindung keine Bildschirmübertragung; der Server startet sie bei Bedarf neu
            RemoteSession.stop(this)
            if (code == 401 || code == 4001) {
                // Gerät wurde auf dem Server entfernt
                updateNotification("Vom Server entfernt")
                prefs.lastError = "Gerät wurde auf dem Server entfernt"
                return@post
            }
            if (code == 4000) return@post // durch neuere Verbindung ersetzt
            failures++
            if (code == 403) {
                // Server verlangt das VPN: Konfiguration holen und über den Tunnel verbinden
                refreshVpn(false)
            } else if (failures >= 3 && socketBase != prefs.serverUrl) {
                VpnManager.reportUnreachable()
                reconnectDelay = 2_000
            }
            updateNotification("Getrennt – neuer Versuch in ${reconnectDelay / 1000}s")
            main.postDelayed({ connect() }, reconnectDelay)
            reconnectDelay = (reconnectDelay * 2).coerceAtMost(60_000)
        }
    }

    private fun handleMessage(msg: JSONObject) {
        when (msg.optString("type")) {
            "policy" -> {
                val policy = msg.getJSONObject("policy")
                policyExecutor.execute {
                    PolicyApplier(this, api).apply(policy)
                    LocationTracker.refresh(this)
                }
            }
            "remote_start" -> main.post { RemoteSession.start(this, msg) }
            "remote_stop" -> main.post { RemoteSession.stop(this) }
            "remote_keyframe" -> RemoteSession.keyframe()
            "remote_input" -> main.post { RemoteSession.handleInput(this, msg) }
            "vpn" -> refreshVpn(false)
            "command" -> {
                val cmd = msg.getJSONObject("command")
                commandExecutor.execute { CommandExecutor(this, api).execute(cmd) }
            }
        }
    }

    /** Sendet eine Nachricht über WebSocket, sonst per REST. */
    fun send(msg: JSONObject): Boolean = socket?.send(msg.toString()) ?: false

    /** Bildschirmbild senden; false, wenn die Verbindung gerade ausgelastet ist. */
    fun sendFrame(jpeg: ByteArray): Boolean {
        val ws = socket ?: return false
        if (ws.queueSize() > 1_000_000) return false
        return ws.send(jpeg.toByteString())
    }

    fun canSendFrame(): Boolean = (socket?.queueSize() ?: Long.MAX_VALUE) < 400_000

    /** Standorte, die ohne Verbindung nicht gemeldet werden konnten (max. 200). */
    private val pendingLocations = ArrayDeque<JSONObject>()

    fun reportLocation(loc: JSONObject) {
        if (send(JSONObject().put("type", "location").put("data", loc))) return
        commandExecutor.execute {
            val ok = runCatching { api.post("/api/device/location", loc) }.isSuccess
            if (!ok) synchronized(pendingLocations) {
                pendingLocations.addLast(loc)
                while (pendingLocations.size > 200) pendingLocations.removeFirst()
            }
        }
    }

    private fun flushLocations() {
        val batch = synchronized(pendingLocations) { pendingLocations.toList().also { pendingLocations.clear() } }
        if (batch.isEmpty()) return
        commandExecutor.execute {
            val body = JSONArray().apply { batch.forEach { put(it) } }
            val ok = runCatching { api.postArray("/api/device/location", body) }.isSuccess
            if (!ok) synchronized(pendingLocations) { batch.forEach { pendingLocations.addFirst(it) } }
        }
    }

    fun reportCommandResult(id: Long, status: String, result: Any?) {
        val ok = send(JSONObject().put("type", "command_result").put("id", id).put("status", status).put("result", result ?: JSONObject.NULL))
        if (!ok) runCatching { api.commandResult(id, status, result) }
    }

    fun reportEvent(level: String, message: String) {
        val ok = send(JSONObject().put("type", "event").put("level", level).put("message", message))
        if (!ok) commandExecutor.execute { api.event(level, message) }
    }

    fun fetchPolicy() {
        if (!prefs.isEnrolled) return
        policyExecutor.execute {
            runCatching { PolicyApplier(this, api).apply(api.policy()); LocationTracker.refresh(this) }
                .onFailure { Log.w(Admin.TAG, "Richtlinie nicht abrufbar: ${it.message}") }
        }
    }

    // ---------- Status ----------
    private val statusRunnable = object : Runnable {
        override fun run() {
            sendStatus()
            LoginSession.checkTimeouts(this@MdmService)
            refreshVpn(false, ifDue = true)
            val interval = prefs.policy()?.optJSONObject("config")?.optJSONObject("agent")?.optInt("statusIntervalSec", 300) ?: 300
            main.removeCallbacks(this)
            main.postDelayed(this, interval.coerceAtLeast(60) * 1000L)
        }
    }

    fun sendStatus() {
        if (!prefs.isEnrolled) return
        commandExecutor.execute {
            try {
                val status = StatusCollector.collect(this, includeApps = true)
                if (!send(JSONObject().put("type", "status").put("data", status))) {
                    // Fallback ohne WebSocket: per REST melden und Befehle abholen
                    val r = api.sendStatus(status)
                    if (r.optString("policyVersion") != prefs.appliedPolicyVersion) fetchPolicy()
                    val cmds = api.pendingCommands()
                    for (i in 0 until cmds.length()) {
                        val c = cmds.getJSONObject(i)
                        commandExecutor.execute { CommandExecutor(this, api).execute(c) }
                    }
                }
                prefs.lastSync = System.currentTimeMillis()
            } catch (e: ApiException) {
                if (e.code == 401) prefs.lastError = "Gerät wurde auf dem Server entfernt"
                Log.w(Admin.TAG, "Status fehlgeschlagen: ${e.message}")
            } catch (e: Exception) {
                Log.w(Admin.TAG, "Status fehlgeschlagen: ${e.message}")
            }
        }
    }

    /** Hält das Gerät kurz wach (z. B. während Downloads). */
    @Synchronized
    fun acquireWakeLock(timeoutMs: Long) {
        if (wakeLock == null) wakeLock = getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "mdm:work")
        wakeLock?.acquire(timeoutMs)
    }

    // ---------- Benachrichtigung ----------
    private fun buildNotification(text: String): Notification {
        val pi = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        return Notification.Builder(this, MdmApp.CHANNEL_SERVICE)
            .setSmallIcon(android.R.drawable.ic_lock_lock)
            .setContentTitle("Gerät wird verwaltet")
            .setContentText(text)
            .setOngoing(true)
            .setContentIntent(pi)
            .build()
    }

    fun updateNotification(text: String) {
        getSystemService(android.app.NotificationManager::class.java).notify(NOTIFICATION_ID, buildNotification(text))
    }
}
