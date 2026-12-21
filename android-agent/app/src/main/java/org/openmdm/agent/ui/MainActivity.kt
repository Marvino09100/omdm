package org.openmdm.agent.ui

import android.app.Activity
import android.app.AlertDialog
import android.content.Intent
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.text.InputType
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.widget.Button
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import org.openmdm.agent.BuildConfig
import org.openmdm.agent.Prefs
import org.openmdm.agent.admin.Admin
import org.openmdm.agent.kiosk.KioskManager
import org.openmdm.agent.service.MdmService
import java.text.DateFormat
import java.util.Date

/** Statusanzeige des Agenten und manuelle Registrierung. */
class MainActivity : Activity() {
    private lateinit var prefs: Prefs
    private lateinit var status: TextView
    private lateinit var enrollBox: LinearLayout
    private lateinit var actions: LinearLayout
    private lateinit var serverInput: EditText
    private lateinit var tokenInput: EditText
    private val handler = Handler(Looper.getMainLooper())
    private val ticker = object : Runnable { override fun run() { render(); handler.postDelayed(this, 2000) } }

    private fun dp(v: Int) = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v.toFloat(), resources.displayMetrics).toInt()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        prefs = Prefs(this)
        handleIntent(intent)

        val col = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(dp(24), dp(32), dp(24), dp(24)) }
        col.addView(TextView(this).apply { text = "OpenMDM Agent"; textSize = 26f; setTypeface(typeface, Typeface.BOLD); setTextColor(Color.parseColor("#111827")) })
        col.addView(TextView(this).apply { text = "Version ${BuildConfig.VERSION_NAME}"; setTextColor(Color.parseColor("#6B7280")); setPadding(0, 0, 0, dp(16)) })

        status = TextView(this).apply { textSize = 15f; setLineSpacing(0f, 1.35f); setTextColor(Color.parseColor("#111827")) }
        col.addView(card(status))

        // Manuelle Registrierung
        enrollBox = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        enrollBox.addView(TextView(this).apply { text = "Gerät registrieren"; textSize = 18f; setTypeface(typeface, Typeface.BOLD); setPadding(0, 0, 0, dp(8)) })
        serverInput = EditText(this).apply { hint = "Server-Adresse, z. B. http://192.168.1.10:8080"; inputType = InputType.TYPE_TEXT_VARIATION_URI; setText(prefs.serverUrl) }
        tokenInput = EditText(this).apply { hint = "Registrierungscode"; inputType = InputType.TYPE_TEXT_FLAG_CAP_CHARACTERS }
        enrollBox.addView(serverInput)
        enrollBox.addView(tokenInput)
        enrollBox.addView(button("Registrieren", primary = true) { enroll() })
        col.addView(card(enrollBox))

        actions = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        col.addView(actions)

        setContentView(ScrollView(this).apply { addView(col) })
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handleIntent(intent)
    }

    /** Registrierung per ADB: am start -n org.openmdm.agent/.ui.MainActivity --es server_url URL --es enrollment_token CODE */
    private fun handleIntent(intent: Intent?) {
        val url = intent?.getStringExtra("server_url")
        val token = intent?.getStringExtra("enrollment_token")
        if (!url.isNullOrBlank() && !token.isNullOrBlank() && !prefs.isEnrolled) {
            prefs.serverUrl = url
            prefs.enrollmentToken = token
            MdmService.start(this)
        }
    }

    override fun onResume() { super.onResume(); handler.post(ticker) }
    override fun onPause() { handler.removeCallbacks(ticker); super.onPause() }

    private fun card(content: View) = FrameLayout(this).apply {
        background = GradientDrawable().apply { cornerRadius = dp(12).toFloat(); setColor(Color.WHITE); setStroke(dp(1), Color.parseColor("#E3E7EF")) }
        setPadding(dp(18), dp(16), dp(18), dp(16))
        addView(content)
        layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { bottomMargin = dp(16) }
    }

    private fun button(label: String, primary: Boolean = false, onClick: () -> Unit) = Button(this).apply {
        text = label
        isAllCaps = false
        if (primary) { setBackgroundColor(Color.parseColor("#2563EB")); setTextColor(Color.WHITE) }
        setOnClickListener { onClick() }
        layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { topMargin = dp(8) }
    }

    private fun render() {
        val owner = Admin.isDeviceOwner(this)
        val fmt = DateFormat.getDateTimeInstance(DateFormat.SHORT, DateFormat.SHORT)
        val lines = buildList {
            add("Device Owner: " + if (owner) "✔ ja" else "✘ nein – Kiosk und lautlose Installation nicht verfügbar")
            if (prefs.isEnrolled) {
                add("Registriert als: ${prefs.deviceName}")
                add("Server: ${prefs.serverUrl}")
                add("Verbindung: " + if (MdmService.connected) "✔ verbunden" else "getrennt")
                add("Letzte Synchronisierung: " + if (prefs.lastSync > 0) fmt.format(Date(prefs.lastSync)) else "–")
                prefs.policy()?.let { add("Richtlinie: ${it.optString("policyName")} (${prefs.appliedPolicyVersion.ifEmpty { "nicht angewendet" }})") }
                if (prefs.kioskSuspended) add("Kiosk: vorübergehend beendet")
            } else if (prefs.hasPendingEnrollment) {
                add("Registrierung läuft … (${prefs.serverUrl})")
            } else add("Nicht registriert")
            if (prefs.lastError.isNotEmpty()) add("\nLetzter Fehler: ${prefs.lastError}")
        }
        status.text = lines.joinToString("\n")
        enrollBox.visibility = if (prefs.isEnrolled || prefs.hasPendingEnrollment) View.GONE else View.VISIBLE
        (enrollBox.parent as View).visibility = enrollBox.visibility

        actions.removeAllViews()
        if (prefs.isEnrolled) {
            actions.addView(button("Jetzt synchronisieren", primary = true) { MdmService.syncNow(this); Toast.makeText(this, "Synchronisierung gestartet", Toast.LENGTH_SHORT).show() })
            if (prefs.kioskSuspended && KioskManager.config(this)?.optBoolean("enabled") == true) {
                actions.addView(button("Kiosk-Modus wieder starten") { prefs.kioskSuspended = false; KioskManager.apply(this) })
            }
            actions.addView(button("Registrierung zurücksetzen") { withAdminPin { confirmUnenroll() } })
        }
    }

    private fun enroll() {
        var url = serverInput.text.toString().trim()
        val token = tokenInput.text.toString().trim()
        if (url.isEmpty() || token.isEmpty()) { Toast.makeText(this, "Bitte Server und Code eingeben", Toast.LENGTH_SHORT).show(); return }
        if (!url.startsWith("http")) url = "http://$url"
        prefs.serverUrl = url
        prefs.enrollmentToken = token
        prefs.lastError = ""
        MdmService.start(this)
        MdmService.syncNow(this)
        render()
    }

    private fun withAdminPin(action: () -> Unit) {
        val pin = prefs.policy()?.optJSONObject("config")?.optJSONObject("agent")?.optString("adminPin").orEmpty()
        if (pin.isEmpty()) { action(); return }
        val input = EditText(this).apply { inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_VARIATION_PASSWORD; hint = "Admin-PIN"; gravity = Gravity.CENTER }
        AlertDialog.Builder(this).setTitle("Admin-PIN erforderlich").setView(input)
            .setPositiveButton("OK") { _, _ -> if (input.text.toString() == pin) action() else Toast.makeText(this, "Falsche PIN", Toast.LENGTH_SHORT).show() }
            .setNegativeButton("Abbrechen", null).show()
    }

    private fun confirmUnenroll() {
        AlertDialog.Builder(this)
            .setTitle("Registrierung zurücksetzen?")
            .setMessage("Das Gerät wird nicht mehr verwaltet, bis es erneut registriert wird. Richtlinien bleiben bis dahin bestehen.")
            .setPositiveButton("Zurücksetzen") { _, _ ->
                prefs.clearEnrollment()
                prefs.enrollmentToken = ""
                stopService(Intent(this, MdmService::class.java))
                render()
            }
            .setNegativeButton("Abbrechen", null).show()
    }
}
