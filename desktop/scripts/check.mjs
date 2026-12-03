import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
for (const folder of ['src', 'renderer', 'scripts', 'test']) {
  for (const name of await fs.readdir(path.join(root, folder))) {
    if (!/\.(?:mjs|cjs|js)$/.test(name)) continue;
    const result = spawnSync(process.execPath, ['--check', path.join(root, folder, name)], { stdio: 'inherit', shell: false });
    if (result.status !== 0) process.exit(result.status || 1);
  }
}
console.log('Desktop JavaScript syntax checks passed.');
