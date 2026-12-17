# dsh-better-compaction-settings-client（客户端插件）

「上下文压缩参数」设置页：按模型覆盖、全局默认、预算预览、保存与重载。

- 通过 `dsh.client.inject` 声明依赖的 Harness Client 包，保证官方控件与服务的 factory 先于本包就绪。
- 通过 `peerDependencies` 依赖服务端插件 `dsh-better-compaction-settings`；所有配置读写都走服务端插件的 RPC 路由。
- 无 host 侧逻辑，`index.js` 仅作为可 import 的空壳 companion；`cordis.patch.yml` 只 insert 一行以给 Loader 一个入口。

详见仓库根目录的 [README](../README.md)。
