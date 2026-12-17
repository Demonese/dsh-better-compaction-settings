# 宿主验证

离线测试（`npm test`）只能证明本插件自己的纯函数正确。真正决定成败的是宿主行为：Cordis 的 `internal/config` waterfall 顺序、Loader 如何把行树交给 fiber、`BasicCompactionEngine.Config` 的 Typert schema 是否保留注入值、`webServer.register` 的鉴权与 client roster。本文记录在真实 DSH `0.3.0-rc.3` 上的验证方式与结果，并提供可复现脚本。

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

1. `--dump-config` 组合真实配置树，确认 `- id: preset-standard` 等的 `config.plugins` → `- id: compaction` group → `config[]` → `- id: compaction-basic` 结构，以及 gate `inject` 依赖落到了四个 preset 行上。
2. 用 `--patch` overlay 挂载插件，启动 `dsh --profile web --no-open --port 3099`；从 stdout 取 launch token。
3. `GET /?token=...` 换 v1 browser Cookie（v2 API Cookie 的 Peer 生命周期绑定单次请求，连续 RPC 要用 v1）。
4. `POST /plugins/dsh-better-compaction-settings/rpc` 依次调用 `describe` / `preview` / `replace` / 过期 `expectedRevision` / 跨站请求。
5. 检查首页 `__DSH_BOOT__` 里的 client roster（应为 `dsh-better-compaction-settings-client`）与 `plugins/??dsh-better-compaction-settings-client/client.js` combo 路由。
6. 可选：`DEEPSEEK_BASE_URL=http://127.0.0.1:8000/v1 DEEPSEEK_API_KEY=mock-key dsh --profile headless "Reply briefly."`，用本地 mock 完成一次真实 LLM 调用。

> 环境提示：本工作区设置了 `HTTP_PROXY`，访问 `127.0.0.1` 需带 `NO_PROXY=127.0.0.1,localhost`，否则请求会被代理拦截（表现为 `TRANSPORT: DeepSeek Messages transport failed`）。脚本已自动设置。

## 在 0.3.0-rc.3 上的结果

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
| client half | 首页 boot manifest 含 `dsh-better-compaction-settings-client` 条目；combo 路由返回 200 且含 `settings.section`（拆分后由客户端插件提供） |
| headless 真实对话（mock LLM） | 退出码 0，输出 `MOCK_OK MOCK_OK`，`ENGINE_CONFIG` 含注入策略 |
| 宿主 stderr | 无 fatal load failure、无告警 |

`preview` 需要 `contextWindow - reservedCompletionTokens > headroomTokens`；不传 `headroomTokens` 时官方默认 65536，小窗口预览会返回 `invalid-capacity: no pressure budget left after headroom`，这是上游语义而非插件故障。

## 发现的缺口与修复（0.1.1）

`headless` profile 把 `compaction-basic` 作为**顶层 host 行**挂载，而不是 agent preset 的 `config.plugins` 子行。Loader 这类行时把 `row.config` 直接交给 fiber，且该行没有 `config` 键时 `internal/config` 的 `next()` 返回 `undefined`；原来的树注入路径完全看不到它。

修复方式：`internal/config` 监听里若当前 fiber 是官方引擎（`runtime.name` / `runtime.callback.name` / entry name 精确识别），且树注入未命中，则把 `undefined` 视作空配置，直接把 GUI 权威的 `defaults` 与 `modelPolicies` 合并进该 fiber 的 **waterfall 返回值**。仍然不写 `fiber.config`、不写 patch 文件，重复解析不累积。web profile 下树注入与引擎注入同时发生，后者是前者的幂等覆盖。

## 浏览器端端到端（0.1.2）

用实际安装到 `web` profile 的宿主（Firefox headless，指向 `http://127.0.0.1:30800/`）验证 GUI 链路，这一步发现了离线测试漏掉的缺陷：

- 现象：左侧「压缩参数」菜单正常出现，右侧面板全空白。控制台显示 `slot entry crashed in 'settings.section'`，栈顶为 `Field` 组件。
- 根因：`Field` 定义在 `factory()` 作用域，却引用了 `apply()` 内才定义的局部 `t`（`placeholder: t('optional')`）；`React.createElement` 本身不执行函数组件，所以只做「注册 + 顶层 render tree」断言的冒烟测试看不到这个错误。
- 修复：`t` 作为 prop 传入；冒烟测试改为遍历渲染树里所有函数组件并逐个以其 props 调用。

刷新页面（宿主会按内容重算 client bundle 的 `rev`）后复验结果：

| 检查 | 结果 |
| --- | --- |
| 打开设置 → Compaction policy | 面板完整渲染：全局默认 9 个字段、按模型覆盖区、预算预览、保存/重载按钮、配置文件路径与 revision；控制台零错误 |
| 把 `thresholdRatio` 改为 `0.42` 并点击 Save | 显示「已保存，无需重启」，revision 0 → 1 |
| 落盘文件 | `/home/ubuntu/.dsh/storages/dsh-better-compaction-settings/policies.json`，权限 `0o600`，内容 `{"version":1,"revision":1,"defaults":{"thresholdRatio":0.42},"modelPolicies":[],...}` |
| RPC `describe` | 200，返回 `revision: 1` 与 `defaults.thresholdRatio: 0.42`，与落盘一致 |

插件以 `link:` 方式安装（`node_modules/dsh-better-compaction-settings` 是指向源目录的符号链接），因此改动源文件后只需刷新浏览器，不必重新安装。

## placeholder 默认值的浏览器复验（0.1.3）

在**未重启**的常驻 `web` 宿主上刷新浏览器（宿主按内容重算 client bundle 的 `rev`），验证空字段提示：

| 检查 | 结果 |
| --- | --- |
| 全局默认区空字段 | `default 0.8` / `default 0.16` / `default 65536` / `default 1`；无实质默认值的字段显示 `empty = inherit` |
| 已保存 `thresholdRatio: 0.42` 的字段 | 输入框有值，placeholder 只在清空后显示 `default 0.8` |
| 新增一条按模型覆盖行 | 行内空字段显示 `inherits 0.42` / `inherits 65536` / `inherits 0.16` / `inherits 65536`（跟随已保存的全局默认），`retainTokens` 显示 `empty = inherit` |
| `describe` | 旧宿主进程尚未加载新的 host 侧代码，不返回 `upstreamDefaults`，client 兜底常量生效——这正是兜底要覆盖的场景 |
| 控制台 | 零错误 |

## 摘要模型合并选择器的浏览器复验（0.1.4）

参考官方「子智能体默认模型」的下拉交互，把 `summarizationProvider` / `summarizationModel` 两个输入框合并为一个分组选择器。在**未重启**的常驻 `web` 宿主上刷新浏览器（宿主按内容重算 client bundle 的 `rev`）复验：

| 检查 | 结果 |
| --- | --- |
| 全局默认区 | 只剩 7 个标量输入框 + 1 个 `Summary model` 下拉框；不存在两个分开的 provider/model 输入框 |
| 默认项文案 | `default: inherits conversation model`（中文为 `默认 继承对话模型`），取代 `empty = inherit` |
| 下拉选项 | `optgroup` 为 `DeepSeek API`，其下 `DeepSeek-V4.1-Flash` / `DeepSeek-V4-Pro`，末项 `Custom…`；数据来自 `ctx.get('remote.models').catalog()`，未声明 `inject`，服务缺失也不会白屏 |
| 选中一个目录模型 | 下拉值变为 `["deepseek-official","deepseek-v4-pro"]`，选中项 `DeepSeek-V4-Pro`，未出现自定义文本框 |
| 选择 `Custom…` | 下拉保持 `custom`，出现**一个** `default: inherits conversation model` 为 placeholder 的文本框；输入 `my-provider/my-model` 后新增「Saved but currently unavailable」分组并保留该项，不回退到继承 |
| 点「Reload (discard unsaved changes)」 | 恢复继承态，输入框总数回到 9（7 个标量字段 + 2 个预算预览输入），未改动落盘配置 |
| 其它空字段提示 | `empty = use default`（`retainTokens`）、`default 0.8` / `default 0.16` / `default 65536` / `default 1` |

同时 `npm run verify:host -- --headless` 的 11 项宿主检查全绿，确认 client half 仍能进入 boot roster、RPC 与注入链路未受影响。（0.2.0 拆分后该脚本增至 12 项，见下文。）

## 按模型覆盖行的下拉复验（0.1.5）

用户指出「按模型覆盖」行里仍是 Provider / Model 两个输入框，要求同样改成下拉。把 `SummarizationModelField` 抽成通用 `RouteSelect`（`emptyLabel` 区分「继承」与「选择模型」两种语义），两处共用同一份目录数据。在未重启的常驻 `web` 宿主上刷新浏览器后复验：

| 检查 | 结果 |
| --- | --- |
| 新增一条覆盖行 | 只有 1 个 `Target model` 下拉框（默认项 `Select a model…`），无 Provider / Model 输入框；全局区与预算预览共 2 个 select |
| 下拉选项 | `DeepSeek API` 分组下 `DeepSeek-V4.1-Flash` / `DeepSeek-V4-Pro`，末项 `Custom…` |
| 选中 `DeepSeek-V4-Pro` | 下拉值 `["deepseek-official","deepseek-v4-pro"]`，「Preview target」里的目标同步变为 `deepseek-official/deepseek-v4-pro`，证明 provider/model 已写入该行暂存态 |
| 切到 `Custom…` | 出现单个以 `Select a model…` 为 placeholder 的文本框，值为 `deepseek-official/deepseek-v4-pro`（从已选路由反推，不丢值） |
| 「Reload (discard unsaved changes)」 | 临时行清除，回到 `No per-model overrides yet.`，revision 仍为 1，落盘配置未改动 |
| 行内字段 placeholder | 仍是 `inherits 0.42` / `inherits 65536` / `inherits 0.16` / `empty = use default`，继承语义未受影响 |

## 全字段直显与删除按钮位置的浏览器复验（0.1.6）

去掉行内的「高级字段 / 常用字段」可见性切换，并把「删除」移到行卡片底部左对齐。在未重启的常驻 `web` 宿主上刷新浏览器后复验：

| 检查 | 结果 |
| --- | --- |
| 新增一条覆盖行 | 行内直接出现 `Target model` 下拉 + 7 个标量字段（`thresholdRatio` / `retainRatio` / `headroomTokens` / `retainTokens` / `maxTokens` / `compactionRetries` / `maxOverflowRetries`）+ `Summary model` 下拉，无需任何展开操作 |
| 切换按钮 | 设置页按钮清单里不存在 `Advanced fields` / `Common fields`；只有 1 个 `Remove` |
| 删除按钮位置 | 父容器 `display:flex; justify-content:flex-start; margin-top:12px`，是行卡片最后一个子元素，距行左边框 13px、距行底 13px，即底部左对齐 |
| 点击 `Remove` | 临时行消失，回到 `No per-model overrides yet.`，revision 仍为 1 |
| 落盘配置 | 全程未点 Save，`policies.json` 未被改动 |

## 双插件拆分的复验（0.2.0）

拆成 `server/` 与 `client/` 两个独立包后，用隔离 `DSH_HOME` 启动真实 `0.3.0-rc.3` 宿主（`--patch` overlay 里 insert 三行：服务端插件、客户端插件、探针），Firefox 指向该宿主：

| 检查 | 结果 |
| --- | --- |
| 设置页导航 | 左侧出现 `Compaction policy`，面板完整渲染：全局默认 7 字段 + `Summary model` 下拉 + 预算预览 + 保存/重载；无白屏 |
| `window.__DSH_BOOT__.entries` | 只含 `dsh-better-compaction-settings-client` 一条压缩相关 entry（服务端插件不再有 client half）；`url` 为 `plugins/??dsh-better-compaction-settings-client/client.js&rev=6dabbec41bd2` |
| 该 entry 的 `inject` | 与 `client/package.json` 声明一致：`dsh-client-ui-settings` / `-plugin-manager` / `-primitives` / `-slots` / `-theme`，证明 Harness Client 依赖已进入 boot graph |
| 浏览器侧 RPC | `POST /plugins/dsh-better-compaction-settings/rpc` 的 `describe` 返回 200、`revision: 1`、`defaults.thresholdRatio: 0.42`，证明客户端插件通过服务端插件路由读写配置 |
| 新增覆盖行 | 行内全部字段直显、1 个左对齐 `Remove`；`Custom…` 兜底可用（该临时宿主没有登录/API Key，模型目录为空是环境差异，非拆分故障） |
| `npm run verify:host -- --headless` | 12 项检查全绿，含新增的「客户端 bundle 由客户端插件提供」检查 |

浏览器复验使用临时策略文件副本，`/home/ubuntu/.dsh/storages/.../policies.json` 未被改动。

## 官方控件与 style token 改造的复验（0.2.1）

用户重启 DSH 实例与 Firefox MCP、卸载旧插件后，把 `dist/` 里两个 `0.2.1` tgz 通过 `dsh plugin --profile web add <tgz>` 装回真实实例（30800），刷新浏览器拿新 boot manifest，再用 Firefox MCP 打开 **Settings → Compaction policy**：

| 检查 | 结果 |
| --- | --- |
| boot entry | `plugins/??dsh-better-compaction-settings-client/client.js&rev=288c69e98d1d`，`inject` 与 `client/package.json` 声明一致 |
| 官方控件生效 | `window.__BCS_STYLE_SOURCE__ === 'stock:@deepseek-ai/dsh-client-ui-primitives/client'`；DOM 中出现官方 CSS Module 类 `WRXsua_form` / `WRXsua_footer`、`aml69W_field` / `aml69W_input` / `aml69W_hint` / `aml69W_reset`、`MLzEtG_tag`、`D8qCfW_button ...`、`Jva7sa_wrap` / `Jva7sa_input` |
| 官方 form shell | 初始 `Save` 禁用；改一个字段后启用；点 `Reload` 放弃暂存后重新禁用；页面卸载不额外发 RPC |
| 官方字段语义 | 已保存的 `thresholdRatio: 0.42` 显示 `Overridden` 徽章与 `Reset`；空字段 placeholder 显示 `default 0.8` 等实际默认值 |
| 官方 token 响应 | 在 `body` 上临时覆盖 `--dsw-alias-settings-card-fill`，卡片背景由白变 `rgb(60,60,60)`，恢复变量后回到白色，证明卡片走官方 token 而非硬编码颜色 |
| 预算预览 | 默认窗口改为 `131072` 后，首次 `Compute` 即得 `Threshold 55050 tok · verbatim tail 20971 tok · message budget 131072 tok`（原 65536 会撞官方 headroom 报错） |
| 按模型覆盖行 | 点 `Add override` 后行内 7 个官方字段 + 2 个分组下拉（`Target model` / `Summary model`）直显，`Remove` 位于 `justify-content:flex-start` 的行底部 |
| 控制台 | 交互全程 `console.error` 捕获为空，无白屏、无 React 警告 |
| 落盘配置 | 全程未点 Save，`describe` 仍为 `revision: 1`、`thresholdRatio: 0.42`，`policies.json` 未被改动 |

排查记录：第一版探针用 `typeof Button === 'function'` 判定官方控件，真机上 `Button` / `Input` 是 `React.forwardRef` 对象（`typeof` 为 object），导致误判并回退到 token 控件。改为 `isComponent()`（接受 function 或 object）后 `__BCS_STYLE_SOURCE__` 变成 `stock:...`，官方 CSS Module 类出现。

## 卡片底部留白验收修复的复验（0.2.2）

用户反馈「按钮离卡片底部边距不足」后，把两个 `0.2.2` tgz 装回真实实例（30800）并刷新 boot manifest，Firefox 打开 **Settings → Compaction policy**，直接量 DOM 像素：

| 检查 | 结果 |
| --- | --- |
| `Add override` 与卡片下边框 | 按钮 `getBoundingClientRect().bottom` 到卡片 `bottom` 为 **17px**（`padding: 12px 0 16px` + 0.5px 边框），父级 `cardPadding: 0 16px`、`cardRadius: 20px` 与官方 `.card` 一致 |
| `Compute` 与卡片下边框 | 同为 **17px**，两处工具栏计算样式均为 `12px 0px 16px` |
| 卡片外工具栏 | `Reload` 的父级仍为 `12px 0px 0px`，没有多余下边距 |
| 官方控件分支 | `__BCS_STYLE_SOURCE__ === 'stock:@deepseek-ai/dsh-client-ui-primitives/client'`，按钮仍带 `D8qCfW_button D8qCfW_outline D8qCfW_sm` 官方类 |
| 控制台与配置 | `console.error` 捕获为空；全程未点 Save，`describe` 仍为 `revision: 2`（用户自己的配置未被改动） |

截图留存：`/home/ubuntu/.firefox-mcp/output/bcs-0.2.2-bottom-inset.png`。

## 配置条目本地化的复验（0.2.3）

两个 `0.2.3` tgz 装回真实实例（30800）并刷新 boot manifest，Firefox 打开 **Settings → Compaction policy**（该宿主 locale 为英文，故真机验证英文分支；中文分支由离线冒烟测试与字典门禁覆盖）：

| 检查 | 结果 |
| --- | --- |
| 字段标签 | 页面 `label` 依次为 `Trigger threshold ratio` / `Verbatim tail ratio` / `Pressure headroom (tokens)` / `Verbatim tail budget (tokens)` / `Summary output cap (tokens)` / `Compaction retries` / `Overflow recovery retries`，不再出现裸键名；其余已本地化标签（`Summary model` / `Context window (tokens)` 等）不变 |
| 官方 help 按钮 | 共 7 个 `button[class*=helpButton]`，`aria-label="Show stock config key"`，初始 `aria-expanded="false"` |
| 展开帮助区域 | 点第 1 个显示 `Config key: thresholdRatio · Value between 0 and 1`；点 `headroomTokens` 显示 `Config key: headroomTokens · Non-negative integer`；`role="region"` 与 `aria-controls` 均由官方控件提供 |
| 官方控件分支与控制台 | `__BCS_STYLE_SOURCE__ === 'stock:@deepseek-ai/dsh-client-ui-primitives/client'`，`console.error` 捕获为空 |
| 落盘配置 | 全程未点 Save，`describe` 仍为 `revision: 2`、`defaults: {}` |

中文分支由 `test/client-smoke.test.mjs` 覆盖：默认字典渲染出「触发阈值比例」「摘要输出上限 (tokens)」等本地化标签、`help.content` 含「配置键: thresholdRatio · 取值 0 到 1 之间」；`noOfficial` 回退分支把同样的键名信息并入 hint。截图留存：`/home/ubuntu/.firefox-mcp/output/bcs-0.2.3-localized-labels.png`。

## 删除按钮危险色的复验（0.2.4）

两个 `0.2.4` tgz 装回真实实例（30800）并刷新 boot manifest，Firefox 打开 **Settings → Compaction policy**，点 `Add override` 生成一行（仅暂存，不落盘）后检查行内 `Remove`：

| 检查 | 结果 |
| --- | --- |
| 文字色 | `getComputedStyle` 为 `rgb(236, 19, 19)`，等于 `--dsw-alias-state-error-primary`（`#ec1313`）；官方 `ModelsSection.module.css .dangerButton` 用的同一 token |
| hover 变量 | 按钮元素上 `--dsw-alias-interactive-bg-hover` 解析为 `#ec13130d`，与 `--dsw-alias-interactive-bg-hover-danger` 完全一致；CSSOM 确认官方规则为 `.D8qCfW_ghost:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover) }`，因此 hover 会解析成危险底色 |
| 官方控件与尺寸 | 仍是 `D8qCfW_button D8qCfW_ghost D8qCfW_sm`；`28px` 高、`12px` 字号、`8px` 圆角、`0 10px` padding，与官方 `.rowActions .dangerButton` 一致 |
| 布局未变 | 父级 `display:flex` / `justify-content:flex-start` / `padding:8px 0 12px`，仍是行卡片最后一个子元素；按钮底边到行卡片底边 13px，与 0.1.6 记录相同 |
| 控制台与配置 | `__BCS_STYLE_SOURCE__ === 'stock:...'`，`console.error` 为空；`describe` 仍 `revision: 2`（点 `Add override` 只是暂存） |

环境差异：该 Firefox MCP 宿主 `matchMedia('(hover: hover)').matches === false`，官方所有 `@media (hover: hover)` 规则（包括 ghost/outline hover 底色）在此环境都不生效，因此 hover 视觉无法在这里截图验收；已改为核对变量解析值与 CSSOM 规则，二者构成完整闭环。截图留存：`/home/ubuntu/.firefox-mcp/output/bcs-0.2.4-danger-remove.png`。

## 设置导航顺序调整的复验（0.2.5）

两个 `0.2.5` tgz 装回真实实例（30800）并刷新 boot manifest，Firefox 直接读取设置面板 `[role=dialog] nav button` 的渲染顺序：

| 检查 | 结果 |
| --- | --- |
| 导航顺序 | `General` → `Models` → `Compaction policy` → `Agent presets` → `Remote connection`（与官方 order 0 / 10 / 15 / 20 / 25 升序一致） |
| 页面可用性 | 点开 `Compaction policy` 后 7 个本地化字段标签与 7 个官方 help 按钮、Save 按钮齐全，无裸键名标签 |
| 官方控件分支 | `__BCS_STYLE_SOURCE__ === 'stock:@deepseek-ai/dsh-client-ui-primitives/client'`，`console.error` 为空 |
| 配置未改 | 全程未点 Save，`describe` 仍 `revision: 2` / `defaults: {}` |

截图留存：`/home/ubuntu/.firefox-mcp/output/bcs-0.2.5-nav-order.png`。浏览器宿主为英文 locale / light 主题，中文分支由离线测试覆盖。

## 导航图标改用官方 /compact glyph 的复验（0.2.6）

两个 `0.2.6` tgz 装回真实实例（30800）并刷新 boot manifest，Firefox 直接读取设置面板 `nav button` 内的 `<svg data-icon>`：

| 检查 | 结果 |
| --- | --- |
| 五个导航图标 | `General` = `dsw-icon-settings-outline-medium`、`Models` = `dsw-icon-data-outline-medium`、**`Compaction policy` = `dsw-icon-compact-outline-medium`**、`Agent presets` = `dsw-icon-agent-preset-outline-medium`、`Remote connection` = `dsw-icon-remote-connection-outline-medium`；与官方 `ui-commands` 的 `hostFace('compact', IconCompactOutlineRegular)` 同一 glyph |
| slot 装配 | 每行都有 `<span data-slot="settings.section.icon">`，图标 svg 为 `16×16`，`color` 继承壳层按钮色；非通用齿轮、无自绘 SVG |
| active 状态 | 点开 `Compaction policy` 后该行 `aria-current="true"`，图标仍为 `dsw-icon-compact-outline-medium`，页面 7 个本地化标签 + 7 个 help 按钮正常 |
| 官方控件分支 | `__BCS_STYLE_SOURCE__ === 'stock:@deepseek-ai/dsh-client-ui-primitives/client'`，`console.error` 为空 |
| 配置未改 | 全程未点 Save，`describe` 仍 `revision: 2` |

截图留存：`/home/ubuntu/.firefox-mcp/output/bcs-0.2.6-compact-icon.png`；候选网格截图 `/home/ubuntu/.firefox-mcp/output/bcs-icon-candidates-grid.png`（由宿主官方 sprite 真实渲染，14 个候选全部可见）。

**本轮环境限制**：`npm run verify:host` 的隔离宿主无法启动到 web 阶段（25s 内无 `dsh web: http://`、端口不监听、stdout/stderr 无错误，仅探针输出）。已做 A/B：把 `client/lib/client.js` 临时换回 0.2.5 内容仍复现，且**完全不带插件、不带 patch 的干净 `DSH_HOME` 宿主同样挂起**，故判定与本次图标改动无关，属运行环境的宿主启动问题。因此本轮 10 项宿主检查未执行完成；上一版 0.2.5 该项全绿，核心验收改由真实 30800 实例 + Firefox 完成。

## 未覆盖的部分

- 没有在真实 provider 上触发一次完整的压缩事务（需要长会话与真实计费/上下文窗口）。已验证的是「策略确实进入 `BasicCompactionEngine` 的构造配置」这一决定性前提，以及宿主能正常用 mock LLM 完成一次 agent 任务。
- Desktop profile 未在本次验证中单独启动。
