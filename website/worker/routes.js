// Large release files stay in R2 and are streamed directly to the browser.
async function download(request, env, release) {
  const meta = await env.BUCKET.head(release.key);
  if (!meta || meta.size !== release.size || meta.customMetadata?.sha256 !== release.sha256) {
    return new Response('The download is being prepared. Please try again shortly.', {status: 503, headers: {'Retry-After': '30'}});
  }
  const headers = new Headers({
    'Content-Type': release.type,
    'Content-Disposition': `attachment; filename="${release.filename}"`,
    'Content-Length': String(meta.size),
    'Accept-Ranges': 'bytes',
    'ETag': meta.httpEtag,
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'private, no-store'
  });
  let range;
  const requested = request.headers.get('Range');
  const ifRange = request.headers.get('If-Range');
  if (request.method === 'GET' && requested && (!ifRange || ifRange === meta.httpEtag)) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(requested);
    let start, end;
    if (match && (match[1] || match[2])) {
      if (match[1]) {
        start = Number(match[1]);
        end = match[2] ? Math.min(Number(match[2]), meta.size - 1) : meta.size - 1;
      } else {
        const suffix = Number(match[2]);
        start = Math.max(0, meta.size - suffix);
        end = meta.size - 1;
      }
    }
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end || start >= meta.size) {
      headers.delete('Content-Length');
      headers.set('Content-Range', `bytes */${meta.size}`);
      return new Response(null, {status: 416, headers});
    }
    range = {offset: start, length: end - start + 1};
    headers.set('Content-Length', String(range.length));
    headers.set('Content-Range', `bytes ${start}-${end}/${meta.size}`);
  }
  if (request.method === 'HEAD') return new Response(null, {headers});
  const object = await env.BUCKET.get(release.key, range ? {range} : undefined);
  if (!object) return new Response('Download not found.', {status: 404});
  return new Response(object.body, {status: range ? 206 : 200, headers});
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/api/pair") return pair(request, env.DB);
    if (!['GET', 'HEAD'].includes(request.method)) {
      return new Response('Method not allowed', {status: 405, headers: {'Allow': 'GET, HEAD'}});
    }
    if (url.pathname === RELEASES.apk.path) return Response.redirect(new URL("/android", url).href, 302);
    const release = Object.values(RELEASES).find(file => file.path === url.pathname);
    if (release) return download(request, env, release);
    const pageRoutes = { '/': '/home.html', '/android': '/android.html', '/desktop': '/desktop.html' };
    const route = url.pathname === '/' ? '/' : url.pathname.replace(/\/$/, '');
    const path = pageRoutes[route] || url.pathname;
    const asset = ASSETS[path];
    if (!asset) return new Response('Not found', {status: 404});
    const bytes = Uint8Array.from(atob(asset.body), c => c.charCodeAt(0));
    return new Response(request.method === 'HEAD' ? null : bytes, {headers: {
      'Content-Type': asset.type,
      'X-Frame-Options':'DENY',
      'Referrer-Policy':'no-referrer',
      'Content-Length': String(bytes.length),
      'Cache-Control': 'private, no-cache',
      'X-Content-Type-Options': 'nosniff',
      ...(path.startsWith('/download/') ? {'Content-Disposition': `attachment; filename="${path.split('/').pop()}"`} : {})
    }});
  }
};

// Invite and device secrets are generated in the launcher. Store only hashes and ciphertext.
let ready
async function pair(req, db) {
  const result=(body,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store'}})
  if(req.method!=='POST'||req.headers.get('Content-Type')!=='application/json'||Number(req.headers.get('Content-Length')||99999)>20000)return result({},400)
  const input=await req.json().catch(()=>null)
  const {room,device:token,action,after=0,box}=input||{}
  if(![room,token].every(s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s))||!Number.isSafeInteger(after)||after<0)return result({},400)
  const device=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(token))),x=>x.toString(16).padStart(2,'0')).join('')
  const now=Date.now()
  const sql=(s,...args)=>db.prepare(s).bind(...args)
  if(!ready)ready=db.batch([
    db.prepare('CREATE TABLE IF NOT EXISTS pairs (id TEXT PRIMARY KEY, owner TEXT, guest TEXT, expires INTEGER, sent INTEGER DEFAULT 0)'),
    db.prepare('CREATE TABLE IF NOT EXISTS packets (seq INTEGER PRIMARY KEY AUTOINCREMENT, room TEXT, sender INTEGER, stamp INTEGER, box TEXT)'),
    db.prepare('CREATE INDEX IF NOT EXISTS pair_messages ON packets(room,seq)'),
    db.prepare('CREATE INDEX IF NOT EXISTS pair_expiry ON pairs(expires)'),
    db.prepare('CREATE INDEX IF NOT EXISTS packet_expiry ON packets(stamp)')
  ]).catch(e=>{ready=null;throw e})
  await ready
  if(action==='create'||Math.random()<0.03)await db.batch([
    sql('DELETE FROM packets WHERE seq IN (SELECT seq FROM packets WHERE stamp<? LIMIT 200)',now-86400000),
    sql('DELETE FROM pairs WHERE id IN (SELECT id FROM pairs WHERE expires<? LIMIT 100)',now)
  ])
  if(action==='create'){
    const counts=await sql('SELECT COUNT(*) AS n FROM (SELECT id FROM pairs LIMIT 10000)').first()
    if(counts.n>=10000)return result({},429)
    const made=await sql('INSERT OR IGNORE INTO pairs(id,owner,expires) VALUES(?,?,?)',room,device,now+900000).run()
    return result({},made.meta.changes?200:409)
  }
  if(action==='join')await sql('UPDATE pairs SET guest=?,expires=? WHERE id=? AND expires>? AND owner<>? AND guest IS NULL',device,now+2592000000,room,now,device).run()
  const row=await sql('SELECT owner,guest FROM pairs WHERE id=? AND expires>? AND (owner=? OR guest=?)',room,now,device,device).first()
  if(!row)return result({},403)
  const side=Number(row.guest===device)
  if(action==='remove'){
    await db.batch([sql('DELETE FROM pairs WHERE id=?',room),sql('DELETE FROM packets WHERE room=?',room)])
    return result({})
  }
  if(action==='send'){
    if(!row.guest||typeof box!=='string'||!/^[A-Za-z0-9+/=]{38,18000}$/.test(box))return result({},400)
    const sent=await sql('UPDATE pairs SET sent=?,expires=? WHERE id=? AND sent<?',now,now+2592000000,room,now-250).run()
    if(!sent.meta.changes)return result({},429)
    await db.batch([
      sql('INSERT INTO packets(room,sender,stamp,box) SELECT id,?,?,? FROM pairs WHERE id=?',side,now,box,room),
      sql('DELETE FROM packets WHERE room=? AND seq <= (SELECT seq FROM packets WHERE room=? ORDER BY seq DESC LIMIT 1 OFFSET 80)',room,room)
    ])
    return result({})
  }
  if(!['join','read'].includes(action))return result({},400)
  const rows=await sql('SELECT seq,sender,stamp,box FROM packets WHERE room=? AND seq>? AND stamp>? ORDER BY seq LIMIT 80',room,after,now-86400000).all()
  return result({paired:!!row.guest,side,now,messages:rows.results})
}
