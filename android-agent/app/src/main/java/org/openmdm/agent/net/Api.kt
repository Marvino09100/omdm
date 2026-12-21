package org.openmdm.agent.net

import org.openmdm.agent.Prefs
import org.openmdm.agent.vpn.VpnManager
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.security.MessageDigest
import java.util.concurrent.TimeUnit

class ApiException(val code: Int, message: String) : IOException(message)

/** REST-Zugriff auf den MDM-Server. */
class Api(private val prefs: Prefs) {
    companion object {
        val client: OkHttpClient = OkHttpClient.Builder()
            .connectTimeout(15, TimeUnit.SECONDS)
            .readTimeout(60, TimeUnit.SECONDS)
            .writeTimeout(60, TimeUnit.SECONDS)
            .pingInterval(25, TimeUnit.SECONDS)
            .retryOnConnectionFailure(true)
            .build()

        private val JSON = "application/json; charset=utf-8".toMediaType()
    }

    /** Geräte-API über den VPN-Tunnel, sofern aktiv; sonst über die öffentliche Adresse. */
    private fun url(path: String) = VpnManager.baseUrl(prefs).trimEnd('/') + path

    /** Vollständige Adresse eines Server-Pfads (über das VPN, falls aktiv). */
    fun absolute(path: String) = url(path)
    /** Immer öffentliche Adresse (Registrierung, VPN-Einrichtung) */
    private fun publicUrl(path: String) = prefs.serverUrl.trimEnd('/') + path

    private fun request(path: String, public: Boolean = false) = Request.Builder().url(if (public) publicUrl(path) else url(path)).apply {
        if (prefs.deviceToken.isNotEmpty()) header("Authorization", "Bearer ${prefs.deviceToken}")
    }

    private fun exec(req: Request): String {
        client.newCall(req).execute().use { res ->
            val body = res.body?.string() ?: ""
            if (!res.isSuccessful) {
                val msg = runCatching { JSONObject(body).optString("error") }.getOrNull()?.takeIf { it.isNotEmpty() } ?: "HTTP ${res.code}"
                throw ApiException(res.code, msg)
            }
            return body
        }
    }

    fun get(path: String): String = exec(request(path).get().build())
    fun getPublic(path: String): String = exec(request(path, public = true).get().build())
    fun postPublic(path: String, body: JSONObject): String = exec(request(path, public = true).post(body.toString().toRequestBody(JSON)).build())
    fun post(path: String, body: JSONObject): String = exec(request(path).post(body.toString().toRequestBody(JSON)).build())
    fun postArray(path: String, body: JSONArray): String = exec(request(path).post(body.toString().toRequestBody(JSON)).build())

    /** Registriert das Gerät mit einem Registrierungscode. */
    fun enroll(token: String, name: String?, status: JSONObject): JSONObject {
        val body = JSONObject().put("token", token).put("device", status)
        if (!name.isNullOrBlank()) body.put("name", name)
        return JSONObject(exec(Request.Builder().url(publicUrl("/api/device/enroll")).post(body.toString().toRequestBody(JSON)).build()))
    }

    fun policy(): JSONObject = JSONObject(get("/api/device/policy"))
    fun sendStatus(status: JSONObject): JSONObject = JSONObject(post("/api/device/status", status))
    fun pendingCommands(): JSONArray = JSONArray(get("/api/device/commands"))
    fun commandResult(id: Long, status: String, result: Any?) {
        post("/api/device/commands/$id", JSONObject().put("status", status).put("result", result ?: JSONObject.NULL))
    }
    fun event(level: String, message: String) {
        runCatching { post("/api/device/events", JSONObject().put("level", level).put("message", message)) }
    }

    /** Lädt eine Datei herunter und prüft optional die SHA-256-Prüfsumme (hex). */
    fun download(fileUrl: String, target: File, sha256Hex: String?) {
        val req = Request.Builder().url(fileUrl).apply {
            if (prefs.deviceToken.isNotEmpty()) header("Authorization", "Bearer ${prefs.deviceToken}")
        }.build()
        client.newCall(req).execute().use { res ->
            if (!res.isSuccessful) throw ApiException(res.code, "Download fehlgeschlagen: HTTP ${res.code}")
            val digest = MessageDigest.getInstance("SHA-256")
            target.outputStream().use { out ->
                res.body!!.byteStream().use { input ->
                    val buf = ByteArray(64 * 1024)
                    while (true) {
                        val n = input.read(buf)
                        if (n < 0) break
                        digest.update(buf, 0, n)
                        out.write(buf, 0, n)
                    }
                }
            }
            if (!sha256Hex.isNullOrEmpty()) {
                val actual = digest.digest().joinToString("") { "%02x".format(it) }
                if (!actual.equals(sha256Hex, ignoreCase = true)) {
                    target.delete()
                    throw IOException("Prüfsumme stimmt nicht überein")
                }
            }
        }
    }
}
