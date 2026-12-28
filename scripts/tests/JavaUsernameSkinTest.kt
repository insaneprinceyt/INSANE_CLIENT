import com.ashmeet.hyperlauncher.skin.JavaUsernameSkins
import java.io.IOException
import java.util.Base64

fun main() {
    val id = "ab".repeat(16)
    val hash = "cd".repeat(32)
    val site = "https://insane.insanehost.qzz.io/api/skins/java/Alex_123"
    val texture = "https://textures.minecraft.net/texture/$hash"
    val png = byteArrayOf(-119,80,78,71,13,10,26,10)
    val prop = Base64.getEncoder().encodeToString("""{"textures":{"SKIN":{"url":"$texture","metadata":{"model":"slim"}}}}""".toByteArray())
    fun lookup(hosted: Boolean, publicTexture: String = texture) = JavaUsernameSkins.lookup("Alex_123") { url, _ ->
        when (url) {
            site -> if (hosted) """{"username":"alex_123","model":"classic","textureUrl":"$publicTexture"}""".toByteArray() else throw IOException("Site unavailable")
            "https://api.minecraftservices.com/minecraft/profile/lookup/name/Alex_123" -> """{"name":"Alex_123","id":"$id"}""".toByteArray()
            "https://sessionserver.mojang.com/session/minecraft/profile/$id" -> """{"id":"$id","properties":[{"name":"textures","value":"$prop"}]}""".toByteArray()
            texture -> png
            else -> error("Unexpected URL")
        }
    }
    check(!lookup(true).slim && lookup(true).name == "alex_123")
    check(lookup(false).slim && lookup(false).png.contentEquals(png))
    check(runCatching { lookup(true, "https://example.org/skin") }.exceptionOrNull() is IOException)
    check(runCatching { JavaUsernameSkins.lookup("@a") { _,_ -> error("Unexpected request") } }.exceptionOrNull() is IllegalArgumentException)
    println("Android username resolution checks passed.")
}
