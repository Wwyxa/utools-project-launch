# Component Guidelines

## Composition and Styling

Use `<script setup lang="ts">`, typed props/emits, Tailwind utilities,
`lucide-vue-next`, and `cn` where conditional classes benefit. Shared colors,
surfaces, status styling, syntax highlighting, and skeletons live in
`src/index.css`. Keep theme differences tied to the app's root `.dark` class.

Reuse existing file-icon resolution, shared markdown rendering, and
`AiReasoningResult.vue`; do not recreate extension maps or reasoning parsers in
each feature. The current file-icon implementation is `src/lib/fileIconTheme.ts`.

## Navigation and Floating UI

- `App.vue` owns page-level Escape/back behavior. Local dialogs and menus use
  `src/lib/escape.ts`, handle nested surfaces first, and mark an Escape request
  handled only when they consume it.
- Detail tabs retain roving focus and page-scoped keyboard navigation. Ignore
  editable targets, dialogs, modified events, and resizable separators; clean up
  listeners on unmount.
- Use the shared `ActionDialog.vue` for simple confirmations and small action
  forms. Add fields through its default slot without nesting a form; keep draft
  state and business operations in the feature. Larger creation/edit forms stay
  in their feature. Stop nested action propagation on clickable cards.
  `BaseModal.vue` owns opening-order stacking at z-index 80, including initially
  open instances; do not fix nested dialogs with per-feature z-index overrides.
  Its slots are `header`, `footer-left`, and `footer`; slot names must match exactly.
- Before blocking host work, capture inputs, guard duplicate submissions, close
  the confirmation, publish loading, then await `waitForVisualFeedback` from
  `src/lib/visualFeedback.ts`. Save/retry dialogs may remain open while busy.
  Always settle loading with success or failure. The shared status overlay must
  be visible immediately rather than waiting for an entry animation.
  Its paint path must yield to a timer task after frame callbacks rather than
  continue host work in their Promise microtask; retain the timeout fallback.
  This allows visual feedback but does not offload synchronous host work.
  Animate the status spinner's fixed-size HTML wrapper with CSS `transform`
  and `will-change: transform`, keeping its SVG static; verify animation
  continuity during host work manually in uTools.
- Teleport clipped overlays to `body`. Measure and clamp floating geometry after
  render and content changes; close it on context replacement, owner collapse,
  outside interaction, or unmount. Internal menu scrolling must not close the owner.
- Item-list floating menus (context menus and plain dropdowns) use
  `src/components/common/UiContextMenu.vue` with declarative items and an
  anchor; do not hand-roll positioning, keyboard roving, or close listeners.
  Panels share one token set: `shadow-popover`, `bg-surface-container-lowest`,
  `border-border-subtle`, `rounded-lg`, `p-1`, and content-adaptive width
  (`maxWidth`/`minWidth` caps only). Follow the z-index scale documented in
  `src/index.css` (page-level 10/20/30, tooltip 70, modal 80, menu panels
  85/86, date picker 90, action status/toast 100). Danger entries are
  `text-status-error` on `ui-menu-item`/`mode-menu-item` — hover styling lives
  in `index.css`; do not re-add per-template hover overrides. Disabled triggers
  surface the reason through their `title`/`aria-label`.
- Custom pickers reuse existing trigger/menu styles when native controls cannot
  meet placement or styling needs. This is a UI choice, not a uTools API ban.
- Components with a visible root plus Teleport siblings explicitly forward
  fallthrough attributes to the visible root when needed.

## Shared Controls and Utility Classes

Reuse the `.ui-*` family defined in the components layer of `src/index.css`
instead of hand-rolling equivalents: `.ui-btn` (variants/sizes/`--icon`),
`.ui-field(-compact)`, `.ui-segment` + `.ui-segment-item(.is-active)`,
`.ui-banner` color variants, `.ui-status-pill`, `.ui-card`, `.ui-empty`, and
`.git-top-action-group` for joined git icon pairs. Do not stack
transition/active/disabled utilities on `.ui-btn`. Dropdown selection goes
through `UiSelect.vue`; it renders a trigger plus a Teleported panel, so
width/layout classes must go through `trigger-class` (fallthrough classes on
the component are dropped). Status borders/badges standardize on a /30 border
with /10 background; checkboxes stay native at 16px; focus rings default to
the global `:focus-visible` outline, and opt-outs redraw
`ring-2 ring-primary/40`. Shadows: teleported surfaces `shadow-popover`,
rich tooltips `shadow-tooltip`, attached strips/chips `shadow-sm`.

## Resizable and Scrollable Panels

Reuse `useResizableSplit` for split interactions, bounds, keyboard adjustment,
session memory, and cleanup. Preserve a constrained flex height chain and
`min-w-0`/`min-h-0` where children shrink. Measured first panes leave a
`minmax(0, 1fr)` remainder; start dragging from the rendered pane size.

Keep scrollbars on the actual scrolling region. A fixed popup shell must keep
its positioning; put overlay-scrollbar behavior on its inner scroller. Validate
compact layouts with short/long content and loaded/empty/loading states.
`src/main.ts` starts `observeOverlayScrollbars` from `src/lib/overlayScrollbar.ts`
for ordinary `.themed-scrollbar` and `overflow-{auto,scroll}` containers (including
axis variants), plus rendered Markdown code blocks and tables. It shares the
`os-theme-utools` theme with `v-overlay-scrollbar`, preserves the original element
as viewport/event target, and handles dynamic content and teardown. Existing
instances use `autoHide: "move"`, `autoHideDelay: 400`, and
`autoHideSuspend: false`: hide before the first scroll and after interaction stops.
Both automatic initialization and explicit directives share these options and
use the target as viewport to avoid reparenting Vue-managed children.
The shared adapter resets scrollbar offsets before measuring shrinking content;
call `updateOverlayScrollbar` before reading bounds that must be current. Keep
scroll-range corrections here rather than calculating content heights in views.
Automatic observation filters class mutations to scroll-container and exclusion
classes, including the Markdown ancestor class; animation and color class changes
must not schedule scans. Preserve cleanup for removals without added nodes and
reinitialization after content replacement or native-scrollbar opt-out changes.
Existing explicit directives remain valid and are not initialized twice. Keep explicit
directives where callers need the instance during mount; otherwise new ordinary
scrollers need only the overflow class. Textareas, native form controls,
`.scrollbar-hide`, and `[data-native-scrollbar]` retain native behavior; shared
native scrollbar styling lives in `src/index.css`. Preserve hidden axes and
fixed/absolute/sticky positioning. Check visual changes during developer host
validation.
For fixed menus and date pickers, keep positioning and measurement refs on the
outer shell and constrain an inner scroller with `min-h-0` in a flex column.
Fixed-height `BaseModal` bodies must not rely on `h-full` percentage chains or
grid auto-row intrinsic sizing: the uTools webview and modern Chromium disagree
on `flex-1` (basis 0%) content contribution, so async-filled panes overflow the
body and one window-edge scrollbar takes over. Size the content layer with
`body-class` flex + `flex-1 min-h-0 overflow-hidden` and pin rows via
`grid-rows-[minmax(0,1fr)]`; only inner scrollers may scroll. The `height` prop
only holds when the value parses: CSS requires whitespace around `+`/`-` in
`calc()` (`calc(100vh - 2rem)`); an unspaced form silently invalidates the
whole declaration and the panel falls back to content height.

## Git Surface Ownership

- `GitTab.vue` coordinates repository context, splits, cross-region selection,
  drafts, and feedback. `GitChangesPane.vue`, `GitCommitHistory.vue`, and
  `GitAiAnalysisDialog.vue` own their complete local interaction lifecycles.
  Pinia remains the owner of snapshots, writes, and concurrency.
- History graph layout is computed from all filtered loaded commits; virtualize
  only presentation. Rows, inline-file blocks, and shared SVG paths use one
  coordinate model. Anchor scroll position when expanded blocks change height.
- Use full commit/parent ids, structured ref presentation, and kind-qualified
  color identity. Shared graph/ref helpers own topology and badge derivation;
  components do not reconstruct them from display strings.
  Branch badges inherit the target node's color unless the ref has an explicit
  color. Use that fill with the theme's panel surface as the foreground.
- Keep only the visible tooltip details reactive. Use bounded repository/hash
  caches, preloaded short stats, and optional avatars; failed avatar loading
  falls back to initials. Load avatars only on tooltip demand; do not prefetch
  visible rows. Recheck successful avatar sessions on a later hover so preload
  can refresh expired local images. Apply `git-avatar-updated` only to its
  repository/commit identity; clearing avatars must preserve file details.
  Do not expose author email. Close floating state before virtual rows disappear.
- Ordinary row clicks expand files; Ctrl/Cmd clicks select for analysis. Menus
  use structured ref capabilities, hierarchical keyboard handling, viewport
  clamping, and connected-opener focus restoration.
- Diff views preserve original text and derive inline ranges from the complete
  changed block. Hunk navigation owns the active block even when scrolling does
  not move; scrolling alone must not overwrite that navigation state.
- Diff syntax highlighting runs on each hunk's old/new sequences independently;
  split highlighted HTML into balanced lines, preserving the correct side's
  syntax state on context rows. Keep signs and whitespace decorations outside
  copied source text; pure insert/delete blocks need only line shading.
- Wrapped side-by-side rows share the maximum measured code height. Measure
  intrinsic code spans, excluding empty stretched counterparts, so rows can
  shrink after resizing. Disconnect observers and cancel animation frames on
  teardown. Mode changes preserve the visible source-row anchor.
- `\ No newline at end of file` annotations retain their side and do not split
  replacement blocks. Core diff parsing and graph topology checks live in
  `tests/gitDiff.test.ts` and `tests/gitCommitGraph.test.ts`.

Sources: `src/lib/gitCommitGraph.ts`, `src/lib/gitCommitRefs.ts`,
`src/lib/gitCommitTooltipSession.ts`, and `src/lib/gitDiff.ts`.
