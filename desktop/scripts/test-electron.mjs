import { _electron as electron } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'insane-electron-'));
const artifacts = path.join(root, 'test-results');
await fs.mkdir(artifacts, { recursive: true });
const bootstrap = path.join(artifacts, `bootstrap-${process.pid}.mjs`);
const packaged = process.argv.includes('--packaged');
const executables = {
  linux: 'dist/linux-unpacked/insane-client-desktop',
  win32: 'dist/win-unpacked/INSANE CLIENT.exe',
  darwin: `dist/${process.arch === 'arm64' ? 'mac-arm64' : 'mac'}/INSANE CLIENT.app/Contents/MacOS/INSANE CLIENT`,
};
// Test-only bootstrap isolates data without adding a production IPC/test API.
await fs.writeFile(bootstrap, `import { app } from 'electron';\napp.setPath('userData', ${JSON.stringify(temporary)});\nawait import(${JSON.stringify(pathToFileURL(path.join(root, 'src/main.mjs')).href)});\n`);
let app;
try {
  const headless = process.platform === 'linux' && !process.env.DISPLAY;
  const args = [packaged ? `--user-data-dir=${temporary}` : bootstrap, ...(headless ? ['--ozone-platform=headless', '--disable-gpu'] : [])];
  // Only the isolated test process needs this in restricted Linux containers.
  if (process.env.INSANE_TEST_NO_SANDBOX === '1') args.push('--no-sandbox');
  app = await electron.launch({ args, cwd: root, timeout: 30000,
    ...(packaged ? { executablePath: path.join(root, executables[process.platform]) } : {}) });
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.waitForFunction(() => Boolean(window.insane));
  const paths = await app.evaluate(({ app }) => ({ packaged: app.isPackaged, data: app.getPath('userData'), resources: process.resourcesPath }));
  assert.equal(paths.packaged, packaged);
  assert.equal(await fs.realpath(paths.data), await fs.realpath(temporary));
  const initial = await page.evaluate(() => window.insane.request('state'));
  assert.equal(initial.app.name, 'INSANE CLIENT');
  assert.equal(initial.instances.length, 0); assert.equal(initial.accounts.length, 0);
  // Optional live download check; normal CI startup checks stay network-independent.
  if (process.env.INSANE_TEST_INSTALL_PRESET === '1') {
    const installed = await page.evaluate(() => window.insane.request('installPreset', {}));
    assert.equal(installed.instance.minecraft, '1.21.11');
    assert.equal(installed.instance.loaderVersion, '0.19.2');
    assert.equal(installed.instance.preset, true);
    assert.equal(installed.installed.length, 2);
    const repeated = await page.evaluate(() => window.insane.request('installPreset', {}));
    assert.equal(repeated.instance.id, installed.instance.id);
    assert.equal(repeated.installed.length, 0);
    assert.equal(repeated.skipped.length, 2);
    const afterPreset = await page.evaluate(() => window.insane.request('state'));
    assert.equal(afterPreset.instances.length, 1);
    assert.equal(afterPreset.accounts.length, 0);
    assert.equal(afterPreset.instances[0].status, 'created');
    console.log('Live preset IPC: official metadata, no-account install, two verified files and idempotent reuse passed.');
  }
  assert.equal(await page.evaluate(() => typeof window.require), 'undefined');
  assert.equal(await page.evaluate(() => typeof window.process), 'undefined');
  const preferences = await app.evaluate(({ BrowserWindow }) => {
    const p = BrowserWindow.getAllWindows()[0].webContents.getLastWebPreferences();
    return { sandbox: p.sandbox, contextIsolation: p.contextIsolation, nodeIntegration: p.nodeIntegration };
  });
  assert.deepEqual(preferences, { sandbox: true, contextIsolation: true, nodeIntegration: false });
  await page.evaluate(() => window.insane.request('addLocalAccount', { name: 'DesktopTest' }));
  await page.evaluate(() => window.insane.request('saveSettings', { theme: 'light', memoryMb: 2048 }));
  await page.reload();
  await page.waitForFunction(() => Boolean(window.insane));
  const updated = await page.evaluate(() => window.insane.request('state'));
  assert.equal(updated.accounts[0].name, 'DesktopTest'); assert.equal(updated.settings.memoryMb, 2048);
  const denied = await page.evaluate(() => window.insane.request('arbitraryCommand').then(() => false, () => true));
  assert.equal(denied, true);
  const bundled = packaged ? path.join(paths.resources, 'bundled') : path.join(root, 'resources');
  const manifest = JSON.parse(await fs.readFile(path.join(bundled, 'provenance.json'), 'utf8'));
  const bytes = await fs.readFile(path.join(bundled, 'insane-client-1.1.2.jar'));
  assert.equal(createHash('sha256').update(bytes).digest('hex'), manifest.output_sha256);
  await page.screenshot({ path: path.join(artifacts, `${packaged ? 'packaged' : 'electron'}-${process.platform}-${process.arch}.png`) });
  assert.deepEqual(errors, []);
  console.log(`${packaged ? 'Packaged app' : 'Electron'} ${process.platform}/${process.arch}: real preload, IPC, local account, settings, isolation and bundled client checks passed.`);
} finally {
  await app?.close();
  await fs.rm(bootstrap, { force: true });
  await fs.rm(temporary, { recursive: true, force: true });
}
