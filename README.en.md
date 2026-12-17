# Better compaction settings

**Tune context-compaction policy per model without copying a whole preset.**

DeepSeek Harness's shipped backend `@deepseek-ai/dsh-compaction-basic` accepts exact `{ provider, model }` policy overrides (`modelPolicies`), but only through Cordis composition config. Patch `config` blocks **replace the complete entry config**, so changing one compaction parameter means duplicating the entire agent preset.

This plugin keeps those parameters in a **plugin-owned config file** and exposes a Settings page to edit them. At load time it injects them into the shipped backend via Cordis's global `internal/config` waterfall. No preset, profile, or patch config is rewritten.

The project is **two independent plugins** in one repository; install both:

| Directory | Package | Role |
| --- | --- | --- |
| `server/` | `dsh-better-compaction-settings` | Host half: config store, RPC, `internal/config` injection, engine self-discovery reload |
| `client/` | `dsh-better-compaction-settings-client` | Browser half: settings page, i18n, model catalog |

The client plugin declares its Harness Client package dependencies through `dsh.client.inject` (so the boot graph materializes official controls/services first), peer-depends on the server plugin, and only talks to the server plugin's RPC route. The root `package.json` is a private workspace container with dev/verification scripts only.

## What it does

- Per-model overrides with exact `provider + model` matching; unlisted models inherit the global defaults.
- Global default overrides for the upstream defaults.
- Budget preview: given a context window and output reservation, show the effective threshold and verbatim-tail budget.
- Save takes effect immediately: mounted engines are re-resolved, no DSH restart. In-flight compactions keep the policy they started with.
- Optimistic concurrency via a `revision` fence, so a second window cannot silently overwrite edits.
- Does not replace `ctx.compaction`, emit session events, or change the surface.

## Install

Requires DeepSeek Harness `>=0.2.2-rc.1 <1.0.0-0` and Node.js `^24.22.3 || >=26.13.1`.

```bash
dsh plugin --profile web add dsh-better-compaction-settings
dsh plugin --profile web add dsh-better-compaction-settings-client
```

Both patches stay incremental: `server/cordis.patch.yml` only inserts one row and touches no preset (no `config` copy, no load-order dependency); `client/cordis.patch.yml` inserts a single row to give the client-modules scanner a Loader entry. Injection matches by engine identity, so any preset that mounts the shipped backend — including ones added by other plugins — is covered without editing its config.

## Usage

Open **Settings -> Compaction policy**:

1. Fill the global defaults; grey placeholder text in an empty field shows the default that will actually apply (e.g. `default 0.8`).
2. Add per-model rows and pick the target provider/model from the "Target model" selector (grouped by provider, with a "Custom…" fallback), then fill the fields to override; all nine fields are always visible and empty fields show the value they inherit (e.g. `inherits 0.42`). "Summary model" uses the same grouped selector, whose default option reads `default: inherits conversation model`; each row's "Remove" button sits at the bottom left of the row.
3. Use "Budget preview" to see the resolved token budgets.
4. Save. If no running stock engine is detected, a restart prompt is shown.

### Look and feel

The page uses the stock Harness Client controls (`SettingsForm`, `SettingsValueField`, `Button`, `Input`) directly, including the official footer save button, the "Overridden" badge with reset, and the invalid-value state. Grouped selects and card chrome, which have no stock atom, mirror the official `--dsw-*` style tokens and follow the light/dark theme; the page adds no padding of its own on top of the host's settings outlet. Like any stock settings page, Save stays disabled until a staged edit exists and edits are discarded when you leave the page.

Field labels are localized (`触发阈值比例` / `Trigger threshold ratio`, etc.). The stock info button beside each label discloses the exact config key and its value rule, so labels can be matched against `policies.json` and the upstream docs. The per-row Remove button uses the official danger tokens, matching the stock "Delete" provider button on the Models settings page. The sidebar icon is `IconCompactOutlineMedium`, the same glyph as the stock `/compact` command, registered through `settings.section.icon`; hosts without stock primitives fall back to the shell's default gear.

The nine fields are exactly `BasicCompactionConfig`: `thresholdRatio`, `headroomTokens`, `retainRatio`, `retainTokens`, `summarizationProvider`, `summarizationModel`, `maxTokens`, `compactionRetries`, `maxOverflowRetries`.

## Config file

```
<DSH_HOME>/storages/dsh-better-compaction-settings/policies.json
```

Override with `DSH_BETTER_COMPACTION_SETTINGS_FILE`. File mode `0o600`, directory `0o700`, atomic temp-file + rename writes.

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

## How it works

```
Settings page --POST /plugins/dsh-better-compaction-settings/rpc--> policies.json
                                                                  |
                                                                  +--> fiber.update(raw, true)
                                                                        +--> internal/config waterfall
                                                                              +--> compaction-basic row's config.modelPolicies
```

`internal/config` is a global waterfall: it fires whenever any fiber resolves config. The plugin recognizes the engine by identity (`compaction-basic`) and injects by changing only the waterfall's return value, never `fiber.config`, so repeated resolution cannot accumulate overrides. Because the host creates preset rows concurrently and timing is not guaranteed, the plugin also discovers already-mounted engines through `internal/plugin` / `internal/status` events and a registry scan, re-resolving each with `update(raw, true)` — so an engine that resolves before the plugin is still covered, with no declaration required from that preset. See [Architecture](docs/architecture.md).

## Limitations

- Only affects the shipped `dsh-compaction-basic`; third-party compaction engines are out of scope.
- Each save remounts the mounted engine, briefly reloading `ctx.compaction` and `/compact`. Sessions and logs are unaffected.
- Host versions without `internal/config` or `Fiber.update` degrade to a warning and require a restart.
- Token accounting remains the upstream `tokenMeter` heuristic; this plugin changes policy only.

## Development

```bash
npm test
npm run check
npm run verify:host -- --dsh /path/to/@deepseek-ai/dsh/lib/bin.js --headless
npm run pack:release
```

`verify:host` boots a real DSH host for integration verification (including a
keyless local mock LLM turn); see [Host Verification](docs/verification.md).

See [AGENTS.md](AGENTS.md), [Configuration](docs/configuration.md), [Development](docs/development.md).

## License

[MIT](LICENSE)
