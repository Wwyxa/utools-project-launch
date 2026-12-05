# Backend Directory Structure

## Preload

Use explicit CommonJS imports and exports in `public/preload/`. Resolve circular
module references at call time. `bridge.js` exposes `window.projectBridge`.

| Module                                                      | Ownership                                           |
| ----------------------------------------------------------- | --------------------------------------------------- |
| `foundation.js`                                             | Host paths, shared normalizers, platform primitives |
| `local-state.js`, `preferences.js`                          | Device-local files and preferences                  |
| `projects.js`, `migration.js`                               | Project documents, filesystem operations, migration |
| `processes.js`, `platform.js`, `environment-tools.js`       | Direct processes and host launch/detection          |
| `git.js`, `git-diff.js`                                     | Git commands, snapshots, diffs                      |
| `project-launch-service.js`                                 | Service install, discovery, HTTP client             |
| `ai.js`, `icon-packs.js`, `agent-tools.js`, `data-tools.js` | Feature-specific native operations                  |

Keep native implementations here. Vue calls Pinia, Pinia calls
`src/lib/projectBridge.ts`, and that adapter selects preload or browser fallback.
Keep shared contracts in `src/types.ts`; do not expose raw Node modules to UI.

Open folders through `showInFileManager` in `projects.js`, never
`shell.showItemInFolder` or `utools.shellShowItemInFolder`: on Windows those
always open Windows Explorer, so third-party file managers cannot take over.
The trade-off is that the entry is not selected.

`public/plugin.json` declares `preload.js`. `public/package.json` supplies the
CommonJS boundary. Copy preload files verbatim into the release.

## Go Service

| Directory                             | Ownership                                         |
| ------------------------------------- | ------------------------------------------------- |
| `service/cmd/project-launch-service/` | Arguments and OS signals                          |
| `service/internal/api/`               | Authenticated loopback HTTP protocol              |
| `service/internal/process/`           | Process identity, supervision, tree termination   |
| `service/internal/scheduler/`         | Delegated automation                              |
| `service/internal/state/`             | Atomic files, token, locks, encrypted state, logs |
| `service/internal/service/`           | Runtime wiring and lifetime                       |

The optional service owns delegated processes and automation. Git, ordinary
files, AI, project configuration, and plugin preferences stay outside it.
See [Project Launch Service](./project-launch-service.md).
