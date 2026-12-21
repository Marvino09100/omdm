package org.openmdm.admin

import android.app.Activity
import android.app.AlertDialog
import android.content.Intent
import android.graphics.Color
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.text.Editable
import android.text.TextWatcher
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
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
import org.json.JSONArray
import org.json.JSONObject

/** Hauptansicht mit drei Bereichen: Geräte, Nutzer, Ausweis scannen. */
class MainActivity : Activity() {
    private enum class Tab { DEVICES, PEOPLE, SCAN }

    private lateinit var store: Store
    private lateinit var api: Api
    private lateinit var content: FrameLayout
    private val tabButtons = mutableMapOf<Tab, TextView>()
    private var tab = Tab.DEVICES
    private val handler = Handler(Looper.getMainLooper())
    private lateinit var nfc: NfcReader

    // Geräte
    private val deviceList by lazy { vbox() }
    private val deviceSearch by lazy { input("Gerät suchen …") }
    private var devices = JSONArray()

    // Nutzer
    private val peopleList by lazy { vbox() }
    private val peopleSearch by lazy { input("Name, Nutzername oder Ausweis …") }
    private var onlyWithoutCard = false

    // Ausweis scannen
    private val scanResult by lazy { vbox() }
    private val scanStatus by lazy { text("", 15f, Ui.MUTED).apply { gravity = Gravity.CENTER } }
    private var queue: MutableList<JSONObject>? = null // Serienmodus: Nutzer ohne Ausweis nacheinander

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        store = Store(this)
        if (!store.loggedIn) { startActivity(Intent(this, LoginActivity::class.java)); finish(); return }
        api = Api(store)
        nfc = NfcReader(this) { onCard(it) }
        nfc.onStateChanged = { if (tab == Tab.SCAN) show(Tab.SCAN) }

        val logout = TextView(this).apply {
            text = "Abmelden"; setTextColor(Color.parseColor("#94A3B8")); textSize = 14f; setPadding(dp(8), dp(4), dp(4), dp(4))
            setOnClickListener {
                confirm("Abmelden", "Von ${store.serverUrl} abmelden?") {
                    store.logout(); startActivity(Intent(this@MainActivity, LoginActivity::class.java)); finish()
                }
            }
        }
        val root = vbox()
        root.addView(header("OpenMDM Admin", back = false, right = logout))
        content = FrameLayout(this)
        root.addView(content, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))

        val bar = hbox().apply { setBackgroundColor(Color.WHITE); setPadding(0, dp(4), 0, dp(4)) }
        for ((t, label) in listOf(Tab.DEVICES to "Geräte", Tab.PEOPLE to "Nutzer", Tab.SCAN to if (nfc.available) "Ausweis scannen" else "Ausweis suchen")) {
            val b = TextView(this).apply {
                text = label; gravity = Gravity.CENTER; textSize = 15f; setPadding(0, dp(12), 0, dp(12))
                setOnClickListener { show(t) }
            }
            tabButtons[t] = b
            bar.addView(b, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        }
        root.addView(View(this).apply { setBackgroundColor(Color.parseColor("#E2E8F0")) }, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(1)))
        root.addView(bar)
        setContentView(root)
        window.statusBarColor = Color.parseColor(Ui.DARK)

        deviceSearch.addTextChangedListener(watcher { renderDevices() })
        peopleSearch.addTextChangedListener(watcher { handler.removeCallbacksAndMessages("people"); handler.postAtTime({ loadPeople() }, "people", android.os.SystemClock.uptimeMillis() + 350) })
        show(if (intent.getBooleanExtra("scan", false)) Tab.SCAN else Tab.DEVICES)
    }

    override fun onResume() {
        super.onResume()
        if (!::api.isInitialized) return
        when (tab) {
            Tab.DEVICES -> loadDevices()
            Tab.PEOPLE -> loadPeople()
            Tab.SCAN -> startScan()
        }
    }

    override fun onPause() {
        if (::nfc.isInitialized) nfc.stop()
        super.onPause()
    }

    private fun watcher(after: () -> Unit) = object : TextWatcher {
        override fun beforeTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
        override fun onTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
        override fun afterTextChanged(s: Editable?) = after()
    }

    private fun show(t: Tab) {
        tab = t
        tabButtons.forEach { (k, b) ->
            b.setTextColor(Color.parseColor(if (k == t) Ui.PRIMARY else Ui.MUTED))
            b.typeface = if (k == t) android.graphics.Typeface.DEFAULT_BOLD else android.graphics.Typeface.DEFAULT
        }
        content.removeAllViews()
        if (t != Tab.SCAN) nfc.stop()
        when (t) {
            Tab.DEVICES -> { content.addView(devicesView()); loadDevices() }
            Tab.PEOPLE -> { content.addView(peopleView()); loadPeople() }
            Tab.SCAN -> { content.addView(scanView()); startScan() }
        }
    }

    private fun scroll(inner: View) = ScrollView(this).apply { addView(inner) }

    // ================= Geräte =================
    private fun devicesView(): View {
        val box = vbox(14)
        (deviceSearch.parent as? ViewGroup)?.removeView(deviceSearch)
        (deviceList.parent as? ViewGroup)?.removeView(deviceList)
        val top = hbox()
        top.addView(deviceSearch, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        top.addView(outlineButton("↻") { loadDevices() }, LinearLayout.LayoutParams(dp(56), dp(50)).apply { marginStart = dp(8) })
        box.add(top, 0)
        box.add(deviceList, 6)
        return scroll(box)
    }

    private fun loadDevices() = bg({ api.list("/devices") }) { devices = it; renderDevices() }

    private fun renderDevices() {
        deviceList.removeAllViews()
        val q = deviceSearch.text.toString().trim().lowercase()
        var shown = 0
        for (i in 0 until devices.length()) {
            val d = devices.getJSONObject(i)
            val hay = listOf("name", "model", "serial", "group_name").joinToString(" ") { d.optString(it) }.lowercase() +
                " " + (d.optJSONObject("session")?.optString("display_name") ?: "").lowercase()
            if (q.isNotEmpty() && !hay.contains(q)) continue
            shown++
            deviceList.add(deviceRow(d), 8)
        }
        if (shown == 0) deviceList.add(text(if (devices.length() == 0) "Noch keine Geräte registriert" else "Keine Treffer", 15f, Ui.MUTED).apply { gravity = Gravity.CENTER; setPadding(0, dp(40), 0, 0) })
    }

    private fun deviceRow(d: JSONObject): View {
        val c = card()
        val top = hbox()
        top.addView(View(this).apply { background = Ui.rounded(context, if (d.optBoolean("online")) Ui.OK else "#94A3B8", 6) }, LinearLayout.LayoutParams(dp(10), dp(10)).apply { marginEnd = dp(10) })
        top.addView(text(d.optString("name"), 17f, bold = true), LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        if (!d.isNull("battery_level")) top.addView(text("${d.optInt("battery_level")} %", 14f, Ui.MUTED))
        c.addView(top)
        val sub = listOf(d.optString("model").takeIf { it.isNotEmpty() && it != "null" }, d.optString("group_name").takeIf { it.isNotEmpty() && it != "null" },
            if (d.optBoolean("online")) "online" else "zuletzt ${Ui.ago(d.optLong("last_seen"))}").filterNotNull().joinToString(" · ")
        c.add(text(sub, 13.5f, Ui.MUTED), 4)
        val badges = hbox()
        d.optJSONObject("session")?.let { s ->
            badges.addView(Ui.badge(this, "👤 ${s.optString("display_name").takeIf { it.isNotEmpty() && it != "null" } ?: s.optString("username")}", Ui.PRIMARY), wrapMargin())
        }
        if (d.optInt("lost_mode") == 1) badges.addView(Ui.badge(this, "Verloren", Ui.DANGER), wrapMargin())
        if (d.optInt("kiosk_active") == 1) badges.addView(Ui.badge(this, "Kiosk", "#0891B2"), wrapMargin())
        if (badges.childCount > 0) c.add(badges, 8)
        c.setOnClickListener { startActivity(Intent(this, DeviceActivity::class.java).putExtra("id", d.getString("id"))) }
        return c
    }

    private fun wrapMargin() = LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { marginEnd = dp(6) }

    // ================= Nutzer =================
    private fun peopleView(): View {
        val box = vbox(14)
        (peopleSearch.parent as? ViewGroup)?.removeView(peopleSearch)
        (peopleList.parent as? ViewGroup)?.removeView(peopleList)
        val top = hbox()
        top.addView(peopleSearch, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        if (store.can("operator")) top.addView(button("+ Neu") { startActivity(Intent(this, PersonActivity::class.java)) },
            LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(50)).apply { marginStart = dp(8) })
        box.add(top, 0)
        val filter = TextView(this).apply {
            textSize = 14f; setPadding(0, dp(6), 0, dp(2))
            fun upd() { text = if (onlyWithoutCard) "☑ Nur Nutzer ohne Ausweis" else "☐ Nur Nutzer ohne Ausweis"; setTextColor(Color.parseColor(if (onlyWithoutCard) Ui.PRIMARY else Ui.MUTED)) }
            upd()
            setOnClickListener { onlyWithoutCard = !onlyWithoutCard; upd(); loadPeople() }
        }
        box.add(filter, 8)
        box.add(peopleList, 4)
        return scroll(box)
    }

    private fun loadPeople() {
        val q = peopleSearch.text.toString().trim()
        val path = "/people?limit=300" + (if (q.isNotEmpty()) "&q=${Api.enc(q)}" else "") + (if (onlyWithoutCard) "&card=without" else "")
        bg({ api.list(path) }) { list ->
            peopleList.removeAllViews()
            for (i in 0 until list.length()) peopleList.add(personRow(list.getJSONObject(i)), 8)
            if (list.length() == 0) peopleList.add(text(if (q.isEmpty() && !onlyWithoutCard) "Noch keine Gerätenutzer" else "Keine Treffer", 15f, Ui.MUTED).apply { gravity = Gravity.CENTER; setPadding(0, dp(40), 0, 0) })
        }
    }

    private fun personRow(u: JSONObject): View {
        val c = card()
        val top = hbox()
        top.addView(text(u.optString("display_name"), 16.5f, bold = true), LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        when {
            u.optInt("active") == 0 -> top.addView(Ui.badge(this, "Deaktiviert", "#94A3B8"))
            u.optBoolean("locked") -> top.addView(Ui.badge(this, "Gesperrt", Ui.DANGER))
        }
        c.addView(top)
        val group = u.optString("group_name").takeIf { it.isNotEmpty() && it != "null" }
        val card = if (u.isNull("card_uid")) "kein Ausweis" else "Ausweis ${u.optString("card_uid")}"
        c.add(text(listOfNotNull(u.optString("username"), group, card).joinToString(" · "), 13.5f, if (u.isNull("card_uid")) "#B45309" else Ui.MUTED), 4)
        c.setOnClickListener { startActivity(Intent(this, PersonActivity::class.java).putExtra("id", u.getLong("id"))) }
        return c
    }

    // ================= Ausweis scannen =================
    private fun scanView(): View {
        val box = vbox(14)
        val area = vbox(24).apply {
            gravity = Gravity.CENTER
            background = Ui.rounded(context, "#EFF6FF", 18, "#BFDBFE")
        }
        when (nfc.state) {
            NfcReader.State.READY -> {
                area.addView(text("📇", 54f).apply { gravity = Gravity.CENTER })
                area.addView(text("Ausweis an die Rückseite des Telefons halten", 18f, bold = true).apply { gravity = Gravity.CENTER })
            }
            NfcReader.State.OFF -> {
                area.background = Ui.rounded(this, "#FFFBEB", 18, "#FDE68A")
                area.addView(text("📴", 48f).apply { gravity = Gravity.CENTER })
                area.addView(text("NFC ist ausgeschaltet", 18f, bold = true).apply { gravity = Gravity.CENTER })
                area.add(text("Zum Einscannen von Ausweisen NFC einschalten. Die App erkennt das automatisch.", 14f, Ui.MUTED).apply { gravity = Gravity.CENTER }, 4)
                area.add(button("NFC einschalten") { nfc.openSettings() }, 12)
            }
            NfcReader.State.MISSING -> {
                area.background = Ui.rounded(this, "#F1F5F9", 18, "#CBD5E1")
                area.addView(text("⌨️", 44f).apply { gravity = Gravity.CENTER })
                area.addView(text("Kein NFC auf diesem Telefon", 18f, bold = true).apply { gravity = Gravity.CENTER })
                area.add(text("Ausweisnummer (UID) von Hand eingeben, z. B. vom Kartenaufdruck oder einem USB-Leser.", 14f, Ui.MUTED).apply { gravity = Gravity.CENTER }, 4)
            }
        }
        if (nfc.state != NfcReader.State.READY) area.add(outlineButton("Ausweisnummer eingeben") { enterUid() }, 8)
        (scanStatus.parent as? ViewGroup)?.removeView(scanStatus)
        if (nfc.state == NfcReader.State.READY) area.add(scanStatus, 6)
        box.add(area, 0)
        (scanResult.parent as? ViewGroup)?.removeView(scanResult)
        box.add(scanResult, 14)
        renderQueue()
        return scroll(box)
    }

    private fun startScan() {
        scanStatus.text = queue?.firstOrNull()?.let { "Serienmodus: Ausweis für ${it.optString("display_name")}" } ?: "Bereit – der Ausweis wird nachgeschlagen"
        nfc.start() // startet bei ausgeschaltetem NFC automatisch, sobald es eingeschaltet wird
    }

    /** Ohne NFC: Ausweisnummer von Hand eingeben (verhält sich wie ein gelesener Ausweis). */
    private fun enterUid() {
        prompt("Ausweisnummer", "UID in Hex, z. B. 04A1B2C3") { raw ->
            val uid = NfcReader.normalizeUid(raw)
            if (uid == null) toast("Ungültige Ausweisnummer – erlaubt sind 4–32 Hex-Zeichen (0–9, A–F)") else onCard(uid)
        }
    }

    /** Serienmodus-Bedienelemente bzw. Startknopf, wenn kein Ergebnis angezeigt wird. */
    private fun renderQueue() {
        scanResult.removeAllViews()
        val q = queue
        if (q == null) {
            if (store.can("operator")) {
                val c = card()
                c.addView(text("Serienmodus", 16f, bold = true))
                c.add(text("Alle Nutzer ohne Ausweis nacheinander abarbeiten: Name wird angezeigt, Ausweis auflegen, fertig – der nächste folgt automatisch.", 14f, Ui.MUTED), 4)
                c.add(outlineButton("Serienmodus starten") { startQueue() }, 10)
                scanResult.add(c, 0)
            }
            return
        }
        val c = card()
        val next = q.firstOrNull()
        if (next == null) {
            c.addView(text("Fertig – alle Nutzer haben einen Ausweis ✓", 16f, Ui.OK, bold = true))
            c.add(outlineButton("Serienmodus beenden") { queue = null; renderQueue(); startScan() }, 10)
        } else {
            c.addView(text("Jetzt Ausweis auflegen für", 14f, Ui.MUTED))
            c.add(text(next.optString("display_name"), 24f, bold = true), 2)
            c.add(text(listOfNotNull(next.optString("username"), next.optString("group_name").takeIf { it.isNotEmpty() && it != "null" }).joinToString(" · "), 14f, Ui.MUTED), 2)
            c.add(text("Noch ${q.size} ohne Ausweis", 13f, Ui.MUTED), 8)
            val row = hbox()
            row.addView(outlineButton("Überspringen") { q.removeAt(0); renderQueue(); startScan() }, LinearLayout.LayoutParams(0, dp(46), 1f).apply { marginEnd = dp(8) })
            row.addView(outlineButton("Beenden") { queue = null; renderQueue(); startScan() }, LinearLayout.LayoutParams(0, dp(46), 1f))
            c.add(row, 12)
        }
        scanResult.add(c, 0)
    }

    private fun startQueue() = bg({ api.list("/people?card=without&active=1&limit=2000") }) { list ->
        queue = MutableList(list.length()) { list.getJSONObject(it) }
        renderQueue(); startScan()
    }

    private fun onCard(uid: String) {
        if (tab != Tab.SCAN) return
        val target = queue?.firstOrNull()
        if (target != null) { assign(target, uid, force = false) { queue?.removeAt(0); renderQueue(); startScan(); toast("Ausweis ${it.optString("display_name")} zugeordnet") }; return }
        scanStatus.text = "Ausweis $uid wird nachgeschlagen …"
        bg({ runCatching { api.get("/people/by-card/${Api.enc(uid)}") }.getOrElse { if (it is ApiException && it.code == 404) null else throw it } }) { owner ->
            scanStatus.text = "Zuletzt gelesen: $uid"
            showLookup(uid, owner)
        }
    }

    private fun showLookup(uid: String, owner: JSONObject?) {
        scanResult.removeAllViews()
        val c = card()
        if (owner != null) {
            c.addView(text("Zugeordnet", 13f, Ui.OK, bold = true))
            c.add(text(owner.optString("display_name"), 22f, bold = true), 2)
            c.add(text(listOfNotNull(owner.optString("username"), owner.optString("group_name").takeIf { it.isNotEmpty() && it != "null" },
                owner.optString("source_name").takeIf { it.isNotEmpty() && it != "null" }?.let { "Quelle: $it" }).joinToString(" · "), 14f, Ui.MUTED), 2)
            if (owner.optInt("active") == 0) c.add(Ui.badge(this, "Konto deaktiviert", "#94A3B8"), 6)
            c.add(text("Letzte Anmeldung: ${Ui.ago(owner.optLong("last_login"))}", 13f, Ui.MUTED), 6)
            val row = hbox()
            row.addView(button("Öffnen") { startActivity(Intent(this, PersonActivity::class.java).putExtra("id", owner.getLong("id"))) }, LinearLayout.LayoutParams(0, dp(46), 1f).apply { marginEnd = dp(8) })
            if (store.can("operator")) row.addView(outlineButton("Ausweis entfernen") {
                confirm("Ausweis entfernen", "Ausweis $uid von ${owner.optString("display_name")} entfernen?", "Entfernen", danger = true) {
                    bg({ api.delete("/people/${owner.getLong("id")}/card") }) { toast("Ausweis entfernt"); showLookup(uid, null) }
                }
            }, LinearLayout.LayoutParams(0, dp(46), 1f))
            c.add(row, 12)
        } else {
            c.addView(text("Nicht zugeordnet", 13f, "#B45309", bold = true))
            c.add(text(uid, 22f, bold = true).apply { typeface = android.graphics.Typeface.MONOSPACE }, 2)
            if (store.can("operator")) {
                c.add(button("Vorhandenem Nutzer zuordnen") { pickPerson { assign(it, uid, false) { u -> toast("Ausweis ${u.optString("display_name")} zugeordnet"); showLookup(uid, u) } } }, 12)
                c.add(outlineButton("Neuen Nutzer mit diesem Ausweis anlegen") {
                    startActivity(Intent(this, PersonActivity::class.java).putExtra("card", uid))
                }, 8)
            } else c.add(text("Zum Zuordnen ist die Rolle „Operator“ nötig.", 14f, Ui.MUTED), 8)
        }
        c.add(outlineButton("Zurück") { renderQueue() }, 8)
        scanResult.add(c, 0)
    }

    /** Ausweis zuordnen; gehört er schon jemand anderem, wird nachgefragt. */
    private fun assign(user: JSONObject, uid: String, force: Boolean, done: (JSONObject) -> Unit) {
        bg({ api.post("/people/${user.getLong("id")}/card", JSONObject().put("card_uid", uid).put("force", force)) }, onError = { e ->
            if (e is ApiException && e.code == 409) {
                confirm("Ausweis bereits vergeben", "${e.message}.\n\nSoll er stattdessen ${user.optString("display_name")} zugeordnet werden?", "Neu zuordnen") {
                    assign(user, uid, true, done)
                }
            } else toast(Ui.errorText(e))
        }, done = done)
    }

    /** Auswahldialog mit Suche (bevorzugt Nutzer ohne Ausweis). */
    private fun pickPerson(onPick: (JSONObject) -> Unit) {
        val box = vbox(16)
        val search = input("Suchen …")
        val list = vbox()
        box.addView(search)
        box.add(ScrollView(this).apply { addView(list) }.also { it.layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(360)) }, 8)
        val dialog = AlertDialog.Builder(this).setTitle("Nutzer wählen").setView(box).setNegativeButton("Abbrechen", null).create()
        fun load() {
            val q = search.text.toString().trim()
            bg({ api.list("/people?limit=100&active=1" + if (q.isEmpty()) "&card=without" else "&q=${Api.enc(q)}") }) { arr ->
                list.removeAllViews()
                if (arr.length() == 0) list.add(text(if (q.isEmpty()) "Alle Nutzer haben schon einen Ausweis – bitte suchen" else "Keine Treffer", 14f, Ui.MUTED), 8)
                for (i in 0 until arr.length()) {
                    val u = arr.getJSONObject(i)
                    list.add(vbox(10).apply {
                        background = Ui.rounded(context, "#F8FAFC", 10)
                        addView(text(u.optString("display_name"), 16f, bold = true))
                        addView(text(u.optString("username") + (if (u.isNull("card_uid")) "" else " · hat Ausweis ${u.optString("card_uid")}"), 13f, Ui.MUTED))
                        setOnClickListener { dialog.dismiss(); onPick(u) }
                    }, 6)
                }
            }
        }
        search.addTextChangedListener(watcher { handler.removeCallbacksAndMessages("pick"); handler.postAtTime({ load() }, "pick", android.os.SystemClock.uptimeMillis() + 300) })
        load()
        dialog.show()
    }
}
