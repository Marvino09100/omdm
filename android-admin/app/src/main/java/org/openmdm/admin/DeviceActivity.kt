package org.openmdm.admin

import android.app.Activity
import android.app.AlertDialog
import android.graphics.Color
import android.os.Bundle
import android.text.InputType
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import org.openmdm.admin.Ui.add
import org.openmdm.admin.Ui.bg
import org.openmdm.admin.Ui.button
import org.openmdm.admin.Ui.card
import org.openmdm.admin.Ui.confirm
import org.openmdm.admin.Ui.dp
import org.openmdm.admin.Ui.hbox
import org.openmdm.admin.Ui.header
import org.openmdm.admin.Ui.input
import org.openmdm.admin.Ui.outlineButton
import org.openmdm.admin.Ui.prompt
import org.openmdm.admin.Ui.text
import org.openmdm.admin.Ui.toast
import org.openmdm.admin.Ui.vbox
import org.json.JSONObject

/** Gerätedetails und Befehle (Sync, Sperren, Klingeln, Orten, Verloren-Modus …). */
class DeviceActivity : Activity() {
    private lateinit var api: Api
    private lateinit var store: Store
    private lateinit var id: String
    private val body by lazy { vbox(14) }
    private val root by lazy { vbox() }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        store = Store(this)
        api = Api(store)
        id = intent.getStringExtra("id") ?: return finish()
        root.addView(header("Gerät"))
        root.addView(ScrollView(this).apply { addView(body) }, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
        setContentView(root)
        window.statusBarColor = Color.parseColor(Ui.DARK)
    }

    override fun onResume() {
        super.onResume()
        load()
    }

    private fun load() = bg({ api.get("/devices/$id") }) { render(it) }

    private fun str(o: JSONObject, k: String) = o.optString(k).takeIf { it.isNotEmpty() && it != "null" }

    private fun render(d: JSONObject) {
        root.removeViewAt(0)
        root.addView(header(d.optString("name"), right = text("↻", 22f, "#FFFFFF").apply { setPadding(dp(12), 0, dp(8), 0); setOnClickListener { load() } }), 0)
        body.removeAllViews()
        val online = d.optBoolean("online")

        if (d.optInt("lost_mode") == 1) body.add(vbox(14).apply {
            background = Ui.rounded(context, "#FEF2F2", 14, "#FECACA")
            addView(text("Verloren-Modus aktiv", 16f, Ui.DANGER, bold = true))
            addView(text("„${d.optString("lost_message")}“", 14f))
        }, 0)

        d.optJSONObject("session")?.let { s ->
            body.add(vbox(14).apply {
                background = Ui.rounded(context, "#EFF6FF", 14, "#BFDBFE")
                addView(text("Angemeldet: ${str(s, "display_name") ?: s.optString("username")}", 16f, "#1E3A8A", bold = true))
                addView(text("seit ${Ui.date(s.optLong("started_at"))} per ${if (s.optString("method") == "card") "Ausweis" else "Nutzername"}", 14f, "#1E40AF"))
            }, 10)
        }

        val info = card()
        info.addView(text(if (online) "● Online" else "● Offline – zuletzt ${Ui.ago(d.optLong("last_seen"))}", 15f, if (online) Ui.OK else Ui.MUTED, bold = true))
        fun row(k: String, v: String?) { if (v != null) info.add(hbox().apply {
            addView(text(k, 14f, Ui.MUTED), LinearLayout.LayoutParams(dp(130), ViewGroup.LayoutParams.WRAP_CONTENT))
            addView(text(v, 14f), LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        }, 6) }
        row("Modell", listOfNotNull(str(d, "manufacturer"), str(d, "model")).joinToString(" ").ifEmpty { null })
        row("Android", str(d, "android_version"))
        row("Akku", if (d.isNull("battery_level")) null else "${d.optInt("battery_level")} %${if (d.optInt("battery_charging") == 1) " (lädt)" else ""}")
        row("Gruppe", str(d, "group_name"))
        row("Richtlinie", str(d, "effective_policy_name"))
        row("WLAN", str(d, "wifi_ssid"))
        row("IP-Adresse", str(d, "ip_address"))
        row("Seriennummer", str(d, "serial"))
        row("Standort", if (d.isNull("last_lat")) null else "%.5f, %.5f (${Ui.ago(d.optLong("last_location_at"))})".format(d.optDouble("last_lat"), d.optDouble("last_lon")))
        row("Agent", str(d, "agent_version"))
        body.add(info, 10)

        if (!store.can("operator")) { body.add(text("Mit der Rolle „Nur lesen“ sind keine Befehle möglich.", 14f, Ui.MUTED), 12); return }

        body.add(text("Befehle", 16f, bold = true), 18)
        if (!online) body.add(text("Das Gerät ist offline – Befehle werden beim nächsten Verbinden ausgeführt.", 13.5f, Ui.MUTED), 4)
        val grid = vbox()
        fun pair(a: Pair<String, () -> Unit>, b: Pair<String, () -> Unit>?) {
            val r = hbox()
            r.addView(outlineButton(a.first, a.second), LinearLayout.LayoutParams(0, dp(48), 1f).apply { marginEnd = dp(8) })
            if (b != null) r.addView(outlineButton(b.first, b.second), LinearLayout.LayoutParams(0, dp(48), 1f))
            else r.addView(android.view.View(this), LinearLayout.LayoutParams(0, dp(48), 1f))
            grid.add(r, 8)
        }
        pair("Synchronisieren" to { send("sync") }, "Sperren" to { send("lock") })
        pair("Klingeln (30 s)" to { send("ring", JSONObject().put("seconds", 30)) }, "Klingeln stoppen" to { send("stop_ring") })
        pair("Orten" to { send("locate") }, "Nachricht senden" to { message() })
        pair(if (d.optInt("kiosk_active") == 1) "Kiosk beenden" to { confirm("Kiosk beenden", "Kiosk-Modus vorübergehend beenden?") { send("kiosk_disable") } }
             else "Kiosk starten" to { send("kiosk_enable") },
             "Neustart" to { confirm("Neustart", "${d.optString("name")} jetzt neu starten?", "Neu starten") { send("reboot") } })
        if (d.has("session") && !d.isNull("session")) pair("Nutzer abmelden" to {
            confirm("Nutzer abmelden", "Die angemeldete Person abmelden? Offene Arbeit kann verloren gehen.", "Abmelden") { send("logout_user") }
        }, null)
        body.add(grid, 0)

        val lost = d.optInt("lost_mode") == 1
        body.add(button(if (lost) "Verloren-Modus beenden" else "Als verloren melden", if (lost) Ui.PRIMARY else Ui.DANGER) {
            if (lost) confirm("Verloren-Modus beenden", "Das Gerät wird wieder freigegeben.", "Beenden") { send("lost_mode_disable") } else lostMode()
        }, 16)
    }

    private fun send(type: String, payload: JSONObject = JSONObject()) {
        bg({ api.command(id, type, payload) }) { r ->
            toast(if (r.optBoolean("delivered")) "Befehl gesendet" else "Gerät offline – Befehl wird später ausgeführt")
            body.postDelayed({ load() }, 1500)
        }
    }

    private fun message() = prompt("Nachricht an das Gerät", "Text") { t ->
        if (t.isNotBlank()) send("message", JSONObject().put("title", "Hinweis").put("text", t.trim()))
    }

    private fun lostMode() {
        val box = vbox(20)
        val msg = input("Nachricht auf dem Sperrbildschirm", InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_SENTENCES, "Dieses Gerät wurde als verloren gemeldet. Bitte abgeben bei …")
        val phone = input("Telefonnummer (optional)", InputType.TYPE_CLASS_PHONE)
        box.addView(msg); box.add(phone, 10)
        AlertDialog.Builder(this).setTitle("Als verloren melden")
            .setMessage("Das Gerät wird gesperrt, zeigt die Nachricht an, klingelt und meldet jede Minute seinen Standort.")
            .setView(FrameLayout(this).apply { addView(box) })
            .setPositiveButton("Aktivieren") { _, _ ->
                if (msg.text.isBlank()) { toast("Bitte eine Nachricht eingeben"); return@setPositiveButton }
                send("lost_mode_enable", JSONObject().put("message", msg.text.toString().trim()).put("phone", phone.text.toString().trim()).put("ring", true))
            }
            .setNegativeButton("Abbrechen", null).show()
    }
}
