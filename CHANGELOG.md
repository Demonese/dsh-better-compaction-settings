# 更新日志

本文件记录用户可见的变更。格式基于 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循语义化版本。

## [0.2.7] - 2026-12-17

### 改进

- 注入改为按引擎身份匹配并自带**引擎自发现补偿**：新增 `internal/plugin` / `internal/status`（均 global）监听与 `ctx.registry.values() → runtime.fibers` 全量枚举，对已挂载或状态跃迁的 `compaction-basic` 引擎调用 `update(raw, true)` 重跑注入瀑布（`WeakSet` 去重防自激）。任何挂载官方压缩后端的 preset 都自动生效，无需 preset 声明加载顺序依赖。
- `server/cordis.patch.yml` 简化为单行 `insert`，不再对任何 preset 声明注入依赖；文档、注释同步为对当前设计的正向陈述，变更沿革只保留在本文件。
- 修正 `engines.node` 声明：`>=22` → `^24.22.3 || >=26.13.1`，与宿主 DSH 0.3 的实际要求一致（DSH 自 0.2.2 起已弃用 Node 22）。`engines.dsh` 保持 `>=0.2.2-rc.1 <1.0.0-0`——cordis 4.1.0 起 `internal/config` 采用 `(fiber, next)` 签名，插件依赖该签名，故下限为 0.2.2-rc.1。

### 验证

- 74 项离线测试 + 20 项静态门禁全绿。
- 真实宿主 DSH 0.3.0-rc.3 上 `verify:host` 12 项检查全过（web 10 + headless 2）；三组受控实验分别确认完整注入、事件补偿、以及纯晚加载场景下 registry 枚举兜底均生效，5 个引擎实例最终配置都含注入策略。

## [0.2.6] - 2026-12-17

### 改进

- 「压缩参数」原先沿用外壳默认的齿轮图标，与「通用设置」重复且表达不出「上下文压缩」；现注册官方 `/compact` 命令同款图标 `IconCompactOutlineMedium`（官方 `ui-commands/src/client/presentation.ts` 里 `hostFace('compact', ...)` 用的同一 glyph）。
- 按「官方控件优先」原则，图标直接取自 `@deepseek-ai/dsh-client-ui-primitives/client`，通过 `settings.section.icon` 注册（`id` 必须等于 section id），壳层传入的 `size` 原样转发；`active` 由壳层的按钮颜色处理，图标不自绘、不注入 CSS。
- 旧宿主拿不到官方 primitives 时**不注册**图标，壳层自然回退默认齿轮，不产生自绘近似图形或白屏。
- 新增静态门禁「settings nav icon uses the stock /compact glyph」与冒烟测试，锁定官方组件来源、注册 id、`size` 转发、以及无官方控件时不注册。

### 验证

- 70 项离线测试 + 20 项静态门禁全绿；两个 `0.2.6` tgz 装回真实实例后由 Firefox 复验导航图标的官方 sprite 引用与 `active` 状态、控制台零错误；详见 [宿主验证](docs/verification.md)。
- 本轮 `verify:host` 的隔离宿主启动受阻（干净无插件宿主同样挂起，已 A/B 确认与插件无关），10 项宿主检查未执行完成，原因与替代验收方式记录在验证文档。

## [0.2.5] - 2026-12-17

### 改进

- 设置侧栏的「压缩参数」原本排在「模型」之前，不符合使用习惯；现调整为紧跟「模型」之后（通用设置 → 模型 → 压缩参数 → Agent 预设 → 远程连接）。
- 排序由 `settings.section` 注册项的 `order` 决定，官方外壳按升序渲染导航；本次只把该值从 `6` 改为 `15`（官方刻度 general 0 / models 10 / agent-presets 20 / remote-connection 25）。取 15 而非 10，避免与官方「模型」同值后依赖装配顺序；`plugins.detail.section` 的 `order: 10` 不受影响。除数字与注释外无其他代码改动。
- 新增静态门禁「settings nav order follows the stock scale」与一条冒烟测试，锁定 `15` 落在 10 与 20 之间、不与官方刻度同值、插件详情页 order 保持 10。

### 验证

- 69 项离线测试 + 19 项静态门禁全绿；两个 `0.2.5` tgz 装回真实实例后由 Firefox 复验导航顺序与控制台零错误；详见 [宿主验证](docs/verification.md)。

## [0.2.4] - 2026-12-17

### 修复

- 「按模型覆盖」行内的「删除」按钮原本是普通 `ghost` 按钮，与官方「模型」设置页删除供应商的红色危险按钮不一致，属样式规范问题。
- 对齐官方 `ModelsSection.module.css` 的 `.dangerButton`：官方 `Button` 原子没有 `danger` variant，因此按「官方控件 → 官方 style token」的优先级，保留 `Button variant="ghost" size="sm"`（其紧凑尺寸 28px / 10px / 8px 圆角 / 12px 字号与 `.rowActions .dangerButton` 完全一致），仅通过 `style` 覆盖两个官方 token：`color: var(--dsw-alias-state-error-primary)`、`--dsw-alias-interactive-bg-hover: var(--dsw-alias-interactive-bg-hover-danger)`。后者只在该按钮元素上重定义变量，让官方 ghost 的 `:hover` 规则自动解析成危险 hover 底色，不新增任何 CSS、不改布局。
- token 回退分支的原生 button 现在也透传 `style`，旧宿主上同样显示危险色且尺寸不变。
- 静态门禁新增「危险 token 必须来自官方 token map、hover 变量覆盖存在、布局规则逐条保持原值」；冒烟测试新增「删除按钮危险色 + 行 footer 布局逐字段不变」「回退分支同样透传危险色」。

### 验证

- 68 项离线测试 + 18 项静态门禁全绿；两个 `0.2.4` tgz 装回真实实例后由 Firefox 复验文字色、hover 危险底色、按钮尺寸与布局未变、控制台零错误；详见 [宿主验证](docs/verification.md)。

## [0.2.3] - 2026-12-17

### 改进

- 7 个标量配置条目原先直接把官方键名当标签显示（`thresholdRatio`、`headroomTokens` 等），现补齐中英本地化的友好名称：
  | 配置键 | 中文 | English |
  | --- | --- | --- |
  | `thresholdRatio` | 触发阈值比例 | Trigger threshold ratio |
  | `headroomTokens` | 压力余量 (tokens) | Pressure headroom (tokens) |
  | `retainRatio` | 逐字保留比例 | Verbatim tail ratio |
  | `retainTokens` | 逐字保留预算 (tokens) | Verbatim tail budget (tokens) |
  | `maxTokens` | 摘要输出上限 (tokens) | Summary output cap (tokens) |
  | `compactionRetries` | 压缩重试次数 | Compaction retries |
  | `maxOverflowRetries` | 溢出恢复重试上限 | Overflow recovery retries |
- 键名不再从界面消失：复用官方 `SettingsValueField` 的 `help` 能力，在每个字段标签旁显示官方 ⓘ 按钮，展开后给出「配置键: xxx」与该字段的取值规则（比例 0–1 / 非负整数），便于对照 `policies.json` 与官方文档。旧宿主的 token 回退分支把同样信息并入字段提示，不丢信息。
- 字段提示、占位符、分组下拉、按钮、状态消息原有本地化保持不变；`pairRequired` 校验消息改用「摘要模型的 provider 与 model」而非直接念技术键名。
- 新增静态门禁：7 个条目必须中英都有非空标签、不得等于裸键名、中英不得相同且中文标签必须含非 ASCII 字符；`t()` 键同步检查覆盖新增的 `configKey` / `fieldKeyHelp` / `fieldRatioRule` / `fieldIntegerRule`。

### 验证

- 66 项离线测试 + 17 项静态门禁全绿；新增「官方 help 按钮披露配置键」「token 回退分支仍显示配置键」两条冒烟测试。
- 两个 `0.2.3` tgz 装回真实实例后由 Firefox 复验英文标签、ⓘ 展开内容与控制台零错误；详见 [宿主验证](docs/verification.md)。

## [0.2.2] - 2026-12-17

### 修复

- 「按模型覆盖」的「添加模型覆盖」与「预算预览」的「计算」按钮紧贴卡片底部边框，验收未通过。官方 `.card` 本身没有底部 padding，官方靠字段（`fields.module.css` 12px）与行/表单 footer（16px）自行留白；本页工具栏作为卡片最后一个子元素原本只有 `padding-top: 12px`。
- 新增 `cardToolbar`，两处卡片内工具栏改为 `padding: 12px 0 16px`，对齐官方 `SettingsForm.module.css` `.footer` 与 `CurrentVersionRow.module.css` 的 16px 刻度；卡片外的「重新加载」工具栏仍保持只有上边距，避免多余空白。
- 新增客户端冒烟断言与静态门禁，锁定「两处卡片内工具栏必须有 16px 底部留白、卡片外工具栏保持原样」，防止回归。

### 验证

- 64 项离线测试 + 16 项静态门禁全绿；两个 `0.2.2` tgz 装回真实实例后由 Firefox 实测两个按钮到卡片下边框均为 17px（16px 留白 + 0.5px 边框）、卡片外工具栏仍无下边距、官方控件分支生效且控制台零错误。详见 [宿主验证](docs/verification.md)。

## [0.2.1] - 2026-12-17

### 改进

- 按「官方控件 → 官方 style token → 自定义样式」的优先级重做设置页样式，与官方设置页对齐：
  - **官方控件**：通过 `require('@deepseek-ai/dsh-client-ui-primitives/client')` 取用 `SettingsForm`（表单框架与官方 footer 保存按钮）、`SettingsValueField`（字段标签 / 输入框 / 提示 / 已覆盖徽章 / 重置 / 非法态）、`Button`、`Input`。官方 `SettingsFormShell` 由本页的 staged 状态适配：`dirty` / `invalid` / `saving` 决定保存按钮可用性，卸载即丢弃暂存（不额外发 RPC）。
  - **官方 style token**：官方未导出分组 `<select>` 与页面卡片容器，故按 `GeneralSection.module.css`、`fields.module.css`、`ConfigField.module.css` 的 `--dsw-*` 值复刻字段与卡片外观（`--dsw-alias-settings-card-fill/-stroke`、`--dsw-radius-xl`、`--dsw-alias-border-l4`、`--dsw-alias-label-tertiary` 等），随 light/dark 主题切换。
  - **仅剩布局级自定义规则**：flex / gap 几何；移除全部硬编码颜色、旧 `20px 24px` 双重 padding 与 `maxWidth: 900px`（宿主 `.options` 出口本身已有 padding）。
- 字段改为官方竖排列表（字段间自带分隔线），「摘要模型」「覆盖模型」下拉与官方字段使用同一组控件 token；分组下拉额外补一条官方分隔线，看起来与官方字段连续。
- 逐字段非法值现在直接由官方 `SettingsValueField` 的 `invalid` 态标红并给出「取值无效」提示；汇总校验仍保留在保存路径。
- 空字段继续用 placeholder 展示实际生效默认值；非空字段新增官方「已覆盖」徽章与「重置」（清空即继承）。
- 「预算预览」默认上下文窗口从 `65536` 改为 `131072`：官方默认 `headroomTokens` 就是 65536，原默认值会让第一次「计算」直接报 `no pressure budget left after headroom`。
- `Button` / `Input` 是 React `forwardRef` 对象而非函数，官方控件探针改为 `isComponent()`（接受 function 或 object），否则真机上会误判并回退到 token 控件；`__BCS_STYLE_SOURCE__` 记录本页实际用的是官方控件还是 token 回退，便于宿主验证。
- 旧宿主若拿不到官方 primitives，会 `console.warn` 后回退到同一套 token 实现的等价控件，不会白屏；`scripts/check.mjs` 增加「官方控件优先 + 禁止硬编码颜色 + 禁止双重 padding」门禁。

### 验证

- 63 项离线测试 + 15 项静态门禁全绿；客户端冒烟测试改为提供官方控件 stub，覆盖「使用官方控件」「官方 form shell 的 dirty/invalid 状态」「无官方控件时 token 回退不白屏」三条路径。
- `npm run verify:host -- --dsh <rc3 bin> --port 3099` 10 项宿主检查全绿；两个 `0.2.1` tgz 装回用户重启后的真实实例（30800），Firefox 复验官方控件类名、官方 token 响应、保存门禁、预算预览、覆盖行与控制台零错误，配置仍为 `revision: 1` 未改动。
- 详见 [宿主验证](docs/verification.md)。

## [0.2.0] - 2026-12-17

### 架构

- 拆分为**两个独立插件包**，同一仓库内对等存放，根 `package.json` 变为私有 workspace 容器：
  - `server/`：包名仍为 `dsh-better-compaction-settings`，只含 host half（`lib/*.js`）、`cordis.patch.yml`、display locale；不再声明 `dsh.client`、不再导出 `./client`。
  - `client/`：新包 `dsh-better-compaction-settings-client`，含 `lib/client.js`、`index.js`（空壳 host companion）、`cordis.patch.yml`（只 insert 一行给 Loader entry）、display locale 与 `dsh.client` 声明。
- 客户端插件**依赖 Harness Client**：`dsh.client.inject` 显式列出 `@deepseek-ai/dsh-client-ui-settings`、`-plugin-manager`、`-primitives`、`-slots`、`-theme`，由 boot graph 保证官方控件/服务的 factory 先就绪；这些包属于 `PLATFORM_MODULES` baseline，`require('<pkg>/client')` 无需额外声明。
- 客户端插件**依赖服务端插件**：`peerDependencies` 声明 `dsh-better-compaction-settings`，运行期通过 `/plugins/dsh-better-compaction-settings/rpc` 访问其配置；服务端包名与 RPC 路径保持不变，落盘配置与 wire 格式完全兼容。
- 客户端 bundle 的 `__ModuleLoader__` id 改为新包名；服务端 gate、注入逻辑与 preset `inject` 依赖未动。

> 本轮只做拆分，样式改造留到下一步。后续样式优先级：官方控件 → 官方 style token → 自定义样式。

### 验证

- `npm test` / `npm run check` / `npm run verify:host` 全部改为按两包结构检查；新增「两包独立声明」「客户端依赖 Harness Client 与服务端插件」「两个 patch 都保持增量」门禁。
- 详见 [宿主验证](docs/verification.md)。

## [0.1.6] - 2026-12-17

### 改进

- 「按模型覆盖」行去掉「高级字段 / 常用字段」可见性切换：每行**直接展示全部可配置字段**（7 个标量输入框 + 「摘要模型」下拉框 + 「覆盖模型」下拉框），不再有隐藏字段导致的「已保存却看不见」问题；同步移除 `BASIC_FIELDS`、`expanded` state 与 `advanced` / `basic` 字典项。
- 「删除」按钮从行首右侧移到**行卡片底部左对齐**（`rowFooter`），与字段区分离。

### 验证

- 61 项离线测试 + 13 项静态门禁（新增「不得恢复可见性切换、字段必须全展示、删除按钮必须在左对齐行底部」门禁）全绿。
- 真实宿主 11 项检查全绿；浏览器复验新增行后字段全展示、无切换按钮、删除按钮位于行底部左侧且功能正常，配置未被改动。详见 [宿主验证](docs/verification.md)。

## [0.1.5] - 2026-12-17

### 改进

- 「按模型覆盖」每行的 `Provider` / `Model` 两个输入框也合并为**一个**下拉选择器（`Target model` / 「覆盖模型」），与全局的「摘要模型」共用同一个 `RouteSelect` 组件和 `remote.models.catalog()` 目录：按供应商分组、保留已保存但不可用的路由、支持 `Custom…` 单文本框兜底。
- 行的默认项文案为 `选择模型…` / `Select a model…`（行必须明确指定目标，不能继承）；未选模型时保存提示改为「请选择要覆盖的模型。」。
- 行路由的自定义模式用 UI-only 暂存键 `routeMode` / `routeText` 记录，`wireOf` 仍只输出 `provider` / `model`，落盘格式不变。
- 去掉不再使用的 `provider` / `model` / `providerPlaceholder` / `modelPlaceholder` 字典项，中英文键集保持一致。

### 验证

- 60 项离线测试 + 12 项静态门禁（新增「按模型行必须用单个分组选择器、不得回到两个输入框」门禁）全绿。
- 真实宿主 11 项检查全绿；浏览器复验行选择器的目录选项、选中后预算预览目标同步更新、`Custom…` 兜底与回滚，配置未被改动。详见 [宿主验证](docs/verification.md)。

## [0.1.4] - 2026-12-17

### 改进

- 「摘要模型」不再拆成 `summarizationProvider` / `summarizationModel` 两个输入框：改为**一个**按供应商分组的下拉选择器，与官方设置页「子智能体默认模型」的交互一致。默认项直接写明 `默认 继承对话模型`，替代原先语义含糊的「留空 = 继承」。
- 下拉项来自宿主 `remote.models.catalog()`（按 provider 名分组、显示 model 名），并保留「已保存但当前不可用」的历史路由；没有模型目录时可用「自定义」以单一 `provider/model` 文本框填写。该目录通过 `ctx.get('remote.models')` **可选**读取，不加入 `inject` 声明，缺服务时设置页不会空白。
- 按模型覆盖行的默认项会显示实际继承值（如 `继承 custom-p/custom-m`），全局默认未设置时仍显示 `默认 继承对话模型`。
- 无实质默认值的其它字段（如 `retainTokens`）提示文案改为 `留空 = 使用默认` / `empty = use default`；中英文文案同步。

### 验证

- 57 项离线测试 + 11 项静态门禁（新增「摘要选择器必须是单个分组控件、不得拆成两个输入框」门禁）全绿。
- 真实宿主 `npm run verify:host -- --headless`（11 项）全绿；真实浏览器复验了目录分组、目录选项选中、`Custom…` 自定义输入与继承态回滚，记录见 [宿主验证](docs/verification.md)。

## [0.1.3] - 2026-12-17

### 改进

- 空输入框不再统一写「留空 = 继承」，改为用 placeholder 展示**实际生效的默认值**：全局默认区显示 `默认 0.8` 这类官方默认值，按模型覆盖行显示 `继承 0.42` 这类继承值（跟随上方尚未保存的全局默认）。
- 官方默认值由 host 侧 `describe` 的 `upstreamDefaults` 提供，来源仍是 `policy-schema.js` 的 `UPSTREAM_DEFAULTS`；client 带一份相同的兜底常量，用于尚未重启的常驻宿主，并由 `scripts/check.mjs` 新增门禁保证两者不漂移。
- `retainRatio` / `retainTokens` 互斥：一旦 `retainTokens` 生效，不再展示会误导的 `0.16` 比例默认值；无实质默认值的字段（如摘要 provider/model）仍显示「留空 = 继承」。
- 中英设置页说明文案同步更新，README 与配置文档说明 placeholder 语义。

### 验证

- 真实浏览器刷新后：全局字段显示 `default 0.8` / `default 0.16` / `default 65536` / `default 1`；新增按模型行显示 `inherits 0.42` / `inherits 65536` / `inherits 0.16`；控制台零错误。
- 53 项离线测试（含新增的默认值与继承值断言）+ 10 项静态门禁全绿。

## [0.1.2] - 2026-12-17

### 修复

- 修复设置页空白：`Field` 组件在模块作用域内引用了 `apply()` 内部才存在的翻译函数 `t`，渲染时抛 `t is not defined`，被 `settings.section` 的错误边界吞成空白面板。现在 `t` 作为 prop 传入。
- 冒烟测试扩展为「渲染树中每个函数组件都能用其 props 独立渲染」，可在离线阶段抓到同类作用域错误；`flatten` 同时修正了数组子节点未展开的问题。

### 验证

- 真实浏览器（Firefox headless，指向已安装的 `web` profile 宿主）中打开设置 → Compaction policy，页面完整渲染、控制台零错误；修改 `thresholdRatio` 为 `0.42` 并点击保存，得到「已保存」提示、`revision` 从 0 变 1、`policies.json` 原子落盘（`0o600`），`describe` 返回同样的策略。

## [0.1.1] - 2026-12-17

### 修复

- 兼容把 `@deepseek-ai/dsh-compaction-basic` 挂成**顶层 host 行**的 profile（如 `headless`）。这类行没有 `config.plugins` 树，且 `config` 缺省时 `internal/config` 的 `next()` 返回 `undefined`；原实现只改配置树，导致引擎拿不到插件策略。现在对识别到的引擎 fiber 自身也做一次幂等注入，`undefined` 视作空配置。

### 新增

- `npm run verify:host`：对真实 DSH 宿主（rc 构建产物）做集成验证，覆盖加载期注入、RPC、client half 注册，以及可选的、用内置 Messages 兼容 mock 跑通的无密钥 headless 对话。用法见 [宿主验证](docs/verification.md)。
- [宿主验证记录](docs/verification.md)：`0.3.0-rc.3` 上的验证步骤与结果。

## [0.1.0] - 2026-12-17

首个版本。

### 新增

- 插件自有配置文件 `<DSH_HOME>/storages/dsh-better-compaction-settings/policies.json`，原子写入、`0o600` 权限、基于 `revision` 的乐观并发。
- 加载期 `internal/config` waterfall，把全局默认策略与 `modelPolicies` 注入官方 `dsh-compaction-basic` 行的构造配置；不改写任何 preset / profile / patch 配置。
- `settings.section` 设置页与插件详情页入口，支持按精确 `provider + model` 编辑全部 9 个策略参数、增删覆盖行、预算预览与冲突提示。
- 单一 `webServer` 路由 `/plugins/dsh-better-compaction-settings/rpc`，提供 `describe` / `replace` / `preview`，含同源、方法、大小与 owner 校验。
- 保存后通过 `fiber.update(raw, true)` 重新解析已挂载引擎，无需重启 DSH；失败只告警不回滚文件。
- 离线回归测试与静态门禁脚本，GitHub Actions CI（Node 24，Linux / Windows）。
