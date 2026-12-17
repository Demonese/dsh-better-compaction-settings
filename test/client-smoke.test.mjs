import test from 'node:test';
import assert from 'node:assert/strict';

/**
 * Load the browser half under a fake module loader and a minimal React stub.
 * This catches runtime errors that `node --check` cannot see (dictionary scope,
 * hooks, slot registration, initial render path).
 */
async function loadClient() {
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
  const React = {
    createElement: (type, props, ...children) => ({ type, props, children }),
    useState: init => [typeof init === 'function' ? init() : init, () => {}],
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
    return { module, spec, React };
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

async function buildSection() {
  const { module } = await loadClient();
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
  return { module, section };
}

test('client half registers slots and renders without host packages', async () => {
  const { module, section } = await buildSection();
  assert.deepEqual(module.inject, ['slots', 'locale']);
  assert.equal(typeof module.apply, 'function');
  const tree = section.component();
  assert.ok(tree && typeof tree === 'object');
  assert.equal(tree.type, 'div');
  // The initial render must include the three cards and the toolbar.
  assert.ok(flatten(tree).length > 20);
});

test('every function component in the render tree renders with its props', async () => {
  const { section } = await buildSection();
  const nodes = flatten(section.component());
  const components = nodes.filter(node => typeof node?.type === 'function');
  assert.ok(components.length > 0, 'no function components were created');
  for (const node of components) {
    // Regression: `Field` used an `apply()`-local translator, so calling the
    // component threw `t is not defined` and blanked the settings panel.
    assert.doesNotThrow(() => flatten(node.type(node.props)), `${node.type.name} crashed`);
  }
  const field = components.find(node => node.props?.fieldKey);
  assert.ok(field, 'Field component missing from the page');
  const input = flatten(field.type(field.props)).find(node => node?.type === 'input');
  assert.equal(input.props.placeholder, '留空 = 继承');
});
