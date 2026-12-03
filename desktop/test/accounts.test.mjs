import test from 'node:test';
import assert from 'node:assert/strict';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { mkdtemp, readFile, writeFile, rm, stat, symlink, mkdir, rename, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AccountService, offlineUuid } from '../src/accounts.mjs';

const URLS = {
  ely: 'https://authserver.ely.by/auth/',
  device: 'https://login.microsoftonline.com/consumers/oauth2/v2.0/devicecode',
  token: 'https://login.microsoftonline.com/consumers/oauth2/v2.0/token',
  xbox: 'https://user.auth.xboxlive.com/user/authenticate',
  xsts: 'https://xsts.auth.xboxlive.com/xsts/authorize',
  minecraft: 'https://api.minecraftservices.com/authentication/login_with_xbox',
  entitlements: 'https://api.minecraftservices.com/entitlements/mcstore',
  profile: 'https://api.minecraftservices.com/minecraft/profile',
};
const ACCOUNT_ID = '11111111-2222-4333-8444-555555555555';
const CLIENT_ID = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const CLIENT_TOKEN = '12345678-1234-4234-8234-123456789abc';
const PROFILE = { id: '069a79f444e94726a5befca90e38aaf5', name: 'TestPlayer' };
const key = randomBytes(32);

// Real authenticated encryption stands in for the operating system keychain boundary.
function encrypt(text) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  const ciphertext = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  return Buffer.concat([nonce, cipher.getAuthTag(), ciphertext]);
}
function decrypt(value) {
  const decipher = createDecipheriv('aes-256-gcm', key, value.subarray(0, 12));
  decipher.setAuthTag(value.subarray(12, 28));
  return Buffer.concat([decipher.update(value.subarray(28)), decipher.final()]).toString('utf8');
}
function saved(type, secrets, extra = {}) {
  return { version: 1, selectedAccountId: ACCOUNT_ID, accounts: [{
    id: ACCOUNT_ID, type, name: PROFILE.name, uuid: PROFILE.id,
    ...(secrets ? { encryptedSecrets: encrypt(JSON.stringify(secrets)).toString('base64') } : {}), ...extra,
  }] };
}
function json(body, status = 200) { return new Response(JSON.stringify(body), { status }); }

async function fixture(t, options = {}) {
  const root = await mkdtemp(join(tmpdir(), 'insane-accounts-'));
  const file = join(root, 'accounts.json');
  if (options.saved) await writeFile(file, JSON.stringify(options.saved));
  const requests = [], events = [], listeners = new Set();
  const routes = new Map([
    [`${URLS.ely}authenticate`, request => json({ selectedProfile: PROFILE, accessToken: 'ely-access-secret', clientToken: request.body.clientToken })],
    [`${URLS.ely}refresh`, request => json({ selectedProfile: PROFILE, accessToken: 'ely-refreshed-secret', clientToken: request.body.clientToken })],
    [`${URLS.ely}invalidate`, () => new Response(null, { status: 204 })],
    [URLS.device, () => json({ verification_uri: 'https://www.microsoft.com/link', user_code: 'ABCD-EFGH', device_code: 'device-secret', expires_in: 60, interval: 1 })],
    [URLS.token, () => json({ access_token: 'oauth-access-secret', refresh_token: 'oauth-refresh-secret' })],
    [URLS.xbox, () => json({ Token: 'xbox-secret', DisplayClaims: { xui: [{ uhs: '1234567890' }] } })],
    [URLS.xsts, () => json({ Token: 'xsts-secret', DisplayClaims: { xui: [{ uhs: '1234567890' }] } })],
    [URLS.minecraft, () => json({ access_token: 'minecraft-access-secret', expires_in: 3600 })],
    [URLS.entitlements, () => json({ items: [{ name: 'game_minecraft' }] })],
    [URLS.profile, () => json(PROFILE)],
  ]);
  const fetchImpl = async (url, config) => {
    assert.equal(config.redirect, 'error');
    const request = { url: String(url), ...config, body: config.body === undefined ? undefined
      : config.headers['Content-Type'] === 'application/json' ? JSON.parse(config.body) : Object.fromEntries(new URLSearchParams(config.body)) };
    requests.push(request);
    const route = routes.get(request.url);
    assert.ok(route, `Unexpected network endpoint: ${request.url}`);
    return route(request);
  };
  const base = { root, encrypt, decrypt, canPersistSecrets: true, microsoftClientId: CLIENT_ID, fetchImpl,
    emit(event) { events.push(event); for (const listener of [...listeners]) listener(event); }, ...options };
  delete base.saved;
  const service = new AccountService(base);
  const services = [service];
  t.after(async () => { for (const item of services) item.cancelLogin(); await rm(root, { recursive: true, force: true }); });
  await service.ready();
  return { service, root, file, routes, requests, events,
    async reopen(overrides = {}) { const next = new AccountService({ ...base, ...overrides }); services.push(next); await next.ready(); return next; },
    waitEvent(predicate) {
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => { listeners.delete(listener); reject(new Error('Expected account event did not arrive')); }, 10000);
        const listener = event => { if (predicate(event)) { clearTimeout(timer); listeners.delete(listener); resolve(event); } };
        listeners.add(listener);
      });
    },
  };
}

test('offline UUID matches Java name UUID vectors and validates names', () => {
  assert.equal(offlineUuid('Notch'), 'b50ad385829d3141a2167e7d7539ba7f');
  assert.equal(offlineUuid('Steve'), '5627dd98e6be3c21b8a8e92344183641');
  assert.notEqual(offlineUuid('Steve'), offlineUuid('steve'));
  for (const value of ['', 'ab', 'a'.repeat(17), '../escape', 'bad name', 'name\n', null]) assert.throws(() => offlineUuid(value));
});

test('local account selection, deduplication, session and removal survive restart', async t => {
  const f = await fixture(t);
  await assert.rejects(f.service.session(), /Add or select/);
  const first = await f.service.addLocal('Notch');
  assert.deepEqual(await f.service.addLocal('Notch'), first);
  const second = await f.service.addLocal('Steve');
  await f.service.select(first.id);
  assert.deepEqual(await f.service.session(), { name: 'Notch', uuid: 'b50ad385829d3141a2167e7d7539ba7f', accessToken: '0', type: 'local', userType: 'legacy' });
  const restarted = await f.reopen();
  assert.equal(restarted.state().selectedAccountId, first.id);
  await restarted.remove(first.id);
  assert.equal(restarted.state().selectedAccountId, second.id);
  await assert.rejects(restarted.select('missing'), /existing account/);
  await assert.rejects(restarted.remove('missing'), /existing account/);
  await restarted.remove(second.id);
  assert.deepEqual(restarted.state().accounts, []);
  assert.equal(restarted.state().selectedAccountId, null);
  assert.equal(f.requests.length, 0);
  if (process.platform !== 'win32') assert.equal((await stat(f.file)).mode & 0o777, 0o600);
});

test('concurrent account writes remain complete and serialized', async t => {
  const f = await fixture(t);
  await Promise.all(['FirstPlayer', 'SecondPlayer', 'ThirdPlayer'].map(name => f.service.addLocal(name)));
  assert.equal(f.service.state().accounts.length, 3);
  assert.deepEqual((await f.reopen()).state(), f.service.state());
});

test('failed account publication leaves prior accounts and selection intact and supports retry', async t => {
  const f = await fixture(t);
  await f.service.addLocal('ExistingPlayer');
  const before = f.service.state();
  await rename(f.file, `${f.file}.saved`);
  await mkdir(f.file);
  await assert.rejects(f.service.addLocal('NewPlayer'), /could not be saved/);
  assert.deepEqual(f.service.state(), before);
  assert.equal((await readdir(f.root)).some(name => name.endsWith('.tmp')), false);
  await rm(f.file, { recursive: true });
  await rename(`${f.file}.saved`, f.file);
  assert.deepEqual((await f.reopen()).state(), before);
  await f.service.addLocal('NewPlayer');
  assert.equal(f.service.state().accounts.length, 2);
});

test('Ely credentials are encrypted, passwords are discarded, and restarted sessions refresh', async t => {
  const f = await fixture(t);
  const account = await f.service.loginEly('  fixture@example.invalid ', 'test-password-secret');
  assert.deepEqual(Object.keys(account).sort(), ['id', 'name', 'requiresLogin', 'type', 'uuid']);
  assert.equal(account.requiresLogin, false);
  assert.equal(f.requests[0].body.username, 'fixture@example.invalid');
  assert.equal((await f.service.session()).accessToken, 'ely-access-secret');
  const contents = await readFile(f.file, 'utf8');
  for (const secret of ['test-password-secret', 'ely-access-secret', 'fixture@example.invalid']) assert.ok(!contents.includes(secret));
  assert.match(JSON.parse(contents).accounts[0].encryptedSecrets, /^[A-Za-z0-9+/]+=*$/);
  assert.ok(!JSON.stringify(f.service.state()).includes('secret'));
  assert.ok(!JSON.stringify(f.events).includes('secret'));
  const restarted = await f.reopen();
  const session = await restarted.session();
  assert.equal(session.accessToken, 'ely-refreshed-secret');
  assert.equal(session.userType, 'legacy');
  assert.equal(f.requests.at(-1).url, `${URLS.ely}refresh`);
  await restarted.remove(account.id);
  assert.equal(f.requests.at(-1).url, `${URLS.ely}invalidate`);
  assert.equal((await f.reopen()).state().accounts.length, 0);
});

for (const options of [
  { label: 'keychain is unavailable', canPersistSecrets: false },
  { label: 'encryption fails', encrypt() { throw new Error('keychain locked'); } },
]) test(`online login remains usable in memory when ${options.label}, then requires login after restart`, async t => {
  const f = await fixture(t, options);
  await f.service.loginEly('fixture', 'test-password-secret');
  assert.equal((await f.service.session()).accessToken, 'ely-access-secret');
  const data = JSON.parse(await readFile(f.file, 'utf8'));
  assert.deepEqual(Object.keys(data.accounts[0]).sort(), ['id', 'name', 'type', 'uuid']);
  const restarted = await f.reopen();
  assert.equal(restarted.state().accounts[0].requiresLogin, true);
  await assert.rejects(restarted.session(), /Sign in to this account again/);
});

test('unavailable decryption preserves account metadata without exposing unusable credentials', async t => {
  const f = await fixture(t);
  const account = await f.service.loginEly('fixture', 'test-password-secret');
  const restarted = await f.reopen({ decrypt() { throw new Error('wrong key'); } });
  assert.equal(restarted.state().accounts[0].id, account.id);
  assert.equal(restarted.state().accounts[0].requiresLogin, true);
  await assert.rejects(restarted.session(), /Sign in to this account again/);
});

test('invalid, tampered and symlinked credential storage is rejected without overwriting it', async t => {
  const f = await fixture(t);
  for (const data of ['{invalid', JSON.stringify(saved('local', null)), JSON.stringify({ version: 99, accounts: [] })]) {
    await writeFile(f.file, data);
    await assert.rejects(f.reopen(), /invalid format/);
    assert.equal(await readFile(f.file, 'utf8'), data);
  }
  if (process.platform !== 'win32') {
    await rm(f.file);
    const target = join(f.root, 'real-accounts.json');
    await writeFile(target, 'preserve');
    await symlink(target, f.file);
    await assert.rejects(f.reopen(), /read safely/);
    assert.equal(await readFile(target, 'utf8'), 'preserve');
  }
});

test('Ely validates input, profile and client token without leaking provider error bodies', async t => {
  const f = await fixture(t);
  await assert.rejects(f.service.loginEly('', 'password'), /Enter your/);
  assert.equal(f.requests.length, 0);
  f.routes.set(`${URLS.ely}authenticate`, () => json({ error: 'contains-password-secret' }, 403));
  await assert.rejects(f.service.loginEly('fixture', 'test-password-secret'), error => /sign-in failed/.test(error.message) && !error.message.includes('secret'));
  f.routes.set(`${URLS.ely}authenticate`, () => json({ selectedProfile: PROFILE, accessToken: 'token', clientToken: CLIENT_TOKEN }));
  await assert.rejects(f.service.loginEly('fixture', 'test-password-secret'), /invalid sign-in response/);
  f.routes.set(`${URLS.ely}authenticate`, request => json({ selectedProfile: { ...PROFILE, name: '../escape' }, accessToken: 'token', clientToken: request.body.clientToken }));
  await assert.rejects(f.service.loginEly('fixture', 'test-password-secret'), /invalid Minecraft profile/);
  assert.deepEqual(f.service.state().accounts, []);
});

test('concurrent session requests share one refresh and adopt refreshed profile names', async t => {
  const f = await fixture(t, { saved: saved('ely', { accessToken: 'old-secret', clientToken: CLIENT_TOKEN, expiresAt: 0 }) });
  f.routes.set(`${URLS.ely}refresh`, request => json({ selectedProfile: { ...PROFILE, name: 'RenamedPlayer' }, accessToken: 'new-secret', clientToken: request.body.clientToken }));
  const sessions = await Promise.all([f.service.session(), f.service.session(), f.service.session()]);
  assert.equal(f.requests.length, 1);
  assert.ok(sessions.every(session => session.accessToken === 'new-secret' && session.name === 'RenamedPlayer'));
  assert.equal(f.service.state().accounts[0].name, 'RenamedPlayer');
});

for (const response of [
  { label: 'definitive rejection', status: 403, body: { error: 'ForbiddenOperationException' } },
  { label: 'different profile identity', status: 200, body: { selectedProfile: { ...PROFILE, id: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' }, accessToken: 'new-secret', clientToken: CLIENT_TOKEN } },
]) test(`refresh ${response.label} removes unusable saved secrets`, async t => {
  const f = await fixture(t, { saved: saved('ely', { accessToken: 'old-secret', clientToken: CLIENT_TOKEN, expiresAt: 0 }) });
  f.routes.set(`${URLS.ely}refresh`, () => json(response.body, response.status));
  await assert.rejects(f.service.session(), error => error.code === 'login_required');
  assert.equal(f.service.state().accounts[0].requiresLogin, true);
  assert.equal(JSON.parse(await readFile(f.file, 'utf8')).accounts[0].encryptedSecrets, undefined);
});

test('transient provider errors keep refresh credentials and support retry', async t => {
  const f = await fixture(t, { saved: saved('ely', { accessToken: 'old-secret', clientToken: CLIENT_TOKEN, expiresAt: 0 }) });
  for (const status of [429, 503]) {
    f.routes.set(`${URLS.ely}refresh`, () => json({ error: 'temporary' }, status));
    await assert.rejects(f.service.session(), /account service/);
    assert.equal(f.service.state().accounts[0].requiresLogin, false);
    assert.ok(JSON.parse(await readFile(f.file, 'utf8')).accounts[0].encryptedSecrets);
  }
  f.routes.set(`${URLS.ely}refresh`, request => json({ selectedProfile: PROFILE, accessToken: 'recovered-secret', clientToken: request.body.clientToken }));
  assert.equal((await f.service.session()).accessToken, 'recovered-secret');
});

test('Microsoft requires a publisher client ID and validates the official sign-in address', async t => {
  const f = await fixture(t, { microsoftClientId: '' });
  assert.equal(f.service.state().microsoftConfigured, false);
  await assert.rejects(f.service.startMicrosoft(), /publisher must configure its own/);
  assert.equal(f.requests.length, 0);
  const configured = await f.reopen({ microsoftClientId: CLIENT_ID });
  for (const verification_uri of ['https://microsoft.com.attacker.invalid/link', 'http://microsoft.com/link', 'https://attacker@microsoft.com/link', 'https://microsoft.com:444/link']) {
    f.routes.set(URLS.device, () => json({ verification_uri, device_code: 'secret', user_code: 'CODE', expires_in: 60 }));
    await assert.rejects(configured.startMicrosoft(), /invalid sign-in response/);
  }
  assert.ok(f.requests.every(request => request.url === URLS.device && request.body.client_id === CLIENT_ID));
});

test('Microsoft device flow verifies Xbox identity, Java ownership and profile before creating a session', async t => {
  const f = await fixture(t);
  const completion = f.waitEvent(event => event.type === 'auth' && event.status === 'success');
  const code = await f.service.startMicrosoft();
  assert.deepEqual(code, { verificationUri: 'https://www.microsoft.com/link', userCode: 'ABCD-EFGH', expiresIn: 60 });
  await completion;
  assert.deepEqual(await f.service.session(), { name: PROFILE.name, uuid: PROFILE.id, accessToken: 'minecraft-access-secret', type: 'microsoft', userType: 'msa' });
  assert.deepEqual(f.requests.map(request => request.url), [URLS.device, URLS.token, URLS.xbox, URLS.xsts, URLS.minecraft, URLS.entitlements, URLS.profile]);
  assert.equal(f.requests[1].body.client_id, CLIENT_ID);
  assert.equal(f.requests[1].body.device_code, 'device-secret');
  assert.equal(f.requests[2].body.Properties.RpsTicket, 'd=oauth-access-secret');
  assert.equal(f.requests[4].body.identityToken, 'XBL3.0 x=1234567890;xsts-secret');
  assert.equal(f.requests[5].headers.Authorization, 'Bearer minecraft-access-secret');
  const disk = await readFile(f.file, 'utf8');
  assert.ok(!disk.includes('secret'));
  assert.ok(!JSON.stringify(f.events).includes('secret'));
  assert.equal((await (await f.reopen()).session()).accessToken, 'minecraft-access-secret');
});

for (const scenario of [
  { label: 'family restrictions', endpoint: URLS.xsts, status: 401, body: { XErr: 2148916238 }, message: /parent or guardian/, forbidden: URLS.minecraft },
  { label: 'Xbox identity mismatch', endpoint: URLS.xsts, body: { Token: 'token', DisplayClaims: { xui: [{ uhs: '9876543210' }] } }, message: /invalid authorization response/, forbidden: URLS.minecraft },
  { label: 'missing Java entitlement', endpoint: URLS.entitlements, body: { items: [{ name: 'product_minecraft_bedrock' }] }, message: /does not have a Minecraft Java Edition entitlement/, forbidden: URLS.profile },
  { label: 'missing Java profile', endpoint: URLS.profile, status: 404, body: { error: 'NOT_FOUND' }, message: /Java Edition profile is required/ },
]) test(`Microsoft rejects ${scenario.label} without creating a launchable account`, async t => {
  const f = await fixture(t);
  f.routes.set(scenario.endpoint, () => json(scenario.body, scenario.status || 200));
  const failure = f.waitEvent(event => event.type === 'auth' && event.status === 'error');
  await f.service.startMicrosoft();
  assert.match((await failure).message, scenario.message);
  assert.deepEqual(f.service.state().accounts, []);
  if (scenario.forbidden) assert.ok(!f.requests.some(request => request.url === scenario.forbidden));
  await assert.rejects(f.service.session(), /Add or select/);
});

test('Microsoft refresh uses its publisher ID, rechecks ownership and retains a non-rotated refresh token', async t => {
  const f = await fixture(t, { saved: saved('microsoft', { accessToken: 'old-minecraft-secret', refreshToken: 'old-refresh-secret', expiresAt: 0 }) });
  f.routes.set(URLS.token, () => json({ access_token: 'new-oauth-secret' }));
  assert.equal((await f.service.session()).accessToken, 'minecraft-access-secret');
  assert.deepEqual(f.requests[0].body, { grant_type: 'refresh_token', client_id: CLIENT_ID, refresh_token: 'old-refresh-secret', scope: 'XboxLive.signin offline_access' });
  assert.ok(f.requests.some(request => request.url === URLS.entitlements));
  const stored = JSON.parse(await readFile(f.file, 'utf8')).accounts[0];
  assert.equal(JSON.parse(decrypt(Buffer.from(stored.encryptedSecrets, 'base64'))).refreshToken, 'old-refresh-secret');
});

test('Microsoft service outages preserve refresh tokens, but revoked ownership requires fresh login', async t => {
  const f = await fixture(t, { saved: saved('microsoft', { accessToken: 'old-minecraft-secret', refreshToken: 'old-refresh-secret', expiresAt: 0 }) });
  const tokenRoute = f.routes.get(URLS.token);
  f.routes.set(URLS.token, () => json({ error: 'unavailable' }, 503));
  await assert.rejects(f.service.session(), /account service/);
  assert.equal(f.service.state().accounts[0].requiresLogin, false);
  assert.ok(JSON.parse(await readFile(f.file, 'utf8')).accounts[0].encryptedSecrets);
  f.routes.set(URLS.token, tokenRoute);
  f.routes.set(URLS.entitlements, () => json({ items: [] }));
  await assert.rejects(f.service.session(), /does not have a Minecraft Java Edition entitlement/);
  assert.equal(f.service.state().accounts[0].requiresLogin, true);
  assert.equal(JSON.parse(await readFile(f.file, 'utf8')).accounts[0].encryptedSecrets, undefined);
});

test('Microsoft pending device authorization retries until approval', async t => {
  const f = await fixture(t);
  let polls = 0;
  f.routes.set(URLS.token, () => ++polls === 1 ? json({ error: 'authorization_pending' }, 400)
    : json({ access_token: 'oauth-secret', refresh_token: 'refresh-secret' }));
  const completion = f.waitEvent(event => event.type === 'auth' && event.status === 'success');
  await f.service.startMicrosoft();
  await completion;
  assert.equal(polls, 2);
});

test('cancelling an in-flight device token request aborts transport and never adds an account', async t => {
  const f = await fixture(t);
  let markRequested;
  const requested = new Promise(resolve => { markRequested = resolve; });
  let aborted = false;
  f.routes.set(URLS.token, request => new Promise((_resolve, reject) => {
    request.signal.addEventListener('abort', () => { aborted = true; reject(new Error('cancelled')); }, { once: true });
    markRequested();
  }));
  await f.service.startMicrosoft();
  await requested;
  f.service.cancelLogin();
  assert.equal(aborted, true);
  assert.deepEqual(f.service.state().accounts, []);
  assert.equal(f.events.at(-1).status, 'cancelled');
  assert.ok(!f.requests.some(request => request.url === URLS.xbox));
});

test('cancelling while secure storage is pending prevents account publication', async t => {
  let release, markEncrypting;
  const encrypting = new Promise(resolve => { markEncrypting = resolve; });
  const blocked = new Promise(resolve => { release = resolve; });
  const f = await fixture(t, { async encrypt(value) { markEncrypting(); await blocked; return encrypt(value); } });
  await f.service.startMicrosoft();
  await encrypting;
  f.service.cancelLogin();
  release();
  // session waits for the queued storage mutation, so this observes completed publication.
  await assert.rejects(f.service.session(), /Add or select/);
  assert.deepEqual(f.service.state().accounts, []);
  assert.ok(!f.events.some(event => event.type === 'auth' && event.status === 'success'));
  await assert.rejects(readFile(f.file), { code: 'ENOENT' });
});

test('expired device codes produce a readable failure without token exchange', async t => {
  const f = await fixture(t);
  f.routes.set(URLS.device, () => json({ verification_uri: 'https://microsoft.com/link', device_code: 'secret', user_code: 'CODE', expires_in: 1, interval: 1 }));
  const failure = f.waitEvent(event => event.type === 'auth' && event.status === 'error');
  await f.service.startMicrosoft();
  assert.match((await failure).message, /expired/);
  assert.deepEqual(f.requests.map(request => request.url), [URLS.device]);
});

test('oversized and malformed provider responses produce sanitized failures', async t => {
  const f = await fixture(t);
  for (const reply of [new Response('secret-not-json'), new Response('x'.repeat(1024 * 1024 + 1)), new Response('{}', { headers: { 'content-length': String(1024 * 1024 + 1) } })]) {
    f.routes.set(`${URLS.ely}authenticate`, () => reply);
    await assert.rejects(f.service.loginEly('fixture', 'password-secret'), error => /account service/.test(error.message) && !error.message.includes('secret'));
  }
  assert.deepEqual(f.service.state().accounts, []);
});
