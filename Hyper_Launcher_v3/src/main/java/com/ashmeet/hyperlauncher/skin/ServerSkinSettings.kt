package com.ashmeet.hyperlauncher.skin

import android.content.Context
import android.util.AtomicFile
import android.util.Log
import com.ashmeet.hyperbackend.authenticator.AuthType
import com.ashmeet.hyperbackend.authenticator.accounts.Account
import com.ashmeet.hyperlauncher.utils.HyperUtils
import io.insaneclient.serverskin.JoinSkinCommand
import java.io.File
import java.io.FileNotFoundException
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

    fun read(context: Context, account: Account): String? {
        val file = setting(context, account) ?: return null
        return try {
            JoinSkinCommand.normalize(file.openRead().bufferedReader(Charsets.UTF_8).use { it.readText() })
        } catch (_: FileNotFoundException) {
            null
        } catch (_: IOException) {
            null
        }
    }

    fun save(context: Context, account: Account, command: String?) {
        val file = setting(context, account) ?: throw IOException("Choose a local profile.")
        val output = file.startWrite()
        try {
            output.write(command.orEmpty().toByteArray(Charsets.UTF_8))
            file.finishWrite(output)
        } catch (e: Exception) {
            file.failWrite(output)
            throw e
        }
    }

    fun addLaunchArgs(context: Context, account: Account, mainClass: String?, versionId: String, args: MutableList<String>) {
        if (mainClass != "net.fabricmc.loader.impl.launch.knot.KnotClient" &&
            mainClass != "net.fabricmc.loader.launch.knot.KnotClient") return
        val command = read(context, account) ?: return
        try {
            val version = HyperUtils.getVersionInfo(versionId, true)
            val game = version.inheritsFrom ?: version.id
            if (game != "1.21.11" && game != "26.1.1") return
            val directory = File(context.codeCacheDir, "server-skin")
            Files.createDirectories(directory.toPath())
            val jar = File(directory, "helper-$game.jar")
            val temp = File.createTempFile("helper-", ".tmp", directory)
            try {
                context.assets.open("server-skin/$game.jar").use { input ->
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
