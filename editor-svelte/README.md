# alur-in Visual Editor (Svelte 5 Runes + Tailwind CSS v4)

Implementasi **Visual Editor** `alur-in` berbasis **Vite + Svelte 5 (Runes mode) + `@xyflow/svelte` v1 + Tailwind CSS v4**, terhubung ke engine (`engine-py/` maupun `engine/`) murni melalui proxy HTTP `/api/*` ([ADR 0001](../docs/adr/0001-engine-portable-ke-go.md), [ADR 0007](../docs/adr/0007-reengineering-editor-svelte5-runes.md)).

## Menjalankan Editor

Jalankan salah satu engine terlebih dahulu di port `5050` (atau set `ENGINE_URL`), lalu:

```bash
cd editor-svelte
npm install
npm run dev                        # http://localhost:5173
```

Mengubah alamat atau API key engine:

```bash
ENGINE_URL=http://127.0.0.1:5050 ENGINE_API_KEY=kunci-anda npm run dev
```

## Struktur Proyek (`src/`)

- `src/lib/catalog.ts`: Salinan kontrak 11 Node (`CATALOG`, `CATEGORIES`, `workflowShape`, `summarizeParams`) yang diverifikasi terhadap `schema/workflow.schema.json`.
- `src/lib/api.ts`: Client HTTP tipis ke `/api/*`.
- `src/lib/icons.ts` & `src/lib/components/Icon.svelte`: Subset 37 ikon Lucide inline SVG tanpa runtime Iconify.
- `src/lib/canvas-context.ts`: Context reaktif berbasis getter untuk `AlurNode.svelte`.
- `src/lib/components/`: Komponen Svelte 5 runes (`EditorShell.svelte`, `AlurNode.svelte`, `Sidebar.svelte`, `GuideDialog.svelte`, `Panel.svelte`, `ParamField.svelte`, `ApprovalForm.svelte`, `RunForm.svelte`, `ItemsViewer.svelte`, `ErrorList.svelte`, `ToolCalls.svelte`, `StatusBadge.svelte`, `CopyButton.svelte`).
- `src/styles.css`: Token tema `@theme` ("The Editorial Sanctuary" dari [DESIGN.md](../DESIGN.md)) dan styling `.svelte-flow__*`.

## Verifikasi & Build

```bash
cd editor-svelte
npm run typecheck                  # svelte-check (0 errors, 0 warnings)
npm test                           # Verifikasi kontrak catalog.ts & subset 37 ikon Lucide
npm run build                      # Build produksi Vite
```
