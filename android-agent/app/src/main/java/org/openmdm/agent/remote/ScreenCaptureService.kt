package org.openmdm.agent.remote

import android.app.Notification
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.PixelFormat
import android.hardware.display.DisplayManager
import android.hardware.display.VirtualDisplay
import android.media.ImageReader
import android.media.projection.MediaProjection
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.os.IBinder
import android.os.SystemClock
import android.util.DisplayMetrics
import android.util.Log
import android.view.WindowManager
import org.openmdm.agent.MdmApp
import org.openmdm.agent.admin.Admin
import org.openmdm.agent.service.MdmService
import java.io.ByteArrayOutputStream

/**
 * Überträgt den Bildschirm als JPEG-Einzelbilder über die bestehende WebSocket-Verbindung.
 * Läuft als Vordergrunddienst, solange die Sitzung offen ist; auf dem Gerät ist dabei eine Benachrichtigung sichtbar.
 */
class ScreenCaptureService : Service() {

    companion object {
        private const val NOTIFICATION_ID = 2
        @Volatile var instance: ScreenCaptureService? = null
            private set

        fun start(context: Context, resultCode: Int, data: Intent) {
            context.startForegroundService(Intent(context, ScreenCaptureService::class.java)
                .putExtra("code", resultCode).putExtra("data", data))
        }

        fun stop(context: Context) {
            if (instance != null) context.stopService(Intent(context, ScreenCaptureService::class.java))
        }
    }

    private lateinit var thread: HandlerThread
    private lateinit var handler: Handler
    private var projection: MediaProjection? = null
    private var display: VirtualDisplay? = null
    private var reader: ImageReader? = null
    private var width = 0
    private var height = 0
    private var lastSentAt = 0L
    private var pending = false
    @Volatile private var lastJpeg: ByteArray? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        thread = HandlerThread("mdm-capture").also { it.start() }
        handler = Handler(thread.looper)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val notification = Notification.Builder(this, MdmApp.CHANNEL_SERVICE)
            .setSmallIcon(android.R.drawable.ic_menu_view)
            .setContentTitle("Fernwartung aktiv")
            .setContentText("Ihr Bildschirm wird für die Verwaltung übertragen")
            .setOngoing(true)
            .build()
        if (Build.VERSION.SDK_INT >= 29) startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION)
        else startForeground(NOTIFICATION_ID, notification)

        @Suppress("DEPRECATION")
        val data = intent?.getParcelableExtra<Intent>("data")
        val code = intent?.getIntExtra("code", 0) ?: 0
        if (projection != null) return START_NOT_STICKY
        if (data == null) { stopSelf(); return START_NOT_STICKY }

        val p = runCatching { getSystemService(MediaProjectionManager::class.java).getMediaProjection(code, data) }
            .onFailure { Log.e(Admin.TAG, "Bildschirmaufnahme nicht möglich", it) }.getOrNull()
        if (p == null) {
            RemoteSession.state("error", "Bildschirmaufnahme konnte nicht gestartet werden")
            stopSelf()
            return START_NOT_STICKY
        }
        projection = p
        p.registerCallback(object : MediaProjection.Callback() {
            override fun onStop() { stopSelf() }
        }, handler)
        instance = this
        handler.post { setupDisplay() }
        return START_NOT_STICKY
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        // Drehung: Bildgröße anpassen
        handler.postDelayed({ setupDisplay() }, 300)
    }

    /** Wird bei geänderten Einstellungen (Qualität, Größe) aufgerufen. */
    fun applySettings() {
        handler.post { setupDisplay(force = true) }
    }

    fun sendKeyframe() {
        handler.post {
            lastJpeg?.let { MdmService.instance?.sendFrame(it) }
            RemoteSession.state("streaming", "Verbunden", width, height)
        }
    }

    @Suppress("DEPRECATION")
    private fun realMetrics(): DisplayMetrics {
        val dm = DisplayMetrics()
        getSystemService(WindowManager::class.java).defaultDisplay.getRealMetrics(dm)
        return dm
    }

    private fun setupDisplay(force: Boolean = false) {
        val p = projection ?: return
        val dm = realMetrics()
        val scale = minOf(1f, RemoteSession.maxSize.toFloat() / maxOf(dm.widthPixels, dm.heightPixels))
        val w = ((dm.widthPixels * scale).toInt() / 2) * 2
        val h = ((dm.heightPixels * scale).toInt() / 2) * 2
        if (!force && w == width && h == height && display != null) return
        width = w
        height = h

        val oldReader = reader
        val newReader = ImageReader.newInstance(w, h, PixelFormat.RGBA_8888, 2)
        newReader.setOnImageAvailableListener({ onImageAvailable() }, handler)
        reader = newReader
        val vd = display
        if (vd == null) {
            display = p.createVirtualDisplay("mdm-remote", w, h, dm.densityDpi,
                DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR, newReader.surface, null, handler)
        } else {
            // Dieselbe virtuelle Anzeige weiterverwenden (ab Android 14 darf sie nur einmal erzeugt werden)
            vd.resize(w, h, dm.densityDpi)
            vd.surface = newReader.surface
        }
        oldReader?.close()
        lastSentAt = 0
        RemoteSession.state("streaming", "Verbunden", w, h)
    }

    private fun onImageAvailable() {
        if (pending) return
        val wait = 1000L / RemoteSession.fps - (SystemClock.elapsedRealtime() - lastSentAt)
        val svc = MdmService.instance
        when {
            svc == null -> return
            // Bildrate begrenzen oder auf langsame Verbindung warten: später das neueste Bild holen
            wait > 0 -> { pending = true; handler.postDelayed({ pending = false; capture() }, wait) }
            !svc.canSendFrame() -> { pending = true; handler.postDelayed({ pending = false; capture() }, 80) }
            else -> capture()
        }
    }

    private fun capture() {
        val r = reader ?: return
        val svc = MdmService.instance ?: return
        if (!svc.canSendFrame()) { pending = true; handler.postDelayed({ pending = false; capture() }, 80); return }
        val image = runCatching { r.acquireLatestImage() }.getOrNull() ?: return
        try {
            val plane = image.planes[0]
            val pixelStride = plane.pixelStride
            val rowPadding = plane.rowStride - pixelStride * image.width
            val bmp = Bitmap.createBitmap(image.width + rowPadding / pixelStride, image.height, Bitmap.Config.ARGB_8888)
            bmp.copyPixelsFromBuffer(plane.buffer)
            val cropped = if (rowPadding > 0) Bitmap.createBitmap(bmp, 0, 0, image.width, image.height) else bmp
            val out = ByteArrayOutputStream(64 * 1024)
            cropped.compress(Bitmap.CompressFormat.JPEG, RemoteSession.quality, out)
            if (cropped !== bmp) cropped.recycle()
            bmp.recycle()
            val bytes = out.toByteArray()
            lastJpeg = bytes
            svc.sendFrame(bytes)
            lastSentAt = SystemClock.elapsedRealtime()
        } catch (e: Exception) {
            Log.w(Admin.TAG, "Bild konnte nicht übertragen werden: ${e.message}")
        } finally {
            image.close()
        }
    }

    override fun onDestroy() {
        instance = null
        handler.removeCallbacksAndMessages(null)
        runCatching { display?.release() }
        runCatching { reader?.close() }
        runCatching { projection?.stop() }
        display = null
        reader = null
        projection = null
        thread.quitSafely()
        RemoteSession.state("stopped", "Übertragung beendet")
        MdmService.instance?.reportEvent("info", "Bildschirmübertragung beendet")
        super.onDestroy()
    }
}
