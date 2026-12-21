package org.openmdm.admin

import android.app.Activity
import android.graphics.Color
import android.os.Bundle
import android.text.InputType
import android.view.ViewGroup
import android.widget.ArrayAdapter
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.Spinner
import android.widget.Switch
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

/**
 * Gerätenutzer anlegen oder bearbeiten – inklusive Ausweis per NFC einscannen.
 * Extras: "id" (bearbeiten) oder "card" (neuer Nutzer mit bereits gelesenem Ausweis).
 */
class PersonActivity : Activity() {
    private lateinit var api: Api
    private lateinit var store: Store
    private lateinit var nfc: NfcReader
    private var user: JSONObject? = null
    private var groups = JSONArray()
    private var card: String? = null
    private var scanning = false

    private val body by lazy { vbox(14) }
    private val root by lazy { vbox() }
    private val username by lazy { input("Nutzername", InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS) }
    private val displayName by lazy { input("Vor- und Nachname", InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_WORDS) }
    private val pin by lazy { input("PIN (4–12 Ziffern)", InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_VARIATION_PASSWORD) }
    private val group by lazy { Spinner(this) }
    private val active by lazy { Switch(this).apply { text = "Konto aktiv"; textSize = 15f; isChecked = true } }
    private val cardText by lazy { text("", 18f, bold = true).apply { typeface = android.graphics.Typeface.MONOSPACE } }
    private val scanButton by lazy { button(scanLabel()) { toggleScan() } }
    private val scanHint by lazy { text("", 13.5f, Ui.MUTED) }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        store = Store(this)
        api = Api(store)
        nfc = NfcReader(this) { onCard(it) }
        nfc.onStateChanged = { s -> if (s == NfcReader.State.OFF && scanning) { scanning = false; scanButton.text = scanLabel(); scanHint.text = "NFC wurde ausgeschaltet" } }
        card = intent.getStringExtra("card")
        root.addView(header(if (intent.hasExtra("id")) "Nutzer" else "Neuer Nutzer"))
        root.addView(ScrollView(this).apply { addView(body) }, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
        setContentView(root)
        window.statusBarColor = Color.parseColor(Ui.DARK)

        val id = intent.getLongExtra("id", -1)
        bg({ Pair(api.list("/user-groups"), if (id > 0) api.get("/people/$id") else null) }) { (g, u) ->
            groups = g; user = u
            if (u != null) card = u.optString("card_uid").takeIf { !u.isNull("card_uid") }
            render()
        }
    }

    override fun onPause() { nfc.stop(); scanning = false; super.onPause() }

    private fun external() = user?.isNull("source_id") == false
    private fun canEdit() = store.can("operator")

    private fun render() {
        body.removeAllViews()
        val u = user
        if (u != null && external()) body.add(vbox(12).apply {
            background = Ui.rounded(context, "#F1F5F9", 12)
            addView(text("Aus Quelle „${u.optString("source_name")}“ – Nutzername und Name werden beim Abgleich gepflegt.", 13.5f, Ui.MUTED))
        }, 0)
        if (u?.optBoolean("locked") == true) body.add(hbox().apply {
            background = Ui.rounded(context, "#FEF2F2", 12, "#FECACA"); setPadding(dp(12), dp(8), dp(8), dp(8))
            addView(text("Nach Fehlversuchen gesperrt", 14f, Ui.DANGER, bold = true), LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
            if (canEdit()) addView(outlineButton("Entsperren") {
                bg({ api.post("/people/${u.getLong("id")}/unlock") }) { user = it; toast("Entsperrt"); render() }
            })
        }, 10)

        // ---- Ausweis ----
        val cardBox = card()
        cardBox.addView(text("Ausweis", 13f, Ui.MUTED))
        cardBox.add(cardText, 4)
        updateCardText()
        if (canEdit()) {
            cardBox.add(scanHint, 6)
            val row = hbox()
            row.addView(scanButton, LinearLayout.LayoutParams(0, dp(48), 1f).apply { marginEnd = dp(8) })
            row.addView(outlineButton("Entfernen") { removeCard() }, LinearLayout.LayoutParams(0, dp(48), 1f))
            cardBox.add(row, 10)
        }
        body.add(cardBox, 10)

        // ---- Stammdaten ----
        val form = card()
        username.setText(u?.optString("username") ?: username.text)
        displayName.setText(u?.optString("display_name") ?: displayName.text)
        username.isEnabled = canEdit() && !external()
        displayName.isEnabled = canEdit()
        form.addView(text("Nutzername", 13f, Ui.MUTED)); form.add(username, 4)
        form.add(text("Anzeigename", 13f, Ui.MUTED), 12); form.add(displayName, 4)

        val names = listOf("– keine Gruppe –") + (0 until groups.length()).map { groups.getJSONObject(it).optString("name") }
        group.adapter = ArrayAdapter(this, android.R.layout.simple_spinner_dropdown_item, names)
        val gid = if (u == null || u.isNull("group_id")) -1L else u.optLong("group_id")
        group.setSelection((0 until groups.length()).indexOfFirst { groups.getJSONObject(it).optLong("id") == gid } + 1)
        group.isEnabled = canEdit()
        form.add(text("Nutzergruppe (bestimmt die Apps)", 13f, Ui.MUTED), 12); form.add(group, 4)

        val hasPin = u?.optBoolean("has_pin") == true
        pin.hint = if (hasPin) "Neue PIN (leer = unverändert)" else "PIN (4–12 Ziffern)"
        pin.isEnabled = canEdit()
        form.add(text(if (hasPin) "PIN ist gesetzt" else "PIN", 13f, Ui.MUTED), 12); form.add(pin, 4)
        active.isChecked = u?.optInt("active", 1) != 0
        active.isEnabled = canEdit()
        form.add(active, 14)
        body.add(form, 10)

        if (canEdit()) {
            body.add(button(if (u == null) "Anlegen" else "Speichern") { save() }, 14)
            if (u != null && !external()) body.add(outlineButton("Nutzer löschen") {
                confirm("Nutzer löschen", "${u.optString("display_name")} endgültig löschen?", "Löschen", danger = true) {
                    bg({ api.delete("/people/${u.getLong("id")}") }) { toast("Gelöscht"); finish() }
                }
            }.apply { setTextColor(Color.parseColor(Ui.DANGER)) }, 8)
        }
        if (u != null) body.add(text("Letzte Anmeldung: ${Ui.ago(u.optLong("last_login"))}", 13f, Ui.MUTED), 14)
        if (u == null && card != null) body.add(text("Der Ausweis wird beim Anlegen zugeordnet.", 13f, Ui.MUTED), 10)
    }

    private fun updateCardText() {
        cardText.text = card ?: "nicht zugeordnet"
        cardText.setTextColor(Color.parseColor(if (card == null) "#B45309" else Ui.DARK))
    }

    // ---------- NFC ----------
    private fun toggleScan() {
        if (scanning) { nfc.stop(); scanning = false; scanButton.text = scanLabel(); scanHint.text = ""; return }
        when (nfc.state) {
            NfcReader.State.MISSING -> { enterUid(); return }
            NfcReader.State.OFF -> {
                confirm("NFC ist ausgeschaltet", "Zum Einscannen NFC einschalten. Alternativ die Ausweisnummer von Hand eingeben.", "NFC einschalten") { nfc.openSettings() }
                return
            }
            NfcReader.State.READY -> nfc.start()
        }
        scanning = true
        scanButton.text = "Abbrechen"
        scanHint.text = "Ausweis jetzt an die Rückseite des Telefons halten …"
    }

    private fun onCard(uid: String) {
        if (!scanning) return
        nfc.stop(); scanning = false
        scanButton.text = scanLabel(); scanHint.text = "Gelesen: $uid"
        useCard(uid)
    }

    private fun scanLabel() = if (nfc.available) "Ausweis scannen" else "Nummer eingeben"

    private fun enterUid() {
        prompt("Ausweisnummer", "UID in Hex, z. B. 04A1B2C3") { raw ->
            val uid = NfcReader.normalizeUid(raw)
            if (uid == null) toast("Ungültige Ausweisnummer – erlaubt sind 4–32 Hex-Zeichen (0–9, A–F)") else useCard(uid)
        }
    }

    private fun useCard(uid: String) {
        val u = user
        if (u == null) { card = uid; updateCardText(); return } // neuer Nutzer: beim Anlegen zuordnen
        assign(u.getLong("id"), uid, false)
    }

    private fun assign(id: Long, uid: String, force: Boolean) {
        bg({ api.post("/people/$id/card", JSONObject().put("card_uid", uid).put("force", force)) }, onError = { e ->
            if (e is ApiException && e.code == 409) confirm("Ausweis bereits vergeben", "${e.message}.\n\nStattdessen diesem Nutzer zuordnen?", "Neu zuordnen") { assign(id, uid, true) }
            else toast(Ui.errorText(e))
        }) { r -> user = r; card = uid; updateCardText(); toast("Ausweis zugeordnet") }
    }

    private fun removeCard() {
        val u = user
        if (card == null) return
        if (u == null) { card = null; updateCardText(); return }
        confirm("Ausweis entfernen", "Ausweis $card von ${u.optString("display_name")} entfernen?", "Entfernen", danger = true) {
            bg({ api.delete("/people/${u.getLong("id")}/card") }) { r -> user = r; card = null; updateCardText(); toast("Ausweis entfernt") }
        }
    }

    // ---------- Speichern ----------
    private fun save() {
        val p = pin.text.toString()
        if (p.isNotEmpty() && !Regex("^\\d{4,12}$").matches(p)) { toast("Die PIN muss aus 4 bis 12 Ziffern bestehen"); return }
        val sel = group.selectedItemPosition
        val body = JSONObject()
            .put("display_name", displayName.text.toString().trim())
            .put("group_id", if (sel <= 0) JSONObject.NULL else groups.getJSONObject(sel - 1).getLong("id"))
            .put("active", active.isChecked)
        if (!external()) body.put("username", username.text.toString().trim())
        if (p.isNotEmpty()) body.put("pin", p)
        val u = user
        if (u == null) {
            if (username.text.toString().trim().length < 2) { toast("Bitte einen Nutzernamen eingeben"); return }
            body.put("card_uid", card ?: JSONObject.NULL)
            bg({ api.post("/people", body) }) { toast("Nutzer angelegt"); finish() }
        } else {
            bg({ api.patch("/people/${u.getLong("id")}", body) }) { r -> user = r; pin.setText(""); toast("Gespeichert"); render() }
        }
    }

}
