import { createHash } from 'node:crypto';
import { constants, createReadStream } from 'node:fs';
import { access, lstat, mkdir, mkdtemp, readFile, readlink, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { totalmem } from 'node:os';
import path from 'node:path';
import { getGlobalDispatcher, interceptors } from 'undici';
import {
  DEFAULT_RUNTIME_ALL_URL,
  ProgressTrackerMultiple,
  createDefaultNodeInstallRuntime,
  createJavaRuntimeInstallWorkflow,
  createJavaRuntimeManifestInstallWorkflow,
  executeInstallManifest,
  runInstallWorkflow,
} from '@xmcl/installer';

const runFile = promisify(execFile);
const COMPONENTS = new Map([[8, 'jre-legacy'], [16, 'java-runtime-alpha'], [17, 'java-runtime-gamma'], [21, 'java-runtime-delta'], [25, 'java-runtime-epsilon']]);
const OFFICIAL_HOSTS = new Set(['launchermeta.mojang.com', 'launcher.mojang.com', 'piston-meta.mojang.com', 'piston-data.mojang.com']);
const SHA1 = /^[a-f0-9]{40}$/i;
const installations = new Map();

/** Read both Java's -version output and Mojang's runtime version names. */
export function parseJavaMajor(value) {
  if (typeof value !== 'string') return null;
  const match = value.match(/(?:openjdk|java)\s+(?:version\s+)?["']?((?:1\.)?\d+(?:[^\s"']*))/i)
    ?? value.trim().match(/^((?:1\.)?\d+(?:[.u+_-][^\s]*)?)$/);
  if (!match) return null;
  const parts = match[1].split('.');
  const major = Number.parseInt(parts[0] === '1' ? parts[1] : parts[0], 10);
  return Number.isSafeInteger(major) && major >= 2 && major <= 99 ? major : null;
}

export function validateMemory(memoryMb, availableBytes = totalmem()) {
  const limit = Math.min(65_536, Math.floor(availableBytes / 1_048_576 * 0.85));
  if (!Number.isSafeInteger(memoryMb) || memoryMb < 512 || memoryMb > limit) {
    throw new Error(`Game memory must be a whole number between 512 and ${Math.max(0, limit)} MB (at most 85% of this computer's RAM).`);
  }
  return memoryMb;
}

/** Follow a manually selected system Java symlink, but never invoke a shell. */
export async function validateJavaExecutable(executable, requiredMajor) {
  assertMajor(requiredMajor);
  if (typeof executable !== 'string' || !path.isAbsolute(executable) || executable.includes('\0')) {
    throw new Error(`Select an absolute path to a Java ${requiredMajor} executable in Settings.`);
  }
  let resolved;
  try {
    resolved = await realpath(executable);
    if (!(await stat(resolved)).isFile()) throw new Error('not a file');
    await access(resolved, process.platform === 'win32' ? constants.F_OK : constants.X_OK);
  } catch {
    throw new Error(`The selected Java executable is missing or not executable. Choose Java ${requiredMajor} in Settings.`);
  }
  let output;
  try {
    const result = await runFile(resolved, ['-version'], {
      shell: false,
      timeout: 10_000,
      maxBuffer: 65_536,
      windowsHide: true,
      encoding: 'utf8',
    });
    output = `${result.stdout}\n${result.stderr}`;
  } catch {
    throw new Error(`The selected Java executable could not run. Choose a working Java ${requiredMajor} executable in Settings.`);
  }
  const actualMajor = parseJavaMajor(output);
  if (actualMajor !== requiredMajor) {
    throw new Error(`This Minecraft version requires Java ${requiredMajor}; the selected executable reports ${actualMajor ? `Java ${actualMajor}` : 'an unrecognized version'}. Choose the matching Java version in Settings.`);
  }
  return resolved;
}

export function runtimePlatform(platform = process.platform, arch = process.arch) {
  if (platform === 'win32' && arch === 'x64') return 'windows-x64';
  if (platform === 'linux' && arch === 'x64') return 'linux';
  if (platform === 'darwin' && arch === 'x64') return 'mac-os';
  if (platform === 'darwin' && arch === 'arm64') return 'mac-os-arm64';
  throw new Error(`Automatic Java installation is unavailable for ${platform}/${arch}. Select the required Java executable in Settings.`);
}

function assertMajor(major) {
  if (!Number.isSafeInteger(major) || major < 8 || major > 99) throw new Error('The Minecraft profile specifies an invalid Java major version.');
}

function resolveComponent(component, major) {
  const result = component || COMPONENTS.get(major);
  if (typeof result !== 'string' || !/^(?:jre-legacy|java-runtime-[a-z0-9-]{1,40})$/.test(result)) {
    throw new Error(`No official runtime component is known for Java ${major}. Select Java ${major} in Settings.`);
  }
  return result;
}

function checkOfficialUrl(value) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || !OFFICIAL_HOSTS.has(url.hostname) || url.username || url.password || url.port) {
    throw new Error('The official Java manifest contains an unsupported download location.');
  }
}

export function selectOfficialRuntime(index, { javaMajor, component, platform = process.platform, arch = process.arch }) {
  assertMajor(javaMajor);
  const family = resolveComponent(component, javaMajor);
  const key = runtimePlatform(platform, arch);
  const candidates = index?.[key]?.[family];
  const selected = Array.isArray(candidates) ? candidates.find(candidate => parseJavaMajor(candidate?.version?.name) === javaMajor) : undefined;
  if (!selected) {
    throw new Error(`Mojang does not provide Java ${javaMajor} (${family}) for ${platform}/${arch}. Install Java ${javaMajor} for this architecture and select its executable in Settings.`);
  }
  if (!SHA1.test(selected.manifest?.sha1 ?? '') || !Number.isSafeInteger(selected.manifest?.size) || selected.manifest.size < 1 || selected.manifest.size > 4_194_304) {
    throw new Error('The official Java runtime manifest metadata is invalid.');
  }
  checkOfficialUrl(selected.manifest.url);
  return selected;
}

async function fetchRuntimeIndex(fetcher) {
  const response = await fetcher(DEFAULT_RUNTIME_ALL_URL, { signal: AbortSignal.timeout(30_000), redirect: 'error' });
  if (!response.ok) throw new Error(`Official Java runtime discovery failed (HTTP ${response.status}).`);
  if (Number(response.headers.get('content-length')) > 1_048_576) throw new Error('The Java runtime index is unexpectedly large.');
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > 1_048_576) throw new Error('The Java runtime index is unexpectedly large.');
    chunks.push(Buffer.from(chunk));
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

async function directoryWithoutLinks(parent, name) {
  const destination = path.join(parent, name);
  await mkdir(destination, { recursive: true });
  const info = await lstat(destination);
  if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('The Java runtime directory must be a real directory, not a symbolic link.');
  return destination;
}

function executableRelative(platform) {
  if (platform === 'darwin') return path.join('jre.bundle', 'Contents', 'Home', 'bin', 'java');
  return path.join('bin', platform === 'win32' ? 'java.exe' : 'java');
}

function within(root, candidate) {
  const relative = path.relative(root, candidate);
  return relative !== '' && relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

async function verifyCachedSnapshot(destination, manifestHash) {
  const manifestPath = path.join(destination, 'manifest.json');
  const manifestInfo = await lstat(manifestPath);
  if (!manifestInfo.isFile() || manifestInfo.size > 4_194_304) throw new Error('Invalid cached Java manifest.');
  const manifest = await readFile(manifestPath);
  if (createHash('sha1').update(manifest).digest('hex') !== manifestHash.toLowerCase()) throw new Error('Cached Java manifest checksum mismatch.');
  const workflow = createJavaRuntimeManifestInstallWorkflow(JSON.parse(manifest.toString('utf8')), destination);
  const { plan } = await workflow.next();
  validateJavaPlan(plan, destination);
  for (const task of plan.tasks) {
    if (task.type === 'files') {
      // Hash every runtime file, including libraries that Java -version does not
      // load. Never execute a modified cached binary to test its version.
      for (const file of task.files) {
        const info = await lstat(file.path);
        const resolved = await realpath(file.path);
        if (!info.isFile() || info.size !== file.size || !within(destination, resolved)) throw new Error('Invalid cached Java file.');
        const hash = createHash('sha1');
        for await (const chunk of createReadStream(resolved)) hash.update(chunk);
        if (hash.digest('hex') !== file.checksum.value.toLowerCase()) throw new Error('Cached Java file checksum mismatch.');
      }
    } else {
      for (const operation of task.operations) {
        const info = await lstat(operation.path);
        if (!within(destination, await realpath(operation.path))) throw new Error('A cached Java path points outside its runtime.');
        if (operation.type === 'ensure-directory' && (!info.isDirectory() || info.isSymbolicLink())) throw new Error('Invalid cached Java directory.');
        if (operation.type === 'chmod' && process.platform !== 'win32') await access(operation.path, constants.X_OK);
        if (operation.type === 'symlink') {
          if (!info.isSymbolicLink() || path.resolve(path.dirname(operation.path), await readlink(operation.path)) !== path.resolve(path.dirname(operation.path), operation.target)) {
            throw new Error('Invalid cached Java symbolic link.');
          }
        }
      }
    }
  }
}

async function cachedRuntime(familyRoot, major, platform) {
  try {
    const markerPath = path.join(familyRoot, 'installed.json');
    if ((await lstat(markerPath)).isSymbolicLink()) return undefined;
    const marker = JSON.parse(await readFile(markerPath, 'utf8'));
    if (marker.javaMajor !== major || !SHA1.test(marker.sha1 ?? '')) return undefined;
    const destination = path.join(familyRoot, marker.sha1);
    if ((await lstat(destination)).isSymbolicLink()) return undefined;
    await verifyCachedSnapshot(destination, marker.sha1);
    const executable = await realpath(path.join(destination, executableRelative(platform)));
    if (!within(destination, executable)) return undefined;
    return await validateJavaExecutable(executable, major);
  } catch {
    return undefined;
  }
}

function validateJavaPlan(plan, destination) {
  let size = 0;
  for (const task of plan.tasks) {
    if (task.type === 'files') {
      if (task.files.length > 20_000) throw new Error('The Java runtime contains too many files.');
      for (const file of task.files) {
        if (!within(destination, file.path) || file.checksum?.algorithm !== 'sha1' || !SHA1.test(file.checksum.value)) {
          throw new Error('The Java runtime contains an invalid file or checksum.');
        }
        if (!Number.isSafeInteger(file.size) || file.size < 0) throw new Error('The Java runtime contains an invalid file size.');
        size += file.size;
        for (const url of file.urls) checkOfficialUrl(url);
      }
    } else if (task.type !== 'materialize') {
      throw new Error('The Java runtime requested an unsupported installation action.');
    }
  }
  if (size > 1_610_612_736) throw new Error('The Java runtime download is unexpectedly large.');
}

/**
 * Use explicit Java when configured; otherwise install Mojang's verified runtime.
 * Optional transport/runtime collaborators allow integration tests to exercise this
 * same install flow without downloading an entire JVM on every test run.
 */
export async function ensureJava({ root, javaMajor, component, javaPath, emit = () => {}, instanceId, fetcher = globalThis.fetch, installRuntimeFactory = createDefaultNodeInstallRuntime }) {
  assertMajor(javaMajor);
  if (javaPath) return validateJavaExecutable(javaPath, javaMajor);
  const family = resolveComponent(component, javaMajor);
  const platformKey = runtimePlatform();
  if (typeof root !== 'string' || !path.isAbsolute(root)) throw new Error('The launcher data directory must be an absolute path.');
  await mkdir(root, { recursive: true });
  const canonicalRoot = await realpath(root);
  const runtimeRoot = await directoryWithoutLinks(canonicalRoot, 'runtimes');
  const platformRoot = await directoryWithoutLinks(runtimeRoot, platformKey);
  const familyRoot = await directoryWithoutLinks(platformRoot, `${family}-${javaMajor}`);
  const cached = await cachedRuntime(familyRoot, javaMajor, process.platform);
  if (cached) return cached;
  if (installations.has(familyRoot)) return installations.get(familyRoot);

  const promise = (async () => {
    let temporary;
    let timer;
    try {
      emit({ type: 'progress', message: `Finding official Java ${javaMajor}…`, progress: null, instanceId });
      const index = await fetchRuntimeIndex(fetcher);
      const target = selectOfficialRuntime(index, { javaMajor, component: family });
      const destination = path.join(familyRoot, target.manifest.sha1.toLowerCase());
      // Install in a newly created directory so stale or external symlinks can
      // never redirect runtime writes. A complete runtime is published atomically.
      temporary = await mkdtemp(path.join(familyRoot, '.install-'));
      const tracker = new ProgressTrackerMultiple();
      const runtime = installRuntimeFactory({
        tracker,
        maxConcurrency: 6,
        dispatcher: getGlobalDispatcher().compose(interceptors.redirect({ maxRedirections: 5 })),
      });
      const workflow = createJavaRuntimeInstallWorkflow({ target, destination: temporary });
      timer = setInterval(() => {
        emit({ type: 'progress', message: `Installing official Java ${javaMajor}…`, progress: tracker.total > 0 ? Math.min(1, tracker.progress / tracker.total) : null, instanceId });
      }, 400);
      timer.unref?.();
      await runInstallWorkflow(workflow, async plan => {
        validateJavaPlan(plan, temporary);
        await executeInstallManifest(plan, runtime, { attempts: 3 });
      });
      const executable = path.join(temporary, executableRelative(process.platform));
      const resolved = await validateJavaExecutable(executable, javaMajor);
      if (!within(temporary, resolved)) throw new Error('The installed Java executable points outside its runtime.');
      const existing = await lstat(destination).catch(error => {
        if (error.code !== 'ENOENT') throw error;
        return undefined;
      });
      if (existing) {
        if (!existing.isDirectory() || existing.isSymbolicLink()) throw new Error('The cached Java runtime is not a real directory.');
        // Keep the damaged managed snapshot until the fully verified replacement
        // is published. If publication fails, restore the previous directory.
        const backup = await mkdtemp(path.join(familyRoot, '.replaced-'));
        const previous = path.join(backup, 'runtime');
        await rename(destination, previous);
        try {
          await rename(temporary, destination);
        } catch (error) {
          await rename(previous, destination);
          await rm(backup, { recursive: true, force: true });
          throw error;
        }
        temporary = undefined;
        await rm(backup, { recursive: true, force: true }).catch(() => {});
      } else {
        await rename(temporary, destination);
        temporary = undefined;
      }
      const marker = path.join(familyRoot, `.installed-${process.pid}-${Date.now()}.json`);
      await writeFile(marker, JSON.stringify({ javaMajor, sha1: target.manifest.sha1.toLowerCase() }), { flag: 'wx', mode: 0o600 });
      await rename(marker, path.join(familyRoot, 'installed.json'));
      emit({ type: 'progress', message: `Java ${javaMajor} is ready.`, progress: 1, instanceId });
      return await validateJavaExecutable(path.join(destination, executableRelative(process.platform)), javaMajor);
    } catch (error) {
      throw new Error(`Automatic Java ${javaMajor} setup failed: ${error.message} You can select a compatible Java ${javaMajor} executable in Settings.`, { cause: error });
    } finally {
      if (timer) clearInterval(timer);
      if (temporary) await rm(temporary, { recursive: true, force: true }).catch(() => {});
    }
  })();
  installations.set(familyRoot, promise);
  try {
    return await promise;
  } finally {
    installations.delete(familyRoot);
  }
}
