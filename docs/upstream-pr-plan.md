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

S0 rerun on irbestation after 28ec721d (fixes in §3a):
- typecheck and lint: green.
- `test:unit`: 16 failures. All 15 baseline failures are among them, plus "reports a repeated
  child follow-up as existing" (a 10 s wait). That test is flaky: it fails 1 of 5 runs on
  upstream base and passes 5 of 5 on sync.
- `test:integration`: 9 failures, all of them in the baseline set. The baseline itself has 17
  failures there, which vary with load.

The supervisor approved "no failures beyond the upstream baseline" as green (D-113). The
branch was merged into fork `main` with `--no-ff` as db7f5ecf (tree identical to 28ec721d;
`tsc` green on `main`).

### 3a. Fixes on `l12/sync-upstream-3460`

- ff5a122f: import `createRequiredChildExtensionIdentity` as a value.
- 28ec721d: restore three upstream changes that the a6cae929 merge dropped:
  - `disposeChildSession`;
  - the `register_mcp_server` exemption;
  - the first-open check order: presence after the provider flush.

  It also lists `./native-child-context` in the published-entrypoint test.

Each of these hunks belongs in the upstream PR, as part of f4baf471 rebased onto upstream.

## 4. Increments

1. **Done:**
   - plan;
   - S0 fixes;
   - S1 EARS spec (`verification/native-child-context/SPEC.md`);
   - S2 Lean 4 model with 9 theorems and the reachable-state invariant; `lake build` is green
     with no `sorry`, and the only axioms are `propext` and `Quot.sound`;
   - S3 fast-check properties. All 10 pass at 1k and 20k runs. The host refinement test caught
     a seeded model mutant and shrank it to 3 commands.
2. **Next, S4 bisimulation:**
   - drive the real `createDefaultChildSessionFactory` from upstream aaddb33d and from this
     branch with one fake SDK (the `releasedByHost` pattern in
     `test/unit/child-session-resource-cleanup.test.ts`);
   - use generated extension lists, load errors, required paths, queued providers and reload
     counts, with `nativeChildContext` unset;
   - record the trace of loader calls, thrown messages, `onExtensionError` events and
     disposals, and require the two traces to be equal.
3. **Next, S5 fuzzing:**
   - `fc.anything()` and fast-check's `fc.json()` as `extensionBindings`, through
     `normalizeExtensionBindings` and the query snapshot. The properties are: no crash except
     the documented `Error`s, idempotent normalization, and the JSON size and depth limits;
   - a 10-minute Jazzer.js run on the same entry points, as a tmux job on irbestation.
4. **Next, S6 mutation testing:**
   - StrykerJS with the command runner on `node --test`, mutating the three new source files;
   - two test sets: upstream-style tests alone (unit and integration native-child-context),
     then those plus the properties;
   - target a score of at least 80%, and record or kill every survivor. Run it as a tmux job on
     irbestation.
5. S7 performance, then S8 the narrowed PR package, then the operator decision on the
   upstream issue.
