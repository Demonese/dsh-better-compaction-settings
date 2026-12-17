import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CONFIG_VERSION,
  POLICY_KEYS,
  PolicyValidationError,
  UPSTREAM_DEFAULTS,
  emptyDocument,
  resolveCompactSpec,
  resolveEffectivePolicy,
  routeKey,
  validateDocument,
  validatePolicyPatch,
} from '../server/lib/policy-schema.js';

function rejectsWith(fn, code) {
  assert.throws(fn, error => error instanceof PolicyValidationError && error.code === code);
}

test('empty document is valid and has the upstream shape', () => {
  assert.deepEqual(emptyDocument(), {
    version: CONFIG_VERSION, revision: 0, defaults: {}, modelPolicies: [],
  });
  assert.equal(POLICY_KEYS.length, 9);
  assert.equal(UPSTREAM_DEFAULTS.thresholdRatio, 0.8);
});

test('validatePolicyPatch rejects upstream-invalid fields', () => {
  rejectsWith(() => validatePolicyPatch({ nope: 1 }), 'invalid-policy');
  rejectsWith(() => validatePolicyPatch({ thresholdRatio: 0 }), 'invalid-policy');
  rejectsWith(() => validatePolicyPatch({ thresholdRatio: 1.2 }), 'invalid-policy');
  rejectsWith(() => validatePolicyPatch({ headroomTokens: -1 }), 'invalid-policy');
  rejectsWith(() => validatePolicyPatch({ maxTokens: 1.5 }), 'invalid-policy');
  rejectsWith(() => validatePolicyPatch({ maxTokens: 0 }), 'invalid-policy');
  rejectsWith(() => validatePolicyPatch({ retainRatio: 0.5, retainTokens: 100 }), 'invalid-policy');
  rejectsWith(() => validatePolicyPatch({ summarizationProvider: 'a' }), 'invalid-policy');
  rejectsWith(() => validatePolicyPatch({ summarizationProvider: '', summarizationModel: 'b' }), 'invalid-policy');
});

test('validatePolicyPatch detaches a valid patch', () => {
  const source = { thresholdRatio: 0.7, headroomTokens: 4096 };
  const result = validatePolicyPatch(source);
  assert.notEqual(result, source);
  assert.deepEqual(result, source);
  assert.deepEqual(validatePolicyPatch({ summarizationProvider: 'a', summarizationModel: 'b' }), {
    summarizationProvider: 'a', summarizationModel: 'b',
  });
});

test('validateDocument rejects bad rows', () => {
  rejectsWith(() => validateDocument({ unknown: 1 }), 'invalid-document');
  rejectsWith(() => validateDocument({ version: 2 }), 'unsupported-version');
  rejectsWith(() => validateDocument({ modelPolicies: {} }), 'invalid-document');
  rejectsWith(() => validateDocument({ modelPolicies: [{ provider: 'p' }] }), 'invalid-document');
  rejectsWith(() => validateDocument({ modelPolicies: [{ provider: '', model: 'm' }] }), 'invalid-document');
  rejectsWith(() => validateDocument({ modelPolicies: [{ provider: 'p', model: 'm', nope: 1 }] }), 'invalid-document');
});

test('validateDocument rejects duplicate exact routes', () => {
  const rows = [
    { provider: 'p', model: 'm', thresholdRatio: 0.7 },
    { provider: 'p', model: 'm', headroomTokens: 4096 },
  ];
  rejectsWith(() => validateDocument({ modelPolicies: rows }), 'duplicate-route');
  assert.equal(routeKey('p', 'm'), 'p\u0000m');
});

test('validateDocument checks inherited retainRatio against thresholdRatio', () => {
  rejectsWith(() => validateDocument({
    defaults: { thresholdRatio: 0.1 },
    modelPolicies: [{ provider: 'p', model: 'm' }],
  }), 'invalid-policy');
  assert.doesNotThrow(() => validateDocument({
    defaults: { thresholdRatio: 0.5, retainRatio: 0.2 },
    modelPolicies: [{ provider: 'p', model: 'm' }],
  }));
  rejectsWith(() => validateDocument({
    modelPolicies: [{ provider: 'p', model: 'm', thresholdRatio: 0.3, retainRatio: 0.4 }],
  }), 'invalid-policy');
  // An absolute retainTokens inherits without a ratio comparison.
  assert.doesNotThrow(() => validateDocument({
    defaults: { thresholdRatio: 0.1, retainTokens: 2048 },
    modelPolicies: [{ provider: 'p', model: 'm' }],
  }));
});

test('validateDocument normalizes a full document', () => {
  const result = validateDocument({
    revision: 4,
    defaults: { thresholdRatio: 0.75 },
    modelPolicies: [{ provider: 'p', model: 'm', thresholdRatio: 0.7, headroomTokens: 4096 }],
    updatedAt: '2026-12-17T00:00:00.000Z',
  });
  assert.equal(result.version, CONFIG_VERSION);
  assert.equal(result.revision, 4);
  assert.equal(result.modelPolicies[0].provider, 'p');
  assert.equal(result.modelPolicies[0].headroomTokens, 4096);
  assert.equal(result.updatedAt, '2026-12-17T00:00:00.000Z');
});

test('resolveEffectivePolicy merges defaults and exact override', () => {
  const defaults = { thresholdRatio: 0.75, headroomTokens: 8192 };
  const rows = [{ provider: 'p', model: 'm', thresholdRatio: 0.6 }];
  assert.equal(resolveEffectivePolicy(defaults, rows, { provider: 'p', model: 'm' }).thresholdRatio, 0.6);
  assert.equal(resolveEffectivePolicy(defaults, rows, { provider: 'p', model: 'm' }).headroomTokens, 8192);
  assert.equal(resolveEffectivePolicy(defaults, rows, { provider: 'p', model: 'other' }).thresholdRatio, 0.75);
  assert.equal(resolveEffectivePolicy(defaults, rows, undefined).maxOverflowRetries, 1);
});

test('resolveEffectivePolicy resolves retention precedence', () => {
  const withTokens = resolveEffectivePolicy({ retainTokens: 2048 }, [], undefined);
  assert.deepEqual(withTokens.retainTokens, 2048);
  assert.equal(withTokens.retainRatio, undefined);
  const withRatio = resolveEffectivePolicy({}, [], undefined);
  assert.deepEqual(withRatio.retainRatio, 0.16);
  assert.equal(withRatio.retainTokens, undefined);
});

test('resolveCompactSpec reproduces the upstream formula', () => {
  const spec = resolveCompactSpec({ thresholdRatio: 0.8, headroomTokens: 65536, retainRatio: 0.16 }, 200000, 8192);
  assert.equal(spec.messageBudgetTokens, 191808);
  assert.equal(spec.pressureBudgetTokens, 126272);
  assert.equal(spec.thresholdTokens, 126272);
  assert.equal(spec.retainTokens, Math.floor(191808 * 0.16));
  const absolute = resolveCompactSpec(
    { thresholdRatio: 0.8, headroomTokens: 4096, retainTokens: 2048 }, 32768, 4096,
  );
  assert.equal(absolute.thresholdTokens, Math.floor(Math.min(32768 * 0.8, 32768 - 4096 - 4096)));
  assert.equal(absolute.retainTokens, 2048);
});

test('resolveCompactSpec fails closed on impossible budgets', () => {
  rejectsWith(() => resolveCompactSpec({ thresholdRatio: 0.8, headroomTokens: 65536 }, 32768, 0), 'invalid-capacity');
  rejectsWith(() => resolveCompactSpec({ thresholdRatio: 0.8, headroomTokens: 0, retainTokens: 30000 }, 32768, 0), 'invalid-capacity');
  rejectsWith(() => resolveCompactSpec({ thresholdRatio: 0.8 }, 0, 0), 'invalid-capacity');
});
