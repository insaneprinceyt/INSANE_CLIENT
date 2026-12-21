# INSANE CLIENT website

The homepage at / has a responsive menu, desktop screenshot switcher, feature overview, FAQ and platform chooser. The screenshots use sample instances. The hero artwork was generated for this site. Anton is self-hosted under the included Open Font License.

Use /android and /desktop for downloads. Run npm run build to embed public files into the Worker. Keep the existing R2 binding for the Android APK and source downloads.



The homepage and Android page include a separate **Desktop Download** option at `/desktop`.
It links directly to the published `desktop-v1.2.1` GitHub release: Windows x64 EXE,
Linux x64 AppImage/DEB, and macOS Apple Silicon/Intel DMG and ZIP alternatives.
Checksums, release notes, setup guidance and preview limitations are linked on that page.
Desktop 1.2.1 includes a Hyper Launcher-inspired compact dark dashboard and direct
**Install INSANE CLIENT** actions on Home, Instances and Built-in pack. The existing
PYES-based client is bundled for Minecraft 1.21.11 with Fabric 0.19.2+; its verified
Fabric API requires a download. Setup needs no account and Retry reuses the same
instance. Minecraft and Java are prepared on Launch, after adding an account.
The desktop files stay on GitHub; the Android APK/source routes and R2 objects remain separate.

## Android downloads

The public `/android` page provides the signed Android development APK and corresponding source. Release binaries are held in the Sites-provisioned R2 `BUCKET` binding; they are streamed to the browser with attachment headers and byte-range support. See `worker/releases.json` for exact filenames, sizes and SHA-256 digests. Device and gameplay testing remain unverified, as described in the included build report.

## Skin wardrobe

Visitors can browse 48 built-in skins on `/skins`, search by name or arm model and filter by style. Choosing **Use skin** saves the selected PNG to the signed-in wardrobe through the same endpoint as a personal upload.

The Google Identity Services web client runs on `/skins`. In Google Auth Platform, create a Web application OAuth client and register `https://insane.insanehost.qzz.io` as an authorized JavaScript origin. Register the Sites origin as well if visitors use it. Set the public client ID in the Site environment as `GOOGLE_WEB_CLIENT_ID`. Enable the intended audience in Google's consent configuration. This integration uses a Google ID token and requests no Drive or Gmail scopes.

The Worker verifies Google's signature, audience, issuer and expiry. It keys one private skin by the Google account's stable subject and stores the PNG in R2. D1 tracks short-lived link codes bound to the Android launcher's verifier and expiring read-only device sessions. The website can remove the skin or disconnect every launcher. The Android Red account screen can disconnect the current local profile. Minecraft account sign-in remains independent.

Run `npm ci`, `node scripts/test-wardrobe.mjs` and `npm run build`. Run `node scripts/test-skin-gallery.mjs` against the built Worker. Include the SQL migration from `drizzle/` with the Worker when publishing.
