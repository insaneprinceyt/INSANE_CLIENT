import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { StateStore, validGameId } from '../src/store.mjs';

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'insane-state-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return { root, store: new StateStore(root), file: path.join(root, 'state.json') };
}
function create(store, name = 'My world') { return store.create({ name, minecraft: '1.21.11' }); }

test('instances, selection and preferences survive restart without exposing mutable state', t => {
  const f = fixture(t);
  const first = create(f.store, '  First world  ');
  const second = create(f.store, 'Second world');
  assert.equal(first.name, 'First world');
  assert.equal(f.store.state().selectedInstanceId, second.id);
  f.store.select(first.id);
  f.store.update(first.id, { name: 'Renamed world', status: 'ready', minecraft: '../not-allowed' });
  f.store.settings({ memoryMb: 2048, showSnapshots: true, theme: 'system' });
  const state = f.store.state();
  assert.deepEqual(new StateStore(f.root).state(), state);
  assert.equal(state.instances[0].minecraft, '1.21.11');
  state.instances[0].name = 'External mutation';
  assert.equal(f.store.instance(first.id).name, 'Renamed world');
  if (process.platform !== 'win32') assert.equal(fs.statSync(f.file).mode & 0o777, 0o600);
});

test('version paths accept historical names and reject cross-platform traversal and reserved names', t => {
  const f = fixture(t);
  for (const version of ['1.21.11', '1.14 Pre-Release 1', 'rd-132211', '23w13a_or_b']) {
    assert.equal(validGameId(version), true);
    assert.equal(f.store.create({ name: version, minecraft: version }).minecraft, version);
  }
  const before = f.store.state();
  for (const version of ['', '.', '..', '../escape', 'a/b', 'a\\b', 'C:drive', 'CON', 'nul.txt', 'LPT1', 'name.', 'name ',
    'quote"', '<tag>', 'pipe|', 'wild*', 'query?', 'control\x7f', 'new\nline', 'x'.repeat(181)]) {
    assert.equal(validGameId(version), false, version);
    assert.throws(() => f.store.create({ name: 'Invalid', minecraft: version }), /Invalid instance/);
  }
  assert.deepEqual(f.store.state(), before);
});

test('client preset validates Minecraft and Fabric requirements before saving', t => {
  const { store } = fixture(t);
  for (const input of [
    { minecraft: '1.20.1', loader: 'fabric', loaderVersion: '0.19.2' },
    { minecraft: '1.21.11', loader: 'vanilla' },
    { minecraft: '1.21.11', loader: 'fabric', loaderVersion: '0.19.1' },
    { minecraft: '1.21.11', loader: 'fabric', loaderVersion: '0.19.2.4' },
  ]) assert.throws(() => store.create({ name: 'Client', preset: true, ...input }), /Fabric/);
  const instance = store.create({ name: 'Client', preset: true, minecraft: '1.21.11', loader: 'fabric', loaderVersion: '0.19.2' });
  assert.equal(instance.preset, true);
});

test('preset updates persist a boolean flag without changing instance metadata or worlds', t => {
  const f = fixture(t);
  const instance = f.store.create({ name: 'Existing Fabric world', minecraft: '1.21.11', loader: 'fabric', loaderVersion: '0.19.2' });
  const world = path.join(f.store.safeDirectory('instances', instance.id, 'saves'), 'level.dat');
  fs.writeFileSync(world, 'keep this world');
  const selected = create(f.store, 'Other selected world');
  assert.deepEqual(f.store.update(instance.id, { preset: true, minecraft: '1.20.1', loader: 'vanilla' }), { ...instance, preset: true });
  assert.equal(f.store.state().selectedInstanceId, selected.id);
  assert.deepEqual(new StateStore(f.root).instance(instance.id), { ...instance, preset: true });
  assert.deepEqual(f.store.update(instance.id, { preset: false }), instance);
  assert.equal(fs.readFileSync(world, 'utf8'), 'keep this world');
});

test('invalid preset updates leave incompatible instances and saved state unchanged', t => {
  const f = fixture(t);
  const targets = [
    create(f.store, 'Vanilla world'),
    f.store.create({ name: 'Old game', minecraft: '1.20.1', loader: 'fabric', loaderVersion: '0.19.2' }),
    f.store.create({ name: 'Old loader', minecraft: '1.21.11', loader: 'fabric', loaderVersion: '0.19.1' }),
  ];
  const compatible = f.store.create({ name: 'Compatible', minecraft: '1.21.11', loader: 'fabric', loaderVersion: '0.19.2' });
  const before = f.store.state(); const bytes = fs.readFileSync(f.file);
  for (const target of targets) assert.throws(() => f.store.update(target.id, { preset: true }), /Fabric/);
  for (const preset of ['true', 1, null, {}, []]) assert.throws(() => f.store.update(compatible.id, { preset }), /preset|boolean/i);
  assert.deepEqual(f.store.state(), before);
  assert.deepEqual(fs.readFileSync(f.file), bytes);
  assert.deepEqual(new StateStore(f.root).state(), before);
});

for (const operation of ['create', 'select', 'update', 'settings', 'delete']) {
  test(`failed ${operation} leaves the saved selection, settings and worlds recoverable`, t => {
    const f = fixture(t);
    const first = create(f.store, 'First');
    create(f.store, 'Second');
    const world = path.join(f.root, 'instances', first.id, 'saves', 'World');
    fs.mkdirSync(world, { recursive: true });
    fs.writeFileSync(path.join(world, 'level.dat'), 'keep my world');
    const before = f.store.state();
    const bytes = fs.readFileSync(f.file);
    const directories = fs.readdirSync(path.join(f.root, 'instances')).sort();
    fs.renameSync(f.file, `${f.file}.saved`);
    // A directory at the destination exercises a real atomic publication failure.
    fs.mkdirSync(f.file);
    const action = {
      create: () => create(f.store, 'Unpublished'),
      select: () => f.store.select(first.id),
      update: () => f.store.update(first.id, { name: 'Unpublished' }),
      settings: () => f.store.settings({ memoryMb: 8192, theme: 'light' }),
      delete: () => f.store.delete(first.id),
    }[operation];
    assert.throws(action);
    assert.deepEqual(f.store.state(), before);
    assert.deepEqual(fs.readdirSync(path.join(f.root, 'instances')).sort(), directories);
    assert.equal(fs.readFileSync(path.join(world, 'level.dat'), 'utf8'), 'keep my world');
    assert.equal(fs.readdirSync(f.root).some(name => name.endsWith('.tmp')), false);
    fs.rmdirSync(f.file);
    fs.renameSync(`${f.file}.saved`, f.file);
    assert.deepEqual(fs.readFileSync(f.file), bytes);
    assert.deepEqual(new StateStore(f.root).state(), before);
  });
}

test('deleting an instance moves worlds to recoverable trash and updates selection', t => {
  const f = fixture(t);
  const remaining = create(f.store, 'Keep');
  const removed = create(f.store, 'Remove');
  const instanceDirectory = path.join(f.root, 'instances', removed.id);
  fs.mkdirSync(path.join(instanceDirectory, 'saves'));
  fs.writeFileSync(path.join(instanceDirectory, 'saves', 'level.dat'), 'precious');
  const { trash } = f.store.delete(removed.id);
  assert.equal(fs.existsSync(instanceDirectory), false);
  assert.equal(fs.readFileSync(path.join(trash, 'saves', 'level.dat'), 'utf8'), 'precious');
  assert.equal(f.store.state().selectedInstanceId, remaining.id);
  assert.deepEqual(new StateStore(f.root).state(), f.store.state());
});

test('linked game directories and state cannot redirect writes outside the launcher', { skip: process.platform === 'win32' }, t => {
  const f = fixture(t);
  const instance = create(f.store);
  const external = path.join(f.root, 'external');
  fs.mkdirSync(external);
  fs.writeFileSync(path.join(external, 'important'), 'preserve');
  const gameDirectory = path.join(f.root, 'instances', instance.id);
  fs.rmdirSync(gameDirectory);
  fs.symlinkSync(external, gameDirectory, 'dir');
  assert.throws(() => f.store.safeDirectory('instances', instance.id), /Linked or invalid/);
  assert.throws(() => f.store.delete(instance.id), /Linked or invalid/);
  assert.equal(fs.readFileSync(path.join(external, 'important'), 'utf8'), 'preserve');
  const saved = path.join(external, 'state.json');
  fs.renameSync(f.file, saved);
  fs.symlinkSync(saved, f.file);
  assert.throws(() => new StateStore(f.root), /linked file/);
  assert.equal(JSON.parse(fs.readFileSync(saved)).instances.length, 1);
  for (const part of ['..', '.', 'a/b', 'a\\b', '']) assert.throws(() => f.store.safeDirectory(part), /Invalid data directory/);
});

test('invalid settings and corrupt stored data are rejected without resetting user data', t => {
  const f = fixture(t);
  create(f.store);
  const before = f.store.state();
  for (const setting of [{ memoryMb: 0 }, { memoryMb: 65536 }, { theme: 'unknown' }, { javaPath: 'relative/java' }]) {
    assert.throws(() => f.store.settings(setting));
    assert.deepEqual(f.store.state(), before);
  }
  for (const contents of ['invalid JSON', JSON.stringify({ schema: 99, instances: [] }), JSON.stringify({ ...before, instances: [...before.instances, ...before.instances] })]) {
    fs.writeFileSync(f.file, contents);
    assert.throws(() => new StateStore(f.root));
    assert.equal(fs.readFileSync(f.file, 'utf8'), contents);
  }
});
