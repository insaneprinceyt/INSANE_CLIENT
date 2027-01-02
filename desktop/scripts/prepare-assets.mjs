import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { execFileSync } from 'node:child_process';

const desktop = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const repository = path.dirname(desktop);
const assets = path.join(desktop, 'assets');
const resources = path.join(desktop, 'resources');
const clientHash = '171ff34b58cc81c13d334ff4204c5f8472cb895af53397e3811b605feea08549';
const clientSize = 36634427;
const svg = await fs.readFile(path.join(assets, 'logo.svg'));
const mark = await sharp(svg).resize(760, 510, { fit: 'inside' }).png().toBuffer();
const icon = await sharp({ create: { width: 1024, height: 1024, channels: 4, background: '#090809' } })
  .composite([{ input: mark, gravity: 'centre' }]).png().toBuffer();
await fs.writeFile(path.join(assets, 'icon.png'), await sharp(icon).resize(512).png().toBuffer());

// ICO supports lossless PNG images. Keep small representations for Windows menus.
const icoSizes = [16, 32, 48, 64, 128, 256];
const icoImages = await Promise.all(icoSizes.map(size => sharp(icon).resize(size).png().toBuffer()));
const icoHeader = Buffer.alloc(6 + 16 * icoImages.length);
icoHeader.writeUInt16LE(1, 2); icoHeader.writeUInt16LE(icoImages.length, 4);
let offset = icoHeader.length;
icoImages.forEach((data, index) => {
  const start = 6 + index * 16;
  icoHeader[start] = icoHeader[start + 1] = icoSizes[index] % 256;
  icoHeader.writeUInt16LE(1, start + 4); icoHeader.writeUInt16LE(32, start + 6);
  icoHeader.writeUInt32LE(data.length, start + 8); icoHeader.writeUInt32LE(offset, start + 12);
  offset += data.length;
});
await fs.writeFile(path.join(assets, 'icon.ico'), Buffer.concat([icoHeader, ...icoImages]));

const icnsTypes = [[16, 'icp4'], [32, 'icp5'], [64, 'icp6'], [128, 'ic07'], [256, 'ic08'], [512, 'ic09'], [1024, 'ic10']];
const chunks = await Promise.all(icnsTypes.map(async ([size, type]) => {
  const data = await sharp(icon).resize(size).png().toBuffer();
  const header = Buffer.alloc(8); header.write(type); header.writeUInt32BE(data.length + 8, 4);
  return Buffer.concat([header, data]);
}));
const icnsHeader = Buffer.alloc(8); icnsHeader.write('icns');
icnsHeader.writeUInt32BE(8 + chunks.reduce((sum, chunk) => sum + chunk.length, 0), 4);
await fs.writeFile(path.join(assets, 'icon.icns'), Buffer.concat([icnsHeader, ...chunks]));

await fs.mkdir(resources, { recursive: true });
if (process.platform === 'darwin') {
  execFileSync('/usr/bin/clang', ['-O2', '-Wall', '-Werror', path.join(desktop, 'native/replace-app.c'), '-o', path.join(resources, 'replace-app')]);
}
const client = await fs.readFile(path.join(repository, 'Hyper_Launcher_v3/src/main/assets/client/insane-client-1.1.2.jar'));
const provenance = JSON.parse(await fs.readFile(path.join(repository, 'third_party/pyes-client/UPSTREAM.json'), 'utf8'));
if (client.length !== clientSize || createHash('sha256').update(client).digest('hex') !== clientHash ||
    provenance.output_sha256 !== clientHash || provenance.output_bytes !== clientSize) throw new Error('Bundled client verification failed.');
await fs.writeFile(path.join(resources, 'insane-client-1.1.2.jar'), client);
await fs.writeFile(path.join(resources, 'provenance.json'), JSON.stringify(provenance, null, 2) + '\n');
const agent = await fs.readFile(path.join(repository, 'Hyper_Launcher_v3/src/main/assets/components/authlib-injector/authlib-injector.jar'));
const agentProvenance = JSON.parse(await fs.readFile(path.join(desktop, 'authlib-provenance.json'), 'utf8'));
if (agent.length !== agentProvenance.size || createHash('sha256').update(agent).digest('hex') !== agentProvenance.sha256) throw new Error('Bundled Ely.by component verification failed.');
await fs.writeFile(path.join(resources, 'authlib-injector.jar'), agent);
await fs.copyFile(path.join(desktop, 'authlib-provenance.json'), path.join(resources, 'authlib-provenance.json'));
await fs.cp(path.join(desktop, 'licenses'), path.join(resources, 'licenses'), { recursive: true });
await fs.copyFile(path.join(repository, 'third_party/pyes-client/NOTICE.txt'), path.join(resources, 'licenses/PYES-NOTICE.txt'));
await fs.copyFile(path.join(repository, 'third_party/pyes-client/LICENSE'), path.join(resources, 'licenses/PYES-LICENSE.txt'));
const microsoftClientId = (process.env.INSANE_MICROSOFT_CLIENT_ID || '').trim();
if (microsoftClientId && !/^[A-Za-z0-9-]{16,128}$/.test(microsoftClientId)) throw new Error('Invalid public Microsoft application client ID. Do not supply a client secret.');
await fs.writeFile(path.join(resources, 'config.json'), JSON.stringify({ microsoftClientId }, null, 2) + '\n');
console.log(`Desktop icons and verified components prepared. Microsoft sign-in: ${microsoftClientId ? 'configured' : 'publisher client ID not configured'}.`);
