import './network.mjs';
import { linkDiscord, DiscordActivity } from './discord.mjs';
import { checkUpdate, downloadUpdate, installUpdate } from './updates.mjs';
import { usageReporter } from './usage.mjs';
import { app, BrowserWindow, ipcMain, dialog, shell, safeStorage, session as electronSession, Menu } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { StateStore, validateInstance } from './store.mjs';
import { AccountService } from './accounts.mjs';
import { GameEngine } from './engine.mjs';
import { ContentService } from './content.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const desktop = path.dirname(here);
const entry = path.join(desktop, 'renderer', 'index.html');
const DISCORD = 'https://discord.gg/kuKFvZFka';
let window, store, accounts, engine, content, busy = false, child = null, runningInstanceId = null, allowClose = false;
let activeSecrets = [];
let lastProgress = 0;
let initialized = false;
let discordActivity, discordAuthorization;
let reportUsage = () => {};
const stopRequests = new WeakSet();
const redact = value => {
  let result = String(value ?? '').slice(0, 12000);
  for (const secret of activeSecrets) if (secret?.length > 3) result = result.split(secret).join('[redacted]');
  return result.replace(/(Bearer\s+)[^\s"']+/gi, '$1[redacted]')
    .replace(/((?:access_token|refresh_token|accessToken|refreshToken|password)["'\s:=]+)[^\s,"'}]+/gi, '$1[redacted]')
    .replace(/eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, '[redacted]');
};
function emit(event) {
  if (event.type === 'progress') {
    const now = Date.now();
    if (now - lastProgress < 80 && event.progress !== 1) return;
    lastProgress = now;
  }
  if (event.type === 'log') event = { ...event, line: redact(event.line) };
  if (event.message) event = { ...event, message: redact(event.message) };
  if (window && !window.isDestroyed()) window.webContents.send('insane:event', event);
}
function assertIdle() { if (busy) throw new Error('Wait for the current download or setup to finish.'); }
function writableInstance(id) {
  assertIdle();
  if (id === runningInstanceId) throw new Error('Close Minecraft before changing this instance.');
  const value = store.instance(id);
  store.safeDirectory('instances', id);
  return value;
}
async function work(fn) {
  assertIdle(); busy = true; emit({ type: 'state' });
  try { return await fn(); }
  finally { busy = false; emit({ type: 'state' }); }
}
function publicState() {
  const state = store.state();
  const accountState = accounts.state();
  return {
    app: { name: 'INSANE CLIENT', version: app.getVersion(), platform: process.platform, arch: process.arch, discord: DISCORD,
      microsoftConfigured: accountState.microsoftConfigured },
    ...state, ...accountState, busy, runningInstanceId, discordAuthorizing: Boolean(discordAuthorization)
  };
}
function bundleDirectory() { return app.isPackaged ? path.join(process.resourcesPath, 'bundled') : path.join(desktop, 'resources'); }
function verifyElyAgent() {
  const directory = bundleDirectory();
  const manifest = JSON.parse(fs.readFileSync(path.join(directory, 'authlib-provenance.json'), 'utf8'));
  const agent = path.join(directory, 'authlib-injector.jar');
  const bytes = fs.readFileSync(agent);
  if (bytes.length !== manifest.size || createHash('sha256').update(bytes).digest('hex') !== manifest.sha256) throw new Error('The Ely.by component is damaged. Reinstall INSANE CLIENT.');
  return agent;
}
async function confirmation(message, detail, action) {
  const result = await dialog.showMessageBox(window, { type: 'question', title: 'INSANE CLIENT', message, detail,
    buttons: ['Cancel', action], defaultId: 0, cancelId: 0, noLink: true });
  return result.response === 1;
}
async function launch(id) {
  if (child) throw new Error('Minecraft is already running. Close it before starting another instance.');
  const instance = writableInstance(id);
  return work(async () => {
    const login = await accounts.session();
    activeSecrets = [login.accessToken];
    try {
      if (login.type === 'ely') login.javaAgent = verifyElyAgent();
      const prepared = await engine.prepare(instance);
      if (instance.preset) await content.installPreset(instance);
      const ready = store.update(instance.id, { ...prepared, status: 'ready' });
      const processHandle = await engine.launch(ready, login, store.state().settings);
      child = processHandle; runningInstanceId = id;
      void discordActivity?.play(store.data?.discord, instance.minecraft);
      let logPath;
      const writeLog = chunk => {
        const clean = redact(chunk);
        emit({ type: 'log', line: clean });
        try {
          if (!logPath) return;
          if (fs.existsSync(logPath) && fs.statSync(logPath).size > 5 * 1024 * 1024) fs.writeFileSync(logPath, '', { mode: 0o600 });
          fs.appendFileSync(logPath, clean + '\n', { mode: 0o600 });
        } catch { /* Logging failure must not stop the game. */ }
      };
      processHandle.stdout?.on('data', writeLog);
      processHandle.stderr?.on('data', writeLog);
      let finished = false;
      const finish = (code = null, signal = null, error = null) => {
        if (finished) return; finished = true;
        if (child === processHandle) { child = null; runningInstanceId = null; discordActivity?.stop(); }
        const reason = stopRequests.has(processHandle) ? 'stopped' : error ? 'error' : 'exited';
        stopRequests.delete(processHandle);
        const message = error ? redact(error.message).slice(0, 700) : undefined;
        writeLog(`Minecraft exited${typeof code === 'number' ? ` with code ${code}` : signal ? ` from ${signal}` : ''}.`);
        emit({ type: 'game', running: false, instanceId: id, reason,
          exitCode: Number.isInteger(code) ? code : null, signal: typeof signal === 'string' ? signal : null,
          ...(message ? { message } : {}) });
        activeSecrets = [];
        emit({ type: 'state' });
      };
      processHandle.once('error', error => { writeLog(`Minecraft could not run: ${error.message}`); finish(null, null, error); });
      processHandle.once('exit', finish);
      // Install lifecycle handlers before optional disk writes: a full disk
      // must not leave a finished process permanently marked as running.
      try { logPath = path.join(store.safeDirectory('logs'), `${id}.log`); }
      catch { writeLog('The game started, but its log file could not be opened.'); }
      try { store.update(id, { lastPlayed: new Date().toISOString() }); }
      catch { writeLog('The game started, but its last-played time could not be saved.'); }
      emit({ type: 'game', running: true, instanceId: id });
      if (processHandle.exitCode !== null || processHandle.signalCode) finish(processHandle.exitCode, processHandle.signalCode);
      return { started: true };
    } catch (error) { activeSecrets = []; throw error; }
  });
}
function terminateGame() {
  const game = child;
  if (!game) return;
  stopRequests.add(game);
  try { if (!game.kill('SIGTERM')) stopRequests.delete(game); }
  catch (error) { stopRequests.delete(game); throw error; }
  const timer = setTimeout(() => { if (child === game) game.kill('SIGKILL'); }, 7000);
  timer.unref();
}
const actions = {
  state: () => publicState(), appInfo: () => publicState().app,
  versions: () => engine.versions(),
  fabricLoaders: p => engine.fabricLoaders(p.version),
  checkLauncherUpdate: () => work(async () => {
    if (!app.isPackaged) throw new Error('Run your installed launcher to check for updates.');
    if (child) throw new Error('Save and close Minecraft before updating the launcher.');
    const update = await checkUpdate(app.getVersion());
    if (!update) return 'Your launcher is up to date.';
    if (!await confirmation('Update INSANE CLIENT to ' + update.version + '?',
      'Download the verified update (' + Math.ceil(update.size / 1048576) + ' MiB) and install it here. Your instances stay in the same folder.', 'Update')) return 'Update postponed.';
    const folder = path.join(app.getPath('userData'), 'updates');
    await fs.promises.rm(folder, { recursive: true, force: true });
    const file = await downloadUpdate(update, folder, progress => emit({ type: 'progress', message: 'Downloading launcher update', progress }));
    try {
      return await installUpdate(file, update.version, { app, shell });
    } finally {
      emit({ type: 'progress', message: 'Launcher update download complete', progress: 1 });
    }
  }),
  createInstance: async p => {
    assertIdle();
    const versions = await engine.versions();
    if (!versions.some(v => v.id === p.minecraft)) throw new Error('Choose a Minecraft version from the official list.');
    if (p.loader === 'fabric') {
      const loaders = await engine.fabricLoaders(p.minecraft);
      if (!loaders.some(l => l.version === p.loaderVersion)) throw new Error('Choose a compatible Fabric loader.');
    }
    assertIdle(); return store.create(p);
  },
  installPreset: p => {
    assertIdle();
    const state = store.state();
    const existing = p.instanceId ? store.instance(p.instanceId)
      : state.instances.find(i => i.id === state.selectedInstanceId && i.preset)
        ?? state.instances.find(i => i.preset);
    let instance = existing ? writableInstance(existing.id) : null;
    if (instance) validateInstance({ ...instance, preset: true });
    return work(async () => {
      if (!instance) {
        const versions = await engine.versions();
        if (!versions.some(v => v.id === '1.21.11')) throw new Error('Minecraft 1.21.11 is unavailable. Check your connection and retry.');
        const loaders = await engine.fabricLoaders('1.21.11');
        if (!loaders.some(l => l.version === '0.19.2')) throw new Error('Fabric 0.19.2 is unavailable. Check your connection and retry.');
        // Keep a failed setup discoverable so Retry reuses it, preserving worlds.
        instance = store.create({ name: 'INSANE CLIENT 1.21.11', minecraft: '1.21.11', loader: 'fabric', loaderVersion: '0.19.2', preset: true });
      }
      const result = await content.installPreset({ ...instance, preset: true });
      if (!instance.preset) instance = store.update(instance.id, { preset: true });
      store.select(instance.id);
      return { ...result, instance };
    });
  },
  selectInstance: p => { assertIdle(); store.select(p.id); },
  renameInstance: p => { writableInstance(p.id); return store.update(p.id, { name: p.name }); },
  deleteInstance: async p => {
    const instance = writableInstance(p.id);
    if (await confirmation(`Remove ${instance.name}?`, 'The instance will leave your library. Its worlds and files will be kept in the launcher trash folder.', 'Remove instance')) {
      writableInstance(p.id); store.delete(p.id);
    }
  },
  launch: p => launch(p.id),
  stopGame: async () => {
    const expected = child;
    if (expected && await confirmation('Stop Minecraft?', 'Save your world in Minecraft first. Unsaved progress may be lost.', 'Stop game') && child === expected) terminateGame();
  },
  addLocalAccount: p => work(() => accounts.addLocal(p.name)),
  loginEly: p => work(() => accounts.loginEly(p.username, p.password)),
  loginMicrosoft: async () => {
    assertIdle(); const code = await accounts.startMicrosoft();
    const uri = new URL(code.verificationUri);
    if (uri.protocol !== 'https:' || !['microsoft.com', 'www.microsoft.com', 'login.microsoftonline.com', 'login.live.com'].includes(uri.hostname)) {
      await accounts.cancelLogin(); throw new Error('Microsoft returned an unexpected sign-in address.');
    }
    await shell.openExternal(uri.href); return code;
  },
  cancelLogin: () => accounts.cancelLogin(),
  selectAccount: p => work(() => accounts.select(p.id)),
  removeAccount: async p => {
    assertIdle(); if (child) throw new Error('Close Minecraft before removing an account.');
    if (await confirmation('Remove this account?', 'This removes the saved sign-in from this launcher. Game instances and worlds are kept.', 'Remove account')) {
      assertIdle();
      if (child) throw new Error('Close Minecraft before removing an account.');
      return work(() => accounts.remove(p.id));
    }
  },
  searchContent: p => content.search(p),
  contentVersions: p => content.versions({ projectId: p.projectId, kind: p.kind, instance: store.instance(p.instanceId) }),
  listContent: p => content.list({ instance: store.instance(p.instanceId), kind: p.kind }),
  installContent: p => {
    const instance = writableInstance(p.instanceId);
    return work(() => content.install({ instance, projectId: p.projectId, versionId: p.versionId, kind: p.kind }));
  },
  toggleContent: p => {
    const instance = writableInstance(p.instanceId);
    return work(() => content.toggle({ ...p, instance }));
  },
  removeContent: async p => {
    const instance = writableInstance(p.instanceId);
    if (await confirmation(`Remove ${String(p.name).slice(0, 160)}?`, 'Only this selected content file will be removed. Worlds and other files are kept.', 'Remove file')) {
      writableInstance(instance.id); return work(() => content.remove({ instance, kind: p.kind, name: p.name }));
    }
  },
  importContent: async p => {
    const instance = writableInstance(p.instanceId);
    if (!['mod', 'resourcepack', 'shader'].includes(p.kind)) throw new Error('Choose a content category.');
    const result = await dialog.showOpenDialog(window, { title: 'Import content', properties: ['openFile', 'multiSelections'],
      filters: [{ name: p.kind === 'mod' ? 'Java mods' : 'Minecraft packs', extensions: [p.kind === 'mod' ? 'jar' : 'zip'] }] });
    if (result.canceled) return;
    writableInstance(instance.id);
    return work(async () => { for (const file of result.filePaths) await content.importFile({ instance, kind: p.kind, path: file }); });
  },
  friendsStatus: p => content.friendsStatus(store.instance(p.instanceId)),
  installFriends: async p => {
    const instance = writableInstance(p.instanceId);
    const selected = accounts.state();
    if (selected.accounts.find(a => a.id === selected.selectedAccountId)?.type !== 'microsoft') throw new Error('World Host friends requires a Microsoft account that owns Minecraft Java Edition.');
    return work(() => content.installFriends(instance));
  },
  saveSettings: p => { assertIdle(); const result = store.settings(p); void reportUsage(); return result; },
  chooseJava: async () => {
    assertIdle(); const result = await dialog.showOpenDialog(window, { title: 'Choose Java executable', properties: ['openFile'],
      ...(process.platform === 'win32' ? { filters: [{ name: 'Java executable', extensions: ['exe'] }] } : {}) });
    if (result.canceled) return null;
    assertIdle();
    store.settings({ javaPath: result.filePaths[0] }); return result.filePaths[0];
  },
  openFolder: async p => {
    let directory;
    if (p.kind === 'logs') directory = store.safeDirectory('logs');
    else if (p.instanceId) {
      const instance = store.instance(p.instanceId);
      const folders = { mod: 'mods', resourcepack: 'resourcepacks', shader: 'shaderpacks' };
      if (p.kind && !folders[p.kind]) throw new Error('Unknown content folder.');
      directory = store.safeDirectory('instances', instance.id, ...(p.kind ? [folders[p.kind]] : []));
    } else directory = store.root;
    const failure = await shell.openPath(directory); if (failure) throw new Error('The folder could not be opened.');
  },
  authorizeDiscord: async () => {
    if (discordAuthorization) throw new Error('Discord authorization is already open.');
    const controller = new AbortController();
    discordAuthorization = controller;
    emit({ type: 'state' });
    try {
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(180000)]);
      const profile = await linkDiscord(url => shell.openExternal(url), signal);
      return store.mutate(() => { store.data.discord = profile; });
    } finally { discordAuthorization = null; emit({ type: 'state' }); }
  },
  cancelDiscord: () => discordAuthorization?.abort(),
  unlinkDiscord: () => {
    discordAuthorization?.abort();
    store.mutate(() => { delete store.data.discord; });
    discordActivity.stop();
  },
  discordPresence: p => {
    if (!store.data.discord || typeof p.enabled !== 'boolean') throw new Error('Link your Discord account first.');
    store.mutate(() => { store.data.discord.presence = p.enabled; });
    if (p.enabled && runningInstanceId) void discordActivity.play(store.data.discord, store.instance(runningInstanceId).minecraft);
    else discordActivity.stop();
  },
  openDiscord: () => shell.openExternal(DISCORD),
  openProject: p => {
    if (typeof p.projectId !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(p.projectId)) throw new Error('Invalid project.');
    return shell.openExternal(`https://modrinth.com/project/${encodeURIComponent(p.projectId)}`);
  }
};

function createWindow() {
  window = new BrowserWindow({ width: 1240, height: 820, minWidth: 800, minHeight: 600, title: 'INSANE CLIENT', backgroundColor: '#111512',
    icon: path.join(desktop, 'assets', 'icon.png'), show: false,
    webPreferences: { preload: path.join(here, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true, spellcheck: false } });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', event => event.preventDefault());
  window.on('focus', () => { void reportUsage(); });
  window.once('ready-to-show', () => window.show());
  window.on('close', event => {
    if (allowClose || (!busy && !child)) return;
    event.preventDefault();
    confirmation('Quit INSANE CLIENT?', child ? 'Save your world first. Quitting will stop Minecraft.' : 'A setup is in progress. You may need to retry it after reopening.', 'Quit').then(confirmed => {
      if (confirmed) { allowClose = true; terminateGame(); app.quit(); }
    });
  });
  window.loadFile(entry);
}
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (window && !window.isDestroyed()) { if (window.isMinimized()) window.restore(); window.focus(); } else if (initialized) createWindow(); });
  app.whenReady().then(async () => {
    Menu.setApplicationMenu(process.platform === 'darwin' ? Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'windowMenu' }]) : null);
    electronSession.defaultSession.setPermissionRequestHandler((_web, _permission, callback) => callback(false));
    electronSession.defaultSession.setPermissionCheckHandler(() => false);
    const root = path.join(app.getPath('userData'), 'launcher');
    store = new StateStore(root);
    discordActivity = new DiscordActivity();
    app.once('will-quit', () => { discordAuthorization?.abort(); discordActivity.stop(); });
    reportUsage = usageReporter(root, () => store.data.settings.shareUsage === true,
      () => window && !window.isDestroyed() && window.isFocused());
    const usageTimer = setInterval(reportUsage, 60_000);
    usageTimer.unref();
    app.once('will-quit', () => clearInterval(usageTimer));
    let config = {};
    try { config = JSON.parse(fs.readFileSync(path.join(bundleDirectory(), 'config.json'), 'utf8')); } catch { /* Optional publisher config. */ }
    accounts = new AccountService({ root, encrypt: text => safeStorage.encryptString(text), decrypt: data => safeStorage.decryptString(data),
      canPersistSecrets: () => safeStorage.isEncryptionAvailable() && (process.platform !== 'linux' || safeStorage.getSelectedStorageBackend() !== 'basic_text'),
      microsoftClientId: process.env.INSANE_MICROSOFT_CLIENT_ID || config.microsoftClientId || '', emit });
    await accounts.ready();
    engine = new GameEngine({ root, bundledDir: bundleDirectory(), emit });
    content = new ContentService({ root, bundledDir: bundleDirectory(), emit });
    ipcMain.handle('insane:request', async (event, action, payload) => {
      try {
        const origin = new URL(event.senderFrame?.url || 'about:blank');
        if (origin.protocol !== 'file:' || fileURLToPath(origin) !== entry || event.sender !== window?.webContents || !Object.hasOwn(actions, action)) throw new Error('Launcher action denied.');
        if (!payload || typeof payload !== 'object' || Array.isArray(payload) || JSON.stringify(payload).length > 65536) throw new Error('Invalid launcher request.');
        const value = await actions[action](payload);
        if (!['state', 'appInfo', 'versions', 'fabricLoaders', 'searchContent', 'contentVersions', 'listContent', 'friendsStatus'].includes(action)) emit({ type: 'state' });
        return { ok: true, value };
      } catch (error) { return { ok: false, error: redact(error?.message || 'The action failed. Please try again.').slice(0, 700) }; }
    });
    initialized = true;
    createWindow();
  }).catch(error => { dialog.showErrorBox('INSANE CLIENT could not start', redact(error.message)); app.quit(); });
  app.on('activate', () => { if (initialized && BrowserWindow.getAllWindows().length === 0) createWindow(); });
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
}
