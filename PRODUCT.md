# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- **Utama (Demo & Presentasi PoC)**: Stakeholder dan manajemen yang menonton demonstrasi langsung kemampuan PoC engine workflow AI (`alur-in`) — perlu memahami struktur Workflow, aliran Item, cabang If/Merge, hasil LLM Node, dan status Execution secara cepat dan meyakinkan dari satu layar.
- **Sekunder (Operasional Harian)**: Developer dan tim riset internal yang merakit Workflow DAG, mengedit parameter/Expression/kode JS, menjalankan Run, dan mendebug Item masuk/keluar serta riwayat Execution.

## Product Purpose

`alur-in` adalah proyek riset (PoC) engine workflow terinspirasi n8n yang membuktikan tiga hal: Workflow DAG dapat dijalankan, Item JSON mengalir antar Node lewat Output bernama, dan LLM Node berjalan sebagai Node kelas satu melalui Provider yang dapat diganti.

Ukuran sukses redesign `editor/`: antarmuka visual editor terlihat matang, kredibel, dan langsung mudah dibaca saat dipresentasikan ke stakeholder/manajemen, sekaligus tetap cepat, presisi, dan nyaman bagi developer saat merakit graph dan menginspeksi data Item.

## Positioning

Engine workflow minimalis dengan pemisahan kontrak total antara `engine/` dan `editor/` (ADR 0001 — portable ke Go lewat HTTP API + JSON Schema lintas bahasa) dan aturan single-input per Node kecuali `Merge Node` eksplisit (ADR 0002) sehingga semantik eksekusi, status `Skipped`, dan jejak `Item[]` di tiap Node selalu transparan dan mudah ditelusuri.

## Operating Context

- Digunakan di browser desktop (`http://localhost:5173`) terhubung ke engine lokal (`http://127.0.0.1:5050` via proxy Vite `/api/*`).
- Aktivitas utama di layar: memilih/membuat Workflow, menambah 11 jenis Node bawaan (`manualTrigger`, `webhookTrigger`, `scheduleTrigger`, `httpRequest`, `if`, `merge`, `code`, `llm`, `agent`, `approval`, `result`), menarik Connection dari Output bernama (`main`, `true`, `false`, `approved`, `rejected`), mengedit parameter Node & Input Run JSON, menekan **Jalankan** (yang selalu menyimpan dulu), melihat status & jumlah Item pada tiap Node, menginspeksi payload Item masuk/keluar di panel inspektor, serta membuka riwayat Execution terdahulu sebagai overlay di atas canvas.
- Dipresentasikan pada layar rapat/proyektor dan digunakan di lingkungan kantor terang.

## Capabilities and Constraints

- **Stack UI yang Disetujui User**:
  - Implementasi orisinal (`editor/`): React 19, `@xyflow/react` v13, Vite 8, **Tailwind CSS**, dan **Iconify** (`@iconify/react`).
  - Implementasi reengineering (`editor-svelte/`): **Svelte 5 (Runes)**, `@xyflow/svelte` v1, Vite, **Tailwind CSS v4**, dan renderer SVG inline `Icon.svelte` (subset 37 ikon Lucide).
- **Isolasi Arsitektur (ADR 0001)**: `editor/` dan `editor-svelte/` dilarang meng-import kode/tipe dari `engine/` maupun `engine-py/`; seluruh komunikasi hanya lewat HTTP API (`/api/*`) dan `catalog.ts` menjadi salinan kontrak 11 Node yang diverifikasi terhadap `schema/workflow.schema.json`.
- **Perilaku Wajib Dipertahankan**:
  - 11 Node bawaan dengan Output dan parameter sesuai `schema/workflow.schema.json`.
  - Tombol **Jalankan** wajib menyimpan (`PUT /workflows/:id`) terlebih dulu; Workflow tidak valid tidak dijalankan.
  - Error validasi `{ message, node?, connection? }` menandai Node dan Connection terkait pada canvas dan panel.
  - Edit parameter teks/JSON di-commit saat `onBlur` (param opsional kosong dihapus) dan rename Node ID memperbarui semua Connection terkait.
  - Riwayat Execution di-overlay di atas canvas yang terbuka berdasarkan kecocokan `node.id` (tanpa progres eksekusi live).
- **Bahasa & Istilah (`GLOSSARY.md`)**: Bahasa Indonesia untuk seluruh label UI, pesan status, dan error, dengan istilah wajib `Workflow`, `Node`, `Output`, `Connection`, `Item`, `Expression`, `Credential`, `Trigger`, `LLM Node`, `Provider`, `Merge Node`, `Code Node`, `Execution`, `Skipped`.
- **Di Luar Scope (`docs/SPEC.md`)**: Tidak menambah fitur baru di luar PoC (multi-user/auth kompleks, live execution progress, AI workflow generator, dll.).

## Brand Commitments

- Nama produk: `alur-in`.
- Anti-pattern yang dilarang user: antarmuka tidak boleh terasa seperti halaman landing/marketing atau terlalu ramai dengan ornamen yang mengganggu fokus ke canvas Workflow dan inspeksi Item.

## Evidence on Hand

- Aplikasi berjalan nyata; tersedia 10 fixture di `engine/test/fixtures/` dan contoh Workflow nyata di `workflows/nala-helpdesk-triage.json`.
- Tidak ada testimoni komersial, logo final, atau klaim metrik eksternal; jangan mengarang klaim atau angka palsu di UI.

## Product Principles

1. **Keterbacaan Sekilas untuk Demo**: Aliran graph, kategori tiap Node, dan status hasil Execution (`success`, `failed`, `skipped`) harus terbaca jelas dari jauh tanpa perlu membuka JSON mentah lebih dulu.
2. **Alat Kerja, Bukan Brosur**: Seluruh permukaan melayani aktivitas merakit, menjalankan, dan menginspeksi Workflow—tanpa chrome marketing atau dekorasi yang mencuri ruang canvas.
3. **Transparansi Aliran Item**: Input, Output bernama, error validasi, dan hasil per Node selalu mudah diakses dan jujur terhadap status aktual engine.
4. **Kepatuhan Kontrak & Istilah**: Setiap kontrol, label, dan interaksi setia pada `GLOSSARY.md`, ADR 0001, dan ADR 0002.
