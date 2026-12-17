/**
 * Host-side settings RPC.
 *
 * The client half talks to one exact route (`RPC_PATH`) registered through
 * `host.webServer.register`. The transport is intentionally a small
 * JSON-in/JSON-out protocol rather than a Typert remote contribution: an
 * external plugin cannot extend the host's generated remote manifest.
 *
 * Security model:
 * - route `auth: 'required'` is enforced by the host's `webserver/authorize`;
 * - cross-site fetch metadata and mismatched Origin are rejected here;
 * - an owner principal is required whenever the host supplies a peer;
 * - body size, content type and method are checked before parsing.
 */

import { PolicyValidationError, UPSTREAM_DEFAULTS } from './policy-schema.js';
import { resolveCompactSpec, resolveEffectivePolicy } from './policy-schema.js';
import { PolicyStoreError } from './policy-store.js';

export const RPC_PATH = '/plugins/dsh-better-compaction-settings/rpc';

function headerValues(request, name) {
  const raw = request?.headers?.[name];
  if (raw === undefined || raw === null) return [];
  return Array.isArray(raw) ? raw : [raw];
}

function singleHeader(request, name) {
  const values = headerValues(request, name);
  if (values.length !== 1) return undefined;
  return typeof values[0] === 'string' ? values[0] : undefined;
}

function sendJson(response, status, payload) {
  if (typeof response?.writeHead === 'function') response.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  else if (typeof response?.setHeader === 'function') {
    response.statusCode = status;
    response.setHeader('content-type', 'application/json; charset=utf-8');
  }
  if (typeof response?.end === 'function') response.end(JSON.stringify(payload));
}

function errorPayload(error) {
  if (error instanceof PolicyValidationError || error instanceof PolicyStoreError) {
    return { code: error.code, message: error.message };
  }
  return { code: 'internal', message: error instanceof Error ? error.message : String(error) };
}

function isCrossSite(request) {
  for (const raw of headerValues(request, 'sec-fetch-site')) {
    if (typeof raw !== 'string') return true;
    for (const part of raw.split(',')) {
      const token = part.trim().toLowerCase();
      if (token === 'cross-site' || token === 'cross-origin') return true;
    }
  }
  return false;
}

function originMismatch(request) {
  const origin = singleHeader(request, 'origin');
  if (origin === undefined || origin.trim() === '' || origin === 'null') return false;
  const host = singleHeader(request, 'host');
  if (host === undefined) return true;
  try {
    return new URL(origin).host !== host.trim();
  } catch {
    return true;
  }
}

/**
 * The GUI needs the authoritative upstream defaults to render inherited values
 * in empty fields, without duplicating the constant in the browser half.
 */
function describeValue(deps) {
  return { ...deps.describe(), upstreamDefaults: { ...UPSTREAM_DEFAULTS } };
}

/**
 * Dispatch one already-parsed RPC body. Kept free of HTTP objects so it can be
 * exercised by offline tests.
 * @param body - `{ method, params }`.
 * @param deps - `{ describe, write, restart, preview }`.
 */
export function handlePolicyRpc(body, deps) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, error: { code: 'bad-request', message: 'body must be an object' } };
  }
  try {
    switch (body.method) {
      case 'describe':
        return { ok: true, value: describeValue(deps) };
      case 'replace': {
        const committed = deps.write(body.params ?? {});
        let restarted = { restarted: false };
        try { restarted = deps.restart?.() ?? restarted; } catch (error) {
          // The file is already durable; a failed remount is reported but does
          // not roll back the user's saved settings.
          deps.logger?.warn?.(`[better-compaction-settings] engine reload failed: ${error?.message ?? error}`);
          restarted = { restarted: false, reason: 'reload-failed' };
        }
        return { ok: true, value: { ...describeValue(deps), reload: restarted } };
      }
      case 'preview': {
        const params = body.params ?? {};
        const policy = resolveEffectivePolicy(
          params.defaults ?? {},
          params.modelPolicies ?? [],
          params.route,
        );
        const spec = resolveCompactSpec(policy, params.contextWindow, params.reservedCompletionTokens ?? 0);
        return { ok: true, value: { policy, spec } };
      }
      default:
        return { ok: false, error: { code: 'unknown-method', message: `unknown method ${String(body.method)}` } };
    }
  } catch (error) {
    return { ok: false, error: errorPayload(error) };
  }
}

/** Read and bound one request body. */
function readBody(request, maxBytes) {
  return new Promise((resolvePromise, rejectPromise) => {
    const chunks = [];
    let size = 0;
    let settled = false;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      if (error) rejectPromise(error);
      else resolvePromise(value);
    };
    request.on?.('data', (chunk) => {
      if (settled) return;
      size += chunk?.length ?? 0;
      if (size > maxBytes) {
        finish(new PolicyValidationError('body-too-large', `request body exceeds ${maxBytes} bytes`));
        return;
      }
      chunks.push(chunk);
    });
    request.on?.('error', error => finish(error));
    request.on?.('end', () => finish(null, Buffer.concat(chunks).toString('utf8')));
    if (typeof request?.on !== 'function') finish(new Error('request is not a readable stream'));
  });
}

/** Full HTTP handler used by `webServer.register`. */
export async function servePolicyRpc(request, response, deps) {
  if (request?.method !== 'POST') {
    sendJson(response, 405, { ok: false, error: { code: 'method-not-allowed', message: 'POST required' } });
    return;
  }
  const contentType = singleHeader(request, 'content-type') ?? '';
  if (!contentType.toLowerCase().startsWith('application/json')) {
    sendJson(response, 415, { ok: false, error: { code: 'bad-request', message: 'application/json required' } });
    return;
  }
  if (isCrossSite(request) || originMismatch(request)) {
    sendJson(response, 403, { ok: false, error: { code: 'forbidden', message: 'cross-origin request refused' } });
    return;
  }
  const peer = deps.peer;
  if (peer !== undefined && peer !== null && peer?.principal?.kind !== 'owner') {
    sendJson(response, 403, { ok: false, error: { code: 'forbidden', message: 'owner role required' } });
    return;
  }
  try {
    const text = await readBody(request, deps.maxBodyBytes ?? 64 * 1024);
    let body;
    try { body = JSON.parse(text === '' ? '{}' : text); } catch {
      throw new PolicyValidationError('bad-request', 'body is not valid JSON');
    }
    sendJson(response, 200, handlePolicyRpc(body, deps));
  } catch (error) {
    const status = error?.code === 'body-too-large' ? 413 : 400;
    sendJson(response, status, { ok: false, error: errorPayload(error) });
  }
}
