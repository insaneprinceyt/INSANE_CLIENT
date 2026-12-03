import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { MinecraftFolder, Version, getPlatform, launch as launchMinecraft } from '@xmcl/core';
import { getGlobalDispatcher, interceptors } from 'undici';
import {
  createDefaultNodeInstallRuntime, createFabricInstallWorkflow, executeInstallManifest,
  getLoaderArtifactListFor, getVersionList, ProgressTrackerMultiple,
  resolveAssetMetadataInstallManifest, resolveAssetObjectInstallFiles,
  resolveLibraryInstallFiles, resolveMinecraftJarInstallFile,
  resolveMinecraftVersionJsonInstallFile, runInstallWorkflow,
} from '@xmcl/installer';
import { ensureJava, validateMemory } from './runtime.mjs';

const VERSION_MANIFEST = 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json';
const SHA1 = /^[a-f0-9]{40}$/i;
const MAX_METADATA = 8 * 1024 * 1024;

// Historical official releases include spaces. Reject filesystem syntax rather
// than narrowing the version list to modern numeric release names.
export function validateVersionId(value, label = 'Minecraft version') {
  if (typeof value !== 'string' || !value || value.length > 180 ||
      /[\x00-\x1f\x7f<>:"/\\|?*]/.test(value) || value === '.' || value === '..' ||
      /[. ]$/.test(value) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(value)) {
    throw new Error(`Invalid ${label}.`);
  }
  return value;
}

function validateInstance(instance) {
  if (!instance || typeof instance.id !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(instance.id)) throw new Error('Invalid instance ID.');
  validateVersionId(instance.minecraft);
  if (!['vanilla', 'fabric'].includes(instance.loader)) throw new Error('Choose a vanilla or Fabric instance.');
  if (instance.loader === 'fabric' && (typeof instance.loaderVersion !== 'string' || !/^\d+\.\d+\.\d+(?:[-+][a-zA-Z0-9.-]+)?$/.test(instance.loaderVersion))) {
    throw new Error('Choose a valid Fabric loader version.');
  }
  if (instance.preset) {
    const parts = (instance.loaderVersion ?? '').split('.').map(Number);
    if (instance.minecraft !== '1.21.11' || instance.loader !== 'fabric' ||
        !(parts[0] > 0 || parts[1] > 19 || (parts[1] === 19 && parts[2] >= 2))) {
      throw new Error('The INSANE CLIENT preset requires Minecraft 1.21.11 and Fabric 0.19.2 or newer.');
    }
  }
}

function identity(instance) {
  return JSON.stringify([instance.id, instance.minecraft, instance.loader, instance.loader === 'fabric' ? instance.loaderVersion : null]);
}

function secureUrl(value) {
  const url = new URL(value);
  // Some historical official metadata predates HTTPS.
  if (url.protocol === 'http:' && ['libraries.minecraft.net', 'resources.download.minecraft.net', 's3.amazonaws.com', 'launchermeta.mojang.com', 'launcher.mojang.com'].includes(url.hostname)) url.protocol = 'https:';
  if (url.protocol !== 'https:' || url.username || url.password) throw new Error('An installation manifest contained an unsafe download URL.');
  return url.href;
}

function relativeFile(value) {
  if (typeof value !== 'string' || !value || value.includes('\\') || value.startsWith('/') ||
      value.split('/').some((part) => !part || part === '.' || part === '..' || /[\x00-\x1f<>:"|?*]/.test(part))) {
    throw new Error('An installation manifest contained an unsafe file path.');
  }
  return value;
}

async function sha1(path) {
  const hash = createHash('sha1');
  for await (const part of createReadStream(path)) hash.update(part);
  return hash.digest('hex');
}

async function readJson(path) {
  const info = await lstat(path);
  if (info.isSymbolicLink() || !info.isFile() || info.size > MAX_METADATA) throw new Error('Invalid installation metadata file.');
  return JSON.parse(await readFile(path, 'utf8'));
}

function profileValid(profile, expectedId, parent) {
  if (profile.id !== expectedId || (profile.inheritsFrom ?? null) !== parent ||
      !Array.isArray(profile.libraries) || profile.libraries.length > 3000 ||
      typeof profile.mainClass !== 'string' || !/^[\w.$]+$/.test(profile.mainClass)) {
    throw new Error('The downloaded game profile does not match the requested version.');
  }
  if (profile.assets) validateVersionId(profile.assets, 'asset index');
  if (profile.assetIndex) validateVersionId(profile.assetIndex.id, 'asset index');
  if (profile.logging?.client?.file?.id) validateVersionId(profile.logging.client.file.id, 'logging configuration');
  for (const library of profile.libraries) {
    if (typeof library.name !== 'string' || library.name.length > 300) throw new Error('Invalid library in game profile.');
    const artifacts = [library.downloads?.artifact, ...Object.values(library.downloads?.classifiers ?? {})].filter(Boolean);
    for (const artifact of artifacts) if (artifact.path) relativeFile(artifact.path);
  }
}

async function mapLimit(items, count, callback) {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(count, items.length) }, async () => {
    while (next < items.length) await callback(items[next++]);
  }));
}

/** Installs official Minecraft resources; game saves/mods stay inside each instance. */
export class GameEngine {
  constructor({ root, emit = () => {}, bundledDir, dependencies = {} }) {
    this.root = resolve(root);
    this.emit = emit;
    this.bundledDir = bundledDir;
    this.folder = new MinecraftFolder(join(this.root, 'minecraft'));
    this.platform = dependencies.platform ?? getPlatform();
    this.dependencies = dependencies;
    this.fetch = async (url, options = {}) => {
      const response = await (dependencies.fetch ?? globalThis.fetch)(secureUrl(url), {
        ...options, signal: options.signal ?? AbortSignal.timeout(45_000),
      });
      if (!response.ok) throw new Error(`Download service returned HTTP ${response.status}. Please retry.`);
      return response;
    };
    this.prepared = new Map();
    this.pending = new Map();
    this.manifest = null;
  }

  progress(instance, message, progress = null) {
    this.emit({ type: 'progress', message, progress, ...(instance ? { instanceId: instance.id } : {}) });
  }

  async officialVersions() {
    if (!this.manifest) {
      const result = await getVersionList({ remote: VERSION_MANIFEST, fetch: this.fetch });
      if (!Array.isArray(result.versions) || result.versions.length > 10_000) throw new Error('Minecraft returned an invalid version list.');
      for (const version of result.versions) {
        validateVersionId(version.id);
        secureUrl(version.url);
        if (!SHA1.test(version.sha1 ?? '')) throw new Error('Minecraft version metadata is missing its verification hash.');
      }
      this.manifest = result.versions;
    }
    return this.manifest;
  }

  async versions() {
    return (await this.officialVersions()).map(({ id, type, releaseTime }) => ({ id, type, releaseTime }));
  }

  async fabricLoaders(version) {
    validateVersionId(version);
    const artifacts = await getLoaderArtifactListFor(version, { fetch: this.fetch });
    if (!Array.isArray(artifacts)) throw new Error('Fabric returned an invalid loader list.');
    return artifacts.map(({ loader }) => ({ version: loader.version, stable: Boolean(loader.stable) }));
  }

  async safeDirectory(path) {
    const rel = relative(this.root, path);
    if (rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) throw new Error('Installation path is outside the launcher directory.');
    await mkdir(this.root, { recursive: true });
    let current = this.root;
    for (const part of ['', ...rel.split(sep).filter(Boolean)]) {
      if (part) current = join(current, part);
      try {
        const info = await lstat(current);
        if (info.isSymbolicLink()) throw new Error('A symbolic link cannot be used as an installation directory.');
        if (!info.isDirectory()) throw new Error('An installation directory is occupied by a file.');
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
        // Independent library downloads share parent directories. Another
        // worker can create this component after lstat; check it again rather
        // than treating EEXIST as an installation failure or trusting a link.
        try { await mkdir(current); } catch (creationError) {
          if (creationError.code !== 'EEXIST') throw creationError;
        }
        const info = await lstat(current);
        if (info.isSymbolicLink() || !info.isDirectory()) throw new Error('An installation directory must be a real directory, not a symbolic link.');
      }
    }
  }

  async safeFile(path, checkedDirectories = new Set()) {
    const directory = dirname(path);
    if (!checkedDirectories.has(directory)) {
      await this.safeDirectory(directory);
      checkedDirectories.add(directory);
    }
    try {
      const info = await lstat(path);
      if (info.isSymbolicLink() || !info.isFile()) throw new Error('An installation file is a symbolic link or an invalid file.');
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }

  async execute(plan, instance, message, start, end) {
    const checkedDirectories = new Set();
    for (const task of plan.tasks) {
      if (task.type === 'files') {
        await mapLimit(task.files, 6, async (file) => {
          await this.safeFile(file.path, checkedDirectories);
          file.urls = file.urls.filter(Boolean).map(secureUrl);
          if (file.size === -1) delete file.size;
          if (file.size !== undefined && (!Number.isSafeInteger(file.size) || file.size < 0 || file.size > 2 * 1024 ** 3)) throw new Error('An installation download has an invalid size.');
        });
      } else if (task.type === 'materialize') {
        for (const operation of task.operations) {
          if (!['write', 'remove'].includes(operation.type)) throw new Error('Unexpected game installation operation.');
          await this.safeFile(operation.path, checkedDirectories);
        }
      } else throw new Error('Unexpected executable step in the game installation.');
    }
    const tracker = new ProgressTrackerMultiple();
    const runtime = this.dependencies.runtime ?? createDefaultNodeInstallRuntime({
      maxConcurrency: 6, tracker,
      // The installer's default transport creates its own direct agent. Use
      // our configured dispatcher so system proxy settings apply to files too.
      dispatcher: getGlobalDispatcher().compose(interceptors.redirect({ maxRedirections: 5 })),
    });
    this.progress(instance, message, start);
    const interval = setInterval(() => {
      if (tracker.total > 0) this.progress(instance, message, Math.min(end, start + (end - start) * tracker.progress / tracker.total));
    }, 400);
    interval.unref?.();
    try {
      await executeInstallManifest(plan, runtime, { attempts: 3, retryBaseDelay: 300, retryMaxDelay: 1500 });
      this.progress(instance, message, end);
    } finally {
      clearInterval(interval);
    }
  }

  installFiles(files, instance, message, start, end) {
    return this.execute({ schemaVersion: 1, tasks: [{ id: 'game-files', type: 'files', files }] }, instance, message, start, end);
  }

  async cached(instance, versionId) {
    try {
      const marker = await readJson(join(this.root, 'instances', instance.id, '.insane-prepared.json'));
      if (marker.schemaVersion !== 1 || marker.identity !== identity(instance) || marker.versionId !== versionId ||
          !SHA1.test(marker.baseHash) || !SHA1.test(marker.profileHash)) return null;
      if (await sha1(this.folder.getVersionJson(instance.minecraft)) !== marker.baseHash ||
          await sha1(this.folder.getVersionJson(versionId)) !== marker.profileHash) return null;
      return marker;
    } catch { return null; }
  }

  async libraryFiles(version, profiles, cache) {
    const metadata = new Map(profiles.flatMap((profile) => profile.libraries).map((library) => [library.name, library]));
    const files = resolveLibraryInstallFiles(version.libraries, this.folder);
    await mapLimit(files, 6, async (file) => {
      const library = version.libraries.find((item) => this.folder.getLibraryByPath(item.download.path) === file.path);
      relativeFile(library.download.path);
      if (file.checksum?.value) return;
      const suppliedHash = metadata.get(library.name)?.sha1 ?? cache?.libraryHashes?.[library.download.path];
      let value = SHA1.test(suppliedHash ?? '') ? suppliedHash.toLowerCase() : null;
      if (!value) {
        // Fabric's loader/intermediary Maven coordinates omit hashes from the
        // profile. Fetch the publisher's sidecar checksum before installation.
        for (const url of file.urls.filter(Boolean)) {
          try {
            const response = await this.fetch(`${secureUrl(url)}.sha1`);
            const text = await response.text();
            const candidate = text.trim().split(/\s+/)[0];
            if (text.length < 1024 && SHA1.test(candidate)) { value = candidate.toLowerCase(); break; }
          } catch { /* Try the official fallback repository. */ }
        }
      }
      if (!value) throw new Error(`Cannot verify library ${library.name}. Check your connection and retry.`);
      file.checksum = { algorithm: 'sha1', value };
      library.download.sha1 = value;
    });
    return files;
  }

  async prepare(instance) {
    validateInstance(instance);
    const key = identity(instance);
    if (this.pending.has(key)) return this.pending.get(key);
    const work = this.prepareInternal(instance);
    this.pending.set(key, work);
    try { return await work; } finally { this.pending.delete(key); }
  }

  async prepareInternal(instance) {
    const supported = (this.platform.name === 'osx' && ['x64', 'arm64'].includes(this.platform.arch)) ||
      (['windows', 'linux'].includes(this.platform.name) && this.platform.arch === 'x64');
    if (!supported) throw new Error('This launcher supports Windows x64, Linux x64, and macOS x64/arm64.');
    const gamePath = join(this.root, 'instances', instance.id);
    await this.safeDirectory(gamePath);
    await this.safeDirectory(this.folder.root);
    const versionId = instance.loader === 'fabric' ? `fabric-loader-${instance.loaderVersion}-${instance.minecraft}` : instance.minecraft;
    validateVersionId(versionId);
    const cache = await this.cached(instance, versionId);
    this.progress(instance, `Preparing Minecraft ${instance.minecraft}`, 0);
    if (!cache) {
      const metadata = (await this.officialVersions()).find((item) => item.id === instance.minecraft);
      if (!metadata) throw new Error(`Unknown official Minecraft version: ${instance.minecraft}`);
      const file = resolveMinecraftVersionJsonInstallFile(metadata, this.folder);
      file.checksum = { algorithm: 'sha1', value: metadata.sha1 };
      file.replace = false;
      await this.installFiles([file], instance, 'Verifying official game profile', 0.01, 0.04);
    }
    const vanilla = await readJson(this.folder.getVersionJson(instance.minecraft));
    profileValid(vanilla, instance.minecraft, null);
    const profiles = [vanilla];
    if (instance.loader === 'fabric') {
      if (!cache) {
        const loaders = await this.fabricLoaders(instance.minecraft);
        if (!loaders.some((loader) => loader.version === instance.loaderVersion)) throw new Error('This Fabric loader is unavailable for the selected Minecraft version.');
        const workflow = createFabricInstallWorkflow({
          minecraft: this.folder, minecraftVersion: instance.minecraft, version: instance.loaderVersion, versionId,
          profileUrls: [`https://meta.fabricmc.net/v2/versions/loader/${encodeURIComponent(instance.minecraft)}/${encodeURIComponent(instance.loaderVersion)}/profile/json`],
        });
        await runInstallWorkflow(workflow, (plan) => this.execute(plan, instance, 'Installing Fabric loader profile', 0.04, 0.08));
      }
      const fabric = await readJson(this.folder.getVersionJson(versionId));
      profileValid(fabric, versionId, instance.minecraft);
      profiles.push(fabric);
    }
    const version = await Version.parse(this.folder, versionId, this.platform);
    if (version.minecraftVersion !== instance.minecraft) throw new Error('The resolved game profile points to a different Minecraft version.');
    const jar = resolveMinecraftJarInstallFile(version);
    if (!jar?.checksum || !SHA1.test(jar.checksum.value)) throw new Error('The selected Minecraft version has no verified client download.');
    this.progress(instance, 'Checking game and library checksums', 0.08);
    const libraries = await this.libraryFiles(version, profiles, cache);
    await this.installFiles([jar, ...libraries], instance, 'Downloading game and libraries', 0.08, 0.4);
    await this.execute(resolveAssetMetadataInstallManifest(version, this.folder), instance, 'Installing asset index and logging configuration', 0.4, 0.43);
    if (version.assetIndex) {
      const index = await readJson(this.folder.getAssetsIndex(version.assets));
      if (!index.objects || typeof index.objects !== 'object') throw new Error('Invalid Minecraft asset index.');
      for (const [name, asset] of Object.entries(index.objects)) {
        relativeFile(name);
        if (!SHA1.test(asset.hash ?? '') || !Number.isSafeInteger(asset.size) || asset.size < 0) throw new Error('Invalid Minecraft asset entry.');
      }
    }
    const assets = await resolveAssetObjectInstallFiles(version, this.folder);
    await this.installFiles(assets, instance, 'Downloading Minecraft assets', 0.43, 0.98);
    const { majorVersion: javaMajor, component } = version.javaVersion;
    if (!Number.isInteger(javaMajor) || javaMajor < 8 || javaMajor > 99) throw new Error('Minecraft specifies an unsupported Java runtime.');
    const marker = {
      schemaVersion: 1, identity: identity(instance), versionId, javaMajor, component,
      baseHash: await sha1(this.folder.getVersionJson(instance.minecraft)),
      profileHash: await sha1(this.folder.getVersionJson(versionId)),
      libraryHashes: Object.fromEntries(version.libraries.map((library) => [library.download.path, library.download.sha1])),
    };
    const markerPath = join(gamePath, '.insane-prepared.json');
    await this.safeFile(markerPath);
    await this.safeFile(`${markerPath}.tmp`);
    await writeFile(`${markerPath}.tmp`, `${JSON.stringify(marker)}\n`, { mode: 0o600 });
    await rename(`${markerPath}.tmp`, markerPath);
    this.prepared.set(instance.id, { identity: identity(instance), version, javaMajor, component });
    this.progress(instance, 'Game files are ready', 1);
    return { versionId, javaMajor };
  }

  async launch(instance, session, settings = {}) {
    validateInstance(instance);
    if (!session || typeof session.name !== 'string' || !/^[a-zA-Z0-9_]{1,16}$/.test(session.name) ||
        typeof session.uuid !== 'string' || !/^[a-f0-9]{32}$|^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(session.uuid) ||
        typeof session.accessToken !== 'string' || !session.accessToken || session.accessToken.length > 16_384 ||
        !['local', 'ely', 'microsoft'].includes(session.type)) throw new Error('Choose a valid account before launching Minecraft.');
    const memory = validateMemory(settings.memoryMb ?? 4096);
    if (this.prepared.get(instance.id)?.identity !== identity(instance)) await this.prepare(instance);
    const prepared = this.prepared.get(instance.id);
    if (this.platform.name === 'osx' && this.platform.arch === 'arm64' &&
        prepared.version.libraries.some((library) => library.isNative) &&
        !prepared.version.libraries.some((library) => /arm64|aarch64/.test(library.name))) {
      throw new Error('This older Minecraft version has no official Apple Silicon natives. Use the macOS x64 launcher with Rosetta and a compatible x64 Java runtime.');
    }
    const javaPath = await (this.dependencies.ensureJava ?? ensureJava)({
      root: this.root, javaMajor: prepared.javaMajor, component: prepared.component,
      javaPath: settings.javaPath, emit: this.emit, instanceId: instance.id,
    });
    const gamePath = join(this.root, 'instances', instance.id);
    await this.safeDirectory(gamePath);
    const nativeRoot = join(gamePath, '.natives', `${prepared.version.id}-${this.platform.name}-${this.platform.arch}`);
    await this.safeDirectory(nativeRoot);
    let yggdrasilAgent;
    if (session.type === 'ely') {
      if (typeof session.javaAgent !== 'string' || !isAbsolute(session.javaAgent) || !(await lstat(session.javaAgent)).isFile()) throw new Error('Ely.by authentication support is missing. Reinstall the launcher.');
      yggdrasilAgent = { jar: session.javaAgent, server: 'https://account.ely.by/api/authlib-injector' };
    }
    this.progress(instance, `Starting Minecraft with Java ${prepared.javaMajor}`, null);
    // Authentication lives only in the process arguments. Never persist or emit
    // the launch options, command line, session, or token.
    return (this.dependencies.launch ?? launchMinecraft)({
      javaPath, gamePath, resourcePath: this.folder.root, version: prepared.version,
      gameProfile: { name: session.name, id: session.uuid.replaceAll('-', '') },
      accessToken: session.accessToken, userType: session.type === 'microsoft' ? 'msa' : 'legacy',
      launcherName: 'insane-client', launcherBrand: '1.0.0', gameName: 'INSANE CLIENT',
      minMemory: Math.min(512, memory), maxMemory: memory, nativeRoot,
      platform: this.platform, yggdrasilAgent,
      extraExecOption: { shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] },
    });
  }
}
