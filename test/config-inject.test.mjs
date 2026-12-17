import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BASIC_ENGINE_NAME,
  dedupeModelPolicies,
  injectPolicyIntoConfig,
  isBasicEngineRow,
} from '../server/lib/config-inject.js';

const document = {
  version: 1,
  revision: 2,
  defaults: { thresholdRatio: 0.75 },
  modelPolicies: [{
    provider: 'deepseek-official',
    model: 'deepseek-v4-flash',
    thresholdRatio: 0.7,
    headroomTokens: 4096,
  }],
};

function basicRow(config = {}) {
  return { id: 'compaction-basic', name: BASIC_ENGINE_NAME, ...(Object.keys(config).length ? { config } : {}) };
}

test('isBasicEngineRow matches id or name only', () => {
  assert.equal(isBasicEngineRow(basicRow()), true);
  assert.equal(isBasicEngineRow({ id: 'compaction-basic' }), true);
  assert.equal(isBasicEngineRow({ name: '@deepseek-ai/dsh-something-else' }), false);
  assert.equal(isBasicEngineRow(null), false);
});

test('injects into a bare row array', () => {
  const rows = [{ id: 'other', name: 'x' }, basicRow({ auto: true })];
  const { value, injected } = injectPolicyIntoConfig(rows, document);
  assert.equal(injected, 1);
  assert.equal(value[0], rows[0]);
  assert.equal(value[1].config.auto, true);
  assert.equal(value[1].config.thresholdRatio, 0.75);
  assert.deepEqual(value[1].config.modelPolicies, document.modelPolicies);
  assert.equal(rows[1].config.modelPolicies, undefined, 'source tree is not mutated');
});

test('injects into { plugins: [...] }', () => {
  const container = { plugins: [basicRow()], other: 42 };
  const { value, injected } = injectPolicyIntoConfig(container, document);
  assert.equal(injected, 1);
  assert.equal(value.other, 42);
  assert.notEqual(value, container);
  assert.equal(value.plugins[0].config.modelPolicies.length, 1);
});

test('injects into { config: { plugins: [...] } }', () => {
  const container = { config: { plugins: [basicRow()], extra: 'keep' } };
  const { value, injected } = injectPolicyIntoConfig(container, document);
  assert.equal(injected, 1);
  assert.equal(value.config.extra, 'keep');
  assert.equal(value.config.plugins[0].config.modelPolicies[0].thresholdRatio, 0.7);
});

test('recurses into preset rows whose config is a bare array', () => {
  const preset = {
    id: 'preset-standard',
    name: '@deepseek-ai/dsh-agent-preset',
    config: [
      {
        id: 'compaction',
        name: 'cordis:group',
        isolate: { compaction: true },
        config: [basicRow({ auto: false })],
      },
    ],
  };
  const { value, injected } = injectPolicyIntoConfig([preset], document);
  assert.equal(injected, 1);
  assert.equal(value[0].config[0].isolate.compaction, true);
  assert.equal(value[0].config[0].config[0].config.auto, false);
  assert.equal(value[0].config[0].config[0].config.modelPolicies.length, 1);
});

test('does not mistake an ordinary config with a plugins field for a row tree', () => {
  const config = { plugins: ['alpha', 'beta'], enabled: true };
  const { value, injected } = injectPolicyIntoConfig(config, document);
  assert.equal(injected, 0);
  assert.equal(value, config);
  const nested = { config: { plugins: [{ kind: 'x' }, { kind: 'y' }] } };
  assert.equal(injectPolicyIntoConfig(nested, document).injected, 0);
});

test('returns the original value when no backend row exists', () => {
  const rows = [{ id: 'other' }];
  const { value, injected } = injectPolicyIntoConfig(rows, document);
  assert.equal(injected, 0);
  assert.equal(value, rows);
  assert.equal(injectPolicyIntoConfig({ foo: 'bar' }, document).value.foo, 'bar');
  assert.equal(injectPolicyIntoConfig(null, document).injected, 0);
});

test('injection is idempotent and does not accumulate overrides', () => {
  const rows = [basicRow()];
  const first = injectPolicyIntoConfig(rows, document).value;
  const second = injectPolicyIntoConfig(first, document).value;
  assert.equal(second[0].config.modelPolicies.length, 1);
  assert.deepEqual(second[0].config, first[0].config);
});

test('does not loop on cyclic row trees', () => {
  const group = { id: 'group', config: [] };
  group.config.push(group);
  group.config.push(basicRow());
  const { injected } = injectPolicyIntoConfig([group], document);
  assert.equal(injected, 1);
});

test('dedupeModelPolicies keeps the first exact route', () => {
  const rows = [
    { provider: 'p', model: 'm', thresholdRatio: 0.7 },
    { provider: 'p', model: 'm', thresholdRatio: 0.9 },
    { provider: 'p', model: 'other' },
  ];
  const result = dedupeModelPolicies(rows);
  assert.equal(result.length, 2);
  assert.equal(result[0].thresholdRatio, 0.7);
});
