/** Cross-platform release packaging: create dist/ then npm pack both plugins into it. */
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { packAll } from './pack-lib.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
packAll({ root });
