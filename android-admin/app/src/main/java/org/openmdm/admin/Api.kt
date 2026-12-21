package org.openmdm.admin

import android.content.Context
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.net.URLEncoder
import java.util.concurrent.TimeUnit

class ApiException(val code: Int, message: String, val body: JSONObject? = null) : IOException(message)

/** Anmeldedaten der Admin-App (Server, JWT, Rolle). */
class Store(context: Context) {
    private val sp = context.getSharedPreferences("admin", Context.MODE_PRIVATE)
    var serverUrl: String
        get() = sp.getString("server", "") ?: ""
        set(v) = sp.edit().putString("server", v.trim().trimEnd('/')).apply()
    var token: String
        get() = sp.getString("token", "") ?: ""
        set(v) = sp.edit().putString("token", v).apply()
    var username: String
        get() = sp.getString("username", "") ?: ""
        set(v) = sp.edit().putString("username", v).apply()
    var role: String
        get() = sp.getString("role", "viewer") ?: "viewer"
        set(v) = sp.edit().putString("role", v).apply()

    val loggedIn get() = token.isNotEmpty() && serverUrl.isNotEmpty()
    fun can(r: String): Boolean {
        val rank = mapOf("viewer" to 0, "operator" to 1, "admin" to 2)
        return (rank[role] ?: 0) >= (rank[r] ?: 0)
    }
    fun logout() = sp.edit().remove("token").apply()
}

/** REST-Zugriff auf die Verwaltungs-API des MDM-Servers. */
class Api(private val store: Store) {
    companion object {
        private val client = OkHttpClient.Builder()
            .connectTimeout(10, TimeUnit.SECONDS)
            .readTimeout(30, TimeUnit.SECONDS)
            .build()
        private val JSON = "application/json; charset=utf-8".toMediaType()
        fun enc(s: String): String = URLEncoder.encode(s, "UTF-8")
    }

    private fun call(method: String, path: String, body: Any? = null, baseUrl: String = store.serverUrl): String {
        val rb = when (body) {
            null -> if (method == "GET" || method == "DELETE") null else "{}".toRequestBody(JSON)
            else -> body.toString().toRequestBody(JSON)
        }
        val req = Request.Builder().url("$baseUrl/api$path").method(method, rb).apply {
            if (store.token.isNotEmpty()) header("Authorization", "Bearer ${store.token}")
        }.build()
        client.newCall(req).execute().use { res ->
            val text = res.body?.string() ?: ""
            if (!res.isSuccessful) {
                val json = runCatching { JSONObject(text) }.getOrNull()
                val msg = json?.optString("error")?.takeIf { it.isNotEmpty() } ?: "HTTP ${res.code}"
                throw ApiException(res.code, msg, json)
            }
            return text
        }
    }

    fun get(path: String) = JSONObject(call("GET", path))
    fun list(path: String) = JSONArray(call("GET", path))
    fun post(path: String, body: JSONObject = JSONObject()) = JSONObject(call("POST", path, body))
    fun patch(path: String, body: JSONObject) = JSONObject(call("PATCH", path, body))
    fun delete(path: String) = JSONObject(call("DELETE", path))

    /** Anmeldung am Server; speichert Token und Rolle. */
    fun login(server: String, username: String, password: String) {
        val base = server.trim().trimEnd('/').let { if (it.startsWith("http")) it else "http://$it" }
        store.token = ""
        val r = JSONObject(call("POST", "/auth/login", JSONObject().put("username", username).put("password", password), base))
        store.serverUrl = base
        store.token = r.getString("token")
        val user = r.getJSONObject("user")
        store.username = user.getString("username")
        store.role = user.getString("role")
    }

    fun command(deviceId: String, type: String, payload: JSONObject = JSONObject()): JSONObject =
        post("/devices/$deviceId/commands", JSONObject().put("type", type).put("payload", payload))
}
