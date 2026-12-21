package org.openmdm.admin

import android.app.Activity
import android.content.Intent
import android.graphics.Color
import android.os.Bundle
import android.text.InputType
import android.view.Gravity
import android.widget.ScrollView
import org.openmdm.admin.Ui.add
import org.openmdm.admin.Ui.bg
import org.openmdm.admin.Ui.button
import org.openmdm.admin.Ui.card
import org.openmdm.admin.Ui.dp
import org.openmdm.admin.Ui.input
import org.openmdm.admin.Ui.text
import org.openmdm.admin.Ui.vbox

/** Anmeldung an der MDM-Verwaltung (gleiche Zugangsdaten wie in der Weboberfläche). */
class LoginActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val store = Store(this)
        val root = vbox(24).apply { gravity = Gravity.CENTER_HORIZONTAL; setBackgroundColor(Color.parseColor(Ui.DARK)) }
        root.add(text("OpenMDM Admin", 28f, "#FFFFFF", bold = true).apply { gravity = Gravity.CENTER }, 48)
        root.add(text("Geräte verwalten und Ausweise zuordnen", 15f, "#94A3B8").apply { gravity = Gravity.CENTER }, 4)

        val c = card()
        val server = input("Server, z. B. http://192.168.1.10:8080", InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI, store.serverUrl)
        val user = input("Benutzername", InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS, store.username)
        val pass = input("Passwort", InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD)
        val error = text("", 14f, Ui.DANGER)
        c.add(text("Server", 13f, Ui.MUTED), 0); c.add(server, 4)
        c.add(text("Benutzername", 13f, Ui.MUTED), 14); c.add(user, 4)
        c.add(text("Passwort", 13f, Ui.MUTED), 14); c.add(pass, 4)
        c.add(error, 10)
        lateinit var go: android.widget.Button
        go = button("Anmelden") {
            if (server.text.isBlank() || user.text.isBlank() || pass.text.isEmpty()) { error.text = "Bitte alle Felder ausfüllen"; return@button }
            go.isEnabled = false; error.text = ""
            bg({ Api(store).login(server.text.toString(), user.text.toString().trim(), pass.text.toString()) },
                onError = { e -> go.isEnabled = true; error.text = Ui.errorText(e) }) {
                startActivity(Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TASK or Intent.FLAG_ACTIVITY_NEW_TASK))
                finish()
            }
        }
        c.add(go, 8)
        root.add(c, 32)
        root.add(text("Tipp: Für das Zuordnen von Ausweisen genügt die Rolle „Operator“.", 13f, "#94A3B8").apply { gravity = Gravity.CENTER }, 16)
        setContentView(ScrollView(this).apply { isFillViewport = true; setBackgroundColor(Color.parseColor(Ui.DARK)); addView(root) })
        if (store.serverUrl.isNotEmpty() && store.username.isNotEmpty()) pass.requestFocus()
        window.statusBarColor = Color.parseColor(Ui.DARK)
        root.setPadding(dp(24), dp(24), dp(24), dp(24))
    }
}
