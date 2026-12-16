<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import {
  Check,
  CheckSquare,
  Folder,
  FolderOpen,
  GitBranch,
  GitCommitHorizontal,
  GripVertical,
  Link2,
  Star,
  Copy,
  Pencil,
  ArrowLeft,
  ChevronDown,
  RefreshCw,
  Network,
  TerminalSquare,
  Trash2,
  ArrowUpDown,
  CalendarDays,
  ArrowUpRight,
} from "lucide-vue-next";
import {
  PROJECT_DETAILS_TAB_DEFAULT_COACH_MARK_VERSION,
  PROJECT_DETAILS_TAB_REORDER_COACH_MARK_VERSION,
  Project,
  ProjectStatus,
} from "../../types";
import type { ProjectDetailsTabId } from "../../types";
import { cn } from "../../lib/utils";
import { formatRelativeTime } from "../../lib/time";
import { addAppEscapeRequestListener } from "../../lib/escape";
import type { AppEscapeRequestEvent } from "../../lib/escape";
import { useStore } from "../../store/useStore";
import { useI18n } from "../../lib/i18n";
import { showActionStatus } from "../common/actionStatus";
import ScriptsTab from "./ScriptsTab.vue";
import { clearGitAiAnalysisSessionsForProject } from "../../lib/gitAiAnalysisSession";
import GitTab from "./GitTab.vue";
import MemoTab from "./MemoTab.vue";
import FilesTab from "./FilesTab.vue";
import AutomationTab from "./AutomationTab.vue";
import ExternalApplicationLaunchButton from "./ExternalApplicationLaunchButton.vue";

type TabId = ProjectDetailsTabId;
const gitToggleIdleDelayMs = 3_000;
const gitInitialRefreshCacheMaxAgeMs = 15_000;
const gitInitialCommitLimit = 20;
const gitInitialTabActivationDedupIntervalMs = 2_000;

const props = defineProps<{
  project: Project;
}>();

const store = useStore();
const t = useI18n();
type GitTabExpose = {
  refreshActiveRepository: () => Promise<void>;
  refreshForTabActivation: () => boolean;
  isRefreshRunning: () => boolean;
  isTopInfoCollapsed: boolean;
  toggleTopInfo: () => void;
};
const activeTab = ref<TabId>(store.uiPreferences.projectDetails.defaultTab);
const tabOrder = ref<TabId[]>([...store.uiPreferences.projectDetails.tabOrder]);
const isSortingTabs = ref(false);
const draggedTab = ref<TabId | null>(null);
const fileOpenRequest = ref("");
const detailsRootRef = ref<HTMLElement | null>(null);
const tabListRef = ref<HTMLElement | null>(null);
const tabIndicator = ref<{ left: number; width: number } | null>(null);
let tabIndicatorFrame: number | null = null;
let tabIndicatorResizeObserver: ResizeObserver | null = null;
const gitTabRef = ref<GitTabExpose | null>(null);
const isGitTopInfoCollapsed = computed(() => gitTabRef.value?.isTopInfoCollapsed ?? false);
const isGitToggleIdle = ref(false);
const isManualRefreshRunning = ref(false);
const relatedProjectsHovered = ref(false);
const relatedProjectsPinned = ref(false);
const relatedProjectsOpen = computed(() => relatedProjectsHovered.value || relatedProjectsPinned.value);
const relatedProjectsTriggerRef = ref<HTMLButtonElement | null>(null);
const relatedProjectsMenuRef = ref<HTMLElement | null>(null);
const relatedProjects = computed(() => store.relatedProjectsFor(props.project.id));
const showTabOrderHint = computed(
  () => store.uiPreferences.coachMarks.projectDetailsTabReorder < PROJECT_DETAILS_TAB_REORDER_COACH_MARK_VERSION,
);
const showDefaultTabHint = computed(
  () => store.uiPreferences.coachMarks.projectDetailsTabDefault < PROJECT_DETAILS_TAB_DEFAULT_COACH_MARK_VERSION,
);
let activeTabPointerId: number | null = null;
let tabOrderChanged = false;
let suppressNextTabClick = false;
let suppressTabClickTimer: number | null = null;
let previousBodyUserSelect = "";
let gitToggleIdleTimer: number | null = null;
let initialGitRefreshProjectId: string | null = null;
let skipInitialGitTabActivation = false;
let initialGitTabActivationDedupUntil = 0;
let relatedProjectsCloseTimer: number | null = null;
let stopRelatedProjectsEscapeListener: (() => void) | null = null;

const tabLabels = computed<Record<TabId, string>>(() => ({
  info: t.value.projectDetails.overview,
  scripts: t.value.projectDetails.scripts,
  automation: t.value.projectDetails.automation,
  files: t.value.projectDetails.files,
  git: t.value.projectDetails.git,
  memo: t.value.projectDetails.memo,
}));
const tabs = computed(() => tabOrder.value.map((id) => ({ id, label: tabLabels.value[id] })));
const isDefaultTab = (tabId: TabId) => store.uiPreferences.projectDetails.defaultTab === tabId;

const statusLabel = computed(() => {
  if (props.project.status === ProjectStatus.RUNNING) {
    return t.value.common.running;
  }
  if (props.project.status === ProjectStatus.ERROR) {
    return t.value.common.error;
  }
  if (props.project.status === ProjectStatus.WARNING) {
    return t.value.common.warning;
  }
  return t.value.common.stopped;
});
const isUnavailable = computed(() => props.project.pathExists === false);
const quickLink = computed(() => props.project.quickLink?.trim() || "");
const gitSnapshot = computed(() => store.gitSnapshotForRepository(props.project.id));
const gitChangeCount = computed(
  () => gitSnapshot.value?.files.length ?? store.stagedFiles[props.project.id]?.length ?? 0,
);
const hasGitSnapshot = computed(() => Boolean(gitSnapshot.value?.repositoryPath));
const latestCommit = computed(() => gitSnapshot.value?.commits?.[0]);
const projectTodos = computed(() => store.todos[props.project.id] || props.project.todos || []);
const memoContent = computed(() => store.memoContent[props.project.id] || props.project.memo || "");
const openTodoCount = computed(() => projectTodos.value.filter((todo) => !todo.completed).length);
const statusToneClass = computed(() => {
  if (props.project.status === ProjectStatus.RUNNING) {
    return "border-status-running/30 bg-status-running/10 text-status-running";
  }
  if (props.project.status === ProjectStatus.ERROR) {
    return "border-status-error/30 bg-status-error/10 text-status-error";
  }
  if (props.project.status === ProjectStatus.WARNING) {
    return "border-status-warning/30 bg-status-warning/10 text-status-warning";
  }
  return "border-border-subtle bg-surface-container-low text-on-surface-variant";
});
const isRefreshingProject = computed(
  () =>
    isManualRefreshRunning.value ||
    Boolean(store.gitRefreshing[props.project.id]) ||
    Boolean(store.gitStatusRefreshing[props.project.id]) ||
    (activeTab.value === "git" && Boolean(gitTabRef.value?.isRefreshRunning())),
);
const refreshButtonLabel = computed(() => {
  if (isRefreshingProject.value) {
    return t.value.common.refreshing;
  }
  if (isUnavailable.value) {
    return t.value.projectDetails.refreshUnavailable;
  }
  return t.value.common.refresh;
});

const handleOpenFolder = () => store.openProjectFolder(props.project.id);
const handleOpenQuickLink = () => store.openProjectQuickLink(props.project.id);
const handleOpenTerminal = () => store.openProjectInTerminal(props.project.id);
const handleOpenEditor = (applicationId?: string) => store.openProjectInEditor(props.project.id, applicationId);
const handleOpenWorkActivity = () => store.openWorkActivity(props.project.id);
const handleEdit = () => store.openEditProjectForm(props.project.id);
const handleDuplicate = () => store.openDuplicateProjectForm(props.project.id);
const handleBack = () => store.setSelectedProject(null);
const handleRefresh = async () => {
  const projectId = props.project.id;
  if (isUnavailable.value || isRefreshingProject.value) {
    return;
  }

  isManualRefreshRunning.value = true;
  try {
    await nextTick();
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    if (activeTab.value === "git" && gitTabRef.value) {
      await gitTabRef.value.refreshActiveRepository();
    } else {
      await store.refreshGitSnapshot(projectId);
    }
  } finally {
    isManualRefreshRunning.value = false;
  }
};
const handleDelete = () => {
  store.requestDeleteProject(props.project.id);
};
const clearRelatedProjectsCloseTimer = () => {
  if (relatedProjectsCloseTimer !== null) {
    window.clearTimeout(relatedProjectsCloseTimer);
    relatedProjectsCloseTimer = null;
  }
};
const closeRelatedProjects = (restoreFocus = false) => {
  clearRelatedProjectsCloseTimer();
  if (restoreFocus) relatedProjectsTriggerRef.value?.focus();
  relatedProjectsHovered.value = false;
  relatedProjectsPinned.value = false;
};
const scheduleRelatedProjectsClose = () => {
  clearRelatedProjectsCloseTimer();
  if (relatedProjectsPinned.value) return;
  relatedProjectsCloseTimer = window.setTimeout(() => {
    relatedProjectsHovered.value = false;
    relatedProjectsCloseTimer = null;
  }, 160);
};
const handleRelatedProjectsPointerEnter = () => {
  clearRelatedProjectsCloseTimer();
  relatedProjectsHovered.value = true;
};
const handleRelatedProjectsPointerLeave = () => {
  relatedProjectsHovered.value = false;
  scheduleRelatedProjectsClose();
};
const handleRelatedProjectsFocusIn = () => {
  clearRelatedProjectsCloseTimer();
  relatedProjectsHovered.value = true;
};
const handleRelatedProjectsFocusOut = (event: FocusEvent) => {
  const nextTarget = event.relatedTarget;
  if (nextTarget instanceof Node && (event.currentTarget as HTMLElement).contains(nextTarget)) {
    return;
  }
  handleRelatedProjectsPointerLeave();
};
const toggleRelatedProjects = () => {
  clearRelatedProjectsCloseTimer();
  relatedProjectsPinned.value = relatedProjectsOpen.value ? !relatedProjectsPinned.value : true;
  if (!relatedProjectsPinned.value) relatedProjectsHovered.value = false;
};
const focusRelatedProject = (index: number) => {
  const items = relatedProjectsMenuRef.value?.querySelectorAll<HTMLButtonElement>("[role='menuitem']");
  if (!items?.length) return;
  const nextIndex = (index + items.length) % items.length;
  items[nextIndex]?.focus();
};
const handleRelatedProjectsKeydown = (event: KeyboardEvent) => {
  if (!relatedProjectsOpen.value && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
    event.preventDefault();
    relatedProjectsHovered.value = true;
    relatedProjectsPinned.value = true;
    void nextTick(() => focusRelatedProject(event.key === "ArrowUp" ? -1 : 0));
    return;
  }
  if (!relatedProjectsOpen.value) return;
  const items = Array.from(relatedProjectsMenuRef.value?.querySelectorAll<HTMLButtonElement>("[role='menuitem']") || []);
  const currentIndex = items.indexOf(event.target as HTMLButtonElement);
  if (event.key === "ArrowDown") {
    event.preventDefault();
    focusRelatedProject(currentIndex + 1);
  } else if (event.key === "ArrowUp") {
    event.preventDefault();
    focusRelatedProject(currentIndex - 1);
  } else if (event.key === "Home" || event.key === "End") {
    event.preventDefault();
    focusRelatedProject(event.key === "Home" ? 0 : -1);
  } else if (event.key === "Escape") {
    event.preventDefault();
    event.stopPropagation();
    closeRelatedProjects(true);
  } else if (event.key === "Tab") {
    closeRelatedProjects();
  }
};
const handleRelatedProjectsPointerDown = (event: PointerEvent) => {
  const target = event.target;
  if (target instanceof Node && (relatedProjectsTriggerRef.value?.contains(target) || relatedProjectsMenuRef.value?.contains(target))) {
    return;
  }
  closeRelatedProjects();
};
const handleRelatedProjectsEscape = (event: AppEscapeRequestEvent) => {
  if (!relatedProjectsOpen.value) {
    return;
  }
  closeRelatedProjects(true);
  event.detail.handle();
};
const handleRelatedProjectSelect = (projectId: string) => {
  closeRelatedProjects();
  store.setSelectedProject(projectId);
};
const clearGitToggleIdleTimer = () => {
  if (gitToggleIdleTimer !== null) {
    window.clearTimeout(gitToggleIdleTimer);
    gitToggleIdleTimer = null;
  }
};
const scheduleGitToggleIdle = () => {
  clearGitToggleIdleTimer();
  if (activeTab.value !== "git") {
    isGitToggleIdle.value = false;
    return;
  }
  gitToggleIdleTimer = window.setTimeout(() => {
    isGitToggleIdle.value = true;
  }, gitToggleIdleDelayMs);
};
const activateGitToggle = () => {
  if (activeTab.value !== "git") return;
  isGitToggleIdle.value = false;
  clearGitToggleIdleTimer();
};
const toggleGitTopInfo = () => {
  activateGitToggle();
  gitTabRef.value?.toggleTopInfo();
};

const restoreTabDragDocumentState = () => {
  document.body.style.userSelect = previousBodyUserSelect;
};

const removeTabPointerListeners = () => {
  window.removeEventListener("pointermove", handleTabPointerMove);
  window.removeEventListener("pointerup", stopTabPointerInteraction);
  window.removeEventListener("pointercancel", stopTabPointerInteraction);
  window.removeEventListener("blur", stopTabPointerInteraction);
};

const stopTabPointerInteraction = (event?: Event) => {
  if (event instanceof PointerEvent && activeTabPointerId !== event.pointerId) {
    return;
  }

  const didDrag = draggedTab.value !== null;
  removeTabPointerListeners();
  activeTabPointerId = null;
  draggedTab.value = null;

  if (didDrag) {
    restoreTabDragDocumentState();
    if (tabOrderChanged) {
      store.setProjectDetailsTabOrder(tabOrder.value);
    }
    suppressNextTabClick = true;
    if (suppressTabClickTimer !== null) window.clearTimeout(suppressTabClickTimer);
    suppressTabClickTimer = window.setTimeout(() => {
      suppressNextTabClick = false;
      suppressTabClickTimer = null;
    });
  }
  tabOrderChanged = false;
};

function handleTabPointerMove(event: PointerEvent) {
  if (!isSortingTabs.value || !draggedTab.value || activeTabPointerId !== event.pointerId) return;

  event.preventDefault();
  const currentIndex = tabOrder.value.indexOf(draggedTab.value);
  const tabButtons = Array.from(tabListRef.value?.querySelectorAll<HTMLElement>("[data-project-tab]") || []);
  const nextIndex = tabButtons.findIndex((button) => {
    const bounds = button.getBoundingClientRect();
    return event.clientX < bounds.left + bounds.width / 2;
  });
  const insertionIndex = nextIndex < 0 ? tabOrder.value.length - 1 : nextIndex;
  if (insertionIndex === currentIndex) return;

  const nextOrder = [...tabOrder.value];
  nextOrder.splice(currentIndex, 1);
  nextOrder.splice(insertionIndex, 0, draggedTab.value);
  tabOrder.value = nextOrder;
  tabOrderChanged = true;
}

const handleTabPointerDown = (event: PointerEvent, tabId: TabId) => {
  if (!isSortingTabs.value || !event.isPrimary || event.button !== 0 || activeTabPointerId !== null) return;

  activeTabPointerId = event.pointerId;
  draggedTab.value = tabId;
  tabOrderChanged = false;
  previousBodyUserSelect = document.body.style.userSelect;
  document.body.style.userSelect = "none";
  window.addEventListener("pointermove", handleTabPointerMove);
  window.addEventListener("pointerup", stopTabPointerInteraction);
  window.addEventListener("pointercancel", stopTabPointerInteraction);
  window.addEventListener("blur", stopTabPointerInteraction);
  store.acknowledgeProjectDetailsTabReorderHint(PROJECT_DETAILS_TAB_REORDER_COACH_MARK_VERSION);
};

const toggleTabSorting = () => {
  if (isSortingTabs.value) {
    isSortingTabs.value = false;
    if (tabOrderChanged) {
      store.setProjectDetailsTabOrder(tabOrder.value);
      tabOrderChanged = false;
    }
    stopTabPointerInteraction();
    return;
  }
  isSortingTabs.value = true;
};

const handleTabClick = (tabId: TabId) => {
  if (suppressNextTabClick) {
    suppressNextTabClick = false;
    return;
  }
  activeTab.value = tabId;
};

const handleTabContextMenu = (tabId: TabId) => {
  const defaultTabChanged = !isDefaultTab(tabId);
  store.setProjectDetailsDefaultTab(tabId);
  store.acknowledgeProjectDetailsTabDefaultHint(PROJECT_DETAILS_TAB_DEFAULT_COACH_MARK_VERSION);
  if (defaultTabChanged) {
    showActionStatus({
      state: "success",
      message: t.value.projectDetails.defaultTabSet.replace("{tab}", tabLabels.value[tabId]),
    });
  }
};

const focusActiveTab = () => {
  void nextTick(() => {
    tabListRef.value?.querySelector<HTMLButtonElement>("[role='tab'][aria-selected='true']")?.focus();
  });
};

const measureTabIndicator = () => {
  const nav = tabListRef.value;
  const button = nav?.querySelector<HTMLElement>("[data-project-tab][aria-selected='true']");
  if (!nav || !button) {
    tabIndicator.value = null;
    return;
  }
  tabIndicator.value = { left: button.offsetLeft, width: button.offsetWidth };
};

const scheduleTabIndicatorMeasure = () => {
  if (tabIndicatorFrame !== null) window.cancelAnimationFrame(tabIndicatorFrame);
  tabIndicatorFrame = window.requestAnimationFrame(() => {
    tabIndicatorFrame = null;
    measureTabIndicator();
  });
};

const isTextEntryTarget = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.matches("input, textarea, select") || target.isContentEditable);

const isDetailKeyboardTarget = (target: EventTarget | null) =>
  target === document ||
  target === document.body ||
  target === document.documentElement ||
  (target instanceof Node && Boolean(detailsRootRef.value?.contains(target)));

const handleDetailKeydown = (event: KeyboardEvent) => {
  const target = event.target instanceof HTMLElement ? event.target : null;
  if (
    !isDetailKeyboardTarget(event.target) ||
    store.projectFormOpen ||
    Boolean(store.pendingDeleteProject) ||
    event.defaultPrevented ||
    event.ctrlKey ||
    event.metaKey ||
    event.altKey ||
    isTextEntryTarget(target) ||
    target?.closest("[role='separator']")
  ) {
    return;
  }

  if (event.key === "Escape" && isSortingTabs.value) {
    event.preventDefault();
    toggleTabSorting();
    return;
  }

  let direction = 0;
  if (event.key === "ArrowLeft" || (event.key === "Tab" && event.shiftKey)) {
    direction = -1;
  } else if (event.key === "ArrowRight" || event.key === "Tab") {
    direction = 1;
  } else {
    return;
  }

  const currentIndex = tabs.value.findIndex((tab) => tab.id === activeTab.value);
  const nextIndex = (currentIndex + direction + tabs.value.length) % tabs.value.length;
  if (isSortingTabs.value) {
    const nextOrder = [...tabOrder.value];
    const [movedTab] = nextOrder.splice(currentIndex, 1);
    nextOrder.splice(nextIndex, 0, movedTab);
    tabOrder.value = nextOrder;
    tabOrderChanged = true;
  } else {
    activeTab.value = tabs.value[nextIndex].id;
  }
  event.preventDefault();
  focusActiveTab();
};

const handleOpenGitFile = (relativePath: string) => {
  fileOpenRequest.value = relativePath;
  activeTab.value = "files";
};

const normalizedRelativePath = (relativePath: string) => relativePath.replace(/\\/g, "/");

const handleFileOpened = (relativePath: string) => {
  if (normalizedRelativePath(fileOpenRequest.value) === normalizedRelativePath(relativePath)) {
    fileOpenRequest.value = "";
  }
};

const handleFileOpenCanceled = (relativePath: string) => {
  if (normalizedRelativePath(fileOpenRequest.value) === normalizedRelativePath(relativePath)) {
    fileOpenRequest.value = "";
  }
};

const scheduleInitialGitRefresh = () => {
  const projectId = props.project.id;
  if (isUnavailable.value || initialGitRefreshProjectId === projectId) return;

  initialGitRefreshProjectId = projectId;
  skipInitialGitTabActivation = true;
  initialGitTabActivationDedupUntil = Date.now() + gitInitialTabActivationDedupIntervalMs;
  void nextTick(() => {
    if (initialGitRefreshProjectId !== projectId) return;
    if (props.project.id !== projectId || isUnavailable.value) {
      initialGitRefreshProjectId = null;
      return;
    }

    void store
      .refreshGitSnapshotForInteraction(
        projectId,
        { kind: "main" },
        {
          maxAgeMs: gitInitialRefreshCacheMaxAgeMs,
          limit: gitInitialCommitLimit,
        },
      )
      .finally(() => {
        if (initialGitRefreshProjectId === projectId) initialGitRefreshProjectId = null;
      });
  });
};

const refreshGitForTabActivation = () => {
  const projectId = props.project.id;
  void nextTick(() => {
    if (props.project.id !== projectId || activeTab.value !== "git") {
      return;
    }
    if (
      initialGitRefreshProjectId === projectId ||
      (skipInitialGitTabActivation && Date.now() < initialGitTabActivationDedupUntil)
    ) {
      skipInitialGitTabActivation = false;
      return;
    }
    skipInitialGitTabActivation = false;
    gitTabRef.value?.refreshForTabActivation();
  });
};

onMounted(() => {
  scheduleInitialGitRefresh();
  stopRelatedProjectsEscapeListener = addAppEscapeRequestListener(handleRelatedProjectsEscape);
  window.addEventListener("pointerdown", handleRelatedProjectsPointerDown);
  window.addEventListener("keydown", handleDetailKeydown);
  if (typeof ResizeObserver !== "undefined") {
    tabIndicatorResizeObserver = new ResizeObserver(scheduleTabIndicatorMeasure);
    if (tabListRef.value) tabIndicatorResizeObserver.observe(tabListRef.value);
  }
  void nextTick(scheduleTabIndicatorMeasure);
});

onUnmounted(() => {
  stopTabPointerInteraction();
  clearGitToggleIdleTimer();
  clearRelatedProjectsCloseTimer();
  initialGitRefreshProjectId = null;
  skipInitialGitTabActivation = false;
  initialGitTabActivationDedupUntil = 0;
  stopRelatedProjectsEscapeListener?.();
  stopRelatedProjectsEscapeListener = null;
  if (suppressTabClickTimer !== null) window.clearTimeout(suppressTabClickTimer);
  if (tabIndicatorFrame !== null) window.cancelAnimationFrame(tabIndicatorFrame);
  tabIndicatorResizeObserver?.disconnect();
  tabIndicatorResizeObserver = null;
  if (store.selectedProjectId !== props.project.id) {
    clearGitAiAnalysisSessionsForProject(props.project.id);
  }
  window.removeEventListener("pointerdown", handleRelatedProjectsPointerDown);
  window.removeEventListener("keydown", handleDetailKeydown);
});

watch(
  () => props.project.id,
  (projectId, previousProjectId) => {
    clearGitAiAnalysisSessionsForProject(previousProjectId);
    if (initialGitRefreshProjectId === previousProjectId) initialGitRefreshProjectId = null;
    skipInitialGitTabActivation = false;
    initialGitTabActivationDedupUntil = 0;
    closeRelatedProjects();
    scheduleInitialGitRefresh();
  },
);

watch(
  activeTab,
  (tabId) => {
    clearGitToggleIdleTimer();
    isGitToggleIdle.value = tabId === "git";
    if (tabId === "git") refreshGitForTabActivation();
  },
  { immediate: true },
);

watch([activeTab, tabs, () => props.project.id], () => {
  void nextTick(scheduleTabIndicatorMeasure);
});

watch(
  () => store.projectDetailsTabRequest,
  (request) => {
    if (request?.projectId === props.project.id) {
      activeTab.value = request.tab;
    }
  },
  { immediate: true },
);
</script>

<template>
  <div
    ref="detailsRootRef"
    class="flex h-full flex-1 flex-col overflow-hidden px-3 py-2"
    @click="closeRelatedProjects()"
  >
    <div class="mb-2 flex min-w-0 items-center gap-2">
      <div class="flex min-w-0 flex-1 items-center gap-3">
        <button
          type="button"
          @click="handleBack"
          class="ui-btn ui-btn--secondary ui-btn--icon"
          :title="t.common.back"
          :aria-label="t.common.back"
        >
          <ArrowLeft :size="18" />
        </button>
        <div class="min-w-0">
          <h2 class="truncate text-base font-bold leading-tight text-on-surface">{{ project.name }}</h2>
          <div class="mt-0.5 flex min-w-0 items-center gap-1 text-xs text-on-surface-variant">
            <Folder :size="12" class="shrink-0" />
            <span class="truncate">{{ project.path }}</span>
          </div>
        </div>
        <div
          v-if="relatedProjects.length > 0"
          class="relative shrink-0 self-center"
          @click.stop
          @pointerenter="handleRelatedProjectsPointerEnter"
          @pointerleave="handleRelatedProjectsPointerLeave"
          @focusin="handleRelatedProjectsFocusIn"
          @focusout="handleRelatedProjectsFocusOut"
          @keydown="handleRelatedProjectsKeydown"
        >
          <button
            ref="relatedProjectsTriggerRef"
            type="button"
            class="ui-btn ui-btn--secondary ui-press h-7 gap-1.5 px-2 text-xs"
            :class="relatedProjectsOpen && 'border-primary/40 bg-primary/10 text-primary'"
            :title="t.projectDetails.relatedProjects"
            :aria-label="`${t.projectDetails.relatedProjects} (${relatedProjects.length})`"
            aria-haspopup="menu"
            :aria-expanded="relatedProjectsOpen"
            aria-controls="project-related-projects-menu"
            @click="toggleRelatedProjects"
          >
            <Network :size="14" aria-hidden="true" />
            <span class="font-semibold tabular-nums">{{ relatedProjects.length }}</span>
            <ChevronDown
              :size="12"
              class="transition-transform duration-200"
              :class="relatedProjectsOpen && 'rotate-180'"
              aria-hidden="true"
            />
          </button>
          <Transition name="scale">
            <div
              v-if="relatedProjectsOpen"
              id="project-related-projects-menu"
              ref="relatedProjectsMenuRef"
              class="absolute left-0 top-full z-30 w-80 max-w-[calc(100vw-2rem)] origin-top-left pt-2"
              role="menu"
              :aria-label="t.projectDetails.relatedProjects"
            >
              <div class="menu-pop overflow-hidden rounded-xl border border-border-subtle bg-surface-container-lowest p-1.5 shadow-popover">
                <div class="themed-scrollbar max-h-72 space-y-1 overflow-y-auto overscroll-contain">
                  <button
                    v-for="relatedProject in relatedProjects"
                    :key="relatedProject.id"
                    type="button"
                    role="menuitem"
                    class="group flex w-full items-center gap-2.5 rounded-lg px-2 py-2 text-left outline-none transition-colors hover:bg-surface-container-low focus-visible:bg-primary/10 focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-primary/40"
                    :title="relatedProject.path"
                    @click="handleRelatedProjectSelect(relatedProject.id)"
                  >
                    <span
                      class="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-primary/15 bg-primary/10 text-primary transition-colors group-hover:border-primary/25 group-hover:bg-primary/15"
                    >
                      <Folder :size="15" aria-hidden="true" />
                    </span>
                    <span class="min-w-0 flex-1">
                      <span class="block truncate text-sm font-semibold text-on-surface">{{ relatedProject.name }}</span>
                      <span class="mt-0.5 block truncate font-mono text-[10px] leading-4 text-on-surface-variant">
                        {{ relatedProject.path }}
                      </span>
                    </span>
                    <ArrowUpRight
                      :size="14"
                      class="shrink-0 text-on-surface-variant opacity-0 transition-all group-hover:translate-x-0.5 group-hover:text-primary group-hover:opacity-100 group-focus-visible:opacity-100"
                      aria-hidden="true"
                    />
                  </button>
                </div>
              </div>
            </div>
          </Transition>
        </div>
      </div>

      <div class="flex shrink-0 items-center gap-1.5">
        <button
          type="button"
          @click="handleRefresh"
          :disabled="isUnavailable || isRefreshingProject"
          :aria-busy="isRefreshingProject"
          class="ui-btn ui-btn--secondary ui-btn--icon"
          :title="refreshButtonLabel"
          :aria-label="refreshButtonLabel"
        >
          <RefreshCw :size="16" :class="isRefreshingProject && 'animate-spin'" />
        </button>
        <button
          v-if="quickLink"
          type="button"
          @click="handleOpenQuickLink"
          class="ui-btn ui-btn--secondary ui-btn--icon group"
          :title="t.projectActions.openQuickLink"
          :aria-label="t.projectActions.openQuickLink"
        >
          <Link2 :size="16" class="group-hover:text-primary" />
        </button>
        <button
          type="button"
          @click="handleOpenTerminal"
          :disabled="isUnavailable"
          class="ui-btn ui-btn--secondary ui-btn--icon group"
          :title="t.projectActions.openInTerminal"
          :aria-label="t.projectActions.openInTerminal"
        >
          <TerminalSquare :size="16" class="group-hover:text-primary" />
        </button>
        <ExternalApplicationLaunchButton
          :applications="store.externalApplicationPreferences.applications"
          :default-application-id="store.externalApplicationPreferences.defaultApplicationId"
          :disabled="isUnavailable"
          button-class="ui-btn ui-btn--secondary ui-btn--icon group"
          icon-class="group-hover:text-primary"
          :icon-size="16"
          @launch="handleOpenEditor"
        />
        <button
          type="button"
          @click="handleOpenFolder"
          :disabled="isUnavailable"
          class="ui-btn ui-btn--secondary ui-btn--icon group"
          :title="t.projectDetails.openProject"
          :aria-label="t.projectDetails.openProject"
        >
          <FolderOpen :size="16" class="group-hover:text-primary" />
        </button>
        <button
          type="button"
          @click="handleOpenWorkActivity"
          :disabled="isUnavailable"
          class="ui-btn ui-btn--secondary ui-btn--icon group"
          :title="t.activity.title"
          :aria-label="t.activity.title"
        >
          <CalendarDays :size="16" class="group-hover:text-primary" />
        </button>
        <button
          type="button"
          @click="handleEdit"
          class="ui-btn ui-btn--primary ui-btn--icon"
          :title="t.common.edit"
          :aria-label="t.common.edit"
        >
          <Pencil :size="16" />
        </button>
        <button
          type="button"
          @click="handleDuplicate"
          class="ui-btn ui-btn--ghost ui-btn--icon"
          :title="t.projectActions.duplicateProject"
          :aria-label="t.projectActions.duplicateProject"
        >
          <Copy :size="16" />
        </button>
        <button
          type="button"
          @click="handleDelete"
          class="ui-btn ui-btn--danger-ghost ui-btn--icon"
          :title="t.projectActions.deleteProject"
          :aria-label="t.projectActions.deleteProject"
        >
          <Trash2 :size="16" />
        </button>
      </div>
    </div>

    <div :class="cn('mb-2 flex min-w-0 items-end border-b border-border-subtle')">
      <div class="relative min-w-0 flex-1">
        <nav ref="tabListRef" role="tablist" class="relative flex min-w-0 gap-5 overflow-x-auto">
          <button
            v-for="tab in tabs"
            :key="tab.id"
            :id="`project-tab-${tab.id}`"
            type="button"
            role="tab"
            :aria-selected="activeTab === tab.id"
            :aria-controls="`project-tabpanel-${tab.id}`"
            :aria-grabbed="draggedTab === tab.id"
            :tabindex="activeTab === tab.id ? 0 : -1"
            data-project-tab
            @pointerdown="handleTabPointerDown($event, tab.id)"
            @click="handleTabClick(tab.id)"
            @contextmenu.prevent="handleTabContextMenu(tab.id)"
            :class="
              cn(
                'relative touch-none select-none whitespace-nowrap pb-1.5 text-sm font-bold outline-none transition-all cursor-default focus-visible:outline-none',
                activeTab === tab.id ? 'text-primary' : 'text-on-surface-variant hover:text-on-surface',
                isSortingTabs &&
                  'cursor-grab rounded-md border border-dashed border-primary/30 text-primary hover:bg-primary/5 active:cursor-grabbing',
                draggedTab === tab.id && 'z-10 scale-[1.03] text-primary opacity-70',
                isDefaultTab(tab.id) && 'pr-2.5',
              )
            "
            :title="isDefaultTab(tab.id) ? t.projectDetails.defaultTab : t.projectDetails.setDefaultTabHint"
          >
            {{ tab.label }}
            <span
              v-if="tab.id === 'git' && gitChangeCount > 0"
              class="ml-1 inline-flex h-3.5 min-w-3.5 -translate-y-px items-center justify-center rounded-full bg-primary/10 px-0.5 text-[9px] font-bold leading-none text-primary tabular-nums"
              :aria-label="`${gitChangeCount} 个文件变更`"
            >
              {{ gitChangeCount }}
            </span>
            <Star
              v-if="isDefaultTab(tab.id)"
              :size="8"
              :stroke-width="2.25"
              class="pointer-events-none absolute right-0 top-0 fill-current"
              aria-hidden="true"
            />
          </button>
        </nav>
        <div
          v-if="tabIndicator"
          class="pointer-events-none absolute bottom-0 h-0.5 rounded-full bg-primary transition-[left,width] duration-200 ease-out"
          :style="{ left: `${tabIndicator.left}px`, width: `${tabIndicator.width}px` }"
        />
        <button
          v-if="activeTab === 'git' && gitTabRef"
          type="button"
          :class="
            cn(
              'absolute left-1/2 top-full z-20 flex h-4 w-9 -translate-x-1/2 -translate-y-px items-center justify-center rounded-b-lg border border-t-0 border-border-subtle bg-surface-container-lowest text-primary outline-none transition-all duration-300 ease-out hover:border-primary hover:bg-primary hover:text-on-primary hover:opacity-100 hover:blur-0 hover:shadow-md focus-visible:ring-2 focus-visible:ring-primary/40',
              isGitToggleIdle ? 'opacity-40 blur-[0.4px] shadow-none' : 'opacity-100 blur-0 shadow-md',
            )
          "
          :title="isGitTopInfoCollapsed ? '展开顶部 Git 信息栏' : '收起顶部 Git 信息栏'"
          :aria-label="isGitTopInfoCollapsed ? '展开顶部 Git 信息栏' : '收起顶部 Git 信息栏'"
          :aria-expanded="!isGitTopInfoCollapsed"
          aria-controls="git-top-info-panel"
          @pointerenter="activateGitToggle"
          @pointerleave="scheduleGitToggleIdle"
          @focus="activateGitToggle"
          @blur="scheduleGitToggleIdle"
          @click="toggleGitTopInfo"
        >
          <ChevronDown
            :size="13"
            :class="cn('transition-transform duration-300 ease-out', !isGitTopInfoCollapsed && 'rotate-180')"
          />
        </button>
      </div>
      <button
        type="button"
        class="mb-1.5 ml-2 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-border-subtle p-0 text-on-surface-variant transition-colors hover:bg-surface-container-low hover:text-on-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 sm:ml-3"
        :class="isSortingTabs && 'border-primary/30 bg-primary/10 text-primary hover:bg-primary/15 hover:text-primary'"
        :title="isSortingTabs ? t.projectDetails.sortTabsHint : t.projectDetails.sortTabs"
        :aria-label="isSortingTabs ? t.projectDetails.finishSortingTabs : t.projectDetails.sortTabs"
        :aria-pressed="isSortingTabs"
        @click="toggleTabSorting"
      >
        <ArrowUpDown v-if="!isSortingTabs" :size="14" aria-hidden="true" />
        <Check v-else :size="15" aria-hidden="true" />
      </button>
      <span
        v-if="showTabOrderHint || showDefaultTabHint"
        role="note"
        :aria-label="
          [
            showTabOrderHint ? t.projectDetails.reorderTabsHint : '',
            showDefaultTabHint ? t.projectDetails.setDefaultTabHint : '',
          ]
            .filter(Boolean)
            .join('；')
        "
        class="pointer-events-none ml-2 inline-flex shrink-0 items-center gap-1 pb-1.5 text-[11px] font-medium text-on-surface-variant opacity-50 sm:ml-3"
      >
        <GripVertical v-if="showTabOrderHint" :size="12" :stroke-width="1.5" aria-hidden="true" />
        <Star v-if="showDefaultTabHint" :size="11" :stroke-width="1.5" aria-hidden="true" />
        <span class="hidden whitespace-nowrap sm:inline">
          <span v-if="showTabOrderHint">{{ t.projectDetails.reorderTabsHint }}</span>
          <span v-if="showTabOrderHint && showDefaultTabHint">；</span>
          <span v-if="showDefaultTabHint">{{ t.projectDetails.setDefaultTabHint }}</span>
        </span>
      </span>
    </div>

    <div
      :id="`project-tabpanel-${activeTab}`"
      role="tabpanel"
      :aria-labelledby="`project-tab-${activeTab}`"
      :class="
        cn(
          'min-h-0 flex-1 [color-scheme:inherit]',
          activeTab === 'files' ||
            activeTab === 'scripts' ||
            activeTab === 'git' ||
            activeTab === 'memo' ||
            activeTab === 'automation'
            ? 'overflow-hidden'
            : 'themed-scrollbar space-y-3 overflow-y-auto',
        )
      "
    >
      <div v-if="activeTab === 'info'" class="min-h-full space-y-3">
        <section class="ui-card p-3">
          <div class="flex flex-wrap items-start justify-between gap-3">
            <div class="min-w-0 flex-1">
              <div class="mb-2 flex flex-wrap items-center gap-2">
                <span
                  :class="
                    cn(
                      'inline-flex items-center gap-1.5 rounded-full border px-2 py-1 text-xs font-semibold',
                      statusToneClass,
                    )
                  "
                >
                  <span class="h-1.5 w-1.5 rounded-full bg-current" />
                  {{ statusLabel }}
                </span>
                <span
                  class="inline-flex items-center gap-1.5 rounded-full border border-border-subtle bg-surface-container-low px-2 py-1 text-xs font-medium text-on-surface-variant"
                >
                  <Folder :size="12" />
                  {{ project.git?.branch || "main" }}
                </span>
                <span
                  class="inline-flex max-w-full items-center gap-1.5 rounded-full border border-border-subtle bg-surface-container-low px-2 py-1 text-xs font-medium text-on-surface-variant"
                >
                  <GitCommitHorizontal :size="12" />
                  <span class="truncate">{{ project.git?.statusText || t.git.noRepo }}</span>
                </span>
                <button
                  v-if="!hasGitSnapshot && !isUnavailable && !isRefreshingProject"
                  type="button"
                  class="inline-flex items-center gap-1.5 rounded-full border border-primary/30 bg-primary/10 px-2 py-1 text-xs font-semibold text-primary transition-colors hover:bg-primary/15"
                  title="前往 Git 标签页初始化仓库"
                  aria-label="前往 Git 标签页初始化仓库"
                  @click="activeTab = 'git'"
                >
                  <GitBranch :size="12" />
                  <span>初始化 Git 仓库</span>
                </button>
              </div>
              <p class="text-sm leading-6 text-on-surface-variant">
                {{ project.description || t.projectDetails.noScripts }}
              </p>
            </div>
            <div class="text-right text-[11px] text-on-surface-variant">
              <div class="font-semibold">{{ t.common.lastUpdated }}</div>
              <div>{{ project.lastUpdated || project.updatedAt || t.common.never }}</div>
            </div>
          </div>
        </section>

        <section class="grid grid-cols-1 gap-2 md:grid-cols-2">
          <div
            class="min-w-0 rounded-lg border border-border-subtle bg-surface-container-low p-3"
            :class="hasGitSnapshot ? 'border-status-info/30' : ''"
          >
            <div class="mb-2 flex items-center gap-2 text-xs font-semibold text-on-surface-variant">
              <GitCommitHorizontal :size="14" />
              <span>{{ t.git.commits }}</span>
            </div>
            <div
              class="min-w-0 truncate font-mono text-sm font-bold text-on-surface"
              :title="latestCommit?.message || t.git.noRepo"
            >
              {{ latestCommit?.hash || "--" }}
            </div>
            <div
              class="mt-1 truncate text-[11px] text-on-surface-variant"
              :title="latestCommit?.message || t.git.noRepo"
            >
              {{ latestCommit?.message || t.git.noRepo }}
              <span v-if="latestCommit" class="ml-1 text-on-surface-variant/70"
                >· {{ formatRelativeTime(latestCommit.date) }}</span
              >
            </div>
          </div>
          <div class="min-w-0 rounded-lg border border-border-subtle bg-surface-container-low p-3">
            <div class="mb-2 flex items-center gap-2 text-xs font-semibold text-on-surface-variant">
              <CheckSquare :size="14" />
              <span>{{ t.memo.taskList }}</span>
            </div>
            <div
              class="min-w-0 truncate font-mono text-sm font-bold text-on-surface"
              :title="`${openTodoCount}/${projectTodos.length}`"
            >
              {{ openTodoCount }}/{{ projectTodos.length }}
            </div>
            <div class="mt-1 truncate text-[11px] text-on-surface-variant">{{ t.memo.title }}</div>
          </div>
        </section>

        <section class="ui-card p-3">
          <div class="mb-2 text-xs font-semibold text-on-surface-variant">{{ t.projectDetails.scripts }}</div>
          <div class="flex flex-wrap gap-1.5">
            <span
              v-for="script in project.scripts"
              :key="script.id"
              :class="
                cn(
                  'rounded-full border px-2 py-1 text-[11px] font-semibold',
                  script.status === 'RUNNING'
                    ? 'border-status-running/30 bg-status-running/10 text-status-running'
                    : script.status === 'STOPPING'
                      ? 'border-status-warning/30 bg-status-warning/10 text-status-warning'
                      : script.status === 'ERROR'
                        ? 'border-status-error/30 bg-status-error/10 text-status-error'
                        : 'border-border-subtle bg-surface-container-low text-on-surface-variant',
                )
              "
            >
              {{ script.name }}
            </span>
          </div>
        </section>
      </div>

      <ScriptsTab v-if="activeTab === 'scripts'" :project="project" />
      <AutomationTab v-if="activeTab === 'automation'" :project="project" />
      <FilesTab
        v-if="activeTab === 'files'"
        :project="project"
        :open-relative-path="fileOpenRequest"
        @opened="handleFileOpened"
        @open-canceled="handleFileOpenCanceled"
      />
      <GitTab v-if="activeTab === 'git'" ref="gitTabRef" :project="project" @open-file="handleOpenGitFile" />
      <MemoTab v-if="activeTab === 'memo'" :project="project" :active="activeTab === 'memo'" />
    </div>
  </div>
</template>
