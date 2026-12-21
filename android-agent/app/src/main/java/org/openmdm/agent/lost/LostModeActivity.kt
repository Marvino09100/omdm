package org.openmdm.agent.lost

import android.app.Activity
import android.app.ActivityManager
import android.app.AlertDialog
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.text.InputType
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.widget.Button
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import org.openmdm.agent.Prefs
import org.openmdm.agent.service.MdmService

/** Hinweisbildschirm im Verloren-Modus. Lässt sich nur vom Server oder mit der Admin-PIN beenden. */
class LostModeActivity : Activity() {

    private val handler = Handler(Looper.getMainLooper())
    private lateinit var message: TextView
    private lateinit var phone: TextView
    private lateinit var muteButton: Button

    private val receiver = object : BroadcastReceiver() {
        override fun onReceive(c: Context, i: Intent) {
            when (i.action) {
                LostMode.ACTION_EXIT -> { runCatching { stopLockTask() }; finish() }
                LostMode.ACTION_UPDATE -> refresh()
            }
        }
    }

    private fun dp(v: Int) = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v.toFloat(), resources.displayMetrics).toInt()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (!Prefs(this).lostMode) { finish(); return }
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)

        val column = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setPadding(dp(40), dp(40), dp(40), dp(40))
            setBackgroundColor(Color.parseColor("#7F1D1D"))
        }
        column.addView(TextView(this).apply {
            text = "⚠"
            textSize = 72f
            setTextColor(Color.WHITE)
            gravity = Gravity.CENTER
        })
        column.addView(TextView(this).apply {
            text = "Dieses Gerät wurde als verloren gemeldet"
            textSize = 30f
            setTextColor(Color.WHITE)
            gravity = Gravity.CENTER
            setPadding(0, dp(16), 0, dp(24))
        })
        message = TextView(this).apply { textSize = 20f; setTextColor(Color.parseColor("#FEE2E2")); gravity = Gravity.CENTER }
        column.addView(message)
        phone = TextView(this).apply {
            textSize = 26f
            setTextColor(Color.WHITE)
            gravity = Gravity.CENTER
            setPadding(0, dp(28), 0, 0)
        }
        column.addView(phone)

        muteButton = Button(this).apply {
            text = "Ton ausschalten"
            setTextColor(Color.parseColor("#7F1D1D"))
            background = GradientDrawable().apply { setColor(Color.WHITE); cornerRadius = dp(28).toFloat() }
            setPadding(dp(32), dp(12), dp(32), dp(12))
            setOnClickListener {
                Ringer.stop(this@LostModeActivity)
                MdmService.instance?.reportEvent("warn", "Verloren-Modus: Klingeln am Gerät ausgeschaltet")
                handler.postDelayed({ refresh() }, 300)
            }
        }
        column.addView(muteButton, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
            topMargin = dp(40)
        })

        val root = FrameLayout(this)
        root.addView(column)
        root.addView(TextView(this).apply {
            text = "Entsperren"
            textSize = 13f
            setTextColor(Color.parseColor("#FCA5A5"))
            setPadding(dp(20), dp(20), dp(20), dp(20))
            setOnClickListener { askPin() }
        }, FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM or Gravity.END))
        setContentView(root)

        registerReceiver(receiver, IntentFilter().apply {
            addAction(LostMode.ACTION_EXIT)
            addAction(LostMode.ACTION_UPDATE)
        })
    }

    override fun onDestroy() {
        runCatching { unregisterReceiver(receiver) }
        handler.removeCallbacksAndMessages(null)
        super.onDestroy()
    }

    override fun onResume() {
        super.onResume()
        if (!Prefs(this).lostMode) { runCatching { stopLockTask() }; finish(); return }
        val am = getSystemService(ActivityManager::class.java)
        if (am.lockTaskModeState == ActivityManager.LOCK_TASK_MODE_NONE) runCatching { startLockTask() }
        refresh()
        // Ton-Schaltfläche regelmäßig aktualisieren (Klingeln endet nach Ablauf von selbst)
        handler.removeCallbacksAndMessages(null)
        handler.postDelayed(object : Runnable {
            override fun run() { refresh(); handler.postDelayed(this, 2000) }
        }, 2000)
    }

    override fun onPause() {
        handler.removeCallbacksAndMessages(null)
        super.onPause()
    }

    private fun refresh() {
        val prefs = Prefs(this)
        message.text = prefs.lostMessage
        phone.text = prefs.lostPhone.takeIf { it.isNotBlank() }?.let { "Kontakt: $it" } ?: ""
        phone.visibility = if (prefs.lostPhone.isBlank()) View.GONE else View.VISIBLE
        muteButton.visibility = if (Ringer.isRinging) View.VISIBLE else View.GONE
    }

    private fun askPin() {
        val pin = Prefs(this).policy()?.optJSONObject("config")?.optJSONObject("agent")?.optString("adminPin").orEmpty()
        if (pin.isEmpty()) { Toast.makeText(this, "Entsperren nur über die Verwaltung möglich", Toast.LENGTH_SHORT).show(); return }
        val input = EditText(this).apply {
            inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_VARIATION_PASSWORD
            hint = "Admin-PIN"
        }
        AlertDialog.Builder(this)
            .setTitle("Verloren-Modus beenden")
            .setView(FrameLayout(this).apply { setPadding(dp(24), dp(8), dp(24), 0); addView(input) })
            .setPositiveButton("OK") { _, _ ->
                if (input.text.toString() == pin) {
                    MdmService.instance?.reportEvent("warn", "Verloren-Modus am Gerät per Admin-PIN beendet")
                    LostMode.disable(this)
                } else Toast.makeText(this, "Falsche PIN", Toast.LENGTH_SHORT).show()
            }
            .setNegativeButton("Abbrechen", null)
            .show()
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() { /* gesperrt */ }
}
