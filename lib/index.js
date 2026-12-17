/**
 * Host entry of dsh-better-compaction-settings.
 *
 * Three responsibilities, all confined to this plugin's own lifetime:
 *  1. a global `internal/config` waterfall that merges the plugin-owned
 *     `modelPolicies` into the shipped `compaction-basic` row at load time;
 *  2. one exact `webServer` route exposing describe / replace / preview RPC;
 *  3. a reload of already-mounted basic engines after a successful save, so
 *     the GUI takes effect without restarting DSH.
 *
 * Nothing here writes `cordis.patch.yml`, the profile manifest, or any other
 * host-owned configuration file. Uninstalling the plugin removes the waterfall
 * and the route; the shipped engine keeps whatever config the preset declares.
 */

import { BASIC_ENGINE_NAME, injectPolicyIntoConfig } from './config-inject.js';
import { RPC_PATH, servePolicyRpc } from './rpc.js';
import {
  defaultPolicyStorePath,
  describePolicyStore,
  readPolicyStore,
  writePolicyStore,
} from './policy-store.js';

export const name = 'better-compaction-settings';
export const inject = [];

/**
 * Load-order barrier. `internal/config` is a LOAD-TIME hook and the host creates
 * preset rows concurrently, so merely appearing in the config tree does not
 * prove our listener is registered before the target row resolves. The bundled
 * `cordis.patch.yml` adds this service to the preset rows' `inject` list.
 */
export const GATE_SERVICE = 'betterCompactionSettingsGate';

/** Best-effort identity of the fiber that constructs the shipped backend. */
function fiberName(fiber) {
  const candidates = [
    () => fiber?.runtime?.name,
    () => fiber?.runtime?.callback?.name,
    () => fiber?.ctx?.entry?.options?.name,
    () => fiber?.entry?.options?.name,
    () => fiber?.ctx?.scope?.entry?.options?.name,
  ];
  for (const read of candidates) {
    try {
      const value = read();
      if (typeof value === 'string' && value.trim()) return value.trim();
    } catch { /* inaccessible getter on another host version */ }
  }
  return null;
}

function isBasicEngineFiber(fiber) {
  const discovered = fiberName(fiber);
  if (discovered === null) return false;
  return discovered === BASIC_ENGINE_NAME
    || discovered === 'BasicCompactionEngine'
    || discovered.endsWith('/dsh-compaction-basic')
    || discovered === 'compaction-basic';
}

/** Duck-typed peer passed by newer `webServer.register` implementations. */
function peerOf(handlerArgs) {
  const candidate = handlerArgs[2];
  return candidate !== null && typeof candidate === 'object' ? candidate : undefined;
}

/**
 * @param ctx - Cordis context owning this plugin.
 * @param config - optional `{ file }` override, used by tests and deployments.
 */
export function apply(ctx, config = {}) {
  const file = config?.file ?? defaultPolicyStorePath();
  const logger = ctx?.logger;
  /** Fibers recognized as the shipped backend, collected during config resolution. */
  const engineFibers = new Set();
  let warnedReadFailure = false;

  // 1. Load-time config-tree injection.
  if (typeof ctx?.on === 'function') {
    ctx.on('internal/config', function onInternalConfig(fiber, next) {
      const resolved = next();
      const isEngine = isBasicEngineFiber(fiber);
      if (isEngine) engineFibers.add(fiber);
      let document;
      try {
        document = readPolicyStore(file);
      } catch (error) {
        if (!warnedReadFailure) {
          warnedReadFailure = true;
          logger?.warn?.(`[better-compaction-settings] cannot read policy store, using preset config: ${error?.message ?? error}`);
        }
        return resolved;
      }
      const result = injectPolicyIntoConfig(resolved, document);
      if (result.injected > 0 || !isEngine) return result.value;
      // Some profiles (e.g. headless) mount the shipped backend as a top-level
      // host row, so the Loader hands the engine its own raw config rather than
      // a plugin-row tree. The tree hook never sees such a row; inject into the
      // engine fiber's own resolved config instead. GUI-owned values stay
      // authoritative and the operation remains idempotent: only the waterfall's
      // return value changes, never `fiber.config` or a patch file.
      if (Array.isArray(resolved)) return resolved;
      const base = resolved !== null && typeof resolved === 'object' ? resolved : {};
      return {
        ...base,
        ...document.defaults,
        modelPolicies: document.modelPolicies.map(row => ({ ...row })),
      };
    }, { global: true });
  } else {
    logger?.warn?.('[better-compaction-settings] ctx.on unavailable; config injection disabled');
  }

  /** Re-resolve each mounted basic engine with the freshly saved document. */
  function reloadEngines() {
    let document;
    try { document = readPolicyStore(file); } catch (error) {
      return { restarted: false, reason: 'read-failed', message: String(error?.message ?? error) };
    }
    const injected = {
      ...document.defaults,
      modelPolicies: document.modelPolicies.map(row => ({ ...row })),
    };
    let restarted = 0;
    let failed = 0;
    for (const fiber of [...engineFibers]) {
      if (fiber?.uid === null || typeof fiber?.update !== 'function') {
        engineFibers.delete(fiber);
        continue;
      }
      try {
        const raw = fiber.config && typeof fiber.config === 'object' && !Array.isArray(fiber.config)
          ? fiber.config
          : {};
        // `noSave: true` suppresses `internal/commit`, so no patch file is written.
        fiber.update({ ...raw, ...injected }, true);
        restarted += 1;
      } catch (error) {
        failed += 1;
        logger?.warn?.(`[better-compaction-settings] engine reload failed: ${error?.message ?? error}`);
      }
    }
    return { restarted, failed, engines: restarted + failed };
  }

  // 2. Settings RPC route. `webServer` is optional (headless profiles have none).
  if (typeof ctx?.inject === 'function') {
    ctx.inject(['webServer'], (host) => {
      if (typeof host?.effect !== 'function' || typeof host?.webServer?.register !== 'function') return;
      return host.effect(() => host.webServer.register({
        kind: 'exact',
        path: RPC_PATH,
        auth: 'required',
        handler: (...args) => servePolicyRpc(args[0], args[1], {
          peer: peerOf(args),
          logger,
          describe: () => describePolicyStore(file),
          write: request => writePolicyStore(request, file),
          restart: reloadEngines,
        }),
      }), 'better-compaction-settings: settings rpc');
    });
  }

  // 3. Load-order barrier (see GATE_SERVICE doc and cordis.patch.yml).
  try {
    ctx?.reflect?.provide?.(GATE_SERVICE, true);
  } catch (error) {
    logger?.warn?.(`[better-compaction-settings] could not expose ${GATE_SERVICE}: ${error?.message ?? error}; load order is not guaranteed`);
  }

  return { file, reloadEngines };
}

/** Cordis plugin object, matching the shipped plugin entry convention. */
export default { name, inject, apply };
