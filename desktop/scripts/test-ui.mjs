import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

// Renderer contract tests only. Fixtures are injected by Playwright and never
// included in the packaged launcher. Account, download and disk behavior have
// separate service tests; this suite verifies what users can reach in the UI.
const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const screenshot = path.resolve(process.env.INSANE_UI_SCREENSHOT || path.join(root, 'test-artifacts/desktop-ui.png'));
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };
const server = http.createServer(async (req, res) => {
  try {
    const filename = path.resolve(root, `.${decodeURIComponent(new URL(req.url, 'http://localhost').pathname)}`);
    if (!filename.startsWith(root + path.sep)) { res.writeHead(403).end(); return; }
    const body = await fs.readFile(filename);
    res.writeHead(200, { 'Content-Type': mime[path.extname(filename)] || 'application/octet-stream' });
    res.end(body);
  } catch { res.writeHead(404).end(); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const browser = await chromium.launch({ headless: true,
  ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH }
    : existsSync('/usr/bin/chromium') ? { executablePath: '/usr/bin/chromium' } : {}) });
const failures = [];
let checks = 0;
let page;
try {
  page = await browser.newPage({ viewport: { width: 1240, height: 820 }, reducedMotion: 'reduce' });
  page.setDefaultTimeout(10000);
  page.on('pageerror', error => failures.push(error.message));
  page.on('console', message => { if (message.type() === 'error' && !message.text().includes('404')) failures.push(message.text()); });
  await page.addInitScript(() => {
    const clone = value => structuredClone(value);
    const listeners = new Set();
    const calls = [];
    const files = new Map();
    const state = {
      app: { name: 'INSANE CLIENT', version: '1.2.1', platform: 'linux', arch: 'x64', discord: 'https://discord.gg/kuKFvZFka', microsoftConfigured: false },
      settings: { javaPath: '', memoryMb: 4096, showSnapshots: false, theme: 'dark' },
      accounts: [], selectedAccountId: null, instances: [], selectedInstanceId: null, busy: false, runningInstanceId: null
    };
    const emit = event => { for (const listener of listeners) listener(clone(event)); };
    const projects = {
      mod: { id: 'fixtureMod', title: 'Performance fixture', slug: 'fixture-mod', description: '<img src=x onerror=alert(1)> Safe text rendering', author: 'Test author', downloads: 120000 },
      resourcepack: { id: 'fixturePack', title: 'Resource fixture', slug: 'fixture-pack', description: 'Test resources', author: 'Test author', downloads: 43000 },
      shader: { id: 'fixtureShader', title: 'Shader fixture', slug: 'fixture-shader', description: 'Test shaders', author: 'Test author', downloads: 78000 }
    };
    window.__ui = { state, calls, emit, files, failSearch: false, incompatible: false, failInstall: false, failPreset: false, holdPreset: false };
    window.insane = Object.freeze({
      onEvent(handler) { listeners.add(handler); return () => listeners.delete(handler); },
      async request(action, input = {}) {
        calls.push({ action, input: clone(input) });
        switch (action) {
          case 'state': return clone(state);
          case 'versions': return [{ id: '1.21.11', type: 'release' }, { id: '1.21.1', type: 'release' }, { id: '26w01a', type: 'snapshot' }];
          case 'fabricLoaders': return [{ version: '0.19.2', stable: true }, { version: '0.18.4', stable: true }];
          case 'createInstance': {
            const item = { id: `00000000-0000-4000-8000-${String(state.instances.length + 1).padStart(12, '0')}`, ...clone(input), status: 'created', createdAt: '2026-12-03T00:00:00Z', lastPlayed: null };
            state.instances.push(item); state.selectedInstanceId = item.id; return clone(item);
          }
          case 'installPreset': {
            state.busy = true;
            emit({ type: 'state' });
            emit({ type: 'progress', message: 'Verifying bundled INSANE CLIENT', progress: .25 });
            try {
              if (window.__ui.holdPreset) await new Promise(resolve => { window.__ui.releasePreset = resolve; });
              if (window.__ui.failPreset) throw new Error('Preset checksum did not match. Please retry.');
              let item = input.instanceId ? state.instances.find(item => item.id === input.instanceId) : state.instances.find(item => item.preset);
              if (!item) {
                item = { id: '00000000-0000-4000-8000-000000000001', name: 'INSANE CLIENT', minecraft: '1.21.11', loader: 'fabric', loaderVersion: '0.19.2', preset: true, status: 'created', createdAt: '2026-12-03T00:00:00Z', lastPlayed: null };
                state.instances.push(item);
              }
              if (item.minecraft !== '1.21.11' || item.loader !== 'fabric' || item.loaderVersion !== '0.19.2') throw new Error('Preset target is incompatible');
              item.preset = true;
              state.selectedInstanceId = item.id;
              const installed = ['insane-client-1.1.2.jar', 'fabric-api.jar'];
              files.set(`${item.id}:mod`, installed.map(name => ({ name, enabled: true, size: 4096 })));
              return { instance: clone(item), installed, skipped: [] };
            } finally { state.busy = false; emit({ type: 'state' }); }
          }
          case 'selectInstance': state.selectedInstanceId = input.id; return;
          case 'addLocalAccount': {
            const item = { id: 'local-fixture', name: input.name, type: 'local', uuid: '00000000000000000000000000000001' };
            state.accounts.push(item); state.selectedAccountId = item.id; return;
          }
          case 'searchContent': if (window.__ui.failSearch) throw new Error('Catalog temporarily unavailable'); return [clone(projects[input.kind])];
          case 'contentVersions': return window.__ui.incompatible ? [] : [{ id: `${input.kind}-v2`, name: 'Compatible release 2', version: '2', date: '2026-11-01' }, { id: `${input.kind}-v1`, name: 'Compatible release 1', version: '1', date: '2026-10-01' }];
          case 'installContent': {
            if (window.__ui.failInstall) throw new Error('Download checksum did not match');
            const key = `${input.instanceId}:${input.kind}`;
            const extension = input.kind === 'mod' ? 'jar' : 'zip';
            files.set(key, [{ name: `${input.kind}-fixture.${extension}`, enabled: true, size: 4096 }]); return;
          }
          case 'listContent': return clone(files.get(`${input.instanceId}:${input.kind}`) || []);
          case 'toggleContent': files.get(`${input.instanceId}:${input.kind}`).find(file => file.name === input.name).enabled = input.enabled; return;
          case 'removeContent': files.set(`${input.instanceId}:${input.kind}`, []); return;
          case 'saveSettings': Object.assign(state.settings, input); return;
          case 'friendsStatus': return { supported: false, installed: false, message: 'No verified World Host build for this version.' };
          case 'loginMicrosoft': return { userCode: 'TEST-CODE', verificationUri: 'https://microsoft.com/link', expiresIn: 900 };
          case 'cancelLogin': return;
          case 'checkLauncherUpdate': return 'Your launcher is up to date.';
          case 'authorizeDiscord': state.discord = { id: '123456789012345678', name: 'Player', presence: false }; return;
          case 'unlinkDiscord': delete state.discord; return;
          case 'discordPresence': state.discord.presence = input.enabled; return;
          case 'openDiscord': return;
          case 'launch': if (window.__ui.failLaunch) { emit({ type: 'progress', message: 'Preparing Java', progress: null }); throw new Error('Java download failed. Check your connection.'); } state.runningInstanceId = input.id; emit({ type: 'game', running: true, instanceId: input.id }); return;
          case 'stopGame': state.runningInstanceId = null; emit({ type: 'game', running: false, instanceId: null, reason: 'stopped', exitCode: null, signal: 'SIGTERM' }); return;
          default: throw new Error(`Unimplemented UI fixture action: ${action}`);
        }
      }
    });
  });
  const visible = async locator => { await locator.waitFor({ state: 'visible' }); checks++; };
  const navigate = async route => { await page.locator(`[data-route="${route}"]`).click(); await page.waitForFunction(route => location.hash === `#${route}`, route); };
  const lastCall = action => page.evaluate(action => window.__ui.calls.filter(call => call.action === action).at(-1), action);
  const waitCalls = (action, number) => page.waitForFunction(({ action, number }) => window.__ui.calls.filter(call => call.action === action).length === number, { action, number });
  await page.goto(`http://127.0.0.1:${server.address().port}/renderer/index.html`);
  await visible(page.getByRole('heading', { name: 'Launcher', exact: true }));
  await page.getByRole('button', { name: 'Check for updates', exact: true }).click();
  await visible(page.getByText('Your launcher is up to date.', { exact: true }));
  assert.deepEqual((await lastCall('checkLauncherUpdate')).input, {}); checks++;
  assert.equal(await page.locator('.instance-row').count(), 0); checks++;
  // The bundled preset installs before an account exists and never launches Minecraft.
  await page.evaluate(() => { window.__ui.holdPreset = true; window.__ui.failPreset = true; });
  await page.getByRole('button', { name: 'Install INSANE CLIENT', exact: true }).click();
  await visible(page.locator('.preset-status').getByText('Verifying bundled INSANE CLIENT', { exact: true }));
  assert.equal(await page.getByRole('button', { name: 'Install INSANE CLIENT', exact: true }).isDisabled(), true); checks++;
  assert.equal(await page.locator('.success-box').count(), 0); checks++;
  await page.evaluate(() => window.__ui.releasePreset());
  await visible(page.locator('.preset-status').getByRole('alert').filter({ hasText: 'Preset checksum did not match' }));
  assert.equal(await page.locator('.success-box').count(), 0); checks++;
  await page.evaluate(() => { window.__ui.holdPreset = false; window.__ui.failPreset = false; });
  await page.locator('.preset-status').getByRole('button', { name: 'Retry', exact: true }).click();
  await visible(page.getByText('Preset files verified in INSANE CLIENT.', { exact: true }).first());
  assert.deepEqual((await lastCall('installPreset')).input, {}); checks++;
  assert.equal(await page.evaluate(() => window.__ui.state.accounts.length), 0); checks++;
  assert.equal(await lastCall('launch'), undefined); checks++;
  assert.equal(await page.getByRole('dialog').count(), 0); checks++;
  assert.equal(await page.evaluate(() => window.__ui.state.instances[0].status), 'created'); checks++;
  await page.getByRole('button', { name: 'View installed mods', exact: true }).click();
  await visible(page.getByRole('checkbox', { name: 'Enable insane-client-1.1.2.jar', exact: true }));
  await visible(page.getByRole('checkbox', { name: 'Enable fabric-api.jar', exact: true }));
  await navigate('home');
  await page.getByRole('button', { name: 'Launch', exact: true }).click();
  await visible(page.getByRole('dialog', { name: 'Add an account' }));
  assert.equal(await lastCall('launch'), undefined); checks++;
  assert.equal(await page.getByRole('button', { name: 'Sign in with Microsoft', exact: true }).isDisabled(), true); checks++;
  await page.getByLabel('Player name', { exact: true }).fill('InsanePlayer');
  await page.getByRole('button', { name: 'Add local account', exact: true }).click();
  await page.locator('dialog').waitFor({ state: 'detached' });
  assert.deepEqual((await lastCall('addLocalAccount')).input, { name: 'InsanePlayer' }); checks++;

  await navigate('instances');
  async function createInstance(name, loader, minecraft, preset = false) {
    await page.getByRole('button', { name: 'New instance', exact: true }).click();
    const dialog = page.getByRole('dialog');
    if (!preset) await dialog.getByRole('button', { name: /Custom setup/ }).click();
    await dialog.getByLabel('Instance name', { exact: true }).fill(name);
    if (!preset) {
      await dialog.getByLabel('Minecraft version', { exact: true }).selectOption(minecraft);
      await dialog.getByLabel('Mod loader', { exact: true }).selectOption(loader);
    }
    if (loader === 'fabric') await page.waitForFunction(() => document.querySelector('[aria-label="Fabric loader version"]')?.disabled === false);
    await dialog.getByRole('button', { name: 'Create instance', exact: true }).click();
    await dialog.waitFor({ state: 'detached' });
    const payload = (await lastCall('createInstance')).input;
    assert.equal(payload.name, name); assert.equal(payload.minecraft, minecraft); assert.equal(payload.loader, loader); assert.equal(payload.preset, preset); checks += 4;
    if (preset) assert.equal(payload.loaderVersion, '0.19.2');
    await visible(page.locator('.launch-panel').getByRole('heading', { name, exact: true }));
  }
  await createInstance('Vanilla world', 'vanilla', '1.21.1');
  await createInstance('Fabric world', 'fabric', '1.21.1');
  await createInstance('INSANE world', 'fabric', '1.21.11', true);
  assert.equal(await page.locator('.instance-card').count(), 4); checks++;
  const instanceSearch = page.getByRole('searchbox', { name: 'Search instances', exact: true });
  await instanceSearch.pressSequentially('vanilla');
  assert.equal(await instanceSearch.evaluate(node => document.activeElement === node), true); checks++;
  assert.equal(await instanceSearch.inputValue(), 'vanilla'); checks++;
  assert.equal(await page.locator('.instance-card').count(), 1); checks++;
  await visible(page.getByText('1 of 4 instances', { exact: true }));
  assert.equal(await page.evaluate(() => window.__ui.state.selectedInstanceId), '00000000-0000-4000-8000-000000000004'); checks++;
  await instanceSearch.fill('1.21.11');
  assert.equal(await page.locator('.instance-card').count(), 2); checks++;
  await page.getByRole('tab', { name: 'Vanilla', exact: true }).click();
  await visible(page.getByRole('heading', { name: 'No matching instances', exact: true }));
  await page.getByRole('button', { name: 'Clear instance filters', exact: true }).first().click();
  assert.equal(await instanceSearch.inputValue(), ''); checks++;
  assert.equal(await page.locator('.instance-card').count(), 4); checks++;
  await page.getByRole('combobox', { name: 'Sort instances', exact: true }).selectOption('name');
  assert.deepEqual(await page.locator('.instance-card h3').allTextContents(), ['Fabric world', 'INSANE CLIENT', 'INSANE world', 'Vanilla world']); checks++;
  await page.evaluate(() => { window.__ui.state.instances[1].lastPlayed = '2026-12-05T01:00:00Z'; window.__ui.state.instances[2].lastPlayed = '2026-12-04T01:00:00Z'; window.__ui.emit({ type: 'state' }); });
  await page.waitForFunction(() => document.querySelector('.instance-card h3')?.textContent === 'Fabric world');
  await page.getByRole('combobox', { name: 'Sort instances', exact: true }).selectOption('recent');
  await visible(page.locator('.instance-card').first().getByRole('heading', { name: 'Vanilla world', exact: true }));


  // Compatibility is visible and success links retain their original target.
  await page.getByRole('tab', { name: 'Vanilla', exact: true }).click();
  assert.equal(await page.locator('.instance-card').count(), 1); checks++;
  await page.getByRole('tab', { name: 'All', exact: true }).click();
  await navigate('builtin');
  await page.getByRole('combobox', { name: 'Selected instance', exact: true }).selectOption('00000000-0000-4000-8000-000000000002');
  await page.waitForFunction(() => window.__ui.state.selectedInstanceId.endsWith('0002'));
  await page.waitForFunction(() => document.querySelector('.pack-target select')?.value.endsWith('0002'));
  assert.equal(await page.getByRole('button', { name: 'Install into selected instance', exact: true }).isDisabled(), true); checks++;
  await page.getByRole('button', { name: 'View installed mods', exact: true }).click();
  await visible(page.getByRole('checkbox', { name: 'Enable insane-client-1.1.2.jar', exact: true }));
  assert.equal((await lastCall('listContent')).input.instanceId, '00000000-0000-4000-8000-000000000001'); checks++;
  await navigate('builtin');
  await page.getByRole('combobox', { name: 'Selected instance', exact: true }).selectOption('00000000-0000-4000-8000-000000000004');
  await page.waitForFunction(() => window.__ui.state.selectedInstanceId.endsWith('0004'));
  await page.getByRole('button', { name: 'Install into selected instance', exact: true }).click();
  await visible(page.getByText('Preset files verified in INSANE world.', { exact: true }).first());
  assert.deepEqual((await lastCall('installPreset')).input, { instanceId: '00000000-0000-4000-8000-000000000004' }); checks++;

  for (const [route, kind, title] of [['mods', 'mod', 'Performance fixture'], ['resourcepacks', 'resourcepack', 'Resource fixture'], ['shaders', 'shader', 'Shader fixture']]) {
    await navigate(route);
    await visible(page.getByRole('heading', { name: title, exact: true }));
    const search = (await lastCall('searchContent')).input;
    assert.deepEqual(search, { kind, query: '', version: '1.21.11', loader: 'fabric' }); checks++;
    assert.equal(await page.locator('.project-description img').count(), 0); checks++;
    await page.getByRole('button', { name: 'Install', exact: true }).click();
    await page.getByLabel('Add-on version', { exact: true }).selectOption(`${kind}-v1`);
    await page.getByRole('button', { name: 'Install version', exact: true }).click();
    await page.getByRole('dialog').waitFor({ state: 'detached' });
    const install = (await lastCall('installContent')).input;
    assert.equal(install.kind, kind); assert.equal(install.versionId, `${kind}-v1`); assert.equal(install.instanceId, '00000000-0000-4000-8000-000000000004'); checks += 3;
    await page.getByRole('tab', { name: 'Installed', exact: true }).click();
    const filename = `${kind}-fixture.${kind === 'mod' ? 'jar' : 'zip'}`;
    const toggle = page.getByRole('checkbox', { name: `Enable ${filename}`, exact: true });
    await visible(toggle); assert.equal(await toggle.isChecked(), true); checks++;

    const installedSearch = page.getByRole('searchbox', { name: 'Search installed files', exact: true });
    await installedSearch.fill('FIXTURE');
    assert.equal(await page.locator('.file-row').count(), 1); checks++;
    await page.getByRole('combobox', { name: 'File status', exact: true }).selectOption('enabled');
    // Disabling removes this row immediately while the Enabled filter is active.
    // Assert the resulting file state below instead of waiting on a removed input.
    await toggle.click();
    await page.waitForFunction(({ kind }) => window.__ui.calls.some(call => call.action === 'toggleContent' && call.input.kind === kind && call.input.enabled === false), { kind });

    await visible(page.getByRole('heading', { name: 'No matching files', exact: true }));
    await visible(page.getByText('0 of 1 files · 0 enabled · 1 disabled', { exact: true }));
    assert.equal(await installedSearch.inputValue(), 'FIXTURE'); checks++;
    await page.getByRole('combobox', { name: 'File status', exact: true }).selectOption('disabled');
    await visible(toggle);
    await page.getByRole('button', { name: 'Refresh', exact: true }).click();
    await visible(toggle);
    assert.equal(await installedSearch.inputValue(), 'FIXTURE'); checks++;
    await navigate('home'); await navigate(route);
    await page.getByRole('tab', { name: 'Installed', exact: true }).click();
    await visible(toggle);
    assert.equal(await page.getByRole('combobox', { name: 'File status', exact: true }).inputValue(), 'disabled'); checks++;
    assert.equal(await installedSearch.inputValue(), 'FIXTURE'); checks++;
    await installedSearch.fill('missing-file');
    await visible(page.getByRole('heading', { name: 'No matching files', exact: true }));
    await page.getByRole('button', { name: 'Clear file filters', exact: true }).first().click();
    assert.equal(await installedSearch.inputValue(), ''); checks++;
    assert.equal(await page.getByRole('combobox', { name: 'File status', exact: true }).inputValue(), 'all'); checks++;
    await page.getByRole('button', { name: `Remove ${filename}`, exact: true }).click();
    await visible(page.getByRole('heading', { name: /^No .* installed yet$/ }));
  }

  // Unavailable catalog is retryable and incompatible add-ons cannot install.
  await page.evaluate(() => { window.__ui.failSearch = true; });
  await navigate('mods');
  await visible(page.getByRole('alert').filter({ hasText: 'Catalog temporarily unavailable' }));
  await page.evaluate(() => { window.__ui.failSearch = false; });
  await page.getByRole('button', { name: 'Retry', exact: true }).click();
  await visible(page.getByRole('heading', { name: 'Performance fixture', exact: true }));
  await page.evaluate(() => { window.__ui.incompatible = true; });
  await page.getByRole('button', { name: 'Install', exact: true }).click();
  await visible(page.getByText('No compatible versions are available for this instance. Try another Minecraft version or loader.', { exact: true }));
  assert.equal(await page.getByRole('button', { name: 'Install version', exact: true }).count(), 0); checks++;
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await page.evaluate(() => { window.__ui.incompatible = false; window.__ui.failInstall = true; });
  await page.getByRole('button', { name: 'Install', exact: true }).click();
  await page.getByRole('button', { name: 'Install version', exact: true }).click();
  await visible(page.getByRole('dialog').getByRole('alert').filter({ hasText: 'Download checksum did not match' }));
  assert.equal(await page.getByRole('button', { name: 'Install version', exact: true }).isEnabled(), true); checks++;
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();

  await navigate('settings');
  await page.getByLabel('Launcher theme', { exact: true }).selectOption('light');
  await page.getByLabel('Java executable path', { exact: true }).fill('/opt/java/bin/java');
  await page.getByLabel('Memory allocation', { exact: true }).fill('6144');
  await page.locator('#snapshots-setting').check();
  await page.getByRole('button', { name: 'Save settings', exact: true }).click();
  await page.locator('html.light-theme').waitFor();
  const lightContrast = await page.locator('.settings-panel').first().evaluate(node => {
    const style = getComputedStyle(node);
    const luminance = color => {
      const [r, g, b] = color.match(/[\d.]+/g).slice(0, 3).map(value => {
        const channel = Number(value) / 255;
        return channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4;
      });
      return .2126 * r + .7152 * g + .0722 * b;
    };
    const foreground = luminance(style.color), background = luminance(style.backgroundColor);
    return { background, ratio: (Math.max(foreground, background) + .05) / (Math.min(foreground, background) + .05) };
  });
  assert.ok(lightContrast.background > .7 && lightContrast.ratio >= 4.5, 'Light theme must remain light with readable text'); checks++;
  assert.deepEqual((await lastCall('saveSettings')).input, { javaPath: '/opt/java/bin/java', memoryMb: 6144, showSnapshots: true, shareUsage: false, theme: 'light' }); checks++;
  await page.getByLabel('Launcher theme', { exact: true }).selectOption('dark');
  await page.getByRole('button', { name: 'Save settings', exact: true }).click();
  await page.waitForFunction(() => !document.documentElement.classList.contains('light-theme'));

  // Provider terminal errors must replace the waiting state immediately.
  const nextStateCall = await page.evaluate(() => { window.__ui.state.app.microsoftConfigured = true; window.__ui.emit({ type: 'state' }); return window.__ui.calls.filter(call => call.action === 'state').length + 1; });
  await waitCalls('state', nextStateCall);
  await navigate('accounts');
  await page.getByRole('button', { name: 'Add account', exact: true }).click();
  await page.getByRole('button', { name: 'Sign in with Microsoft', exact: true }).click();
  await visible(page.getByText('Waiting for Microsoft sign-in…', { exact: true }));
  await page.evaluate(() => window.__ui.emit({ type: 'auth', status: 'error', message: 'Microsoft family settings require review by your parent or guardian.' }));
  await visible(page.getByRole('dialog').getByRole('alert').filter({ hasText: 'Microsoft family settings require review by your parent or guardian.' }));
  assert.equal(await page.getByText('Waiting for Microsoft sign-in…', { exact: true }).count(), 0); checks++;
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await page.getByRole('button', { name: 'Add account', exact: true }).click();
  await page.getByRole('button', { name: 'Sign in with Microsoft', exact: true }).click();
  await visible(page.getByRole('button', { name: 'Cancel sign-in', exact: true }));
  await page.getByRole('button', { name: 'Cancel sign-in', exact: true }).click();
  await waitCalls('cancelLogin', 1); checks++;

  await navigate('friends');
  await visible(page.getByText('No verified World Host build for this version.', { exact: true }));
  assert.equal(await page.getByRole('button', { name: 'Install World Host', exact: true }).count(), 0); checks++;
  await navigate('discord');
  await page.getByRole('button', { name: 'Authorize with Discord', exact: true }).click();
  await visible(page.getByText('Linked as Player', { exact: true }));
  await page.getByRole('checkbox', { name: 'Show Minecraft activity on Discord' }).check();
  await waitCalls('discordPresence', 1);
  await page.getByRole('button', { name: 'Unlink from launcher', exact: true }).click();
  await visible(page.getByRole('button', { name: 'Authorize with Discord', exact: true }));
  await page.getByRole('button', { name: 'Join our Discord', exact: true }).click();
  await waitCalls('openDiscord', 1); checks++;

  await navigate('home');
  await page.evaluate(() => { window.__ui.failLaunch = true; });
  await page.getByRole('button', { name: 'Launch', exact: true }).click();
  await visible(page.locator('#activity-message').filter({ hasText: 'Launch failed: Java download failed' }));
  assert.equal(await page.locator('#activity-progress').isVisible(), false); checks++;
  await visible(page.getByRole('button', { name: 'Retry launch', exact: true }));
  const failedLaunches = await page.evaluate(() => window.__ui.calls.filter(c => c.action === 'launch').length);
  await page.getByRole('button', { name: 'Open launch logs', exact: true }).click();
  assert.equal(await page.locator('#activity-logs').isVisible(), true); checks++;
  assert.equal(await page.evaluate(() => window.__ui.calls.filter(c => c.action === 'launch').length), failedLaunches); checks++;
  await page.evaluate(() => { window.__ui.failLaunch = false; });
  await page.getByRole('button', { name: 'Retry launch', exact: true }).click();
  await visible(page.getByRole('button', { name: 'Stop game', exact: true }));
  assert.equal(await page.getByRole('button', { name: 'Retry launch', exact: true }).isVisible(), false); checks++;
  await page.evaluate(() => { const instanceId = window.__ui.state.runningInstanceId; window.__ui.state.runningInstanceId = null; window.__ui.emit({ type: 'game', running: false, instanceId, reason: 'exited', exitCode: 1, signal: null }); });
  await visible(page.locator('#activity-message').filter({ hasText: 'Minecraft exited with code 1' }));
  await page.getByRole('button', { name: 'Retry launch', exact: true }).click();
  await visible(page.getByRole('button', { name: 'Stop game', exact: true }));

  await page.getByRole('button', { name: 'Stop game', exact: true }).click();
  await visible(page.getByRole('button', { name: 'Launch', exact: true }));
  await visible(page.locator('#activity-message').filter({ hasText: 'Minecraft was stopped.' }));
  assert.equal(await page.getByRole('button', { name: 'Retry launch', exact: true }).isVisible(), false); checks++;

  // Signals and process errors remain actionable; a clean exit is not a crash.
  for (const [event, expected] of [
    [{ reason: 'exited', exitCode: null, signal: 'SIGSEGV' }, 'Minecraft ended with signal SIGSEGV'],
    [{ reason: 'error', exitCode: null, signal: null, message: 'Runtime could not start [redacted]' }, 'Runtime could not start [redacted]'],
  ]) {
    await page.getByRole('button', { name: 'Launch', exact: true }).click();
    await visible(page.getByRole('button', { name: 'Stop game', exact: true }));
    const launches = await page.evaluate(() => window.__ui.calls.filter(call => call.action === 'launch').length);
    await page.evaluate(event => {
      const instanceId = window.__ui.state.runningInstanceId;
      window.__ui.state.runningInstanceId = null;
      window.__ui.emit({ type: 'game', running: false, instanceId, ...event });
    }, event);
    await visible(page.locator('#activity-message').filter({ hasText: expected }));
    await visible(page.getByRole('button', { name: 'Retry launch', exact: true }));
    assert.equal(await page.locator('#activity-progress').isVisible(), false); checks++;
    assert.equal(await page.evaluate(() => window.__ui.calls.filter(call => call.action === 'launch').length), launches); checks++;
    await page.getByRole('button', { name: 'Retry launch', exact: true }).click();
    await visible(page.getByRole('button', { name: 'Stop game', exact: true }));
    await page.evaluate(() => {
      const instanceId = window.__ui.state.runningInstanceId;
      window.__ui.state.runningInstanceId = null;
      window.__ui.emit({ type: 'game', running: false, instanceId, reason: 'exited', exitCode: 0, signal: null });
    });
    await visible(page.locator('#activity-message').filter({ hasText: 'Minecraft closed.' }));
    await visible(page.getByRole('button', { name: 'Launch', exact: true }));
    assert.equal(await page.getByRole('button', { name: 'Retry launch', exact: true }).isVisible(), false); checks++;
  }

  await page.setViewportSize({ width: 800, height: 600 });
  await page.evaluate(() => window.__ui.emit({ type: 'game', running: false, instanceId: window.__ui.state.selectedInstanceId, reason: 'error', exitCode: null, signal: null, message: 'Runtime could not start.' }));
  for (const name of ['Retry launch', 'Open launch logs']) {
    const action = page.getByRole('button', { name, exact: true });
    await visible(action);
    const bounds = await action.boundingBox();
    assert.ok(bounds.x >= 0 && bounds.y >= 0 && bounds.x + bounds.width <= 800 && bounds.y + bounds.height <= 600, `${name} is reachable at 800×600`); checks++;
  }
  await page.evaluate(() => window.__ui.emit({ type: 'game', running: false, instanceId: window.__ui.state.selectedInstanceId, reason: 'exited', exitCode: 0, signal: null }));
  await page.setViewportSize({ width: 1240, height: 820 });

  await page.evaluate(() => { window.__ui.emit({ type: 'progress', message: 'Verifying game files', progress: .75 }); window.__ui.emit({ type: 'log', line: 'Fixture log line' }); });
  await visible(page.getByText('75%', { exact: true }));
  if (await page.locator('#activity-logs').isVisible()) await page.getByRole('button', { name: 'Hide logs', exact: true }).click();
  await page.getByRole('button', { name: 'Show logs', exact: true }).click();
  await visible(page.getByText('Fixture log line', { exact: true }));

  for (const width of [800, 1240]) {
    await page.setViewportSize({ width, height: width === 800 ? 600 : 820 });
    for (const route of ['instances', 'builtin', 'mods', 'resourcepacks', 'shaders', 'accounts', 'friends', 'settings', 'discord', 'home']) {
      await navigate(route);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `${route} overflows at ${width}px`); checks++;
      assert.equal(await page.locator('main').evaluate(node => node.scrollWidth <= node.clientWidth), true, `${route} main content overflows at ${width}px`); checks++;
      const clippedNav = await page.locator('.nav-item').evaluateAll(nodes => nodes.filter(node => { const box = node.getBoundingClientRect(); return box.top < 0 || box.bottom > innerHeight; }).map(node => node.textContent));
      assert.deepEqual(clippedNav, [], `Unreachable navigation at ${width}px`); checks++;
    }
    await page.evaluate(() => { document.querySelector('#activity').hidden = true; document.querySelector('#main').scrollTop = 0; });
    const launchBox = await page.getByRole('button', { name: 'Launch', exact: true }).boundingBox();
    assert.ok(launchBox.y >= 0 && launchBox.y + launchBox.height <= (width === 800 ? 600 : 820), `Launch is below the viewport at ${width}px`); checks++;
  }
  await page.evaluate(() => { document.querySelector('#toasts').replaceChildren(); document.querySelector('#activity').hidden = true; });
  await fs.mkdir(path.dirname(screenshot), { recursive: true });
  await page.screenshot({ path: screenshot, fullPage: true });
  await navigate('instances');
  const clearInstanceFilters = page.getByRole('button', { name: 'Clear instance filters', exact: true }).first();
  if (await clearInstanceFilters.isEnabled()) await clearInstanceFilters.click();
  await page.getByRole('combobox', { name: 'Sort instances', exact: true }).selectOption('recent');
  await page.screenshot({ path: screenshot.replace(/(?:-ui)?\.png$/, '-instances.png'), fullPage: true });
  assert.deepEqual(failures, [], 'Renderer runtime/console errors'); checks++;
  console.log(`Desktop UI: ${checks} checks passed. Screenshot: ${screenshot}`);
} catch (error) {
  await fs.mkdir(path.dirname(screenshot), { recursive: true });
  await page?.screenshot({ path: screenshot.replace(/\.png$/, '-failure.png'), fullPage: true }).catch(() => {});
  throw error;
} finally {
  await browser.close();
  await new Promise(resolve => server.close(resolve));
}
