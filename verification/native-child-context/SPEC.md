# Native child context host: EARS specification

Scope: `src/runs/shared/native-child-context.ts` (the host and its loader composition) and
`src/api/native-child-context.ts` (the consumer query, `getNativeChildContext`).
Lean model: `lean/NativeChildContext/Host.lean`.

Each requirement names the place that proves it:
- **L**: a Lean theorem;
- **U**: an existing upstream-style unit test in `test/unit/native-child-context.test.ts` or
  `test/integration/native-child-context-reload.test.ts`;
- **P**: a planned fast-check property (increment 2).

## Host (`nativeChildContextExtension`)

| Id | EARS requirement | Evidence |
|---|---|---|
| NCC-1 | While the host is not disposed, when a consumer emits a version-1 query with a `respond` function, the host shall call `respond` exactly once, with an active context or `{version: 1, kind: "native-child-unavailable", generation}`. | L `query_answers_iff_not_disposed`; U; P |
| NCC-1a | When a query payload is not an object, or its `version` is not 1, or it has no `respond` function, the host shall not respond. | P (fuzz S5) |
| NCC-2 | When the host answers with an active context, that context's `generation` shall equal the host's current generation. | L `active_answer_is_current` |
| NCC-3 | When a reload begins (`beginReload`), the host shall advance its generation by one and answer unavailable until an adapter of the new generation starts. | L `reload_makes_unavailable`, `gen_monotone`; U |
| NCC-4 | If a `session_start` arrives at an adapter whose captured generation is not the current one, then the host shall not change its state. | L `stale_start_is_noop`, `old_adapter_cannot_activate`; U |
| NCC-5 | If a second `session_start` arrives at an adapter that already started, then the host shall answer unavailable, and that adapter shall never activate again. | L `second_start_denies`; U |
| NCC-6 | When a required-extension lifecycle error is reported (`unavailable`), the host shall answer unavailable. | L `lifecycle_error_makes_unavailable` |
| NCC-7 | The host's generation shall never decrease. | L `gen_monotone` |
| NCC-8 | When the host is disposed, the host shall stop answering queries, and no later event shall make it answer again. | L `disposed_absorbing`; U |
| NCC-9 | When the host answers with an active context, the context shall be the one recorded by a started adapter whose `lifecycleId` it carries. | L `active_owned_by_started_adapter` |
| NCC-10 | When `session_shutdown` arrives at the current-generation adapter that owns the active context, the host shall answer unavailable. | L (step definition), P |

## Loader composition (`childContextResourceLoader`)

| Id | EARS requirement | Evidence |
|---|---|---|
| LDR-1 | When `reload()` is called on the composed loader, it shall call `beginReload` (when a controller exists), then the delegate's `reload` with the same arguments, then `validate`, in that order. | P (bisimulation S4) |
| LDR-2 | If the delegate's `reload` rejects, then the composed loader shall reject with the same error and shall not call `validate`. | P |
| LDR-3 | When any member other than `reload` is read, the composed loader shall return the delegate's member, with functions bound to the delegate. | P |
| LDR-4 | Where no controller is given, the composed loader shall behave like the old inline sequence: `reload`, then the required-extension checks (load errors, then provider flush, then presence). Errors and their messages shall be the same. | P (bisimulation S4; see the note on check order) |

Note on LDR-4: f4baf471 moved the presence check into `validate`, before the provider flush.
That changed the first-open error order, and upstream's test "rejects a required
provider-registration failure before requested-model resolution" caught it. 28ec721d restores
the old order on the first open: load errors, then the flush, then presence. Every later reload
checks load errors and presence inside `reload()`. The bisimulation harness (S4) must show that
the first open now matches upstream's trace exactly.

Property tests live in `properties/` (`npm test` in this directory; set `FC_NUM_RUNS` to
change the number of runs):
- `host.test.ts`: NCC-1..10, as a refinement check against a TypeScript port of the Lean `step`;
- `query.test.ts`: QRY-1..5;
- `loader.test.ts`: LDR-1..3.

## Consumer query (`getNativeChildContext`)

| Id | EARS requirement | Evidence |
|---|---|---|
| QRY-1 | When no responder answers, the query shall return `undefined`. | U; P |
| QRY-2 | If more than one responder answers (even with equal values), then the query shall throw "Multiple native child context responders". | U; P |
| QRY-3 | If the only reply has `kind: "native-child-unavailable"`, then the query shall throw "mandatory but unavailable". | U; P |
| QRY-4 | If the reply is not a plain object, has extra, symbol, non-enumerable or accessor keys, or has an invalid version, kind, host, ids (empty, longer than 4096 characters, or containing NUL), generation or childIndex, or invalid binding JSON, then the query shall throw. | U (partial); P; fuzz S5 |
| QRY-5 | When the reply is valid, the query shall return a deeply frozen copy with normalized bindings, and shall not return the responder's own object. | P |
