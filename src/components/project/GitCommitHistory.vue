<script lang="ts">
import type { CommitFileViewMode as RememberedCommitFileViewMode } from '../../lib/gitCommitFileTree';

let rememberedCommitFileViewMode: RememberedCommitFileViewMode = 'list';
</script>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch, type Component } from 'vue';
import { waitForVisualFeedback } from '../../lib/visualFeedback';
import {
  Archive,
  Check,
  ChevronDown,
  ChevronRight,
  Clock3,
  Cloud,
  CloudDownload,
  Copy,
  Filter,
  GitBranch,
  GitCommitHorizontal,
  GitMerge,
  GitPullRequestArrow,
  Github,
  List,
  ListChecks,
  ListTree,
  ListX,
  LoaderCircle,
  MoreHorizontal,
  Pencil,
  Tag,
  Target,
  Trash2,
  Undo,
  WandSparkles,
  X,
} from 'lucide-vue-next';
import type {
  ProjectGitActionResult,
  ProjectGitCommitRef,
  ProjectGitCommitSummary,
  ProjectGitConflictPrediction,
  ProjectGitFileChange,
  ProjectGitIntegrationKind,
  ProjectGitIntegrationPlan,
  ProjectGitRepositoryTarget,
  ProjectGitTagInfo,
} from '../../types';
import {
  collapseGitStashAuxiliaryCommits,
  GIT_COMMIT_GRAPH_COLOR_INDEX,
  GIT_COMMIT_GRAPH_GEOMETRY,
  GIT_COMMIT_GRAPH_RESERVED_COLOR_INDEXES,
  gitCommitGraphStrokeColor,
  isGitStashCommit,
  layoutGitCommitGraph,
  selectGitCommitGraphWindow,
  type GitCommitGraphRow,
  type GitCommitGraphSegment,
} from '../../lib/gitCommitGraph';
import {
  buildCommitFileItems,
  normalizeCommitFilePath,
  type CommitFileDisplayItem,
  type CommitFileViewMode,
} from '../../lib/gitCommitFileTree';
import {
  clearGitCommitTooltipSessionsForProject,
  clearGitCommitTooltipAvatarSessions,
  hasUsableGitCommitShortStats,
  loadGitCommitTooltipSessionDetails,
  markGitCommitTooltipSessionAvatarUnavailable,
  updateGitCommitTooltipAvatars,
  pruneGitCommitTooltipSession,
} from '../../lib/gitCommitTooltipSession';
import {
  gitCommitRefIdentity,
  presentGitCommitRefs,
  type GitCommitRefPresentationMember,
} from '../../lib/gitCommitRefs';
import { getGitHubCommitUrl } from '../../lib/gitHubCommitUrl';
import { addAppEscapeRequestListener, type AppEscapeRequestEvent } from '../../lib/escape';
import { useI18n } from '../../lib/i18n';
import { renderMarkdown } from '../../lib/markdown';
import { getProjectBridge } from '../../lib/projectBridge';
import { cn, transferWheelAtScrollBoundary } from '../../lib/utils';
import { useStore } from '../../store/useStore';
import ActionDialog from '../common/ActionDialog.vue';
import BaseModal from '../common/BaseModal.vue';
import FileIcon from '../common/FileIcon.vue';
import UiContextMenu from '../common/UiContextMenu.vue';
import CommitHistoryDatePicker from './CommitHistoryDatePicker.vue';
import type { UiContextMenuAnchor, UiContextMenuItem } from '../common/uiContextMenu';

defineOptions({ inheritAttrs: false });

type GitFeedbackState = 'loading' | 'success' | 'warning' | 'error';
type CommitReviewFileRequest = { commitHash: string; commitMessage: string; path: string };
type ExpandedCommitFilesState = {
  files: ProjectGitFileChange[];
  isLoading: boolean;
  error: string;
  requestGeneration: number;
  contextGeneration: number;
};
type CommitTooltipState = { commit: ProjectGitCommitSummary; top: number; bottom: number };
type PendingCommitTooltipState = { commit: ProjectGitCommitSummary; trigger: HTMLElement };
type CommitTooltipDetailsState = {
  hash: string;
  files: ProjectGitFileChange[] | null;
  isLoadingFiles: boolean;
  filesUnavailable: boolean;
  avatarUrl: string | null;
  isLoadingAvatar: boolean;
  requestGeneration: number;
  contextGeneration: number;
  contextKey: string;
};
type CommitTooltipSummary = {
  state: 'loading' | 'ready' | 'unavailable';
  fileCount: number;
  additions: number;
  deletions: number;
};
type CommitTooltipContent = {
  title: string;
  body: string;
  renderedBody: string;
  authorInitials: string;
  authorAvatarClass: string;
};
type CommitContextMenuState = {
  commit: ProjectGitCommitSummary;
  x: number;
  y: number;
};
type CommitBranchRef = { kind: 'local' | 'remote'; name: string; current: boolean };
type CommitTagRef = { name: string };
type RefDialogMode = 'create-branch' | 'rename-branch' | 'create-tag';
type RefDialogState = { mode: RefDialogMode; commit: ProjectGitCommitSummary; sourceBranch?: string };
type TagInfoDialogState = {
  tagName: string;
  info: ProjectGitTagInfo | null;
  isLoading: boolean;
  error: string;
};
type GitHistoryAction = 'cherry-pick' | 'revert';
type AppActionDialog = {
  tone?: 'danger' | 'warning';
  icon?: 'alert' | 'trash' | 'undo';
  title: string;
  message: string;
  detail?: string;
  confirmLabel: string;
  cancelLabel?: string;
  primaryDisabled?: boolean;
  integrationCheck?: { state: 'checking' | ProjectGitConflictPrediction['state']; message: string };
  onConfirm: () => Promise<void> | void;
};

const props = withDefaults(
  defineProps<{
    projectId: string;
    repositoryTarget: ProjectGitRepositoryTarget;
    open: boolean;
    toolbarTarget?: HTMLElement | null;
    disabled?: boolean;
    filterCommit?: { hash: string; requestId: number } | null;
    locateCommit?: { hash: string; requestId: number } | null;
    selectedCommitHashes: string[];
    amendModeActive?: boolean;
  }>(),
  { disabled: false, amendModeActive: false },
);

const emit = defineEmits<{
  (event: 'update:open', value: boolean): void;
  (event: 'update:selectedCommitHashes', value: string[]): void;
  (event: 'review-file', request: CommitReviewFileRequest): void;
  (event: 'request-ai'): void;
  (event: 'feedback', state: GitFeedbackState, message: string): void;
  (event: 'busy-change', busy: boolean): void;
  (event: 'start-amend'): void;
  (event: 'cancel-amend'): void;
  (event: 'undo-completed', commitMessage?: string): void;
}>();

const store = useStore();
const t = useI18n();
const graphScrollRef = ref<HTMLElement | null>(null);
const graphViewport = ref({ top: 0, height: 0 });
const loadMoreSentinelRef = ref<HTMLElement | null>(null);
const commitFilterTriggerRef = ref<HTMLElement | null>(null);
const commitFiltersPopoverRef = ref<HTMLElement | null>(null);
const showCommitFilters = ref(false);
const commitKeyword = ref('');
const commitAuthor = ref('');
const commitHash = ref('');
const commitSince = ref('');
const commitUntil = ref('');
const commitFileViewMode = ref<CommitFileViewMode>(rememberedCommitFileViewMode);
const expandedCommitFiles = ref<Record<string, ExpandedCommitFilesState>>({});
const expandedCommitDirectories = ref<Record<string, Record<string, boolean>>>({});
const commitTooltip = ref<CommitTooltipState | null>(null);
const pendingCommitTooltip = ref<PendingCommitTooltipState | null>(null);
const commitTooltipRef = ref<HTMLElement | null>(null);
const commitTooltipHeight = ref(0);
const commitTooltipReady = ref(false);
const commitTooltipDetails = ref<CommitTooltipDetailsState | null>(null);
const commitContextMenu = ref<CommitContextMenuState | null>(null);
const commitMenuOpener = ref<HTMLElement | null>(null);
const refDialog = ref<RefDialogState | null>(null);
const refDialogName = ref('');
const refDialogMessage = ref('');
const refDialogCheckout = ref(false);
const refDialogAnnotated = ref(false);
const refDialogError = ref('');
const refDialogInputRef = ref<HTMLInputElement | null>(null);
const tagInfoDialog = ref<TagInfoDialogState | null>(null);
const confirmationDialog = ref<AppActionDialog | null>(null);
const confirmationBusy = ref(false);
const historyMoreMenuAnchor = ref<UiContextMenuAnchor | null>(null);
const moreMenuOpen = computed(() => historyMoreMenuAnchor.value !== null);
const moreMenuOpener = ref<HTMLElement | null>(null);
const moreMenuTriggerTitle = computed(() => {
  if (headActionUnavailableReason.value) return `更多 Git 操作（${headActionUnavailableReason.value}）`;
  if (isInteractionDisabled.value) return '更多 Git 操作（Git 写入进行中，请稍后再试）';
  return '更多 Git 操作';
});
const activeAction = ref('');
const copiedText = ref('');
const copiedTimer = ref<number | undefined>();
let commitFilesRequestGeneration = 0;
let commitFilesContextGeneration = 0;
let commitTooltipDetailsRequestGeneration = 0;
let commitTooltipDetailsContextGeneration = 0;
let commitTooltipOpenTimer: number | undefined;
let commitTooltipCloseTimer: number | undefined;
let commitTooltipResizeObserver: ResizeObserver | null = null;
let commitTooltipLayoutScheduled = false;
let graphViewportFrame: number | undefined;
let graphViewportResizeObserver: ResizeObserver | null = null;
let pendingGraphScrollAnchor: { hash: string; offset: number } | null = null;
let graphScrollAnchorRestoreScheduled = false;
let loadMoreObserver: IntersectionObserver | null = null;
let loadMoreSentinelWasIntersecting = false;
let handledFilterCommitRequestId = 0;
let handledLocateCommitRequestId = 0;
const locatedCommitHash = ref('');
let locatedCommitHashTimer: number | undefined;
let tagInfoRequestGeneration = 0;
let stopAppEscapeListener = () => {};

const context = computed(() => store.resolveGitRepositoryContext(props.projectId, props.repositoryTarget));
const snapshot = computed(() => store.gitSnapshotForRepository(props.projectId, props.repositoryTarget));
const projectPath = computed(() => store.projects.find((project) => project.id === props.projectId)?.path || '');
const tagPushRemotes = computed(() => {
  const remotes = snapshot.value?.remotes || [];
  const upstreamRemote = snapshot.value?.upstream?.remote;
  if (!upstreamRemote) return remotes;
  const upstream = remotes.find((remote) => remote.name === upstreamRemote);
  return upstream ? [upstream, ...remotes.filter((remote) => remote.name !== upstreamRemote)] : remotes;
});
const tagInfoDialogInfo = computed(() => tagInfoDialog.value?.info || null);
const isLoadingMore = computed(() => {
  const contextKey = context.value?.contextKey;
  return Boolean(contextKey && store.gitRepositoryLoadingMore[contextKey]);
});
const localWriteRunning = computed(
  () => Boolean(activeAction.value) || (store.gitWritesInProgress[props.projectId] || 0) > 0,
);
const isInteractionDisabled = computed(() => props.disabled || localWriteRunning.value || Boolean(snapshot.value?.rebaseInProgress));
const hasCommitFilters = computed(() =>
  Boolean(
    commitKeyword.value.trim() ||
    commitAuthor.value.trim() ||
    commitHash.value.trim() ||
    commitSince.value ||
    commitUntil.value,
  ),
);
const commitSearchInput = computed({
  get: () =>
    `${commitKeyword.value}${commitAuthor.value || commitHash.value ? ` / ${commitAuthor.value}` : ''}${
      commitHash.value ? ` / ${commitHash.value}` : ''
    }`,
  set: (value: string) => {
    const [keyword = '', author = '', hash = ''] = value.split('/', 3);
    commitKeyword.value = keyword.trim();
    commitAuthor.value = author.trim();
    commitHash.value = hash.trim();
  },
});
const commits = computed(() => {
  const keyword = commitKeyword.value.trim().toLocaleLowerCase();
  const author = commitAuthor.value.trim().toLocaleLowerCase();
  const hash = commitHash.value.trim().toLocaleLowerCase();
  const since = commitSince.value ? new Date(`${commitSince.value}T00:00:00`).getTime() : Number.NEGATIVE_INFINITY;
  const until = commitUntil.value ? new Date(`${commitUntil.value}T23:59:59.999`).getTime() : Number.POSITIVE_INFINITY;
  return collapseGitStashAuxiliaryCommits(snapshot.value?.commits || []).filter((commit) => {
    const searchable = `${commit.message}\n${commit.body || ''}\n${commit.refs || ''}`.toLocaleLowerCase();
    const commitDate = new Date(commit.date).getTime();
    return (
      (!keyword || searchable.includes(keyword)) &&
      (!author || commit.author.toLocaleLowerCase().includes(author)) &&
      (!hash || commit.hash.toLocaleLowerCase().startsWith(hash)) &&
      (!Number.isFinite(commitDate) || (commitDate >= since && commitDate <= until))
    );
  });
});
const selectedCommitHashSet = computed(() => new Set(props.selectedCommitHashes));
const selectedCommitCount = computed(() => props.selectedCommitHashes.length);
const areAllVisibleCommitsSelected = computed(
  () => commits.value.length > 0 && commits.value.every((commit) => selectedCommitHashSet.value.has(commit.hash)),
);
const commitFileViewModeLabel = computed(() =>
  commitFileViewMode.value === 'tree' ? '切换为平铺文件列表' : '切换为树形文件列表',
);

const clearCommitFilters = () => {
  commitKeyword.value = '';
  commitAuthor.value = '';
  commitHash.value = '';
  commitSince.value = '';
  commitUntil.value = '';
};
const closeCommitFilters = () => {
  showCommitFilters.value = false;
};
const toggleCommitFilters = () => {
  if (!props.open) emit('update:open', true);
  if (showCommitFilters.value) {
    closeCommitFilters();
    return;
  }
  showCommitFilters.value = true;
};
const updateSelectedHashes = (hashes: string[]) => emit('update:selectedCommitHashes', hashes);
const isCommitSelected = (hash: string) => selectedCommitHashSet.value.has(hash);
const toggleCommitSelection = (hash: string) =>
  updateSelectedHashes(
    isCommitSelected(hash)
      ? props.selectedCommitHashes.filter((selectedHash) => selectedHash !== hash)
      : [...props.selectedCommitHashes, hash],
  );
const selectVisibleCommits = () => {
  const next = new Set(props.selectedCommitHashes);
  commits.value.forEach((commit) => next.add(commit.hash));
  updateSelectedHashes([...next]);
};
const clearCommitSelection = () => updateSelectedHashes([]);

const isCommitDirectoryExpanded = (hash: string, path: string) =>
  expandedCommitDirectories.value[hash]?.[normalizeCommitFilePath(path)] !== false;
const gitFileDisplayPath = (file: ProjectGitFileChange) =>
  file.originalPath && file.originalPath !== file.path ? `${file.originalPath} -> ${file.path}` : file.path;
const gitFileName = (file: ProjectGitFileChange) => file.path.split(/[\\/]/).filter(Boolean).pop() || file.path;
const gitFileStatusCode = (status: ProjectGitFileChange['status']) => {
  if (status === 'ADDED') return 'A';
  if (status === 'DELETED') return 'D';
  if (status === 'RENAMED') return 'R';
  if (status === 'UNTRACKED') return 'U';
  return 'M';
};
const gitFileStatusLabel = (status: ProjectGitFileChange['status']) => {
  if (status === 'ADDED') return t.value.git.added;
  if (status === 'DELETED') return t.value.git.deleted;
  if (status === 'RENAMED') return t.value.git.renamed;
  if (status === 'UNTRACKED') return t.value.git.untracked;
  return t.value.git.modified;
};
const fileStatusBadgeClass = (status: ProjectGitFileChange['status']) =>
  cn(
    'inline-flex h-4 w-4 shrink-0 items-center justify-center rounded border font-mono text-[9px] font-black leading-none',
    status === 'ADDED' && 'border-status-running/30 bg-status-running/10 text-status-running',
    status === 'DELETED' && 'border-status-error/30 bg-status-error/10 text-status-error',
    status === 'RENAMED' && 'border-secondary/30 bg-secondary/10 text-secondary',
    status === 'UNTRACKED' && 'border-primary/30 bg-primary/10 text-primary',
    status === 'MODIFIED' && 'border-border-subtle bg-surface-variant text-on-surface-variant',
  );
const gitFileDirectory = (file: ProjectGitFileChange) =>
  file.path.split(/[\\/]/).filter(Boolean).slice(0, -1).join('/');
const toggleCommitDirectory = (hash: string, path: string) => {
  const normalizedPath = normalizeCommitFilePath(path);
  changeExpandedCommitFileGeometry(() => {
    const nextDirectories = { ...(expandedCommitDirectories.value[hash] || {}) };
    if (isCommitDirectoryExpanded(hash, normalizedPath)) nextDirectories[normalizedPath] = false;
    else delete nextDirectories[normalizedPath];
    const nextState = { ...expandedCommitDirectories.value };
    if (Object.keys(nextDirectories).length) nextState[hash] = nextDirectories;
    else delete nextState[hash];
    expandedCommitDirectories.value = nextState;
  });
};
const commitFileDisplayItems = (hash: string): CommitFileDisplayItem[] => {
  const state = expandedCommitFiles.value[hash];
  return state
    ? buildCommitFileItems(state.files, {
        mode: commitFileViewMode.value,
        collapsedPaths: expandedCommitDirectories.value[hash] || {},
      })
    : [];
};
const expandedCommitFilesHeight = (hash: string) => {
  const state = expandedCommitFiles.value[hash];
  if (!state) return 0;
  if (state.isLoading || state.error || state.files.length === 0) return 40;
  return Math.min(240, commitFileDisplayItems(hash).length * 24 + 10);
};
const isCommitFilesExpanded = (hash: string) => Boolean(expandedCommitFiles.value[hash]);
const clearExpandedCommitFiles = () => {
  commitFilesContextGeneration += 1;
  expandedCommitFiles.value = {};
  expandedCommitDirectories.value = {};
};
const closeExpandedCommitFiles = (hash: string) => {
  changeExpandedCommitFileGeometry(() => {
    const nextFiles = { ...expandedCommitFiles.value };
    const nextDirectories = { ...expandedCommitDirectories.value };
    delete nextFiles[hash];
    delete nextDirectories[hash];
    expandedCommitFiles.value = nextFiles;
    expandedCommitDirectories.value = nextDirectories;
  });
};
const stashForCommitHash = (hash: string) => commits.value.find((commit) => commit.hash === hash)?.stash;
const toggleCommitFiles = async (hash: string) => {
  hideCommitTooltip();
  if (isCommitFilesExpanded(hash)) {
    closeExpandedCommitFiles(hash);
    return;
  }
  const requestGeneration = ++commitFilesRequestGeneration;
  const contextGeneration = commitFilesContextGeneration;
  changeExpandedCommitFileGeometry(() => {
    expandedCommitFiles.value = {
      ...expandedCommitFiles.value,
      [hash]: { files: [], isLoading: true, error: '', requestGeneration, contextGeneration },
    };
  });
  try {
    const files = await store.readGitCommitFiles(
      props.projectId,
      hash,
      props.repositoryTarget,
      stashForCommitHash(hash),
    );
    const state = expandedCommitFiles.value[hash];
    if (state?.requestGeneration === requestGeneration && state.contextGeneration === contextGeneration) {
      changeExpandedCommitFileGeometry(() => {
        expandedCommitFiles.value = { ...expandedCommitFiles.value, [hash]: { ...state, files } };
      });
    }
  } catch (error) {
    const state = expandedCommitFiles.value[hash];
    if (state?.requestGeneration === requestGeneration && state.contextGeneration === contextGeneration) {
      changeExpandedCommitFileGeometry(() => {
        expandedCommitFiles.value = {
          ...expandedCommitFiles.value,
          [hash]: { ...state, error: error instanceof Error ? error.message : '读取提交文件失败。' },
        };
      });
    }
  } finally {
    const state = expandedCommitFiles.value[hash];
    if (state?.requestGeneration === requestGeneration && state.contextGeneration === contextGeneration) {
      changeExpandedCommitFileGeometry(() => {
        expandedCommitFiles.value = { ...expandedCommitFiles.value, [hash]: { ...state, isLoading: false } };
      });
    }
  }
};
const toggleCommitFileViewMode = () => {
  changeExpandedCommitFileGeometry(() => {
    commitFileViewMode.value = commitFileViewMode.value === 'tree' ? 'list' : 'tree';
    rememberedCommitFileViewMode = commitFileViewMode.value;
  });
};

const graphRowPaddingX = 4;
const graphWindowOverscan = 256;
const { rowHeight, rowGap, strokeWidth } = GIT_COMMIT_GRAPH_GEOMETRY;
const currentBranchGraphColorIndex = GIT_COMMIT_GRAPH_COLOR_INDEX.currentBranch;
const baseGraphColorIndex = GIT_COMMIT_GRAPH_COLOR_INDEX.base;
const upstreamGraphColorIndex = GIT_COMMIT_GRAPH_COLOR_INDEX.upstream;
const stashGraphColorIndex = GIT_COMMIT_GRAPH_COLOR_INDEX.stash;
const graphStrokeColor = (colorIndex: number) =>
  gitCommitGraphStrokeColor(colorIndex, store.iconPackColorMode === 'dark' ? 'dark' : 'light');
const graphNodeX = (lane: number) =>
  GIT_COMMIT_GRAPH_GEOMETRY.paddingX +
  lane * GIT_COMMIT_GRAPH_GEOMETRY.laneWidth +
  GIT_COMMIT_GRAPH_GEOMETRY.laneWidth / 2;
/** Quarter-arc radii: one-lane turns, plus tighter mid-row junctions (VS Code git-graph style). */
const graphLaneArcRadius = GIT_COMMIT_GRAPH_GEOMETRY.laneWidth;
const graphJunctionArcRadius = 6.4;
const graphSegmentPathData = (segment: GitCommitGraphSegment) => {
  if (segment.kind === 'root-termination' && segment.from.x === segment.to.x && segment.from.y === segment.to.y)
    return '';
  const { from, to } = segment;
  if (from.x === to.x) return `M ${from.x} ${from.y} L ${to.x} ${to.y}`;
  const direction = to.x > from.x ? 1 : -1;
  if (segment.kind === 'duplicate-convergence') {
    // Drop vertically, then quarter-arc into the node's side so the trunk
    // above the node stays clear of this lane's stroke.
    const radius = Math.min(graphLaneArcRadius, Math.abs(to.x - from.x), to.y - from.y);
    const sweep = direction > 0 ? 0 : 1;
    return `M ${from.x} ${from.y} L ${from.x} ${to.y - radius} A ${radius} ${radius} 0 0 ${sweep} ${from.x + direction * radius} ${to.y} L ${to.x} ${to.y}`;
  }
  if (segment.kind === 'additional-parent-fan-out' || segment.kind === 'first-parent-continuation') {
    // Exit the node sideways at mid-row, then quarter-arc down onto the
    // parent lane so the stroke never overlaps the trunk below the node.
    const radius = Math.min(graphLaneArcRadius, Math.abs(to.x - from.x), to.y - from.y);
    const sweep = direction > 0 ? 1 : 0;
    return `M ${from.x} ${from.y} L ${to.x - direction * radius} ${from.y} A ${radius} ${radius} 0 0 ${sweep} ${to.x} ${from.y + radius} L ${to.x} ${to.y}`;
  }
  if (segment.kind === 'lane-shift') {
    // H-bridge: vertical, arc, horizontal run at node height, arc, vertical.
    const midY = from.y + rowHeight / 2;
    const radius = Math.min(graphJunctionArcRadius, Math.abs(to.x - from.x) / 2, (to.y - from.y) / 2);
    const sweepIn = direction > 0 ? 0 : 1;
    const sweepOut = direction > 0 ? 1 : 0;
    return `M ${from.x} ${from.y} L ${from.x} ${midY - radius} A ${radius} ${radius} 0 0 ${sweepIn} ${from.x + direction * radius} ${midY} L ${to.x - direction * radius} ${midY} A ${radius} ${radius} 0 0 ${sweepOut} ${to.x} ${midY + radius} L ${to.x} ${to.y}`;
  }
  return `M ${from.x} ${from.y} L ${to.x} ${to.y}`;
};
const graphReferences = computed(() => {
  const references: { identity: string; name: string; colorIndex: number }[] = [];
  const currentSnapshot = snapshot.value;
  if (!currentSnapshot) return references;
  if (currentSnapshot.isDetachedHead) {
    references.push({
      identity: gitCommitRefIdentity('head', 'HEAD'),
      name: 'HEAD',
      colorIndex: currentBranchGraphColorIndex,
    });
  } else if (currentSnapshot.branch) {
    references.push({
      identity: gitCommitRefIdentity('local', currentSnapshot.branch),
      name: currentSnapshot.branch,
      colorIndex: currentBranchGraphColorIndex,
    });
  }
  if (currentSnapshot.upstream?.ref) {
    references.push({
      identity: gitCommitRefIdentity('remote', currentSnapshot.upstream.ref),
      name: currentSnapshot.upstream.ref,
      colorIndex: upstreamGraphColorIndex,
    });
  }
  if (currentSnapshot.base?.ref) {
    references.push({
      identity: gitCommitRefIdentity('remote', currentSnapshot.base.ref),
      name: currentSnapshot.base.ref,
      colorIndex: baseGraphColorIndex,
    });
  }
  return references.filter(
    (reference, index) => references.findIndex((candidate) => candidate.identity === reference.identity) === index,
  );
});
const graphColorByRefIdentity = computed(() => {
  const colors: Record<string, number> = {};
  for (const reference of graphReferences.value) {
    colors[reference.identity] = reference.colorIndex;
  }
  return colors;
});
const graphCommitColorByHash = computed(() => {
  const colors: Record<string, number> = {};
  for (const commit of commits.value) {
    const refs = presentGitCommitRefs(commit, {
      branch: snapshot.value?.branch,
      headHash: snapshot.value?.headHash,
      isDetachedHead: snapshot.value?.isDetachedHead,
      branches: snapshot.value?.branches,
      remotes: snapshot.value?.remotes,
      upstream: snapshot.value?.upstream,
      base: snapshot.value?.base,
    }).full;
    const reference = graphReferences.value.find((candidate) =>
      refs.some((ref) => ref.identity === candidate.identity),
    );
    if (reference) {
      colors[commit.hash] = reference.colorIndex;
    } else if (isGitStashCommit(commit)) {
      colors[commit.hash] = stashGraphColorIndex;
    }
  }
  return colors;
});
const graphLayout = computed(() =>
  layoutGitCommitGraph(commits.value, {
    expandedRowHeights: Object.fromEntries(
      commits.value.map((commit) => [commit.hash, expandedCommitFilesHeight(commit.hash)]),
    ),
    colorIndexByCommitHash: graphCommitColorByHash.value,
    reservedColorIndexes: GIT_COMMIT_GRAPH_RESERVED_COLOR_INDEXES,
  }),
);
const graphRows = computed(() => graphLayout.value.rows);
const graphWindow = computed(() =>
  selectGitCommitGraphWindow(graphLayout.value, {
    top: graphViewport.value.top,
    height: graphViewport.value.height,
    overscan: graphWindowOverscan,
  }),
);
const graphPaths = computed(() =>
  graphWindow.value.segments.flatMap(({ row, index, segment }) => {
    const d = graphSegmentPathData(segment);
    if (!d) return [];
    return [
      {
        id: `${row.commit.hash}-${index}`,
        d,
        color: graphStrokeColor(segment.colorIndex),
        strokeDasharray:
          isGitStashCommit(row.commit) && (segment.fromLane === row.nodeLane || segment.toLane === row.nodeLane)
            ? '3 2'
            : undefined,
      },
    ];
  }),
);
const graphNodes = computed(() =>
  graphWindow.value.nodes.map((row) => {
    const refs = commitRefPresentation(row.commit).full;
    const isHead = refs.some((ref) => ref.isCurrentHead);
    return {
      hash: row.commit.hash,
      x: graphNodeX(row.nodeLane),
      y: row.y,
      color: graphStrokeColor(row.nodeColorIndex),
      isHead,
      isMerge: row.isMerge,
      isStash: isGitStashCommit(row.commit),
    };
  }),
);
const graphCanvasWidth = computed(() => graphLayout.value.canvasWidth);
const graphContentHeight = computed(() => graphLayout.value.height);
const graphWindowHeight = computed(() => Math.max(0, graphWindow.value.bottom - graphWindow.value.top));
const graphViewBox = computed(
  () => `0 ${graphWindow.value.top} ${graphCanvasWidth.value} ${Math.max(1, graphWindowHeight.value)}`,
);
const graphLayerStyle = computed(() => ({
  left: `${graphRowPaddingX}px`,
  top: `${graphWindow.value.top}px`,
  width: `${graphCanvasWidth.value}px`,
  height: `${graphWindowHeight.value}px`,
}));
const graphSurfaceStyle = computed(() => ({
  height: `${graphContentHeight.value}px`,
}));
const updateGraphViewport = () => {
  const root = graphScrollRef.value;
  const top = root?.scrollTop ?? 0;
  const height = root?.clientHeight ?? 0;
  if (graphViewport.value.top === top && graphViewport.value.height === height) return;
  graphViewport.value = { top, height };
};
const scheduleGraphViewportUpdate = () => {
  if (graphViewportFrame !== undefined) return;
  graphViewportFrame = window.requestAnimationFrame(() => {
    graphViewportFrame = undefined;
    updateGraphViewport();
  });
};
const observeGraphViewport = () => {
  graphViewportResizeObserver?.disconnect();
  graphViewportResizeObserver = null;
  const root = graphScrollRef.value;
  if (!root || !props.open) {
    updateGraphViewport();
    return;
  }
  if (typeof ResizeObserver !== 'undefined') {
    graphViewportResizeObserver = new ResizeObserver(scheduleGraphViewportUpdate);
    graphViewportResizeObserver.observe(root);
  }
  scheduleGraphViewportUpdate();
};
const captureGraphScrollAnchor = () => {
  const root = graphScrollRef.value;
  if (!root) return null;
  const row = graphRows.value.find((candidate) => candidate.top + rowHeight + candidate.blockHeight > root.scrollTop);
  return row ? { hash: row.commit.hash, offset: root.scrollTop - row.top } : null;
};
const restoreGraphScrollAnchor = (anchor: { hash: string; offset: number } | null) => {
  if (!anchor) return;
  const root = graphScrollRef.value;
  const row = graphRows.value.find((candidate) => candidate.commit.hash === anchor.hash);
  if (!root || !row) return;
  const maxScrollTop = Math.max(0, root.scrollHeight - root.clientHeight);
  root.scrollTop = Math.max(0, Math.min(row.top + anchor.offset, maxScrollTop));
  scheduleGraphViewportUpdate();
};
const changeExpandedCommitFileGeometry = (change: () => void) => {
  pendingGraphScrollAnchor ||= captureGraphScrollAnchor();
  change();
  if (graphScrollAnchorRestoreScheduled) return;
  graphScrollAnchorRestoreScheduled = true;
  void nextTick(() => {
    graphScrollAnchorRestoreScheduled = false;
    const anchor = pendingGraphScrollAnchor;
    pendingGraphScrollAnchor = null;
    restoreGraphScrollAnchor(anchor);
  });
};
const graphRowColumns = (row: GitCommitGraphRow) => `${row.graphWidth}px minmax(0, 1fr)`;

const refBadgeBaseClass = 'git-ref-badge';
const refPresentation = (ref: GitCommitRefPresentationMember) => {
  if (ref.kind === 'head') {
    return {
      refName: ref.name,
      label: ref.label,
      title: ref.title,
      icon: Target as Component,
      isHead: true,
      className: cn(refBadgeBaseClass, 'git-ref-badge--current', 'border-primary/70 bg-primary/10 text-primary'),
    };
  }
  if (ref.kind === 'tag') {
    return {
      refName: ref.name,
      label: ref.label,
      title: ref.title,
      icon: Tag as Component,
      isHead: false,
      className: cn(refBadgeBaseClass, 'border-tertiary/30 bg-tertiary/10 text-tertiary'),
    };
  }
  if (ref.kind === 'stash') {
    return {
      refName: ref.name,
      label: ref.label,
      title: ref.title,
      icon: Archive as Component,
      isHead: false,
      className: cn(refBadgeBaseClass, 'border-status-warning/30 bg-status-warning/10 text-status-warning'),
    };
  }
  if (ref.kind === 'remote') {
    return {
      refName: ref.name,
      label: ref.label,
      title: ref.title,
      icon: Cloud as Component,
      isHead: false,
      className: cn(refBadgeBaseClass, 'border-secondary/35 bg-secondary/10 text-secondary'),
    };
  }
  if (ref.kind === 'local') {
    return {
      refName: ref.name,
      label: ref.label,
      title: ref.title,
      icon: (ref.isCurrentHead ? Target : GitBranch) as Component,
      isHead: ref.isCurrentHead,
      className: cn(
        refBadgeBaseClass,
        ref.isCurrentHead
          ? 'git-ref-badge--current border-primary/70 bg-primary/10 text-primary'
          : 'border-status-warning/30 bg-status-warning/10 text-status-warning',
      ),
    };
  }
  return {
    refName: ref.name,
    label: ref.label,
    title: ref.title,
    icon: null,
    isHead: false,
    className: cn(refBadgeBaseClass, 'border-border-subtle bg-surface-container-low text-on-surface-variant'),
  };
};
const gitRefColorRgb = (hexColor: string) => {
  const value = Number.parseInt(hexColor.slice(1), 16);
  return `${(value >> 16) & 0xff}, ${(value >> 8) & 0xff}, ${value & 0xff}`;
};
const refGraphAccentStyle = (ref: GitCommitRefPresentationMember) => {
  if (ref.graphColorIndex === undefined) return undefined;
  const color = graphStrokeColor(ref.graphColorIndex);
  return { '--git-ref-graph-color': color, '--git-ref-graph-color-rgb': gitRefColorRgb(color) };
};
const commitRefPresentation = (commit: ProjectGitCommitSummary) =>
  presentGitCommitRefs(commit, {
    branch: snapshot.value?.branch,
    headHash: snapshot.value?.headHash,
    isDetachedHead: snapshot.value?.isDetachedHead,
    branches: snapshot.value?.branches,
    remotes: snapshot.value?.remotes,
    upstream: snapshot.value?.upstream,
    base: snapshot.value?.base,
    graphColorByRefIdentity: graphColorByRefIdentity.value,
  });
const refPresentations = (commit: ProjectGitCommitSummary) =>
  commitRefPresentation(commit).full.map((ref) => ({
    ...refPresentation(ref),
    graphAccentStyle: refGraphAccentStyle(ref),
  }));
const compactCommitRefPresentations = (commit: ProjectGitCommitSummary) =>
  commitRefPresentation(commit).dense.members.map((ref) => ({
    ...refPresentation(ref),
    kind: ref.kind,
    showLabel: ref.display === 'label',
    count: ref.memberNames.length,
    graphAccentStyle: refGraphAccentStyle(ref),
  }));
const commitHashMatches = (left?: string, right?: string) =>
  Boolean(left && right && (left === right || left.startsWith(right) || right.startsWith(left)));
const isCommitDetachedHead = (commit: ProjectGitCommitSummary) =>
  Boolean(snapshot.value?.isDetachedHead && commitHashMatches(commit.hash, snapshot.value.headHash));
const canCheckoutDetachedCommit = (commit: ProjectGitCommitSummary) => !isCommitDetachedHead(commit);
const hasAttachedLocalGitHead = () => snapshot.value?.branches?.some((branch) => branch.current) === true;
const integrationUnavailableReason = computed(() => {
  if (!context.value || !snapshot.value?.repositoryPath) return '未检测到 Git 仓库';
  if (snapshot.value.rebaseInProgress) return '请先完成或中止当前变基';
  if (snapshot.value.mergeInProgress) return '请先完成或放弃当前合并';
  if (snapshot.value.isDetachedHead || !hasAttachedLocalGitHead()) return '当前 HEAD 未指向本地分支';
  if (snapshot.value.files.length) return '请先提交或贮藏工作区修改';
  return '';
});
const gitHistoryActionUnavailableReason = (action: GitHistoryAction, commit: ProjectGitCommitSummary) => {
  if (isGitStashCommit(commit)) return 'stash 提交不能用于 Cherry-pick 或 Revert';
  if ((commit.parents?.length || 0) > 1) return '合并提交暂不支持 Cherry-pick 或 Revert';
  if (snapshot.value?.isDetachedHead) return '当前 HEAD 处于 detached 状态';
  if (!hasAttachedLocalGitHead()) return '当前 HEAD 未指向本地分支';
  if (snapshot.value?.files.length) return '当前工作区存在未提交变更';
  if (action === 'cherry-pick' && commitHashMatches(commit.hash, snapshot.value?.headHash)) {
    return '当前 HEAD 不能 Cherry-pick 到自身';
  }
  return '';
};
const detachedCheckoutTitle = (commit: ProjectGitCommitSummary) =>
  isCommitDetachedHead(commit) ? '当前已处于该分离 HEAD 提交' : '切换到此提交，并进入分离 HEAD 状态';
const headCommit = computed(() => {
  const headHash = snapshot.value?.headHash;
  if (!headHash) return null;
  return snapshot.value?.commits?.find((commit) => commitHashMatches(commit.hash, headHash)) ?? null;
});
const headActionUnavailableReason = computed(() => {
  if (!context.value || !snapshot.value?.repositoryPath) return '未检测到 Git 仓库。';
  if (snapshot.value.isDetachedHead) return '当前 HEAD 处于 detached 状态，请使用外部 Git 工具处理。';
  if (!hasAttachedLocalGitHead()) return '当前 HEAD 未指向本地分支，请使用外部 Git 工具处理。';
  if (!headCommit.value) return '当前分支没有可操作的提交。';
  return '';
});
const amendToolbarTitle = computed(() => headActionUnavailableReason.value || '修订上次提交（前往更改视图）');
const undoToolbarTitle = computed(
  () => headActionUnavailableReason.value || '撤销上次提交（改动将回到更改视图的暂存区）',
);
const historyMoreMenuItems = computed<UiContextMenuItem[]>(() => [
  props.amendModeActive
    ? {
        type: 'item',
        key: 'cancel-amend',
        label: '取消修订模式',
        icon: X,
        title: '恢复进入修订模式前的提交草稿',
        onSelect: () => requestCancelAmend(),
      }
    : {
        type: 'item',
        key: 'start-amend',
        label: '修订上次提交',
        icon: Pencil,
        disabled: isInteractionDisabled.value || Boolean(headActionUnavailableReason.value),
        title: amendToolbarTitle.value,
        onSelect: () => requestStartAmend(),
      },
  { type: 'separator' },
  {
    type: 'item',
    key: 'undo-last-commit',
    label: '撤销上次提交',
    icon: Undo,
    danger: true,
    disabled: isInteractionDisabled.value || Boolean(headActionUnavailableReason.value),
    title: undoToolbarTitle.value,
    onSelect: () => requestUndoLastCommit(),
  },
]);
const closeMoreMenu = (restoreFocus = true) => {
  const opener = moreMenuOpener.value;
  moreMenuOpener.value = null;
  historyMoreMenuAnchor.value = null;
  if (restoreFocus) void nextTick(() => opener?.isConnected && opener.focus());
};
const openHistoryMoreMenu = (trigger: HTMLElement) => {
  moreMenuOpener.value = trigger;
  const rect = trigger.getBoundingClientRect();
  historyMoreMenuAnchor.value = { x: rect.right, y: rect.bottom + 6, aboveY: rect.top - 6, alignRight: true };
};
const toggleMoreMenu = (event: MouseEvent) => {
  const trigger = event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
  if (!trigger) return;
  if (moreMenuOpen.value) {
    closeMoreMenu();
    return;
  }
  openHistoryMoreMenu(trigger);
};
const isHistoryMoreMenuOutsidePointerDownAllowed = (target: EventTarget | null) =>
  !(target instanceof Element && target.closest('[data-history-more-menu-trigger]'));
const handleHistoryMoreMenuClosed = ({ reason }: { reason: string }) => {
  if (reason === 'escape') {
    closeMoreMenu();
    return;
  }
  moreMenuOpener.value = null;
  historyMoreMenuAnchor.value = null;
};
const isRemoteRef = (name: string) =>
  snapshot.value?.remotes?.some((remote) => name.startsWith(`${remote.name}/`)) ||
  /^(?:origin|upstream|remote|remotes\/[^/]+)\//.test(name);
const commitBranchRefs = (commit: ProjectGitCommitSummary): CommitBranchRef[] => {
  if (commit.refNames) {
    return commit.refNames
      .filter(
        (ref): ref is ProjectGitCommitRef & { kind: 'local' | 'remote' } =>
          ref.kind === 'local' || ref.kind === 'remote',
      )
      .map((ref) => ({ kind: ref.kind, name: ref.name, current: ref.kind === 'local' && Boolean(ref.head) }));
  }
  const locals = new Set((snapshot.value?.branches || []).map((branch) => branch.name));
  return (commit.refs || '')
    .split(',')
    .map((name) => name.replace(/^HEAD ->\s*/, '').trim())
    .filter((name) => locals.has(name) || isRemoteRef(name))
    .map((name) => ({
      kind: locals.has(name) ? 'local' : 'remote',
      name,
      current: locals.has(name) && name === snapshot.value?.branch && !snapshot.value?.isDetachedHead,
    }));
};
const commitTagRefs = (commit: ProjectGitCommitSummary): CommitTagRef[] =>
  commit.refNames
    ? commit.refNames.filter((ref) => ref.kind === 'tag').map((ref) => ({ name: ref.name }))
    : (commit.refs || '')
        .split(',')
        .map((name) => name.trim())
        .filter((name) => name.startsWith('tag:'))
        .map((name) => ({ name: name.replace(/^tag:\s*/, '') }));
const commitStashRef = (commit: ProjectGitCommitSummary) => {
  if (commit.stash?.selector) return commit.stash.selector;
  const structuredRef = commit.refNames?.find((ref) => ref.kind === 'stash')?.name;
  if (structuredRef) return structuredRef;
  const legacyRef = (commit.refs || '')
    .split(',')
    .map((ref) => ref.trim())
    .find((ref) => ref === 'refs/stash' || /^stash@\{\d+\}$/.test(ref));
  return legacyRef ? 'stash@{0}' : null;
};

const commitTooltipVerticalLayout = computed(() => {
  const tooltip = commitTooltip.value;
  if (!tooltip) return null;
  const inset = 12;
  const viewportHeight = window.innerHeight;
  const maxHeight = Math.min(400, viewportHeight - inset * 2);
  const height = Math.min(commitTooltipHeight.value, maxHeight);
  const top = Math.min(
    Math.max(inset, (tooltip.top + tooltip.bottom) / 2 - height / 2),
    Math.max(inset, viewportHeight - height - inset),
  );
  return { top, height, maxHeight };
});
// Seals the tooltip against the history pane's right edge with a hairline tuck
// (VS Code graph-hover style) — deep enough to avoid a floating gap, shallow
// enough to leave the scrollbar, pane padding, and row content visible.
const COMMIT_TOOLTIP_PANE_OVERLAP = 2;
const tooltipStyle = computed(() => {
  const graphRect = graphScrollRef.value?.getBoundingClientRect();
  const layout = commitTooltipVerticalLayout.value;
  if (!graphRect || !layout) return {};
  const viewportWidth = window.innerWidth;
  return {
    left: `${graphRect.right - COMMIT_TOOLTIP_PANE_OVERLAP}px`,
    top: `${layout.top}px`,
    maxWidth: `${Math.max(1, Math.min(384, viewportWidth - (graphRect.right - COMMIT_TOOLTIP_PANE_OVERLAP) - 12))}px`,
    maxHeight: `${layout.maxHeight}px`,
  };
});
const tooltipArrowStyle = computed(() => {
  const tooltip = commitTooltip.value;
  const layout = commitTooltipVerticalLayout.value;
  if (!tooltip || !layout) return {};
  const arrowHalfSize = 6;
  const rowCenter = (tooltip.top + tooltip.bottom) / 2;
  const minOffset = arrowHalfSize;
  const maxOffset = Math.max(arrowHalfSize, layout.height - arrowHalfSize);
  const top = Math.min(Math.max(minOffset, rowCenter - layout.top), maxOffset);
  return { top: `${top}px` };
});
const tooltipDetailsFor = (hash: string) => {
  const details = commitTooltipDetails.value;
  return details?.hash === hash ? details : null;
};
const tooltipSummary = (commit: ProjectGitCommitSummary): CommitTooltipSummary => {
  if (hasUsableGitCommitShortStats(commit.shortStats))
    return {
      state: 'ready',
      fileCount: commit.shortStats.files,
      additions: commit.shortStats.additions,
      deletions: commit.shortStats.deletions,
    };
  const details = tooltipDetailsFor(commit.hash);
  if (!details || details.isLoadingFiles) return { state: 'loading', fileCount: 0, additions: 0, deletions: 0 };
  if (!details.files || details.filesUnavailable)
    return { state: 'unavailable', fileCount: 0, additions: 0, deletions: 0 };
  return details.files.reduce(
    (summary, file) => ({
      state: 'ready' as const,
      fileCount: summary.fileCount + 1,
      additions: summary.additions + file.additions,
      deletions: summary.deletions + file.deletions,
    }),
    { state: 'ready' as const, fileCount: 0, additions: 0, deletions: 0 },
  );
};
const tooltipContentCache = new WeakMap<ProjectGitCommitSummary, CommitTooltipContent>();
const commitAuthorInitials = (author: string) =>
  author
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((name) => Array.from(name)[0] || '')
    .join('')
    .toUpperCase() || '?';
const commitAuthorAvatarClass = (author: string) => {
  const classes = [
    'bg-primary/15 text-primary',
    'bg-secondary/15 text-secondary',
    'bg-status-running/15 text-status-running',
    'bg-status-warning/15 text-status-warning',
  ];
  const index = Array.from(author).reduce((hash, character) => (hash * 31 + character.charCodeAt(0)) >>> 0, 0);
  return classes[index % classes.length];
};
const commitDateTimeFormatter = new Intl.DateTimeFormat(undefined, {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
});
const formatCommitTime = (value?: string) => {
  const date = value ? new Date(value) : null;
  if (!date || Number.isNaN(date.getTime())) return { text: '', title: value || '' };
  const delta = Date.now() - date.getTime();
  const minutes = Math.round(Math.abs(delta) / 60000);
  const text =
    minutes < 1
      ? '刚刚'
      : minutes < 60
        ? `${minutes} 分钟${delta >= 0 ? '前' : '后'}`
        : minutes < 1440
          ? `${Math.round(minutes / 60)} 小时${delta >= 0 ? '前' : '后'}`
          : `${Math.round(minutes / 1440)} 天${delta >= 0 ? '前' : '后'}`;
  return {
    text,
    title: commitDateTimeFormatter.format(date),
  };
};
const unorderedListLinePattern = /^[-*+]\s+/;
const unorderedListItemPattern = /^[-*+]\s+(.+)$/;
const conventionalCommitPrefixPattern =
  '(?:build|chore|ci|docs|feat|fix|perf|refactor|revert|style|test|change)(?:\\([^)]+\\))?!?:\\s+';
const conventionalCommitLinePattern = new RegExp(`^${conventionalCommitPrefixPattern}.+`, 'i');
const conventionalCommitSplitPattern = new RegExp(`\\s+(?=${conventionalCommitPrefixPattern})`, 'gi');
const normalizeCommitText = (value: string) => value.replace(/\s+/g, ' ').trim();
const markdownListItems = (value: string) =>
  value
    .split(/\r?\n/)
    .map((line) => unorderedListItemPattern.exec(line.trim())?.[1]?.trim() || '')
    .filter(Boolean);
const markdownComparableLines = (value: string) =>
  value
    .split(/\r?\n/)
    .map((line) => {
      const trimmed = line.trim();
      return unorderedListItemPattern.exec(trimmed)?.[1]?.trim() || trimmed;
    })
    .filter(Boolean);
const conventionalCommitSegments = (value: string) =>
  value
    .split(conventionalCommitSplitPattern)
    .map((part) => part.trim())
    .filter((part) => conventionalCommitLinePattern.test(part));
const commitTooltipUsesFullMarkdown = (commit: ProjectGitCommitSummary) => {
  const message = commit.message.trim();
  const source = (commit.body || message).trim();
  const firstContentLine =
    source
      .split(/\r?\n/)
      .find((line) => line.trim())
      ?.trim() || '';
  return unorderedListLinePattern.test(message) && unorderedListLinePattern.test(firstContentLine);
};
const tooltipBody = (commit: ProjectGitCommitSummary, usesFullMarkdown = commitTooltipUsesFullMarkdown(commit)) => {
  if (usesFullMarkdown) return (commit.body || commit.message).trim();

  const body = (commit.body || '').trim();
  const message = commit.message.trim();
  if (!body || body === message) return '';

  const lines = body.split(/\r?\n/);
  const firstLine = lines[0]?.trim() || '';
  if (firstLine && (firstLine === message || message.startsWith(firstLine) || firstLine.startsWith(message))) {
    return lines.slice(1).join('\n').trim();
  }
  return body;
};
const tooltipTitle = (
  commit: ProjectGitCommitSummary,
  body = tooltipBody(commit),
  usesFullMarkdown = commitTooltipUsesFullMarkdown(commit),
) => {
  if (usesFullMarkdown) return '';

  const message = commit.message.trim();
  const bodyItems = markdownListItems(body).map(normalizeCommitText);
  const messageParts = message
    .split(/\s+-\s+/)
    .map((part) => part.trim())
    .filter(Boolean);
  if (messageParts.length > bodyItems.length && bodyItems.length > 0) {
    const tailParts = messageParts.slice(-bodyItems.length).map(normalizeCommitText);
    if (bodyItems.every((item, index) => item === tailParts[index])) {
      return messageParts.slice(0, -bodyItems.length).join(' - ');
    }
  }

  const bodyConventionalLines = markdownComparableLines(body)
    .filter((line) => conventionalCommitLinePattern.test(line))
    .map(normalizeCommitText);
  const messageConventionalSegments = conventionalCommitSegments(message).map(normalizeCommitText);
  if (messageConventionalSegments.length > bodyConventionalLines.length && bodyConventionalLines.length > 0) {
    const tailSegments = messageConventionalSegments.slice(-bodyConventionalLines.length);
    if (bodyConventionalLines.every((line, index) => line === tailSegments[index])) {
      return messageConventionalSegments.slice(0, -bodyConventionalLines.length).join(' ');
    }
  }

  return message;
};
const commitTooltipContent = computed(() => {
  const commit = commitTooltip.value?.commit;
  if (!commit) return null;

  let content = tooltipContentCache.get(commit);
  if (!content) {
    const usesFullMarkdown = commitTooltipUsesFullMarkdown(commit);
    const body = tooltipBody(commit, usesFullMarkdown);
    content = {
      title: tooltipTitle(commit, body, usesFullMarkdown),
      body,
      renderedBody: body ? renderMarkdown(body) : '',
      authorInitials: commitAuthorInitials(commit.author),
      authorAvatarClass: commitAuthorAvatarClass(commit.author),
    };
    tooltipContentCache.set(commit, content);
  }

  return { commit, ...content, time: formatCommitTime(commit.date) };
});
const commitTooltipDetailsForActiveCommit = computed(() => {
  const commit = commitTooltip.value?.commit;
  return commit ? tooltipDetailsFor(commit.hash) : null;
});
const commitTooltipSummaryForActiveCommit = computed<CommitTooltipSummary>(() => {
  const commit = commitTooltip.value?.commit;
  return commit ? tooltipSummary(commit) : { state: 'loading', fileCount: 0, additions: 0, deletions: 0 };
});
const commitTooltipRefs = computed(() => {
  const commit = commitTooltip.value?.commit;
  return commit ? refPresentations(commit) : [];
});

const commitGitHubUrl = computed(() => {
  const commit = commitTooltip.value?.commit;
  return commit ? getGitHubCommitUrl(snapshot.value?.remotes || [], commit.hash) : undefined;
});

const openCommitOnGitHub = async () => {
  const url = commitGitHubUrl.value;
  if (url) await getProjectBridge().openPath(url);
};

const loadCommitTooltipDetails = (commit: ProjectGitCommitSummary) => {
  const repositoryContext = context.value;
  if (
    !repositoryContext ||
    (commitTooltipDetails.value?.hash === commit.hash &&
      commitTooltipDetails.value.contextKey === repositoryContext.contextKey &&
      commitTooltipDetails.value.isLoadingAvatar)
  )
    return;
  const requestGeneration = ++commitTooltipDetailsRequestGeneration;
  const contextGeneration = commitTooltipDetailsContextGeneration;
  const contextKey = repositoryContext.contextKey;
  const hasPreloadedStats = hasUsableGitCommitShortStats(commit.shortStats);
  const previousAvatar = commitTooltipDetails.value?.hash === commit.hash &&
    commitTooltipDetails.value.contextKey === contextKey ? commitTooltipDetails.value.avatarUrl : null;
  commitTooltipDetails.value = {
    hash: commit.hash,
    files: null,
    isLoadingFiles: !hasPreloadedStats,
    filesUnavailable: hasPreloadedStats,
    avatarUrl: previousAvatar,
    isLoadingAvatar: true,
    requestGeneration,
    contextGeneration,
    contextKey,
  };
  const details = loadGitCommitTooltipSessionDetails(contextKey, commit.hash, {
    preloadedShortStats: commit.shortStats,
    loadFiles: hasPreloadedStats
      ? undefined
      : () => store.readGitCommitFiles(props.projectId, commit.hash, props.repositoryTarget, commit.stash),
    loadAvatar: () => store.readGitCommitAuthorAvatar(props.projectId, commit.hash, props.repositoryTarget),
  });
  void details.files.then((result) => {
    const state = commitTooltipDetails.value;
    if (
      !state ||
      state.hash !== commit.hash ||
      state.requestGeneration !== requestGeneration ||
      state.contextGeneration !== contextGeneration ||
      state.contextKey !== contextKey
    )
      return;
    commitTooltipDetails.value = {
      ...state,
      files: result.files,
      isLoadingFiles: false,
      filesUnavailable: result.unavailable,
    };
  });
  void details.avatar.then((result) => {
    const state = commitTooltipDetails.value;
    if (
      !state ||
      state.hash !== commit.hash ||
      state.requestGeneration !== requestGeneration ||
      state.contextGeneration !== contextGeneration ||
      state.contextKey !== contextKey
    )
      return;
    commitTooltipDetails.value = { ...state, avatarUrl: result.avatarUrl, isLoadingAvatar: false };
  });
};
const markCommitAvatarUnavailable = (hash: string) => {
  const state = commitTooltipDetails.value;
  if (!state || state.hash !== hash) return;
  markGitCommitTooltipSessionAvatarUnavailable(state.contextKey, hash);
  commitTooltipDetails.value = { ...state, avatarUrl: null, isLoadingAvatar: false };
};
const measureCommitTooltip = () => {
  const tooltip = commitTooltipRef.value;
  if (!tooltip) return;
  commitTooltipHeight.value = Math.ceil(tooltip.getBoundingClientRect().height);
};
const scheduleCommitTooltipLayout = () => {
  if (commitTooltipLayoutScheduled || !commitTooltip.value) return;
  commitTooltipLayoutScheduled = true;
  commitTooltipReady.value = false;
  void nextTick(() => {
    commitTooltipLayoutScheduled = false;
    if (!commitTooltip.value || !commitTooltipRef.value) return;
    measureCommitTooltip();
    commitTooltipReady.value = true;
  });
};
const handleCommitTooltipResize = () => {
  const tooltip = commitTooltipRef.value;
  if (!tooltip || Math.ceil(tooltip.getBoundingClientRect().height) === commitTooltipHeight.value) return;
  scheduleCommitTooltipLayout();
};
const clearCommitTooltipLayout = () => {
  commitTooltipReady.value = false;
  commitTooltipHeight.value = 0;
};
const createCommitTooltip = (commit: ProjectGitCommitSummary, trigger: HTMLElement): CommitTooltipState => {
  const rect = trigger.getBoundingClientRect();
  return { commit, top: rect.top, bottom: rect.bottom };
};
const cancelCommitTooltipClose = () => {
  window.clearTimeout(commitTooltipCloseTimer);
  commitTooltipCloseTimer = undefined;
};
const hideCommitTooltip = () => {
  window.clearTimeout(commitTooltipOpenTimer);
  window.clearTimeout(commitTooltipCloseTimer);
  commitTooltipOpenTimer = undefined;
  commitTooltipCloseTimer = undefined;
  pendingCommitTooltip.value = null;
  commitTooltip.value = null;
  clearCommitTooltipLayout();
};
const showCommitTooltip = (event: MouseEvent, commit: ProjectGitCommitSummary) => {
  window.clearTimeout(commitTooltipOpenTimer);
  commitTooltipOpenTimer = undefined;
  cancelCommitTooltipClose();
  const trigger = event.currentTarget as HTMLElement;
  if (commitTooltip.value) {
    commitTooltip.value = createCommitTooltip(commit, trigger);
    loadCommitTooltipDetails(commit);
    scheduleCommitTooltipLayout();
    return;
  }
  pendingCommitTooltip.value = { commit, trigger };
  window.clearTimeout(commitTooltipOpenTimer);
  commitTooltipOpenTimer = window.setTimeout(() => {
    const pendingTooltip = pendingCommitTooltip.value;
    pendingCommitTooltip.value = null;
    commitTooltipOpenTimer = undefined;
    if (!pendingTooltip || !pendingTooltip.trigger.isConnected) return;
    commitTooltip.value = createCommitTooltip(pendingTooltip.commit, pendingTooltip.trigger);
    loadCommitTooltipDetails(pendingTooltip.commit);
    scheduleCommitTooltipLayout();
  }, 450);
};
const scheduleCommitTooltipClose = () => {
  window.clearTimeout(commitTooltipOpenTimer);
  commitTooltipOpenTimer = undefined;
  window.clearTimeout(commitTooltipCloseTimer);
  commitTooltipCloseTimer = window.setTimeout(() => {
    pendingCommitTooltip.value = null;
    commitTooltip.value = null;
    clearCommitTooltipLayout();
    commitTooltipCloseTimer = undefined;
  }, 180);
};

const report = (state: GitFeedbackState, message: string) => emit('feedback', state, message);
const runAction = async <T extends ProjectGitActionResult | null>(name: string, operation: () => Promise<T>) => {
  if (isInteractionDisabled.value) return null;
  activeAction.value = name;
  report('loading', t.value.common.processing);
  try {
    await waitForVisualFeedback();
    const result = await operation();
    report(result?.ok ? 'success' : 'error', result?.message || t.value.common.error);
    return result;
  } catch (error) {
    report('error', error instanceof Error ? error.message : 'Git 操作失败。');
    return null;
  } finally {
    activeAction.value = '';
  }
};
const requestConfirmation = (dialog: AppActionDialog) => {
  confirmationDialog.value = dialog;
};
const closeConfirmationDialog = () => {
  if (!confirmationBusy.value) confirmationDialog.value = null;
};
const confirmAction = async () => {
  const dialog = confirmationDialog.value;
  if (!dialog || dialog.primaryDisabled || confirmationBusy.value) return;
  confirmationBusy.value = true;
  confirmationDialog.value = null;
  try {
    await dialog.onConfirm();
  } finally {
    confirmationBusy.value = false;
  }
};
const checkoutCommit = async (commit: ProjectGitCommitSummary, force = false) => {
  if (!canCheckoutDetachedCommit(commit) || isInteractionDisabled.value) return;
  closeCommitContextMenu(false);
  const result = await runAction(`checkout:${commit.hash}`, () =>
    store.checkoutGitCommit(props.projectId, commit.hash, { detach: true, force }, props.repositoryTarget),
  );
  if (!result) return;
  if (!result.ok && !force && result.blockReason === 'dirty-worktree') {
    requestConfirmation({
      icon: 'trash',
      title: '强制切换到提交',
      message: `当前工作区存在未提交变更。继续切换到 ${commit.hash} 会丢弃这些本地变更。`,
      confirmLabel: '强制切换',
      cancelLabel: t.value.common.cancel,
      onConfirm: () => checkoutCommit(commit, true),
    });
    return;
  }
  report(result.ok ? 'success' : 'error', result.message);
  if (result.ok) clearCommitSelection();
};
const gitHistoryActionFailureGuidance =
  '操作未完成。你可以使用专业 Git 工具检查或重试；也可以先在设置中配置外部应用，直接通过插件打开外部 Git 工具。';
const showGitHistoryActionFailure = (action: GitHistoryAction, result: ProjectGitActionResult) => {
  requestConfirmation({
    tone: 'warning',
    title: action === 'cherry-pick' ? 'Cherry-pick 未完成' : 'Revert 未完成',
    message: gitHistoryActionFailureGuidance,
    detail: result.message,
    confirmLabel: '关闭',
    onConfirm: () => undefined,
  });
};
const requestGitHistoryAction = (action: GitHistoryAction, commit: ProjectGitCommitSummary) => {
  if (isInteractionDisabled.value || gitHistoryActionUnavailableReason(action, commit)) return;
  closeCommitContextMenu(false);
  const commitLabel = `${shortCommitHash(commit.hash)} · ${commit.message || '（无标题）'}`;
  requestConfirmation({
    tone: 'warning',
    icon: action === 'revert' ? 'undo' : 'alert',
    title: action === 'cherry-pick' ? 'Cherry-pick' : 'Revert',
    message:
      action === 'cherry-pick'
        ? `将 ${commitLabel} 应用到当前分支，并创建一个新提交。`
        : `将创建一个新的反向提交以回退 ${commitLabel} 的影响。`,
    detail: commitLabel,
    confirmLabel: action === 'cherry-pick' ? 'Cherry-pick' : 'Revert',
    cancelLabel: t.value.common.cancel,
    onConfirm: async () => {
      const result = await runAction(`${action}:${commit.hash}`, () =>
        action === 'cherry-pick'
          ? store.cherryPickGitCommit(props.projectId, commit.hash, props.repositoryTarget)
          : store.revertGitCommit(props.projectId, commit.hash, props.repositoryTarget),
      );
      if (!result) return;
      if (!result.ok) {
        showGitHistoryActionFailure(action, result);
        return;
      }
      report('success', result.message);
      clearCommitSelection();
    },
  });
};
const requestIntegration = async (kind: ProjectGitIntegrationKind, targetRef: string, targetLabel: string) => {
  if (isInteractionDisabled.value || integrationUnavailableReason.value) return;
  closeCommitContextMenu(false);
  const contextKey = context.value?.contextKey;
  const repositoryTarget = props.repositoryTarget;
  const branch = snapshot.value?.branch || '';
  let plan: ProjectGitIntegrationPlan | undefined;
  requestConfirmation({
    tone: 'warning',
    title: kind === 'merge' ? '合并到当前分支' : '变基当前分支',
    message: kind === 'merge'
      ? '优先快进，否则创建合并提交。'
      : '将改写当前分支历史；已推送的提交可能需要带租约强制推送。',
    detail: `当前分支：${branch}\n目标：${targetLabel}`,
    confirmLabel: kind === 'merge' ? '开始合并' : '开始变基',
    cancelLabel: t.value.common.cancel,
    primaryDisabled: true,
    integrationCheck: { state: 'checking', message: '正在检查仓库…' },
    onConfirm: async () => {
      if (!plan || context.value?.contextKey !== contextKey) return;
      const confirmedPlan = plan;
      const result = await runAction(`integrate:${kind}`, () =>
        store.integrateGitCommit(props.projectId, confirmedPlan, repositoryTarget),
      );
      if (result?.ok) clearCommitSelection();
    },
  });
  const dialog = confirmationDialog.value!;
  const isCurrent = () => confirmationDialog.value === dialog && context.value?.contextKey === contextKey;
  await waitForVisualFeedback();
  if (!isCurrent()) return;
  try {
    const preview = await store.prepareGitIntegration(props.projectId, kind, targetRef, targetLabel, repositoryTarget);
    if (!isCurrent()) return;
    if (!preview?.ok || !preview.plan) {
      dialog.integrationCheck = { state: 'unknown', message: preview?.message || '当前仓库不可用。' };
      return;
    }
    plan = preview.plan;
    dialog.detail = `当前分支：${plan.branch}\n目标：${plan.targetLabel}\n目标提交：${shortCommitHash(plan.targetHash)}`;
    if (kind === 'rebase' && plan.hasMergeCommits) {
      dialog.message += '\n合并结构将展开，冲突可能需重新解决。';
    }
    dialog.primaryDisabled = false;
    dialog.integrationCheck = { state: 'checking', message: '正在预测冲突…' };
    const prediction = await store.predictGitIntegrationConflicts(props.projectId, plan, repositoryTarget);
    if (isCurrent()) {
      dialog.integrationCheck = prediction || { state: 'unknown', message: '当前仓库不可用，无法预测冲突。' };
    }
  } catch (error) {
    if (isCurrent()) {
      dialog.integrationCheck = { state: 'unknown', message: error instanceof Error ? error.message : 'Git 检查失败。' };
    }
  }
};
const integrationMenuItems = (
  targetRef: string,
  targetLabel: string,
  kinds: ProjectGitIntegrationKind[] = ['merge', 'rebase'],
  isBranch = false,
): UiContextMenuItem[] =>
  kinds.map((kind) => ({
    type: 'item',
    key: `integrate:${kind}`,
    label: kind === 'merge'
      ? isBranch ? `合并 ${targetLabel} 到当前分支` : '合并此提交到当前分支'
      : '将当前分支变基到此提交',
    icon: kind === 'merge' ? GitMerge : GitPullRequestArrow,
    disabled: isInteractionDisabled.value || Boolean(integrationUnavailableReason.value),
    title: integrationUnavailableReason.value || (kind === 'merge' ? `保留分支历史并合并 ${targetLabel}` : `将当前分支提交重放到 ${targetLabel}`),
    onSelect: () => requestIntegration(kind, targetRef, targetLabel),
  }));
const requestStartAmend = () => {
  if (isInteractionDisabled.value || props.amendModeActive) return;
  closeMoreMenu(false);
  emit('start-amend');
};
const requestCancelAmend = () => {
  closeMoreMenu(false);
  emit('cancel-amend');
};
const executeUndoLastCommit = async (allowMerge = false) => {
  const result = await runAction('undo-last-commit', () =>
    store.undoLastGitCommit(props.projectId, { allowMerge }, props.repositoryTarget),
  );
  if (!result) return;
  if (!result.ok && result.blockReason === 'merge-commit' && !allowMerge) {
    requestConfirmation({
      tone: 'danger',
      icon: 'undo',
      title: '按第一父提交撤销 merge commit',
      message: '上次提交是 merge commit。继续会按第一父提交移除该提交，并保留文件改动。',
      detail: headCommit.value?.message || '',
      confirmLabel: '按第一父提交撤销',
      cancelLabel: t.value.common.cancel,
      onConfirm: () => executeUndoLastCommit(true),
    });
    return;
  }
  report(result.ok ? 'success' : 'error', result.message);
  if (result.ok) {
    clearCommitSelection();
    emit('undo-completed', typeof result.commitMessage === 'string' ? result.commitMessage : undefined);
  }
};
const requestUndoLastCommit = () => {
  if (isInteractionDisabled.value || headActionUnavailableReason.value) return;
  closeMoreMenu(false);
  requestConfirmation({
    tone: 'danger',
    icon: 'undo',
    title: '撤销上次提交',
    message: '此操作将恢复上个提交的暂存和提交信息，不创建反向提交',
    detail: headCommit.value?.message || '',
    confirmLabel: '撤销',
    cancelLabel: t.value.common.cancel,
    onConfirm: () => executeUndoLastCommit(),
  });
};
const checkoutRemoteBranch = async (branchName: string, force = false) => {
  if (isInteractionDisabled.value) return;
  closeCommitContextMenu(false);
  const result = await runAction(`remote-checkout:${branchName}`, () =>
    store.checkoutGitRemoteBranch(props.projectId, branchName, { force }, props.repositoryTarget),
  );
  if (!result) return;
  if (!result.ok && !force && result.blockReason === 'dirty-worktree') {
    requestConfirmation({
      icon: 'trash',
      title: '强制检出远程分支',
      message: `当前工作区存在未提交变更。继续检出 ${branchName} 会丢弃这些本地变更。`,
      confirmLabel: '强制检出',
      cancelLabel: t.value.common.cancel,
      onConfirm: () => checkoutRemoteBranch(branchName, true),
    });
    return;
  }
  report(result.ok ? 'success' : 'error', result.message);
};
const checkoutLocalBranch = async (branchName: string) => {
  if (isInteractionDisabled.value) return;
  closeCommitContextMenu(false);
  const result = await runAction(`branch:${branchName}`, () =>
    store.switchGitBranch(props.projectId, branchName, {}, props.repositoryTarget),
  );
  if (!result) return;
  if (!result.ok && result.blockReason === 'dirty-worktree') {
    requestConfirmation({
      icon: 'trash',
      title: '强制切换分支',
      message: `当前工作区存在未提交变更。强制切换到 ${branchName} 会丢弃这些本地变更。`,
      confirmLabel: '强制切换',
      cancelLabel: t.value.common.cancel,
      onConfirm: async () => {
        const forced = await runAction(`branch:${branchName}`, () =>
          store.switchGitBranch(props.projectId, branchName, { force: true }, props.repositoryTarget),
        );
        if (forced) report(forced.ok ? 'success' : 'error', forced.message);
      },
    });
    return;
  }
  report(result.ok ? 'success' : 'error', result.message);
};
const deleteBranch = async (branchName: string, force = false) => {
  const result = await runAction(`delete-branch:${branchName}`, () =>
    store.deleteGitBranch(props.projectId, branchName, { force }, props.repositoryTarget),
  );
  if (!result) return;
  if (!result.ok && !force && result.blockReason === 'unmerged-branch') {
    requestConfirmation({
      icon: 'trash',
      title: '强制删除未合并分支',
      message: `分支 ${branchName} 包含尚未合并的提交。`,
      confirmLabel: '强制删除',
      cancelLabel: t.value.common.cancel,
      onConfirm: () => deleteBranch(branchName, true),
    });
    return;
  }
  report(result.ok ? 'success' : 'error', result.message);
};
const deleteTag = async (tagName: string) => {
  const result = await runAction(`delete-tag:${tagName}`, () =>
    store.deleteGitTag(props.projectId, tagName, props.repositoryTarget),
  );
  if (result) report(result.ok ? 'success' : 'error', result.message);
};
const executePushTag = async (tagName: string, remoteName: string) => {
  if (!remoteName || isInteractionDisabled.value) return;
  closeCommitContextMenu(false);
  const result = await runAction(`push-tag:${remoteName}:${tagName}`, () =>
    store.pushGitTag(props.projectId, tagName, remoteName, props.repositoryTarget),
  );
  if (result) report(result.ok ? 'success' : 'error', result.message);
};
const requestPushTag = (tagName: string, remoteName: string) => {
  if (!tagName || !remoteName || isInteractionDisabled.value) return;
  closeCommitContextMenu();
  requestConfirmation({
    tone: 'warning',
    title: '推送 Git 标签',
    message: `将标签 ${tagName} 推送到 ${remoteName}。`,
    detail: `refs/tags/${tagName}`,
    confirmLabel: '推送标签',
    cancelLabel: t.value.common.cancel,
    onConfirm: () => executePushTag(tagName, remoteName),
  });
};
const copyTagRef = async (name: string) => {
  try {
    await navigator.clipboard.writeText(name);
    copiedText.value = name;
    window.clearTimeout(copiedTimer.value);
    copiedTimer.value = window.setTimeout(() => (copiedText.value = ''), 1200);
    report('success', `已复制标签名：${name}`);
  } catch {
    report('error', '复制标签名失败。');
  }
};
const closeTagInfoDialog = () => {
  tagInfoRequestGeneration += 1;
  tagInfoDialog.value = null;
};
const openTagInfo = async (tagName: string) => {
  if (!tagName || isInteractionDisabled.value) return;
  closeCommitContextMenu(false);
  const requestGeneration = ++tagInfoRequestGeneration;
  tagInfoDialog.value = { tagName, info: null, isLoading: true, error: '' };
  let info: ProjectGitTagInfo | null = null;
  try {
    info = await store.readGitTagInfo(props.projectId, tagName, props.repositoryTarget);
  } catch {
    if (requestGeneration === tagInfoRequestGeneration) {
      tagInfoDialog.value = { tagName, info: null, isLoading: false, error: '无法读取标签信息。' };
    }
    return;
  }
  if (requestGeneration !== tagInfoRequestGeneration) return;
  tagInfoDialog.value = info
    ? { tagName, info, isLoading: false, error: '' }
    : { tagName, info: null, isLoading: false, error: '无法读取标签信息。' };
};
const executeStashAction = async (action: 'apply' | 'pop' | 'drop', commit: ProjectGitCommitSummary) => {
  const stashRef = commitStashRef(commit);
  if (!stashRef || isInteractionDisabled.value) return null;
  closeCommitContextMenu(false);
  const result = await runAction(`stash:${action}:${stashRef}`, () => {
    if (action === 'apply') return store.applyGitStash(props.projectId, stashRef, props.repositoryTarget);
    if (action === 'pop') return store.popGitStash(props.projectId, stashRef, props.repositoryTarget);
    return store.dropGitStash(props.projectId, stashRef, props.repositoryTarget);
  });
  if (result) report(result.ok ? 'success' : 'error', result.message);
  return result;
};
const requestDeleteBranch = (branch: CommitBranchRef) => {
  if (branch.kind !== 'local' || branch.current || isInteractionDisabled.value) return;
  closeCommitContextMenu();
  requestConfirmation({
    icon: 'trash',
    title: '删除本地分支',
    message: `先使用 Git 安全删除分支 ${branch.name}。未合并分支不会被删除。`,
    confirmLabel: '安全删除',
    cancelLabel: t.value.common.cancel,
    onConfirm: () => deleteBranch(branch.name),
  });
};
const requestDeleteTag = (tagName: string) => {
  if (isInteractionDisabled.value) return;
  closeCommitContextMenu();
  requestConfirmation({
    icon: 'trash',
    title: '删除标签',
    message: `将删除标签 ${tagName}。此操作不会删除提交，但可能影响依赖该标签的发布或引用。`,
    confirmLabel: '删除标签',
    cancelLabel: t.value.common.cancel,
    onConfirm: () => deleteTag(tagName),
  });
};
const requestDropStash = (commit: ProjectGitCommitSummary) => {
  const stashRef = commitStashRef(commit);
  if (!stashRef || isInteractionDisabled.value) return;
  closeCommitContextMenu();
  requestConfirmation({
    icon: 'trash',
    title: t.value.git.stashDropTitle,
    message: t.value.git.stashDropMessage,
    detail: stashRef,
    confirmLabel: t.value.git.stashDrop,
    cancelLabel: t.value.common.cancel,
    onConfirm: async (): Promise<void> => {
      await executeStashAction('drop', commit);
    },
  });
};
const refDialogTitle = computed(() => {
  const mode = refDialog.value?.mode;
  if (mode === 'create-tag') return '新建标签';
  if (mode === 'rename-branch') return '重命名分支';
  return '新建分支';
});
const openRefDialog = async (mode: RefDialogMode, commit: ProjectGitCommitSummary, sourceBranch?: string) => {
  refDialog.value = { mode, commit, sourceBranch };
  refDialogName.value = sourceBranch || '';
  refDialogMessage.value = '';
  refDialogCheckout.value = false;
  refDialogAnnotated.value = false;
  refDialogError.value = '';
  closeCommitContextMenu(false);
  await nextTick();
  refDialogInputRef.value?.focus();
};
const closeRefDialog = () => {
  if (!localWriteRunning.value) {
    refDialog.value = null;
    refDialogError.value = '';
  }
};
const submitRefDialog = async () => {
  const dialog = refDialog.value;
  const name = refDialogName.value.trim();
  if (!dialog || !name) {
    refDialogError.value = dialog?.mode === 'create-tag' ? '请输入标签名称。' : '请输入分支名称。';
    return;
  }
  if (dialog.mode === 'create-tag' && refDialogAnnotated.value && !refDialogMessage.value.trim()) {
    refDialogError.value = '请输入附注标签说明。';
    return;
  }
  let result: ProjectGitActionResult | null = null;
  if (dialog.mode === 'create-branch')
    result = await runAction(`create-branch:${name}`, () =>
      store.createGitBranch(
        props.projectId,
        name,
        dialog.commit.hash,
        { checkout: refDialogCheckout.value },
        props.repositoryTarget,
      ),
    );
  else if (dialog.mode === 'create-tag')
    result = await runAction(`create-tag:${name}`, () =>
      store.createGitTag(
        props.projectId,
        name,
        dialog.commit.hash,
        { annotated: refDialogAnnotated.value, message: refDialogMessage.value.trim() },
        props.repositoryTarget,
      ),
    );
  else
    result = await runAction(`rename-branch:${name}`, () =>
      store.renameGitBranch(props.projectId, dialog.sourceBranch || '', name, props.repositoryTarget),
    );
  if (!result) return;
  if (
    !result.ok &&
    result.blockReason === 'dirty-worktree' &&
    dialog.mode === 'create-branch' &&
    refDialogCheckout.value
  ) {
    requestConfirmation({
      icon: 'trash',
      title: '创建并强制切换分支',
      message: `当前工作区存在未提交变更。继续创建并切换到 ${name} 会丢弃这些本地变更。`,
      confirmLabel: '创建并强制切换',
      cancelLabel: t.value.common.cancel,
      onConfirm: async () => {
        const forced = await runAction(`create-branch:${name}`, () =>
          store.createGitBranch(
            props.projectId,
            name,
            dialog.commit.hash,
            { checkout: true, force: true },
            props.repositoryTarget,
          ),
        );
        if (forced) report(forced.ok ? 'success' : 'error', forced.message);
      },
    });
    refDialog.value = null;
    return;
  }
  report(result.ok ? 'success' : 'error', result.message);
  if (result.ok) closeRefDialog();
  else refDialogError.value = result.message;
};

const commitContextMenuAnchor = computed(() =>
  commitContextMenu.value ? { x: commitContextMenu.value.x, y: commitContextMenu.value.y } : null,
);
const commitContextMenuItems = computed<UiContextMenuItem[]>(() => {
  const state = commitContextMenu.value;
  if (!state) return [];
  const commit = state.commit;
  const branches = commitBranchRefs(commit);
  const targetBranch = branches.find((branch) => branch.kind === 'local')
    || branches.find((branch) => !/\/HEAD$/i.test(branch.name));
  const integrationTargetLabel = targetBranch?.name
    || `${shortCommitHash(commit.hash)} · ${commit.message || '（无标题）'}`;
  const items: UiContextMenuItem[] = [
    {
      type: 'item',
      key: 'create-branch',
      label: '新建分支',
      icon: GitBranch,
      disabled: isInteractionDisabled.value,
      onSelect: () => openRefDialog('create-branch', commit),
    },
    {
      type: 'item',
      key: 'create-tag',
      label: '新建标签',
      icon: Tag,
      disabled: isInteractionDisabled.value,
      onSelect: () => openRefDialog('create-tag', commit),
    },
    { type: 'separator' },
    {
      type: 'item',
      key: 'cherry-pick',
      label: 'Cherry-pick',
      icon: GitCommitHorizontal,
      disabled: isInteractionDisabled.value || Boolean(gitHistoryActionUnavailableReason('cherry-pick', commit)),
      title: gitHistoryActionUnavailableReason('cherry-pick', commit) || '将该提交应用到当前分支',
      onSelect: () => requestGitHistoryAction('cherry-pick', commit),
    },
    {
      type: 'item',
      key: 'revert',
      label: 'Revert',
      icon: Undo,
      disabled: isInteractionDisabled.value || Boolean(gitHistoryActionUnavailableReason('revert', commit)),
      title: gitHistoryActionUnavailableReason('revert', commit) || '创建反向提交以回退该提交',
      onSelect: () => requestGitHistoryAction('revert', commit),
    },
    {
      type: 'item',
      key: 'checkout-detached',
      label: '切换（分离 HEAD）',
      icon: GitCommitHorizontal,
      disabled: isInteractionDisabled.value || !canCheckoutDetachedCommit(commit),
      onSelect: () => checkoutCommit(commit),
    },
  ];
  if (!isGitStashCommit(commit)) {
    items.splice(3, 0, ...integrationMenuItems(commit.hash, integrationTargetLabel));
  }
  if (commitStashRef(commit)) {
    items.push(
      { type: 'separator' },
      {
        type: 'item',
        key: 'stash-apply',
        label: t.value.git.stashApply,
        icon: Archive,
        disabled: isInteractionDisabled.value,
        onSelect: () => executeStashAction('apply', commit),
      },
      {
        type: 'item',
        key: 'stash-pop',
        label: t.value.git.stashPop,
        icon: Undo,
        disabled: isInteractionDisabled.value,
        onSelect: () => executeStashAction('pop', commit),
      },
      {
        type: 'item',
        key: 'stash-drop',
        label: t.value.git.stashDrop,
        icon: Trash2,
        danger: true,
        disabled: isInteractionDisabled.value,
        onSelect: () => requestDropStash(commit),
      },
    );
  }
  const tags = commitTagRefs(commit);
  if (branches.length || tags.length) items.push({ type: 'separator' });
  for (const branch of branches) {
    items.push({
      type: 'item',
      key: `branch:${branch.kind}:${branch.name}`,
      label: branch.name,
      icon: branch.kind === 'remote' ? Cloud : GitBranch,
      checked: branch.current,
      meta: {
        text: branch.name,
        title: copyLabel(branch.name),
        onActivate: () => void copyBranchRef(branch.name),
      },
      submenu: { label: `${branch.name} 操作`, items: branchSubmenuItems(branch) },
    });
  }
  for (const tag of tags) {
    items.push({
      type: 'item',
      key: `tag:${tag.name}`,
      label: tag.name,
      icon: Tag,
      iconClass: 'text-tertiary',
      meta: {
        text: tag.name,
        title: copyLabel(tag.name),
        onActivate: () => void copyTagRef(tag.name),
      },
      submenu: { label: `${tag.name} 操作`, items: tagSubmenuItems(tag) },
    });
  }
  return items;
});

const branchSubmenuItems = (branch: CommitBranchRef): UiContextMenuItem[] => {
  const items: UiContextMenuItem[] = [
    {
      type: 'item',
      key: 'checkout-branch',
      label: branch.kind === 'local' ? '切换到分支' : '检出为 tracking 分支',
      icon: branch.kind === 'local' ? GitBranch : CloudDownload,
      disabled: isInteractionDisabled.value || branch.current,
      onSelect: () => (branch.kind === 'local' ? checkoutLocalBranch(branch.name) : checkoutRemoteBranch(branch.name)),
    },
  ];
  if (!branch.current) {
    items.push(
      { type: 'separator' },
      ...integrationMenuItems(
        `refs/${branch.kind === 'local' ? 'heads' : 'remotes'}/${branch.name}`,
        branch.name,
        ['merge'],
        true,
      ),
    );
  }
  if (branch.kind === 'local') {
    items.push(
      { type: 'separator' },
      {
        type: 'item',
        key: 'rename-branch',
        label: '重命名分支',
        icon: Pencil,
        disabled: isInteractionDisabled.value,
        onSelect: () => {
          const commit = commitContextMenu.value?.commit;
          if (commit) openRefDialog('rename-branch', commit, branch.name);
        },
      },
      {
        type: 'item',
        key: 'delete-branch',
        label: '删除分支',
        icon: Trash2,
        danger: true,
        disabled: isInteractionDisabled.value || branch.current,
        title: branch.current ? '不能删除当前检出的分支' : '先执行安全删除',
        onSelect: () => requestDeleteBranch(branch),
      },
    );
  }
  return items;
};

const tagSubmenuItems = (tag: CommitTagRef): UiContextMenuItem[] => {
  const items: UiContextMenuItem[] = [
    {
      type: 'item',
      key: 'view-tag',
      label: '查看标签',
      icon: List,
      disabled: isInteractionDisabled.value,
      onSelect: () => openTagInfo(tag.name),
    },
  ];
  if (tagPushRemotes.value.length) {
    for (const remote of tagPushRemotes.value) {
      items.push({
        type: 'item',
        key: `push-tag:${remote.name}`,
        label: tagPushRemotes.value.length === 1 ? '推送标签' : `推送到 ${remote.name}`,
        icon: Cloud,
        disabled: isInteractionDisabled.value,
        title: `推送到 ${remote.name}`,
        onSelect: () => requestPushTag(tag.name, remote.name),
      });
    }
  } else {
    items.push({
      type: 'item',
      key: 'push-tag',
      label: '推送标签',
      icon: Cloud,
      disabled: true,
      title: '当前没有可用的推送 remote',
    });
  }
  items.push(
    { type: 'separator' },
    {
      type: 'item',
      key: 'copy-tag-name',
      label: '复制标签名',
      icon: Copy,
      disabled: isInteractionDisabled.value,
      onSelect: () => void copyTagRef(tag.name),
    },
    {
      type: 'item',
      key: 'delete-tag',
      label: '删除标签',
      icon: Trash2,
      danger: true,
      disabled: isInteractionDisabled.value,
      onSelect: () => requestDeleteTag(tag.name),
    },
  );
  return items;
};

const openCommitContextMenu = (event: MouseEvent, commit: ProjectGitCommitSummary) => {
  hideCommitTooltip();
  const row = event.currentTarget as HTMLElement;
  const eventTarget = event.target instanceof Element ? event.target.closest<HTMLElement>('button, [tabindex]') : null;
  commitMenuOpener.value =
    document.activeElement instanceof HTMLElement && document.activeElement !== document.body
      ? document.activeElement
      : eventTarget || row;
  const rowRect = row.getBoundingClientRect();
  commitContextMenu.value = {
    commit,
    x: event.clientX || rowRect.left + graphRowPaddingX,
    y: event.clientY || rowRect.bottom,
  };
};

const closeCommitContextMenu = (restoreFocus = true) => {
  const opener = commitMenuOpener.value;
  commitMenuOpener.value = null;
  commitContextMenu.value = null;
  if (restoreFocus) void nextTick(() => opener?.isConnected && opener.focus());
};

const handleCommitRowClick = (event: MouseEvent, hash: string) => {
  if (event.ctrlKey || event.metaKey) toggleCommitSelection(hash);
  else void toggleCommitFiles(hash);
};

const handleCommitContextMenuClosed = ({ reason }: { reason: string }) => {
  if (!commitContextMenu.value) return;
  if (reason === 'escape') {
    closeCommitContextMenu();
    return;
  }
  commitMenuOpener.value = null;
  commitContextMenu.value = null;
};
const copyText = async (value: string) => {
  try {
    await navigator.clipboard.writeText(value);
    copiedText.value = value;
    window.clearTimeout(copiedTimer.value);
    copiedTimer.value = window.setTimeout(() => (copiedText.value = ''), 1200);
  } catch {
    report('error', '复制失败。');
  }
};
const copyBranchRef = async (name: string) => {
  try {
    await navigator.clipboard.writeText(name);
    copiedText.value = name;
    window.clearTimeout(copiedTimer.value);
    copiedTimer.value = window.setTimeout(() => (copiedText.value = ''), 1200);
    report('success', `已复制分支名：${name}`);
  } catch {
    report('error', '复制分支名失败。');
  }
};
const copyLabel = (value: string) => (copiedText.value === value ? t.value.common.copied : t.value.common.copy);
const shortCommitHash = (hash: string) => hash.slice(0, 7);

const disconnectLoadMoreObserver = () => {
  loadMoreObserver?.disconnect();
  loadMoreObserver = null;
  loadMoreSentinelWasIntersecting = false;
};
const loadMore = async () => {
  if (isLoadingMore.value || !snapshot.value?.hasMoreCommits) return;
  await store.loadMoreGitCommits(props.projectId, props.repositoryTarget);
};
const applyCommitFilterRequest = () => {
  const request = props.filterCommit;
  if (!request || request.requestId === handledFilterCommitRequestId) return;
  handledFilterCommitRequestId = request.requestId;
  commitSearchInput.value = `//${request.hash}`;
  showCommitFilters.value = true;
};
const isCommitLocated = (hash: string) => locatedCommitHash.value === hash;
const clearLocatedCommitHighlight = () => {
  window.clearTimeout(locatedCommitHashTimer);
  locatedCommitHashTimer = undefined;
  locatedCommitHash.value = '';
};
const findGraphRowByHash = (targetHash: string) => {
  const target = targetHash.trim().toLowerCase();
  if (!target) return null;
  const rows = graphRows.value;
  return (
    rows.find((row) => row.commit.hash.toLowerCase() === target) ||
    rows.find((row) => row.commit.hash.toLowerCase().startsWith(target)) ||
    null
  );
};
const findRawCommitByHash = (targetHash: string) => {
  const target = targetHash.trim().toLowerCase();
  if (!target) return null;
  const rawCommits = snapshot.value?.commits || [];
  return (
    rawCommits.find((commit) => commit.hash.toLowerCase() === target) ||
    rawCommits.find((commit) => commit.hash.toLowerCase().startsWith(target)) ||
    null
  );
};
const revealGraphRow = (row: { commit: { hash: string }; top: number }) => {
  const root = graphScrollRef.value;
  if (!root) return false;
  const maxScrollTop = Math.max(0, root.scrollHeight - root.clientHeight);
  root.scrollTop = Math.max(0, Math.min(row.top - (root.clientHeight - rowHeight) / 2, maxScrollTop));
  scheduleGraphViewportUpdate();
  clearLocatedCommitHighlight();
  locatedCommitHash.value = row.commit.hash;
  locatedCommitHashTimer = window.setTimeout(() => {
    locatedCommitHashTimer = undefined;
    locatedCommitHash.value = '';
  }, 2000);
  return true;
};
const applyLocateCommitRequest = async () => {
  const request = props.locateCommit;
  if (!request || request.requestId === handledLocateCommitRequestId) return;
  handledLocateCommitRequestId = request.requestId;
  const contextKey = context.value?.contextKey;
  const targetHash = request.hash.trim().toLowerCase();
  if (!targetHash) return;
  await nextTick();
  if (context.value?.contextKey !== contextKey) return;

  let row = findGraphRowByHash(targetHash);
  if (!row && findRawCommitByHash(targetHash)) {
    // 目标提交已加载但被过滤器隐藏：清空过滤器后重新布局
    clearCommitFilters();
    await nextTick();
    row = findGraphRowByHash(targetHash);
  }
  let loadMoreAttempts = 0;
  while (!row && loadMoreAttempts < 100) {
    loadMoreAttempts += 1;
    if (!snapshot.value?.hasMoreCommits) break;
    await loadMore();
    if (context.value?.contextKey !== contextKey) return;
    row = findGraphRowByHash(targetHash);
    if (!row && findRawCommitByHash(targetHash)) {
      clearCommitFilters();
      await nextTick();
      row = findGraphRowByHash(targetHash);
    }
  }
  if (!row) {
    report('warning', `未在提交树中找到提交 ${request.hash.slice(0, 7)}，可能尚未加载或不在当前历史范围内。`);
    return;
  }
  revealGraphRow(row);
};
const observeLoadMoreSentinel = () => {
  const root = graphScrollRef.value;
  const sentinel = loadMoreSentinelRef.value;
  const contextKey = context.value?.contextKey;
  if (!root || !sentinel || !props.open || !contextKey || typeof IntersectionObserver === 'undefined') return;
  loadMoreObserver = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) {
          loadMoreSentinelWasIntersecting = false;
          continue;
        }
        if (loadMoreSentinelWasIntersecting) continue;
        loadMoreSentinelWasIntersecting = true;
        if (context.value?.contextKey === contextKey) void loadMore();
      }
    },
    { root, rootMargin: '0px 0px 120px 0px', threshold: 0 },
  );
  loadMoreObserver.observe(sentinel);
};
const closeHistoryFloatingControls = () => {
  hideCommitTooltip();
  closeCommitContextMenu(false);
  refDialog.value = null;
  refDialogError.value = '';
  closeTagInfoDialog();
  confirmationDialog.value = null;
  closeCommitFilters();
  closeMoreMenu(false);
};
const clearHistoryState = () => {
  commitFilesContextGeneration += 1;
  commitTooltipDetailsContextGeneration += 1;
  clearExpandedCommitFiles();
  commitTooltipDetails.value = null;
  closeHistoryFloatingControls();
  disconnectLoadMoreObserver();
};
const handleAppEscape = (event: AppEscapeRequestEvent) => {
  if (event.detail.handled) return;
  if (commitTooltip.value || pendingCommitTooltip.value) {
    hideCommitTooltip();
    event.detail.handle();
  } else if (showCommitFilters.value) {
    closeCommitFilters();
    event.detail.handle();
  }
};
const handleWindowPointerDown = (event: PointerEvent) => {
  const target = event.target;
  if (!(target instanceof Element)) return;
  // 日期弹层已抽到 CommitHistoryDatePicker 并 Teleport 到 body，需按类名排除
  if (
    !commitFilterTriggerRef.value?.contains(target) &&
    !commitFiltersPopoverRef.value?.contains(target) &&
    !target.closest('.date-picker-popover')
  ) {
    closeCommitFilters();
  }
};
const handleFloatingViewportChange = (event: Event) => {
  const isTooltipScroll =
    event.type === 'scroll' && event.target instanceof Node && commitTooltipRef.value?.contains(event.target);
  const isGraphScroll = event.type === 'scroll' && event.target === graphScrollRef.value;
  if (!isTooltipScroll && !isGraphScroll) hideCommitTooltip();
};

watch(
  commitTooltipRef,
  (tooltip, previousTooltip) => {
    if (previousTooltip) commitTooltipResizeObserver?.unobserve(previousTooltip);
    if (tooltip) {
      commitTooltipResizeObserver?.observe(tooltip);
      scheduleCommitTooltipLayout();
    }
  },
  { flush: 'post' },
);
watch(
  () => activeAction.value,
  (action) => emit('busy-change', Boolean(action)),
  { immediate: true },
);
watch(
  () => props.open,
  (open) => {
    if (!open) closeHistoryFloatingControls();
  },
);
watch(
  () => [graphScrollRef.value, loadMoreSentinelRef.value, props.open, context.value?.contextKey],
  () => {
    disconnectLoadMoreObserver();
    if (props.open) void nextTick(observeLoadMoreSentinel);
  },
  { flush: 'post' },
);
watch(
  () => [graphScrollRef.value, props.open],
  () => observeGraphViewport(),
  { flush: 'post' },
);
watch(() => props.filterCommit?.requestId || 0, applyCommitFilterRequest, { immediate: true });
watch(
  () => props.locateCommit?.requestId || 0,
  () => {
    void applyLocateCommitRequest();
  },
);
const handleAvatarCacheEvent = (event: Event) => {
  const repositoryContext = context.value;
  const detail = (event as CustomEvent<{
    type?: string; previousImage?: string; image?: string; repositoryPath?: string; commitHash?: string;
  }>).detail;
  if (detail?.type === 'git-avatar-cache-cleared') {
    clearGitCommitTooltipAvatarSessions();
    commitTooltipDetailsRequestGeneration += 1;
    commitTooltipDetails.value = null;
  } else if (detail?.type === 'git-avatar-updated' &&
      typeof detail.previousImage === 'string' && typeof detail.image === 'string' &&
      typeof detail.commitHash === 'string' && repositoryContext && repositoryContext.repositoryPath === detail.repositoryPath) {
    updateGitCommitTooltipAvatars(repositoryContext.contextKey, detail.commitHash, detail.previousImage, detail.image);
    const state = commitTooltipDetails.value;
    if (state && state.hash === detail.commitHash && state.avatarUrl === detail.previousImage) {
      commitTooltipDetails.value = { ...state, avatarUrl: detail.image };
    }
  }
};
watch(
  graphWindow,
  (nextWindow) => {
    const renderedHashes = new Set(nextWindow.rows.map((row) => row.commit.hash));
    const tooltipHash = commitTooltip.value?.commit.hash || pendingCommitTooltip.value?.commit.hash;
    if (tooltipHash && !renderedHashes.has(tooltipHash)) hideCommitTooltip();
    if (commitContextMenu.value && !renderedHashes.has(commitContextMenu.value.commit.hash)) {
      closeCommitContextMenu(false);
    }
  },
  { flush: 'pre' },
);
watch(
  () => context.value?.contextKey || '',
  () => clearHistoryState(),
);
watch(
  [() => props.projectId, () => projectPath.value],
  ([projectId, nextProjectPath], [previousProjectId, previousProjectPath]) => {
    if (projectId !== previousProjectId) {
      clearGitCommitTooltipSessionsForProject(previousProjectId);
      return;
    }
    if (nextProjectPath !== previousProjectPath) {
      clearGitCommitTooltipSessionsForProject(projectId);
      clearHistoryState();
    }
  },
);
watch(
  () => (snapshot.value?.commits || []).map((commit) => commit.hash).join('|'),
  () => {
    const hashes = new Set((snapshot.value?.commits || []).map((commit) => commit.hash));
    const selected = props.selectedCommitHashes.filter((hash) => hashes.has(hash));
    if (selected.length !== props.selectedCommitHashes.length) updateSelectedHashes(selected);
    const contextKey = context.value?.contextKey;
    if (contextKey) pruneGitCommitTooltipSession(contextKey, hashes);
  },
);
onMounted(() => {
  window.addEventListener('project-bridge-event', handleAvatarCacheEvent);
  if (typeof ResizeObserver !== 'undefined')
    commitTooltipResizeObserver = new ResizeObserver(handleCommitTooltipResize);
  observeGraphViewport();
  window.addEventListener('pointerdown', handleWindowPointerDown);
  window.addEventListener('resize', handleFloatingViewportChange);
  window.addEventListener('scroll', handleFloatingViewportChange, true);
  stopAppEscapeListener = addAppEscapeRequestListener(handleAppEscape);
});
onBeforeUnmount(() => {
  window.removeEventListener('project-bridge-event', handleAvatarCacheEvent);
  clearHistoryState();
  if (store.selectedProjectId !== props.projectId) {
    clearGitCommitTooltipSessionsForProject(props.projectId);
  }
  commitTooltipResizeObserver?.disconnect();
  graphViewportResizeObserver?.disconnect();
  clearCommitTooltipLayout();
  if (graphViewportFrame !== undefined) window.cancelAnimationFrame(graphViewportFrame);
  pendingGraphScrollAnchor = null;
  graphScrollAnchorRestoreScheduled = false;
  window.clearTimeout(copiedTimer.value);
  clearLocatedCommitHighlight();
  window.removeEventListener('pointerdown', handleWindowPointerDown);
  window.removeEventListener('resize', handleFloatingViewportChange);
  window.removeEventListener('scroll', handleFloatingViewportChange, true);
  stopAppEscapeListener();
});
</script>

<template>
  <section v-bind="$attrs" :class="['flex min-h-0 flex-col', open ? 'flex-1' : 'shrink-0']">
    <Teleport v-if="toolbarTarget" :to="toolbarTarget">
      <div class="flex shrink-0 items-center gap-px">
        <span v-if="selectedCommitCount" class="mr-1 font-mono text-[10px] font-semibold text-primary">{{
          selectedCommitCount
        }}</span>
        <button
          type="button"
          class="git-section-action"
          :disabled="!commits.length || areAllVisibleCommitsSelected || isInteractionDisabled"
          title="选择全部可见提交"
          aria-label="选择全部可见提交"
          @click="selectVisibleCommits"
        >
          <ListChecks :size="13" />
        </button>
        <button
          v-if="selectedCommitCount"
          type="button"
          class="git-section-action"
          title="清空提交选择"
          aria-label="清空提交选择"
          @click="clearCommitSelection"
        >
          <ListX :size="13" />
        </button>
        <button
          ref="commitFilterTriggerRef"
          type="button"
          :class="
            cn('git-section-action', (showCommitFilters || hasCommitFilters) && 'bg-surface-variant text-primary')
          "
          :title="showCommitFilters ? '关闭筛选' : '筛选提交'"
          :aria-label="showCommitFilters ? '关闭筛选' : '筛选提交'"
          :aria-pressed="showCommitFilters"
          @click.stop="toggleCommitFilters"
        >
          <Filter :size="13" />
        </button>
        <button
          type="button"
          class="git-section-action git-section-ai-action"
          :disabled="isInteractionDisabled"
          title="AI 分析"
          aria-label="AI 分析"
          @click="emit('request-ai')"
        >
          <WandSparkles :size="13" />
        </button>
        <button
          type="button"
          data-history-more-menu-trigger
          class="git-section-action"
          :disabled="isInteractionDisabled || Boolean(headActionUnavailableReason)"
          :aria-expanded="moreMenuOpen"
          aria-haspopup="menu"
          :title="moreMenuTriggerTitle"
          :aria-label="moreMenuTriggerTitle"
          @click="toggleMoreMenu"
        >
          <MoreHorizontal :size="13" />
        </button>
        <button
          type="button"
          class="git-section-action"
          :title="commitFileViewModeLabel"
          :aria-label="commitFileViewModeLabel"
          :aria-pressed="commitFileViewMode === 'tree'"
          @click="toggleCommitFileViewMode"
        >
          <List v-if="commitFileViewMode === 'tree'" :size="13" /><ListTree v-else :size="13" />
        </button>
      </div>
    </Teleport>
    <div v-show="open" class="relative flex min-h-0 flex-1 flex-col">
      <Transition name="fade">
        <div
          v-if="showCommitFilters"
          ref="commitFiltersPopoverRef"
          class="menu-pop absolute right-2 top-2 z-30 w-72 max-w-[calc(100%-1rem)] rounded-lg border border-border-subtle bg-surface-container-lowest shadow-popover"
          aria-label="筛选提交"
          @click.stop
        >
          <div class="grid grid-cols-[repeat(auto-fit,minmax(6rem,1fr))] gap-1.5 p-2">
            <div class="col-span-full flex min-w-0 items-center gap-1">
              <input
                v-model="commitSearchInput"
                type="text"
                class="ui-field ui-field-compact min-w-0 flex-1"
                :placeholder="`${t.git.keyword} / ${t.git.author} / ${t.git.hash}`"
                :title="`${t.git.keyword} / ${t.git.author} / ${t.git.hash}`"
                :aria-label="`${t.git.keyword} / ${t.git.author} / ${t.git.hash}`"
              />
              <button
                v-if="hasCommitFilters"
                type="button"
                class="ui-btn ui-btn--ghost ui-btn--icon ui-btn--sm"
                :title="t.git.clearFilters"
                :aria-label="t.git.clearFilters"
                @click="clearCommitFilters"
              >
                <X :size="12" />
              </button>
            </div>
            <div class="relative min-w-0">
              <CommitHistoryDatePicker
                v-model="commitSince"
                :label="t.git.since"
                :placeholder="t.git.since"
                today-label="今天"
                clear-label="清除日期"
              />
            </div>
            <div class="relative min-w-0">
              <CommitHistoryDatePicker
                v-model="commitUntil"
                :label="t.git.until"
                :placeholder="t.git.until"
                today-label="今天"
                clear-label="清除日期"
              />
            </div>
          </div>
        </div>
      </Transition>
      <div
        ref="graphScrollRef"
        class="themed-scrollbar min-h-0 flex-1 overflow-auto bg-surface-container-lowest p-2 text-on-surface [overscroll-behavior-y:contain]"
        @scroll.passive="scheduleGraphViewportUpdate"
        @wheel="transferWheelAtScrollBoundary($event, graphScrollRef)"
      >
        <div class="min-w-full">
          <div v-if="graphRows.length" class="relative min-w-full overflow-hidden" :style="graphSurfaceStyle">
            <svg
              class="pointer-events-none absolute top-0 z-20 block overflow-hidden"
              :style="graphLayerStyle"
              :viewBox="graphViewBox"
              preserveAspectRatio="xMinYMin meet"
            >
              <path
                v-for="path in graphPaths"
                :key="path.id"
                :d="path.d"
                :stroke="path.color"
                :stroke-dasharray="path.strokeDasharray"
                fill="none"
                :stroke-width="strokeWidth"
                stroke-linecap="round"
                stroke-linejoin="round"
              />
              <g v-for="node in graphNodes" :key="node.hash">
                <rect
                  v-if="node.isStash && !node.isHead"
                  :x="node.x - 4.5"
                  :y="node.y - 4.5"
                  width="9"
                  height="9"
                  rx="1.8"
                  :fill="node.color"
                  stroke="var(--color-surface-container-lowest)"
                  stroke-width="1.4"
                />
                <template v-else>
                  <circle
                    v-if="node.isHead || node.isMerge"
                    :cx="node.x"
                    :cy="node.y"
                    :r="node.isHead ? 7.2 : 6.3"
                    :fill="node.color"
                    stroke="var(--color-surface-container-lowest)"
                    :stroke-width="node.isHead ? 1.5 : 1.4"
                  />
                  <circle
                    :cx="node.x"
                    :cy="node.y"
                    :r="node.isHead ? 3.2 : node.isMerge ? 3.3 : 4.6"
                    :fill="node.isHead ? 'var(--color-surface-container-lowest)' : node.color"
                    stroke="var(--color-surface-container-lowest)"
                    :stroke-width="node.isMerge ? 2.2 : node.isHead ? 1.2 : 1.5"
                  />
                </template>
              </g>
            </svg>
            <template v-for="row in graphWindow.rows" :key="row.commit.hash">
              <div
                role="button"
                tabindex="0"
                v-memo="[
                  row,
                  isCommitSelected(row.commit.hash),
                  isCommitLocated(row.commit.hash),
                  expandedCommitFiles[row.commit.hash],
                ]"
                :aria-expanded="isCommitFilesExpanded(row.commit.hash)"
                :aria-controls="`git-commit-files-${row.commit.hash}`"
                :class="
                  cn(
                    'group absolute left-0 z-10 grid w-full min-w-0 cursor-pointer items-center gap-px px-1 text-xs transition-colors hover:bg-surface-container-high',
                    isCommitSelected(row.commit.hash) && 'bg-primary/10 shadow-[inset_2px_0_0_var(--color-primary)]',
                    isCommitLocated(row.commit.hash) &&
                      'bg-primary/15 shadow-[inset_2px_0_0_var(--color-primary)] ring-1 ring-inset ring-primary/40',
                  )
                "
                :style="{
                  top: `${row.top}px`,
                  gridTemplateColumns: graphRowColumns(row),
                  height: `${rowHeight}px`,
                }"
                @click="handleCommitRowClick($event, row.commit.hash)"
                @keydown.enter.prevent="toggleCommitFiles(row.commit.hash)"
                @keydown.space.prevent="toggleCommitFiles(row.commit.hash)"
                @keydown.contextmenu.prevent="openCommitContextMenu($event as unknown as MouseEvent, row.commit)"
                @contextmenu.prevent="openCommitContextMenu($event, row.commit)"
                @mouseenter="showCommitTooltip($event, row.commit)"
                @mouseleave="scheduleCommitTooltipClose"
              >
                <div class="col-start-2 min-w-0 self-stretch py-px">
                  <div class="flex min-w-0 items-stretch gap-1.5">
                    <div class="min-w-0 flex-1 overflow-hidden py-px">
                      <span class="block min-w-0 truncate text-[11px] font-semibold leading-4 text-on-surface">{{
                        row.commit.message
                      }}</span>
                      <div
                        class="dark-readable-meta mt-0 flex min-w-0 items-center gap-1 text-[9px] font-medium leading-3 text-on-surface-variant/75"
                      >
                        <span class="shrink-0">{{ shortCommitHash(row.commit.hash) }}</span
                        ><span aria-hidden="true">·</span><span class="min-w-0 truncate">{{ row.commit.author }}</span
                        ><span v-if="formatCommitTime(row.commit.date).text" aria-hidden="true">·</span
                        ><span v-if="formatCommitTime(row.commit.date).text" class="shrink-0">{{
                          formatCommitTime(row.commit.date).text
                        }}</span>
                      </div>
                    </div>
                    <div class="flex shrink-0 items-stretch gap-1 py-0.5">
                      <span
                        v-for="ref in compactCommitRefPresentations(row.commit)"
                        :key="`${row.commit.hash}-${ref.kind}-${ref.refName}`"
                        :class="
                          cn(
                            ref.className,
                            'git-ref-badge--history',
                            ref.graphAccentStyle && 'git-ref-badge--graph-linked',
                            ref.showLabel && 'git-ref-badge--dense-label',
                            !ref.showLabel && ref.count === 1 && 'git-ref-badge--history-icon',
                            !ref.showLabel && ref.count > 1 && 'w-[18px] justify-center px-0',
                          )
                        "
                        :style="ref.graphAccentStyle"
                        :title="ref.title"
                        ><span v-if="!ref.showLabel && ref.count > 1" class="text-[8px] leading-none">{{
                          ref.count
                        }}</span
                        ><component
                          v-if="ref.icon"
                          :is="ref.icon"
                          :size="15"
                          :stroke-width="2.25"
                          aria-hidden="true"
                        /><span v-if="ref.showLabel" class="min-w-0 truncate">{{ ref.label }}</span></span
                      >
                    </div>
                  </div>
                </div>
              </div>
              <div
                v-if="isCommitFilesExpanded(row.commit.hash)"
                :id="`git-commit-files-${row.commit.hash}`"
                class="absolute left-0 z-10 w-full overflow-hidden border-y border-outline-variant/50 bg-surface-container py-1 pr-2"
                :style="{
                  top: `${row.top + rowHeight}px`,
                  height: `${expandedCommitFilesHeight(row.commit.hash)}px`,
                  paddingLeft: `${graphRowPaddingX + row.graphWidth + 4}px`,
                }"
              >
                <div
                  v-if="expandedCommitFiles[row.commit.hash]?.isLoading"
                  class="flex h-full items-center gap-2 px-1.5 text-[10px] text-on-surface-variant"
                  aria-busy="true"
                >
                  正在加载变更...
                </div>
                <div
                  v-else-if="expandedCommitFiles[row.commit.hash]?.error"
                  class="px-1.5 py-2 text-[10px] text-status-error"
                >
                  {{ expandedCommitFiles[row.commit.hash]?.error }}
                </div>
                <div
                  v-else-if="!expandedCommitFiles[row.commit.hash]?.files.length"
                  class="px-1.5 py-2 text-[10px] text-on-surface-variant"
                >
                  该提交暂无可显示的变更文件。
                </div>
                <div v-else class="themed-scrollbar h-full overflow-auto">
                  <template
                    v-for="item in commitFileDisplayItems(row.commit.hash)"
                    :key="`${row.commit.hash}:${item.key}`"
                    ><button
                      v-if="item.kind === 'directory'"
                      type="button"
                      class="flex min-h-6 w-full items-center gap-1 rounded-sm px-1.5 py-0.5 text-left text-[10px] font-semibold text-on-surface-variant hover:bg-surface-container-high"
                      :style="{ paddingLeft: `${6 + item.depth * 14}px` }"
                      :title="item.path"
                      :aria-expanded="item.isExpanded"
                      @click.stop="toggleCommitDirectory(row.commit.hash, item.path)"
                    >
                      <ChevronDown v-if="item.isExpanded" :size="13" /><ChevronRight v-else :size="13" />
                      <FileIcon
                        :name="item.name"
                        :path="item.path"
                        kind="directory"
                        :expanded="item.isExpanded"
                        fallback-policy="omit"
                        class="text-primary/75"
                      /><span class="min-w-0 truncate font-mono">{{ item.name }}</span></button
                    ><button
                      v-else
                      type="button"
                      class="group grid min-h-6 w-full grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-1.5 rounded-sm px-1.5 py-0.5 text-left hover:bg-surface-container-high"
                      :style="
                        commitFileViewMode === 'tree' ? { paddingLeft: `${6 + (item.depth + 1) * 14}px` } : undefined
                      "
                      :title="gitFileDisplayPath(item.file)"
                      @click.stop="
                        emit('review-file', {
                          commitHash: row.commit.hash,
                          commitMessage: row.commit.message,
                          path: item.file.path,
                        })
                      "
                    >
                      <div class="flex min-w-0 items-center gap-1.5 overflow-hidden">
                        <FileIcon
                          :name="gitFileName(item.file)"
                          :path="item.file.path"
                          kind="file"
                          fallback-policy="omit"
                          class="-translate-y-px"
                        /><span class="flex min-w-0 items-baseline gap-1 overflow-hidden"
                          ><span
                            class="min-w-0 shrink-0 truncate font-mono text-[11px] font-semibold"
                            :class="item.file.status === 'DELETED' && 'text-on-surface-variant line-through'"
                            >{{ gitFileName(item.file) }}</span
                          ><span
                            v-if="commitFileViewMode === 'list' && gitFileDirectory(item.file)"
                            class="dark-readable-meta min-w-0 truncate text-[10px] text-on-surface-variant/75"
                            >{{ gitFileDirectory(item.file) }}</span
                          ></span
                        >
                      </div>
                      <span class="whitespace-nowrap font-mono text-[9px] font-semibold"
                        ><span v-if="item.file.additions" class="text-status-running">+{{ item.file.additions }}</span
                        ><span v-if="item.file.deletions" class="ml-1 text-status-error"
                          >-{{ item.file.deletions }}</span
                        ></span
                      ><span
                        :class="fileStatusBadgeClass(item.file.status)"
                        :title="gitFileStatusLabel(item.file.status)"
                        :aria-label="gitFileStatusLabel(item.file.status)"
                        >{{ gitFileStatusCode(item.file.status) }}</span
                      >
                    </button></template
                  >
                </div>
              </div>
            </template>
          </div>
          <div v-else class="p-3 text-sm text-on-surface-variant">{{ t.git.empty }}</div>
          <div
            v-if="snapshot?.hasMoreCommits"
            ref="loadMoreSentinelRef"
            class="flex h-8 shrink-0 items-center justify-center"
            :aria-busy="isLoadingMore"
          >
            <span
              v-if="isLoadingMore"
              class="h-3 w-3 animate-spin rounded-full border-2 border-primary border-t-transparent"
            />
          </div>
        </div>
      </div>
    </div>
  </section>

  <Teleport to="body">
    <div
      v-if="commitTooltipContent"
      ref="commitTooltipRef"
      data-commit-tooltip
      :class="
        cn(
          'commit-tooltip-panel fixed z-[70] w-max max-w-full select-text rounded-lg text-left',
          !commitTooltipReady && 'invisible',
        )
      "
      :style="tooltipStyle"
      @mouseenter="cancelCommitTooltipClose"
      @mouseleave="scheduleCommitTooltipClose"
    >
      <span
        aria-hidden="true"
        class="absolute left-0 z-0 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rotate-45 border border-outline-variant/70 bg-surface-container-lowest"
        :style="tooltipArrowStyle"
      />
      <div
        class="relative z-10 flex max-h-[inherit] max-w-full flex-col overflow-hidden rounded-lg border border-outline-variant/70 bg-surface-container-lowest"
      >
        <div class="shrink-0 border-b border-border-subtle bg-surface-container-low px-3 py-1.5">
          <div class="flex min-w-0 items-center gap-2">
            <div
              class="relative flex h-7 w-7 shrink-0 overflow-hidden rounded-full border border-outline-variant/70 bg-surface-container"
            >
              <img
                v-if="commitTooltipDetailsForActiveCommit?.avatarUrl"
                :src="commitTooltipDetailsForActiveCommit.avatarUrl"
                :alt="`${commitTooltipContent.commit.author} 的头像`"
                class="h-full w-full object-cover"
                referrerpolicy="no-referrer"
                @error="markCommitAvatarUnavailable(commitTooltipContent.commit.hash)"
              /><span
                v-else
                :class="
                  cn(
                    'flex h-full w-full items-center justify-center text-[10px] font-bold',
                    commitTooltipContent.authorAvatarClass,
                    commitTooltipDetailsForActiveCommit?.isLoadingAvatar && 'animate-pulse',
                  )
                "
                >{{ commitTooltipContent.authorInitials }}</span
              >
            </div>
            <div class="min-w-0 flex flex-1 flex-wrap items-center gap-x-1.5 gap-y-0.5">
              <span class="min-w-0 break-words text-[11px] font-bold leading-4 text-on-surface">
                {{ commitTooltipContent.commit.author }}
              </span>
              <span
                v-if="commitTooltipContent.time.text"
                class="dark-readable-meta inline-flex items-center gap-1 text-[10px] font-semibold leading-4 text-on-surface-variant"
              >
                <Clock3 :size="11" class="dark-readable-meta shrink-0 text-on-surface-variant/70" />
                {{ commitTooltipContent.time.text }}
              </span>
              <span
                v-if="commitTooltipContent.time.title"
                class="dark-readable-meta break-words text-[10px] font-medium leading-4 text-on-surface-variant/80"
              >
                ({{ commitTooltipContent.time.title }})
              </span>
            </div>
          </div>
        </div>
        <div class="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden px-3 py-2">
          <p
            v-if="commitTooltipContent.title"
            class="shrink-0 break-words text-xs font-bold leading-5 text-on-surface"
          >
            {{ commitTooltipContent.title }}
          </p>
          <div
            v-if="commitTooltipContent.body"
            v-overlay-scrollbar
            :class="
              cn(
                'commit-tooltip-body themed-scrollbar min-h-0 flex-1 overflow-y-auto',
                commitTooltipContent.title && 'mt-1',
              )
            "
          >
            <div
              class="memo-rendered memo-rendered--compact commit-tooltip-rendered block text-on-surface"
              v-html="commitTooltipContent.renderedBody"
            />
          </div>
          <div
            class="mt-2 flex shrink-0 flex-wrap items-center gap-x-1 gap-y-0.5 border-t border-border-subtle/80 pt-2 text-[10px] font-medium leading-4"
            :aria-busy="commitTooltipSummaryForActiveCommit.state === 'loading'"
            aria-live="polite"
          >
            <button
              type="button"
              class="shrink-0 cursor-copy font-mono text-[10px] font-semibold text-on-surface-variant transition-colors hover:text-primary"
              :title="`${copyLabel(commitTooltipContent.commit.hash)}完整 commit hash`"
              :aria-label="`${copyLabel(commitTooltipContent.commit.hash)}完整 commit hash`"
              @click.stop="copyText(commitTooltipContent.commit.hash)"
            >
              {{ shortCommitHash(commitTooltipContent.commit.hash) }}</button
            ><span aria-hidden="true" class="h-3 w-px shrink-0 bg-border-subtle" /><span
              v-if="commitTooltipSummaryForActiveCommit.state === 'loading'"
              class="text-on-surface-variant"
              >正在读取变更摘要...</span
            ><span
              v-else-if="commitTooltipSummaryForActiveCommit.state === 'unavailable'"
              class="text-on-surface-variant"
              >变更摘要暂不可用</span
            ><template v-else
              ><span class="text-on-surface-variant"
                >变更 {{ commitTooltipSummaryForActiveCommit.fileCount }} 个文件</span
              >
              <span class="text-status-running">{{ commitTooltipSummaryForActiveCommit.additions }} 行 (+)</span>
              <span class="text-status-error"
                >{{ commitTooltipSummaryForActiveCommit.deletions }} 行 (-)</span
              ></template
            >
            <template v-if="commitGitHubUrl">
              <span aria-hidden="true" class="h-3 w-px shrink-0 bg-border-subtle" />
              <button
                type="button"
                class="ui-btn ui-btn--ghost ui-btn--icon ui-btn--xs shrink-0"
                title="在 GitHub 中打开此提交"
                aria-label="在 GitHub 中打开此提交"
                @click.stop="openCommitOnGitHub"
              >
                <Github :size="14" />
              </button>
            </template>
          </div>
          <div v-if="commitTooltipRefs.length" class="mt-2 flex flex-wrap gap-1">
            <span
              v-for="ref in commitTooltipRefs"
              :key="`tooltip-${ref.refName}`"
              :class="
                cn(ref.className, 'git-ref-badge--tooltip', ref.graphAccentStyle && 'git-ref-badge--graph-linked')
              "
              :style="ref.graphAccentStyle"
              :title="ref.title"
              ><component v-if="ref.icon" :is="ref.icon" :size="12" /><span class="git-ref-badge__tooltip-label">{{
                ref.label
              }}</span></span
            >
          </div>
        </div>
      </div>
    </div>
  </Teleport>
  <UiContextMenu
    :anchor="commitContextMenuAnchor"
    :items="commitContextMenuItems"
    aria-label="Git 操作"
    :min-width="126"
    @close="handleCommitContextMenuClosed"
  />
  <UiContextMenu
    :anchor="historyMoreMenuAnchor"
    :items="historyMoreMenuItems"
    aria-label="更多 Git 操作"
    :should-close-on-outside-pointer-down="isHistoryMoreMenuOutsidePointerDownAllowed"
    @close="handleHistoryMoreMenuClosed"
  />
  <BaseModal
    as="form"
    :open="Boolean(refDialog)"
    :width="416"
    :title="refDialogTitle"
    :aria-label="refDialogTitle"
    @submit="submitRefDialog"
    @close="closeRefDialog"
  >
    <template #header>
      <div class="min-w-0">
        <h3 class="text-sm font-bold text-on-surface">{{ refDialogTitle }}</h3>
        <p class="truncate font-mono text-[10px] text-on-surface-variant">
          {{ refDialog ? `${shortCommitHash(refDialog.commit.hash)} · ${refDialog.commit.message}` : '' }}
        </p>
      </div>
    </template>
    <label class="block text-xs font-bold text-on-surface"
      ><span>{{ refDialog?.mode === 'create-tag' ? '标签名称' : '分支名称' }}</span
      ><input
        ref="refDialogInputRef"
        v-model="refDialogName"
        class="ui-field mt-1 w-full font-mono"
        type="text"
        :disabled="isInteractionDisabled"
        :aria-invalid="Boolean(refDialogError)"
    /></label>
    <label
      v-if="refDialog?.mode === 'create-tag' && refDialogAnnotated"
      class="mt-3 block text-xs font-bold text-on-surface"
      ><span>标签说明</span
      ><textarea v-model="refDialogMessage" class="ui-field mt-1 min-h-20 w-full resize-y" :disabled="isInteractionDisabled" />
    </label>
    <p v-if="refDialogError" class="mt-3 text-[11px] font-medium text-status-error">{{ refDialogError }}</p>
    <template #footer-left>
      <label v-if="refDialog?.mode === 'create-branch'" class="flex items-center gap-2 text-xs text-on-surface"
        ><input
          v-model="refDialogCheckout"
          type="checkbox"
          class="h-4 w-4 accent-primary"
          :disabled="isInteractionDisabled"
        />创建后切换</label
      >
      <label v-else-if="refDialog?.mode === 'create-tag'" class="flex items-center gap-2 text-xs text-on-surface"
        ><input
          v-model="refDialogAnnotated"
          type="checkbox"
          class="h-4 w-4 accent-primary"
          :disabled="isInteractionDisabled"
        />附注标签</label
      >
    </template>
    <template #footer>
      <button type="button" class="ui-btn ui-btn--ghost" :disabled="isInteractionDisabled" @click="closeRefDialog">
        {{ t.common.cancel }}
      </button>
      <button type="submit" class="ui-btn ui-btn--primary" :disabled="isInteractionDisabled">
        <Check :size="13" />{{ isInteractionDisabled ? '处理中' : '确认' }}
      </button>
    </template>
  </BaseModal>
  <BaseModal :open="Boolean(tagInfoDialog)" :width="480" title="查看标签" aria-label="查看标签" @close="closeTagInfoDialog">
    <template #header>
      <div class="flex min-w-0 items-center gap-3">
        <div
          class="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-tertiary/30 bg-tertiary/10 text-tertiary"
        >
          <Tag :size="16" />
        </div>
        <div class="min-w-0">
          <h3 class="text-sm font-bold text-on-surface">查看标签</h3>
          <p class="truncate font-mono text-[11px] text-on-surface-variant">{{ tagInfoDialog?.tagName }}</p>
        </div>
      </div>
    </template>
    <div class="space-y-3">
      <div v-if="tagInfoDialog?.isLoading" class="flex items-center gap-2 py-5 text-xs text-on-surface-variant">
        <Clock3 :size="14" class="animate-spin" />正在读取标签信息...
      </div>
      <p
        v-else-if="tagInfoDialog?.error"
        class="ui-banner ui-banner--error px-3 py-2 text-xs leading-5"
      >
        {{ tagInfoDialog.error }}
      </p>
      <template v-else-if="tagInfoDialogInfo">
        <dl class="grid grid-cols-[5rem_minmax(0,1fr)] gap-x-3 gap-y-2 text-xs">
          <dt class="text-on-surface-variant">类型</dt>
          <dd class="font-medium text-on-surface">
            {{ tagInfoDialogInfo.kind === 'annotated' ? '附注标签' : '轻量标签' }}
          </dd>
          <dt class="text-on-surface-variant">目标提交</dt>
          <dd class="flex min-w-0 items-center gap-1">
            <button
              type="button"
              class="min-w-0 truncate font-mono text-left text-primary hover:underline"
              :title="copyLabel(tagInfoDialogInfo.targetHash) + '完整 commit hash'"
              @click="copyText(tagInfoDialogInfo.targetHash)"
            >
              {{ tagInfoDialogInfo.targetHash }}
            </button>
            <Check v-if="copiedText === tagInfoDialogInfo.targetHash" :size="12" class="shrink-0 text-status-running" />
          </dd>
          <template v-if="tagInfoDialogInfo.tagger">
            <dt class="text-on-surface-variant">创建者</dt>
            <dd class="break-words text-on-surface">{{ tagInfoDialogInfo.tagger }}</dd>
          </template>
        </dl>
        <div class="border-t border-border-subtle pt-3">
          <div class="mb-2 flex items-center justify-between gap-3">
            <h4 class="text-xs font-bold text-on-surface">附注说明</h4>
            <span v-if="tagInfoDialogInfo.kind === 'lightweight'" class="text-[10px] text-on-surface-variant"
              >轻量标签没有附注说明</span
            >
          </div>
          <div v-overlay-scrollbar class="themed-scrollbar max-h-56 overflow-y-auto rounded border border-border-subtle bg-surface-container-low px-3 py-3">
            <pre class="whitespace-pre-wrap break-words font-mono text-xs leading-5 text-on-surface">{{ tagInfoDialogInfo.message || '此标签没有附注说明。' }}</pre>
          </div>
        </div>
      </template>
    </div>
    <template #footer>
      <button type="button" class="ui-btn ui-btn--secondary" @click="closeTagInfoDialog">关闭</button>
    </template>
  </BaseModal>
  <ActionDialog
    :open="Boolean(confirmationDialog)"
    :tone="confirmationDialog?.tone || 'danger'"
    :icon="confirmationDialog?.icon || 'alert'"
    :title="confirmationDialog?.title || ''"
    :message="confirmationDialog?.message || ''"
    :detail="confirmationDialog?.detail"
    :primary-label="confirmationDialog?.confirmLabel || ''"
    :cancel-label="confirmationDialog?.cancelLabel"
    :busy="confirmationBusy"
    :primary-disabled="confirmationDialog?.primaryDisabled"
    busy-label="处理中"
    @cancel="confirmationDialog = null"
    @primary="confirmAction"
  >
    <div
      v-if="confirmationDialog?.integrationCheck"
      role="status"
      aria-live="polite"
      :aria-busy="confirmationDialog.integrationCheck.state === 'checking'"
      :class="cn(
        'flex min-h-8 items-start gap-2 text-xs leading-5',
        confirmationDialog.integrationCheck.state === 'clean' ? 'text-status-running' : 'text-on-surface-variant',
        confirmationDialog.integrationCheck.state === 'conflicts' && 'text-status-warning',
      )"
    >
      <LoaderCircle v-if="confirmationDialog.integrationCheck.state === 'checking'" :size="14" class="mt-0.5 shrink-0 animate-spin" />
      <Check v-else-if="confirmationDialog.integrationCheck.state === 'clean'" :size="14" class="mt-0.5 shrink-0" />
      <span class="min-w-0 break-words">{{ confirmationDialog.integrationCheck.message }}</span>
    </div>
  </ActionDialog>
</template>
