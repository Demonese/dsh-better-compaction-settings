import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { apply, GATE_SERVICE, name as pluginName } from '../server/lib/index.js';
import { RPC_PATH } from '../server/lib/rpc.js';
import { writePolicyStore } from '../server/lib/policy-store.js';

function harness() {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-bcs-host-'));
  const file = join(dir, 'policies.json');
  const listeners = new Map();
  const provided = [];
  const routes = [];
  const warnings = [];
  const ctx = {
    logger: { warn: message => warnings.push(message), info() {} },
    on(event, callback, options) {
      listeners.set(event, { callback, options });
      return () => listeners.delete(event);
    },
    inject(keys, callback) {
      const host = {
        effect(register) { return register(); },
        webServer: { register(route) { routes.push(route); return () => {}; } },
      };
      callback(host);
      return host;
    },
    reflect: { provide(service) { provided.push(service); } },
  };
  return { ctx, file, dir, listeners, provided, routes, warnings,
    cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

const basicRow = () => ({ id: 'compaction-basic', name: '@deepseek-ai/dsh-compaction-basic' });

test('apply registers the global config hook, the gate and one RPC route', () => {
  const h = harness();
  try {
    const result = apply(h.ctx, { file: h.file });
    assert.equal(pluginName, 'better-compaction-settings');
    assert.equal(result.file, h.file);
    assert.equal(h.listeners.get('internal/config').options.global, true);
    assert.deepEqual(h.provided, [GATE_SERVICE]);
    assert.equal(h.routes.length, 1);
    assert.equal(h.routes[0].kind, 'exact');
    assert.equal(h.routes[0].path, RPC_PATH);
    assert.equal(h.routes[0].auth, 'required');
    assert.equal(typeof h.routes[0].handler, 'function');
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
    const { callback } = h.listeners.get('internal/config');
    const resolved = callback({ uid: 1, runtime: { name: 'other' } }, () => [basicRow()]);
    assert.equal(resolved[0].config.thresholdRatio, 0.75);
    assert.equal(resolved[0].config.modelPolicies[0].thresholdRatio, 0.6);
  } finally { h.cleanup(); }
});

test('a corrupt store degrades to the preset config instead of throwing', () => {
  const h = harness();
  try {
    writeFileSync(h.file, '{ broken');
    apply(h.ctx, { file: h.file });
    const { callback } = h.listeners.get('internal/config');
    const rows = [basicRow()];
    assert.equal(callback({ uid: 1 }, () => rows), rows);
    assert.equal(h.warnings.length, 1);
    assert.match(h.warnings[0], /cannot read policy store/);
  } finally { h.cleanup(); }
});

test('reloadEngines updates mounted engines with noSave and the latest policies', () => {
  const h = harness();
  try {
    writePolicyStore({ modelPolicies: [{ provider: 'p', model: 'm', headroomTokens: 4096 }] }, h.file);
    const result = apply(h.ctx, { file: h.file });
    const { callback } = h.listeners.get('internal/config');
    const updates = [];
    const engineFiber = {
      uid: 7,
      runtime: { name: '@deepseek-ai/dsh-compaction-basic' },
      config: { auto: true },
      update(config, noSave) { updates.push({ config, noSave }); },
    };
    callback(engineFiber, () => ({}));
    const report = result.reloadEngines();
    assert.equal(report.restarted, 1);
    assert.equal(report.failed, 0);
    assert.equal(updates.length, 1);
    assert.equal(updates[0].noSave, true);
    assert.equal(updates[0].config.auto, true);
    assert.equal(updates[0].config.modelPolicies[0].headroomTokens, 4096);
    assert.equal(h.warnings.length, 0);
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
    const { callback } = h.listeners.get('internal/config');
    const engineFiber = { uid: 3, runtime: { callback: { name: 'BasicCompactionEngine' } } };
    const value = callback(engineFiber, () => ({ auto: true }));
    assert.equal(value.auto, true, 'unrelated keys are preserved');
    assert.equal(value.thresholdRatio, 0.42);
    assert.equal(value.headroomTokens, 4096);
    assert.equal(value.modelPolicies[0].thresholdRatio, 0.31);
    // Idempotent: the raw config is never mutated, so a second resolution
    // cannot accumulate overrides.
    assert.equal(callback(engineFiber, () => ({ auto: true })).modelPolicies.length, 1);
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
    const { callback } = h.listeners.get('internal/config');
    const engineFiber = { uid: 3, runtime: { name: 'BasicCompactionEngine' } };
    // Loader hands `() => undefined` to a top-level host row with no `config` key.
    const value = callback(engineFiber, () => undefined);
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
    const { callback } = h.listeners.get('internal/config');
    const config = { auto: true };
    assert.equal(callback({ runtime: { callback: { name: 'BasicCompactionEngine' } } }, () => config), config);
  } finally { h.cleanup(); }
});

test('reloadEngines drops disposed fibers and warns on a failing update', () => {
  const h = harness();
  try {
    const result = apply(h.ctx, { file: h.file });
    const { callback } = h.listeners.get('internal/config');
    callback({
      uid: null, runtime: { name: '@deepseek-ai/dsh-compaction-basic' }, config: {},
      update() { throw new Error('should not be called'); },
    }, () => ({}));
    callback({
      uid: 9, runtime: { name: '@deepseek-ai/dsh-compaction-basic' }, config: {},
      update() { throw new Error('gone'); },
    }, () => ({}));
    const report = result.reloadEngines();
    assert.equal(report.restarted, 0);
    assert.equal(report.failed, 1);
    assert.match(h.warnings[0], /engine reload failed/);
  } finally { h.cleanup(); }
});
