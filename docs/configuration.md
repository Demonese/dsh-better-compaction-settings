# 配置指南

[返回 README](../README.md) · [架构说明](architecture.md) · [开发与发布](development.md)

## 配置文件

```
<DSH_HOME>/storages/dsh-better-compaction-settings/policies.json
```

`<DSH_HOME>` 默认 `~/.dsh`。可用环境变量 `DSH_BETTER_COMPACTION_SETTINGS_FILE` 指定绝对路径覆盖（测试与特殊部署用）。文件不存在时按空配置处理，**不会自动创建**，直到第一次在设置页保存。

权限与写入：目录 `0o700`、文件 `0o600`，临时文件 + `rename` 原子替换，Windows 下自动重试瞬时文件锁错误。

### 完整形状

```json
{
  "version": 1,
  "revision": 3,
  "defaults": {
    "thresholdRatio": 0.75
  },
  "modelPolicies": [
    {
      "provider": "deepseek-official",
      "model": "deepseek-v4-flash",
      "thresholdRatio": 0.7,
      "headroomTokens": 4096,
      "retainTokens": 2048,
      "maxTokens": 4096
    }
  ],
  "updatedAt": "2026-12-17T12:00:00.000Z"
}
```

| 顶层字段 | 说明 |
| --- | --- |
| `version` | 固定 `1`；其它值会被拒绝并告警。 |
| `revision` | 单调递增的乐观并发栅栏，由插件维护；手改时保持整数即可。 |
| `defaults` | 全局默认策略，形状为下方 9 个字段的部分集合；留空沿用官方默认。设置页空输入框的 placeholder 会显示实际生效的默认值，按模型覆盖行则显示继承值；界面不区分基础/高级字段，全部直接展示。`summarizationProvider` / `summarizationModel` 在界面上合并为一个分组下拉框，每行的 `provider` / `model` 同样用一个分组下拉框选择。 |
| `modelPolicies` | 精确 `{ provider, model, ...policy }` 覆盖列表，最多 128 行。 |
| `updatedAt` | 最近一次写盘的 ISO 时间戳，插件自动生成。 |

`defaults` 与 `modelPolicies` 是本插件**权威**的配置：它们会覆盖官方后端行 `config` 里的同名字段，但保留 `auto` 等其它键。

## 策略字段

与官方 `BasicCompactionConfig` / `ModelCompactPolicyConfig` 完全一致。设上下文窗口 `W`、生效输出预留 `O`、余量 `B = headroomTokens`：

```
thresholdTokens = floor(min(W × thresholdRatio, W − O − B))
retainTokens    = retainTokens ?? floor((W − O) × retainRatio)
```

| 字段 | 默认 | 类型 | 说明 |
| --- | --- | --- | --- |
| `thresholdRatio` | `0.8` | `(0, 1]` | 触发压力线比例。 |
| `headroomTokens` | `65536` | 非负整数 | 输出预留之外的额外压力余量。小窗口模型必须调小，否则 `W − O − B ≤ 0`。 |
| `retainRatio` | `0.16` | `(0, 1]` | 逐字保留近期历史占 `W − O` 的比例；必须小于解析后的 `thresholdRatio`。 |
| `retainTokens` | — | 非负整数 | 逐字保留的绝对预算；与 `retainRatio` **互斥**。 |
| `summarizationProvider` | `''` | 字符串 | 摘要供应商；必须与 `summarizationModel` 同时设置或同时为空。 |
| `summarizationModel` | `''` | 字符串 | 摘要模型；空对表示跟随会话模型。 |
| `maxTokens` | `headroomTokens` | 正整数 | 摘要输出上限，含可能被计入的推理 token。 |
| `compactionRetries` | `1` | 非负整数 | 压力仍高于阈值时的额外压缩尝试。 |
| `maxOverflowRetries` | `1` | 非负整数 | `CONTEXT_WINDOW_EXCEEDED` 后的最大重试；`0` 只禁用恢复。 |

约束（与官方 `resolveConfig()` 一致，违反会在保存时报错）：

- 未知键被拒绝；`provider` / `model` 必须是非空字符串（≤ 200 字符）。
- `provider + model` 组合不得重复。
- `retainRatio` 与 `retainTokens` 互斥（含与 `defaults` 合并后的有效性检查）。
- `summarizationProvider` / `summarizationModel` 必须成对且同时为空或同时非空。
- `retainRatio` 必须小于解析后的 `thresholdRatio`（逐行按继承后的值检查）。
- ratio 必须是 `(0, 1]` 的有限数；token / 重试类字段必须是整数。

## 按模型匹配语义

`resolveTargetPolicy` 在宿主侧用 `provider === && model ===` 做**精确匹配**，没有通配或前缀。未匹配的行使用 `defaults` 合并官方默认值。因此：

- 同一 provider 下的不同 model 需分别配置。
- 面板里的「预算预览」按同样规则合并，可用来验证某行实际生效的阈值。
- 模型切换时的压力检查会用**目标模型**的容量与策略解析，所以给小窗口模型单独设 `headroomTokens` / `maxTokens` 很关键（参照宿主升级指南 `model-switch-compaction`）。

## RPC

```
POST /plugins/dsh-better-compaction-settings/rpc
content-type: application/json
```

请求 `{ "method": "...", "params": {...} }`，响应 `{ "ok": true, "value": ... }` 或 `{ "ok": false, "error": { "code", "message" } }`。

| method | params | 返回 |
| --- | --- | --- |
| `describe` | — | 文档 + `path` + `sizeBytes` |
| `replace` | `{ defaults, modelPolicies, expectedRevision }` | 最新 describe + `reload` |
| `preview` | `{ defaults, modelPolicies, route?, contextWindow, reservedCompletionTokens? }` | `{ policy, spec }` |

错误码：`invalid-document` / `invalid-policy` / `unsupported-version` / `duplicate-route` / `conflict` / `io` / `corrupt-document` / `invalid-capacity` / `bad-request` / `unknown-method` / `body-too-large` / `forbidden` / `method-not-allowed` / `internal`。

## 典型配置

**给 1M 窗口模型更早压缩**：`{ "provider": "...", "model": "...", "thresholdRatio": 0.6, "headroomTokens": 65536 }`。

**给小窗口模型腾出空间**：`{ "provider": "local", "model": "small-context", "thresholdRatio": 0.7, "headroomTokens": 4096, "maxTokens": 4096, "retainTokens": 2048 }`。注意 `W − O − headroom` 必须为正，且 `retainTokens < thresholdTokens`。

**换用轻量摘要模型**：`{ "provider": "...", "model": "...", "summarizationProvider": "deepseek-official", "summarizationModel": "deepseek-v4-flash" }`，两项必须同时给出。

## 手改文件

插件在每个注入与 RPC 边界重新读盘，所以手改后下一次压缩决策即生效；已挂载引擎的配置要等下次保存（或重启 DSH）才刷新。手改时请遵守上面的形状与约束：文件不合法时插件会告警并回落到 preset 配置，设置页显示读取失败。
