# Upstream PR plan: native child context across extension reloads

Branch: `l12/upstream-pr-prep` (fork r-irbe/pi-subagents).
Candidate: f4baf471 `fix(child-context): bind native child context across extension reloads`.
Target: nicobailon/pi-subagents `main`. Nothing goes upstream (no PR, issue or comment) until the operator approves it.

## 0. Upstream policy (read 2026-12-10)

- Upstream has no CONTRIBUTING file, no PR or issue templates, no code of conduct, and no
  written AI-use policy. The GitHub community profile is at 42%: it lists LICENSE and README only.
- `AGENTS.md` points every agent at `VISION.md` and calls it "the acceptance policy".
  For this change, the rules that bind are:
  - "Scope must earn size". PRs must be narrow, and "a large diff is a warning sign".
    Broad changes "need approval before they expand across launch paths, public APIs,
    persistence, or runner lifecycle code". Each PR proves one clear invariant.
  - "Compose before inventing". Name the existing path that gives the same outcome first.
  - "Compatibility is explicit". Hard cutovers, no shims. Tests prove the current contract.
  - "Performance is a product constraint". The change must not alter the prompt or tool
    definitions a child sends, and hot paths (launch, reload) need measurement.
  - "Evidence closes work" and "External agents earn trust". Fail closed.
- Practice seen on upstream (the last 30 external PRs, #3407-#3475):
  - Many outside contributors get merged.
  - Titles use conventional commits with a scope, e.g. `fix(fork): ...`.
  - Each PR is one focused fix.
  - The CHANGELOG uses a "Before ..., now ..." paragraph and "Thanks to @user (#N)".
  - Several feature PRs were closed rather than merged (#3431, #3428, #3418, #3464).
- AI use: there is no written rule. Upstream itself is developed with agents (many `codex/`
  and `cursor/` branches). We disclose anyway: the commit gets an `Assisted-by: AI agent`
  trailer, and the PR body says what a human verified.

### Consequence for this candidate

f4baf471 touches several surfaces at once:
- +549/-16 lines in 10 files;
- a new public export `pi-subagents/native-child-context`;
- the child launch path (`child-launch.ts`);
- the child session reload lifecycle (`child-session.ts`).

Under VISION.md that is a "broad change". It needs owner approval before a PR, so the first
upstream contact has to be an issue or design note, not a PR. We will hand the operator two
options:
- **(a)** propose the narrow invariant alone: required-extension checks run on every loader
  reload, not only the first open;
- **(b)** propose the full native-child-context API after the owner agrees in an issue.

Either way, all the verification below happens first, on fork branches.

## 1. Behaviour under change (summary)

1. **Old behaviour:** `openSession` checked required child extensions (load errors and
   presence) once, after the first `loader.reload()`. Later reloads were not re-checked.
2. **New behaviour:** a composing loader (`childContextResourceLoader`) wraps
   `DefaultResourceLoader`. Before every `reload()` it:
   - advances `generation`;
   - marks the context unavailable;
   - delegates the reload;
   - runs the required-extension check.

   A native child host answers the `pi-subagents:native-child-context:v1` query in exactly
   one of two ways, *active(snapshot)* or *unavailable(generation)*, until final disposal.
   After disposal the query gets no answer (absent).
3. `orderChildPromptHooks` puts the inline context extension first. For launches without
   `nativeChildContext`, the extension order is unchanged.

## 2. Verification programme

The tooling lives in `verification/native-child-context/` with its own `package.json`, so
nothing is added to upstream's dependencies. The upstream PR carries only source, upstream's
own `node:test` tests, and the docs.

| Step | Artifact | Tool | Gate |
|---|---|---|---|
| S0 | Sync with upstream #3460 and fix the fork-main merge break (see 3) | npm typecheck/lint/test:unit/test:integration on irbestation | all green |
| S1 | EARS spec of the context host protocol | `verification/native-child-context/SPEC.md` | every requirement maps to a test or a theorem |
| S2 | Lean 4 model of the host state machine | `verification/native-child-context/lean/` (Lean 4, no Mathlib) | `lake build`, no `sorry` |
| S3 | Property tests with fast-check | `verification/.../properties.test.ts` | each EARS requirement has a property; 10k runs |
| S4 | Bisimulation check, old vs new loader | fast-check model-based commands against both loader versions | the traces of the old and new loaders match on every command run (fast-check `commands`) when `nativeChildContext` is unset |
| S5 | Fuzzing the reply validator and binding JSON | fast-check `fc.anything()` + `fc.json()`; optional Jazzer.js | no crash, never accepts malformed replies |
| S6 | Mutation testing | StrykerJS (`@stryker-mutator/core`, command runner on `node --test`) scoped to the 3 new source files | mutation score ≥ 80%; survivors triaged |
| S7 | Performance | time `reload()` and child launch with and without the change on irbestation | no measurable regression; same prompt/tool bytes |
| S8 | PR package | narrowed diff, CHANGELOG entry, PR body with evidence | operator approval, then an upstream issue first |

### Model and properties (S1-S4)

**State.** The host has a `generation : Nat` and a phase:
`unavailable` | `active(sessionId, lifecycleId, generation)` | `disposed`.
An adapter flag records whether a startup has already happened.

**Events.** `reloadBegin`, `reloadOk`, `reloadFail`, `requiredMissing`,
`sessionStart(sessionId, capturedGeneration)`, `lifecycleError`, `dispose`, `query`.

**Invariants.**
- I1: `query` answers exactly once (active or unavailable) in every phase except
  `disposed`. In `disposed` it gets no answer.
- I2: after `reloadBegin`, the phase is `unavailable` until a `sessionStart` whose captured
  generation equals the current generation.
- I3: `sessionStart` with a stale generation changes nothing.
- I4: a second `sessionStart` on the same adapter is denied and changes nothing.
- I5: `generation` never decreases.
- I6: after `reloadFail`, `requiredMissing` or `lifecycleError`, the phase is `unavailable`.
- I7: `disposed` is absorbing.

**Bisimulation (S4).** With `nativeChildContext` unset, the composed loader and the old
inline checks must give the same observable trace on any command run (fast-check `commands`):
- the sequence of delegate calls;
- the extensions list and its order;
- the thrown error messages;
- the contents of `resolvedExtensionPaths`.

With `nativeChildContext` set, the trace of the new loader equals the old one plus re-checks
on every reload. That difference is the documented one.

## 3. Finding from S0 (2026-12-10)

Fork `main` (c3e43036, after the GitHub-UI merge a6cae929 "Merge branch 'main' into
fix/native-child-context") does not typecheck:
- `src/runs/shared/child-session.ts` calls `createRequiredChildExtensionIdentity` but keeps
  the old type-only import of `required-child-extensions.ts`;
- upstream moved the function there and imports it as a value;
- `tsc`: TS2552, and at runtime `ReferenceError` in `test/unit/required-child-extensions.test.ts`.

The sync branch repairs this import. Merging it into fork `main` waits for the full suite to
be green.

S0 run on irbestation (2026-12-10, `l12/sync-upstream-3460` ff5a122f vs upstream aaddb33d, same host):
- typecheck and lint are green on both.
- `test:unit`: sync 21 failures, base 15. The 15 base failures are environmental, and the sync
  run fails those same 15.
- `test:integration`: 17 failures on both, the same set.
- The 8 failures only on sync reproduce on the Mac, and pass on base. They come from f4baf471
  meeting newer upstream code, so `main` is **not** merged yet:
  - `package-manifest`: the published extension API entrypoints test;
  - `child-session-queued` (3);
  - `child-session-resource-cleanup` (1);
  - `nested-control` (5). Among them is "rejects a required provider-registration failure
    before requested-model resolution", which is the LDR-4 ordering difference in SPEC.md
    (the presence check now runs before the provider flush).

## 4. Increments

1. **This increment:** plan, S0 repair, S1 EARS spec, and the Lean 4 model with the
   invariant theorems (S2).
2. fast-check properties and the bisimulation harness (S3, S4), plus fuzzing (S5).
3. Stryker (S6) and performance (S7).
4. Narrowing and the PR package (S8), then the operator decision.
