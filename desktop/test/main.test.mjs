import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';

// Execute the production action/lifecycle code, replacing only Electron and
// service boundaries. No Electron display or network is needed for these races.
const sourceUrl = new URL('../src/main.mjs', import.meta.url);
const source = fs.readFileSync(sourceUrl, 'utf8')
  .replace(/^import .*;\r?\n/gm, '')
  .replaceAll('import.meta.url', JSON.stringify(sourceUrl.href));
const instance = { id: '9d303f2d-5276-4c81-ae25-450eb7295098', name: 'Test world', minecraft: '1.21.11', loader: 'vanilla', preset: false };
function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}
function game() {
  const child = new EventEmitter();
  child.stdout = new PassThrough(); child.stderr = new PassThrough();
  child.exitCode = null; child.kills = [];
  child.kill = signal => { child.kills.push(signal); return true; };
  return child;
}
function harness(t, options = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'insane-main-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const events = []; const removed = []; const settingsWrites = [];
  const settings = { javaPath: '', memoryMb: 4096, showSnapshots: false, theme: 'dark' };
  let nextGame = game();
  const store = {
    root,
    state: () => ({ instances: [{ ...instance }], selectedInstanceId: instance.id, settings: { ...settings } }),
    instance: id => { assert.equal(id, instance.id); return { ...instance }; },
    safeDirectory: (...parts) => { const directory = path.join(root, ...parts); fs.mkdirSync(directory, { recursive: true }); return directory; },
    update: (id, fields) => {
      assert.equal(id, instance.id);
      if (fields.lastPlayed && options.failLastPlayed) throw new Error('Disk full during last-played save');
      return { ...instance, ...fields };
    },
    settings: value => { settingsWrites.push(value); Object.assign(settings, value); },
  };
  const accounts = {
    state: () => ({ accounts: [{ id: 'account', type: 'local', name: 'Player' }], selectedAccountId: 'account', microsoftConfigured: false }),
    session: async () => ({ name: 'Player', uuid: '98ba3f13dd1b3c539331120a6ec3d890', accessToken: 'secret-token-that-must-never-appear', type: 'local', userType: 'legacy' }),
    remove: async id => { removed.push(id); },
  };
  const engine = {
    prepare: async () => {
      if (options.prepare) await options.prepare.promise;
      return { versionId: '1.21.11', javaMajor: 21 };
    },
    launch: async () => nextGame,
  };
  const context = {
    fs, path, createHash, fileURLToPath, pathToFileURL, process, URL, setTimeout, clearTimeout,
    app: { requestSingleInstanceLock: () => false, quit() {}, getVersion: () => '1.0.0' },
    dialog: {
      showMessageBox: () => options.confirm?.promise ?? Promise.resolve({ response: 0 }),
      showOpenDialog: () => options.pick?.promise ?? Promise.resolve({ canceled: true }),
    },
  };
  vm.runInNewContext(`${source}\nglobalThis.testMain = { actions, initialize(dependencies) { store = dependencies.store; accounts = dependencies.accounts; engine = dependencies.engine; content = dependencies.content; window = dependencies.window; } };`, context, { filename: fileURLToPath(sourceUrl) });
  context.testMain.initialize({ store, accounts, engine,
    content: { toggle: async () => { if (options.toggle) await options.toggle.promise; } },
    window: { isDestroyed: () => false, webContents: { send: (_channel, value) => events.push(value) } },
  });
  return { root, actions: context.testMain.actions, events, removed, settingsWrites,
    game: () => nextGame, replaceGame: () => { nextGame = game(); return nextGame; } };
}

test('a content mutation holds the work lock until completion and prevents launch', async t => {
  const toggle = deferred(); const h = harness(t, { toggle });
  const pending = h.actions.toggleContent({ instanceId: instance.id, kind: 'mod', name: 'mod.jar', enabled: false });
  assert.equal(h.actions.state().busy, true);
  await assert.rejects(h.actions.launch({ id: instance.id }), /Wait for the current download/);
  toggle.resolve(); await pending;
  assert.equal(h.actions.state().busy, false);
});

test('account removal confirmation rechecks a launch that started while the dialog was open', async t => {
  const confirm = deferred(); const prepare = deferred(); const h = harness(t, { confirm, prepare });
  const removal = h.actions.removeAccount({ id: 'account' });
  const launching = h.actions.launch({ id: instance.id });
  assert.equal(h.actions.state().busy, true);
  confirm.resolve({ response: 1 });
  const result = await removal.then(() => null, error => error);
  prepare.resolve(); await launching; h.game().emit('exit', 0);
  assert.match(result?.message || '', /Wait for the current download|Close Minecraft/);
  assert.equal(h.removed.length, 0, 'the active account must not be invalidated');
});

test('Java picker rechecks the work lock after its dialog returns', async t => {
  const pick = deferred(); const prepare = deferred(); const h = harness(t, { pick, prepare });
  const choosing = h.actions.chooseJava();
  const launching = h.actions.launch({ id: instance.id });
  pick.resolve({ canceled: false, filePaths: [path.join(os.tmpdir(), 'other-java')] });
  const result = await choosing.then(() => null, error => error);
  prepare.resolve(); await launching; h.game().emit('exit', 0);
  assert.match(result?.message || '', /Wait for the current download/);
  assert.equal(h.settingsWrites.length, 0, 'a running setup must retain the selected Java');
});

test('a stale stop confirmation cannot terminate a replacement game', async t => {
  const confirm = deferred(); const h = harness(t, { confirm });
  await h.actions.launch({ id: instance.id });
  const stopping = h.actions.stopGame();
  h.game().emit('exit', 0);
  const replacement = h.replaceGame();
  await h.actions.launch({ id: instance.id });
  confirm.resolve({ response: 1 }); await stopping;
  assert.deepEqual(replacement.kills, []);
  replacement.emit('exit', 0);
});

test('post-spawn metadata failure cannot leave a dead game permanently marked running', async t => {
  const h = harness(t, { failLastPlayed: true });
  await h.actions.launch({ id: instance.id }).catch(() => {});
  h.game().emit('exit', 0);
  assert.equal(h.actions.state().runningInstanceId, null);
  assert.equal(h.actions.state().busy, false);
});

test('game output redacts the active token in events and the log, and exit clears running state', async t => {
  const h = harness(t);
  await h.actions.launch({ id: instance.id });
  h.game().stdout.write('accessToken=secret-token-that-must-never-appear');
  h.game().stderr.write('Bearer another-secret');
  h.game().emit('exit', 1);
  const logged = h.events.filter(value => value.type === 'log').map(value => value.line).join('\n');
  assert.ok(logged.includes('[redacted]'));
  assert.ok(!logged.includes('secret-token-that-must-never-appear'));
  assert.ok(!logged.includes('another-secret'));
  const diskLog = fs.readFileSync(path.join(h.root, 'logs', `${instance.id}.log`), 'utf8');
  assert.ok(diskLog.includes('[redacted]'));
  assert.ok(!diskLog.includes('secret-token-that-must-never-appear'));
  assert.ok(!diskLog.includes('another-secret'));
  assert.equal(h.actions.state().runningInstanceId, null);
});

test('sandbox bridge rejects unknown actions, sanitizes failed replies and detaches event listeners', async () => {
  const calls = []; const ipc = new EventEmitter();
  let reply = { ok: true, value: { version: '1.0.0' } };
  ipc.invoke = async (...args) => { calls.push(args); return reply; };
  let bridge;
  const preload = fs.readFileSync(new URL('../src/preload.cjs', import.meta.url), 'utf8');
  vm.runInNewContext(preload, { require: name => {
    assert.equal(name, 'electron');
    return { ipcRenderer: ipc, contextBridge: { exposeInMainWorld: (key, value) => { assert.equal(key, 'insane'); bridge = value; } } };
  } });
  assert.equal(Object.isFrozen(bridge), true);
  await assert.rejects(bridge.request('arbitraryShell'), /Unknown launcher action/);
  assert.equal(calls.length, 0);
  assert.deepEqual(await bridge.request('appInfo'), { version: '1.0.0' });
  assert.equal(calls[0][0], 'insane:request');
  reply = { ok: false, error: 'Choose an account.' };
  await assert.rejects(bridge.request('launch', { id: instance.id }), /Choose an account/);
  let received = 0;
  const remove = bridge.onEvent(() => { received++; });
  ipc.emit('insane:event', {}, { type: 'state' });
  remove(); ipc.emit('insane:event', {}, { type: 'state' });
  assert.equal(received, 1);
  assert.equal(ipc.listenerCount('insane:event'), 0);
});

test('activation during credential loading waits for services and IPC before opening a window', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'insane-startup-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const credentials = deferred(); const windows = []; const handlers = [];
  const app = Object.assign(new EventEmitter(), {
    requestSingleInstanceLock: () => true, whenReady: () => Promise.resolve(),
    getPath: () => root, quit() {}, isPackaged: false,
  });
  class Window extends EventEmitter {
    constructor() {
      super(); windows.push(this);
      this.webContents = Object.assign(new EventEmitter(), { setWindowOpenHandler() {} });
    }
    loadFile() {} show() {} isDestroyed() { return false; } isMinimized() { return false; } focus() {}
    static getAllWindows() { return windows; }
  }
  class StartupAccounts { ready() { return credentials.promise; } }
  vm.runInNewContext(source, {
    fs, path, createHash, fileURLToPath, pathToFileURL, process, URL, setTimeout, clearTimeout, app,
    BrowserWindow: Window, StateStore: class {}, AccountService: StartupAccounts,
    GameEngine: class {}, ContentService: class {}, safeStorage: {},
    Menu: { setApplicationMenu() {}, buildFromTemplate: value => value },
    electronSession: { defaultSession: { setPermissionRequestHandler() {}, setPermissionCheckHandler() {} } },
    ipcMain: { handle: name => handlers.push(name) }, dialog: { showErrorBox: (_title, message) => assert.fail(message) },
  });
  await new Promise(setImmediate);
  app.emit('activate'); app.emit('second-instance');
  const prematureWindows = windows.length;
  credentials.resolve();
  await new Promise(setImmediate);
  assert.equal(prematureWindows, 0, 'the renderer must not open before its request handler exists');
  assert.equal(windows.length, 1);
  assert.deepEqual(handlers, ['insane:request']);
});
