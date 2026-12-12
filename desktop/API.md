# Desktop implementation contract (1.2.0)

Targets: Windows x64, Linux x64, macOS x64 and arm64. Dark INSANE branding with a compact Hyper Launcher-inspired desktop layout. Real game install/launch, no simulated downloads. Android source/releases remain independent. No private Android signing key is needed for desktop; initial desktop packages have no publisher signing/notarization. Preserve upstream notices. Client preset still supports only1.21.11; do not fake broader mod compatibility.

## Renderer bridge

`window.insane.request(action, payload={})` returns a Promise; rejects with a readable Error. `window.insane.onEvent(handler)` returns an unsubscribe function. No Node APIs in renderer. Events: `{type:'progress',message,progress:number|null,instanceId?}`, `{type:'state'}`, `{type:'game',running,instanceId}`, `{type:'log',line}`. Logs never contain auth tokens.

Microsoft login also emits `{type:'auth',status:'success'|'error'|'cancelled',message}`. Public accounts may include `requiresLogin:true` when persisted credentials are unavailable; the UI must request a fresh login and must not treat an unrelated state event as successful authentication.

When a game stops, the `game` event also includes `reason:'exited'|'stopped'|'error'`, `exitCode:number|null`, `signal:string|null`, and an optional redacted `message`. `stopped` means a confirmed launcher Stop/Quit signal; `error` reports a process error. An `exited` event with a nonzero code or a signal is an unexpected exit. Prepare/download failures reject `launch` before a game starts. The renderer must clear its progress state, show a readable failure and allow a deliberate retry without auto-launching.

State from `state`: `{app:{name,version,platform,arch,discord,microsoftConfigured},settings:{javaPath,memoryMb,showSnapshots,theme},accounts:[{id,type:'local'|'ely'|'microsoft',name,uuid}],selectedAccountId,instances:[{id,name,minecraft,loader:'vanilla'|'fabric',loaderVersion:null|string,preset:boolean,status:'created'|'ready',createdAt,lastPlayed}],selectedInstanceId,busy:boolean,runningInstanceId:null|string}`.

Actions:
- `versions` -> `[{id,type:'release'|'snapshot'|...,releaseTime}]` (all official game versions; UI defaults releases, snapshots toggle).
- `fabricLoaders` `{version}` -> `[{version,stable}]`.
- `createInstance` `{name,minecraft,loader,loaderVersion?,preset}` -> instance; selected automatically. Preset requires1.21.11/Fabric>=0.19.2. Plain Fabric/vanilla otherwise.
- `installPreset` `{instanceId?}` -> `{instance,installed,skipped}`. Installs/checks the bundled client and pinned Fabric API immediately without an account or game launch. An explicit target must be compatible Fabric 1.21.11. Without a target, reuses the selected preset or first existing preset; otherwise creates a separate verified 1.21.11/Fabric 0.19.2 instance. Selects the target after success. Failed new setups remain available for Retry; no duplicate on retry, and no world deletion. Does not set game status ready or download Minecraft/Java; Play performs those steps. Global busy lock and running-instance protection apply.
- `selectInstance` `{id}`, `renameInstance` `{id,name}`, `deleteInstance` `{id}` (native confirmation; protects running instance).
- `launch` `{id}` -> starts real game, prepares downloads if needed; requires selected account; progress events. `stopGame` -> native confirmation before terminating game.
- `addLocalAccount` `{name}`; `loginEly` `{username,password}`; `loginMicrosoft` -> device-code result `{verificationUri,userCode,expiresIn}` then emits state after poll completes; `cancelLogin`; `selectAccount` `{id}`; `removeAccount` `{id}`. Account passwords/tokens never returned in state.
- `searchContent` `{kind:'mod'|'resourcepack'|'shader',query?,version?,loader?}` -> `[{id,slug,title,description,iconUrl,downloads,author}]`; empty query discovers real popular content. Default filters unrestricted.
- `contentVersions` `{instanceId,projectId,kind}` -> compatible `[{id,name,version,date}]`.
- `installContent` `{instanceId,projectId,versionId,kind}`; resolves required dependencies with exact version/loader, validates hashes. No arbitrary download URL from renderer.
- `listContent` `{instanceId,kind}` -> `[{name,size,enabled}]`; `toggleContent` `{instanceId,kind,name,enabled}`; `removeContent` `{instanceId,kind,name}`; `importContent` `{instanceId,kind}` uses native file dialog.
- `friendsStatus` `{instanceId}` -> `{supported,version?,installed,message}`; `installFriends` `{instanceId}` -> verified compatible World Host, Microsoft requirement communicated.
- `saveSettings` `{javaPath?,memoryMb?,showSnapshots?,theme?}`; `chooseJava` -> selected path or null (also saves it).
- `openFolder` `{instanceId?,kind?:'mod'|'resourcepack'|'shader'|'logs'}`; `openDiscord`; `openProject` `{projectId}`; `appInfo` optional same as state.app.

## Service interfaces

Root owns main.mjs, preload.cjs, store.mjs, accounts.mjs, net.mjs, package/lock, assets/packaging/CI, docs and integration tests.

Game engine owner: src/engine.mjs, src/runtime.mjs + game/runtime tests. `new GameEngine({root,emit,bundledDir})`; `versions()`; `fabricLoaders(version)`; `prepare(instance)` returns `{versionId,javaMajor}`; `launch(instance,session,settings)` returns ChildProcess (after prepare; own ensureJava). `session={name,uuid,accessToken,userType:'msa'|'legacy',type:'local'|'ely'|'microsoft',javaAgent?:string}`. Game directory root/instances/<id>, shared resources root/minecraft. No persisted auth in commands/logs. Emit progress with message/progress. Java auto-download verified official runtime where possible, manual path validated as executable and compatible fallback. Shell=false. Service must validate IDs/versions. Root saves ready state only after successful preparation and preset install. Launch should use prior prepared metadata ID, no deleting game data. Root will call prepare then content.installPreset(instance) then launch (prepare can be idempotent).

Content owner: src/content.mjs + tests. `new ContentService({root,bundledDir,emit})`; `search(input)`; `versions({projectId,kind,instance})`; `install({instance,projectId,versionId,kind})`; `installPreset(instance)`; `list({instance,kind})`; `toggle({instance,kind,name,enabled})`; `remove({instance,kind,name})`; `importFile({instance,kind,path})`; `friendsStatus(instance)`; `installFriends(instance)`. Preset bundled path `<bundledDir>/insane-client-1.1.2.jar`; provenance.json also bundled. Verify pinned SHA from provenance; validate compatibility and requiredFabricAPI. Safe per-instance directories; no path traversal/symlinks, bounded downloads, temp/atomic publication, preserve user mods. Content kinds map mods/resourcepacks/shaderpacks. Do not silently install incompatible dependency versions. Libraries may be requested via root, never mutate package/lock concurrently.

UI owner: renderer/index.html, renderer/style.css, renderer/app.js only. Use the above bridge. Root copies logo.svg/landscape.svg to assets (renderer can reference ../assets). No demo accounts/instances in production. Empty state, loading/progress, readable failures and retry; responsive desktop width>=900, keep content usable at800. Home/play, instances, mods/resourcepacks/shaders, accounts, friends, settings, Discord. Use escaped text/DOM APIs for remote content. Keyboard labels, visible focus. No inline scripts (CSP). Opening real external links only through bridge; mod icon images from cdn.modrinth.com permitted. Account dialog should clear password after submit. Microsoft control disabled/explained if app.microsoftConfigured=false. Show local-only account limitations clearly without claiming premium services.
