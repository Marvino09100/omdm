package org.openmdm.agent.appearance

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.util.Log
import android.util.LruCache
import org.json.JSONObject
import org.openmdm.agent.admin.Admin
import org.openmdm.agent.net.Api
import java.io.File

/**
 * Hintergrundbilder und Logos aus der Richtlinie. Dateien liegen im privaten Speicher des Agenten
 * (files/media/<id>), werden per SHA-256 geprüft und gelöscht, sobald keine Richtlinie sie mehr nutzt.
 */
object MediaCache {
    private fun dir(context: Context) = File(context.filesDir, "media").apply { mkdirs() }

    fun file(context: Context, id: String): File? =
        id.takeIf { it.matches(Regex("^[0-9a-f]{8,64}$")) }?.let { File(dir(context), it) }?.takeIf { it.isFile && it.length() > 0 }

    /** Lädt fehlende Bilder; liefert true, wenn sich etwas geändert hat. */
    fun sync(context: Context, api: Api, policy: JSONObject): Boolean {
        val media = policy.optJSONArray("media") ?: return false // älterer Server ohne Bilder
        val wanted = mutableSetOf<String>()
        var changed = false
        for (i in 0 until media.length()) {
            val m = media.optJSONObject(i) ?: continue
            val id = m.optString("id")
            if (!id.matches(Regex("^[0-9a-f]{8,64}$"))) continue
            wanted += id
            val target = File(dir(context), id)
            if (target.isFile && target.length() == m.optLong("size", -1)) continue
            val tmp = File(dir(context), "$id.part")
            try {
                api.download(api.absolute(m.optString("path")), tmp, m.optString("sha256"))
                if (!tmp.renameTo(target)) { target.delete(); tmp.renameTo(target) }
                changed = true
                bitmaps.evictAll()
            } catch (e: Exception) {
                tmp.delete()
                Log.w(Admin.TAG, "Bild $id konnte nicht geladen werden: ${e.message}")
            }
        }
        dir(context).listFiles()?.forEach { f ->
            if (f.name.removeSuffix(".part") !in wanted) { f.delete(); changed = true }
        }
        if (changed) bitmaps.evictAll()
        return changed
    }

    // ---------- Bitmaps (für Start- und Anmeldebildschirm gemeinsam) ----------
    private val bitmaps = object : LruCache<String, Bitmap>((Runtime.getRuntime().maxMemory() / 6).toInt()) {
        override fun sizeOf(key: String, value: Bitmap) = value.byteCount
    }

    /** Bild passend zur Zielgröße dekodieren (spart Speicher bei großen Fotos). */
    fun bitmap(context: Context, id: String, maxW: Int, maxH: Int): Bitmap? {
        val key = "$id@${maxW}x$maxH"
        bitmaps.get(key)?.let { return it }
        val f = file(context, id) ?: return null
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeFile(f.path, bounds)
        if (bounds.outWidth <= 0) return null
        var sample = 1
        while (bounds.outWidth / (sample * 2) >= maxW && bounds.outHeight / (sample * 2) >= maxH) sample *= 2
        val bmp = runCatching { BitmapFactory.decodeFile(f.path, BitmapFactory.Options().apply { inSampleSize = sample }) }.getOrNull() ?: return null
        bitmaps.put(key, bmp)
        return bmp
    }
}
