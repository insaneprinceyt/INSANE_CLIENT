# INSANE CLIENT

A responsive Minecraft launcher browser preview, with Minecraft Launcher-inspired charcoal/green styling.

Open `public/index.html` in a browser, or preview the pages using `python -m http.server 8765 --directory public`. The APK endpoints require the deployed Worker and its R2 binding.

## Working features

- Create, select, edit, and delete local game profiles
- Choose Minecraft version, mod loader, and memory allocation
- Edit the local player name
- Browse, search, and save community servers; copy server addresses
- Persist resolution, fullscreen, background, and motion preferences in localStorage
- Export the current configuration as JSON
- Responsive desktop, tablet, and mobile layouts; keyboard-accessible dialogs

This is a browser preview. It does not authenticate Microsoft accounts, download Minecraft, install mods, or start Java. The Play dialog explicitly explains this and offers configuration export and the official Minecraft download link. Memory and resolution settings are saved configuration values, not changes applied to a running game.

## Assets

The block-world landscape and green block icon are original vector artwork, shared with the Android launcher. System fonts are used. Server entries are curated suggestions; no live player counts or availability are claimed.

## Validation

Browser workflow checks exercise profile creation/edit/deletion, Java version display, saved memory and fullscreen preferences, player rename, server creation/search, launch disclosure, JSON download contents, last-profile protection, mobile overflow, and JavaScript runtime errors.

## Desktop downloads

The homepage and Android page include a separate **Desktop Download** option at `/desktop`.
It links directly to the published `desktop-v1.1.0` GitHub release: Windows x64 EXE,
Linux x64 AppImage/DEB, and macOS Apple Silicon/Intel DMG and ZIP alternatives.
Checksums, release notes, setup guidance and preview limitations are linked on that page.
Desktop 1.1.0 introduces a Hyper Launcher-inspired compact dark dashboard and direct
**Install INSANE CLIENT** actions on Home, Instances and Built-in pack. The existing
PYES-based client is bundled for Minecraft 1.21.11 with Fabric 0.19.2+; its verified
Fabric API requires a download. Setup needs no account and Retry reuses the same
instance. Minecraft and Java are prepared on Launch, after adding an account.
The desktop files stay on GitHub; the Android APK/source routes and R2 objects remain separate.

## Android downloads

The public `/android` page provides the signed Android development APK and corresponding source. Release binaries are held in the Sites-provisioned R2 `BUCKET` binding; they are streamed to the browser with attachment headers and byte-range support. See `worker/releases.json` for exact filenames, sizes and SHA-256 digests. Device and gameplay testing remain unverified, as described in the included build report.

The original browser preview lives in `public/`. Run `npm run build` to package the preview, download page and Worker routes into `dist/server/index.js` and `dist/.openai/hosting.json`. The build has no package dependencies. The hosting manifest preserves the same public Sites project and uses its R2 bucket.
