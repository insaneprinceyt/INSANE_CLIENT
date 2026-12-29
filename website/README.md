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

The public `/android` page links to the signed Red APK at `/download/insane-client-red.apk`. The first download copies the versioned GitHub Release asset to R2 with its expected SHA-256. Subsequent downloads stream from R2 with byte-range support. `worker/releases.json` and `public/red-update.json` describe the same published APK.

## Skin wardrobe

Visitors can browse 48 built-in skins on `/skins`, search by name or arm model and filter by style. Choosing **Use skin** saves the selected PNG to the signed-in wardrobe through the same endpoint as a personal upload.

The Google Identity Services web client runs on `/skins`. In Google Auth Platform, create a Web application OAuth client and register `https://insane.insanehost.qzz.io` as an authorized JavaScript origin. Register the Sites origin as well if visitors use it. Set the public client ID in the Site environment as `GOOGLE_WEB_CLIENT_ID`. Enable the intended audience in Google's consent configuration. This integration uses a Google ID token and requests no Drive or Gmail scopes.

The Worker verifies Google's signature, audience, issuer and expiry. It keys one private skin by the Google account's stable subject and stores the PNG in R2. D1 tracks short-lived link codes bound to the Android launcher's verifier and expiring read-only device sessions. The website can remove the skin or disconnect every launcher. The Android Red account screen can disconnect the current local profile. Minecraft account sign-in remains independent.

Run `npm ci`, `node scripts/test-wardrobe.mjs` and `npm run build`. Run `node scripts/test-skin-gallery.mjs` against the built Worker. Include the SQL migration from `drizzle/` with the Worker when publishing.

## Launcher administration

Open `/admin` and sign in with the authorized Google account. The Worker verifies the Google token using the existing web client ID, then checks the verified email against the server-side secret `LAUNCHER_ADMIN_EMAIL`. The dashboard reports aggregate active installations by platform over 15 minutes, 24 hours, 7 days and 30 days. Participating launcher versions send a random installation ID and platform while the launcher is in the foreground. The database stores its hash and last-seen time. Older records expire from the report after 30 days and are pruned on new reports. Users can switch off reporting in launcher settings.

Android Red's Add account screen opens `/launcher-login` with a device-generated PKCE challenge. A successful Google sign-in returns a short-lived single-use code to the device. The verified profile key identifies the local launcher profile on repeat sign-ins; the same Google account owns its wardrobe.

## Public Java skin lookup

`GET /api/skins/java/{username}` returns the canonical Java username, classic or slim model, same-origin PNG path, Minecraft texture URL and self-skin command. Append `/skin.png` for a 64×64 or legacy 64×32 PNG. If the official profile services are unavailable, the Worker looks up the public username through PlayerDB. Skin images come from the official Minecraft texture CDN. Read access is public. Saving a looked-up skin to a wardrobe uses the existing Google sign-in. Invalid names return 400, missing skins 404, upstream rate limits 429 and upstream failures 502 or 504.

## MineSkin gallery

The wardrobe opens on MineSkin’s public v2 catalog. Pages are fetched on demand. Switch to **INSANE collection** for the bundled skins. Select a public skin and use **Use skin** to save it to the signed-in wardrobe. `GET /api/skins/mineskin` accepts an optional name `filter` and an opaque `after` cursor. Results include a same-origin PNG path and the next cursor. This read-only integration does not require a MineSkin account or generation key.
