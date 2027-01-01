package com.ashmeet.hyperlauncher.skin

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.util.AtomicFile
import android.util.Log
import com.ashmeet.hyperbackend.lifecycle.ContextExecutor
import com.ashmeet.hyperbackend.authenticator.AuthType
import com.ashmeet.hyperbackend.authenticator.accounts.Account
import io.insaneclient.serverskin.JoinSkinCommand
import java.io.File
import java.io.IOException
import java.nio.file.Files
import java.nio.file.StandardCopyOption

object ServerSkinSettings {
    private fun setting(context: Context, account: Account): AtomicFile? {
        val profile = account.mSaveLocation ?: return null
        if (account.authType != AuthType.LOCAL) return null
        val name = profile.absolutePath.toByteArray(Charsets.UTF_8).sha256Hex()
        return AtomicFile(File(context.noBackupFilesDir, "server-skins/$name"))
    }

    private data class Selection(val command: String?, val texture: File?)
    private val filename = Regex("[0-9a-f]{64}-(?:ALEX|STEVE)\\.png")

    private fun selection(context: Context, account: Account): Selection? {
        val file = setting(context, account) ?: return null
        return try {
            file.openRead().bufferedReader(Charsets.UTF_8).use { input ->
                val first = input.readLine()
                val command = if (first == "gallery") null else JoinSkinCommand.normalize(first) ?: return null
                val name = input.readLine()
                val texture = if (name != null && filename.matches(name)) {
                    File(file.baseFile.parentFile, "textures/$name").takeIf { it.isFile }
                } else null
                Selection(command, texture)
            }
        } catch (_: IOException) {
            null
        }
    }

    fun read(context: Context, account: Account): String? = selection(context, account)?.command

    @JvmStatic
    fun copyCommand(context: Context, account: Account?): Boolean {
        val command = account?.let { read(context, it) } ?: return false
        val clipboard = context.getSystemService(ClipboardManager::class.java) ?: return false
        clipboard.setPrimaryClip(ClipData.newPlainText("Minecraft skin command", "/$command"))
        return true
    }

    fun skin(account: Account?): File? {
        if (account?.authType != AuthType.LOCAL || account.mSaveLocation == null) return null
        return selection(ContextExecutor.getContext(), account)?.texture
    }

    @Synchronized
    fun save(context: Context, account: Account, command: String?, skin: JavaUsernameSkin? = null) {
        val settings = setting(context, account) ?: throw IOException("Choose a local profile.")
        var value = command.orEmpty()
        if (skin != null) {
            require(command.equals("skin set ${skin.name}", ignoreCase = true))
            val model = if (skin.slim) "ALEX" else "STEVE"
            val name = "${skin.png.sha256Hex()}-$model.png"
            val target = File(settings.baseFile.parentFile, "textures/$name")
            if (!target.isFile) write(AtomicFile(target), skin.png)
            value = "skin set ${skin.name}\n$name"
        }
        write(settings, value.toByteArray(Charsets.UTF_8))
    }

    @Synchronized
    fun selectGallerySkin(context: Context, account: Account, uuid: String, png: ByteArray) {
        val settings = setting(context, account) ?: return
        require(uuid.matches(Regex("[0-9a-f]{32}")))
        val prepared = AndroidSkinAnalyzer.prepareSkin(png) ?: throw IOException("Invalid skin PNG.")
        val name = "${prepared.hash}-${prepared.model.name}.png"
        val target = File(settings.baseFile.parentFile, "textures/$name")
        if (!target.isFile) write(AtomicFile(target), png)
        val automatic = read(context, account) != null
        val model = if (prepared.model.name == "ALEX") "slim" else "classic"
        val first = if (automatic) "skin url \"https://minesk.in/$uuid\" $model" else "gallery"
        write(settings, "$first\n$name".toByteArray(Charsets.UTF_8))
    }

    @Synchronized
    fun clearGalleryChoice(context: Context, account: Account) {
        val current = selection(context, account) ?: return
        if (current.texture != null && current.command?.startsWith("skin set ") != true) {
            setting(context, account)?.let { write(it, byteArrayOf()) }
        }
    }

    private fun write(file: AtomicFile, bytes: ByteArray) {
        val output = file.startWrite()
        try {
            output.write(bytes)
            file.finishWrite(output)
        } catch (e: Exception) {
            file.failWrite(output)
            throw e
        }
    }

    fun addLaunchArgs(context: Context, account: Account, mainClass: String?, args: MutableList<String>) {
        if (mainClass != "net.fabricmc.loader.impl.launch.knot.KnotClient" &&
            mainClass != "net.fabricmc.loader.launch.knot.KnotClient") return
        val command = read(context, account) ?: return
        try {
            val directory = File(context.codeCacheDir, "server-skin")
            Files.createDirectories(directory.toPath())
            val jar = File(directory, "server-skin.jar")
            val temp = File.createTempFile("helper-", ".tmp", directory)
            try {
                context.assets.open("server-skin/universal.jar").use { input ->
                    temp.outputStream().use { output -> input.copyTo(output) }
                }
                Files.move(temp.toPath(), jar.toPath(), StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING)
            } finally {
                temp.delete()
            }
            val prefix = "-Dfabric.addMods="
            val existing = args.lastOrNull { it.startsWith(prefix) }?.removePrefix(prefix)
            args.removeAll { it.startsWith(prefix) }
            args.add(prefix + listOfNotNull(existing?.takeIf { it.isNotEmpty() }, jar.absolutePath).joinToString(File.pathSeparator))
            args.add("-D${JoinSkinCommand.PROPERTY}=$command")
        } catch (e: Exception) {
            Log.w("ServerSkin", "Could not load the optional multiplayer skin helper", e)
        }
    }
}
