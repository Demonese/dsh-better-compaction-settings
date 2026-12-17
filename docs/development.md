# 开发与发布

[返回 README](../README.md) · [架构说明](architecture.md) · [配置指南](configuration.md)

## 环境

- Node.js `^24.22.3 || >=26.13.1`（与 DSH 0.3 一致），npm。零运行依赖、零构建步骤，源码即发布产物。
- 宿主兼容声明 `>=0.2.2-rc.1 <1.0.0-0`。离线测试**不需要**安装 DSH。

## 命令

```bash
npm test          # node --test test/*.test.mjs
npm run check     # 静态门禁
npm run pack:release
```

`npm test` 使用 `node:test`，每个套件在独立进程中以临时 `DSH_BETTER_COMPACTION_SETTINGS_FILE` 运行，不触碰真实 `$DSH_HOME`。

`npm run check` 覆盖：

1. `server/lib/*.js` 与 `client/lib/*.js` 语法，以及 `client/index.js`；
2. 两个包 `package.json` 的 `main` / `exports` / `files` / `dsh` 声明与实际文件一致；服务端不得声明 `dsh.client` 或导出 `./client`；
3. 两个包各自 `locale/zh.json` 与 `locale/en.json` 的 `meta` 键一致；
4. `client/lib/client.js` 的 zh/en 字典键一致、所有 `t('key')` 有词条；`require()` 只允许 `react` 与 `dsh.client.inject` 中声明的 Harness Client 包；
5. 两个 `cordis.patch.yml` 都保持增量形态（服务端、客户端都只 `insert` 一行；**不含 `config:` 块**，不含 preset `inject` 依赖，不改写官方后端行）；
6. 客户端插件依赖声明：`dsh.client.inject` 含 Harness Client 包、`peerDependencies` 含服务端插件、bundle id 与包名一致、RPC 指向服务端路由；
7. 所有 Markdown 相对链接可达；
8. 根 / `server` / `client` 三份版本一致且与 `CHANGELOG.md` 相符；
9. 发布文件无私钥 / 令牌模式。

第 5、6 条是双插件结构的核心约束门禁：确保 preset 配置不进 patch、两个插件保持为独立包。

## 目录

```
package.json                 私有 workspace 容器
server/                      服务端插件（可独立 npm pack）
  lib/                       host half 运行源码
  locale/                    服务端插件描述 i18n
  cordis.patch.yml           insert + preset inject 依赖
client/                      客户端插件（可独立 npm pack）
  index.js                   空壳 host companion
  lib/client.js              browser half
  locale/                    客户端插件描述 i18n
  cordis.patch.yml           只 insert 一行 Loader entry
scripts/                     静态门禁、打包、真实宿主验证
test/                        node:test 离线回归
docs/                        架构、配置、开发、验证文档
```

## 测试约定

- 纯函数（`policy-schema.js`、`config-inject.js`）直接单测，覆盖边界与拒绝路径。
- `policy-store.js` 用临时目录 + `DSH_BETTER_COMPACTION_SETTINGS_FILE`，覆盖原子写、权限、revision 冲突、损坏文件。
- `rpc.js` 的 `handlePolicyRpc()` 用假 deps 测 dispatch；`servePolicyRpc()` 用假的 request/response 测方法、同源、body 上限与错误码。
- `index.js` 用假 ctx 测 `internal/config` 注册、`internal/plugin` / `internal/status` 自发现、registry 枚举兜底、`WeakSet` 防重复、`reloadEngines()` 的 `noSave` 重载与路由注册。
- 不写模型调用、不写真实 `$DSH_HOME`、不依赖网络。

## 改代码时

- 任何 `server/lib/*.js` 或 `client/lib/client.js` 改动都要同步测试，并跑 `npm test && npm run check`。
- 字段形状或校验规则变更要同步 `server/lib/policy-schema.js`、`client/lib/client.js` 字典与 `docs/configuration.md`，并核对宿主 `packages/compaction/compaction-basic/src/config.ts` 的当前规则。
- 新增 UI 文案必须同时加进 `dictionaries.zh` / `dictionaries.en`（键集合必须一致）。
- 宿主 API 一律可选调用 + 降级告警，不能因为某个服务缺席让插件加载失败。
- `internal/config` 监听器必须先 `next()` 再改写，且不得写 `fiber.config`。

完整约定见 [AGENTS.md](../AGENTS.md)。

## 发布顺序

1. 同步改根 / `server` / `client` 三份 `package.json` 版本与 `CHANGELOG.md`（`npm run check` 会核对）。
2. `npm test && npm run check`。
3. `npm run pack:release` 生成两个 tgz：`dist/dsh-better-compaction-settings-<version>.tgz` 与 `dist/dsh-better-compaction-settings-client-<version>.tgz`，各按自己的 `files` 白名单打包。
4. 提交并打 `v<version>` 标签。

也可手动安装两个本地包验证：

```bash
dsh plugin --profile web add /absolute/path/dsh-better-compaction-settings-<version>.tgz
dsh plugin --profile web add /absolute/path/dsh-better-compaction-settings-client-<version>.tgz
```
