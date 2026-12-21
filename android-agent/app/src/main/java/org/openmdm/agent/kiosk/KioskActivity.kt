package org.openmdm.agent.kiosk

import android.app.Activity
import android.app.ActivityManager
import android.app.AlertDialog
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.graphics.Color
import android.graphics.drawable.Drawable
import android.graphics.drawable.GradientDrawable
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.text.InputType
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.WindowInsets
import android.view.WindowInsetsController
import android.widget.BaseAdapter
import android.widget.Button
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.GridView
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextClock
import android.widget.TextView
import android.widget.Toast
import org.openmdm.agent.Prefs
import org.openmdm.agent.login.LoginPanel
import org.openmdm.agent.login.LoginSession
import org.openmdm.agent.lost.LostMode
import org.openmdm.agent.service.MdmService

/** Kiosk-Launcher: zeigt nur freigegebene Apps bzw. startet die Einzel-App dauerhaft. */
class KioskActivity : Activity() {

    private data class Entry(val pkg: String, val label: String, val icon: Drawable, val launch: Intent)

    private val handler = Handler(Looper.getMainLooper())
    private lateinit var grid: GridView
    private lateinit var title: TextView
    private lateinit var info: TextView
    private lateinit var root: FrameLayout
    private lateinit var userLabel: TextView
    private lateinit var logoutButton: Button
    private lateinit var loginPanel: LoginPanel
    private var entries = listOf<Entry>()
    private var cornerTaps = 0
    private var lastCornerTap = 0L
    private var pinDialogOpen = false

    private val receiver = object : BroadcastReceiver() {
        override fun onReceive(c: Context, i: Intent) {
            when (i.action) {
                KioskManager.ACTION_EXIT -> leave()
                KioskManager.ACTION_REFRESH -> refresh()
            }
        }
    }

    private fun dp(v: Int) = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v.toFloat(), resources.displayMetrics).toInt()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        root = FrameLayout(this)
        val column = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(32), dp(40), dp(32), dp(24))
        }
        val header = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL }
        title = TextView(this).apply { setTextColor(Color.WHITE); textSize = 28f }
        header.addView(title, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        // Angemeldete Person (Login-Modus)
        userLabel = TextView(this).apply { setTextColor(Color.parseColor("#CBD5E1")); textSize = 18f; setPadding(0, 0, dp(16), 0); visibility = View.GONE }
        header.addView(userLabel)
        logoutButton = Button(this).apply {
            text = "Abmelden"; isAllCaps = false; textSize = 16f; setTextColor(Color.WHITE); visibility = View.GONE
            background = GradientDrawable().apply { cornerRadius = dp(10).toFloat(); setColor(Color.parseColor("#DC2626")) }
            setPadding(dp(18), 0, dp(18), 0)
            setOnClickListener { LoginSession.logout(this@KioskActivity, "Abgemeldet") }
        }
        header.addView(logoutButton, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(44)).apply { marginEnd = dp(24) })
        header.addView(TextClock(this).apply { setTextColor(Color.WHITE); textSize = 28f; format24Hour = "HH:mm"; format12Hour = "HH:mm" })
        column.addView(header)

        info = TextView(this).apply { setTextColor(Color.parseColor("#94A3B8")); textSize = 18f; gravity = Gravity.CENTER; visibility = View.GONE }
        column.addView(info, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))

        grid = GridView(this).apply {
            verticalSpacing = dp(24)
            horizontalSpacing = dp(16)
            stretchMode = GridView.STRETCH_COLUMN_WIDTH
            setPadding(0, dp(32), 0, 0)
            clipToPadding = false
            setOnItemClickListener { _, _, pos, _ -> launch(entries[pos]) }
        }
        column.addView(grid, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
        root.addView(column)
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
        root.setBackgroundColor(runCatching { Color.parseColor(c.optString("wallpaperColor", "#101828")) }.getOrDefault(Color.parseColor("#101828")))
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
        grid.numColumns = c.optInt("columns", 4).coerceIn(2, 8)
        grid.adapter = Adapter()

        handler.removeCallbacksAndMessages(null)
        if (entries.isEmpty()) {
            info.visibility = View.VISIBLE
            grid.visibility = View.GONE
            info.text = when {
                KioskManager.allowedPackages(this).isNotEmpty() -> "Apps werden eingerichtet …"
                session != null -> "Für Sie sind auf diesem Gerät keine Apps freigegeben"
                else -> "Keine Apps freigegeben"
            }
        } else if (single) {
            info.visibility = View.VISIBLE
            grid.visibility = View.GONE
            info.text = "${entries[0].label} wird gestartet …"
            // Kurze Verzögerung: verhindert Endlosschleifen bei abstürzenden Apps und erlaubt den PIN-Zugang
            handler.postDelayed({ if (!pinDialogOpen && hasWindowFocus()) launch(entries[0]) }, 1500)
        } else {
            info.visibility = View.GONE
            grid.visibility = View.VISIBLE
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

    private inner class Adapter : BaseAdapter() {
        override fun getCount() = entries.size
        override fun getItem(position: Int) = entries[position]
        override fun getItemId(position: Int) = position.toLong()
        override fun getView(position: Int, convertView: View?, parent: ViewGroup?): View {
            val e = entries[position]
            return LinearLayout(this@KioskActivity).apply {
                orientation = LinearLayout.VERTICAL
                gravity = Gravity.CENTER_HORIZONTAL
                setPadding(dp(8), dp(12), dp(8), dp(12))
                background = GradientDrawable().apply { cornerRadius = dp(16).toFloat(); setColor(Color.argb(28, 255, 255, 255)) }
                addView(ImageView(context).apply { setImageDrawable(e.icon) }, LinearLayout.LayoutParams(dp(72), dp(72)))
                addView(TextView(context).apply {
                    text = e.label; setTextColor(Color.WHITE); textSize = 15f; gravity = Gravity.CENTER
                    maxLines = 2; setPadding(0, dp(8), 0, 0)
                })
            }
        }
    }
}
