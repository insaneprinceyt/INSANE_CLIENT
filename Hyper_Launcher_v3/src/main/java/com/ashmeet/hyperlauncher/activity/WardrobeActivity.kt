package com.ashmeet.hyperlauncher.activity

import android.app.AlertDialog
import android.content.Intent
import android.os.Bundle
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.lifecycle.lifecycleScope
import com.ashmeet.hyperbackend.authenticator.AuthType
import com.ashmeet.hyperbackend.authenticator.accounts.Accounts
import com.ashmeet.hyperlauncher.extra.ExtraConstants
import com.ashmeet.hyperlauncher.extra.ExtraCore
import com.ashmeet.hyperlauncher.skin.WebsiteWardrobe
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

class WardrobeActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val account = runCatching { Accounts.getCurrent() }.getOrNull()
        fun perform(returnToLauncher: Boolean = false, action: () -> String) {
            lifecycleScope.launch {
                try {
                    val result = withContext(Dispatchers.IO) { action() }
                    ExtraCore.setValue(ExtraConstants.REFRESH_ACCOUNT_SPINNER,true)
                    message(result)
                    if (returnToLauncher) {
                        startActivity(Intent(this@WardrobeActivity,LauncherActivity::class.java)
                            .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP))
                    }
                } catch (e: CancellationException) { throw e }
                catch (e: Exception) { message(e.localizedMessage ?: "Could not connect to your wardrobe.") }
                finally { finish() }
            }
        }
        if (intent.action == "com.insaneclient.ADD_GOOGLE_ACCOUNT") {
            val input = android.widget.EditText(this).apply {
                hint = "Local player name (optional)"
                isSingleLine = true
                filters = arrayOf(android.text.InputFilter.LengthFilter(16))
            }
            AlertDialog.Builder(this).setTitle("Continue with Google")
                .setMessage("Sign in to INSANE CLIENT and sync your skin. Your first sign-in creates a local-play profile. An existing Google profile keeps its name.")
                .setView(input).setNegativeButton("Cancel") { _, _ -> finish() }
                .setOnCancelListener { finish() }
                .setPositiveButton("Continue") { _,_ ->
                    try { startActivity(Intent(Intent.ACTION_VIEW,WebsiteWardrobe.beginLogin(this,input.text.toString().trim()))) }
                    catch (e: Exception) { message(e.localizedMessage ?: "Could not open Google sign-in.") }
                    finish()
                }.show()
            return
        }
        val uri = intent.data
        if (intent.action == Intent.ACTION_VIEW && uri?.scheme == "insaneclient-red" &&
            uri.host == "wardrobe" && uri.path == "/signin") {
            perform(returnToLauncher = true) {
                val signed = WebsiteWardrobe.login(this,uri.getQueryParameter("code").orEmpty())
                val synced = runCatching { WebsiteWardrobe.sync(this,signed) }.isSuccess
                if (synced) "Signed in with Google as ${signed.username}." else "Signed in. Your skin will sync when online."
            }
            return
        }
        if (account == null || account.authType != AuthType.LOCAL) {
            message("Select a local Minecraft profile first.")
            finish()
            return
        }
        if (intent.action == Intent.ACTION_VIEW) {
            val uri = intent.data
            if (uri?.scheme != "insaneclient-red" || uri.host != "wardrobe" || uri.path != "/complete") {
                finish()
                return
            }
            val code = uri.getQueryParameter("code").orEmpty()
            perform {
                WebsiteWardrobe.finish(this,account,code)
                WebsiteWardrobe.sync(this,account)
                if (WebsiteWardrobe.skin(account) == null) "Linked. Save a skin on the website to wear it."
                else "Website skin applied to ${account.username}."
            }
            return
        }
        val linked = WebsiteWardrobe.linked(this,account)
        val dialog = AlertDialog.Builder(this).setTitle("Website skin")
            .setMessage(if (linked) "Website skin sync is on for ${account.username}." else "Link ${account.username} to your INSANE CLIENT website wardrobe. Sign in with the same Google account you used to save your skin.")
            .setNegativeButton("Close") { _,_ -> finish() }
            .setOnCancelListener { finish() }
        if (linked) {
            dialog.setPositiveButton("Sync now") { _,_ -> perform {
                WebsiteWardrobe.sync(this,account)
                when {
                    !WebsiteWardrobe.linked(this,account) -> "Link expired. Open Website skin to sign in again."
                    WebsiteWardrobe.skin(account) == null -> "Your wardrobe has no saved skin."
                    else -> "Your website skin is up to date."
                }
            } }
            dialog.setNeutralButton("Disconnect") { _,_ -> perform {
                WebsiteWardrobe.unlink(this,account)
                "Website skin disconnected."
            } }
        } else {
            dialog.setPositiveButton("Sign in") { _,_ ->
                try { startActivity(Intent(Intent.ACTION_VIEW,WebsiteWardrobe.begin(this,account))) }
                catch (_: Exception) { message("Could not open the sign-in page.") }
                finish()
            }
        }
        dialog.show()
    }
    private fun message(text: String) = Toast.makeText(this,text,Toast.LENGTH_LONG).show()
}
