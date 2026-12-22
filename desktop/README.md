<p align="center">
  <img src="assets/logo.svg" width="144" alt="INSANE CLIENT">
</p>

# INSANE CLIENT Desktop

A Minecraft Java launcher for **Windows 10/11, Linux and macOS**, with a dark Minecraft-inspired interface and separate game instances. Desktop is an independent application; it keeps the existing [Android launcher](../README.md) and its releases intact.

The desktop layout takes inspiration from Hyper Launcher's compact landscape interface: an account toolbar, instance list, add-on tools and a selected-instance Launch panel, with INSANE's own IC logo and dark theme.

**1.2.2 preview** · [Desktop releases](https://github.com/insaneprinceyt/INSANE_CLIENT/releases/tag/desktop-v1.2.2) · [INSANE Discord](https://discord.gg/kuKFvZFka) · [Report a problem](https://github.com/insaneprinceyt/INSANE_CLIENT/issues)

Version 1.2.2 adds **Settings → Share anonymous usage**. Enable it to include this installation in the owner’s aggregate activity counts while the launcher is in the foreground.

Version 1.2.1 introduced red and black styling and a crimson IC logo. You can search instances by name or Minecraft version and sort by name or recently played. Find installed mods, resource packs and shaders by filename and enabled state. Failed launches and unexpected game exits now clear the progress indicator and offer logs and a deliberate retry; normal Stop actions are identified separately. Updating from desktop 1.0.0 or 1.1.0 keeps the same application identity and data directory.

Install or verify the built-in INSANE CLIENT preset directly from Home, Instances or **Built-in pack**, before adding an account. Setup reuses an existing preset instance, and a failed download can be retried without creating another instance.

![Desktop 1.2.1 dashboard with sample instances](docs/screenshots/desktop-1.2.1.png)

*The desktop interface with sample instances used during UI verification.*

## Choose a download

| Computer | Package |
| --- | --- |
| Windows 10/11, 64-bit Intel or AMD | `.exe` installer |
| Linux, 64-bit Intel or AMD | `.AppImage` or Debian/Ubuntu `.deb` |
| macOS, Intel | `mac-x64.dmg` or `mac-x64.zip` |
| macOS, Apple Silicon | `mac-arm64.dmg` or `mac-arm64.zip` |

Download the package for your processor from the desktop release, alongside `SHA256SUMS.txt`. Windows builds have no publisher signature. macOS builds use ad-hoc signing and are **not notarized by Apple**; operating-system checks can restrict opening these preview packages. Linux needs a graphical desktop and drivers suitable for the chosen Minecraft version. AppImage execution may require FUSE support; Debian/Ubuntu users can choose the `.deb` package instead.

For Windows, run the installer. For macOS, open the DMG and copy INSANE CLIENT to Applications. For Linux, install the `.deb` with your package manager or give the AppImage executable permission and run it. Initial game and Java downloads require internet access and free storage; worlds, mods and resource packs need additional space.

## Included

| Area | Desktop behavior |
| --- | --- |
| Instances | Create, select, rename and remove isolated Vanilla or Fabric setups; search by name/version, filter by loader and sort by name or recent play. Choose official releases, or enable snapshots in Settings. |
| Game downloads | Verify official profiles, client files, libraries and assets before launching; repair damaged cached files. |
| Java | Download the official runtime matching the game's Java major version, or select a compatible local executable. |
| Accounts | Local profiles and Ely.by sign-in; Microsoft device-code sign-in when the publisher configures its own application ID. |
| Add-ons | Browse popular Modrinth mods, resource packs and shaders without entering a search; choose a compatible release and resolve required dependencies. |
| Installed files | Search filenames, filter enabled/disabled files, import, enable, disable and remove instance add-ons, and open their folders. |
| INSANE CLIENT preset | Direct install/check action for the bundled client and a verified Fabric API download, for Minecraft **1.21.11 + Fabric 0.19.2 or newer**. |
| Friends | Check availability and install compatible World Host into a separate Fabric instance; friends and world joining happen inside Minecraft. |
| Appearance | Dark, light and system themes, INSANE branding and a landscape desktop layout. |
| Troubleshooting | Download progress, clear launch/crash status, logs and deliberate retry, Java selection, memory controls and folder shortcuts. |

The desktop application currently supports **Vanilla and Fabric**. Forge, NeoForge, Quilt, OptiFine installation, the Android skin/cape tools and the integrated **Rust Edition engine remain outside this desktop release**. Shader packs also need a compatible shader loader and suitable graphics hardware; installing a shader ZIP alone does not enable shaders.

## First launch

1. Choose **Install INSANE CLIENT** on Home or Instances, or open **Built-in pack**. Install the **1.21.11** preset; no account is needed for this setup step. The client is bundled, while Fabric API needs an internet download. Use Retry if setup fails.
2. For another Minecraft version, use **Instances → Create instance** and choose a regular Vanilla/Fabric setup. You can also install the preset into a compatible existing Fabric instance.
3. Open **Accounts** and add an account before playing.
4. Select your instance and choose **Launch**. The launcher prepares verified Minecraft files and a matching Java runtime; installing the preset alone does not download the whole game.
5. Open **Mods**, **Resource packs** or **Shaders** to browse the catalog or manage installed files for that instance.

Local accounts are for offline play and servers that accept them. They do not grant Minecraft ownership, official authenticated multiplayer, or World Host access. Account restrictions imposed by Microsoft or Ely.by remain in effect.

Each instance keeps its worlds and add-ons in its own directory. Removing an instance moves its directory to the launcher's `trash` folder so it can be recovered manually. **Settings → Open launcher folder** opens the data directory; close the game before copying or restoring worlds.

## Microsoft sign-in

Microsoft authentication needs a **public application client ID registered by this launcher's publisher**, with the required public-client/device-code configuration and Minecraft API access. No borrowed application identity is included. Until a valid ID is configured, the Microsoft sign-in control stays disabled; local and Ely.by accounts remain available.

For a source build, set `INSANE_MICROSOFT_CLIENT_ID` before `npm run assets`. The generated `resources/config.json` embeds that public identifier. For GitHub builds, configure a repository **Actions variable** with the same name. The running desktop application also accepts the environment variable as an override.

The identifier is public: **do not supply a client secret, account password or access token**. Microsoft sign-in opens the provider's verification page, checks Minecraft ownership and loads the game profile. Provider family/account restrictions are shown as errors and are not bypassed.

When the operating system provides secure credential storage, saved tokens use Electron's encrypted storage. On Linux, an unavailable secure keyring causes credentials to remain session-only, requiring another login after restarting the launcher.

## Client and Friends compatibility

The bundled INSANE client is the attributed PYES-derived **1.1.2** artifact. It supports **Minecraft 1.21.11**, **Fabric 0.19.2+** and **Java 21** in this launcher. Its upstream self-update channel is disabled so it cannot replace the branded artifact. Original authors and licenses are retained; see [provenance and reproduction](../third_party/pyes-client/README.md).

Friends dynamically checks Modrinth for a stable **World Host 0.5.0+** release matching the exact Minecraft version. Both players need Microsoft accounts that own Java Edition, matching game versions and compatible mods. Launch the supported instance and use World Host's **in-game Friends menu** to add friends or share a world.

The checked World Host catalog supports `1.19.2`, `1.19.4`, `1.20`, `1.20.1`, `1.20.3`, `1.20.4`, `1.20.5`, `1.20.6`, `1.21`, `1.21.1`, `1.21.2`, `1.21.3`, `1.21.4`, `1.21.5` and `23w13a_or_b`. Availability is checked again when installing. **No compatible World Host release was found for 1.21.11 or 26.x**, so the current full-client preset and Friends require separate instances. See [compatibility evidence](../docs/COMPATIBILITY.md).

Old Minecraft versions without official Apple Silicon native libraries need the **macOS x64 launcher under Rosetta and a matching x64 Java runtime**. The launcher reports unsupported native/runtime combinations instead of treating every catalog entry as compatible with every computer. Mods and shaders likewise need builds for the selected game version and loader.

## Build from source

Use **Node.js 24**, npm and a supported desktop OS. Clone the whole repository: the desktop build verifies and bundles the existing client and Ely.by component from the Android source tree. It does not need the Android SDK or an APK signing key.

```sh
git clone https://github.com/insaneprinceyt/INSANE_CLIENT.git
cd INSANE_CLIENT/desktop
npm ci
npm run assets
npm run check
npm test
npm start
```

Build installers on the matching operating system:

```sh
# Windows x64
npm run dist -- --win --x64 --publish never

# Linux x64
npm run dist -- --linux --x64 --publish never

# macOS Intel
npm run dist -- --mac --x64 --publish never

# macOS Apple Silicon
npm run dist -- --mac --arm64 --publish never
```

Outputs are written to `desktop/dist/`. The pinned `@xmcl/unzip` override keeps installation reproducible because the newer published dependency range includes unavailable/workspace package references. Keep the committed lockfile when building.

### Verification

```sh
npm run check
npm test
npx playwright install chromium
npm run test:ui
npm run assets
npm run test:electron
```

On headless Linux, install Playwright's system dependencies with `npx playwright install --with-deps chromium`, and run the Electron check with `xvfb-run -a npm run test:electron`. The renderer suite uses explicitly injected test fixtures; the packaged launcher uses the real Electron bridge and services.

Fresh Linux verification on **3 December 2026** installed official **1.21.11 Vanilla and Fabric 0.19.2**, downloaded and executed Java 21, checked **69 libraries and 4,593 assets**, and passed the real launch preparation/argument checks. Engine/runtime tests passed **17/17**. This evidence does **not** establish graphical gameplay, Microsoft/Ely.by live-account sign-in or two-player World Host joining on Windows, Linux or macOS; those need real-account/device testing.

Desktop 1.2.0 passed **104 service/boundary tests and 233 UI checks**. A live Electron check installed both preset files without an account, then reused the instance and verified both existing files on retry. To repeat this network-dependent check, set `INSANE_TEST_INSTALL_PRESET=1` when running `npm run test:electron`; the normal smoke check does not download content. See the [verification report and live download evidence](docs/VERIFICATION.md).

### GitHub builds and releases

[Desktop launcher workflow](../.github/workflows/desktop.yml) builds Windows x64, Linux x64, macOS x64 and macOS arm64 in separate jobs. It runs syntax checks, Linux service/UI tests and an Electron IPC smoke check on every platform, then uploads installer artifacts.

To publish a new desktop preview, update the desktop package version and lockfile, push the source, then run **Actions → Desktop launcher → Run workflow** on `main` with **publish_release** enabled. Publishing waits for every build, verifies the seven-package artifact set and creates `SHA256SUMS.txt`. It creates `desktop-v<version>` as a prerelease with `make_latest=false`, preserving Android's latest release. An existing release is never overwritten by this workflow.

## Licenses and support

INSANE CLIENT Desktop is distributed under [LGPL-3.0-only](LICENSE). Third-party components retain their own licenses; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) and the bundled notices. Minecraft files download from the relevant publishers and remain subject to their terms. This project is not affiliated with Mojang or Microsoft.

For a bug report, include your operating system and processor, launcher version, Minecraft/Fabric versions and a relevant game log from **Settings → Open logs**. Remove personal information before posting logs. Community: **https://discord.gg/kuKFvZFka**.
