import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import {
  defaultPolicyStorePath,
  describePolicyStore,
  readPolicyStore,
  validateWriteRequest,
  writePolicyStore,
} from '../server/lib/policy-store.js';
import { CONFIG_VERSION } from '../server/lib/policy-schema.js';

function withTemp(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-bcs-'));
  const file = join(dir, 'policies.json');
  try { fn(file, dir); } finally { rmSync(dir, { recursive: true, force: true }); }
}

const oneRow = [{
  provider: 'deepseek-official',
  model: 'deepseek-v4-flash',
  thresholdRatio: 0.7,
  headroomTokens: 4096,
}];

test('defaultPolicyStorePath honors DSH_HOME and explicit override', () => {
  assert.equal(
    defaultPolicyStorePath({ DSH_HOME: '/tmp/home-a' }, '/unused'),
    resolve('/tmp/home-a', 'storages', 'dsh-better-compaction-settings', 'policies.json'),
  );
  assert.equal(
    defaultPolicyStorePath({ DSH_BETTER_COMPACTION_SETTINGS_FILE: '/tmp/custom.json' }, '/unused'),
    resolve('/tmp/custom.json'),
  );
  assert.equal(
    defaultPolicyStorePath({}, '/home/u'),
    resolve('/home/u', '.dsh', 'storages', 'dsh-better-compaction-settings', 'policies.json'),
  );
});

test('missing file reads as an empty document', () => {
  withTemp((file) => {
    assert.deepEqual(readPolicyStore(file), {
      version: CONFIG_VERSION, revision: 0, defaults: {}, modelPolicies: [],
    });
  });
});

test('write is atomic, revisioned and readable', () => {
  withTemp((file) => {
    const committed = writePolicyStore({
      defaults: { thresholdRatio: 0.75 },
      modelPolicies: oneRow,
      expectedRevision: 0,
    }, file);
    assert.equal(committed.revision, 1);
    assert.equal(committed.version, CONFIG_VERSION);
    assert.match(committed.updatedAt, /^\d{4}-\d{2}-\d{2}T/);
    assert.equal(readPolicyStore(file).modelPolicies[0].thresholdRatio, 0.7);
    const raw = JSON.parse(readFileSync(file, 'utf8'));
    assert.equal(raw.revision, 1);
    if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o777, 0o600);
    assert.equal(describePolicyStore(file).sizeBytes, readFileSync(file).length);
  });
});

test('incrementing revision and conflict detection', () => {
  withTemp((file) => {
    writePolicyStore({ modelPolicies: oneRow }, file);
    const second = writePolicyStore({ modelPolicies: [], expectedRevision: 1 }, file);
    assert.equal(second.revision, 2);
    assert.throws(
      () => writePolicyStore({ modelPolicies: [], expectedRevision: 1 }, file),
      error => error.code === 'conflict',
    );
    assert.equal(readPolicyStore(file).revision, 2);
  });
});

test('write without expectedRevision still fences via current file', () => {
  withTemp((file) => {
    writePolicyStore({}, file);
    const committed = writePolicyStore({ modelPolicies: oneRow }, file);
    assert.equal(committed.revision, 2);
  });
});

test('validateWriteRequest enforces the same rules as the store', () => {
  assert.throws(() => validateWriteRequest({ nope: 1 }), error => error.code === 'invalid-document');
  assert.throws(() => validateWriteRequest({ expectedRevision: -1 }), error => error.code === 'invalid-document');
  assert.throws(
    () => validateWriteRequest({ modelPolicies: [{ provider: 'p', model: 'm', nope: 1 }] }),
    error => error.code === 'invalid-document',
  );
  const valid = validateWriteRequest({ defaults: { headroomTokens: 4096 }, modelPolicies: oneRow });
  assert.equal(valid.defaults.headroomTokens, 4096);
  assert.equal(valid.modelPolicies[0].provider, 'deepseek-official');
});

test('invalid candidate never touches the file', () => {
  withTemp((file) => {
    writePolicyStore({ modelPolicies: oneRow }, file);
    const before = readFileSync(file, 'utf8');
    assert.throws(
      () => writePolicyStore({ defaults: { thresholdRatio: 2 } }, file),
      error => error.code === 'invalid-policy',
    );
    assert.equal(readFileSync(file, 'utf8'), before);
  });
});

test('corrupt file fails closed with a stable code', () => {
  withTemp((file) => {
    writeFileSync(file, '{ not json');
    assert.throws(() => readPolicyStore(file), error => error.code === 'corrupt-document');
    writeFileSync(file, JSON.stringify({ version: 99 }));
    assert.throws(() => readPolicyStore(file), error => error.code === 'unsupported-version');
  });
});

test('write leaves no temp files behind', () => {
  withTemp((file, dir) => {
    writePolicyStore({ modelPolicies: oneRow }, file);
    assert.deepEqual(readdirSync(dir), ['policies.json']);
  });
});
