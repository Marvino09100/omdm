package org.openmdm.agent.policy

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.content.pm.PackageManager
import android.os.Build
import android.util.Log
import org.openmdm.agent.admin.Admin
import java.io.File
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/**
 * Lautlose Installation und Deinstallation über den PackageInstaller.
 * Als Device Owner ist keine Bestätigung durch den Nutzer nötig.
 */
object AppInstaller {
    private class Pending(val latch: CountDownLatch = CountDownLatch(1)) {
        @Volatile var status = PackageInstaller.STATUS_FAILURE
        @Volatile var message: String? = null
    }

    private val pending = ConcurrentHashMap<Int, Pending>()
    private const val ACTION = "org.openmdm.agent.INSTALL_RESULT"

    fun installedVersionCode(context: Context, pkg: String): Long? = runCatching {
        val info = context.packageManager.getPackageInfo(pkg, 0)
        if (Build.VERSION.SDK_INT >= 28) info.longVersionCode else @Suppress("DEPRECATION") info.versionCode.toLong()
    }.getOrNull()

    fun isInstalled(context: Context, pkg: String) = runCatching { context.packageManager.getPackageInfo(pkg, 0); true }.getOrDefault(false)

    /** Installiert eine APK-Datei und wartet auf das Ergebnis. Wirft bei Fehlern eine Exception. */
    fun install(context: Context, apk: File, packageName: String?) {
        val installer = context.packageManager.packageInstaller
        val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL).apply {
            packageName?.let { setAppPackageName(it) }
            setSize(apk.length())
            if (Build.VERSION.SDK_INT >= 31) setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED)
            if (Build.VERSION.SDK_INT >= 26) setInstallReason(PackageManager.INSTALL_REASON_POLICY)
        }
        val sessionId = installer.createSession(params)
        val p = Pending()
        pending[sessionId] = p
        try {
            installer.openSession(sessionId).use { session ->
                session.openWrite("base.apk", 0, apk.length()).use { out ->
                    apk.inputStream().use { it.copyTo(out, 64 * 1024) }
                    session.fsync(out)
                }
                session.commit(intentSender(context, sessionId))
            }
            if (!p.latch.await(10, TimeUnit.MINUTES)) throw IllegalStateException("Zeitüberschreitung bei der Installation")
            if (p.status != PackageInstaller.STATUS_SUCCESS) throw IllegalStateException(p.message ?: "Installation fehlgeschlagen (${p.status})")
        } finally {
            pending.remove(sessionId)
        }
    }

    fun uninstall(context: Context, pkg: String) {
        if (!isInstalled(context, pkg)) return
        val id = (System.nanoTime() and 0x7fffffff).toInt() or 0x40000000
        val p = Pending()
        pending[id] = p
        try {
            context.packageManager.packageInstaller.uninstall(pkg, intentSender(context, id))
            if (!p.latch.await(2, TimeUnit.MINUTES)) throw IllegalStateException("Zeitüberschreitung bei der Deinstallation")
            if (p.status != PackageInstaller.STATUS_SUCCESS) throw IllegalStateException(p.message ?: "Deinstallation fehlgeschlagen")
        } finally {
            pending.remove(id)
        }
    }

    private fun intentSender(context: Context, id: Int) = PendingIntent.getBroadcast(
        context, id,
        Intent(ACTION).setClass(context, InstallResultReceiver::class.java).putExtra("id", id),
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE,
    ).intentSender

    internal fun onResult(id: Int, status: Int, message: String?) {
        val p = pending[id] ?: return
        p.status = status
        p.message = message
        p.latch.countDown()
    }
}

class InstallResultReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val id = intent.getIntExtra("id", -1)
        val status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)
        val message = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE)
        Log.i(Admin.TAG, "Installationsergebnis $id: $status $message")
        if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            // Sollte als Device Owner nicht vorkommen – zur Sicherheit Dialog anzeigen
            @Suppress("DEPRECATION")
            val confirm = intent.getParcelableExtra<Intent>(Intent.EXTRA_INTENT)
            confirm?.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)?.let { runCatching { context.startActivity(it) } }
            return
        }
        AppInstaller.onResult(id, status, message)
    }
}
