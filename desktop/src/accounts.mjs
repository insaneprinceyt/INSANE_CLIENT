import { createHash, randomUUID } from 'node:crypto';
import { constants, renameSync } from 'node:fs';
import { lstat, mkdir, open, unlink } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const URLS = Object.freeze({
  ely: 'https://authserver.ely.by/auth/',
  device: 'https://login.microsoftonline.com/consumers/oauth2/v2.0/devicecode',
  token: 'https://login.microsoftonline.com/consumers/oauth2/v2.0/token',
  xbox: 'https://user.auth.xboxlive.com/user/authenticate',
  xsts: 'https://xsts.auth.xboxlive.com/xsts/authorize',
  minecraft: 'https://api.minecraftservices.com/authentication/login_with_xbox',
  entitlements: 'https://api.minecraftservices.com/entitlements/mcstore',
  profile: 'https://api.minecraftservices.com/minecraft/profile',
});
const SCOPE = 'XboxLive.signin offline_access';
const MAX_ACCOUNTS = 100;
const MAX_FILE = 2 * 1024 * 1024;
const MAX_RESPONSE = 1024 * 1024;
const NAME = /^[A-Za-z0-9_]{3,16}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

class AccountError extends Error {
  constructor(message, code = 'account_error') {
    super(message);
    this.name = 'AccountError';
    this.code = code;
  }
}

function record(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function validToken(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= 65536 && !/[\s\x00-\x1f\x7f]/.test(value);
}

function normalizeUuid(value) {
  if (typeof value !== 'string') return null;
  const compact = value.replaceAll('-', '');
  if (!/^[0-9a-f]{32}$/i.test(compact) || (value.length !== 32 && !UUID.test(value))) return null;
  return compact.toLowerCase();
}

function profile(value) {
  const uuid = normalizeUuid(value?.id);
  if (!uuid || typeof value.name !== 'string' || !NAME.test(value.name)) {
    throw new AccountError('The account provider returned an invalid Minecraft profile. Try signing in again.');
  }
  return { name: value.name, uuid };
}

function duration(value, maximum = 86400) {
  return Number.isInteger(value) && value > 0 && value <= maximum;
}

function validSecrets(value, type) {
  return record(value) && validToken(value.accessToken) && Number.isFinite(value.expiresAt)
    && value.expiresAt >= 0 && (type === 'ely' ? UUID.test(value.clientToken) : validToken(value.refreshToken));
}

function publicAccount(account) {
  return { id: account.id, type: account.type, name: account.name, uuid: account.uuid,
    requiresLogin: account.type !== 'local' && !account.secrets };
}

function abortError() {
  return new AccountError('Sign-in was cancelled.', 'cancelled');
}

/** Java UUID.nameUUIDFromBytes("OfflinePlayer:" + name), without UUID dashes. */
export function offlineUuid(name) {
  if (typeof name !== 'string' || !NAME.test(name)) {
    throw new AccountError('Use a Minecraft name with 3–16 letters, numbers, or underscores.');
  }
  const bytes = createHash('md5').update(`OfflinePlayer:${name}`, 'utf8').digest();
  bytes[6] = (bytes[6] & 0x0f) | 0x30;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  return bytes.toString('hex');
}

/** Main-process only: never pass this service, its sessions, or its secrets to the renderer. */
export class AccountService {
  #root;
  #file;
  #encrypt;
  #decrypt;
  #canPersistSecrets;
  #microsoftClientId;
  #emit;
  #fetch;
  #accounts = new Map();
  #selected = null;
  #ready;
  #writes = Promise.resolve();
  #login = null;
  #refreshing = new Map();

  constructor({ root, encrypt, decrypt, canPersistSecrets = false, microsoftClientId, emit = () => {}, fetchImpl = globalThis.fetch }) {
    if (typeof root !== 'string' || !path.isAbsolute(root)) throw new AccountError('An absolute account storage directory is required.');
    this.#root = root;
    this.#file = path.join(root, 'accounts.json');
    this.#encrypt = encrypt;
    this.#decrypt = decrypt;
    this.#canPersistSecrets = canPersistSecrets;
    this.#microsoftClientId = typeof microsoftClientId === 'string' && /^[A-Za-z0-9_-]{8,128}$/.test(microsoftClientId.trim())
      ? microsoftClientId.trim() : null;
    this.#emit = emit;
    this.#fetch = fetchImpl;
    this.#ready = this.#load();
  }

  ready() { return this.#ready; }

  state() {
    return { accounts: [...this.#accounts.values()].map(publicAccount), selectedAccountId: this.#selected,
      microsoftConfigured: this.#microsoftClientId !== null };
  }

  #notify(event) {
    // A disconnected renderer must not turn a completed storage operation into a failure.
    try { this.#emit(event); } catch { /* Listener lifecycle is owned by the main process. */ }
  }

  #secureStorageAvailable() {
    try {
      return Boolean(typeof this.#canPersistSecrets === 'function' ? this.#canPersistSecrets() : this.#canPersistSecrets)
        && typeof this.#encrypt === 'function' && typeof this.#decrypt === 'function';
    } catch { return false; }
  }

  async #load() {
    await mkdir(this.#root, { recursive: true, mode: 0o700 });
    let handle;
    let contents;
    try {
      if ((await lstat(this.#file)).isSymbolicLink()) throw new Error('linked file');
      handle = await open(this.#file, constants.O_RDONLY | (constants.O_NOFOLLOW || 0));
      const info = await handle.stat();
      if (!info.isFile() || info.size > MAX_FILE) throw new Error('invalid');
      contents = await handle.readFile('utf8');
      await handle.chmod(0o600);
    } catch (error) {
      if (error.code === 'ENOENT') return;
      throw new AccountError('Account storage could not be read safely. Check the accounts.json file in the launcher data folder.');
    } finally { await handle?.close(); }
    try {
      const data = JSON.parse(contents);
      if (!record(data) || data.version !== 1 || !Array.isArray(data.accounts) || data.accounts.length > MAX_ACCOUNTS
        || !(data.selectedAccountId === null || typeof data.selectedAccountId === 'string')) throw new Error('invalid');
      const identities = new Set();
      for (const item of data.accounts) {
        if (!record(item) || !UUID.test(item.id) || this.#accounts.has(item.id)
          || !['local', 'ely', 'microsoft'].includes(item.type) || typeof item.name !== 'string' || !NAME.test(item.name)
          || !normalizeUuid(item.uuid) || (item.encryptedSecrets !== undefined
            && (typeof item.encryptedSecrets !== 'string' || item.encryptedSecrets.length > 512000
              || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(item.encryptedSecrets)))) throw new Error('invalid');
        const account = { id: item.id, type: item.type, name: item.name, uuid: normalizeUuid(item.uuid) };
        const identity = `${account.type}:${account.uuid}`;
        if (identities.has(identity) || (account.type === 'local' && account.uuid !== offlineUuid(account.name))) throw new Error('invalid');
        identities.add(identity);
        if (account.type !== 'local' && item.encryptedSecrets && this.#secureStorageAvailable()) {
          try {
            const secrets = JSON.parse(await this.#decrypt(Buffer.from(item.encryptedSecrets, 'base64')));
            if (validSecrets(secrets, account.type)) {
              account.secrets = account.type === 'ely'
                ? { accessToken: secrets.accessToken, clientToken: secrets.clientToken, expiresAt: 0 }
                : { accessToken: secrets.accessToken, refreshToken: secrets.refreshToken, expiresAt: secrets.expiresAt };
            }
          } catch { /* Keep account metadata; an unavailable keychain requires a fresh sign-in. */ }
        }
        this.#accounts.set(account.id, account);
      }
      if (data.selectedAccountId !== null && !this.#accounts.has(data.selectedAccountId)) throw new Error('invalid');
      this.#selected = data.selectedAccountId;
    } catch {
      this.#accounts.clear();
      throw new AccountError('Account storage has an unsupported or invalid format. Restore a valid accounts.json file before continuing.');
    }
  }

  async #save(accounts, selectedAccountId, beforeCommit, commit) {
    const stored = [];
    for (const account of accounts.values()) {
      const { id, type, name, uuid } = account;
      const item = { id, type, name, uuid };
      if (account.secrets && this.#secureStorageAvailable()) {
        try {
          const encrypted = await this.#encrypt(JSON.stringify(account.secrets));
          if (!Buffer.isBuffer(encrypted) || encrypted.length === 0 || encrypted.length > 380000) throw new Error('invalid');
          item.encryptedSecrets = encrypted.toString('base64');
        } catch {
          this.#notify({ type: 'log', line: 'Secure credential storage is unavailable. Online accounts will require sign-in after restarting.' });
        }
      }
      stored.push(item);
    }
    const contents = JSON.stringify({ version: 1, accounts: stored, selectedAccountId }, null, 2);
    if (Buffer.byteLength(contents) > MAX_FILE) throw new AccountError('Account storage is full. Remove an unused account and try again.');
    const temporary = path.join(this.#root, `.accounts-${randomUUID()}.tmp`);
    let handle;
    try {
      handle = await open(temporary, 'wx', 0o600);
      await handle.writeFile(contents, 'utf8');
      await handle.sync();
      await handle.close();
      handle = null;
      // Check cancellation after all asynchronous encryption/file work. Publish
      // disk and memory together so cancelling cannot leave a saved login behind.
      beforeCommit?.();
      renameSync(temporary, this.#file);
      commit();
    } catch (error) {
      if (error instanceof AccountError && error.code === 'cancelled') throw error;
      throw new AccountError('The account could not be saved. Check free space and launcher folder permissions.');
    } finally {
      await handle?.close();
      await unlink(temporary).catch(() => {});
    }
  }

  async #mutate(change, { beforeCommit, committed } = {}) {
    await this.#ready;
    const operation = this.#writes.then(async () => {
      const draft = { accounts: new Map(this.#accounts), selected: this.#selected };
      const result = change(draft);
      await this.#save(draft.accounts, draft.selected, beforeCommit, () => {
        this.#accounts = draft.accounts;
        this.#selected = draft.selected;
        committed?.();
      });
      this.#notify({ type: 'state' });
      return result;
    });
    this.#writes = operation.catch(() => {});
    return operation;
  }

  async #add(type, details, secrets, operation) {
    const validateOperation = () => {
      if (operation && (this.#login !== operation || operation.controller.signal.aborted)) throw abortError();
    };
    return this.#mutate((draft) => {
      validateOperation();
      const existing = [...draft.accounts.values()].find(account => account.type === type && account.uuid === details.uuid);
      if (!existing && draft.accounts.size >= MAX_ACCOUNTS) throw new AccountError('Remove an unused account before adding another.');
      const account = { id: existing?.id || randomUUID(), type, ...details, ...(secrets ? { secrets } : {}) };
      draft.accounts.set(account.id, account);
      draft.selected = account.id;
      return publicAccount(account);
    }, { beforeCommit: validateOperation, committed: () => { if (operation) operation.committed = true; } });
  }

  async addLocal(name) {
    const uuid = offlineUuid(name);
    return this.#add('local', { name, uuid });
  }

  async select(id) {
    return this.#mutate(draft => {
      if (typeof id !== 'string' || !draft.accounts.has(id)) throw new AccountError('Choose an existing account.');
      draft.selected = id;
      return publicAccount(draft.accounts.get(id));
    });
  }

  async remove(id) {
    let removed;
    await this.#mutate(draft => {
      removed = draft.accounts.get(id);
      if (!removed) throw new AccountError('Choose an existing account.');
      draft.accounts.delete(id);
      if (draft.selected === id) draft.selected = draft.accounts.keys().next().value || null;
    });
    if (removed.type === 'ely' && removed.secrets) {
      try {
        const result = await this.#request(`${URLS.ely}invalidate`, {
          accessToken: removed.secrets.accessToken, clientToken: removed.secrets.clientToken,
        }, { empty: true });
        if (!result.ok) throw new Error('rejected');
      } catch {
        this.#notify({ type: 'log', line: 'The account was removed locally. Ely.by could not be reached to invalidate its remote session.' });
      }
    }
  }

  async loginEly(username, password) {
    await this.#ready;
    if (typeof username !== 'string' || !username.trim() || username.length > 320
      || typeof password !== 'string' || !password || password.length > 4096) {
      throw new AccountError('Enter your Ely.by username or email and password.');
    }
    const clientToken = randomUUID();
    const result = await this.#request(`${URLS.ely}authenticate`, {
      agent: { name: 'Minecraft', version: 1 }, username: username.trim(), password, clientToken, requestUser: true,
    });
    if (!result.ok) throw new AccountError('Ely.by sign-in failed. Check your username and password, then try again.');
    const details = profile(result.data.selectedProfile);
    if (!validToken(result.data.accessToken) || result.data.clientToken !== clientToken) {
      throw new AccountError('Ely.by returned an invalid sign-in response. Try again.');
    }
    return this.#add('ely', details, { accessToken: result.data.accessToken, clientToken, expiresAt: Date.now() + 3600000 });
  }

  async startMicrosoft() {
    await this.#ready;
    if (!this.#microsoftClientId) {
      throw new AccountError('Microsoft sign-in is unavailable. The publisher must configure its own Microsoft public client ID (INSANE_MICROSOFT_CLIENT_ID).');
    }
    this.cancelLogin();
    const operation = { controller: new AbortController() };
    this.#login = operation;
    try {
      const result = await this.#request(URLS.device, { client_id: this.#microsoftClientId, scope: SCOPE },
        { form: true, signal: operation.controller.signal });
      if (!result.ok) throw new AccountError('Microsoft could not start sign-in. Check the publisher client ID configuration and try again.');
      const data = result.data;
      let verification;
      try { verification = new URL(data.verification_uri); } catch { /* Validated below. */ }
      if (!validToken(data.device_code) || typeof data.user_code !== 'string' || !/^[A-Za-z0-9 -]{1,64}$/.test(data.user_code)
        || !duration(data.expires_in, 3600) || (data.interval !== undefined && !duration(data.interval, 60))
        || !verification || verification.protocol !== 'https:' || verification.username || verification.password || verification.port
        || !['microsoft.com', 'www.microsoft.com', 'login.microsoftonline.com', 'login.live.com'].includes(verification.hostname)) {
        throw new AccountError('Microsoft returned an invalid sign-in response. Try again.');
      }
      if (this.#login !== operation || operation.controller.signal.aborted) throw abortError();
      operation.expiresAt = Date.now() + data.expires_in * 1000;
      operation.timer = setTimeout(() => operation.controller.abort('expired'), data.expires_in * 1000);
      operation.timer.unref?.();
      void this.#pollMicrosoft(operation, data.device_code, (data.interval || 5) * 1000);
      return { verificationUri: verification.href, userCode: data.user_code, expiresIn: data.expires_in };
    } catch (error) {
      if (this.#login === operation) this.#login = null;
      operation.controller.abort();
      if (error instanceof AccountError) throw error;
      throw new AccountError('Microsoft sign-in could not be started. Try again.');
    }
  }

  cancelLogin() {
    const operation = this.#login;
    if (!operation || operation.committed) return;
    this.#login = null;
    clearTimeout(operation.timer);
    operation.controller.abort('cancelled');
    this.#notify({ type: 'auth', status: 'cancelled', message: 'Microsoft sign-in cancelled.' });
  }

  async #pollMicrosoft(operation, deviceCode, interval) {
    try {
      while (this.#login === operation && !operation.controller.signal.aborted) {
        await delay(interval, undefined, { signal: operation.controller.signal });
        if (Date.now() >= operation.expiresAt) throw new AccountError('Microsoft sign-in expired. Start sign-in again.');
        const result = await this.#request(URLS.token, {
          grant_type: 'urn:ietf:params:oauth:grant-type:device_code', client_id: this.#microsoftClientId, device_code: deviceCode,
        }, { form: true, signal: operation.controller.signal });
        if (!result.ok) {
          if (result.data.error === 'authorization_pending') continue;
          if (result.data.error === 'slow_down') { interval += 5000; continue; }
          if (result.data.error === 'expired_token') throw new AccountError('Microsoft sign-in expired. Start sign-in again.');
          if (['authorization_declined', 'access_denied'].includes(result.data.error)) {
            throw new AccountError('Microsoft sign-in was declined. Start sign-in again when ready.');
          }
          throw new AccountError('Microsoft sign-in failed. Start sign-in again.');
        }
        const resultAccount = await this.#minecraftAccount(result.data, undefined, operation.controller.signal);
        await this.#add('microsoft', resultAccount.details, resultAccount.secrets, operation);
        this.#notify({ type: 'auth', status: 'success', message: 'Microsoft account connected.' });
        return;
      }
    } catch (error) {
      if (this.#login !== operation) return;
      const message = operation.controller.signal.reason === 'expired'
        ? 'Microsoft sign-in expired. Start sign-in again.'
        : error instanceof AccountError ? error.message : 'Microsoft sign-in failed. Start sign-in again.';
      this.#notify({ type: 'log', line: message });
      this.#notify({ type: 'auth', status: 'error', message });
    } finally {
      clearTimeout(operation.timer);
      if (this.#login === operation) this.#login = null;
    }
  }

  async #minecraftAccount(oauth, previousRefreshToken, signal) {
    const refreshToken = oauth.refresh_token || previousRefreshToken;
    if (!validToken(oauth.access_token) || !validToken(refreshToken)) {
      throw new AccountError('Microsoft returned an invalid account token. Sign in again.', 'login_required');
    }
    const xbox = await this.#request(URLS.xbox, {
      Properties: { AuthMethod: 'RPS', SiteName: 'user.auth.xboxlive.com', RpsTicket: `d=${oauth.access_token}` },
      RelyingParty: 'http://auth.xboxlive.com', TokenType: 'JWT',
    }, { signal });
    if (!xbox.ok) throw new AccountError('Xbox sign-in failed. Check your Microsoft account and Xbox profile settings, then try again.', 'login_required');
    const xboxHash = xbox.data.DisplayClaims?.xui?.[0]?.uhs;
    if (!validToken(xbox.data.Token) || typeof xboxHash !== 'string' || !/^[0-9]{1,32}$/.test(xboxHash)) {
      throw new AccountError('Xbox returned an invalid account response. Try again.');
    }
    const xsts = await this.#request(URLS.xsts, {
      Properties: { SandboxId: 'RETAIL', UserTokens: [xbox.data.Token] },
      RelyingParty: 'rp://api.minecraftservices.com/', TokenType: 'JWT',
    }, { signal });
    if (!xsts.ok) {
      const messages = {
        2148916233: 'An Xbox profile is required. Complete your profile at xbox.com, then sign in again.',
        2148916235: 'Xbox Live is unavailable for this account region. Review the official Xbox account settings.',
        2148916236: 'Xbox requires account verification. Review the official Microsoft account settings with a parent or guardian if needed.',
        2148916237: 'Xbox requires account verification. Review the official Microsoft account settings with a parent or guardian if needed.',
        2148916238: 'Xbox requires family account settings to be completed. Ask a parent or guardian to review account.microsoft.com/family, then try again.',
      };
      throw new AccountError(messages[xsts.data.XErr] || 'Xbox authorization failed. Review the official Microsoft and Xbox account settings, then try again.', 'login_required');
    }
    const userHash = xsts.data.DisplayClaims?.xui?.[0]?.uhs;
    if (!validToken(xsts.data.Token) || userHash !== xboxHash) throw new AccountError('Xbox returned an invalid authorization response. Try again.');
    const minecraft = await this.#request(URLS.minecraft, { identityToken: `XBL3.0 x=${userHash};${xsts.data.Token}` }, { signal });
    if (!minecraft.ok) throw new AccountError('Minecraft account sign-in failed. Try again.', 'login_required');
    if (!validToken(minecraft.data.access_token) || !duration(minecraft.data.expires_in, 172800)) {
      throw new AccountError('Minecraft returned an invalid account token. Try again.');
    }
    const authorization = `Bearer ${minecraft.data.access_token}`;
    const entitlement = await this.#request(URLS.entitlements, undefined, { signal, authorization });
    if (!entitlement.ok) throw new AccountError('Minecraft ownership could not be checked. Try again.');
    if (!Array.isArray(entitlement.data.items)
      || !entitlement.data.items.some(item => ['game_minecraft', 'product_minecraft'].includes(item?.name))) {
      throw new AccountError('This Microsoft account does not have a Minecraft Java Edition entitlement. Use an account that owns Java Edition or has an eligible active subscription.', 'login_required');
    }
    const minecraftProfile = await this.#request(URLS.profile, undefined, { signal, authorization });
    if (!minecraftProfile.ok) {
      throw new AccountError('A Minecraft Java Edition profile is required. Complete your profile at minecraft.net, then try again.', 'login_required');
    }
    return { details: profile(minecraftProfile.data), secrets: {
      accessToken: minecraft.data.access_token, refreshToken, expiresAt: Date.now() + minecraft.data.expires_in * 1000,
    } };
  }

  async session() {
    await this.#ready;
    await this.#writes;
    let account = this.#accounts.get(this.#selected);
    if (!account) throw new AccountError('Add or select an account before launching Minecraft.');
    if (account.type === 'local') return this.#sessionFields(account, '0');
    if (!account.secrets) {
      throw new AccountError('Sign in to this account again. Saved credentials are unavailable; systems without secure credential storage require sign-in after restarting.', 'login_required');
    }
    if (account.secrets.expiresAt <= Date.now() + 60000) {
      let refreshing = this.#refreshing.get(account.id);
      if (!refreshing) {
        refreshing = this.#refreshAccount(account).finally(() => this.#refreshing.delete(account.id));
        this.#refreshing.set(account.id, refreshing);
      }
      account = await refreshing;
    }
    return this.#sessionFields(account, account.secrets.accessToken);
  }

  #sessionFields(account, accessToken) {
    return { name: account.name, uuid: account.uuid, accessToken, type: account.type,
      userType: account.type === 'microsoft' ? 'msa' : 'legacy' };
  }

  async #refreshAccount(account) {
    try {
      let details;
      let secrets;
      if (account.type === 'ely') {
        const result = await this.#request(`${URLS.ely}refresh`, {
          accessToken: account.secrets.accessToken, clientToken: account.secrets.clientToken, requestUser: true,
        });
        if (!result.ok) throw new AccountError('Your Ely.by session has expired. Sign in again.', 'login_required');
        details = profile(result.data.selectedProfile);
        if (!validToken(result.data.accessToken) || result.data.clientToken !== account.secrets.clientToken) {
          throw new AccountError('Ely.by returned an invalid refreshed session. Sign in again.', 'login_required');
        }
        secrets = { accessToken: result.data.accessToken, clientToken: account.secrets.clientToken, expiresAt: Date.now() + 3600000 };
      } else {
        if (!this.#microsoftClientId) throw new AccountError('Microsoft sign-in is unavailable until the publisher configures its own client ID.');
        const result = await this.#request(URLS.token, {
          grant_type: 'refresh_token', client_id: this.#microsoftClientId, refresh_token: account.secrets.refreshToken, scope: SCOPE,
        }, { form: true });
        if (!result.ok) throw new AccountError('Your Microsoft session has expired. Sign in again.', 'login_required');
        ({ details, secrets } = await this.#minecraftAccount(result.data, account.secrets.refreshToken));
      }
      if (details.uuid !== account.uuid) throw new AccountError('The account profile changed. Remove this account and sign in again.', 'login_required');
      return await this.#mutate(draft => {
        if (draft.accounts.get(account.id)?.secrets !== account.secrets) throw new AccountError('The selected account changed. Try launching again.');
        const updated = { ...account, ...details, secrets };
        draft.accounts.set(account.id, updated);
        return updated;
      });
    } catch (error) {
      if (error instanceof AccountError && error.code === 'login_required') {
        await this.#mutate(draft => {
          if (draft.accounts.get(account.id)?.secrets === account.secrets) {
            const { secrets, ...metadata } = account;
            draft.accounts.set(account.id, metadata);
          }
        });
      }
      throw error;
    }
  }

  async #request(url, body, { form = false, signal, authorization, empty = false } = {}) {
    const controller = new AbortController();
    const abort = () => controller.abort(signal.reason);
    if (signal?.aborted) throw abortError();
    signal?.addEventListener('abort', abort, { once: true });
    const timeout = setTimeout(() => controller.abort('timeout'), 30000);
    timeout.unref?.();
    try {
      const response = await this.#fetch(url, {
        method: body === undefined ? 'GET' : 'POST', redirect: 'error', signal: controller.signal,
        headers: { Accept: 'application/json', ...(body === undefined ? {} : {
          'Content-Type': form ? 'application/x-www-form-urlencoded' : 'application/json',
        }), ...(authorization ? { Authorization: authorization } : {}) },
        ...(body === undefined ? {} : { body: form ? new URLSearchParams(body).toString() : JSON.stringify(body) }),
      });
      if (controller.signal.aborted) throw abortError();
      // Provider outages and rate limits do not mean a refresh token expired.
      // Keep credentials for retry instead of converting these into login_required.
      if (response.status === 408 || response.status === 429 || response.status >= 500) {
        await response.body?.cancel();
        throw new Error('temporary provider failure');
      }
      const declaredSize = Number(response.headers?.get('content-length'));
      if (Number.isFinite(declaredSize) && declaredSize > MAX_RESPONSE) throw new Error('too large');
      let text;
      if (response.body?.getReader) {
        const reader = response.body.getReader();
        const chunks = [];
        let length = 0;
        try {
          while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            length += value.byteLength;
            if (length > MAX_RESPONSE) { await reader.cancel(); throw new Error('too large'); }
            chunks.push(Buffer.from(value));
          }
        } finally { reader.releaseLock(); }
        text = Buffer.concat(chunks).toString('utf8');
      } else {
        text = await response.text();
        if (Buffer.byteLength(text) > MAX_RESPONSE) throw new Error('too large');
      }
      if (signal?.aborted) throw abortError();
      const data = text ? JSON.parse(text) : empty ? {} : null;
      if (!record(data)) throw new Error('invalid response');
      return { ok: response.ok, status: response.status, data };
    } catch (error) {
      if (signal?.aborted) throw abortError();
      // Never expose provider response bodies, request headers, passwords, or token-bearing URLs.
      throw new AccountError(controller.signal.reason === 'timeout'
        ? 'The account service timed out. Check your connection and try again.'
        : 'The account service could not be reached or returned an invalid response. Try again.');
    } finally {
      clearTimeout(timeout);
      signal?.removeEventListener('abort', abort);
    }
  }
}
