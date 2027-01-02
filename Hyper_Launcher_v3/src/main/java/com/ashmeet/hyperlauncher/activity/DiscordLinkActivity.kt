package com.ashmeet.hyperlauncher.activity

import android.app.Activity
import android.app.AlertDialog
import android.net.Uri
import android.os.Bundle
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.result.contract.ActivityResultContracts
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import net.openid.appauth.AuthorizationException
import net.openid.appauth.AuthorizationRequest
import net.openid.appauth.AuthorizationResponse
import net.openid.appauth.AuthorizationService
import net.openid.appauth.AuthorizationServiceConfiguration
import net.openid.appauth.ResponseTypeValues
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

class DiscordLinkActivity : ComponentActivity() {
    private val settings by lazy { getSharedPreferences("discordLink", MODE_PRIVATE) }
    private lateinit var service: AuthorizationService
    private val authorize = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        val data = result.data
        if (result.resultCode != Activity.RESULT_OK || data == null) {
            finish()
            return@registerForActivityResult
        }
        val response = AuthorizationResponse.fromIntent(data)
        if (response == null || response.request.clientId != CLIENT_ID || response.request.redirectUri != REDIRECT ||
            response.state == null || response.state != response.request.state || response.request.codeVerifier.isNullOrBlank()) {
            val error = AuthorizationException.fromIntent(data)
            if (error?.error == "access_denied") finish() else showFailure()
            return@registerForActivityResult
        }
        service.performTokenRequest(response.createTokenExchangeRequest()) { tokens, _ ->
            if (isDestroyed || isFinishing) return@performTokenRequest
            val access = tokens?.accessToken
            if (access.isNullOrBlank()) {
                showFailure()
                return@performTokenRequest
            }
            lifecycleScope.launch {
                try {
                    val profile = withContext(Dispatchers.IO) { profile(access) }
                    settings.edit().putString("name", profile.getString("username")).putString("id", profile.getString("id")).apply()
                    Toast.makeText(this@DiscordLinkActivity, "Discord account linked", Toast.LENGTH_SHORT).show()
                    finish()
                } catch (e: CancellationException) { throw e }
                catch (_: Exception) { showFailure() }
            }
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        service = AuthorizationService(this)
        val name = settings.getString("name", null)
        if (name != null) {
            AlertDialog.Builder(this).setTitle("Discord account").setMessage("Linked as $name")
                .setPositiveButton("Done") { _, _ -> finish() }
                .setNegativeButton("Unlink from launcher") { _, _ -> settings.edit().clear().apply(); finish() }
                .setOnCancelListener { finish() }.show()
        } else if (savedInstanceState == null) {
            val config = AuthorizationServiceConfiguration(Uri.parse("https://discord.com/oauth2/authorize"), Uri.parse("https://discord.com/api/v10/oauth2/token"))
            // AppAuth generates a fresh state, verifier and S256 challenge for each request.
            val request = AuthorizationRequest.Builder(config, CLIENT_ID, ResponseTypeValues.CODE, REDIRECT)
                .setScope("identify").setPrompt("consent").build()
            try { authorize.launch(service.getAuthorizationRequestIntent(request)) }
            catch (_: Exception) { showFailure() }
        }
    }

    private fun profile(access: String): JSONObject {
        val connection = URL("https://discord.com/api/v10/users/@me").openConnection() as HttpURLConnection
        try {
            connection.connectTimeout = 10000
            connection.readTimeout = 12000
            connection.instanceFollowRedirects = false
            connection.setRequestProperty("Authorization", "Bearer $access")
            require(connection.responseCode == 200)
            val profile = JSONObject(connection.inputStream.bufferedReader().use { it.readText() })
            require(profile.getString("id").matches(Regex("[0-9]{15,22}")) && profile.getString("username").isNotBlank())
            return profile
        } finally { connection.disconnect() }
    }

    private fun showFailure() {
        if (isFinishing || isDestroyed) return
        AlertDialog.Builder(this).setTitle("Discord authorization incomplete")
            .setMessage("Check your connection and try again. If Discord reports a redirect error, the launcher owner must register its callback in the Discord Developer Portal.")
            .setPositiveButton("Close") { _, _ -> finish() }.setOnCancelListener { finish() }.show()
    }

    override fun onDestroy() {
        service.dispose()
        super.onDestroy()
    }

    companion object {
        private const val CLIENT_ID = "1584973896673787956"
        private val REDIRECT = Uri.parse("discord-$CLIENT_ID:/authorize/callback")
    }
}
