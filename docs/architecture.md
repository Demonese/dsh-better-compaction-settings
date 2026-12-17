# 架构说明

[返回 README](../README.md) · [配置指南](configuration.md) · [开发与发布](development.md)

## 问题

官方压缩后端 `@deepseek-ai/dsh-compaction-basic` 的策略来自 Cordis 组合配置：

```yaml
- id: compaction
  name: cordis:group
  isolate: { compaction: true, toolResultPruner: true }
  config:
    - id: compaction-basic
      name: '@deepseek-ai/dsh-compaction-basic'
      config:
        modelPolicies:
          - provider: deepseek-official
            model: deepseek-v4-flash
            thresholdRatio: 0.7
```

这一行位于 agent preset 的 `config.plugins` 内部。profile / bundle 的 patch 层只按**顶层 id** 匹配，进不到 preset 内部；而 patch 的 `config` 是**整块替换**语义（见宿主 `docs/.../2026-09-19-profile-owned-live-configuration.md`）。因此想改一个 `modelPolicies`，只能把整个 preset 配置抄一遍——既脆弱又会在 preset 升级时冲突。

另外 `BasicCompactionEngine` 的 `static Config` 没有任何 `.volatile()` 字段，所以它**不会出现在宿主 Settings 表单里**；`ctx.settings` / `configForms` 那条「热改配置」链路对它不可用。

## 两个插件

同一仓库内有两个可独立 `npm pack` 的插件包，根 `package.json` 只是私有 workspace 容器：

- `server/`（`dsh-better-compaction-settings`）：host half，拥有 `policies.json`、RPC 路由、`internal/config` 注入与引擎自发现重载；**不声明 `dsh.client`、不导出 `./client`**。
- `client/`（`dsh-better-compaction-settings-client`）：browser half，只有 `lib/client.js` 与 `index.js`（`export function apply() {}` 的空壳 host companion，供 Loader import）。它必须有一个 Loader entry 才能被 client-modules 扫描到，因此 `client/cordis.patch.yml` 只 `insert` 一行 `name: dsh-better-compaction-settings-client`。

依赖分三层表达，互不混用：

| 依赖 | 声明位置 | 作用 |
| --- | --- | --- |
| Harness Client 包 | `client/package.json` 的 `dsh.client.inject`（包名边） | boot graph 的 factory arrival 顺序，保证官方控件/服务先就绪 |
| 服务端插件 | `client/package.json` 的 `peerDependencies` | 安装与版本兼容准入 |
| 运行期配置 | `client/lib/client.js` 的 `/plugins/dsh-better-compaction-settings/rpc` | 设置页只通过服务端插件的 RPC 读写 |

`@deepseek-ai/dsh-client-ui-primitives` 等属于宿主 `PLATFORM_MODULES` baseline，客户端 bundle 可直接 `require('<pkg>/client')`，无需 `external` / `inject` / `peerDependencies` 额外声明；`dsh.client.inject` 里列出它们是信息性的包名边，用于确保顺序与依赖可见。

## 方案

插件走三条独立的通道，全部不改宿主拥有的文件：

| 通道 | 实现 | 时机 |
| --- | --- | --- |
| 配置注入 | `internal/config` 全局 waterfall | 每个 fiber 解析配置时 |
| 引擎自发现 | `internal/plugin` / `internal/status` + registry 枚举 | 引擎挂载时、插件加载时 |
| 配置读写 | 自有 `policies.json` + 一个 `webServer` 精确路由 | 设置页交互时 |
| 热生效 | `Fiber.update(raw, true)` 重新解析已挂载引擎 | 保存成功后、自发现补偿时 |

```
设置页 (client/lib/client.js)
   │ POST /plugins/dsh-better-compaction-settings/rpc
   ▼
server/lib/rpc.js ── describe / replace / preview ──> server/lib/policy-store.js ──> policies.json
                                                     │
                                                     │ 写盘成功
                                                     ▼
server/lib/index.js reloadEngines() ──> fiber.update({...raw, ...injected}, true)
                                       │
                                       ▼
                     internal/config waterfall (server/lib/config-inject.js)
                                       │
                                       ▼
              compaction-basic 行的 config.modelPolicies → BasicCompactionEngine
```

### 1. 加载期注入

`ctx.on('internal/config', (fiber, next) => ..., { global: true })`。宿主在 `Fiber.resolveConfig()` 里以 `fiber` 为第一参数、以 `() => config` 为 innermost `next` 分发这个 waterfall；内建监听器在外层做 `runtime.Config` 的 schema 校验。本插件先 `next()` 拿到已校验的配置树，再交给 `injectPolicyIntoConfig()`：

- 识别行树的三种形状：数组、`{ plugins: [...] }`、`{ config: { plugins: [...] } }`；
- 递归遍历每行的 `config`（含裸数组），用 `name === '@deepseek-ai/dsh-compaction-basic'` 或 `id === 'compaction-basic'` 精确匹配；
- 把 `defaults` 与 `modelPolicies` 合并进该行的 `config`，其余键（`auto` 等）保留；
- **只改返回值**，不写 `fiber.config`，也不写任何 patch 文件，所以重复解析不累积。

**引擎 fiber 自身路径**：部分 profile（如 `headless`）把官方后端挂成顶层 host 行而非 preset 行树，Loader 直接把 `row.config` 交给 fiber，且该行常无 `config` 键、`next()` 返回 `undefined`，树注入看不到它。监听在识别到当前 fiber 就是官方引擎（`runtime.name` / `runtime.callback.name` / entry name 精确匹配）、且树注入未命中时，把 `undefined` 视作空配置，将 `defaults` 与 `modelPolicies` 合并进该 fiber 自己的 waterfall 返回值。两条路径都只改返回值；web 下同时发生，后者是前者的幂等覆盖。

注入值最终会经过官方 `resolveConfig()` 的二次校验，因此 `server/lib/policy-schema.js` 完整复刻了那套约束（白名单、比例范围、整数、互斥、成对、去重、`retainRatio < thresholdRatio`）。非法配置会让插件加载失败并给出明确错误，而不是静默生效。真实宿主上的验证方式与结果见 [宿主验证](verification.md)。

### 2. 引擎自发现补偿

`internal/config` 是加载期 hook，宿主用 `Promise.all` 并行创建 preset 行，时序不定——某 preset 的 `compaction-basic` 完全可能在本插件监听器注册**之前**就完成首次解析，那一轮注入就被错过。插件不靠加载顺序屏障，而是靠**事后补偿**覆盖所有时序，且不需要任何 preset 声明依赖：

- **增量发现**：监听 `internal/plugin`（每个 fiber 创建时）与 `internal/status`（fiber 状态跃迁时），两者都以 `{ global: true }` 注册，因此能观察到 preset 隔离作用域内的引擎 fiber；
- **全量兜底**：`apply()` 时遍历 `ctx.registry.values() → runtime.fibers`，识别所有此刻已挂载的引擎——覆盖"插件比引擎晚加载"的情况。`internal/plugin` 事件则覆盖相反时序；
- **补偿动作**：对识别到的引擎 fiber 调用 `fiber.update({ ...raw, ...injected }, true)`。`update()` 内部会重新执行 `resolveConfig`（即重跑 `internal/config` 瀑布），`noSave=true` 抑制 `internal/commit`、不写 patch 文件；
- **防自激**：`WeakSet` 记录已安排的 fiber，`update → restart → internal/status` 的回环不会重复补偿；fiber `uid === null`（已释放）或无 `update` 方法时跳过。

识别仍复用 `isBasicEngineFiber()`（`runtime.name` / `runtime.callback.name` / entry name 精确匹配 `compaction-basic`），与树注入同一套引擎身份。registry 枚举、事件监听、`update` 都是 duck typing 调用，宿主版本缺席时告警降级——最坏情况退回纯加载期注入，不影响插件加载。`scripts/check.mjs` 的门禁确保服务端 patch 只有一行 `insert`、不含 `config:` 块、也不含任何 preset 的 `inject` 依赖行。

### 3. 配置存储

`<DSH_HOME>/storages/dsh-better-compaction-settings/policies.json`（可由 `DSH_BETTER_COMPACTION_SETTINGS_FILE` 覆盖）。写入是「临时文件 + `rename`」的原子替换，文件 `0o600`、目录 `0o700`，Windows 下按延迟序列重试 `EPERM/EACCES/EBUSY`。`revision` 单调递增，设置页提交时带 `expectedRevision`，不匹配返回 `conflict`。

读取发生在每个注入与 RPC 边界，所以外部编辑文件后无需重启即可被下一次压缩决策采用。

### 4. RPC 与安全

外部插件无法扩展宿主生成的 Typert remote manifest，因此用一个 `webServer.register({ kind: 'exact', path, auth: 'required' })` 路由承载小型 JSON 协议：

- `describe` → 当前文档 + 路径 + 修订号；
- `replace` → 校验、写盘、重载引擎，返回最新 describe 与重载结果；
- `preview` → 用 `resolveEffectivePolicy` + `resolveCompactSpec` 算出阈值/保留预算。

边界：仅 POST、`application/json`、64 KB body 上限；拒绝 `sec-fetch-site: cross-site/cross-origin` 与不匹配 `Origin`；宿主传入 peer 时要求 `principal.kind === 'owner'`；外层 `auth: 'required'` 由宿主 `webserver/authorize` 把关。

### 5. 客户端样式来源

设置页遵循「官方控件 → 官方 style token → 自定义样式」的优先级：

1. `require('@deepseek-ai/dsh-client-ui-primitives/client')` 取官方 `SettingsForm`、`SettingsValueField`、`Button`、`Input`。`SettingsForm` 提供官方 footer 保存按钮；本页把 staged 状态适配成官方 `SettingsFormShell`（`available` / `writable` / `dirty` / `invalid` / `saving` / `failed`），`dirty` 由 `wireOf(form)` 与 `wireOf(formFrom(describe))` 比较得到，`invalid` 复用 `validateStaged` 的字段规则。暂存状态在组件本地，故 `onDiscard` 为空实现，卸载即丢弃且不额外发 RPC。
2. 官方未导出分组 `<select>` 与页面卡片容器，故按 `GeneralSection.module.css`、`fields.module.css`、`ConfigField.module.css` 的 `--dsw-*` 值复刻：`--dsw-alias-settings-card-fill/-stroke`、`--dsw-radius-xl`、`--dsw-alias-border-l2/-l4`、`--dsw-alias-bg-layer-3`、`--dsw-alias-label-*`、`--dsw-radius-md` 等。宿主的 `.options` 出口已有 padding，页面不叠加自己的 padding / max-width。
3. 仅 flex / gap 几何为本页布局规则；无硬编码颜色、无自定义调色板。`scripts/check.mjs` 有对应门禁。

探针用 `isComponent()` 而非 `typeof === 'function'`：`Button` / `Input` 是 React `forwardRef` 对象。`globalThis.__BCS_STYLE_SOURCE__` 记录 `stock:<spec>` 或 `token:<reasons>`，宿主验证可直接确认官方控件是否生效。旧宿主不提供官方 primitives 时，`loadOfficial()` 捕获并告警，回退到同一套 token 实现的等价控件（`tokenControls()`），不产生白屏。

### 6. 设置导航中的位置

`settings.section` 是 `kind: 'list'` 的 slot，官方设置外壳（`ui-settings-general/src/client/index.ts`）把每个注册项投影成 `{ id, order: options.order ?? 0, label }`，再 `.sort((a, b) => a.order - b.order)` 升序渲染左侧导航；与安装顺序、加载顺序、字母序均无关。当前官方刻度：account `-10`（登录后才有）、general `0`、models `10`、agent-presets `20`、remote-connection `25`。

本页注册 `order: 15`，落在「模型」与「Agent 预设」之间；刻意不与任何官方刻度同值，避免同值时退化为依赖 `entries()` 装配顺序。`plugins.detail.section` 的 `order: 10` 属于插件详情页自己的列表，与设置导航无关。`scripts/check.mjs` 的「settings nav order follows the stock scale」门禁与一条冒烟测试锁定该值。

导航图标走 `settings.section.icon`（`inline: true` 的 list slot）：注册项 `id` 必须等于目标 section id，组件收到 `{ size, active }`，壳层负责按钮与 `aria`、渲染 `<span data-slot>` 包裹。本页注册官方 `IconCompactOutlineMedium`——即官方 `/compact` 命令（`ui-commands/src/client/presentation.ts` 的 `hostFace('compact', ...)`）所用的同一 glyph，仅转发 `size`，`active` 由壳层按钮颜色体现，不自绘 SVG、不注入 CSS。图标组件只在 `loadOfficial()` 拿到官方 primitives 时才存在；旧宿主走 `tokenControls()` 时 `StockIcon` 为 `null`，**不注册**图标，壳层自然回退默认齿轮。「settings nav icon uses the stock /compact glyph」门禁与一条冒烟测试守护该分支。

### 7. 保存后的热生效

官方后端在构造时执行 `this.config = resolveConfig(config)` 并 `deepFreeze`，运行期没有配置提供者 seam。因此保存成功后，插件对在 `internal/config` 期间识别到的 basic 引擎 fiber 调用：

```js
fiber.update({ ...fiber.config, ...injected }, true);
```

`noSave: true` 抑制 `internal/commit`（不写 patch 文件）；`update` 会重新走 `resolveConfig` → schema 校验 → `internal/update` waterfall → `restart()`。因为传入的是刚从 store 读出的最新值，无需重启 preset 行。

代价：`ctx.compaction` 会短暂注销，`command-compact`（`inject: ['compaction']`）随之重载；Session 与 append-only 日志完全不受影响。若宿主版本不提供 `internal/config` 或 `Fiber.update`，`reloadEngines()` 返回 `restarted: 0`，UI 提示重启 DSH，但**已写盘的配置不回滚**。

## 不变量

- `compaction/*` 会话事件、`surfaceOp: replace`、系统头重建等全部仍由官方后端负责，本插件一行都不碰。
- 「模型可见 ⟺ 已记录」不受影响：本插件只改传给后端的策略数值。
- 卸载插件 = 移除 waterfall 与路由 = 官方后端回到 preset 声明的配置；`policies.json` 作为用户数据保留。

## 与宿主版本的关系

依赖 `internal/config`（global waterfall）、`Fiber.update(config, noSave)`、`webServer.register`、`window.__ModuleLoader__.load`、slots `settings.section` / `plugins.detail.section`、`ctx.locale`。所有调用都做 duck typing 与降级告警。若宿主未来为 `compaction-basic` 增加 `.volatile()` 配置或正式的策略提供者 seam，本项目可以退化为该 seam 的一个消费者，届时删除注入器即可。
