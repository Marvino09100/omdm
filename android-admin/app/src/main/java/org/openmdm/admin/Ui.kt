package org.openmdm.admin

import android.app.Activity
import android.app.AlertDialog
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Handler
import android.os.Looper
import android.text.InputType
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.Button
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.Executors

/** Kleine Helfer für die programmatisch aufgebaute Oberfläche. */
object Ui {
    const val PRIMARY = "#2563EB"
    const val DARK = "#0F172A"
    const val MUTED = "#64748B"
    const val DANGER = "#DC2626"
    const val OK = "#16A34A"

    private val pool = Executors.newCachedThreadPool()
    private val main = Handler(Looper.getMainLooper())

    /**
     * Netzwerkaufruf im Hintergrund, Ergebnis im UI-Thread.
     * Bei abgelaufener Anmeldung (401) geht es zurück zum Login.
     */
    fun <T> Activity.bg(work: () -> T, onError: ((Throwable) -> Unit)? = null, done: (T) -> Unit) {
        pool.execute {
            val r = runCatching(work)
            main.post {
                if (isFinishing || isDestroyed) return@post
                r.onSuccess(done).onFailure { e ->
                    if (e is ApiException && e.code == 401 && this !is LoginActivity) {
                        Store(this).logout()
                        startActivity(Intent(this, LoginActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TASK or Intent.FLAG_ACTIVITY_NEW_TASK))
                        finish()
                        return@onFailure
                    }
                    if (onError != null) onError(e) else toast(errorText(e))
                }
            }
        }
    }

    fun errorText(e: Throwable): String = when (e) {
        is ApiException -> e.message ?: "Fehler"
        is java.net.UnknownHostException, is java.net.ConnectException -> "Server nicht erreichbar"
        is java.net.SocketTimeoutException -> "Zeitüberschreitung – Server antwortet nicht"
        else -> e.message ?: e.javaClass.simpleName
    }

    fun Context.toast(text: String) = Toast.makeText(this, text, Toast.LENGTH_LONG).show()

    fun Context.dp(v: Int) = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v.toFloat(), resources.displayMetrics).toInt()

    fun rounded(ctx: Context, color: String, radius: Int = 12, stroke: String? = null) = GradientDrawable().apply {
        cornerRadius = ctx.dp(radius).toFloat()
        setColor(Color.parseColor(color))
        if (stroke != null) setStroke(ctx.dp(1), Color.parseColor(stroke))
    }

    fun Context.vbox(padding: Int = 0) = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        setPadding(dp(padding), dp(padding), dp(padding), dp(padding))
    }

    fun Context.hbox() = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL }

    fun Context.text(s: CharSequence, size: Float = 15f, color: String = DARK, bold: Boolean = false) = TextView(this).apply {
        text = s; textSize = size; setTextColor(Color.parseColor(color))
        if (bold) typeface = Typeface.DEFAULT_BOLD
    }

    /** Weiße Karte mit Rand. */
    fun Context.card(): LinearLayout = vbox(14).apply { background = rounded(context, "#FFFFFF", 14, "#E2E8F0") }

    fun Context.button(label: String, color: String = PRIMARY, textColor: String = "#FFFFFF", onClick: () -> Unit) = Button(this).apply {
        text = label; isAllCaps = false; textSize = 15f
        setTextColor(Color.parseColor(textColor))
        background = rounded(context, color, 10)
        setPadding(dp(14), 0, dp(14), 0)
        minHeight = dp(46); minimumHeight = dp(46)
        stateListAnimator = null
        setOnClickListener { onClick() }
    }

    fun Context.outlineButton(label: String, onClick: () -> Unit) = button(label, "#FFFFFF", DARK, onClick).apply {
        background = rounded(context, "#FFFFFF", 10, "#CBD5E1")
    }

    fun Context.input(hint: String, type: Int = InputType.TYPE_CLASS_TEXT, value: String = "") = EditText(this).apply {
        this.hint = hint; inputType = type; setText(value); isSingleLine = true; textSize = 16f
        background = rounded(context, "#FFFFFF", 10, "#CBD5E1")
        setPadding(dp(14), dp(12), dp(14), dp(12))
    }

    fun lp(w: Int = ViewGroup.LayoutParams.MATCH_PARENT, h: Int = ViewGroup.LayoutParams.WRAP_CONTENT, top: Int = 0, ctx: Context? = null) =
        LinearLayout.LayoutParams(w, h).apply { if (ctx != null) topMargin = ctx.dp(top) }

    fun LinearLayout.add(v: View, top: Int = 10): View {
        addView(v, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = context.dp(top) })
        return v
    }

    /** Kopfzeile mit Titel und optionaler Zurück-Taste. */
    fun Activity.header(title: String, back: Boolean = true, right: View? = null): LinearLayout = hbox().apply {
        setBackgroundColor(Color.parseColor(DARK))
        setPadding(dp(8), dp(14), dp(12), dp(14))
        if (back) addView(TextView(context).apply {
            text = "‹"; textSize = 30f; setTextColor(Color.WHITE); setPadding(dp(10), 0, dp(14), dp(4))
            setOnClickListener { finish() }
        })
        else addView(View(context), LinearLayout.LayoutParams(dp(12), 1))
        addView(TextView(context).apply { text = title; textSize = 20f; setTextColor(Color.WHITE); typeface = Typeface.DEFAULT_BOLD; isSingleLine = true },
            LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        if (right != null) addView(right)
    }

    fun Activity.confirm(title: String, message: String, ok: String = "OK", danger: Boolean = false, action: () -> Unit) {
        val d = AlertDialog.Builder(this).setTitle(title).setMessage(message)
            .setPositiveButton(ok) { _, _ -> action() }
            .setNegativeButton("Abbrechen", null).show()
        if (danger) d.getButton(AlertDialog.BUTTON_POSITIVE).setTextColor(Color.parseColor(DANGER))
    }

    /** Eingabedialog mit einem Feld. */
    fun Activity.prompt(title: String, hint: String, type: Int = InputType.TYPE_CLASS_TEXT, value: String = "", action: (String) -> Unit) {
        val field = input(hint, type, value)
        AlertDialog.Builder(this).setTitle(title)
            .setView(FrameLayout(this).apply { setPadding(dp(20), dp(8), dp(20), 0); addView(field) })
            .setPositiveButton("OK") { _, _ -> action(field.text.toString()) }
            .setNegativeButton("Abbrechen", null).show()
    }

    fun badge(ctx: Context, label: String, color: String) = TextView(ctx).apply {
        text = label; textSize = 12f; setTextColor(Color.WHITE)
        background = rounded(ctx, color, 8)
        setPadding(ctx.dp(8), ctx.dp(2), ctx.dp(8), ctx.dp(2))
    }

    private val fmt = SimpleDateFormat("dd.MM.yy HH:mm", Locale.GERMANY)
    fun date(ts: Long): String = if (ts <= 0) "–" else fmt.format(Date(ts))
    fun ago(ts: Long): String {
        if (ts <= 0) return "nie"
        val s = (System.currentTimeMillis() - ts) / 1000
        return when {
            s < 60 -> "gerade eben"
            s < 3600 -> "vor ${s / 60} Min."
            s < 86400 -> "vor ${s / 3600} Std."
            else -> "vor ${s / 86400} Tagen"
        }
    }
}
