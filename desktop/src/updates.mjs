import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { chmod, lstat, mkdir, mkdtemp, realpath, rename, rm, stat, copyFile } from 'node:fs/promises';
import { once } from 'node:events';
import { execFile, spawn } from 'node:child_process';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const feedUrl = 'https://insane.insanehost.qzz.io/desktop-update.json';
const releases = 'https://github.com/insaneprinceyt/INSANE_CLIENT/releases/download/';
const run = promisify(execFile);
const maxBytes = 512 * 1024 * 1024;

function parts(version) {
  if (typeof version !== 'string' || !/^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(version)) throw new Error('Invalid desktop release version.');
  return version.split('.').map(Number);
}

export function selectUpdate(feed, installed, platform, arch, appImage) {
  const next = parts(feed.version), current = parts(installed);
  const difference = next.findIndex((value, i) => value !== current[i]);
  if (difference < 0 || next[difference] < current[difference]) return null;
  let suffix;
  if (platform === 'win32' && arch === 'x64') suffix = 'win-x64.exe';
  if (platform === 'linux' && arch === 'x64') suffix = appImage ? 'linux-x86_64.AppImage' : 'linux-amd64.deb';
  if (platform === 'darwin' && ['x64', 'arm64'].includes(arch)) suffix = 'mac-' + arch + '.zip';
  if (!suffix) throw new Error('This desktop architecture has no update package.');
  const name = 'INSANE-CLIENT-' + feed.version + '-' + suffix;
  const asset = feed.assets?.[name];
  if (!asset || !/^[a-f0-9]{64}$/.test(asset.sha256) || !Number.isSafeInteger(asset.size) || asset.size <= 0 || asset.size > maxBytes)
    throw new Error('The release is missing a verified installer for this computer.');
  return { version: feed.version, name, size: asset.size, sha256: asset.sha256, url: releases + 'desktop-v' + feed.version + '/' + name };
}

export async function checkUpdate(installed) {
  const response = await fetch(feedUrl, { signal: AbortSignal.timeout(15000), cache: 'no-store' });
  if (!response.ok) throw new Error('Could not check the desktop update feed. Please retry.');
  return selectUpdate(await response.json(), installed, process.platform, process.arch, process.env.APPIMAGE);
}

export async function downloadUpdate(asset, directory, report, fetcher = fetch) {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const staging = await mkdtemp(path.join(directory, 'download-'));
  const file = path.join(staging, asset.name);
  try {
    const response = await fetcher(asset.url, { signal: AbortSignal.timeout(600000) });
    if (!response.ok || !response.body) throw new Error('Could not download the desktop update.');
    const hash = createHash('sha256');
    let bytes = 0;
    const counter = new Transform({ transform(chunk, _encoding, done) {
      bytes += chunk.length;
      if (bytes > asset.size) return done(new Error('Update exceeds its published size.'));
      hash.update(chunk);
      report(bytes / asset.size);
      done(null, chunk);
    } });
    await pipeline(response.body, counter, createWriteStream(file, { flags: 'wx', mode: 0o600 }));
    if (bytes !== asset.size || hash.digest('hex') !== asset.sha256) throw new Error('Update verification failed. Please retry.');
    return file;
  } catch (error) {
    await rm(staging, { recursive: true, force: true });
    throw error;
  }
}

export async function replaceAppImage(image, file) {
  const target = await realpath(image);
  const existing = await stat(target);
  const staging = await mkdtemp(path.join(path.dirname(target), '.insane-update-'));
  try {
    const next = path.join(staging, 'launcher.AppImage');
    await copyFile(file, next);
    await chmod(next, existing.mode & 0o777);
    await rename(next, target);
  } finally { await rm(staging, { recursive: true, force: true }); }
  return target;
}

export async function installUpdate(file, version, { app, shell }) {
  if (process.platform === 'linux' && process.env.APPIMAGE) {
    const image = await replaceAppImage(process.env.APPIMAGE, file);
    app.relaunch({ execPath: image, args: [] });
  } else if (process.platform === 'darwin') {
    const bundle = path.resolve(process.execPath, '../../..');
    if (!bundle.endsWith('.app') || bundle.includes('/AppTranslocation/') || bundle.startsWith('/Volumes/'))
      throw new Error('Move INSANE CLIENT into Applications, open it there, then retry.');
    const folder = await mkdtemp(path.join(path.dirname(bundle), '.insane-update-'));
    try {
      await run('/usr/bin/ditto', ['-x', '-k', file, folder]);
      const fresh = path.join(folder, 'INSANE CLIENT.app');
      if (!(await lstat(fresh)).isDirectory()) throw new Error('Missing app bundle in update.');
      const plist = path.join(fresh, 'Contents/Info.plist');
      const readKey = async key => (await run('/usr/libexec/PlistBuddy', ['-c', 'Print :' + key, plist])).stdout.trim();
      if (await readKey('CFBundleIdentifier') !== 'io.insaneclient.launcher.desktop' || await readKey('CFBundleShortVersionString') !== version)
        throw new Error('Update app identity does not match.');
      await run('/usr/bin/codesign', ['--verify', '--deep', '--strict', fresh]);
      const script = fileURLToPath(new URL('./replace-app.jxa', import.meta.url));
      // osascript cannot read inside an Electron asar archive.
      const nativeScript = path.join(folder, 'replace-app.jxa');
      await copyFile(script, nativeScript);
      await run('/usr/bin/osascript', ['-l', 'JavaScript', nativeScript, bundle, fresh]);
      app.relaunch({ args: [] });
    } finally { await rm(folder, { recursive: true, force: true }); }
  } else if (process.platform === 'win32') {
    const installer = spawn(file, ['--updated', '--force-run'], { detached: true, stdio: 'ignore', shell: false });
    await once(installer, 'spawn');
    installer.unref();
  } else {
    const error = await shell.openPath(file);
    if (error) throw new Error('Your system package installer could not open the update. ' + error);
    return 'Confirm the upgrade in your system package installer, then reopen INSANE CLIENT.';
  }
  app.quit();
  return 'Opening the updated launcher…';
}
