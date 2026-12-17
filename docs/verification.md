# 宿主验证

离线测试（`npm test`）只能证明本插件自己的纯函数正确。真正决定成败的是宿主行为：Cordis 的 `internal/config` waterfall 顺序、Loader 如何把行树交给 fiber、`BasicCompactionEngine.Config` 的 Typert schema 是否保留注入值、`webServer.register` 的鉴权与 client roster。本文记录当前的验证方式、结果与限制，并提供可复现脚本。验证基于真实 DSH `0.3.0-rc.3`。

## 可复现脚本

```bash
# 用 npm 上同版本的 CLI 构建产物作为宿主运行时（无需构建整个 workspace）
mkdir -p /tmp/dsh-rc3-verify && cd /tmp/dsh-rc3-verify
npm install @deepseek-ai/dsh@0.3.0-rc.3

# 回到插件目录执行
npm run verify:host -- \
  --dsh /tmp/dsh-rc3-verify/node_modules/@deepseek-ai/dsh/lib/bin.js \
  --headless
```

`--headless` 会额外启动脚本内置的一个零依赖 Messages 兼容 mock LLM，并让 `headless` profile 完成一次真实 agent 对话，**不需要任何 provider key、不发起外部网络请求**。`--dsh` 也可用 `DSH_RC3_BIN` 环境变量给出；`--home`、`--port`、`--keep` 分别控制隔离的 `DSH_HOME`、端口与临时目录保留。

脚本生成一个临时 `--patch` overlay（`insert` 三个行：服务端插件 `server/lib/index.js`、客户端插件 `client/index.js`、一个临时探针），因此不修改 profile 的 `cordis.patch.yml`，也不安装任何包。客户端那一行让 client-modules 能发现新包的 `dsh.client` 声明。探针以 `{ global: true, prepend: true }` 挂在 `internal/config` 最外层，打印每个 `BasicCompactionEngine` fiber 的**最终** effectiveConfig（即已经过内置 `resolveConfig` schema 校验的结果），以及 preset 行树里 `compaction-basic` 行的 `config`。

## 手工验证步骤（等价过程）

1. `--dump-config` 组合真实配置树，确认 `- id: preset-standard` 等的 `config.plugins` → `- id: compaction` group → `config[]` → `- id: compaction-basic` 结构；服务端 patch 只 `insert` 一行，不含 preset `inject` 依赖。
2. 用 `--patch` overlay 挂载插件，启动 `dsh --profile web --no-open --port 3099`；从 stdout 取 launch token。
3. `GET /?token=...` 换 v1 browser Cookie（v2 API Cookie 的 Peer 生命周期绑定单次请求，连续 RPC 要用 v1）。
4. `POST /plugins/dsh-better-compaction-settings/rpc` 依次调用 `describe` / `preview` / `replace` / 过期 `expectedRevision` / 跨站请求。
5. 检查首页 `__DSH_BOOT__` 里的 client roster（应为 `dsh-better-compaction-settings-client`）与 `plugins/??dsh-better-compaction-settings-client/client.js` combo 路由。
6. 可选：`DEEPSEEK_BASE_URL=http://127.0.0.1:8000/v1 DEEPSEEK_API_KEY=mock-key dsh --profile headless "Reply briefly."`，用本地 mock 完成一次真实 LLM 调用。

> 环境提示：本工作区设置了 `HTTP_PROXY`，访问 `127.0.0.1` 需带 `NO_PROXY=127.0.0.1,localhost`，否则请求会被代理拦截（表现为 `TRANSPORT: DeepSeek Messages transport failed`）。脚本已自动设置。

## 宿主层结果

| 检查 | 结果 |
| --- | --- |
| 真实 `web.dump.yml` 配置树（232 个根行）注入 | 命中 6 行：host 层 `disabled: true` 的 1 行 + 5 个 preset 内 `compaction` group 的行 |
| 启动后 `TREE_BASIC` 探针 | 5 条，均含 `thresholdRatio: 0.42` 与 `modelPolicies[0].thresholdRatio: 0.31` |
| 启动后 `ENGINE_CONFIG` 探针（web） | 5 条，经 Cordis 内置 `resolveConfig` 校验后**完整保留**注入值，未发生 strip |
| `describe` | 200，返回 `revision` / `defaults` / `modelPolicies` / `path` / `sizeBytes` |
| `preview` | 200，`contextWindow: 64000` 时 `thresholdTokens: 26880`、`retainTokens: 8929` |
| `replace` | 200，原子写盘（`0o600`），`reload: { restarted: 5, failed: 0, engines: 5 }` |
| 过期 `expectedRevision` | `conflict` |
| 跨站 / 非 POST / 非 JSON | 403 / 405 / 415 |
| client half | 首页 boot manifest 含 `dsh-better-compaction-settings-client` 条目；combo 路由返回 200 且含 `settings.section`（由客户端插件提供） |
| headless 真实对话（mock LLM） | 退出码 0，输出 `MOCK_OK MOCK_OK`，`ENGINE_CONFIG` 含注入策略 |
| 宿主 stderr | 无 fatal load failure、无告警 |

`preview` 需要 `contextWindow - reservedCompletionTokens > headroomTokens`；不传 `headroomTokens` 时官方默认 65536，小窗口预览会返回 `invalid-capacity: no pressure budget left after headroom`，这是上游语义而非插件故障。

### 引擎 fiber 自身的注入

部分 profile（如 `headless`）把 `compaction-basic` 挂成**顶层 host 行**而非 agent preset 的 `config.plugins` 子行：Loader 把 `row.config` 直接交给 fiber，且该行没有 `config` 键时 `internal/config` 的 `next()` 返回 `undefined`，树注入看不到它。因此 `internal/config` 监听在识别到当前 fiber 就是官方引擎（`runtime.name` / `runtime.callback.name` / entry name 精确识别）、且树注入未命中时，把 `undefined` 视作空配置，直接把 GUI 权威的 `defaults` 与 `modelPolicies` 合并进该 fiber 的 **waterfall 返回值**。两条路径都只改返回值、不写 `fiber.config`、不写 patch 文件，重复解析不累积；web profile 下树注入与引擎注入同时发生，后者是前者的幂等覆盖。设计与实现见 [架构说明](architecture.md)。

## 浏览器端验证

在真实 `web` profile 宿主上用 Firefox headless 验证设置页的完整链路。宿主按内容重算 client bundle 的 `rev`，浏览器刷新即加载最新 bundle；验证用插件以 `link:` 方式安装（`node_modules/dsh-better-compaction-settings` 指向源目录）。

### 面板渲染与保存

| 检查 | 结果 |
| --- | --- |
| 打开设置 → Compaction policy | 面板完整渲染：全局默认 9 个字段、按模型覆盖区、预算预览、保存/重载按钮、配置文件路径与 revision；控制台零错误 |
| 修改字段并 Save | 显示「已保存，无需重启」，revision 递增，与落盘一致 |
| 落盘文件 | `/home/ubuntu/.dsh/storages/dsh-better-compaction-settings/policies.json`，权限 `0o600`，内容与 `describe` 一致 |
| Reload / 卸载页面 | 放弃暂存、控件回到已保存状态，不额外发 RPC |

冒烟测试遍历渲染树里所有函数组件、逐个以其 props 调用，覆盖 `React.createElement` 阶段不会执行的函数组件渲染路径，与浏览器端结果互补。

### 默认值与继承提示

| 检查 | 结果 |
| --- | --- |
| 全局默认区空字段 | `default 0.8` / `default 0.16` / `default 65536` / `default 1`；无实质默认值的字段显示 `empty = inherit` / `empty = use default` |
| 已保存字段 | 输入框有值，清空后 placeholder 显示 `default 0.8` |
| 按模型覆盖行空字段 | 显示继承值 `inherits 0.42` / `inherits 65536` / `inherits 0.16`（跟随尚未保存的全局默认）；`retainTokens` 生效时不展示 `0.16` 比例默认值 |
| 默认值来源 | host 侧 `describe` 的 `upstreamDefaults`；宿主未返回时由 client 兜底常量生效（离线门禁保证两端常量一致） |

### 模型选择器

摘要模型与按模型覆盖行共用同一个分组选择器（`RouteSelect`，`emptyLabel` 区分「继承」与「选择模型」两种语义）和同一份目录数据。

| 检查 | 结果 |
| --- | --- |
| 全局默认区 | 7 个标量输入框 + 1 个 `Summary model` 分组下拉框；选项来自 `ctx.get('remote.models').catalog()`（`optgroup` 为 provider 名），末项 `Custom…`；缺服务时也不会白屏 |
| 默认项文案 | `default: inherits conversation model`（中文 `默认 继承对话模型`） |
| 选中目录模型 | 值为 `["deepseek-official","deepseek-v4-pro"]`，「Preview target」目标同步更新 |
| `Custom…` | 出现单个文本框（placeholder 为继承/选择文案），输入后保留在「Saved but currently unavailable」分组，不回退到继承 |

### 覆盖行字段与删除

| 检查 | 结果 |
| --- | --- |
| 每条覆盖行 | `Target model` 下拉 + 7 个标量字段 + `Summary model` 下拉全部直接展示，无可见性切换按钮 |
| 删除按钮 | 每行 1 个 `Remove`，父容器 `display:flex; justify-content:flex-start`，是行卡片最后一个子元素，距行左/底各 13px；点击移除临时行 |
| 预算预览 | 默认窗口 `131072` 时首次 `Compute` 得 `Threshold 55050 tok · verbatim tail 20971 tok · message budget 131072 tok` |

### 官方控件与主题

设置页遵循「官方控件 → 官方 style token → 仅布局自定义」的优先级，探针以 `isComponent()` 判定（`Button` / `Input` 是 React `forwardRef` 对象），`__BCS_STYLE_SOURCE__` 记录实际来源。

| 检查 | 结果 |
| --- | --- |
| 官方控件生效 | `window.__BCS_STYLE_SOURCE__ === 'stock:@deepseek-ai/dsh-client-ui-primitives/client'`；DOM 含官方 CSS Module 类 `WRXsua_form` / `WRXsua_footer`、`aml69W_field` / `aml69W_input` / `aml69W_hint` / `aml69W_reset`、`MLzEtG_tag`、`D8qCfW_button`、`Jva7sa_wrap` / `Jva7sa_input` |
| 官方 form shell | Save 初始禁用、暂存改动后启用、Reload 后禁用；已保存字段显示 `Overridden` 徽章与 `Reset` |
| 官方 token 响应 | 在 `body` 上覆盖 `--dsw-alias-settings-card-fill`，卡片背景随之变化，证明卡片走官方 token 而非硬编码颜色 |
| 卡片底部留白 | `Add override` 与 `Compute` 按钮到卡片下边框均为 17px（`padding: 12px 0 16px` + 0.5px 边框），卡片外工具栏只有上边距 |
| 控件回退 | 宿主不提供官方 primitives 时告警并回退到同一套 token 实现的等价控件，不产生白屏 |

### 本地化与危险色

| 检查 | 结果 |
| --- | --- |
| 字段标签 | 7 个标量字段为本地化名称（`Trigger threshold ratio` / `Verbatim tail ratio` / `Pressure headroom (tokens)` / `Verbatim tail budget (tokens)` / `Summary output cap (tokens)` / `Compaction retries` / `Overflow recovery retries`），非裸键名 |
| 官方 help 按钮 | 每字段一个 `button[class*=helpButton]`，`aria-label="Show stock config key"`，展开给出 `Config key: thresholdRatio · Value between 0 and 1` 等取值规则；中文分支由离线冒烟测试与字典门禁覆盖 |
| 删除按钮危险色 | `getComputedStyle` 为 `rgb(236, 19, 19)`（`--dsw-alias-state-error-primary`）：保留 `Button variant="ghost" size="sm"`，通过 `style` 覆盖 `color` 与 `--dsw-alias-interactive-bg-hover`（解析为官方危险 hover token），尺寸与官方 `.rowActions .dangerButton` 一致，布局不变 |

### 导航顺序与图标

| 检查 | 结果 |
| --- | --- |
| 导航顺序 | `General` → `Models` → `Compaction policy` → `Agent presets` → `Remote connection`（按官方 order 0 / 10 / 15 / 20 / 25 升序） |
| 导航图标 | Compaction policy 为 `dsw-icon-compact-outline-medium`（官方 `/compact` 命令的同一 glyph），16×16，位于 `<span data-slot="settings.section.icon">` 内，`color` 继承壳层按钮色；active 后图标不变；不自绘 SVG、不注入 CSS |

## 验证环境限制

`npm run verify:host` 的隔离宿主在当前环境无法启动到 web 阶段（25s 内无 `dsh web: http://`、端口不监听、stdout/stderr 无错误，仅探针输出）。已用干净、无插件的 `DSH_HOME` 宿主确认同样挂起，属运行环境的宿主启动问题而非插件所致；因此该脚本的宿主检查在此环境不可完成，核心验收由真实实例 + Firefox 完成。

部分浏览器环境的 `matchMedia('(hover: hover)').matches === false`，官方 `@media (hover: hover)` 规则不生效，hover 视觉无法截图验收；改用 CSSOM 规则与变量解析值核对，二者构成完整闭环。

## 证据截图

- 面板底部留白：`/home/ubuntu/.firefox-mcp/output/bcs-0.2.2-bottom-inset.png`
- 本地化标签：`/home/ubuntu/.firefox-mcp/output/bcs-0.2.3-localized-labels.png`
- 删除按钮危险色：`/home/ubuntu/.firefox-mcp/output/bcs-0.2.4-danger-remove.png`
- 导航顺序：`/home/ubuntu/.firefox-mcp/output/bcs-0.2.5-nav-order.png`
- 导航图标与候选网格：`/home/ubuntu/.firefox-mcp/output/bcs-0.2.6-compact-icon.png`、`/home/ubuntu/.firefox-mcp/output/bcs-icon-candidates-grid.png`

## 未覆盖的部分

- 没有在本次验证中于真实 provider 上触发一次完整的压缩事务（需要长会话与真实计费/上下文窗口）。已验证的是「策略确实进入 `BasicCompactionEngine` 的构造配置」这一决定性前提，以及宿主能正常用 mock LLM 完成一次 agent 任务。
- Desktop profile 未在本次验证中单独启动。
