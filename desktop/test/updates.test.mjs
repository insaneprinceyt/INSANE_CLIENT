import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, readdir, writeFile, mkdir, chmod, stat, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { downloadUpdate, selectUpdate, replaceAppImage } from '../src/updates.mjs';

const bytes = Buffer.from('launcher update fixture');
const sha256 = createHash('sha256').update(bytes).digest('hex');
const version = '1.10.0';
const target = suffix => 'INSANE-CLIENT-' + version + '-' + suffix;
const feed = { version, assets: {} };
for (const suffix of ['win-x64.exe', 'linux-x86_64.AppImage', 'linux-amd64.deb', 'mac-arm64.zip', 'mac-x64.zip'])
  feed.assets[target(suffix)] = { size: bytes.length, sha256 };

async function temp(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'insane-updater-'));
  t.after(() => rm(dir, { recursive: true, force: true })); return dir;
}

test('select a newer desktop release for the installed format and architecture', () => {
  for (const [platform, arch, image, suffix] of [['win32','x64',false,'win-x64.exe'], ['linux','x64',true,'linux-x86_64.AppImage'],
    ['linux','x64',false,'linux-amd64.deb'], ['darwin','arm64',false,'mac-arm64.zip'], ['darwin','x64',false,'mac-x64.zip']]) {
    const update = selectUpdate(feed, '1.9.2', platform, arch, image);
    assert.equal(update.name, target(suffix)); assert.ok(update.url.endsWith('/desktop-v1.10.0/' + update.name));
  }
  assert.equal(selectUpdate(feed, '2.0.0', 'linux', 'x64'), null);
  assert.equal(selectUpdate(feed, '1.10.0', 'linux', 'x64'), null);
  assert.throws(() => selectUpdate({ version, assets: {} }, '1.0.1', 'linux', 'x64'));
  assert.throws(() => selectUpdate(feed, '1.0.1', 'win32', 'arm64'));
});

test('keep only a complete, verified download', async t => {
  const dir = await temp(t);
  const asset = selectUpdate(feed, '1.0.0', 'linux', 'x64', true);
  const fetcher = data => async () => new Response(data);
  for (const bad of [Buffer.alloc(bytes.length), bytes.subarray(0, 2), Buffer.alloc(bytes.length + 1)]) {
    await assert.rejects(downloadUpdate(asset, dir, () => {}, fetcher(bad)));
    assert.deepEqual(await readdir(dir), []);
  }
  const staged = await downloadUpdate(asset, dir, () => {}, fetcher(bytes));
  assert.deepEqual(await readFile(staged), bytes);
});

test('AppImage replaces the same file and leaves existing profile files intact', { skip: process.platform !== 'linux' }, async t => {
  const dir = await temp(t), old = path.join(dir, 'launcher'), next = path.join(dir, 'new'), world = path.join(dir, 'My world');
  await writeFile(world, 'existing world'); await writeFile(old, 'old'); await chmod(old, 0o755); await writeFile(next, bytes);
  await replaceAppImage(old, next);
  assert.deepEqual(await readFile(old), bytes); assert.equal((await stat(old)).mode & 0o777, 0o755);
  assert.equal(await readFile(world, 'utf8'), 'existing world');
});

test('macOS native bundle replacement keeps the installed path', { skip: process.platform !== 'darwin' }, async t => {
  const dir = await temp(t), old = path.join(dir, 'Existing.app'), fresh = path.join(dir, 'Incoming.app');
  for (const [bundle, value] of [[old, 'before'], [fresh, 'after']]) {
    await mkdir(bundle); await writeFile(path.join(bundle, 'marker'), value);
  }
  const tool = path.join(dir, 'replace-app');
  execFileSync('/usr/bin/clang', [fileURLToPath(new URL('../native/replace-app.c', import.meta.url)), '-o', tool]);
  execFileSync(tool, [old, fresh]);
  assert.equal(await readFile(path.join(fresh, 'marker'), 'utf8'), 'before');
  assert.equal(await readFile(path.join(old, 'marker'), 'utf8'), 'after');
});
