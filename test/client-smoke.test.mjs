import test from 'node:test';
import assert from 'node:assert/strict';

/**
 * Load the browser half under a fake module loader and a minimal React stub.
 * This catches runtime errors that `node --check` cannot see (dictionary scope,
 * hooks, slot registration, render path). `useState` can be overridden by hook
 * index so a test can drive the loaded/staged states without a real renderer.
 */

const DESCRIBE = {
  version: 1,
  revision: 0,
  defaults: {},
  modelPolicies: [],
  upstreamDefaults: {
    thresholdRatio: 0.8,
    headroomTokens: 65536,
    retainRatio: 0.16,
    summarizationProvider: '',
    summarizationModel: '',
    maxTokens: 65536,
    compactionRetries: 1,
    maxOverflowRetries: 1,
  },
  path: '/tmp/policies.json',
};

async function loadClient(stateOverrides = {}) {
  let spec = null;
  const previousWindow = globalThis.window;
  const previousFetch = globalThis.fetch;
  globalThis.window = { __ModuleLoader__: { load(value) { spec = value; } } };
  globalThis.fetch = async () => ({
    status: 200,
    text: async () => JSON.stringify({
      ok: true,
      value: {
        version: 1, revision: 0, defaults: { thresholdRatio: 0.75 }, modelPolicies: [], path: '/tmp/policies.json',
      },
    }),
  });
  let hookIndex = 0;
  const overrides = { 3: DESCRIBE, ...stateOverrides };
  const React = {
    createElement: (type, props, ...children) => ({ type, props, children }),
    useState(init) {
      const index = hookIndex++;
      const value = Object.prototype.hasOwnProperty.call(overrides, index)
        ? overrides[index]
        : (typeof init === 'function' ? init() : init);
      return [value, () => {}];
    },
    useEffect: (fn) => { void fn(); },
    useCallback: fn => fn,
  };
  try {
    // Cache-bust so repeated loads in the same process still register.
    const url = new URL('../lib/client.js', import.meta.url);
    await import(`${url.href}?smoke=${Date.now()}`);
    assert.ok(spec, 'module loader was not called');
    assert.equal(spec.id, 'dsh-better-compaction-settings');
    const module = spec.factory(name => {
      assert.equal(name, 'react', 'client half may only require react');
      return React;
    });
    return { module, spec, React, resetHooks: () => { hookIndex = 0; } };
  } finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
    if (previousFetch === undefined) delete globalThis.fetch;
    else globalThis.fetch = previousFetch;
  }
}

const flatten = node => {
  if (Array.isArray(node)) return node.flatMap(flatten);
  return [node, ...(node?.children ?? []).flatMap(child =>
    typeof child === 'object' && child !== null ? flatten(child) : [])];
};

async function buildSection(stateOverrides = {}) {
  const { module, resetHooks } = await loadClient(stateOverrides);
  const registrations = [];
  const ctx = {
    locale: {
      register() { return () => {}; },
      bind(ns) { assert.equal(ns, 'betterCompactionSettings'); return key => key; },
    },
    effect(register) { return register(); },
    slots: {
      inject(name, factory) { registrations.push({ name, factory }); return () => {}; },
      register(descriptor, component) { return { descriptor, component }; },
    },
  };
  module.apply(ctx);
  assert.deepEqual(registrations.map(entry => entry.name), ['settings.section', 'plugins.detail.section']);

  const registered = [];
  for (const entry of registrations) {
    let disposer = () => {};
    const originalRegister = ctx.slots.register;
    ctx.slots.register = (descriptor, component) => {
      registered.push({ descriptor, component });
      return () => { disposer = () => {}; };
    };
    entry.factory();
    ctx.slots.register = originalRegister;
    assert.equal(typeof disposer, 'function');
  }
  assert.equal(registered.length, 2);
  const section = registered.find(entry => entry.descriptor.name === 'settings.section');
  assert.equal(section.descriptor.id, 'better-compaction-settings');
  assert.equal(typeof section.descriptor.label(), 'string');
  return { module, section, resetHooks };
}

function render(section, resetHooks) {
  resetHooks();
  return flatten(section.component());
}

const fieldNodes = nodes => nodes.filter(node => typeof node?.type === 'function' && node.props?.fieldKey);

test('client half registers slots and renders without host packages', async () => {
  const { module, section, resetHooks } = await buildSection();
  assert.deepEqual(module.inject, ['slots', 'locale']);
  assert.equal(typeof module.apply, 'function');
  resetHooks();
  const tree = section.component();
  assert.ok(tree && typeof tree === 'object');
  assert.equal(tree.type, 'div');
  // The initial render must include the three cards and the toolbar.
  assert.ok(flatten(tree).length > 20);
});

test('every function component in the render tree renders with its props', async () => {
  const { section, resetHooks } = await buildSection();
  const nodes = render(section, resetHooks);
  const components = nodes.filter(node => typeof node?.type === 'function');
  assert.ok(components.length > 0, 'no function components were created');
  for (const node of components) {
    // Regression: `Field` used an `apply()`-local translator, so calling the
    // component threw `t is not defined` and blanked the settings panel.
    assert.doesNotThrow(() => flatten(node.type(node.props)), `${node.type.name} crashed`);
  }
});

test('empty global fields advertise the authoritative upstream default', async () => {
  const { section, resetHooks } = await buildSection();
  const fields = fieldNodes(render(section, resetHooks));
  assert.equal(fields.length, 9, 'all nine global fields are rendered');
  const byKey = key => fields.find(node => node.props.fieldKey === key);
  assert.equal(byKey('thresholdRatio').props.placeholder, '默认 0.8');
  assert.equal(byKey('headroomTokens').props.placeholder, '默认 65536');
  assert.equal(byKey('retainRatio').props.placeholder, '默认 0.16');
  assert.equal(byKey('compactionRetries').props.placeholder, '默认 1');
  // No meaningful default exists for these: fall back to the inherit label.
  assert.equal(byKey('retainTokens').props.placeholder, '留空 = 继承');
  assert.equal(byKey('summarizationProvider').props.placeholder, '留空 = 继承');
});

test('per-model rows advertise the inherited value and respect mutual exclusion', async () => {
  const form = {
    revision: 0,
    defaults: { thresholdRatio: '0.42', retainTokens: '900' },
    rows: [{ key: 'row-x', provider: 'p', model: 'm', fields: {} }],
  };
  const { section, resetHooks } = await buildSection({ 2: form });
  const fields = fieldNodes(render(section, resetHooks));
  const inherited = fields.filter(node => String(node.props.placeholder).startsWith('继承'));
  const byKey = key => inherited.find(node => node.props.fieldKey === key);
  assert.equal(byKey('thresholdRatio').props.placeholder, '继承 0.42');
  assert.equal(byKey('headroomTokens').props.placeholder, '继承 65536');
  assert.equal(byKey('retainTokens').props.placeholder, '继承 900');
  // retainRatio is inactive once retainTokens is set, so no stale 0.16 is shown.
  assert.equal(byKey('retainRatio'), undefined);
  // Global defaults still show upstream defaults, not the staged value.
  const globals = fields.filter(node => String(node.props.placeholder).startsWith('默认'));
  assert.equal(globals.find(node => node.props.fieldKey === 'thresholdRatio').props.placeholder, '默认 0.8');
});
