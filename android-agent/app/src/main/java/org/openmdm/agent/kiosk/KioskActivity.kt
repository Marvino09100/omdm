package org.openmdm.agent.kiosk

import android.annotation.SuppressLint
import android.app.Activity
import android.app.ActivityManager
import android.app.AlertDialog
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.drawable.Drawable
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.RippleDrawable
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.text.InputType
import android.text.TextUtils
import android.util.TypedValue
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.WindowInsets
import android.view.WindowInsetsController
import android.widget.Button
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextClock
import android.widget.TextView
import android.widget.Toast
import org.openmdm.agent.Prefs
import org.openmdm.agent.appearance.BackgroundView
import org.openmdm.agent.appearance.Look
import org.openmdm.agent.appearance.MediaCache
import org.openmdm.agent.login.LoginPanel
import org.openmdm.agent.login.LoginSession
import org.openmdm.agent.lost.LostMode
import org.openmdm.agent.service.MdmService

/** Kiosk-Launcher: zeigt nur freigegebene Apps bzw. startet die Einzel-App dauerhaft. Gestaltung laut Richtlinie. */
class KioskActivity : Activity() {

    private data class Entry(val pkg: String, val label: String, val icon: Drawable, val launch: Intent)

    private val handler = Handler(Looper.getMainLooper())
    private lateinit var root: FrameLayout
    private lateinit var background: BackgroundView
    private lateinit var logo: ImageView
    private lateinit var title: TextView
    private lateinit var userLabel: TextView
    private lateinit var logoutButton: Button
    private lateinit var compactClock: TextClock
    private lateinit var hero: LinearLayout
    private lateinit var bigClock: TextClock
    private lateinit var dateLine: TextClock
    private lateinit var greeting: TextView
    private lateinit var info: TextView
    private lateinit var appArea: FrameLayout
    private lateinit var appScroll: ScrollView
    private lateinit var subline: TextView
    private lateinit var apps: LinearLayout
    private lateinit var caption: TextView
    private lateinit var loginPanel: LoginPanel
    private var entries = listOf<Entry>()
    private var cornerTaps = 0
    private var lastCornerTap = 0L
    private var pinDialogOpen = false

    private val receiver = object : BroadcastReceiver() {
        override fun onReceive(c: Context, i: Intent) {
            when (i.action) {
                KioskManager.ACTION_EXIT -> leave()
                KioskManager.ACTION_REFRESH -> { applyLook(); refresh() }
            }
        }
    }

    private fun dp(v: Int) = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v.toFloat(), resources.displayMetrics).toInt()
    private fun dpf(v: Int) = dp(v).toFloat()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        root = FrameLayout(this)
        background = BackgroundView(this)
        root.addView(background, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))

        val column = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(40), dp(28), dp(40), dp(20))
        }

        // ---- Kopfzeile: Logo, Titel, angemeldete Person, Abmelden, kleine Uhr ----
        val header = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL; minimumHeight = dp(52) }
        logo = ImageView(this).apply { adjustViewBounds = true; scaleType = ImageView.ScaleType.FIT_CENTER; visibility = View.GONE }
        header.addView(logo, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(44)).apply { marginEnd = dp(16) })
        title = TextView(this).apply { textSize = 26f; maxLines = 1; ellipsize = TextUtils.TruncateAt.END }
        header.addView(title, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        userLabel = TextView(this).apply { textSize = 17f; setPadding(dp(16), 0, dp(14), 0); visibility = View.GONE; maxLines = 1 }
        header.addView(userLabel)
        logoutButton = Button(this).apply {
            text = "Abmelden"; isAllCaps = false; textSize = 16f; setTextColor(Color.WHITE); visibility = View.GONE
            setPadding(dp(20), 0, dp(20), 0); stateListAnimator = null
            setOnClickListener { LoginSession.logout(this@KioskActivity, "Abgemeldet") }
        }
        header.addView(logoutButton, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(46)))
        compactClock = TextClock(this).apply { textSize = 26f; format24Hour = "HH:mm"; format12Hour = "HH:mm"; setPadding(dp(22), 0, 0, 0) }
        header.addView(compactClock)
        column.addView(header)

        // ---- Große Uhr mit Datum und Begrüßung ----
        hero = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; gravity = Gravity.CENTER_HORIZONTAL; setPadding(0, dp(12), 0, dp(4)) }
        bigClock = TextClock(this).apply { format24Hour = "HH:mm"; format12Hour = "HH:mm"; textSize = 92f; includeFontPadding = false; gravity = Gravity.CENTER }
        dateLine = TextClock(this).apply { format24Hour = "EEEE, d. MMMM"; format12Hour = "EEEE, d. MMMM"; textSize = 20f; gravity = Gravity.CENTER; setPadding(0, dp(4), 0, 0) }
        greeting = TextView(this).apply { textSize = 20f; gravity = Gravity.CENTER; setPadding(0, dp(8), 0, 0) }
        hero.addView(bigClock); hero.addView(dateLine); hero.addView(greeting)
        column.addView(hero)
        subline = TextView(this).apply { textSize = 18f; setPadding(0, dp(6), 0, 0); visibility = View.GONE }
        column.addView(subline)

        info = TextView(this).apply { textSize = 18f; gravity = Gravity.CENTER; visibility = View.GONE }
        column.addView(info, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))

        // ---- Apps (Raster oder Liste), vertikal zentriert, scrollbar bei vielen Apps ----
        appArea = FrameLayout(this)
        appScroll = ScrollView(this).apply { isVerticalScrollBarEnabled = false; overScrollMode = View.OVER_SCROLL_NEVER }
        apps = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(0, dp(16), 0, dp(16)) }
        appScroll.addView(apps, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        // Wenige Apps: mittig; viele Apps: ScrollView füllt die Fläche und scrollt
        appArea.addView(appScroll, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER_VERTICAL))
        column.addView(appArea, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
        root.addView(column)

        caption = TextView(this).apply {
            textSize = 12f; setTextColor(Color.argb(220, 255, 255, 255)); setShadowLayer(4f, 0f, 1f, Color.argb(180, 0, 0, 0))
            gravity = Gravity.END; maxLines = 2; ellipsize = TextUtils.TruncateAt.END; visibility = View.GONE
        }
        root.addView(caption, FrameLayout.LayoutParams((resources.displayMetrics.widthPixels * 0.6).toInt(), ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM or Gravity.END).apply {
            setMargins(0, 0, dp(18), dp(10))
        })

        loginPanel = LoginPanel(this) { refresh() }
        root.addView(loginPanel, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))

        // Unsichtbare Ecke oben links: 5× tippen öffnet die PIN-Abfrage zum Verlassen
        val corner = View(this).apply { setOnClickListener { onCornerTap() } }
        root.addView(corner, FrameLayout.LayoutParams(dp(90), dp(90), Gravity.TOP or Gravity.START))
        setContentView(root)

        registerReceiver(receiver, IntentFilter().apply {
            addAction(KioskManager.ACTION_EXIT)
            addAction(KioskManager.ACTION_REFRESH)
        })
    }

    override fun onDestroy() {
        unregisterReceiver(receiver)
        handler.removeCallbacksAndMessages(null)
        super.onDestroy()
    }

    override fun onResume() {
        super.onResume()
        if (Prefs(this).lostMode) { LostMode.show(this); return }
        if (!KioskManager.shouldBeActive(this)) { leave(); return }
        val am = getSystemService(ActivityManager::class.java)
        if (am.lockTaskModeState == ActivityManager.LOCK_TASK_MODE_NONE) {
            runCatching { startLockTask() }.onFailure { Toast.makeText(this, "Kiosk-Modus nicht möglich: ${it.message}", Toast.LENGTH_LONG).show() }
        }
        applyUiMode()
        applyLook()
        refresh()
    }

    override fun onPause() {
        loginPanel.onPause()
        super.onPause()
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() { /* Zurück-Taste im Kiosk ohne Funktion */ }

    private fun cfg() = KioskManager.config(this)

    private fun applyUiMode() {
        val c = cfg() ?: return
        val hide = !c.optBoolean("showStatusBar")
        if (android.os.Build.VERSION.SDK_INT >= 30) {
            window.insetsController?.let {
                if (hide) {
                    it.hide(WindowInsets.Type.statusBars() or WindowInsets.Type.navigationBars())
                    it.systemBarsBehavior = WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                } else it.show(WindowInsets.Type.statusBars())
            }
        } else {
            @Suppress("DEPRECATION")
            window.decorView.systemUiVisibility = if (hide)
                View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY or View.SYSTEM_UI_FLAG_FULLSCREEN or View.SYSTEM_UI_FLAG_HIDE_NAVIGATION or View.SYSTEM_UI_FLAG_LAYOUT_STABLE
            else View.SYSTEM_UI_FLAG_LAYOUT_STABLE
        }
    }

    /** Farben, Schrift, Hintergrund, Uhr und Logo aus der Richtlinie übernehmen. */
    private fun applyLook() {
        val look = Look.current(this)
        background.setBackground(look.background)
        val tf = look.typeface()
        for (t in listOf(title, userLabel, greeting, info)) { t.typeface = tf }
        title.setTextColor(look.fg)
        userLabel.setTextColor(look.sub)
        greeting.setTextColor(look.fg)
        info.setTextColor(look.sub)
        compactClock.setTextColor(look.fg); compactClock.typeface = tf
        bigClock.setTextColor(look.fg); bigClock.typeface = look.clockTypeface()
        dateLine.setTextColor(look.sub); dateLine.typeface = tf
        if (look.lightText && look.background.isPhoto) {
            for (t in listOf(title, bigClock, dateLine, greeting, compactClock)) t.setShadowLayer(8f, 0f, 2f, Color.argb(110, 0, 0, 0))
        } else for (t in listOf(title, bigClock, dateLine, greeting, compactClock)) t.setShadowLayer(0f, 0f, 0f, 0)

        logoutButton.background = RippleDrawable(ColorStateList.valueOf(Color.argb(60, 255, 255, 255)),
            GradientDrawable().apply { cornerRadius = dpf(maxOf(10, look.cornerRadius / 2 + 4)); setColor(look.accent) }, null)

        hero.visibility = if (look.clock == "large") View.VISIBLE else View.GONE
        dateLine.visibility = if (look.showDate) View.VISIBLE else View.GONE
        greeting.text = look.greeting
        greeting.visibility = if (look.greeting.isNotEmpty() && look.clock == "large") View.VISIBLE else View.GONE
        compactClock.visibility = if (look.clock == "compact") View.VISIBLE else View.GONE
        // Ohne große Uhr: Begrüßung (und bei kompakter Uhr das Datum) als Zeile unter der Kopfzeile
        val dateText = if (look.showDate && look.clock == "compact")
            java.text.SimpleDateFormat("EEEE, d. MMMM", java.util.Locale.getDefault()).format(java.util.Date()) else ""
        subline.text = listOf(look.greeting, dateText).filter { it.isNotEmpty() }.joinToString(" · ")
        subline.visibility = if (look.clock != "large" && subline.text.isNotEmpty()) View.VISIBLE else View.GONE
        subline.setTextColor(look.sub); subline.typeface = tf

        val logoBmp = look.logoImageId.takeIf { it.isNotEmpty() }?.let { MediaCache.bitmap(this, it, dp(400), dp(120)) }
        logo.setImageBitmap(logoBmp)
        logo.visibility = if (logoBmp != null) View.VISIBLE else View.GONE

        val bg = look.background
        caption.text = bg.caption
        caption.visibility = if (bg.type == "daily" && bg.showCaption && bg.caption.isNotEmpty()) View.VISIBLE else View.GONE
        loginPanel.applyLook(look)
    }

    private fun refresh() {
        loginPanel.update()
        val session = LoginSession.current(this)
        userLabel.visibility = if (session != null) View.VISIBLE else View.GONE
        logoutButton.visibility = userLabel.visibility
        userLabel.text = session?.let { if (it.groupName != null) "${it.displayName} · ${it.groupName}" else it.displayName } ?: ""
        if (LoginSession.required(this)) { handler.removeCallbacksAndMessages(null); return }
        val c = cfg() ?: return
        val pm = packageManager
        entries = KioskManager.allowedPackages(this).filter { it != packageName }.mapNotNull { pkg ->
            val launch = pm.getLaunchIntentForPackage(pkg) ?: return@mapNotNull null
            val ai = runCatching { pm.getApplicationInfo(pkg, 0) }.getOrNull() ?: return@mapNotNull null
            Entry(pkg, ai.loadLabel(pm).toString(), ai.loadIcon(pm), launch)
        }
        val single = c.optBoolean("enabled") && c.optString("mode") == "single"
        title.text = if (single) "" else if (c.optBoolean("enabled")) c.optString("title", "Kiosk") else ""

        handler.removeCallbacksAndMessages(null)
        if (entries.isEmpty()) {
            info.visibility = View.VISIBLE
            appArea.visibility = View.GONE
            info.text = when {
                KioskManager.allowedPackages(this).isNotEmpty() -> "Apps werden eingerichtet …"
                session != null -> "Für Sie sind auf diesem Gerät keine Apps freigegeben"
                else -> "Keine Apps freigegeben"
            }
        } else if (single) {
            info.visibility = View.VISIBLE
            appArea.visibility = View.GONE
            info.text = "${entries[0].label} wird gestartet …"
            // Kurze Verzögerung: verhindert Endlosschleifen bei abstürzenden Apps und erlaubt den PIN-Zugang
            handler.postDelayed({ if (!pinDialogOpen && hasWindowFocus()) launch(entries[0]) }, 1500)
        } else {
            info.visibility = View.GONE
            appArea.visibility = View.VISIBLE
            buildApps(Look.current(this), c.optInt("columns", 4).coerceIn(2, 8))
        }
    }

    // ---------- App-Darstellung ----------
    private fun buildApps(look: Look, columns: Int) {
        apps.removeAllViews()
        val list = look.layout == "list"
        val cols = if (list) (if (resources.configuration.screenWidthDp >= 900) 3 else 2) else columns
        val gap = if (look.iconStyle == "plain") dp(8) else dp(14)
        entries.chunked(cols).forEach { rowEntries ->
            val row = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
            for (i in 0 until cols) {
                val e = rowEntries.getOrNull(i)
                val cell: View = if (e == null) View(this) else if (list) listItem(e, look) else gridItem(e, look)
                row.addView(cell, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply {
                    marginStart = gap / 2; marginEnd = gap / 2
                })
            }
            apps.addView(row, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { bottomMargin = gap })
        }
    }

    private fun tileBackground(look: Look): Drawable {
        val r = dpf(look.cornerRadius)
        val shape = GradientDrawable().apply { cornerRadius = r }
        when (look.iconStyle) {
            "solid" -> shape.setColor(if (look.lightText) Color.argb(240, 255, 255, 255) else Color.argb(225, 15, 23, 42))
            "outline" -> { shape.setColor(Color.TRANSPARENT); shape.setStroke(dp(2), if (look.lightText) Color.argb(140, 255, 255, 255) else Color.argb(100, 15, 23, 42)) }
            "plain" -> shape.setColor(Color.TRANSPARENT)
            else -> {
                shape.setColor(if (look.lightText) Color.argb(38, 255, 255, 255) else Color.argb(140, 255, 255, 255))
                shape.setStroke(dp(1), if (look.lightText) Color.argb(46, 255, 255, 255) else Color.argb(20, 15, 23, 42))
            }
        }
        val mask = GradientDrawable().apply { cornerRadius = r; setColor(Color.WHITE) }
        return RippleDrawable(ColorStateList.valueOf(if (look.lightText) Color.argb(70, 255, 255, 255) else Color.argb(40, 0, 0, 0)), shape, mask)
    }

    private fun labelColor(look: Look) = if (look.iconStyle == "solid") (if (look.lightText) Color.parseColor("#0F172A") else Color.WHITE) else look.fg

    private fun gridItem(e: Entry, look: Look): View = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        gravity = Gravity.CENTER_HORIZONTAL
        val pad = if (look.iconStyle == "plain") dp(6) else dp(16)
        setPadding(dp(8), pad, dp(8), pad)
        background = tileBackground(look)
        if (look.iconStyle == "solid") elevation = dpf(3)
        addView(ImageView(context).apply { setImageDrawable(e.icon) }, LinearLayout.LayoutParams(dp(look.iconDp), dp(look.iconDp)))
        if (look.showLabels) addView(TextView(context).apply {
            text = e.label; setTextColor(labelColor(look)); textSize = look.labelSp; gravity = Gravity.CENTER
            typeface = look.typeface(); maxLines = 2; ellipsize = TextUtils.TruncateAt.END; setPadding(0, dp(10), 0, 0)
            if (look.iconStyle == "plain" && look.lightText) setShadowLayer(6f, 0f, 1f, Color.argb(160, 0, 0, 0))
        })
        contentDescription = e.label
        attachPress(this) { launch(e) }
    }

    private fun listItem(e: Entry, look: Look): View = LinearLayout(this).apply {
        orientation = LinearLayout.HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
        setPadding(dp(16), dp(12), dp(16), dp(12))
        background = tileBackground(look)
        if (look.iconStyle == "solid") elevation = dpf(3)
        val size = (look.iconDp * 0.8).toInt()
        addView(ImageView(context).apply { setImageDrawable(e.icon) }, LinearLayout.LayoutParams(dp(size), dp(size)))
        addView(TextView(context).apply {
            text = e.label; setTextColor(labelColor(look)); textSize = look.labelSp + 3; typeface = look.typeface()
            maxLines = 1; ellipsize = TextUtils.TruncateAt.END; setPadding(dp(16), 0, 0, 0)
        }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        contentDescription = e.label
        attachPress(this) { launch(e) }
    }

    /** Antippen: leicht verkleinern (fühlt sich „gedrückt“ an) und App starten. */
    @SuppressLint("ClickableViewAccessibility")
    private fun attachPress(v: View, onClick: () -> Unit) {
        v.isClickable = true
        v.setOnClickListener { onClick() }
        v.setOnTouchListener { view, ev ->
            when (ev.actionMasked) {
                MotionEvent.ACTION_DOWN -> view.animate().scaleX(0.95f).scaleY(0.95f).setDuration(90).start()
                MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> view.animate().scaleX(1f).scaleY(1f).setDuration(140).start()
            }
            false
        }
    }

    private fun launch(e: Entry) {
        runCatching { startActivity(e.launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
            .onFailure { Toast.makeText(this, "${e.label} kann nicht gestartet werden", Toast.LENGTH_SHORT).show() }
    }

    private fun onCornerTap() {
        val now = System.currentTimeMillis()
        cornerTaps = if (now - lastCornerTap < 800) cornerTaps + 1 else 1
        lastCornerTap = now
        if (cornerTaps >= 5) { cornerTaps = 0; askPin() }
    }

    private fun askPin() {
        val pin = cfg()?.optString("exitPin").orEmpty()
        if (pin.isEmpty()) { Toast.makeText(this, "Verlassen nur über die Verwaltung möglich", Toast.LENGTH_SHORT).show(); return }
        handler.removeCallbacksAndMessages(null)
        pinDialogOpen = true
        val input = EditText(this).apply {
            inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_VARIATION_PASSWORD
            hint = "PIN"
        }
        AlertDialog.Builder(this)
            .setTitle("Kiosk-Modus verlassen")
            .setView(FrameLayout(this).apply { setPadding(dp(24), dp(8), dp(24), 0); addView(input) })
            .setPositiveButton("OK") { _, _ ->
                if (input.text.toString() == pin) {
                    Prefs(this).kioskSuspended = true
                    MdmService.instance?.reportEvent("warn", "Kiosk-Modus am Gerät per PIN verlassen")
                    KioskManager.disable(this)
                } else Toast.makeText(this, "Falsche PIN", Toast.LENGTH_SHORT).show()
            }
            .setNegativeButton("Abbrechen", null)
            .setOnDismissListener { pinDialogOpen = false; if (KioskManager.shouldBeActive(this)) refresh() }
            .show()
    }

    private fun leave() {
        runCatching { stopLockTask() }
        finish()
    }

}
