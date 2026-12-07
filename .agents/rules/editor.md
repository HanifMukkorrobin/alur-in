---
trigger: glob
globs: "**/editor/**/*.ts, **/editor/**/*.tsx, **/editor/**/*.css, **/editor/vite.config.ts"
---

# Aturan Visual Editor (`editor/`)

## Isolasi & Kontrak API (ADR 0001)
- **Dilarang meng-import kode atau tipe dari `../engine/`**. Seluruh komunikasi dengan engine hanya lewat `editor/src/api.ts` ke prefix `/api/*` (diteruskan oleh `editor/vite.config.ts` ke `ENGINE_URL`, default `http://127.0.0.1:5050`).
- `editor/src/catalog.ts` menyimpan salinan kontrak node (`NodeType`, `CATALOG`, tipe `Workflow`/`Execution`/`ValidationError`). Setiap perubahan di `engine/src/schema.ts` harus disinkronkan secara manual ke `catalog.ts` (`label`, `outputs`, `trigger`, `defaults`, `fields`).

## Perilaku Canvas & Panel (`App.tsx`, `Panel.tsx`, `styles.css`)
- Pertahankan semua teks UI, label tombol, pesan status, dan hint dalam **Bahasa Indonesia** yang konsisten dengan `GLOSSARY.md`.
- Tombol **Jalankan** (`run()`) wajib memvalidasi JSON input, lalu memanggil `save()` (`PUT /workflows/:id`) terlebih dulu; jika `save()` gagal (status 400), jangan jalankan workflow.
- **Mapping Error Validasi**:
  - `e.node` memicu kelas `.has-error` pada node terkait dan menampilkan daftar error di `Panel`.
  - `e.connection` adalah indeks array `edges[]` pada saat `save()` dipanggil; petakan ke `edges[e.connection]?.id` untuk memberi kelas `.has-error` dan `animated: true` pada edge terkait.
- **Form Parameter (`ParamField`)**:
  - Commit perubahan nilai teks/textarea/code/json saat `onBlur` (bukan tiap keystroke) agar JSON setengah jadi tidak langsung diparse.
  - Jika `field.optional` bernilai `true` dan input dikosongkan (`""`), kirim `undefined` agar key parameter dihapus dari `params`.
  - Selalu pertahankan `key={`${node.id}:${f.key}`}` pada `ParamField` agar state input di-reset ketika user berpindah node.
- **Rename ID Node**:
  - Validasi kecocokan `/^[\w-]+$/` dan keunikan di `nodes[]`.
  - Saat rename berhasil, perbarui juga `source` dan `target` di seluruh `edges[]` serta `selectedId`.
- **Overlay Execution**:
  - Hasil eksekusi (baik dari Run maupun dari daftar Riwayat) ditampilkan di atas canvas yang sedang terbuka berdasarkan kecocokan `node.id` — jangan menimpa graph yang sedang diedit saat membuka riwayat Execution.
  - Tidak ada progres eksekusi live (di luar scope).
- **Styling & Ikon**: Gunakan Tailwind CSS (`@tailwindcss/vite`, token `@theme` di `editor/src/styles.css`) + Iconify (`@iconify/react`, subset ikon Lucide yang dipakai didaftarkan di `editor/src/icons.ts` — jika menambah nama ikon `lucide:*` baru di kode, wajib tambahkan ke `icons.ts` dan diverifikasi lewat `npm test`), serta pertahankan `forceColorMode="light"` pada `<ReactFlow>`. Jangan menambah komponen UI library berat (MUI/AntD/Chakra) kecuali diminta.

## Verifikasi Wajib
Setelah mengedit file di `editor/`, selalu jalankan:
```bash
cd editor && npm run typecheck && npm test && npm run build
```
