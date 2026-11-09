<script lang="ts">
import type { ProjectGitRepositoryTarget as RememberedProjectGitRepositoryTarget } from "../../types";

const rememberedGitRepositoryTargets = new Map<string, RememberedProjectGitRepositoryTarget>();
const rememberedRepositorySectionOpen = new Map<string, boolean>();
const rememberedTopInfoCollapsed = new Map<string, boolean>();
const rememberedChangesSectionOpen = new Map<string, boolean>();
const repositorySectionChoiceMade = new Set<string>();
const repositorySectionAutoOpened = new Set<string>();
const commitDraftsByContext = new Map<string, string>();
</script>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { waitForVisualFeedback } from "../../lib/visualFeedback";
import {
  ArrowDown,
  ArrowUp,
  Check,
  CircleHelp,
  Cloud,
  CloudDownload,
  CloudUpload,
  ClipboardCopy,
  Crosshair,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Trash2,
  GitBranch,
  GitMerge,
  GitPullRequest,
  GitPullRequestArrow,
  X,
  ChevronDown,
  ChevronRight,
  Minus,
  Plus,
  MoreHorizontal,
  Pencil,
  FolderOpen,
  SquareTerminal,
  ExternalLink,
} from "lucide-vue-next";
import {
  Project,
  type ProjectGitSnapshot,
  type ProjectGitActionResult,
  type ProjectGitBranchSummary,
  type ProjectGitDiffScope,
  type ProjectGitFileChange,
  type ProjectGitFileDiffOptions,
  type ProjectGitFileDiffResult,
  type ProjectGitHeadState,
  type ProjectGitRemoteBranchSummary,
  type ProjectGitRemoteSummary,
  type ProjectGitRepositoryTarget,
  type ProjectGitSubmoduleIndexState,
  type ProjectGitSubmoduleSummary,
  type ProjectGitPushOptions,
} from "../../types";
import { cn } from "../../lib/utils";
import { useStore } from "../../store/useStore";
import {
  type ActionStatusState,
  completeActionProgress,
  dismissActionStatus,
  showActionProgress,
  showActionStatus,
} from "../common/actionStatus";
import { useI18n } from "../../lib/i18n";
import { addAppEscapeRequestListener, type AppEscapeRequestEvent } from "../../lib/escape";
import { gitRemoteProgressOperationId } from "../../lib/gitRemoteProgress";
import { useResizableSplit } from "../../composables/useResizableSplit";
import { gitRepositoryTargetsEqual } from "../../lib/gitRepositoryTarget";
import { orderGithubBaseRemotes } from "../../lib/githubRepository";
import { presentGitCommitRefs } from "../../lib/gitCommitRefs";
import ActionDialog from "../common/ActionDialog.vue";
import BaseModal from "../common/BaseModal.vue";
import UiSelect, { type UiSelectOption } from "../common/UiSelect.vue";
import UiContextMenu from "../common/UiContextMenu.vue";
import type { UiContextMenuAnchor, UiContextMenuItem } from "../common/uiContextMenu";
import GitDiffViewer from "./GitDiffViewer.vue";
import GitChangesPane from "./GitChangesPane.vue";
import GitCommitHistory from "./GitCommitHistory.vue";
import GitAiAnalysisDialog from "./GitAiAnalysisDialog.vue";
import GithubPrDialog from "./GithubPrDialog.vue";
import { clearGitAiAnalysisSessionsForProject } from "../../lib/gitAiAnalysisSession";
import ExternalApplicationLaunchButton from "./ExternalApplicationLaunchButton.vue";

type GitActionState = ActionStatusState | "idle";
type GitRemoteActionName = "fetch" | "pull" | "push";
type RemoteDialogMode = "add" | "edit";
type WorktreeDiffScope = Exclude<ProjectGitDiffScope, "combined">;
type FileReviewSelection = { path: string; scope: WorktreeDiffScope };
type CommitReviewSelection = { commitHash: string; commitMessage: string; path: string };
type GitLeftContext = "changes" | "history";
type AppDialogKind = "danger" | "warning";
type AppActionDialog = {
  kind?: AppDialogKind;
  icon?: "alert" | "trash" | "undo";
  title: string;
  message: string;
  detail?: string;
  confirmLabel: string;
  secondaryLabel?: string;
  cancelLabel?: string;
  onConfirm: () => Promise<void> | void;
  onSecondary?: () => Promise<void> | void;
};
type GitRepositoryRow = {
  key: string;
  target: ProjectGitRepositoryTarget;
  repositoryPath: string;
  depth: 0 | 1;
  name: string;
  kindLabel: string;
  branchLabel: string;
  changeCount: number | null;
  selectable: boolean;
  selected: boolean;
  health: "healthy" | "warning" | "unavailable";
  statusText: string;
  detailLines: string[];
};
type GitRepositoryMenuState = { row: GitRepositoryRow; x: number; y: number };
type FloatingMenuPosition = { left: number; top: number };

const props = defineProps<{
  project: Project;
}>();

const emit = defineEmits<{
  (e: "open-file", relativePath: string): void;
}>();

const store = useStore();
const t = useI18n();
const splitContainerRef = ref<HTMLElement | null>(null);
const filesPaneRef = ref<HTMLElement | null>(null);
const activeRepositoryTarget = ref<ProjectGitRepositoryTarget>(
  rememberedGitRepositoryTargets.get(props.project.id) || { kind: "main" },
);
const repositorySectionOpen = ref(rememberedRepositorySectionOpen.get(props.project.id) || false);
const isTopInfoCollapsed = ref(rememberedTopInfoCollapsed.get(props.project.id) || false);
const repositoryContextGeneration = ref(0);
const repositoryMenu = ref<GitRepositoryMenuState | null>(null);
const changesSectionOpen = ref(false);
const leftContext = computed<GitLeftContext>(() => (changesSectionOpen.value ? "changes" : "history"));
const gitChangesTabRef = ref<HTMLButtonElement | null>(null);
const gitHistoryTabRef = ref<HTMLButtonElement | null>(null);
const changesToolbarRef = ref<HTMLElement | null>(null);
const commitHistoryToolbarRef = ref<HTMLElement | null>(null);
const isAiDialogOpen = ref(false);
const isPrDialogOpen = ref(false);
const isRemoteMenuOpen = ref(false);
const pushMenuAnchor = ref<UiContextMenuAnchor | null>(null);
const pushMenuOpener = ref<HTMLElement | null>(null);
const pushRejectedNonFastForward = ref(false);
const remoteMenuPosition = ref<FloatingMenuPosition>({ left: 8, top: 8 });
const remoteMenuRef = ref<HTMLElement | null>(null);
const remoteBranchQuery = ref("");
const isRemoteDialogOpen = ref(false);
const remoteDialogMode = ref<RemoteDialogMode>("add");
const remoteFormName = ref("");
const remoteFormUrl = ref("");
const remoteFormOriginalName = ref("");
const remoteFormOriginalUrl = ref("");
const activeGitAction = ref("");
const isChangesPaneBusy = ref(false);
const isCommitHistoryBusy = ref(false);
const commitMessage = ref("");
const confirmationDialog = ref<AppActionDialog | null>(null);
const isConfirmationRunning = ref(false);
const {
  bounds: splitBounds,
  firstSize,
  gridTemplateStyle,
  handleSeparatorKeydown,
  isResizing,
  startResize,
} = useResizableSplit({
  containerRef: splitContainerRef,
  firstPaneRef: filesPaneRef,
  layoutKey: "git-main",
  orientation: "horizontal",
  defaultFirstRatio: 0.44,
  minFirstSize: 200,
  minSecondSize: 280,
});
let stopAppEscapeListener = () => {};

const gitWorkspaceSnapshot = computed(() => store.gitWorkspaces[props.project.id]);
const activeRepositoryContext = computed(() =>
  store.resolveGitRepositoryContext(props.project.id, activeRepositoryTarget.value),
);
const snapshot = computed(() => store.gitSnapshotForRepository(props.project.id, activeRepositoryTarget.value));
const headTagNames = computed(() => {
  const currentSnapshot = snapshot.value;
  const headHash = currentSnapshot?.headHash;
  if (!currentSnapshot || !headHash) return [];
  const headCommit = currentSnapshot.commits.find(
    (commit) => commit.hash === headHash || commit.hash.startsWith(headHash),
  );
  if (!headCommit) return [];
  return [
    ...new Set(
      presentGitCommitRefs(headCommit, currentSnapshot)
        .full.filter((ref) => ref.kind === "tag")
        .map((ref) => ref.name),
    ),
  ];
});
const activeGitReadFailure = computed(() => {
  const context = activeRepositoryContext.value;
  if (!context) return null;
  const failures = store.gitRepositoryReadFailures[context.contextKey];
  return failures?.history || failures?.status || failures?.repository || null;
});
const files = computed(() => snapshot.value?.files || []);
const activeRepositoryChangeCount = computed(() => files.value.length);
const activeRepositoryCommitCount = computed(() => snapshot.value?.commitCount ?? 0);
const gitTabBadgeStyle = (count: number) => {
  if (count <= 0) return undefined;
  const badgeWidth = Math.max(12, String(count).length * 5 + 4);
  return { paddingRight: `${badgeWidth + 6}px` };
};
const worktreeSelection = ref<FileReviewSelection | null>(null);
const worktreeDiff = ref<ProjectGitFileDiffResult | null>(null);
const isLoadingWorktreeDiff = ref(false);
const commitReviewSelection = ref<CommitReviewSelection | null>(null);
const reviewScrollTop = ref(0);
const diffReadOptions = ref<Pick<ProjectGitFileDiffOptions, "fullFile" | "ignoreWhitespace">>({
  fullFile: false,
  ignoreWhitespace: false,
});
const currentDiffReadOptions = () => ({
  fullFile: diffReadOptions.value.fullFile === true,
  ignoreWhitespace: diffReadOptions.value.ignoreWhitespace === true,
});
const isDiffViewerExpanded = ref(false);
let diffRequestGeneration = 0;
const worktreeSelectionKey = (selection: FileReviewSelection) => `${selection.scope}:${selection.path}`;
const hasUncommittedChanges = computed(() => files.value.length > 0);
const branchOptions = computed<ProjectGitBranchSummary[]>(() => {
  const branches = snapshot.value?.branches || [];
  if (branches.length === 0) {
    return [{ name: snapshot.value?.branch || "main", current: true }];
  }
  return [...branches].sort((left, right) => {
    if (left.current !== right.current) return left.current ? -1 : 1;
    return left.name.localeCompare(right.name);
  });
});
const remoteBranchByRef = computed(() => {
  const byRef = new Map<string, ProjectGitRemoteBranchSummary>();
  for (const branch of snapshot.value?.remoteBranches || []) {
    byRef.set(branch.ref, branch);
  }
  return byRef;
});
const isRemoteBranchOption = (value: string) => remoteBranchByRef.value.has(value);
const remoteBranchSelectGroups = computed(() => {
  const groups = new Map<string, ProjectGitRemoteBranchSummary[]>();
  for (const branch of remoteBranches.value) {
    const branches = groups.get(branch.remote) || [];
    branches.push(branch);
    groups.set(branch.remote, branches);
  }
  return Array.from(groups, ([remote, branches]) => ({ remote, branches }));
});
const gitBranchSelectOptions = computed<UiSelectOption[]>(() => {
  const options: UiSelectOption[] = [];
  for (const branch of branchOptions.value) {
    options.push({ value: branch.name, label: branch.name });
  }
  for (const group of remoteBranchSelectGroups.value) {
    for (const branch of group.branches) {
      options.push({ value: branch.ref, label: `${branch.remote}/${branch.branch}` });
    }
  }
  return options;
});
const branchOptionMeta = (name: string) => branchOptions.value.find((branch) => branch.name === name);
const currentGitRefLabel = computed(() => {
  if (snapshot.value?.isDetachedHead) {
    return snapshot.value.headHash ? `HEAD @ ${snapshot.value.headHash}` : "detached HEAD";
  }
  return snapshot.value?.branch || "main";
});
const selectedCommitHashes = ref<string[]>([]);
const commitFilterRequest = ref<{ hash: string; requestId: number } | null>(null);
const locateCommitRequest = ref<{ hash: string; requestId: number } | null>(null);
let locateCommitRequestSequence = 0;
let handledGitNavigationRequestAt = 0;
const topBarStatusText = computed(() => {
  if (activeGitReadFailure.value) return activeGitReadFailure.value.message;
  const statusText = snapshot.value?.statusText || t.value.git.noRepo;
  const headHash = snapshot.value?.headHash;
  if (!snapshot.value?.isDetachedHead || !headHash) return statusText;

  const detachedHeadPrefix = `detached HEAD @ ${headHash} · `;
  return statusText.startsWith(detachedHeadPrefix) ? statusText.slice(detachedHeadPrefix.length) : statusText;
});
const topBarStatChipClass =
  "inline-flex shrink-0 items-center rounded px-1 text-[10px] font-bold leading-4 tabular-nums whitespace-nowrap";
const topBarChangeStats = computed(() => {
  const entries = files.value;
  if (entries.length === 0) return null;
  // 合并/变基进行中时 statusText 携带流程提示，保持文本展示
  if (snapshot.value?.mergeInProgress || snapshot.value?.rebaseInProgress) return null;
  const staged = entries.filter((file) => file.staged).length;
  // 与 GitChangesPane 的 stageableFiles 口径一致：未显式标记 unstaged 的旧桥接数据按未暂存计
  const unstaged = entries.filter((file) => file.unstaged || (!file.staged && file.unstaged !== false)).length;
  const conflicted = entries.filter((file) => file.conflicted).length;
  // 三类计数均为 0 时（桥接数据口径异常）退回 statusText 文本展示
  if (staged + unstaged + conflicted === 0) return null;
  return { staged, unstaged, conflicted };
});
const remotes = computed(() => snapshot.value?.remotes || []);
const remoteBranches = computed(() => snapshot.value?.remoteBranches || []);
const filteredRemoteBranches = computed(() => {
  const query = remoteBranchQuery.value.trim().toLocaleLowerCase();
  if (!query) return remoteBranches.value;
  return remoteBranches.value.filter((branch) => branch.ref.toLocaleLowerCase().includes(query));
});
const remoteBranchGroups = computed(() =>
  remotes.value.map((remote) => ({
    remote,
    branches: filteredRemoteBranches.value.filter((branch) => branch.remote === remote.name),
  })),
);
const localBranchNames = computed(() => new Set((snapshot.value?.branches || []).map((branch) => branch.name)));
const upstream = computed(() => snapshot.value?.upstream || null);
const hasUpstream = computed(() => Boolean(upstream.value));
const currentLocalBranch = computed(() => snapshot.value?.branches?.find((branch) => branch.current)?.name || "");
const upstreamLabel = computed(() => upstream.value?.ref || "未设置 upstream");
const remoteStatusText = computed(() => {
  if (upstream.value) {
    return upstream.value.ref;
  }
  if (remotes.value.length > 0) {
    return "此分支未设置 upstream";
  }
  return "未配置 remote";
});
const githubRemotesForPr = computed(() => orderGithubBaseRemotes(remotes.value));
const canCreateGithubPullRequest = computed(
  () =>
    Boolean(snapshot.value?.repositoryPath) &&
    !snapshot.value?.isDetachedHead &&
    Boolean(currentLocalBranch.value) &&
    githubRemotesForPr.value.length > 0 &&
    !isAnyGitWriteRunning.value,
);
const githubPullRequestTitle = computed(() => {
  if (!snapshot.value?.repositoryPath) return "未检测到 Git 仓库，无法创建 PR";
  if (snapshot.value?.isDetachedHead) return "当前处于 detached HEAD，请先切回分支";
  if (githubRemotesForPr.value.length === 0) return "未配置 GitHub 远端，无法创建 PR";
  if (isAnyGitWriteRunning.value) return "Git 操作进行中，请稍后再试";
  return `为 ${currentLocalBranch.value} 创建 GitHub PR`;
});
const openGithubPrDialog = () => {
  if (!canCreateGithubPullRequest.value) return;
  isPrDialogOpen.value = true;
};
const canRunRemoteOperation = computed(() => hasUpstream.value && !isAnyGitWriteRunning.value && !snapshot.value?.rebaseInProgress);
const baseBranch = computed(() => snapshot.value?.base || null);
const canMergeBaseBranch = computed(
  () =>
    Boolean(baseBranch.value) &&
    baseBranch.value?.ref !== snapshot.value?.upstream?.ref &&
    !isAnyGitWriteRunning.value &&
    !snapshot.value?.rebaseInProgress &&
    !snapshot.value?.mergeInProgress,
);
const mergeBaseBranchTitle = computed(() => {
  if (snapshot.value?.rebaseInProgress) return "请先完成或中止当前变基";
  if (!snapshot.value?.repositoryPath) return "未检测到 Git 仓库，无法合并基点分支";
  if (!baseBranch.value) return "未识别到当前分支的基点分支，无法合并";
  if (baseBranch.value.ref === snapshot.value?.upstream?.ref) {
    return `当前分支已跟踪 ${snapshot.value?.upstream?.ref}，使用 Pull 即可更新`;
  }
  if (snapshot.value?.mergeInProgress) return "上一次合并尚未完成，请先解决冲突或放弃合并";
  return `将 ${baseBranch.value.ref} 合并到当前分支`;
});
const baseBranchChipTitle = computed(() =>
  baseBranch.value
    ? `基点分支 ${baseBranch.value.ref}：本地 ahead ${baseBranch.value.ahead ?? 0} · behind ${baseBranch.value.behind ?? 0}`
    : "",
);
const autoFilledMergeMessage = ref("");
const applyMergeCommitMessagePrefill = (
  mergeCommitMessage = snapshot.value?.mergeInProgress ? snapshot.value.mergeCommitMessage : undefined,
) => {
  if (!mergeCommitMessage) return;
  if (!commitMessage.value.trim() || commitMessage.value === autoFilledMergeMessage.value) {
    autoFilledMergeMessage.value = mergeCommitMessage;
    commitMessage.value = mergeCommitMessage;
  } else if (commitMessage.value === mergeCommitMessage) {
    autoFilledMergeMessage.value = mergeCommitMessage;
  }
};
const canInitializeGitRepository = computed(
  () =>
    activeRepositoryTarget.value.kind === "main" &&
    (!activeGitReadFailure.value || activeGitReadFailure.value.code === "not-a-repository") &&
    !snapshot.value?.repositoryPath &&
    !gitWorkspaceSnapshot.value?.repositoryPath &&
    props.project.pathExists !== false &&
    !store.gitRefreshing[props.project.id] &&
    !store.gitWorkspaceRefreshing[props.project.id] &&
    !isAnyGitWriteRunning.value,
);
const canPublishGitBranch = computed(
  () =>
    Boolean(snapshot.value?.repositoryPath) &&
    !snapshot.value?.isDetachedHead &&
    Boolean(currentLocalBranch.value) &&
    remotes.value.length > 0 &&
    !hasUpstream.value &&
    !isAnyGitWriteRunning.value,
);
const isGitSnapshotRefreshing = computed(() => {
  const context = activeRepositoryContext.value;
  if (!context || context.target.kind === "main") return Boolean(store.gitRefreshing[props.project.id]);
  return Boolean(store.gitRepositoryRefreshing[context.contextKey]);
});
const isGitStatusRefreshing = computed(() => {
  const context = activeRepositoryContext.value;
  if (!context || context.target.kind === "main") return Boolean(store.gitStatusRefreshing[props.project.id]);
  return Boolean(store.gitRepositoryStatusRefreshing[context.contextKey]);
});
const isGitRefreshing = computed(() => isGitSnapshotRefreshing.value || isGitStatusRefreshing.value);
const isGitWorkspaceRefreshing = computed(() => Boolean(store.gitWorkspaceRefreshing[props.project.id]));
const gitWorkspaceRelatedCount = computed(() => {
  const linkedWorktrees =
    gitWorkspaceSnapshot.value?.worktrees.entries.filter((entry) => entry.kind === "linked").length || 0;
  return linkedWorktrees + (gitWorkspaceSnapshot.value?.submodules.entries.length || 0);
});
const gitInteractionRefreshActiveIntervalMs = 2_000;
const gitInteractionRefreshNormalIntervalMs = 3_000;
const gitInteractionRefreshIdleIntervalMs = 5_000;
const gitInteractionRefreshActiveWindowMs = 4_000;
const gitInteractionRefreshNormalWindowMs = 12_000;
const gitInteractionRefreshHotWindowMs = 10_000;
const gitResumeRefreshDedupIntervalMs = 1_000;
let lastGitInteractionRefreshAt = 0;
let lastGitInteractionActivityAt = 0;
let lastGitResumeRefreshAt = 0;
let lastGitSnapshotChangeAt = 0;
let wasDocumentVisible = true;
let gitTabUnmounted = false;
let gitInteractionRefreshTimer: number | undefined;

const gitSnapshotRefreshSignature = (currentSnapshot: ProjectGitSnapshot | null) => {
  if (!currentSnapshot) return "";

  const commitSignature = currentSnapshot.commits.map((commit) => commit.hash).join("|");
  const fileSignature = currentSnapshot.files
    .map((file) =>
      [
        file.path,
        file.originalPath || "",
        file.status,
        file.staged ? "1" : "0",
        file.unstaged ? "1" : "0",
        file.additions,
        file.deletions,
      ].join(":\\u0000"),
    )
    .join("|");

  return [
    currentSnapshot.branch,
    currentSnapshot.headHash || "",
    currentSnapshot.isDetachedHead ? "1" : "0",
    currentSnapshot.ahead,
    currentSnapshot.behind,
    currentSnapshot.commitCount,
    commitSignature,
    fileSignature,
  ].join(":\\u0001");
};

const repositoryDisplayName = (repositoryPath: string, fallback: string) => {
  const normalized = repositoryPath.replace(/[\\/]+$/, "");
  return normalized.split(/[\\/]/).pop() || fallback;
};

const gitRepositoryHeadLabel = (head: ProjectGitHeadState) => {
  if (head.name) return head.name;
  if (head.kind === "detached") return `HEAD @ ${head.oid?.slice(0, 7) || "unknown"}`;
  if (head.kind === "unborn") return "无提交";
  if (head.kind === "unknown") return "未检出";
  return head.kind;
};

const gitSubmoduleRegistrationLabels: Record<ProjectGitSubmoduleSummary["registration"], string> = {
  initialized: "已初始化",
  uninitialized: "未初始化",
  unknown: "未声明",
};

const gitSubmoduleCheckoutLabels: Record<ProjectGitSubmoduleSummary["checkout"], string> = {
  available: "可用",
  missing: "未检出",
  "not-repository": "非本仓库的直接检出",
  unreadable: "无法读取",
};

const gitSubmoduleIndexLabels: Record<ProjectGitSubmoduleIndexState["kind"], string> = {
  recorded: "已记录",
  conflicted: "冲突",
  missing: "未记录",
  "not-gitlink": "非 gitlink",
};

const repositoryChangeCount = (
  status: {
    stagedEntries: number;
    unstagedEntries: number;
    untrackedEntries: number;
    conflictedEntries: number;
  } | null,
) =>
  status ? status.stagedEntries + status.unstagedEntries + status.untrackedEntries + status.conflictedEntries : null;

const repositoryChangeDetail = (
  status: {
    stagedEntries: number;
    unstagedEntries: number;
    untrackedEntries: number;
    conflictedEntries: number;
  } | null,
) =>
  status
    ? `变更：staged ${status.stagedEntries} · unstaged ${status.unstagedEntries} · untracked entries ${status.untrackedEntries} · conflicts ${status.conflictedEntries}`
    : "变更：不可用";

const repositoryUpstreamDetail = (upstream: { ref: string; ahead: number; behind: number } | null | undefined) =>
  upstream
    ? `Upstream：${upstream.ref} · ahead ${upstream.ahead} · behind ${upstream.behind}`
    : "Upstream：未配置或不可用";

const repositoryRows = computed<GitRepositoryRow[]>(() => {
  const workspace = gitWorkspaceSnapshot.value;
  const worktrees = workspace?.worktrees.entries || [];
  const mainWorktree = worktrees.find((entry) => entry.kind === "main" || entry.kind === "bare");
  const mainPath = mainWorktree?.path || workspace?.repositoryPath || props.project.path;
  const mainSelectable = mainWorktree
    ? mainWorktree.kind !== "bare" &&
      mainWorktree.pathAvailable &&
      !mainWorktree.prunable &&
      mainWorktree.failure === null
    : !workspace || Boolean(workspace.repositoryPath);
  const mainStatusText =
    mainWorktree?.failure?.message || (mainWorktree?.kind === "bare" ? "裸仓库不可作为工作区" : "主仓库");
  const mainRow: GitRepositoryRow = {
    key: `${props.project.id}:main`,
    target: { kind: "main" },
    repositoryPath: mainPath,
    depth: 0,
    name: repositoryDisplayName(mainPath, props.project.name),
    kindLabel: "主仓库",
    branchLabel:
      mainWorktree?.head.name ||
      (mainWorktree?.head.kind === "detached"
        ? `HEAD @ ${mainWorktree.head.oid?.slice(0, 7) || "unknown"}`
        : currentGitRefLabel.value),
    changeCount: repositoryChangeCount(mainWorktree?.status || null),
    selectable: mainSelectable,
    selected: activeRepositoryTarget.value.kind === "main",
    health: mainSelectable ? (mainWorktree?.locked ? "warning" : "healthy") : "unavailable",
    statusText: mainWorktree?.locked ? mainWorktree.lockReason || "已锁定，可正常使用" : mainStatusText,
    detailLines: [
      `HEAD：${mainWorktree?.head.oid || snapshot.value?.headHash || "不可用"}`,
      repositoryChangeDetail(mainWorktree?.status || null),
      repositoryUpstreamDetail(mainWorktree?.status?.upstream),
    ],
  };

  const submoduleRows = (workspace?.submodules.entries || []).map<GitRepositoryRow>((entry, index) => {
    const selectable = entry.pathAvailable && entry.checkout === "available" && entry.failure === null;
    const target = { kind: "submodule", path: entry.path } as const;
    return {
      key: `${props.project.id}:submodule:${entry.path}:${index}`,
      target,
      repositoryPath: entry.path,
      depth: 1,
      name: repositoryDisplayName(entry.path, "submodule"),
      kindLabel: "子模块",
      branchLabel: gitRepositoryHeadLabel(entry.head),
      changeCount: repositoryChangeCount(entry.status),
      selectable,
      selected: gitRepositoryTargetsEqual(activeRepositoryTarget.value, target),
      health: selectable ? (entry.commitMismatch ? "warning" : "healthy") : "unavailable",
      statusText:
        entry.failure?.message ||
        (entry.commitMismatch ? "检出提交与父仓库记录不一致" : selectable ? "可用" : gitSubmoduleCheckoutLabels[entry.checkout]),
      detailLines: [
        `声明名：${entry.name || "未声明"}`,
        `初始化：${gitSubmoduleRegistrationLabels[entry.registration]}`,
        `URL：${entry.url.declared || entry.url.local || entry.url.effective || "未配置"}`,
        `配置分支：${entry.branch.declared || entry.branch.local || entry.branch.effective || "未配置"}`,
        `父仓库记录：${entry.index.recordedOid || gitSubmoduleIndexLabels[entry.index.kind]}`,
        `检出提交：${entry.head.oid || "不可用"}`,
        repositoryChangeDetail(entry.status),
      ],
    };
  });

  const linkedRows = worktrees
    .filter((entry) => entry.kind === "linked")
    .map<GitRepositoryRow>((entry, index) => {
      const selectable = entry.pathAvailable && !entry.prunable && entry.failure === null;
      const target = { kind: "worktree", path: entry.path } as const;
      return {
        key: `${props.project.id}:worktree:${entry.path}:${index}`,
        target,
        repositoryPath: entry.path,
        depth: 0,
      name: repositoryDisplayName(entry.path, "worktree"),
      kindLabel: "工作树",
      branchLabel: gitRepositoryHeadLabel(entry.head),
        changeCount: repositoryChangeCount(entry.status),
        selectable,
        selected: gitRepositoryTargetsEqual(activeRepositoryTarget.value, target),
        health: selectable ? (entry.locked ? "warning" : "healthy") : "unavailable",
        statusText:
          entry.failure?.message ||
          (entry.prunable
            ? entry.prunableReason || "可清理，路径不可用"
            : entry.locked
              ? entry.lockReason || "已锁定，可正常使用"
              : "可用"),
        detailLines: [
          `HEAD：${entry.head.oid || "不可用"}`,
          repositoryChangeDetail(entry.status),
          repositoryUpstreamDetail(entry.status?.upstream),
        ],
      };
    });

  return [mainRow, ...submoduleRows, ...linkedRows];
});

const selectedRepositoryRow = computed(
  () => repositoryRows.value.find((row) => row.selected) || repositoryRows.value[0],
);
const enabledExternalApplications = computed(() =>
  store.externalApplicationPreferences.applications.filter((application) => application.enabled),
);

const repositoryMenuStyle = computed(() => {
  if (!repositoryMenu.value) return {};
  const width = 288;
  const viewportWidth = globalThis.window?.innerWidth || 1024;
  const viewportHeight = globalThis.window?.innerHeight || 768;
  return {
    left: `${Math.max(8, Math.min(repositoryMenu.value.x, viewportWidth - width - 8))}px`,
    top: `${Math.max(8, Math.min(repositoryMenu.value.y, viewportHeight - 320))}px`,
    maxHeight: "calc(100vh - 1rem)",
  };
});

const positionFloatingMenu = (trigger: HTMLElement, width: number, estimatedHeight: number): FloatingMenuPosition => {
  const rect = trigger.getBoundingClientRect();
  const viewportWidth = document.documentElement.clientWidth || window.innerWidth;
  const viewportHeight = document.documentElement.clientHeight || window.innerHeight;
  const left = Math.max(8, Math.min(rect.left, viewportWidth - width - 8));
  const belowTop = rect.bottom + 6;
  const top = belowTop + estimatedHeight <= viewportHeight - 8 ? belowTop : Math.max(8, rect.top - estimatedHeight - 6);
  return { left, top };
};

const floatingMenuStyle = (position: FloatingMenuPosition, maxHeight = "calc(100vh - 1rem)") => ({
  left: `${position.left}px`,
  top: `${position.top}px`,
  maxHeight,
});

const toggleRepositorySection = () => {
  repositorySectionOpen.value = !repositorySectionOpen.value;
  rememberedRepositorySectionOpen.set(props.project.id, repositorySectionOpen.value);
  repositorySectionChoiceMade.add(props.project.id);
};

const toggleTopInfo = () => {
  isTopInfoCollapsed.value = !isTopInfoCollapsed.value;
  rememberedTopInfoCollapsed.set(props.project.id, isTopInfoCollapsed.value);
};

const changesSectionStateKey = (projectId = props.project.id, target = activeRepositoryTarget.value) =>
  store.resolveGitRepositoryContext(projectId, target)?.contextKey || projectId;

const restoreChangesSectionOpen = (projectId = props.project.id, target = activeRepositoryTarget.value) => {
  changesSectionOpen.value = rememberedChangesSectionOpen.get(changesSectionStateKey(projectId, target)) ?? false;
};

const setChangesSectionOpen = (open: boolean) => {
  const stateKey = changesSectionStateKey();
  changesSectionOpen.value = open;
  rememberedChangesSectionOpen.set(stateKey, open);
};

const refreshActiveRepository = async () => {
  const results = await Promise.allSettled([
    store.refreshGitSnapshot(props.project.id, { force: true }, activeRepositoryTarget.value),
    store.refreshGitWorkspace(props.project.id, { force: true }),
  ]);
  const failure = results.find((result): result is PromiseRejectedResult => result.status === "rejected");
  if (failure) {
    setGitActionResult("error", failure.reason instanceof Error ? failure.reason.message : "刷新 Git 仓库失败。");
  }
};

const isGitHistoryLoadingMore = computed(() => {
  const context = activeRepositoryContext.value;
  return Boolean(context && store.gitRepositoryLoadingMore[context.contextKey]);
});

const isRefreshRunning = () => isGitRefreshing.value || isGitWorkspaceRefreshing.value;

type GitSnapshotRefreshTrigger = "interaction" | "resume";

const gitInteractionRefreshIntervalFor = (trigger: GitSnapshotRefreshTrigger, now: number) => {
  if (trigger === "resume") return gitInteractionRefreshActiveIntervalMs;

  const timeSinceSnapshotChangeMs =
    lastGitSnapshotChangeAt > 0 ? Math.max(0, now - lastGitSnapshotChangeAt) : Number.POSITIVE_INFINITY;
  if (timeSinceSnapshotChangeMs <= gitInteractionRefreshHotWindowMs) {
    return gitInteractionRefreshActiveIntervalMs;
  }

  const timeSinceActivityMs =
    lastGitInteractionActivityAt > 0 ? Math.max(0, now - lastGitInteractionActivityAt) : Number.POSITIVE_INFINITY;
  if (timeSinceActivityMs <= gitInteractionRefreshActiveWindowMs) {
    return gitInteractionRefreshActiveIntervalMs;
  }
  if (timeSinceActivityMs <= gitInteractionRefreshNormalWindowMs) {
    return gitInteractionRefreshNormalIntervalMs;
  }
  return gitInteractionRefreshIdleIntervalMs;
};

const refreshGitSnapshotOnInteraction = (trigger: GitSnapshotRefreshTrigger = "interaction") => {
  if (gitTabUnmounted || isAnyGitWriteRunning.value || isRefreshRunning() || isGitHistoryLoadingMore.value)
    return false;

  const now = Date.now();
  if (trigger === "resume" && now - lastGitResumeRefreshAt < gitResumeRefreshDedupIntervalMs) return false;
  const refreshIntervalMs = gitInteractionRefreshIntervalFor(trigger, now);
  lastGitInteractionActivityAt = now;
  if (trigger === "interaction" && now - lastGitInteractionRefreshAt < refreshIntervalMs) {
    return false;
  }

  const previousSignature = gitSnapshotRefreshSignature(snapshot.value);
  lastGitInteractionRefreshAt = now;
  if (trigger === "resume") lastGitResumeRefreshAt = now;
  const originGeneration = repositoryContextGeneration.value;

  void store
    .refreshGitSnapshotForInteraction(props.project.id, activeRepositoryTarget.value)
    .then(() => {
      if (gitTabUnmounted || repositoryContextGeneration.value !== originGeneration) return;
      const nextSignature = gitSnapshotRefreshSignature(snapshot.value);
      const snapshotChanged = !previousSignature || !nextSignature || previousSignature !== nextSignature;
      if (snapshotChanged) lastGitSnapshotChangeAt = Date.now();
    })
    .catch((error) => {
      if (gitTabUnmounted || repositoryContextGeneration.value !== originGeneration) return;
      setGitActionResult("error", error instanceof Error ? error.message : "刷新 Git 仓库失败。");
    });
  return true;
};

const isGitTabRefreshExemptTarget = (target: EventTarget | null) => {
  if (!(target instanceof Element)) return false;
  return Boolean(
    target.closest(
      "button, a, input, textarea, select, option, label, summary, [role='button'], [role='tab'], [role='menuitem'], [role='option'], [role='checkbox'], [role='switch'], [role='slider'], [role='textbox'], [role='combobox'], [role='treeitem'], [role='separator'], [contenteditable], [data-git-refresh-exempt]",
    ),
  );
};

const handleGitTabInteraction = (event: MouseEvent) => {
  if (isGitTabRefreshExemptTarget(event.target)) return;
  if (gitInteractionRefreshTimer !== undefined) return;
  const originProjectId = props.project.id;
  const originGeneration = repositoryContextGeneration.value;
  gitInteractionRefreshTimer = window.setTimeout(() => {
    gitInteractionRefreshTimer = undefined;
    if (
      gitTabUnmounted ||
      props.project.id !== originProjectId ||
      repositoryContextGeneration.value !== originGeneration
    ) {
      return;
    }
    refreshGitSnapshotOnInteraction();
  }, 0);
};

const handleGitWindowFocus = () => {
  if (document.visibilityState !== "visible") return;
  refreshGitSnapshotOnInteraction("resume");
};

const handleGitVisibilityChange = () => {
  const isVisible = document.visibilityState === "visible";
  if (!isVisible) {
    wasDocumentVisible = false;
    return;
  }
  if (!wasDocumentVisible) {
    wasDocumentVisible = true;
    refreshGitSnapshotOnInteraction("resume");
  }
};

const refreshForTabActivation = () => refreshGitSnapshotOnInteraction("resume");

defineExpose({ refreshActiveRepository, refreshForTabActivation, isRefreshRunning, isTopInfoCollapsed, toggleTopInfo });

const repositoryPath = computed(
  () => snapshot.value?.repositoryPath || activeRepositoryContext.value?.repositoryPath || props.project.path,
);
const selectedDiff = ref<ProjectGitFileDiffResult | null>(null);
const isLoadingDiff = ref(false);
const copiedText = ref("");
const copiedTimer = ref<number | undefined>();

const openAiDialog = () => {
  isAiDialogOpen.value = true;
};

const closeAiDialog = () => {
  isAiDialogOpen.value = false;
};

const closeFloatingControls = () => {
  isRemoteMenuOpen.value = false;
  pushMenuOpener.value = null;
  pushMenuAnchor.value = null;
  repositoryMenu.value = null;
};

const hasFloatingControlsOpen = () => isRemoteMenuOpen.value || Boolean(pushMenuAnchor.value) || Boolean(repositoryMenu.value);

const handleAppEscape = (event: AppEscapeRequestEvent) => {
  if (event.detail.handled) return;
  if (hasFloatingControlsOpen()) {
    closeFloatingControls();
    event.detail.handle();
  }
};

const clearRepositoryBoundState = (projectId = props.project.id) => {
  repositoryContextGeneration.value += 1;
  diffRequestGeneration += 1;
  closeFloatingControls();
  isRemoteDialogOpen.value = false;
  isAiDialogOpen.value = false;
  isDiffViewerExpanded.value = false;
  confirmationDialog.value = null;
  pushRejectedNonFastForward.value = false;
  worktreeSelection.value = null;
  worktreeDiff.value = null;
  isLoadingWorktreeDiff.value = false;
  commitReviewSelection.value = null;
  selectedDiff.value = null;
  isLoadingDiff.value = false;
  selectedCommitHashes.value = [];
  isCommitHistoryBusy.value = false;
  autoFilledMergeMessage.value = "";
  clearGitAiAnalysisSessionsForProject(projectId);
  setGitActionResult("idle", "");
};

const selectGitRepository = (row: GitRepositoryRow) => {
  if (!row.selectable || isAnyGitWriteRunning.value) return;
  const nextContext = store.resolveGitRepositoryContext(props.project.id, row.target);
  if (!nextContext) {
    setGitActionResult("warning", "仓库状态已变化，请刷新后重试。");
    return;
  }
  if (gitRepositoryTargetsEqual(activeRepositoryTarget.value, nextContext.target)) {
    repositoryMenu.value = null;
    return;
  }

  const currentContext = activeRepositoryContext.value;
  if (currentContext) commitDraftsByContext.set(currentContext.contextKey, commitMessage.value);
  clearRepositoryBoundState();
  activeRepositoryTarget.value = nextContext.target;
  lastGitInteractionRefreshAt = 0;
  rememberedGitRepositoryTargets.set(props.project.id, nextContext.target);
  restoreChangesSectionOpen(props.project.id, nextContext.target);
  commitMessage.value = commitDraftsByContext.get(nextContext.contextKey) || "";
  applyMergeCommitMessagePrefill();
  if (!store.gitSnapshotForRepository(props.project.id, nextContext.target)) {
    void store.refreshGitSnapshot(props.project.id, { force: true }, nextContext.target);
  }
};

const applyGitNavigationRequest = () => {
  const request = store.projectDetailsTabRequest;
  if (
    !request ||
    request.tab !== "git" ||
    request.projectId !== props.project.id ||
    !request.commitHash ||
    request.requestedAt === handledGitNavigationRequestAt
  ) {
    return;
  }

  setChangesSectionOpen(false);
  commitFilterRequest.value = { hash: request.commitHash, requestId: request.requestedAt };
  handledGitNavigationRequestAt = request.requestedAt;
  store.projectDetailsTabRequest = null;
};

const repositoryMenuPanelRef = ref<HTMLElement | null>(null);

const repositoryMenuFocusableItems = () =>
  repositoryMenuPanelRef.value
    ? Array.from(repositoryMenuPanelRef.value.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')).filter(
        (element) => !element.disabled,
      )
    : [];

const handleRepositoryMenuKeydown = (event: KeyboardEvent) => {
  if (event.key !== "ArrowDown" && event.key !== "ArrowUp" && event.key !== "Home" && event.key !== "End") return;
  const items = repositoryMenuFocusableItems();
  if (!items.length) return;
  event.preventDefault();
  const current = event.target instanceof Element ? event.target.closest<HTMLButtonElement>('[role="menuitem"]') : null;
  const index = current ? items.indexOf(current) : -1;
  const nextIndex =
    event.key === "Home"
      ? 0
      : event.key === "End"
        ? items.length - 1
        : (Math.max(0, index) + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
  items[nextIndex].focus();
};

const openRepositoryMenu = (event: MouseEvent, row: GitRepositoryRow) => {
  event.stopPropagation();
  closeFloatingControls();
  repositoryMenu.value = { row, x: event.clientX, y: event.clientY };
  void nextTick(() => repositoryMenuFocusableItems()[0]?.focus());
};

const toggleRemoteMenu = async (event: MouseEvent) => {
  const shouldOpen = !isRemoteMenuOpen.value;
  closeFloatingControls();
  if (!shouldOpen) return;
  const trigger = event.currentTarget as HTMLElement;
  remoteBranchQuery.value = "";
  remoteMenuPosition.value = positionFloatingMenu(trigger, 320, 320);
  isRemoteMenuOpen.value = shouldOpen;
  await nextTick();
  if (!remoteMenuRef.value) return;
  remoteMenuPosition.value = positionFloatingMenu(
    trigger,
    remoteMenuRef.value.offsetWidth,
    remoteMenuRef.value.offsetHeight,
  );
};

const runRepositoryExternalAction = (action: "terminal" | "folder") => {
  const row = repositoryMenu.value?.row;
  repositoryMenu.value = null;
  if (!row?.selectable) return;
  if (action === "terminal") void store.openGitRepositoryInTerminal(props.project.id, row.target);
  else void store.showGitRepositoryInFolder(props.project.id, row.target);
};

const openRepositoryWithApplication = (applicationId?: string, row = repositoryMenu.value?.row) => {
  repositoryMenu.value = null;
  if (!row?.selectable) return;
  void store.openGitRepositoryInEditor(props.project.id, row.target, applicationId);
};

const copyRepositoryPath = () => {
  const repositoryPath = repositoryMenu.value?.row.repositoryPath || "";
  repositoryMenu.value = null;
  void copyText(repositoryPath);
};

const remoteActionLabel = (action: GitRemoteActionName) => {
  if (action === "fetch") return "Fetch";
  if (action === "pull") return "Pull";
  return "Push";
};

const remoteActionLoadingMessage = (action: GitRemoteActionName) => {
  if (action === "fetch") return "正在执行 Git fetch...";
  if (action === "pull") return "正在执行 Git pull...";
  return "正在执行 Git push...";
};

const remoteActionTitle = (action: GitRemoteActionName) => {
  if (!hasUpstream.value) return "当前分支未设置 upstream，无法执行远程操作";
  return `${remoteActionLabel(action)} ${upstreamLabel.value}`;
};

const publishGitBranchTitle = () => {
  if (hasUpstream.value) return remoteActionTitle("push");
  if (!snapshot.value?.repositoryPath) return "未检测到 Git 仓库，无法发布当前分支";
  if (snapshot.value.isDetachedHead) return "当前 HEAD 处于 detached 状态，无法发布当前分支";
  if (!currentLocalBranch.value) return "当前 HEAD 未指向本地分支，无法发布当前分支";
  if (remotes.value.length === 0) return "当前仓库未配置 remote，无法发布当前分支";
  return remotes.value.length === 1
    ? `发布 ${currentLocalBranch.value} 到 ${remotes.value[0].name}`
    : "选择 remote 后发布当前分支";
};

const executeInitializeGitRepository = async () => {
  if (!canInitializeGitRepository.value) return;

  activeGitAction.value = "initialize";
  setGitActionResult("loading", "正在初始化 Git 仓库...");
  await waitForVisualFeedback();
  try {
    const result = await store.initializeGitRepository(props.project.id);
    if (!result) {
      setGitActionResult("warning", "当前项目目录不可用，无法初始化 Git 仓库。");
      return;
    }
    setGitActionResult(result.ok ? "success" : "error", result.message);
    if (result.ok) clearCommitSelection();
  } catch (error) {
    setGitActionResult("error", error instanceof Error ? error.message : "初始化 Git 仓库失败。");
  } finally {
    activeGitAction.value = "";
  }
};

const executeGitRemoteAction = async (action: GitRemoteActionName, pushOptions: ProjectGitPushOptions = {}) => {
  if (isAnyGitWriteRunning.value) return;
  closeFloatingControls();
  pushRejectedNonFastForward.value = false;
  if (!hasUpstream.value) {
    setGitActionResult("warning", "当前分支未设置 upstream，无法执行远程操作。");
    return;
  }

  activeGitAction.value = `remote:${action}`;
  setGitActionResult("loading", remoteActionLoadingMessage(action), { retainRemoteProgress: true });
  await waitForVisualFeedback();
  try {
    const result =
      action === "fetch"
        ? await store.fetchGitRemote(props.project.id, activeRepositoryTarget.value)
        : action === "pull"
          ? await store.pullGitRemote(props.project.id, activeRepositoryTarget.value)
          : await store.pushGitRemote(props.project.id, activeRepositoryTarget.value, pushOptions);
    if (!result) {
      setGitActionResult("warning", "当前项目不可用，无法执行远程 Git 操作。", { retainRemoteProgress: true });
      return;
    }
    setGitActionResult(result.ok ? "success" : "error", result.message, { retainRemoteProgress: true });
    pushRejectedNonFastForward.value = action === "push" && !result.ok &&
      /non-fast-forward|\(fetch first\)/i.test(result.message);
    if (result.ok) {
      clearCommitSelection();
    }
  } catch (error) {
    setGitActionResult("error", error instanceof Error ? error.message : "远程 Git 操作失败。", {
      retainRemoteProgress: true,
    });
  } finally {
    activeGitAction.value = "";
  }
};

const mergeConflictState = ref<{ repositoryPath: string; files: string[] } | null>(null);
const activeMergeConflict = computed(() =>
  mergeConflictState.value && mergeConflictState.value.repositoryPath === snapshot.value?.repositoryPath
    ? mergeConflictState.value
    : null,
);
const mergeBannerVisible = computed(() => Boolean(snapshot.value?.mergeInProgress) || Boolean(activeMergeConflict.value));
const mergeBannerFiles = computed(() => files.value.filter((file) => file.conflicted).map((file) => file.path));
const rebaseState = computed(() => snapshot.value?.rebaseInProgress);
const rebaseBannerText = computed(() => {
  const state = rebaseState.value;
  if (!state) return "";
  const progress = state.step && state.total ? ` · ${state.step}/${state.total}` : "";
  const commit = state.stoppedCommit ? ` · 提交 ${state.stoppedCommit.slice(0, 7)}` : "";
  return `${state.branch} 正在变基到 ${state.onto.slice(0, 7)}${progress}${commit}`;
});
const rebaseContinueTitle = computed(() => {
  if (rebaseState.value?.interactive) return "外部交互式变基请在 Git 工具中继续";
  if (!rebaseState.value?.canContinue) return "请先解决并暂存所有冲突";
  return "继续重放后续提交";
});
const executeRebaseControl = async (action: "continue" | "skip" | "abort") => {
  if (isAnyGitWriteRunning.value || !rebaseState.value) return;
  const label = action === "continue" ? "继续变基" : action === "skip" ? "跳过当前提交" : "中止变基";
  activeGitAction.value = `rebase:${action}`;
  setGitActionResult("loading", `正在${label}...`);
  await waitForVisualFeedback();
  try {
    const result = action === "continue"
      ? await store.continueGitRebase(props.project.id, activeRepositoryTarget.value)
      : action === "skip"
        ? await store.skipGitRebase(props.project.id, activeRepositoryTarget.value)
        : await store.abortGitRebase(props.project.id, activeRepositoryTarget.value);
    setGitActionResult(result?.ok ? "success" : "error", result?.message || "当前仓库不可用。");
    if (result?.ok) clearCommitSelection();
  } catch (error) {
    setGitActionResult("error", error instanceof Error ? error.message : `${label}失败。`);
  } finally {
    activeGitAction.value = "";
  }
};
const requestRebaseControl = (action: "skip" | "abort") => {
  if (isAnyGitWriteRunning.value || !rebaseState.value) return;
  const contextKey = activeRepositoryContext.value?.contextKey;
  const stoppedCommit = rebaseState.value.stoppedCommit;
  confirmationDialog.value = {
    kind: "warning",
    title: action === "skip" ? "跳过当前提交" : "中止变基",
    message: action === "skip"
      ? "将丢弃当前提交在本次变基中的改动及其冲突解决结果，并继续处理后续提交。"
      : "将撤回本次变基及期间的冲突解决修改，恢复到变基开始前的分支状态。",
    confirmLabel: action === "skip" ? "跳过此提交" : "中止变基",
    cancelLabel: t.value.common.cancel,
    onConfirm: async () => {
      if (contextKey !== activeRepositoryContext.value?.contextKey || stoppedCommit !== rebaseState.value?.stoppedCommit) {
        setGitActionResult("warning", "仓库或当前提交已变化，请重新确认。");
        return;
      }
      await executeRebaseControl(action);
    },
  };
};

watch(
  () => snapshot.value?.mergeInProgress,
  (mergeInProgress) => {
    if (!mergeInProgress) mergeConflictState.value = null;
  },
);

watch(
  [() => snapshot.value?.mergeInProgress, () => snapshot.value?.mergeCommitMessage],
  ([mergeInProgress, mergeCommitMessage], [previousMergeInProgress]) => {
    applyMergeCommitMessagePrefill();
    if (!mergeInProgress && previousMergeInProgress && autoFilledMergeMessage.value) {
      if (commitMessage.value === autoFilledMergeMessage.value) {
        commitMessage.value = "";
      }
      autoFilledMergeMessage.value = "";
    }
  },
  { immediate: true },
);

const executeMergeGitBaseBranch = async () => {
  if (!canMergeBaseBranch.value) return;

  activeGitAction.value = "remote:merge-base";
  setGitActionResult("loading", "正在合并基点分支...", { retainRemoteProgress: true });
  await waitForVisualFeedback();
  try {
    const result = await store.mergeGitBaseBranch(props.project.id, activeRepositoryTarget.value);
    if (!result) {
      setGitActionResult("warning", "当前项目不可用，无法合并基点分支。", { retainRemoteProgress: true });
      return;
    }
    if (result.conflicted && snapshot.value?.repositoryPath) {
      mergeConflictState.value = {
        repositoryPath: snapshot.value.repositoryPath,
        files: result.conflictedFiles || [],
      };
    }
    if (result.mergeCommitMessage) applyMergeCommitMessagePrefill(result.mergeCommitMessage);
    setGitActionResult(result.ok ? "success" : "error", result.message, { retainRemoteProgress: true });
    if (result.ok) clearCommitSelection();
  } catch (error) {
    setGitActionResult("error", error instanceof Error ? error.message : "合并基点分支失败。", {
      retainRemoteProgress: true,
    });
  } finally {
    activeGitAction.value = "";
  }
};

const executeAbortGitMerge = async () => {
  if (isAnyGitWriteRunning.value) return;

  activeGitAction.value = "remote:abort-merge";
  setGitActionResult("loading", "正在放弃合并...");
  await waitForVisualFeedback();
  try {
    const result = await store.abortGitMerge(props.project.id, activeRepositoryTarget.value);
    if (!result) {
      setGitActionResult("warning", "当前项目不可用，无法放弃合并。");
      return;
    }
    setGitActionResult(result.ok ? "success" : "error", result.message);
    if (result.ok) mergeConflictState.value = null;
  } catch (error) {
    setGitActionResult("error", error instanceof Error ? error.message : "放弃合并失败。");
  } finally {
    activeGitAction.value = "";
  }
};

const resolveMergeConflictInEditor = (applicationId?: string) => {
  if (isAnyGitWriteRunning.value) return;
  void store.openGitRepositoryInEditor(props.project.id, activeRepositoryTarget.value, applicationId);
};

const executeFetchGitRemoteByName = async (remoteName: string) => {
  if (isAnyGitWriteRunning.value || !remoteName) return;

  activeGitAction.value = `remote:fetch:${remoteName}`;
  setGitActionResult("loading", `正在刷新 ${remoteName} 的远端分支...`, { retainRemoteProgress: true });
  await waitForVisualFeedback();
  try {
    const result = await store.fetchGitRemoteByName(props.project.id, remoteName, activeRepositoryTarget.value);
    if (!result) {
      setGitActionResult("warning", "当前项目不可用，无法刷新 remote 分支。", { retainRemoteProgress: true });
      return;
    }
    setGitActionResult(result.ok ? "success" : "error", result.message, { retainRemoteProgress: true });
    if (result.ok) clearCommitSelection();
  } catch (error) {
    setGitActionResult("error", error instanceof Error ? error.message : "刷新 remote 分支失败。", {
      retainRemoteProgress: true,
    });
  } finally {
    activeGitAction.value = "";
  }
};

const executeCheckoutRemoteBranch = async (remoteRef: string, force = false) => {
  if (isAnyGitWriteRunning.value || !remoteRef) return;

  isRemoteMenuOpen.value = false;
  activeGitAction.value = `remote:checkout:${remoteRef}`;
  setGitActionResult("loading", force ? `正在强制检出 ${remoteRef}...` : `正在检出 ${remoteRef}...`);
  await waitForVisualFeedback();
  try {
    const result = await store.checkoutGitRemoteBranch(
      props.project.id,
      remoteRef,
      { force },
      activeRepositoryTarget.value,
    );
    if (!result) {
      setGitActionResult("warning", "当前项目不可用，无法检出远程分支。");
      return;
    }
    if (!result.ok && !force && result.blockReason === "dirty-worktree") {
      setGitActionResult("idle", "");
      confirmationDialog.value = {
        kind: "danger",
        icon: "trash",
        title: "强制检出远程分支",
        message: `当前工作区存在未提交变更。继续检出 ${remoteRef} 会丢弃这些本地变更。`,
        detail: remoteRef,
        confirmLabel: "强制检出",
        cancelLabel: t.value.common.cancel,
        onConfirm: () => executeCheckoutRemoteBranch(remoteRef, true),
      };
      return;
    }
    setGitActionResult(result.ok ? "success" : "error", result.message);
    if (result.ok) clearCommitSelection();
  } catch (error) {
    setGitActionResult("error", error instanceof Error ? error.message : "检出远程分支失败。");
  } finally {
    activeGitAction.value = "";
  }
};

const requestCheckoutRemoteBranch = (branch: ProjectGitRemoteBranchSummary) => {
  if (isAnyGitWriteRunning.value || localBranchNames.value.has(branch.branch)) return;
  void executeCheckoutRemoteBranch(branch.ref);
};

const executeDeleteGitRemoteBranch = async (remoteName: string, branchName: string) => {
  if (isAnyGitWriteRunning.value || !remoteName || !branchName) return;

  isRemoteMenuOpen.value = false;
  activeGitAction.value = `remote:delete-branch:${remoteName}/${branchName}`;
  setGitActionResult("loading", `正在从 ${remoteName} 删除远端分支 ${branchName}...`, {
    retainRemoteProgress: true,
  });
  await waitForVisualFeedback();
  try {
    const result = await store.deleteGitRemoteBranch(
      props.project.id,
      remoteName,
      branchName,
      activeRepositoryTarget.value,
    );
    if (!result) {
      setGitActionResult("warning", "当前项目不可用，无法删除远端分支。", { retainRemoteProgress: true });
      return;
    }
    setGitActionResult(result.ok ? "success" : "error", result.message, { retainRemoteProgress: true });
    if (result.ok) clearCommitSelection();
  } catch (error) {
    setGitActionResult("error", error instanceof Error ? error.message : "删除远端分支失败。", {
      retainRemoteProgress: true,
    });
  } finally {
    activeGitAction.value = "";
  }
};

const requestDeleteGitRemoteBranch = (remote: ProjectGitRemoteSummary, branch: ProjectGitRemoteBranchSummary) => {
  if (isAnyGitWriteRunning.value) return;

  closeFloatingControls();
  const trackingWarning =
    upstream.value?.ref === branch.ref ? "当前分支正在跟踪此远端分支；删除后将解除本地 upstream。" : "";
  confirmationDialog.value = {
    kind: "danger",
    icon: "trash",
    title: "删除远端分支",
    message: `将从 ${remote.name} 删除远端分支 ${branch.branch}。不会删除本地分支，此操作会影响远端仓库中的其他协作者。`,
    detail: [remote.pushUrl || remote.fetchUrl, trackingWarning].filter(Boolean).join("\n"),
    confirmLabel: "删除远端分支",
    cancelLabel: t.value.common.cancel,
    onConfirm: () => executeDeleteGitRemoteBranch(remote.name, branch.branch),
  };
};

const executePublishGitBranch = async (remoteName: string) => {
  if (!canPublishGitBranch.value || !remoteName) return;

  isRemoteMenuOpen.value = false;
  activeGitAction.value = `remote:publish:${remoteName}`;
  setGitActionResult("loading", `正在发布 ${currentLocalBranch.value} 到 ${remoteName}...`, {
    retainRemoteProgress: true,
  });
  await waitForVisualFeedback();
  try {
    const result = await store.publishGitBranch(props.project.id, remoteName, activeRepositoryTarget.value);
    if (!result) {
      setGitActionResult("warning", "当前项目不可用，无法发布 Git 分支。", { retainRemoteProgress: true });
      return;
    }
    setGitActionResult(result.ok ? "success" : "error", result.message, { retainRemoteProgress: true });
    if (result.ok) clearCommitSelection();
  } catch (error) {
    setGitActionResult("error", error instanceof Error ? error.message : "发布当前分支失败。", {
      retainRemoteProgress: true,
    });
  } finally {
    activeGitAction.value = "";
  }
};

const requestPublishGitBranch = (remote: ProjectGitRemoteSummary) => {
  const branch = currentLocalBranch.value;
  if (!canPublishGitBranch.value || !branch) return;

  isRemoteMenuOpen.value = false;
  confirmationDialog.value = {
    kind: "warning",
    title: "发布当前分支",
    message: `将 ${branch} 发布到 ${remote.name}/${branch} 并设置 upstream。`,
    detail: remote.pushUrl || remote.fetchUrl,
    confirmLabel: "发布分支",
    cancelLabel: t.value.common.cancel,
    onConfirm: () => executePublishGitBranch(remote.name),
  };
};

const requestGitPush = () => {
  if (isAnyGitWriteRunning.value || !hasUpstream.value) return;
  closeFloatingControls();
  const tagNames = headTagNames.value;
  if (tagNames.length === 0) {
    void executeGitRemoteAction("push");
    return;
  }

  isRemoteMenuOpen.value = false;
  confirmationDialog.value = {
    kind: "warning",
    title: "推送 Git 标签",
    message: `当前 HEAD 关联 ${tagNames.length} 个标签。是否一并推送到 ${upstreamLabel.value}？`,
    detail: tagNames.join("\n"),
    confirmLabel: "推送标签",
    secondaryLabel: "仅推送提交",
    cancelLabel: t.value.common.cancel,
    onConfirm: () => executeGitRemoteAction("push", { tagNames }),
    onSecondary: () => executeGitRemoteAction("push"),
  };
};

const requestForceGitPush = () => {
  if (isAnyGitWriteRunning.value || !hasUpstream.value) return;
  closeFloatingControls();
  const target = upstream.value;
  const headHash = snapshot.value?.headHash;
  const expectedHash = snapshot.value?.remoteBranches?.find(
    (branch) => branch.remote === target?.remote && branch.branch === target?.branch,
  )?.commitHash;
  if (!target || !headHash || !expectedHash || snapshot.value?.isDetachedHead) {
    setGitActionResult("warning", "无法确定当前分支或远端提交，请检查分支状态后重试。");
    return;
  }
  const projectId = props.project.id;
  const repositoryTarget = activeRepositoryTarget.value;
  const generation = repositoryContextGeneration.value;
  const forceWithLease = { remote: target.remote, branch: target.branch, expectedHash, headHash };
  confirmationDialog.value = {
    kind: "danger",
    title: "强制推送分支",
    message: `将本地 ${currentLocalBranch.value} 推送到 ${target.ref}，改写远端分支历史。若远端分支已发生变化，本次推送将被拒绝。`,
    detail: `远端提交：${expectedHash}\n本地提交：${headHash}`,
    confirmLabel: "强制推送",
    cancelLabel: t.value.common.cancel,
    onConfirm: () => {
      if (props.project.id !== projectId || repositoryContextGeneration.value !== generation ||
        !gitRepositoryTargetsEqual(repositoryTarget, activeRepositoryTarget.value)) return;
      return executeGitRemoteAction("push", { forceWithLease });
    },
  };
};

const togglePushMenu = (event: MouseEvent) => {
  const trigger = event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
  if (!trigger) return;
  if (pushMenuAnchor.value) {
    closePushMenu();
    return;
  }
  closeFloatingControls();
  if (!canRunRemoteOperation.value) return;
  pushMenuOpener.value = trigger;
  const rect = trigger.getBoundingClientRect();
  pushMenuAnchor.value = { x: rect.right, y: rect.bottom + 6, aboveY: rect.top - 6, alignRight: true };
};

const closePushMenu = (restoreFocus = true) => {
  const opener = pushMenuOpener.value;
  pushMenuOpener.value = null;
  pushMenuAnchor.value = null;
  if (restoreFocus) void nextTick(() => opener?.isConnected && opener.focus());
};

const isPushMenuOutsidePointerDownAllowed = (target: EventTarget | null) =>
  !(target instanceof Element && target.closest("[data-git-top-menu-trigger]"));

const handlePushMenuClosed = ({ reason }: { reason: string }) => {
  if (reason === "escape") {
    closePushMenu();
    return;
  }
  pushMenuOpener.value = null;
  pushMenuAnchor.value = null;
};

const pushMenuItems = computed<UiContextMenuItem[]>(() => [
  {
    type: "item",
    key: "force-push",
    label: "强制推送",
    icon: CloudUpload,
    danger: true,
    disabled: !canRunRemoteOperation.value,
    title: "使用租约保护改写远端分支历史；远端提交发生变化时会拒绝推送。",
    onSelect: () => requestForceGitPush(),
  },
]);

const handlePushAction = (event: MouseEvent) => {
  if (hasUpstream.value) {
    requestGitPush();
    return;
  }
  if (!canPublishGitBranch.value) return;
  if (remotes.value.length === 1) {
    requestPublishGitBranch(remotes.value[0]);
    return;
  }
  event.stopPropagation();
  toggleRemoteMenu(event);
};

const openAddRemoteDialog = () => {
  if (isAnyGitWriteRunning.value) return;
  isRemoteMenuOpen.value = false;
  remoteDialogMode.value = "add";
  remoteFormName.value = "";
  remoteFormUrl.value = "";
  remoteFormOriginalName.value = "";
  remoteFormOriginalUrl.value = "";
  isRemoteDialogOpen.value = true;
};

const openEditRemoteDialog = (remote: ProjectGitRemoteSummary) => {
  if (isAnyGitWriteRunning.value) return;
  isRemoteMenuOpen.value = false;
  remoteDialogMode.value = "edit";
  remoteFormName.value = remote.name;
  remoteFormUrl.value = remote.fetchUrl || remote.pushUrl;
  remoteFormOriginalName.value = remote.name;
  remoteFormOriginalUrl.value = remoteFormUrl.value;
  isRemoteDialogOpen.value = true;
};

const closeRemoteDialog = () => {
  if (isAnyGitWriteRunning.value) return;
  isRemoteDialogOpen.value = false;
};

const validateRemoteForm = () => {
  const name = remoteFormName.value.trim();
  const url = remoteFormUrl.value.trim();
  if (!name) return "请输入 remote 名称。";
  if (name.startsWith("-")) return "remote 名称不能以 - 开头。";
  if (!/^[A-Za-z0-9._-]+$/.test(name)) return "remote 名称只能包含字母、数字、点、下划线和短横线。";
  if (remoteDialogMode.value === "add" || name !== remoteFormOriginalName.value) {
    if (remotes.value.some((remote) => remote.name === name)) {
      return `remote ${name} 已存在，请换一个名称。`;
    }
  }
  if (!url) return "请输入 remote URL。";
  if (/[\u0000-\u001f\u007f]/.test(url)) return "remote URL 不能包含控制字符。";
  return "";
};

const submitRemoteDialog = async () => {
  if (isAnyGitWriteRunning.value) return;
  const validationMessage = validateRemoteForm();
  if (validationMessage) {
    setGitActionResult("warning", validationMessage);
    return;
  }

  const name = remoteFormName.value.trim();
  const url = remoteFormUrl.value.trim();
  const isAdd = remoteDialogMode.value === "add";
  const isRename = !isAdd && name !== remoteFormOriginalName.value;
  const isUrlChanged = !isAdd && url !== remoteFormOriginalUrl.value;
  const action = isAdd ? "add" : isRename ? "rename" : "set-url";
  activeGitAction.value = `remote:${action}:${name}`;
  setGitActionResult(
    "loading",
    isAdd ? "正在添加 remote..." : isRename ? `正在将 remote 重命名为 ${name}...` : "正在更新 remote URL...",
  );
  await waitForVisualFeedback();
  try {
    let result: ProjectGitActionResult | null;
    if (isAdd) {
      result = await store.addGitRemote(props.project.id, name, url, activeRepositoryTarget.value);
    } else if (isRename) {
      result = await store.renameGitRemote(
        props.project.id,
        remoteFormOriginalName.value,
        name,
        activeRepositoryTarget.value,
      );
      if (result?.ok) {
        remoteFormOriginalName.value = name;
        if (isUrlChanged) {
          setGitActionResult("loading", "正在更新 remote URL...");
          result = await store.setGitRemoteUrl(props.project.id, name, url, activeRepositoryTarget.value);
          if (result?.ok) {
            remoteFormOriginalUrl.value = url;
          }
        }
      }
    } else {
      result = await store.setGitRemoteUrl(props.project.id, name, url, activeRepositoryTarget.value);
      if (result?.ok) {
        remoteFormOriginalUrl.value = url;
      }
    }
    if (!result) {
      setGitActionResult("warning", "当前项目不可用，无法更新 remote。");
      return;
    }
    setGitActionResult(result.ok ? "success" : "error", result.message);
    if (result.ok) {
      isRemoteDialogOpen.value = false;
    }
  } catch (error) {
    setGitActionResult("error", error instanceof Error ? error.message : "更新 remote 失败。");
  } finally {
    activeGitAction.value = "";
  }
};

const executeRemoveRemote = async (remoteName: string) => {
  if (isAnyGitWriteRunning.value) return;
  activeGitAction.value = `remote:remove:${remoteName}`;
  setGitActionResult("loading", `正在删除 remote：${remoteName}...`);
  await waitForVisualFeedback();
  try {
    const result = await store.removeGitRemote(props.project.id, remoteName, activeRepositoryTarget.value);
    if (!result) {
      setGitActionResult("warning", "当前项目不可用，无法删除 remote。");
      return;
    }
    setGitActionResult(result.ok ? "success" : "error", result.message);
  } catch (error) {
    setGitActionResult("error", error instanceof Error ? error.message : "删除 remote 失败。");
  } finally {
    activeGitAction.value = "";
  }
};

const requestRemoveRemote = (remote: ProjectGitRemoteSummary) => {
  if (isAnyGitWriteRunning.value) return;
  closeFloatingControls();
  confirmationDialog.value = {
    kind: "danger",
    icon: "trash",
    title: "删除 Git remote",
    message: `此操作会从当前仓库删除 remote：${remote.name}。`,
    detail: remote.fetchUrl || remote.pushUrl,
    confirmLabel: "删除 remote",
    cancelLabel: t.value.common.cancel,
    onConfirm: () => executeRemoveRemote(remote.name),
  };
};

const setGitActionResult = (
  state: GitActionState,
  message: string,
  { retainRemoteProgress = false }: { retainRemoteProgress?: boolean } = {},
) => {
  if (state === "idle" || !message) {
    dismissActionStatus();
    return;
  }
  if (retainRemoteProgress && state === "loading") {
    showActionProgress({
      operationId: gitRemoteProgressOperationId,
      state,
      message,
      entries: [
        {
          timestamp: new Date().toLocaleTimeString(store.locale, { hour12: false }),
          message,
          stage: "start",
        },
      ],
    });
    return;
  }
  if (retainRemoteProgress && state !== "loading") {
    completeActionProgress(state, message, gitRemoteProgressOperationId);
    return;
  }
  showActionStatus({ state, message });
};

const isDirtyGitWriteBlock = (result: ProjectGitActionResult, options: { force?: boolean }) =>
  !options.force && !result.ok && result.blockReason === "dirty-worktree";

const closeConfirmationDialog = () => {
  if (isConfirmationRunning.value) return;
  confirmationDialog.value = null;
};

const confirmRiskyAction = async () => {
  const dialog = confirmationDialog.value;
  if (!dialog || isConfirmationRunning.value) return;

  isConfirmationRunning.value = true;
  confirmationDialog.value = null;
  try {
    await dialog.onConfirm();
  } finally {
    isConfirmationRunning.value = false;
  }
};

const confirmSecondaryAction = async () => {
  const dialog = confirmationDialog.value;
  if (!dialog?.onSecondary || isConfirmationRunning.value) return;

  isConfirmationRunning.value = true;
  confirmationDialog.value = null;
  try {
    await dialog.onSecondary();
  } finally {
    isConfirmationRunning.value = false;
  }
};

const clearWorktreeReview = () => {
  diffRequestGeneration += 1;
  isDiffViewerExpanded.value = false;
  worktreeSelection.value = null;
  worktreeDiff.value = null;
  isLoadingWorktreeDiff.value = false;
};

const loadWorktreeDiff = async (selection: FileReviewSelection) => {
  const generation = ++diffRequestGeneration;
  worktreeSelection.value = selection;
  commitReviewSelection.value = null;
  isLoadingWorktreeDiff.value = true;
  worktreeDiff.value = { path: selection.path, scope: selection.scope, diff: "" };
  try {
    const result = await store.readGitFileDiff(
      props.project.id,
      selection.path,
      { scope: selection.scope, ...currentDiffReadOptions() },
      activeRepositoryTarget.value,
    );
    if (
      generation === diffRequestGeneration &&
      worktreeSelection.value &&
      worktreeSelectionKey(worktreeSelection.value) === worktreeSelectionKey(selection) &&
      result?.path === selection.path &&
      result.scope === selection.scope
    ) {
      worktreeDiff.value = result;
    }
  } catch (error) {
    if (generation === diffRequestGeneration) {
      worktreeDiff.value = {
        path: selection.path,
        scope: selection.scope,
        diff: "",
        message: error instanceof Error ? error.message : "读取 Git diff 失败。",
      };
    }
  } finally {
    if (generation === diffRequestGeneration) isLoadingWorktreeDiff.value = false;
  }
};

const executeSwitchBranch = async (branchName: string, options: { force?: boolean } = {}) => {
  if (!branchName || branchName === snapshot.value?.branch || isAnyGitWriteRunning.value) {
    return;
  }

  activeGitAction.value = `branch:${branchName}`;
  setGitActionResult("loading", options.force ? `正在强制切换到 ${branchName}...` : `正在切换到 ${branchName}...`);
  await waitForVisualFeedback();
  try {
    const result = await store.switchGitBranch(props.project.id, branchName, options, activeRepositoryTarget.value);
    if (!result) {
      setGitActionResult("warning", "当前项目不可用，无法切换分支。");
      return;
    }
    if (isDirtyGitWriteBlock(result, options)) {
      setGitActionResult("idle", "");
      requestForceSwitchBranch(branchName);
      return;
    }
    setGitActionResult(result.ok ? "success" : "error", result.message);
    if (result.ok) {
      clearCommitSelection();
    }
  } catch (error) {
    setGitActionResult("error", error instanceof Error ? error.message : "切换分支失败。");
  } finally {
    activeGitAction.value = "";
  }
};

const requestForceSwitchBranch = (branchName: string) => {
  confirmationDialog.value = {
    kind: "danger",
    icon: "trash",
    title: "强制切换分支",
    message: `当前工作区存在未提交变更。强制切换到 ${branchName} 会丢弃这些本地变更。`,
    detail: formatGitFileLines(files.value, ""),
    confirmLabel: "强制切换",
    cancelLabel: t.value.common.cancel,
    onConfirm: () => executeSwitchBranch(branchName, { force: true }),
  };
};

const handleSwitchBranch = async (branchName: string) => {
  if (!branchName || branchName === snapshot.value?.branch || isAnyGitWriteRunning.value) {
    return;
  }
  if (hasUncommittedChanges.value) {
    requestForceSwitchBranch(branchName);
    return;
  }

  await executeSwitchBranch(branchName);
};

const isBranchRenameDialogOpen = ref(false);
const branchRenameSource = ref("");
const branchRenameName = ref("");
const branchRenameError = ref("");
const branchRenameInputRef = ref<HTMLInputElement | null>(null);

const openBranchRenameDialog = (branchName: string) => {
  if (isAnyGitWriteRunning.value || !branchName) return;
  branchRenameSource.value = branchName;
  branchRenameName.value = branchName;
  branchRenameError.value = "";
  isBranchRenameDialogOpen.value = true;
  void nextTick(() => branchRenameInputRef.value?.select());
};

const closeBranchRenameDialog = () => {
  if (isAnyGitWriteRunning.value) return;
  isBranchRenameDialogOpen.value = false;
  branchRenameError.value = "";
};

const executeRenameGitBranch = async () => {
  const sourceBranch = branchRenameSource.value;
  const nextBranchName = branchRenameName.value.trim();
  if (isAnyGitWriteRunning.value || !sourceBranch || !nextBranchName) return;
  if (nextBranchName === sourceBranch) {
    isBranchRenameDialogOpen.value = false;
    branchRenameError.value = "";
    return;
  }

  activeGitAction.value = `rename-branch:${sourceBranch}`;
  setGitActionResult("loading", `正在将分支 ${sourceBranch} 重命名为 ${nextBranchName}...`);
  await waitForVisualFeedback();
  try {
    const result = await store.renameGitBranch(
      props.project.id,
      sourceBranch,
      nextBranchName,
      activeRepositoryTarget.value,
    );
    if (!result) {
      setGitActionResult("warning", "当前项目不可用，无法重命名分支。");
      return;
    }
    setGitActionResult(result.ok ? "success" : "error", result.message);
    if (result.ok) {
      isBranchRenameDialogOpen.value = false;
      branchRenameError.value = "";
    } else {
      branchRenameError.value = result.message;
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : "重命名分支失败。";
    setGitActionResult("error", message);
    branchRenameError.value = message;
  } finally {
    activeGitAction.value = "";
  }
};

const executeDeleteLocalGitBranch = async (branchName: string, force = false) => {
  if (!branchName || isAnyGitWriteRunning.value) return;
  activeGitAction.value = `delete-branch:${branchName}`;
  setGitActionResult("loading", force ? `正在强制删除分支 ${branchName}...` : `正在删除分支 ${branchName}...`);
  await waitForVisualFeedback();
  try {
    const result = await store.deleteGitBranch(props.project.id, branchName, { force }, activeRepositoryTarget.value);
    if (!result) {
      setGitActionResult("warning", "当前项目不可用，无法删除分支。");
      return;
    }
    if (!result.ok && !force && result.blockReason === "unmerged-branch") {
      setGitActionResult("idle", "");
      requestForceDeleteLocalGitBranch(branchName);
      return;
    }
    setGitActionResult(result.ok ? "success" : "error", result.message);
  } catch (error) {
    setGitActionResult("error", error instanceof Error ? error.message : "删除分支失败。");
  } finally {
    activeGitAction.value = "";
  }
};

const requestDeleteLocalGitBranch = (branchName: string) => {
  if (isAnyGitWriteRunning.value || !branchName) return;
  if (branchName === snapshot.value?.branch) return;
  closeFloatingControls();
  confirmationDialog.value = {
    kind: "danger",
    icon: "trash",
    title: "删除本地分支",
    message: `将从仓库删除本地分支 ${branchName}。不会影响远端同名分支。`,
    detail: `refs/heads/${branchName}`,
    confirmLabel: "删除分支",
    cancelLabel: t.value.common.cancel,
    onConfirm: () => executeDeleteLocalGitBranch(branchName),
  };
};

const requestForceDeleteLocalGitBranch = (branchName: string) => {
  confirmationDialog.value = {
    kind: "danger",
    icon: "trash",
    title: "强制删除未合并分支",
    message: `分支 ${branchName} 包含尚未合并的提交，强制删除后这些提交将无法通过该分支访问。`,
    detail: `refs/heads/${branchName}`,
    confirmLabel: "强制删除",
    cancelLabel: t.value.common.cancel,
    onConfirm: () => executeDeleteLocalGitBranch(branchName, true),
  };
};

const requestLocateCommitInHistory = (hash: string) => {
  if (!hash) return;
  setLeftContext("history");
  locateCommitRequest.value = { hash, requestId: (locateCommitRequestSequence += 1) };
};

const requestLocateBranchInHistory = (branchName: string) => {
  const branch = branchOptionMeta(branchName);
  const hash =
    branch?.current && snapshot.value?.headHash ? snapshot.value.headHash : branch?.commitHash || "";
  requestLocateCommitInHistory(hash);
};

const requestLocateRemoteBranchInHistory = (ref: string) => {
  requestLocateCommitInHistory(remoteBranchByRef.value.get(ref)?.commitHash || "");
};

const requestSelectRemoteBranch = (ref: string) => {
  if (isAnyGitWriteRunning.value) return;
  const remoteBranch = remoteBranchByRef.value.get(ref);
  if (!remoteBranch) return;
  if (localBranchNames.value.has(remoteBranch.branch)) {
    void handleSwitchBranch(remoteBranch.branch);
    return;
  }
  requestCheckoutRemoteBranch(remoteBranch);
};

const handleBranchSelect = (value: string) => {
  if (isRemoteBranchOption(value)) {
    requestSelectRemoteBranch(value);
    return;
  }
  void handleSwitchBranch(value);
};

const fileLabel = (status: string) => {
  if (status === "ADDED") return t.value.git.added;
  if (status === "DELETED") return t.value.git.deleted;
  if (status === "RENAMED") return t.value.git.renamed;
  if (status === "UNTRACKED") return t.value.git.untracked;
  return t.value.git.modified;
};

const gitFileDisplayPath = (file: ProjectGitFileChange) =>
  file.originalPath && file.originalPath !== file.path ? `${file.originalPath} -> ${file.path}` : file.path;

const formatGitFileLines = (sourceFiles: ProjectGitFileChange[], emptyMessage: string) => {
  const lines = sourceFiles
    .map((file) => {
      const stagingState = [file.staged ? "staged" : "", file.unstaged ? "unstaged" : ""].filter(Boolean).join("/");
      const stagingSuffix = stagingState ? `, ${stagingState}` : "";
      return `- ${gitFileDisplayPath(file)} (+${file.additions}/-${file.deletions}, ${fileLabel(file.status)}${stagingSuffix})`;
    })
    .join("\n");

  return lines || emptyMessage;
};

const isGitActionRunning = computed(() => Boolean(activeGitAction.value));
const isAnyGitWriteRunning = computed(
  () =>
    Boolean(activeGitAction.value) ||
    isChangesPaneBusy.value ||
    isCommitHistoryBusy.value ||
    (store.gitWritesInProgress[props.project.id] || 0) > 0,
);
const isChangesPaneExternallyDisabled = computed(
  () =>
    Boolean(activeGitAction.value) ||
    isCommitHistoryBusy.value ||
    (!isChangesPaneBusy.value && (store.gitWritesInProgress[props.project.id] || 0) > 0),
);
const clearCommitSelection = () => {
  selectedCommitHashes.value = [];
};

const setLeftContext = (context: GitLeftContext, shouldFocus = false) => {
  setChangesSectionOpen(context === "changes");
  if (shouldFocus) {
    void nextTick(() => (context === "changes" ? gitChangesTabRef.value : gitHistoryTabRef.value)?.focus());
  }
};

const changesPaneRef = ref<InstanceType<typeof GitChangesPane> | null>(null);
const isChangesAmendMode = ref(false);
const handleStartAmendFromHistory = () => {
  setLeftContext("changes");
  changesPaneRef.value?.startAmendMode();
};
const handleCancelAmendFromHistory = () => {
  changesPaneRef.value?.cancelAmendMode();
};
const handleUndoCompletedFromHistory = (restoredMessage?: string) => {
  if (typeof restoredMessage === "string" && restoredMessage) commitMessage.value = restoredMessage;
  setLeftContext("changes");
};

const handleLeftContextKeydown = (event: KeyboardEvent) => {
  if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
  event.preventDefault();
  setLeftContext(event.key === "ArrowLeft" || event.key === "Home" ? "changes" : "history", true);
};

const copyText = async (value: string) => {
  if (!value) return false;
  try {
    await navigator.clipboard.writeText(value);
    copiedText.value = value;
    window.clearTimeout(copiedTimer.value);
    copiedTimer.value = window.setTimeout(() => {
      if (copiedText.value === value) copiedText.value = "";
    }, 1200);
    return true;
  } catch {
    copiedText.value = "";
    return false;
  }
};

const handleOpenFile = (relativePath: string) => {
  if (activeRepositoryTarget.value.kind !== "main") {
    void store.openGitRepositoryInEditor(props.project.id, activeRepositoryTarget.value);
    return;
  }
  emit("open-file", relativePath);
};

const handleChangesFileSelection = (selection: FileReviewSelection | null) => {
  if (selection) void loadWorktreeDiff(selection);
  else clearWorktreeReview();
};

const invalidateWorktreeDiffRequest = () => {
  diffRequestGeneration += 1;
  isLoadingWorktreeDiff.value = false;
};

const handleChangesFeedback = (state: Exclude<GitActionState, "idle">, message: string) => {
  setGitActionResult(state, message);
};

const handleViewDiff = async (commitHash: string, path: string, commitMessage?: string) => {
  const commit = (snapshot.value?.commits || []).find((item) => item.hash === commitHash);
  if (!commit) return;
  const generation = ++diffRequestGeneration;
  worktreeSelection.value = null;
  commitReviewSelection.value = { commitHash, commitMessage: commitMessage || commit.message, path };
  isLoadingDiff.value = true;
  selectedDiff.value = { path, diff: "" };
  try {
    const result = await store.readGitCommitFileDiff(
      props.project.id,
      commitHash,
      path,
      activeRepositoryTarget.value,
      commit.stash,
      currentDiffReadOptions(),
    );
    if (
      generation === diffRequestGeneration &&
      commitReviewSelection.value?.commitHash === commitHash &&
      commitReviewSelection.value.path === path
    ) {
      selectedDiff.value = result;
    }
  } catch (error) {
    if (generation === diffRequestGeneration) {
      selectedDiff.value = {
        path: path,
        diff: "",
        message: error instanceof Error ? error.message : "读取提交 diff 失败。",
      };
    }
  } finally {
    if (generation === diffRequestGeneration) isLoadingDiff.value = false;
  }
};

const updateDiffReadOptions = (options: Partial<Pick<ProjectGitFileDiffOptions, "fullFile" | "ignoreWhitespace">>) => {
  if (isLoadingWorktreeDiff.value || isLoadingDiff.value) return;
  const nextOptions = { ...diffReadOptions.value, ...options };
  if (
    nextOptions.fullFile === diffReadOptions.value.fullFile &&
    nextOptions.ignoreWhitespace === diffReadOptions.value.ignoreWhitespace
  ) {
    return;
  }

  diffReadOptions.value = nextOptions;
  if (worktreeSelection.value) {
    void loadWorktreeDiff(worktreeSelection.value);
  } else if (commitReviewSelection.value) {
    void handleViewDiff(
      commitReviewSelection.value.commitHash,
      commitReviewSelection.value.path,
      commitReviewSelection.value.commitMessage,
    );
  }
};

const toggleDiffViewerDialog = () => {
  if (!worktreeSelection.value && !commitReviewSelection.value) return;
  isDiffViewerExpanded.value = !isDiffViewerExpanded.value;
};

const closeDiffViewerDialog = () => {
  isDiffViewerExpanded.value = false;
};

const handleWindowPointerDown = (event: PointerEvent) => {
  const target = event.target;
  if (!(target instanceof Element && target.closest("[data-git-top-menu]"))) {
    isRemoteMenuOpen.value = false;
  }
  if (target instanceof Element && target.closest("[data-repository-menu]")) return;
  repositoryMenu.value = null;
};

const handleFloatingViewportChange = (event: Event) => {
  if (
    event.type === "scroll" &&
    event.target instanceof Element &&
    event.target.closest("[data-git-top-menu], [data-repository-menu]")
  ) {
    return;
  }
  isRemoteMenuOpen.value = false;
  repositoryMenu.value = null;
};

const restoreProjectRepositoryState = (projectId: string) => {
  let target = rememberedGitRepositoryTargets.get(projectId) || ({ kind: "main" } as const);
  const workspace = store.gitWorkspaces[projectId];
  if (workspace && !store.resolveGitRepositoryContext(projectId, target)) {
    target = { kind: "main" };
    rememberedGitRepositoryTargets.set(projectId, target);
  }
  activeRepositoryTarget.value = target;
  repositorySectionOpen.value = rememberedRepositorySectionOpen.get(projectId) || false;
  isTopInfoCollapsed.value = rememberedTopInfoCollapsed.get(projectId) || false;
  restoreChangesSectionOpen(projectId, target);
  const hasRelatedRepositories = Boolean(
    workspace &&
    (workspace.worktrees.entries.some((entry) => entry.kind === "linked") || workspace.submodules.entries.length > 0),
  );
  if (
    hasRelatedRepositories &&
    !repositorySectionChoiceMade.has(projectId) &&
    !repositorySectionAutoOpened.has(projectId)
  ) {
    repositorySectionOpen.value = true;
    rememberedRepositorySectionOpen.set(projectId, true);
    repositorySectionAutoOpened.add(projectId);
  }
  const context = store.resolveGitRepositoryContext(projectId, target);
  commitMessage.value = context ? commitDraftsByContext.get(context.contextKey) || "" : "";
  applyMergeCommitMessagePrefill();
  if (!workspace) void store.refreshGitWorkspace(projectId);
  if (context && !store.gitSnapshotForRepository(projectId, target)) {
    void store.refreshGitSnapshot(projectId, {}, target);
  }
};

onBeforeUnmount(() => {
  gitTabUnmounted = true;
  const context = activeRepositoryContext.value;
  if (context) commitDraftsByContext.set(context.contextKey, commitMessage.value);
  window.clearTimeout(copiedTimer.value);
  window.clearTimeout(gitInteractionRefreshTimer);
  gitInteractionRefreshTimer = undefined;
  window.removeEventListener("pointerdown", handleWindowPointerDown);
  window.removeEventListener("focus", handleGitWindowFocus);
  document.removeEventListener("visibilitychange", handleGitVisibilityChange);
  window.removeEventListener("resize", handleFloatingViewportChange);
  window.removeEventListener("scroll", handleFloatingViewportChange, true);
  stopAppEscapeListener();
});

onMounted(() => {
  wasDocumentVisible = document.visibilityState === "visible";
  window.addEventListener("pointerdown", handleWindowPointerDown);
  window.addEventListener("focus", handleGitWindowFocus);
  document.addEventListener("visibilitychange", handleGitVisibilityChange);
  window.addEventListener("resize", handleFloatingViewportChange);
  window.addEventListener("scroll", handleFloatingViewportChange, true);
  stopAppEscapeListener = addAppEscapeRequestListener(handleAppEscape);
  restoreProjectRepositoryState(props.project.id);
  applyGitNavigationRequest();
});

watch(
  () => props.project.id,
  (projectId, previousProjectId) => {
    lastGitInteractionRefreshAt = 0;
    lastGitInteractionActivityAt = 0;
    lastGitResumeRefreshAt = 0;
    lastGitSnapshotChangeAt = 0;
    const previousContext = store.resolveGitRepositoryContext(previousProjectId, activeRepositoryTarget.value);
    if (previousContext) commitDraftsByContext.set(previousContext.contextKey, commitMessage.value);
    clearRepositoryBoundState(previousProjectId);
    restoreProjectRepositoryState(projectId);
  },
);

watch(
  isGitSnapshotRefreshing,
  (refreshing) => {
    if (refreshing) lastGitInteractionRefreshAt = Date.now();
  },
  { immediate: true },
);

watch(
  commitMessage,
  (value) => {
    const context = activeRepositoryContext.value;
    if (context) commitDraftsByContext.set(context.contextKey, value);
  },
  { immediate: true },
);

watch(
  () => gitWorkspaceSnapshot.value?.lastRefreshedAt || "",
  () => {
    const workspace = gitWorkspaceSnapshot.value;
    if (!workspace) return;
    const hasRelatedRepositories = gitWorkspaceRelatedCount.value > 0;
    if (
      hasRelatedRepositories &&
      !repositorySectionChoiceMade.has(props.project.id) &&
      !repositorySectionAutoOpened.has(props.project.id)
    ) {
      repositorySectionOpen.value = true;
      rememberedRepositorySectionOpen.set(props.project.id, true);
      repositorySectionAutoOpened.add(props.project.id);
    }

    const context = store.resolveGitRepositoryContext(props.project.id, activeRepositoryTarget.value);
    if (!context && activeRepositoryTarget.value.kind !== "main") {
      clearRepositoryBoundState();
      activeRepositoryTarget.value = { kind: "main" };
      rememberedGitRepositoryTargets.set(props.project.id, { kind: "main" });
      restoreChangesSectionOpen(props.project.id, { kind: "main" });
      const mainContext = store.resolveGitRepositoryContext(props.project.id, { kind: "main" });
      commitMessage.value = mainContext ? commitDraftsByContext.get(mainContext.contextKey) || "" : "";
      applyMergeCommitMessagePrefill();
      setGitActionResult("warning", "之前选择的仓库已不可用，已返回主仓库。");
      if (mainContext && !store.gitSnapshotForRepository(props.project.id, { kind: "main" })) {
        void store.refreshGitSnapshot(props.project.id, {}, { kind: "main" });
      }
      return;
    }

    if (context && !store.gitSnapshotForRepository(props.project.id, context.target)) {
      void store.refreshGitSnapshot(props.project.id, {}, context.target);
    }
  },
);

watch(() => store.projectDetailsTabRequest?.requestedAt || 0, applyGitNavigationRequest);

watch(
  () => (snapshot.value?.commits || []).map((commit) => commit.hash).join("|"),
  () => {
    const availableHashes = new Set((snapshot.value?.commits || []).map((commit) => commit.hash));
    selectedCommitHashes.value = selectedCommitHashes.value.filter((hash) => availableHashes.has(hash));
  },
);
</script>

<template>
  <div
    class="relative flex h-full min-h-0 flex-col gap-2 overflow-hidden"
    @click.capture="handleGitTabInteraction"
    @click="closeFloatingControls"
  >
    <section
      id="git-top-info-panel"
      :aria-hidden="isTopInfoCollapsed"
      :inert="isTopInfoCollapsed"
      :class="
        cn(
          'overflow-hidden rounded-lg border bg-surface transition-all duration-300 ease-out',
          isTopInfoCollapsed
            ? '-mb-2 max-h-0 -translate-y-2 border-0 opacity-0 pointer-events-none'
            : 'mb-0 max-h-56 translate-y-0 border-border-subtle opacity-100',
        )
      "
    >
      <div class="flex min-h-11 items-center justify-between gap-2 px-2 py-1.5">
        <div class="flex min-w-0 flex-1 items-center gap-2 text-xs">
          <button
            v-if="gitWorkspaceRelatedCount > 0"
            type="button"
            class="ui-btn ui-btn--secondary ui-btn--sm min-w-0 max-w-56 shrink"
            :title="`${repositorySectionOpen ? '收起' : '展开'}关联仓库列表（${gitWorkspaceRelatedCount} 个）`"
            :aria-label="`${repositorySectionOpen ? '收起' : '展开'}关联仓库列表（${gitWorkspaceRelatedCount} 个）`"
            :aria-expanded="repositorySectionOpen"
            @click="toggleRepositorySection"
          >
            <ChevronDown v-if="repositorySectionOpen" :size="12" class="shrink-0" />
            <ChevronRight v-else :size="12" class="shrink-0" />
            <FolderOpen :size="13" class="shrink-0 text-on-surface-variant" />
            <span class="min-w-0 flex-1 truncate" :title="selectedRepositoryRow?.repositoryPath">
              {{ selectedRepositoryRow?.name || project.name }}
            </span>
            <span
              class="flex h-4 min-w-4 shrink-0 items-center justify-center rounded bg-surface-variant px-1 font-mono text-[9px] font-bold leading-none text-on-surface-variant"
              :title="`${gitWorkspaceRelatedCount} 个关联仓库（子模块或关联工作树）`"
            >
              {{ gitWorkspaceRelatedCount }}
            </span>
          </button>
          <div class="min-w-0 max-w-40" data-git-refresh-exempt @click.stop>
            <UiSelect
              :model-value="snapshot?.branch ?? null"
              :options="gitBranchSelectOptions"
              trigger-class="ui-btn ui-btn--secondary ui-btn--sm min-w-0 max-w-full font-mono"
              searchable
              :panel-min-width="160"
              :panel-max-height="320"
              :panel-max-width="480"
              align="start"
              :aria-label="t.git.branch"
              @update:model-value="(branchName) => handleBranchSelect(String(branchName))"
            >
              <template #trigger>
                <GitBranch :size="13" class="shrink-0 text-primary" />
                <span class="min-w-0 flex-1 truncate" :title="currentGitRefLabel">{{ currentGitRefLabel }}</span>
                <ChevronDown :size="12" class="shrink-0 text-on-surface-variant" />
              </template>
              <template #option="{ option }">
                <GitBranch
                  v-if="!isRemoteBranchOption(option.value)"
                  :size="12"
                  class="shrink-0"
                  :class="option.value === snapshot?.branch ? 'text-primary' : 'text-on-surface-variant'"
                  aria-hidden="true"
                />
                <Cloud v-else :size="12" class="shrink-0 text-on-surface-variant" aria-hidden="true" />
                <span class="min-w-0 flex-1 truncate font-mono" :title="option.value">{{ option.label }}</span>
                <span
                  v-if="!isRemoteBranchOption(option.value) && option.value === snapshot?.branch && !snapshot?.isDetachedHead"
                  class="shrink-0 rounded-full border border-primary/30 bg-primary/10 px-1 py-px text-[8px] font-bold text-primary"
                >
                  当前
                </span>
                <span
                  v-else-if="isRemoteBranchOption(option.value) && upstream?.ref === option.value"
                  class="shrink-0 rounded-full border border-primary/30 bg-primary/10 px-1 py-px text-[8px] font-bold text-primary"
                >
                  upstream
                </span>
                <span
                  class="pointer-events-none absolute inset-y-0 right-1 z-10 flex items-center opacity-0 transition-opacity group-focus-within/option:pointer-events-auto group-focus-within/option:opacity-100 group-hover/option:pointer-events-auto group-hover/option:opacity-100"
                >
                  <span
                    class="flex items-center gap-px rounded-md border border-border-subtle bg-surface-container-lowest p-0.5 shadow-sm"
                  >
                    <button
                      type="button"
                      class="git-section-action"
                      :disabled="isAnyGitWriteRunning"
                      :title="`在提交树中定位 ${option.label}`"
                      :aria-label="`在提交树中定位 ${option.label}`"
                      @click.stop="
                        isRemoteBranchOption(option.value)
                          ? requestLocateRemoteBranchInHistory(option.value)
                          : requestLocateBranchInHistory(option.value)
                      "
                    >
                      <Crosshair :size="12" />
                    </button>
                    <template v-if="!isRemoteBranchOption(option.value)">
                      <button
                        type="button"
                        class="git-section-action"
                        :disabled="isAnyGitWriteRunning"
                        :title="`重命名分支 ${option.value}`"
                        :aria-label="`重命名分支 ${option.value}`"
                        @click.stop="openBranchRenameDialog(option.value)"
                      >
                        <Pencil :size="12" />
                      </button>
                      <button
                        v-if="option.value !== snapshot?.branch"
                        type="button"
                        class="git-section-action git-action-danger"
                        :disabled="isAnyGitWriteRunning"
                        :title="`删除分支 ${option.value}`"
                        :aria-label="`删除分支 ${option.value}`"
                        @click.stop="requestDeleteLocalGitBranch(option.value)"
                      >
                        <Trash2 :size="12" />
                      </button>
                    </template>
                  </span>
                </span>
              </template>
            </UiSelect>
          </div>
          <button
            v-if="canInitializeGitRepository"
            type="button"
            class="ui-btn ui-btn--secondary ui-btn--sm"
            :disabled="isAnyGitWriteRunning"
            :aria-busy="activeGitAction === 'initialize'"
            title="初始化 Git 仓库"
            aria-label="初始化 Git 仓库"
            @click="executeInitializeGitRepository"
          >
            <GitBranch :size="13" class="shrink-0 text-primary" />
            <span>初始化 Git 仓库</span>
          </button>
          <span
            v-if="snapshot?.isDetachedHead"
            class="ui-banner ui-banner--warning shrink-0 px-2 py-1 text-[10px] font-bold"
          >
            detached HEAD
          </span>
          <div
            v-if="hasUpstream"
            class="flex shrink-0 items-center overflow-hidden rounded-lg border border-border-subtle bg-surface-container-low text-[10px]"
            :title="repositoryUpstreamDetail(upstream)"
          >
            <span
              :class="
                cn(
                  'flex items-center gap-1 px-1.5 py-1 font-mono font-bold',
                  (snapshot?.ahead || 0) > 0 ? 'text-primary' : 'text-on-surface-variant',
                )
              "
            >
              <ArrowUp :size="11" aria-hidden="true" />
              {{ snapshot?.ahead || 0 }}
            </span>
            <span
              :class="
                cn(
                  'flex items-center gap-1 border-l border-border-subtle px-1.5 py-1 font-mono font-bold',
                  (snapshot?.behind || 0) > 0 ? 'text-status-warning' : 'text-on-surface-variant',
                )
              "
            >
              <ArrowDown :size="11" aria-hidden="true" />
              {{ snapshot?.behind || 0 }}
            </span>
          </div>
          <div
            v-if="baseBranch && (baseBranch.behind || 0) > 0"
            class="ui-banner ui-banner--warning flex shrink-0 items-center gap-1 px-1.5 py-1 font-mono text-[10px] font-bold"
            :title="baseBranchChipTitle"
          >
            <GitMerge :size="11" aria-hidden="true" />
            {{ baseBranch.behind }}
          </div>
          <div class="min-w-0" data-git-refresh-exempt @click.stop>
            <button
              type="button"
              data-git-top-menu-trigger
              :class="
                cn(
                  'ui-btn ui-btn--secondary ui-btn--sm max-w-56',
                  upstream ? 'text-primary' : remotes.length > 0 ? 'text-status-warning' : 'text-on-surface-variant',
                )
              "
              :title="remoteStatusText"
              aria-label="Git remote 状态"
              @click="toggleRemoteMenu"
            >
              <span class="min-w-0 truncate">{{ remoteStatusText }}</span>
              <ChevronDown :size="11" class="shrink-0" />
            </button>
            <Teleport to="body">
              <Transition name="fade">
                <div
                  v-if="isRemoteMenuOpen"
                  ref="remoteMenuRef"
                  data-git-top-menu
                  class="menu-pop fixed z-[85] w-80 max-w-[calc(100vw-1rem)] overflow-hidden rounded-lg border border-border-subtle bg-surface-container-lowest text-xs shadow-popover"
                  :style="floatingMenuStyle(remoteMenuPosition)"
                  role="menu"
                  @click.stop
                >
                  <div v-overlay-scrollbar class="themed-scrollbar max-h-[calc(100vh-1rem)] overflow-y-auto">
                    <div class="flex items-center justify-between gap-2 border-b border-border-subtle px-2.5 py-1.5">
                      <span class="truncate text-[10px] font-bold uppercase text-on-surface-variant">Remote</span>
                      <span class="shrink-0 font-mono text-[10px] text-on-surface-variant"
                        >{{ remotes.length }} 个</span
                      >
                    </div>
                    <div v-if="remotes.length > 0" class="border-b border-border-subtle">
                      <div v-overlay-scrollbar class="themed-scrollbar max-h-36 overflow-y-auto py-0.5">
                        <div
                          v-for="remote in remotes"
                          :key="remote.name"
                          class="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-2 px-2.5 py-1.5 hover:bg-surface-variant"
                        >
                          <div class="min-w-0">
                            <div class="flex min-w-0 items-center gap-1.5">
                              <span class="truncate font-mono text-[11px] font-bold text-on-surface">{{
                                remote.name
                              }}</span>
                              <span
                                v-if="upstream?.remote === remote.name"
                                class="shrink-0 rounded-full border border-primary/30 bg-primary/10 px-1.5 py-px text-[9px] font-bold text-primary"
                              >
                                upstream
                              </span>
                            </div>
                            <p
                              class="truncate font-mono text-[10px] text-on-surface-variant"
                              :title="remote.fetchUrl || remote.pushUrl"
                            >
                              {{ remote.fetchUrl || remote.pushUrl }}
                            </p>
                          </div>
                          <div
                            class="flex shrink-0 items-center gap-px"
                            role="group"
                            :aria-label="`${remote.name} remote 管理操作`"
                          >
                            <button
                              v-if="canPublishGitBranch"
                              type="button"
                              class="git-section-action"
                              :disabled="isAnyGitWriteRunning"
                              :aria-busy="activeGitAction === `remote:publish:${remote.name}`"
                              :title="`发布当前分支到 ${remote.name}`"
                              :aria-label="`发布当前分支到 ${remote.name}`"
                              @click="requestPublishGitBranch(remote)"
                            >
                              <CloudUpload :size="12" />
                            </button>
                            <button
                              type="button"
                              class="git-section-action"
                              :disabled="isAnyGitWriteRunning"
                              :aria-busy="isAnyGitWriteRunning"
                              :title="`编辑 ${remote.name} URL`"
                              :aria-label="`编辑 ${remote.name} URL`"
                              @click="openEditRemoteDialog(remote)"
                            >
                              <SlidersHorizontal :size="12" />
                            </button>
                            <button
                              type="button"
                              class="git-section-action git-action-danger"
                              :disabled="isAnyGitWriteRunning"
                              :aria-busy="isAnyGitWriteRunning"
                              :title="`删除 ${remote.name}`"
                              :aria-label="`删除 ${remote.name}`"
                              @click="requestRemoveRemote(remote)"
                            >
                              <X :size="12" />
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                    <div v-else class="border-b border-border-subtle px-2.5 py-3 text-[11px] text-on-surface-variant">
                      暂无 remote
                    </div>
                    <div v-if="remotes.length > 0" class="border-b border-border-subtle">
                      <div class="flex items-center justify-between gap-2 px-2.5 py-1.5">
                        <span class="text-[10px] font-bold uppercase text-on-surface-variant">远端分支</span>
                        <span class="font-mono text-[10px] text-on-surface-variant">{{ remoteBranches.length }}</span>
                      </div>
                      <label class="relative mx-2.5 mb-1.5 flex items-center">
                        <Search
                          :size="12"
                          class="pointer-events-none absolute left-2 text-on-surface-variant"
                          aria-hidden="true"
                        />
                        <input
                          v-model="remoteBranchQuery"
                          type="search"
                          class="ui-field ui-field-compact w-full pl-7 pr-2 font-mono"
                          placeholder="筛选远端分支"
                          aria-label="筛选远端分支"
                        />
                      </label>
                      <div
                        v-overlay-scrollbar
                        class="themed-scrollbar max-h-48 overflow-y-auto border-t border-border-subtle py-0.5"
                      >
                        <section
                          v-for="group in remoteBranchGroups"
                          :key="group.remote.name"
                          class="border-b border-border-subtle last:border-b-0"
                        >
                          <div
                            class="flex min-w-0 items-center gap-1.5 px-2.5 py-1 text-[10px] text-on-surface-variant"
                          >
                            <span class="min-w-0 flex-1 truncate font-mono font-bold text-on-surface">{{
                              group.remote.name
                            }}</span>
                            <span class="shrink-0 font-mono">{{ group.branches.length }}</span>
                            <button
                              type="button"
                              class="git-section-action"
                              :disabled="isAnyGitWriteRunning"
                              :aria-busy="activeGitAction === `remote:fetch:${group.remote.name}`"
                              :title="`刷新 ${group.remote.name} 的远端分支`"
                              :aria-label="`刷新 ${group.remote.name} 的远端分支`"
                              @click="executeFetchGitRemoteByName(group.remote.name)"
                            >
                              <RefreshCw
                                :size="12"
                                :class="activeGitAction === `remote:fetch:${group.remote.name}` ? 'animate-spin' : ''"
                              />
                            </button>
                          </div>
                          <div v-if="group.branches.length > 0" class="py-0.5">
                            <div
                              v-for="branch in group.branches"
                              :key="branch.ref"
                              class="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-2 px-2.5 py-1 hover:bg-surface-variant"
                            >
                              <div class="flex min-w-0 items-center gap-1.5">
                                <GitBranch :size="11" class="shrink-0 text-on-surface-variant" aria-hidden="true" />
                                <span
                                  class="min-w-0 flex-1 truncate font-mono text-[10px] text-on-surface"
                                  :title="branch.ref"
                                  >{{ branch.branch }}</span
                                >
                                <span
                                  v-if="upstream?.ref === branch.ref"
                                  class="shrink-0 rounded-full border border-primary/30 bg-primary/10 px-1 py-px text-[8px] font-bold text-primary"
                                >
                                  upstream
                                </span>
                                <span
                                  v-else-if="localBranchNames.has(branch.branch)"
                                  class="shrink-0 text-[8px] font-bold text-on-surface-variant"
                                >
                                  本地已存在
                                </span>
                              </div>
                              <div class="flex shrink-0 items-center gap-px">
                                <button
                                  v-if="!localBranchNames.has(branch.branch)"
                                  type="button"
                                  class="git-section-action"
                                  :disabled="isAnyGitWriteRunning"
                                  :aria-busy="activeGitAction === `remote:checkout:${branch.ref}`"
                                  :title="`检出 ${branch.ref} 为 tracking 分支`"
                                  :aria-label="`检出 ${branch.ref} 为 tracking 分支`"
                                  @click="requestCheckoutRemoteBranch(branch)"
                                >
                                  <CloudDownload :size="12" />
                                </button>
                                <button
                                  type="button"
                                  class="git-section-action git-action-danger"
                                  :disabled="isAnyGitWriteRunning"
                                  :aria-busy="activeGitAction === `remote:delete-branch:${branch.ref}`"
                                  :title="`删除 ${branch.ref} 的远端分支`"
                                  :aria-label="`删除 ${branch.ref} 的远端分支`"
                                  @click="requestDeleteGitRemoteBranch(group.remote, branch)"
                                >
                                  <Trash2 :size="12" />
                                </button>
                              </div>
                            </div>
                          </div>
                          <div v-else class="px-2.5 py-1.5 text-[10px] text-on-surface-variant">
                            {{ remoteBranchQuery ? "无匹配分支" : "尚未获取远端分支" }}
                          </div>
                        </section>
                      </div>
                    </div>
                    <div class="border-t border-border-subtle p-1">
                      <button
                        type="button"
                        role="menuitem"
                        class="mode-menu-item"
                        :disabled="isAnyGitWriteRunning"
                        @click="openAddRemoteDialog"
                      >
                        <span>添加 Git remote</span>
                        <Plus :size="13" />
                      </button>
                    </div>
                  </div>
                </div>
              </Transition>
            </Teleport>
          </div>
          <span
            class="flex min-w-24 flex-1 items-center gap-1 overflow-hidden border-l border-border-subtle pl-2 text-[10px] text-on-surface-variant"
            :title="topBarStatusText"
          >
            <template v-if="topBarChangeStats">
              <span
                v-if="topBarChangeStats.staged > 0"
                :class="`${topBarStatChipClass} bg-status-running/10 text-status-running`"
                >已暂存 {{ topBarChangeStats.staged }}</span
              >
              <span
                v-if="topBarChangeStats.unstaged > 0"
                :class="`${topBarStatChipClass} bg-primary/10 text-primary`"
                >未暂存 {{ topBarChangeStats.unstaged }}</span
              >
              <span
                v-if="topBarChangeStats.conflicted > 0"
                :class="`${topBarStatChipClass} bg-status-error/10 text-status-error`"
                >冲突 {{ topBarChangeStats.conflicted }}</span
              >
            </template>
            <span v-else class="min-w-0 truncate">{{ topBarStatusText }}</span>
          </span>
          <span
            v-if="isGitSnapshotRefreshing || isGitStatusRefreshing"
            class="hidden shrink-0 ui-status-pill border-primary/30 bg-primary/10 text-primary lg:inline"
          >
            {{ isGitSnapshotRefreshing ? "正在刷新" : "正在更新状态" }}
          </span>
        </div>
        <div class="git-top-actions flex shrink-0 gap-1">
          <button
            type="button"
            class="git-top-action"
            :disabled="!canRunRemoteOperation"
            :aria-busy="activeGitAction === 'remote:fetch'"
            :title="remoteActionTitle('fetch')"
            :aria-label="remoteActionTitle('fetch')"
            @click="executeGitRemoteAction('fetch')"
          >
            <CloudDownload :size="14" :class="activeGitAction === 'remote:fetch' ? 'animate-pulse' : ''" />
          </button>
          <button
            type="button"
            class="git-top-action"
            :disabled="!canRunRemoteOperation"
            :aria-busy="activeGitAction === 'remote:pull'"
            :title="remoteActionTitle('pull')"
            :aria-label="remoteActionTitle('pull')"
            @click="executeGitRemoteAction('pull')"
          >
            <GitPullRequestArrow :size="14" :class="activeGitAction === 'remote:pull' ? 'animate-pulse' : ''" />
          </button>
          <button
            type="button"
            class="git-top-action"
            :disabled="!canMergeBaseBranch"
            :aria-busy="activeGitAction === 'remote:merge-base'"
            :title="mergeBaseBranchTitle"
            :aria-label="mergeBaseBranchTitle"
            @click="executeMergeGitBaseBranch"
          >
            <GitMerge :size="14" :class="activeGitAction === 'remote:merge-base' ? 'animate-pulse' : ''" />
          </button>
          <div class="git-top-action-group">
          <button
            type="button"
            class="git-top-action"
            :disabled="!canRunRemoteOperation && !canPublishGitBranch"
            :aria-busy="activeGitAction === 'remote:push' || activeGitAction.startsWith('remote:publish:')"
            :title="publishGitBranchTitle()"
            :aria-label="publishGitBranchTitle()"
            @click="handlePushAction"
          >
            <CloudUpload
              :size="14"
              :class="
                activeGitAction === 'remote:push' || activeGitAction.startsWith('remote:publish:')
                  ? 'animate-pulse'
                  : ''
              "
            />
          </button>
          <button
            v-if="hasUpstream"
            type="button"
            data-git-top-menu-trigger
            class="git-top-action"
            :disabled="!canRunRemoteOperation"
            title="推送选项"
            aria-label="推送选项"
            aria-haspopup="menu"
            :aria-expanded="Boolean(pushMenuAnchor)"
            @click.stop="togglePushMenu"
          >
            <ChevronDown :size="12" />
          </button>
          </div>
          <UiContextMenu
            :anchor="pushMenuAnchor"
            :items="pushMenuItems"
            aria-label="推送选项"
            :should-close-on-outside-pointer-down="isPushMenuOutsidePointerDownAllowed"
            @close="handlePushMenuClosed"
          />
          <button
            type="button"
            class="git-top-action"
            :disabled="!canCreateGithubPullRequest"
            :title="githubPullRequestTitle"
            :aria-label="githubPullRequestTitle"
            @click="openGithubPrDialog"
          >
            <GitPullRequest :size="14" />
          </button>
        </div>
      </div>

      <div
        v-if="pushRejectedNonFastForward"
        class="flex flex-wrap items-center gap-2 border-t border-status-warning/30 bg-status-warning/10 px-2.5 py-1.5 text-[11px] font-semibold text-status-warning"
        data-git-refresh-exempt
      >
        <span class="min-w-0 flex-1">远端包含本地历史中不存在的提交。若刚完成变基，可使用带租约保护的强制推送。</span>
        <button type="button" class="ui-btn ui-btn--secondary ui-btn--sm" :disabled="!canRunRemoteOperation" @click="requestForceGitPush()">
          强制推送...
        </button>
        <button type="button" class="git-top-action" title="关闭提示" aria-label="关闭提示" @click="pushRejectedNonFastForward = false"><X :size="12" /></button>
      </div>

      <div
        v-if="mergeBannerVisible || rebaseState"
        class="flex flex-wrap items-center gap-1.5 border-t border-status-warning/30 bg-status-warning/10 px-2.5 py-1.5 text-[11px] font-semibold text-status-warning"
      >
        <GitMerge :size="12" class="shrink-0" aria-hidden="true" />
        <span class="min-w-0 break-words">{{ rebaseState ? rebaseBannerText : "合并进行中，请解决冲突后提交，或放弃合并。" }}</span>
        <span v-if="rebaseState?.interactive" class="min-w-0">请在外部 Git 工具中继续交互式变基，或在此中止。</span>
        <span
          v-for="file in mergeBannerFiles.slice(0, 4)"
          :key="file"
          class="max-w-44 truncate rounded border border-status-warning/30 bg-surface-container-lowest px-1.5 py-0.5 font-mono text-[10px] font-bold"
          :title="file"
        >
          {{ file }}
        </span>
        <span v-if="mergeBannerFiles.length > 4" class="min-w-0 shrink-0">
          等 {{ mergeBannerFiles.length }} 个文件
        </span>
        <div class="ml-auto flex shrink-0 items-center gap-1.5" data-git-refresh-exempt @click.stop>
          <ExternalApplicationLaunchButton
            :applications="store.externalApplicationPreferences.applications"
            :default-application-id="store.externalApplicationPreferences.defaultApplicationId"
            :disabled="isAnyGitWriteRunning"
            label="在编辑器中解决"
            button-class="ui-btn ui-btn--warning-ghost ui-btn--sm"
            :icon-size="12"
            @launch="resolveMergeConflictInEditor"
          />
          <button
            v-if="rebaseState"
            type="button"
            class="ui-btn ui-btn--warning-ghost ui-btn--sm"
            :disabled="isAnyGitWriteRunning || !rebaseState.canContinue"
            :title="rebaseContinueTitle"
            @click="executeRebaseControl('continue')"
          >
            继续变基
          </button>
          <button
            v-if="rebaseState"
            type="button"
            class="ui-btn ui-btn--warning-ghost ui-btn--sm"
            :disabled="isAnyGitWriteRunning || rebaseState.interactive"
            :title="rebaseState.interactive ? '请在外部 Git 工具中跳过' : '舍弃当前提交并继续变基'"
            @click="requestRebaseControl('skip')"
          >
            跳过此提交
          </button>
          <button
            type="button"
            class="ui-btn ui-btn--warning-ghost ui-btn--sm"
            :disabled="isAnyGitWriteRunning"
            @click="rebaseState ? requestRebaseControl('abort') : executeAbortGitMerge()"
          >
            {{ rebaseState ? "中止变基" : "放弃合并" }}
          </button>
        </div>
      </div>

      <div
        v-if="repositorySectionOpen && gitWorkspaceRelatedCount > 0"
        class="themed-scrollbar max-h-40 overflow-y-auto border-t border-border-subtle bg-surface-container-lowest py-1"
      >
        <div
          v-for="row in repositoryRows"
          :key="row.key"
          role="button"
          :tabindex="row.selectable && !isAnyGitWriteRunning ? 0 : -1"
          :aria-disabled="!row.selectable || isAnyGitWriteRunning"
          :aria-label="`${row.name}，${row.kindLabel}，${row.branchLabel}，${row.statusText}`"
          :class="
            cn(
              'group grid min-h-9 min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-2 border-l-2 pr-1.5 transition-colors',
              row.depth === 1 ? 'pl-3' : 'pl-2',
              row.selected ? 'border-primary bg-primary/10' : 'border-transparent',
              row.selectable && !isAnyGitWriteRunning
                ? 'cursor-pointer hover:bg-surface-variant focus-visible:bg-surface-variant focus-visible:outline-none'
                : 'cursor-not-allowed opacity-65',
            )
          "
          @click="selectGitRepository(row)"
          @keydown.enter.prevent="selectGitRepository(row)"
          @keydown.space.prevent="selectGitRepository(row)"
        >
          <div class="flex min-w-0 items-center gap-2">
            <span
              v-if="row.depth === 1"
              class="flex h-4 w-4 shrink-0 items-center justify-center rounded border border-border-subtle bg-surface-container-low text-on-surface-variant"
              title="子模块"
            >
              <FolderOpen :size="10" aria-hidden="true" />
            </span>
            <div class="min-w-0 flex-1">
              <div class="flex min-w-0 items-center gap-1.5">
                <span class="truncate text-[11px] font-semibold text-on-surface" :title="row.repositoryPath">{{
                  row.name
                }}</span>
                <span
                  :class="
                    cn(
                      'shrink-0 rounded border border-border-subtle bg-surface-container-low px-1 py-px text-[8px] font-semibold leading-none',
                      row.target.kind === 'submodule' ? 'text-primary' : 'text-on-surface-variant',
                    )
                  "
                >
                  {{ row.kindLabel }}
                </span>
              </div>
              <div class="flex min-w-0 items-center gap-1.5 text-[9px] text-on-surface-variant">
                <span class="truncate font-mono">{{ row.branchLabel }}</span>
                <span v-if="row.changeCount !== null" class="shrink-0">{{ row.changeCount }} changes</span>
                <span
                  class="shrink-0 truncate"
                  :class="
                    row.health === 'unavailable'
                      ? 'text-status-error'
                      : row.health === 'warning'
                        ? 'text-status-warning'
                        : 'text-status-running'
                  "
                  :title="row.statusText"
                >
                  {{ row.statusText }}
                </span>
              </div>
            </div>
          </div>
          <div class="flex shrink-0 items-center gap-px" data-git-refresh-exempt @click.stop>
            <ExternalApplicationLaunchButton
              v-if="row.selected && row.selectable"
              :applications="store.externalApplicationPreferences.applications"
              :default-application-id="store.externalApplicationPreferences.defaultApplicationId"
              button-class="git-section-action"
              :icon-size="13"
              @launch="openRepositoryWithApplication($event, row)"
            />
            <button
              type="button"
              class="git-section-action"
              title="更多仓库操作"
              :aria-label="`${row.name} 更多操作`"
              @click="openRepositoryMenu($event, row)"
            >
              <MoreHorizontal :size="13" />
            </button>
          </div>
        </div>
      </div>
    </section>

    <Teleport to="body">
      <Transition name="fade">
        <div
          v-if="repositoryMenu"
          ref="repositoryMenuPanelRef"
          data-repository-menu
          class="menu-pop fixed z-[85] flex w-72 max-w-[calc(100vw-1rem)] flex-col overflow-hidden rounded-lg border border-border-subtle bg-surface-container-lowest p-1 text-xs shadow-popover"
          :style="repositoryMenuStyle"
          role="menu"
          @click.stop
          @keydown="handleRepositoryMenuKeydown"
        >
          <div v-overlay-scrollbar class="themed-scrollbar min-h-0 overflow-y-auto">
            <div class="border-b border-border-subtle px-2 py-1.5">
              <div class="truncate text-[11px] font-bold text-on-surface">{{ repositoryMenu.row.name }}</div>
              <div
                class="truncate font-mono text-[9px] text-on-surface-variant"
                :title="repositoryMenu.row.repositoryPath"
              >
                {{ repositoryMenu.row.repositoryPath }}
              </div>
              <div class="mt-1 text-[9px] text-on-surface-variant">{{ repositoryMenu.row.statusText }}</div>
              <div class="mt-1.5 space-y-1 border-t border-border-subtle pt-1.5">
                <div
                  v-for="detail in repositoryMenu.row.detailLines"
                  :key="detail"
                  class="break-all font-mono text-[9px] leading-3 text-on-surface-variant"
                >
                  {{ detail }}
                </div>
              </div>
            </div>
            <button
              v-for="application in repositoryMenu.row.selectable ? enabledExternalApplications : []"
              :key="application.id"
              type="button"
              role="menuitem"
              class="mode-menu-item"
              @click="openRepositoryWithApplication(application.id)"
            >
              <span class="truncate">{{ application.name }}</span>
              <Check
                v-if="application.id === store.externalApplicationPreferences.defaultApplicationId"
                :size="13"
                class="shrink-0 text-primary"
              />
              <ExternalLink v-else :size="13" class="shrink-0" />
            </button>
            <button
              v-if="repositoryMenu.row.selectable"
              type="button"
              role="menuitem"
              class="mode-menu-item"
              @click="runRepositoryExternalAction('terminal')"
            >
              <span>在终端中打开</span><SquareTerminal :size="13" />
            </button>
            <button
              v-if="repositoryMenu.row.selectable"
              type="button"
              role="menuitem"
              class="mode-menu-item"
              @click="runRepositoryExternalAction('folder')"
            >
              <span>在文件夹中显示</span><FolderOpen :size="13" />
            </button>
            <button type="button" role="menuitem" class="mode-menu-item" @click="copyRepositoryPath">
              <span>复制路径</span><ClipboardCopy :size="13" />
            </button>
          </div>
        </div>
      </Transition>
    </Teleport>

    <div ref="splitContainerRef" class="relative grid min-h-0 flex-1 overflow-hidden" :style="gridTemplateStyle">
      <div
        ref="filesPaneRef"
        class="ui-card flex min-h-0 min-w-0 flex-col overflow-hidden"
      >
        <div
          class="flex h-8 shrink-0 min-w-0 items-center gap-1 overflow-x-clip border-b border-border-subtle bg-surface-container-low px-1.5"
        >
          <div
            role="tablist"
            aria-label="Git 左侧内容"
            class="ui-segment ui-segment--flat h-6 shrink-0 gap-0.5"
            @keydown="handleLeftContextKeydown"
          >
            <button
              id="git-changes-tab"
              ref="gitChangesTabRef"
              type="button"
              role="tab"
              aria-controls="git-changes-panel"
              :aria-selected="leftContext === 'changes'"
              :tabindex="leftContext === 'changes' ? 0 : -1"
              :aria-label="activeRepositoryChangeCount > 0 ? `更改（${activeRepositoryChangeCount} 项）` : '更改'"
              :style="gitTabBadgeStyle(activeRepositoryChangeCount)"
              :class="
                cn(
                  'ui-segment-item ui-segment-item--sm relative',
                  leftContext === 'changes' && 'is-active',
                )
              "
              @click="setLeftContext('changes')"
            >
              更改
              <span
                v-if="activeRepositoryChangeCount > 0"
                aria-hidden="true"
                class="absolute right-0.5 top-0.5 z-10 inline-flex h-3 min-w-3 items-center justify-center whitespace-nowrap rounded-full bg-primary px-0.5 font-mono text-[8px] font-bold leading-none text-on-primary shadow-sm"
              >
                {{ activeRepositoryChangeCount }}
              </span>
            </button>
            <button
              id="git-history-tab"
              ref="gitHistoryTabRef"
              type="button"
              role="tab"
              aria-controls="git-commit-history-panel"
              :aria-selected="leftContext === 'history'"
              :tabindex="leftContext === 'history' ? 0 : -1"
              :aria-label="activeRepositoryCommitCount > 0 ? `提交（${activeRepositoryCommitCount} 个提交）` : '提交'"
              :style="gitTabBadgeStyle(activeRepositoryCommitCount)"
              :class="
                cn(
                  'ui-segment-item ui-segment-item--sm relative',
                  leftContext === 'history' && 'is-active',
                )
              "
              @click="setLeftContext('history')"
            >
              提交
              <span
                v-if="activeRepositoryCommitCount > 0"
                aria-hidden="true"
                class="absolute right-0.5 top-0.5 z-10 inline-flex h-3 min-w-3 items-center justify-center whitespace-nowrap rounded-full border border-border-subtle bg-surface px-0.5 font-mono text-[8px] font-bold leading-none text-on-surface-variant shadow-sm"
              >
                {{ activeRepositoryCommitCount }}
              </span>
            </button>
          </div>
          <span
            v-if="leftContext === 'history'"
            class="inline-flex h-5 w-5 shrink-0 cursor-help items-center justify-center rounded text-on-surface-variant transition-colors hover:text-primary focus:text-primary focus:outline-none"
            role="img"
            tabindex="0"
            :title="t.git.historyInteractionsHint"
            :aria-label="t.git.historyInteractionsHint"
          >
            <CircleHelp :size="12" :stroke-width="1.8" aria-hidden="true" />
          </span>
          <div v-show="leftContext === 'changes'" class="flex min-w-0 flex-1 overflow-x-clip">
            <div ref="changesToolbarRef" class="git-left-toolbar ml-auto flex h-6 w-max shrink-0 items-center gap-px" />
          </div>
          <div v-show="leftContext === 'history'" class="flex min-w-0 flex-1 overflow-x-clip">
            <div
              ref="commitHistoryToolbarRef"
              class="git-left-toolbar ml-auto flex h-6 w-max shrink-0 items-center gap-px"
            />
          </div>
        </div>

        <div
          v-show="leftContext === 'changes'"
          id="git-changes-panel"
          role="tabpanel"
          aria-labelledby="git-changes-tab"
          class="flex min-h-0 flex-1 flex-col"
        >
          <GitChangesPane
            ref="changesPaneRef"
            class="min-h-0 min-w-0 flex-1"
            :project-id="props.project.id"
            :repository-target="activeRepositoryTarget"
            :toolbar-target="changesToolbarRef"
            :open="leftContext === 'changes'"
            :commit-message="commitMessage"
            :merge-in-progress="snapshot?.mergeInProgress === true"
            :selection="worktreeSelection"
            :disabled="isChangesPaneExternallyDisabled"
            @update:open="setChangesSectionOpen"
            @update:commit-message="(message: string) => (commitMessage = message)"
            @select-file="handleChangesFileSelection"
            @open-file="handleOpenFile"
            @feedback="handleChangesFeedback"
            @busy-change="(busy: boolean) => (isChangesPaneBusy = busy)"
            @worktree-action-started="invalidateWorktreeDiffRequest"
            @committed="clearCommitSelection"
            @amend-mode-change="(value: boolean) => (isChangesAmendMode = value)"
          />
        </div>

        <div
          v-show="leftContext === 'history'"
          id="git-commit-history-panel"
          role="tabpanel"
          aria-labelledby="git-history-tab"
          class="flex min-h-0 flex-1 flex-col"
        >
          <GitCommitHistory
            class="min-h-0 min-w-0"
            :project-id="props.project.id"
            :repository-target="activeRepositoryTarget"
            :toolbar-target="commitHistoryToolbarRef"
            :open="leftContext === 'history'"
            :disabled="isAnyGitWriteRunning"
            :filter-commit="commitFilterRequest"
            :locate-commit="locateCommitRequest"
            :selected-commit-hashes="selectedCommitHashes"
            :amend-mode-active="isChangesAmendMode"
            @update:selected-commit-hashes="(hashes: string[]) => (selectedCommitHashes = hashes)"
            @review-file="({ commitHash, commitMessage, path }: { commitHash: string; commitMessage: string; path: string }) => handleViewDiff(commitHash, path, commitMessage)"
            @request-ai="openAiDialog"
            @feedback="setGitActionResult"
            @busy-change="(busy: boolean) => (isCommitHistoryBusy = busy)"
            @start-amend="handleStartAmendFromHistory"
            @cancel-amend="handleCancelAmendFromHistory"
            @undo-completed="handleUndoCompletedFromHistory"
          />
        </div>
      </div>

      <div
        role="separator"
        aria-orientation="vertical"
        :aria-label="t.git.resizePanels"
        :aria-valuemin="Math.round(splitBounds.min)"
        :aria-valuemax="Math.round(splitBounds.max)"
        :aria-valuenow="Math.round(firstSize ?? 0)"
        tabindex="0"
        :class="
          cn('group/split relative z-20 cursor-col-resize touch-none outline-none', isResizing && 'bg-primary/10')
        "
        @pointerdown="startResize($event)"
        @keydown="handleSeparatorKeydown($event)"
      >
        <span
          :class="
            cn(
              'absolute inset-y-2 left-1/2 w-0.5 -translate-x-1/2 rounded-full bg-border-subtle transition-colors group-hover/split:bg-primary group-focus/split:bg-primary',
              isResizing && 'bg-primary',
            )
          "
        />
      </div>

      <div
        class="@container ui-card flex min-h-0 min-w-0 flex-col overflow-hidden"
      >
        <GitDiffViewer
          v-if="(worktreeSelection || commitReviewSelection) && !isDiffViewerExpanded"
          v-model:scroll-top="reviewScrollTop"
          :diff="worktreeSelection ? worktreeDiff?.diff : selectedDiff?.diff"
          :path="worktreeSelection?.path || commitReviewSelection?.path || ''"
          :branch="currentGitRefLabel"
          :subtitle="worktreeSelection ? worktreeSelection.scope : commitReviewSelection?.commitMessage || ''"
          :loading="worktreeSelection ? isLoadingWorktreeDiff : isLoadingDiff"
          :message="(worktreeSelection ? worktreeDiff?.message : selectedDiff?.message) || t.git.diffEmpty"
          :full-file="diffReadOptions.fullFile"
          :ignore-whitespace="diffReadOptions.ignoreWhitespace"
          :expanded="isDiffViewerExpanded"
          @update:full-file="(fullFile) => updateDiffReadOptions({ fullFile })"
          @update:ignore-whitespace="(ignoreWhitespace) => updateDiffReadOptions({ ignoreWhitespace })"
          @toggle-expanded="toggleDiffViewerDialog"
        />
        <div
          v-else-if="!worktreeSelection && !commitReviewSelection"
          class="flex min-h-0 flex-1 items-center justify-center p-6 text-center text-xs text-on-surface-variant"
        >
          从左侧变更列表或提交树展开文件中选择文件。
        </div>
      </div>
    </div>

    <BaseModal
      :open="isDiffViewerExpanded"
      :width="1536"
      :max-viewport="96"
      height="min(92vh,72rem)"
      body-class="p-0"
      :show-close="false"
      :close-on-scrim="false"
      aria-label="放大 Git diff 审阅"
      @close="closeDiffViewerDialog"
    >
      <GitDiffViewer
        v-if="worktreeSelection || commitReviewSelection"
        v-model:scroll-top="reviewScrollTop"
        class="h-full"
        :diff="worktreeSelection ? worktreeDiff?.diff : selectedDiff?.diff"
        :path="worktreeSelection?.path || commitReviewSelection?.path || ''"
        :branch="currentGitRefLabel"
        :subtitle="worktreeSelection ? worktreeSelection.scope : commitReviewSelection?.commitMessage || ''"
        :loading="worktreeSelection ? isLoadingWorktreeDiff : isLoadingDiff"
        :message="(worktreeSelection ? worktreeDiff?.message : selectedDiff?.message) || t.git.diffEmpty"
        :full-file="diffReadOptions.fullFile"
        :ignore-whitespace="diffReadOptions.ignoreWhitespace"
        :expanded="isDiffViewerExpanded"
        @update:full-file="(fullFile) => updateDiffReadOptions({ fullFile })"
        @update:ignore-whitespace="(ignoreWhitespace) => updateDiffReadOptions({ ignoreWhitespace })"
        @toggle-expanded="toggleDiffViewerDialog"
      />
    </BaseModal>

    <BaseModal
      as="form"
      :open="isRemoteDialogOpen"
      :width="448"
      :title="remoteDialogMode === 'add' ? '添加 Git remote' : '编辑 Git remote'"
      :aria-label="remoteDialogMode === 'add' ? '添加 Git remote' : '编辑 Git remote'"
      body-class="space-y-3 px-4 py-3"
      @submit="submitRemoteDialog"
      @close="closeRemoteDialog"
    >
      <template #header>
        <div class="min-w-0">
          <h3 class="text-sm font-bold text-on-surface">
            {{ remoteDialogMode === "add" ? "添加 Git remote" : "编辑 Git remote" }}
          </h3>
          <p class="truncate text-[10px] font-medium text-on-surface-variant">
            {{ remoteDialogMode === "add" ? "配置远程仓库地址" : "修改 remote 名称或 URL" }}
          </p>
        </div>
      </template>
      <label class="block text-xs font-bold text-on-surface">
        <span>Remote 名称</span>
        <input
          v-model="remoteFormName"
          type="text"
          class="ui-field mt-1 w-full font-mono"
          :disabled="isAnyGitWriteRunning"
          placeholder="origin"
        />
      </label>
      <label class="block text-xs font-bold text-on-surface">
        <span>Remote URL</span>
        <input
          v-model="remoteFormUrl"
          type="text"
          class="ui-field mt-1 w-full font-mono"
          :disabled="isAnyGitWriteRunning"
          placeholder="git@github.com:owner/repo.git"
        />
      </label>
      <template #footer>
        <button type="button" class="ui-btn ui-btn--ghost" :disabled="isAnyGitWriteRunning" @click="closeRemoteDialog">
          {{ t.common.cancel }}
        </button>
        <button type="submit" class="ui-btn ui-btn--primary" :disabled="isAnyGitWriteRunning">
          <Check :size="13" />
          {{ remoteDialogMode === "add" ? "添加" : "保存" }}
        </button>
      </template>
    </BaseModal>

    <BaseModal
      as="form"
      :open="isBranchRenameDialogOpen"
      :width="448"
      title="重命名分支"
      aria-label="重命名分支"
      body-class="space-y-3 px-4 py-3"
      @submit="executeRenameGitBranch"
      @close="closeBranchRenameDialog"
    >
      <template #header>
        <div class="min-w-0">
          <h3 class="text-sm font-bold text-on-surface">重命名分支</h3>
          <p class="truncate font-mono text-[10px] font-medium text-on-surface-variant" :title="branchRenameSource">
            {{ branchRenameSource }}
          </p>
        </div>
      </template>
      <label class="block text-xs font-bold text-on-surface">
        <span>新分支名称</span>
        <input
          ref="branchRenameInputRef"
          v-model="branchRenameName"
          type="text"
          class="ui-field mt-1 w-full font-mono"
          :disabled="isAnyGitWriteRunning"
          placeholder="feature/new-branch"
          spellcheck="false"
        />
      </label>
      <p
        v-if="branchRenameError"
        class="break-words rounded border border-status-error/30 bg-status-error/10 px-2 py-1.5 text-[11px] text-status-error"
      >
        {{ branchRenameError }}
      </p>
      <template #footer>
        <button
          type="button"
          class="ui-btn ui-btn--ghost"
          :disabled="isAnyGitWriteRunning"
          @click="closeBranchRenameDialog"
        >
          {{ t.common.cancel }}
        </button>
        <button
          type="submit"
          class="ui-btn ui-btn--primary"
          :disabled="isAnyGitWriteRunning || !branchRenameName.trim()"
        >
          <Check :size="13" />
          重命名
        </button>
      </template>
    </BaseModal>

    <GitAiAnalysisDialog
      :open="isAiDialogOpen"
      :project-id="props.project.id"
      :repository-target="activeRepositoryTarget"
      :filter-commit="commitFilterRequest"
      :selected-commit-hashes="selectedCommitHashes"
      @close="closeAiDialog"
      @feedback="setGitActionResult"
    />

    <GithubPrDialog
      :key="JSON.stringify([props.project.id, activeRepositoryTarget, snapshot?.repositoryPath, snapshot?.branch])"
      :open="isPrDialogOpen"
      :project-id="props.project.id"
      :repository-target="activeRepositoryTarget"
      @close="isPrDialogOpen = false"
      @feedback="setGitActionResult"
    />

    <ActionDialog
      :open="Boolean(confirmationDialog)"
      :tone="confirmationDialog?.kind || 'danger'"
      :icon="confirmationDialog?.icon || 'alert'"
      :title="confirmationDialog?.title || ''"
      :message="confirmationDialog?.message || ''"
      :detail="confirmationDialog?.detail"
      :primary-label="confirmationDialog?.confirmLabel || ''"
      :secondary-label="confirmationDialog?.secondaryLabel"
      :cancel-label="confirmationDialog?.cancelLabel"
      :busy="isConfirmationRunning"
      busy-label="处理中"
      @cancel="closeConfirmationDialog"
      @primary="confirmRiskyAction"
      @secondary="confirmSecondaryAction"
    />
  </div>
</template>
