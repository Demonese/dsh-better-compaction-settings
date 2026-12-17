/**
 * Plugin-owned configuration storage.
 *
 * The value is deliberately kept OUT of `cordis.patch.yml` and the profile
 * manifest: patch `config` blocks replace the complete entry config, so tuning
 * `modelPolicies` through a patch requires copying the whole preset. This
 * plugin owns one small JSON file instead, written only by its host RPC.
 *
 *   <DSH_HOME>/storages/dsh-better-compaction-settings/policies.json
 *
 * Writes are atomic (temp file + rename), permissions are 0o600 / 0o700, and a
 * monotonically increasing `revision` gives the Settings page an optimistic
 * concurrency fence. The file is read at every injection and RPC boundary, so
 * an external edit is picked up without restarting the host.
 */

import { mkdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync, chmodSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { homedir } from 'node:os';
import {
  CONFIG_VERSION,
  PolicyValidationError,
  emptyDocument,
  validateDocument,
  validatePolicyPatch,
} from './policy-schema.js';

export const STORAGE_DIR_NAME = 'dsh-better-compaction-settings';
export const STORAGE_FILE_NAME = 'policies.json';

/** Expected storage failure with a stable wire code. */
export class PolicyStoreError extends Error {
  constructor(code, message, options) {
    super(message, options);
    this.name = 'PolicyStoreError';
    this.code = code;
  }
}

/** Resolve the storage file without importing any host package. */
export function defaultPolicyStorePath(env = process.env, home = homedir()) {
  const explicit = env?.DSH_BETTER_COMPACTION_SETTINGS_FILE;
  if (typeof explicit === 'string' && explicit.trim()) return resolve(explicit.trim());
  const dshHome = env?.DSH_HOME ?? join(home, '.dsh');
  return resolve(join(dshHome, 'storages', STORAGE_DIR_NAME, STORAGE_FILE_NAME));
}

/** Windows renames may transiently fail; upstream storage does the same. */
const RENAME_DELAYS_MS = Object.freeze([10, 20, 40, 80, 160, 250, 350, 400]);
function waitSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}
function renameWithRetry(source, target) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      renameSync(source, target);
      return;
    } catch (error) {
      const retryable = process.platform === 'win32'
        && ['EPERM', 'EACCES', 'EBUSY'].includes(error?.code);
      if (!retryable || attempt >= RENAME_DELAYS_MS.length) throw error;
      waitSync(RENAME_DELAYS_MS[attempt]);
    }
  }
}

function readRaw(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    if (error?.code === 'ENOENT') return null;
    throw new PolicyStoreError('corrupt-document', `cannot read ${file}: ${error?.message ?? error}`, { cause: error });
  }
}

/** Read the current document; a missing file yields a valid empty document. */
export function readPolicyStore(file = defaultPolicyStorePath()) {
  const raw = readRaw(resolve(file));
  if (raw === null) return emptyDocument();
  try {
    return validateDocument(raw);
  } catch (error) {
    if (error instanceof PolicyValidationError) {
      throw new PolicyStoreError(error.code, `invalid ${file}: ${error.message}`, { cause: error });
    }
    throw error;
  }
}

/**
 * Validate a proposed document against the same rules the injector will apply,
 * without touching the file. Used by the RPC before it commits anything.
 */
export function validateWriteRequest(request) {
  if (!request || typeof request !== 'object' || Array.isArray(request)) {
    throw new PolicyValidationError('invalid-document', 'write request must be an object');
  }
  for (const key of Object.keys(request)) {
    if (!['defaults', 'modelPolicies', 'expectedRevision'].includes(key)) {
      throw new PolicyValidationError('invalid-document', `unknown write key "${key}"`);
    }
  }
  if (request.expectedRevision !== undefined
    && (!Number.isInteger(request.expectedRevision) || request.expectedRevision < 0)) {
    throw new PolicyValidationError('invalid-document', 'expectedRevision must be a non-negative integer');
  }
  const defaults = request.defaults === undefined
    ? {}
    : validatePolicyPatch(request.defaults, 'defaults');
  return validateDocument({
    version: CONFIG_VERSION,
    revision: request.expectedRevision ?? 0,
    defaults,
    modelPolicies: request.modelPolicies ?? [],
  });
}

/**
 * Atomically replace the document. Returns the committed document (with the
 * incremented revision) so the caller can restart the engine from the same
 * state it just wrote.
 */
export function writePolicyStore(request, file = defaultPolicyStorePath()) {
  const candidate = validateWriteRequest(request);
  const target = resolve(file);
  const current = readPolicyStore(target);
  if (request.expectedRevision !== undefined && request.expectedRevision !== current.revision) {
    throw new PolicyStoreError(
      'conflict',
      `policy configuration changed (expected revision ${request.expectedRevision}, current ${current.revision})`,
    );
  }
  const next = {
    version: CONFIG_VERSION,
    revision: current.revision + 1,
    defaults: candidate.defaults,
    modelPolicies: candidate.modelPolicies,
    updatedAt: new Date().toISOString(),
  };
  const dir = dirname(target);
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    if (process.platform !== 'win32') {
      try { chmodSync(dir, 0o700); } catch { /* inherited directory permissions */ }
    }
  } catch (error) {
    throw new PolicyStoreError('io', `cannot create ${dir}: ${error?.message ?? error}`, { cause: error });
  }
  const temp = join(dir, `.${STORAGE_FILE_NAME}.${process.pid}.${Date.now()}.tmp`);
  try {
    writeFileSync(temp, `${JSON.stringify(next, null, 2)}\n`, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    if (process.platform !== 'win32') chmodSync(temp, 0o600);
    renameWithRetry(temp, target);
  } catch (error) {
    try { unlinkSync(temp); } catch { /* already gone */ }
    throw new PolicyStoreError('io', `cannot write ${target}: ${error?.message ?? error}`, { cause: error });
  }
  return next;
}

/** Expose a small observable view for the Settings page. */
export function describePolicyStore(file = defaultPolicyStorePath()) {
  const document = readPolicyStore(file);
  let sizeBytes = null;
  try { sizeBytes = statSync(resolve(file)).size; } catch { /* missing file */ }
  return { ...document, path: resolve(file), sizeBytes };
}
