import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, writeFile, rm, readFile, symlink, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createNodeInstallRuntime } from '@xmcl/installer';
import { ensureJava, parseJavaMajor, runtimePlatform, selectOfficialRuntime, validateJavaExecutable, validateMemory } from '../src/runtime.mjs';

const SHA1 = value => createHash('sha1').update(value).digest('hex');
const javaScript = major => Buffer.from(`#!/bin/sh\n[ "$1" = "-version" ] || exit 8\nprintf '%s\\n' 'openjdk version "${major}.0.8"' >&2\n`);
const unixOnly = { skip: process.platform === 'win32' ? 'The executable fixture uses a POSIX script; platform selection is tested separately.' : false };

async function temporary(t) {
  const root = await mkdtemp(path.join(tmpdir(), 'insane-runtime-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

function fixtureRuntime(javaMajor = 21) {
  const java = javaScript(javaMajor);
  const javaPath = process.platform === 'darwin' ? 'jre.bundle/Contents/Home/bin/java' : 'bin/java';
  const javaUrl = `https://piston-data.mojang.com/v1/objects/${SHA1(java)}/java`;
  const manifest = Buffer.from(JSON.stringify({ files: {
    [javaPath]: { type: 'file', executable: true, downloads: { raw: { url: javaUrl, sha1: SHA1(java), size: java.length } } },
  } }));
  const manifestUrl = `https://piston-meta.mojang.com/v1/packages/${SHA1(manifest)}/manifest.json`;
  const target = { version: { name: `${javaMajor}.0.8`, released: '2026-01-01T00:00:00Z' }, manifest: { url: manifestUrl, sha1: SHA1(manifest), size: manifest.length } };
  const contents = new Map([[manifestUrl, manifest], [javaUrl, java]]);
  const index = { [runtimePlatform()]: { 'java-runtime-delta': [target] } };
  return { index, contents, target };
}

function transport(fixture, downloads) {
  return {
    fetcher: async () => new Response(JSON.stringify(fixture.index), { headers: { 'content-type': 'application/json' } }),
    installRuntimeFactory: () => createNodeInstallRuntime({ download: async files => {
      for (const file of files) {
        downloads.push(file);
        assert.equal(file.checksum.algorithm, 'sha1');
        await mkdir(path.dirname(file.path), { recursive: true });
        await writeFile(file.path, fixture.contents.get(file.urls[0]));
      }
    } }),
  };
}

test('Java major detection recognizes supported version output and rejects unrelated text', () => {
  for (const [text, expected] of [
    ['java version "1.8.0_202"\nJava(TM) SE Runtime Environment', 8],
    ['openjdk version "17.0.10" 2024-01-16', 17],
    ['openjdk 21.0.2 2024-01-16\nOpenJDK 64-Bit Server VM', 21],
    ['25.0.5.1-1', 25], ['8u51-cacert462b08', 8], ['16.0.1.9.1_3', 16],
    ['No Java here; machine has 64 bits', null], ['', null], ['latest', null],
  ]) assert.equal(parseJavaMajor(text), expected, text);
});

test('memory allocation is integer, bounded, and preserves OS headroom', () => {
  const ram = 8 * 1024 ** 3;
  assert.equal(validateMemory(4096, ram), 4096);
  assert.equal(validateMemory(512, ram), 512);
  for (const invalid of [0, 511, 8192, 1024.5, '2048', NaN, Infinity]) assert.throws(() => validateMemory(invalid, ram), /Game memory/);
  assert.throws(() => validateMemory(65_537, 128 * 1024 ** 3), /65536/);
});

test('official platform selection supports all shipped architectures without x64 fallback', () => {
  assert.equal(runtimePlatform('win32', 'x64'), 'windows-x64');
  assert.equal(runtimePlatform('linux', 'x64'), 'linux');
  assert.equal(runtimePlatform('darwin', 'x64'), 'mac-os');
  assert.equal(runtimePlatform('darwin', 'arm64'), 'mac-os-arm64');
  assert.throws(() => runtimePlatform('linux', 'arm64'), /unavailable/);
  assert.throws(() => runtimePlatform('win32', 'ia32'), /unavailable/);
});

test('official runtime resolution requires exact major/component and verified official metadata', () => {
  const fixture = fixtureRuntime();
  const index = { linux: { 'java-runtime-delta': [fixture.target] } };
  const options = { javaMajor: 21, component: 'java-runtime-delta', platform: 'linux', arch: 'x64' };
  assert.equal(selectOfficialRuntime(index, options), fixture.target);
  assert.throws(() => selectOfficialRuntime(index, { ...options, javaMajor: 17 }), /does not provide Java 17/);
  assert.throws(() => selectOfficialRuntime(index, { ...options, component: '../../escape' }), /No official runtime/);
  assert.throws(() => selectOfficialRuntime(index, { ...options, platform: 'darwin', arch: 'arm64' }), /does not provide/);
  const unsafe = structuredClone(index);
  unsafe.linux['java-runtime-delta'][0].manifest.url = 'https://untrusted.invalid/java.json';
  assert.throws(() => selectOfficialRuntime(unsafe, options), /unsupported download/);
  unsafe.linux['java-runtime-delta'][0].manifest.sha1 = '';
  assert.throws(() => selectOfficialRuntime(unsafe, options), /metadata is invalid/);
});

test('manual Java validates the real executable, exact major, and paths containing shell punctuation', unixOnly, async t => {
  const root = await temporary(t);
  const executable = path.join(root, 'java with spaces;not-a-command');
  await writeFile(executable, javaScript(21), { mode: 0o755 });
  assert.equal(await validateJavaExecutable(executable, 21), executable);
  assert.equal(await ensureJava({ root, javaMajor: 21, javaPath: executable, fetcher: () => assert.fail('manual selection must not download') }), executable);
  await assert.rejects(validateJavaExecutable(executable, 17), /requires Java 17.*Java 21/);
  await assert.rejects(validateJavaExecutable('java', 21), /absolute path/);
  await assert.rejects(validateJavaExecutable(root, 21), /not executable/);
  const linked = path.join(root, 'system-java');
  await symlink(executable, linked);
  assert.equal(await validateJavaExecutable(linked, 21), executable);
});

test('real official install workflow verifies manifest/files and caches the executable for offline reuse', unixOnly, async t => {
  const root = await temporary(t);
  const fixture = fixtureRuntime();
  const downloads = [];
  const events = [];
  const options = { root, javaMajor: 21, component: 'java-runtime-delta', emit: event => events.push(event), instanceId: 'test-instance', ...transport(fixture, downloads) };
  const executable = await ensureJava(options);
  assert.equal(await validateJavaExecutable(executable, 21), executable);
  assert.equal(downloads.length, 2);
  assert.equal(SHA1(await readFile(path.join(path.dirname(path.dirname(executable)), 'manifest.json'))), fixture.target.manifest.sha1);
  assert.ok(events.some(event => event.progress === 1 && event.instanceId === 'test-instance'));
  const cached = await ensureJava({ ...options, fetcher: () => assert.fail('cached runtime must work offline') });
  assert.equal(cached, executable);
  assert.equal(downloads.length, 2);
});

test('a damaged cached Java executable is replaced by a verified runtime', unixOnly, async t => {
  const root = await temporary(t);
  const fixture = fixtureRuntime();
  const downloads = [];
  const options = { root, javaMajor: 21, ...transport(fixture, downloads) };
  const executable = await ensureJava(options);
  await writeFile(executable, '#!/bin/sh\nexit 9\n');
  assert.equal(await ensureJava(options), executable);
  assert.equal(await validateJavaExecutable(executable, 21), executable);
  assert.equal(downloads.length, 4);
});

test('repairing a cached runtime symlink leaves its external target untouched', unixOnly, async t => {
  const root = await temporary(t);
  const external = await temporary(t);
  const fixture = fixtureRuntime();
  const options = { root, javaMajor: 21, ...transport(fixture, []) };
  const executable = await ensureJava(options);
  const externalFile = path.join(external, 'user-file');
  await writeFile(externalFile, 'unrelated user data');
  await rm(executable);
  await symlink(externalFile, executable);
  assert.equal(await ensureJava(options), executable);
  assert.equal(await readFile(externalFile, 'utf8'), 'unrelated user data');
  assert.equal(await validateJavaExecutable(executable, 21), executable);
  const family = path.join(root, 'runtimes', runtimePlatform(), 'java-runtime-delta-21');
  assert.deepEqual((await readdir(family)).sort(), [fixture.target.manifest.sha1, 'installed.json'].sort());
});

test('cached runtime verification repairs library corruption before starting Java', unixOnly, async t => {
  const root = await temporary(t);
  const fixture = fixtureRuntime();
  const library = Buffer.from('verified runtime library');
  const libraryUrl = `https://piston-data.mojang.com/v1/objects/${SHA1(library)}/library`;
  const manifest = JSON.parse(fixture.contents.get(fixture.target.manifest.url).toString());
  manifest.files['lib/runtime-library'] = { type: 'file', downloads: { raw: { url: libraryUrl, sha1: SHA1(library), size: library.length } } };
  const bytes = Buffer.from(JSON.stringify(manifest));
  fixture.target.manifest = { url: `https://piston-meta.mojang.com/v1/packages/${SHA1(bytes)}/manifest.json`, sha1: SHA1(bytes), size: bytes.length };
  fixture.contents.set(fixture.target.manifest.url, bytes);
  fixture.contents.set(libraryUrl, library);
  const downloads = [];
  const options = { root, javaMajor: 21, ...transport(fixture, downloads) };
  const executable = await ensureJava(options);
  const destination = path.join(root, 'runtimes', runtimePlatform(), 'java-runtime-delta-21', fixture.target.manifest.sha1);
  const libraryPath = path.join(destination, 'lib', 'runtime-library');
  await writeFile(libraryPath, Buffer.alloc(library.length, 0));
  assert.equal(await validateJavaExecutable(executable, 21), executable, 'corruption leaves Java -version working');
  assert.equal(await ensureJava(options), executable);
  assert.deepEqual(await readFile(libraryPath), library);
  assert.equal(downloads.length, 6);
  assert.equal(await ensureJava({ ...options, fetcher: () => assert.fail('repaired runtime must work offline') }), executable);
});

test('corrupt official file downloads are rejected before runtime publication', unixOnly, async t => {
  const root = await temporary(t);
  const fixture = fixtureRuntime();
  const manifestUrl = fixture.target.manifest.url;
  fixture.contents.set(manifestUrl, Buffer.from('{}'));
  await assert.rejects(ensureJava({ root, javaMajor: 21, ...transport(fixture, []) }), /Automatic Java 21 setup failed/);
  const family = path.join(root, 'runtimes', runtimePlatform(), 'java-runtime-delta-21');
  assert.deepEqual(await readdir(family), []);
});

test('runtime installation refuses symlinked managed directories', unixOnly, async t => {
  const root = await temporary(t);
  const external = await temporary(t);
  await symlink(external, path.join(root, 'runtimes'));
  await assert.rejects(ensureJava({ root, javaMajor: 21 }), /not a symbolic link/);
  assert.deepEqual(await readdir(external), []);
});
