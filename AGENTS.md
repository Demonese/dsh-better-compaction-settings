# AGENTS.md

本文件是本项目的工程约定。修改任何文件前先读它，再读 [docs/architecture.md](docs/architecture.md)。

## 项目是什么

本项目是 DeepSeek Harness 的**外部插件**，在设置页提供「按 provider/model 精确覆盖官方压缩后端 `dsh-compaction-basic` 的策略参数」的能力。它**不替换压缩引擎**，只在加载期把 `modelPolicies` 与全局默认策略注入官方后端的构造配置。

仓库是私有 workspace 容器，内含**两个独立插件包**：

- `server/`：包名 `dsh-better-compaction-settings`，host half（配置存储、RPC、注入、引擎自发现重载）。
- `client/`：包名 `dsh-better-compaction-settings-client`，browser half（设置页、i18n）。通过 `dsh.client.inject` 声明依赖的 Harness Client 包，通过 `peerDependencies` 依赖服务端插件，运行期只访问服务端插件的 RPC 路由。

## 硬性不变量（违反即视为 bug）

1. **绝不写宿主配置**：不修改、不生成两个包自带 `cordis.patch.yml` 之外的任何 patch / preset / profile 文件；不改 `fiber.config`；不使用 `ctx.configEditor` / `ctx.settings` 的写接口。两个 `cordis.patch.yml` 都只允许 `insert` 一行（服务端挂载插件、客户端给 Loader 一个 entry），不得复制 preset 的 `config` 块，也不得声明 preset 的 `inject` 依赖行。
2. **配置只存在插件自有文件**：`<DSH_HOME>/storages/dsh-better-compaction-settings/policies.json`；`DSH_BETTER_COMPACTION_SETTINGS_FILE` 可覆盖路径（供测试与特殊部署）。
3. **注入值必须通过官方后端校验**：`server/lib/policy-schema.js` 复刻 `@deepseek-ai/dsh-compaction-basic` 的 `BasicCompactionConfig` / `resolveCompactSpec` 约束。任何字段形状变更须同步 upstream 规则与测试，不能用 try/catch 吞掉 `resolveConfig()` 的失败。
4. **`compaction/*` 与会话日志不由本插件触碰**：本插件不产生 session event、不改 surface、不做 `surfaceOp: replace`。
5. **重写是内存态、幂等的**：`internal/config` waterfall 只改返回值，不写回 raw config，重复解析不得累积覆盖。
6. **热生效但不丢数据**：保存成功后用 `fiber.update(raw, true)`（`noSave`）重新解析已挂载引擎；自发现补偿对首次解析被错过的引擎也做同样的 `update(raw, true)`，`WeakSet` 防自激。写盘已经完成，重启失败只告警，绝不回滚文件。
7. **卸载即无残留**：停用/卸载插件后，官方后端回到 preset 声明的配置；插件自有 JSON 文件保留（用户数据，不自动删除）。

## 目录

```
package.json                 私有 workspace 容器（开发/验证脚本）
server/
  package.json               服务端插件manifest（无 dsh.client、无 ./client 导出）
  cordis.patch.yml           insert 一行 + 四个 preset 的 inject 依赖
  lib/
    index.js                 宿主入口：internal/config 注入器、webServer 路由、引擎重载
    config-inject.js         配置树改写（纯函数，可单测）
    policy-schema.js         校验与预算算术（纯函数，零宿主依赖）
    policy-store.js          自有 JSON 文件的原子读写与 revision
    rpc.js                   HTTP RPC 协议与安全边界
  locale/                    服务端插件描述 i18n（zh/en）
client/
  package.json               客户端插件manifest（dsh.client.inject + peerDependencies）
  index.js                   空壳 host companion：export function apply() {}
  cordis.patch.yml           只 insert 一行，给 client-modules 扫描提供 Loader entry
  lib/client.js              浏览器 half：settings.section 表单
  locale/                    客户端插件描述 i18n（zh/en）
scripts/{check,pack,verify-host}.mjs
test/                        node:test 离线回归
docs/                        架构、配置、开发、验证文档
```

## 编码约定

- **原生 JavaScript ES modules，零运行依赖**。两个包各自 `type: module` + `exports`；`server/lib/*.js` 之间用相对路径 `./x.js` 导入（含扩展名）。不引入 TypeScript、构建步骤或打包产物。
- **样式优先级（硬约束）**：① 优先使用官方控件（`@deepseek-ai/dsh-client-ui-primitives` 等，属于 `PLATFORM_MODULES` baseline，`require('<pkg>/client')` 即可，无需 `external` 声明）；② 官方控件覆盖不到的部分回退到官方 style token（`--dsw-alias-*` / `--dsw-static-*`，定义在 `body`，随 light/dark 切换）；③ 最后才是自定义样式。新增依赖的 Harness Client 包名必须同步写进 `client/package.json` 的 `dsh.client.inject`。当前落地：`client/lib/client.js` 的 `loadOfficial()` / `TOKENS` / `styles`，由 `scripts/check.mjs` 的「官方控件优先 + 无硬编码颜色 + 无双重 padding」门禁守护，详见 [架构说明](docs/architecture.md) 的「客户端样式来源」。
- **client half 的 require 白名单**：只允许 `react` 与 `dsh.client.inject` 中声明的 Harness Client 包的 `/client` 子路径，由 `scripts/check.mjs` 校验。所有注册走 `ctx.effect` / `ctx.slots.inject`；所有文案走 `ctx.locale.register(NS, dictionaries)` + `ctx.locale.bind(NS)`，字典放在 `client/lib/client.js` 顶部且 zh/en 键必须一一对应。
- **宿主 API 一律 duck typing + 降级**：`ctx.on`、`ctx.inject`、`ctx.reflect?.provide`、`host.webServer.register` 都可能在不同 DSH 版本缺席；用可选调用包裹并在 `logger.warn` 中说明降级，不要 throw 导致插件加载失败。
- **瀑布监听必须 `next()`**：`internal/config` 是 waterfall，先取 `const resolved = next()` 再改写并返回；不调用 `next()` 会否决内建 schema 校验。
- **同步原子写**：`writeFileSync(..., { mode: 0o600, flag: 'wx' })` + `renameSync`，Windows 下按 `RENAME_DELAYS_MS` 重试 `EPERM/EACCES/EBUSY`。目录 `0o700`。
- **错误带稳定 code**：`PolicyValidationError` / `PolicyStoreError` 的 `code` 会出现在 RPC 响应与 UI 文案里，不要随意改名。
- **不记录秘密**：配置文件不含凭据；`check.mjs` 会扫描发布文件中的私钥/令牌模式。

## 与宿主的版本契约

- `engines.dsh`: `>=0.2.2-rc.1 <1.0.0-0`，`engines.node`: `^24.22.3 || >=26.13.1`（与宿主 0.3 一致；cordis 4.1.0 起 `internal/config` 用 `(fiber, next)` 签名，故 dsh 下限为 0.2.2-rc.1）。
- 依赖的宿主能力：`internal/config` (global waterfall)、`ctx.fiber` / `Fiber.update(config, noSave)`、`webServer.register({ kind:'exact', auth, handler })`、`window.__ModuleLoader__.load`、slots `settings.section` / `plugins.detail.section`、`ctx.locale`。
- 自发现依赖的宿主能力（缺席即降级告警）：`ctx.on('internal/plugin')` / `ctx.on('internal/status')`、`ctx.registry.values() → runtime.fibers`、`fiber.rawConfig`。见 docs/architecture.md「引擎自发现补偿」。

## 门禁

```bash
npm test        # node --test test/*.test.mjs，离线，不调用模型、不需要 DSH 安装
npm run check   # 语法、入口、i18n 键、文档链接、版本一致性、敏感信息
```

新增/修改任何 `lib/*.js` 后必须同时更新对应测试。`npm run check` 与 `npm test` 都必须在提交前通过。

## 提交与发布

- 提交信息用 Conventional Commits（`feat:` / `fix:` / `docs:` / `chore:`）。
- 发版顺序：同步改根 / `server` / `client` 三份 `package.json` 版本 → 更新 `CHANGELOG.md` → `npm test && npm run check` → `npm run pack:release`（产出两个 tgz）→ 打 `v<version>` 标签。
- 不把 `dist/`、`.local/`、`node_modules/`、用户配置文件提交进仓库。

## 禁止

- 禁止为了让配置生效而改写 harness 仓库的 `packages/bundle/*/cordis.patch.yml` 或任何 preset。
- 禁止包装 `ctx.compaction` 服务或替换 `BasicCompactionEngine`（本项目只做配置注入）。
- 禁止把 GUI 状态同步进 `ctx.settings` / `configForms`：`compaction-basic` 的 `static Config` 没有 `.volatile()` 字段，它不会出现在宿主 Settings 表单里。
