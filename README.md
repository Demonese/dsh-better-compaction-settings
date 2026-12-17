<div align="center">

# 更顺手的压缩参数

**按模型定制上下文压缩参数，无需抄写整份 preset。**

[简体中文](README.md) · [English](README.en.md)

</div>

DeepSeek Harness 的官方压缩后端 `@deepseek-ai/dsh-compaction-basic` 支持按精确 `{ provider, model }` 覆盖 `thresholdRatio`、`retainRatio`、`headroomTokens` 等参数（`modelPolicies`），但它只能通过 Cordis 组合配置传入。而 patch 层的 `config` 是**整块替换**语义：为了改一个压缩参数，必须把整个 agent preset 配置抄一遍——这就是本项目要解决的问题。

本插件把这套参数放进**插件自己的配置文件**，并提供一个设置页来编辑它。加载期通过 Cordis 的 `internal/config` 全局 waterfall 把参数注入官方后端的构造配置，**不改写任何 preset、profile 或 patch 配置**。

项目由**两个独立插件**组成，同一个仓库内对等存放，需同时安装：

| 目录 | 包名 | 职责 |
| --- | --- | --- |
| `server/` | `dsh-better-compaction-settings` | host half：配置存储、RPC、`internal/config` 注入、引擎自发现重载 |
| `client/` | `dsh-better-compaction-settings-client` | browser half：设置页、i18n、模型目录交互 |

客户端插件通过 `dsh.client.inject` 声明依赖的 Harness Client 包（boot graph 保证官方控件与服务先就绪），通过 `peerDependencies` 依赖服务端插件，运行期只访问服务端插件的 RPC 路由。根 `package.json` 是私有 workspace 容器，只提供开发/验证脚本。

## 能力

- **按模型覆盖**：精确匹配 `provider + model`，未列出的模型沿用全局默认策略。
- **全局默认策略**：可覆盖官方默认值（`thresholdRatio 0.8` / `retainRatio 0.16` / `headroomTokens 65536` 等）。
- **预算预览**：给定上下文窗口与输出预留，实时算出实际生效的触发阈值与逐字保留预算。
- **保存即生效**：写盘成功后重新解析已挂载的官方引擎，无需重启 DSH；进行中的压缩仍用开始时的配置。
- **乐观并发**：配置文件带 `revision`，多窗口同时编辑会提示冲突而不是静默覆盖。
- **不接管引擎**：不替换 `ctx.compaction`，不产生 session 事件，不改 surface；卸载后官方后端原样恢复。

## 安装

要求 DeepSeek Harness `>=0.2.2-rc.1 <1.0.0-0`，Node.js `^24.22.3 || >=26.13.1`。

```bash
dsh plugin --profile web add dsh-better-compaction-settings
dsh plugin --profile web add dsh-better-compaction-settings-client
```

或在桌面端 **插件 → 添加插件** 依次添加两个插件后重启 DSH。两个 patch 都保持增量：服务端 `server/cordis.patch.yml` 只 `insert` 一行挂载自己，不修改任何 preset、也不声明加载顺序依赖；客户端 `client/cordis.patch.yml` 只 `insert` 一行，为 client-modules 扫描提供 Loader entry。注入按引擎身份匹配，因此任何挂载了官方压缩后端的 preset（包括第三方插件新增的）都会生效，无需为它改动配置。

## 使用

打开 **设置 → 压缩参数**（或插件详情页）：

1. 「全局默认策略」里填需要覆盖的字段，留空沿用官方默认；空输入框的灰色文字直接显示该字段实际生效的默认值（如 `默认 0.8`），不用查表。
2. 「按模型覆盖」里添加行，在「覆盖模型」下拉框中选择目标 provider/model（按供应商分组，也可用「自定义…」手动填写），再填要覆盖的字段；所有 9 个参数直接展示，空字段显示它将会继承的值（如 `继承 0.42`）。「摘要模型」也是同样的分组下拉框，默认项为 `默认 继承对话模型`；每行的「删除」按钮在行底部左侧。
3. 「预算预览」选目标、填上下文窗口，点「计算」查看阈值。
4. 点「保存」。成功后显示修订号；若未检测到运行中的官方引擎，会提示重启 DSH 后生效。

### 界面样式

设置页直接复用官方 Harness Client 控件（`SettingsForm`、`SettingsValueField`、`Button`、`Input`），包括官方 footer 保存按钮、「已覆盖」徽章与重置、非法值标红；官方未覆盖的分组下拉与卡片容器则按官方 `--dsw-*` style token 复刻，随 light/dark 主题切换，页面本身不叠加额外 padding。无修改时保存按钮与官方设置页一样保持禁用，暂存改动离开页面即丢弃。

字段名使用中英本地化的友好名称（如「触发阈值比例」/ `Trigger threshold ratio`）；每个字段标签旁的官方 ⓘ 按钮可展开「配置键」与取值规则，需要对照 `policies.json` 或官方文档时随时可查。行内「删除」按钮使用官方危险色 token，与官方「模型」设置页删除供应商按钮一致。设置侧栏图标使用官方 `/compact` 命令同款 `IconCompactOutlineMedium`，由 `settings.section.icon` 注册；旧宿主拿不到官方控件时回退壳层默认齿轮。

参数与官方 `BasicCompactionConfig` 完全一致：

| 字段 | 默认 | 说明 |
| --- | --- | --- |
| `thresholdRatio` | `0.8` | 触发比例，用于 `floor(min(W × ratio, W − O − headroom))` |
| `headroomTokens` | `65536` | 输出预留之外的额外压力余量 |
| `retainRatio` | `0.16` | 逐字保留近期历史占 `W − O` 的比例；与 `retainTokens` 互斥 |
| `retainTokens` | — | 逐字保留的绝对预算 |
| `summarizationProvider` / `summarizationModel` | `''` | 摘要目标，必须成对设置；留空跟随会话模型。设置页里是**一个**分组下拉框，默认项写明「默认 继承对话模型」 |
| `maxTokens` | `headroomTokens` | 摘要输出上限 |
| `compactionRetries` | `1` | 压力仍高于阈值时的额外尝试 |
| `maxOverflowRetries` | `1` | 已确认上下文溢出后的最大重试 |

## 配置文件

```
<DSH_HOME>/storages/dsh-better-compaction-settings/policies.json
```

可用 `DSH_BETTER_COMPACTION_SETTINGS_FILE` 覆盖路径。文件权限 `0o600`，目录 `0o700`，写入为临时文件 + 原子 rename。

```json
{
  "version": 1,
  "revision": 3,
  "defaults": { "thresholdRatio": 0.75 },
  "modelPolicies": [
    {
      "provider": "deepseek-official",
      "model": "deepseek-v4-flash",
      "thresholdRatio": 0.7,
      "headroomTokens": 4096,
      "maxTokens": 4096,
      "retainTokens": 2048
    }
  ],
  "updatedAt": "2026-12-17T12:00:00.000Z"
}
```

`revision` 由插件维护；手改文件后下一次读取即生效（注入与 RPC 都在边界重新读盘），但请保持 JSON 合法与字段约束，否则插件会告警并回落到 preset 配置。

## 工作原理（简述）

```
设置页 ──POST /plugins/dsh-better-compaction-settings/rpc──> 写 policies.json
                                                            │
                                                            └─> fiber.update(raw, true)
                                                                  └─> internal/config waterfall
                                                                        └─> compaction-basic 行的 config.modelPolicies
```

`internal/config` 是全局 waterfall：每个 fiber 解析配置时都会触发，插件按引擎身份（`compaction-basic`）识别并注入，只改返回值、不改 `fiber.config`，所以重复解析不会累积。由于宿主并行创建 preset 行、时序不定，插件还会通过 `internal/plugin` / `internal/status` 事件和 registry 枚举发现已挂载的引擎，对其调用 `update(raw, true)` 重新解析——即使某引擎比插件先解析，也能补齐注入，且无需该 preset 声明任何依赖。详见 [架构说明](docs/architecture.md)。

## 已知限制

- 只影响官方 `dsh-compaction-basic`；第三方压缩引擎或替换 `ctx.compaction` 的插件不受本插件控制。
- 每次保存会让已挂载的官方引擎重新构造一次，`ctx.compaction` 与 `/compact` 命令会短暂重载；会话与日志不受影响。
- 若宿主版本不提供 `internal/config` 或 `Fiber.update`，注入/热生效会降级并告警，此时需重启 DSH。
- 计量仍是官方 `tokenMeter` 的启发式估算；本插件只改策略参数，不改计量方式。

## 开发

```bash
npm test        # 离线回归，不需要 DSH 安装
npm run check   # 语法、入口、i18n、文档链接、版本一致性、敏感信息
npm run verify:host -- --dsh /path/to/@deepseek-ai/dsh/lib/bin.js --headless
npm run pack:release   # 生成两个 tgz：server 与 client
```

`verify:host` 会对真实 DSH 宿主启动一次集成验证（含无需密钥的本地 mock LLM 对话），步骤与结果见 [宿主验证](docs/verification.md)。

约定见 [AGENTS.md](AGENTS.md)、[配置指南](docs/configuration.md)、[开发与发布](docs/development.md)。

## License

[MIT](LICENSE)
