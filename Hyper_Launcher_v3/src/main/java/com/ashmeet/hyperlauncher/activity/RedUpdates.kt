package com.ashmeet.hyperlauncher.activity

import android.app.AlertDialog
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.provider.Settings
import android.widget.Toast
import androidx.core.content.FileProvider
import androidx.fragment.app.FragmentActivity
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.*
import net.ashmeet.hyperlauncher.BuildConfig
import org.json.JSONObject
import java.io.File
import java.net.URL
import java.security.MessageDigest

object RedUpdates {
    private var busy = false
    private const val site = "https://insane.insanehost.qzz.io"
    private const val repo = "https://github.com/insaneprinceyt/INSANE_CLIENT/releases/download"

    fun onResume(activity: FragmentActivity) {
        if (activity.packageName != "com.insaneclient.launcher.red") return
        val prefs = activity.getSharedPreferences("redUpdates", 0)
        val pending = prefs.getString("permissionUpdate", null)
        if (pending == null) {
            check(activity, false)
            return
        }
        prefs.edit().remove("permissionUpdate").apply()
        if (!activity.packageManager.canRequestPackageInstalls()) return
        val update = JSONObject(pending)
        if (update.getInt("code") > BuildConfig.VERSION_CODE)
            download(activity, update.getString("version"), update.getInt("code"), update.getString("digest"))
    }

    fun check(activity: FragmentActivity, manual: Boolean) {
        if (activity.packageName != "com.insaneclient.launcher.red" || busy) return
        val prefs = activity.getSharedPreferences("redUpdates",0)
        val now = System.currentTimeMillis()
        if (!manual && now - prefs.getLong("last",0) < 86400000) return
        busy = true
        activity.lifecycleScope.launch {
            try {
                val info = withContext(Dispatchers.IO) {
                    val con = URL("$site/red-update.json").openConnection()
                    con.connectTimeout=10000
                    con.readTimeout=12000
                    con.useCaches=false
                    JSONObject(con.getInputStream().bufferedReader().use { it.readText() })
                }
                val version = info.getString("version")
                val code = info.getInt("code")
                val digest = info.getString("sha256")
                require(version.matches(Regex("[0-9]+[.][0-9]+[.][0-9]+")) && digest.matches(Regex("[a-f0-9]{64}")))
                if (activity.isFinishing || !activity.lifecycle.currentState.isAtLeast(androidx.lifecycle.Lifecycle.State.RESUMED)) return@launch
                prefs.edit().putLong("last",now).apply()
                if (code <= BuildConfig.VERSION_CODE) {
                    if (manual) Toast.makeText(activity,"Red is up to date",Toast.LENGTH_SHORT).show()
                } else {
                    AlertDialog.Builder(activity).setTitle("Update Red to $version?")
                        .setMessage("Download the signed APK and open Android’s update confirmation?")
                        .setNegativeButton("Later",null)
                        .setPositiveButton("Download") { _,_ -> download(activity,version,code,digest) }.show()
                }
            } catch (e: CancellationException) { throw e }
            catch (_: Exception) {
                if (manual) Toast.makeText(activity,"Update check failed. Please retry.",Toast.LENGTH_LONG).show()
            } finally { busy=false }
        }
    }

    @Suppress("DEPRECATION")
    private fun download(a: FragmentActivity, version:String, code:Int, digest:String) {
        if (busy) return
        if (!a.packageManager.canRequestPackageInstalls()) {
            AlertDialog.Builder(a).setTitle("Android permission required")
                .setMessage("Allow installs from INSANE CLIENT, then return here to continue your update.")
                .setNegativeButton("Cancel",null).setPositiveButton("Settings") { _,_ ->
                    val update = JSONObject().put("version", version).put("code", code).put("digest", digest)
                    val prefs = a.getSharedPreferences("redUpdates", 0)
                    prefs.edit().putString("permissionUpdate", update.toString()).apply()
                    runCatching { a.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:"+a.packageName))) }
                        .onFailure {
                            prefs.edit().remove("permissionUpdate").apply()
                            Toast.makeText(a, "Open Android Settings and allow installs from INSANE CLIENT.", Toast.LENGTH_LONG).show()
                        }
                }.show()
            return
        }
        busy=true
        val progress=AlertDialog.Builder(a).setTitle("Downloading Red $version").setMessage("Checking download…").setCancelable(false).show()
        a.lifecycleScope.launch {
            val folder=File(a.cacheDir,"updates")
            val temp=File(folder,"pending.apk")
            try {
                val apk=withContext(Dispatchers.IO) {
                    folder.mkdirs()
                    val con=URL("$repo/android-red-v$version/INSANE-CLIENT-$version-red-android.apk").openConnection()
                    con.connectTimeout=20000
                    con.readTimeout=30000
                    val sha=MessageDigest.getInstance("SHA-256")
                    con.getInputStream().use { input ->
                        temp.outputStream().use { out ->
                            val buf=ByteArray(65536)
                            var total=0L
                            var shown=-1L
                            while(true) {
                                currentCoroutineContext().ensureActive()
                                val n=input.read(buf)
                                if(n<0)break
                                total+=n
                                require(total<=512L*1024*1024)
                                sha.update(buf,0,n)
                                out.write(buf,0,n)
                                val mib=total/1048576
                                if(mib!=shown) {
                                    shown=mib
                                    withContext(Dispatchers.Main){ progress.setMessage("$mib MiB downloaded") }
                                }
                            }
                        }
                    }
                    require(sha.digest().joinToString(""){"%02x".format(it)}==digest)
                    val pm=a.packageManager
                    val next=checkNotNull(pm.getPackageArchiveInfo(temp.path,PackageManager.GET_SIGNATURES))
                    val own=pm.getPackageInfo(a.packageName,PackageManager.GET_SIGNATURES)
                    require(next.packageName==a.packageName && next.versionCode==code && code>own.versionCode)
                    require(next.signatures?.singleOrNull()!=null && next.signatures.contentEquals(own.signatures))
                    File(folder,"red.apk").also { check(temp.renameTo(it)) }
                }
                val uri=FileProvider.getUriForFile(a,a.packageName+".updates",apk)
                a.startActivity(Intent(Intent.ACTION_VIEW).setDataAndType(uri,"application/vnd.android.package-archive")
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION))
            } catch (e: CancellationException) {throw e}
            catch (_:Exception) {Toast.makeText(a,"Update failed. Keep your launcher installed and tap Check for updates to retry.",Toast.LENGTH_LONG).show()}
            finally {temp.delete();progress.dismiss();busy=false}
        }
    }
}
