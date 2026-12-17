import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { apply, name as pluginName } from '../server/lib/index.js';
import { RPC_PATH } from '../server/lib/rpc.js';
import { writePolicyStore } from '../server/lib/policy-store.js';

function harness() {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-bcs-host-'));
  const file = join(dir, 'policies.json');
  const listeners = new Map();
  const routes = [];
  const warnings = [];
  const runtimes = [];
  const ctx = {
    logger: { warn: message => warnings.push(message), info() {} },
    on(event, callback, options) {
      if (!listeners.has(event)) listeners.set(event, []);
      listeners.get(event).push({ callback, options });
      return () => {
        const arr = listeners.get(event) ?? [];
        const i = arr.findIndex(entry => entry.callback === callback);
        if (i >= 0) arr.splice(i, 1);
      };
    },
    inject(keys, callback) {
      const host = {
        effect(register) { return register(); },
        webServer: { register(route) { routes.push(route); return () => {}; } },
      };
      callback(host);
      return host;
    },
    registry: { values() { return runtimes[Symbol.iterator](); } },
  };
  const emit = (event, ...args) => {
    for (const { callback } of listeners.get(event) ?? []) callback(...args);
  };
  return { ctx, file, dir, listeners, routes, warnings, runtimes, emit,
    cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

const basicRow = () => ({ id: 'compaction-basic', name: '@deepseek-ai/dsh-compaction-basic' });
const configHook = h => h.listeners.get('internal/config')[0].callback;

/** A fake engine fiber with a working update() that records calls. */
function engineFiber(uid = 7, config = { auto: true }) {
  return {
    uid,
    runtime: { name: '@deepseek-ai/dsh-compaction-basic' },
    config,
    updates: [],
    update(next, noSave) { this.updates.push({ next, noSave }); },
  };
}

/** Flush the discovery microtasks queued during apply/emit. */
const settle = () => new Promise(resolve => queueMicrotask(resolve));

test('apply registers the global config hook, discovery events and one RPC route', () => {
  const h = harness();
  try {
    const result = apply(h.ctx, { file: h.file });
    assert.equal(pluginName, 'better-compaction-settings');
    assert.equal(result.file, h.file);
    assert.equal(h.listeners.get('internal/config')[0].options.global, true);
    assert.ok(h.listeners.has('internal/plugin'), 'internal/plugin listener missing');
    assert.ok(h.listeners.has('internal/status'), 'internal/status listener missing');
    assert.equal(typeof result.discoverEngines, 'function');
    assert.equal(h.routes.length, 1);
    assert.equal(h.routes[0].kind, 'exact');
    assert.equal(h.routes[0].path, RPC_PATH);
    assert.equal(h.routes[0].auth, 'required');
    assert.equal(typeof h.routes[0].handler, 'function');
    assert.equal(h.warnings.length, 0);
  } finally { h.cleanup(); }
});

test('internal/config injects the stored document into the shipped row', () => {
  const h = harness();
  try {
    writePolicyStore({
      defaults: { thresholdRatio: 0.75 },
      modelPolicies: [{ provider: 'p', model: 'm', thresholdRatio: 0.6 }],
    }, h.file);
    apply(h.ctx, { file: h.file });
    const resolved = configHook(h)({ uid: 1, runtime: { name: 'other' } }, () => [basicRow()]);
    assert.equal(resolved[0].config.thresholdRatio, 0.75);
    assert.equal(resolved[0].config.modelPolicies[0].thresholdRatio, 0.6);
  } finally { h.cleanup(); }
});

test('a corrupt store degrades to the preset config instead of throwing', () => {
  const h = harness();
  try {
    writeFileSync(h.file, '{ broken');
    apply(h.ctx, { file: h.file });
    const rows = [basicRow()];
    assert.equal(configHook(h)({ uid: 1 }, () => rows), rows);
    assert.equal(h.warnings.length, 1);
    assert.match(h.warnings[0], /cannot read policy store/);
  } finally { h.cleanup(); }
});

test('discoverEngines re-resolves an already-mounted engine with noSave and the latest policies', async () => {
  const h = harness();
  try {
    writePolicyStore({ modelPolicies: [{ provider: 'p', model: 'm', headroomTokens: 4096 }] }, h.file);
    const engine = engineFiber();
    h.runtimes.push({ fibers: [engine] });
    apply(h.ctx, { file: h.file });
    await settle();
    assert.equal(engine.updates.length, 1);
    assert.equal(engine.updates[0].noSave, true);
    assert.equal(engine.updates[0].next.auto, true);
    assert.equal(engine.updates[0].next.modelPolicies[0].headroomTokens, 4096);
  } finally { h.cleanup(); }
});

test('internal/plugin catches an engine created after apply', async () => {
  const h = harness();
  try {
    writePolicyStore({ defaults: { thresholdRatio: 0.5 } }, h.file);
    apply(h.ctx, { file: h.file });
    const engine = engineFiber(11, {});
    h.emit('internal/plugin', engine);
    await settle();
    assert.equal(engine.updates.length, 1);
    assert.equal(engine.updates[0].next.thresholdRatio, 0.5);
  } finally { h.cleanup(); }
});

test('self-heal is one-shot across repeated plugin and status events', async () => {
  const h = harness();
  try {
    writePolicyStore({ defaults: { thresholdRatio: 0.5 } }, h.file);
    apply(h.ctx, { file: h.file });
    const engine = engineFiber(12, {});
    h.emit('internal/plugin', engine);
    h.emit('internal/status', engine, 1);
    h.emit('internal/plugin', engine);
    h.emit('internal/status', engine, 2);
    await settle();
    assert.equal(engine.updates.length, 1, 'engine must be re-resolved exactly once');
  } finally { h.cleanup(); }
});

test('discovery ignores disposed fibers and non-engine fibers', async () => {
  const h = harness();
  try {
    apply(h.ctx, { file: h.file });
    const disposed = engineFiber(null, {});
    const ordinary = { uid: 3, runtime: { name: 'other' }, update() { throw new Error('not called'); } };
    h.runtimes.push({ fibers: [disposed, ordinary] });
    apply(h.ctx, { file: h.file });
    await settle();
    assert.equal(disposed.updates.length, 0);
  } finally { h.cleanup(); }
});

test('reloadEngines still re-resolves mounted engines after a save', () => {
  const h = harness();
  try {
    writePolicyStore({ modelPolicies: [{ provider: 'p', model: 'm', headroomTokens: 4096 }] }, h.file);
    const result = apply(h.ctx, { file: h.file });
    const engine = engineFiber(21, { auto: true });
    configHook(h)(engine, () => ({}));
    const report = result.reloadEngines();
    assert.equal(report.restarted, 1);
    assert.equal(report.failed, 0);
    assert.ok(engine.updates.length >= 1);
    assert.equal(engine.updates.at(-1).noSave, true);
    assert.equal(engine.updates.at(-1).next.modelPolicies[0].headroomTokens, 4096);
  } finally { h.cleanup(); }
});

test('internal/config injects into an engine fiber whose config is not a row tree', () => {
  const h = harness();
  try {
    writePolicyStore({
      defaults: { thresholdRatio: 0.42, headroomTokens: 4096 },
      modelPolicies: [{ provider: 'deepseek-official', model: 'deepseek-flash', thresholdRatio: 0.31 }],
    }, h.file);
    apply(h.ctx, { file: h.file });
    const engineFiber = { uid: 3, runtime: { callback: { name: 'BasicCompactionEngine' } } };
    const value = configHook(h)(engineFiber, () => ({ auto: true }));
    assert.equal(value.auto, true, 'unrelated keys are preserved');
    assert.equal(value.thresholdRatio, 0.42);
    assert.equal(value.headroomTokens, 4096);
    assert.equal(value.modelPolicies[0].thresholdRatio, 0.31);
    // Idempotent: the raw config is never mutated, so a second resolution
    // cannot accumulate overrides.
    assert.equal(configHook(h)(engineFiber, () => ({ auto: true })).modelPolicies.length, 1);
  } finally { h.cleanup(); }
});

test('internal/config injects even when the engine row declares no config at all', () => {
  const h = harness();
  try {
    writePolicyStore({
      defaults: { thresholdRatio: 0.42, headroomTokens: 4096 },
      modelPolicies: [{ provider: 'deepseek-official', model: 'deepseek-flash', thresholdRatio: 0.31 }],
    }, h.file);
    apply(h.ctx, { file: h.file });
    const engineFiber = { uid: 3, runtime: { name: 'BasicCompactionEngine' } };
    const value = configHook(h)(engineFiber, () => undefined);
    assert.equal(typeof value, 'object');
    assert.equal(value.thresholdRatio, 0.42);
    assert.equal(value.modelPolicies[0].thresholdRatio, 0.31);
  } finally { h.cleanup(); }
});

test('a corrupt store still degrades for an engine fiber config', () => {
  const h = harness();
  try {
    writeFileSync(h.file, '{ broken');
    apply(h.ctx, { file: h.file });
    const config = { auto: true };
    assert.equal(
      configHook(h)({ runtime: { callback: { name: 'BasicCompactionEngine' } } }, () => config),
      config,
    );
  } finally { h.cleanup(); }
});

test('reloadEngines drops disposed fibers and warns on a failing update', () => {
  const h = harness();
  try {
    const result = apply(h.ctx, { file: h.file });
    configHook(h)({
      uid: null, runtime: { name: '@deepseek-ai/dsh-compaction-basic' }, config: {},
      update() { throw new Error('should not be called'); },
    }, () => ({}));
    configHook(h)({
      uid: 9, runtime: { name: '@deepseek-ai/dsh-compaction-basic' }, config: {},
      update() { throw new Error('gone'); },
    }, () => ({}));
    const report = result.reloadEngines();
    assert.equal(report.restarted, 0);
    assert.equal(report.failed, 1);
    assert.match(h.warnings.at(-1), /engine reload failed/);
  } finally { h.cleanup(); }
});
