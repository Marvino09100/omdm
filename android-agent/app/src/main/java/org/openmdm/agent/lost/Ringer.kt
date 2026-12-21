package org.openmdm.agent.lost

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioManager
import android.media.MediaPlayer
import android.media.RingtoneManager
import android.os.Handler
import android.os.Looper
import android.os.UserManager
import android.os.VibrationEffect
import android.os.Vibrator
import android.util.Log
import org.openmdm.agent.admin.Admin

/**
 * Lässt das Gerät laut klingeln (Alarmton in voller Lautstärke, auch bei stummgeschaltetem Gerät)
 * bis [stop] aufgerufen wird oder die Zeit abläuft.
 */
object Ringer {
    private val main = Handler(Looper.getMainLooper())
    private var player: MediaPlayer? = null
    private var previousVolume = -1
    private val stopRunnable = Runnable { stop(appContext ?: return@Runnable) }
    private var appContext: Context? = null

    val isRinging get() = player != null

    fun start(context: Context, seconds: Int) {
        val app = context.applicationContext
        appContext = app
        main.post {
            stopPlayer(app, restoreVolume = false)
            val audio = app.getSystemService(AudioManager::class.java)
            // Lautstärke-Sperre und Stummschaltung vorübergehend aufheben
            if (Admin.isDeviceOwner(app)) runCatching {
                val dpm = Admin.dpm(app)
                val admin = Admin.component(app)
                dpm.setMasterVolumeMuted(admin, false)
                if (dpm.getUserRestrictions(admin).getBoolean(UserManager.DISALLOW_ADJUST_VOLUME)) {
                    dpm.clearUserRestriction(admin, UserManager.DISALLOW_ADJUST_VOLUME)
                    main.postDelayed({ runCatching { dpm.addUserRestriction(admin, UserManager.DISALLOW_ADJUST_VOLUME) } }, 1500)
                }
            }
            if (previousVolume < 0) previousVolume = audio.getStreamVolume(AudioManager.STREAM_ALARM)
            runCatching { audio.setStreamVolume(AudioManager.STREAM_ALARM, audio.getStreamMaxVolume(AudioManager.STREAM_ALARM), 0) }

            val uri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM)
                ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE)
                ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)
            player = runCatching {
                MediaPlayer().apply {
                    setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build())
                    setDataSource(app, uri)
                    isLooping = true
                    prepare()
                    start()
                }
            }.onFailure { Log.e(Admin.TAG, "Klingelton nicht abspielbar", it) }.getOrNull()

            runCatching {
                app.getSystemService(Vibrator::class.java)
                    .vibrate(VibrationEffect.createWaveform(longArrayOf(0, 800, 400), 0))
            }
            main.removeCallbacks(stopRunnable)
            main.postDelayed(stopRunnable, seconds.coerceIn(3, 600) * 1000L)
        }
    }

    fun stop(context: Context) {
        val app = context.applicationContext
        main.post {
            main.removeCallbacks(stopRunnable)
            stopPlayer(app, restoreVolume = true)
        }
    }

    private fun stopPlayer(context: Context, restoreVolume: Boolean) {
        player?.let { runCatching { it.stop(); it.release() } }
        player = null
        runCatching { context.getSystemService(Vibrator::class.java).cancel() }
        if (restoreVolume && previousVolume >= 0) {
            runCatching { context.getSystemService(AudioManager::class.java).setStreamVolume(AudioManager.STREAM_ALARM, previousVolume, 0) }
            previousVolume = -1
        }
    }
}
