package com.ashmeet.hyperlauncher.skin

import android.content.Context
import android.net.Uri
import android.util.Base64
import com.ashmeet.hyperbackend.authenticator.AuthType
import com.ashmeet.hyperbackend.authenticator.accounts.Account
import com.ashmeet.hyperbackend.authenticator.accounts.Accounts
import com.ashmeet.hyperbackend.lifecycle.ContextExecutor
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.security.MessageDigest
import java.security.SecureRandom

object WebsiteWardrobe {
    private const val SITE = "https://insane.insanehost.qzz.io"
    private val tokenFormat = Regex("[a-zA-Z0-9_-]{43}")
    private val filenameFormat = Regex("[0-9a-f]{64}-(STEVE|ALEX).png")
    private fun base64(bytes: ByteArray) = Base64.encodeToString(bytes, Base64.NO_WRAP or Base64.NO_PADDING or Base64.URL_SAFE)
    private fun profile(context: Context, account: Account): File {
        require(account.authType == AuthType.LOCAL && account.mSaveLocation?.isFile == true)
        val name = account.mSaveLocation.canonicalPath.toByteArray().sha256Hex()
        return File(context.noBackupFilesDir, "wardrobe/$name")
    }
    private fun read(file: File) = if (file.isFile) JSONObject(file.readText()) else JSONObject()

    private fun write(file: File, bytes: ByteArray) {
        val dir = file.parentFile ?: throw IOException("Cannot open wardrobe storage.")
        if (!dir.isDirectory && !dir.mkdirs()) throw IOException("Cannot open wardrobe storage.")
        val temp = File.createTempFile(".saving-", ".tmp", dir)
        try {
            temp.writeBytes(bytes)
            Files.move(temp.toPath(),file.toPath(),StandardCopyOption.ATOMIC_MOVE,StandardCopyOption.REPLACE_EXISTING)
        } finally { temp.delete() }
    }
    private fun stateFile(dir: File) = File(dir,"device.json")
    private fun cached(dir: File, state: JSONObject): File? {
        val name = state.optString("skin")
        if (!filenameFormat.matches(name)) return null
        return File(dir,name).takeIf { it.isFile }
    }
    fun skin(account: Account?): File? {
        if (account == null || account.authType != AuthType.LOCAL || account.mSaveLocation == null) return null
        return runCatching {
            val dir = profile(ContextExecutor.getContext(),account)
            cached(dir,read(stateFile(dir)))
        }.getOrNull()
    }
    fun linked(context: Context, account: Account) = stateFile(profile(context,account)).isFile

    @Synchronized fun begin(context: Context, account: Account): Uri =
        startLink(File(profile(context,account),"pending.json"), "skins", "")

    private fun loginFile(context: Context) = File(context.noBackupFilesDir,"google-login/pending.json")
    @Synchronized fun beginLogin(context: Context, name: String): Uri {
        require(name.isEmpty() || name.matches(Regex("[A-Za-z0-9_]{3,16}"))) { "Use 3–16 letters, numbers or underscores." }
        return startLink(loginFile(context), "launcher-login", name)
    }
    private fun startLink(file: File, route: String, name: String): Uri {
        val verifier = base64(ByteArray(32).also { SecureRandom().nextBytes(it) })
        val pending = JSONObject().put("verifier",verifier).put("created",System.currentTimeMillis())
        write(file,pending.put("name",name).toString().toByteArray())
        val challenge = base64(MessageDigest.getInstance("SHA-256").digest(verifier.toByteArray()))
        return Uri.parse("$SITE/$route#launcher=$challenge")
    }

    private fun connection(path: String, method: String, token: String? = null) =
        (URL("$SITE/api/wardrobe/$path").openConnection() as HttpURLConnection).apply {
            requestMethod = method
            instanceFollowRedirects = false
            connectTimeout = 7000
            readTimeout = 9000
            useCaches = false
            token?.let { setRequestProperty("Authorization","Bearer $it") }
        }

    private fun bytes(conn: HttpURLConnection, limit: Int): ByteArray {
        conn.inputStream.use { input ->
            val output = java.io.ByteArrayOutputStream()
            val buffer = ByteArray(4096)
            while (true) {
                val n = input.read(buffer)
                if (n < 0) break
                if (output.size() + n > limit) throw IOException("Wardrobe response is too large.")
                output.write(buffer,0,n)
            }
            return output.toByteArray()
        }
    }

    private fun redeem(pending: JSONObject, code: String): JSONObject {
        require(tokenFormat.matches(code)) { "Invalid website link." }
        val verifier = pending.optString("verifier")
        require(tokenFormat.matches(verifier) && System.currentTimeMillis()-pending.optLong("created") in 0..900000L) {
            "Open Website skin from this local profile and sign in again."
        }
        val conn = connection("redeem","POST")
        return try {
            conn.doOutput = true
            conn.setRequestProperty("Content-Type","application/json")
            conn.outputStream.use { it.write(JSONObject().put("code",code).put("verifier",verifier).toString().toByteArray()) }
            if (conn.responseCode != 200) throw IOException("Link expired or unavailable. Sign in again from this launcher.")
            JSONObject(String(bytes(conn,2048))).also {
                if (!tokenFormat.matches(it.optString("token"))) throw IOException("Invalid website response.")
            }
        } finally { conn.disconnect() }
    }

    @Synchronized fun login(context: Context, code: String): Account {
        val file = loginFile(context)
        val pending = read(file)
        val grant = redeem(pending,code)
        val key = grant.getString("profileKey")
        require(tokenFormat.matches(key)) { "Invalid Google profile." }
        val profiles = Accounts.load().accounts
        val account = profiles.firstOrNull { it.authType == AuthType.LOCAL && it.googleProfileKey == key } ?: run {
            val chosen = pending.optString("name").ifEmpty { "Player_" + key.filter { it.isLetterOrDigit() }.take(9) }
            require(profiles.none { it.username.equals(chosen,ignoreCase=true) }) { "That player name already exists. Sign in again with another name." }
            val prepared = SkinManager.instance.prepareAccount(chosen)
            Accounts.create {
                it.username = chosen
                it.profileId = prepared.profileId
                it.googleProfileKey = key
            }
        }
        saveGrant(profile(context,account),grant.getString("token"))
        Accounts.setCurrent(account)
        file.delete()
        return account
    }

    @Synchronized fun finish(context: Context, account: Account, code: String) {
        val dir = profile(context,account)
        val file = File(dir,"pending.json")
        val grant = redeem(read(file),code)
        if (!account.googleProfileKey.isNullOrEmpty()) {
            require(account.googleProfileKey == grant.optString("profileKey")) { "Choose the Google account for this profile." }
        }
        saveGrant(dir,grant.getString("token"))
        file.delete()
    }

    private fun saveGrant(dir: File, token: String) {
        val old = read(stateFile(dir))
        write(stateFile(dir),JSONObject().put("token",token).toString().toByteArray())
        cached(dir,old)?.delete()
        old.optString("token").takeIf(tokenFormat::matches)?.let { revoke(it) }
    }

    private fun revoke(token: String) {
        val conn = connection("device","DELETE",token)
        try { runCatching { conn.responseCode } } finally { conn.disconnect() }
    }

    @Synchronized fun unlink(context: Context, account: Account) {
        val dir = profile(context,account)
        val old = read(stateFile(dir))
        Files.deleteIfExists(stateFile(dir).toPath())
        File(dir,"pending.json").delete()
        cached(dir,old)?.delete()
        old.optString("token").takeIf(tokenFormat::matches)?.let { revoke(it) }
    }

    @Synchronized fun sync(context: Context, account: Account): Boolean {
        val dir = profile(context,account)
        val file = stateFile(dir)
        if (!file.exists()) return false
        val state = read(file)
        val conn = connection("device/skin","GET",state.getString("token"))
        val previous = cached(dir,state)
        try {
            if (previous != null && state.has("etag")) conn.setRequestProperty("If-None-Match",state.getString("etag"))
            when (conn.responseCode) {
                304 -> return false
                401 -> {
                    Files.deleteIfExists(file.toPath())
                    previous?.delete()
                    return true
                }
                204 -> {
                    if (!state.has("skin")) return false
                    state.remove("skin")
                    state.remove("etag")
                }
                200 -> {
                    val data = bytes(conn,64*1024)
                    val parsed = AndroidSkinAnalyzer.prepareSkin(data) ?: throw IOException("The website skin is invalid.")
                    val name = "${parsed.hash}-${parsed.model.name}.png"
                    val skin = File(dir,name)
                    if (!skin.exists()) write(skin,data)
                    state.put("skin",name)
                    state.put("etag",conn.getHeaderField("ETag"))
                }
                else -> throw IOException("Skin sync unavailable. Try again when online.")
            }
            write(file,state.toString().toByteArray())
            if (previous?.name != state.optString("skin")) previous?.delete()
            return true
        } finally { conn.disconnect() }
    }
}
