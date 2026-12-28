package com.ashmeet.hyperlauncher.screens.auth.skin

import android.net.Uri
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL

internal object MineSkinCatalog {
    private val uuid = Regex("(?i)(?:[0-9a-f]{32}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})")
    private val texture = Regex("(?i)[0-9a-f]{32,64}")
    private const val API = "https://api.mineskin.org/v2/skins"
    private fun id(raw: String) = raw.takeIf(uuid::matches)?.replace("-", "")?.lowercase()

    data class Page(val items: List<TextureItem>, val next: String?)

    fun page(after: String?, filter: String): Page {
        val uri = Uri.parse(API).buildUpon().appendQueryParameter("size","24")
        if (after != null) uri.appendQueryParameter("after",requireNotNull(id(after)))
        if (filter.isNotEmpty()) {
            require(filter.matches(Regex("[a-zA-Z0-9_ -]{1,32}"))) { "Search with up to 32 letters, numbers, spaces, hyphens or underscores." }
            uri.appendQueryParameter("filter",filter)
        }
        val conn = URL(uri.build().toString()).openConnection() as HttpURLConnection
        try {
            conn.connectTimeout = 8000
            conn.readTimeout = 10000
            conn.instanceFollowRedirects = false
            conn.setRequestProperty("User-Agent", "INSANE-CLIENT/1.0 (+https://insane.insanehost.qzz.io)")
            if (conn.responseCode == 429) throw IOException("MineSkin is busy. Wait a minute and retry.")
            if (conn.responseCode != 200) throw IOException("MineSkin is unavailable. Try again.")
            val json = JSONObject(conn.inputStream.use { readLimited(it, 96 * 1024).toString(Charsets.UTF_8) })
            val skins = json.getJSONArray("skins")
            val items = buildList {
                for (index in 0 until skins.length()) {
                    val skin = skins.optJSONObject(index) ?: continue
                    val key = id(skin.optString("uuid")) ?: continue
                    if (skin.has("visibility") && skin.optString("visibility") != "public") continue
                    val hash = skin.optString("texture")
                    val url = if (texture.matches(hash)) "https://textures.minecraft.net/texture/$hash" else "$API/$key/texture"
                    val name = if (skin.isNull("name")) "" else skin.optString("name").trim().take(80)
                    add(TextureItem("mineskin_$key", name.ifEmpty { "Skin ${key.take(8)}" }, url))
                }
            }
            val cursor = json.optJSONObject("pagination")?.optJSONObject("next")?.optString("after")?.let(::id)
                ?: json.optJSONObject("links")?.optString("next")?.let { Uri.parse(it).getQueryParameter("after") }?.let(::id)
            val warnings = json.optJSONArray("warnings")
            val expired = (0 until (warnings?.length() ?: 0)).any { warnings?.optJSONObject(it)?.optString("code") == "anchor_not_found" }
            return Page(items, cursor?.takeUnless { it == after || expired || skins.length() == 0 })
        } finally { conn.disconnect() }
    }

    fun readLimited(input: InputStream, limit: Int): ByteArray {
        val bytes = ByteArrayOutputStream()
        val buffer = ByteArray(4096)
        while (true) {
            val count = input.read(buffer)
            if (count < 0) return bytes.toByteArray()
            if (count > limit - bytes.size()) throw IOException("MineSkin response is too large.")
            bytes.write(buffer,0,count)
        }
    }
}
