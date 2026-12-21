package com.ashmeet.hyperlauncher.activity

import android.content.Context
import android.os.SystemClock
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.util.UUID

object LauncherUsage {
    private var lastAttempt: Long? = null
    fun enabled(context: Context) = context.getSharedPreferences("usage", Context.MODE_PRIVATE).getBoolean("enabled",false)
    fun setEnabled(context: Context, value: Boolean) {
        context.getSharedPreferences("usage", Context.MODE_PRIVATE).edit().putBoolean("enabled",value).apply()
    }

    @Synchronized fun report(context: Context) {
        if (!enabled(context) || context.packageName != "com.insaneclient.launcher.red") return
        val now = SystemClock.elapsedRealtime()
        if (lastAttempt?.let { now-it < 300_000 } == true) return
        lastAttempt = now
        try {
            val file = File(context.noBackupFilesDir,"usage-installation-id")
            val id = if (file.isFile) UUID.fromString(file.readText()) else UUID.randomUUID().also { file.writeText(it.toString()) }
            val conn = URL("https://insane.insanehost.qzz.io/api/usage/heartbeat").openConnection() as HttpURLConnection
            try {
                conn.instanceFollowRedirects=false
                conn.connectTimeout=5000
                conn.readTimeout=5000
                conn.requestMethod="POST"
                conn.doOutput=true
                conn.setRequestProperty("Content-Type","application/json")
                val data=JSONObject().put("installation",id.toString()).put("platform","android")
                conn.outputStream.use { it.write(data.toString().toByteArray()) }
                conn.responseCode
            } finally { conn.disconnect() }
        } catch (_: Exception) { /* Reporting is optional when offline. */ }
    }
}
