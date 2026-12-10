# pi-subagents fork: backlog branch triage (2026-12-10)

Fork: r-irbe/pi-subagents. Upstream: nicobailon/pi-subagents.
Snapshot: fork main c3e43036, upstream main aaddb33d (#3460), taken
2026-12-10 ~14:00 UTC with `git ls-remote` and a blobless clone.

## Summary

- The fork has 357 branches. 354 have the same head SHA as the upstream
  branch with the same name. They are copies of upstream branches made by
  the fork, not fork work. 62 of them are already ancestors of upstream
  main; 292 are not.
- All 12 `backlog/*` branches (and `docs/backlog-2026-12-06`) are in that
  set. Every commit on them is by the upstream maintainer (Nico Bailon).
  The fork has no work of its own on them.
- Only 3 fork branches differ from upstream:

| Branch | Head | Own commits | State | Triage |
|---|---|---|---|---|
| `main` | c3e43036 | f4baf471 (+2 merges) | 3 ahead / 1 behind upstream main | Keep. Merging upstream main (#3460) is conflict-free (`git merge-tree` exit 0). |
| `fix/native-child-context` | a6cae929 | f4baf471 | Merged into fork main by fork PR #1 | Handled by the PR-hygiene pass. Not touched here. |
| `feat/typed-tools` | e1b83fc7 | none | Stale copy: 0 ahead / 1 behind upstream `feat/typed-tools` (ca72727a); upstream shipped it as #3460 | No fork work. Can be deleted. |

- `f4baf471` (fix(child-context): bind native child context across extension
  reloads; 10 files, +549/-16, with tests) is the fork's only contribution.
  It has no upstream PR (`gh pr list -R nicobailon/pi-subagents --author
  r-irbe` returns none).

## Upstream `backlog/*` branches (read-only, for reference)

ahead/behind is measured against upstream main aaddb33d.

| Branch | Ahead/behind | Tip | Date | Subject |
|---|---|---|---|---|
| backlog/fleet-resume-keybindings | 1/1483 | f9c649fe | 2026-08-10 | fix: restore fleet history and keybindings |
| backlog/issue-1402-workflow-summary | 1/1200 | b3ef1875 | 2026-08-23 | fix: stringify workflow child results |
| backlog/issue1502-advisor-builtin-definition | 1/1152 | 0b461d2a | 2026-08-25 | fix: resolve advisor builtin alias in model listings |
| backlog/issue1862-model-exclusion-refresh | 1/946 | 4050aa21 | 2026-09-04 | fix: ignore stale model-missing exclusions |
| backlog/residual-issue-1981 | 3/870 | f5f82717 | 2026-09-05 | test(setup): report bounded lifecycle failure evidence |
| backlog/residual-pr-1972 | 4/874 | 14e22968 | 2026-09-05 | test(extension): dispatch every registered lifecycle hook |
| backlog/residual-pr-1974 | 2/875 | 9945953f | 2026-09-05 | docs(changelog): credit unconfigured runtime load fix |
| backlog/residual-pr-1982 | 3/874 | be3df748 | 2026-09-05 | fix(supervisor): retain unaccepted progress notifications |
| backlog/residual-pr-1983 | 5/872 | 91919666 | 2026-09-05 | fix(workflow): settle steering before terminal publication |
| backlog/resume-2049 | 4/816 | bc3217c5 | 2026-09-09 | chore: integrate reviewed theme and fixture fixes |
| backlog/resume-2058 | 2/818 | 40620106 | 2026-09-09 | chore: integrate reviewed footprint changes |
| backlog/resume-2085 | 4/814 | b120bc0e | 2026-09-09 | chore: resolve standalone changelog integration |
| docs/backlog-2026-12-06 | 8/16 | 6c76d977 | 2026-12-06 | Merge main into docs/backlog-2026-12-06 |

These belong to the upstream maintainer. They are 800-1500 commits behind
and are not fork work.

## Proposed actions (operator decision; none taken)

1. Sync fork main with upstream main (one conflict-free merge of #3460).
2. Delete the 354 copied upstream branches and `feat/typed-tools` from the
   fork, keeping `main` and `fix/native-child-context`. Every one of them is
   still on upstream, so deleting them loses nothing.
3. Decide whether `f4baf471` should go upstream as a PR. It needs operator
   OK first.

## Not covered

- The irbestation worktree `~/code/worktrees/pi-subagents-child-context`
  (inventory: 2 untracked files on `fix/native-child-context`) could not be
  inspected because ssh to irbestation timed out.
