package com.g4scumilla.dashboard

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import java.io.File

object ApkUpdateCleaner {
    const val PREFS_NAME = "g4s_updater"
    const val KEY_PENDING_APK_PATH = "pending_apk_path"
    const val KEY_DOWNLOADED_FOR_VERSION_CODE = "downloaded_for_version_code"
    const val KEY_DOWNLOADED_AT_MS = "downloaded_at_ms"
    const val KEY_PENDING_URL = "pending_update_url"
    const val KEY_AWAITING_INSTALL_PERMISSION = "awaiting_install_permission"

    fun getUpdatesDir(context: Context): File {
        return File(context.cacheDir, "updates").apply { mkdirs() }
    }

    fun cleanupDownloadedApks(context: Context) {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val pendingPath = prefs.getString(KEY_PENDING_APK_PATH, null)

        if (!pendingPath.isNullOrBlank()) {
            runCatching {
                val file = File(pendingPath)
                if (file.exists()) {
                    file.delete()
                }
            }
        }

        runCatching {
            val dir = File(context.cacheDir, "updates")
            if (dir.exists() && dir.isDirectory) {
                dir.listFiles()?.forEach { child ->
                    runCatching { child.deleteRecursively() }
                }
            }
        }

        runCatching {
            prefs.edit()
                .remove(KEY_PENDING_APK_PATH)
                .remove(KEY_DOWNLOADED_FOR_VERSION_CODE)
                .remove(KEY_DOWNLOADED_AT_MS)
                .remove(KEY_PENDING_URL)
                .remove(KEY_AWAITING_INSTALL_PERMISSION)
                .commit()
        }
    }
}

class AppUpdatedReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        if (intent?.action == Intent.ACTION_MY_PACKAGE_REPLACED) {
            ApkUpdateCleaner.cleanupDownloadedApks(context.applicationContext)
        }
    }
}
