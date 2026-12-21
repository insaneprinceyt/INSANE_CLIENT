import {googleClaims,readLimited} from './wardrobe.js';

const platforms = ['android','windows','linux','macos'];
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const day = 86400000;
const reply = (status,body) => Response.json(body,{status,headers:{'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});

export async function launcherUsage(request,env,verify=googleClaims,now=Date.now()) {
  const url = new URL(request.url);
  try {
    if (url.pathname === '/api/usage/heartbeat') {
      if (request.method !== 'POST') return reply(405,{error:'POST required.'});
      if (request.headers.get('Content-Type')?.split(';')[0] !== 'application/json') return reply(415,{error:'JSON required.'});
      const report = JSON.parse(new TextDecoder().decode(await readLimited(request,180)));
      if (!platforms.includes(report?.platform) || typeof report.installation !== 'string' || !uuid.test(report.installation)) return reply(400,{error:'Invalid report.'});
      const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(report.installation.toLowerCase())));
      const digest = Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
      await env.DB.batch([
        env.DB.prepare('DELETE FROM launcher_activity WHERE last_seen<?').bind(now-30*day),
        env.DB.prepare('INSERT INTO launcher_activity(platform,installation_hash,last_seen) VALUES(?,?,?) ON CONFLICT(platform,installation_hash) DO UPDATE SET last_seen=excluded.last_seen WHERE excluded.last_seen-launcher_activity.last_seen >= 60000').bind(report.platform,digest,now)
      ]);
      return new Response(null,{status:204,headers:{'Cache-Control':'no-store'}});
    }
    if (url.pathname !== '/api/admin/activity') return reply(404,{error:'Not found.'});
    if (request.method !== 'GET') return reply(405,{error:'GET required.'});
    const token = request.headers.get('Authorization')?.match(/^Bearer (\S{1,8192})$/)?.[1];
    if (!token || !env.GOOGLE_WEB_CLIENT_ID) return reply(401,{error:'Sign in with Google.'});
    const claims = await verify(token,env.GOOGLE_WEB_CLIENT_ID);
    if (!claims) return reply(401,{error:'Sign in again to refresh your session.'});
    const owner = env.LAUNCHER_ADMIN_EMAIL?.trim().toLowerCase();
    if (!owner || claims.email_verified !== true || claims.email?.toLowerCase() !== owner) return reply(403,{error:'This Google account does not have admin access.'});
    const rows = await env.DB.prepare(`SELECT platform,
      SUM(last_seen>=?) AS recent, SUM(last_seen>=?) AS today, SUM(last_seen>=?) AS week, COUNT(*) AS month
      FROM launcher_activity WHERE last_seen>=? GROUP BY platform`).bind(now-15*60000,now-day,now-7*day,now-30*day).all();
    const counts = platforms.map(platform=>rows.results.find(row=>row.platform===platform) ?? {platform,recent:0,today:0,week:0,month:0});
    return reply(200,{asOf:new Date(now).toISOString(),platforms:counts});
  } catch(error) {
    if (error instanceof SyntaxError || error instanceof RangeError) return reply(400,{error:'Invalid request.'});
    return reply(503,{error:'Activity service unavailable.'});
  }
}
