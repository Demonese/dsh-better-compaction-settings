# 更新日志

本文件记录用户可见的变更。格式基于 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循语义化版本。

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
