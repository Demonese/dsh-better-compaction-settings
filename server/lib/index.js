/**
 * Host entry of dsh-better-compaction-settings.
 *
 * Three responsibilities, all confined to this plugin's own lifetime:
 *  1. a global `internal/config` waterfall that merges the plugin-owned
 *     `modelPolicies` into the shipped `compaction-basic` row at config time;
 *  2. a self-healing discovery pass that re-resolves every mounted basic
 *     engine, so a preset that resolves before our listener is still covered;
 *  3. one exact `webServer` route exposing describe / replace / preview RPC.
 *
 * No load-order gate and no patch dependency on any preset: injection works for
 * every preset that mounts the shipped backend, without the preset declaring
 * anything about this plugin. Nothing here writes `cordis.patch.yml`, a profile
 * manifest, `fiber.config`, or any other host-owned configuration file. An
 * `update(raw, true)` suppresses `internal/commit`, so a reload never persists
 * to a patch file. Uninstalling removes the waterfall and the route; the engine
 * keeps whatever config the preset declares.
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
  /** Engine fibers seen at any point, kept for the post-save reload. */
  const engineFibers = new Set();
  /** Fibers already scheduled for a self-heal update; prevents status churn loops. */
  const healing = new WeakSet();
  let warnedReadFailure = false;
  let warnedDiscovery = false;

  function readDocument() {
    try {
      return readPolicyStore(file);
    } catch (error) {
      if (!warnedReadFailure) {
        warnedReadFailure = true;
        logger?.warn?.(`[better-compaction-settings] cannot read policy store, using preset config: ${error?.message ?? error}`);
      }
      return null;
    }
  }

  // 1. Config-time tree injection. Runs for every fiber via the global
  // waterfall; for an engine fiber whose resolved value is its own config
  // (not a row tree), inject directly into that returned object.
  if (typeof ctx?.on === 'function') {
    ctx.on('internal/config', function onInternalConfig(fiber, next) {
      const resolved = next();
      const isEngine = isBasicEngineFiber(fiber);
      if (isEngine) engineFibers.add(fiber);
      const document = readDocument();
      if (document === null) return resolved;
      const result = injectPolicyIntoConfig(resolved, document);
      if (result.injected > 0 || !isEngine) return result.value;
      // Some profiles (e.g. headless) mount the backend as a top-level host row,
      // so the waterfall receives the engine's own config rather than a row tree.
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

  /**
   * Re-resolve one engine fiber so the waterfall above applies the latest
   * document to it. `update(raw, true)` re-runs `resolveConfig` and suppresses
   * `internal/commit`, so this changes only the in-memory effective config.
   * `healing` guards against the update -> restart -> status loop.
   */
  function healFiber(fiber) {
    if (!isBasicEngineFiber(fiber)) return false;
    if (fiber?.uid === null || typeof fiber?.update !== 'function') return false;
    if (healing.has(fiber)) return false;
    healing.add(fiber);
    engineFibers.add(fiber);
    queueMicrotask(() => {
      const document = readDocument();
      if (document === null) { healing.delete(fiber); return; }
      const raw = fiber.config && typeof fiber.config === 'object' && !Array.isArray(fiber.config)
        ? fiber.config
        : {};
      try {
        fiber.update({
          ...raw,
          ...document.defaults,
          modelPolicies: document.modelPolicies.map(row => ({ ...row })),
        }, true);
      } catch (error) {
        // Fiber not active yet or disposed in the meantime; a later status
        // event can retry once it settles.
        healing.delete(fiber);
        logger?.warn?.(`[better-compaction-settings] engine self-heal failed: ${error?.message ?? error}`);
      }
    });
    return true;
  }

  /**
   * Enumerate every fiber the host registry knows about. `internal/plugin`
   * catches fibers created after this plugin; this pass covers engines that
   * were already mounted (and active) before our listeners were registered.
   */
  function discoverEngines() {
    const registry = ctx?.registry;
    if (typeof registry?.values !== 'function') {
      if (!warnedDiscovery) {
        warnedDiscovery = true;
        logger?.warn?.('[better-compaction-settings] ctx.registry unavailable; relying on config-time injection and later plugin events');
      }
      return;
    }
    try {
      for (const runtime of registry.values()) {
        const fibers = runtime?.fibers;
        if (!fibers || typeof fibers[Symbol.iterator] !== 'function') continue;
        for (const fiber of fibers) healFiber(fiber);
      }
    } catch (error) {
      if (!warnedDiscovery) {
        warnedDiscovery = true;
        logger?.warn?.(`[better-compaction-settings] engine discovery failed: ${error?.message ?? error}`);
      }
    }
  }

  if (typeof ctx?.on === 'function') {
    // Incremental: every fiber creation, including ones inside an agent preset's
    // isolated tree, is observable here regardless of the preset's declarations.
    ctx.on('internal/plugin', (fiber) => { healFiber(fiber); }, { global: true });
    // A fiber that was pending at discovery time becomes re-resolvable once
    // active; re-try it on each status change (the WeakSet makes it one-shot).
    ctx.on('internal/status', (fiber) => {
      if (isBasicEngineFiber(fiber)) healFiber(fiber);
    }, { global: true });
  }

  // Cover engines that mounted before this plugin was applied.
  discoverEngines();

  /** Re-resolve each mounted basic engine with the freshly saved document. */
  function reloadEngines() {
    const document = readDocument();
    if (document === null) {
      return { restarted: false, reason: 'read-failed' };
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

  return { file, reloadEngines, discoverEngines };
}

/** Cordis plugin object, matching the shipped plugin entry convention. */
export default { name, inject, apply };
