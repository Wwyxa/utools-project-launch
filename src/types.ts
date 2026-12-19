export enum ProjectStatus {
  RUNNING = "RUNNING",
  STOPPED = "STOPPED",
  WARNING = "WARNING",
  ERROR = "ERROR",
}

export type Locale = "zh-CN" | "en-US";

export type ProjectCardStyle = "default" | "tiny";
export const PROJECT_TINY_CARD_BUTTON_COUNT_MIN = 0;
export const PROJECT_TINY_CARD_BUTTON_COUNT_MAX = 3;
export const PROJECT_TINY_CARD_BUTTON_COUNT_DEFAULT = 1;

export type ProjectKind = "node" | "python" | "go" | "executable" | "custom";

export type ProjectIconKey =
  | "node"
  | "vue"
  | "react"
  | "python"
  | "go"
  | "rust"
  | "java"
  | "docker"
  | "database"
  | "browser"
  | "terminal"
  | "backend"
  | "package"
  | "ai"
  | "android"
  | "linux"
  | "macos"
  | "windows"
  | "executable"
  | "custom";

export type DefaultTerminalKind =
  | "builtin"
  | "terminal-app"
  | "iterm2"
  | "warp"
  | "linux-terminal"
  | "windows-terminal"
  | "powershell"
  | "cmd"
  | "custom";
export type ExternalApplicationKind = "vscode" | "cursor" | "custom";
export type HostPlatform = "darwin" | "linux" | "win32" | "unsupported";
export type ProjectLaunchResultCode =
  | "launched"
  | "preview-unsupported"
  | "invalid-preference"
  | "invalid-custom-command"
  | "path-not-found"
  | "path-not-directory"
  | "application-unavailable"
  | "launch-failed";
export type ProjectVisibility = "public" | "private";
export type EnvironmentToolKey = "node" | "npm" | "pnpm" | "yarn" | "python" | "pip" | "go" | "git" | "docker";
export type EnvironmentToolStatus = "available" | "missing" | "error";
export type AiProviderKind = "utools" | "openai-compatible" | "anthropic-compatible";
export type AiPromptModeKind = "git-analysis" | "commit-message" | "pr-description";
export const PROJECT_DETAILS_TAB_IDS = ["info", "scripts", "automation", "files", "git", "memo"] as const;
export const PROJECT_DETAILS_TAB_REORDER_COACH_MARK_VERSION = 1;
export const PROJECT_DETAILS_TAB_DEFAULT_COACH_MARK_VERSION = 1;
export const PROJECT_MAX_RELATED_PROJECTS = 5;
export type ProjectDetailsTabId = (typeof PROJECT_DETAILS_TAB_IDS)[number];
export type TinyCardActionTrigger = "hover" | "contextmenu";
export type IconPackId = "builtin" | "vscode-icons-derived";
export type IconPackColorMode = "light" | "dark";
export type IconPackFallbackPolicy = "lucide" | "omit";

export interface IconPackIconVariant {
  dark: string;
  light?: string;
}

export interface IconPackMappings {
  fileNames: Record<string, IconPackIconVariant>;
  fileSuffixes: Record<string, IconPackIconVariant>;
  folderNames: Record<string, IconPackIconVariant>;
  folderNamesExpanded: Record<string, IconPackIconVariant>;
  defaults: {
    file: IconPackIconVariant;
    folder: IconPackIconVariant;
    folderExpanded: IconPackIconVariant;
  };
}

export interface IconPackAsset {
  format: "svg" | "png";
  encoding: "base64";
  data: string;
}

export interface IconPackNotice {
  id: string;
  license: string;
  text: string;
  appliesTo: string;
}

export interface IconPackManifest {
  schemaVersion: 1;
  id: string;
  name: string;
  version: string;
  minHostVersion?: string;
  source: {
    repository: string;
    version: string;
    url: string;
  };
  mappings: IconPackMappings;
  assets: Record<string, IconPackAsset>;
  notices: IconPackNotice[];
}

export type IconPackStatusState = "installed" | "unavailable" | "invalid";

export interface IconPackStatus {
  selectedPackId: IconPackId;
  installedPackId: IconPackId | null;
  installedVersion: string | null;
  state: IconPackStatusState;
  active: boolean;
  message?: string;
  updateAvailable?: boolean;
  latestVersion?: string;
}

export interface IconPackLoadResult {
  ok: boolean;
  manifest: IconPackManifest | null;
  state: "loaded" | IconPackStatusState;
  message?: string;
}

export interface IconPackUpdateResult {
  ok: boolean;
  updateAvailable: boolean;
  latestVersion?: string;
  assetName?: string;
  message?: string;
}

export interface IconPackRemoveResult {
  ok: boolean;
  status: IconPackStatus;
  message?: string;
}

export interface UiPreferences {
  schemaVersion: 1;
  iconPackId: IconPackId;
  projectDetails: {
    tabOrder: ProjectDetailsTabId[];
    defaultTab: ProjectDetailsTabId;
  };
  dashboard: {
    tinyCardActionTrigger: TinyCardActionTrigger;
  };
  coachMarks: {
    projectDetailsTabReorder: number;
    projectDetailsTabDefault: number;
  };
}

export type ProjectGitActivityRefScope = "current" | "default" | "all";

export interface ProjectGitActivityIdentity {
  id: string;
  name: string;
  emails: string[];
  names: string[];
}

export interface WorkActivityProjectGroup {
  id: string;
  name: string;
  projectIds: string[];
}

export interface WorkActivityPreferences {
  rangeMode: "days7" | "days30" | "days90" | "currentYear" | "rolling" | "custom";
  selectedYear: number;
  customStartDate: string;
  customEndDate: string;
  refScope: ProjectGitActivityRefScope;
  timeZone: string;
  hideMerges: boolean;
  excludeBots: boolean;
  botPatterns: string[];
  identities: ProjectGitActivityIdentity[];
  selectedAuthorId: string;
  projectGroups: WorkActivityProjectGroup[];
}

export interface ProjectLaunchServicePreferences {
  schemaVersion: 1;
  enabled: boolean;
}

export type ProjectLaunchServiceRunStatus =
  | "starting"
  | "running"
  | "stopping"
  | "stopped"
  | "exited"
  | "failed"
  | "lost";

export interface ProjectLaunchServiceRun {
  id: string;
  projectId: string;
  scriptId: string;
  label: string;
  command: string;
  cwd: string;
  pid?: number;
  status: ProjectLaunchServiceRunStatus;
  startedAt: string;
  endedAt?: string;
  code?: number | null;
  signal?: string;
  error?: string;
  stoppedByUser?: boolean;
  automationExitMatched?: boolean;
  automationRunId?: string;
  processIdentity?: string;
  outputTruncated?: boolean;
  durableWriteError?: string;
}

export interface ProjectLaunchServiceEvent {
  cursor: number;
  timestamp: string;
  type: "started" | "stdout" | "stderr" | "stdin" | "exit" | "error";
  runId: string;
  projectId: string;
  scriptId: string;
  pid?: number;
  message?: string;
  cwd?: string;
  code?: number | null;
  signal?: string;
  stoppedByUser?: boolean;
  automationExitMatched?: boolean;
  automationRunId?: string;
}

export interface ProjectLaunchServiceRunLog {
  runId: string;
  events: ProjectLaunchServiceEvent[];
  truncated: boolean;
  sizeBytes: number;
  hasMore?: boolean;
  nextOffset?: number;
}

export interface ProjectLaunchServiceLogRetentionPolicy {
  persist: boolean;
  maxCompletedRunsPerProject: number;
  maxBytesPerRun: number;
  maxBytesTotal: number;
}

export interface ProjectLaunchServiceLogUsage {
  fileCount: number;
  totalBytes: number;
}

export interface ProjectLaunchServiceLogRetentionStatus {
  policy: ProjectLaunchServiceLogRetentionPolicy;
  usage: ProjectLaunchServiceLogUsage;
}

export interface ProjectLaunchServiceLogDescriptor {
  runId: string;
  projectId: string;
  scriptId: string;
  label: string;
  status: ProjectLaunchServiceRunStatus;
  startedAt: string;
  endedAt?: string;
  sizeBytes: number;
  truncated: boolean;
  available: boolean;
}

export interface ProjectLaunchServiceLogClearResult {
  deletedCount: number;
  releasedBytes: number;
}

export type ProjectLaunchServiceLogClearScope =
  | { runId: string; projectId?: never }
  | { projectId: string; runId?: never };

export type RuntimeRecordSource = "preload" | "service" | "operation" | "automation" | "diagnostic";

export interface RuntimeRecord extends ProjectLaunchServiceLogDescriptor {
  schemaVersion: 1;
  source: RuntimeRecordSource;
  command?: string;
  durableWriteError?: string;
  automationRunId?: string;
  execution?: ProjectLaunchServiceAutomationExecution;
}

export interface RuntimeAutomationTaskState {
  taskId: string;
  dailyPlans: ProjectAutomationDailyPlan[];
  history: ProjectAutomationHistoryEntry[];
}

export interface RuntimeRecordEvent extends ProjectLaunchServiceEvent {
  level?: LogEntry["type"];
}

export interface RuntimeRecordLog extends ProjectLaunchServiceRunLog {
  events: RuntimeRecordEvent[];
}

export interface ProjectLaunchServiceScriptConfig {
  id: string;
  name: string;
  command: string;
  cwd: string;
}

export interface ProjectLaunchServiceAutomationManualRunConfig {
  id: string;
  plannedAt: string;
}

export interface ProjectLaunchServiceAutomationTaskConfig {
  notifyEnabled?: boolean;
  id: string;
  name: string;
  enabled: boolean;
  scriptIds: string[];
  continuousScriptIds?: string[];
  schedule: ProjectAutomationSchedule;
  scheduleAlgorithmVersion: 1;
  runEarlyEntryId?: string;
  manualRun?: ProjectLaunchServiceAutomationManualRunConfig;
  missedPolicy: ProjectAutomationMissedPolicy;
  missedGraceMinutes: number;
  maxScriptRuntimeMinutes: number;
  inputConfigs: ProjectAutomationScriptInputConfig[];
  exitConfigs: ProjectAutomationExitConfig[];
}

export interface ProjectLaunchServiceProjectConfig {
  id: string;
  name: string;
  path: string;
  env: Record<string, string>;
  scripts: ProjectLaunchServiceScriptConfig[];
  automationTasks: ProjectLaunchServiceAutomationTaskConfig[];
}

export interface ProjectLaunchServiceAutomationConfig {
  schemaVersion: 1;
  revision: number;
  projects: ProjectLaunchServiceProjectConfig[];
}

export type ProjectLaunchServiceAutomationExecutionStatus = "running" | "completed" | "failed" | "skipped" | "missed";

export interface ProjectLaunchServiceAutomationScriptResult {
  scriptId: string;
  status: "started" | "completed" | "failed" | "skipped" | "timeout" | "stopped";
  startedAt?: string;
  endedAt?: string;
  reason?: string;
}

export interface ProjectLaunchServiceAutomationUpcoming {
  projectId: string;
  taskId: string;
  planEntryId: string;
  plannedAt: string;
}

export interface ProjectLaunchServiceAutomationExecution {
  id: string;
  projectId: string;
  taskId: string;
  planEntryId: string;
  plannedAt?: string;
  status: ProjectLaunchServiceAutomationExecutionStatus;
  currentScriptIndex: number;
  activeRunId?: string;
  startedAt?: string;
  endedAt?: string;
  reason?: string;
  scriptResults: ProjectLaunchServiceAutomationScriptResult[];
}

export interface ProjectLaunchServiceAutomationState {
  revision: number;
  executions?: ProjectLaunchServiceAutomationExecution[];
  latestExecutions?: ProjectLaunchServiceAutomationExecution[];
  upcoming?: ProjectLaunchServiceAutomationUpcoming[];
}

export interface ProjectLaunchServiceAutomationSyncResult {
  accepted: boolean;
  revision: number;
  message?: string;
}

export type ProjectLaunchServiceState =
  | "not-installed"
  | "installed"
  | "starting"
  | "healthy"
  | "unavailable"
  | "incompatible";

export type ProjectLaunchServiceSchedulerState = "running" | "degraded";

export interface ProjectLaunchServiceSchedulerStatus {
  state: ProjectLaunchServiceSchedulerState;
  lastRunAt?: string;
  lastSuccessAt?: string;
  lastError?: string;
}

export interface ProjectLaunchServiceStatus {
  state: ProjectLaunchServiceState;
  installed: boolean;
  running: boolean;
  platform: string;
  architecture: string;
  expectedAssetName: string;
  directoryPath: string;
  executablePath: string;
  releaseUrl: string;
  protocolVersion?: number;
  serviceVersion?: string;
  nativeNotifications?: boolean;
  activeRunCount?: number;
  runs?: ProjectLaunchServiceRun[];
  events?: ProjectLaunchServiceEvent[];
  eventsHasMore?: boolean;
  latestCursor?: number;
  earliestCursor?: number;
  eventsTruncated?: boolean;
  automationRevision?: number;
  automation?: ProjectLaunchServiceAutomationState;
  scheduler?: ProjectLaunchServiceSchedulerStatus;
  latestServiceVersion?: string;
  updateAvailable?: boolean;
  updateCheckError?: boolean;
  message?: string;
}

export interface TerminalPreferences {
  kind: DefaultTerminalKind;
  customCommand: string;
}

export interface ExternalApplication {
  id: string;
  name: string;
  kind: ExternalApplicationKind;
  command: string;
  enabled: boolean;
}

export interface ExternalApplicationPreferences {
  schemaVersion: 1;
  defaultApplicationId: string;
  applications: ExternalApplication[];
}

export interface EnvironmentToolDefinition {
  key: EnvironmentToolKey;
  name: string;
  command: string;
}

export interface BuiltinEnvironmentToolOverride {
  key: EnvironmentToolKey;
  command: string;
}

export interface CustomEnvironmentTool {
  id: string;
  name: string;
  command: string;
  enabled: boolean;
}

export interface EnvironmentPreferences {
  enabledToolKeys: EnvironmentToolKey[];
  customTools: CustomEnvironmentTool[];
  builtinOverrides: BuiltinEnvironmentToolOverride[];
}

export interface EnvironmentToolResult {
  key: string;
  name: string;
  status: EnvironmentToolStatus;
  version: string;
  executablePath: string;
  checkedAt: string;
  error?: string;
}

export type EnvironmentToolRequest =
  | { kind: "builtin"; key: EnvironmentToolKey }
  | {
      kind: "builtin-override";
      key: EnvironmentToolKey;
      command: string;
    }
  | {
      kind: "custom";
      id: string;
      name: string;
      command: string;
    };

export interface AiPreferences {
  provider: AiProviderKind;
  baseUrl: string;
  model: string;
  apiKey: string;
  modes: AiPromptMode[];
}

export interface AiPromptMode {
  id: string;
  name: string;
  prompt: string;
  builtIn: boolean;
  kind: AiPromptModeKind;
}

export const AI_COMMIT_MESSAGE_MODE_ID = "commit-message";

export const AI_PR_DESCRIPTION_MODE_ID = "pr-description";

export const DEFAULT_AI_PR_DESCRIPTION_PROMPT = `请根据下方 PR 上下文（源分支提交记录、变更文件与代码 diff、PR 模板）生成可直接使用的 PR 标题与描述。

输出格式（必须严格遵守，不要添加任何其他前后缀）：
TITLE: <PR 标题，conventional commit 风格，简洁明确，不超过 72 个字符>
<空一行>
DESCRIPTION:
<PR 描述正文：先用 2-4 句概述本次变更，再用无序列表列出主要改动点>

要求：
- 若上下文提供了 PR 模板，正文按模板结构填充，未涉及的部分保留模板占位说明。
- 不要编造未在上下文中出现的改动，不要输出推理过程，不要使用 Markdown 代码块围栏。`;

export const DEFAULT_AI_COMMIT_MESSAGE_PROMPT = `请根据当前 Git diff 生成一个简洁、可直接使用的 Git commit message。

要求：
- 只输出最终 commit message，不要解释推理过程。
- 输出 1 行标题，优先使用 conventional commit 风格，例如 feat:, fix:, chore:, docs:, refactor:。
- 如确实需要，可在标题后追加 2-4 条简短正文要点。
- 不要使用 Markdown 代码块。`;

export const DEFAULT_AI_PROMPT_MODES: AiPromptMode[] = [
  {
    id: "summary",
    name: "总结",
    prompt: "请总结这些 Git 信息中的主要工作内容、功能变化和代码变更方向。",
    builtIn: true,
    kind: "git-analysis",
  },
  {
    id: "analysis",
    name: "分析",
    prompt: "请分析这些 Git 信息体现出的实现思路、代码变更逻辑和潜在影响。",
    builtIn: true,
    kind: "git-analysis",
  },
  {
    id: "evaluation",
    name: "评估",
    prompt: "请评估这些 Git 信息的质量、风险点、可维护性和后续需要注意的地方。",
    builtIn: true,
    kind: "git-analysis",
  },
  {
    id: AI_COMMIT_MESSAGE_MODE_ID,
    name: "提交信息",
    prompt: DEFAULT_AI_COMMIT_MESSAGE_PROMPT,
    builtIn: true,
    kind: "commit-message",
  },
  {
    id: AI_PR_DESCRIPTION_MODE_ID,
    name: "PR 描述",
    prompt: DEFAULT_AI_PR_DESCRIPTION_PROMPT,
    builtIn: true,
    kind: "pr-description",
  },
];

export interface AiModelInfo {
  id: string;
  name: string;
  provider?: string;
}

export interface AiModelTestResult {
  ok: boolean;
  message: string;
}

export type GithubAuthCredentialSource = "manual" | "gh";

export interface GithubAuthStatus {
  configured: boolean;
  source: GithubAuthCredentialSource | null;
  verified: boolean;
  login: string | null;
  avatarUrl: string | null;
  error: string | null;
}

export type GithubAuthOperationResult =
  | { ok: true; status: GithubAuthStatus; message: string }
  | { ok: false; message: string };

export type GithubApiFailureCode =
  | "invalid-repository"
  | "invalid-input"
  | "invalid-ref"
  | "invalid-response"
  | "invalid-output"
  | "network-error"
  | "unauthorized"
  | "forbidden"
  | "not-found"
  | "rate-limited"
  | "http-error"
  | "graphql-error";

export interface GithubApiFailure {
  code: GithubApiFailureCode;
  message: string;
}

export type GithubApiResult<T> = { ok: true; value: T } | { ok: false; value: null; failure: GithubApiFailure };

export interface GithubRepositoryParentMetadata {
  owner: string;
  repository: string;
  nodeId: string;
  defaultBranch: string;
}

export interface GithubRepositoryMetadata {
  owner: string;
  repository: string;
  nodeId: string;
  defaultBranch: string;
  isFork: boolean;
  parent: GithubRepositoryParentMetadata | null;
}

export interface GithubPullRequestSummary {
  number: number;
  title: string;
  body?: string;
  url: string;
  isDraft: boolean;
  state: "open" | "closed";
  baseBranch: string;
  headBranch: string;
}

export interface GithubPrCreateInput {
  owner: string;
  repository: string;
  repositoryId: string;
  base: string;
  headOwner: string;
  headRepository: string;
  headBranch: string;
  title: string;
  body: string;
  draft: boolean;
}

export interface GithubPrUpdateInput {
  owner: string;
  repository: string;
  number: number;
  title: string;
  body: string;
}

export interface GithubPrContextCommit {
  hash: string;
  parents: string[];
  author: string;
  date: string;
  subject: string;
  message: string;
}

export interface GithubPrContextFile {
  path: string;
  additions: number | null;
  deletions: number | null;
  binary: boolean;
}

export interface GithubPrContext {
  baseRemote: string;
  baseBranch: string;
  headBranch: string;
  mergeBase: string;
  commits: GithubPrContextCommit[];
  commitsTruncated: boolean;
  totalCommits: number;
  nonMergeCommitCount: number;
  files: GithubPrContextFile[];
  filesTruncated: boolean;
  /** 变更中存在锁定文件/构建产物等噪音文件，其 diff 已在代码 diff 中省略。 */
  noisyDiffExcluded: boolean;
  diffStat: string;
  diffStatTruncated: boolean;
  diff: string;
  diffTruncated: boolean;
}

export interface AiAnalysisFeedback {
  state: "idle" | "loading" | "success" | "warning" | "error";
  message: string;
  content: string;
}

export interface AiAnalyzePayload {
  preferences: AiPreferences;
  prompt: string;
}

export interface AiAnalyzeResult {
  ok: boolean;
  content: string;
  reasoning?: string;
  rawContent?: string;
  message?: string;
}

export interface AiStreamChunk {
  content?: string;
  reasoning?: string;
  rawContent?: string;
}

export type AiStreamChunkPayload = string | AiStreamChunk;
export type AiStreamChunkHandler = (chunk: AiStreamChunkPayload) => void;
export type AiStreamDoneHandler = (result: AiAnalyzeResult) => void;

export interface ProjectScript {
  id: string;
  name: string;
  command: string;
  status: "IDLE" | "RUNNING" | "STOPPING" | "ERROR" | "STOPPED";
  cwd?: string;
  pid?: number;
  runId?: string;
  runtimeOwner?: "preload" | "service";
  note?: string;
  source?: ProjectScriptSource;
}

export type ProjectScriptSource = "manual" | "package-json" | "makefile" | "preset";

export type ProjectAutomationSchedule =
  | {
      type: "fixed";
      startTime: string;
      dailyCount: number;
      intervalMinutes: number;
    }
  | {
      type: "random";
      windowStart: string;
      windowEnd: string;
      dailyCount: number;
      minIntervalMinutes: number;
      maxIntervalMinutes: number;
    };

export interface ProjectAutomationInputStep {
  id: string;
  mode: "delay" | "output-match";
  value: string;
  delayMs: number;
  matchText: string;
  timeoutMs: number;
}

export interface ProjectAutomationScriptInputConfig {
  scriptId: string;
  steps: ProjectAutomationInputStep[];
}

export interface ProjectAutomationExitConfig {
  scriptId: string;
  enabled: boolean;
  matchText: string;
}

export type ProjectAutomationMissedPolicy = "grace-run" | "run-now" | "mark-missed";

export type ProjectAutomationPlanEntryStatus = "pending" | "running" | "completed" | "failed" | "skipped" | "missed";

export interface ProjectAutomationPlanEntry {
  id: string;
  plannedAt: string;
  status: ProjectAutomationPlanEntryStatus;
  runId?: string;
  reason?: string;
}

export interface ProjectAutomationDailyPlan {
  date: string;
  entries: ProjectAutomationPlanEntry[];
}

export type ProjectAutomationHistoryStatus = "completed" | "failed" | "skipped" | "missed";

export interface ProjectAutomationScriptResult {
  scriptId: string;
  scriptName: string;
  status: "started" | "completed" | "failed" | "skipped" | "timeout" | "stopped";
  startedAt?: string;
  endedAt?: string;
  reason?: string;
}

export interface ProjectAutomationHistoryEntry {
  id: string;
  taskId: string;
  taskName: string;
  projectId: string;
  projectName: string;
  plannedAt: string;
  startedAt?: string;
  endedAt?: string;
  status: ProjectAutomationHistoryStatus;
  reason?: string;
  scriptResults: ProjectAutomationScriptResult[];
}

export interface ProjectAutomationTask {
  id: string;
  name: string;
  enabled: boolean;
  scriptIds: string[];
  continuousScriptIds?: string[];
  schedule: ProjectAutomationSchedule;
  missedPolicy: ProjectAutomationMissedPolicy;
  missedGraceMinutes: number;
  notifyEnabled: boolean;
  maxScriptRuntimeMinutes: number;
  inputConfigs: ProjectAutomationScriptInputConfig[];
  exitConfigs: ProjectAutomationExitConfig[];
  dailyPlans: ProjectAutomationDailyPlan[];
  history: ProjectAutomationHistoryEntry[];
  observedServiceExecutionIds?: string[];
  createdAt: string;
  updatedAt: string;
}

export interface ProjectGitFileChange {
  path: string;
  originalPath?: string;
  additions: number;
  deletions: number;
  status: "MODIFIED" | "ADDED" | "DELETED" | "RENAMED" | "UNTRACKED";
  conflicted?: boolean;
  staged?: boolean;
  unstaged?: boolean;
}

export type ProjectGitDiffScope = "combined" | "staged" | "unstaged";

export interface ProjectGitFileDiffOptions {
  scope?: ProjectGitDiffScope;
  fullFile?: boolean;
  ignoreWhitespace?: boolean;
}

export interface ProjectGitFileDiffResult {
  path: string;
  scope?: ProjectGitDiffScope;
  diff: string;
  message?: string;
}

export interface ProjectGitBranchSummary {
  name: string;
  current: boolean;
  /** 分支 tip 指向的 commit hash，用于在提交树中定位分支。 */
  commitHash?: string;
}

export interface ProjectGitRemoteSummary {
  name: string;
  fetchUrl: string;
  pushUrl: string;
}

export interface ProjectGitRemoteBranchSummary {
  remote: string;
  branch: string;
  ref: string;
  commitHash?: string;
}

export interface ProjectGitUpstreamSummary {
  remote: string;
  branch: string;
  ref: string;
  ahead: number;
  behind: number;
}

export interface ProjectGitBaseSummary {
  remote: string;
  branch: string;
  ref: string;
  ahead?: number;
  behind?: number;
}

export type ProjectGitActionBlockReason = "dirty-worktree" | "unmerged-branch" | "merge-commit";

export interface ProjectGitActionResult {
  ok: boolean;
  message: string;
  blockReason?: ProjectGitActionBlockReason;
  path?: string;
  paths?: string[];
  count?: number;
  branch?: string;
  remote?: string;
  commitHash?: string;
  commitMessage?: string;
  isDetachedHead?: boolean;
}

export interface ProjectGitMergeResult extends ProjectGitActionResult {
  conflicted?: boolean;
  conflictedFiles?: string[];
  mergeCommitMessage?: string;
  mergeInProgress?: boolean;
}

export type ProjectGitIntegrationKind = "merge" | "rebase";

export interface ProjectGitIntegrationPlan {
  kind: ProjectGitIntegrationKind;
  branch: string;
  headHash: string;
  targetHash: string;
  targetRef: string;
  targetLabel: string;
  hasMergeCommits: boolean;
}

export interface ProjectGitIntegrationPreview extends ProjectGitActionResult {
  plan?: ProjectGitIntegrationPlan;
}

export interface ProjectGitConflictPrediction {
  state: "clean" | "conflicts" | "unknown" | "unsupported";
  message: string;
}

export interface ProjectGitRebaseState {
  branch: string;
  onto: string;
  stoppedCommit?: string;
  step?: number;
  total?: number;
  interactive?: boolean;
  canContinue?: boolean;
}

export interface ProjectGitBulkFileActionOptions {
  all?: boolean;
}

export interface ProjectGitPushOptions {
  tagNames?: string[];
  forceWithLease?: { remote: string; branch: string; expectedHash: string; headHash: string };
}

export type ProjectGitStashScope = "all" | "staged" | "unstaged";

export interface ProjectGitStashOptions {
  scope?: ProjectGitStashScope;
  includeUntracked?: boolean;
}

export interface ProjectGitCommitMessageDiffResult {
  ok: boolean;
  scope: "staged" | "working-tree";
  diff: string;
  truncated?: boolean;
  message?: string;
}

export type ProjectGitCommitRefKind = "head" | "local" | "remote" | "tag" | "stash";

export interface ProjectGitCommitRef {
  kind: ProjectGitCommitRefKind;
  name: string;
  head?: boolean;
}

export type ProjectGitTagKind = "annotated" | "lightweight";

export interface ProjectGitTagInfo {
  name: string;
  kind: ProjectGitTagKind;
  targetHash: string;
  objectHash: string;
  message: string;
  tagger?: string;
}

export interface ProjectGitStash {
  selector: string;
  baseHash: string;
  untrackedFilesHash: string | null;
}

export interface ProjectGitCommitShortStats {
  readonly files: number;
  readonly additions: number;
  readonly deletions: number;
}

export interface ProjectGitCommitSummary {
  hash: string;
  message: string;
  body?: string;
  author: string;
  authorEmail?: string;
  date: string;
  graph?: string;
  parents?: string[];
  refs?: string;
  refNames?: ProjectGitCommitRef[];
  stash?: ProjectGitStash;
  files?: ProjectGitFileChange[];
  readonly shortStats?: ProjectGitCommitShortStats;
}

export type ProjectGitReadFailureCode = "git-unavailable" | "not-a-repository" | "command-failed" | "invalid-output";

export type ProjectGitReadOperation = "repository" | "status" | "history";

export interface ProjectGitReadFailure {
  code: ProjectGitReadFailureCode;
  operation: ProjectGitReadOperation;
  message: string;
  exitCode?: number;
}

export type ProjectGitReadResult<T> =
  | { ok: true; value: T }
  | { ok: false; value: T | null; failure: ProjectGitReadFailure };

export type ProjectGitActivityCriteria = Omit<
  WorkActivityPreferences,
  "rangeMode" | "selectedYear" | "customStartDate" | "customEndDate" | "selectedAuthorId" | "projectGroups"
>;

export interface ProjectGitActivityOptions extends Partial<ProjectGitActivityCriteria> {
  startDate: string;
  endDate: string;
  force?: boolean;
}

export interface ProjectGitActivityDay {
  date: string;
  commits: number;
  authors: Record<string, number>;
}

export interface ProjectGitActivityEntry {
  hash: string;
  date: string;
  day: string;
  authorId: string;
  hour: number;
  type:
    | "feat"
    | "fix"
    | "docs"
    | "refactor"
    | "test"
    | "chore"
    | "perf"
    | "build"
    | "ci"
    | "style"
    | "revert"
    | "other";
  scope?: string;
  breaking?: boolean;
}

export interface ProjectGitActivityAuthor {
  id: string;
  name: string;
  commits: number;
}

export type ProjectGitActivityRepositoryState = "ready" | "not-a-repository" | "failed";

export interface ProjectGitActivityRepository {
  repositoryPath: string;
  projectPaths: string[];
  state: ProjectGitActivityRepositoryState;
  currentAuthorId?: string;
  totalCommits: number;
  activeDays: number;
  daily: ProjectGitActivityDay[];
  authors: ProjectGitActivityAuthor[];
  entries?: ProjectGitActivityEntry[];
  resolvedRef?: string;
  scopeMessage?: string;
  excludedMerges?: number;
  excludedBots?: number;
  message?: string;
}

export interface ProjectGitActivityReport {
  startDate: string;
  endDate: string;
  criteria?: ProjectGitActivityCriteria;
  repositories: ProjectGitActivityRepository[];
  lastRefreshedAt: string;
}

export interface ProjectGitActivityChangesRepository {
  repositoryPath: string;
  projectPaths: string[];
  state: ProjectGitActivityRepositoryState;
  commits: number;
  files: number;
  additions: number;
  deletions: number;
  binaryFiles: number;
  message?: string;
}

export interface ProjectGitActivityChangesReport {
  startDate: string;
  endDate: string;
  repositories: ProjectGitActivityChangesRepository[];
  lastRefreshedAt: string;
}

export interface ProjectGitActivityChangesOptions extends ProjectGitActivityOptions {
  authorId?: string;
  currentUserOnly?: boolean;
}

export interface ProjectGitActivityDayOptions extends Partial<ProjectGitActivityCriteria> {
  date: string;
  authorId?: string;
  currentUserOnly?: boolean;
  query?: string;
  limit?: number;
  skip?: number;
  force?: boolean;
}

export interface ProjectGitActivityCommit {
  hash: string;
  message: string;
  author: string;
  authorId: string;
  rawAuthorName?: string;
  rawAuthorEmail?: string;
  date: string;
  repositoryPath: string;
  projectPaths: string[];
}

export interface ProjectGitActivityDayReport {
  date: string;
  authorId?: string;
  currentUserOnly?: boolean;
  totalCommits: number;
  hasMore: boolean;
  commits: ProjectGitActivityCommit[];
  failedRepositories: ProjectGitActivityRepository[];
  lastRefreshedAt: string;
}

export interface ProjectGitAvatarContext {
  authorEmail: string;
  remotes: ProjectGitRemoteSummary[];
  upstream?: ProjectGitUpstreamSummary | null;
}

export interface ProjectGitSnapshot {
  branch: string;
  headHash?: string;
  isDetachedHead?: boolean;
  ahead: number;
  behind: number;
  files: ProjectGitFileChange[];
  commits: ProjectGitCommitSummary[];
  commitCount: number;
  branches?: ProjectGitBranchSummary[];
  remotes?: ProjectGitRemoteSummary[];
  remoteBranches?: ProjectGitRemoteBranchSummary[];
  upstream?: ProjectGitUpstreamSummary | null;
  base?: ProjectGitBaseSummary | null;
  mergeInProgress?: boolean;
  mergeCommitMessage?: string | null;
  rebaseInProgress?: ProjectGitRebaseState | null;
  hasMoreCommits?: boolean;
  nextCommitSkip?: number;
  repositoryPath: string;
  lastRefreshedAt: string;
  statusText: string;
}

export interface ProjectGitStatusSnapshot {
  branch: string;
  headHash?: string;
  isDetachedHead?: boolean;
  ahead: number;
  behind: number;
  files: ProjectGitFileChange[];
  branches?: ProjectGitBranchSummary[];
  remotes?: ProjectGitRemoteSummary[];
  remoteBranches?: ProjectGitRemoteBranchSummary[];
  upstream?: ProjectGitUpstreamSummary | null;
  base?: ProjectGitBaseSummary | null;
  mergeInProgress?: boolean;
  mergeCommitMessage?: string | null;
  rebaseInProgress?: ProjectGitRebaseState | null;
  repositoryPath: string;
  lastRefreshedAt: string;
  statusText: string;
}

export interface ProjectGitCommitPage {
  commits: ProjectGitCommitSummary[];
  commitCount: number;
  hasMoreCommits?: boolean;
  nextCommitSkip?: number;
  repositoryPath: string;
  lastRefreshedAt: string;
}

export type ProjectGitObjectFormat = "sha1" | "sha256";
export type ProjectGitObjectId = string;

export type ProjectGitWorkspaceOperation =
  | "repository"
  | "worktree-list"
  | "worktree-status"
  | "submodule-config"
  | "submodule-index"
  | "submodule-registration"
  | "submodule-status";

export interface ProjectGitWorkspaceFailure {
  code:
    | "git-unavailable"
    | "not-a-repository"
    | "unsupported-output"
    | "invalid-output"
    | "path-unavailable"
    | "permission-denied"
    | "timeout"
    | "command-failed";
  operation: ProjectGitWorkspaceOperation;
  message: string;
  exitCode?: number;
}

export interface ProjectGitWorkspaceSection<T> {
  state: "ready" | "partial" | "unavailable";
  entries: T[];
  failure: ProjectGitWorkspaceFailure | null;
}

export interface ProjectGitHeadState {
  kind: "branch" | "detached" | "unborn" | "bare" | "unknown";
  ref: string | null;
  name: string | null;
  oid: ProjectGitObjectId | null;
}

export interface ProjectGitChangeCounts {
  stagedEntries: number;
  unstagedEntries: number;
  untrackedEntries: number;
  conflictedEntries: number;
}

export interface ProjectGitUpstreamState {
  ref: string;
  ahead: number;
  behind: number;
}

export interface ProjectGitWorktreeStatus extends ProjectGitChangeCounts {
  upstream: ProjectGitUpstreamState | null;
}

export interface ProjectGitWorktreeSummary {
  kind: "main" | "linked" | "bare";
  path: string;
  pathAvailable: boolean;
  objectFormat: ProjectGitObjectFormat;
  head: ProjectGitHeadState;
  locked: boolean;
  lockReason: string | null;
  prunable: boolean;
  prunableReason: string | null;
  status: ProjectGitWorktreeStatus | null;
  failure: ProjectGitWorkspaceFailure | null;
}

export interface ProjectGitSubmoduleIndexStage {
  stage: 1 | 2 | 3;
  mode: string;
  oid: ProjectGitObjectId;
}

export type ProjectGitSubmoduleIndexState =
  | { kind: "recorded"; recordedOid: ProjectGitObjectId; conflictStages: [] }
  | { kind: "conflicted"; recordedOid: null; conflictStages: ProjectGitSubmoduleIndexStage[] }
  | { kind: "missing" | "not-gitlink"; recordedOid: null; conflictStages: [] };

export interface ProjectGitSubmoduleConfigValue {
  declared: string | null;
  local: string | null;
  effective: string | null;
}

export interface ProjectGitSubmoduleSummary {
  name: string | null;
  path: string;
  pathAvailable: boolean;
  configuration: "configured" | "index-only" | "invalid";
  url: ProjectGitSubmoduleConfigValue;
  branch: ProjectGitSubmoduleConfigValue;
  index: ProjectGitSubmoduleIndexState;
  registration: "initialized" | "uninitialized" | "unknown";
  checkout: "available" | "missing" | "not-repository" | "unreadable";
  objectFormat: ProjectGitObjectFormat | null;
  head: ProjectGitHeadState;
  commitMismatch: boolean | null;
  status: ProjectGitChangeCounts | null;
  failure: ProjectGitWorkspaceFailure | null;
}

export interface ProjectGitWorkspaceSnapshot {
  repositoryPath: string;
  objectFormat: ProjectGitObjectFormat | null;
  worktrees: ProjectGitWorkspaceSection<ProjectGitWorktreeSummary>;
  submodules: ProjectGitWorkspaceSection<ProjectGitSubmoduleSummary>;
  lastRefreshedAt: string;
}

export type ProjectGitRepositoryTarget =
  | { kind: "main" }
  | { kind: "worktree"; path: string }
  | { kind: "submodule"; path: string };

export interface ProjectGitRepositoryContext {
  target: ProjectGitRepositoryTarget;
  repositoryPath: string;
  contextKey: string;
}

export interface ProjectScriptFormValue {
  id: string;
  name: string;
  command: string;
  cwd: string;
  note: string;
  source: ProjectScriptSource;
}

export interface ProjectEnvironmentEntry {
  id: string;
  key: string;
  value: string;
  /** Public projects only: the value exists on this device instead of the shared document. */
  localOnly?: boolean;
  /** When set, this entry overrides a shared value; holds the shared value for display. */
  sharedValue?: string | null;
}

export interface ProjectRelation {
  projectId: string;
  bidirectional: boolean;
}

export interface ProjectIconPickResult {
  ok: boolean;
  canceled?: boolean;
  dataUrl?: string;
  message?: string;
}

/** Where a discovered project icon comes from, i.e. the project type it belongs to. */
export type ProjectIconSource =
  | "utools"
  | "electron"
  | "tauri"
  | "android"
  | "ios"
  | "harmony"
  | "flutter"
  | "vscode"
  | "extension"
  | "web"
  | "godot"
  | "named";

export interface ProjectIconCandidate {
  /** Path relative to the project root, with forward slashes. */
  relativePath: string;
  source: ProjectIconSource;
  /** Dimensions of the source image, when its header could be read. */
  width?: number;
  height?: number;
  dataUrl: string;
}

export interface ProjectIconDiscoveryResult {
  ok: boolean;
  candidates: ProjectIconCandidate[];
  message?: string;
}

export interface ProjectFormValue {
  id: string | null;
  name: string;
  path: string;
  visibility: ProjectVisibility;
  type: string;
  kind: ProjectKind;
  icon: ProjectIconKey;
  customIcon?: string | null;
  cardStyle: ProjectCardStyle;
  tinyCardButtonCount: number;
  quickLink: string;
  group: string;
  description: string;
  relatedProjects: ProjectRelation[];
  relatedProjectsBidirectional: boolean;
  memo: string;
  envEntries: ProjectEnvironmentEntry[];
  scripts: ProjectScriptFormValue[];
}

export interface Project {
  id: string;
  name: string;
  path: string;
  visibility?: ProjectVisibility;
  type: string;
  kind: ProjectKind;
  icon?: ProjectIconKey;
  customIcon?: string | null;
  cardStyle?: ProjectCardStyle;
  tinyCardButtonCount?: number;
  quickLink?: string;
  group?: string;
  status: ProjectStatus;
  description?: string;
  lastUpdated?: string;
  scripts: ProjectScript[];
  automationTasks?: ProjectAutomationTask[];
  env: Record<string, string>;
  memo?: string;
  todos?: TodoItem[];
  git?: ProjectGitSnapshot | null;
  pathExists?: boolean;
  unavailableReason?: string;
  sortOrder?: number;
  createdAt?: string;
  updatedAt?: string;
  gitLatestCommitAt?: string;
  relatedProjects?: ProjectRelation[];
}

export interface ProjectConfigFile {
  schemaVersion: 1;
  exportedAt: string;
  projects: Project[];
}

export interface ProjectPathInspection {
  pathExists: boolean;
  name?: string;
  type?: string;
  kind?: ProjectKind;
  scripts: ProjectBridgePackageScript[];
  packagePath: string | null;
  git?: ProjectBridgeGitSnapshot | null;
  message?: string;
}

export interface ProjectScriptDiscoveryResult {
  scripts: ProjectBridgeScriptCandidate[];
  message?: string;
}

export type ProjectScriptDiscoverySource = Extract<ProjectScriptSource, "package-json" | "makefile">;

export interface ProjectScriptDiscoveryOptions {
  sources: ProjectScriptDiscoverySource[];
}

export interface ProjectImportResult {
  imported: number;
  skipped: number;
  projects: Project[];
  message?: string;
}

export interface LogEntry {
  timestamp: string;
  message: string;
  type: "INFO" | "WARN" | "ERROR" | "SUCCESS";
}

export interface StagedFile {
  path: string;
  additions: number;
  deletions: number;
  status: "MODIFIED" | "ADDED" | "DELETED";
}

export interface TodoItem {
  id: string;
  text: string;
  completed: boolean;
}

export interface ProjectBridgeRunResult {
  pid: number;
  startedAt: string;
  command: string;
  cwd: string;
  runId?: string;
  runtimeOwner?: "preload" | "service";
}

export interface ProjectBridgeRunCommandPayload {
  projectId: string;
  scriptId: string;
  command: string;
  cwd: string;
  env: Record<string, string>;
  label: string;
  automationRunId?: string;
}

export interface ProjectBridgeStopProcessOptions {
  runId?: string;
  runtimeOwner?: "preload" | "service";
  automationRunId?: string;
  automationExitMatched?: boolean;
}

export interface ProjectBridgeSendInputResult {
  sent: boolean;
  message?: string;
}

export interface ProjectBridgeProcessStatusResult {
  active: boolean;
  serviceState?: ProjectLaunchServiceState;
  runId?: string;
  runtimeOwner?: "preload" | "service";
  code?: number | null;
  signal?: string | null;
  stoppedByUser?: boolean;
  error?: string;
  endedAt?: string;
  automationRunId?: string;
  automationExitMatched?: boolean;
}

export interface ProjectBridgeTerminalLaunchPayload {
  projectPath: string;
  terminal: TerminalPreferences;
}

export interface ProjectBridgeTerminalLaunchResult {
  launched: boolean;
  command: string;
  cwd: string;
  kind: DefaultTerminalKind;
  code: ProjectLaunchResultCode;
  message?: string;
}

export interface ProjectBridgeExternalApplicationLaunchPayload {
  projectPath: string;
  application: ExternalApplication;
}

export interface ProjectBridgeExternalApplicationLaunchResult {
  launched: boolean;
  command: string;
  cwd: string;
  applicationId: string;
  kind: ExternalApplicationKind;
  code: ProjectLaunchResultCode;
  requestedApplicationId?: string;
  resolvedApplicationId?: string;
  attempts?: string[];
  message?: string;
}

export interface ProjectBridgePackageScript {
  name: string;
  command: string;
  cwd?: string;
  note?: string;
  source?: ProjectScriptSource;
}

export interface ProjectBridgeScriptCandidate extends ProjectBridgePackageScript {
  source: Extract<ProjectScriptSource, "package-json" | "makefile">;
}

export interface ProjectBridgeGitSnapshot extends ProjectGitSnapshot {}

export interface ProjectBridgeGitStatusSnapshot extends ProjectGitStatusSnapshot {}

export interface ProjectBridgeGitWorkingTreeSnapshot {
  files: ProjectGitFileChange[];
  rebaseInProgress?: ProjectGitRebaseState | null;
  repositoryPath: string;
  lastRefreshedAt: string;
  statusText: string;
}

export interface ProjectBridgeGitCommitPage extends ProjectGitCommitPage {}

export interface ProjectBridgeGitWorkspaceSnapshot extends ProjectGitWorkspaceSnapshot {}

export type ProjectFileKind = "file" | "directory";

export interface ProjectFileApplication {
  id: string;
  name: string;
  icon?: string;
}

export interface ProjectFileTreeEntry {
  name: string;
  path: string;
  relativePath: string;
  kind: ProjectFileKind;
  size: number;
  extension: string;
  hidden?: boolean;
  ignored?: boolean;
}

export interface ProjectFileListResult {
  rootPath: string;
  relativePath: string;
  entries: ProjectFileTreeEntry[];
}

export type ProjectFileMutationKind = ProjectFileKind;

export interface ProjectFileSearchResult {
  rootPath: string;
  query: string;
  entries: ProjectFileTreeEntry[];
  truncated: boolean;
}

export interface ProjectFileMutationResult {
  ok: boolean;
  kind: ProjectFileMutationKind;
  path: string;
  relativePath: string;
  previousRelativePath?: string;
  message?: string;
}

export interface ProjectFileReadResult {
  path: string;
  relativePath: string;
  name: string;
  size: number;
  extension: string;
  mime: string;
  previewKind: "text" | "image" | "none";
  editable: boolean;
  content?: string;
  dataUrl?: string;
  message?: string;
}

export interface ProjectFileWriteResult {
  path: string;
  relativePath: string;
  savedAt: string;
}

export interface ProjectBridgeProcessEvent {
  type: "started" | "stdout" | "stderr" | "stdin" | "exit" | "error";
  projectId: string;
  scriptId: string;
  pid: number;
  cursor?: number;
  runId?: string;
  runtimeOwner?: "preload" | "service";
  timestamp?: string;
  message?: string;
  cwd?: string;
  code?: number | null;
  signal?: string | null;
  stoppedByUser?: boolean;
  automationRunId?: string;
  automationExitMatched?: boolean;
}

export interface ProjectBridgeServiceStateEvent {
  type: "service-state";
  status: ProjectLaunchServiceStatus;
  timestamp?: string;
}

export interface RuntimeRecordErrorEvent {
  type: "runtime-record-error";
  message: string;
}

export interface ProjectBridgeServiceDownloadProgressEvent {
  type: "service-download-progress";
  receivedBytes: number;
  totalBytes: number;
  percent: number;
  timestamp?: string;
}

export interface ProjectBridgeIconPackDownloadProgressEvent {
  type: "icon-pack-download-progress";
  receivedBytes: number;
  totalBytes: number;
  percent: number;
  timestamp?: string;
}

export interface ProjectBridgeProjectsChangedEvent {
  type: "projects-changed";
  projectId: string;
  source: "agent";
  timestamp?: string;
}

export type ProjectBridgeEvent =
  | RuntimeRecordErrorEvent
  | ProjectBridgeProcessEvent
  | ProjectBridgeServiceStateEvent
  | ProjectBridgeServiceDownloadProgressEvent
  | ProjectBridgeIconPackDownloadProgressEvent
  | ProjectBridgeProjectsChangedEvent;

export interface ProjectSaveProjectsOptions {
  baseProjects?: Project[];
  removedProjectIds?: string[];
}

export interface ProjectGitRemoteProgressEvent {
  type: "git-remote-progress";
  repositoryPath: string;
  message: string;
  phase: "start" | "output" | "complete";
}

export type StartupPreflightStatus =
  | "ready"
  | "upgrade-required"
  | "migration-required"
  | "migration-incomplete"
  | "browser-preview";

export interface StartupPreflightCapabilities {
  hasUtools: boolean;
  getAppVersion: boolean;
  getPluginLocalDataPath: boolean;
  getPluginTempPath: boolean;
}

export interface StartupPreflightLegacySummary {
  legacyDirectoryHasData: boolean;
  legacyDbStorageKeys: string[];
  legacyAggregateProjects: number;
  legacyPrivateProjectDocs: number;
}

export type MigrationItemState = "pending" | "copied" | "verified" | "failed" | "skipped";

export interface MigrationSummaryItem {
  id: string;
  kind: string;
  label: string;
  status: MigrationItemState;
  error: string;
}

export interface MigrationSummary {
  status: string;
  startedAt: string;
  completedAt: string;
  totalCount: number;
  verifiedCount: number;
  failedCount: number;
  pendingCount: number;
  failedItems: MigrationSummaryItem[];
  items: MigrationSummaryItem[];
}

export interface StartupPreflightResult {
  status: StartupPreflightStatus;
  browserPreview?: boolean;
  migrationDeferred?: boolean;
  appVersion: string;
  capabilities: StartupPreflightCapabilities;
  migration: MigrationSummary | null;
  legacy: StartupPreflightLegacySummary;
  message: string;
}

export interface MigrationRunResult {
  ok: boolean;
  blocked?: "unsupported-host" | "active-runs" | "items-failed" | "service-unavailable" | "migration-ended";
  message?: string;
  ledger: MigrationSummary | null;
}

export interface LocalStateWriteResult {
  ok: boolean;
  error?: string;
}

export interface MigrationServiceStopProgress {
  stage:
    | "checking-service"
    | "stopping-scripts"
    | "waiting-scripts"
    | "stopping-service"
    | "waiting-service"
    | "stopped";
  activeRunCount: number;
}

export interface ProjectEnvironmentOverride {
  /** Local values: overrides of shared keys plus local-only variables. */
  env: Record<string, string>;
  /** Subset of `env` keys that exist only on this device. */
  localOnlyEnvKeys: string[];
}

export interface WorkspaceState {
  dashboardProjectGroup: string;
  hiddenProjectIds?: string[];
  workActivity: {
    selectionInitialized: boolean;
    preferences: WorkActivityPreferences | null;
    selectedProjectIds: string[];
  };
}

export interface WorkspaceStatePatch {
  dashboardProjectGroup?: string;
  hiddenProjectIds?: string[];
  workActivity?: Partial<
    Pick<WorkspaceState["workActivity"], "selectionInitialized" | "preferences" | "selectedProjectIds">
  >;
}

export interface BackupSummary {
  createdAt: string;
  source: { hostname: string; platform: string; arch: string };
  projectCount: number;
  bytes: number;
}

export interface BackupEntry {
  id: string;
  name: string;
  summary: Omit<BackupSummary, "bytes"> | null;
  bytes: number;
  complete: boolean;
}

export interface BackupListResult {
  entries: BackupEntry[];
  usage: { entries: number; totalBytes: number };
  limits: { entries: number; perBackupBytes: number; totalBytes: number };
  syncState: null | 0 | 1;
}

export interface BackupCreateOptions {
  destination: "local" | "utools";
}

export interface BackupPrepareOptions {
  source: "local" | "utools";
  id?: string;
}

export interface BackupRestoreOptions {
  projects: boolean;
  configuration: boolean;
  projectMode: "merge" | "replace";
  pathFrom: string;
  pathTo: string;
}

export interface StorageOverview {
  hostVersion: string;
  capabilities: StartupPreflightCapabilities;
  localDataPath: string;
  tempPath: string;
  legacyPath: string;
  migration: MigrationSummary | null;
  serviceRunning: boolean;
  projects: {
    publicCount: number;
    privateLocalCount: number;
    legacyPrivateDocCount: number;
    orphanDocumentCount: number;
  };
  legacyDbStorageKeys: string[];
  sizes: {
    localDataBytes: number;
    serviceBytes: number;
    runtimeBytes?: number;
    gitAvatarsBytes?: number;
    iconPacksBytes: number;
    privateProjectsBytes: number;
    tempBytes: number;
    legacyBytes: number;
    syncDocumentBytes: number;
  };
}

export type CleanupItemCategory = "sync" | "local" | "cache";

export interface CleanupPlanItem {
  id: string;
  category: CleanupItemCategory;
  label: string;
  description: string;
  recommendation: "recommended" | "review" | "keep";
  safetyHint: string;
  keys: string[];
  kind: string;
  paths: string[];
  disabledReason: string;
  requiresMigrationConfirmation?: boolean;
  selectedByDefault: boolean;
  estimatedBytes: number;
  count: number | null;
}

export interface CleanupPlan {
  items: CleanupPlanItem[];
  serviceRunning: boolean;
  syncReplicating: boolean;
}

export interface CleanupResultItem {
  id: string;
  label: string;
  ok: boolean;
  message: string;
}

export interface CleanupResult {
  ok: boolean;
  partial: boolean;
  results: CleanupResultItem[];
}

export interface ProjectBridge {
  preflightStartup(): StartupPreflightResult;
  runMigration(options?: { onProgress?: (summary: MigrationSummary) => void }): Promise<MigrationRunResult>;
  deferMigration(): Promise<LocalStateWriteResult>;
  abandonMigration(): LocalStateWriteResult;
  stopMigrationService(options?: {
    onProgress?: (progress: MigrationServiceStopProgress) => void;
  }): Promise<LocalStateWriteResult>;
  readMigrationSummary(): MigrationSummary | null;
  loadProjects(): Promise<Project[]>;
  saveProjects(projects: Project[], options?: ProjectSaveProjectsOptions): Promise<void>;
  loadUiPreferences(): UiPreferences;
  saveUiPreferences(preferences: UiPreferences): LocalStateWriteResult;
  loadInstalledIconPack(): Promise<IconPackLoadResult>;
  getIconPackStatus(): Promise<IconPackStatus>;
  checkIconPackUpdate(): Promise<IconPackUpdateResult>;
  downloadIconPack(): Promise<IconPackLoadResult>;
  verifyIconPackInstall(): Promise<IconPackLoadResult>;
  removeIconPack(): Promise<IconPackRemoveResult>;
  openIconPackDirectory(): Promise<void>;
  openIconPackReleases(): Promise<void>;
  loadWorkspaceState(): WorkspaceState;
  saveWorkspaceState(patch: WorkspaceStatePatch): LocalStateWriteResult;
  loadProjectEnvironmentOverrides(projectId: string): ProjectEnvironmentOverride;
  saveProjectEnvironmentOverrides(projectId: string, override: ProjectEnvironmentOverride): LocalStateWriteResult;
  getStorageOverview(): Promise<StorageOverview>;
  getCleanupPlan(): Promise<CleanupPlan>;
  executeCleanup(itemIds: string[], options?: { confirmDiscardUnmigratedData?: boolean }): Promise<CleanupResult>;
  openPluginLocalDataDirectory(): Promise<void>;
  openLegacyDataDirectory(): Promise<void>;
  listBackups(): Promise<BackupListResult>;
  createBackup(options: BackupCreateOptions): Promise<{ canceled?: boolean; path?: string; id?: string }>;
  prepareBackup(options: BackupPrepareOptions): Promise<{ canceled?: boolean; summary?: BackupSummary }>;
  restoreBackup(options: BackupRestoreOptions): Promise<{ ok: boolean; recoveryPath: string }>;
  deleteBackup(id: string): Promise<{ ok: boolean }>;
  exportCloudBackup(id: string): Promise<{ canceled?: boolean; path?: string }>;
  loadTerminalPreferences(): TerminalPreferences;
  saveTerminalPreferences(preferences: TerminalPreferences): LocalStateWriteResult;
  loadExternalApplicationPreferences(): ExternalApplicationPreferences;
  saveExternalApplicationPreferences(preferences: ExternalApplicationPreferences): LocalStateWriteResult;
  loadEnvironmentPreferences(): EnvironmentPreferences;
  saveEnvironmentPreferences(preferences: EnvironmentPreferences): LocalStateWriteResult;
  loadBuiltinEnvironmentTools(): EnvironmentToolDefinition[];
  detectEnvironmentTool(request: EnvironmentToolRequest): Promise<EnvironmentToolResult>;
  loadAiPreferences(): AiPreferences;
  saveAiPreferences(preferences: AiPreferences): LocalStateWriteResult;
  readGithubAuthStatus(): Promise<GithubAuthStatus>;
  saveGithubManualToken(token: string): Promise<GithubAuthOperationResult>;
  importGithubCliCredential(): Promise<GithubAuthOperationResult>;
  clearGithubAuthCredential(): GithubAuthOperationResult;
  readGithubRepositoryMetadata(owner: string, repository: string): Promise<GithubApiResult<GithubRepositoryMetadata>>;
  readGithubPullRequestTemplates(owner: string, repository: string): Promise<GithubApiResult<string[]>>;
  readGithubOpenPullRequest(
    owner: string,
    repository: string,
    headOwner: string,
    branch: string,
  ): Promise<GithubApiResult<GithubPullRequestSummary | null>>;
  createGithubPullRequest(input: GithubPrCreateInput): Promise<GithubApiResult<GithubPullRequestSummary>>;
  updateGithubPullRequest(input: GithubPrUpdateInput): Promise<GithubApiResult<GithubPullRequestSummary>>;
  readGithubPrContext(
    projectPath: string,
    options: { baseRemote: string; baseBranch: string; headBranch: string },
  ): Promise<ProjectGitReadResult<GithubPrContext>>;
  loadProjectLaunchServicePreferences(): ProjectLaunchServicePreferences;
  saveProjectLaunchServicePreferences(preferences: ProjectLaunchServicePreferences): LocalStateWriteResult;
  getProjectLaunchServiceStatus(): Promise<ProjectLaunchServiceStatus>;
  checkProjectLaunchServiceUpdate(): Promise<ProjectLaunchServiceStatus>;
  downloadProjectLaunchService(): Promise<ProjectLaunchServiceStatus>;
  verifyProjectLaunchServiceInstall(): Promise<ProjectLaunchServiceStatus>;
  trustProjectLaunchServiceInstall(options: { confirmed: true }): Promise<ProjectLaunchServiceStatus>;
  startProjectLaunchService(): Promise<ProjectLaunchServiceStatus>;
  stopProjectLaunchService(): Promise<ProjectLaunchServiceStatus>;
  reconcileProjectLaunchService(): Promise<ProjectLaunchServiceStatus>;
  listRuntimeRecords(projectId: string): Promise<RuntimeRecord[]>;
  readRuntimeRecordLogPage(runId: string, beforeOffset: number): Promise<RuntimeRecordLog>;
  getRuntimeRecordRetention(): Promise<ProjectLaunchServiceLogRetentionStatus>;
  updateRuntimeRecordRetention(
    policy: ProjectLaunchServiceLogRetentionPolicy,
  ): Promise<ProjectLaunchServiceLogRetentionStatus>;
  clearRuntimeRecords(scope?: ProjectLaunchServiceLogClearScope): Promise<ProjectLaunchServiceLogClearResult>;
  loadRuntimeAutomationState(projectId: string): RuntimeAutomationTaskState[];
  saveRuntimeAutomationState(projectId: string, tasks: RuntimeAutomationTaskState[]): LocalStateWriteResult;
  saveRuntimeAutomationExecution(execution: ProjectLaunchServiceAutomationExecution): LocalStateWriteResult;
  syncProjectLaunchServiceAutomation(
    config: ProjectLaunchServiceAutomationConfig,
  ): Promise<ProjectLaunchServiceAutomationSyncResult>;
  ignoreMissedProjectLaunchServiceAutomationExecution(
    executionId: string,
  ): Promise<ProjectLaunchServiceAutomationExecution>;
  listProjectLaunchServiceAutomationExecutions(
    projectId: string,
    taskId: string,
  ): Promise<ProjectLaunchServiceAutomationExecution[]>;
  openProjectLaunchServiceDirectory(): Promise<void>;
  openProjectLaunchServiceReleases(): Promise<void>;
  listAiModels(preferences?: AiPreferences): Promise<AiModelInfo[]>;
  testAiConnection(preferences: AiPreferences): Promise<AiModelTestResult>;
  analyzeWithAi(payload: AiAnalyzePayload): Promise<AiAnalyzeResult>;
  analyzeWithAiStream(
    payload: AiAnalyzePayload,
    onChunk: AiStreamChunkHandler,
    onDone: AiStreamDoneHandler,
  ): Promise<void>;
  inspectProjectPath(projectPath: string): Promise<ProjectPathInspection>;
  discoverProjectScripts(
    projectPath: string,
    options: ProjectScriptDiscoveryOptions,
  ): Promise<ProjectScriptDiscoveryResult>;
  pickProjectPath(): Promise<{ canceled?: boolean; path?: string; message?: string }>;
  pickQuickLinkPath(): Promise<{ canceled?: boolean; path?: string; message?: string }>;
  pickProjectIcon(): Promise<ProjectIconPickResult>;
  discoverProjectIcons(projectPath: string): Promise<ProjectIconDiscoveryResult>;
  pathExists(projectPath: string): Promise<boolean>;
  readPackageScripts(
    projectPath: string,
  ): Promise<{ scripts: ProjectBridgePackageScript[]; packagePath: string | null }>;
  listProjectSubdirectories(projectPath: string): Promise<string[]>;
  readGitSnapshot(projectPath: string, options?: { limit?: number; skip?: number }): Promise<ProjectBridgeGitSnapshot>;
  readGitSnapshotResult(
    projectPath: string,
    options?: { limit?: number; skip?: number },
  ): Promise<ProjectGitReadResult<ProjectBridgeGitSnapshot>>;
  readGitWorkspaceSnapshot(projectPath: string): Promise<ProjectBridgeGitWorkspaceSnapshot>;
  readGitStatusSnapshot(projectPath: string): Promise<ProjectBridgeGitStatusSnapshot>;
  readGitStatusSnapshotResult(projectPath: string): Promise<ProjectGitReadResult<ProjectBridgeGitStatusSnapshot>>;
  readGitWorkingTreeSnapshot(projectPath: string): Promise<ProjectBridgeGitWorkingTreeSnapshot>;
  readGitWorkingTreeSnapshotResult(
    projectPath: string,
  ): Promise<ProjectGitReadResult<ProjectBridgeGitWorkingTreeSnapshot>>;
  readGitCommits(projectPath: string, options?: { limit?: number; skip?: number }): Promise<ProjectBridgeGitCommitPage>;
  readGitCommitsResult(
    projectPath: string,
    options?: { limit?: number; skip?: number },
  ): Promise<ProjectGitReadResult<ProjectBridgeGitCommitPage>>;
  readGitActivity(projectPaths: string[], options: ProjectGitActivityOptions): Promise<ProjectGitActivityReport>;
  readGitActivityChanges(
    projectPaths: string[],
    options: ProjectGitActivityChangesOptions,
  ): Promise<ProjectGitActivityChangesReport>;
  readGitActivityDay(
    projectPaths: string[],
    options: ProjectGitActivityDayOptions,
  ): Promise<ProjectGitActivityDayReport>;
  readGitFileDiff(
    projectPath: string,
    relativePath: string,
    options?: ProjectGitFileDiffOptions,
  ): Promise<ProjectGitFileDiffResult>;
  readGitCommitFileDiff(
    projectPath: string,
    commitHash: string,
    relativePath: string,
    stash?: ProjectGitStash,
    options?: ProjectGitFileDiffOptions,
  ): Promise<ProjectGitFileDiffResult>;
  readGitCommitFiles(projectPath: string, commitHash: string, stash?: ProjectGitStash): Promise<ProjectGitFileChange[]>;
  readGitTagInfo(projectPath: string, tagName: string): Promise<ProjectGitTagInfo | null>;
  readGitCommitAuthorAvatar(projectPath: string, commitHash: string, context?: ProjectGitAvatarContext): Promise<string | null>;
  readGitCommitMessageDiff(projectPath: string): Promise<ProjectGitCommitMessageDiffResult>;
  stageGitFile(projectPath: string, relativePath: string): Promise<ProjectGitActionResult>;
  unstageGitFile(projectPath: string, relativePath: string): Promise<ProjectGitActionResult>;
  discardGitFile(projectPath: string, relativePath: string): Promise<ProjectGitActionResult>;
  stageGitFiles(
    projectPath: string,
    relativePaths: string[],
    options?: ProjectGitBulkFileActionOptions,
  ): Promise<ProjectGitActionResult>;
  unstageGitFiles(
    projectPath: string,
    relativePaths: string[],
    options?: ProjectGitBulkFileActionOptions,
  ): Promise<ProjectGitActionResult>;
  discardGitFiles(
    projectPath: string,
    relativePaths: string[],
    options?: ProjectGitBulkFileActionOptions,
  ): Promise<ProjectGitActionResult>;
  commitGitStaged(projectPath: string, message: string): Promise<ProjectGitActionResult>;
  amendGitCommit(projectPath: string, message: string): Promise<ProjectGitActionResult>;
  undoLastGitCommit(projectPath: string, options?: { allowMerge?: boolean }): Promise<ProjectGitActionResult>;
  cherryPickGitCommit(projectPath: string, commitHash: string): Promise<ProjectGitActionResult>;
  revertGitCommit(projectPath: string, commitHash: string): Promise<ProjectGitActionResult>;
  createGitStash(
    projectPath: string,
    message?: string,
    options?: ProjectGitStashOptions,
  ): Promise<ProjectGitActionResult>;
  applyGitStash(projectPath: string, stashRef: string): Promise<ProjectGitActionResult>;
  popGitStash(projectPath: string, stashRef: string): Promise<ProjectGitActionResult>;
  dropGitStash(projectPath: string, stashRef: string): Promise<ProjectGitActionResult>;
  switchGitBranch(
    projectPath: string,
    branchName: string,
    options?: { force?: boolean },
  ): Promise<ProjectGitActionResult>;
  checkoutGitCommit(
    projectPath: string,
    commitHash: string,
    options?: { force?: boolean; preferredBranch?: string; detach?: boolean },
  ): Promise<ProjectGitActionResult>;
  createGitBranch(
    projectPath: string,
    branchName: string,
    commitHash: string,
    options?: { checkout?: boolean; force?: boolean },
  ): Promise<ProjectGitActionResult>;
  createGitTag(
    projectPath: string,
    tagName: string,
    commitHash: string,
    options?: { annotated?: boolean; message?: string },
  ): Promise<ProjectGitActionResult>;
  deleteGitTag(projectPath: string, tagName: string): Promise<ProjectGitActionResult>;
  pushGitTag(projectPath: string, tagName: string, remoteName?: string): Promise<ProjectGitActionResult>;
  renameGitBranch(projectPath: string, branchName: string, nextBranchName: string): Promise<ProjectGitActionResult>;
  deleteGitBranch(
    projectPath: string,
    branchName: string,
    options?: { force?: boolean },
  ): Promise<ProjectGitActionResult>;
  checkoutGitRemoteBranch(
    projectPath: string,
    remoteRef: string,
    options?: { force?: boolean },
  ): Promise<ProjectGitActionResult>;
  fetchGitRemote(projectPath: string): Promise<ProjectGitActionResult>;
  fetchGitRemoteByName(
    projectPath: string,
    remoteName: string,
    options?: { quiet?: boolean },
  ): Promise<ProjectGitActionResult>;
  pullGitRemote(projectPath: string): Promise<ProjectGitActionResult>;
  pushGitRemote(projectPath: string, options?: ProjectGitPushOptions): Promise<ProjectGitActionResult>;
  mergeGitBaseBranch(projectPath: string): Promise<ProjectGitMergeResult>;
  abortGitMerge(projectPath: string): Promise<ProjectGitActionResult>;
  prepareGitIntegration(projectPath: string, kind: ProjectGitIntegrationKind, targetRef: string, targetLabel: string): Promise<ProjectGitIntegrationPreview>;
  predictGitIntegrationConflicts(projectPath: string, plan: ProjectGitIntegrationPlan): Promise<ProjectGitConflictPrediction>;
  integrateGitCommit(projectPath: string, plan: ProjectGitIntegrationPlan): Promise<ProjectGitActionResult>;
  continueGitRebase(projectPath: string): Promise<ProjectGitActionResult>;
  skipGitRebase(projectPath: string): Promise<ProjectGitActionResult>;
  abortGitRebase(projectPath: string): Promise<ProjectGitActionResult>;
  initializeGitRepository(projectPath: string): Promise<ProjectGitActionResult>;
  publishGitBranch(projectPath: string, remoteName: string): Promise<ProjectGitActionResult>;
  addGitRemote(projectPath: string, remoteName: string, remoteUrl: string): Promise<ProjectGitActionResult>;
  setGitRemoteUrl(projectPath: string, remoteName: string, remoteUrl: string): Promise<ProjectGitActionResult>;
  renameGitRemote(projectPath: string, remoteName: string, newRemoteName: string): Promise<ProjectGitActionResult>;
  removeGitRemote(projectPath: string, remoteName: string): Promise<ProjectGitActionResult>;
  deleteGitRemoteBranch(projectPath: string, remoteName: string, branchName: string): Promise<ProjectGitActionResult>;
  listProjectFiles(projectPath: string, relativePath?: string): Promise<ProjectFileListResult>;
  searchProjectFiles(
    projectPath: string,
    query: string,
    options?: { limit?: number },
  ): Promise<ProjectFileSearchResult>;
  createProjectEntry(
    projectPath: string,
    parentRelativePath: string,
    name: string,
    kind: ProjectFileMutationKind,
  ): Promise<ProjectFileMutationResult>;
  renameProjectEntry(projectPath: string, relativePath: string, name: string): Promise<ProjectFileMutationResult>;
  deleteProjectEntry(projectPath: string, relativePath: string): Promise<ProjectFileMutationResult>;
  showProjectEntryInFolder(projectPath: string, relativePath: string): Promise<void>;
  listProjectFileApplications(projectPath: string, relativePath: string): Promise<ProjectFileApplication[]>;
  openProjectFileWith(projectPath: string, relativePath: string, applicationId?: string): Promise<void>;
  readProjectFile(projectPath: string, relativePath: string): Promise<ProjectFileReadResult>;
  writeProjectFile(projectPath: string, relativePath: string, content: string): Promise<ProjectFileWriteResult>;
  openTerminal(payload: ProjectBridgeTerminalLaunchPayload): Promise<ProjectBridgeTerminalLaunchResult>;
  openExternalApplication(
    payload: ProjectBridgeExternalApplicationLaunchPayload,
  ): Promise<ProjectBridgeExternalApplicationLaunchResult>;
  runCommand(payload: ProjectBridgeRunCommandPayload): Promise<ProjectBridgeRunResult>;
  stopProcess(pid: number, options?: ProjectBridgeStopProcessOptions): Promise<void>;
  getProcessStatus(pid: number, options?: ProjectBridgeStopProcessOptions): Promise<ProjectBridgeProcessStatusResult>;
  getAutomationProcessResult(
    projectId: string,
    scriptId: string,
    automationRunId: string,
  ): Promise<ProjectBridgeProcessStatusResult | null>;
  sendProcessInput(
    pid: number,
    input: string,
    options?: ProjectBridgeStopProcessOptions,
  ): Promise<ProjectBridgeSendInputResult>;
  stopAllProcesses(): Promise<void>;
  openPath(path: string): Promise<void>;
  showInFileManager(path: string): Promise<void>;
}
