package com.ashmeet.hyperlauncher.activity

import android.app.AlertDialog
import android.content.ActivityNotFoundException
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.os.Bundle
import android.widget.Toast
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.text.InputFilter
import com.ashmeet.hyperlauncher.skin.ServerSkinSettings
import io.insaneclient.serverskin.JoinSkinCommand
import androidx.activity.ComponentActivity
import androidx.activity.result.contract.ActivityResultContracts
import androidx.lifecycle.lifecycleScope
import com.ashmeet.hyperbackend.authenticator.AuthType
import com.ashmeet.hyperbackend.authenticator.accounts.Accounts
import com.ashmeet.hyperlauncher.skin.WebsiteWardrobe
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File
import java.io.IOException

class ServerSkinActivity : ComponentActivity() {
    private val savePng = registerForActivityResult(ActivityResultContracts.CreateDocument("image/png")) { uri ->
        if (uri == null) return@registerForActivityResult
        lifecycleScope.launch {
            try {
                withContext(Dispatchers.IO) {
                    val account = Accounts.getCurrent()
                    require(account != null && account.authType == AuthType.LOCAL &&
                        account.mSaveLocation?.absolutePath == selectedProfile) { "Select the same local profile and try again." }
                    val skin = WebsiteWardrobe.skin(account) ?: account.skinPath?.let(::File)
                    if (skin == null || !skin.isFile) throw IOException("Choose a skin for this profile first.")
                    val dimensions = BitmapFactory.Options().apply { inJustDecodeBounds = true }
                    BitmapFactory.decodeFile(skin.absolutePath, dimensions)
                    if (dimensions.outWidth != 64 || dimensions.outHeight !in setOf(32, 64)) {
                        throw IOException("Choose a 64×32 or 64×64 skin first.")
                    }
                    val bitmap = BitmapFactory.decodeFile(skin.absolutePath)
                        ?: throw IOException("Could not read the selected skin.")
                    try {
                        val output = contentResolver.openOutputStream(uri, "wt")
                            ?: throw IOException("Could not open the selected destination.")
                        output.use {
                            if (!bitmap.compress(Bitmap.CompressFormat.PNG, 100, it)) {
                                throw IOException("Could not save the skin PNG.")
                            }
                        }
                    } finally {
                        bitmap.recycle()
                    }
                }
                message("Skin PNG saved. Open the uploader when you are ready.")
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                message(e.localizedMessage ?: "Could not save the skin PNG.")
            }
        }
    }
    private var selectedProfile: String? = null
    private lateinit var commandInput: EditText

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val account = Accounts.getCurrent()
        selectedProfile = savedInstanceState?.getString("profile") ?: account?.mSaveLocation?.absolutePath
        if (account == null || account.authType != AuthType.LOCAL || selectedProfile == null ||
            account.mSaveLocation?.absolutePath != selectedProfile) {
            message("Choose a local profile first.")
            finish()
            return
        }
        val saved = ServerSkinSettings.read(this, account)
        commandInput = EditText(this).apply {
            setSingleLine()
            hint = "/skin url \"https://minesk.in/…\" slim"
            filters = arrayOf(InputFilter.LengthFilter(256))
            setText(savedInstanceState?.getString("command_draft") ?: saved?.let { "/$it" }.orEmpty())
            contentDescription = "Skin command from SkinsRestorer"
        }
        val panel = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            val padding = (20 * resources.displayMetrics.density).toInt()
            setPadding(padding, padding / 2, padding, 0)
        }
        panel.addView(TextView(this).apply {
            text = "Save a skin command for ${account.username}. On Fabric 1.21.11 and 26.1.1 it runs once after joining each server that offers /skin url. Other players can see the skin if the server applies it."
        })
        panel.addView(commandInput)
        val saveImage = Button(this).apply { text = "Save selected skin as PNG" }
        val uploader = Button(this).apply { text = "Open SkinsRestorer uploader" }
        panel.addView(saveImage)
        panel.addView(uploader)
        val dialog = AlertDialog.Builder(this)
            .setTitle("Multiplayer skin")
            .setView(ScrollView(this).apply { addView(panel) })
            .setPositiveButton("Save command", null)
            .setNeutralButton("Turn off", null)
            .setNegativeButton("Close") { _, _ -> finish() }
            .setOnCancelListener { finish() }
            .show()
        dialog.window?.setSoftInputMode(android.view.WindowManager.LayoutParams.SOFT_INPUT_STATE_ALWAYS_HIDDEN)
        fun save(command: String?) {
            try {
                ServerSkinSettings.save(this, account, command)
                message(if (command == null) "Automatic skin command is off." else "Skin command saved for ${account.username}.")
                finish()
            } catch (_: IOException) {
                message("Could not save the setting. Please try again.")
            }
        }
        dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
            val command = JoinSkinCommand.normalize(commandInput.text.toString())
            if (command == null) {
                commandInput.error = "Paste the full /skin url command from the uploader."
            } else save(command)
        }
        dialog.getButton(AlertDialog.BUTTON_NEUTRAL).setOnClickListener { save(null) }
        saveImage.setOnClickListener {
            if (WebsiteWardrobe.skin(account) == null && account.skinPath?.let(::File)?.isFile != true) {
                message("Choose a skin for this profile first.")
                return@setOnClickListener
            }
            val name = account.username.replace(Regex("[^A-Za-z0-9_-]"), "_").take(32)
            try {
                savePng.launch("${name}-skin.png")
            } catch (_: ActivityNotFoundException) {
                message("A document picker is required to save the PNG.")
            }
        }
        uploader.setOnClickListener {
            try {
                startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("https://skinsrestorer.net/upload")))
            } catch (_: ActivityNotFoundException) {
                message("Open skinsrestorer.net/upload in a browser.")
            }
        }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        outState.putString("profile", selectedProfile)
        if (::commandInput.isInitialized) outState.putString("command_draft", commandInput.text.toString())
        super.onSaveInstanceState(outState)
    }

    private fun message(text: String) = Toast.makeText(this, text, Toast.LENGTH_LONG).show()
}
