---
trigger: glob
globs: "**/editor-svelte/**/*.ts, **/editor-svelte/**/*.svelte, **/editor-svelte/**/*.css, **/editor-svelte/vite.config.ts"
---

# Aturan Visual Editor Svelte 5 (`editor-svelte/`)

## Isolasi & Kontrak API (ADR 0001)
- **Dilarang meng-import kode atau tipe dari `../engine/` maupun `../engine-py/`**. Seluruh komunikasi hanya melalui `src/lib/api.ts` ke `/api/*` (di-proxy Vite ke `ENGINE_URL`, default `http://127.0.0.1:5050`).
- `src/lib/catalog.ts` adalah salinan kontrak 11 Node yang wajib sinkron dengan `schema/workflow.schema.json` dan diverifikasi oleh `npm test`.

## Svelte 5 Runes & `@xyflow/svelte`
- Proyek mengaktifkan `compilerOptions: { runes: true }` di `svelte.config.js`. Wajib gunakan runes Svelte 5 (`$state`, `$state.raw`, `$derived`, `$effect`, `$props`, `$props.id()`, `untrack`); dilarang memakai pola Svelte 4 (`export let`, store `$:` reactive statements, `on:click`).
- Gunakan `$state.raw` untuk array `nodes` dan `edges` yang di-bind ke `<SvelteFlow bind:nodes bind:edges>`.
- Penambahan edge pada koneksi baru dikelola lewat `onbeforeconnect` (jangan menambah edge duplikat di `onconnect`, karena `Handle.svelte` `@xyflow/svelte` sudah memanggil `store.addEdge`).
- Sinkronisasi kelas visual edge (`has-error`, `edge-active`, `edge-skipped`) memakai `$effect` + `untrack(() => edges)` dan hanya memperbarui `edges` bila `class` atau `animated` benar-benar berubah.
- Selalu pertahankan `{#key \`${node.id}:${f.key}\`}` pada `ParamField.svelte` dan `{#key \`${exec.id}:${node.id}\`}` pada `ApprovalForm.svelte` agar draft input ter-reset bersih saat berpindah node.

## Bahasa, Styling, & Ikon
- Seluruh label UI, error, status, dan dialog Panduan memakai **Bahasa Indonesia** sesuai `GLOSSARY.md`.
- Gunakan Tailwind CSS v4 (`@theme` di `src/styles.css` + selector `.svelte-flow__*`) dan pertahankan `colorMode="light"` pada `<SvelteFlow>`.
- Ikon dirender lewat `Icon.svelte` dari subset 37 ikon di `src/lib/icons.ts` (tanpa runtime Iconify). Setiap penambahan nama `lucide:*` baru wajib didaftarkan di `icons.ts` dan diverifikasi identik dengan `@iconify-json/lucide` lewat `npm test`.

## Verifikasi Wajib
Setelah mengedit file di `editor-svelte/`, selalu jalankan:
```bash
cd editor-svelte && npm run typecheck && npm test && npm run build
```
