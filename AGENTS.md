# AGENTS.md

本文件是本项目的工程约定。修改任何文件前先读它，再读 [docs/architecture.md](docs/architecture.md)。

## 项目是什么

`dsh-better-compaction-settings` 是 DeepSeek Harness 的**外部插件**，在设置页提供「按 provider/model 精确覆盖官方压缩后端 `dsh-compaction-basic` 的策略参数」的能力。它**不替换压缩引擎**，只在加载期把 `modelPolicies` 与全局默认策略注入官方后端的构造配置。

## 硬性不变量（违反即视为 bug）

1. **绝不写宿主配置**：不修改、不生成 `cordis.patch.yml` 之外的任何 patch / preset / profile 文件；不改 `fiber.config`；不使用 `ctx.configEditor` / `ctx.settings` 的写接口。插件自带 `cordis.patch.yml` 只允许 `insert` 一行和 preset 的 `inject` 依赖行，不得复制 preset 的 `config` 块。
2. **配置只存在插件自有文件**：`<DSH_HOME>/storages/dsh-better-compaction-settings/policies.json`；`DSH_BETTER_COMPACTION_SETTINGS_FILE` 可覆盖路径（供测试与特殊部署）。
3. **注入值必须通过官方后端校验**：`lib/policy-schema.js` 复刻 `@deepseek-ai/dsh-compaction-basic` 的 `BasicCompactionConfig` / `resolveCompactSpec` 约束。任何字段形状变更须同步 upstream 规则与测试，不能用 try/catch 吞掉 `resolveConfig()` 的失败。
4. **`compaction/*` 与会话日志不由本插件触碰**：本插件不产生 session event、不改 surface、不做 `surfaceOp: replace`。
5. **重写是内存态、幂等的**：`internal/config` waterfall 只改返回值，不写回 raw config，重复解析不得累积覆盖。
6. **热生效但不丢数据**：保存成功后用 `fiber.update(raw, true)`（`noSave`）重新解析已挂载引擎；写盘已经完成，重启失败只告警，绝不回滚文件。
7. **卸载即无残留**：停用/卸载插件后，官方后端回到 preset 声明的配置；插件自有 JSON 文件保留（用户数据，不自动删除）。

## 目录

```
lib/
  index.js            宿主入口：internal/config 注入器、webServer 路由、引擎重载
  config-inject.js    配置树改写（纯函数，可单测）
  policy-schema.js    校验与预算算术（纯函数，零宿主依赖）
  policy-store.js     自有 JSON 文件的原子读写与 revision
  rpc.js              HTTP RPC 协议与安全边界
  client.js           浏览器 half：settings.section 表单
locale/               插件描述 i18n（zh/en）
cordis.patch.yml      插件组合包入口（仅 insert + inject 行）
scripts/check.mjs     静态门禁
test/                 node:test 离线回归
docs/                 架构、配置、开发文档
```

## 编码约定

- **原生 JavaScript ES modules，零运行依赖**。`package.json` 只有 `type: module` 与 `exports`；`lib/*.js` 之间用相对路径 `./x.js` 导入（含扩展名）。不引入 TypeScript、构建步骤或打包产物。
- **client half 只允许 `require('react')`**。引用任何 Harness Client 包会在该包不可用时让整个设置面板白屏。所有注册走 `ctx.effect` / `ctx.slots.inject`；所有文案走 `ctx.locale.register(NS, dictionaries)` + `ctx.locale.bind(NS)`，字典放在 `lib/client.js` 顶部且 zh/en 键必须一一对应。
- **宿主 API 一律 duck typing + 降级**：`ctx.on`、`ctx.inject`、`ctx.reflect?.provide`、`host.webServer.register` 都可能在不同 DSH 版本缺席；用可选调用包裹并在 `logger.warn` 中说明降级，不要 throw 导致插件加载失败。
- **瀑布监听必须 `next()`**：`internal/config` 是 waterfall，先取 `const resolved = next()` 再改写并返回；不调用 `next()` 会否决内建 schema 校验。
- **同步原子写**：`writeFileSync(..., { mode: 0o600, flag: 'wx' })` + `renameSync`，Windows 下按 `RENAME_DELAYS_MS` 重试 `EPERM/EACCES/EBUSY`。目录 `0o700`。
- **错误带稳定 code**：`PolicyValidationError` / `PolicyStoreError` 的 `code` 会出现在 RPC 响应与 UI 文案里，不要随意改名。
- **不记录秘密**：配置文件不含凭据；`check.mjs` 会扫描发布文件中的私钥/令牌模式。

## 与宿主的版本契约

- `engines.dsh`: `>=0.2.2-rc.1 <1.0.0-0`，`engines.node`: `>=22`。
- 依赖的宿主能力：`internal/config` (global waterfall)、`ctx.fiber` / `Fiber.update(config, noSave)`、`webServer.register({ kind:'exact', auth, handler })`、`window.__ModuleLoader__.load`、slots `settings.section` / `plugins.detail.section`、`ctx.locale`。
- `GATE_SERVICE = 'betterCompactionSettingsGate'`：加载顺序屏障，见 `cordis.patch.yml` 注释与 docs/architecture.md。改名必须同步 patch 文件。

## 门禁

```bash
npm test        # node --test test/*.test.mjs，离线，不调用模型、不需要 DSH 安装
npm run check   # 语法、入口、i18n 键、文档链接、版本一致性、敏感信息
```

新增/修改任何 `lib/*.js` 后必须同时更新对应测试。`npm run check` 与 `npm test` 都必须在提交前通过；CI 在 Node 24 / ubuntu + windows 上跑同样两条命令。

## 提交与发布

- 提交信息用 Conventional Commits（`feat:` / `fix:` / `docs:` / `chore:`）。
- 发版顺序：改 `package.json` 版本 → 更新 `CHANGELOG.md` → `npm test && npm run check` → `npm run pack:release` → 打 `v<version>` 标签。
- 不把 `dist/`、`.local/`、`node_modules/`、用户配置文件提交进仓库。

## 禁止

- 禁止为了让配置生效而改写 harness 仓库的 `packages/bundle/*/cordis.patch.yml` 或任何 preset。
- 禁止包装 `ctx.compaction` 服务或替换 `BasicCompactionEngine`（本项目只做配置注入）。
- 禁止把 GUI 状态同步进 `ctx.settings` / `configForms`：`compaction-basic` 的 `static Config` 没有 `.volatile()` 字段，它不会出现在宿主 Settings 表单里。
