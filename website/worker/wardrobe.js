import {createRemoteJWKSet, jwtVerify} from 'jose';
import {encode} from 'fast-png';

const googleKeys = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'));
const tokenFormat = /^[A-Za-z0-9_-]{43}$/;
const MAX_PIXELS = 64 * 64 * 4;
const privateHeaders = {'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff'};
const reply = (status, value) => Response.json(value, {status, headers: privateHeaders});
const binaryId = bytes => btoa(String.fromCharCode(...bytes)).replaceAll('+','-').replaceAll('/','_').replace(/=+$/, '');
const randomId = () => binaryId(crypto.getRandomValues(new Uint8Array(32)));
const hash = async value => binaryId(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))));
const bearer = request => (request.headers.get('Authorization') || '').match(/^Bearer (\S{1,8192})$/)?.[1];
const day = 86400000;

export async function googleClaims(token, clientId) {
  if (!token) return null;
  try {
    const {payload} = await jwtVerify(token, googleKeys, {
      algorithms: ['RS256'], issuer: ['https://accounts.google.com','accounts.google.com'],
      audience: clientId, requiredClaims: ['sub','exp','iat']
    });
    if (payload.azp && payload.azp !== clientId) return null;
    return typeof payload.sub === 'string' && /^[0-9]{1,64}$/.test(payload.sub) ? payload : null;
  } catch { return null; }
}

async function googleOwner(token, clientId) {
  return (await googleClaims(token, clientId))?.sub ?? null;
}

export async function readLimited(request, max) {
  if (Number(request.headers.get('Content-Length')) > max) throw new RangeError();
  const reader = request.body?.getReader();
  if (!reader) return new Uint8Array();
  const buffer = new Uint8Array(max);
  let size = 0;
  try {
    while (true) {
      const {value, done} = await reader.read();
      if (done) break;
      if (value.length > max - size) { await reader.cancel(); throw new RangeError(); }
      buffer.set(value, size);
      size += value.length;
    }
    return buffer.subarray(0, size);
  } finally { reader.releaseLock(); }
}

async function skinResponse(request, bucket, key) {
  const object = await bucket.get(key, {onlyIf: request.headers});
  if (!object) return new Response(null, {status: 204, headers: privateHeaders});
  const headers = {...privateHeaders, 'Content-Type':'image/png', 'ETag':object.httpEtag};
  return new Response(object.body ?? null, {status: object.body ? 200 : 304, headers});
}

export async function wardrobe(request, env, verify = googleOwner) {
  const path = new URL(request.url).pathname.slice('/api/wardrobe/'.length);
  const method = request.method;
  const id = env.GOOGLE_WEB_CLIENT_ID || '';
  const validId = /^[0-9]+(?:-[A-Za-z0-9_-]+)?\.apps\.googleusercontent\.com$/.test(id);
  if (path === 'config' && method === 'GET') return reply(200,{clientId:validId ? id : null});
  const token = bearer(request);
  const now = Date.now();
  try {
    if (path === 'redeem' && method === 'POST') {
      const payload = JSON.parse(new TextDecoder().decode(await readLimited(request,512)));
      if (!tokenFormat.test(payload?.code || '') || !tokenFormat.test(payload?.verifier || '')) return reply(400,{error:'Invalid link.'});
      const device = randomId();
      const row = await env.DB.prepare('UPDATE wardrobe_devices SET code_hash=NULL,challenge=NULL,token_hash=?,expires=? WHERE code_hash=? AND challenge=? AND expires>? RETURNING owner')
        .bind(await hash(device), now+90*day, await hash(payload.code), await hash(payload.verifier), now).first();
      return row ? reply(200,{token:device,profileKey:await hash("launcher/"+row.owner)}) : reply(401,{error:'This link has expired. Start again in the launcher.'});
    }
    if ((path === 'device/skin' && method === 'GET') || (path === 'device' && method === 'DELETE')) {
      if (!token || !tokenFormat.test(token)) return reply(401,{error:'Link your launcher again.'});
      const digest = await hash(token);
      if (method === 'DELETE') {
        await env.DB.prepare('DELETE FROM wardrobe_devices WHERE token_hash=?').bind(digest).run();
        return reply(200,{unlinked:true});
      }
      const link = await env.DB.prepare('SELECT owner FROM wardrobe_devices WHERE token_hash=? AND expires>?').bind(digest,now).first();
      if (!link) return reply(401,{error:'Link your launcher again.'});
      return await skinResponse(request, env.BUCKET, 'wardrobe/'+link.owner+'/skin.png');
    }
    if (!validId) return reply(503,{error:'Google sign-in is awaiting site setup.'});
    const owner = await verify(token, id);
    if (!owner) return reply(401,{error:'Sign in with Google to continue.'});
    const key = 'wardrobe/'+owner+'/skin.png';
    if (path === 'skin' && method === 'GET') return await skinResponse(request,env.BUCKET,key);
    if (path === 'skin' && method === 'PUT') {
      if (request.headers.get('Content-Type') !== 'application/octet-stream') return reply(415,{error:'Invalid skin format.'});
      const pixels = await readLimited(request,MAX_PIXELS);
      const height = pixels.length/(64*4);
      if (height !== 32 && height !== 64) return reply(400,{error:'Choose a 64×64 or 64×32 skin.'});
      const png = encode({width:64,height,channels:4,data:pixels});
      await env.BUCKET.put(key,png,{httpMetadata:{contentType:'image/png'}});
      return reply(200,{saved:true});
    }
    if (path === 'skin' && method === 'DELETE') {
      await env.BUCKET.delete(key);
      return reply(200,{removed:true});
    }
    if (path === 'link' && method === 'POST') {
      const challenge = new TextDecoder().decode(await readLimited(request,43));
      if (!tokenFormat.test(challenge)) return reply(400,{error:'Open the wardrobe from the launcher to link it.'});
      const code = randomId();
      await env.DB.batch([
        env.DB.prepare('DELETE FROM wardrobe_devices WHERE expires<=?').bind(now),
        env.DB.prepare('INSERT INTO wardrobe_devices(owner,code_hash,challenge,expires) VALUES(?,?,?,?)').bind(owner,await hash(code),challenge,now+5*60000)
      ]);
      return reply(200,{code});
    }
    if (path === 'devices' && method === 'DELETE') {
      await env.DB.prepare('DELETE FROM wardrobe_devices WHERE owner=?').bind(owner).run();
      return reply(200,{unlinked:true});
    }
    return reply(404,{error:'Unknown wardrobe action.'});
  } catch (error) {
    if (error instanceof RangeError) return reply(413,{error:'Skin or request is too large.'});
    if (error instanceof SyntaxError) return reply(400,{error:'Invalid request.'});
    return reply(503,{error:'Wardrobe unavailable. Try again shortly.'});
  }
}
