# Client and Friends version support

Checked against the publisher and Modrinth on 29 November 2026.

| Feature | Established Minecraft support | What is still needed |
| --- | --- | --- |
| Bundled INSANE CLIENT, based on PYES 1.1.2 | **1.21.11**, Fabric **0.19.2+**, Java **21+** | Source ports or real compatible client builds for other Minecraft versions |
| Publisher's newer full PYES 1.1.3 | **1.21.11** only | This release does not expand Minecraft compatibility |
| World Host friends integration | The exact Fabric versions listed below | Compatible World Host ports for missing versions |
| Regular launcher instances and content browsing | Their normal game/loader/provider catalogs | A mod or shader must still support the selected game and loader |

Removing a version check does not port Minecraft classes, mixins, APIs, Java bytecode or dependencies. The launcher therefore keeps exact compatibility checks. No full-client source or alternate full-client Minecraft builds were found in the checked public publisher/GitHub sources. The separate PYES HUD, Camara and Player projects are not equivalent to the supplied full client.

## Friends and the World Host mod

The existing **Home → Friends & Worlds** option dynamically checks Modrinth for the selected Fabric instance. There is no fixed upper Minecraft-version limit in the installer. It accepts stable Fabric World Host releases from the supported authenticated protocol, version 0.5.0 or newer.

The checked catalog contains compatible releases for these exact game IDs:

`1.19.2`, `1.19.4`, `1.20`, `1.20.1`, `1.20.3`, `1.20.4`, `1.20.5`, `1.20.6`, `1.21`, `1.21.1`, `1.21.2`, `1.21.3`, `1.21.4`, `1.21.5`, `23w13a_or_b`.

Both players need matching Minecraft versions and a Microsoft account that owns Java Edition for this integration. Rust Edition, local accounts and Ely.by are not supported by World Host's authenticated friends flow.

No World Host release for **1.21.11** or **26.x** was found. Consequently, the currently bundled INSANE client and World Host **do not share a supported game version**. Use a separate compatible Fabric instance for Friends; installing a 1.21.5 World Host JAR into the 1.21.11 client is not a compatible setup.

See the [Friends guide](FRIENDS.md) for installation and joining instructions.

## Discord

The INSANE community invite is **https://discord.gg/kuKFvZFka**. The launcher community button and the branded client's Discord menu action point to this invite in the updated source and bundled client artifact. Original third-party authors and license notices remain intact.

## Sources and verification limits

- [Full-client publisher update channel](https://pyes-client-updates.pyesking.workers.dev/latest.json): its signed 1.1.3 manifest still specifies Minecraft 1.21.11. The signature was checked against the public key embedded in the original supplied JAR.
- [World Host release catalog](https://api.modrinth.com/v2/project/2AIZDfYo/version): 317 release rows, including 23 stable supported Fabric rows across the 15 exact game IDs above.
- [Bundled client provenance](../third_party/pyes-client/README.md).

These checks establish published artifact compatibility, not successful Android gameplay. Extending either feature to every Minecraft version requires actual source porting and runtime tests.

The released APK remains **2.2.4**. The Discord changes have not yet been published in an APK. The previous signing key is unavailable in the restored build workspace; a newly generated key would not update existing installations. Release an update only after restoring the original signing identity and verifying the Android build.
