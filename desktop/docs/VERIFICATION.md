# Desktop 1.2.0

104 service tests and 233 renderer checks passed, covering exit reasons, retry, search, sorting and installed-file filters. See GitHub Actions for platform builds.

# Desktop 1.1.0 preview verification

Checked on 4 December 2026. Automated launcher tests are distinct from playing
Minecraft with real accounts on physical computers.

| Requirement | Fresh evidence | Result |
| --- | --- | --- |
| Account, content, engine, runtime, persistence and IPC boundaries | `npm test`: 98 passing tests, including preset reuse/retry, compatibility, busy locks and preserved worlds | Passed on Linux |
| Renderer workflows and 800×600 / 1240×820 layout | `npm run test:ui`: 151 checks, including preset progress/failure/retry and selected-target navigation | Passed in headless Chromium |
| Real Electron preload, IPC, local account and settings | `npm run test:electron` | Passed on Linux x64 |
| Direct preset setup through real Electron IPC | `INSANE_TEST_INSTALL_PRESET=1 npm run test:electron`: official metadata, bundled client + verified Fabric API, no account, repeat reuses one instance and skips both valid files | Passed on Linux x64 |
| Packaged application, isolated data and bundled client integrity | `npm run test:electron -- --packaged` | Passed on Linux x64 |
| Linux AppImage and DEB creation | `npm run dist -- --linux --x64 --publish never` | Passed |
| Official Minecraft/Fabric installation and launch preparation | [Engine evidence](engine-smoke.json): 1.21.11, Fabric 0.19.2, Java 21; 69 libraries and 4,593 asset hashes | Passed on 3 December; engine unchanged in 1.1.0 |
| Real add-on catalog and downloads | [Content evidence](content-smoke.json): Sodium, Iris + dependencies, resource/shader ZIPs, preset, World Host | 9 checks passed on 3 December; content service unchanged |
| Production dependency audit | `npm audit --omit=dev` on 3 December; dependency versions unchanged | 0 reported vulnerabilities at that check |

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
