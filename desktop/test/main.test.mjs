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
import { StateStore, validateInstance } from '../src/store.mjs';
import { DiscordActivity } from '../src/discord.mjs';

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
  const store = options.realStore ? new StateStore(root) : {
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
    ...options.accounts,
  };
  const engine = {
    prepare: async () => {
      if (options.prepare) await options.prepare.promise;
      return { versionId: '1.21.11', javaMajor: 21 };
    },
    launch: async () => nextGame,
    ...options.engine,
  };
  const context = {
    fs, path, createHash, fileURLToPath, pathToFileURL, process, URL, setTimeout, clearTimeout, validateInstance,
    app: { requestSingleInstanceLock: () => false, quit() {}, getVersion: () => '1.0.0' },
    dialog: {
      showMessageBox: () => options.confirm?.promise ?? Promise.resolve({ response: 0 }),
      showOpenDialog: () => options.pick?.promise ?? Promise.resolve({ canceled: true }),
    },
  };
  vm.runInNewContext(`${source}\nglobalThis.testMain = { actions, initialize(dependencies) { store = dependencies.store; accounts = dependencies.accounts; engine = dependencies.engine; content = dependencies.content; window = dependencies.window; } };`, context, { filename: fileURLToPath(sourceUrl) });
  context.testMain.initialize({ store, accounts, engine,
    content: { toggle: async () => { if (options.toggle) await options.toggle.promise; }, ...options.content },
    window: { isDestroyed: () => false, webContents: { send: (_channel, value) => events.push(value) } },
  });
  return { root, store, actions: context.testMain.actions, events, removed, settingsWrites,
    game: () => nextGame, replaceGame: () => { nextGame = game(); return nextGame; } };
}

function presetHarness(t, options = {}) {
  const calls = { versions: 0, fabricLoaders: [], install: [] };
  const h = harness(t, {
    realStore: true,
    accounts: {
      state: () => ({ accounts: [], selectedAccountId: null, microsoftConfigured: false }),
      session: async () => assert.fail('Installing the client must not request an account'),
    },
    engine: {
      versions: async () => { calls.versions++; return [{ id: '1.21.11', type: 'release' }]; },
      fabricLoaders: async version => { calls.fabricLoaders.push(version); return [{ version: '0.19.2', stable: true }]; },
      prepare: async () => assert.fail('Installing the client must not prepare the game'),
      launch: async () => assert.fail('Installing the client must not launch the game'),
      ...options.engine,
    },
    content: {
      installPreset: async value => {
        calls.install.push(value);
        return options.install ? options.install(value, calls.install.length) : { installed: ['insane-client.jar', 'fabric-api.jar'], skipped: [] };
      },
    },
  });
  return { ...h, calls };
}

function fabricInstance(store, fields = {}) {
  return store.create({ name: 'My Fabric world', minecraft: '1.21.11', loader: 'fabric', loaderVersion: '0.19.2', ...fields });
}

test('installPreset creates and installs the verified preset without login or preparing Minecraft', async t => {
  const h = presetHarness(t);
  const result = await h.actions.installPreset({});
  assert.equal(h.calls.versions, 1);
  assert.deepEqual(h.calls.fabricLoaders, ['1.21.11']);
  assert.equal(h.calls.install.length, 1);
  assert.equal(result.instance.name, 'INSANE CLIENT 1.21.11');
  assert.equal(result.instance.minecraft, '1.21.11');
  assert.equal(result.instance.loader, 'fabric');
  assert.equal(result.instance.loaderVersion, '0.19.2');
  assert.equal(result.instance.preset, true);
  assert.equal(result.instance.status, 'created', 'content installation does not mark an unprepared game ready');
  assert.deepEqual(result.installed, ['insane-client.jar', 'fabric-api.jar']);
  assert.deepEqual(result.skipped, []);
  assert.equal(h.store.state().selectedInstanceId, result.instance.id);
  assert.equal(h.actions.state().busy, false);
  assert.equal(h.actions.state().runningInstanceId, null);
  assert.deepEqual(new StateStore(h.root).state(), h.store.state());
});

test('installPreset marks and selects a compatible existing instance only after installation succeeds', async t => {
  const installing = deferred();
  const h = presetHarness(t, { install: async () => { await installing.promise; return { installed: ['insane-client.jar'], skipped: ['fabric-api.jar'] }; } });
  const target = fabricInstance(h.store);
  h.store.update(target.id, { status: 'ready', versionId: 'fabric-1.21.11', javaMajor: 21, lastPlayed: '2026-01-01T00:00:00.000Z' });
  const other = h.store.create({ name: 'Keep this instance', minecraft: '1.20.1' });
  const before = h.store.state();
  for (const value of [target, other]) fs.writeFileSync(path.join(h.store.safeDirectory('instances', value.id, 'saves'), 'level.dat'), value.name);
  const pending = h.actions.installPreset({ instanceId: target.id });
  assert.deepEqual(h.store.state(), before, 'existing state stays unchanged while content is downloading');
  assert.equal(h.actions.state().busy, true);
  installing.resolve();
  const result = await pending;
  assert.deepEqual(result.instance, { ...before.instances[0], preset: true });
  assert.deepEqual(result.installed, ['insane-client.jar']);
  assert.deepEqual(result.skipped, ['fabric-api.jar']);
  assert.deepEqual(h.store.state(), { ...before, selectedInstanceId: target.id, instances: [{ ...before.instances[0], preset: true }, before.instances[1]] });
  assert.equal(h.calls.versions, 0, 'an existing compatible instance needs no version discovery');
  assert.deepEqual(h.calls.fabricLoaders, []);
  for (const value of [target, other]) assert.equal(fs.readFileSync(path.join(h.root, 'instances', value.id, 'saves', 'level.dat'), 'utf8'), value.name);
  assert.deepEqual(new StateStore(h.root).state(), h.store.state());
});

test('installPreset prefers the selected preset, then the first preset, without duplicating instances', async t => {
  const h = presetHarness(t);
  const first = fabricInstance(h.store, { name: 'First preset', preset: true });
  const selected = fabricInstance(h.store, { name: 'Selected preset', preset: true });
  const other = h.store.create({ name: 'Vanilla world', minecraft: '1.20.1' });
  h.store.select(selected.id);
  assert.equal((await h.actions.installPreset({})).instance.id, selected.id);
  h.store.select(other.id);
  assert.equal((await h.actions.installPreset({})).instance.id, first.id);
  assert.equal(h.store.state().selectedInstanceId, first.id);
  assert.equal(h.store.state().instances.length, 3);
  assert.deepEqual(h.calls.install.map(value => value.id), [selected.id, first.id]);
  assert.equal(h.calls.versions, 0);
});

test('repeating installPreset reuses the created instance and reports skipped content', async t => {
  const files = ['insane-client.jar', 'fabric-api.jar'];
  const h = presetHarness(t, { install: async (_value, attempt) => attempt === 1 ? { installed: files, skipped: [] } : { installed: [], skipped: files } });
  const first = await h.actions.installPreset({});
  const second = await h.actions.installPreset({});
  assert.equal(second.instance.id, first.instance.id);
  assert.equal(h.store.state().instances.length, 1);
  assert.deepEqual(second.installed, []);
  assert.deepEqual(second.skipped, files);
  assert.equal(h.calls.versions, 1);
});

test('a failed new preset download releases the lock and leaves one reusable instance for retry', async t => {
  const h = presetHarness(t, { install: async (_value, attempt) => {
    if (attempt === 1) throw new Error('Fabric API download interrupted');
    return { installed: ['insane-client.jar', 'fabric-api.jar'], skipped: [] };
  } });
  const other = h.store.create({ name: 'Existing world', minecraft: '1.20.1' });
  const world = path.join(h.store.safeDirectory('instances', other.id, 'saves'), 'level.dat');
  fs.writeFileSync(world, 'preserve existing world');
  await assert.rejects(h.actions.installPreset({}), /Fabric API download interrupted/);
  assert.equal(h.actions.state().busy, false);
  const created = h.store.state().instances.find(value => value.id !== other.id);
  assert.equal(created.preset, true);
  assert.equal(created.status, 'created');
  const result = await h.actions.installPreset({});
  assert.equal(result.instance.id, created.id);
  assert.equal(h.store.state().instances.length, 2);
  assert.equal(h.calls.versions, 1);
  assert.deepEqual(h.store.instance(other.id), other);
  assert.equal(fs.readFileSync(world, 'utf8'), 'preserve existing world');
});

test('a failed download does not mark or select an existing custom instance', async t => {
  const h = presetHarness(t, { install: async () => { throw new Error('Download interrupted'); } });
  const target = fabricInstance(h.store);
  h.store.create({ name: 'Selected world', minecraft: '1.20.1' });
  const before = h.store.state(); const bytes = fs.readFileSync(h.store.file);
  await assert.rejects(h.actions.installPreset({ instanceId: target.id }), /Download interrupted/);
  assert.deepEqual(h.store.state(), before);
  assert.deepEqual(fs.readFileSync(h.store.file), bytes);
  assert.equal(h.actions.state().busy, false);
});

test('installPreset rejects incompatible targets before changing any instance or calling content', async t => {
  const h = presetHarness(t);
  const targets = [
    h.store.create({ name: 'Vanilla', minecraft: '1.21.11' }),
    fabricInstance(h.store, { minecraft: '1.20.1' }),
    fabricInstance(h.store, { loaderVersion: '0.19.1' }),
  ];
  const before = h.store.state(); const bytes = fs.readFileSync(h.store.file);
  for (const target of targets) {
    await assert.rejects(async () => h.actions.installPreset({ instanceId: target.id }), /1\.21\.11.*Fabric|Fabric.*1\.21\.11/);
    assert.deepEqual(h.store.state(), before);
    assert.deepEqual(fs.readFileSync(h.store.file), bytes);
    assert.equal(h.actions.state().busy, false);
  }
  assert.equal(h.calls.install.length, 0);
  assert.equal(h.calls.versions, 0);
});

for (const [label, engine] of [
  ['Minecraft release', { versions: async () => [{ id: '1.21.10', type: 'release' }] }],
  ['pinned Fabric loader', { fabricLoaders: async () => [{ version: '0.19.1', stable: true }, { version: '0.20.0', stable: true }] }],
]) {
  test(`installPreset creates nothing when the official ${label} is unavailable`, async t => {
    const h = presetHarness(t, { engine });
    const before = h.store.state();
    await assert.rejects(h.actions.installPreset({}), /1\.21\.11|0\.19\.2|available|compatible/i);
    assert.deepEqual(h.store.state(), before);
    assert.deepEqual(fs.readdirSync(path.join(h.root, 'instances')), []);
    assert.equal(h.calls.install.length, 0);
    assert.equal(h.actions.state().busy, false);
  });
}

test('installPreset holds the work lock throughout version discovery and installation', async t => {
  const discovery = deferred(); const installing = deferred(); const started = deferred();
  const h = presetHarness(t, {
    engine: { versions: async () => { await discovery.promise; return [{ id: '1.21.11', type: 'release' }]; } },
    install: async () => { started.resolve(); await installing.promise; return { installed: [], skipped: [] }; },
  });
  const other = h.store.create({ name: 'Other world', minecraft: '1.21.11' });
  const pending = h.actions.installPreset({});
  const assertLocked = async () => {
    assert.equal(h.actions.state().busy, true);
    await assert.rejects(h.actions.launch({ id: other.id }), /Wait for the current download/);
    await assert.rejects(async () => h.actions.installPreset({}), /Wait for the current download/);
    await assert.rejects(h.actions.createInstance({ name: 'Must not be created', minecraft: '1.21.11' }), /Wait for the current download/);
    assert.throws(() => h.actions.renameInstance({ id: other.id, name: 'Must not change' }), /Wait for the current download/);
    assert.throws(() => h.actions.selectInstance({ id: other.id }), /Wait for the current download/);
  };
  await assertLocked();
  discovery.resolve(); await started.promise;
  await assertLocked();
  installing.resolve(); await pending;
  assert.equal(h.actions.state().busy, false);
  assert.deepEqual(h.store.instance(other.id), other);
});

test('version discovery failure releases the installPreset work lock without creating an instance', async t => {
  const h = presetHarness(t, { engine: { versions: async () => { throw new Error('Version service offline'); } } });
  await assert.rejects(h.actions.installPreset({}), /Version service offline/);
  assert.equal(h.actions.state().busy, false);
  assert.equal(h.store.state().instances.length, 0);
  assert.equal(h.calls.install.length, 0);
});

test('installPreset cannot modify a running target, including the selected preset', async t => {
  let installed = 0;
  const h = harness(t, { realStore: true, content: { installPreset: async () => { installed++; return { installed: [], skipped: [] }; } } });
  const target = fabricInstance(h.store, { preset: true });
  await h.actions.launch({ id: target.id });
  const before = h.store.state();
  await assert.rejects(async () => h.actions.installPreset({ instanceId: target.id }), /Close Minecraft/);
  await assert.rejects(async () => h.actions.installPreset({}), /Close Minecraft/);
  assert.deepEqual(h.store.state(), before);
  assert.equal(installed, 1, 'only launch may install the preset before the game starts');
  assert.equal(h.actions.state().busy, false);
  h.game().emit('exit', 0);
});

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

for (const [code, signal, reason] of [[0, null, 'exited'], [1, null, 'exited'], [null, 'SIGSEGV', 'exited']]) {
  test(`game termination reports exit code ${code} and signal ${signal}`, async t => {
    const h = harness(t);
    await h.actions.launch({ id: instance.id });
    h.game().emit('exit', code, signal);
    const event = h.events.findLast(value => value.type === 'game');
    assert.equal(event.running, false);
    assert.equal(event.reason, reason);
    assert.equal(event.exitCode, code);
    assert.equal(event.signal, signal);
    assert.equal(h.actions.state().runningInstanceId, null);
  });
}

test('confirmed stop is distinguished from an unexpected process signal', async t => {
  const confirm = deferred(); const h = harness(t, { confirm });
  await h.actions.launch({ id: instance.id });
  const stop = h.actions.stopGame();
  confirm.resolve({ response: 1 }); await stop;
  h.game().emit('exit', null, 'SIGTERM');
  const event = h.events.findLast(value => value.type === 'game');
  assert.equal(event.reason, 'stopped');
  assert.equal(event.signal, 'SIGTERM');
  assert.deepEqual(h.game().kills, ['SIGTERM']);
});

test('failed kill request does not disguise a crash as an intentional stop', async t => {
  const confirm = deferred(); const h = harness(t, { confirm });
  await h.actions.launch({ id: instance.id });
  h.game().kill = () => false;
  const stop = h.actions.stopGame();
  confirm.resolve({ response: 1 }); await stop;
  h.game().emit('exit', 1, null);
  assert.equal(h.events.findLast(value => value.type === 'game').reason, 'exited');
});

test('process errors report a redacted failure once and allow a later launch', async t => {
  const h = harness(t);
  await h.actions.launch({ id: instance.id });
  h.game().emit('error', new Error('Cannot start with secret-token-that-must-never-appear'));
  h.game().emit('exit', -2, null);
  const endings = h.events.filter(value => value.type === 'game' && !value.running);
  assert.equal(endings.length, 1);
  assert.equal(endings[0].reason, 'error');
  assert.ok(endings[0].message.includes('[redacted]'));
  assert.ok(!endings[0].message.includes('secret-token-that-must-never-appear'));
  h.replaceGame();
  await h.actions.launch({ id: instance.id });
  assert.equal(h.actions.state().runningInstanceId, instance.id);
  h.game().emit('exit', 0, null);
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
  reply = { ok: true, value: { instance, installed: ['insane-client.jar'], skipped: ['fabric-api.jar'] } };
  assert.deepEqual(await bridge.request('installPreset', { instanceId: instance.id }), reply.value);
  assert.equal(calls[1][1], 'installPreset');
  assert.equal(calls[1][2].instanceId, instance.id);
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
    BrowserWindow: Window, StateStore: class {}, AccountService: StartupAccounts, DiscordActivity,
    usageReporter: () => () => {}, setInterval: () => ({unref() {}}), clearInterval() {},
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
