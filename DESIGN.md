---
name: alur-in Editor
description: Daylight Transit workflow editor combining a high-contrast navy-slate rail, porcelain dot-grid canvas, route-colored station cards, and progressive item inspection.
colors:
  transit: "#0284C7"
  transit-hover: "#0369A1"
  transit-soft: "#E0F2FE"
  transit-whisper: "#F0F9FF"
  transit-ring: "#BAE6FD"
  rail-deep: "#09111F"
  rail: "#0F172A"
  rail-elevated: "#1E293B"
  rail-muted: "#334155"
  canvas: "#F5F7FA"
  surface: "#FFFFFF"
  surface-subtle: "#F8FAFC"
  border: "#E2E8F0"
  border-strong: "#CBD5E1"
  ink: "#0F172A"
  ink-muted: "#475569"
  ok: "#15803D"
  ok-edge: "#16A34A"
  fail: "#DC2626"
  skip: "#64748B"
  waiting: "#0F766E"
  dirty: "#D97706"
  tone-trigger: "#B45309"
  tone-http: "#0369A1"
  tone-if: "#4338CA"
  tone-merge: "#6D28D9"
  tone-code: "#15803D"
  tone-llm: "#C2410C"
  tone-agent: "#BE185D"
  tone-subworkflow: "#0E7490"
  tone-knowledge: "#047857"
  tone-approval: "#0F766E"
  tone-result: "#1E293B"
typography:
  display:
    fontFamily: "Manrope, system-ui, -apple-system, BlinkMacSystemFont, sans-serif"
    fontSize: "16px"
    fontWeight: 800
    lineHeight: 1.25
    letterSpacing: "-0.025em"
  headline:
    fontFamily: "Manrope, system-ui, -apple-system, BlinkMacSystemFont, sans-serif"
    fontSize: "14px"
    fontWeight: 800
    lineHeight: 1.3
  title:
    fontFamily: "Manrope, system-ui, -apple-system, BlinkMacSystemFont, sans-serif"
    fontSize: "13px"
    fontWeight: 700
    lineHeight: 1.4
  body:
    fontFamily: "Manrope, system-ui, -apple-system, BlinkMacSystemFont, sans-serif"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: "Manrope, system-ui, -apple-system, BlinkMacSystemFont, sans-serif"
    fontSize: "11px"
    fontWeight: 700
    lineHeight: 1.3
  mono:
    fontFamily: "JetBrains Mono, ui-monospace, SFMono-Regular, Menlo, monospace"
    fontSize: "12px"
    fontWeight: 400
    lineHeight: 1.5
    fontFeature: "tabular-nums"
rounded:
  sm: "6px"
  md: "8px"
  lg: "10px"
  xl: "12px"
  card: "14px"
  full: "9999px"
spacing:
  1: "4px"
  2: "8px"
  3: "12px"
  4: "16px"
  5: "20px"
  6: "24px"
components:
  button-primary:
    backgroundColor: "{colors.transit}"
    textColor: "{colors.surface}"
    typography: "{typography.title}"
    rounded: "{rounded.full}"
    padding: "6px 16px"
  button-primary-hover:
    backgroundColor: "{colors.transit-hover}"
  button-secondary:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    typography: "{typography.title}"
    rounded: "{rounded.full}"
    padding: "6px 14px"
  input-field:
    backgroundColor: "{colors.surface-subtle}"
    textColor: "{colors.ink}"
    typography: "{typography.body}"
    rounded: "{rounded.md}"
    padding: "8px 12px"
  node-card:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.card}"
    width: "236px"
  status-badge:
    backgroundColor: "{colors.transit-soft}"
    textColor: "{colors.transit-hover}"
    typography: "{typography.label}"
    rounded: "{rounded.full}"
    padding: "2px 10px"
  sidebar-rail:
    backgroundColor: "{colors.rail}"
    textColor: "{colors.surface}"
    width: "264px"
  inspector-panel:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    width: "384px"
---

# Design System: alur-in Editor

## Overview

**Creative North Star: "Peta Rute Siang (Daylight Transit)"**

The alur-in Editor models DAG workflow orchestration after a modern daylight transit map (`seed:b6f210532df5a5a1`). A high-contrast navy-slate navigation rail anchors the left edge while a bright porcelain dot-grid canvas keeps multi-branch workflows immediately legible in sunlit offices and projector demos. Each workflow Node reads like a transit station card: a saturated category route ribbon with an inline step index at the top, a human-friendly title and plain-language summary in the middle, and live execution telemetry along the bottom edge.

Instead of confronting non-technical stakeholders with raw JSON payloads or marketing chrome, the interface stages complexity progressively. Running a workflow drives animated sky-cobalt data packets along active Bezier tracks, pulses running or approval-waiting stations, and opens the right inspector in "Ringkasan Mudah" view before offering "JSON Teknis" inspection. Both the React (`editor/`) and Svelte 5 (`editor-svelte/`) editors implement identical tokens, layout geometry, and motion semantics across `@xyflow/react` and `@xyflow/svelte`.

**Key Characteristics:**
- High-contrast navy-slate navigation rail paired with a bright porcelain dot-grid canvas and crisp white toolbar and inspector surfaces.
- Thirteen workflow Node types grouped into eleven high-contrast route ribbon tones with human-friendly labels (`friendlyLabel`) and plain-language summaries (`plainSummary`).
- Live execution choreography with animated SVG data packets on running connections, pulsing station rings, and progressive "Ringkasan Mudah" vs "JSON Teknis" item inspection.

## Colors

A daylight-first palette pairing an authoritative navy-slate navigation anchor with bright porcelain work surfaces, sky-cobalt transit actions, and eleven route-coded station headers.

### Primary
- **Transit Sky-Cobalt** (`#0284C7`): Primary execution action (`Jalankan`), active workflow/history item highlight on the left rail, active connection pulse, focus outline ring, and selected tab text.
- **Transit Deep** (`#0369A1`): Hover fill for primary actions, running status badge text, and the HTTP Request route header.
- **Transit Soft & Whisper** (`#E0F2FE`, `#F0F9FF`): Tinted containers for running status pills, handle hover fills, and welcome/inspector icon badges.
- **Transit Ring** (`#BAE6FD`): Text selection highlight (`::selection`), dark-rail focus outline (`focus-visible`), and onboarding banner border.

### Secondary
- **Semantic Status Tones**: Emerald OK (`#15803D`) and Active Edge Green (`#16A34A`) for completed steps and traversed paths; Approval Teal (`#0F766E`) for human-in-the-loop waiting states; Crimson Fail (`#DC2626`) for validation errors and failed executions; Amber Dirty (`#D97706`) for unsaved workflow indicators; Slate Skip (`#64748B`) for skipped nodes.
- **Eleven Station Route Ribbons**: Full-bleed solid header fills with white text (`#FFFFFF`) and high-contrast borders across all 13 Node types: Trigger (`#B45309`), HTTP (`#0369A1`), If (`#4338CA`), Merge (`#6D28D9`), Code (`#15803D`), LLM (`#C2410C`), Agent (`#BE185D`), Sub-Workflow (`#0E7490`), Knowledge (`#047857`), Approval (`#0F766E`), and Result (`#1E293B`).

### Neutral
- **Rail Deep & Rail** (`#09111F`, `#0F172A`): Left sidebar background, border divider, and mobile drawer backdrop tint.
- **Rail Elevated & Rail Muted** (`#1E293B`, `#334155`): Elevated cards, node palette tiles, and hover rows inside the dark navigation rail.
- **Canvas** (`#F5F7FA`): Root viewport and dotted DAG workspace surface.
- **Surface & Surface Subtle** (`#FFFFFF`, `#F8FAFC`): Top toolbar, right inspector panel, station card body, and subtle input/footer containers.
- **Border & Border Strong** (`#E2E8F0`, `#CBD5E1`): Crisp 1px structural dividers, input strokes, scrollbar thumbs, and `22px` canvas dot markers.
- **Ink & Ink Muted** (`#0F172A`, `#475569`): Primary high-contrast body/title ink and secondary metadata/helper copy.

### Named Rules
**The Single Primary Transit Rule.** Sky-Cobalt (`#0284C7`) is reserved for the single primary `Jalankan` action button, active rail selection, and live execution flow; secondary toolbar actions stay outlined in white surface pills.
**The Route Ribbon Rule.** Every Node card displays its category route color exclusively in a solid header ribbon with white text and step index badge (`01`), keeping the card body pure white (`#FFFFFF`) for maximum text legibility.

## Typography

**Display Font:** Manrope (self-hosted WOFF2, weights 400–800; fallback `system-ui, -apple-system, BlinkMacSystemFont, sans-serif`)
**Body Font:** Manrope (self-hosted WOFF2, weights 400–800; fallback `system-ui, -apple-system, BlinkMacSystemFont, sans-serif`)
**Label/Mono Font:** JetBrains Mono (self-hosted WOFF2, weights 400–600, `tabular-nums`; fallback `ui-monospace, SFMono-Regular, Menlo, monospace`)

**Character:** Warm geometric clarity in `Manrope` makes Indonesian human-friendly labels, step titles, and guidance immediately approachable for non-technical viewers, while `JetBrains Mono` with `tabular-nums` anchors technical identifiers, expressions, JSON payloads, and live counts.

### Hierarchy
- **Display** (800, `16px` sidebar brand / `18px` welcome heading, line-height `1.25`, letter-spacing `-0.025em`): Brand wordmark `alur-in` and welcome hero title.
- **Headline** (800, `14px`, line-height `1.3`): Inspector panel titles (`Ringkasan Alur`, node `friendlyLabel`) and station card titles (`humanizeNodeId`).
- **Title** (700, `13px`, line-height `1.4`): Primary/secondary action buttons, input field headings, and sub-section labels.
- **Body** (400, `14px` root / `12px–13px` dense UI, line-height `1.5`): Plain-language hints (`plainHint`), node summaries (`plainSummary`), and easy-view item rows.
- **Label** (700, `11px`, line-height `1.3`): Status pills (`StatusBadge`), multi-output branch chips (`Ya · true`, `Setuju · approved`), and section micro-headers.
- **Mono** (400–600, `10px–12px`, `tabular-nums`): Node IDs, `{{ json.* }}` expressions, cron strings, endpoint paths, code editor textareas, timestamps, and item/duration counters.

### Named Rules
**The Monospace Technical Boundary Rule.** Only technical artifacts—Node IDs, expressions, URLs, code snippets, JSON payloads, timestamps, and numeric counters—render in `JetBrains Mono` with `tabular-nums`; all human-readable titles, hints, and status labels stay in `Manrope`.

## Layout

The application occupies a full-viewport `100vh × 100vw` (`overflow-hidden`) three-column shell optimized for `1440×900` desktop presentations:
- **Left Navigation Rail (`264px` fixed on `lg+`)**: `60px` brand header, workflow list + inline `+ Buat Baru` form, 3-group task palette (`Mulai Dari Mana`, `Proses & AI`, `Cabang & Hasil`) in a 2-column grid, and execution history list with inline delete confirmation.
- **Center Transit Canvas (`flex-1 min-w-0`)**: `60px` top toolbar (drawer trigger on mobile, editable workflow name input, interactive status pill on `xl+`, `Knowledge` & `Panduan` pill triggers, `Hapus`, `Simpan`, and primary `Jalankan` pill), contextual status/error strip (`py-2`), and full-height flow pane (`22px × 22px` radial dot grid with `1.35px` `#CBD5E1` dots), bottom-left step/route legend pill (`bottom-3 left-14`), and empty-workflow onboarding tip pill (`top-4`).
- **Right Inspector Panel (`384px` fixed on `lg+`, `max-w-[92vw]` on mobile)**: `60px` header, 2-column segmented tab switcher (`Siapkan & Jalankan` / `Hasil Alur` for workflow overview; `Pengaturan` / `Data & Hasil` for selected nodes), and `16px` padded scrollable body with `16px` vertical section spacing (`space-y-4`).
- **Responsive Collapse (`< 1024px`)**: Both side panels slide smoothly (`200ms ease-out`) as fixed off-canvas drawers over a `bg-pine-950/40 backdrop-blur-[1px]` scrim.

## Elevation & Depth

Surfaces rely on crisp `1px` borders (`#E2E8F0` and `#CBD5E1`) to define structural columns at rest, reserving directional slate shadows and translucent focus/pulse rings for floating station cards, active selection, and live execution feedback.

### Shadow Vocabulary
- **Station Resting** (`box-shadow: 0 4px 14px rgba(15, 23, 42, 0.06)`): Default `AlurNode` card elevation above the dotted canvas.
- **Station Hover** (`box-shadow: 0 10px 24px rgba(2, 132, 199, 0.12)`): Hover lift paired with `#0284C7` border transition.
- **Station Selected** (`box-shadow: 0 10px 24px rgba(2, 132, 199, 0.16)`): Active focused node combined with a `2px` `#0284C7` border and `ring-4` category halo (`25%` opacity).
- **Station Error** (`box-shadow: 0 6px 18px rgba(220, 38, 38, 0.16)`): Validation-error node card on `#FEF2F2` tint with `2px` `#DC2626` border.
- **Running Ring Pulse** (`alurRunningRing`: `0 0 0 3px..6px rgba(2, 132, 199, 0.18..0.28), 0 8px 20px..0 10px 24px rgba(2, 132, 199, 0.14..0.22)`): `1.6s` infinite pulse on executing stations, paired with an internal horizontal shimmer (`alurShimmer` `1.4s`).
- **Waiting Ring Pulse** (`alurWaitingRing`: `0 0 0 3px..6px rgba(13, 148, 136, 0.18..0.28), 0 8px 20px..0 10px 24px rgba(13, 148, 136, 0.12..0.20)`): `2s` infinite teal pulse on stations awaiting human approval.
- **Primary Run CTA** (`box-shadow: 0 2px 8px rgba(2, 132, 199, 0.28)`): Subtle lift under the `Jalankan` pill button.
- **Canvas Controls** (`box-shadow: 0 4px 12px rgba(15, 23, 42, 0.08)`): Floating React Flow / Svelte Flow zoom controls (`10px` radius).

### Named Rules
**The Crisp Border & Motion-State Rule.** Static panels remain flat with `1px` borders; shadows and animated rings appear only on floating canvas stations, primary action emphasis, and live `running`/`waiting`/`error` states—and all continuous animations disable cleanly under `prefers-reduced-motion: reduce`.

## Shapes

A clear, nested corner hierarchy softens interactive controls while keeping dense inspector forms structured:
- **Pills & Ports (`9999px`)**: Toolbar action buttons (`Knowledge`, `Panduan`, `Simpan`, `Jalankan`), `StatusBadge` pills, multi-output branch tags, floating canvas legend pill, and `12px` circular connection handles.
- **Station Cards & Dialogs (`14px`)**: `AlurNode` card shell (`rounded-[14px]`) with `12px` inner top/bottom header and footer caps, plus `KnowledgeDialog` and `GuideDialog` modals.
- **Grouped Containers (`10px–12px`)**: `12px` for `RunForm`, `ApprovalForm`, and empty-state dashed cards; `10px` for segmented tab tracks, `ItemsViewer` accordions, info/error callouts, and flow controls.
- **Form Fields & Rail Items (`8px`)**: Inputs, textareas, selects, rail palette tiles, and execution history items.
- **Nested Micro-Pills (`6px`)**: Palette icon badges, `ItemsViewer` inner key/value rows, and view-mode toggle buttons.

## Components

### Buttons
- **Shape:** Full pill (`9999px` radius) in the top toolbar and inline badges; `8px` radius inside forms and the dark left rail.
- **Primary:** Sky-cobalt `#0284C7` background, pure white `#FFFFFF` bold `13px` text, `6px 16px` padding, subtle sky shadow (`0 2px 8px rgba(2, 132, 199, 0.28)`).
- **Hover / Focus:** Transitions (`all`) to `#0369A1` on hover, `scale(0.98)` on press, and `2px solid #0284C7` focus-visible outline (`2px` offset); dark-rail buttons use `#BAE6FD` focus outlines.
- **Secondary / Danger:** Crisp white `#FFFFFF` pills with `#CBD5E1` border and `#0F172A` text that shift border and text to `#0284C7` on hover; destructive actions use `#DC2626` border/text tints with inline confirmation.

### Chips & Status Badges
- **Style:** Full-pill (`9999px` radius), `1px` semantic border, `11px` bold `Manrope`, `2px 10px` padding (`StatusBadge`), paired with a `12px` Lucide icon (`animate-spin` when `running`).
- **States:** `running` (`#E0F2FE` / `#0369A1`), `success` (`#DCFCE7` / `#15803D`), `failed` (`#FEE2E2` / `#B91C1C`), `waiting` (`#CCFBF1` / `#0F766E`), and `skipped` (`#F1F5F9` / `#475569`). Multi-output station branch chips highlight `Ya · true` / `Setuju · approved` in emerald and `Tolak · rejected` in crimson.

### Cards / Containers
- **Corner Style:** `14px` outer radius (`min-width: 236px`, `max-width: 276px`) with `12px` inner header/footer radii on `AlurNode`.
- **Background:** Pure white `#FFFFFF` station body (`12px 14px` padding) with a full-width colored category ribbon header (`8px 12px` padding) and optional `#F8FAFC` live execution footer (`8px 14px` padding).
- **Shadow Strategy:** Resting `0 4px 14px rgba(15, 23, 42, 0.06)`, hover/selected sky lift, and `2px dashed` muted border (`opacity: 0.8`) when `skipped`.
- **Progressive Inspector (`ItemsViewer`):** Collapsible `#F8FAFC` accordion (`10px` radius) defaulting to `"Ringkasan Mudah"` key-value cards before `"JSON Teknis"` monospace preview.

### Inputs / Fields
- **Style:** `#F8FAFC` background, `1px solid #CBD5E1` border, `8px` radius, `8px 12px` padding; monospace `12px` for text/number/credential/workflow/collection/code/JSON fields.
- **Focus:** Shifts background to `#FFFFFF`, border to `#0284C7`, and applies `box-shadow: 0 0 0 2px rgba(2, 132, 199, 0.25)`.
- **Commit Behavior:** Text, JSON, code, and number parameters commit on `onBlur` (deleting optional keys when empty) while selects commit immediately on `onChange`.

### Navigation
- **Left Rail:** `264px` fixed `#0F172A` sidebar (`border-r #09111F`) with `60px` header, active workflow/execution rows highlighted in solid `#0284C7` with `ring-1 ring-white/25`, and a `2-column` categorized Node palette.
- **Top Toolbar & Inspector:** `60px` crisp white header bar (`border-b #E2E8F0`) paired with a `384px` right inspector using a `#F5F7FA` segmented tab pill container (`4px` padding, `8px` active white tab).

### Signature Component: Animated Transit Edge (`AlurEdge`)
- **Style:** Bezier path (`2.25px` `#94A3B8` at rest, `3px` `#0284C7` on hover, `3px` `#0F172A` when selected, `2.75px` `#16A34A` when traversed with data, `1.75px` `5 5` dashed `#CBD5E1` when skipped, `2.75px` `8 6` dashed `#DC2626` on validation error).
- **Live Packet Animation:** When a source node succeeds and its target node is `running`, the path switches to `3.25px` `10 6` dashed `#0284C7` (`alurRouteFlow` `0.7s linear infinite`) and renders an SVG `<circle class="edge-packet" r="5" fill="#0284C7" stroke="#FFFFFF" stroke-width="2">` traversing the Bezier curve via `<animateMotion dur="0.95s" repeatCount="indefinite" />` (hidden under `prefers-reduced-motion: reduce`).

## Do's and Don'ts

### Do:
- **Do** keep `Manrope` for all human-facing prose, friendly node labels, and UI controls, and `JetBrains Mono` (`tabular-nums`) strictly for Node IDs, expressions, URLs, code, JSON, timestamps, and counters.
- **Do** preserve the single primary sky-cobalt (`#0284C7`) `Jalankan` CTA hierarchy and outline pill treatment for secondary toolbar actions.
- **Do** maintain identical CSS tokens, `TONE_CLASSES`, motion keyframes, and `prefers-reduced-motion` rules across both `editor/` and `editor-svelte/`.
- **Do** stage item inspection with `"Ringkasan Mudah"` key-value cards before `"JSON Teknis"` raw payloads, and preserve `onBlur` parameter commits.

### Don'ts:
- **Don't** introduce dark canvas themes, decorative gradients, or marketing/landing chrome that compete with the porcelain Daylight Transit workspace.
- **Don't** move category route colors out of the `AlurNode` header ribbon onto the entire card background, which reduces summary legibility.
- **Don't** import code or types from `engine/` or `engine-py/` into either editor (ADR 0001), or add external icon runtime dependencies to `editor-svelte/` beyond the verified 37-icon Lucide subset.
