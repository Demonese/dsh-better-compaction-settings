# 开发与发布

[返回 README](../README.md) · [架构说明](architecture.md) · [配置指南](configuration.md)

## 环境

- Node.js `>=22`（CI 使用 24），npm。零运行依赖、零构建步骤，源码即发布产物。
- 宿主兼容声明 `>=0.2.2-rc.1 <1.0.0-0`。离线测试**不需要**安装 DSH。

## 命令

```bash
npm test          # node --test test/*.test.mjs
npm run check     # 静态门禁
npm run pack:release
```

`npm test` 使用 `node:test`，每个套件在独立进程中以临时 `DSH_BETTER_COMPACTION_SETTINGS_FILE` 运行，不触碰真实 `$DSH_HOME`。

`npm run check` 覆盖：

1. `lib/*.js` 语法；
2. `package.json` 的 `main` / `exports` / `files` / `dsh` 声明与实际文件一致；
3. `locale/zh.json` 与 `locale/en.json` 的 `meta` 键一致；
4. `lib/client.js` 的 zh/en 字典键一致，且所有 `t('key')` 都有对应词条；client half 不得 `require` 任何 Harness Client 包；
5. `cordis.patch.yml` 保持增量形态（含 `insert` 与 gate 依赖，**不含 `config:` 块**，不改写官方后端行）；
6. 所有 Markdown 相对链接可达；
7. `package.json` 版本与 `CHANGELOG.md` 一致；
8. 发布文件无私钥 / 令牌模式。

第 5 条是本项目的核心约束门禁：它防止有人图省事把 preset 配置抄进 patch。

## 目录

```
lib/                      运行源码（宿主 + 浏览器 half）
locale/                   插件描述 i18n
cordis.patch.yml          插件组合包入口（仅 insert + inject）
scripts/check.mjs         静态门禁
test/                     node:test 离线回归
docs/                     架构、配置、开发文档
.github/workflows/ci.yml  Linux / Windows CI
```

## 测试约定

- 纯函数（`policy-schema.js`、`config-inject.js`）直接单测，覆盖边界与拒绝路径。
- `policy-store.js` 用临时目录 + `DSH_BETTER_COMPACTION_SETTINGS_FILE`，覆盖原子写、权限、revision 冲突、损坏文件。
- `rpc.js` 的 `handlePolicyRpc()` 用假 deps 测 dispatch；`servePolicyRpc()` 用假的 request/response 测方法、同源、body 上限与错误码。
- `index.js` 用假 ctx 测 `internal/config` 注册、`gate` 提供、路由注册与 `reloadEngines()` 的 `noSave` 重载。
- 不写模型调用、不写真实 `$DSH_HOME`、不依赖网络。

## 改代码时

- 任何 `lib/*.js` 改动都要同步测试，并跑 `npm test && npm run check`。
- 字段形状或校验规则变更要同步 `lib/policy-schema.js`、`lib/client.js` 字典与 `docs/configuration.md`，并核对宿主 `packages/compaction/compaction-basic/src/config.ts` 的当前规则。
- 新增 UI 文案必须同时加进 `dictionaries.zh` / `dictionaries.en`（键集合必须一致）。
- 宿主 API 一律可选调用 + 降级告警，不能因为某个服务缺席让插件加载失败。
- `internal/config` 监听器必须先 `next()` 再改写，且不得写 `fiber.config`。

完整约定见 [AGENTS.md](../AGENTS.md)。

## 发布顺序

1. 改 `package.json` 版本与 `CHANGELOG.md`（`npm run check` 会核对两者）。
2. `npm test && npm run check`。
3. `npm run pack:release` 生成 `dist/dsh-better-compaction-settings-<version>.tgz`，按 `package.json.files` 白名单打包。
4. 提交并打 `v<version>` 标签；CI 在 Linux / Windows 上跑同样的门禁。

也可手动安装本地包验证：

```bash
dsh plugin --profile web add /absolute/path/dsh-better-compaction-settings-0.1.1.tgz
```
