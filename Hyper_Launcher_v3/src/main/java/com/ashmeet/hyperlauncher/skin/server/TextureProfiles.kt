package com.ashmeet.hyperlauncher.skin.server

import java.util.UUID
import java.util.concurrent.ConcurrentHashMap

/** Lookup table for the loopback texture endpoint. A server can give the active local player its standard offline UUID. */
internal class TextureProfiles<T : Any> {
    private val profiles = ConcurrentHashMap<String, T>()
    @Volatile private var activeAlias: Pair<String, T>? = null

    fun register(profileId: String, username: String, localSkin: Boolean, profileForId: (String) -> T) {
        profiles[profileId] = profileForId(profileId)
        activeAlias = if (localSkin) {
            val id = UUID.nameUUIDFromBytes("OfflinePlayer:$username".toByteArray(Charsets.UTF_8))
                .toString().replace("-", "")
            id to profileForId(id)
        } else null
    }

    operator fun get(normalizedId: String): T? =
        profiles[normalizedId] ?: activeAlias?.takeIf { it.first == normalizedId }?.second
}
