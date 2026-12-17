# 更新日志

本文件记录用户可见的变更。格式基于 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循语义化版本。

## [0.1.0] - 2026-12-17

首个版本。

### 新增

- 插件自有配置文件 `<DSH_HOME>/storages/dsh-better-compaction-settings/policies.json`，原子写入、`0o600` 权限、基于 `revision` 的乐观并发。
- 加载期 `internal/config` waterfall，把全局默认策略与 `modelPolicies` 注入官方 `dsh-compaction-basic` 行的构造配置；不改写任何 preset / profile / patch 配置。
- `settings.section` 设置页与插件详情页入口，支持按精确 `provider + model` 编辑全部 9 个策略参数、增删覆盖行、预算预览与冲突提示。
- 单一 `webServer` 路由 `/plugins/dsh-better-compaction-settings/rpc`，提供 `describe` / `replace` / `preview`，含同源、方法、大小与 owner 校验。
- 保存后通过 `fiber.update(raw, true)` 重新解析已挂载引擎，无需重启 DSH；失败只告警不回滚文件。
- 离线回归测试与静态门禁脚本，GitHub Actions CI（Node 24，Linux / Windows）。
