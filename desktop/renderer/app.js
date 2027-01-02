const bridge = window.insane;
const $ = (selector, root = document) => root.querySelector(selector);
const main = $('#main');
const routes = { home: 'Home', instances: 'Instances', builtin: 'Built-in pack', mods: 'Mods', resourcepacks: 'Resource packs', shaders: 'Shaders', accounts: 'Accounts', friends: 'Friends', settings: 'Settings', discord: 'Discord' };
const contentKinds = { mods: 'mod', resourcepacks: 'resourcepack', shaders: 'shader' };
const kindLabels = { mod: 'mods', resourcepack: 'resource packs', shader: 'shaders' };
let state = null;
let route = validRoute();
let renderId = 0;
let refreshPromise = null;
let refreshAgain = false;
let refreshTimer;
let dialogSerial = 0;
let contentView = 'discover';
let logLines = [];
let currentDialog = null;
let allVersions = null;
let instanceFilter = 'all';
let instanceQuery = '';
let instanceSort = 'recent';
let launchFailure = null;
const installedFilters = new Map();
let presetInstall = { status: 'idle', message: '', target: null, result: null };
const catalog = new Map();
const pending = new Set();
const systemTheme = matchMedia('(prefers-color-scheme: light)');

function element(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value == null || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key.startsWith('on') && typeof value === 'function') node.addEventListener(key.slice(2), value);
    else if (key === 'checked' || key === 'disabled' || key === 'hidden' || key === 'required') node[key] = Boolean(value);
    else if (key === 'value') node.value = value;
    else node.setAttribute(key, value === true ? '' : String(value));
  }
  for (const child of children.flat(Infinity)) {
    if (child == null || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

const iconPaths = {
  play: ['M8 5l11 7-11 7z'], cube: ['M12 3 3 8v8l9 5 9-5V8z', 'M3 8l9 5 9-5M12 13v8M7.5 5.5l9 5'],
  grid: ['M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z'],
  puzzle: ['M9 3h6v4a2.5 2.5 0 1 1 4 2v6h-4a2.5 2.5 0 1 1-4 4H5v-6a2.5 2.5 0 1 1-2-4V5h6z'],
  image: ['M4 3h16v18H4zM4 16l5-5 4 4 3-3 4 4M8 7h.01'],
  sun: ['M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6 7 7M17 17l1.4 1.4M5.6 18.4 7 17M17 7l1.4-1.4', 'M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0'],
  user: ['M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0M4 21v-2a8 8 0 0 1 16 0v2'],
  users: ['M15 8a3 3 0 1 1-6 0 3 3 0 0 1 6 0M6 21v-3a6 6 0 0 1 12 0v3M18 4a3 3 0 0 1 0 6M21 19v-2a5 5 0 0 0-3-4M6 4a3 3 0 0 0 0 6M3 19v-2a5 5 0 0 1 3-4'],
  settings: ['M9 3h6l1 3 3 1 2 5-2 5-3 1-1 3H9l-1-3-3-1-2-5 2-5 3-1z', 'M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0'],
  discord: ['M8 5 5 6C3 10 2 14 3 18l5 2 1-2M16 5l3 1c2 4 3 8 2 12l-5 2-1-2M7 7c3-1 7-1 10 0M7 17c3 1 7 1 10 0M8 12v2M16 12v2'],
  arrow: ['M5 12h14M13 6l6 6-6 6'], plus: ['M12 5v14M5 12h14'], chevron: ['M9 5l7 7-7 7'],
  down: ['M6 9l6 6 6-6'], close: ['M6 6l12 12M18 6 6 18'], check: ['M5 12l4 4L19 6'],
  info: ['M12 8h.01M12 11v6', 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0'],
  search: ['M20 20l-5-5', 'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0'],
  folder: ['M3 7V5h7l2 3h9v12H3z'], download: ['M12 3v12M7 10l5 5 5-5M4 16v5h16v-5'],
  trash: ['M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7'], edit: ['m15 4 5 5M4 20l5-1L21 7l-5-5L4 14z'],
  external: ['M14 3h7v7M21 3 11 13M10 3H3v18h18v-7'], file: ['M5 2h9l5 5v15H5zM14 2v6h5M9 13h6M9 17h6'],
  stop: ['M6 6h12v12H6z'], shield: ['M12 2 3 6v6c0 5 9 10 9 10s9-5 9-10V6zM8 12l3 3 5-6'],
  refresh: ['M20 7v5h-5M4 17v-5h5M5 7a8 8 0 0 1 13-2l2 2M4 17l2 2a8 8 0 0 0 13-2'],
};

function icon(name, size = 18) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  for (const [key, value] of Object.entries({ viewBox: '0 0 24 24', width: size, height: size, 'aria-hidden': 'true' })) svg.setAttribute(key, value);
  for (const d of iconPaths[name] || iconPaths.cube) {
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', d);
    svg.append(path);
  }
  return svg;
}

function button(label, onClick, options = {}) {
  return element('button', { type: 'button', class: `button ${options.class || ''}`, disabled: options.disabled, title: options.title, 'aria-label': options.ariaLabel, onclick: onClick }, options.icon && icon(options.icon, options.iconSize || 16), label);
}
function textButton(label, onClick, iconName = null) { return button(label, onClick, { class: 'text-button', icon: iconName }); }
function badge(text, muted = false) { return element('span', { class: `badge ${muted ? 'muted' : ''}` }, text); }
function loading(text = 'Loading…') { return element('div', { class: 'loading-state', role: 'status' }, element('span', { class: 'spinner' }), text); }
function notice(text) { return element('div', { class: 'notice' }, icon('info', 16), element('div', {}, text)); }
function errorMessage(error) { return typeof error?.message === 'string' ? error.message : 'Something went wrong. Please try again.'; }
function errorBox(error, retry) { return element('div', { class: 'error-box', role: 'alert' }, icon('info', 18), element('p', {}, errorMessage(error)), retry && button('Retry', retry, { class: 'small', icon: 'refresh' })); }
function empty(title, description, action, compact = false, symbol = 'cube') {
  return element('section', { class: `empty-state ${compact ? 'compact' : ''}` }, element('div', { class: 'empty-icon' }, icon(symbol, 26)), element('h2', {}, title), element('p', {}, description), action);
}
function heading(title, subtitle, action, eyebrow) {
  return element('div', { class: 'page-heading' }, element('div', {}, eyebrow && element('div', { class: 'eyebrow' }, eyebrow), element('h1', {}, title), subtitle && element('p', { class: 'page-subtitle' }, subtitle)), action);
}
function initials(name = '?') { return name.trim().slice(0, 2).toUpperCase(); }
function account() { return state.accounts.find(item => item.id === state.selectedAccountId); }
function instance() { return state.instances.find(item => item.id === state.selectedInstanceId); }
function busy() { return state.busy || pending.has('launch') || pending.has('createInstance') || pending.has('installPreset'); }
function instanceLabel(item) { return `${item.minecraft} · ${item.loader === 'fabric' ? 'Fabric' : 'Vanilla'}${item.preset ? ' · INSANE' : ''}`; }
function accountLabel(item) { return item.requiresLogin ? 'Sign in again to play' : item.type === 'local' ? 'Local account' : item.type === 'ely' ? 'Ely.by account' : 'Microsoft account'; }
function dateLabel(value) { const date = new Date(value); return Number.isFinite(date.getTime()) ? date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : 'Never played'; }
function compactNumber(value) { return new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 }).format(Number(value) || 0); }
function fileSize(bytes) { return bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`; }

function toast(message, isError = false) {
  const node = element('div', { class: `toast ${isError ? 'error' : ''}`, role: isError ? 'alert' : 'status' }, icon(isError ? 'info' : 'check', 17), element('span', {}, message));
  node.append(button('', () => node.remove(), { class: 'icon-only', icon: 'close', ariaLabel: 'Dismiss notification' }));
  $('#toasts').append(node);
  if (!isError) setTimeout(() => node.remove(), 5500);
  return node;
}

async function request(action, payload = {}) {
  if (!bridge?.request) throw new Error('The desktop bridge is unavailable. Open INSANE CLIENT using the installed desktop application.');
  return bridge.request(action, payload);
}

async function act(action, payload = {}, trigger, success) {
  if (trigger?.disabled) return null;
  if (trigger) trigger.disabled = true;
  pending.add(action);
  if (action === 'launch') clearLaunchFailure();
  try {
    const result = await request(action, payload);
    if (success) toast(success);
    await refresh();
    return result;
  } catch (error) {
    if (action === 'launch') showLaunchFailure(payload.id, `Launch failed: ${errorMessage(error)}`);
    else toast(errorMessage(error), true);
    return null;
  } finally {
    pending.delete(action);
    if (action === 'launch' && state) { renderShell(); render(); }
    if (trigger?.isConnected) trigger.disabled = false;
  }
}

async function refresh() {
  if (refreshPromise) { refreshAgain = true; return refreshPromise; }
  refreshPromise = (async () => {
    try {
      state = await request('state');
      applyTheme();
      renderShell();
      render();
    } catch (error) {
      if (!state) main.replaceChildren(heading('Let’s get connected', 'The launcher could not load your data.'), errorBox(error, refresh));
      else toast(errorMessage(error), true);
    } finally { refreshPromise = null; }
  })();
  await refreshPromise;
  if (refreshAgain) { refreshAgain = false; return refresh(); }
}

function applyTheme() {
  const theme = state?.settings?.theme || 'dark';
  document.documentElement.classList.toggle('light-theme', theme === 'light' || (theme === 'system' && systemTheme.matches));
}
systemTheme.addEventListener('change', applyTheme);

function validRoute() { const candidate = location.hash.slice(1); return candidate in routes ? candidate : 'home'; }
function navigate(next) {
  if (!(next in routes)) return;
  if (route !== next) { contentView = 'discover'; location.hash = next; }
  else if (state) render();
}

function renderShell() {
  for (const node of document.querySelectorAll('[data-route]')) {
    const active = node.dataset.route === route;
    node.classList.toggle('active', active);
    if (active) node.setAttribute('aria-current', 'page'); else node.removeAttribute('aria-current');
  }
  $('#page-label').textContent = routes[route];
  const selected = account();
  const label = selected?.name || 'Add your account';
  $('#top-account').replaceChildren(element('span', { class: 'avatar', 'aria-hidden': 'true' }, initials(selected?.name)), element('span', { class: 'account-copy' }, element('strong', {}, label), element('small', {}, selected ? accountLabel(selected) : 'Sign in when you’re ready to play')), icon('down', 14));
  $('#top-account').setAttribute('aria-label', selected ? `Manage account: ${selected.name}` : 'Add an account');
  $('#build-version').textContent = `v${state.app.version}`;
  $('#top-tools').replaceChildren(
    button('', () => navigate('mods'), { class: 'icon-only', icon: 'download', ariaLabel: 'Browse add-ons', title: 'Browse add-ons' }),
    button('', event => act('openFolder', instance() ? { instanceId: instance().id } : {}, event.currentTarget), { class: 'icon-only', icon: 'folder', ariaLabel: 'Open selected instance folder', title: 'Open instance folder' }),
    button('', () => navigate('settings'), { class: 'icon-only', icon: 'settings', ariaLabel: 'Launcher settings', title: 'Launcher settings' }));
  $('#footer-status').textContent = state.runningInstanceId ? 'Minecraft is running' : state.busy ? 'Working on your game' : launchFailure ? 'Launch needs attention' : 'Ready when you are';
  updateActivityActions();
}

function render() {
  if (!state) return;
  renderId += 1;
  renderShell();
  const pages = { home: renderHome, instances: renderInstances, builtin: renderBuiltin, accounts: renderAccounts, friends: renderFriends, settings: renderSettings, discord: renderDiscord };
  if (contentKinds[route]) renderContent(contentKinds[route]); else (pages[route] || renderHome)();
}

function renderHome() {
  const selected = instance();
  const library = element('section', { class: 'library-panel', 'aria-label': 'Your instances' },
    element('div', { class: 'panel-heading' }, element('h2', {}, 'Your instances', element('span', { class: 'count' }, state.instances.length)), textButton('Manage', () => navigate('instances'), 'arrow')),
    state.instances.length ? element('div', { class: 'home-instance-list' }, state.instances.map(item => instanceRow(item))) : empty('No instances yet', 'Install the built-in INSANE pack or create a Vanilla or Fabric instance.', button('New instance', createInstanceDialog, { icon: 'plus', class: 'small' }), true));
  const tools = element('section', { class: 'content-tools', 'aria-label': 'Content tools' },
    element('div', { class: 'panel-heading' }, element('h2', {}, 'Add-ons'), element('small', {}, selected ? `For ${selected.minecraft}` : 'Make it yours')),
    element('div', { class: 'tool-grid' }, [['mods', 'puzzle', 'Mods'], ['resourcepacks', 'image', 'Resource packs'], ['shaders', 'sun', 'Shaders'], ['friends', 'users', 'Friends']].map(([target, symbol, label]) => button(label, () => navigate(target), { class: 'tool-tile', icon: symbol }))));
  const scene = element('section', { class: 'night-scene', 'aria-label': 'Launcher' },
    element('div', { class: 'scene-header' }, element('h1', {}, 'Launcher'), updateButton()),
    launchPanel());
  main.replaceChildren(scene, element('div', { class: 'scene-library' }, library, presetCard(), tools));
}

function instanceRow(item, editable = false) {
  const selected = item.id === state.selectedInstanceId;
  const running = item.id === state.runningInstanceId;
  const select = element('button', { class: 'instance-select', type: 'button', disabled: busy(), onclick: event => act('selectInstance', { id: item.id }, event.currentTarget), 'aria-label': `Select ${item.name}`, 'aria-pressed': String(selected) },
    element('div', { class: `game-icon ${item.preset ? 'preset-icon' : ''}` }, item.preset ? element('img', { src: '../assets/logo.svg', alt: '' }) : icon('cube', 24)),
    element('span', { class: 'row-body' }, element(editable ? 'h3' : 'strong', {}, item.name), element('small', {}, instanceLabel(item))),
    running ? badge('RUNNING') : element('span', { class: `selection-radio ${selected ? 'checked' : ''}`, 'aria-hidden': 'true' }));
  return element(editable ? 'article' : 'div', { class: `${editable ? 'instance-card' : 'instance-row'} ${selected ? 'selected' : ''}` }, select,
    editable && element('div', { class: 'instance-actions' },
      button('', () => renameDialog(item), { class: 'small icon-only', icon: 'edit', ariaLabel: `Rename ${item.name}`, title: 'Rename instance', disabled: busy() || running }),
      button('', event => act('openFolder', { instanceId: item.id }, event.currentTarget), { class: 'small icon-only', icon: 'folder', ariaLabel: `Open ${item.name} folder`, title: 'Open instance folder' }),
      button('', event => act('deleteInstance', { id: item.id }, event.currentTarget), { class: 'small icon-only danger', icon: 'trash', ariaLabel: `Delete ${item.name}`, title: 'Delete instance', disabled: busy() || running })));
}

function launchPanel() {
  const selected = instance();
  const selectedAccount = account();
  const running = Boolean(state.runningInstanceId);
  const launch = button(running ? 'Stop game' : busy() ? 'Working…' : selected ? 'Launch' : 'Create instance', async event => {
    if (running) return act('stopGame', {}, event.currentTarget);
    if (!selected) return createInstanceDialog();
    await launchInstance(selected.id, event.currentTarget);
  }, { class: 'primary launch-button', icon: running ? 'stop' : selected ? 'play' : 'plus', disabled: busy() && !running });
  const detail = (label, value) => element('div', {}, element('dt', {}, label), element('dd', {}, value));
  return element('section', { class: 'launch-panel', 'aria-label': 'Selected instance' },
    element('div', { class: 'panel-heading' }, element('span', { class: 'section-label' }, 'SELECTED INSTANCE'), selected && badge(selected.preset ? 'INSANE' : selected.loader === 'fabric' ? 'FABRIC' : 'VANILLA', !selected.preset)),
    element('div', { class: 'selected-art' }, element('img', { src: '../assets/logo.svg', alt: 'INSANE CLIENT' }), element('span', {}, 'MINECRAFT: JAVA EDITION')),
    element('div', { class: 'launch-details' }, element('h2', {}, selected?.name || 'Choose your Minecraft'), element('p', {}, selected ? selected.preset ? 'INSANE CLIENT preset' : 'Custom instance' : 'Keep every setup in its own space.')),
    element('dl', { class: 'instance-specs' }, detail('Minecraft', selected?.minecraft || '—'), detail('Loader', selected ? selected.loader === 'fabric' ? `Fabric ${selected.loaderVersion || ''}` : 'Vanilla' : '—'), detail('Memory', `${(Number(state.settings.memoryMb) / 1024).toFixed(1)} GB`)),
    element('div', { class: 'launch-bottom' }, selected && button('Manage add-ons', () => navigate('mods'), { icon: 'puzzle', class: 'wide subtle' }), launch,
      element('p', { class: 'launcher-hint' }, selectedAccount?.requiresLogin ? 'Sign in again before launching.' : selectedAccount ? `Playing as ${selectedAccount.name}${selectedAccount.type === 'local' ? ' · local' : ''}` : 'Add an account when you launch.'),
      selected?.status !== 'ready' && selected && element('p', { class: 'launch-preparation' }, 'First launch downloads Minecraft and prepares Java.')));
}

function presetCard() {
  return element('section', { class: 'preset-card', 'aria-label': 'Built-in INSANE pack' },
    element('div', { class: 'preset-card-copy' }, element('span', { class: 'section-label' }, 'BUILT-IN PACK'), element('h2', {}, 'INSANE CLIENT'), element('p', {}, 'PYES-based client · 1.21.11 · Fabric 0.19.2+')),
    element('div', { class: 'preset-card-actions' }, button('Install INSANE CLIENT', () => installPreset(), { icon: 'download', class: 'primary small', disabled: busy() || Boolean(state.runningInstanceId) }), textButton('Pack details', () => navigate('builtin'), 'arrow')));
}

function presetCompatible(item) {
  return Boolean(item && item.minecraft === '1.21.11' && item.loader === 'fabric' && compareVersion(item.loaderVersion || '0', '0.19.2') >= 0);
}

async function installPreset(instanceId) {
  if (busy() || state.runningInstanceId) return;
  presetInstall = { status: 'working', message: 'Preparing the INSANE CLIENT preset…', target: instanceId || null, result: null };
  pending.add('installPreset');
  if (route !== 'builtin') { route = 'builtin'; location.hash = 'builtin'; }
  render();
  handleEvent({ type: 'progress', message: presetInstall.message, progress: null });
  try {
    const result = await request('installPreset', instanceId ? { instanceId } : {});
    presetInstall = { ...presetInstall, status: 'success', result, message: `Preset files verified in ${result.instance.name}.` };
    handleEvent({ type: 'progress', message: presetInstall.message, progress: 1 });
    toast(presetInstall.message);
  } catch (error) {
    presetInstall = { ...presetInstall, status: 'error', message: errorMessage(error) };
    $('#activity-message').textContent = 'Preset installation failed. Retry from Built-in pack.';
    $('#activity-progress').hidden = true;
    $('#activity-percent').textContent = '';
  } finally {
    pending.delete('installPreset');
    await refresh();
  }
}

function renderBuiltin() {
  const selected = instance();
  const canUseSelected = presetCompatible(selected);
  const installedInstance = state.instances.find(item => item.id === presetInstall.result?.instance?.id);
  async function openInstalled(target) {
    try {
      await request('selectInstance', { id: installedInstance.id });
      await refresh();
      if (target === 'mods') { contentView = 'installed'; location.hash = 'mods'; }
      else navigate('home');
    } catch (error) { toast(errorMessage(error), true); }
  }
  const progress = element('div', { class: 'preset-status', 'aria-live': 'polite' });
  if (presetInstall.status === 'working') progress.append(loading(presetInstall.message));
  else if (presetInstall.status === 'error') progress.append(errorBox(new Error(presetInstall.message), () => installPreset(presetInstall.target)));
  else if (presetInstall.status === 'success' && installedInstance) progress.append(element('div', { class: 'success-box', role: 'status' }, icon('check', 20), element('div', {}, element('strong', {}, presetInstall.message), element('p', {}, 'Client and Fabric API were verified. Launch checks them again and prepares Minecraft and Java when needed.'))), button('View installed mods', () => openInstalled('mods'), { icon: 'puzzle', disabled: busy() }), button('Go to launcher', () => openInstalled('home'), { icon: 'play', class: 'primary', disabled: busy() }));
  main.replaceChildren(heading('Built-in pack', 'The existing INSANE CLIENT preset, available directly in your launcher.'),
    element('div', { class: 'pack-layout' }, element('section', { class: 'pack-panel' },
      element('div', { class: 'pack-title' }, element('div', { class: 'pack-logo' }, element('img', { src: '../assets/logo.svg', alt: '' })), element('div', {}, badge('INCLUDED WITH INSANE'), element('h2', {}, 'INSANE CLIENT'), element('p', {}, 'The original PYES-based client preset.'))),
      element('div', { class: 'pack-tags' }, badge('Minecraft 1.21.11', true), badge('Fabric 0.19.2+', true), badge('Client 1.1.2', true)),
      element('p', { class: 'pack-description' }, 'Install the bundled INSANE client and its required Fabric API into a dedicated instance. The installer checks the files before marking the operation complete.'),
      element('ul', { class: 'pack-contents' }, element('li', {}, icon('puzzle', 18), element('div', {}, element('strong', {}, 'INSANE CLIENT'), element('small', {}, 'Bundled PYES-based client · version 1.1.2'))), element('li', {}, icon('cube', 18), element('div', {}, element('strong', {}, 'Fabric API'), element('small', {}, 'Verified download · internet required')))),
      notice('Install the preset without an account. An account is needed to launch; Minecraft and Java are prepared on first launch.'), progress),
    element('section', { class: 'pack-install-panel' }, element('h2', {}, 'Install preset'), element('p', {}, 'Create or reuse the dedicated INSANE instance.'),
      button('Install INSANE CLIENT', () => installPreset(), { class: 'primary wide', icon: 'download', disabled: busy() || Boolean(state.runningInstanceId) }),
      element('div', { class: 'pack-target' }, element('span', { class: 'section-label' }, 'OR USE YOUR SELECTED INSTANCE'), instanceSelect(event => act('selectInstance', { id: event.target.value }, event.target)),
        element('p', { class: 'field-hint' }, canUseSelected ? `${selected.name} is compatible with this preset.` : 'Requires Minecraft 1.21.11 and Fabric 0.19.2 or newer.'),
        button('Install into selected instance', () => installPreset(selected.id), { class: 'wide', icon: 'download', disabled: !canUseSelected || busy() || Boolean(state.runningInstanceId) })),
      element('p', { class: 'field-hint' }, 'Other Minecraft versions remain available through custom Vanilla and Fabric instances.'))));
}

function renderInstances() {
  const list = element('div', { class: 'instance-grid' });
  const tabs = element('div', { class: 'tabs instance-tabs', role: 'tablist', 'aria-label': 'Instance type' });
  const search = element('input', { type: 'search', class: 'input', value: instanceQuery, placeholder: 'Find by name or version…', 'aria-label': 'Search instances' });
  const sort = element('select', { 'aria-label': 'Sort instances' });
  options(sort, [{ value: 'recent', label: 'Recently played' }, { value: 'name', label: 'Name (A–Z)' }], instanceSort);
  const count = element('span', { class: 'filter-count', role: 'status' });
  const clear = button('Clear instance filters', clearFilters, { class: 'text-button', icon: 'close' });
  function clearFilters() { instanceQuery = ''; instanceFilter = 'all'; search.value = ''; draw(); search.focus(); }
  function draw() {
    const query = instanceQuery.trim().toLowerCase();
    const items = state.instances.filter(item => (instanceFilter === 'all' || item.loader === instanceFilter) && `${item.name} ${item.minecraft}`.toLowerCase().includes(query));
    const byName = (a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }) || a.id.localeCompare(b.id);
    const played = item => Number.isFinite(Date.parse(item.lastPlayed)) ? Date.parse(item.lastPlayed) : 0;
    items.sort(instanceSort === 'name' ? byName : (a, b) => played(b) - played(a) || byName(a, b));
    list.replaceChildren(...items.map(item => instanceRow(item, true)));
    count.textContent = `${items.length} of ${state.instances.length} instances`;
    clear.disabled = !query && instanceFilter === 'all';
    if (!items.length) list.append(state.instances.length
      ? empty('No matching instances', 'Try another name, version or loader filter.', button('Clear instance filters', clearFilters, { icon: 'close' }), true, 'search')
      : empty('No instances here yet', 'Create a custom setup or install the built-in INSANE pack.', button('Create instance', createInstanceDialog, { icon: 'plus' }), true));
    for (const tab of tabs.children) { tab.classList.toggle('active', tab.dataset.filter === instanceFilter); tab.setAttribute('aria-selected', String(tab.dataset.filter === instanceFilter)); }
  }
  search.addEventListener('input', () => { instanceQuery = search.value; draw(); });
  sort.addEventListener('change', () => { instanceSort = sort.value; draw(); });
  for (const [key, label] of [['all', 'All'], ['vanilla', 'Vanilla'], ['fabric', 'Fabric']]) tabs.append(element('button', { class: 'tab', type: 'button', role: 'tab', 'data-filter': key, onclick: () => { instanceFilter = key; draw(); } }, label));
  draw();
  main.replaceChildren(heading('Instances', 'Switch versions. Keep worlds and add-ons separate.', button('New instance', createInstanceDialog, { icon: 'plus', class: 'primary', disabled: busy() })),
    element('div', { class: 'launcher-layout' }, element('div', { class: 'library-column' }, presetCard(), tabs,
      element('div', { class: 'list-filters' }, element('div', { class: 'search-field' }, icon('search', 17), search), sort),
      element('div', { class: 'filter-summary' }, count, clear), list), launchPanel()));
}

function modal(title, description) {
  currentDialog?.close();
  const serial = ++dialogSerial;
  const dialog = element('dialog', { 'aria-labelledby': `dialog-title-${serial}` });
  const body = element('div', { class: 'dialog-body' });
  if (description) body.append(element('p', { class: 'dialog-description' }, description));
  dialog.append(element('div', { class: 'dialog-header' }, element('h2', { id: `dialog-title-${serial}` }, title), button('', () => dialog.close(), { icon: 'close', ariaLabel: 'Close dialog' })), body);
  dialog.addEventListener('click', event => { if (event.target === dialog && (event.clientX < dialog.getBoundingClientRect().left || event.clientX > dialog.getBoundingClientRect().right || event.clientY < dialog.getBoundingClientRect().top || event.clientY > dialog.getBoundingClientRect().bottom)) dialog.close(); });
  dialog.addEventListener('close', () => { dialog.remove(); if (currentDialog === dialog) currentDialog = null; });
  $('#modal-root').append(dialog);
  currentDialog = dialog;
  dialog.showModal();
  return { dialog, body };
}

function field(label, input, hint) {
  const id = input.id || `field-${++dialogSerial}`;
  input.id = id;
  return element('div', { class: 'field' }, element('label', { class: 'field-label', for: id }, label), input, hint && element('span', { class: 'field-hint' }, hint));
}

function options(select, values, preferred) {
  select.replaceChildren(...values.map(item => element('option', { value: item.value }, item.label)));
  if (preferred != null && values.some(item => item.value === preferred)) select.value = preferred;
}

async function createInstanceDialog() {
  const { dialog, body } = modal('Create an instance', 'One instance, one setup. Worlds and add-ons stay in their own folder.');
  let preset = true;
  let versions = [];
  let loaderEpoch = 0;
  let submitting = false;
  const form = element('form');
  const name = element('input', { class: 'input', type: 'text', value: 'INSANE 1.21.11', maxlength: 64, required: true, autocomplete: 'off' });
  const version = element('select', { disabled: true, required: true, 'aria-label': 'Minecraft version' }, element('option', {}, 'Loading versions…'));
  const loader = element('select', { 'aria-label': 'Mod loader' }, element('option', { value: 'fabric' }, 'Fabric'), element('option', { value: 'vanilla' }, 'Vanilla'));
  const loaderVersion = element('select', { disabled: true, required: true, 'aria-label': 'Fabric loader version' }, element('option', {}, 'Loading loaders…'));
  const loaderField = field('Fabric loader', loaderVersion);
  const showSnapshots = element('input', { type: 'checkbox', checked: state.settings.showSnapshots });
  const failures = element('div');
  const presetInfo = notice('The INSANE preset supports Minecraft 1.21.11 with Fabric 0.19.2 or newer. Other versions can use vanilla Minecraft or plain Fabric.');
  const submit = element('button', { type: 'submit', class: 'button primary', disabled: true }, icon('plus', 16), 'Create instance');
  const presetChoice = button('', () => choosePreset(true), { class: 'option-button active' });
  presetChoice.append(element('strong', {}, 'INSANE preset'), element('small', {}, 'Minecraft 1.21.11 + Fabric'));
  const customChoice = button('', () => choosePreset(false), { class: 'option-button' });
  customChoice.append(element('strong', {}, 'Custom setup'), element('small', {}, 'Vanilla or Fabric · any version'));
  function setReady() { submit.disabled = submitting || !versions.length || !version.value || (loader.value === 'fabric' && (!loaderVersion.value || loaderVersion.disabled)); }
  async function loadLoaders() {
    const epoch = ++loaderEpoch;
    loaderField.hidden = loader.value !== 'fabric';
    loaderVersion.required = loader.value === 'fabric';
    loaderVersion.disabled = true;
    if (loader.value !== 'fabric') { setReady(); return; }
    options(loaderVersion, [{ value: '', label: 'Loading loaders…' }]);
    setReady();
    if (!version.value || !versions.length) return;
    try {
      const found = await request('fabricLoaders', { version: version.value });
      if (epoch !== loaderEpoch || !dialog.open) return;
      const available = found.filter(item => !preset || compareVersion(item.version, '0.19.2') >= 0);
      options(loaderVersion, available.map(item => ({ value: item.version, label: `${item.version}${item.stable ? ' · stable' : ''}` })));
      loaderVersion.disabled = !available.length;
      if (!available.length) failures.replaceChildren(errorBox(new Error('No compatible Fabric loader is available for this Minecraft version. Choose a different version or vanilla Minecraft.'), loadLoaders));
      setReady();
    } catch (error) { if (epoch === loaderEpoch && dialog.open) { failures.replaceChildren(errorBox(error, loadLoaders)); setReady(); } }
  }
  function populateVersions() {
    const prior = version.value;
    const available = versions.filter(item => preset ? item.id === '1.21.11' : showSnapshots.checked || item.type === 'release');
    options(version, available.map(item => ({ value: item.id, label: `${item.id}${item.type === 'snapshot' ? ' · snapshot' : ''}` })), preset ? '1.21.11' : prior);
    version.disabled = preset || !available.length;
    if (!available.length) failures.replaceChildren(errorBox(new Error(preset ? 'Minecraft 1.21.11 is not available in the version manifest. Try again or choose a custom setup. ' : 'No versions were returned. Please try again.'), fetchVersions));
    loadLoaders();
  }
  function choosePreset(value) {
    preset = value;
    presetChoice.classList.toggle('active', preset);
    customChoice.classList.toggle('active', !preset);
    presetChoice.setAttribute('aria-pressed', String(preset));
    customChoice.setAttribute('aria-pressed', String(!preset));
    loader.disabled = preset;
    showSnapshots.disabled = preset;
    presetInfo.hidden = !preset;
    if (preset) { loader.value = 'fabric'; if (!name.value || name.value === 'My Minecraft') name.value = 'INSANE 1.21.11'; }
    else if (name.value === 'INSANE 1.21.11') name.value = 'My Minecraft';
    failures.replaceChildren();
    populateVersions();
  }
  async function fetchVersions() {
    failures.replaceChildren();
    try { versions = allVersions || await request('versions'); allVersions = versions; if (dialog.open) populateVersions(); }
    catch (error) { if (dialog.open) failures.replaceChildren(errorBox(error, fetchVersions)); }
  }
  version.addEventListener('change', () => { failures.replaceChildren(); loadLoaders(); });
  loader.addEventListener('change', () => { failures.replaceChildren(); loadLoaders(); });
  showSnapshots.addEventListener('change', populateVersions);
  form.append(element('div', { class: 'option-grid' }, presetChoice, customChoice), field('Instance name', name), field('Minecraft version', version), element('label', { class: 'checkbox' }, showSnapshots, 'Include snapshots and experimental versions'), field('Mod loader', loader), loaderField, presetInfo, failures, element('div', { class: 'dialog-actions' }, button('Cancel', () => dialog.close()), submit));
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (submit.disabled || !form.reportValidity()) return;
    submitting = true;
    setReady();
    failures.replaceChildren();
    try {
      await request('createInstance', { name: name.value.trim(), minecraft: version.value, loader: loader.value, loaderVersion: loader.value === 'fabric' ? loaderVersion.value : undefined, preset });
      dialog.close();
      toast(preset ? 'Preset instance created. Use Built-in pack to install now, or Launch to prepare everything.' : 'Instance created. Launch to download and prepare Minecraft.');
      await refresh();
    } catch (error) { failures.replaceChildren(errorBox(error)); }
    finally { submitting = false; setReady(); }
  });
  body.append(form);
  choosePreset(true);
  name.focus();
  name.select();
  await fetchVersions();
}

function compareVersion(a, b) {
  const left = a.split('.').map(Number), right = b.split('.').map(Number);
  for (let i = 0; i < Math.max(left.length, right.length); i++) { const difference = (left[i] || 0) - (right[i] || 0); if (difference) return difference; }
  return 0;
}

function renameDialog(item) {
  const { dialog, body } = modal('Rename instance');
  const form = element('form');
  const input = element('input', { class: 'input', type: 'text', value: item.name, maxlength: 64, required: true, autocomplete: 'off' });
  const failures = element('div');
  const submit = element('button', { class: 'button primary', type: 'submit' }, 'Save name');
  form.append(field('Instance name', input), failures, element('div', { class: 'dialog-actions' }, button('Cancel', () => dialog.close()), submit));
  form.addEventListener('submit', async event => {
    event.preventDefault(); if (!form.reportValidity()) return; submit.disabled = true;
    try { await request('renameInstance', { id: item.id, name: input.value.trim() }); dialog.close(); await refresh(); }
    catch (error) { failures.replaceChildren(errorBox(error)); }
    finally { submit.disabled = false; }
  });
  body.append(form); input.focus(); input.select();
}

function instanceSelect(onChange) {
  const select = element('select', { 'aria-label': 'Selected instance', disabled: busy(), onchange: onChange });
  options(select, state.instances.map(item => ({ value: item.id, label: `${item.name} · ${item.minecraft}` })), state.selectedInstanceId);
  if (!state.instances.length) options(select, [{ value: '', label: 'No instance selected' }]);
  return select;
}

function renderContent(kind) {
  const selected = instance();
  const epoch = renderId;
  const cache = catalog.get(kind) || { query: '', compatible: true };
  catalog.set(kind, cache);
  const tabBar = element('div', { class: 'tabs', role: 'tablist', 'aria-label': `${kindLabels[kind]} view` });
  for (const [value, title] of [['discover', 'Discover'], ['installed', 'Installed']]) tabBar.append(element('button', { type: 'button', class: `tab ${contentView === value ? 'active' : ''}`, role: 'tab', 'aria-selected': contentView === value ? 'true' : 'false', onclick: () => { contentView = value; render(); } }, title));
  const select = instanceSelect(async event => {
    const id = event.target.value;
    await act('selectInstance', { id }, event.target);
  });
  const target = element('div', { class: 'toolbar' }, element('span', { class: 'section-label' }, 'INSTANCE'), select);
  main.replaceChildren(heading(routes[route], `A little more you. Find ${kindLabels[kind]} for your world.`), target, tabBar);
  const results = element('div', { role: 'tabpanel' });
  if (contentView === 'installed') {
    if (!selected) { main.append(empty('Choose a home for your add-ons', 'Create an instance to install and manage files.', button('Create instance', createInstanceDialog, { class: 'primary', icon: 'plus' }))); return; }
    const filters = installedFilters.get(kind) || { query: '', status: 'all' };
    installedFilters.set(kind, filters);
    const search = element('input', { type: 'search', class: 'input', value: filters.query, placeholder: 'Find an installed filename…', 'aria-label': 'Search installed files' });
    const status = element('select', { 'aria-label': 'File status' });
    options(status, [{ value: 'all', label: 'All files' }, { value: 'enabled', label: 'Enabled' }, { value: 'disabled', label: 'Disabled' }], filters.status);
    const count = element('span', { class: 'filter-count', role: 'status' });
    const clear = button('Clear file filters', clearFilters, { class: 'text-button', icon: 'close' });
    let files = null;
    let fileEpoch = 0;
    function clearFilters() { filters.query = ''; filters.status = 'all'; search.value = ''; status.value = 'all'; drawFiles(); search.focus(); }
    function drawFiles() {
      clear.disabled = !filters.query && filters.status === 'all';
      if (!files) return;
      const matching = files.filter(file => file.name.toLowerCase().includes(filters.query.trim().toLowerCase()) && (filters.status === 'all' || file.enabled === (filters.status === 'enabled')));
      const enabled = files.filter(file => file.enabled).length;
      count.textContent = `${matching.length} of ${files.length} files · ${enabled} enabled · ${files.length - enabled} disabled`;
      if (!files.length) { results.replaceChildren(empty(`No ${kindLabels[kind]} installed yet`, 'Discover something new, or import a file you already have.', button('Discover add-ons', () => { contentView = 'discover'; render(); }, { icon: 'search' }), false, kind === 'mod' ? 'puzzle' : 'image')); return; }
      if (!matching.length) { results.replaceChildren(empty('No matching files', 'Try another filename or show all file statuses.', button('Clear file filters', clearFilters, { icon: 'close' }), true, 'search')); return; }
      results.replaceChildren(element('div', { class: 'file-list' }, matching.map(file => {
        const toggle = element('input', { type: 'checkbox', checked: file.enabled, disabled: busy() || Boolean(state.runningInstanceId), 'aria-label': `Enable ${file.name}`, onchange: async event => {
          const input = event.currentTarget; input.disabled = true;
          try { await request('toggleContent', { instanceId: selected.id, kind, name: file.name, enabled: input.checked }); await refreshFiles(); }
          catch (error) { input.checked = !input.checked; input.disabled = false; toast(errorMessage(error), true); }
        } });
        return element('div', { class: `file-row ${file.enabled ? '' : 'disabled'}` }, icon('file', 21), element('span', { class: 'file-name' }, file.name, element('small', {}, `${fileSize(file.size)} · ${file.enabled ? 'Enabled' : 'Disabled'}`)), element('label', { class: 'checkbox' }, toggle, element('span', { class: 'sr-only' }, `Enable ${file.name}`)), button('', async event => {
          const trigger = event.currentTarget; trigger.disabled = true;
          try { await request('removeContent', { instanceId: selected.id, kind, name: file.name }); await refreshFiles(); }
          catch (error) { toast(errorMessage(error), true); if (trigger.isConnected) trigger.disabled = false; }
        }, { class: 'small icon-only danger', icon: 'trash', ariaLabel: `Remove ${file.name}`, title: 'Remove file', disabled: busy() || Boolean(state.runningInstanceId) }));
      })));
    }
    const refreshFiles = async () => {
      const serial = ++fileEpoch;
      files = null; count.textContent = 'Loading files…';
      results.replaceChildren(loading(`Loading installed ${kindLabels[kind]}…`));
      try {
        const loaded = await request('listContent', { instanceId: selected.id, kind });
        if (epoch !== renderId || serial !== fileEpoch) return;
        files = loaded; drawFiles();
      } catch (error) { if (epoch === renderId && serial === fileEpoch) { count.textContent = 'Files could not be loaded'; results.replaceChildren(errorBox(error, refreshFiles)); } }
    };
    search.addEventListener('input', () => { filters.query = search.value; drawFiles(); });
    status.addEventListener('change', () => { filters.status = status.value; drawFiles(); });
    main.append(element('div', { class: 'toolbar' }, button('Import file', async event => { const result = await act('importContent', { instanceId: selected.id, kind }, event.currentTarget); if (result !== null && epoch === renderId) await refreshFiles(); }, { icon: 'plus', disabled: busy() || Boolean(state.runningInstanceId) }), button('Open folder', event => act('openFolder', { instanceId: selected.id, kind }, event.currentTarget), { icon: 'folder' }), textButton('Refresh', refreshFiles, 'refresh')),
      element('div', { class: 'list-filters installed-filters' }, element('div', { class: 'search-field' }, icon('search', 17), search), status),
      element('div', { class: 'filter-summary' }, count, clear), results);
    if (kind === 'shader') main.append(notice('Shader packs need a compatible shader loader, such as Iris for Fabric. Install the loader as a mod for this instance before using shader packs.'));
    refreshFiles();
    return;
  }
  const searchInput = element('input', { type: 'search', class: 'input', value: cache.query, placeholder: `Search ${kindLabels[kind]} on Modrinth…`, 'aria-label': `Search ${kindLabels[kind]}` });
  const searchForm = element('form', { class: 'search-form' }, element('div', { class: 'search-field' }, icon('search', 17), searchInput), element('button', { class: 'button', type: 'submit' }, 'Search'));
  const compatible = element('input', { type: 'checkbox', checked: cache.compatible, disabled: !selected });
  const description = element('span', {}, cache.query ? `Results for “${cache.query}”` : 'Popular on Modrinth');
  let searchEpoch = 0;
  async function search() {
    const serial = ++searchEpoch;
    cache.query = searchInput.value.trim();
    cache.compatible = compatible.checked;
    description.textContent = cache.query ? `Results for “${cache.query}”` : 'Popular on Modrinth';
    const searchButton = $('button', searchForm);
    searchButton.disabled = true;
    results.replaceChildren(loading(cache.query ? 'Finding your next favorite…' : `Discovering popular ${kindLabels[kind]}…`));
    try {
      const projects = await request('searchContent', { kind, query: cache.query, ...(selected && cache.compatible ? { version: selected.minecraft, loader: selected.loader } : {}) });
      if (epoch !== renderId || serial !== searchEpoch) return;
      results.replaceChildren(projects.length ? element('div', { class: 'project-list' }, projects.map(project => projectCard(project, kind, selected))) : empty('Nothing here just yet', 'Try another search, or turn off the instance compatibility filter to explore more projects.', button('Show popular', () => { searchInput.value = ''; search(); }, { icon: 'refresh' }), false, 'search'));
    } catch (error) { if (epoch === renderId && serial === searchEpoch) results.replaceChildren(errorBox(error, search)); }
    finally { if (serial === searchEpoch) searchButton.disabled = false; }
  }
  searchForm.addEventListener('submit', event => { event.preventDefault(); search(); });
  compatible.addEventListener('change', search);
  main.append(element('div', { class: 'toolbar' }, searchForm), element('div', { class: 'catalog-description' }, description, element('label', { class: 'checkbox' }, compatible, selected ? `For ${selected.minecraft} · ${selected.loader === 'fabric' ? 'Fabric' : 'Vanilla'}` : 'Select an instance to filter')), results);
  search();
}

function projectCard(project, kind, selected) {
  const projectIcon = element('div', { class: 'project-icon' }, icon(kind === 'mod' ? 'puzzle' : 'image', 23));
  try {
    const url = new URL(project.iconUrl);
    if (url.protocol === 'https:' && url.hostname === 'cdn.modrinth.com') {
      const img = element('img', { src: url.href, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' });
      img.addEventListener('error', () => projectIcon.replaceChildren(icon('puzzle', 23)), { once: true });
      projectIcon.replaceChildren(img);
    }
  } catch { /* A missing icon leaves the local fallback. */ }
  return element('article', { class: 'project-card' }, element('div', { class: 'project-top' }, projectIcon, element('div', { class: 'project-title' }, element('h3', {}, project.title), element('small', {}, `by ${project.author || 'the project authors'}`))), element('p', { class: 'project-description' }, project.description), element('div', { class: 'project-bottom' }, element('span', { class: 'download-count' }, icon('download', 13), compactNumber(project.downloads)), element('div', { class: 'inline-actions' }, button('', event => act('openProject', { projectId: project.id }, event.currentTarget), { icon: 'external', class: 'small icon-only', title: 'Open project on Modrinth', ariaLabel: `Open ${project.title} on Modrinth` }), button('Install', () => selected ? contentInstallDialog(project, kind, selected) : createInstanceDialog(), { class: 'small', icon: 'plus', disabled: busy() || Boolean(state.runningInstanceId), title: selected ? `Install for ${selected.name}` : 'Create an instance first' }))));
}

async function contentInstallDialog(project, kind, selected) {
  const { dialog, body } = modal(`Install ${project.title}`, `Choose a compatible version for ${selected.name} (${instanceLabel(selected)}). Required dependencies are checked before installation.`);
  const area = element('div', {}, loading('Checking compatible versions…'));
  body.append(area);
  async function load() {
    area.replaceChildren(loading('Checking compatible versions…'));
    try {
      const versions = await request('contentVersions', { instanceId: selected.id, projectId: project.id, kind });
      if (!dialog.open) return;
      if (!versions.length) { area.replaceChildren(notice('No compatible versions are available for this instance. Try another Minecraft version or loader.'), element('div', { class: 'dialog-actions' }, button('Close', () => dialog.close()))); return; }
      const select = element('select', { 'aria-label': 'Add-on version' });
      options(select, versions.map(item => ({ value: item.id, label: `${item.name || item.version} · ${dateLabel(item.date)}` })));
      const failures = element('div');
      const install = button('Install version', async event => {
        const trigger = event.currentTarget; trigger.disabled = true; select.disabled = true; failures.replaceChildren();
        try { await request('installContent', { instanceId: selected.id, projectId: project.id, versionId: select.value, kind }); dialog.close(); toast(`${project.title} installed in ${selected.name}.`); await refresh(); }
        catch (error) { failures.replaceChildren(errorBox(error)); trigger.disabled = false; select.disabled = false; }
      }, { class: 'primary', icon: 'download' });
      area.replaceChildren(field('Compatible version', select), failures, element('div', { class: 'dialog-actions' }, button('Cancel', () => dialog.close()), install));
    } catch (error) { if (dialog.open) area.replaceChildren(errorBox(error, load)); }
  }
  await load();
}

function renderAccounts() {
  main.replaceChildren(heading('Your accounts', 'Choose who you are before you step into your next world.', button('Add account', accountDialog, { class: 'primary', icon: 'plus' })));
  if (!state.accounts.length) main.append(empty('Make yourself at home', 'Add a local account, sign in with Ely.by, or use Microsoft when it is configured.', button('Add your first account', accountDialog, { class: 'primary', icon: 'user' }), false, 'user'));
  else main.append(element('div', { class: 'accounts-list' }, state.accounts.map(item => {
    const selected = item.id === state.selectedAccountId;
    return element('article', { class: `account-card ${selected ? 'selected' : ''}` }, element('span', { class: 'avatar', 'aria-hidden': 'true' }, initials(item.name)), element('div', { class: 'account-data' }, element('h3', {}, item.name), element('small', {}, accountLabel(item))), selected && badge('ACTIVE'), element('div', { class: 'buttons' }, item.requiresLogin ? button('Sign in again', () => accountDialog(item.type), { class: 'small', icon: 'user' }) : button(selected ? 'Selected' : 'Select', event => act('selectAccount', { id: item.id }, event.currentTarget), { class: 'small', disabled: selected || busy() }), button('', event => act('removeAccount', { id: item.id }, event.currentTarget), { class: 'small icon-only danger', icon: 'trash', ariaLabel: `Remove ${item.name}`, title: 'Remove account', disabled: busy() || Boolean(state.runningInstanceId) })));
  })));
  main.append(notice('Local accounts are for offline play and servers that allow them. They do not provide a Minecraft license, access to authenticated servers, or Microsoft multiplayer services.'));
  if (!state.app.microsoftConfigured) main.append(notice('Microsoft sign-in is unavailable in this build because a Microsoft application client ID has not been configured. Ely.by and local accounts remain available.'));
}

function accountDialog(initialTab = 'local') {
  if (typeof initialTab !== 'string') initialTab = 'local';
  const { dialog, body } = modal('Add an account', 'Your next adventure starts with a name.');
  let tab = initialTab === 'ely' ? 'ely' : 'local';
  let working = false;
  const tabs = element('div', { class: 'tabs', role: 'tablist', 'aria-label': 'Account type' });
  const area = element('div');
  const tabButtons = {};
  for (const [key, label] of [['local', 'Local account'], ['ely', 'Ely.by']]) {
    tabButtons[key] = element('button', { class: 'tab', type: 'button', role: 'tab', onclick: () => { if (!working) { tab = key; drawForm(); } } }, label);
    tabs.append(tabButtons[key]);
  }
  function drawForm() {
    for (const [key, node] of Object.entries(tabButtons)) { node.classList.toggle('active', key === tab); node.setAttribute('aria-selected', String(key === tab)); }
    const form = element('form');
    const username = element('input', { class: 'input', type: 'text', required: true, maxlength: tab === 'local' ? 16 : 254, minlength: tab === 'local' ? 3 : 1, pattern: tab === 'local' ? '[A-Za-z0-9_]{3,16}' : undefined, autocomplete: 'username', placeholder: tab === 'local' ? 'YourPlayerName' : 'Username or email' });
    const password = element('input', { class: 'input', type: 'password', required: true, autocomplete: 'current-password' });
    const failures = element('div');
    const submit = element('button', { class: 'button primary', type: 'submit' }, tab === 'local' ? 'Add local account' : 'Sign in with Ely.by');
    form.append(field(tab === 'local' ? 'Player name' : 'Ely.by username or email', username, tab === 'local' ? '3–16 letters, numbers, or underscores.' : undefined));
    if (tab === 'ely') form.append(field('Password', password));
    form.append(notice(tab === 'local' ? 'A local account supports offline play. It does not grant access to authenticated servers, Microsoft services, or a Minecraft license.' : 'Ely.by accounts work with servers that support Ely.by authentication. They do not provide Microsoft multiplayer services.'), failures, element('div', { class: 'dialog-actions' }, button('Cancel', () => dialog.close()), submit));
    form.addEventListener('submit', async event => {
      event.preventDefault(); if (working || !form.reportValidity()) return;
      working = true; submit.disabled = true; username.disabled = true; password.disabled = true; failures.replaceChildren();
      const credentials = { username: username.value.trim(), password: password.value };
      password.value = '';
      try { await request(tab === 'local' ? 'addLocalAccount' : 'loginEly', tab === 'local' ? { name: username.value.trim() } : credentials); dialog.close(); toast('Account added. You’re ready to choose your next world.'); await refresh(); }
      catch (error) { failures.replaceChildren(errorBox(error)); }
      finally { credentials.password = ''; working = false; submit.disabled = false; username.disabled = false; password.disabled = false; }
    });
    area.replaceChildren(form);
  }
  body.append(tabs, area);
  drawForm();
  const microsoft = button('Sign in with Microsoft', () => microsoftLogin(dialog), { class: 'wide', icon: 'shield', disabled: !state.app.microsoftConfigured });
  body.append(element('div', { class: 'nav-divider' }), microsoft, element('p', { class: 'setting-description' }, state.app.microsoftConfigured ? 'Requires a Microsoft account that owns Minecraft: Java Edition. Sign-in opens in your browser.' : 'Microsoft sign-in is unavailable until this build has a Microsoft application client ID configured.'));
  if (initialTab === 'microsoft' && state.app.microsoftConfigured) microsoftLogin(dialog);
}

async function microsoftLogin(previousDialog) {
  previousDialog.close();
  const { dialog, body } = modal('Sign in with Microsoft', 'Complete the secure sign-in in your browser. This launcher never asks for your Microsoft password.');
  let settled = false;
  let expires;
  const content = element('div', {}, loading('Starting Microsoft sign-in…'));
  body.append(content);
  const unsubscribe = bridge.onEvent(async event => {
    if (event.type !== 'auth' || !dialog.open || settled) return;
    if (event.status === 'success') {
      settled = true; clearTimeout(expires); unsubscribe(); dialog.close();
      toast('Microsoft sign-in completed.'); await refresh();
    } else if (event.status === 'error' || event.status === 'cancelled') {
      settled = true; clearTimeout(expires); unsubscribe();
      content.replaceChildren(errorBox(new Error(event.message || 'Sign-in was cancelled.')), button('Close', () => dialog.close(), { class: 'wide' }));
    }
  });
  dialog.addEventListener('close', () => {
    clearTimeout(expires); unsubscribe();
    if (!settled) request('cancelLogin').catch(error => toast(errorMessage(error), true));
  }, { once: true });
  try {
    const result = await request('loginMicrosoft');
    if (!dialog.open || settled) return;
    const code = element('div', { class: 'device-code', tabindex: '0', 'aria-label': `Microsoft sign-in code: ${result.userCode}` }, result.userCode);
    content.replaceChildren(code, element('p', { class: 'dialog-description' }, 'Enter this code in the browser window. If it did not open, copy this address into your browser:'), element('p', { class: 'verification-url' }, result.verificationUri), loading('Waiting for Microsoft sign-in…'), button('Cancel sign-in', () => dialog.close(), { class: 'wide' }));
    expires = setTimeout(() => {
      if (!dialog.open || settled) return;
      settled = true; unsubscribe(); request('cancelLogin').catch(() => {});
      content.replaceChildren(errorBox(new Error('This sign-in code has expired. Close this dialog and start Microsoft sign-in again.')), button('Close', () => dialog.close(), { class: 'wide' }));
    }, Math.max(1, Number(result.expiresIn) || 900) * 1000);
  } catch (error) { settled = true; unsubscribe(); clearTimeout(expires); if (dialog.open) content.replaceChildren(errorBox(error), button('Close', () => dialog.close(), { class: 'wide' })); }
}

function renderFriends() {
  const selected = instance();
  const epoch = renderId;
  main.replaceChildren(heading('A world better shared.', 'Bring friends along with the World Host mod.', null, 'GOOD COMPANY, GREAT ADVENTURES'));
  if (!selected) { main.append(empty('Start with an instance', 'World Host is installed into a compatible Fabric instance. Create one to check availability.', button('Create instance', createInstanceDialog, { class: 'primary', icon: 'plus' }), false, 'users')); return; }
  main.append(element('div', { class: 'toolbar' }, element('span', { class: 'section-label' }, 'INSTANCE'), instanceSelect(event => act('selectInstance', { id: event.target.value }, event.target))));
  const status = element('div', {}, loading('Checking World Host compatibility…'));
  main.append(element('section', { class: 'friends-panel' }, element('div', { class: 'friends-icon' }, icon('users', 35)), element('h2', {}, 'Your world. Your people.'), element('p', {}, 'World Host lets you invite friends into your Minecraft world. Install the compatible mod here, then manage friends and invitations inside the game.'), status));
  main.append(element('div', { class: 'steps' }, [['01', 'Get World Host', 'Install the version verified for your instance.'], ['02', 'Launch Minecraft', 'Open the World Host friends menu inside the game.'], ['03', 'Invite your friends', 'Add friends and share your world through World Host.']].map(([number, title, description]) => element('article', { class: 'step' }, element('div', { class: 'step-number' }, number), element('h3', {}, title), element('p', {}, description)))));
  main.append(notice('World Host’s authenticated multiplayer features require a Microsoft account that owns Minecraft: Java Edition. Local and Ely.by accounts do not provide Microsoft authentication. Friends are managed in-game, not stored as a launcher contact list.'));
  async function load() {
    status.replaceChildren(loading('Checking World Host compatibility…'));
    try {
      const result = await request('friendsStatus', { instanceId: selected.id });
      if (epoch !== renderId) return;
      status.replaceChildren();
      if (result.installed) status.append(badge(`WORLD HOST INSTALLED${result.version ? ` · ${result.version}` : ''}`), element('p', {}, result.message || 'Launch this instance and open the World Host menu to invite your friends.'), button('Go to Play', () => navigate('home'), { class: 'primary', icon: 'play' }));
      else if (result.supported) status.append(button('Install World Host', async event => {
        const trigger = event.currentTarget; trigger.disabled = true;
        try { await request('installFriends', { instanceId: selected.id }); toast('World Host installed. Your friends are one adventure away.'); await load(); }
        catch (error) { toast(errorMessage(error), true); if (trigger.isConnected) trigger.disabled = false; }
      }, { class: 'primary', icon: 'download', disabled: busy() || Boolean(state.runningInstanceId) }), result.message && element('p', {}, result.message));
      else status.append(notice(result.message || 'World Host does not have a verified compatible version for this instance.'), button('Manage instances', () => navigate('instances'), { icon: 'grid' }));
    } catch (error) { if (epoch === renderId) status.replaceChildren(errorBox(error, load)); }
  }
  load();
}

function updateButton() {
  return button('Check for updates', async event => {
    const trigger = event.currentTarget;
    trigger.disabled = true;
    try { toast(await request('checkLauncherUpdate')); }
    catch (error) { toast(errorMessage(error), true); }
    finally { if (trigger.isConnected) trigger.disabled = false; }
  }, { icon: 'refresh', disabled: busy() || Boolean(state.runningInstanceId) });
}

function renderSettings() {
  main.replaceChildren(heading('Make yourself comfortable.', 'A few settings for a better launch.', null, 'LAUNCHER SETTINGS'));
  const form = element('form');
  const java = element('input', { type: 'text', class: 'input', value: state.settings.javaPath || '', placeholder: 'Automatic · managed Java runtime', spellcheck: 'false', autocomplete: 'off', 'aria-label': 'Java executable path' });
  const memory = element('input', { type: 'range', min: 1024, max: 32768, step: 512, value: state.settings.memoryMb, id: 'memory-setting' });
  const memoryValue = element('output', { for: 'memory-setting' }, `${(Number(memory.value) / 1024).toFixed(1)} GB`);
  memory.addEventListener('input', () => { memoryValue.textContent = `${(Number(memory.value) / 1024).toFixed(1)} GB`; });
  const shareUsage = element('input', { type: 'checkbox', checked: state.settings.shareUsage === true, id: 'usage-setting' });
  const snapshots = element('input', { type: 'checkbox', checked: state.settings.showSnapshots, id: 'snapshots-setting' });
  const theme = element('select', { id: 'theme-setting', 'aria-label': 'Launcher theme' });
  options(theme, [{ value: 'dark', label: 'Dark' }, { value: 'light', label: 'Light' }, { value: 'system', label: 'Follow system' }], state.settings.theme || 'dark');
  const choose = button('Browse', async event => {
    const trigger = event.currentTarget; trigger.disabled = true;
    try { const path = await request('chooseJava'); if (path) { java.value = path; state.settings.javaPath = path; toast('Java executable selected and saved.'); } }
    catch (error) { toast(errorMessage(error), true); }
    finally { trigger.disabled = false; }
  }, { icon: 'folder', disabled: busy() });
  const javaField = element('div', { class: 'field' }, element('label', { class: 'field-label', for: 'java-setting' }, 'Java runtime'), element('div', { class: 'input-row' }, java, choose), element('span', { class: 'field-hint' }, 'Leave this empty to use a verified managed runtime. Choose the Java executable, not its folder.'));
  java.id = 'java-setting';
  const memoryField = element('div', { class: 'field' }, element('label', { class: 'field-label', for: 'memory-setting' }, 'Memory allocation'), element('div', { class: 'range-row' }, memory, memoryValue), element('span', { class: 'field-hint' }, '4 GB is a good starting point. Leave enough memory for your operating system and other apps.'));
  const failures = element('div');
  const submit = element('button', { type: 'submit', class: 'button primary', disabled: busy() }, icon('check', 16), 'Save settings');
  form.append(element('section', { class: 'settings-panel' }, element('h2', {}, 'Game performance'), javaField, memoryField),
    element('section', { class: 'settings-panel' }, element('h2', {}, 'Launcher preferences'),
      element('div', { class: 'setting-row' }, element('div', {}, element('label', { class: 'field-label', for: 'usage-setting' }, 'Share anonymous usage'),
        element('p', { class: 'setting-description' }, 'Count this installation while the launcher is active. Sends a random installation ID and platform.')),
        element('label', { class: 'checkbox' }, shareUsage, 'Enabled')),
      element('div', { class: 'setting-row' }, element('div', {}, element('label', { class: 'field-label', for: 'theme-setting' }, 'Appearance'), element('p', { class: 'setting-description' }, 'Choose a theme that feels like home.')), theme),
      element('div', { class: 'setting-row' }, element('div', {}, element('label', { class: 'field-label', for: 'snapshots-setting' }, 'Show snapshots'), element('p', { class: 'setting-description' }, 'Include experimental versions when creating custom instances.')), element('label', { class: 'checkbox' }, snapshots, 'Enabled'))), failures,
    element('div', { class: 'settings-footer' }, element('span', {}, `${state.app.name} ${state.app.version} · ${state.app.platform} ${state.app.arch}`), submit));
  form.addEventListener('submit', async event => {
    event.preventDefault(); submit.disabled = true; failures.replaceChildren();
    try { await request('saveSettings', { javaPath: java.value.trim(), memoryMb: Number(memory.value), showSnapshots: snapshots.checked, shareUsage: shareUsage.checked, theme: theme.value }); toast('Settings saved. You’re all set.'); await refresh(); }
    catch (error) { failures.replaceChildren(errorBox(error)); submit.disabled = false; }
  });
  main.append(form, element('section', { class: 'settings-panel' }, element('h2', {}, 'Launcher updates'), updateButton()), element('div', { class: 'section-heading' }, element('span', { class: 'section-label' }, 'FILES & TROUBLESHOOTING')), element('div', { class: 'toolbar' }, button('Open launcher folder', event => act('openFolder', {}, event.currentTarget), { icon: 'folder' }), button('Open logs', event => act('openFolder', { kind: 'logs' }, event.currentTarget), { icon: 'file' })));
}

function renderDiscord() {
  const link = state.discord;
  const panel = element('section', { class: 'settings-panel' }, element('h2', {}, 'Discord account'));
  if (link) {
    const toggle = element('input', { type: 'checkbox', checked: link.presence,
      'aria-label': 'Show Minecraft activity on Discord', onchange: e => act('discordPresence', { enabled: e.target.checked }, e.target) });
    panel.append(element('p', {}, 'Linked as ' + link.name),
      element('label', { class: 'setting-row' }, 'Show Minecraft activity on Discord', toggle),
      element('p', { class: 'setting-description' }, 'Open the Discord desktop app with this account to show your Minecraft version while playing.'),
      button('Unlink from launcher', e => act('unlinkDiscord', {}, e.currentTarget), { class: 'small' }));
  } else {
    panel.append(element('p', { class: 'setting-description' }, 'Approve access to your profile on Discord’s own sign-in screen.'),
      state.discordAuthorizing ? button('Cancel authorization', e => act('cancelDiscord', {}, e.currentTarget))
        : button('Authorize with Discord', e => act('authorizeDiscord', {}, e.currentTarget), { class: 'primary', icon: 'discord' }));
  }
  main.replaceChildren(heading('Discord'), panel,
    element('div', { class: 'toolbar' }, button('Join our Discord', e => act('openDiscord', {}, e.currentTarget), { icon: 'external' })));
}

async function launchInstance(id, trigger) {
  if (busy() || state.runningInstanceId || !state.instances.some(item => item.id === id)) return;
  const selectedAccount = account();
  if (!selectedAccount || selectedAccount.requiresLogin) return accountDialog(selectedAccount?.type);
  return act('launch', { id }, trigger);
}

function updateActivityActions() {
  const actions = $('#launch-failure-actions');
  if (!actions) return;
  actions.hidden = !launchFailure;
  $('#retry-launch').disabled = !launchFailure || busy() || Boolean(state.runningInstanceId) || !state.instances.some(item => item.id === launchFailure.instanceId);
}
function clearLaunchFailure() {
  launchFailure = null;
  $('#activity').classList.remove('failed');
  updateActivityActions();
}
function showLaunchFailure(instanceId, message) {
  launchFailure = { instanceId, message };
  $('#activity').hidden = false;
  $('#activity').classList.add('failed');
  $('#activity-message').textContent = message;
  $('#activity-progress').hidden = true;
  $('#activity-percent').textContent = '';
  updateActivityActions();
}
function openActivityLogs() {
  $('#activity-logs').hidden = false;
  $('#logs-toggle').textContent = 'Hide logs';
  $('#logs-toggle').setAttribute('aria-expanded', 'true');
  if (!logLines.length) $('#activity-logs').textContent = launchFailure?.message || 'No game log output yet.';
  $('#activity-logs').focus();
}

function handleEvent(event) {
  if (!event || typeof event !== 'object') return;
  if (event.type === 'state' || event.type === 'game') {
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(refresh, 80);
    if (event.type === 'game') {
      const failed = !event.running && event.reason !== 'stopped' && (event.reason === 'error' || (Number.isInteger(event.exitCode) && event.exitCode !== 0) || Boolean(event.signal));
      if (failed) showLaunchFailure(event.instanceId, event.message || (Number.isInteger(event.exitCode) ? `Minecraft exited with code ${event.exitCode}. Check the logs before retrying.` : event.signal ? `Minecraft ended with signal ${event.signal}. Check the logs before retrying.` : 'Minecraft could not start. Check the logs before retrying.'));
      else {
        clearLaunchFailure();
        $('#activity').hidden = false;
        $('#activity-message').textContent = event.running ? 'Minecraft is running. Enjoy your adventure.' : event.reason === 'stopped' ? 'Minecraft was stopped.' : 'Minecraft closed.';
        $('#activity-progress').hidden = true;
        $('#activity-percent').textContent = '';
      }
    }
  } else if (event.type === 'progress') {
    clearLaunchFailure();
    $('#activity').hidden = false;
    $('#activity-message').textContent = event.message || 'Working…';
    if (presetInstall.status === 'working') {
      presetInstall.message = event.message || 'Installing preset…';
      const status = $('.preset-status');
      if (status) status.replaceChildren(loading(presetInstall.message));
    }
    const value = Number(event.progress);
    const determinate = event.progress != null && Number.isFinite(value);
    const percent = determinate ? Math.max(0, Math.min(100, value <= 1 ? value * 100 : value)) : null;
    $('#activity-progress').hidden = false;
    if (percent == null) $('#activity-progress').removeAttribute('value'); else $('#activity-progress').value = percent;
    $('#activity-percent').textContent = percent == null ? '' : `${Math.round(percent)}%`;
  } else if (event.type === 'log') {
    logLines.push(String(event.line || ''));
    if (logLines.length > 300) logLines = logLines.slice(-300);
    $('#activity-logs').textContent = logLines.join('\n');
    if (!$('#activity-logs').hidden) $('#activity-logs').scrollTop = $('#activity-logs').scrollHeight;
  }
}

const retryLaunch = button('Retry launch', async event => {
  const id = launchFailure?.instanceId;
  if (!id || busy() || state.runningInstanceId) return;
  try { await request('selectInstance', { id }); await refresh(); await launchInstance(id, event.currentTarget); }
  catch (error) { showLaunchFailure(id, errorMessage(error)); }
}, { class: 'small', icon: 'refresh' });
retryLaunch.id = 'retry-launch';
$('#activity').append(element('div', { id: 'launch-failure-actions', class: 'activity-actions', hidden: true }, retryLaunch, button('Open launch logs', openActivityLogs, { class: 'small subtle', icon: 'file' })));

const primaryNav = [['home', 'play'], ['instances', 'grid'], ['builtin', 'download'], ['mods', 'puzzle'], ['resourcepacks', 'image'], ['shaders', 'sun'], ['friends', 'users']];
const secondaryNav = [['accounts', 'user'], ['settings', 'settings'], ['discord', 'discord']];
for (const [target, entries] of [['#navigation', primaryNav], ['#secondary-navigation', secondaryNav]]) {
  for (const [key, symbol] of entries) $(target).append(element('button', { type: 'button', class: 'nav-item', 'data-route': key, onclick: () => navigate(key) }, icon(symbol), routes[key]));
}
$('#top-account').addEventListener('click', () => state?.accounts.length ? navigate('accounts') : accountDialog());
$('#logs-toggle').addEventListener('click', () => {
  const logs = $('#activity-logs'); logs.hidden = !logs.hidden;
  $('#logs-toggle').textContent = logs.hidden ? 'Show logs' : 'Hide logs';
  $('#logs-toggle').setAttribute('aria-expanded', String(!logs.hidden));
  if (!logs.hidden) logs.scrollTop = logs.scrollHeight;
});
window.addEventListener('hashchange', () => { route = validRoute(); if (state) render(); main.scrollTo({ top: 0, behavior: 'instant' }); });
if (bridge?.onEvent) bridge.onEvent(handleEvent);
refresh();
