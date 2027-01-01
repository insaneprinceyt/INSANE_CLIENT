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
import android.widget.ImageView
import android.widget.LinearLayout
import androidx.core.widget.doAfterTextChanged
import com.ashmeet.hyperlauncher.skin.JavaUsernameSkin
import com.ashmeet.hyperlauncher.skin.JavaUsernameSkins
import com.ashmeet.hyperlauncher.utils.skin.SkinLoader
import com.ashmeet.hyperlauncher.extra.ExtraConstants
import com.ashmeet.hyperlauncher.extra.ExtraCore
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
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
                    val skin = ServerSkinSettings.skin(account) ?: WebsiteWardrobe.skin(account) ?: account.skinPath?.let(::File)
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
            hint = "Java username or /skin url command"
            filters = arrayOf(InputFilter.LengthFilter(256))
            setText(savedInstanceState?.getString("command_draft") ?: saved?.let { if (it.startsWith("skin set ")) it.removePrefix("skin set ") else "/$it" }.orEmpty())
            contentDescription = "Java username or skin command"
        }
        val panel = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            val padding = (20 * resources.displayMetrics.density).toInt()
            setPadding(padding, padding / 2, padding, 0)
        }
        panel.addView(TextView(this).apply {
            text = "Choose a public Java skin by username for ${account.username}, or paste a SkinsRestorer upload command. On compatible Fabric versions, the command runs when a multiplayer server offers it. On any version with chat, open the in-game launcher menu and choose Copy skin command to paste it into server chat."
        })
        panel.addView(commandInput)
        val head = ImageView(this).apply { visibility = android.view.View.GONE }
        val size = (64 * resources.displayMetrics.density).toInt()
        panel.addView(head, size, size)
        val status = TextView(this).apply { accessibilityLiveRegion = android.view.View.ACCESSIBILITY_LIVE_REGION_POLITE }
        panel.addView(status)
        val saveImage = Button(this).apply { text = "Save selected skin as PNG" }
        val uploader = Button(this).apply { text = "Open SkinsRestorer uploader" }
        panel.addView(Button(this).apply {
            setText(net.ashmeet.hyperlauncher.R.string.copy_server_skin_command)
            isEnabled = saved != null
            setOnClickListener {
                if (ServerSkinSettings.copyCommand(this@ServerSkinActivity, account)) {
                    message(getString(net.ashmeet.hyperlauncher.R.string.server_skin_command_copied))
                }
            }
        })
        panel.addView(saveImage)
        panel.addView(uploader)
        val dialog = AlertDialog.Builder(this)
            .setTitle("Multiplayer skin")
            .setView(ScrollView(this).apply { addView(panel) })
            .setPositiveButton("Save skin", null)
            .setNeutralButton("Turn off", null)
            .setNegativeButton("Close") { _, _ -> finish() }
            .setOnCancelListener { finish() }
            .show()
        dialog.window?.setSoftInputMode(android.view.WindowManager.LayoutParams.SOFT_INPUT_STATE_ALWAYS_HIDDEN)
        var previewJob: Job? = null
        var resolved: JavaUsernameSkin? = null
        val saveButton = dialog.getButton(AlertDialog.BUTTON_POSITIVE)

        fun save(command: String?, skin: JavaUsernameSkin? = null) {
            saveButton.isEnabled = false
            commandInput.isEnabled = false
            lifecycleScope.launch {
                try {
                    withContext(Dispatchers.IO) { ServerSkinSettings.save(this@ServerSkinActivity, account, command, skin) }
                    ExtraCore.setValue(ExtraConstants.REFRESH_ACCOUNT_SPINNER, true)
                    message(if (command == null) "Automatic server skin is off." else "Skin saved for ${account.username}.")
                    finish()
                } catch (e: IOException) {
                    message("Could not save the setting. Please try again.")
                } finally {
                    commandInput.isEnabled = true
                    saveButton.isEnabled = true
                }
            }
        }

        fun preview(command: String, saveAfter: Boolean) {
            val name = command.removePrefix("skin set ")
            previewJob?.cancel()
            previewJob = lifecycleScope.launch {
                if (!saveAfter) delay(650)
                status.text = "Looking up $name…"
                try {
                    val result = withContext(Dispatchers.IO) {
                        val skin = JavaUsernameSkins.lookup(name)
                        val options = BitmapFactory.Options().apply { inJustDecodeBounds = true }
                        BitmapFactory.decodeByteArray(skin.png, 0, skin.png.size, options)
                        if (options.outWidth != 64 || options.outHeight !in setOf(32, 64)) throw IOException("Unsupported skin size.")
                        val bitmap = BitmapFactory.decodeByteArray(skin.png, 0, skin.png.size)
                            ?: throw IOException("Could not open this skin.")
                        try { skin to SkinLoader.getAvatar(bitmap, 128) } finally { bitmap.recycle() }
                    }
                    resolved = result.first
                    head.setImageBitmap(result.second)
                    head.contentDescription = "${result.first.name} skin preview"
                    head.visibility = android.view.View.VISIBLE
                    status.text = result.first.name
                    if (saveAfter) save(command, result.first)
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    status.text = e.localizedMessage ?: "Skin lookup failed. Tap Save skin to retry."
                }
            }
        }

        fun updatePreview() {
            previewJob?.cancel()
            resolved = null
            head.setImageDrawable(null)
            head.visibility = android.view.View.GONE
            status.text = ""
            val command = JoinSkinCommand.normalize(commandInput.text.toString())
            if (command != null && command.startsWith("skin set ")) preview(command, false)
        }
        commandInput.doAfterTextChanged { updatePreview() }
        updatePreview()
        saveButton.setOnClickListener {
            val command = JoinSkinCommand.normalize(commandInput.text.toString())
            when {
                command == null -> commandInput.error = "Enter a Java username (3–16 letters, digits or underscores) or a /skin url command."
                !command.startsWith("skin set ") -> save(command)
                resolved?.name.equals(command.removePrefix("skin set "), ignoreCase = true) -> save(command, resolved)
                else -> preview(command, true)
            }
        }
        dialog.getButton(AlertDialog.BUTTON_NEUTRAL).setOnClickListener {
            previewJob?.cancel()
            if (saveButton.isEnabled) save(null)
        }
        saveImage.setOnClickListener {
            if (ServerSkinSettings.skin(account) == null && WebsiteWardrobe.skin(account) == null && account.skinPath?.let(::File)?.isFile != true) {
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
