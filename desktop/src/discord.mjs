import { createServer } from 'node:http';
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import DiscordRPC from 'discord-rpc';

export const clientId = '1584973896673787956';
const callback = 'http://127.0.0.1:38471/discord/callback';

export async function linkDiscord(openBrowser, signal, fetcher = fetch) {
  const verifier = randomBytes(48).toString('base64url');
  const state = randomBytes(32).toString('base64url');
  const url = new URL('https://discord.com/oauth2/authorize');
  url.search = new URLSearchParams({ client_id: clientId, redirect_uri: callback, response_type: 'code',
    prompt: 'consent', scope: 'identify', state, code_challenge_method: 'S256',
    code_challenge: createHash('sha256').update(verifier).digest('base64url') });
  const server = createServer();
  try {
    server.listen({ host: '127.0.0.1', port: 38471, exclusive: true });
    await once(server, 'listening', { signal });
    const code = await new Promise((resolve, reject) => {
      const aborted = () => reject(new Error('Discord authorization was cancelled or timed out.'));
      if (signal.aborted) return aborted();
      signal.addEventListener('abort', aborted, { once: true });
      server.on('request', (req, res) => {
        let location;
        try { location = new URL(req.url || '/', callback); }
        catch { res.writeHead(400).end(); return; }
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('Referrer-Policy', 'no-referrer');
        if (req.method !== 'GET' || req.headers.host !== '127.0.0.1:38471' || location.origin !== new URL(callback).origin ||
            location.pathname !== '/discord/callback' || location.searchParams.get('state') !== state) {
          res.writeHead(400).end('Invalid authorization request.'); return;
        }
        const value = location.searchParams.get('code');
        if (!value || location.searchParams.has('error')) {
          res.end('Authorization cancelled. Return to INSANE CLIENT.'); return aborted();
        }
        res.end('Return to INSANE CLIENT to finish linking your Discord account.');
        resolve(value);
      });
      openBrowser(url.href).catch(reject);
    });
    const token = await fetcher('https://discord.com/api/v10/oauth2/token', { method: 'POST', redirect: 'error', signal,
      body: new URLSearchParams({ grant_type: 'authorization_code', code, client_id: clientId, code_verifier: verifier, redirect_uri: callback }) });
    if (!token.ok) throw new Error('Discord could not complete authorization. Check the app’s OAuth2 public-client and redirect settings.');
    const { access_token: access } = await token.json();
    if (typeof access !== 'string' || !access) throw new Error('Discord authorization was incomplete.');
    const profile = await fetcher('https://discord.com/api/v10/users/@me', { headers: { Authorization: 'Bearer ' + access }, redirect: 'error', signal });
    if (!profile.ok) throw new Error('Could not read your authorized Discord profile.');
    const { id, username } = await profile.json();
    if (!/^\d{15,22}$/.test(id) || typeof username !== 'string' || !username.length || username.length > 80) throw new Error('Invalid Discord profile.');
    return { id, name: username, presence: false };
  } finally {
    server.close(); server.closeAllConnections();
  }
}

export class DiscordActivity {
  client = null;
  constructor(create = () => new DiscordRPC.Client({ transport: 'ipc' })) { this.create = create; }
  stop() {
    const old = this.client; this.client = null;
    if (old) void old.destroy().catch(() => {});
  }
  async play(profile, minecraft) {
    this.stop();
    if (!profile?.presence || !minecraft) return;
    const rpc = this.create();
    this.client = rpc;
    rpc.on('error', () => { if (this.client === rpc) this.stop(); });
    try {
      await rpc.login({ clientId });
      if (this.client !== rpc || rpc.user?.id !== profile.id) {
        if (this.client === rpc) this.client = null;
        await rpc.destroy().catch(() => {});
        return;
      }
      await rpc.setActivity({ details: 'Playing Minecraft ' + minecraft, state: 'Java Edition',
        startTimestamp: new Date(), instance: false });
    } catch { if (this.client === rpc) this.stop(); }
  }
}
