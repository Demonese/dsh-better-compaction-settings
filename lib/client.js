/**
 * Client half: a `settings.section` page for per-model compaction policies.
 *
 * Contract notes:
 * - Only `react` is required at startup. Requiring a Harness Client package
 *   would blank the entire settings panel when that package is unavailable.
 * - All registrations go through `ctx.effect` / `ctx.slots.inject`; no direct
 *   DOM writes outside React.
 * - Every visible string lives in `dictionaries` and is bound through
 *   `ctx.locale.bind(NS)`.
 * - The page owns no configuration state: it reads and writes through the
 *   plugin's single exact RPC route.
 */
window.__ModuleLoader__.load({
  id: 'dsh-better-compaction-settings',
  factory(require) {
    const React = require('react');
    const h = React.createElement;

    const NS = 'betterCompactionSettings';
    const RPC_PATH = '/plugins/dsh-better-compaction-settings/rpc';
    const PAGE_ID = 'better-compaction-settings';

    // Mirrors UPSTREAM_DEFAULTS in lib/policy-schema.js; `scripts/check.mjs`
    // enforces the two stay identical. Used only while a long-running host has
    // not yet picked up the describe RPC that carries the live defaults.
    const FALLBACK_UPSTREAM_DEFAULTS = Object.freeze({
      thresholdRatio: 0.8,
      headroomTokens: 65536,
      retainRatio: 0.16,
      summarizationProvider: '',
      summarizationModel: '',
      maxTokens: 65536,
      compactionRetries: 1,
      maxOverflowRetries: 1,
    });

    const TOKENS = {
      textPrimary: 'var(--dsw-alias-label-primary, inherit)',
      textSecondary: 'var(--dsw-alias-label-secondary, rgba(127,127,127,0.85))',
      error: 'var(--dsw-alias-state-error-primary, #c0392b)',
      success: 'var(--dsw-alias-state-success-primary, #1e8449)',
      accent: 'var(--dsw-alias-state-business-primary, var(--dsw-alias-button-info-fill, #2f6fed))',
      primaryBg: 'var(--dsw-alias-button-info-fill, var(--dsw-alias-state-business-primary, #2f6fed))',
      primaryFg: 'var(--dsw-alias-label-primary-foreground, #ffffff)',
      surface: 'var(--dsw-alias-bg-layer-2, rgba(127,127,127,0.08))',
      secondaryBg: 'var(--dsw-alias-bg-layer-2, transparent)',
      border: 'var(--dsw-alias-border-l1, rgba(127,127,127,0.2))',
    };

    const dictionaries = {
      zh: {
        nav: '压缩参数',
        title: '上下文压缩参数',
        intro: '按 provider/model 精确覆盖压缩策略，配置保存在插件自有文件中，不改写任何 preset 或 patch 配置。',
        loading: '读取当前配置…',
        loadError: '读取配置失败：',
        reload: '重新加载（放弃未保存修改）',
        save: '保存',
        saving: '保存中…',
        saved: '已保存。无需重启 DSH，后续压缩按新策略执行。',
        savedNoEngine: '已保存，但未检测到运行中的官方压缩引擎；重启 DSH 后生效。',
        conflict: '配置已被其它窗口修改，请点击「重新加载」后再试。',
        saveError: '保存失败：',
        globalDefaults: '全局默认策略',
        globalDefaultsHint: '留空时输入框里的灰色文字就是该字段实际生效的默认值，无需记忆。',
        modelPolicies: '按模型覆盖',
        modelPoliciesHint: '精确匹配 provider + model；未列出的模型使用上方全局默认策略。',
        noRows: '暂无按模型覆盖。',
        addRow: '添加模型覆盖',
        removeRow: '删除',
        optional: '留空 = 使用默认',
        defaultValue: '默认 {value}',
        inheritedValue: '继承 {value}',
        summarizationModel: '摘要模型',
        summarizationModelHint: '默认继承当前对话的模型来生成摘要；也可以指定其它 provider/model。',
        summarizationInherit: '默认 继承对话模型',
        summarizationCustomHint: '格式 provider/model，留空则继承对话模型。',
        modelRoute: '覆盖模型',
        modelRouteHint: '从当前可用模型中选择要精确覆盖的 provider/model。',
        modelRouteCustomHint: '格式 provider/model；选「选择模型…」可清除。',
        selectModel: '选择模型…',
        customOption: '自定义…',
        unavailableGroup: '已保存但当前不可用',
        catalogUnavailable: '模型列表不可用，可在「自定义」中手动填写 provider/model。',
        duplicateRow: 'provider/model 组合重复。',
        missingRoute: '请选择要覆盖的模型。',
        badNumber: '请填写有效的非负整数。',
        badRatio: '请填写 0 到 1 之间的数值。',
        pairRequired: 'summarizationProvider 与 summarizationModel 必须成对设置。',
        advanced: '高级字段',
        basic: '常用字段',
        previewTitle: '预算预览',
        previewHint: '按给定上下文窗口计算该策略实际生效的触发阈值与逐字保留预算。',
        contextWindow: '上下文窗口 (tokens)',
        reservedOutput: '输出预留 (tokens)',
        previewTarget: '预览目标',
        globalTarget: '全局默认',
        runPreview: '计算',
        previewResult: '触发阈值 {threshold} tok · 逐字保留 {retain} tok · 消息预算 {budget} tok',
        previewError: '预览失败：',
        configPath: '配置文件',
        revisionLabel: '修订号',
        fields: {
          thresholdRatio: { label: 'thresholdRatio', hint: '触发比例 (0, 1]' },
          headroomTokens: { label: 'headroomTokens', hint: '额外压力余量，默认 65536' },
          retainRatio: { label: 'retainRatio', hint: '逐字保留近期历史比例；与 retainTokens 互斥' },
          retainTokens: { label: 'retainTokens', hint: '逐字保留的绝对预算；与 retainRatio 互斥' },
          maxTokens: { label: 'maxTokens', hint: '摘要输出上限' },
          compactionRetries: { label: 'compactionRetries', hint: '超出阈值后的额外压缩尝试' },
          maxOverflowRetries: { label: 'maxOverflowRetries', hint: '确认溢出后的最大重试次数' },
        },
      },
      en: {
        nav: 'Compaction policy',
        title: 'Compaction policies',
        intro: 'Override compaction policy per exact provider/model. Settings live in the plugin-owned file; no preset or patch config is rewritten.',
        loading: 'Loading configuration…',
        loadError: 'Failed to load configuration: ',
        reload: 'Reload (discard unsaved changes)',
        save: 'Save',
        saving: 'Saving…',
        saved: 'Saved. No DSH restart needed; later compactions use the new policy.',
        savedNoEngine: 'Saved, but no running stock engine was detected; restart DSH to apply.',
        conflict: 'Configuration changed elsewhere. Click Reload and try again.',
        saveError: 'Save failed: ',
        globalDefaults: 'Global defaults',
        globalDefaultsHint: 'Grey placeholder text shows the value that actually applies when a field is empty.',
        modelPolicies: 'Per-model overrides',
        modelPoliciesHint: 'Exact provider + model match; unlisted models use the global defaults above.',
        noRows: 'No per-model overrides yet.',
        addRow: 'Add override',
        removeRow: 'Remove',
        optional: 'empty = use default',
        defaultValue: 'default {value}',
        inheritedValue: 'inherits {value}',
        summarizationModel: 'Summary model',
        summarizationModelHint: 'By default inherits the conversation model for summarization; you can also pick another provider/model.',
        summarizationInherit: 'default: inherits conversation model',
        summarizationCustomHint: 'Format provider/model; empty inherits the conversation model.',
        modelRoute: 'Target model',
        modelRouteHint: 'Pick the exact provider/model to override from the currently available models.',
        modelRouteCustomHint: 'Format provider/model; choose "Select a model…" to clear.',
        selectModel: 'Select a model…',
        customOption: 'Custom…',
        unavailableGroup: 'Saved but currently unavailable',
        catalogUnavailable: 'Model catalog unavailable; enter provider/model under Custom.',
        duplicateRow: 'Duplicate provider/model combination.',
        missingRoute: 'Select a model to override.',
        badNumber: 'Enter a valid non-negative integer.',
        badRatio: 'Enter a value between 0 and 1.',
        pairRequired: 'summarizationProvider and summarizationModel must be set as a pair.',
        advanced: 'Advanced fields',
        basic: 'Common fields',
        previewTitle: 'Budget preview',
        previewHint: 'Compute the effective trigger threshold and verbatim retention for a given window.',
        contextWindow: 'Context window (tokens)',
        reservedOutput: 'Output reservation (tokens)',
        previewTarget: 'Preview target',
        globalTarget: 'Global defaults',
        runPreview: 'Compute',
        previewResult: 'Threshold {threshold} tok · verbatim tail {retain} tok · message budget {budget} tok',
        previewError: 'Preview failed: ',
        configPath: 'Config file',
        revisionLabel: 'Revision',
        fields: {
          thresholdRatio: { label: 'thresholdRatio', hint: 'Pressure fraction (0, 1]' },
          headroomTokens: { label: 'headroomTokens', hint: 'Extra pressure headroom, default 65536' },
          retainRatio: { label: 'retainRatio', hint: 'Verbatim recent tail fraction; exclusive with retainTokens' },
          retainTokens: { label: 'retainTokens', hint: 'Absolute verbatim tail budget; exclusive with retainRatio' },
          maxTokens: { label: 'maxTokens', hint: 'Summary output cap' },
          compactionRetries: { label: 'compactionRetries', hint: 'Extra attempts while above threshold' },
          maxOverflowRetries: { label: 'maxOverflowRetries', hint: 'Max retries after confirmed overflow' },
        },
      },
    };

    const NUMERIC_FIELDS = Object.freeze([
      'headroomTokens', 'retainTokens', 'maxTokens', 'compactionRetries', 'maxOverflowRetries',
    ]);
    const RATIO_FIELDS = Object.freeze(['thresholdRatio', 'retainRatio']);
    const TEXT_FIELDS = Object.freeze(['summarizationProvider', 'summarizationModel']);
    const ALL_FIELDS = Object.freeze([...RATIO_FIELDS, ...NUMERIC_FIELDS, ...TEXT_FIELDS]);
    const BASIC_FIELDS = Object.freeze(['thresholdRatio', 'headroomTokens', 'retainRatio', 'retainTokens', 'maxTokens']);
    // The summary target is one exact provider/model route upstream, so the GUI
    // exposes it as ONE grouped selector instead of two coupled text inputs.
    const SUMMARIZATION_KEYS = Object.freeze(['summarizationProvider', 'summarizationModel']);
    // UI-only staged state, never sent over the wire (fieldsToWire whitelists).
    const UI_KEYS = Object.freeze(['summarizationMode', 'summarizationText']);

    const styles = {
      page: { padding: '20px 24px', color: TOKENS.textPrimary, fontFamily: 'inherit', maxWidth: '900px' },
      h1: { fontSize: '18px', fontWeight: '500', margin: '0 0 6px' },
      p: { fontSize: '13px', color: TOKENS.textSecondary, lineHeight: 1.6, margin: '0 0 16px' },
      card: { border: `1px solid ${TOKENS.border}`, borderRadius: '10px', padding: '16px', marginBottom: '16px', background: TOKENS.surface },
      cardTitle: { fontSize: '14px', fontWeight: '500', margin: '0 0 4px' },
      hint: { fontSize: '12px', color: TOKENS.textSecondary, lineHeight: 1.5, margin: '0 0 12px' },
      grid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '10px 16px' },
      label: { display: 'block', fontSize: '12px', marginBottom: '4px' },
      fieldHint: { display: 'block', fontSize: '11px', color: TOKENS.textSecondary, marginTop: '3px' },
      input: {
        width: '100%', boxSizing: 'border-box', padding: '6px 8px', fontSize: '13px',
        border: `1px solid ${TOKENS.border}`, borderRadius: '6px',
        background: 'transparent', color: TOKENS.textPrimary,
      },
      // Matches the host's "default model" selector: a filled, clickable select
      // with a chevron rather than a bare text field.
      select: {
        width: '100%', boxSizing: 'border-box', padding: '6px 8px', fontSize: '13px',
        border: `1px solid ${TOKENS.border}`, borderRadius: '6px',
        background: TOKENS.surface, color: TOKENS.textPrimary, cursor: 'pointer',
        fontFamily: 'inherit',
      },
      button: {
        padding: '7px 14px', fontSize: '13px', border: `1px solid ${TOKENS.border}`,
        borderRadius: '6px', background: TOKENS.secondaryBg, color: TOKENS.textPrimary, cursor: 'pointer',
      },
      primary: {
        padding: '7px 18px', fontSize: '13px', border: 'none', borderRadius: '6px',
        background: TOKENS.primaryBg, color: TOKENS.primaryFg, cursor: 'pointer',
      },
      row: { border: `1px solid ${TOKENS.border}`, borderRadius: '8px', padding: '12px', marginBottom: '10px' },
      rowHead: { display: 'flex', gap: '10px', alignItems: 'flex-end', flexWrap: 'wrap' },
      rowActions: { marginLeft: 'auto' },
      toolbar: { display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap', marginTop: '8px' },
      status: { fontSize: '12px', marginTop: '10px', lineHeight: 1.5 },
      meta: { fontSize: '11px', color: TOKENS.textSecondary, marginTop: '12px', wordBreak: 'break-all' },
    };

    function formatTemplate(template, vars) {
      let text = String(template ?? '');
      for (const [key, value] of Object.entries(vars ?? {})) {
        text = text.replaceAll(`{${key}}`, String(value ?? ''));
      }
      return text;
    }

    async function rpc(method, params) {
      const response = await fetch(RPC_PATH, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify(params === undefined ? { method } : { method, params }),
      });
      const text = await response.text();
      let payload = null;
      try { payload = text === '' ? null : JSON.parse(text); } catch {
        throw new Error(`host returned non-JSON (HTTP ${response.status})`);
      }
      if (payload === null || payload.ok !== true) {
        const error = new Error(payload?.error?.message ?? `HTTP ${response.status}`);
        error.code = payload?.error?.code;
        throw error;
      }
      return payload.value;
    }

    /** All form values are strings; empty means "inherit". */
    function fieldsFrom(source) {
      const out = {};
      for (const key of ALL_FIELDS) {
        const value = source?.[key];
        out[key] = value === undefined || value === null ? '' : String(value);
      }
      // A loaded document may already carry an exact summarization route; seed
      // the custom text box from it so the value is never lost.
      const seeded = out.summarizationProvider !== '' && out.summarizationModel !== ''
        ? `${out.summarizationProvider}/${out.summarizationModel}` : '';
      out.summarizationMode = String(source?.summarizationMode ?? '');
      out.summarizationText = String(source?.summarizationText ?? seeded);
      return out;
    }

    /** Convert the staged form into the exact wire shape the store validates. */
    function fieldsToWire(fields) {
      const out = {};
      for (const key of ALL_FIELDS) {
        const raw = String(fields[key] ?? '').trim();
        if (raw === '') continue;
        if (RATIO_FIELDS.includes(key) || NUMERIC_FIELDS.includes(key)) {
          out[key] = Number(raw);
        } else {
          out[key] = raw;
        }
      }
      return out;
    }

    function validateStaged(form, t) {
      const seen = new Set();
      for (const row of form.rows) {
        const provider = row.provider.trim();
        const model = row.model.trim();
        if (!provider || !model) return t('missingRoute');
        const key = `${provider}\u0000${model}`;
        if (seen.has(key)) return t('duplicateRow');
        seen.add(key);
      }
      const check = (fields) => {
        for (const key of RATIO_FIELDS) {
          const raw = String(fields[key] ?? '').trim();
          if (raw === '') continue;
          const value = Number(raw);
          if (!Number.isFinite(value) || value <= 0 || value > 1) return `${key}: ${t('badRatio')}`;
        }
        for (const key of NUMERIC_FIELDS) {
          const raw = String(fields[key] ?? '').trim();
          if (raw === '') continue;
          const value = Number(raw);
          if (!Number.isInteger(value) || value < 0 || (key === 'maxTokens' && value <= 0)) {
            return `${key}: ${t('badNumber')}`;
          }
        }
        const provider = String(fields.summarizationProvider ?? '').trim();
        const model = String(fields.summarizationModel ?? '').trim();
        if (Boolean(provider) !== Boolean(model)) return t('pairRequired');
        return null;
      };
      return check(form.defaults) || form.rows.map(row => check(row.fields)).find(Boolean) || null;
    }

    /** One row's exact target in the same shape RouteSelect consumes. */
    function rowRoute(row) {
      return {
        provider: String(row?.provider ?? '').trim(),
        model: String(row?.model ?? '').trim(),
        mode: String(row?.routeMode ?? ''),
        text: String(row?.routeText ?? ''),
      };
    }

    let nextLocalId = 1;
    function rowFrom(source = {}) {
      const provider = String(source.provider ?? '');
      const model = String(source.model ?? '');
      return {
        key: `row-${nextLocalId++}`,
        provider,
        model,
        // UI-only staged state; wireOf reads just provider/model.
        routeMode: String(source.routeMode ?? ''),
        routeText: String(source.routeText ?? (provider !== '' && model !== '' ? `${provider}/${model}` : '')),
        fields: fieldsFrom(source),
      };
    }

    function formFrom(describe) {
      return {
        revision: describe.revision ?? 0,
        defaults: fieldsFrom(describe.defaults),
        rows: (describe.modelPolicies ?? []).map(rowFrom),
      };
    }

    /**
     * The staged pair -> one exact route. `{ '', '' }` means "inherit";
     * `mode === 'custom'` keeps the single custom text box open even while the
     * user is still typing (before `provider/model` parses into a pair).
     */
    function summarizationRoute(fields) {
      return {
        provider: String(fields?.summarizationProvider ?? '').trim(),
        model: String(fields?.summarizationModel ?? '').trim(),
        mode: String(fields?.summarizationMode ?? ''),
        text: String(fields?.summarizationText ?? ''),
      };
    }

    function isInheritPair(route) {
      return route.provider === '' && route.model === '';
    }

    /** Opaque option value: never parse provider/model out of a display string. */
    function routeValue(provider, model) {
      return JSON.stringify([provider, model]);
    }

    function parseRouteValue(value) {
      try {
        const parsed = JSON.parse(value);
        if (Array.isArray(parsed) && typeof parsed[0] === 'string' && typeof parsed[1] === 'string') {
          return { provider: parsed[0], model: parsed[1] };
        }
      } catch { /* malformed option value */ }
      return null;
    }

    /** Custom entry is ONE text box in `provider/model` form. */
    function parseCustomRoute(raw) {
      const text = String(raw ?? '').trim();
      const at = text.indexOf('/');
      if (at <= 0 || at === text.length - 1) return { provider: '', model: '' };
      return { provider: text.slice(0, at).trim(), model: text.slice(at + 1).trim() };
    }

    /** Normalize the `remote.models.catalog()` RemoteResult into display groups. */
    function normalizeCatalog(result) {
      if (result?.ok !== true) {
        return { groups: [], status: 'error', error: String(result?.error?.message ?? 'catalog unavailable') };
      }
      const groups = (result.value?.groups ?? [])
        .filter(group => group && typeof group.id === 'string')
        .map(group => ({
          id: group.id,
          name: typeof group.name === 'string' && group.name.trim() ? group.name : group.id,
          models: (Array.isArray(group.models) ? group.models : [])
            .filter(model => model && typeof model.id === 'string')
            .map(model => ({
              id: model.id,
              name: typeof model.name === 'string' && model.name.trim() ? model.name : model.id,
            })),
        }))
        .filter(group => group.models.length > 0);
      return { groups, status: 'ready', error: null };
    }

    /**
     * One grouped select for an exact provider/model route. Shared by the
     * global summarization target and each per-model override row; `emptyLabel`
     * carries the context-specific meaning (inherit / choose a model).
     *
     * Options: the empty option, adapter-owned provider groups, any saved-but-
     * gone route, and "Custom" as a fallback when no catalog is available.
     * The custom text box is the ONLY input; `mode`/`text` are UI-only staged
     * state so typing partial `provider/model` text never snaps back to empty.
     */
    function RouteSelect({ route, onChange, t, catalog, emptyLabel, label, hint, customHint, statusHint }) {
      const groups = Array.isArray(catalog?.groups) ? catalog.groups : [];
      const known = new Set();
      for (const group of groups) {
        for (const model of group.models) known.add(routeValue(group.id, model.id));
      }
      const key = routeValue(route.provider, route.model);
      const isCustom = route.mode === 'custom' || (!isInheritPair(route) && !known.has(key));
      const customText = route.mode === 'custom'
        ? route.text
        : (route.provider !== '' && route.model !== '' ? `${route.provider}/${route.model}` : '');
      const isInherit = !isCustom && isInheritPair(route);
      const options = [
        h('option', { key: 'empty', value: '' }, emptyLabel),
        ...groups.map(group => h('optgroup', { key: `group:${group.id}`, label: group.name },
          group.models.map(model => {
            const optionValue = routeValue(group.id, model.id);
            return h('option', {
              key: optionValue,
              value: optionValue,
              title: `${group.name} · ${group.id}/${model.id}`,
            }, model.name);
          }))),
        !isInheritPair(route) && !known.has(key)
          ? h('optgroup', { key: 'unavailable', label: t('unavailableGroup') },
            h('option', { key, value: key }, `${route.provider}/${route.model}`))
          : null,
        h('option', { key: 'custom', value: 'custom' }, t('customOption')),
      ];
      return h('div', null,
        h('label', { style: styles.label }, label),
        h('select', {
          style: styles.select,
          value: isCustom ? 'custom' : (isInherit ? '' : key),
          onChange: (event) => {
            const value = event.target.value;
            if (value === '') onChange({ provider: '', model: '', mode: '', text: '' });
            else if (value === 'custom') onChange({
              provider: route.provider, model: route.model, mode: 'custom', text: customText,
            });
            else {
              const parsed = parseRouteValue(value);
              if (parsed !== null) onChange({ ...parsed, mode: '', text: '' });
            }
          },
        }, options),
        isCustom
          ? h('input', {
            style: { ...styles.input, marginTop: '6px' },
            value: customText,
            placeholder: emptyLabel,
            onChange: (event) => {
              const text = event.target.value;
              const parsed = parseCustomRoute(text);
              onChange({ ...parsed, mode: 'custom', text });
            },
          })
          : null,
        h('span', { style: styles.fieldHint }, isCustom ? customHint : hint),
        statusHint && !isCustom
          ? h('span', { style: styles.fieldHint }, statusHint)
          : null,
      );
    }

    function Field({ fieldKey, value, onChange, fieldMeta, placeholder }) {
      const meta = fieldMeta(fieldKey) ?? {};
      const label = meta.label ?? fieldKey;
      const hint = meta.hint ?? '';
      return h('div', null,
        h('label', { style: styles.label }, label),
        h('input', {
          style: styles.input,
          value,
          placeholder,
          onChange: event => onChange(event.target.value),
        }),
        hint ? h('span', { style: styles.fieldHint }, hint) : null,
      );
    }

    function apply(ctx) {
      let bound = null;
      let activeDictionary = dictionaries.zh;
      try {
        if (typeof ctx.locale?.register === 'function') {
          ctx.effect?.(() => ctx.locale.register(NS, dictionaries), 'better-compaction-settings: locale');
        }
        if (typeof ctx.locale?.bind === 'function') {
          bound = ctx.locale.bind(NS);
          if (bound('nav') === dictionaries.en.nav) activeDictionary = dictionaries.en;
        }
      } catch (error) {
        console.warn('[better-compaction-settings] locale unavailable:', error?.message ?? error);
      }
      const t = (key) => {
        const value = bound?.(key);
        if (typeof value === 'string' && value !== key) return value;
        return activeDictionary[key] ?? dictionaries.zh[key] ?? key;
      };
      const fieldMeta = key => activeDictionary.fields?.[key] ?? dictionaries.zh.fields[key];

      function Section() {
        const [loading, setLoading] = React.useState(true);
        const [saving, setSaving] = React.useState(false);
        const [form, setForm] = React.useState(() => formFrom({}));
        const [describe, setDescribe] = React.useState(null);
        const [status, setStatus] = React.useState(null);
        const [expanded, setExpanded] = React.useState({});
        const [preview, setPreview] = React.useState(null);
        const [previewForm, setPreviewForm] = React.useState({ contextWindow: '65536', reservedOutput: '0', target: '' });
        // Kept last so the hook order used by offline render tests stays stable.
        const [catalog, setCatalog] = React.useState({ groups: [], status: 'idle', error: null });

        const load = React.useCallback(async () => {
          setLoading(true);
          setStatus(null);
          try {
            const value = await rpc('describe');
            setDescribe(value);
            setForm(formFrom(value));
            setPreview(null);
          } catch (error) {
            setStatus({ kind: 'error', text: t('loadError') + (error?.message ?? error) });
          } finally {
            setLoading(false);
          }
        }, []);

        React.useEffect(() => { void load(); }, [load]);

        // Optional: the shared `remote.models` service is read through ctx.get
        // so the settings page never waits on (or crashes without) a service it
        // did not declare. Without a catalog the same control offers "Custom".
        const loadCatalog = React.useCallback(async () => {
          let remoteModels;
          try {
            remoteModels = typeof ctx.get === 'function' ? ctx.get('remote.models') : undefined;
          } catch { /* service gate denied the optional lookup */ }
          if (typeof remoteModels?.catalog !== 'function') {
            setCatalog({ groups: [], status: 'unavailable', error: null });
            return;
          }
          try {
            const result = await remoteModels.catalog();
            setCatalog(normalizeCatalog(result));
          } catch (error) {
            setCatalog({ groups: [], status: 'error', error: String(error?.message ?? error) });
          }
        }, []);

        React.useEffect(() => { void loadCatalog(); }, [loadCatalog]);

        const setDefaultField = (key, value) => setForm(current => ({
          ...current,
          defaults: { ...current.defaults, [key]: value },
        }));
        const setRow = (key, patch) => setForm(current => ({
          ...current,
          rows: current.rows.map(row => (row.key === key ? { ...row, ...patch } : row)),
        }));
        const setRowField = (key, fieldKey, value) => setForm(current => ({
          ...current,
          rows: current.rows.map(row => (row.key === key
            ? { ...row, fields: { ...row.fields, [fieldKey]: value } }
            : row)),
        }));
        const routePatch = route => ({
          summarizationProvider: route.provider,
          summarizationModel: route.model,
          summarizationMode: String(route.mode ?? ''),
          summarizationText: String(route.text ?? ''),
        });
        const setDefaultRoute = route => setForm(current => ({
          ...current,
          defaults: { ...current.defaults, ...routePatch(route) },
        }));
        const setRowSummarizationRoute = (key, route) => setForm(current => ({
          ...current,
          rows: current.rows.map(row => (row.key === key
            ? { ...row, fields: { ...row.fields, ...routePatch(route) } }
            : row)),
        }));
        const setRowModelRoute = (key, route) => setRow(key, {
          provider: route.provider,
          model: route.model,
          routeMode: String(route.mode ?? ''),
          routeText: String(route.text ?? ''),
        });
        const addRow = () => setForm(current => ({ ...current, rows: [...current.rows, rowFrom()] }));
        const removeRow = key => setForm(current => ({
          ...current,
          rows: current.rows.filter(row => row.key !== key),
        }));

        const wireOf = (staged) => ({
          expectedRevision: staged.revision,
          defaults: fieldsToWire(staged.defaults),
          modelPolicies: staged.rows.map(row => ({
            provider: row.provider.trim(),
            model: row.model.trim(),
            ...fieldsToWire(row.fields),
          })),
        });

        const save = async () => {
          const invalid = validateStaged(form, t);
          if (invalid) { setStatus({ kind: 'error', text: invalid }); return; }
          setSaving(true);
          setStatus(null);
          try {
            const value = await rpc('replace', wireOf(form));
            setDescribe(value);
            setForm(formFrom(value));
            const noEngine = value.reload && value.reload.restarted === 0;
            setStatus({ kind: 'ok', text: noEngine ? t('savedNoEngine') : t('saved') });
          } catch (error) {
            setStatus({
              kind: 'error',
              text: error?.code === 'conflict' ? t('conflict') : t('saveError') + (error?.message ?? error),
            });
          } finally {
            setSaving(false);
          }
        };

        const runPreview = async () => {
          setPreview(null);
          try {
            const target = form.rows.find(row => row.key === previewForm.target);
            // The host resolves `defaults` over upstream defaults, so a row
            // target is previewed as the already-merged effective policy.
            const params = {
              contextWindow: Number(previewForm.contextWindow),
              reservedCompletionTokens: Number(previewForm.reservedOutput || 0),
              defaults: {
                ...fieldsToWire(form.defaults),
                ...(target ? fieldsToWire(target.fields) : {}),
              },
              modelPolicies: [],
            };
            const value = await rpc('preview', params);
            setPreview({
              kind: 'ok',
              text: formatTemplate(t('previewResult'), {
                threshold: value.spec.thresholdTokens,
                retain: value.spec.retainTokens,
                budget: value.spec.messageBudgetTokens,
              }),
            });
          } catch (error) {
            setPreview({ kind: 'error', text: t('previewError') + (error?.message ?? error) });
          }
        };

        // Empty inputs advertise the value that will actually apply. The
        // authoritative upstream defaults come from `describe` (host side), so
        // the browser half never duplicates the constant.
        const upstream = describe?.upstreamDefaults ?? FALLBACK_UPSTREAM_DEFAULTS;
        const textOf = value => (value === undefined || value === null || value === '' ? '' : String(value));
        const upstreamPlaceholder = key => {
          const value = textOf(upstream[key]);
          return value === '' ? t('optional') : formatTemplate(t('defaultValue'), { value });
        };
        const inheritedPlaceholder = key => {
          // retainRatio and retainTokens are mutually exclusive upstream; once
          // retainTokens is set, the ratio default no longer applies.
          if (key === 'retainRatio' && textOf(form.defaults.retainTokens) !== '') return t('optional');
          const staged = textOf(form.defaults[key]);
          if (staged !== '') return formatTemplate(t('inheritedValue'), { value: staged });
          const value = textOf(upstream[key]);
          return value === '' ? t('optional') : formatTemplate(t('inheritedValue'), { value });
        };

        const globalRoute = summarizationRoute(form.defaults);
        const rowInheritLabel = globalRoute.provider !== '' && globalRoute.model !== ''
          ? formatTemplate(t('inheritedValue'), { value: `${globalRoute.provider}/${globalRoute.model}` })
          : t('summarizationInherit');

        const renderFields = (fields, onChange, onRouteChange, keys, placeholderOf, inheritLabel) => h('div', { style: styles.grid },
          keys.filter(key => !SUMMARIZATION_KEYS.includes(key)).map(key => h(Field, {
            key,
            fieldKey: key,
            value: fields[key] ?? '',
            onChange: value => onChange(key, value),
            fieldMeta,
            placeholder: placeholderOf(key),
          })),
          keys.some(key => SUMMARIZATION_KEYS.includes(key))
            ? h(RouteSelect, {
              key: 'summarizationRoute',
              fieldKey: 'summarizationRoute',
              route: summarizationRoute(fields),
              onChange: onRouteChange,
              t,
              catalog,
              emptyLabel: inheritLabel,
              label: t('summarizationModel'),
              hint: t('summarizationModelHint'),
              customHint: t('summarizationCustomHint'),
              statusHint: catalog?.status === 'error' ? t('catalogUnavailable') : '',
            })
            : null,
        );

        const renderRow = row => {
          const isExpanded = Boolean(expanded[row.key]);
          const keys = isExpanded ? ALL_FIELDS : BASIC_FIELDS;
          return h('div', { key: row.key, style: styles.row },
            h('div', { style: styles.rowHead },
              h('div', { style: { minWidth: '260px', flex: 2 } },
                h(RouteSelect, {
                  fieldKey: 'modelRoute',
                  route: rowRoute(row),
                  onChange: route => setRowModelRoute(row.key, route),
                  t,
                  catalog,
                  emptyLabel: t('selectModel'),
                  label: t('modelRoute'),
                  hint: t('modelRouteHint'),
                  customHint: t('modelRouteCustomHint'),
                  statusHint: catalog?.status === 'error' ? t('catalogUnavailable') : '',
                }),
              ),
              h('div', { style: styles.rowActions },
                h('button', {
                  style: styles.button,
                  onClick: () => setExpanded(current => ({ ...current, [row.key]: !isExpanded })),
                }, isExpanded ? t('basic') : t('advanced')),
                ' ',
                h('button', { style: styles.button, onClick: () => removeRow(row.key) }, t('removeRow')),
              ),
            ),
            h('div', { style: { marginTop: '10px' } },
              renderFields(row.fields,
                (key, value) => setRowField(row.key, key, value),
                route => setRowSummarizationRoute(row.key, route),
                keys, inheritedPlaceholder, rowInheritLabel)),
          );
        };

        return h('div', { style: styles.page },
          h('h1', { style: styles.h1 }, t('title')),
          h('p', { style: styles.p }, t('intro')),
          loading ? h('p', { style: styles.p }, t('loading')) : null,
          h('div', { style: styles.card },
            h('div', { style: styles.cardTitle }, t('globalDefaults')),
            h('p', { style: styles.hint }, t('globalDefaultsHint')),
            renderFields(form.defaults, setDefaultField, setDefaultRoute, ALL_FIELDS, upstreamPlaceholder, t('summarizationInherit')),
          ),
          h('div', { style: styles.card },
            h('div', { style: styles.cardTitle }, t('modelPolicies')),
            h('p', { style: styles.hint }, t('modelPoliciesHint')),
            form.rows.length === 0 ? h('p', { style: styles.hint }, t('noRows')) : null,
            form.rows.map(renderRow),
            h('div', { style: styles.toolbar },
              h('button', { style: styles.button, onClick: addRow }, t('addRow')),
            ),
          ),
          h('div', { style: styles.card },
            h('div', { style: styles.cardTitle }, t('previewTitle')),
            h('p', { style: styles.hint }, t('previewHint')),
            h('div', { style: styles.grid },
              h('div', null,
                h('label', { style: styles.label }, t('contextWindow')),
                h('input', {
                  style: styles.input,
                  value: previewForm.contextWindow,
                  onChange: event => setPreviewForm(current => ({ ...current, contextWindow: event.target.value })),
                }),
              ),
              h('div', null,
                h('label', { style: styles.label }, t('reservedOutput')),
                h('input', {
                  style: styles.input,
                  value: previewForm.reservedOutput,
                  onChange: event => setPreviewForm(current => ({ ...current, reservedOutput: event.target.value })),
                }),
              ),
              h('div', null,
                h('label', { style: styles.label }, t('previewTarget')),
                h('select', {
                  style: styles.select,
                  value: previewForm.target,
                  onChange: event => setPreviewForm(current => ({ ...current, target: event.target.value })),
                },
                  h('option', { value: '' }, t('globalTarget')),
                  form.rows.map(row => h('option', { key: row.key, value: row.key },
                    `${row.provider || '?'}/${row.model || '?'}`)),
                ),
              ),
            ),
            h('div', { style: styles.toolbar },
              h('button', { style: styles.button, onClick: runPreview }, t('runPreview')),
              preview ? h('span', {
                style: { ...styles.status, marginTop: 0, color: preview.kind === 'error' ? TOKENS.error : TOKENS.success },
              }, preview.text) : null,
            ),
          ),
          h('div', { style: styles.toolbar },
            h('button', { style: styles.primary, onClick: save, disabled: saving || loading }, saving ? t('saving') : t('save')),
            h('button', { style: styles.button, onClick: load }, t('reload')),
          ),
          status ? h('div', {
            style: { ...styles.status, color: status.kind === 'error' ? TOKENS.error : TOKENS.success },
            role: 'status',
          }, status.text) : null,
          describe ? h('div', { style: styles.meta },
            `${t('configPath')}: ${describe.path} · ${t('revisionLabel')}: ${describe.revision}`,
          ) : null,
        );
      }

      function PluginSection(props) {
        const subject = props?.subject;
        const pkg = subject?.pkg;
        const name = typeof pkg === 'string' ? pkg : pkg?.name;
        if (subject?.kind !== 'bundle' || name !== 'dsh-better-compaction-settings') return null;
        return h(Section);
      }

      try {
        ctx.slots.inject('settings.section', () => ctx.slots.register(
          { name: 'settings.section', id: PAGE_ID, order: 6, label: () => t('nav'), locale: NS },
          Section,
        ));
      } catch (error) {
        console.warn('[better-compaction-settings] settings.section unavailable:', error?.message ?? error);
      }
      try {
        ctx.slots.inject('plugins.detail.section', () => ctx.slots.register(
          { name: 'plugins.detail.section', id: PAGE_ID, order: 10, label: () => t('nav'), locale: NS },
          PluginSection,
        ));
      } catch (error) {
        console.warn('[better-compaction-settings] plugins.detail.section unavailable:', error?.message ?? error);
      }
    }

    const module = { exports: {} };
    module.exports.apply = apply;
    module.exports.inject = ['slots', 'locale'];
    // Pure helpers exposed for offline render/format tests; never shipped as UI.
    module.exports.__test = {
      summarizationRoute, rowRoute, routeValue, parseRouteValue, parseCustomRoute, normalizeCatalog,
      SUMMARIZATION_KEYS, UI_KEYS, ALL_FIELDS,
    };
    return module.exports;
  },
});
