import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { PACK_DIRS, packAll, resolveNpmCli } from '../scripts/pack-lib.mjs';

function withTemp(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-bcs-pack-'));
  try { fn(dir); } finally { rmSync(dir, { recursive: true, force: true }); }
}

function touch(file) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, '// stub\n');
}

test('resolveNpmCli prefers npm_execpath when it names npm-cli.js', () => {
  withTemp((dir) => {
    const cli = join(dir, 'npm', 'bin', 'npm-cli.js');
    touch(cli);
    assert.equal(
      resolveNpmCli({ env: { npm_execpath: cli }, execPath: join(dir, 'node.exe') }),
      cli,
    );
  });
});

test('resolveNpmCli ignores another package manager CLI and uses npm beside Node', () => {
  withTemp((dir) => {
    const pnpm = join(dir, 'pnpm', 'bin', 'pnpm.cjs');
    touch(pnpm);
    const nodeDir = join(dir, 'node');
    const adjacent = join(nodeDir, 'node_modules', 'npm', 'bin', 'npm-cli.js');
    touch(adjacent);
    assert.equal(
      resolveNpmCli({ env: { npm_execpath: pnpm }, execPath: join(nodeDir, 'node.exe') }),
      adjacent,
    );
  });
});

test('resolveNpmCli ignores a stale npm_execpath and uses npm beside Node', () => {
  withTemp((dir) => {
    const nodeDir = join(dir, 'node');
    const adjacent = join(nodeDir, 'node_modules', 'npm', 'bin', 'npm-cli.js');
    touch(adjacent);
    assert.equal(
      resolveNpmCli({
        env: { npm_execpath: join(dir, 'missing', 'npm-cli.js') },
        execPath: join(nodeDir, 'node.exe'),
      }),
      adjacent,
    );
  });
});

test('resolveNpmCli fails clearly instead of guessing a shell command', () => {
  withTemp((dir) => {
    assert.throws(
      () => resolveNpmCli({ env: {}, execPath: join(dir, 'node.exe') }),
      /cannot locate npm CLI \(npm-cli\.js\)/,
    );
  });
});

test('packAll runs npm through the current Node executable without a shell', () => {
  withTemp((dir) => {
    const cli = join(dir, 'npm', 'bin', 'npm-cli.js');
    touch(cli);
    const root = join(dir, 'repo');
    mkdirSync(root, { recursive: true });
    const execPath = join(dir, 'node.exe');
    const calls = [];
    const dist = packAll({
      root,
      env: { npm_execpath: cli },
      execPath,
      run: (command, args, options) => { calls.push({ command, args, options }); },
    });

    assert.equal(dist, join(root, 'dist'));
    assert.equal(existsSync(dist), true);
    assert.deepEqual(PACK_DIRS, ['server', 'client']);
    assert.equal(calls.length, PACK_DIRS.length);
    for (const [index, dirName] of PACK_DIRS.entries()) {
      assert.equal(calls[index].command, execPath);
      assert.deepEqual(calls[index].args, [cli, 'pack', '--pack-destination', dist]);
      assert.equal(calls[index].options.cwd, join(root, dirName));
      assert.equal(calls[index].options.stdio, 'inherit');
      assert.equal(calls[index].options.shell, undefined);
    }
  });
});

test('packAll rejects a missing workspace root', () => {
  assert.throws(() => packAll(), /packAll requires the workspace root/);
});
