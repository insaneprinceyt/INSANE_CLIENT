import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, writeFile, readFile, readdir, symlink, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { ContentService } from '../src/content.mjs';

const instance = Object.freeze({
  id: '11111111-1111-4111-8111-111111111111', name: 'Offline test',
  minecraft: '1.21.11', loader: 'fabric', loaderVersion: '0.19.2', preset: false,
});

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

// Small complete ZIP fixtures exercise manifest parsing without executing any downloaded code.
function zip(entries) {
  const locals = [], centrals = [];
  let offset = 0;
  for (const [filename, value] of Object.entries(entries)) {
    const name = Buffer.from(filename), body = Buffer.from(value), crc = crc32(body);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4);
    local.writeUInt32LE(crc, 14); local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(body.length, 22); local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6);
    central.writeUInt32LE(crc, 16); central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(body.length, 24); central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, name, body); centrals.push(central, name);
    offset += local.length + name.length + body.length;
  }
  const central = Buffer.concat(centrals), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(entries).length, 8);
  end.writeUInt16LE(Object.keys(entries).length, 10); end.writeUInt32LE(central.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, central, end]);
}

function jar(id = 'example', version = '1.0.0') {
  return zip({ 'fabric.mod.json': JSON.stringify({
    schemaVersion: 1, id, name: id, version,
    depends: { minecraft: '1.21.11', fabricloader: '>=0.19.2', java: '>=21' },
  }) });
}

function release(projectId, id, overrides = {}) {
  const filename = `${projectId}-${id}.jar`, body = overrides.body ?? jar(projectId.toLowerCase());
  const row = {
    id, project_id: projectId, name: `${projectId} release`, version_number: '1.0.0',
    date_published: '2026-01-01T00:00:00Z', version_type: 'release', status: 'listed',
    game_versions: ['1.21.11'], loaders: ['fabric'], dependencies: [],
    files: [{ primary: true, filename, size: body.length,
      url: `https://cdn.modrinth.com/data/${projectId}/versions/${id}/${filename}`,
      hashes: { sha512: createHash('sha512').update(body).digest('hex'), sha1: createHash('sha1').update(body).digest('hex') } }],
    ...overrides,
  };
  delete row.body;
  return { row, body };
}

async function fixture(t, releases = [], options = {}) {
  const root = await mkdtemp(path.join(tmpdir(), 'insane-content-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const requests = [];
  const byId = new Map(releases.map(item => [item.row.id, item]));
  const fetch = async (address, init = {}) => {
    const url = new URL(address);
    requests.push({ url, init });
    if (url.hostname === 'cdn.modrinth.com') {
      const entry = releases.find(item => item.row.files.some(file => file.url === url.href));
      if (!entry) return new Response('Missing fixture download', { status: 404 });
      const body = options.corruptDownloads === 'same-size' ? Buffer.from(entry.body) :
        options.corruptDownloads ? Buffer.from('corrupted') : entry.body;
      if (options.corruptDownloads === 'same-size') body[body.length - 1] ^= 1;
      return new Response(body, { status: 200 });
    }
    assert.equal(url.hostname, 'api.modrinth.com', 'Tests must never use a real network request');
    const bits = url.pathname.split('/').filter(Boolean);
    if (bits[1] === 'search') return Response.json({ hits: options.hits ?? [] });
    if (bits[1] === 'version') {
      const entry = byId.get(bits[2]);
      return entry ? Response.json(entry.row) : new Response('Missing version fixture', { status: 404 });
    }
    if (bits[1] === 'project' && bits[3] === 'version') {
      return Response.json(releases.filter(item => item.row.project_id === bits[2]).map(item => item.row));
    }
    if (bits[1] === 'project') {
      return Response.json({ id: bits[2], slug: bits[2].toLowerCase(), title: bits[2], project_type: options.kind ?? 'mod', client_side: 'required', server_side: 'optional' });
    }
    throw new Error(`No offline fixture for ${url.href}`);
  };
  const service = new ContentService({ root, bundledDir: path.join(root, 'bundled'), emit() {}, fetch });
  const mods = path.join(root, 'instances', instance.id, 'mods');
  return { root, service, requests, mods };
}

test('blank discovery asks Modrinth for popular real projects without implicit compatibility filters', async t => {
  const hit = { project_id: 'ProjAAAA', slug: 'example', title: 'Example', description: 'A real catalog result',
    icon_url: 'https://cdn.modrinth.com/data/ProjAAAA/icon.png', downloads: 132, author: 'Author' };
  const { service, requests } = await fixture(t, [], { hits: [hit] });
  const result = await service.search({ kind: 'mod', query: '' });
  assert.equal(result.length, 1);
  assert.equal(result[0].id, 'ProjAAAA');
  assert.equal(result[0].title, 'Example');
  const url = requests.find(request => request.url.pathname.endsWith('/search')).url;
  assert.equal(url.searchParams.get('index'), 'downloads');
  const facets = JSON.parse(url.searchParams.get('facets'));
  assert.ok(facets.flat().includes('project_type:mod'));
  assert.ok(!facets.flat().some(value => value.startsWith('versions:') || value === 'categories:fabric'));
});

test('search applies explicit Minecraft and Fabric filters', async t => {
  const { service, requests } = await fixture(t);
  await service.search({ kind: 'mod', query: 'sodium', version: '1.21.11', loader: 'fabric' });
  const url = requests.find(request => request.url.pathname.endsWith('/search')).url;
  assert.equal(url.searchParams.get('query'), 'sodium');
  const facets = JSON.parse(url.searchParams.get('facets')).flat();
  assert.ok(facets.includes('versions:1.21.11'));
  assert.ok(facets.includes('categories:fabric'));
});

test('versions independently reject mismatched game and loader metadata', async t => {
  const rows = [release('ProjAAAA', 'VerAAAAA'),
    release('ProjAAAA', 'VerBBBBB', { game_versions: ['1.21.10'] }),
    release('ProjAAAA', 'VerCCCCC', { loaders: ['forge'] })];
  const { service } = await fixture(t, rows);
  const result = await service.versions({ projectId: 'ProjAAAA', kind: 'mod', instance });
  assert.deepEqual(result.map(row => row.id), ['VerAAAAA']);
  assert.equal(result[0].version, '1.0.0');
});

test('installation honors a required dependency version ID instead of taking its newest version', async t => {
  const dependency = release('DepAAAAA', 'DepVerAA');
  const newest = release('DepAAAAA', 'DepVerBB', { date_published: '2026-02-01T00:00:00Z' });
  const primary = release('ProjAAAA', 'VerAAAAA', { dependencies: [
    { project_id: 'DepAAAAA', version_id: 'DepVerAA', dependency_type: 'required' },
  ] });
  const { service, mods } = await fixture(t, [primary, dependency, newest]);
  const result = await service.install({ instance, projectId: 'ProjAAAA', versionId: 'VerAAAAA', kind: 'mod' });
  assert.deepEqual((await readdir(mods)).sort(), [primary.row.files[0].filename, dependency.row.files[0].filename].sort());
  assert.deepEqual(result.installed.map(row => row.name).sort(), [primary.row.files[0].filename, dependency.row.files[0].filename].sort());
  assert.deepEqual(await readFile(path.join(mods, dependency.row.files[0].filename)), dependency.body);
  const repeat = await service.install({ instance, projectId: 'ProjAAAA', versionId: 'VerAAAAA', kind: 'mod' });
  assert.equal(repeat.installed.length, 0);
  assert.equal(repeat.skipped.length, 2);
});

test('a required dependency identified only by version ID resolves its project from version metadata', async t => {
  const dependency = release('DepAAAAA', 'DepVerAA');
  const primary = release('ProjAAAA', 'VerAAAAA', { dependencies: [
    { project_id: null, version_id: 'DepVerAA', dependency_type: 'required' },
  ] });
  const { service, mods } = await fixture(t, [primary, dependency]);
  await service.install({ instance, projectId: 'ProjAAAA', versionId: 'VerAAAAA', kind: 'mod' });
  assert.deepEqual((await readdir(mods)).sort(), [primary.row.files[0].filename, dependency.row.files[0].filename].sort());
});

test('an incompatible exact required dependency fails before publishing any files', async t => {
  const dependency = release('DepAAAAA', 'DepVerAA', { game_versions: ['1.20.1'] });
  const primary = release('ProjAAAA', 'VerAAAAA', { dependencies: [
    { project_id: 'DepAAAAA', version_id: 'DepVerAA', dependency_type: 'required' },
  ] });
  const { service, mods } = await fixture(t, [primary, dependency]);
  await mkdir(mods, { recursive: true });
  await writeFile(path.join(mods, 'user.jar'), jar('user'));
  await assert.rejects(service.install({ instance, projectId: 'ProjAAAA', versionId: 'VerAAAAA', kind: 'mod' }));
  assert.deepEqual(await readdir(mods), ['user.jar']);
});

test('conflicting required dependency constraints preserve existing mods', async t => {
  const depA = release('DepAAAAA', 'DepVerAA'), depB = release('DepAAAAA', 'DepVerBB');
  const branch = release('BranchAA', 'BranchVA', { dependencies: [
    { project_id: 'DepAAAAA', version_id: 'DepVerBB', dependency_type: 'required' },
  ] });
  const primary = release('ProjAAAA', 'VerAAAAA', { dependencies: [
    { project_id: 'DepAAAAA', version_id: 'DepVerAA', dependency_type: 'required' },
    { project_id: 'BranchAA', version_id: 'BranchVA', dependency_type: 'required' },
  ] });
  const { service, mods } = await fixture(t, [primary, branch, depA, depB]);
  await mkdir(mods, { recursive: true });
  const original = jar('user');
  await writeFile(path.join(mods, 'user.jar'), original);
  await assert.rejects(service.install({ instance, projectId: 'ProjAAAA', versionId: 'VerAAAAA', kind: 'mod' }));
  assert.deepEqual(await readdir(mods), ['user.jar']);
  assert.deepEqual(await readFile(path.join(mods, 'user.jar')), original);
});

test('a failed hash or size check leaves no published or temporary mod', async t => {
  const primary = release('ProjAAAA', 'VerAAAAA');
  const { service, mods } = await fixture(t, [primary], { corruptDownloads: true });
  await mkdir(mods, { recursive: true });
  await writeFile(path.join(mods, 'user.jar'), jar('user'));
  await assert.rejects(service.install({ instance, projectId: 'ProjAAAA', versionId: 'VerAAAAA', kind: 'mod' }));
  assert.deepEqual(await readdir(mods), ['user.jar']);
});

test('matching download size does not bypass SHA-512 verification', async t => {
  const primary = release('ProjAAAA', 'VerAAAAA');
  const { service, mods } = await fixture(t, [primary], { corruptDownloads: 'same-size' });
  await mkdir(mods, { recursive: true });
  await assert.rejects(service.install({ instance, projectId: 'ProjAAAA', versionId: 'VerAAAAA', kind: 'mod' }));
  assert.deepEqual(await readdir(mods), []);
});

test('catalog metadata cannot redirect downloads to an arbitrary host', async t => {
  const primary = release('ProjAAAA', 'VerAAAAA');
  primary.row.files[0].url = 'https://example.invalid/untrusted.jar';
  const { service, requests } = await fixture(t, [primary]);
  await assert.rejects(service.install({ instance, projectId: 'ProjAAAA', versionId: 'VerAAAAA', kind: 'mod' }));
  assert.ok(requests.every(request => request.url.hostname === 'api.modrinth.com'));
});

test('install refuses to overwrite an unrelated file sharing a catalog filename', async t => {
  const primary = release('ProjAAAA', 'VerAAAAA');
  const { service, mods } = await fixture(t, [primary]);
  await mkdir(mods, { recursive: true });
  const original = jar('different');
  await writeFile(path.join(mods, primary.row.files[0].filename), original);
  await assert.rejects(service.install({ instance, projectId: 'ProjAAAA', versionId: 'VerAAAAA', kind: 'mod' }));
  assert.deepEqual(await readFile(path.join(mods, primary.row.files[0].filename)), original);
});

test('local import, toggle and removal preserve other user files', async t => {
  const { root, service, mods } = await fixture(t);
  const source = path.join(root, 'local.jar'), original = jar('local');
  await writeFile(source, original);
  await service.importFile({ instance, kind: 'mod', path: source });
  let rows = await service.list({ instance, kind: 'mod' });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].enabled, true);
  assert.equal(rows[0].size, original.length);
  await service.toggle({ instance, kind: 'mod', name: rows[0].name, enabled: false });
  rows = await service.list({ instance, kind: 'mod' });
  assert.equal(rows[0].enabled, false);
  await service.toggle({ instance, kind: 'mod', name: rows[0].name, enabled: true });
  rows = await service.list({ instance, kind: 'mod' });
  assert.equal(rows[0].enabled, true);
  await writeFile(path.join(mods, 'keep.txt'), 'keep');
  await service.remove({ instance, kind: 'mod', name: rows[0].name });
  assert.deepEqual(await readdir(mods), ['keep.txt']);
  assert.deepEqual(await readFile(source), original);
});

test('path traversal and symlink destinations cannot alter files outside the instance', async t => {
  const { root, service, mods } = await fixture(t);
  const outside = path.join(root, 'outside.jar'), original = jar('outside');
  await writeFile(outside, original);
  await assert.rejects(service.remove({ instance, kind: 'mod', name: '../../../outside.jar' }));
  await assert.rejects(service.toggle({ instance, kind: 'mod', name: '../outside.jar', enabled: false }));
  await mkdir(mods, { recursive: true });
  await symlink(outside, path.join(mods, 'linked.jar'));
  await assert.rejects(service.remove({ instance, kind: 'mod', name: 'linked.jar' }));
  await assert.rejects(service.toggle({ instance, kind: 'mod', name: 'linked.jar', enabled: false }));
  await assert.rejects(service.list({ instance: { ...instance, id: '..' }, kind: 'mod' }));
  assert.deepEqual(await readFile(outside), original);
});

test('a symlinked mods directory is rejected for local import', async t => {
  const { root, service, mods } = await fixture(t);
  const outside = path.join(root, 'outside');
  await mkdir(outside);
  await mkdir(path.dirname(mods), { recursive: true });
  await symlink(outside, mods, 'dir');
  const source = path.join(root, 'local.jar');
  await writeFile(source, jar('local'));
  await assert.rejects(service.importFile({ instance, kind: 'mod', path: source }));
  assert.deepEqual(await readdir(outside), []);
});

test('import rejects a symlink source and preserves the original file', async t => {
  const { root, service } = await fixture(t);
  const source = path.join(root, 'actual.jar'), linked = path.join(root, 'link.jar'), original = jar('source');
  await writeFile(source, original);
  await symlink(source, linked);
  await assert.rejects(service.importFile({ instance, kind: 'mod', path: linked }));
  assert.deepEqual(await readFile(source), original);
});

test('resource packs and shaders import to their distinct per-instance folders', async t => {
  const { root, service } = await fixture(t);
  const entries = [
    ['resourcepack', 'resourcepacks', 'pack.zip', zip({ 'pack.mcmeta': '{"pack":{"pack_format":75,"description":"Test"}}' })],
    ['shader', 'shaderpacks', 'shader.zip', zip({ 'shaders/test.vsh': 'void main() {}' })],
  ];
  for (const [kind, folder, filename, bytes] of entries) {
    const source = path.join(root, filename);
    await writeFile(source, bytes);
    await service.importFile({ instance, kind, path: source });
    assert.deepEqual(await readFile(path.join(root, 'instances', instance.id, folder, filename)), bytes);
  }
});

test('resource-pack versions use the exact game version without requiring the Fabric mod loader tag', async t => {
  const pack = release('PackAAAA', 'PackVerA', { loaders: ['minecraft'], body: zip({ 'pack.mcmeta': '{}' }) });
  pack.row.files[0].filename = 'pack.zip';
  pack.row.files[0].url = 'https://cdn.modrinth.com/data/PackAAAA/versions/PackVerA/pack.zip';
  const { service } = await fixture(t, [pack], { kind: 'resourcepack' });
  const versions = await service.versions({ instance, projectId: 'PackAAAA', kind: 'resourcepack' });
  assert.deepEqual(versions.map(row => row.id), ['PackVerA']);
});

test('World Host support is exact-game, Fabric-only, and requires a stable release >= 0.5.0', async t => {
  const world = (id, version, overrides = {}) => release('2AIZDfYo', id, {
    version_number: version, body: jar('world-host', version), ...overrides,
  });
  const { service } = await fixture(t, [
    world('WorldOld', '0.4.99'),
    world('WorldPre', '0.6.0-beta.1'),
    world('WorldNew', '0.6.0', { game_versions: ['1.21.10'] }),
    world('WorldFor', '0.6.0', { loaders: ['forge'] }),
    world('WorldDep', '0.7.0', { dependencies: [
      { project_id: 'DepAAAAA', version_id: 'DepVerAA', dependency_type: 'required' },
    ] }),
    world('WorldYes', '0.5.2+1.21.11'),
  ]);
  const result = await service.friendsStatus(instance);
  assert.equal(result.supported, true);
  assert.equal(result.installed, false);
  assert.equal(result.version, '0.5.2+1.21.11');
  assert.match(result.message, /Microsoft/i);
  assert.equal((await service.friendsStatus({ ...instance, minecraft: '1.19.4' })).supported, false);
  assert.equal((await service.friendsStatus({ ...instance, loader: 'vanilla', loaderVersion: null })).supported, false);
});

test('World Host installation verifies the artifact and refuses a renamed existing copy', async t => {
  const primary = release('2AIZDfYo', 'WorldYes', { version_number: '0.5.2+1.21.11', body: jar('world-host', '0.5.2+1.21.11') });
  const { service, mods } = await fixture(t, [primary]);
  await service.installFriends(instance);
  assert.deepEqual(await readFile(path.join(mods, primary.row.files[0].filename)), primary.body);
  assert.equal((await service.friendsStatus(instance)).installed, true);
  await service.remove({ instance, kind: 'mod', name: primary.row.files[0].filename });
  await writeFile(path.join(mods, 'renamed.jar.disabled'), primary.body);
  await assert.rejects(service.installFriends(instance));
  assert.deepEqual(await readdir(mods), ['renamed.jar.disabled']);
});

test('preset refuses unsupported game or Fabric versions without changing user mods', async t => {
  const { service, mods } = await fixture(t);
  await mkdir(mods, { recursive: true });
  await writeFile(path.join(mods, 'user.jar'), jar('user'));
  for (const unsupported of [
    { ...instance, minecraft: '1.21.10' },
    { ...instance, loader: 'vanilla', loaderVersion: null },
    { ...instance, loaderVersion: '0.19.1' },
    { ...instance, loaderVersion: '0.20.0-beta.1' },
  ]) await assert.rejects(service.installPreset(unsupported));
  assert.deepEqual(await readdir(mods), ['user.jar']);
});

test('preset refuses altered pinned provenance before publishing or downloading files', async t => {
  const { root, service, mods, requests } = await fixture(t);
  await mkdir(mods, { recursive: true });
  await mkdir(path.join(root, 'bundled'));
  await writeFile(path.join(root, 'bundled', 'provenance.json'), JSON.stringify({
    declared_version: '1.1.2', minecraft: '1.21.11', fabric_loader: '>=0.19.2',
    output_name: 'INSANE-CLIENT-1.1.2.jar', output_sha256: '0'.repeat(64), output_bytes: 36634427,
  }));
  await writeFile(path.join(root, 'bundled', 'insane-client-1.1.2.jar'), jar('pyesclient', '1.1.2'));
  await assert.rejects(service.installPreset(instance));
  assert.deepEqual(await readdir(mods), []);
  assert.equal(requests.length, 0);
});
