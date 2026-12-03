import * as fs from 'node:fs/promises';
import { constants, createReadStream } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { inflateRawSync } from 'node:zlib';

const API = 'https://api.modrinth.com/v2';
const DIRECTORIES = { mod: 'mods', resourcepack: 'resourcepacks', shader: 'shaderpacks' };
const MAX_METADATA = 8 * 1024 * 1024;
const MAX_FILE = 512 * 1024 * 1024;
const MAX_MANIFEST = 256 * 1024;
const WORLD_HOST = '2AIZDfYo';
const PRESET = Object.freeze({
  filename: 'INSANE-CLIENT-1.1.2.jar', size: 36634427,
  hash: '171ff34b58cc81c13d334ff4204c5f8472cb895af53397e3811b605feea08549',
  algorithm: 'sha256', modId: 'pyesclient', version: '1.1.2', kind: 'mod',
});
const FABRIC_API = Object.freeze({
  filename: 'fabric-api-0.141.6+1.21.11.jar', size: 2426039,
  hash: '852d3682c4f353fd0ca86546af8578513e8bcf628377fa9d49c556bc59c5024c69ab56c92fc6dfba11fed19e4316a3f5636e7e07fd3d96f7043b531aef59b637',
  algorithm: 'sha512', modId: 'fabric-api', version: '0.141.6+1.21.11', kind: 'mod',
  url: 'https://cdn.modrinth.com/data/P7dR8mSH/versions/6qAuTtLR/fabric-api-0.141.6%2B1.21.11.jar',
});

function identifier(value, label = 'identifier') {
  if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/.test(value)) {
    throw new Error(`Invalid ${label}.`);
  }
  return value;
}

function gameVersion(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/.test(value)) {
    throw new Error('Choose a valid Minecraft version.');
  }
  return value;
}

function contentKind(kind) {
  if (!Object.hasOwn(DIRECTORIES, kind)) throw new Error('Unknown content kind.');
  return kind;
}

function filename(name, kind, allowDisabled = false) {
  if (typeof name !== 'string' || name.length > 180 || !name.length || name.startsWith('.')
      || /[\x00-\x1f\x7f<>:"/\\|?*]/.test(name) || /[ .]$/.test(name)
      || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name)) {
    throw new Error('Unsafe content filename.');
  }
  const normal = allowDisabled && name.endsWith('.disabled') ? name.slice(0, -9) : name;
  const extension = kind === 'mod' ? '.jar' : '.zip';
  if (!normal.toLowerCase().endsWith(extension)) throw new Error(`Choose a ${extension} file.`);
  return name;
}

function validateInstance(instance) {
  if (!instance || typeof instance !== 'object') throw new Error('Choose an instance first.');
  identifier(instance.id, 'instance ID');
  gameVersion(instance.minecraft);
  if (!['fabric', 'vanilla'].includes(instance.loader)) throw new Error('Unsupported instance loader.');
  return instance;
}

function stableVersion(version, build = false) {
  const pattern = build
    ? /^(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})(?:\+[A-Za-z0-9._-]{1,100})?$/
    : /^(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})$/;
  return typeof version === 'string' ? version.match(pattern)?.slice(1, 4).map(Number) : undefined;
}

function compareVersions(left, right) {
  for (let i = 0; i < 3; i++) if (left[i] !== right[i]) return left[i] - right[i];
  return 0;
}

function secureWorldHost(version) {
  const parsed = stableVersion(version, true);
  return parsed && compareVersions(parsed, [0, 5, 0]) >= 0;
}

async function statOrNull(target) {
  try { return await fs.lstat(target); } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

// Walk every component rather than allowing recursive mkdir to follow a linked ancestor.
async function safeDirectory(target, create = false) {
  const absolute = path.resolve(target);
  const parsed = path.parse(absolute);
  let current = parsed.root;
  for (const segment of absolute.slice(parsed.root.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, segment);
    let stat = await statOrNull(current);
    if (!stat && create) {
      try { await fs.mkdir(current); } catch (error) { if (error.code !== 'EEXIST') throw error; }
      stat = await statOrNull(current);
    }
    if (!stat) return false;
    if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error('Linked or invalid content folders are not supported.');
  }
  return true;
}

async function safeFile(target, limit = MAX_FILE) {
  const stat = await fs.lstat(target);
  if (stat.isSymbolicLink() || !stat.isFile()) throw new Error('Linked or invalid content files are not supported.');
  if (stat.size <= 0 || stat.size > limit) throw new Error('Content file is empty or exceeds the size limit.');
  return stat;
}

async function hashFile(target, algorithm, limit = MAX_FILE) {
  await safeFile(target, limit);
  const hash = createHash(algorithm);
  let count = 0;
  for await (const chunk of createReadStream(target, { flags: constants.O_RDONLY | (constants.O_NOFOLLOW || 0) })) {
    count += chunk.length;
    if (count > limit) throw new Error('Content file exceeds the size limit.');
    hash.update(chunk);
  }
  return hash.digest('hex');
}

// Read only the central directory and bounded manifest. Never extract or execute a JAR.
async function inspectArchive(target) {
  const stat = await safeFile(target);
  const handle = await fs.open(target, constants.O_RDONLY | (constants.O_NOFOLLOW || 0));
  try {
    const read = async (length, offset) => {
      if (length < 0 || offset < 0 || offset + length > stat.size) throw new Error('Invalid ZIP archive.');
      const bytes = Buffer.alloc(length);
      const { bytesRead } = await handle.read(bytes, 0, length, offset);
      if (bytesRead !== length) throw new Error('Incomplete ZIP archive.');
      return bytes;
    };
    const tailSize = Math.min(stat.size, 65557);
    const tail = await read(tailSize, stat.size - tailSize);
    let eocd = -1;
    for (let i = tail.length - 22; i >= 0; i--) {
      if (tail.readUInt32LE(i) === 0x06054b50 && i + 22 + tail.readUInt16LE(i + 20) === tail.length) {
        eocd = i; break;
      }
    }
    if (eocd < 0 || tail.readUInt16LE(eocd + 4) !== 0 || tail.readUInt16LE(eocd + 6) !== 0) {
      throw new Error('Invalid or unsupported ZIP archive.');
    }
    const count = tail.readUInt16LE(eocd + 10);
    const centralSize = tail.readUInt32LE(eocd + 12);
    const centralOffset = tail.readUInt32LE(eocd + 16);
    if (count === 65535 || centralSize > 16 * 1024 * 1024 || centralOffset + centralSize > stat.size - tailSize + eocd) {
      throw new Error('Unsupported or oversized ZIP directory.');
    }
    const central = await read(centralSize, centralOffset);
    const names = new Set();
    let manifestEntry;
    let offset = 0;
    for (let i = 0; i < count; i++) {
      if (offset + 46 > central.length || central.readUInt32LE(offset) !== 0x02014b50) throw new Error('Invalid ZIP directory.');
      const nameSize = central.readUInt16LE(offset + 28);
      const rowSize = 46 + nameSize + central.readUInt16LE(offset + 30) + central.readUInt16LE(offset + 32);
      if (offset + rowSize > central.length) throw new Error('Invalid ZIP entry.');
      const name = central.subarray(offset + 46, offset + 46 + nameSize).toString('utf8');
      if (names.has(name)) throw new Error('Duplicate ZIP entries are not supported.');
      names.add(name);
      if (name === 'fabric.mod.json') {
        manifestEntry = {
          flags: central.readUInt16LE(offset + 8), method: central.readUInt16LE(offset + 10),
          packed: central.readUInt32LE(offset + 20), size: central.readUInt32LE(offset + 24),
          offset: central.readUInt32LE(offset + 42),
        };
      }
      offset += rowSize;
    }
    if (offset !== central.length) throw new Error('Invalid ZIP directory size.');
    if (!manifestEntry) return { manifest: null, names };
    const entry = manifestEntry;
    if (entry.flags & 1 || ![0, 8].includes(entry.method) || entry.size > MAX_MANIFEST || entry.packed > MAX_MANIFEST) {
      throw new Error('Invalid or oversized Fabric manifest.');
    }
    const local = await read(30, entry.offset);
    if (local.readUInt32LE(0) !== 0x04034b50) throw new Error('Invalid Fabric manifest entry.');
    const payload = await read(entry.packed, entry.offset + 30 + local.readUInt16LE(26) + local.readUInt16LE(28));
    const bytes = entry.method === 8 ? inflateRawSync(payload, { maxOutputLength: MAX_MANIFEST }) : payload;
    if (bytes.length !== entry.size) throw new Error('Invalid Fabric manifest length.');
    let manifest;
    try { manifest = JSON.parse(bytes.toString('utf8')); } catch { throw new Error('Invalid Fabric mod manifest.'); }
    if (!manifest || Array.isArray(manifest) || typeof manifest !== 'object'
        || typeof manifest.id !== 'string' || typeof manifest.version !== 'string') throw new Error('Invalid Fabric mod identity.');
    return { manifest, names };
  } finally { await handle.close(); }
}

function compatible(version, instance, kind) {
  return version && Array.isArray(version.game_versions) && version.game_versions.includes(instance.minecraft)
    && Array.isArray(version.loaders) && (kind !== 'mod' || instance.loader === 'fabric' && version.loaders.includes('fabric'))
    && (!version.status || ['listed', 'archived'].includes(version.status));
}

function selectArtifact(version, kind) {
  identifier(version.id, 'version ID');
  identifier(version.project_id, 'project ID');
  const extension = kind === 'mod' ? '.jar' : '.zip';
  const candidates = Array.isArray(version.files) ? version.files.filter(file => typeof file.filename === 'string' && file.filename.toLowerCase().endsWith(extension)) : [];
  const primary = candidates.filter(file => file.primary === true);
  const file = primary.length === 1 ? primary[0] : primary.length === 0 && candidates.length === 1 ? candidates[0] : null;
  if (!file) throw new Error('This release has no unambiguous downloadable content file.');
  filename(file.filename, kind);
  let url;
  try { url = new URL(file.url); } catch { throw new Error('Invalid content download address.'); }
  let decoded;
  try { decoded = decodeURIComponent(url.pathname); } catch { throw new Error('Invalid content download address.'); }
  if (url.protocol !== 'https:' || url.hostname !== 'cdn.modrinth.com' || url.port || url.username || url.password || url.search || url.hash
      || decoded !== `/data/${version.project_id}/versions/${version.id}/${file.filename}`) {
    throw new Error('Untrusted content download address.');
  }
  const algorithm = /^[a-fA-F0-9]{128}$/.test(file.hashes?.sha512 || '') ? 'sha512'
    : /^[a-fA-F0-9]{40}$/.test(file.hashes?.sha1 || '') ? 'sha1' : null;
  if (!algorithm || !Number.isSafeInteger(file.size) || file.size <= 0 || file.size > MAX_FILE) {
    throw new Error('Missing hashes or invalid content download size.');
  }
  return { filename: file.filename, size: file.size, url: url.href, algorithm, hash: file.hashes[algorithm].toLowerCase(), kind, release: version };
}

function dateOrder(left, right) {
  return String(right.date_published || '').localeCompare(String(left.date_published || ''));
}

export class ContentService {
  constructor({ root, bundledDir, emit = () => {}, fetch: transport = globalThis.fetch }) {
    if (!root || typeof transport !== 'function') throw new Error('Content service requires storage and an HTTP transport.');
    this.root = path.resolve(root);
    this.bundledDir = bundledDir ? path.resolve(bundledDir) : null;
    this.emit = emit;
    this.fetch = transport;
    this.locks = new Map();
  }

  async exclusive(instance, task) {
    validateInstance(instance);
    const previous = this.locks.get(instance.id) || Promise.resolve();
    const active = previous.catch(() => {}).then(task);
    this.locks.set(instance.id, active);
    try { return await active; } finally { if (this.locks.get(instance.id) === active) this.locks.delete(instance.id); }
  }

  async request(address, { limit = MAX_METADATA, consume } = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 120000);
    timer.unref?.();
    try {
      const response = await this.fetch(address, {
        signal: controller.signal, redirect: 'error',
        headers: { 'User-Agent': 'INSANE-CLIENT-Desktop/1.0 (github.com/insaneprinceyt/INSANE_CLIENT)', Accept: 'application/json, application/octet-stream' },
      });
      if (!response.ok) throw new Error(`Modrinth request failed (HTTP ${response.status}). Try again later.`);
      const declared = Number(response.headers?.get('content-length'));
      if (declared > limit) throw new Error('Content response exceeds the size limit.');
      if (!response.body) throw new Error('Empty content response.');
      let size = 0;
      const chunks = [];
      for await (const chunk of response.body) {
        const bytes = Buffer.from(chunk);
        size += bytes.length;
        if (size > limit) throw new Error('Content response exceeds the size limit.');
        if (consume) await consume(bytes); else chunks.push(bytes);
      }
      return consume ? size : Buffer.concat(chunks);
    } catch (error) {
      if (controller.signal.aborted) throw new Error('Content download timed out. Please retry.');
      throw error;
    } finally { clearTimeout(timer); }
  }

  async json(endpoint) {
    const bytes = await this.request(`${API}${endpoint}`);
    try { return JSON.parse(bytes.toString('utf8')); } catch { throw new Error('Modrinth returned invalid metadata.'); }
  }

  async project(projectId, expectedKind) {
    identifier(projectId, 'project ID');
    const project = await this.json(`/project/${encodeURIComponent(projectId)}`);
    identifier(project?.id, 'project ID');
    contentKind(project.project_type);
    if (expectedKind && project.project_type !== expectedKind) throw new Error('The selected project has a different content type.');
    return project;
  }

  async search({ kind, query = '', version, loader } = {}) {
    contentKind(kind);
    if (typeof query !== 'string' || query.length > 200) throw new Error('Search text is too long.');
    const facets = [[`project_type:${kind}`]];
    if (version) facets.push([`versions:${gameVersion(version)}`]);
    if (loader && kind === 'mod') {
      if (!['fabric', 'vanilla'].includes(loader)) throw new Error('Unsupported content loader filter.');
      if (loader === 'vanilla') return [];
      facets.push([`categories:${loader}`]);
    }
    const params = new URLSearchParams({ query: query.trim(), index: query.trim() ? 'relevance' : 'downloads', limit: '40', facets: JSON.stringify(facets) });
    const result = await this.json(`/search?${params}`);
    if (!Array.isArray(result.hits)) throw new Error('Modrinth returned an invalid search result.');
    return result.hits.map(hit => ({
      id: identifier(hit.project_id, 'project ID'), slug: String(hit.slug || ''), title: String(hit.title || ''),
      description: String(hit.description || ''), iconUrl: typeof hit.icon_url === 'string' && /^https:\/\/cdn\.modrinth\.com\//.test(hit.icon_url) ? hit.icon_url : null,
      downloads: Number.isSafeInteger(hit.downloads) ? hit.downloads : 0, author: String(hit.author || ''),
    }));
  }

  async releases(projectId, kind, instance) {
    const params = new URLSearchParams({ game_versions: JSON.stringify([instance.minecraft]) });
    if (kind === 'mod') params.set('loaders', JSON.stringify([instance.loader]));
    const result = await this.json(`/project/${encodeURIComponent(projectId)}/version?${params}`);
    if (!Array.isArray(result)) throw new Error('Modrinth returned an invalid version list.');
    return result.filter(row => row.project_id === projectId && compatible(row, instance, kind)).sort(dateOrder);
  }

  async versions({ projectId, kind, instance }) {
    validateInstance(instance); contentKind(kind);
    if (kind === 'mod' && instance.loader !== 'fabric') return [];
    const project = await this.project(projectId, kind);
    const releases = await this.releases(project.id, kind, instance);
    return releases.filter(release => { try { selectArtifact(release, kind); return true; } catch { return false; } })
      .map(row => ({ id: row.id, name: String(row.name || row.version_number), version: String(row.version_number), date: String(row.date_published || '') }));
  }

  async resolve({ instance, projectId, versionId, kind }) {
    const root = await this.project(projectId, kind);
    const selected = new Map();
    const projects = new Map([[root.id, root]]);
    const artifacts = [];
    const visit = async (id, exact, expectedKind) => {
      if (selected.size >= 64 && !selected.has(id)) throw new Error('This project has too many required dependencies.');
      if (selected.has(id)) {
        if (exact && selected.get(id) !== exact) throw new Error('Required dependencies request conflicting versions. Choose another release.');
        return;
      }
      const project = projects.get(id) || await this.project(id, expectedKind);
      projects.set(project.id, project);
      const dependencyKind = project.project_type;
      if (dependencyKind === 'mod' && instance.loader !== 'fabric') throw new Error('This content requires a Fabric instance.');
      let release;
      if (exact) {
        identifier(exact, 'version ID');
        release = await this.json(`/version/${encodeURIComponent(exact)}`);
        if (release.id !== exact) throw new Error('Modrinth returned a different release.');
      } else {
        const available = await this.releases(project.id, dependencyKind, instance);
        release = available.find(row => row.version_type === 'release') || available[0];
      }
      if (!release || release.project_id !== project.id || !compatible(release, instance, dependencyKind)) {
        throw new Error('No compatible required release exists for this exact Minecraft version and loader.');
      }
      const artifact = selectArtifact(release, dependencyKind);
      selected.set(project.id, release.id);
      if (!Array.isArray(release.dependencies)) throw new Error('The release has invalid dependency metadata.');
      for (const dependency of release.dependencies) {
        if (dependency?.dependency_type !== 'required') continue;
        let depId = dependency.project_id;
        if (!depId && dependency.version_id) {
          identifier(dependency.version_id, 'dependency version ID');
          const depRelease = await this.json(`/version/${encodeURIComponent(dependency.version_id)}`);
          depId = depRelease.project_id;
        }
        if (!depId) throw new Error('A required dependency has no installable project or version.');
        identifier(depId, 'dependency project ID');
        await visit(depId, dependency.version_id || null);
      }
      artifacts.push(artifact);
    };
    await visit(root.id, versionId, kind);
    return artifacts;
  }

  instanceDirectory(instance) {
    validateInstance(instance);
    return path.join(this.root, 'instances', instance.id);
  }

  async directory(instance, kind, create = false) {
    contentKind(kind);
    const directory = path.join(this.instanceDirectory(instance), DIRECTORIES[kind]);
    return await safeDirectory(directory, create) ? directory : null;
  }

  async list({ instance, kind }) {
    const directory = await this.directory(instance, kind);
    if (!directory) return [];
    const result = [];
    for (const name of await fs.readdir(directory)) {
      const stat = await fs.lstat(path.join(directory, name));
      if (stat.isSymbolicLink()) throw new Error('A linked content file must be managed manually.');
      if (!stat.isFile()) continue;
      try { filename(name, kind, true); } catch { continue; }
      result.push({ name, size: stat.size, enabled: !name.endsWith('.disabled') });
    }
    return result.sort((a, b) => a.name.localeCompare(b.name));
  }

  async mods(instance) {
    const entries = await this.list({ instance, kind: 'mod' });
    const directory = await this.directory(instance, 'mod');
    const result = [];
    for (const entry of entries) {
      let archive;
      try { archive = await inspectArchive(path.join(directory, entry.name)); } catch {
        throw new Error(`Cannot inspect ${entry.name}. Manage the damaged or unsupported JAR in Mods before installing.`);
      }
      if (archive.manifest) result.push({ ...entry, path: path.join(directory, entry.name), manifest: archive.manifest });
    }
    return result;
  }

  async existing(instance, artifact, manifest) {
    const directory = await this.directory(instance, artifact.kind);
    if (artifact.kind === 'mod' && manifest) {
      const copies = (await this.mods(instance)).filter(row => row.manifest.id === manifest.id);
      if (copies.length > 1) throw new Error(`Multiple copies of ${manifest.id} are present. Keep one copy in Mods.`);
      if (copies.length) {
        const copy = copies[0];
        if (copy.enabled && await hashFile(copy.path, artifact.algorithm) === artifact.hash) return copy.name;
        throw new Error(`${manifest.id} is already present with different bytes or disabled. Manage the existing copy in Mods first.`);
      }
    }
    if (!directory) return null;
    const target = path.join(directory, artifact.filename);
    const disabled = path.join(directory, `${artifact.filename}.disabled`);
    if (await statOrNull(disabled)) throw new Error(`${artifact.filename} is disabled or already present. Manage it first.`);
    if (await statOrNull(target)) {
      if (await hashFile(target, artifact.algorithm) === artifact.hash) return artifact.filename;
      throw new Error(`A different file named ${artifact.filename} already exists. Existing files are never replaced.`);
    }
    return null;
  }

  async stageDownload(artifact, destination) {
    const handle = await fs.open(destination, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY, 0o600);
    const hash = createHash(artifact.algorithm);
    let size;
    try {
      const write = async bytes => { hash.update(bytes); await handle.writeFile(bytes); };
      if (artifact.localPath) {
        await safeDirectory(path.dirname(artifact.localPath));
        await safeFile(artifact.localPath, artifact.size);
        size = 0;
        for await (const bytes of createReadStream(artifact.localPath, { flags: constants.O_RDONLY | (constants.O_NOFOLLOW || 0) })) {
          size += bytes.length;
          if (size > artifact.size) throw new Error('Local content size changed during import.');
          await write(bytes);
        }
      } else {
        size = await this.request(artifact.url, { limit: artifact.size, consume: write });
      }
      await handle.sync();
    } finally { await handle.close(); }
    if (size !== artifact.size || hash.digest('hex') !== artifact.hash) throw new Error('Content hash or size verification failed. Please retry.');
    const archive = await inspectArchive(destination);
    if (artifact.kind === 'mod' && !archive.manifest) throw new Error('The downloaded file is not a Fabric mod.');
    if (artifact.modId && (archive.manifest?.id !== artifact.modId || archive.manifest?.version !== artifact.version)) {
      throw new Error('The downloaded mod does not match the expected release identity.');
    }
    if (artifact.modId === 'pyesclient' || artifact === FABRIC_API || artifact.pinnedApi) this.verifyPresetManifest(archive, artifact);
    return archive.manifest;
  }

  verifyPresetManifest({ manifest, names }, artifact) {
    const depends = manifest?.depends;
    const expected = artifact.modId === 'pyesclient'
      ? { minecraft: '1.21.11', fabricloader: '>=0.19.2', java: '>=21', 'fabric-api': '*' }
      : { minecraft: '>=1.21.11- <1.21.12-', fabricloader: '>=0.17.3', java: '>=21' };
    if (!depends || Object.keys(depends).length !== Object.keys(expected).length
        || Object.entries(expected).some(([key, value]) => depends[key] !== value)
        || artifact.modId === 'pyesclient' && manifest.name !== 'INSANE CLIENT') {
      throw new Error('The preset has unsupported or incompatible Fabric dependencies.');
    }
    if (manifest.jars !== undefined) {
      if (!Array.isArray(manifest.jars) || manifest.jars.some(row => typeof row?.file !== 'string'
          || !row.file.startsWith('META-INF/jars/') || row.file.includes('..') || !row.file.endsWith('.jar') || !names.has(row.file))) {
        throw new Error('A required embedded preset library is missing.');
      }
    }
  }

  async publish(instance, artifacts) {
    const instanceDirectory = this.instanceDirectory(instance);
    await safeDirectory(instanceDirectory, true);
    const staging = await fs.mkdtemp(path.join(instanceDirectory, '.content-stage-'));
    const staged = [];
    const installed = [];
    const skipped = [];
    const published = [];
    try {
      const identities = new Set();
      const destinations = new Set();
      for (let index = 0; index < artifacts.length; index++) {
        const artifact = artifacts[index];
        const destination = path.join(staging, `${index}.part`);
        staged.push(destination);
        this.emit({ type: 'progress', instanceId: instance.id, message: `Verifying ${artifact.filename}`, progress: index / artifacts.length });
        const manifest = await this.stageDownload(artifact, destination);
        const key = `${artifact.kind}/${artifact.filename.toLowerCase()}`;
        if (destinations.has(key) || manifest && identities.has(manifest.id)) throw new Error('Required content includes conflicting files or duplicate mod identities.');
        destinations.add(key);
        if (manifest) identities.add(manifest.id);
        artifact.staged = destination;
        artifact.manifest = manifest;
        const existing = await this.existing(instance, artifact, manifest);
        if (existing) skipped.push({ name: existing, kind: artifact.kind });
      }
      // All network, hashes, manifests, and conflicts are checked before publishing any file.
      for (const artifact of artifacts) {
        const existing = await this.existing(instance, artifact, artifact.manifest);
        if (existing) continue;
        const directory = await this.directory(instance, artifact.kind, true);
        const destination = path.join(directory, artifact.filename);
        await fs.link(artifact.staged, destination); // Atomic, and fails if the target exists.
        published.push({ destination, staged: artifact.staged });
        installed.push({ name: artifact.filename, kind: artifact.kind });
      }
      this.emit({ type: 'progress', instanceId: instance.id, message: 'Content verified and installed', progress: 1 });
      return { installed, skipped };
    } catch (error) {
      // Roll back only files we created, and only while they still refer to our staged inode.
      for (const item of published.reverse()) {
        const [target, source] = await Promise.all([statOrNull(item.destination), statOrNull(item.staged)]);
        if (target && source && !target.isSymbolicLink() && target.ino === source.ino && target.dev === source.dev) {
          await fs.unlink(item.destination);
        }
      }
      throw error;
    } finally {
      for (const item of staged) await fs.unlink(item).catch(error => { if (error.code !== 'ENOENT') throw error; });
      await fs.rmdir(staging);
    }
  }

  async install({ instance, projectId, versionId, kind }) {
    contentKind(kind); identifier(versionId, 'version ID');
    return this.exclusive(instance, async () => {
      if (kind === 'mod' && instance.loader !== 'fabric') throw new Error('Choose a Fabric instance to install mods.');
      const artifacts = await this.resolve({ instance, projectId, versionId, kind });
      return this.publish(instance, artifacts);
    });
  }

  async installPreset(instance) {
    return this.exclusive(instance, async () => {
      const loader = stableVersion(instance.loaderVersion);
      if (instance.minecraft !== '1.21.11' || instance.loader !== 'fabric' || !loader || compareVersions(loader, [0, 19, 2]) < 0) {
        throw new Error('INSANE CLIENT 1.1.2 requires Minecraft 1.21.11 and stable Fabric Loader 0.19.2 or newer.');
      }
      if (!this.bundledDir || !await safeDirectory(this.bundledDir)) throw new Error('Bundled client resources are missing. Reinstall the launcher.');
      const provenanceFile = path.join(this.bundledDir, 'provenance.json');
      await safeFile(provenanceFile, MAX_MANIFEST);
      const provenance = JSON.parse(await fs.readFile(provenanceFile, 'utf8'));
      if (provenance.output_sha256 !== PRESET.hash || provenance.output_bytes !== PRESET.size
          || provenance.minecraft !== '1.21.11' || provenance.fabric_loader !== '>=0.19.2') {
        throw new Error('Bundled client provenance does not match the pinned release.');
      }
      const client = { ...PRESET, localPath: path.join(this.bundledDir, 'insane-client-1.1.2.jar') };
      const api = { ...FABRIC_API, pinnedApi: true };
      // Launch preparation is idempotent and needs no network when both pinned files exist.
      const mods = await this.mods(instance);
      const exact = [];
      for (const artifact of [client, api]) {
        const copies = mods.filter(row => row.manifest.id === artifact.modId);
        if (copies.length === 1 && copies[0].enabled && await hashFile(copies[0].path, artifact.algorithm) === artifact.hash) {
          exact.push({ name: copies[0].name, kind: 'mod' });
        } else if (copies.length) throw new Error(`${artifact.modId} is already present with different bytes or disabled. Manage it in Mods first.`);
      }
      if (exact.length === 2) return { installed: [], skipped: exact };
      return this.publish(instance, [client, api]);
    });
  }

  async toggle({ instance, kind, name, enabled }) {
    contentKind(kind); filename(name, kind, true);
    if (typeof enabled !== 'boolean') throw new Error('Choose whether this content is enabled.');
    return this.exclusive(instance, async () => {
      const directory = await this.directory(instance, kind);
      if (!directory) throw new Error('This content file no longer exists.');
      const source = path.join(directory, name);
      await safeFile(source);
      const targetName = enabled ? name.replace(/\.disabled$/, '') : name.endsWith('.disabled') ? name : `${name}.disabled`;
      filename(targetName, kind, true);
      if (targetName !== name) {
        const target = path.join(directory, targetName);
        await fs.link(source, target);
        try { await fs.unlink(source); } catch (error) { await fs.unlink(target); throw error; }
      }
      return this.list({ instance, kind });
    });
  }

  async remove({ instance, kind, name }) {
    contentKind(kind); filename(name, kind, true);
    return this.exclusive(instance, async () => {
      const directory = await this.directory(instance, kind);
      if (!directory) throw new Error('This content file no longer exists.');
      const target = path.join(directory, name);
      await safeFile(target);
      await fs.unlink(target);
      return this.list({ instance, kind });
    });
  }

  async importFile({ instance, kind, path: source }) {
    contentKind(kind);
    if (typeof source !== 'string' || !path.isAbsolute(source)) throw new Error('Choose a local content file.');
    const name = filename(path.basename(source), kind);
    return this.exclusive(instance, async () => {
      if (kind === 'mod' && instance.loader !== 'fabric') throw new Error('Choose a Fabric instance to import mods.');
      await safeDirectory(path.dirname(source));
      const stat = await safeFile(source);
      const hash = await hashFile(source, 'sha512');
      await this.publish(instance, [{ filename: name, size: stat.size, hash, algorithm: 'sha512', localPath: source, kind }]);
      return this.list({ instance, kind });
    });
  }

  async worldHostRelease(instance) {
    if (instance.loader !== 'fabric') return null;
    const releases = await this.releases(WORLD_HOST, 'mod', instance);
    const candidates = [];
    for (const release of releases) {
      if (release.version_type !== 'release' || !secureWorldHost(release.version_number)
          || !Array.isArray(release.dependencies) || release.dependencies.some(row => !['optional', 'embedded'].includes(row?.dependency_type))) continue;
      try {
        const artifact = selectArtifact(release, 'mod');
        if (artifact.algorithm !== 'sha512' || artifact.size > 32 * 1024 * 1024
            || !Array.isArray(release.files) || release.files.filter(file => file.primary === true).length !== 1) continue;
        candidates.push({ ...artifact, modId: 'world-host', version: release.version_number });
      } catch { /* Ignore metadata that fails the verified World Host policy. */ }
    }
    return candidates.sort((a, b) => compareVersions(stableVersion(b.version, true), stableVersion(a.version, true)))[0] || null;
  }

  async installedWorldHost(instance) {
    const copies = (await this.mods(instance)).filter(row => row.manifest.id === 'world-host');
    if (copies.length > 1) throw new Error('Multiple World Host copies are present. Keep one copy in Mods.');
    return copies[0] || null;
  }

  async friendsStatus(instance) {
    validateInstance(instance);
    if (instance.loader !== 'fabric') return { supported: false, installed: false, message: 'Friends requires a Fabric instance and a Microsoft Minecraft account.' };
    const [release, installed] = await Promise.all([this.worldHostRelease(instance), this.installedWorldHost(instance)]);
    if (!release) return { supported: false, installed: false, message: `No verified World Host 0.5.0 or newer release supports Minecraft ${instance.minecraft}. Microsoft Minecraft sign-in is required when supported.` };
    const matches = !!installed && installed.enabled && secureWorldHost(installed.manifest.version)
      && await hashFile(installed.path, 'sha512', 32 * 1024 * 1024) === release.hash;
    return {
      supported: true, version: release.version, installed: !!matches,
      message: matches ? 'World Host is installed. Sign in with a Microsoft Minecraft account and use its in-game Friends menu.'
        : installed ? 'A disabled or different World Host copy is present. Manage it in Mods before setup. Microsoft Minecraft sign-in is required.'
          : 'Install verified World Host, then sign in with a Microsoft Minecraft account and use its in-game Friends menu.',
    };
  }

  async installFriends(instance) {
    return this.exclusive(instance, async () => {
      if (instance.loader !== 'fabric') throw new Error('Friends requires a Fabric instance.');
      if (await this.installedWorldHost(instance)) throw new Error('World Host is already present. Manage the existing copy in Mods first.');
      const release = await this.worldHostRelease(instance);
      if (!release) throw new Error(`No verified World Host 0.5.0 or newer release supports Minecraft ${instance.minecraft}.`);
      await this.publish(instance, [release]);
      return {
        supported: true, installed: true, version: release.version,
        message: 'World Host is installed. Sign in with a Microsoft Minecraft account and use its in-game Friends menu.',
      };
    });
  }
}
