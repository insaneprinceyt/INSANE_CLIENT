# Desktop 1.0.0 preview verification

Checked on 3 December 2026. Automated launcher tests are distinct from playing
Minecraft with real accounts on physical computers.

| Requirement | Fresh evidence | Result |
| --- | --- | --- |
| Account, content, engine, runtime, persistence and IPC boundaries | `npm test`: 84 passing tests | Passed on Linux |
| Renderer workflows and 800/1240px layout | `npm run test:ui`: 91 checks | Passed in headless Chromium |
| Real Electron preload, IPC, local account and settings | `npm run test:electron` | Passed on Linux x64 |
| Packaged application, isolated data and bundled client integrity | `npm run test:electron -- --packaged` | Passed on Linux x64 |
| Linux AppImage and DEB creation | `npm run dist -- --linux --x64 --publish never` | Passed |
| Official Minecraft/Fabric installation and launch preparation | [Engine evidence](engine-smoke.json): 1.21.11, Fabric 0.19.2, Java 21; 69 libraries and 4,593 asset hashes | Passed |
| Real add-on catalog and downloads | [Content evidence](content-smoke.json): Sodium, Iris + dependencies, resource/shader ZIPs, preset, World Host | 9 checks passed |
| Production dependency audit | `npm audit --omit=dev` | 0 reported vulnerabilities |

The content smoke also verified that an incompatible existing Sodium copy blocks
an Iris dependency installation instead of silently overwriting it; a clean
instance installs the matching dependency successfully. World Host 1.21.5
installs, while 1.21.11 is correctly reported unavailable.

The renderer test uses explicit test fixtures. Source and packaged Electron
checks use real services and isolated temporary accounts/settings; they do not
use live Microsoft or Ely.by credentials. Linux container smoke checks pass
`--no-sandbox` to that test process only; normal launcher startup retains the
Electron renderer sandbox, context isolation and disabled Node integration.

The GitHub workflow runs native Electron checks before and after packaging on
Windows x64, Linux x64, macOS Intel and macOS Apple Silicon. Consult the linked
release workflow run for platform results; local Linux success alone does not
prove Windows/macOS execution.

Not yet demonstrated: graphical Minecraft gameplay on each OS, live provider
sign-in with the publisher's Microsoft application, two-player World Host
joining, or every historical game/mod combination. Windows has no publisher
signature; macOS uses ad-hoc signing without Apple notarization. The current
client preset supports only Minecraft 1.21.11. Rust Edition remains Android-only.
