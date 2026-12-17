/**
 * Load-time config-tree rewriting.
 *
 * `internal/config` is a global Cordis waterfall that runs when each fiber
 * resolves its config. We cannot reach the `compaction-basic` row through
 * profile/bundle patches (it lives inside an agent preset's `config.plugins`,
 * which patch layers only address by top-level id), so we rewrite the resolved
 * tree in memory. Patch layers stay untouched and every change is confined to
 * this plugin's own waterfall return value.
 *
 * Invariants:
 * - Never writes `fiber.config` or any patch file. Only the waterfall's return
 *   value is changed, so repeated resolution cannot accumulate overrides.
 * - Only exact-matches the shipped basic backend row; every other row is left
 *   identical unless it contains a changed descendant.
 * - The GUI-owned `modelPolicies` and `defaults` are authoritative: they
 *   replace the same keys in the row's config, while unrelated keys (`auto`,
 *   etc.) are preserved.
 */

import { routeKey } from './policy-schema.js';

export const BASIC_ENGINE_NAME = '@deepseek-ai/dsh-compaction-basic';
export const BASIC_ENGINE_ID = 'compaction-basic';

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** Recognize the row that constructs `BasicCompactionEngine`. */
export function isBasicEngineRow(row) {
  if (!isPlainObject(row)) return false;
  return row.name === BASIC_ENGINE_NAME || row.id === BASIC_ENGINE_ID;
}

/** Reject ordinary plugin config objects that happen to carry a `plugins` field. */
function looksLikeRows(rows) {
  if (!Array.isArray(rows) || rows.length === 0) return false;
  let rowLike = 0;
  for (const item of rows) {
    if (!isPlainObject(item)) return false;
    if (typeof item.name === 'string' || typeof item.id === 'string') rowLike += 1;
  }
  return rowLike > 0;
}

/**
 * Locate the plugin-row array inside one resolved config container.
 * DSH versions hand the waterfall an array, `{ plugins: [...] }` or
 * `{ config: { plugins: [...] } }`; anything else is not a row tree.
 */
function rowsOf(container) {
  if (Array.isArray(container)) {
    return looksLikeRows(container) ? { rows: container, wrap: next => next } : null;
  }
  if (!isPlainObject(container)) return null;
  if (looksLikeRows(container.plugins)) {
    return { rows: container.plugins, wrap: next => ({ ...container, plugins: next }) };
  }
  if (isPlainObject(container.config) && looksLikeRows(container.config.plugins)) {
    return {
      rows: container.config.plugins,
      wrap: next => ({ ...container, config: { ...container.config, plugins: next } }),
    };
  }
  return null;
}

/** Rows nested inside one row's own `config` (preset groups, bare arrays). */
function childRowsOf(row) {
  if (Array.isArray(row?.config)) {
    return looksLikeRows(row.config) ? { rows: row.config, wrap: next => next } : null;
  }
  if (isPlainObject(row?.config)) return rowsOf(row.config);
  return null;
}

/** Rewrite the basic backend row's config for one resolved tree. */
function injectIntoRow(row, document, stats) {
  const base = isPlainObject(row.config) ? row.config : {};
  const injected = {
    ...base,
    ...document.defaults,
    modelPolicies: document.modelPolicies.map(entry => ({ ...entry })),
  };
  stats.rows += 1;
  return { ...row, config: injected };
}

function transformRows(rows, document, stats, seen) {
  let changed = false;
  const next = rows.map((row) => {
    if (!isPlainObject(row) || seen.has(row)) return row;
    seen.add(row);
    if (isBasicEngineRow(row)) {
      changed = true;
      return injectIntoRow(row, document, stats);
    }
    const children = childRowsOf(row);
    if (children === null) return row;
    const rewritten = transformRows(children.rows, document, stats, seen);
    if (rewritten === children.rows) return row;
    changed = true;
    return { ...row, config: children.wrap(rewritten) };
  });
  return changed ? next : rows;
}

/**
 * Inject the plugin-owned document into one `internal/config` result.
 * @param resolved - value returned by `next()` in the waterfall.
 * @param document - normalized document from `readPolicyStore()`.
 * @returns `{ value, injected }`; `value === resolved` when nothing applied.
 */
export function injectPolicyIntoConfig(resolved, document) {
  const found = rowsOf(resolved);
  if (found === null || document === undefined || document === null) {
    return { value: resolved, injected: 0 };
  }
  const stats = { rows: 0 };
  const next = transformRows(found.rows, document, stats, new Set());
  if (next === found.rows) return { value: resolved, injected: 0 };
  return { value: found.wrap(next), injected: stats.rows };
}

/** De-duplicate exactly-matched routes before handing them to the backend. */
export function dedupeModelPolicies(rows) {
  const seen = new Set();
  return rows.filter((row) => {
    const key = routeKey(row.provider, row.model);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
