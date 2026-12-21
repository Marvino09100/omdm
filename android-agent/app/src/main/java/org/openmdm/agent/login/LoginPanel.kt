package org.openmdm.agent.login

import android.animation.AnimatorSet
import android.animation.ObjectAnimator
import android.animation.ValueAnimator
import android.app.Activity
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.RippleDrawable
import android.nfc.NfcAdapter
import android.nfc.Tag
import android.text.InputType
import android.text.TextUtils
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
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.ScrollView
import android.widget.TextClock
import android.widget.TextView
import org.json.JSONObject
import org.openmdm.agent.R
import org.openmdm.agent.appearance.BackgroundView
import org.openmdm.agent.appearance.Look
import org.openmdm.agent.appearance.MediaCache
import org.openmdm.agent.net.ApiException
import java.io.IOException

/**
 * Anmeldebildschirm des Login-Modus als Ebene über dem Kiosk-Launcher.
 * Ausweis: NFC-Lesemodus liefert die Karten-UID (Hex). Alternativ Nutzername + PIN.
 * Gestaltung (Hintergrund, Karte, Position, Ziffernfeld) laut Richtlinie.
 */
class LoginPanel(private val activity: Activity, private val onLoggedIn: () -> Unit) : FrameLayout(activity) {

    private enum class Mode { CARD, USERNAME }

    private val nfc: NfcAdapter? = NfcAdapter.getDefaultAdapter(activity)
    private var mode = Mode.CARD
    private var pendingCard: String? = null
    private var busy = false
    private var nfcOn = false
    private var look = Look.current(activity)
    private val pin = StringBuilder()

    private val background = BackgroundView(activity)
    private val caption = TextView(activity)
    private val center = FrameLayout(activity)
    private val card = LinearLayout(activity)
    private val logo = ImageView(activity)
    private val clock = TextClock(activity)
    private val date = TextClock(activity)
    private val title = TextView(activity)
    private val message = TextView(activity)
    private val tabs = LinearLayout(activity)
    private val tabCard = tabButton("Ausweis") { switchMode(Mode.CARD) }
    private val tabUser = tabButton("Nutzername") { switchMode(Mode.USERNAME) }
    private val cardArea = LinearLayout(activity)
    private val nfcIcon = ImageView(activity)
    private val nfcRing = FrameLayout(activity)
    private val pulse = View(activity)
    private val cardHint = TextView(activity)
    private val usernameInput = EditText(activity)
    private val pinInput = EditText(activity)
    private val pinDots = TextView(activity)
    private val pad = LinearLayout(activity)
    private val loginButton = Button(activity)
    private val cancelButton = Button(activity)
    private val buttons = LinearLayout(activity)
    private val error = TextView(activity)
    private val progress = ProgressBar(activity)
    private var pulseAnim: AnimatorSet? = null

    private fun dp(v: Int) = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v.toFloat(), resources.displayMetrics).toInt()
    private fun dpf(v: Int) = dp(v).toFloat()

    init {
        isClickable = true // Berührungen nicht an den Launcher darunter durchreichen
        visibility = View.GONE
        addView(background, LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))

        card.orientation = LinearLayout.VERTICAL
        card.setPadding(dp(32), dp(28), dp(32), dp(28))
        card.elevation = dpf(12)

        card.addView(logo.apply { adjustViewBounds = true; scaleType = ImageView.ScaleType.FIT_CENTER; visibility = View.GONE },
            LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(52)).apply { bottomMargin = dp(12) })
        card.addView(clock.apply { format24Hour = "HH:mm"; format12Hour = "HH:mm"; textSize = 58f; gravity = Gravity.CENTER; includeFontPadding = false })
        card.addView(date.apply { format24Hour = "EEEE, d. MMMM"; format12Hour = "EEEE, d. MMMM"; textSize = 17f; gravity = Gravity.CENTER; setPadding(0, dp(4), 0, 0) })
        card.addView(title.apply { textSize = 24f; gravity = Gravity.CENTER; setPadding(0, dp(18), 0, dp(2)) })
        card.addView(message.apply { textSize = 15.5f; gravity = Gravity.CENTER; setPadding(0, dp(2), 0, 0) })

        tabs.orientation = LinearLayout.HORIZONTAL
        tabs.setPadding(dp(4), dp(4), dp(4), dp(4))
        tabs.addView(tabCard, LinearLayout.LayoutParams(0, dp(44), 1f).apply { marginEnd = dp(3) })
        tabs.addView(tabUser, LinearLayout.LayoutParams(0, dp(44), 1f).apply { marginStart = dp(3) })
        card.addView(tabs, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = dp(18) })

        // Ausweisbereich: kontaktlos-Symbol mit pulsierendem Ring
        cardArea.orientation = LinearLayout.VERTICAL
        cardArea.gravity = Gravity.CENTER_HORIZONTAL
        cardArea.setPadding(dp(12), dp(22), dp(12), dp(22))
        nfcRing.addView(pulse, LayoutParams(dp(96), dp(96), Gravity.CENTER))
        nfcRing.addView(nfcIcon.apply { setImageResource(R.drawable.ic_nfc); scaleType = ImageView.ScaleType.CENTER_INSIDE; setPadding(dp(20), dp(20), dp(20), dp(20)) },
            LayoutParams(dp(96), dp(96), Gravity.CENTER))
        cardArea.addView(nfcRing, LinearLayout.LayoutParams(dp(130), dp(130)))
        cardArea.addView(cardHint.apply { textSize = 18f; gravity = Gravity.CENTER; setPadding(0, dp(8), 0, 0) })
        card.addView(cardArea, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = dp(16) })

        card.addView(usernameInput.apply {
            hint = "Nutzername"
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS or InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD
            imeOptions = EditorInfo.IME_ACTION_DONE
            setOnEditorActionListener { _, action, _ -> if (action == EditorInfo.IME_ACTION_DONE) { hideKeyboard(); if (!look.pinPad) pinInput.requestFocus(); true } else false }
        }, field())
        card.addView(pinInput.apply {
            hint = "PIN"
            inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_VARIATION_PASSWORD
            imeOptions = EditorInfo.IME_ACTION_DONE
            setOnEditorActionListener { _, action, ev ->
                if (action == EditorInfo.IME_ACTION_DONE || ev?.keyCode == KeyEvent.KEYCODE_ENTER) { submit(); true } else false
            }
        }, field())

        // Ziffernfeld (statt Bildschirmtastatur)
        card.addView(pinDots.apply { textSize = 26f; gravity = Gravity.CENTER; letterSpacing = 0.3f; setPadding(0, dp(14), 0, dp(4)) })
        pad.orientation = LinearLayout.VERTICAL
        listOf(listOf("1", "2", "3"), listOf("4", "5", "6"), listOf("7", "8", "9"), listOf("", "0", "⌫")).forEach { row ->
            val r = LinearLayout(activity).apply { orientation = LinearLayout.HORIZONTAL }
            row.forEach { k ->
                r.addView(padKey(k), LinearLayout.LayoutParams(0, dp(58), 1f).apply { setMargins(dp(5), dp(5), dp(5), dp(5)) })
            }
            pad.addView(r)
        }
        card.addView(pad, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = dp(4) })

        card.addView(error.apply { visibility = View.GONE; setTextColor(Color.parseColor("#F87171")); textSize = 15.5f; gravity = Gravity.CENTER; setPadding(0, dp(10), 0, 0) })
        card.addView(progress.apply { visibility = View.GONE }, LinearLayout.LayoutParams(dp(36), dp(36)).apply { gravity = Gravity.CENTER_HORIZONTAL; topMargin = dp(6) })

        buttons.orientation = LinearLayout.HORIZONTAL
        buttons.addView(cancelButton.apply {
            text = "Abbrechen"; isAllCaps = false; textSize = 17f; stateListAnimator = null; setOnClickListener { reset() }
        }, LinearLayout.LayoutParams(0, dp(54), 1f).apply { marginEnd = dp(6) })
        buttons.addView(loginButton.apply {
            text = "Anmelden"; isAllCaps = false; textSize = 17f; setTextColor(Color.WHITE); stateListAnimator = null; setOnClickListener { submit() }
        }, LinearLayout.LayoutParams(0, dp(54), 1f).apply { marginStart = dp(6) })
        card.addView(buttons, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = dp(14) })

        val scroll = ScrollView(activity).apply { isFillViewport = true; isVerticalScrollBarEnabled = false }
        scroll.addView(center, LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        center.setPadding(dp(16), dp(24), dp(16), dp(24))
        center.addView(card)
        addView(scroll, LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))

        addView(caption.apply {
            textSize = 12f; setTextColor(Color.argb(220, 255, 255, 255)); setShadowLayer(4f, 0f, 1f, Color.argb(180, 0, 0, 0))
            gravity = Gravity.END; maxLines = 2; ellipsize = TextUtils.TruncateAt.END; visibility = View.GONE
        }, LayoutParams((resources.displayMetrics.widthPixels * 0.6).toInt(), ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM or Gravity.END).apply {
            setMargins(0, 0, dp(18), dp(10))
        })
        applyLook(look)
    }

    // ---------- Gestaltung ----------
    fun applyLook(l: Look) {
        look = l
        background.setBackground(l.loginBackground)
        val bg = l.loginBackground
        caption.text = bg.caption
        caption.visibility = if (bg.type == "daily" && bg.showCaption && bg.caption.isNotEmpty()) View.VISIBLE else View.GONE

        val dark = l.lightText
        val radius = dpf(maxOf(16, l.cornerRadius + 8))
        card.background = GradientDrawable().apply {
            cornerRadius = radius
            if (l.loginCard == "solid") setColor(if (dark) Color.parseColor("#0F172A") else Color.WHITE)
            else {
                setColor(if (dark) Color.argb(185, 15, 23, 42) else Color.argb(200, 255, 255, 255))
                setStroke(dp(1), if (dark) Color.argb(50, 255, 255, 255) else Color.argb(30, 15, 23, 42))
            }
        }
        val width = dp(440).coerceAtMost(resources.displayMetrics.widthPixels - dp(32))
        val gravity = when (l.loginPosition) { "left" -> Gravity.START; "right" -> Gravity.END; else -> Gravity.CENTER_HORIZONTAL } or Gravity.CENTER_VERTICAL
        val side = if (l.loginPosition == "center") 0 else dp(56)
        card.layoutParams = LayoutParams(width, ViewGroup.LayoutParams.WRAP_CONTENT, gravity).apply { marginStart = side; marginEnd = side }

        val tf = l.typeface()
        val fg = l.fg; val sub = l.sub
        clock.setTextColor(fg); clock.typeface = l.clockTypeface()
        date.setTextColor(sub); date.typeface = tf
        date.visibility = if (l.showDate) View.VISIBLE else View.GONE
        clock.visibility = if (l.clock == "none") View.GONE else View.VISIBLE
        title.setTextColor(fg); title.typeface = Typeface.create(tf, Typeface.BOLD)
        message.setTextColor(sub); message.typeface = tf
        message.text = l.loginMessage
        message.visibility = if (l.loginMessage.isNotEmpty()) View.VISIBLE else View.GONE
        cardHint.setTextColor(fg); cardHint.typeface = tf
        pinDots.setTextColor(fg)

        tabs.background = GradientDrawable().apply { cornerRadius = dpf(14); setColor(if (dark) Color.argb(40, 255, 255, 255) else Color.argb(18, 15, 23, 42)) }
        cardArea.background = GradientDrawable().apply {
            cornerRadius = dpf(20); setColor(if (dark) Color.argb(22, 255, 255, 255) else Color.argb(12, 15, 23, 42))
            setStroke(dp(2), if (dark) Color.argb(45, 255, 255, 255) else Color.argb(30, 15, 23, 42), dpf(8), dpf(6))
        }
        nfcIcon.imageTintList = ColorStateList.valueOf(l.accent)
        nfcIcon.background = GradientDrawable().apply { shape = GradientDrawable.OVAL; setColor(Color.argb(if (dark) 40 else 25, Color.red(l.accent), Color.green(l.accent), Color.blue(l.accent))); setStroke(dp(3), l.accent) }
        pulse.background = GradientDrawable().apply { shape = GradientDrawable.OVAL; setColor(l.accent) }

        for (e in listOf(usernameInput, pinInput)) styleInput(e)
        for (i in 0 until pad.childCount) {
            val row = pad.getChildAt(i) as LinearLayout
            for (j in 0 until row.childCount) styleKey(row.getChildAt(j) as Button)
        }
        loginButton.background = ripple(l.accent, dpf(14))
        cancelButton.background = ripple(if (dark) Color.argb(50, 255, 255, 255) else Color.argb(22, 15, 23, 42), dpf(14))
        cancelButton.setTextColor(fg)

        val logoBmp = l.logoImageId.takeIf { it.isNotEmpty() }?.let { MediaCache.bitmap(activity, it, dp(400), dp(120)) }
        logo.setImageBitmap(logoBmp)
        logo.visibility = if (logoBmp != null) View.VISIBLE else View.GONE
        if (visibility == View.VISIBLE) render()
    }

    private fun ripple(color: Int, radius: Float) = RippleDrawable(
        ColorStateList.valueOf(Color.argb(70, 255, 255, 255)),
        GradientDrawable().apply { cornerRadius = radius; setColor(color) },
        GradientDrawable().apply { cornerRadius = radius; setColor(Color.WHITE) },
    )

    private fun styleInput(e: EditText) {
        val dark = look.lightText
        e.textSize = 20f
        e.typeface = look.typeface()
        e.setTextColor(look.fg)
        e.setHintTextColor(if (dark) Color.argb(120, 255, 255, 255) else Color.argb(120, 15, 23, 42))
        e.setPadding(dp(16), 0, dp(16), 0)
        e.isSingleLine = true
        e.background = GradientDrawable().apply {
            cornerRadius = dpf(14); setColor(if (dark) Color.argb(60, 0, 0, 0) else Color.argb(200, 255, 255, 255))
            setStroke(dp(1), if (dark) Color.argb(60, 255, 255, 255) else Color.argb(40, 15, 23, 42))
        }
    }

    private fun padKey(k: String) = Button(activity).apply {
        text = k; isAllCaps = false; textSize = 24f; stateListAnimator = null
        visibility = if (k.isEmpty()) View.INVISIBLE else View.VISIBLE
        contentDescription = if (k == "⌫") "Löschen" else k
        setOnClickListener { onKey(k) }
        if (k == "⌫") setOnLongClickListener { pin.setLength(0); renderPin(); true }
    }

    private fun styleKey(b: Button) {
        val dark = look.lightText
        b.setTextColor(look.fg)
        b.typeface = look.typeface()
        b.background = ripple(if (dark) Color.argb(34, 255, 255, 255) else Color.argb(16, 15, 23, 42), dpf(16))
    }

    private fun onKey(k: String) {
        if (busy) return
        when (k) {
            "⌫" -> if (pin.isNotEmpty()) pin.setLength(pin.length - 1)
            "" -> return
            else -> if (pin.length < 12) pin.append(k)
        }
        error.text = ""; error.visibility = View.GONE
        renderPin()
    }

    private fun renderPin() {
        pinDots.text = if (pin.isEmpty()) "PIN eingeben" else "●".repeat(pin.length)
        pinDots.textSize = if (pin.isEmpty()) 17f else 26f
        pinDots.letterSpacing = if (pin.isEmpty()) 0f else 0.3f
        pinDots.setTextColor(if (pin.isEmpty()) look.sub else look.fg)
    }

    private fun pinValue(): String = if (look.pinPad) pin.toString() else pinInput.text.toString()
    private fun clearPin() { pin.setLength(0); pinInput.setText(""); renderPin() }

    private fun field() = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(56)).apply { topMargin = dp(12) }

    private fun tabButton(label: String, onClick: () -> Unit) = Button(activity).apply {
        text = label; isAllCaps = false; textSize = 16f; stateListAnimator = null; setOnClickListener { onClick() }
    }

    private fun cfg(): JSONObject = LoginSession.config(activity) ?: JSONObject()
    /** Ausweis nur anbieten, wenn erlaubt – und wenn das Gerät überhaupt NFC hat (sofern Nutzername möglich ist). */
    private fun allowCard() = cfg().optBoolean("allowCard", true) && (nfc != null || !cfg().optBoolean("allowUsername", true))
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
            stopPulse()
            hideKeyboard()
        }
    }

    fun onPause() { stopNfc(); stopPulse() }

    private fun reset() {
        pendingCard = null
        usernameInput.setText("")
        clearPin()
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
        clearPin()
        render()
        if (m == Mode.USERNAME) { usernameInput.requestFocus(); showKeyboard(usernameInput) } else hideKeyboard()
    }

    private fun render() {
        title.text = cfg().optString("title").ifEmpty { "Anmeldung" }
        tabs.visibility = if (allowCard() && allowUsername()) View.VISIBLE else View.GONE
        highlight(tabCard, mode == Mode.CARD)
        highlight(tabUser, mode == Mode.USERNAME)

        val cardMode = mode == Mode.CARD
        val needPin = !cardMode || pinWithCard()
        val waitingForCard = cardMode && pendingCard == null
        cardArea.visibility = if (cardMode) View.VISIBLE else View.GONE
        cardHint.text = when {
            !allowCard() && !allowUsername() -> "Anmeldung ist in der Richtlinie nicht freigegeben"
            nfc == null -> "Dieses Gerät hat keinen NFC-Leser.\nBitte mit Nutzername anmelden."
            !nfc.isEnabled -> "NFC ist ausgeschaltet.\nBitte die Verwaltung informieren."
            pendingCard != null -> "Ausweis erkannt ✓"
            else -> "Ausweis an das Gerät halten"
        }
        nfcRing.visibility = if (pendingCard == null) View.VISIBLE else View.GONE
        if (waitingForCard && nfc?.isEnabled == true && visibility == View.VISIBLE) startPulse() else stopPulse()

        val showPin = (cardMode && pendingCard != null && needPin) || !cardMode
        usernameInput.visibility = if (cardMode) View.GONE else View.VISIBLE
        pinInput.visibility = if (showPin && !look.pinPad) View.VISIBLE else View.GONE
        pinDots.visibility = if (showPin && look.pinPad) View.VISIBLE else View.GONE
        pad.visibility = pinDots.visibility
        loginButton.visibility = if (showPin) View.VISIBLE else View.GONE
        cancelButton.visibility = if (cardMode && pendingCard != null) View.VISIBLE else View.GONE
        buttons.visibility = if (loginButton.visibility == View.VISIBLE || cancelButton.visibility == View.VISIBLE) View.VISIBLE else View.GONE
        progress.visibility = if (busy) View.VISIBLE else View.GONE
        error.visibility = if (error.text.isNullOrEmpty()) View.GONE else View.VISIBLE
        loginButton.isEnabled = !busy
        usernameInput.isEnabled = !busy
        pinInput.isEnabled = !busy
        renderPin()
    }

    private fun highlight(b: Button, active: Boolean) {
        b.background = if (active) GradientDrawable().apply { cornerRadius = dpf(11); setColor(look.accent) } else null
        b.setTextColor(if (active) Color.WHITE else look.sub)
        b.typeface = Typeface.create(look.typeface(), if (active) Typeface.BOLD else Typeface.NORMAL)
    }

    // ---------- Animation ----------
    private fun startPulse() {
        if (pulseAnim?.isRunning == true) return
        pulse.alpha = 0f
        val sx = ObjectAnimator.ofFloat(pulse, "scaleX", 0.9f, 1.35f)
        val sy = ObjectAnimator.ofFloat(pulse, "scaleY", 0.9f, 1.35f)
        val a = ObjectAnimator.ofFloat(pulse, "alpha", 0.35f, 0f)
        for (o in listOf(sx, sy, a)) { o.repeatCount = ValueAnimator.INFINITE; o.duration = 1600 }
        pulseAnim = AnimatorSet().apply { playTogether(sx, sy, a); start() }
    }

    private fun stopPulse() { pulseAnim?.cancel(); pulseAnim = null; pulse.alpha = 0f }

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
        if (uid.isEmpty()) { error.text = "Ausweis konnte nicht gelesen werden"; render(); return }
        mode = Mode.CARD
        pendingCard = uid
        error.text = ""
        clearPin()
        render()
        if (pinWithCard()) { if (!look.pinPad) { pinInput.requestFocus(); showKeyboard(pinInput) } } else submit()
    }

    // ---------- Anmeldung ----------
    private fun submit() {
        if (busy) return
        val body = JSONObject()
        if (mode == Mode.CARD) {
            val c = pendingCard ?: return
            body.put("method", "card").put("cardUid", c)
            if (pinWithCard()) {
                val p = pinValue()
                if (p.length < 4) { error.text = "Bitte PIN eingeben"; render(); return }
                body.put("pin", p)
            }
        } else {
            val user = usernameInput.text.toString().trim()
            val p = pinValue()
            if (user.isEmpty()) { error.text = "Bitte Nutzernamen eingeben"; render(); return }
            if (p.length < 4) { error.text = "Bitte PIN eingeben"; render(); return }
            body.put("method", "username").put("username", user).put("pin", p)
        }
        busy = true
        error.text = ""
        hideKeyboard()
        render()
        Thread {
            val result = runCatching { LoginSession.login(activity, body) }
            activity.runOnUiThread {
                busy = false
                result.onSuccess {
                    pendingCard = null
                    usernameInput.setText("")
                    clearPin()
                    visibility = View.GONE
                    stopNfc()
                    stopPulse()
                    onLoggedIn()
                }.onFailure { e ->
                    clearPin()
                    error.text = when (e) {
                        is ApiException -> e.message
                        is IOException -> "Server nicht erreichbar. Bitte später erneut versuchen."
                        else -> "Anmeldung fehlgeschlagen"
                    }
                    // Unbekannter Ausweis: zurück zum Kartenlesen
                    if (mode == Mode.CARD && (e as? ApiException)?.code in setOf(401, 403) && e.message?.contains("PIN") != true) pendingCard = null
                    render()
                    shake()
                }
            }
        }.start()
    }

    private fun shake() {
        ObjectAnimator.ofFloat(card, "translationX", 0f, dpf(14), -dpf(12), dpf(8), -dpf(5), 0f).setDuration(380).start()
    }

    private fun showKeyboard(v: View) {
        v.post { activity.getSystemService(InputMethodManager::class.java)?.showSoftInput(v, InputMethodManager.SHOW_IMPLICIT) }
    }

    private fun hideKeyboard() {
        activity.getSystemService(InputMethodManager::class.java)?.hideSoftInputFromWindow(windowToken ?: return, 0)
    }
}
