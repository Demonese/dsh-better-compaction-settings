import test from 'node:test';
import assert from 'node:assert/strict';

/**
 * Load the browser half under a fake module loader and a minimal React stub.
 * This catches runtime errors that `node --check` cannot see (dictionary scope,
 * hooks, slot registration, render path). `useState` can be overridden by hook
 * index so a test can drive the loaded/staged states without a real renderer.
 *
 * The stock Harness Client primitives are stubbed as transparent controls so
 * the render tree proves the page actually uses them; `noOfficial` exercises
 * the token-only fallback for older hosts.
 */

const PRIMITIVES = '@deepseek-ai/dsh-client-ui-primitives/client';

/** Transparent stand-ins for the stock controls used by the page. */
function officialStub(React) {
  const h = React.createElement;
  const IconCompactOutlineMedium = ({ size }) =>
    h('svg', { width: size, height: size, 'data-icon': 'dsw-icon-compact-outline-medium' });
  const Button = ({ children, variant, size, ...rest }) =>
    h('button', { type: 'button', ...rest }, children);
  const Input = props => h('input', props);
  const SettingsValueField = props => h('div', null,
    h('label', { htmlFor: props.id }, props.label),
    h('input', {
      id: props.id, value: props.text, placeholder: props.placeholder, disabled: props.disabled,
      onChange: event => props.onEdit(event.target.value),
    }),
    props.hint ? h('p', null, props.hint) : null);
  const SettingsForm = ({ children, labels, state, onSave }) => h('div', null,
    ...(Array.isArray(children) ? children : [children]),
    h('div', null, h('button', {
      type: 'button', disabled: !state.dirty || state.invalid || state.saving, onClick: onSave,
    }, state.saving ? labels.saving : labels.save)));
  return { Button, Input, SettingsValueField, SettingsForm, IconCompactOutlineMedium };
}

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

async function loadClient(stateOverrides = {}, options = {}) {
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
    const url = new URL('../client/lib/client.js', import.meta.url);
    await import(`${url.href}?smoke=${Date.now()}`);
    assert.ok(spec, 'module loader was not called');
    assert.equal(spec.id, 'dsh-better-compaction-settings-client');
    const Controls = officialStub(React);
    const module = spec.factory(name => {
      if (name === 'react') return React;
      assert.equal(name, PRIMITIVES, 'client half may only require react or stock client primitives');
      if (options.noOfficial) throw new Error('stock primitives unavailable');
      return Controls;
    });
    return { module, spec, React, Controls, resetHooks: () => { hookIndex = 0; } };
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

async function buildSection(stateOverrides = {}, options = {}) {
  const { module, resetHooks, Controls } = await loadClient(stateOverrides, options);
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
  const expectedSlots = options.noOfficial
    ? ['settings.section', 'plugins.detail.section']
    : ['settings.section', 'settings.section.icon', 'plugins.detail.section'];
  assert.deepEqual(registrations.map(entry => entry.name), expectedSlots);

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
  assert.equal(registered.length, expectedSlots.length);
  const icon = registered.find(entry => entry.descriptor.name === 'settings.section.icon');
  if (options.noOfficial) {
    assert.equal(icon, undefined, 'older hosts must keep the shell default gear');
  } else {
    assert.ok(icon, 'stock compact icon is not registered');
    assert.equal(icon.descriptor.id, 'better-compaction-settings', 'icon id must target our section');
    const node = icon.component({ size: 16, active: true });
    assert.equal(node.type, Controls.IconCompactOutlineMedium, 'icon must be the stock /compact glyph');
    assert.equal(node.props.size, 16);
  }
  const section = registered.find(entry => entry.descriptor.name === 'settings.section');
  assert.equal(section.descriptor.id, 'better-compaction-settings');
  assert.equal(typeof section.descriptor.label(), 'string');
  assert.equal(section.descriptor.order, 15, 'settings nav order drifted from the requested slot');
  const detail = registered.find(entry => entry.descriptor.name === 'plugins.detail.section');
  assert.equal(detail.descriptor.order, 10, 'plugins.detail.section order must stay untouched');
  return { module, section, icon, resetHooks, Controls };
}

function render(section, resetHooks) {
  resetHooks();
  return flatten(section.component());
}

const fieldNodes = nodes => nodes.filter(node => typeof node?.type === 'function' && node.props?.fieldKey);

test('client half registers slots and uses stock Harness Client controls', async () => {
  const { module, section, resetHooks, Controls } = await buildSection();
  assert.deepEqual(module.inject, ['slots', 'locale']);
  assert.equal(typeof module.apply, 'function');
  resetHooks();
  const tree = section.component();
  assert.ok(tree && typeof tree === 'object');
  assert.equal(tree.type, 'div');
  const nodes = flatten(tree);
  // Expand the page's own function components once to see the stock field
  // atom they delegate to (a shallow tree stops at `Field`).
  const expanded = [...nodes, ...nodes
    .filter(node => typeof node?.type === 'function')
    .flatMap(node => flatten(node.type(node.props)))];
  // The nav glyph is rendered by the shell, not by this page's render tree;
  // its registration is asserted separately.
  for (const [name, component] of Object.entries(Controls)
    .filter(([key]) => key !== 'IconCompactOutlineMedium')) {
    assert.ok(expanded.some(node => node?.type === component), `stock control ${name} is not used`);
  }
  assert.ok(nodes.length > 20);
});

test('settings nav order slots the page between Models and Agent presets', async () => {
  const { section } = await buildSection();
  // Stock scale: general 0, models 10, agent-presets 20, remote-connection 25.
  // The shell sorts by ascending order; 15 must sit strictly inside 10..20,
  // never equal to a stock entry (ties would fall back to assembly order).
  const stock = [0, 10, 20, 25];
  assert.equal(section.descriptor.order, 15);
  assert.ok(stock.every(value => value !== section.descriptor.order), 'order must not tie with a stock section');
  assert.ok(10 < section.descriptor.order && section.descriptor.order < 20,
    'the page must render after Models and before Agent presets');
});

test('nav icon uses the stock /compact glyph only when primitives exist', async () => {
  const { icon, Controls } = await buildSection();
  assert.equal(icon.descriptor.name, 'settings.section.icon');
  assert.equal(icon.descriptor.id, 'better-compaction-settings');
  const inactive = icon.component({ size: 16, active: false });
  const smaller = icon.component({ size: 12, active: true });
  assert.equal(inactive.type, Controls.IconCompactOutlineMedium);
  assert.equal(smaller.type, Controls.IconCompactOutlineMedium);
  assert.equal(inactive.props.size, 16, 'shell-provided size must be forwarded');
  assert.equal(smaller.props.size, 12);
  const fallback = await buildSection({}, { noOfficial: true });
  assert.equal(fallback.icon, undefined, 'no self-drawn glyph on older hosts');
  assert.ok(fallback.Controls, 'token fallback controls must still be usable');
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
  // Seven scalar fields plus ONE combined summarization-route selector.
  assert.equal(fields.length, 8, 'seven scalar fields plus one summarization selector');
  const byKey = key => fields.find(node => node.props.fieldKey === key);
  assert.equal(byKey('thresholdRatio').props.placeholder, '默认 0.8');
  assert.equal(byKey('headroomTokens').props.placeholder, '默认 65536');
  assert.equal(byKey('retainRatio').props.placeholder, '默认 0.16');
  assert.equal(byKey('compactionRetries').props.placeholder, '默认 1');
  // No meaningful default exists here: fall back to the generic label.
  assert.equal(byKey('retainTokens').props.placeholder, '留空 = 使用默认');
  // Regression: provider/model were two coupled text boxes with a weird
  // "留空 = 继承" placeholder; now they are one grouped selector.
  assert.equal(byKey('summarizationProvider'), undefined);
  assert.equal(byKey('summarizationModel'), undefined);
  const selector = byKey('summarizationRoute');
  assert.ok(selector, 'summarization route selector missing');
  assert.deepEqual(selector.props.route, { provider: '', model: '', mode: '', text: '' });
  assert.equal(selector.props.emptyLabel, '默认 继承对话模型');
  const rendered = flatten(selector.type(selector.props));
  assert.equal(rendered.find(node => node?.type === 'select')?.props.value, '');
  assert.equal(rendered.filter(node => node?.type === 'input').length, 0, 'no text input while inheriting');
  assert.equal(rendered.filter(node => node?.type === 'option')[0].children[0], '默认 继承对话模型');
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

const CATALOG = {
  groups: [{
    id: 'deepseek-official',
    name: 'DeepSeek API',
    models: [
      { id: 'deepseek-v4-flash', name: 'DeepSeek-V4.1-Flash' },
      { id: 'deepseek-v4-pro', name: 'DeepSeek-V4-Pro' },
    ],
  }],
  status: 'ready',
  error: null,
};

test('summarization selector is one grouped control driven by the model catalog', async () => {
  const { section, resetHooks } = await buildSection({ 7: CATALOG });
  const selector = fieldNodes(render(section, resetHooks))
    .find(node => node.props.fieldKey === 'summarizationRoute');
  assert.ok(selector);
  assert.equal(selector.props.emptyLabel, '默认 继承对话模型');
  const rendered = flatten(selector.type(selector.props));
  const groups = rendered.filter(node => node?.type === 'optgroup');
  assert.equal(groups.length, 1);
  assert.equal(groups[0].props.label, 'DeepSeek API');
  const options = rendered.filter(node => node?.type === 'option');
  assert.equal(options.length, 4, 'inherit + two catalog models + custom');
  assert.equal(options[0].children[0], '默认 继承对话模型');
  assert.equal(options[1].children[0], 'DeepSeek-V4.1-Flash');
  assert.equal(options[1].props.title, 'DeepSeek API · deepseek-official/deepseek-v4-flash');
  assert.equal(options[3].children[0], '自定义…');
  assert.equal(rendered.filter(node => node?.type === 'input').length, 0);
  // Selecting one option stages the exact provider/model pair.
  const calls = [];
  const own = flatten(selector.type({ ...selector.props, onChange: route => calls.push(route) }));
  own.find(node => node?.type === 'select')
    .props.onChange({ target: { value: options[2].props.value } });
  assert.deepEqual(calls, [{ provider: 'deepseek-official', model: 'deepseek-v4-pro', mode: '', text: '' }]);
  own.find(node => node?.type === 'select')
    .props.onChange({ target: { value: '' } });
  assert.deepEqual(calls[1], { provider: '', model: '', mode: '', text: '' }, 'inherit clears both halves');
  // "Custom" keeps the text box open with an empty pair.
  own.find(node => node?.type === 'select')
    .props.onChange({ target: { value: 'custom' } });
  assert.deepEqual(calls[2], { provider: '', model: '', mode: 'custom', text: '' });
});

test('custom route uses one text box with the inherit label as placeholder', async () => {
  const form = {
    revision: 0,
    defaults: {
      summarizationProvider: 'custom-p', summarizationModel: 'custom-m',
      summarizationMode: '', summarizationText: 'custom-p/custom-m',
    },
    rows: [{ key: 'row-x', provider: 'p', model: 'm', fields: {} }],
  };
  const { section, resetHooks } = await buildSection({ 2: form, 7: { groups: [], status: 'unavailable', error: null } });
  const selectors = fieldNodes(render(section, resetHooks))
    .filter(node => node.props.fieldKey === 'summarizationRoute');
  assert.equal(selectors.length, 2, 'global defaults and the always-visible row selector');
  assert.deepEqual(selectors[0].props.route,
    { provider: 'custom-p', model: 'custom-m', mode: '', text: 'custom-p/custom-m' });
  const rendered = flatten(selectors[0].type(selectors[0].props));
  assert.equal(rendered.find(node => node?.type === 'select')?.props.value, 'custom');
  const input = rendered.find(node => node?.type === 'input');
  assert.ok(input);
  assert.equal(input.props.value, 'custom-p/custom-m');
  assert.equal(input.props.placeholder, '默认 继承对话模型');
  assert.equal(rendered.filter(node => node?.type === 'optgroup')[0].props.label, '已保存但当前不可用');
});

test('rows always label the inherited summarization route explicitly', async () => {
  const form = {
    revision: 0,
    defaults: { summarizationProvider: 'custom-p', summarizationModel: 'custom-m' },
    rows: [{ key: 'row-x', provider: 'p', model: 'm', fields: {} }],
  };
  const { section, resetHooks } = await buildSection({ 2: form, 7: CATALOG });
  const selectors = fieldNodes(render(section, resetHooks))
    .filter(node => node.props.fieldKey === 'summarizationRoute');
  assert.equal(selectors.length, 2, 'global defaults and the row, without any toggle');
  assert.equal(selectors[0].props.emptyLabel, '默认 继承对话模型');
  assert.equal(selectors[1].props.emptyLabel, '继承 custom-p/custom-m');
});

const ROW_FORM = {
  revision: 0,
  defaults: {},
  rows: [{ key: 'row-x', provider: '', model: '', routeMode: '', routeText: '', fields: {} }],
};

test('per-model rows use one grouped selector instead of provider/model inputs', async () => {
  const { section, resetHooks } = await buildSection({ 2: ROW_FORM, 7: CATALOG });
  const nodes = render(section, resetHooks);
  // Regression: the row used to expose two coupled text inputs with
  // "例如 deepseek-official" / "例如 deepseek-v4-flash" placeholders.
  assert.equal(nodes.filter(node => node?.props?.placeholder === '例如 deepseek-official').length, 0);
  assert.equal(nodes.filter(node => node?.props?.placeholder === '例如 deepseek-v4-flash').length, 0);
  const selector = fieldNodes(nodes).find(node => node.props.fieldKey === 'modelRoute');
  assert.ok(selector, 'row route selector missing');
  assert.equal(selector.props.label, '覆盖模型');
  assert.equal(selector.props.emptyLabel, '选择模型…');
  assert.deepEqual(selector.props.route, { provider: '', model: '', mode: '', text: '' });
  const rendered = flatten(selector.type(selector.props));
  assert.equal(rendered.find(node => node?.type === 'select')?.props.value, '');
  assert.deepEqual(rendered.filter(node => node?.type === 'optgroup').map(node => node.props.label), ['DeepSeek API']);
  assert.deepEqual(rendered.filter(node => node?.type === 'option').map(node => node.children[0]),
    ['选择模型…', 'DeepSeek-V4.1-Flash', 'DeepSeek-V4-Pro', '自定义…']);
  assert.equal(rendered.filter(node => node?.type === 'input').length, 0);
});

test('all row fields are always visible and Remove sits at the left of the row footer', async () => {
  const { section, resetHooks, Controls } = await buildSection({ 2: ROW_FORM, 7: CATALOG });
  const nodes = render(section, resetHooks);
  const buttons = nodes.filter(node => node?.type === Controls.Button);
  const labels = buttons.map(node => node.children.filter(child => typeof child === 'string').join(''));
  assert.ok(!labels.includes('高级字段') && !labels.includes('常用字段'), 'visibility toggle must be gone');
  assert.equal(labels.filter(label => label === '删除').length, 1);
  const footer = nodes.find(node => node?.props?.style?.justifyContent === 'flex-start');
  assert.ok(footer, 'row footer missing');
  assert.equal(footer.children.filter(child => child?.type === Controls.Button)[0].children[0], '删除');
  // One copy in the global defaults plus one in the row: no field is hidden.
  const fields = fieldNodes(nodes);
  for (const key of ['thresholdRatio', 'headroomTokens', 'retainRatio', 'retainTokens',
    'maxTokens', 'compactionRetries', 'maxOverflowRetries', 'summarizationRoute']) {
    assert.equal(fields.filter(node => node.props.fieldKey === key).length, 2, `${key} must be visible in the row`);
  }
});

test('config field labels are localized, with the stock help button disclosing the key', async () => {
  const { section, resetHooks, Controls } = await buildSection({ 0: false, 2: { revision: 0, defaults: {}, rows: [] } });
  const fields = fieldNodes(render(section, resetHooks));
  const stockOf = key => {
    const field = fields.find(node => node.props.fieldKey === key);
    assert.ok(field, `field ${key} missing`);
    return flatten(field.type(field.props)).find(node => node?.type === Controls.SettingsValueField);
  };
  const ratio = stockOf('thresholdRatio');
  assert.equal(ratio.props.label, '触发阈值比例');
  assert.notEqual(ratio.props.label, 'thresholdRatio', 'label must not be a raw config key');
  assert.equal(ratio.props.help.label, '查看官方配置键');
  assert.match(ratio.props.help.content, /配置键: thresholdRatio/);
  assert.match(ratio.props.help.content, /取值 0 到 1 之间/);
  const integer = stockOf('maxTokens');
  assert.equal(integer.props.label, '摘要输出上限 (tokens)');
  assert.match(integer.props.help.content, /配置键: maxTokens/);
  assert.match(integer.props.help.content, /非负整数/);
  // The Chinese dictionary must not silently fall back to an English key name.
  for (const field of fields) {
    if (field.props.fieldKey === 'summarizationRoute') continue;
    assert.ok(/[^\x00-\x7F]/.test(stockOf(field.props.fieldKey).props.label),
      `${field.props.fieldKey} label is not localized`);
  }
});

test('older hosts still disclose config keys through the token fallback hint', async () => {
  const { section, resetHooks } = await buildSection({ 0: false, 2: { revision: 0, defaults: {}, rows: [] } }, { noOfficial: true });
  const fields = fieldNodes(render(section, resetHooks));
  const field = fields.find(node => node.props.fieldKey === 'retainRatio');
  const inner = flatten(field.type(field.props));
  const valueField = inner.find(node => typeof node?.type === 'function');
  const rendered = flatten(valueField.type(valueField.props));
  assert.equal(rendered.find(node => node?.type === 'label')?.children[0], '逐字保留比例');
  assert.ok(rendered.some(node => node?.type === 'p'
    && String(node.children.join('')).includes('配置键: retainRatio')),
  'fallback must keep the config key visible without a help button');
});

test('card-closing toolbars inset their buttons 16px from the card border', async () => {
  const { section, resetHooks, Controls } = await buildSection({ 0: false, 2: { revision: 0, defaults: {}, rows: [] } });
  const nodes = render(section, resetHooks);
  const bars = nodes.filter(node => node?.props?.style?.padding === '12px 0 16px');
  assert.equal(bars.length, 2, 'both card-closing toolbars need a bottom inset');
  const labels = bars.flatMap(bar => flatten(bar)
    .filter(node => node?.type === Controls.Button)
    .map(node => node.children.filter(child => typeof child === 'string').join('')));
  assert.deepEqual(labels, ['添加模型覆盖', '计算']);
  // The Reload toolbar outside any card keeps its top-only inset.
  assert.ok(nodes.some(node => node?.props?.style?.padding === '12px 0 0'));
});

test('Remove carries the stock danger tint while the footer layout stays verbatim', async () => {
  const { section, resetHooks, Controls } = await buildSection({ 2: ROW_FORM, 7: CATALOG });
  const nodes = render(section, resetHooks);
  const footer = nodes.find(node => node?.props?.style?.justifyContent === 'flex-start');
  const button = flatten(footer).find(node => node?.type === Controls.Button);
  assert.equal(button.children[0], '删除');
  assert.equal(button.props.variant, 'ghost');
  assert.equal(button.props.size, 'sm');
  assert.equal(button.props.style.color, 'var(--dsw-alias-state-error-primary)');
  assert.equal(button.props.style['--dsw-alias-interactive-bg-hover'],
    'var(--dsw-alias-interactive-bg-hover-danger)');
  assert.deepEqual(footer.props.style,
    { display: 'flex', justifyContent: 'flex-start', padding: '8px 0 12px' });
});

test('token fallback forwards the danger tint to its native Remove button', async () => {
  const { section, resetHooks } = await buildSection({ 2: ROW_FORM }, { noOfficial: true });
  const nodes = render(section, resetHooks);
  const footer = nodes.find(node => node?.props?.style?.justifyContent === 'flex-start');
  const fallbackButton = flatten(footer).find(node => typeof node?.type === 'function');
  assert.ok(fallbackButton, 'fallback Remove control missing');
  const remove = flatten(fallbackButton.type({ ...fallbackButton.props, children: fallbackButton.children[0] }))
    .find(node => node?.type === 'button');
  assert.ok(remove, 'fallback Remove button missing');
  assert.equal(remove.children[0], '删除');
  assert.equal(remove.props.style.color, 'var(--dsw-alias-state-error-primary)');
  assert.equal(remove.props.style['--dsw-alias-interactive-bg-hover'],
    'var(--dsw-alias-interactive-bg-hover-danger)');
  assert.equal(remove.props.style.height, '28px', 'fallback button geometry must stay');
});

test('row catalog selection stages the exact provider/model pair', async () => {
  const { section, resetHooks } = await buildSection({ 2: ROW_FORM, 7: CATALOG });
  const selector = fieldNodes(render(section, resetHooks))
    .find(node => node.props.fieldKey === 'modelRoute');
  const calls = [];
  const rendered = flatten(selector.type({ ...selector.props, onChange: route => calls.push(route) }));
  const options = rendered.filter(node => node?.type === 'option');
  const select = rendered.find(node => node?.type === 'select');
  select.props.onChange({ target: { value: options[2].props.value } });
  assert.deepEqual(calls[0], { provider: 'deepseek-official', model: 'deepseek-v4-pro', mode: '', text: '' });
  select.props.onChange({ target: { value: '' } });
  assert.deepEqual(calls[1], { provider: '', model: '', mode: '', text: '' });
});

test('row custom mode keeps a single text box and preserves saved routes', async () => {
  const form = {
    revision: 0,
    defaults: {},
    rows: [{
      key: 'row-x', provider: 'p', model: 'm', routeMode: 'custom', routeText: 'p/m', fields: {},
    }],
  };
  const { section, resetHooks } = await buildSection({ 2: form, 7: CATALOG });
  const selector = fieldNodes(render(section, resetHooks))
    .find(node => node.props.fieldKey === 'modelRoute');
  assert.deepEqual(selector.props.route, { provider: 'p', model: 'm', mode: 'custom', text: 'p/m' });
  const rendered = flatten(selector.type(selector.props));
  assert.equal(rendered.find(node => node?.type === 'select')?.props.value, 'custom');
  const input = rendered.find(node => node?.type === 'input');
  assert.equal(input.props.value, 'p/m');
  assert.equal(input.props.placeholder, '选择模型…');
  assert.deepEqual(rendered.filter(node => node?.type === 'optgroup').map(node => node.props.label),
    ['DeepSeek API', '已保存但当前不可用']);
});

test('stock SettingsForm shell reports available/dirty/invalid state', async () => {
  const clean = { revision: 0, defaults: {}, rows: [] };
  const { section, resetHooks, Controls } = await buildSection({ 0: false, 2: clean });
  const form = render(section, resetHooks).find(node => node?.type === Controls.SettingsForm);
  assert.ok(form, 'stock SettingsForm not used');
  assert.deepEqual(form.props.state, {
    available: true, writable: true, dirty: false, invalid: false, saving: false, failed: false,
  });
  assert.equal(form.props.labels.save, '保存');
  assert.equal(typeof form.props.onSave, 'function');
  assert.equal(typeof form.props.onDiscard, 'function');

  const invalid = { revision: 0, defaults: { thresholdRatio: '2' }, rows: [] };
  const bad = await buildSection({ 0: false, 2: invalid });
  const badForm = render(bad.section, bad.resetHooks).find(node => node?.type === bad.Controls.SettingsForm);
  assert.equal(badForm.props.state.invalid, true, 'invalid draft must disable the stock save button');
  assert.equal(badForm.props.state.dirty, true, 'staged edits must enable the stock save button');
});

test('older hosts without stock primitives fall back to token-only controls', async () => {
  const { module, section, resetHooks, Controls } = await buildSection({}, { noOfficial: true });
  const nodes = render(section, resetHooks);
  assert.ok(nodes.length > 20, 'fallback render must not white-screen');
  assert.ok(!nodes.some(node => node?.type === Controls.SettingsForm), 'stock controls must not be used');
  assert.equal(fieldNodes(nodes).length, 8, 'all fields stay visible in fallback mode');
  const styleText = JSON.stringify(nodes.map(node => node?.props?.style ?? null));
  assert.ok(styleText.includes('--dsw-alias-settings-card-stroke'), 'card stroke must be an official token');
  assert.ok(styleText.includes('--dsw-radius-xl'), 'card radius must be an official token');
  // Expand one fallback field: its input must use the official control tokens.
  const inner = flatten(fieldNodes(nodes)[0].type(fieldNodes(nodes)[0].props));
  const valueField = inner.find(node => typeof node?.type === 'function');
  const rendered = flatten(valueField.type(valueField.props));
  assert.ok(rendered.some(node => String(node?.props?.style?.border ?? '').includes('--dsw-alias-border-l4')));
  assert.deepEqual(module.inject, ['slots', 'locale']);
});

test('pure route/catalog helpers keep the wire format exact', async () => {
  const { module } = await loadClient();
  const h = module.__test;
  const key = h.routeValue('deepseek-official', 'deepseek-v4-pro');
  assert.deepEqual(h.parseRouteValue(key), { provider: 'deepseek-official', model: 'deepseek-v4-pro' });
  assert.equal(h.parseRouteValue('not-json'), null);
  assert.deepEqual(h.parseCustomRoute('deepseek-official/deepseek-v4-flash'),
    { provider: 'deepseek-official', model: 'deepseek-v4-flash' });
  assert.deepEqual(h.parseCustomRoute(''), { provider: '', model: '' });
  assert.deepEqual(h.summarizationRoute({ summarizationProvider: ' p ', summarizationModel: ' m ',
    summarizationMode: 'custom', summarizationText: 'p/m' }),
  { provider: 'p', model: 'm', mode: 'custom', text: 'p/m' });
  const normalized = h.normalizeCatalog({
    ok: true,
    value: { groups: [{ id: 'p', name: '', models: [{ id: 'm' }, null] }, { id: 'empty', name: 'E', models: [] }] },
  });
  assert.equal(normalized.status, 'ready');
  assert.equal(normalized.groups.length, 1);
  assert.equal(normalized.groups[0].name, 'p');
  assert.deepEqual(normalized.groups[0].models, [{ id: 'm', name: 'm' }]);
  assert.equal(h.normalizeCatalog({ ok: false, error: { message: 'no catalog' } }).status, 'error');
  assert.deepEqual(h.rowRoute({ provider: ' p ', model: ' m ', routeMode: 'custom', routeText: 'p/m' }),
    { provider: 'p', model: 'm', mode: 'custom', text: 'p/m' });
  assert.deepEqual(h.rowRoute({}), { provider: '', model: '', mode: '', text: '' });
});
