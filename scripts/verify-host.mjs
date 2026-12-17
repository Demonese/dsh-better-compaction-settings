/**
 * Real-host integration verification against a DSH rc build.
 *
 * Offline tests (`npm test`) cannot prove that a global `internal/config`
 * waterfall reaches the shipped BasicCompactionEngine, because that depends on
 * the host's Loader, preset trees and Typert schema. This script boots a real
 * `dsh` CLI with a `--patch` overlay that mounts this plugin plus a temporary
 * probe, then asserts the injected effectiveConfig, the RPC route, the client
 * half registration and (optionally) a real headless turn against a local
 * Messages-compatible mock LLM. No provider key is required.
 *
 * Usage:
 *   npm run verify:host -- --dsh /path/to/@deepseek-ai/dsh/lib/bin.js [--headless]
 *
 * Options: --dsh <path> (or DSH_RC3_BIN)  host CLI entry
 *          --home <dir>                   isolated DSH_HOME (temp by default)
 *          --port <n>                     web listener port (default 3099)
 *          --headless                     also run a headless turn with the mock LLM
 *          --keep                         keep the temp workspace for inspection
 */

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { writePolicyStore } from '../server/lib/policy-store.js';
import { RPC_PATH } from '../server/lib/rpc.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const results = [];
const check = (label, fn) => {
  try { fn(); results.push(`  ok   ${label}`); }
  catch (error) { results.push(`  FAIL ${label}: ${error.message}`); throw error; }
};

function args() {
  const out = { headless: false, keep: false, port: 3099 };
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--dsh') out.dsh = resolve(argv[++i]);
    else if (argv[i] === '--home') out.home = resolve(argv[++i]);
    else if (argv[i] === '--port') out.port = Number(argv[++i]);
    else if (argv[i] === '--headless') out.headless = true;
    else if (argv[i] === '--keep') out.keep = true;
    else throw new Error(`unknown option ${argv[i]}`);
  }
  out.dsh ??= process.env.DSH_RC3_BIN ? resolve(process.env.DSH_RC3_BIN) : undefined;
  assert.ok(out.dsh && existsSync(out.dsh), 'pass --dsh <path to @deepseek-ai/dsh/lib/bin.js> or set DSH_RC3_BIN');
  return out;
}

const PROBE = `/** Temporary probe: report the final effectiveConfig of fibers. */
export const name = 'verify-probe';
export const inject = [];
const safe = (read) => { try { return read(); } catch { return '<blocked>'; } };
export function apply(ctx) {
  ctx.on('internal/config', (fiber, next) => {
    const config = next();
    const callbackName = safe(() => fiber?.runtime?.callback?.name);
    const entryId = safe(() => fiber?.entry?.options?.id);
    if (callbackName === 'BasicCompactionEngine' || entryId === 'compaction-basic') {
      console.error('[probe] ENGINE_CONFIG ' + JSON.stringify(config));
    } else if (config && typeof config === 'object') {
      const rows = Array.isArray(config) ? config : Array.isArray(config.plugins) ? config.plugins : undefined;
      const group = rows?.find(row => row?.id === 'compaction');
      const basic = group?.config?.find?.(row => row?.id === 'compaction-basic');
      if (basic) console.error('[probe] TREE_BASIC ' + JSON.stringify({ basicConfig: basic.config }));
    }
    return config;
  }, { global: true, prepend: true });
}
export default { name, inject, apply };
`;

const POLICIES = {
  defaults: { thresholdRatio: 0.42, headroomTokens: 4096 },
  modelPolicies: [{ provider: 'deepseek-official', model: 'deepseek-flash', thresholdRatio: 0.31, retainTokens: 900 }],
};

function patchFor(pluginEntry, clientEntry, probePath) {
  return [
    '- insert:',
    `    - id: better-compaction-settings`,
    `      name: ${pluginEntry}`,
    `      config:`,
    `        file: POLICIES_FILE`,
    // The client-only bundle needs its own Loader entry so the client-modules
    // scanner discovers its dsh.client declaration and serves ./client.
    `    - id: better-compaction-settings-client`,
    `      name: ${clientEntry}`,
    `    - id: verify-probe`,
    `      name: ${probePath}`,
    ...['preset-standard', 'preset-ptc', 'preset-minimal', 'preset-cordis'].flatMap(id => [
      `- id: ${id}`,
      '  inject: [betterCompactionSettingsGate]',
    ]),
    '',
  ].join('\n');
}

/** Boot a host child process and collect its output until it settles. */
function boot(command, env, waitFor) {
  const child = spawn(process.execPath, command, { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', chunk => { stdout += chunk; });
  child.stderr.on('data', chunk => { stderr += chunk; });
  const ready = new Promise((done, fail) => {
    const timer = setTimeout(() => fail(new Error(`host did not become ready:\n${stdout}\n${stderr}`)), 25_000);
    const poll = setInterval(() => {
      if (waitFor(stdout, stderr)) { clearInterval(poll); clearTimeout(timer); done(); }
    }, 100);
    child.once('exit', (code) => {
      clearInterval(poll); clearTimeout(timer);
      if (waitFor(stdout, stderr)) done();
      else fail(new Error(`host exited early (${code}):\n${stdout}\n${stderr}`));
    });
  });
  return { child, ready, out: () => stdout, err: () => stderr };
}

const baseEnv = (home, policies) => ({
  ...process.env,
  DSH_HOME: home,
  DSH_BETTER_COMPACTION_SETTINGS_FILE: policies,
  NO_PROXY: '127.0.0.1,localhost',
  no_proxy: '127.0.0.1,localhost',
});

async function request(url, options = {}, cookie) {
  const headers = { ...options.headers };
  if (cookie) headers.cookie = cookie;
  const response = await fetch(url, { ...options, headers });
  return { status: response.status, text: await response.text(), cookie: response.headers.get('set-cookie') };
}

function jsonPost(body, cookie) {
  return { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) };
}

function startMockLlm(port) {
  const server = createServer((req, res) => {
    if (req.url === '/healthz') { res.writeHead(200).end('ok'); return; }
    if (req.method !== 'POST' || !req.url.startsWith('/v1/messages')) { res.writeHead(404).end(); return; }
    const chunks = [];
    req.on('data', chunk => chunks.push(chunk));
    req.on('end', () => {
      let body;
      try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { res.writeHead(400).end(); return; }
      const text = 'MOCK_OK MOCK_OK ';
      const sse = (payload) => res.write(`event: ${payload.type}\ndata: ${JSON.stringify(payload)}\n\n`);
      res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache' });
      sse({ type: 'message_start', message: { id: 'mock', type: 'message', role: 'assistant', model: body.model, content: [], usage: { input_tokens: 3, output_tokens: 0 } } });
      sse({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } });
      sse({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } });
      sse({ type: 'content_block_stop', index: 0 });
      sse({ type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 16 } });
      sse({ type: 'message_stop' });
      res.end();
    });
  });
  return new Promise(done => server.listen(port, '127.0.0.1', () => done(server)));
}

async function main() {
  const options = args();
  const tmp = mkdtempSync(join(tmpdir(), 'dsh-bcs-verify-'));
  const home = options.home ?? join(tmp, 'home');
  const policies = join(tmp, 'policies.json');
  const probePath = join(tmp, 'verify-probe.mjs');
  const pluginEntry = join(root, 'server', 'lib', 'index.js');
  const clientEntry = join(root, 'client', 'index.js');
  writePolicyStore(POLICIES, policies);
  writeFileSync(probePath, PROBE);
  const patch = join(tmp, 'verify.patch.yml');
  writeFileSync(patch, patchFor(pluginEntry, clientEntry, probePath).replace('POLICIES_FILE', policies));
  const headlessPatch = join(tmp, 'headless.patch.yml');
  writeFileSync(headlessPatch, [
    '- insert:',
    `    - id: better-compaction-settings`,
    `      name: ${pluginEntry}`,
    `      config:`,
    `        file: ${policies}`,
    `    - id: verify-probe`,
    `      name: ${probePath}`,
    '',
  ].join('\n'));

  let web;
  let mock;
  let headless;
  try {
    console.log(`host verification (${options.dsh})`);
    web = boot([options.dsh, '--profile', 'web', '--patch', patch, '--no-open', '--port', String(options.port)],
      baseEnv(home, policies), stdout => stdout.includes('dsh web: http://'));
    await web.ready;
    const url = `http://127.0.0.1:${options.port}`;
    const token = web.out().match(/token=([\w-]+)/)?.[1];
    assert.ok(token, 'no launch token printed');

    const probeLines = web.err().split('\n').filter(line => line.includes('[probe]'));
    const engines = probeLines.filter(line => line.includes('ENGINE_CONFIG'));
    const trees = probeLines.filter(line => line.includes('TREE_BASIC'));
    check('web: no fatal load failure', () => assert.ok(!web.err().includes('fatal load failure'), web.err()));
    check('web: probe saw >=1 BasicCompactionEngine config', () => assert.ok(engines.length >= 1, `got ${engines.length}`));
    check('web: probe saw >=1 preset row-tree injection', () => assert.ok(trees.length >= 1, `got ${trees.length}`));
    check('web: injected engine config keeps modelPolicies', () => {
      for (const line of engines) {
        const value = JSON.parse(line.slice(line.indexOf('{')));
        assert.equal(value.thresholdRatio, 0.42);
        assert.equal(value.modelPolicies[0].thresholdRatio, 0.31);
      }
    });

    const login = await request(`${url}/?token=${token}`, { redirect: 'manual' });
    const cookie = login.cookie?.split(';')[0];
    assert.ok(cookie, 'no browser cookie from token exchange');

    const describe = await request(`${url}${RPC_PATH}`, jsonPost({ method: 'describe' }), cookie);
    check('rpc: describe returns the plugin-owned document', () => {
      assert.equal(describe.status, 200);
      const value = JSON.parse(describe.text).value;
      assert.equal(value.defaults.thresholdRatio, 0.42);
      assert.equal(value.modelPolicies.length, 1);
    });
    const preview = await request(`${url}${RPC_PATH}`, jsonPost({
      method: 'preview',
      params: { contextWindow: 64000, reservedCompletionTokens: 8192, defaults: POLICIES.defaults, modelPolicies: [], route: { provider: 'deepseek-official', model: 'deepseek-flash' } },
    }), cookie);
    check('rpc: preview resolves concrete token budgets', () => {
      const value = JSON.parse(preview.text).value;
      assert.equal(value.spec.thresholdTokens, 26880);
    });
    const conflict = await request(`${url}${RPC_PATH}`, jsonPost({
      method: 'replace', params: { expectedRevision: 0, defaults: {}, modelPolicies: [] },
    }), cookie);
    check('rpc: stale revision is rejected', () => assert.equal(JSON.parse(conflict.text).error.code, 'conflict'));
    const crossSite = await request(`${url}${RPC_PATH}`, {
      ...jsonPost({ method: 'describe' }),
      headers: { 'content-type': 'application/json', 'sec-fetch-site': 'cross-site' },
    }, cookie);
    check('rpc: cross-site writes are refused', () => assert.equal(crossSite.status, 403));

    const index = await request(`${url}/`, {}, cookie);
    check('client: boot manifest lists the separate client plugin', () => {
      assert.ok(index.text.includes('dsh-better-compaction-settings-client'), 'client plugin missing from index');
      assert.ok(index.text.includes('"id":"dsh-better-compaction-settings-client"'), 'client roster entry missing');
    });
    // The combo route is `plugins/??<id>/client.js&rev=<hash>`; read the exact
    // reference out of the index instead of guessing its query string.
    const bundleRef = (index.text.match(/[^"'\s<>]*dsh-better-compaction-settings-client\/client\.js[^"'\s<>]*/) ?? [])[0];
    const clientBundle = bundleRef
      ? await request(`${url}/${bundleRef.replaceAll('&amp;', '&')}`, {}, cookie)
      : null;
    check('client: browser bundle is served from the client plugin', () => {
      assert.ok(bundleRef, 'client.js URL missing from index');
      assert.equal(clientBundle.status, 200, `status ${clientBundle.status}`);
      assert.ok(clientBundle.text.includes('settings.section'), 'settings.section registration missing');
    });

    if (options.headless) {
      const mockPort = options.port + 1;
      mock = await startMockLlm(mockPort);
      headless = boot([options.dsh, '--profile', 'headless', '--patch', headlessPatch, 'Reply briefly.'], {
        ...baseEnv(home, policies),
        DEEPSEEK_BASE_URL: `http://127.0.0.1:${mockPort}/v1`,
        DEEPSEEK_API_KEY: 'mock-key',
      }, (stdout, stderr) => stdout.includes('MOCK_OK') || stderr.includes('fatal'));
      await headless.ready;
      if (headless.child.exitCode === null) await new Promise(done => headless.child.once('exit', done));
      check('headless: real LLM turn answers through the mock provider', () => assert.ok(headless.out().includes('MOCK_OK'), headless.out()));
      const engineLines = headless.err().split('\n').filter(line => line.includes('ENGINE_CONFIG'));
      check('headless: top-level engine row received the injection', () => {
        assert.ok(engineLines.length >= 1, `got ${engineLines.length}`);
        const value = JSON.parse(engineLines[0].slice(engineLines[0].indexOf('{')));
        assert.equal(value.thresholdRatio, 0.42);
        assert.equal(value.modelPolicies[0].thresholdRatio, 0.31);
      });
    }

    console.log(results.join('\n'));
    console.log(`\nall host checks passed${options.headless ? ' (web + headless)' : ' (web)'}`);
  } finally {
    web?.child.kill('SIGTERM');
    headless?.child.kill('SIGTERM');
    mock?.close();
    if (options.keep) console.log(`workspace kept at ${tmp}`);
    else rmSync(tmp, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(results.join('\n'));
  console.error(`\nhost verification failed: ${error.message}`);
  process.exit(1);
});
