/**
 * Packaging helpers for the release script.
 *
 * npm ships as a JavaScript CLI (`npm-cli.js`). Spawning the Windows `.cmd`
 * shim requires a shell: Node refuses that without `shell: true` (EINVAL) and
 * shell mode concatenates arguments without escaping (DEP0190). Run npm's
 * JavaScript entry with the current Node executable instead — the same command
 * works on every platform, with no shell and no manual quoting.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

/** Workspace packages packed into `dist`, in release order. */
export const PACK_DIRS = Object.freeze(['server', 'client']);

const NPM_CLI_NAME = /(?:^|[\\/])npm-cli\.js$/i;

/**
 * Locate npm's JavaScript CLI.
 *
 * `npm_execpath` is set when an npm script launched us; accept it only when it
 * names npm-cli.js (a pnpm invocation must not silently run `pnpm pack`).
 * Otherwise look for npm beside the Node executable.
 *
 * @param {object} [options]
 * @param {Record<string, string | undefined>} [options.env]
 * @param {string} [options.execPath]
 * @param {(path: string) => boolean} [options.exists]
 * @returns {string} absolute path of npm-cli.js
 */
export function resolveNpmCli({ env = process.env, execPath = process.execPath, exists = existsSync } = {}) {
  const fromNpm = env?.npm_execpath;
  if (typeof fromNpm === 'string' && NPM_CLI_NAME.test(fromNpm) && exists(fromNpm)) return resolve(fromNpm);
  const adjacent = join(dirname(execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js');
  if (exists(adjacent)) return adjacent;
  throw new Error(
    'cannot locate npm CLI (npm-cli.js); run `npm run pack:release` or install npm beside this Node executable',
  );
}

/**
 * Pack every workspace plugin into `<root>/dist` without spawning a shell.
 *
 * @param {object} options
 * @param {string} options.root Workspace root containing `server/` and `client/`.
 * @param {Record<string, string | undefined>} [options.env]
 * @param {string} [options.execPath]
 * @param {(path: string) => boolean} [options.exists]
 * @param {typeof execFileSync} [options.run] Injectable for tests.
 * @returns {string} absolute `dist` directory.
 */
export function packAll({
  root,
  env = process.env,
  execPath = process.execPath,
  exists = existsSync,
  run = execFileSync,
} = {}) {
  if (typeof root !== 'string' || root === '') throw new TypeError('packAll requires the workspace root');
  const dist = join(root, 'dist');
  mkdirSync(dist, { recursive: true });
  const npmCli = resolveNpmCli({ env, execPath, exists });
  for (const dir of PACK_DIRS) {
    run(execPath, [npmCli, 'pack', '--pack-destination', dist], {
      cwd: join(root, dir),
      stdio: 'inherit',
    });
  }
  return dist;
}
