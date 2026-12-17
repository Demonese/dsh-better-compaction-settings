/**
 * Pure validation and budget arithmetic for per-route compaction policies.
 *
 * This module deliberately has ZERO host dependencies: it is shared by the
 * store, the config-tree injector, the RPC layer and the offline test suites.
 * Its shapes and constraints mirror `@deepseek-ai/dsh-compaction-basic`'s
 * `BasicCompactionConfig` / `ModelCompactPolicyConfig` and `resolveCompactSpec`,
 * because the injected values must survive that backend's own `resolveConfig()`.
 *
 * Upstream reference:
 *   packages/compaction/compaction-basic/src/types.ts
 *   packages/compaction/compaction-basic/src/config.ts
 */

/** Fields shared by the global defaults and one exact-target override. */
export const POLICY_KEYS = Object.freeze([
  'thresholdRatio',
  'headroomTokens',
  'retainRatio',
  'retainTokens',
  'summarizationProvider',
  'summarizationModel',
  'maxTokens',
  'compactionRetries',
  'maxOverflowRetries',
]);

/** Keys accepted at the document root. */
export const DOCUMENT_KEYS = Object.freeze([
  'version',
  'revision',
  'defaults',
  'modelPolicies',
  'updatedAt',
]);

/** Upstream `resolveConfig()` defaults; used for previews and inheritance. */
export const UPSTREAM_DEFAULTS = Object.freeze({
  thresholdRatio: 0.8,
  headroomTokens: 65536,
  retainRatio: 0.16,
  summarizationProvider: '',
  summarizationModel: '',
  maxTokens: 65536,
  compactionRetries: 1,
  maxOverflowRetries: 1,
});

export const CONFIG_VERSION = 1;
export const MAX_BODY_BYTES = 64 * 1024;
export const MAX_POLICY_ROWS = 128;
export const MAX_ID_LENGTH = 200;

/** Expected failure with a stable wire code. */
export class PolicyValidationError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'PolicyValidationError';
    this.code = code;
  }
}

function fail(code, message) {
  throw new PolicyValidationError(code, message);
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function assertRatio(name, value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0 || value > 1) {
    fail('invalid-policy', `${name} must be a number in (0, 1]`);
  }
}

function assertPositiveInteger(name, value) {
  if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0) {
    fail('invalid-policy', `${name} must be a positive integer`);
  }
}

function assertNonNegativeInteger(name, value) {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
    fail('invalid-policy', `${name} must be a non-negative integer`);
  }
}

function assertString(name, value) {
  if (typeof value !== 'string') fail('invalid-policy', `${name} must be a string`);
}

/**
 * Validate one partial policy override and return a detached copy.
 * Unknown keys are rejected: upstream `validateKeys` does the same, and
 * letting typos through would silently disable a setting.
 */
export function validatePolicyPatch(value, label = 'policy') {
  if (!isPlainObject(value)) fail('invalid-policy', `${label} must be an object`);
  for (const key of Object.keys(value)) {
    if (!POLICY_KEYS.includes(key)) fail('invalid-policy', `${label}: unknown key "${key}"`);
  }
  const patch = { ...value };
  if (patch.thresholdRatio !== undefined) assertRatio(`${label}.thresholdRatio`, patch.thresholdRatio);
  if (patch.retainRatio !== undefined) assertRatio(`${label}.retainRatio`, patch.retainRatio);
  if (patch.headroomTokens !== undefined) assertNonNegativeInteger(`${label}.headroomTokens`, patch.headroomTokens);
  if (patch.retainTokens !== undefined) assertNonNegativeInteger(`${label}.retainTokens`, patch.retainTokens);
  if (patch.maxTokens !== undefined) assertPositiveInteger(`${label}.maxTokens`, patch.maxTokens);
  if (patch.compactionRetries !== undefined) assertNonNegativeInteger(`${label}.compactionRetries`, patch.compactionRetries);
  if (patch.maxOverflowRetries !== undefined) assertNonNegativeInteger(`${label}.maxOverflowRetries`, patch.maxOverflowRetries);
  if (patch.summarizationProvider !== undefined) assertString(`${label}.summarizationProvider`, patch.summarizationProvider);
  if (patch.summarizationModel !== undefined) assertString(`${label}.summarizationModel`, patch.summarizationModel);
  if (patch.retainRatio !== undefined && patch.retainTokens !== undefined) {
    fail('invalid-policy', `${label}: retainRatio and retainTokens are mutually exclusive`);
  }
  validateSummarizationPair(patch, label);
  return patch;
}

/** Upstream requires the provider/model pair to be set (or cleared) together. */
function validateSummarizationPair(patch, label) {
  const provider = patch.summarizationProvider;
  const model = patch.summarizationModel;
  if (provider === undefined && model === undefined) return;
  if (provider === undefined || model === undefined || (provider.length === 0) !== (model.length === 0)) {
    fail('invalid-policy', `${label}: summarizationProvider and summarizationModel must be set together as an empty or non-empty pair`);
  }
}

/** Exact `{ provider, model }` identity used by `resolveTargetPolicy`. */
export function routeKey(provider, model) {
  return `${provider}\u0000${model}`;
}

/**
 * Validate and normalize a whole configuration document.
 * `revision` is an optimistic-concurrency fence owned by the store, so callers
 * may omit it (defaults to 0) but cannot supply a non-integer value.
 */
export function validateDocument(value) {
  if (!isPlainObject(value)) fail('invalid-document', 'document must be an object');
  for (const key of Object.keys(value)) {
    if (!DOCUMENT_KEYS.includes(key)) fail('invalid-document', `unknown document key "${key}"`);
  }
  if (value.version !== undefined && value.version !== CONFIG_VERSION) {
    fail('unsupported-version', `unsupported config version ${String(value.version)}`);
  }
  if (value.revision !== undefined) assertNonNegativeInteger('revision', value.revision);
  const defaults = value.defaults === undefined
    ? {}
    : validatePolicyPatch(value.defaults, 'defaults');
  if (value.modelPolicies !== undefined && !Array.isArray(value.modelPolicies)) {
    fail('invalid-document', 'modelPolicies must be an array');
  }
  const rows = (value.modelPolicies ?? []).slice(0, MAX_POLICY_ROWS + 1);
  if (rows.length > MAX_POLICY_ROWS) {
    fail('invalid-document', `modelPolicies exceeds ${MAX_POLICY_ROWS} rows`);
  }
  const seen = new Set();
  const modelPolicies = rows.map((row, index) => {
    const label = `modelPolicies[${index}]`;
    if (!isPlainObject(row)) fail('invalid-document', `${label} must be an object`);
    for (const key of Object.keys(row)) {
      if (!POLICY_KEYS.includes(key) && key !== 'provider' && key !== 'model') {
        fail('invalid-document', `${label}: unknown key "${key}"`);
      }
    }
    if (typeof row.provider !== 'string' || row.provider.trim().length === 0
      || row.provider.length > MAX_ID_LENGTH) {
      fail('invalid-document', `${label}.provider must be a non-empty string`);
    }
    if (typeof row.model !== 'string' || row.model.trim().length === 0
      || row.model.length > MAX_ID_LENGTH) {
      fail('invalid-document', `${label}.model must be a non-empty string`);
    }
    const key = routeKey(row.provider, row.model);
    if (seen.has(key)) fail('duplicate-route', `duplicate model policy for ${row.provider}/${row.model}`);
    seen.add(key);
    const { provider, model, ...policyFields } = row;
    const patch = validatePolicyPatch(policyFields, label);
    return { provider, model, ...patch };
  });
  // Upstream `validateRatioRetention` only applies when the inherited
  // retention is expressed as a ratio; an absolute `retainTokens` skips it.
  const defaultThreshold = defaults.thresholdRatio ?? UPSTREAM_DEFAULTS.thresholdRatio;
  const defaultRetention = defaults.retainTokens !== undefined
    ? { retainTokens: defaults.retainTokens }
    : { retainRatio: defaults.retainRatio ?? UPSTREAM_DEFAULTS.retainRatio };
  if (defaultRetention.retainRatio !== undefined && defaultRetention.retainRatio >= defaultThreshold) {
    fail('invalid-policy', `retainRatio (${defaultRetention.retainRatio}) must be less than the resolved thresholdRatio (${defaultThreshold})`);
  }
  for (const row of modelPolicies) {
    const retention = row.retainTokens !== undefined
      ? { retainTokens: row.retainTokens }
      : row.retainRatio !== undefined
        ? { retainRatio: row.retainRatio }
        : defaultRetention;
    if (retention.retainRatio === undefined) continue;
    const thresholdRatio = row.thresholdRatio ?? defaultThreshold;
    if (retention.retainRatio >= thresholdRatio) {
      fail('invalid-policy', `retainRatio (${retention.retainRatio}) must be less than the resolved thresholdRatio (${thresholdRatio}) for ${row.provider}/${row.model}`);
    }
  }
  return {
    version: CONFIG_VERSION,
    revision: value.revision ?? 0,
    defaults,
    modelPolicies,
    ...(typeof value.updatedAt === 'string' ? { updatedAt: value.updatedAt } : {}),
  };
}

/** An empty, valid document. */
export function emptyDocument() {
  return { version: CONFIG_VERSION, revision: 0, defaults: {}, modelPolicies: [] };
}

/** Merge defaults and one exact-target override, mirroring `resolveTargetPolicy`. */
export function resolveEffectivePolicy(defaults, modelPolicies, route) {
  const override = (modelPolicies ?? []).find(
    row => row.provider === route?.provider && row.model === route?.model,
  );
  const patch = override === undefined ? {} : override;
  const retention = defaults.retainTokens !== undefined || patch.retainTokens !== undefined
    ? { retainTokens: patch.retainTokens ?? defaults.retainTokens }
    : { retainRatio: patch.retainRatio ?? defaults.retainRatio ?? UPSTREAM_DEFAULTS.retainRatio };
  const resolved = {
    ...UPSTREAM_DEFAULTS,
    ...defaults,
    ...patch,
    ...retention,
  };
  // The two retention forms are mutually exclusive upstream; never expose both.
  if (retention.retainTokens !== undefined) delete resolved.retainRatio;
  else delete resolved.retainTokens;
  return resolved;
}

/**
 * Reproduce upstream `resolveCompactSpec()` so the GUI can show the concrete
 * token budgets a policy will produce before it is saved.
 */
export function resolveCompactSpec(policy, contextWindow, reservedCompletionTokens = 0) {
  if (!Number.isInteger(contextWindow) || contextWindow <= 0) {
    fail('invalid-capacity', 'contextWindow must be a positive integer');
  }
  if (!Number.isInteger(reservedCompletionTokens) || reservedCompletionTokens < 0) {
    fail('invalid-capacity', 'reservedCompletionTokens must be a non-negative integer');
  }
  const messageBudgetTokens = contextWindow - reservedCompletionTokens;
  if (messageBudgetTokens <= 0) fail('invalid-capacity', 'no message budget left after output reservation');
  const pressureBudgetTokens = messageBudgetTokens - policy.headroomTokens;
  if (pressureBudgetTokens <= 0) fail('invalid-capacity', 'no pressure budget left after headroom');
  const thresholdTokens = Math.floor(Math.min(
    contextWindow * policy.thresholdRatio,
    pressureBudgetTokens,
  ));
  const retainTokens = policy.retainTokens === undefined
    ? Math.floor(messageBudgetTokens * policy.retainRatio)
    : policy.retainTokens;
  if (retainTokens >= thresholdTokens) {
    fail('invalid-capacity', `retainTokens (${retainTokens}) must be less than threshold tokens ${thresholdTokens}`);
  }
  return { contextWindow, thresholdTokens, retainTokens, messageBudgetTokens, pressureBudgetTokens };
}
