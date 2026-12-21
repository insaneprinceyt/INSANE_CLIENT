import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';

const platforms = {win32:'windows', darwin:'macos', linux:'linux'};
const interval = 5 * 60_000;

// Only the main process reads the installation token. Reporting is opt-in.
export function usageReporter(root, enabled, foreground, send=fetch, platform=process.platform) {
  let lastAttempt = -Infinity;
  const file = path.join(root, 'usage-installation-id');
  return async function report() {
    if (!enabled() || !foreground() || !platforms[platform] || performance.now()-lastAttempt < interval) return;
    lastAttempt = performance.now();
    try {
      let id;
      try {
        if (!fs.lstatSync(file).isFile()) return;
        id = fs.readFileSync(file,'utf8');
      } catch (error) {
        if (error.code !== 'ENOENT') return;
        id = randomUUID();
        fs.writeFileSync(file,id,{flag:'wx',mode:0o600});
      }
      await send('https://insane.insanehost.qzz.io/api/usage/heartbeat',{
        method:'POST', redirect:'error', headers:{'Content-Type':'application/json'},
        body:JSON.stringify({installation:id,platform:platforms[platform]}), signal:AbortSignal.timeout(6000)
      });
    } catch { /* A missed usage report never interrupts launch. */ }
  };
}
