---
version: 1
slug: "editor"
primary_target: "editor"
related_targets: ["editor/src/App.tsx","editor/src/Panel.tsx","editor/src/styles.css"]
---

# Surface Brief: editor

- **Scope**: Visual Workflow Editor (`editor/`) pada `http://localhost:5173`
- **Mode**: Operate (code-led — per `mode-operate.md`, Operate surfaces always build code-first; `.impeccable/config.json` `"buildPath": "comp"` applies to Persuade/Experience surfaces only, so comp-round artifacts are intentionally omitted)
- **Audience & Job**: Stakeholder/manajemen saat demo PoC (membaca alur Workflow & hasil Execution dalam sekali pandang) serta developer internal (merakit DAG 7 Node, mengedit parameter/Expression/kode JS, menjalankan Run, menginspeksi Item & riwayat Execution).
- **Constraints**: Bahasa Indonesia sesuai `GLOSSARY.md`, isolasi total dari `engine/` (ADR 0001), 7 Node sesuai `catalog.ts`, save-before-run, mapping error validasi `{ message, node?, connection? }`, commit param `onBlur`, overlay Execution berbasis `node.id`, Tailwind CSS + Iconify, tanpa nuansa landing/marketing.

## Direction contract

THESIS: Editor workflow bergaya Field Index (Botanical Pine) yang membedakan 7 jenis Node secara instan melalui chip taksonomi warna datar dan status Execution tabular yang tajam di ruang presentasi terang — menolak tampilan generik kanvas abu-abu + aksen indigo satu warna.

OWN-WORLD: Sidebar kiri hijau pinus gelap (`#1B3B2F`, teks `#ECF2EE`, penanda aktif coral `#E58C6F`); kanvas linen-mineral (`#F4F5F0`) ber-grid titik halus (`#C8CEC3`); toolbar & inspektor putih bersih (`#FFFFFF`) dengan hairline border (`#D8DCD3`); satu tombol aksi primer vermilion-coral (`#C84B31`) untuk Jalankan sementara tombol sekunder tetap outline 1px; kategori 7 Node memakai bidang datar solid (Trigger amber `#FEF3C7`/`#92400E`, HTTP sky `#E0F2FE`/`#075985`, If indigo `#E0E7FF`/`#3730A3`, Merge violet `#F3E8FF`/`#6B21A8`, Code emerald `#DCFCE7`/`#166534`, LLM terracotta `#FFEDD5`/`#9A3412`); tipografi `Public Sans` untuk UI dan `JetBrains Mono` (tabular-nums) untuk ID, angka Item, Expression, kode, dan JSON.

STORY: Saat membuka `editor/`, stakeholder langsung melihat Workflow aktif pada kanvas (auto-buka Workflow pertama jika tersedia, mis. `contoh-cabang`), memahami peran tiap Node dari chip taksonomi + ikon Iconify, menekan Jalankan untuk menyaksikan status `success`/`failed`/`skipped` beserta jumlah `in → out item` langsung di kartu Node dan jalur Connection, lalu mengklik Node atau pesan error validasi untuk langsung memfokuskan Node di kanvas dan menginspeksi Parameter maupun Data Item JSON secara bersih di panel kanan.

FIRST VIEWPORT: Layar penuh 100vh (`1440×900` desktop) dibagi 3 kolom struktural: rail kiri `252px` (`#1B3B2F`) berisi identitas `alur-in INDEX`, daftar Workflow + form `+ Baru` inline, palet 2-kolom 7 Node ber-chip warna, dan daftar Riwayat Execution; area tengah fleksibel dengan toolbar atas `56px` (input nama Workflow, badge ID, pil status Execution, tombol outline Simpan & Hapus, satu tombol solid Jalankan `#C84B31`) di atas kanvas React Flow berlatar `#F4F5F0` yang menampilkan graph DAG lengkap dan kontrol kanvas; panel inspektor kanan `372px` (`#FFFFFF`) bertab (`Parameter` / `Data Item` saat Node dipilih, atau `Input Run` / `Hasil Execution` saat tidak ada Node terpilih) dengan tampilan JSON collapsible. Pada layar sempit (`< 1024px`), rail kiri dan panel kanan menjadi drawer geser dari tombol toolbar agar kanvas dan tombol Jalankan tetap penuh tanpa terpotong.

FORM: Field Index (Botanical Pine), posisi 7 dari daftar kandidat grounded (dinaikkan disiplinnya oleh 4 challenger yang ditolak: kontrol sekunder outline 1px, tautan spasial error/daftar ke posisi Node di kanvas, warna kategori datar tanpa gradien, dan pengungkapan bertahap detail JSON), seed:6b73ae2eb56d7a0c.

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance.
