# Third-party notices

INSANE CLIENT Desktop is distributed under LGPL-3.0-only; see LICENSE and the
complete corresponding source in this repository. It is an independent launcher,
not an official Mojang or Microsoft product. Minecraft game files and Java
runtimes are downloaded from official services when requested, rather than
redistributed in these installers.

- Electron: MIT and Chromium third-party licenses. The packaged application
  includes Electron's LICENSE and LICENSES.chromium.html.
- XMCL modules: MIT, Voxelum contributors. Source:
  https://github.com/Voxelum/minecraft-launcher-core-node
- Undici: MIT, Undici contributors. Source: https://github.com/nodejs/undici
- authlib-injector 1.2.8: AGPL-3.0, yushijinhun and contributors. The unmodified
  component and its bundled library licenses are under bundled/licenses in each
  package. Corresponding upstream source revision is recorded in
  authlib-provenance.json: https://github.com/yushijinhun/authlib-injector
- The optional INSANE CLIENT 1.1.2 preset is a binary branding patch of PYES
  Client by PYES_KING. Its supplied manifest declares MIT. Original attribution,
  nested-mod notices and licenses are retained in the JAR; bundled/licenses
  includes its notice and license. Reproduction scripts, source-artifact hashes,
  changes and limitations are in ../third_party/pyes-client. The supplied upstream
  artifact did not contain full Java source. Bundled Mouse Tweaks and FlySpeed
  retain their BSD and CC0 notices respectively.
- Fabric Loader/API, World Host and catalog content are downloaded separately
  from their publishers. Their individual licenses remain applicable. Installing
  a compatible add-on does not make it compatible with other Minecraft versions.

Production npm dependency license files are retained in the application archive.
Sharp, Playwright and electron-builder are development/build tools and are not
part of the launcher's production JavaScript dependencies.
