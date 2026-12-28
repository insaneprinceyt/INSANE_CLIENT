package com.ashmeet.hyperlauncher.skin.server

fun main() {
    // Vanilla's case-sensitive OfflinePlayer:Steve UUID, from an independent reference.
    val serverId = "5627dd98e6be3c21b8a8e92344183641"
    val savedId = "00000000000030059000000000000001"
    val profiles = TextureProfiles<Pair<String, String>>()
    profiles.register(savedId, "Steve", false) { id -> id to "local.png" }
    check(profiles[savedId] == (savedId to "local.png"))
    check(profiles[serverId] == null)
    profiles.register(savedId, "Steve", true) { id -> id to "wardrobe.png" }
    check(profiles[savedId] == (savedId to "wardrobe.png"))
    check(profiles[serverId] == (serverId to "wardrobe.png"))
    check(profiles["00000000000000000000000000000000"] == null)
    profiles.register(savedId, "steve", true) { id -> id to "new.png" }
    check(profiles[serverId] == null)
    profiles.register(savedId, "Steve", true) { id -> id to "new.png" }
    profiles.register(savedId, "Steve", false) { id -> id to "regular.png" }
    check(profiles[serverId] == null)
    check(profiles[savedId] == (savedId to "regular.png"))
    println("Multiplayer skin profile checks passed.")
}
