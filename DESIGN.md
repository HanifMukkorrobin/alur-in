---
name: alur-in Editor
description: A tactile, high-density workflow editor and node inspector built with React Flow / Svelte Flow and Tailwind CSS.
colors:
  pine-950: "#142C23"
  pine-900: "#1B3B2F"
  pine-800: "#265242"
  pine-700: "#316653"
  pine-200: "#B8D4C5"
  pine-100: "#D8EAE0"
  canvas: "#F4F5F0"
  surface: "#FFFFFF"
  surface-subtle: "#FAFAF7"
  border: "#D8DCD3"
  border-strong: "#C2C8BC"
  ink: "#16241D"
  ink-muted: "#4A5D52"
  coral: "#C84B31"
  coral-hover: "#B03E26"
  coral-soft: "#FDF1EE"
  ok: "#166534"
  fail: "#DC2626"
  skip: "#64748B"
typography:
  display:
    fontFamily: "Public Sans, system-ui, -apple-system, sans-serif"
    fontSize: "16px"
    fontWeight: 700
    lineHeight: 1.2
  body:
    fontFamily: "Public Sans, system-ui, -apple-system, sans-serif"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.5
  mono:
    fontFamily: "JetBrains Mono, ui-monospace, monospace"
    fontSize: "12px"
    fontWeight: 400
    lineHeight: 1.4
rounded:
  sm: "5px"
  DEFAULT: "6px"
  lg: "8px"
  full: "9999px"
spacing:
  px: "1px"
  1: "4px"
  2: "8px"
  3: "12px"
  4: "16px"
  5: "20px"
  6: "24px"
components:
  button-primary:
    backgroundColor: "{colors.coral}"
    textColor: "{colors.surface}"
    rounded: "{rounded.sm}"
    padding: "6px 12px"
  button-surface:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.sm}"
    padding: "6px 10px"
  input-field:
    backgroundColor: "{colors.surface-subtle}"
    textColor: "{colors.ink}"
    rounded: "{rounded.sm}"
    padding: "6px 10px"
  node-card:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.DEFAULT}"
    border: "{colors.border-strong}"
---

# Design System: alur-in Editor

## Overview

**Creative North Star: "The Editorial Sanctuary"**

The alur-in Editor combines high-density operational clarity with a tactile, paper-like workshop aesthetic. Built around deep forest pines (`#1B3B2F`), warm canvas backdrops (`#F4F5F0`), and decisive terracotta action accents (`#C84B31`), the interface treats workflow orchestration as a precise, calm editorial craft. Every interaction—from node connection routing to instant parameter blur-commits—prioritizes reliability, speed, and immediate legibility.

**Key Characteristics:**
- Deep pine sidebars paired with crisp white card surfaces and dark slate typography.
- Monospace integration for all code snippets, endpoint paths, and execution metrics.
- Color-coded node tones and edge states (success, failed, skipped, active) mirroring backend execution snapshots.

## Colors

The palette grounds technical workflows in organic botanical tones paired with high-contrast alert indicators.

### Primary
- **Pine 900** (#1B3B2F): Primary sidebar and active branding anchor.
- **Coral** (#C84B31): Primary action accent for execution and high-priority triggers.

### Neutral
- **Canvas** (#F4F5F0): Root viewport and workspace backdrop.
- **Surface** (#FFFFFF): Card, inspector, and header container background.
- **Surface Subtle** (#FAFAF7): Secondary container and alternating row background.
- **Border** (#D8DCD3): Standard divider and container outline stroke.
- **Border Strong** (#C2C8BC): Focused interactive element stroke.
- **Ink** (#16241D): Primary high-contrast typography and icon color.
- **Ink Muted** (#4A5D52): Secondary descriptions, hints, and metadata.

### Named Rules
**The Tone Badge Rule.** Every node type carries an assigned botanical/functional tone (`trigger`, `http`, `if`, `merge`, `code`, `llm`, `agent`, `approval`, `result`) with distinct header and badge styling to immediately communicate node semantics across complex DAGs.

## Typography

**Display Font:** Public Sans (with system-ui, -apple-system, sans-serif)
**Body Font:** Public Sans (with system-ui, -apple-system, sans-serif)
**Mono Font:** JetBrains Mono (with ui-monospace, SFMono-Regular, Menlo, monospace)

**Character:** Clean, robust sans-serif styling for structural labels paired with high-precision monospace type for expressions, JSON payloads, and workflow IDs.

### Hierarchy
- **Display / Header** (700, 16px, line-height 1.2): Workflow names and primary headers.
- **Title** (600, 14px, line-height 1.4): Section titles and node labels.
- **Body** (400, 14px, line-height 1.5): Standard prose and parameter descriptions.
- **Label / Mono** (400, 11px-12px, JetBrains Mono): Code snippets, status badges, and execution metrics.

### Named Rules
**The Monospace Expression Rule.** All expressions (`{{ json.* }}`), endpoints, and code blocks strictly render in JetBrains Mono to distinguish dynamic runtime data from static UI chrome.

## Layout

The workspace is organized into a three-column master-canvas-inspector layout:
- **Sidebar (Left, 256px)**: Workflow list, create drawer, node catalog, and execution history.
- **Canvas (Center, flex-1)**: React Flow (`@xyflow/react` pada `editor/`) atau Svelte Flow (`@xyflow/svelte` pada `editor-svelte/`) interactive DAG surface with custom `AlurNode` components and dot grid background (`#C8CEC3`). Styling kanvas mendukung selector `.react-flow__*` dan `.svelte-flow__*` secara identik.
- **Panel (Right, 372px)**: Context-aware node parameter editor and global run/execution inspector.
- **Responsive Navigation**: Full drawer toggles on mobile viewports (`lg:hidden`).

## Elevation & Depth

The interface relies on crisp tonal borders and subtle structural shadows rather than deep drop shadows.

### Shadow Vocabulary
- **Card Shadow** (`box-shadow: 0 1px 3px rgba(22, 36, 29, 0.06)`): Standard node resting state.
- **Selected Shadow** (`box-shadow: 0 4px 12px rgba(27, 59, 47, 0.14)`): Active focused node elevation.
- **Controls Shadow** (`box-shadow: 0 2px 6px rgba(22, 36, 29, 0.07)`): React Flow navigation controls.

### Named Rules
**The Flat-At-Rest Rule.** Nodes and panels remain flat and border-defined at rest, elevating only through deliberate border darkening and refined shadow lift upon selection or error states.

## Shapes

Form geometry emphasizes subtle rounding (`5px` to `8px` radii) for a balanced software ergonomics profile:
- **Standard Nodes & Containers**: 6px radius (`rounded-[6px]`).
- **Inputs, Buttons, Badges**: 5px radius (`rounded-[5px]`).
- **Pills & Circular Handles**: Fully rounded (`9999px`).

## Components

### Buttons
- **Shape:** Subtle rounding (5px radius)
- **Primary:** Coral background (`#C84B31`), white text, medium weight, 6px 12px padding.
- **Hover / Focus:** Coral hover (`#B03E26`), outline ring focus (`2px solid var(--color-pine-800)`).
- **Secondary / Ghost:** White/subtle background with border-strong outline and ink text.

### Inputs / Fields
- **Style:** Surface-subtle background (`#FAFAF7`), border-strong stroke, 5px radius.
- **Focus:** Border shifts to pine-800 with subtle shadow ring.
- **Blur Commit:** Text parameter changes commit on blur to prevent incomplete JSON parsing errors during typing.

### Cards / Containers
- **Corner Style:** 6px radius (`rounded-[6px]`)
- **Background:** Crisp white (`#FFFFFF`) with border-strong (`#C2C8BC`) border.
- **Internal Padding:** Compact 2.5 to 3 spacing units for high information density.

### Navigation
- **Sidebar:** Fixed 256px width, pine-900 background (`#1B3B2F`), white/pine-100 typography.
- **Header:** 56px height (`h-14`), white surface background, border bottom divider.

## Do's and Don'ts

### Do:
- **Do** use JetBrains Mono for all parameters containing expressions or JSON payloads.
- **Do** preserve immediate blur-commit behavior on text and JSON input fields.
- **Do** maintain the 3-column layout rhythm across desktop viewports.

### Don'ts:
- **Don't** introduce heavy component kits or gradients that clash with the editorial canvas aesthetic.
- **Don't** render un-prefixed class names in custom components.
- **Don't** bypass the Zod schema validation contract when updating node parameters.
