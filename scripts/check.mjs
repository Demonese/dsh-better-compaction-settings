/**
 * Static project gate. No dependencies, no network, no DSH installation.
 * Run with `npm run check`.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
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

function read(path) {
  return readFileSync(join(root, path), 'utf8');
}

function list(dir, suffix) {
  return readdirSync(join(root, dir)).filter(name => name.endsWith(suffix)).sort();
}

check('lib/*.js syntax', () => {
  for (const file of list('lib', '.js')) {
    execFileSync(process.execPath, ['--check', join(root, 'lib', file)], { stdio: 'pipe' });
  }
});

check('package.json entry points', () => {
  const pkg = JSON.parse(read('package.json'));
  assert(pkg.type === 'module', 'type must be module');
  assert(pkg.main && existsSync(join(root, pkg.main)), `main missing: ${pkg.main}`);
  for (const [key, value] of Object.entries(pkg.exports ?? {})) {
    if (key.includes('*')) continue;
    assert(existsSync(join(root, value)), `exports["${key}"] missing: ${value}`);
  }
  for (const entry of pkg.files ?? []) {
    assert(existsSync(join(root, entry)), `files entry missing: ${entry}`);
  }
  assert(pkg.dsh?.bundle?.patch === './cordis.patch.yml', 'dsh.bundle.patch must be ./cordis.patch.yml');
  assert(pkg.dsh?.client?.platform === 'web', 'dsh.client.platform must be web');
  assert(pkg.scripts?.test && pkg.scripts?.check, 'test/check scripts required');
});

check('locale dictionaries', () => {
  const files = list('locale', '.json');
  assert(files.length >= 2, 'zh/en locale files required');
  for (const file of files) JSON.parse(read(`locale/${file}`));
  const zh = JSON.parse(read('locale/zh.json'));
  const en = JSON.parse(read('locale/en.json'));
  assert(Object.keys(zh.meta ?? {}).sort().join() === Object.keys(en.meta ?? {}).sort().join(), 'zh/en meta keys differ');
});

check('client i18n keys', () => {
  const client = read('lib/client.js');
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
  assert(!/require\('@deepseek-ai\//.test(client), 'client half must not require Harness Client packages');
});

check('client summarization selector stays one grouped control', () => {
  const client = read('lib/client.js');
  assert(/h\('optgroup'/.test(client), 'provider/model catalog must be grouped');
  assert(/t\('summarizationInherit'\)/.test(client), 'inherit label missing');
  assert(/summarizationInherit: '默认 继承对话模型'/.test(client), 'requested default label drifted');
  assert(!/fieldKey:\s*'(summarizationProvider|summarizationModel)'/.test(client),
    'summarization provider/model must not be rendered as two separate inputs');
});

check('per-model rows use one grouped selector', () => {
  const client = read('lib/client.js');
  assert(/fieldKey: 'modelRoute'/.test(client), 'row route selector missing');
  assert(/rowRoute\(row\)/.test(client), 'row route must be derived from staged state');
  assert(!/t\('(providerPlaceholder|modelPlaceholder)'\)/.test(client),
    'per-model provider/model text inputs must not come back');
  assert(/selectModel: '选择模型…'/.test(client), 'row empty option label drifted');
});

check('all configurable row fields stay visible, with Remove in the row footer', () => {
  const client = read('lib/client.js');
  assert(!/BASIC_FIELDS|setExpanded|t\('advanced'\)|t\('basic'\)/.test(client),
    'advanced/common visibility toggle must not come back');
  assert(/renderFields\(row\.fields,[\s\S]{0,240}?ALL_FIELDS/.test(client),
    'row must render every configurable field');
  assert(/rowFooter: \{[^}]*justifyContent: 'flex-start'/.test(client),
    'row footer must be left aligned');
  assert(/h\('div', \{ style: styles\.rowFooter \},[\s\S]{0,160}?t\('removeRow'\)/.test(client),
    'Remove button must live in the row footer');
});

check('client fallback defaults match upstream schema', () => {
  const blockOf = (text, name) => {
    const match = text.match(new RegExp(`${name}\\s*=\\s*Object\\.freeze\\(\\s*\\{([\\s\\S]*?)\\}\\s*\\)`));
    assert(match, `${name} block not found`);
    return match[1].replace(/\s+/g, '');
  };
  assert(
    blockOf(read('lib/client.js'), 'FALLBACK_UPSTREAM_DEFAULTS')
      === blockOf(read('lib/policy-schema.js'), 'UPSTREAM_DEFAULTS'),
    'client fallback drifted from UPSTREAM_DEFAULTS',
  );
});

check('cordis.patch.yml stays incremental', () => {
  const patch = read('cordis.patch.yml');
  const content = patch.split('\n').filter(line => !line.trimStart().startsWith('#')).join('\n');
  assert(content.includes('- insert:'), 'missing insert row');
  assert(content.includes('dsh-better-compaction-settings'), 'plugin row missing');
  assert(content.includes('betterCompactionSettingsGate'), 'gate dependency missing');
  assert(!/^\s+config:\s*$/m.test(content), 'patch must not copy a preset config block');
  assert(!content.includes('@deepseek-ai/dsh-compaction-basic'), 'patch must not rewrite the shipped backend row');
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
  const pkg = JSON.parse(read('package.json'));
  const changelog = read('CHANGELOG.md');
  assert(changelog.includes(`## [${pkg.version}]`), `CHANGELOG.md has no ${pkg.version} entry`);
});

check('no secrets in shipped files', () => {
  const patterns = [
    /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
    /\bsk-[A-Za-z0-9]{24,}\b/,
    /\b(api[_-]?key|access[_-]?token)\s*[:=]\s*['"][^'"]{24,}['"]/i,
  ];
  const shipped = [
    ...list('lib', '.js').map(f => `lib/${f}`),
    ...list('locale', '.json').map(f => `locale/${f}`),
    'cordis.patch.yml', 'package.json', 'README.md', 'README.en.md', 'AGENTS.md', 'CHANGELOG.md',
  ];
  for (const file of shipped) {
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
  assert(existsSync(join(root, '.github/workflows/ci.yml')), 'CI workflow missing');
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
