package com.g4scumilla.dashboard

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import org.json.JSONObject

object AppNotificationHelper {
    const val CHANNEL_ID = "g4s_portal_updates"
    private const val CHANNEL_NAME = "G4S Cumilla Updates & Alerts"
    private const val CHANNEL_DESC = "Notifications pushed by G4S Cumilla Admin for app updates and branch notices."

    const val PREFS_NOTIF = "g4s_app_notifications"
    const val KEY_LAST_NOTIFIED_MS = "last_notified_ms"
    private const val KEY_LAST_NOTIF_ID = "last_notified_id"
    private const val KEY_SEEN_NOTIF_IDS = "seen_notif_ids"
    private const val MAX_SEEN_IDS = 25

    const val EXTRA_NOTIF_ID = "g4s_notif_id"
    const val EXTRA_NOTIF_TITLE = "g4s_notif_title"
    const val EXTRA_NOTIF_MESSAGE = "g4s_notif_message"
    const val EXTRA_NOTIF_CATEGORY = "g4s_notif_category"
    const val EXTRA_NOTIF_ACTION_TYPE = "g4s_notif_action_type"
    const val EXTRA_NOTIF_ACTION_TARGET = "g4s_notif_action_target"
    const val EXTRA_NOTIF_CREATED_MS = "g4s_notif_created_ms"

    fun hasActiveLogin(context: Context): Boolean {
        return runCatching {
            val prefs = context.getSharedPreferences("g4s_persistent_auth", Context.MODE_PRIVATE)
            val officer = prefs.getString("g4s_att_active_user_v1", "")?.trim().orEmpty()
            val admin = prefs.getString("g4s_ata_active_user_v1", "")?.trim().orEmpty()
            isNonEmptySessionJson(officer) || isNonEmptySessionJson(admin)
        }.getOrDefault(false)
    }

    private fun isNonEmptySessionJson(raw: String): Boolean {
        if (raw.isEmpty() || raw == "{}" || raw == "null") return false
        return raw.contains("usernameKey") || raw.contains("personnelCode") || raw.contains("id")
    }

    fun getLastNotifiedMs(context: Context): Long {
        return runCatching {
            context.getSharedPreferences(PREFS_NOTIF, Context.MODE_PRIVATE)
                .getLong(KEY_LAST_NOTIFIED_MS, 0L)
        }.getOrDefault(0L)
    }

    fun hasSeenNotification(context: Context, notifId: String?): Boolean {
        val cleanId = notifId?.trim().orEmpty()
        if (cleanId.isEmpty()) return false
        return runCatching {
            val prefs = context.getSharedPreferences(PREFS_NOTIF, Context.MODE_PRIVATE)
            if (prefs.getString(KEY_LAST_NOTIF_ID, "") == cleanId) return@runCatching true
            val raw = prefs.getString(KEY_SEEN_NOTIF_IDS, "").orEmpty()
            if (raw.isEmpty()) return@runCatching false
            raw.split(",").any { it == cleanId }
        }.getOrDefault(false)
    }

    fun isApkUpdateRedundantByText(title: String, message: String, category: String, actionType: String): Boolean {
        val isApkUpdate = category == "apk_update" || actionType == "apk_update"
        if (!isApkUpdate) return false
        val versionRegex = Regex("""(?:\bv(?:ersion)?\.?\s*)(\d+(?:\.\d+)+)\b""", RegexOption.IGNORE_CASE)
        val match = versionRegex.find("$title $message") ?: return false
        val mentioned = match.groupValues.getOrNull(1).orEmpty()
        if (mentioned.isEmpty()) return false
        return compareDottedVersions(BuildConfig.VERSION_NAME, mentioned) >= 0
    }

    private fun compareDottedVersions(a: String, b: String): Int {
        val pa = a.split(".").map { it.toIntOrNull() ?: 0 }
        val pb = b.split(".").map { it.toIntOrNull() ?: 0 }
        val len = maxOf(pa.size, pb.size)
        for (i in 0 until len) {
            val da = pa.getOrElse(i) { 0 }
            val db = pb.getOrElse(i) { 0 }
            if (da > db) return 1
            if (da < db) return -1
        }
        return 0
    }

    fun markSeen(context: Context, createdAtMs: Long, notifId: String? = null) {
        if (createdAtMs <= 0L && notifId.isNullOrBlank()) return
        runCatching {
            val prefs = context.getSharedPreferences(PREFS_NOTIF, Context.MODE_PRIVATE)
            val prev = prefs.getLong(KEY_LAST_NOTIFIED_MS, 0L)
            val editor = prefs.edit()
            if (createdAtMs > prev) {
                editor.putLong(KEY_LAST_NOTIFIED_MS, createdAtMs)
            }
            val cleanId = notifId?.trim().orEmpty()
            if (cleanId.isNotEmpty()) {
                editor.putString(KEY_LAST_NOTIF_ID, cleanId)
                val existing = prefs.getString(KEY_SEEN_NOTIF_IDS, "").orEmpty()
                    .split(",")
                    .map { it.trim() }
                    .filter { it.isNotEmpty() && it != cleanId }
                    .toMutableList()
                existing.add(cleanId)
                val trimmed = if (existing.size > MAX_SEEN_IDS) existing.takeLast(MAX_SEEN_IDS) else existing
                editor.putString(KEY_SEEN_NOTIF_IDS, trimmed.joinToString(","))
            }
            editor.commit()
        }
    }

    fun ensureNotificationChannel(context: Context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
        if (nm.getNotificationChannel(CHANNEL_ID) != null) return
        val channel = NotificationChannel(
            CHANNEL_ID,
            CHANNEL_NAME,
            NotificationManager.IMPORTANCE_HIGH
        ).apply {
            description = CHANNEL_DESC
            enableLights(true)
            lightColor = Color.parseColor("#059669")
            enableVibration(true)
        }
        nm.createNotificationChannel(channel)
    }

    fun canPostNotifications(context: Context): Boolean {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                return false
            }
        }
        return NotificationManagerCompat.from(context).areNotificationsEnabled()
    }

    fun showNotification(
        context: Context,
        id: String,
        title: String,
        message: String,
        category: String,
        actionType: String,
        actionTarget: String,
        createdAtMs: Long,
        forceShow: Boolean = false
    ): Boolean {
        val prefs = context.getSharedPreferences(PREFS_NOTIF, Context.MODE_PRIVATE)
        val lastMs = prefs.getLong(KEY_LAST_NOTIFIED_MS, 0L)

        if (id.isNotBlank() && hasSeenNotification(context, id)) {
            return false
        }
        if (!forceShow && createdAtMs > 0L && createdAtMs <= lastMs) {
            return false
        }
        if (isApkUpdateRedundantByText(title, message, category, actionType)) {
            markSeen(context, createdAtMs, id)
            return false
        }

        ensureNotificationChannel(context)
        if (!canPostNotifications(context)) {
            return false
        }

        val cleanTitle = title.trim().ifEmpty { "G4S Cumilla Dashboard Update" }
        val cleanMessage = message.trim().ifEmpty { "Tap to open the G4S Cumilla Dashboard app." }

        val tapIntent = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            putExtra(EXTRA_NOTIF_ID, id)
            putExtra(EXTRA_NOTIF_TITLE, cleanTitle)
            putExtra(EXTRA_NOTIF_MESSAGE, cleanMessage)
            putExtra(EXTRA_NOTIF_CATEGORY, category)
            putExtra(EXTRA_NOTIF_ACTION_TYPE, actionType)
            putExtra(EXTRA_NOTIF_ACTION_TARGET, actionTarget)
            putExtra(EXTRA_NOTIF_CREATED_MS, createdAtMs)
        }

        val reqCode = (id.ifBlank { cleanTitle }.hashCode() and 0x7fffffff)
        val contentPendingIntent = PendingIntent.getActivity(
            context,
            reqCode,
            tapIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val builder = NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_notification_bell)
            .setColor(Color.parseColor("#059669"))
            .setContentTitle(cleanTitle)
            .setContentText(cleanMessage)
            .setStyle(NotificationCompat.BigTextStyle().bigText(cleanMessage))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_MESSAGE)
            .setAutoCancel(true)
            .setContentIntent(contentPendingIntent)

        if (actionType == "apk_update") {
            builder.addAction(
                R.drawable.ic_notification_bell,
                "Update App",
                contentPendingIntent
            )
        }

        val notifyId = if (reqCode != 0) reqCode else (System.currentTimeMillis() % 100000L).toInt()
        val posted = runCatching {
            NotificationManagerCompat.from(context).notify(notifyId, builder.build())
            true
        }.getOrDefault(false)
        if (posted && createdAtMs > 0L) {
            markSeen(context, createdAtMs, id)
        }
        return posted
    }

    fun extractPayloadFromIntent(intent: Intent?): JSONObject? {
        if (intent == null) return null
        val id = intent.getStringExtra(EXTRA_NOTIF_ID) ?: return null
        val actionType = intent.getStringExtra(EXTRA_NOTIF_ACTION_TYPE) ?: "none"
        val actionTarget = intent.getStringExtra(EXTRA_NOTIF_ACTION_TARGET) ?: ""
        val title = intent.getStringExtra(EXTRA_NOTIF_TITLE) ?: ""
        val message = intent.getStringExtra(EXTRA_NOTIF_MESSAGE) ?: ""
        val category = intent.getStringExtra(EXTRA_NOTIF_CATEGORY) ?: "general"
        val createdAtMs = intent.getLongExtra(EXTRA_NOTIF_CREATED_MS, 0L)
        return JSONObject().apply {
            put("id", id)
            put("title", title)
            put("message", message)
            put("category", category)
            put("actionType", actionType)
            put("actionTarget", actionTarget)
            put("createdAtMs", createdAtMs)
        }
    }

    fun clearIntentNotificationExtras(intent: Intent?) {
        if (intent == null) return
        intent.removeExtra(EXTRA_NOTIF_ID)
        intent.removeExtra(EXTRA_NOTIF_TITLE)
        intent.removeExtra(EXTRA_NOTIF_MESSAGE)
        intent.removeExtra(EXTRA_NOTIF_CATEGORY)
        intent.removeExtra(EXTRA_NOTIF_ACTION_TYPE)
        intent.removeExtra(EXTRA_NOTIF_ACTION_TARGET)
        intent.removeExtra(EXTRA_NOTIF_CREATED_MS)
    }
}
