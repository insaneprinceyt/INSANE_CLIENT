import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';

export const INSTANCE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function validGameId(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= 180 &&
    !/[\\/\x00-\x1f\x7f<>:"|?*]/.test(value) && value !== '.' && value !== '..' && !value.endsWith('.') &&
    !value.endsWith(' ') && !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(value);
}
export function validateInstance(input) {
  if (!input || !INSTANCE_ID.test(input.id) || !validGameId(input.minecraft)) throw new Error('Invalid instance.');
  if (input.preset !== undefined && typeof input.preset !== 'boolean') throw new Error('Invalid client preset selection.');
  if (!['vanilla', 'fabric'].includes(input.loader)) throw new Error('Choose Vanilla or Fabric.');
  if (input.loader === 'fabric' && !/^\d+\.\d+\.\d+(?:[+-][A-Za-z0-9.-]+)?$/.test(input.loaderVersion || '')) {
    throw new Error('Choose a valid Fabric loader version.');
  }
  if (input.preset) {
    const parts = (input.loaderVersion ?? '').split('.').map(Number);
    if (input.minecraft !== '1.21.11' || input.loader !== 'fabric' ||
        !(parts[0] > 0 || parts[1] > 19 || (parts[1] === 19 && parts[2] >= 2))) {
      throw new Error('The INSANE CLIENT preset requires Minecraft 1.21.11 and Fabric 0.19.2 or newer.');
    }
  }
  if (typeof input.name !== 'string' || !input.name.trim() || input.name.trim().length > 80 || /[\x00-\x1f]/.test(input.name)) {
    throw new Error('Instance names must contain 1–80 readable characters.');
  }
  return input;
}

export class StateStore {
  constructor(root) {
    fs.mkdirSync(root, { recursive: true, mode: 0o700 });
    this.root = fs.realpathSync(root);
    this.file = path.join(this.root, 'state.json');
    this.data = {
      schema: 1, selectedInstanceId: null, instances: [],
      settings: { javaPath: '', memoryMb: Math.max(1024, Math.min(4096, Math.floor(os.totalmem() / 1048576 / 2 / 512) * 512)), showSnapshots: false, shareUsage: false, theme: 'dark' }
    };
    if (fs.existsSync(this.file)) {
      if (fs.lstatSync(this.file).isSymbolicLink()) throw new Error('The launcher state file must not be a linked file.');
      let value;
      try { value = JSON.parse(fs.readFileSync(this.file, 'utf8')); }
      catch { throw new Error('Launcher settings could not be read. Your data has not been changed; restore state.json from a backup.'); }
      if (value.schema !== 1 || !Array.isArray(value.instances) || value.instances.length > 500) throw new Error('Unsupported launcher settings format.');
      value.instances.forEach(validateInstance);
      if (new Set(value.instances.map(i => i.id)).size !== value.instances.length) throw new Error('Duplicate instance IDs in settings.');
      const link = value.discord;
      if (link && typeof link.id === 'string' && /^\d{15,22}$/.test(link.id) && typeof link.name === 'string' && link.name.length <= 80) {
        this.data.discord = { id: link.id, name: link.name, presence: link.presence === true };
      }
      this.data.instances = value.instances;
      this.data.selectedInstanceId = value.instances.some(i => i.id === value.selectedInstanceId) ? value.selectedInstanceId : value.instances[0]?.id ?? null;
      this.data.settings = this.validateSettings({ ...this.data.settings, ...value.settings });
    }
    this.safeDirectory('instances');
    this.safeDirectory('logs');
  }
  validateSettings(input) {
    const javaPath = input.javaPath ?? '';
    if (typeof javaPath !== 'string' || javaPath.length > 4096 || javaPath.includes('\0') || (javaPath && !path.isAbsolute(javaPath))) throw new Error('Choose the Java executable using Browse.');
    if (!Number.isInteger(input.memoryMb) || input.memoryMb < 1024 || input.memoryMb > 32768) throw new Error('Memory must be between 1024 and 32768 MB.');
    if (!['dark', 'light', 'system'].includes(input.theme)) throw new Error('Invalid theme.');
    return { javaPath, memoryMb: input.memoryMb, showSnapshots: Boolean(input.showSnapshots), shareUsage: input.shareUsage === true, theme: input.theme };
  }
  write() {
    const temp = `${this.file}.${randomUUID()}.tmp`;
    try {
      fs.writeFileSync(temp, JSON.stringify(this.data, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
      fs.renameSync(temp, this.file);
    } finally { if (fs.existsSync(temp)) fs.unlinkSync(temp); }
  }
  state() { return structuredClone(this.data); }
  mutate(change) {
    const previous = structuredClone(this.data);
    try { const result = change(); this.write(); return result; }
    catch (error) { this.data = previous; throw error; }
  }
  safeDirectory(...parts) {
    let current = this.root;
    for (const part of parts) {
      if (typeof part !== 'string' || !part || part === '.' || part === '..' || /[\\/\x00]/.test(part)) throw new Error('Invalid data directory.');
      current = path.join(current, part);
      if (!fs.existsSync(current)) fs.mkdirSync(current, { mode: 0o700 });
      const stat = fs.lstatSync(current);
      if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Linked or invalid game folders must be managed manually.');
    }
    return current;
  }
  instance(id) {
    if (!INSTANCE_ID.test(id)) throw new Error('Choose an instance first.');
    const item = this.data.instances.find(i => i.id === id);
    if (!item) throw new Error('This instance no longer exists.');
    return structuredClone(item);
  }
  create({ name, minecraft, loader = 'vanilla', loaderVersion = null, preset = false }) {
    if (this.data.instances.length >= 500) throw new Error('Manage existing instances before adding more.');
    const item = validateInstance({ id: randomUUID(), name: typeof name === 'string' ? name.trim() : name, minecraft, loader, loaderVersion: loader === 'fabric' ? loaderVersion : null,
      preset: Boolean(preset), status: 'created', createdAt: new Date().toISOString(), lastPlayed: null });
    const directory = this.safeDirectory('instances', item.id);
    try {
      this.mutate(() => {
        this.data.instances.push(item);
        this.data.selectedInstanceId = item.id;
      });
    } catch (error) {
      // Only remove our empty new directory; never recursively erase game data.
      try { fs.rmdirSync(directory); } catch { /* Preserve anything created meanwhile. */ }
      throw error;
    }
    return structuredClone(item);
  }
  select(id) { this.instance(id); this.mutate(() => { this.data.selectedInstanceId = id; }); }
  update(id, fields) {
    const old = this.instance(id);
    const allowed = Object.fromEntries(Object.entries(fields).filter(([key]) => ['name', 'status', 'lastPlayed', 'versionId', 'javaMajor', 'preset'].includes(key)));
    const updated = validateInstance({ ...old, ...allowed });
    this.mutate(() => { this.data.instances[this.data.instances.findIndex(i => i.id === id)] = updated; });
    return structuredClone(updated);
  }
  delete(id) {
    this.instance(id);
    const directory = this.safeDirectory('instances', id);
    // Move to trash first; a failed settings write can restore the instance.
    const trash = path.join(this.safeDirectory('trash'), `${id}-${Date.now()}`);
    fs.renameSync(directory, trash);
    try {
      this.mutate(() => {
        this.data.instances = this.data.instances.filter(i => i.id !== id);
        if (this.data.selectedInstanceId === id) this.data.selectedInstanceId = this.data.instances[0]?.id ?? null;
      });
    } catch (error) { fs.renameSync(trash, directory); throw error; }
    // Keep recoverable game data in launcher trash; never recursively delete worlds here.
    return { trash };
  }
  settings(value) {
    const settings = this.validateSettings({ ...this.data.settings, ...value });
    this.mutate(() => { this.data.settings = settings; });
    return structuredClone(settings);
  }
}
