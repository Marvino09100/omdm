package org.openmdm.agent.appearance

import android.animation.ValueAnimator
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.LinearGradient
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.RadialGradient
import android.graphics.Rect
import android.graphics.RectF
import android.graphics.Shader
import android.os.Handler
import android.os.Looper
import android.view.View
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.sin

/**
 * Zeichnet den Hintergrund: Volltonfarbe, Farbverlauf, vordefinierter Hintergrund, eigenes Bild,
 * Diashow (mit Überblendung) oder Bild des Tages – jeweils mit optionalem Abdunkeln.
 */
class BackgroundView(context: Context) : View(context) {
    private var bg: Bg = Bg.parse(null)
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
    private val handler = Handler(Looper.getMainLooper())
    private var current: Bitmap? = null
    private var previous: Bitmap? = null
    private var fade = 1f
    private var slide = 0
    private var animator: ValueAnimator? = null
    private var shaders: List<Pair<Shader, Int>>? = null
    private var shaderSize = 0 to 0
    private var loadToken = 0

    fun setBackground(b: Bg) {
        if (b == bg && (current != null || !b.isPhoto)) return
        bg = b
        shaders = null
        handler.removeCallbacksAndMessages(null)
        slide = 0
        current = null; previous = null
        loadImage(animate = false)
        if (b.type == "slideshow" && b.imageIds.size > 1) scheduleNext()
        invalidate()
    }

    private fun imageIds(): List<String> = when (bg.type) {
        "image", "daily" -> listOfNotNull(bg.imageId.takeIf { it.isNotEmpty() })
        "slideshow" -> bg.imageIds
        else -> emptyList()
    }

    private fun scheduleNext() {
        handler.postDelayed({
            slide++
            loadImage(animate = true)
            scheduleNext()
        }, bg.intervalMin * 60_000L)
    }

    private fun loadImage(animate: Boolean) {
        val ids = imageIds()
        if (ids.isEmpty()) return
        val id = ids[slide % ids.size]
        val token = ++loadToken
        val dm = resources.displayMetrics
        val w = maxOf(dm.widthPixels, dm.heightPixels)
        Thread {
            val bmp = MediaCache.bitmap(context, id, w, w)
            post {
                if (token != loadToken || bmp == null) return@post
                if (animate && current != null) {
                    previous = current
                    current = bmp
                    animator?.cancel()
                    animator = ValueAnimator.ofFloat(0f, 1f).setDuration(1500).apply {
                        addUpdateListener { fade = it.animatedValue as Float; invalidate() }
                        start()
                    }
                } else { current = bmp; fade = 1f; invalidate() }
            }
        }.start()
    }

    /** Neu laden, z. B. nachdem ein Bild heruntergeladen wurde. */
    fun reload() { current = null; loadImage(animate = false) }

    override fun onDetachedFromWindow() {
        handler.removeCallbacksAndMessages(null)
        animator?.cancel()
        super.onDetachedFromWindow()
    }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        if (bg.type == "slideshow" && bg.imageIds.size > 1) { handler.removeCallbacksAndMessages(null); scheduleNext() }
    }

    override fun onDraw(canvas: Canvas) {
        val w = width.toFloat()
        val h = height.toFloat()
        if (w <= 0 || h <= 0) return
        paint.shader = null
        paint.alpha = 255
        when {
            bg.type == "color" -> canvas.drawColor(bg.color)
            bg.type == "gradient" -> drawGradient(canvas, w, h)
            bg.isPhoto && current != null -> {
                canvas.drawColor(Color.BLACK)
                previous?.let { if (fade < 1f) drawCover(canvas, it, 255) }
                drawCover(canvas, current!!, (fade * 255).toInt())
                if (bg.dim > 0) canvas.drawColor(Color.argb(bg.dim * 255 / 100, 0, 0, 0))
            }
            // Vordefiniert, oder Bild noch nicht vorhanden
            else -> drawPreset(canvas, if (bg.isPhoto) "midnight" else bg.preset, w, h)
        }
    }

    private fun drawGradient(canvas: Canvas, w: Float, h: Float) {
        // Wie CSS linear-gradient(angle + 180deg): 0° = Farbe 1 oben, Farbe 2 unten
        val rad = Math.toRadians(((bg.angle + 180) % 360).toDouble())
        val dx = sin(rad).toFloat()
        val dy = -cos(rad).toFloat()
        val half = abs(w / 2 * dx) + abs(h / 2 * dy)
        val cx = w / 2; val cy = h / 2
        paint.shader = LinearGradient(cx - dx * half, cy - dy * half, cx + dx * half, cy + dy * half, bg.color, bg.color2, Shader.TileMode.CLAMP)
        canvas.drawRect(0f, 0f, w, h, paint)
        paint.shader = null
    }

    private fun drawPreset(canvas: Canvas, id: String, w: Float, h: Float) {
        val p = Presets.get(id)
        canvas.drawColor(p.base)
        if (shaders == null || shaderSize != (width to height)) {
            shaderSize = width to height
            // CSS: radial-gradient(r% r% at x% y%, Farbe, transparent) – Ellipse relativ zu Breite/Höhe
            shaders = p.blobs.map { b ->
                RadialGradient(0f, 0f, 1f, intArrayOf(b.color, b.color and 0x00FFFFFF), null, Shader.TileMode.CLAMP).apply {
                    setLocalMatrix(Matrix().apply { setScale(b.r * w, b.r * h); postTranslate(b.x * w, b.y * h) })
                } to 0
            }
        }
        // Reihenfolge wie im CSS: die erste Ebene liegt oben, also rückwärts zeichnen
        for ((s, _) in shaders!!.asReversed()) { paint.shader = s; canvas.drawRect(0f, 0f, w, h, paint) }
        paint.shader = null
    }

    private val src = Rect()
    private val dst = RectF()

    private fun drawCover(canvas: Canvas, bmp: Bitmap, alpha: Int) {
        val vw = width.toFloat(); val vh = height.toFloat()
        val scale = maxOf(vw / bmp.width, vh / bmp.height)
        val sw = (vw / scale).toInt(); val sh = (vh / scale).toInt()
        val left = (bmp.width - sw) / 2; val top = (bmp.height - sh) / 2
        src.set(left, top, left + sw, top + sh)
        dst.set(0f, 0f, vw, vh)
        paint.alpha = alpha
        canvas.drawBitmap(bmp, src, dst, paint)
        paint.alpha = 255
    }
}
