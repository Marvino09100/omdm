package org.openmdm.agent.login

import android.app.Activity
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.nfc.NfcAdapter
import android.nfc.Tag
import android.text.InputType
import android.util.TypedValue
import android.view.Gravity
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.widget.Button
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.ScrollView
import android.widget.TextClock
import android.widget.TextView
import org.openmdm.agent.net.ApiException
import org.json.JSONObject
import java.io.IOException

/**
 * Anmeldebildschirm des Login-Modus als Ebene über dem Kiosk-Launcher.
 * Ausweis: NFC-Lesemodus liefert die Karten-UID (Hex). Alternativ Nutzername + PIN.
 */
class LoginPanel(private val activity: Activity, private val onLoggedIn: () -> Unit) : FrameLayout(activity) {

    private enum class Mode { CARD, USERNAME }

    private val nfc: NfcAdapter? = NfcAdapter.getDefaultAdapter(activity)
    private var mode = Mode.CARD
    private var pendingCard: String? = null
    private var busy = false
    private var nfcOn = false

    private val title = TextView(activity)
    private val tabs = LinearLayout(activity)
    private val tabCard = tabButton("Ausweis") { switchMode(Mode.CARD) }
    private val tabUser = tabButton("Nutzername") { switchMode(Mode.USERNAME) }
    private val cardHint = TextView(activity)
    private val usernameInput = EditText(activity)
    private val pinInput = EditText(activity)
    private val loginButton = Button(activity)
    private val cancelButton = Button(activity)
    private val error = TextView(activity)
    private val progress = ProgressBar(activity)

    private fun dp(v: Int) = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v.toFloat(), resources.displayMetrics).toInt()

    init {
        setBackgroundColor(Color.parseColor("#0B1220"))
        isClickable = true // Berührungen nicht an den Launcher darunter durchreichen
        visibility = View.GONE

        val card = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(32), dp(28), dp(32), dp(28))
            background = GradientDrawable().apply { cornerRadius = dp(20).toFloat(); setColor(Color.parseColor("#1E293B")) }
        }
        card.addView(TextClock(activity).apply {
            format24Hour = "HH:mm"; format12Hour = "HH:mm"; textSize = 44f; setTextColor(Color.WHITE)
            gravity = Gravity.CENTER; typeface = Typeface.create("sans-serif-light", Typeface.NORMAL)
        })
        card.addView(title.apply { textSize = 22f; setTextColor(Color.WHITE); gravity = Gravity.CENTER; setPadding(0, dp(4), 0, dp(20)) })

        tabs.orientation = LinearLayout.HORIZONTAL
        tabs.addView(tabCard, LinearLayout.LayoutParams(0, dp(48), 1f).apply { marginEnd = dp(6) })
        tabs.addView(tabUser, LinearLayout.LayoutParams(0, dp(48), 1f).apply { marginStart = dp(6) })
        card.addView(tabs, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { bottomMargin = dp(20) })

        card.addView(cardHint.apply {
            textSize = 18f; setTextColor(Color.parseColor("#CBD5E1")); gravity = Gravity.CENTER
            setPadding(dp(8), dp(28), dp(8), dp(28))
            background = GradientDrawable().apply {
                cornerRadius = dp(16).toFloat(); setColor(Color.parseColor("#0F172A")); setStroke(dp(2), Color.parseColor("#334155"))
            }
        })
        card.addView(usernameInput.apply {
            style(this); hint = "Nutzername"
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS or InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD
            imeOptions = EditorInfo.IME_ACTION_NEXT
        }, field())
        card.addView(pinInput.apply {
            style(this); hint = "PIN"
            inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_VARIATION_PASSWORD
            imeOptions = EditorInfo.IME_ACTION_DONE
            setOnEditorActionListener { _, action, ev ->
                if (action == EditorInfo.IME_ACTION_DONE || ev?.keyCode == KeyEvent.KEYCODE_ENTER) { submit(); true } else false
            }
        }, field())
        card.addView(error.apply { setTextColor(Color.parseColor("#F87171")); textSize = 16f; gravity = Gravity.CENTER; setPadding(0, dp(12), 0, 0) })
        card.addView(progress.apply { visibility = View.GONE }, LinearLayout.LayoutParams(dp(40), dp(40)).apply { gravity = Gravity.CENTER_HORIZONTAL; topMargin = dp(8) })

        val buttons = LinearLayout(activity).apply { orientation = LinearLayout.HORIZONTAL }
        buttons.addView(cancelButton.apply {
            text = "Abbrechen"; isAllCaps = false; textSize = 17f; setTextColor(Color.WHITE)
            background = rounded("#334155"); setOnClickListener { reset() }
        }, LinearLayout.LayoutParams(0, dp(54), 1f).apply { marginEnd = dp(6) })
        buttons.addView(loginButton.apply {
            text = "Anmelden"; isAllCaps = false; textSize = 17f; setTextColor(Color.WHITE)
            background = rounded("#2563EB"); setOnClickListener { submit() }
        }, LinearLayout.LayoutParams(0, dp(54), 1f).apply { marginStart = dp(6) })
        card.addView(buttons, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = dp(16) })

        val scroll = ScrollView(activity).apply { isFillViewport = true }
        val center = FrameLayout(activity)
        center.addView(card, LayoutParams(dp(460).coerceAtMost(resources.displayMetrics.widthPixels - dp(32)), ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER))
        scroll.addView(center, LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        addView(scroll, LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
    }

    private fun field() = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(56)).apply { topMargin = dp(12) }

    private fun style(e: EditText) {
        e.textSize = 20f
        e.setTextColor(Color.WHITE)
        e.setHintTextColor(Color.parseColor("#64748B"))
        e.setPadding(dp(16), 0, dp(16), 0)
        e.isSingleLine = true
        e.background = rounded("#0F172A")
    }

    private fun rounded(color: String) = GradientDrawable().apply { cornerRadius = dp(12).toFloat(); setColor(Color.parseColor(color)) }

    private fun tabButton(label: String, onClick: () -> Unit) = Button(activity).apply {
        text = label; isAllCaps = false; textSize = 16f; setOnClickListener { onClick() }
    }

    private fun cfg(): JSONObject = LoginSession.config(activity) ?: JSONObject()
    private fun allowCard() = cfg().optBoolean("allowCard", true)
    private fun allowUsername() = cfg().optBoolean("allowUsername", true)
    private fun pinWithCard() = cfg().optBoolean("requirePinWithCard", true)

    /** Anzeigen bzw. ausblenden je nach Sitzungszustand (aus onResume / bei Änderungen). */
    fun update() {
        if (LoginSession.required(activity)) {
            if (visibility != View.VISIBLE) { visibility = View.VISIBLE; reset() } else render()
            startNfc()
        } else {
            visibility = View.GONE
            stopNfc()
            hideKeyboard()
        }
    }

    fun onPause() = stopNfc()

    private fun reset() {
        pendingCard = null
        usernameInput.setText("")
        pinInput.setText("")
        error.text = ""
        mode = if (allowCard() && (mode == Mode.CARD || !allowUsername())) Mode.CARD else Mode.USERNAME
        if (!allowCard() && allowUsername()) mode = Mode.USERNAME
        hideKeyboard()
        render()
    }

    private fun switchMode(m: Mode) {
        if (busy) return
        mode = m
        pendingCard = null
        error.text = ""
        pinInput.setText("")
        render()
        if (m == Mode.USERNAME) usernameInput.requestFocus() else hideKeyboard()
    }

    private fun render() {
        title.text = cfg().optString("title").ifEmpty { "Anmeldung" }
        tabs.visibility = if (allowCard() && allowUsername()) View.VISIBLE else View.GONE
        highlight(tabCard, mode == Mode.CARD)
        highlight(tabUser, mode == Mode.USERNAME)

        val cardMode = mode == Mode.CARD
        val needPin = !cardMode || pinWithCard()
        cardHint.visibility = if (cardMode) View.VISIBLE else View.GONE
        cardHint.text = when {
            !allowCard() && !allowUsername() -> "Anmeldung ist in der Richtlinie nicht freigegeben"
            nfc == null -> "Dieses Gerät hat keinen NFC-Leser.\nBitte mit Nutzername anmelden."
            !nfc.isEnabled -> "NFC ist ausgeschaltet.\nBitte die Verwaltung informieren."
            pendingCard != null -> "Ausweis erkannt ✓\nBitte PIN eingeben"
            else -> "Ausweis an das Gerät halten"
        }
        usernameInput.visibility = if (cardMode) View.GONE else View.VISIBLE
        pinInput.visibility = if ((cardMode && pendingCard != null && needPin) || !cardMode) View.VISIBLE else View.GONE
        loginButton.visibility = pinInput.visibility
        cancelButton.visibility = if (cardMode && pendingCard != null) View.VISIBLE else View.GONE
        progress.visibility = if (busy) View.VISIBLE else View.GONE
        loginButton.isEnabled = !busy
        usernameInput.isEnabled = !busy
        pinInput.isEnabled = !busy
    }

    private fun highlight(b: Button, active: Boolean) {
        b.background = rounded(if (active) "#2563EB" else "#0F172A")
        b.setTextColor(if (active) Color.WHITE else Color.parseColor("#94A3B8"))
    }

    // ---------- NFC ----------
    private fun startNfc() {
        val adapter = nfc ?: return
        if (nfcOn || !allowCard() || !adapter.isEnabled) return
        val flags = NfcAdapter.FLAG_READER_NFC_A or NfcAdapter.FLAG_READER_NFC_B or NfcAdapter.FLAG_READER_NFC_F or
            NfcAdapter.FLAG_READER_NFC_V or NfcAdapter.FLAG_READER_NFC_BARCODE or NfcAdapter.FLAG_READER_SKIP_NDEF_CHECK
        runCatching { adapter.enableReaderMode(activity, { tag -> activity.runOnUiThread { onTag(tag) } }, flags, null); nfcOn = true }
    }

    private fun stopNfc() {
        if (!nfcOn) return
        runCatching { nfc?.disableReaderMode(activity) }
        nfcOn = false
    }

    private fun onTag(tag: Tag) {
        if (busy || visibility != View.VISIBLE || !allowCard()) return
        val uid = tag.id?.joinToString("") { "%02X".format(it) }.orEmpty()
        if (uid.isEmpty()) { error.text = "Ausweis konnte nicht gelesen werden"; return }
        mode = Mode.CARD
        pendingCard = uid
        error.text = ""
        pinInput.setText("")
        render()
        if (pinWithCard()) { pinInput.requestFocus(); showKeyboard(pinInput) } else submit()
    }

    // ---------- Anmeldung ----------
    private fun submit() {
        if (busy) return
        val body = JSONObject()
        if (mode == Mode.CARD) {
            val card = pendingCard ?: return
            body.put("method", "card").put("cardUid", card)
            if (pinWithCard()) {
                val pin = pinInput.text.toString()
                if (pin.length < 4) { error.text = "Bitte PIN eingeben"; return }
                body.put("pin", pin)
            }
        } else {
            val user = usernameInput.text.toString().trim()
            val pin = pinInput.text.toString()
            if (user.isEmpty()) { error.text = "Bitte Nutzernamen eingeben"; return }
            if (pin.length < 4) { error.text = "Bitte PIN eingeben"; return }
            body.put("method", "username").put("username", user).put("pin", pin)
        }
        busy = true
        error.text = ""
        render()
        Thread {
            val result = runCatching { LoginSession.login(activity, body) }
            activity.runOnUiThread {
                busy = false
                result.onSuccess {
                    hideKeyboard()
                    pendingCard = null
                    usernameInput.setText("")
                    pinInput.setText("")
                    visibility = View.GONE
                    stopNfc()
                    onLoggedIn()
                }.onFailure { e ->
                    pinInput.setText("")
                    error.text = when (e) {
                        is ApiException -> e.message
                        is IOException -> "Server nicht erreichbar. Bitte später erneut versuchen."
                        else -> "Anmeldung fehlgeschlagen"
                    }
                    // Unbekannter Ausweis: zurück zum Kartenlesen
                    if (mode == Mode.CARD && (e as? ApiException)?.code in setOf(401, 403) && e.message?.contains("PIN") != true) pendingCard = null
                    render()
                }
            }
        }.start()
    }

    private fun showKeyboard(v: View) {
        v.post { activity.getSystemService(InputMethodManager::class.java)?.showSoftInput(v, InputMethodManager.SHOW_IMPLICIT) }
    }

    private fun hideKeyboard() {
        activity.getSystemService(InputMethodManager::class.java)?.hideSoftInputFromWindow(windowToken ?: return, 0)
    }
}
