/** Cross-platform release packaging: create dist/ then npm pack both plugins into it. */
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
mkdirSync(dist, { recursive: true });
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
for (const dir of ['server', 'client']) {
  execFileSync(npm, ['pack', '--pack-destination', dist], { cwd: join(root, dir), stdio: 'inherit' });
}
