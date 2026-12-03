import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { createNodeInstallRuntime } from '@xmcl/installer';
import { launch as launchMinecraft } from '@xmcl/core';
import { GameEngine, validateVersionId } from '../src/engine.mjs';

const digest = (value) => createHash('sha1').update(value).digest('hex');
// A real ZIP containing META-INF/MANIFEST.MF exercises the installer's archive
// validator; the previous truncated end-of-directory fixture was invalid.
const zip = Buffer.from('504b03041400000000007385825d7adf5a201600000016000000140000004d4554412d494e462f4d414e49464553542e4d464d616e69666573742d56657273696f6e3a20312e300a504b010214031400000000007385825d7adf5a2016000000160000001400000000000000000000008001000000004d4554412d494e462f4d414e49464553542e4d46504b0506000000000100010042000000480000000000', 'hex');

async function fixture(t, { fabric = false } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'insane-engine-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const asset = Buffer.from('official fixture asset');
  const index = Buffer.from(JSON.stringify({ objects: { 'sound/test.ogg': { hash: digest(asset), size: asset.length } } }));
  const base = {
    id: '1.21.11', type: 'release', mainClass: 'net.minecraft.client.main.Main',
    javaVersion: { component: 'java-runtime-delta', majorVersion: 21 },
    assets: 'fixture', assetIndex: { id: 'fixture', sha1: digest(index), size: index.length, url: 'https://fixtures.minecraft.net/index.json' },
    downloads: { client: { sha1: digest(zip), size: zip.length, url: 'https://fixtures.minecraft.net/client.jar' } },
    arguments: {
      jvm: ['-Djava.library.path=${natives_directory}', '-cp', '${classpath}'],
      game: ['--username', '${auth_player_name}', '--uuid', '${auth_uuid}', '--accessToken', '${auth_access_token}', '--userType', '${user_type}', '--gameDir', '${game_directory}', '--assetsDir', '${assets_root}'],
    },
    libraries: [{ name: 'example:vanilla:1', downloads: { artifact: { path: 'example/vanilla/1/vanilla-1.jar', sha1: digest(zip), size: zip.length, url: 'https://fixtures.minecraft.net/vanilla.jar' } } }],
  };
  const baseBytes = Buffer.from(JSON.stringify(base));
  const fabricProfile = {
    id: 'fabric-loader-0.19.2-1.21.11', inheritsFrom: '1.21.11',
    mainClass: 'net.fabricmc.loader.impl.launch.knot.KnotClient',
    arguments: { game: [], jvm: [] },
    libraries: [{ name: 'net.fabricmc:fabric-loader:0.19.2', url: 'https://maven.fabricmc.net/' }],
  };
  const version = { id: base.id, type: 'release', releaseTime: '2025-12-09T12:23:30Z', sha1: digest(baseBytes), url: 'https://fixtures.minecraft.net/version.json' };
  const entries = new Map([
    ['https://piston-meta.mojang.com/mc/game/version_manifest_v2.json', JSON.stringify({ latest: { release: base.id }, versions: [version] })],
    [version.url, baseBytes],
    [base.downloads.client.url, zip],
    [base.libraries[0].downloads.artifact.url, zip],
    [base.assetIndex.url, index],
    [`https://resources.download.minecraft.net/${digest(asset).slice(0, 2)}/${digest(asset)}`, asset],
    ['https://meta.fabricmc.net/v2/versions/loader/1.21.11', JSON.stringify([{ loader: { version: '0.19.2', stable: true } }])],
    ['https://meta.fabricmc.net/v2/versions/loader/1.21.11/0.19.2/profile/json', JSON.stringify(fabricProfile)],
    ['https://maven.fabricmc.net/net/fabricmc/fabric-loader/0.19.2/fabric-loader-0.19.2.jar', zip],
    ['https://maven.fabricmc.net/net/fabricmc/fabric-loader/0.19.2/fabric-loader-0.19.2.jar.sha1', digest(zip)],
  ]);
  const downloads = [];
  const requests = [];
  const events = [];
  const runtime = createNodeInstallRuntime({ download: async (files) => {
    for (const file of files) {
      const url = file.urls.find((candidate) => entries.has(candidate));
      if (!url) throw new Error(`Fixture has no download for ${file.urls[0]}`);
      downloads.push(url);
      await mkdir(dirname(file.path), { recursive: true });
      await writeFile(file.path, entries.get(url));
    }
  } });
  const fetch = async (url) => {
    requests.push(String(url));
    const value = entries.get(String(url));
    return new Response(value ?? 'Not found', { status: value === undefined ? 404 : 200 });
  };
  const spawned = [];
  const engine = new GameEngine({ root, emit: (event) => events.push(event), dependencies: {
    fetch, runtime, ensureJava: async () => '/verified/java',
    launch: (options) => launchMinecraft({ ...options, spawn: (command, args, options) => {
      spawned.push({ command, args, options });
      return new EventEmitter();
    } }),
  } });
  const instance = { id: 'test-instance', minecraft: '1.21.11', loader: fabric ? 'fabric' : 'vanilla', loaderVersion: fabric ? '0.19.2' : null, preset: false };
  return { root, engine, instance, entries, events, downloads, requests, spawned, base, version };
}

test('lists official versions and accepts safe historical version IDs with spaces', async (t) => {
  const { engine } = await fixture(t);
  assert.deepEqual(await engine.versions(), [{ id: '1.21.11', type: 'release', releaseTime: '2025-12-09T12:23:30Z' }]);
  assert.equal(validateVersionId('3D Shareware v1.34'), '3D Shareware v1.34');
  for (const id of ['../escape', 'a/b', 'a\\b', 'a:ads', '.', '..', 'NUL', 'abc.', 'abc\n']) assert.throws(() => validateVersionId(id));
});

test('prepares real vanilla manifests and repairs a corrupted cached asset', async (t) => {
  const { engine, root, instance, downloads, requests, events } = await fixture(t);
  assert.deepEqual(await engine.prepare(instance), { versionId: '1.21.11', javaMajor: 21 });
  assert.equal(downloads.length, 5);
  assert.ok(events.some((e) => e.type === 'progress' && e.progress === 1));
  const objectUrl = downloads.find((url) => url.startsWith('https://resources.download.minecraft.net/'));
  const hash = objectUrl.split('/').at(-1);
  const objectPath = join(root, 'minecraft', 'assets', 'objects', hash.slice(0, 2), hash);
  await writeFile(objectPath, 'corrupt');
  const priorRequests = requests.length;
  await engine.prepare(instance);
  assert.equal(requests.length, priorRequests, 'prepared installation repairs without metadata network access');
  assert.equal(downloads.filter((url) => url === objectUrl).length, 2);
  assert.equal((await readFile(objectPath)).toString(), 'official fixture asset');
});

test('Fabric installs its profile AND loader libraries with checksums', async (t) => {
  const { engine, instance, downloads, root } = await fixture(t, { fabric: true });
  assert.deepEqual(await engine.fabricLoaders('1.21.11'), [{ version: '0.19.2', stable: true }]);
  const prepared = await engine.prepare(instance);
  assert.equal(prepared.versionId, 'fabric-loader-0.19.2-1.21.11');
  assert.ok(downloads.some((url) => url.endsWith('/fabric-loader-0.19.2.jar')));
  assert.deepEqual(await readFile(join(root, 'minecraft', 'libraries', 'net/fabricmc/fabric-loader/0.19.2/fabric-loader-0.19.2.jar')), zip);
});

test('launch uses isolated game folder, shared assets, exact memory and shell:false without token events', async (t) => {
  const { engine, instance, root, spawned, events, downloads } = await fixture(t);
  await engine.prepare(instance);
  const count = downloads.length;
  const mods = join(root, 'instances', instance.id, 'mods');
  await mkdir(mods);
  await writeFile(join(mods, 'installed-after-preparation.jar'), zip);
  const token = 'secret-access-token-for-test';
  const process = await engine.launch(instance, { name: 'Player', uuid: '123456781234123412341234567890ab', accessToken: token, type: 'microsoft', userType: 'msa' }, { memoryMb: 2048, javaPath: '' });
  assert.ok(process instanceof EventEmitter);
  assert.equal(downloads.length, count, 'launch reuses the just-prepared installation');
  assert.deepEqual(await readFile(join(mods, 'installed-after-preparation.jar')), zip, 'launch preserves mods installed after preparation');
  assert.equal(spawned[0].command, '/verified/java');
  assert.equal(spawned[0].options.shell, false);
  assert.equal(spawned[0].options.cwd, join(root, 'instances', instance.id));
  assert.ok(spawned[0].args.includes('-Xmx2048M'));
  assert.ok(spawned[0].args.includes(join(root, 'minecraft', 'assets')));
  assert.ok(spawned[0].args.includes(token));
  assert.ok(spawned[0].args.includes('msa'));
  assert.equal(JSON.stringify(events).includes(token), false);
});

test('rejects traversal, unsafe symlink destinations, incompatible presets and unknown releases', async (t) => {
  const { engine, instance, root } = await fixture(t);
  await assert.rejects(engine.prepare({ ...instance, id: '../escape' }), /instance/i);
  await assert.rejects(engine.prepare({ ...instance, preset: true }), /preset/i);
  await assert.rejects(engine.prepare({ ...instance, minecraft: 'made-up-release' }), /official|unknown/i);
  await mkdir(join(root, 'instances'), { recursive: true });
  const linked = { ...instance, id: 'linked-instance' };
  await symlink(tmpdir(), join(root, 'instances', linked.id), 'dir');
  await assert.rejects(engine.prepare(linked), /symbolic|symlink/i);
});

test('a checksum mismatch fails preparation and never creates a ready marker', async (t) => {
  const { engine, root, instance, entries, version } = await fixture(t);
  entries.set(version.url, JSON.stringify({ id: 'attacker' }));
  await assert.rejects(engine.prepare(instance));
  await assert.rejects(readFile(join(root, 'instances', instance.id, '.insane-prepared.json')), { code: 'ENOENT' });
});
