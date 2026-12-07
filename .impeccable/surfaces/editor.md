---
version: 1
slug: "editor"
primary_target: "editor"
related_targets:
  - "editor/src/App.tsx"
  - "editor/src/AlurNode.tsx"
  - "editor/src/Sidebar.tsx"
  - "editor/src/Panel.tsx"
  - "editor/src/styles.css"
  - "editor-svelte/src/lib/components/EditorShell.svelte"
  - "editor-svelte/src/lib/components/AlurNode.svelte"
  - "editor-svelte/src/lib/components/Sidebar.svelte"
  - "editor-svelte/src/lib/components/Panel.svelte"
  - "editor-svelte/src/styles.css"
---

# Surface Brief: editor

- **Scope**: Visual Workflow Editor (`editor/` dan `editor-svelte/`) pada `http://localhost:5173`
- **Mode**: Operate (code-led)
- **Audience & Job**: Pengguna non-teknis & manajemen saat demo atau mengoperasikan Workflow sehari-hari (memahami langkah alur kerja, input, persetujuan, dan hasil dalam bahasa ramah manusia tanpa takut JSON mentah) serta developer internal (merakit DAG 13 Node, mengedit parameter/Expression/kode JS, menjalankan Run, memantau progres WebSocket live, dan menginspeksi payload Item).
- **Constraints**: Bahasa Indonesia sesuai `GLOSSARY.md` (istilah kontrak Workflow, Node, Output, Connection, Item, Expression, Credential, Trigger, LLM Node, Agent Node, Approval Node, Result Node, Execution tetap dijaga sambil diberi keterangan ramah awam), isolasi total dari `engine/` & `engine-py/` (ADR 0001), sinkron 13 Node di `catalog.ts` & `schema/workflow.schema.json`, verifikasi subset ikon Lucide via `npm test`, save-before-run, commit param `onBlur`, overlay Execution berbasis `node.id`, serta `prefers-reduced-motion`.

## Direction contract

THESIS: Editor workflow beridentitas Peta Rute Siang (Daylight Transit) yang membaca alur DAG seperti peta jalur stasiun modern — setiap Node tampil sebagai kartu stasiun berlabel peran ramah awam dengan pita warna rute di kepala kartu, tersambung jalur Connection beranimasi paket data saat berjalan, dan inspektor bertahap yang menyajikan ringkasan visual mudah sebelum JSON mentah.

OWN-WORLD: Sidebar kiri navy-slate terang-kontras (`#0F172A`, teks `#F1F5F9`, penanda aktif sky-cobalt `#0284C7`); kanvas porselen terang (`#F5F7FA`) ber-grid titik halus (`#CBD5E1`); header & inspektor putih bersih (`#FFFFFF`) dengan garis batas crisp (`#E2E8F0`); satu tombol primer sky-cobalt (`#0284C7`, hover `#0369A1`) untuk Jalankan sementara aksi sekunder memakai tombol kapsul/karton outline; 11 nada kategori Node memakai pita kepala warna penuh berkontras tinggi; tipografi `Manrope` (self-hosted) untuk seluruh antarmuka ramah baca dan `JetBrains Mono` (tabular-nums) khusus untuk Expression `{{ json.* }}`, ID teknis, endpoint, kode JS, dan payload JSON.

STORY: Pengguna non-teknis membuka editor dan langsung memahami alur Workflow aktif dari kartu langkah berbahasa sehari-hari (mis. "Terima Tiket Masuk" → "Asisten AI" → "Loket Persetujuan") serta status Execution live tanpa perlu membaca JSON terlebih dulu; menekan Jalankan memicu animasi aliran paket di jalur Connection dan denyut Node yang sedang berjalan, memunculkan kartu Persetujuan yang jelas, dan membuka inspektor "Ringkasan Mudah" di panel kanan sebelum opsi detail teknis JSON.

FIRST VIEWPORT: Layar penuh 100vh (`1440×900` desktop) dibagi 3 kolom: rail kiri `264px` (`#0F172A`) berisi identitas `alur-in`, daftar Workflow + form `+ Baru`, katalog langkah ramah awam 13 Node dikelompokkan berdasarkan tugas ("Mulai Dari Mana", "Proses & AI", "Cabang & Hasil"), dan Riwayat Execution dengan stempel waktu & status jelas; area tengah fleksibel dengan toolbar atas `60px` (nama Workflow, indikator belum disimpan, pil status Execution interaktif, tombol Panduan & Knowledge yang mudah dijangkau, Simpan, serta tombol utama Jalankan `#0284C7`), strip alur progres/error dengan panduan perbaikan langsung, dan kanvas interaktif berlatar `#F5F7FA` dengan legenda status + kontrol kanvas; panel kanan `384px` (`#FFFFFF`) bertab (`Ringkasan & Input` / `Hasil Mudah` saat tidak ada Node terpilih, atau `Pengaturan` / `Data & Hasil` saat Node dipilih) dengan pratinjau kartu Item ramah awam yang dapat diperluas ke JSON mentah. Pada viewport sempit (`< 1024px`), rail kiri dan panel kanan bergeser mulus sebagai drawer.

FORM: Peta Rute Siang (Daylight Transit), kandidat 1 dari daftar grounded (IMPECCABLE’S PICK), mengikuti sketsa `.impeccable/mocks/decision/model-pick.html`, seed:b6f210532df5a5a1.

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance.
