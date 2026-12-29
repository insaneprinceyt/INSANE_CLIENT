import {launcherUsage} from './usage.js';
import {mineSkin} from './mineskin.js';
import {javaSkin} from './java-skin.js';
import {wardrobe} from './wardrobe.js';
// Large release files stay in R2 and are streamed directly to the browser.
async function download(request, env, release) {
  let meta = await env.BUCKET.head(release.key);
  if (!meta && release.github) {
    const fallback = () => new Response(null, {status: 302, headers: {Location: release.github, 'Cache-Control': 'no-store'}});
    if (request.method === 'HEAD') return fallback();
    try {
      // R2 checks the expected SHA-256 before it commits the first public copy.
      const source = await fetch(release.github, {headers: {'Accept-Encoding': 'identity', 'User-Agent':'INSANE-CLIENT-Release-Mirror'}});
      if (source.status !== 200 || !source.body) return fallback();
      const size = source.headers.get('Content-Length');
      if (size !== null && Number(size) !== release.size) {
        await source.body.cancel();
        return fallback();
      }
      const {readable, writable} = new FixedLengthStream(release.size);
      const [, stored] = await Promise.all([
        source.body.pipeTo(writable),
        env.BUCKET.put(release.key, readable, {
          sha256: release.sha256, customMetadata: {sha256: release.sha256},
          httpMetadata: {contentType: release.type}
        })
      ]);
      meta = stored;
    } catch {
      return fallback();
    }
  }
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
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === '/api/skins/mineskin' || url.pathname.startsWith('/api/skins/mineskin/')) return mineSkin(request);
    if (url.pathname.startsWith('/api/skins/java/')) return javaSkin(request);
    if (url.pathname === '/api/usage/heartbeat' || url.pathname === '/api/admin/activity') return launcherUsage(request, env);
    if (url.pathname.startsWith('/api/wardrobe/')) return wardrobe(request, env);
    if (url.pathname === '/api/pair' || url.pathname === '/connect.html' || url.pathname === '/connect.js') {
      return new Response('Launcher chat has been retired.', {status: 410});
    }
    // Continue expiring records from the retired service on the original schedule.
    if (ctx && env.DB && url.pathname === '/android') {
      const now = Date.now();
      ctx.waitUntil(env.DB.batch([
        env.DB.prepare('DELETE FROM packets WHERE stamp < ?').bind(now - 86400000),
        env.DB.prepare('DELETE FROM pairs WHERE expires < ?').bind(now)
      ]));
    }
    if (!['GET', 'HEAD'].includes(request.method)) {
      return new Response('Method not allowed', {status: 405, headers: {'Allow': 'GET, HEAD'}});
    }
    if (url.pathname === RELEASES.apk.path) return Response.redirect(new URL("/android", url).href, 302);
    const release = Object.values(RELEASES).find(file => file.path === url.pathname);
    if (release) return download(request, env, release);
    const pageRoutes = { '/': '/home.html', '/android': '/android.html', '/desktop': '/desktop.html', '/skins': '/skins.html', '/admin':'/admin.html', '/launcher-login':'/launcher-login.html' };
    const route = url.pathname === '/' ? '/' : url.pathname.replace(/\/$/, '');
    const path = pageRoutes[route] || url.pathname;
    const asset = ASSETS[path];
    if (!asset) return new Response('Not found', {status: 404});
    const bytes = Uint8Array.from(atob(asset.body), c => c.charCodeAt(0));
    return new Response(request.method === 'HEAD' ? null : bytes, {headers: {
      'Content-Type': asset.type,
      'X-Frame-Options':'DENY',
      'Referrer-Policy': ['/skins.html','/admin.html','/launcher-login.html'].includes(path) ? 'strict-origin-when-cross-origin' : 'no-referrer',
      'Content-Length': String(bytes.length),
      'Cache-Control': 'private, no-cache',
      'X-Content-Type-Options': 'nosniff',
      ...(path.startsWith('/download/') ? {'Content-Disposition': `attachment; filename="${path.split('/').pop()}"`} : {})
    }});
  }
};
