package org.openmdm.agent.location

import android.annotation.SuppressLint
import android.content.Context
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.util.Log
import org.openmdm.agent.Prefs
import org.openmdm.agent.admin.Admin
import org.json.JSONObject
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/**
 * Standortermittlung ohne Google-Dienste (nur LocationManager: GPS und Netzwerk).
 * Meldet Positionen gemäß Richtlinie; im Verloren-Modus jede Minute mit GPS.
 */
object LocationTracker {
    private val main = Handler(Looper.getMainLooper())
    private var listener: LocationListener? = null
    private var activeKey = ""
    private var lastSent: Location? = null
    private var lastSentAt = 0L

    /** Wird aufgerufen, wenn eine Position gemeldet werden soll. */
    var onReport: ((JSONObject) -> Unit)? = null

    private fun cfg(context: Context): JSONObject? = Prefs(context).policy()?.optJSONObject("config")?.optJSONObject("location")

    /** Startet, ändert oder beendet die laufende Verfolgung gemäß Richtlinie und Verloren-Modus. */
    fun refresh(context: Context) {
        val app = context.applicationContext
        main.post { refreshOnMain(app) }
    }

    @SuppressLint("MissingPermission")
    private fun refreshOnMain(context: Context) {
        val lost = Prefs(context).lostMode
        val cfg = cfg(context)
        val tracking = lost || cfg?.optBoolean("tracking") == true
        val interval = if (lost) 60 else (cfg?.optInt("intervalSec", 300) ?: 300).coerceIn(30, 86_400)
        val gps = lost || cfg?.optBoolean("highAccuracy", true) != false
        val key = if (tracking) "$interval/$gps" else ""
        if (key == activeKey) return
        stop(context)
        if (!tracking) return

        Admin.ensureLocationEnabled(context)
        val lm = context.getSystemService(LocationManager::class.java)
        val l = object : LocationListener {
            override fun onLocationChanged(location: Location) = consider(location, interval)
            @Deprecated("Deprecated in Java")
            override fun onStatusChanged(provider: String?, status: Int, extras: Bundle?) {}
            override fun onProviderEnabled(provider: String) {}
            override fun onProviderDisabled(provider: String) {}
        }
        val providers = buildList {
            if (gps) add(LocationManager.GPS_PROVIDER)
            add(LocationManager.NETWORK_PROVIDER)
        }.filter { runCatching { lm.isProviderEnabled(it) }.getOrDefault(false) }
        for (p in providers) {
            runCatching { lm.requestLocationUpdates(p, interval * 1000L, 0f, l, Looper.getMainLooper()) }
                .onFailure { Log.w(Admin.TAG, "Standortanbieter $p nicht nutzbar: ${it.message}") }
        }
        listener = l
        activeKey = key
        Log.i(Admin.TAG, "Standortverfolgung aktiv: alle ${interval}s über $providers")
        // Sofort eine erste Position melden
        lastKnown(context)?.let { consider(it, interval) }
    }

    private fun stop(context: Context) {
        listener?.let { runCatching { context.getSystemService(LocationManager::class.java).removeUpdates(it) } }
        listener = null
        activeKey = ""
    }

    /** Filtert Meldungen: höchstens eine pro Intervall, außer die neue Position ist deutlich genauer. */
    private fun consider(loc: Location, intervalSec: Int) {
        val prev = lastSent
        val elapsed = System.currentTimeMillis() - lastSentAt
        val muchBetter = prev != null && loc.accuracy < prev.accuracy * 0.5f
        if (prev != null && elapsed < intervalSec * 900L && !muchBetter) return
        lastSent = loc
        lastSentAt = System.currentTimeMillis()
        onReport?.invoke(toJson(loc))
    }

    @SuppressLint("MissingPermission")
    private fun lastKnown(context: Context): Location? {
        val lm = context.getSystemService(LocationManager::class.java)
        return lm.allProviders.mapNotNull { runCatching { lm.getLastKnownLocation(it) }.getOrNull() }
            .maxByOrNull { it.time }
    }

    /**
     * Ermittelt einmalig eine aktuelle Position (für den Befehl „Gerät orten").
     * Wartet bis zu [timeoutSec] Sekunden auf GPS/Netzwerk, sonst wird die letzte bekannte Position verwendet.
     */
    @SuppressLint("MissingPermission")
    fun locateOnce(context: Context, timeoutSec: Long = 45): JSONObject? {
        Admin.ensureLocationEnabled(context)
        val lm = context.getSystemService(LocationManager::class.java)
        var best: Location? = null
        val latch = CountDownLatch(1)
        val l = object : LocationListener {
            override fun onLocationChanged(location: Location) {
                if (best == null || location.accuracy < best!!.accuracy) best = location
                if (location.accuracy <= 50f) latch.countDown()
            }
            @Deprecated("Deprecated in Java")
            override fun onStatusChanged(provider: String?, status: Int, extras: Bundle?) {}
            override fun onProviderEnabled(provider: String) {}
            override fun onProviderDisabled(provider: String) {}
        }
        val providers = listOf(LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER)
            .filter { runCatching { lm.isProviderEnabled(it) }.getOrDefault(false) }
        if (providers.isEmpty()) throw IllegalStateException("Standortdienste sind ausgeschaltet")
        main.post { for (p in providers) runCatching { lm.requestLocationUpdates(p, 1000L, 0f, l, Looper.getMainLooper()) } }
        latch.await(timeoutSec, TimeUnit.SECONDS)
        main.post { runCatching { lm.removeUpdates(l) } }
        val loc = best ?: lastKnown(context) ?: return null
        return toJson(loc)
    }

    fun toJson(loc: Location): JSONObject = JSONObject().apply {
        put("lat", loc.latitude)
        put("lon", loc.longitude)
        if (loc.hasAccuracy()) put("accuracy", loc.accuracy.toDouble())
        if (loc.hasAltitude()) put("altitude", loc.altitude)
        if (loc.hasSpeed()) put("speed", loc.speed.toDouble())
        if (loc.hasBearing()) put("bearing", loc.bearing.toDouble())
        put("provider", loc.provider ?: "")
        put("time", loc.time)
    }
}
