package com.ashmeet.hyperlauncher.skin

import com.google.gson.JsonObject
import com.google.gson.JsonParser
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.util.Base64

data class JavaUsernameSkin(val name: String, val slim: Boolean, val png: ByteArray)

/** Public profile and texture lookups require no account credentials. */
object JavaUsernameSkins {
    private val username = Regex("[A-Za-z0-9_]{3,16}")
    private val profileId = Regex("[a-fA-F0-9]{32}")
    private val textureUrl = Regex("https?://textures\\.minecraft\\.net/texture/([a-fA-F0-9]{32,64})")
    private val pngHeader = byteArrayOf(-119, 80, 78, 71, 13, 10, 26, 10)

    fun lookup(name: String, fetch: (String, Int) -> ByteArray = ::download): JavaUsernameSkin {
        require(username.matches(name)) { "Enter a Java username with 3–16 letters, numbers or underscores." }
        fun json(bytes: ByteArray): JsonObject = JsonParser.parseString(bytes.toString(Charsets.UTF_8)).asJsonObject
        fun image(canonical: String, slim: Boolean, url: String): JavaUsernameSkin {
            val hash = textureUrl.matchEntire(url)?.groupValues?.get(1)
                ?: throw IOException("Invalid Minecraft texture address.")
            val png = fetch("https://textures.minecraft.net/texture/$hash", 128 * 1024)
            if (png.size < pngHeader.size || !pngHeader.indices.all { png[it] == pngHeader[it] }) {
                throw IOException("Minecraft returned an invalid skin image.")
            }
            return JavaUsernameSkin(canonical, slim, png)
        }
        try {
            // Older site deployments have no public lookup route. Direct lookup also works during site downtime.
            val hosted = try {
                json(fetch("https://insane.insanehost.qzz.io/api/skins/java/$name", 4096))
            } catch (e: RateLimited) {
                throw e
            } catch (_: IOException) {
                null
            } catch (_: com.google.gson.JsonParseException) {
                null
            }
            if (hosted != null) {
                val canonical = hosted.get("username")?.asString.orEmpty()
                val model = hosted.get("model")?.asString
                if (!canonical.equals(name, true) || (model != "classic" && model != "slim")) throw IOException("Invalid public skin response.")
                return image(canonical, model == "slim", hosted.get("textureUrl")?.asString.orEmpty())
            }
            val player = json(fetch("https://api.minecraftservices.com/minecraft/profile/lookup/name/$name", 4096))
            val id = player.get("id")?.asString.orEmpty()
            val canonical = player.get("name")?.asString.orEmpty()
            if (!profileId.matches(id) || !canonical.equals(name, ignoreCase = true)) throw IOException("Invalid Java profile.")
            val session = json(fetch("https://sessionserver.mojang.com/session/minecraft/profile/$id", 32768))
            if (!id.equals(session.get("id")?.asString, ignoreCase = true)) throw IOException("Java profile lookup did not match.")
            val encoded = session.getAsJsonArray("properties")?.firstOrNull {
                it.isJsonObject && it.asJsonObject.get("name")?.asString == "textures"
            }?.asJsonObject?.get("value")?.asString
            val skin = encoded?.let { json(Base64.getDecoder().decode(it)) }
                ?.getAsJsonObject("textures")?.getAsJsonObject("SKIN")
                ?: throw IOException("This Java profile has no public custom skin.")
            return image(canonical, skin.getAsJsonObject("metadata")?.get("model")?.asString == "slim", skin.get("url")?.asString.orEmpty())
        } catch (e: RuntimeException) {
            throw IOException("Could not read the public Java profile.", e)
        }
    }

    private class RateLimited : IOException("Minecraft is receiving too many requests. Try again shortly.")

    private fun download(address: String, limit: Int): ByteArray {
        val connection = URL(address).openConnection() as HttpURLConnection
        try {
            connection.instanceFollowRedirects = false
            connection.connectTimeout = 7000
            connection.readTimeout = 7000
            when (connection.responseCode) {
                200 -> Unit
                404, 204 -> throw IOException("Java profile or skin not found. Check the username.")
                429 -> throw RateLimited()
                else -> throw IOException("Minecraft skin lookup is unavailable. Try again shortly.")
            }
            if (connection.contentLengthLong > limit) throw IOException("Minecraft skin response is too large.")
            return connection.inputStream.use { stream ->
                val out = ByteArrayOutputStream()
                val buffer = ByteArray(4096)
                while (true) {
                    val n = stream.read(buffer)
                    if (n < 0) break
                    if (n > limit - out.size()) throw IOException("Minecraft skin response is too large.")
                    out.write(buffer, 0, n)
                }
                out.toByteArray()
            }
        } finally {
            connection.disconnect()
        }
    }
}
