# Error Handling

## Bridge Results

Components call Store actions. The preload boundary validates external inputs
and returns the shared typed result for the operation; the Store converts
failure into visible state or project logs. Do not hide failed reads behind
successful empty values or throw raw process errors into templates.

- Git reads use `ProjectGitReadResult<T>` when an empty repository is valid.
  Transient command/parse failures preserve the previous complete snapshot;
  authoritative `not-a-repository` clears stale repository data.
- Every command required by a snapshot must succeed. A valid unborn repository
  is empty history, but one expected no-HEAD error cannot hide another failure.
- Launch results distinguish `launched: false` from a spawned process. Validate
  paths and selected launchers before spawning; a failed selection does not
  silently try another application.
- Environment detection stores one complete command (executable plus arguments). Normalize legacy `command` + `versionArgs` records on read; tokenize quotes/escapes and execute argv directly, preserving empty arguments and never evaluating paths as shell code.
- uTools does not inherit the login shell's `PATH` on macOS/Linux. Environment
  detection and the `gh auth token` import spawn argv with the environment from
  `resolveGitExecutionEnvironment()`, which resolves the login shell environment
  once and falls back to `process.env`. A direct spawn on the inherited
  environment misses nvm, pyenv and Homebrew tools: that was the bug fixed in
  June 2026 and reintroduced by `f98fbb5` after this rule was dropped from the
  spec. Keep the POSIX cases in `tests/environmentTools.test.ts` and
  `tests/githubAuth.test.ts` green, and smoke test macOS with nvm before a release.
- Custom launchers preserve quoted/empty arguments and substitute path placeholders
  after tokenization. Windows resolves bare commands with `where.exe`, skipping
  extensionless shims; batch launchers use literal argument transport. macOS
  `code`/`cursor` can use the app bundle CLI, otherwise retain PATH lookup as on
  Linux. Never evaluate substituted paths as shell code.
- Script discovery reports malformed package/Makefile input while keeping manual
  editing usable. Makefile discovery parses targets without executing `make`.
- Storage write/read-back failures remain failures. See
  [Storage Guidelines](./database-guidelines.md).

## Process Lifecycle

`public/preload/processes.js` owns direct process settlement and cleanup.
Emit exactly one terminal event, clear process bookkeeping on both close and
spawn error, and identify events by run and owner. One failed script must not
erase a running sibling's state.

A user stop is `STOPPED` even when tree termination returns a nonzero exit code.
Ordinary panel close/detach is not runtime termination. The current app uses
explicit stops and `onPluginOut(true)` for direct-process shutdown; preserve
long-running scripts across ordinary plugin-out events.

On Unix, stop the process group with bounded TERM-to-KILL escalation. Command
execution and environment checks must use the intended platform interpreter
and inherited PATH; apply project environment values afterward without logging
the full environment.

## Files and Git Writes

- File operations validate lexical and canonical paths under the project root.
  Reject direct symlink operations and root mutation; expected failures return
  typed results without optimistic disk changes.
- Git writes use executable/argv calls with `--` before pathspecs. Validate refs
  and commits in preload. Destructive retries require explicit confirmation and
  typed blockers such as `dirty-worktree` or `unmerged-branch`.
- Remote Git processes are asynchronous, time-limited, and noninteractive.
  Refresh after partial or failed mutations because Git may already have changed
  local refs or worktree state.
- Git operation guards must allow an isolated `REBASE_HEAD`, which can remain
  after a rebase; active `rebase-merge` / `rebase-apply` directories still block.
  Preflight checks must not delete residual metadata.

## Optional Service

An enabled but unavailable/incompatible service blocks delegated work while
unrelated plugin features remain usable. It must not fall back to a second
process/scheduler owner. See [Project Launch Service](./project-launch-service.md)
for protocol, encrypted-state, and recovery contracts.

## Verification

Use the matching existing check: `validate:git-commits`, `validate:git-workspace`,
`validate:git-diff`, `validate:project-files`, `validate:project-storage`, or
`validate:process-results`. Launcher failures are covered by
`tests/projectBridge.launchers.test.ts` and
`tests/projectBridge.externalApplications.test.ts`.
