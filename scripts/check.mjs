/**
 * Static project gate. No dependencies, no network, no DSH installation.
 * Run with `npm run check`.
 *
 * The repository is a workspace container holding two independently packable
 * plugins: `server/` (host half) and `client/` (browser half).
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SERVER = 'server';
const CLIENT = 'client';
const failures = [];
const checks = [];

function check(label, fn) {
  try {
    fn();
    checks.push(`  ok   ${label}`);
  } catch (error) {
    failures.push(`${label}: ${error?.message ?? error}`);
    checks.push(`  FAIL ${label}`);
  }
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function equal(actual, expected, message) {
  assert(Object.is(actual, expected), `${message}: ${String(actual)} !== ${String(expected)}`);
}

function deepEqual(actual, expected, message) {
  assert(JSON.stringify(actual) === JSON.stringify(expected), message);
}

function read(path) {
  return readFileSync(join(root, path), 'utf8');
}

function pkg(dir) {
  return JSON.parse(read(`${dir}/package.json`));
}

function list(dir, suffix) {
  return readdirSync(join(root, dir)).filter(name => name.endsWith(suffix)).sort();
}

/** Verify one package's main/exports/files paths against its own directory. */
function entryPoints(dir) {
  const manifest = pkg(dir);
  assert(manifest.type === 'module', `${dir}: type must be module`);
  assert(manifest.main && existsSync(join(root, dir, manifest.main)), `${dir}: main missing: ${manifest.main}`);
  for (const [key, value] of Object.entries(manifest.exports ?? {})) {
    if (key.includes('*')) continue;
    assert(existsSync(join(root, dir, value)), `${dir}: exports["${key}"] missing: ${value}`);
  }
  for (const entry of manifest.files ?? []) {
    assert(existsSync(join(root, dir, entry)), `${dir}: files entry missing: ${entry}`);
  }
  assert(manifest.dsh?.bundle?.patch === './cordis.patch.yml', `${dir}: dsh.bundle.patch must be ./cordis.patch.yml`);
}

check('lib/*.js syntax', () => {
  for (const dir of [SERVER, CLIENT]) {
    for (const file of list(`${dir}/lib`, '.js')) {
      execFileSync(process.execPath, ['--check', join(root, dir, 'lib', file)], { stdio: 'pipe' });
    }
  }
  execFileSync(process.execPath, ['--check', join(root, CLIENT, 'index.js')], { stdio: 'pipe' });
});

check('two independent plugin packages are declared', () => {
  const workspace = pkg('.');
  assert(workspace.private === true, 'root must be a private workspace container');
  deepEqual(workspace.workspaces, [SERVER, CLIENT], 'workspaces must be exactly server and client');
  for (const dir of [SERVER, CLIENT]) entryPoints(dir);
  const server = pkg(SERVER);
  const client = pkg(CLIENT);
  equal(server.name, 'dsh-better-compaction-settings');
  equal(client.name, 'dsh-better-compaction-settings-client');
  equal(server.version, client.version, 'both plugins must ship the same version');
  equal(server.dsh.client, undefined, 'server plugin must not declare a client half');
  equal(server.exports['./client'], undefined, 'server plugin must not export ./client');
  equal(client.dsh.client?.platform, 'web', 'client plugin must declare dsh.client.platform web');
  equal(client.exports['./client'], './lib/client.js', 'client plugin must export ./client');
  assert(pkg('.').scripts?.test && pkg('.').scripts?.check, 'test/check scripts required');
});

check('client plugin depends on Harness Client and the server plugin', () => {
  const client = pkg(CLIENT);
  const inject = client.dsh?.client?.inject ?? [];
  for (const name of [
    '@deepseek-ai/dsh-client-ui-settings',
    '@deepseek-ai/dsh-client-ui-plugin-manager',
    '@deepseek-ai/dsh-client-ui-primitives',
    '@deepseek-ai/dsh-client-ui-slots',
    '@deepseek-ai/dsh-client-ui-theme',
  ]) assert(inject.includes(name), `dsh.client.inject missing Harness Client package ${name}`);
  assert(client.peerDependencies?.['dsh-better-compaction-settings'],
    'client plugin must peer-depend on the server plugin');
  assert(/export function apply\(\) \{\}/.test(read('client/index.js')),
    'client plugin needs an importable empty host companion');
  const clientBundle = read('client/lib/client.js');
  assert(/id: 'dsh-better-compaction-settings-client'/.test(clientBundle),
    'client bundle id must match the client package name');
  assert(clientBundle.includes("/plugins/dsh-better-compaction-settings/rpc"),
    'client must talk to the server plugin RPC route');
});

check('locale dictionaries', () => {
  for (const dir of [SERVER, CLIENT]) {
    const files = list(`${dir}/locale`, '.json');
    assert(files.length >= 2, `${dir}: zh/en locale files required`);
    for (const file of files) JSON.parse(read(`${dir}/locale/${file}`));
    const zh = JSON.parse(read(`${dir}/locale/zh.json`));
    const en = JSON.parse(read(`${dir}/locale/en.json`));
    assert(Object.keys(zh.meta ?? {}).sort().join() === Object.keys(en.meta ?? {}).sort().join(),
      `${dir}: zh/en meta keys differ`);
  }
});

check('client i18n keys', () => {
  const client = read('client/lib/client.js');
  const zhStart = client.indexOf('      zh: {');
  const enStart = client.indexOf('      en: {');
  assert(zhStart >= 0 && enStart > zhStart, 'dictionaries.zh / dictionaries.en not found');
  const end = client.indexOf('    };', enStart);
  assert(end > enStart, 'dictionaries closing brace not found');
  const keysOf = block => [...block.matchAll(/^ {8}([A-Za-z][A-Za-z0-9]*):/gm)].map(match => match[1]).sort();
  const zhKeys = keysOf(client.slice(zhStart, enStart));
  const enKeys = keysOf(client.slice(enStart, end));
  assert(zhKeys.length > 20, `too few zh keys (${zhKeys.length})`);
  assert(zhKeys.join() === enKeys.join(), `zh/en key mismatch: ${zhKeys.join()} vs ${enKeys.join()}`);
  const used = [...client.matchAll(/\bt\('([A-Za-z][A-Za-z0-9]*)'\)/g)].map(match => match[1]);
  const missing = [...new Set(used)].filter(key => !zhKeys.includes(key));
  assert(missing.length === 0, `t() keys missing from dictionaries: ${missing.join(', ')}`);
  assert(/window\.__ModuleLoader__\.load\(/.test(client), 'module loader registration missing');
  // Harness Client baseline modules may be required, but nothing outside that baseline.
  const requires = [...client.matchAll(/require\('([^']+)'\)/g)].map(match => match[1]);
  const allowed = new Set(['react', ...(read('client/package.json').match(/"@deepseek-ai\/dsh-client-[a-z-]+"/g) ?? [])
    .flatMap(value => [value.slice(1, -1), `${value.slice(1, -1)}/client`])]);
  for (const spec of requires) assert(allowed.has(spec), `unexpected client require: ${spec}`);
});

check('settings nav order follows the stock scale', () => {
  const client = read('client/lib/client.js');
  const settings = client.match(/ctx\.slots\.inject\('settings\.section'[\s\S]{0,400}?order:\s*(\d+)/);
  assert(settings, 'settings.section registration with order not found');
  equal(Number(settings[1]), 15, 'settings.section order');
  const detail = client.match(/ctx\.slots\.inject\('plugins\.detail\.section'[\s\S]{0,300}?order:\s*(\d+)/);
  assert(detail, 'plugins.detail.section registration with order not found');
  equal(Number(detail[1]), 10, 'plugins.detail.section order');
  assert(client.includes('general 0, models 10, agent-presets 20, remote-connection 25'),
    'the stock order scale must stay documented beside the registration');
});

check('settings nav icon uses the stock /compact glyph', () => {
  const client = read('client/lib/client.js');
  assert(client.includes('isComponent(Controls.IconCompactOutlineMedium)'),
    'nav icon must come from the stock primitives object');
  assert(client.includes("ctx.slots.inject('settings.section.icon'"), 'icon slot not registered');
  assert(/\{ name: 'settings\.section\.icon', id: PAGE_ID \}/.test(client),
    'icon registration id must target our section');
  assert(/const SectionIcon = \(\{ size \}\) => h\(StockIcon, \{ size: size \?\? 16 \}\)/.test(client),
    'shell-provided size must be forwarded to the stock glyph');
  assert(client.includes('if (StockIcon)'), 'older hosts must not register a drawn glyph');
  assert(!/h\('svg'/.test(client), 'the plugin must never draw its own nav icon');
});

check('client prefers stock controls, then official style tokens', () => {
  const client = read('client/lib/client.js');
  assert(client.includes("'@deepseek-ai/dsh-client-ui-primitives/client',"),
    'client must try the stock primitives /client entry first');
  assert(client.includes("'@deepseek-ai/dsh-client-ui-primitives',"),
    'client must also probe the bare package id used as the module-table key');
  assert(client.includes('__BCS_STYLE_SOURCE__'), 'stock/token style source must be observable');
  assert(/typeof value === 'function' \|\| typeof value === 'object'/.test(client),
    'component probe must accept forwardRef objects as well as functions');
  for (const name of ['SettingsForm', 'SettingsValueField', 'Button', 'Input']) {
    assert(client.includes(`Controls.${name}`), `stock ${name} control is not used`);
    assert(client.includes(`isComponent(primitives.${name})`),
      `stock ${name} must be probed before the token fallback`);
  }
  assert(client.includes('const TOKENS = {'), 'official token map missing');
  // Our own palette values are forbidden: only --dsw-* tokens may color the page.
  const literals = client.match(/#[0-9a-fA-F]{3,8}\b|rgba?\([\d.,\s%]+\)/g) ?? [];
  deepEqual(literals, [], `hardcoded colors found: ${literals.join(', ')}`);
  assert(!/padding: '20px 24px'|maxWidth: '900px'/.test(client),
    'page must not double-pad the host settings outlet');
  assert(client.includes('--dsw-alias-settings-card-fill') && client.includes('--dsw-radius-xl'),
    'card chrome must use the official settings tokens');
  assert(client.includes('--dsw-alias-border-l4') && client.includes('--dsw-alias-label-tertiary'),
    'control and hint chrome must use official tokens');
  assert(client.includes('failed: false') && client.includes('onDiscard: () => {}'),
    'stock form shell must stay explicitly wired');
});

check('every config entry has zh/en localized labels and a stock key disclosure', () => {
  const client = read('client/lib/client.js');
  const zhStart = client.indexOf('      zh: {');
  const enStart = client.indexOf('      en: {');
  const end = client.indexOf('    };', enStart);
  const labelsOf = block => Object.fromEntries(
    [...block.slice(block.indexOf('        fields: {'))
      .matchAll(/^ {10}([A-Za-z][A-Za-z0-9]*): \{ label: '([^']+)'/gm)]
      .map(match => [match[1], match[2]]));
  const zh = labelsOf(client.slice(zhStart, enStart));
  const en = labelsOf(client.slice(enStart, end));
  const keys = ['thresholdRatio', 'headroomTokens', 'retainRatio', 'retainTokens',
    'maxTokens', 'compactionRetries', 'maxOverflowRetries'];
  deepEqual(Object.keys(zh).sort(), [...keys].sort(), 'zh field labels are incomplete');
  deepEqual(Object.keys(en).sort(), [...keys].sort(), 'en field labels are incomplete');
  for (const key of keys) {
    assert(zh[key] !== key && en[key] !== key, `${key} label is still a raw config key`);
    assert(zh[key] !== en[key], `${key} zh/en labels must differ`);
    assert(/[^\x00-\x7F]/.test(zh[key]), `${key} zh label is not localized`);
    assert(/^[\x20-\x7E]+$/.test(en[key]), `${key} en label is not plain English`);
  }
  // The exact upstream key stays discoverable through the official help button.
  assert(/help: \{ label: t\('fieldKeyHelp'\), content: keyHelp \}/.test(client),
    'stock SettingsValueField help prop must disclose the config key');
  assert(client.includes("`${t('configKey')}: ${fieldKey}`"), 'help content must name the exact key');
  assert(/\[props\.hint, props\.help\?\.content\]/.test(client),
    'token fallback must keep the same key information in its hint');
});

check('client summarization selector stays one grouped control', () => {
  const client = read('client/lib/client.js');
  assert(/h\('optgroup'/.test(client), 'provider/model catalog must be grouped');
  assert(/t\('summarizationInherit'\)/.test(client), 'inherit label missing');
  assert(/summarizationInherit: '默认 继承对话模型'/.test(client), 'requested default label drifted');
  assert(!/fieldKey:\s*'(summarizationProvider|summarizationModel)'/.test(client),
    'summarization provider/model must not be rendered as two separate inputs');
});

check('per-model rows use one grouped selector', () => {
  const client = read('client/lib/client.js');
  assert(/fieldKey: 'modelRoute'/.test(client), 'row route selector missing');
  assert(/rowRoute\(row\)/.test(client), 'row route must be derived from staged state');
  assert(!/t\('(providerPlaceholder|modelPlaceholder)'\)/.test(client),
    'per-model provider/model text inputs must not come back');
  assert(/selectModel: '选择模型…'/.test(client), 'row empty option label drifted');
});

check('all configurable row fields stay visible, with Remove in the row footer', () => {
  const client = read('client/lib/client.js');
  assert(!/BASIC_FIELDS|setExpanded|t\('advanced'\)|t\('basic'\)/.test(client),
    'advanced/common visibility toggle must not come back');
  assert(/renderFields\(row\.fields,[\s\S]{0,240}?ALL_FIELDS/.test(client),
    'row must render every configurable field');
  assert(/rowFooter: \{[^}]*justifyContent: 'flex-start'/.test(client),
    'row footer must be left aligned');
  assert(/h\('div', \{ style: styles\.rowFooter \},[\s\S]{0,700}?t\('removeRow'\)/.test(client),
    'Remove button must live in the row footer');
});

check('toolbars closing a card keep the official 16px bottom inset', () => {
  const client = read('client/lib/client.js');
  assert(/cardToolbar: \{[\s\S]{0,240}?padding: '12px 0 16px'/.test(client),
    'card-closing toolbar must mirror the official 16px spacing step');
  assert((client.match(/style: styles\.cardToolbar/g) ?? []).length === 2,
    'both card-closing toolbars must use the inset style');
  assert(/style: styles\.toolbar \},[\s\S]{0,120}?t\('reload'\)/.test(client),
    'the toolbar outside cards must keep its top-only inset');
});

check('Remove uses official danger tokens, with all layout styles untouched', () => {
  const client = read('client/lib/client.js');
  const footerStart = client.indexOf("h('div', { style: styles.rowFooter },");
  const footer = client.slice(footerStart, client.indexOf("t('removeRow')", footerStart));
  assert(footerStart >= 0 && footer.length > 0 && footer.length < 900, 'Remove button block not found');
  assert(footer.includes("variant: 'ghost', size: 'sm'"), 'stock Button atom and compact size must stay');
  assert(footer.includes('color: TOKENS.error'), 'Remove must use the official danger label token');
  assert(footer.includes("'--dsw-alias-interactive-bg-hover': TOKENS.dangerHover"),
    'Remove hover must resolve to the official danger hover token');
  assert(client.includes("error: 'var(--dsw-alias-state-error-primary)'")
    && client.includes("dangerHover: 'var(--dsw-alias-interactive-bg-hover-danger)'"),
  'danger tokens must come from the official token map');
  assert(client.includes('...style,'), 'token fallback button must forward the danger style');
  // This change is button-only: assert the geometry definitions verbatim.
  for (const rule of [
    "rowFooter: { display: 'flex', justifyContent: 'flex-start', padding: '8px 0 12px' }",
    "toolbar: { display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap', padding: '12px 0 0' }",
    "padding: '12px 0 16px'",
    "page: {",
  ]) assert(client.includes(rule), `layout rule changed: ${rule}`);
});

check('client fallback defaults match upstream schema', () => {
  const blockOf = (text, name) => {
    const match = text.match(new RegExp(`${name}\\s*=\\s*Object\\.freeze\\(\\s*\\{([\\s\\S]*?)\\}\\s*\\)`));
    assert(match, `${name} block not found`);
    return match[1].replace(/\s+/g, '');
  };
  assert(
    blockOf(read('client/lib/client.js'), 'FALLBACK_UPSTREAM_DEFAULTS')
      === blockOf(read('server/lib/policy-schema.js'), 'UPSTREAM_DEFAULTS'),
    'client fallback drifted from UPSTREAM_DEFAULTS',
  );
});

check('both patches stay incremental', () => {
  const serverPatch = read('server/cordis.patch.yml');
  const serverContent = serverPatch.split('\n').filter(line => !line.trimStart().startsWith('#')).join('\n');
  assert(serverContent.includes('- insert:'), 'server patch missing insert row');
  assert(serverContent.includes('dsh-better-compaction-settings'), 'server plugin row missing');
  assert(serverContent.split('- insert:').length === 2, 'server patch must contain exactly one insert');
  assert(!/^\s*- id:\s*preset-/m.test(serverContent), 'server patch must not add preset load-order dependencies');
  assert(!/^\s+inject:/m.test(serverContent), 'server patch must not declare inject dependencies');
  assert(!/^\s+config:\s*$/m.test(serverContent), 'server patch must not copy a preset config block');
  assert(!serverContent.includes('@deepseek-ai/dsh-compaction-basic'), 'server patch must not rewrite the shipped backend row');

  const clientContent = read('client/cordis.patch.yml').split('\n')
    .filter(line => !line.trimStart().startsWith('#')).join('\n');
  assert(clientContent.includes('- insert:'), 'client patch must insert one Loader entry');
  assert(clientContent.includes('dsh-better-compaction-settings-client'), 'client plugin row missing');
  assert(!/^\s+config:\s*$/m.test(clientContent), 'client patch must not declare host config');
  assert(clientContent.split('- insert:').length === 2, 'client patch must contain exactly one insert');
});

check('documentation links', () => {
  const docs = ['README.md', 'README.en.md', 'AGENTS.md', 'CHANGELOG.md', ...list('docs', '.md').map(f => `docs/${f}`)];
  for (const file of docs) {
    const text = read(file);
    for (const match of text.matchAll(/\]\(([^)]+)\)/g)) {
      const target = match[1].split('#')[0];
      if (!target || /^(https?:|mailto:|file:)/.test(target)) continue;
      assert(existsSync(join(root, dirname(file), target)), `${file}: broken link ${target}`);
    }
  }
});

check('version consistency', () => {
  const version = pkg(SERVER).version;
  equal(pkg(CLIENT).version, version);
  equal(pkg('.').version, version, 'workspace container version drifted');
  assert(read('CHANGELOG.md').includes(`## [${version}]`), `CHANGELOG.md has no ${version} entry`);
});

check('no secrets in shipped files', () => {
  const patterns = [
    /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
    /\bsk-[A-Za-z0-9]{24,}\b/,
    /\b(api[_-]?key|access[_-]?token)\s*[:=]\s*['"][^'"]{24,}['"]/i,
  ];
  const shipped = ['package.json', 'README.md', 'README.en.md', 'AGENTS.md', 'CHANGELOG.md'];
  for (const dir of [SERVER, CLIENT]) {
    shipped.push(`${dir}/package.json`, `${dir}/cordis.patch.yml`, `${dir}/index.js`);
    shipped.push(...list(`${dir}/lib`, '.js').map(f => `${dir}/lib/${f}`));
    shipped.push(...list(`${dir}/locale`, '.json').map(f => `${dir}/locale/${f}`));
  }
  for (const file of shipped) {
    if (!existsSync(join(root, file))) continue;
    const text = read(file);
    for (const pattern of patterns) {
      assert(!pattern.test(text), `${file}: possible secret matching ${pattern}`);
    }
  }
});

check('repo hygiene', () => {
  assert(existsSync(join(root, '.gitignore')), '.gitignore missing');
  assert(existsSync(join(root, '.gitattributes')), '.gitattributes missing');
  assert(existsSync(join(root, 'LICENSE')), 'LICENSE missing');
  const ignore = read('.gitignore');
  for (const entry of ['node_modules/', 'dist/', '.local/']) assert(ignore.includes(entry), `.gitignore missing ${entry}`);
});

const relativeRoot = relative(process.cwd(), root) || '.';
console.log(`project check (${relativeRoot})`);
console.log(checks.join('\n'));
if (failures.length > 0) {
  console.error(`\n${failures.length} check(s) failed:`);
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exit(1);
}
console.log('\nall checks passed');
