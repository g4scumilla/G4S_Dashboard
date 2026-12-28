package com.g4scumilla.dashboard

import android.annotation.SuppressLint
import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL

@SuppressLint("SpecifyJobSchedulerIdRange")
class NotificationPollJobService : JobService() {

    override fun onStartJob(params: JobParameters?): Boolean {
        if (!AppNotificationHelper.hasActiveLogin(applicationContext)) {
            return false
        }

        Thread {
            try {
                pollLatestNotification(applicationContext)
            } catch (_: Exception) {
                // Keep quiet on transient network errors; JobScheduler retries periodically
            } finally {
                jobFinished(params, false)
            }
        }.start()

        return true
    }

    override fun onStopJob(params: JobParameters?): Boolean {
        return false
    }

    companion object {
        private const val JOB_ID = 4107
        private const val POLL_INTERVAL_MS = 15L * 60L * 1000L

        fun pollLatestNotification(context: Context) {
            if (!AppNotificationHelper.hasActiveLogin(context)) return
            val projectId = BuildConfig.FIREBASE_PROJECT_ID.trim()
            val dbId = BuildConfig.FIREBASE_DB_ID.trim()
            val apiKey = BuildConfig.FIREBASE_API_KEY.trim()
            if (projectId.isEmpty() || dbId.isEmpty() || apiKey.isEmpty()) return

            val endpoint =
                "https://firestore.googleapis.com/v1/projects/$projectId/databases/$dbId/documents:runQuery?key=$apiKey"

            val queryJson = JSONObject().apply {
                put(
                    "structuredQuery",
                    JSONObject().apply {
                        put("from", JSONArray().put(JSONObject().put("collectionId", "app_notifications")))
                        put(
                            "where",
                            JSONObject().put(
                                "fieldFilter",
                                JSONObject()
                                    .put("field", JSONObject().put("fieldPath", "createdAtMs"))
                                    .put("op", "GREATER_THAN_OR_EQUAL")
                                    .put("value", JSONObject().put("integerValue", "1700000000000"))
                            )
                        )
                        put(
                            "orderBy",
                            JSONArray().put(
                                JSONObject()
                                    .put("field", JSONObject().put("fieldPath", "createdAtMs"))
                                    .put("direction", "DESCENDING")
                            )
                        )
                        put("limit", 1)
                    }
                )
            }.toString()

            val conn = (URL(endpoint).openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                doOutput = true
                connectTimeout = 10_000
                readTimeout = 15_000
                setRequestProperty("Content-Type", "application/json; charset=UTF-8")
            }

            try {
                OutputStreamWriter(conn.outputStream, Charsets.UTF_8).use { writer ->
                    writer.write(queryJson)
                    writer.flush()
                }
                if (conn.responseCode !in 200..299) return
                val responseText = conn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
                val arr = JSONArray(responseText)
                if (arr.length() == 0) return

                val first = arr.optJSONObject(0) ?: return
                val doc = first.optJSONObject("document") ?: return
                val fields = doc.optJSONObject("fields") ?: return

                val id = fields.optJSONObject("id")?.optString("stringValue")?.trim().orEmpty()
                val title = fields.optJSONObject("title")?.optString("stringValue")?.trim().orEmpty()
                val message = fields.optJSONObject("message")?.optString("stringValue")?.trim().orEmpty()
                val category = fields.optJSONObject("category")?.optString("stringValue")?.trim().orEmpty()
                val actionType = fields.optJSONObject("actionType")?.optString("stringValue")?.trim().orEmpty()
                val actionTarget = fields.optJSONObject("actionTarget")?.optString("stringValue")?.trim().orEmpty()
                val createdMsStr = fields.optJSONObject("createdAtMs")?.optString("integerValue")?.trim().orEmpty()
                val createdAtMs = createdMsStr.toLongOrNull() ?: 0L

                if (id.isEmpty() || title.isEmpty() || createdAtMs <= 0L) return

                val lastNotified = AppNotificationHelper.getLastNotifiedMs(context)
                if (lastNotified == 0L) {
                    AppNotificationHelper.markSeen(context, createdAtMs, id)
                    return
                }
                if (createdAtMs <= lastNotified || AppNotificationHelper.hasSeenNotification(context, id)) {
                    return
                }

                val safeCategory = category.ifEmpty { "general" }
                val safeActionType = actionType.ifEmpty { "none" }
                val isApkUpdate = safeCategory == "apk_update" || safeActionType == "apk_update"
                if (isApkUpdate) {
                    if (AppNotificationHelper.isApkUpdateRedundantByText(title, message, safeCategory, safeActionType)) {
                        AppNotificationHelper.markSeen(context, createdAtMs, id)
                        return
                    }
                    if (!isNewerApkAvailableOnServer()) {
                        AppNotificationHelper.markSeen(context, createdAtMs, id)
                        return
                    }
                }

                AppNotificationHelper.showNotification(
                    context = context,
                    id = id,
                    title = title,
                    message = message,
                    category = safeCategory,
                    actionType = safeActionType,
                    actionTarget = actionTarget,
                    createdAtMs = createdAtMs,
                    forceShow = false
                )
            } finally {
                conn.disconnect()
            }
        }

        private fun isNewerApkAvailableOnServer(): Boolean {
            val baseUrl = BuildConfig.PORTAL_URL.trim().trimEnd('/')
            if (baseUrl.isEmpty()) return false
            val conn = runCatching {
                (URL("$baseUrl/api/app-version?_=${System.currentTimeMillis()}").openConnection() as HttpURLConnection).apply {
                    requestMethod = "GET"
                    connectTimeout = 8_000
                    readTimeout = 10_000
                }
            }.getOrNull() ?: return false
            return try {
                if (conn.responseCode !in 200..299) {
                    false
                } else {
                    val body = conn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
                    val json = JSONObject(body)
                    val ok = json.optBoolean("ok", false)
                    val latestCode = json.optInt("latestVersionCode", 0)
                    ok && latestCode > BuildConfig.VERSION_CODE
                }
            } catch (_: Exception) {
                false
            } finally {
                conn.disconnect()
            }
        }

        fun schedule(context: Context) {
            runCatching {
                val scheduler = context.getSystemService(Context.JOB_SCHEDULER_SERVICE) as? JobScheduler ?: return
                val existing = scheduler.allPendingJobs.any { it.id == JOB_ID }
                if (existing) return

                val component = ComponentName(context, NotificationPollJobService::class.java)
                val jobInfo = JobInfo.Builder(JOB_ID, component)
                    .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                    .setPeriodic(POLL_INTERVAL_MS)
                    .setPersisted(true)
                    .build()
                scheduler.schedule(jobInfo)
            }
        }
    }
}
