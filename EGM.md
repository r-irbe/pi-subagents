# Engineering Grounding Manual (EGM)

`pi-subagents` is a Pi extension for single-agent delegation, async/background runs, worktree isolation, watchdog monitoring, and scripted multi-agent workflows.

## Interface

- **Extension entrypoint**: [index.ts](index.ts) (routes between [src/extension/index.ts](src/extension/index.ts) and [src/extension/herdr-pi-bridge.ts](src/extension/herdr-pi-bridge.ts) when `HERDR_PI_MODE=1`, or no-ops when `PI_SUBAGENT_CHILD=1`).
- **Package exports and CLI**: Declared in [package.json](package.json):
  - `bin`: `pi-subagents` -> [install.mjs](install.mjs) (`npx pi-subagents`, `--remove`, `--help`)
  - Subpath exports (`./background-work`, `./agents`, `./delegation`, `./preflight`, `./control-channel`, `./intercom-bridge`, `./shared-types`, etc.) mapped to `src/api/*.ts`.
- **Registered LLM tools**:
  - Core ([src/extension/core-tools.ts](src/extension/core-tools.ts)): `subagent`, `subagent_wait`, `subagent_workflow`, `subagent_agents`, `subagent_status`, `subagent_steer`, `subagent_resume`, `subagent_stop`, `subagent_reply`.
  - Rare/advanced ([src/extension/rare-tools.ts](src/extension/rare-tools.ts)): `subagents`, `subagent_schedule`, `subagent_mission`, `subagent_lane`, `subagent_worktree`, `subagent_agent_edit`, `subagent_refine`, `subagent_watchdog`, `subagent_inspector`, `subagent_project`, `subagent_spawn_budget`, `subagent_child_command`, `subagent_dismiss`.
- **Registered slash commands**: `/subagents`, `/run`, `/subagent-cost`, `/subagents-doctor`, `/subagents-inspect-rpc`, `/subagents-guide`, `/subagents-refine`, `/subagents-fleet`, `/subagents-detach`, `/subagents-stop`, `/subagents-steer`, `/subagents-models`, `/subagents-profiles`, `/subagents-load-profile`, `/subagents-refresh-provider-models`, `/subagents-generate-profiles`, `/subagents-check-profile`, `/subagents-watchdog`, `/prompt-workflow`, `/pi-subagents-bridge`.

## Invariants

- **Version-reload guard**: [index.ts](index.ts) compares `readInstalledPackageVersion()` against `loadedPackageVersion` and throws on mismatch so `/reload` cannot mix stale in-memory modules with an updated install.
- **Child recursion guard**: When `PI_SUBAGENT_CHILD === "1"`, [index.ts](index.ts) skips registering the parent extension inside child sessions.
- **Capability and tool pinning**: Subagent launches enforce capability ceilings, declared tool plans, and isolated child contexts via `src/api/capability-ceiling.ts` and `src/extension/declaration-pinning.ts`.
- **ESM / Node 24 TypeScript execution**: Source and tests run with `node --experimental-strip-types` and `oxlint` configured via [.oxlintrc.json](.oxlintrc.json).

## Side Effects

- **Installer**: [install.mjs](install.mjs) clones or pulls `pi-subagents` into `~/.pi/agent/extensions/subagent` (or removes it with `--remove`).
- **Child processes and IPC**: Spawns Pi child processes, workflow script workers (`workflow-script-worker.cjs`, `workflow-script-process.cjs`), and optional Herdr pane-native bridges.
- **Filesystem and git**: Manages run/schedule/mission state, temporary artifacts, and git worktrees for isolated subagent execution.

## Verification

Defined in [package.json](package.json) and [.github/workflows/test.yml](.github/workflows/test.yml):

- Typecheck: `npm run typecheck` (`tsc --noEmit`)
- Lint: `npm run lint` (`oxlint index.ts src scripts`)
- Unit tests: `npm test` / `npm run test:unit` (`node --experimental-strip-types --import ./test/support/isolated-temp-root.mjs --test test/unit/*.test.ts`)
- Integration tests: `npm run test:integration`
- Package build: `npm run build:pkg`
