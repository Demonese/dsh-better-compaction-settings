import test from 'node:test';
import assert from 'node:assert/strict';
import { RPC_PATH, handlePolicyRpc, servePolicyRpc } from '../server/lib/rpc.js';
import { PolicyStoreError } from '../server/lib/policy-store.js';

const document = {
  version: 1, revision: 3, defaults: { thresholdRatio: 0.75 }, modelPolicies: [], path: '/tmp/p.json', sizeBytes: 100,
};

function deps(overrides = {}) {
  return {
    describe: () => document,
    write: () => ({ revision: 4 }),
    restart: () => ({ restarted: 1, failed: 0, engines: 1 }),
    logger: { warn() {} },
    ...overrides,
  };
}

function fakeRequest({ method = 'POST', headers = {}, body = '' } = {}) {
  const request = {
    method,
    headers: { 'content-type': 'application/json', ...headers },
    on(event, callback) {
      if (event === 'data') queueMicrotask(() => callback(Buffer.from(body)));
      if (event === 'end') queueMicrotask(() => callback());
      return request;
    },
  };
  return request;
}

function fakeResponse() {
  return {
    statusCode: null,
    headers: {},
    body: '',
    writeHead(status, headers) { this.statusCode = status; this.headers = headers; },
    setHeader(name, value) { this.headers[name] = value; },
    end(text) { this.body = text; },
  };
}

function payloadOf(response) {
  return JSON.parse(response.body);
}

test('RPC_PATH follows the plugin route convention', () => {
  assert.equal(RPC_PATH, '/plugins/dsh-better-compaction-settings/rpc');
});

test('handlePolicyRpc dispatches describe with upstream defaults', () => {
  const result = handlePolicyRpc({ method: 'describe' }, deps());
  assert.equal(result.ok, true);
  assert.equal(result.value.revision, document.revision);
  assert.equal(result.value.path, document.path);
  // The GUI renders empty-field placeholders from this single source of truth.
  assert.equal(result.value.upstreamDefaults.thresholdRatio, 0.8);
  assert.equal(result.value.upstreamDefaults.headroomTokens, 65536);
  assert.equal(result.value.upstreamDefaults.retainRatio, 0.16);
});

test('handlePolicyRpc replace writes, reloads and re-describes', () => {
  const calls = [];
  const result = handlePolicyRpc({ method: 'replace', params: { expectedRevision: 3 } }, deps({
    write: request => { calls.push(['write', request]); return { revision: 4 }; },
    restart: () => { calls.push(['restart']); return { restarted: 1 }; },
    describe: () => ({ ...document, revision: 4 }),
  }));
  assert.equal(result.ok, true);
  assert.equal(result.value.revision, 4);
  assert.equal(result.value.upstreamDefaults.thresholdRatio, 0.8);
  assert.deepEqual(result.value.reload, { restarted: 1 });
  assert.deepEqual(calls, [['write', { expectedRevision: 3 }], ['restart']]);
});

test('a failed reload does not fail the already durable save', () => {
  const result = handlePolicyRpc({ method: 'replace' }, deps({
    restart: () => { throw new Error('fiber gone'); },
  }));
  assert.equal(result.ok, true);
  assert.deepEqual(result.value.reload, { restarted: false, reason: 'reload-failed' });
});

test('handlePolicyRpc preview resolves the effective policy and spec', () => {
  const result = handlePolicyRpc({
    method: 'preview',
    params: {
      defaults: { thresholdRatio: 0.7, headroomTokens: 4096, retainTokens: 2048 },
      contextWindow: 32768,
      reservedCompletionTokens: 4096,
    },
  }, deps());
  assert.equal(result.ok, true);
  assert.equal(result.value.policy.thresholdRatio, 0.7);
  assert.equal(result.value.spec.retainTokens, 2048);
  assert.equal(result.value.spec.thresholdTokens, Math.floor(Math.min(32768 * 0.7, 32768 - 4096 - 4096)));
});

test('handlePolicyRpc maps errors to stable codes', () => {
  assert.deepEqual(handlePolicyRpc({ method: 'nope' }, deps()).error.code, 'unknown-method');
  assert.deepEqual(handlePolicyRpc(null, deps()).error.code, 'bad-request');
  const conflict = handlePolicyRpc({ method: 'replace' }, deps({
    write: () => { throw new PolicyStoreError('conflict', 'configuration changed'); },
  }));
  assert.equal(conflict.ok, false);
  assert.equal(conflict.error.code, 'conflict');
});

test('servePolicyRpc enforces method, content type and same-origin', async () => {
  for (const [request, expected] of [
    [fakeRequest({ method: 'GET' }), 405],
    [fakeRequest({ headers: { 'content-type': 'text/plain' } }), 415],
    [fakeRequest({ headers: { 'sec-fetch-site': 'cross-site' } }), 403],
    [fakeRequest({ headers: { origin: 'https://evil.example', host: 'localhost:3000' } }), 403],
  ]) {
    const response = fakeResponse();
    await servePolicyRpc(request, response, deps());
    assert.equal(response.statusCode, expected);
    assert.equal(payloadOf(response).ok, false);
  }
});

test('servePolicyRpc requires an owner peer when supplied', async () => {
  const response = fakeResponse();
  await servePolicyRpc(fakeRequest({ body: '{"method":"describe"}' }), response,
    deps({ peer: { principal: { kind: 'guest' } } }));
  assert.equal(response.statusCode, 403);
});

test('servePolicyRpc rejects an oversized body', async () => {
  const response = fakeResponse();
  await servePolicyRpc(fakeRequest({ body: 'x'.repeat(200) }), response,
    deps({ maxBodyBytes: 64 }));
  assert.equal(response.statusCode, 413);
  assert.equal(payloadOf(response).error.code, 'body-too-large');
});

test('servePolicyRpc round-trips a describe call', async () => {
  const response = fakeResponse();
  await servePolicyRpc(fakeRequest({ body: '{"method":"describe"}' }), response, deps());
  assert.equal(response.statusCode, 200);
  assert.equal(payloadOf(response).value.revision, 3);
  assert.match(response.headers['content-type'], /application\/json/);
});

test('servePolicyRpc rejects malformed JSON', async () => {
  const response = fakeResponse();
  await servePolicyRpc(fakeRequest({ body: '{oops' }), response, deps());
  assert.equal(response.statusCode, 400);
  assert.equal(payloadOf(response).error.code, 'bad-request');
});
