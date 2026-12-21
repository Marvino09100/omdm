package org.openmdm.agent.appearance

import android.content.Context
import android.graphics.Color
import android.graphics.Typeface
import org.json.JSONArray
import org.json.JSONObject
import org.openmdm.agent.Prefs

/** Hintergrund von Startbildschirm oder Anmeldebildschirm (siehe Richtlinie „appearance“). */
data class Bg(
    val type: String,
    val color: Int,
    val color2: Int,
    val angle: Int,
    val preset: String,
    val imageId: String,
    val imageIds: List<String>,
    val intervalMin: Int,
    val dim: Int,
    val showCaption: Boolean,
    val caption: String,
) {
    val isPhoto get() = type == "image" || type == "slideshow" || type == "daily"

    companion object {
        fun parse(o: JSONObject?, fallbackColor: Int = Color.parseColor("#101828")): Bg = Bg(
            type = o?.optString("type").orEmpty().ifEmpty { if (o == null) "color" else "preset" },
            color = color(o?.optString("color"), fallbackColor),
            color2 = color(o?.optString("color2"), Color.parseColor("#1D4ED8")),
            angle = o?.optInt("angle", 135) ?: 135,
            preset = o?.optString("preset").orEmpty().ifEmpty { "aurora" },
            imageId = o?.optString("imageId").orEmpty(),
            imageIds = o?.optJSONArray("imageIds").strings(),
            intervalMin = (o?.optInt("intervalMin", 10) ?: 10).coerceIn(1, 1440),
            dim = (o?.optInt("dim", 25) ?: 25).coerceIn(0, 80),
            showCaption = o?.optBoolean("showCaption", true) ?: true,
            caption = o?.optString("caption").orEmpty(),
        )
    }
}

/** Gestaltung aus der Richtlinie, mit Standardwerten für ältere Server. */
class Look(json: JSONObject?, kiosk: JSONObject?) {
    private val a = json ?: JSONObject()

    val background: Bg = if (json == null) Bg.parse(null, color(kiosk?.optString("wallpaperColor"), Color.parseColor("#101828")))
    else Bg.parse(a.optJSONObject("background"))
    val loginBackground: Bg = a.optJSONObject("loginBackground")?.let { Bg.parse(it) }?.takeIf { it.type != "same" } ?: background

    val lightText = a.optString("textColor", "light") != "dark"
    val accent = color(a.optString("accentColor"), Color.parseColor("#3B82F6"))
    val font = a.optString("font", "modern")
    val layout = a.optString("layout", "grid")
    val iconSize = a.optString("iconSize", "medium")
    val iconStyle = a.optString("iconStyle", "glass")
    val cornerRadius = a.optInt("cornerRadius", 20).coerceIn(0, 40)
    val showLabels = a.optBoolean("showLabels", true)
    val clock = a.optString("clock", "large")
    val showDate = a.optBoolean("showDate", true)
    val greeting = a.optString("greeting")
    val logoImageId = a.optString("logoImageId")
    val loginCard = a.optString("loginCard", "glass")
    val loginPosition = a.optString("loginPosition", "center")
    val loginMessage = a.optString("loginMessage")
    val pinPad = a.optBoolean("pinPad", true)

    /** Haupt-Schriftfarbe und gedämpfte Variante */
    val fg get() = if (lightText) Color.WHITE else Color.parseColor("#0F172A")
    val sub get() = if (lightText) Color.argb(190, 255, 255, 255) else Color.argb(165, 15, 23, 42)

    val iconDp get() = when (iconSize) { "small" -> 48; "large" -> 88; else -> 64 }
    val labelSp get() = when (iconSize) { "small" -> 14f; "large" -> 17f; else -> 15f }

    fun typeface(): Typeface = when (font) {
        "light" -> Typeface.create("sans-serif-light", Typeface.NORMAL)
        "condensed" -> Typeface.create("sans-serif-condensed", Typeface.NORMAL)
        "serif" -> Typeface.SERIF
        "mono" -> Typeface.MONOSPACE
        else -> Typeface.create("sans-serif", Typeface.NORMAL)
    }

    /** Schrift für große Uhrzeiten */
    fun clockTypeface(): Typeface = when (font) {
        "serif" -> Typeface.create(Typeface.SERIF, Typeface.NORMAL)
        "mono" -> Typeface.MONOSPACE
        "condensed" -> Typeface.create("sans-serif-condensed-light", Typeface.NORMAL)
        else -> Typeface.create("sans-serif-thin", Typeface.NORMAL)
    }

    companion object {
        fun current(context: Context): Look {
            val cfg = Prefs(context).policy()?.optJSONObject("config")
            return Look(cfg?.optJSONObject("appearance"), cfg?.optJSONObject("kiosk"))
        }
    }
}

internal fun color(s: String?, fallback: Int): Int =
    if (s != null && Regex("^#[0-9a-fA-F]{6}$").matches(s)) Color.parseColor(s) else fallback

internal fun JSONArray?.strings(): List<String> =
    if (this == null) emptyList() else (0 until length()).mapNotNull { optString(it).takeIf { s -> s.isNotEmpty() } }

/**
 * Vordefinierte Hintergründe – identisch mit web/src/design.ts.
 * Blob: Farbe, Mittelpunkt x/y und Radius in Prozent von Breite bzw. Höhe.
 */
object Presets {
    class Blob(val color: Int, val x: Float, val y: Float, val r: Float)
    class Preset(val base: Int, val light: Boolean, val blobs: List<Blob>)

    private fun p(base: String, light: Boolean, vararg b: Pair<String, Triple<Int, Int, Int>>) =
        Preset(Color.parseColor(base), light, b.map { (c, t) -> Blob(Color.parseColor(c), t.first / 100f, t.second / 100f, t.third / 100f) })

    val all: Map<String, Preset> = mapOf(
        "aurora" to p("#0B1026", false, "#22D3EE" to Triple(15, 20, 55), "#A855F7" to Triple(85, 25, 50), "#10B981" to Triple(50, 95, 60)),
        "ocean" to p("#031B34", false, "#0EA5E9" to Triple(20, 80, 60), "#1E40AF" to Triple(80, 20, 55), "#14B8A6" to Triple(90, 90, 45)),
        "sunset" to p("#2A0A2E", false, "#F97316" to Triple(20, 90, 60), "#EC4899" to Triple(80, 30, 55), "#FACC15" to Triple(50, 100, 40)),
        "forest" to p("#052E16", false, "#22C55E" to Triple(25, 25, 50), "#065F46" to Triple(80, 70, 60), "#84CC16" to Triple(90, 10, 35)),
        "midnight" to p("#020617", false, "#1E3A8A" to Triple(30, 30, 55), "#312E81" to Triple(80, 80, 55), "#0F766E" to Triple(90, 10, 30)),
        "lavender" to p("#2E1065", false, "#C084FC" to Triple(20, 30, 55), "#F0ABFC" to Triple(85, 70, 50), "#818CF8" to Triple(50, 100, 50)),
        "ember" to p("#1C0A00", false, "#DC2626" to Triple(20, 30, 55), "#F59E0B" to Triple(80, 80, 55), "#7C2D12" to Triple(90, 10, 45)),
        "graphite" to p("#111827", false, "#374151" to Triple(20, 20, 60), "#4B5563" to Triple(80, 90, 55), "#1F2937" to Triple(90, 10, 40)),
        "rose" to p("#4C0519", false, "#FB7185" to Triple(20, 80, 55), "#F472B6" to Triple(85, 25, 50), "#FDA4AF" to Triple(50, 0, 40)),
        "sand" to p("#FDF6E3", true, "#FCD34D" to Triple(15, 20, 50), "#FDBA74" to Triple(85, 80, 55), "#FEF3C7" to Triple(60, 40, 50)),
        "glacier" to p("#E0F2FE", true, "#93C5FD" to Triple(20, 80, 55), "#A5F3FC" to Triple(80, 20, 50), "#FFFFFF" to Triple(50, 50, 40)),
        "meadow" to p("#ECFCCB", true, "#86EFAC" to Triple(20, 30, 55), "#FDE68A" to Triple(80, 80, 50), "#A7F3D0" to Triple(90, 10, 45)),
    )

    fun get(id: String): Preset = all[id] ?: all.getValue("aurora")
}
