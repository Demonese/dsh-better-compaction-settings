/**
 * Client half: a `settings.section` page for per-model compaction policies.
 *
 * Style contract (in priority order):
 * 1. Stock Harness Client controls from `@deepseek-ai/dsh-client-ui-primitives/client`
 *    (`SettingsForm`, `SettingsValueField`, `Button`, `Input`) own every control
 *    that exists in the official primitives package.
 * 2. Where no stock control is exported (grouped `<select>`, page shell and
 *    cards), the official `--dsw-*` style tokens are used, mirroring the exact
 *    values of `GeneralSection.module.css`, `fields.module.css` and
 *    `ConfigField.module.css`.
 * 3. Only layout-only flex/gap rules are authored here; no colors, radii or
 *    hardcoded control sizes.
 *
 * Contract notes:
 * - This is a separate client plugin. Its package declares Harness Client
 *   package-name dependencies through `dsh.client.inject` and a peer
 *   dependency on the server plugin, so the host orders their factories
 *   before this bundle materializes.
 * - All registrations go through `ctx.effect` / `ctx.slots.inject`; no direct
 *   DOM writes outside React.
 * - Every visible string lives in `dictionaries` and is bound through
 *   `ctx.locale.bind(NS)`.
 * - The page owns no configuration state: it reads and writes through the
 *   server plugin's single exact RPC route.
 */
window.__ModuleLoader__.load({
  id: 'dsh-better-compaction-settings-client',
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

    // Official style tokens only. The theme service resolves these in both the
    // light and dark palettes; no palette-specific values live in this bundle.
    const TOKENS = {
      textPrimary: 'var(--dsw-alias-label-primary)',
      textSecondary: 'var(--dsw-alias-label-secondary)',
      textTertiary: 'var(--dsw-alias-label-tertiary)',
      error: 'var(--dsw-alias-state-error-primary)',
      dangerHover: 'var(--dsw-alias-interactive-bg-hover-danger)',
      success: 'var(--dsw-alias-state-success-primary)',
      cardFill: 'var(--dsw-alias-settings-card-fill)',
      cardStroke: 'var(--dsw-alias-settings-card-stroke)',
      controlFill: 'var(--dsw-alias-bg-layer-3)',
      controlStroke: 'var(--dsw-alias-border-l4)',
      divider: 'var(--dsw-alias-border-l2)',
      radiusMd: 'var(--dsw-radius-md)',
      radiusXl: 'var(--dsw-radius-xl)',
      accent: 'var(--dsw-alias-state-business-primary)',
    };

    const dictionaries = {
      zh: {
        nav: '压缩参数',
        title: '上下文压缩参数',
        intro: '按 provider/model 精确覆盖压缩策略，配置保存在插件自有文件中，不改写任何 preset 或 patch 配置。',
        loading: '读取当前配置…',
        loadError: '读取配置失败：',
        unavailable: '配置暂不可用，请稍后重试。',
        readOnly: '当前配置只读。',
        saveFailed: '保存失败，请查看下方提示。',
        reload: '重新加载（放弃未保存修改）',
        save: '保存',
        saving: '保存中…',
        saved: '已保存。无需重启 DSH，后续压缩按新策略执行。',
        savedNoEngine: '已保存，但未检测到运行中的官方压缩引擎；重启 DSH 后生效。',
        conflict: '配置已被其它窗口修改，请点击「重新加载」后再试。',
        saveError: '保存失败：',
        overridden: '已覆盖',
        reset: '重置',
        invalidField: '取值无效',
        configKey: '配置键',
        fieldKeyHelp: '查看官方配置键',
        fieldRatioRule: '取值 0 到 1 之间',
        fieldIntegerRule: '非负整数',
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
        pairRequired: '摘要模型的 provider 与 model 必须成对设置。',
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
          thresholdRatio: { label: '触发阈值比例', hint: '触发比例 (0, 1]' },
          headroomTokens: { label: '压力余量 (tokens)', hint: '额外压力余量，默认 65536' },
          retainRatio: { label: '逐字保留比例', hint: '逐字保留近期历史比例；与 retainTokens 互斥' },
          retainTokens: { label: '逐字保留预算 (tokens)', hint: '逐字保留的绝对预算；与 retainRatio 互斥' },
          maxTokens: { label: '摘要输出上限 (tokens)', hint: '摘要输出上限' },
          compactionRetries: { label: '压缩重试次数', hint: '超出阈值后的额外压缩尝试' },
          maxOverflowRetries: { label: '溢出恢复重试上限', hint: '确认溢出后的最大重试次数' },
        },
      },
      en: {
        nav: 'Compaction policy',
        title: 'Compaction policies',
        intro: 'Override compaction policy per exact provider/model. Settings live in the plugin-owned file; no preset or patch config is rewritten.',
        loading: 'Loading configuration…',
        loadError: 'Failed to load configuration: ',
        unavailable: 'Settings are unavailable. Please try again.',
        readOnly: 'This configuration is read-only.',
        saveFailed: 'Save failed; see the message below.',
        reload: 'Reload (discard unsaved changes)',
        save: 'Save',
        saving: 'Saving…',
        saved: 'Saved. No DSH restart needed; later compactions use the new policy.',
        savedNoEngine: 'Saved, but no running stock engine was detected; restart DSH to apply.',
        conflict: 'Configuration changed elsewhere. Click Reload and try again.',
        saveError: 'Save failed: ',
        overridden: 'Overridden',
        reset: 'Reset',
        invalidField: 'Invalid value',
        configKey: 'Config key',
        fieldKeyHelp: 'Show stock config key',
        fieldRatioRule: 'Value between 0 and 1',
        fieldIntegerRule: 'Non-negative integer',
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
        pairRequired: 'Summary model provider and model must be set together.',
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
          thresholdRatio: { label: 'Trigger threshold ratio', hint: 'Pressure fraction (0, 1]' },
          headroomTokens: { label: 'Pressure headroom (tokens)', hint: 'Extra pressure headroom, default 65536' },
          retainRatio: { label: 'Verbatim tail ratio', hint: 'Verbatim recent tail fraction; exclusive with retainTokens' },
          retainTokens: { label: 'Verbatim tail budget (tokens)', hint: 'Absolute verbatim tail budget; exclusive with retainRatio' },
          maxTokens: { label: 'Summary output cap (tokens)', hint: 'Summary output cap' },
          compactionRetries: { label: 'Compaction retries', hint: 'Extra attempts while above threshold' },
          maxOverflowRetries: { label: 'Overflow recovery retries', hint: 'Max retries after confirmed overflow' },
        },
      },
    };

    const NUMERIC_FIELDS = Object.freeze([
      'headroomTokens', 'retainTokens', 'maxTokens', 'compactionRetries', 'maxOverflowRetries',
    ]);
    const RATIO_FIELDS = Object.freeze(['thresholdRatio', 'retainRatio']);
    const TEXT_FIELDS = Object.freeze(['summarizationProvider', 'summarizationModel']);
    const ALL_FIELDS = Object.freeze([...RATIO_FIELDS, ...NUMERIC_FIELDS, ...TEXT_FIELDS]);
    // The summary target is one exact provider/model route upstream, so the GUI
    // exposes it as ONE grouped selector instead of two coupled text inputs.
    const SUMMARIZATION_KEYS = Object.freeze(['summarizationProvider', 'summarizationModel']);
    // UI-only staged state, never sent over the wire (fieldsToWire whitelists).
    const UI_KEYS = Object.freeze(['summarizationMode', 'summarizationText']);

    /**
     * Token-only layout mirrors of the official CSS modules. The host's
     * `.options` outlet already pads the page, so no extra padding/max-width.
     * Values come from GeneralSection.module.css, fields.module.css and
     * ConfigField.module.css; only flex/gap geometry is authored here.
     */
    const styles = {
      page: {
        display: 'flex', flexDirection: 'column', gap: '28px', width: '100%',
        minWidth: 0, padding: '8px 0', color: TOKENS.textPrimary,
      },
      title: { margin: '0', fontSize: '18px', lineHeight: '28px', fontWeight: '500' },
      intro: { margin: '4px 0 0', fontSize: '12px', lineHeight: 1.6, color: TOKENS.textSecondary },
      formGroups: { display: 'flex', flexDirection: 'column', gap: '28px', minWidth: 0 },
      group: { display: 'flex', flexDirection: 'column', gap: '10px', minWidth: 0 },
      groupTitle: { margin: 0, fontSize: '13px', lineHeight: '22px', fontWeight: '500', color: TOKENS.textPrimary },
      card: {
        minWidth: 0, padding: '0 16px', border: `0.5px solid ${TOKENS.cardStroke}`,
        borderRadius: TOKENS.radiusXl, background: TOKENS.cardFill,
      },
      cardHint: { margin: 0, padding: '12px 0 0', fontSize: '12px', lineHeight: 1.5, color: TOKENS.textTertiary },
      field: { display: 'flex', flexDirection: 'column', gap: '6px', padding: '12px 0' },
      fieldHead: { display: 'flex', alignItems: 'center', gap: '8px' },
      fieldLabel: { flex: 1, minWidth: 0, fontSize: '13px', fontWeight: '500', lineHeight: 1.5, color: TOKENS.textPrimary },
      fieldHint: { margin: 0, fontSize: '12px', lineHeight: 1.5, color: TOKENS.textTertiary },
      // Mirrors the official `.input` rule (fields.module.css / ConfigField.module.css).
      control: {
        boxSizing: 'border-box', width: '100%', height: '34px', padding: '0 12px',
        border: `0.5px solid ${TOKENS.controlStroke}`, borderRadius: TOKENS.radiusMd,
        background: TOKENS.controlFill, color: TOKENS.textPrimary,
        font: 'inherit', fontSize: '13px', lineHeight: 1.5,
      },
      select: { cursor: 'pointer' },
      customInput: { marginTop: '6px' },
      row: {
        border: `0.5px solid ${TOKENS.cardStroke}`, borderRadius: TOKENS.radiusMd,
        padding: '0 12px', margin: '12px 0',
      },
      rowHead: { display: 'flex', gap: '10px', alignItems: 'flex-end', flexWrap: 'wrap' },
      rowFooter: { display: 'flex', justifyContent: 'flex-start', padding: '8px 0 12px' },
      toolbar: { display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap', padding: '12px 0 0' },
      // A toolbar closing a card needs its own bottom inset: the official
      // `.card` has no bottom padding, and official content insets itself by
      // 16px (SettingsForm.module.css .footer, CurrentVersionRow.module.css)
      // or 12px (fields.module.css .field). Mirror the 16px step so a button
      // never sits on the card border.
      cardToolbar: {
        display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap', padding: '12px 0 16px',
      },
      previewGrid: { display: 'flex', gap: '12px', flexWrap: 'wrap' },
      previewCell: { display: 'flex', flexDirection: 'column', gap: '6px', flex: '1 1 160px', minWidth: 0 },
      status: { fontSize: '12px', lineHeight: 1.5, padding: '8px 0 0' },
      meta: { fontSize: '12px', color: TOKENS.textTertiary, padding: '8px 0 0', wordBreak: 'break-all' },
    };

    /**
     * Stock Harness Client controls. The primitives package is an `immediately`
     * tier PLATFORM_MODULE, so its `/client` entry is materialized before this
     * bundle and `require` resolves synchronously. The token-only fallbacks are
     * never used on a stock host; they keep older hosts from white-screening.
     */
    // `Button` and `Input` are React forwardRef objects, not plain functions;
    // a `typeof === 'function'` probe would wrongly reject a stock host. Shared
    // by the control probe below and the section-icon registration in apply().
    const isComponent = value => value !== null
      && (typeof value === 'function' || typeof value === 'object');

    function loadOfficial() {
      // The module table keys `immediately` rows by package name, while the
      // published exports map also accepts the documented `/client` subpath.
      // Prefer the subpath, then the bare package id, and record which one won
      // so a host integration check can prove stock controls are in use.
      const specs = [
        '@deepseek-ai/dsh-client-ui-primitives/client',
        '@deepseek-ai/dsh-client-ui-primitives',
      ];
      const reasons = [];
      for (const spec of specs) {
        try {
          const primitives = require(spec);
          if (primitives && isComponent(primitives.SettingsForm)
            && isComponent(primitives.SettingsValueField)
            && isComponent(primitives.Button) && isComponent(primitives.Input)) {
            try { globalThis.__BCS_STYLE_SOURCE__ = `stock:${spec}`; } catch { /* diagnostic only */ }
            return primitives;
          }
          reasons.push(`${spec}: stock exports missing [${Object.keys(primitives ?? {}).slice(0, 12).join(',')}]`);
        } catch (error) {
          reasons.push(`${spec}: ${error?.message ?? error}`);
        }
      }
      try { globalThis.__BCS_STYLE_SOURCE__ = `token:${reasons.join(' | ')}`; } catch { /* diagnostic only */ }
      console.warn('[better-compaction-settings] stock primitives unavailable:', reasons.join(' | '));
      return tokenControls();
    }

    /** Token-only stand-ins for the four stock controls, used only on older hosts. */
    function tokenControls() {
      const button = ({ children, onClick, disabled, style }) => h('button', {
        type: 'button',
        style: {
          border: `0.5px solid ${TOKENS.controlStroke}`, borderRadius: TOKENS.radiusMd,
          background: 'transparent', color: TOKENS.textPrimary, font: 'inherit',
          fontSize: '13px', padding: '0 12px', height: '28px', cursor: 'pointer',
          // Callers may layer an official danger tint on top, exactly as the
          // stock Button atom passes `style` through to its native button.
          ...style,
        },
        onClick, disabled,
      }, children);
      const input = ({ value, placeholder, onChange, inputMode }) => h('input', {
        style: styles.control, value, placeholder, inputMode,
        onChange: event => onChange?.(event.target.value),
      });
      const valueField = (props) => h('div', { style: styles.field },
        h('div', { style: styles.fieldHead },
          h('label', { style: styles.fieldLabel, htmlFor: props.id }, props.label),
          props.overridden ? h('button', { type: 'button', onClick: props.onReset }, props.resetLabel) : null),
        h('input', {
          id: props.id, style: styles.control, value: props.text, placeholder: props.placeholder,
          disabled: props.disabled, onChange: event => props.onEdit(event.target.value),
        }),
        [props.hint, props.help?.content].filter(Boolean).join(' · ')
          ? h('p', { style: styles.fieldHint },
            [props.hint, props.help?.content].filter(Boolean).join(' · ')) : null);
      const form = ({ children, labels, state, onSave }) => h('div', null,
        ...(Array.isArray(children) ? children : [children]),
        h('div', { style: styles.toolbar },
          h('button', {
            type: 'button', disabled: !state.dirty || state.invalid || state.saving,
            onClick: onSave,
            style: {
              border: 'none', borderRadius: TOKENS.radiusMd, padding: '5px 14px',
              background: TOKENS.textPrimary, color: TOKENS.cardFill,
              font: 'inherit', fontSize: '13px', cursor: 'pointer',
            },
          }, state.saving ? labels.saving : labels.save)));
      return { Button: button, Input: input, SettingsValueField: valueField, SettingsForm: form };
    }

    const Controls = loadOfficial();
    // Same glyph the stock `/compact` command uses (ui-commands presentation).
    // Only the stock primitives object carries it; tokenControls() has no icon,
    // in which case the shell keeps its default gear instead of a drawn glyph.
    const StockIcon = isComponent(Controls.IconCompactOutlineMedium)
      ? Controls.IconCompactOutlineMedium : null;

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

    /** One field's draft validity; shared by the stock invalid state and save. */
    function invalidValue(key, fields) {
      const raw = String(fields?.[key] ?? '').trim();
      if (raw === '') return false;
      const value = Number(raw);
      if (RATIO_FIELDS.includes(key)) return !Number.isFinite(value) || value <= 0 || value > 1;
      if (NUMERIC_FIELDS.includes(key)) {
        return !Number.isInteger(value) || value < 0 || (key === 'maxTokens' && value <= 0);
      }
      return false;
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
          if (invalidValue(key, fields)) return `${key}: ${t('badRatio')}`;
        }
        for (const key of NUMERIC_FIELDS) {
          if (invalidValue(key, fields)) return `${key}: ${t('badNumber')}`;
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
     * No stock select atom is exported by the primitives package, so the
     * surrounding field chrome mirrors `fields.module.css` with official
     * tokens; the custom text box mirrors the same `.input` rule.
     */
    function RouteSelect({ route, onChange, t, catalog, emptyLabel, label, hint, customHint, statusHint, idPrefix, divider, disabled }) {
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
      const selectId = `${idPrefix}-route`;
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
      return h('div', {
        style: divider ? { ...styles.field, borderTop: `0.5px solid ${TOKENS.divider}` } : styles.field,
      },
        h('div', { style: styles.fieldHead },
          h('label', { style: styles.fieldLabel, htmlFor: selectId }, label),
        ),
        h('select', {
          id: selectId,
          style: { ...styles.control, ...styles.select },
          value: isCustom ? 'custom' : (isInherit ? '' : key),
          disabled,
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
            style: { ...styles.control, ...styles.customInput },
            value: customText,
            placeholder: emptyLabel,
            disabled,
            onChange: (event) => {
              const text = event.target.value;
              const parsed = parseCustomRoute(text);
              onChange({ ...parsed, mode: 'custom', text });
            },
          })
          : null,
        h('p', { style: styles.fieldHint }, isCustom ? customHint : hint),
        statusHint && !isCustom
          ? h('p', { style: styles.fieldHint }, statusHint)
          : null,
      );
    }

    /** One scalar field, rendered by the stock `SettingsValueField` control. */
    function Field({ fieldKey, value, onChange, fieldMeta, placeholder, t, idPrefix, disabled }) {
      const meta = fieldMeta(fieldKey) ?? {};
      const label = meta.label ?? fieldKey;
      const hint = meta.hint ?? '';
      // The stock field control owns an info button: keep the human label on
      // the surface and disclose the exact config key plus its rule on demand,
      // so users can still match the label against policies.json / the docs.
      const rule = RATIO_FIELDS.includes(fieldKey) ? t('fieldRatioRule')
        : NUMERIC_FIELDS.includes(fieldKey) ? t('fieldIntegerRule') : '';
      const keyHelp = [`${t('configKey')}: ${fieldKey}`, rule].filter(Boolean).join(' · ');
      return h(Controls.SettingsValueField, {
        id: `${idPrefix}-${fieldKey}`,
        label,
        hint,
        help: { label: t('fieldKeyHelp'), content: keyHelp },
        text: value,
        overridden: String(value ?? '').trim() !== '',
        invalid: invalidValue(fieldKey, { [fieldKey]: value }),
        overriddenLabel: t('overridden'),
        resetLabel: t('reset'),
        invalidLabel: t('invalidField'),
        disabled: Boolean(disabled),
        placeholder,
        numeric: NUMERIC_FIELDS.includes(fieldKey),
        onEdit: onChange,
        onReset: () => onChange(''),
      });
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
        const [preview, setPreview] = React.useState(null);
        // A window larger than the stock 65536 headroom leaves a pressure
        // budget, so the first Compute shows a result instead of an error.
        const [previewForm, setPreviewForm] = React.useState({ contextWindow: '131072', reservedOutput: '0', target: '' });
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

        const renderFields = (fields, onChange, onRouteChange, keys, placeholderOf, inheritLabel, idPrefix, disabled) => h('div', null,
          keys.filter(key => !SUMMARIZATION_KEYS.includes(key)).map(key => h(Field, {
            key,
            fieldKey: key,
            idPrefix,
            value: fields[key] ?? '',
            onChange: value => onChange(key, value),
            fieldMeta,
            placeholder: placeholderOf(key),
            t,
            disabled,
          })),
          keys.some(key => SUMMARIZATION_KEYS.includes(key))
            ? h(RouteSelect, {
              key: 'summarizationRoute',
              fieldKey: 'summarizationRoute',
              idPrefix: `${idPrefix}-summarization`,
              divider: true,
              route: summarizationRoute(fields),
              onChange: onRouteChange,
              t,
              catalog,
              disabled,
              emptyLabel: inheritLabel,
              label: t('summarizationModel'),
              hint: t('summarizationModelHint'),
              customHint: t('summarizationCustomHint'),
              statusHint: catalog?.status === 'error' ? t('catalogUnavailable') : '',
            })
            : null,
        );

        const group = (title, hint, children) => h('div', { style: styles.group },
          h('h3', { style: styles.groupTitle }, title),
          h('div', { style: styles.card },
            hint ? h('p', { style: styles.cardHint }, hint) : null,
            ...children),
        );

        const renderRow = row => h('div', { key: row.key, style: styles.row },
          h('div', { style: styles.rowHead },
            h('div', { style: { minWidth: '260px', flex: 2 } },
              h(RouteSelect, {
                fieldKey: 'modelRoute',
                idPrefix: row.key,
                route: rowRoute(row),
                onChange: route => setRowModelRoute(row.key, route),
                t,
                catalog,
                disabled: saving,
                emptyLabel: t('selectModel'),
                label: t('modelRoute'),
                hint: t('modelRouteHint'),
                customHint: t('modelRouteCustomHint'),
                statusHint: catalog?.status === 'error' ? t('catalogUnavailable') : '',
              }),
            ),
          ),
          renderFields(row.fields,
            (key, value) => setRowField(row.key, key, value),
            route => setRowSummarizationRoute(row.key, route),
            ALL_FIELDS, inheritedPlaceholder, rowInheritLabel, row.key, saving),
          h('div', { style: styles.rowFooter },
            h(Controls.Button, {
              variant: 'ghost', size: 'sm',
              // Mirrors the stock `.dangerButton` (ModelsSection.module.css)
              // with tokens only: the stock Button atom has no danger variant.
              // Scoping the hover token to this element makes ghost's own
              // `:hover` rule resolve to the danger hover fill, no new CSS and
              // no change to the button's size or the footer layout.
              style: {
                color: TOKENS.error,
                '--dsw-alias-interactive-bg-hover': TOKENS.dangerHover,
              },
              onClick: () => removeRow(row.key),
            }, t('removeRow')),
          ),
        );

        // `SettingsFormShell` for the stock form chrome: the footer's save
        // button disables itself until a staged edit exists and stays disabled
        // while invalid or in flight. Error detail belongs to our status line,
        // so `failed` stays false to avoid repeating the same message twice.
        const savedWire = describe === null ? null : JSON.stringify(wireOf(formFrom(describe)));
        const shell = {
          available: !loading && describe !== null,
          writable: true,
          dirty: describe !== null && JSON.stringify(wireOf(form)) !== savedWire,
          invalid: validateStaged(form, t) !== null,
          saving,
          failed: false,
        };
        const formLabels = {
          unavailable: loading ? t('loading') : t('unavailable'),
          readOnly: t('readOnly'),
          saveFailed: t('saveFailed'),
          save: t('save'),
          saving: t('saving'),
        };

        return h('div', { style: styles.page },
          h('div', null,
            h('h2', { style: styles.title }, t('title')),
            h('p', { style: styles.intro }, t('intro')),
          ),
          h(Controls.SettingsForm, {
            labels: formLabels,
            state: shell,
            onSave: save,
            // Staged edits live in this component's state, so unmounting the
            // page already discards them; no extra RPC on the way out.
            onDiscard: () => {},
          },
            h('div', { style: styles.formGroups },
              group(t('globalDefaults'), t('globalDefaultsHint'), [
                renderFields(form.defaults, setDefaultField, setDefaultRoute,
                  ALL_FIELDS, upstreamPlaceholder, t('summarizationInherit'), 'global', saving),
              ]),
              group(t('modelPolicies'), t('modelPoliciesHint'), [
                form.rows.length === 0 ? h('p', { style: styles.cardHint }, t('noRows')) : null,
                ...form.rows.map(renderRow),
                h('div', { style: styles.cardToolbar },
                  h(Controls.Button, { variant: 'outline', size: 'sm', onClick: addRow }, t('addRow')),
                ),
              ]),
              group(t('previewTitle'), t('previewHint'), [
                h('div', { style: styles.previewGrid },
                  h('div', { style: styles.previewCell },
                    h('label', { style: styles.fieldLabel }, t('contextWindow')),
                    h(Controls.Input, {
                      value: previewForm.contextWindow,
                      inputMode: 'numeric',
                      onChange: event => setPreviewForm(current => ({ ...current, contextWindow: event.target.value })),
                    }),
                  ),
                  h('div', { style: styles.previewCell },
                    h('label', { style: styles.fieldLabel }, t('reservedOutput')),
                    h(Controls.Input, {
                      value: previewForm.reservedOutput,
                      inputMode: 'numeric',
                      onChange: event => setPreviewForm(current => ({ ...current, reservedOutput: event.target.value })),
                    }),
                  ),
                  h('div', { style: styles.previewCell },
                    h('label', { style: styles.fieldLabel }, t('previewTarget')),
                    h('select', {
                      style: { ...styles.control, ...styles.select },
                      value: previewForm.target,
                      onChange: event => setPreviewForm(current => ({ ...current, target: event.target.value })),
                    },
                      h('option', { value: '' }, t('globalTarget')),
                      form.rows.map(row => h('option', { key: row.key, value: row.key },
                        `${row.provider || '?'}/${row.model || '?'}`)),
                    ),
                  ),
                ),
                h('div', { style: styles.cardToolbar },
                  h(Controls.Button, { variant: 'outline', size: 'sm', onClick: runPreview }, t('runPreview')),
                  preview ? h('span', {
                    style: { ...styles.status, padding: 0, color: preview.kind === 'error' ? TOKENS.error : TOKENS.success },
                  }, preview.text) : null,
                ),
              ]),
            ),
            h('div', { style: styles.toolbar },
              h(Controls.Button, { variant: 'outline', size: 'sm', onClick: load }, t('reload')),
            ),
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
        // The stock shell sorts settings.section entries by ascending `order`:
        // general 0, models 10, agent-presets 20, remote-connection 25.
        // 15 places this page right after Models without tying to another entry.
        ctx.slots.inject('settings.section', () => ctx.slots.register(
          { name: 'settings.section', id: PAGE_ID, order: 15, label: () => t('nav'), locale: NS },
          Section,
        ));
      } catch (error) {
        console.warn('[better-compaction-settings] settings.section unavailable:', error?.message ?? error);
      }
      if (StockIcon) {
        // Registration id must equal the target section id; the shell owns the
        // button chrome and passes { size, active } to this inline icon slot.
        const SectionIcon = ({ size }) => h(StockIcon, { size: size ?? 16 });
        try {
          ctx.slots.inject('settings.section.icon', () => ctx.slots.register(
            { name: 'settings.section.icon', id: PAGE_ID },
            SectionIcon,
          ));
        } catch (error) {
          console.warn('[better-compaction-settings] settings.section.icon unavailable:', error?.message ?? error);
        }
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
