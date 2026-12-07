# Reengineering Visual Editor ke Svelte 5 (Runes) + Tailwind CSS v4 (`editor-svelte/`)

Sebagai pasangan modern untuk reengineering *side-by-side* `alur-in`, antarmuka Visual Editor direkayasa ulang di direktori `editor-svelte/` menggunakan **Vite + Svelte 5 (Runes mode) + `@xyflow/svelte` v1 + Tailwind CSS v4**, tetap mematuhi pemisahan kontrak HTTP API ([ADR 0001](0001-engine-portable-ke-go.md)) dan sistem desain [DESIGN.md](../../DESIGN.md).

## Keputusan

1. **Vite + Svelte 5 SPA (tanpa SvelteKit SSR)**:
   - Visual Editor adalah kanvas kerja interaktif satu layar yang berkomunikasi murni via proxy `/api/*` ke engine. Memakai Vite + `@sveltejs/vite-plugin-svelte` menjaga struktur minimalis seperti `editor/` tanpa overhead server adapter atau routing SvelteKit.
2. **Mode Svelte 5 Runes Ketat (`runes: true`)**:
   - Seluruh komponen dan state kanvas ditulis menggunakan Svelte 5 Runes (`$state`, `$state.raw` untuk array `nodes`/`edges` `@xyflow/svelte`, `$derived`, `$effect`, `$props`, `$props.id()`, `untrack`), serta `setContext`/`getContext` berbasis getter reaktif di `canvas-context.ts`.
3. **`@xyflow/svelte` v1 + Penyesuaian Selector `.svelte-flow__*`**:
   - Memakai port resmi Svelte 5 dari tim xyflow (`<SvelteFlow bind:nodes bind:edges>`, `<SvelteFlowProvider>`, `useSvelteFlow()`, `useNodesInitialized()`).
   - Penambahan edge ditangani langsung oleh `@xyflow/svelte` via `onbeforeconnect` (tidak memanggil `addEdge` ganda di `onconnect`), dan kelas visual edge (`edge-active`, `edge-skipped`, `has-error`) disinkronkan secara idempoten melalui `$effect`.
4. **Komponen `Icon.svelte` Nol-Runtime**:
   - Subset 37 ikon Lucide (`src/lib/icons.ts`) dirender langsung sebagai SVG inline di `Icon.svelte` tanpa dependensi runtime `@iconify/*`, sambil tetap diverifikasi secara otomatis terhadap `@iconify-json/lucide` di `test/editor.test.ts`.

## Considered Options

- **SvelteKit (`adapter-static` / SPA mode)**: Ditolak karena menambah kompleksitas direktori `routes/` dan konfigurasi SvelteKit untuk aplikasi kanvas satu layar yang sudah ideal dengan Vite SPA.
- **Menarik runtime `@iconify/svelte` penuh**: Ditolak karena menambah bobot bundle tanpa manfaat tambahan di atas 37 ikon statis yang sudah terdaftar.

## Consequences

- `editor-svelte/` dapat berbicara langsung baik dengan `engine-py/` (Python FastAPI) maupun `engine/` (Node Hono) lewat proxy `/api/*`.
- Kontrak `editor-svelte/src/lib/catalog.ts` wajib dijaga sinkron dengan `schema/workflow.schema.json` dan diverifikasi melalui `cd editor-svelte && npm test`.
