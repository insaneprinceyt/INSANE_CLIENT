# INSANE CLIENT website

The homepage at / has a responsive menu, desktop screenshot switcher, feature overview, FAQ and platform chooser. The screenshots use sample instances. The hero artwork was generated for this site. Anton is self-hosted under the included Open Font License.

Use /android and /desktop for downloads and /preview for the Android browser demo. Run npm run build to embed public files into the Worker. Keep the existing R2 binding for the Android APK and source downloads.



The homepage and Android page include a separate **Desktop Download** option at `/desktop`.
It links directly to the published `desktop-v1.2.0` GitHub release: Windows x64 EXE,
Linux x64 AppImage/DEB, and macOS Apple Silicon/Intel DMG and ZIP alternatives.
Checksums, release notes, setup guidance and preview limitations are linked on that page.
Desktop 1.2.0 includes a Hyper Launcher-inspired compact dark dashboard and direct
**Install INSANE CLIENT** actions on Home, Instances and Built-in pack. The existing
PYES-based client is bundled for Minecraft 1.21.11 with Fabric 0.19.2+; its verified
Fabric API requires a download. Setup needs no account and Retry reuses the same
instance. Minecraft and Java are prepared on Launch, after adding an account.
The desktop files stay on GitHub; the Android APK/source routes and R2 objects remain separate.

## Android downloads

The public `/android` page provides the signed Android development APK and corresponding source. Release binaries are held in the Sites-provisioned R2 `BUCKET` binding; they are streamed to the browser with attachment headers and byte-range support. See `worker/releases.json` for exact filenames, sizes and SHA-256 digests. Device and gameplay testing remain unverified, as described in the included build report.

The original browser preview lives in `public/`. Run `npm run build` to package the preview, download page and Worker routes into `dist/server/index.js` and `dist/.openai/hosting.json`. The build has no package dependencies. The hosting manifest preserves the same public Sites project and uses its R2 bucket.
