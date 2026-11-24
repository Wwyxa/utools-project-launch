import { createRequire } from 'node:module';
import { createPreloadLoader } from './load-preload.mjs';

const require = createRequire(import.meta.url);
const probes = {
  'git.js': `Object.assign(globalThis, {
    parseGitWorktreePorcelain, parseGitWorkspaceStatus, parseGitWorkspaceConfig, parseGitWorkspaceIndex,
    isGitWorkspaceObjectId, runGitWorkspaceWorkerPool, runGitWorkspaceCommand, gitWorkspaceFailure,
    gitWorkspacePathsEqual, chunkGitPathspecs, discardGitFile, discardGitFiles, readGitStatusEntries,
    stageGitFiles, unstageGitFiles,
  });`,
  'git-diff.js': 'Object.assign(globalThis, { parseGitWorkingTreeFiles });',
  'git-integration.js': 'Object.assign(globalThis, { gitIntegrationResult });',
};

export function createPreloadSandbox(moduleOverrides = {}) {
  const sandbox = {
    Buffer,
    CustomEvent: class {
      constructor(type, options = {}) {
        this.type = type;
        this.detail = options.detail;
      }
    },
    TextDecoder,
    clearTimeout,
    console: { warn() {}, error() {}, log() {} },
    process: { env: { ...process.env }, execPath: process.execPath, platform: process.platform, once() {}, exit() {} },
    require(moduleName) {
      if (Object.hasOwn(moduleOverrides, moduleName)) return moduleOverrides[moduleName];
      if (moduleName === 'electron') {
        return {
          shell: { openExternal: () => Promise.resolve(), openPath: () => Promise.resolve(), showItemInFolder() {} },
        };
      }
      return require(moduleName);
    },
    setTimeout,
    window: {
      dispatchEvent() {},
      localStorage: { getItem: () => null, setItem() {} },
      utools: { onPluginOut() {} },
    },
  };
  sandbox.globalThis = sandbox;
  createPreloadLoader(sandbox, sandbox.require, probes)();
  return sandbox;
}
