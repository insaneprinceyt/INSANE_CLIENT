// Look up public profiles and accept skin files only from the official texture CDN.
const namePattern = /^[A-Za-z0-9_]{3,16}$/;
const texturePattern = /^https?:\/\/textures\.minecraft\.net\/texture\/([a-f0-9]{32,64})$/i;
const pngSignature = [137,80,78,71,13,10,26,10];
const headers = (ttl) => ({'Cache-Control': ttl ? 'public, max-age='+ttl : 'no-store', 'X-Content-Type-Options':'nosniff'});

class UpstreamUnavailable extends Error {}
class LookupError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
export function validateSkinPng(png) {
  const view = new DataView(png.buffer,png.byteOffset,png.byteLength);
  if (png.length < 24 || !pngSignature.every((n,i)=>png[i]===n) || view.getUint32(12)!==0x49484452 ||
          view.getUint32(16)!==64 || ![32,64].includes(view.getUint32(20))) throw new Error('Invalid texture PNG');
}
export async function upstream(url, limit, fetcher) {
  const response = await fetcher(url, {redirect:'error', signal:AbortSignal.timeout(8000),
    headers:{'User-Agent':'INSANE-CLIENT/1.0 (+https://insane.insanehost.qzz.io)'},
    cf:{cacheEverything:true, cacheTtlByStatus:{'200-299':300,'404':45,'429':0,'500-599':0}}});
  if (response.status === 404 || response.status === 204) throw new LookupError(404,'Java profile or skin not found.');
  if (response.status === 429) throw new LookupError(429,'Minecraft is busy. Try again shortly.');
  if (response.status===403 || response.status>=500) throw new UpstreamUnavailable(new URL(url).hostname+' returned HTTP '+response.status);
  if (!response.ok) throw new Error('Unexpected upstream response');
  if (!response.body || Number(response.headers.get('content-length')) > limit) throw new Error('Invalid upstream response');
  const reader = response.body.getReader();
  const bytes = new Uint8Array(limit);
  let offset = 0;
  try {
    while (true) {
      const {value,done} = await reader.read();
      if (done) break;
      if (value.length > limit-offset) { await reader.cancel(); throw new Error('Response too large'); }
      bytes.set(value,offset); offset+=value.length;
    }
  } finally { reader.releaseLock(); }
  return bytes.subarray(0,offset);
}
export async function javaSkin(request, fetcher = fetch) {
  let response;
  const method = request.method;
  if (method !== 'GET' && method !== 'HEAD') return new Response(null,{status:405,headers:{Allow:'GET, HEAD'}});
  try {
    const path = new URL(request.url).pathname.slice('/api/skins/java/'.length).split('/');
    const [name, file] = path;
    if (!namePattern.test(name)) throw new LookupError(400,'Enter a Java username with 3–16 letters, digits or underscores.');
    if (path.length > 2 || (path.length === 2 && file !== 'skin.png')) throw new LookupError(404,'Unknown skin endpoint.');
    const json = async (url, max) => JSON.parse(new TextDecoder().decode(await upstream(url, max, fetcher)));
    let profile, session;
    try {
      try {
        profile = await json('https://api.minecraftservices.com/minecraft/profile/lookup/name/'+name,4096);
      } catch (error) {
        if (!(error instanceof UpstreamUnavailable)) throw error;
        profile = await json('https://api.mojang.com/users/profiles/minecraft/'+name,4096);
      }
      if (!/^[a-f0-9]{32}$/i.test(profile.id) || !namePattern.test(profile.name) || profile.name.toLowerCase() !== name.toLowerCase()) throw new Error('Invalid profile');
      session = await json('https://sessionserver.mojang.com/session/minecraft/profile/'+profile.id,32768);
    } catch (error) {
      if (!(error instanceof UpstreamUnavailable)) throw error;
      const result = await json('https://playerdb.co/api/player/minecraft/'+name,65536);
      const player = result.data?.player;
      if (!result.success || !player || !/^[a-f0-9]{32}$/i.test(player.raw_id) ||
          !namePattern.test(player.username) || player.username.toLowerCase()!==name.toLowerCase() ||
          (profile && profile.id.toLowerCase()!==player.raw_id.toLowerCase())) throw new Error('Invalid public profile mirror');
      profile = {id:player.raw_id, name:player.username};
      session = {id:player.raw_id,properties:player.properties};
    }
    if (session.id?.toLowerCase() !== profile.id.toLowerCase()) throw new Error('Invalid session profile');
    const property = session.properties?.find(p=>p.name==='textures');
    const payload = property && JSON.parse(atob(property.value));
    if (payload?.profileId && payload.profileId.toLowerCase()!==profile.id.toLowerCase()) throw new Error('Texture profile mismatch');
    const skin = payload?.textures?.SKIN;
    if (!skin) throw new LookupError(404,'This Java profile has no public custom skin.');
    const hash = texturePattern.exec(skin.url)?.[1];
    if (!hash) throw new Error('Invalid texture URL');
    const textureUrl = 'https://textures.minecraft.net/texture/'+hash;
    if (file) {
      const png = await upstream(textureUrl,131072,fetcher);
      validateSkinPng(png);
      response = new Response(png,{headers:{...headers(300),'Content-Type':'image/png'}});
    } else {
      response = Response.json({username:profile.name,model:skin.metadata?.model==='slim'?'slim':'classic',
        skinUrl:'/api/skins/java/'+profile.name+'/skin.png', textureUrl, command:'/skin set '+profile.name},{headers:headers(300)});
    }
  } catch (error) {
    const status = error instanceof LookupError ? error.status : error.name==='TimeoutError' ? 504 : 502;
    if (status >= 500) console.warn('Java skin lookup:',error.message);
    response = Response.json({error:error instanceof LookupError ? error.message : 'Minecraft skin lookup is unavailable. Try again shortly.'},
      {status,headers:{...headers(status===404?45:0),...(status===429?{'Retry-After':'60'}:{})}});
  }
  return method==='HEAD' ? new Response(null,{status:response.status,headers:response.headers}) : response;
}
