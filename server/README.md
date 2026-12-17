# dsh-better-compaction-settings（服务端插件）

插件自有配置文件 + RPC + 加载期配置注入，按精确 `provider/model` 定制官方 `dsh-compaction-basic` 的压缩参数；不改写任何 preset、profile 或 patch 配置。

设置页由独立的客户端插件 [`dsh-better-compaction-settings-client`](../README.md) 提供，两个插件需要同时安装。

配置格式、约束与注入原理见仓库根目录的 [README](../README.md) 与 [配置说明](../docs/configuration.md)。
