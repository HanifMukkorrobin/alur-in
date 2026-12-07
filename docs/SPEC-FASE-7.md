# Spec Fase 7: Sub-Workflow & Knowledge Markdown

Dokumen ini adalah spesifikasi teknis untuk pengembangan Fase 7 `alur-in` setelah Fase 1–6 ([SPEC.md](SPEC.md)) dan reengineering side-by-side ([SPEC-REENGINEERING.md](SPEC-REENGINEERING.md)). Seluruh istilah mengikuti [GLOSSARY.md](../GLOSSARY.md).

---

## 1. Ringkasan & Peta Tahap

Fase 7 dirancang dalam satu kontrak terpadu dan dikerjakan bertahap dalam dua sub-fase:

| Tahap | Ruang Lingkup | Keputusan Arsitektur |
|---|---|---|
| **Fase 7A** | **Sub-Workflow Node** (`executeWorkflow`), nested pause/resume saat **Execution** anak berstatus `waiting`, serta perluasan **Tool** pada **Agent Node** dengan `kind: "workflow"`. | [ADR 0008](adr/0008-sub-workflow-dan-nested-approval.md) |
| **Fase 7B** | Penyimpanan **Knowledge** berbasis Markdown (`knowledge/<collectionId>/<docId>.md`), Hybrid Search SQLite (FTS5 + Embedding cosine similarity RRF), HTTP API `/knowledge/*`, **Knowledge Node** (`knowledge`), **Tool** `kind: "knowledge"` pada **Agent Node**, serta UI manajemen **Knowledge** di kedua Editor. | [ADR 0009](adr/0009-knowledge-markdown-dan-hybrid-search-sqlite.md) |

### Prinsip Kontrak & Paritas 4-Titik

1. **Paritas penuh 4-titik**: setiap perubahan kontrak **Node**, **Output**, atau **Tool** wajib sinkron di:
   1. `engine/src/schema.ts` & `engine/src/nodes.ts` → `schema/workflow.schema.json` (via `cd engine && npm run gen:schema`);
   2. `engine-py/src/alur_engine/schema.py` & `nodes.py` (verifikasi via `cd engine-py && uv run python scripts/check_schema.py`);
   3. `editor/src/catalog.ts`;
   4. `editor-svelte/src/lib/catalog.ts`.
2. **Backward compatibility**: seluruh **Workflow** Fase 1–6 tetap valid tanpa migrasi manual. **Tool** pada `agent` yang tidak memiliki properti `kind` otomatis diperlakukan sebagai `kind: "http"`.
3. **Nol dependensi Vector DB atau native C++ baru**: seluruh indeks dan pencarian **Knowledge** berjalan di atas SQLite (`node:sqlite` di Node dan `sqlite3` di Python) agar tetap ringan dan konsisten lintas stack.

---

## 2. Fase 7A — Sub-Workflow (`executeWorkflow`) & Agent Workflow Tool

### 2.1 Schema & Validasi `executeWorkflow`

- `type`: `"executeWorkflow"`
- **Output**: `["main"]`
- **Params**:
  - `workflowId`: `string` wajib, cocok dengan pola `/^[\w-]+$/`.
  - `mode`: `"batch" | "perItem"`, default `"batch"`.
  - `field?`: `string` non-kosong opsional (hanya digunakan pada mode `perItem`).

**Aturan validasi**:
1. **Validasi statis (`schema.ts` / `schema.py`)**: memeriksa bentuk field `workflowId`, `mode`, dan `field`. `field` pada mode `batch` ditolak atau diabaikan — pilihannya: validasi menolak jika `mode === "batch"` dan `field` diisi agar tidak membingungkan pengguna (`node "<id>": params.field hanya berlaku untuk mode "perItem"`).
2. **Validasi runtime saat eksekusi** (bukan saat `PUT /workflows/:id` agar urutan penyimpanan **Workflow** induk dan anak tidak saling mengunci, dan **Workflow** anak tetap bisa diedit):
   - File **Workflow** target (`workflows/<workflowId>.json`) harus ada dan lolos validasi `validate()`. Jika tidak ada atau tidak valid, **Node** gagal dengan pesan jelas menyebut `workflowId`.
   - **Deteksi siklus & kedalaman**: sebelum membuat **Execution** anak, engine memeriksa `callStack` (`string[]` berisi daftar `workflowId` dari akar hingga induk saat ini).
     - Jika `workflowId` target sudah berada di `callStack`, Node gagal dengan error `siklus sub-workflow terdeteksi: <rantai>`.
     - Jika `callStack.length >= SUBWORKFLOW_MAX_DEPTH` (default `5`), Node gagal dengan error `kedalaman sub-workflow melebihi batas <N>`.

### 2.2 Semantik Runtime `executeWorkflow`

- **Trigger anak**: `executeWorkflow` dapat memanggil **Workflow** dengan **Trigger** jenis apa pun (`manualTrigger`, `webhookTrigger`, `scheduleTrigger`). Item masuk diteruskan langsung sebagai input awal **Execution** anak, melewati pembungkus khusus webhook/schedule.
- **Isolasi Credential ([ADR 0004](adr/0004-pemisahan-env-workflow-dan-engine.md))**: **Workflow** anak membaca `workflows/<childWorkflowId>.env` lalu fallback ke `workflows/.env`. **Workflow** anak **tidak pernah** membaca `.env` milik **Workflow** induk.
- **Mode `batch` (default)**:
  - Membuat 1 **Execution** anak dengan `initialItems = items` (seluruh **Item** masuk sekaligus).
  - Jika Execution anak berakhir `success`, `exec.output` milik anak menjadi array **Item** keluar di Output `main`.
  - Jika Execution anak berakhir `failed`, Node `executeWorkflow` ditandai `failed` dengan pesan error yang menyebut `childWorkflowId`, `childExecutionId`, dan pesan error anak.
- **Mode `perItem`**:
  - Menjalankan 1 **Execution** anak secara berurutan untuk setiap **Item** masuk (`itemIndex = 0, 1, ...`) dengan `initialItems = [item]`.
  - Jika suatu Execution anak berakhir `failed`, iterasi berhenti dan Node `executeWorkflow` ditandai `failed`.
  - Penanganan keluaran per Item ketika anak `success`:
    - Jika `params.field` **diisi**: hasil anak disisipkan ke salinan dangkal Item asli pada `[params.field]`, dengan pemetaan: `0` Item → `null`, `1` Item → objek Item tersebut, `> 1` Item → array Item.
    - Jika `params.field` **kosong**: seluruh Item pada `exec.output` anak digabung (*flatten*) berurutan ke array **Item** keluar `main`.

#### Perluasan Record `Execution` & `NodeRun.meta`

Record `Execution` mendapat field opsional berikut (disimpan di JSON `data` SQLite; tidak memutus data lama):
- `parentExecutionId?: string` — ID **Execution** induk yang memicu Execution ini.
- `parentNodeId?: string` — ID **Node** (`executeWorkflow` atau `agent`) di Execution induk.
- `parentItemIndex?: number` — indeks Item pada mode `perItem` atau pada pemanggilan **Tool** Agent.
- `callStack?: string[]` — daftar `workflowId` dari Execution akar sampai induk langsung.

`NodeRun.meta` untuk `executeWorkflow` mencatat:
- `childExecutions`: array `{ executionId: string, workflowId: string, itemIndex?: number, status: "running" | "waiting" | "success" | "failed" }` (diperbarui progresif agar tetap tercatat walau gagal di tengah mode `perItem`).
- Saat menunggu child `waiting` (lihat §2.3):
  - `waitingChildExecutionId: string`
  - `completedOutputs: Item[]` (hasil Item yang sudah selesai dikumpulkan sebelum jeda pada mode `perItem`)
  - `nextItemIndex: number` (indeks Item yang sedang menunggu / berikutnya)

### 2.3 Nested Pause / Resume (`Waiting`)

Ketika **Execution** anak berhenti di **Approval Node** (`status === "waiting"`):

1. **Penjagaan status induk**:
   - Node `executeWorkflow` pada Execution induk berhenti dengan status `waiting` (bukan `success` maupun `failed`).
   - Execution induk ikut berhenti dengan status `waiting`, menyimpan `childExecutions`, `waitingChildExecutionId`, `completedOutputs`, dan `nextItemIndex` di SQLite. Node setelah `executeWorkflow` pada urutan topologis tidak dicatat.
   - Jika Execution induk dipicu lewat `ALL /webhook/:workflowId`, webhook langsung membalas `202` + `{ executionId: parentExecutionId, status: "waiting" }` (sesuai aturan webhook Approval).
2. **Keputusan Approval selalu di Execution anak**:
   - Memanggil `POST /executions/:parentId/approve` pada Execution induk yang sedang menunggu Sub-Workflow mengembalikan HTTP `409` dengan pesan: `execution sedang menunggu persetujuan sub-workflow "<waitingChildExecutionId>"`.
   - Approver memutuskan item lewat `POST /executions/:childId/approve`.
3. **Auto-resume berantai setelah anak selesai**:
   - Saat `POST /executions/:childId/approve` mengembalikan Execution anak ke status akhir (`success` atau `failed`) — bukan `waiting` lagi — engine memeriksa apakah Execution anak memiliki `parentExecutionId`.
   - Jika anak `success`: engine membangun ulang keluaran Node `executeWorkflow` induk memakai `completedOutputs` + `child.output` (mematuhi aturan `batch`/`perItem` + `field?`), lalu bila masih ada Item tersisa di mode `perItem` (`nextItemIndex + 1 < items.length`), engine melanjutkan loop Sub-Workflow untuk Item berikutnya (yang juga bisa berhenti lagi di Approval jika kena lagi!). Setelah seluruh Item selesai, Node `executeWorkflow` ditandai `success` dan Execution induk melanjutkan **Node** berikutnya dalam urutan topologis.
   - Jika anak `failed`: Node `executeWorkflow` induk ditandai `failed`, Execution induk ditandai `failed`, dan diteruskan berantai ke kakek (*grandparent*) bila Execution induk sendiri adalah anak dari Workflow lain.
   - Karena seluruh state berada di SQLite, mekanisme auto-resume berantai ini tetap bekerja penuh setelah engine di-restart ([ADR 0003](adr/0003-execution-bisa-jeda-di-approval.md)).
4. **Notifikasi `NOTIFY_WEBHOOK_URL`**:
   - Event `waiting` dikirim untuk Execution anak yang memiliki **Approval Node**, tidak dikirim ganda untuk Execution induk yang ikut menunggu.
   - Jika Execution induk akhirnya `failed` (misalnya karena child gagal setelah resume), event `failed` dikirim seperti biasa.
5. **Startup cleanup (`running` terputus)**:
   - Jika engine berhenti paksa di tengah eksekusi, Execution yang berstatus `running` (baik anak maupun induk) ditandai `failed` saat startup; Execution berstatus `waiting` tetap utuh dan siap dilanjutkan.

### 2.4 Perluasan Schema `Tool` pada `Agent Node` (`kind: "workflow"`)

Skema `Tool` pada **Agent Node** (`agent`) diubah menjadi *discriminated union* (atau struktur bertipe `kind` dengan default `"http"` agar 100% kompatibel dengan **Workflow** Fase 3–6):

1. **`kind: "http"`** (default bila `kind` tidak ditulis):
   - `{ kind?: "http", name, description, inputSchema, method, url, credential?, credentialHeader? }`
   - Perilaku tidak berubah dari Fase 3–6.
2. **`kind: "workflow"`**:
   - `{ kind: "workflow", name, description, inputSchema, workflowId }`
   - `workflowId`: `string` cocok `/^[\w-]+$/`.
   - `name`: unik dalam satu **Agent Node**, pola `/^[a-zA-Z0-9_-]{1,64}$/`.
   - `inputSchema`: JSON Schema valid (divalidasi di `schema.ts`/`schema.py`).
3. **`kind: "knowledge"`**: didefinisikan di §3.6 (Fase 7B).

**Semantik runtime Tool `kind: "workflow"`**:
- Ketika model memanggil Tool ini dengan argumen objek `args`, engine menjalankan **Workflow** target (`workflowId`) dengan `initialItems = [args]`, `parentExecutionId`, `parentNodeId`, `parentItemIndex`, dan `callStack` yang mewarisi `callStack` Agent saat ini (proteksi siklus & `SUBWORKFLOW_MAX_DEPTH` berlaku sama).
- Jika Execution anak `success`: Tool mengembalikan `child.output` (jika 1 Item, tetap dikembalikan sebagai JSON ke model) dengan `status: 200` dan dicatat di `meta.toolCalls` bersama field opsional `childExecutionId`.
- Jika Execution anak `failed`, tidak ditemukan, terkena siklus/kedalaman, atau berhenti di `waiting`: **error dikembalikan ke model** sebagai objek `{ error, childExecutionId? }` (status `0` atau `409`) agar loop Agent tetap berjalan sesuai kontrak Fase 3 dan dicatat di `meta.toolCalls`. Loop LLM tidak melakukan *nested pause* di tengah panggilan Tool.

### 2.5 Kebutuhan Editor (React & Svelte) untuk Fase 7A

- **`catalog.ts` (`editor/` & `editor-svelte/`)**:
  - Tambahkan `executeWorkflow` ke kategori **Langkah** dengan label `"Sub-Workflow"`, Output `["main"]`, dan default `{ workflowId: "", mode: "batch" }`.
  - Tambahkan ikon Lucide yang sesuai ke `editor-svelte/src/lib/icons.ts` (perbarui unit test subset ikon) dan `editor/src/App.tsx`/`Panel.tsx`.
- **Panel Parameter `executeWorkflow`**:
  - Dropdown `workflowId` yang otomatis terisi dari `GET /workflows` (menyaring agar tidak menampilkan atau menandai **Workflow** yang sedang terbuka sebagai opsi berisiko siklus).
  - Pilihan `mode` (`batch` / `perItem`) serta input opsional `field` yang tampil saat `mode === "perItem"`.
- **Inspeksi Execution & Navigasi Parent ↔ Child**:
  - Pada catatan Node `executeWorkflow`, tampilkan daftar `childExecutions` (ID, `workflowId`, status) sebagai tautan klik yang membuka **Execution** anak (`GET /executions/:childId`).
  - Pada catatan **Tool** di `Agent Node`, jika `toolCall.childExecutionId` ada, tampilkan tautan ke Execution anak tersebut.
  - Pada Execution anak yang memiliki `parentExecutionId`, tampilkan banner navigasi `"Dipanggil oleh Execution <parentId>"` untuk kembali ke induk.
  - Pada Execution induk yang `waiting` karena `waitingChildExecutionId`, tampilkan pemberitahuan dengan tombol `"Buka Approval di Sub-Workflow"` yang langsung membuka Execution anak terkait.

---

## 3. Fase 7B — Knowledge Markdown, Hybrid Search & Agent Knowledge Tool

### 3.1 Struktur Penyimpanan (`KNOWLEDGE_DIR`)

Semua dokumen **Knowledge** disimpan di direktori `KNOWLEDGE_DIR` (default `../knowledge`, sejajar dengan `workflows/`):

```text
knowledge/
└── <collectionId>/
    ├── _meta.json
    ├── <docId-1>.md
    └── <docId-2>.md
```

- **Aturan penamaan ID**: `collectionId` dan `docId` wajib cocok `/^[\w-]+$/`. Khusus `docId`, nilai `"_meta"` ditolak (`400`) karena dicadangkan untuk metadata **Koleksi**.
- **Format `<collectionId>/_meta.json`**:
  ```json
  {
    "name": "SOP Perusahaan",
    "description": "Kebijakan HR dan operasional internal",
    "embedding": {
      "provider": "openai",
      "model": "text-embedding-3-small",
      "baseUrl": "https://api.openai.com/v1",
      "credential": "OPENAI_API_KEY"
    }
  }
  ```
  - `name`: `string` wajib (non-kosong).
  - `description?`: `string` opsional.
  - `embedding?`: objek opsional. Jika **tidak ada**, koleksi menggunakan **FTS5 murni**. Jika **ada**:
    - `provider`: `"openai" | "ollama" | "custom-url"` (catatan: Anthropic tidak menyediakan API embedding native, sehingga tidak masuk pilihan embedding provider).
    - `model`: `string` wajib (non-kosong).
    - `baseUrl?`: wajib dan harus URL valid jika `provider === "custom-url"`.
    - `credential?`: nama **Credential**; wajib jika `provider === "openai"`.
- **Resolusi Credential Embedding ([ADR 0004](adr/0004-pemisahan-env-workflow-dan-engine.md))**:
  - Dipanggil dari HTTP API `/knowledge/*` atau startup sync: baca dari `workflows/.env` (shared Credential).
  - Dipanggil dari dalam **Workflow** (`Knowledge Node` atau `Agent Node`): baca dari `workflows/<workflowId>.env` lalu fallback ke `workflows/.env`.
  - Tidak pernah membaca `process.env` milik engine dan tidak pernah membocorkan nilai secret ke HTTP API.
- **Format `<docId>.md`**: file teks UTF-8 murni (Markdown). Ukuran maksimal dokumen mengikuti `MAX_BODY_BYTES` (default 2 MB).

### 3.2 Algoritma Chunking Markdown Deterministik

Agar hasil pemotongan identik di `engine/` (TypeScript) dan `engine-py/` (Python), kedua engine wajib menerapkan algoritma deterministik berikut:

1. Normalisasi newline (`\r\n` dan `\r` → `\n`), pangkas spasi berlebih di awal/akhir dokumen.
2. Pindai baris demi baris sambil melacak status blok kode fenced (baris diawali ```` ``` ```` atau `~~~`). Baris `# ...` di dalam blok kode **tidak dianggap heading**.
3. Setiap baris heading di luar blok kode (`^(#{1,6})\s+(.+)$`):
   - Perbarui *heading stack* sesuai level `#` (`1..6`) untuk membentuk *breadcrumb* seperti `"Bab 1 > Cuti Sakit"`.
   - Kumpulkan isi di bawah heading tersebut sebagai satu *section*. Jika ada teks sebelum heading pertama, beri heading `"(Pendahuluan)"` (atau kosong `""` jika dokumen tanpa heading sama sekali).
4. Pemecahan section panjang (batas `KNOWLEDGE_MAX_CHUNK_CHARS`, default `1500`; overlap `KNOWLEDGE_CHUNK_OVERLAP_CHARS`, default `150`):
   - Jika panjang teks section $\le$ batas maksimal, simpan sebagai 1 chunk.
   - Jika lebih panjang, pecah berdasarkan batas paragraf (`\n\n`). Jika satu paragraf tunggal tetap melebihi batas maksimal, pecah berdasarkan batas baris (`\n`) atau karakter dengan menyertakan ekor sepanjang `overlap` karakter dari potongan sebelumnya ke awal potongan berikutnya.
5. Setiap chunk yang kosong setelah `.trim()` diabaikan.

### 3.3 Skema SQLite (`KNOWLEDGE_DB_PATH`) & Hybrid Search

Indeks disimpan terpisah dari `executions.db` di `KNOWLEDGE_DB_PATH` (default `engine/data/knowledge.db`) memakai mode `WAL` dan `busy_timeout = 5000`.

#### Skema Tabel

```sql
CREATE TABLE IF NOT EXISTS knowledge_collections (
  id TEXT PRIMARY KEY,
  embedding_signature TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS knowledge_docs (
  collection_id TEXT NOT NULL,
  doc_id TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  chunk_count INTEGER NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (collection_id, doc_id)
);

CREATE TABLE IF NOT EXISTS knowledge_chunks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  collection_id TEXT NOT NULL,
  doc_id TEXT NOT NULL,
  chunk_index INTEGER NOT NULL,
  heading TEXT NOT NULL DEFAULT '',
  content TEXT NOT NULL,
  embedding_json TEXT,
  UNIQUE (collection_id, doc_id, chunk_index)
);

CREATE VIRTUAL TABLE IF NOT EXISTS knowledge_chunks_fts USING fts5(
  heading,
  content,
  content='knowledge_chunks',
  content_rowid='id',
  tokenize='unicode61'
);
```

- Trigger SQLite (`AFTER INSERT`, `AFTER DELETE`, `AFTER UPDATE` pada `knowledge_chunks`) menjaga `knowledge_chunks_fts` selalu sinkron otomatis.
- `embedding_signature` menyimpan string deterministik seperti `<provider>|<model>|<baseUrl?>` (kosong jika tanpa embedding). Ketika `_meta.json` mengubah konfigurasi `embedding` (signature berubah), engine menandai dan melakukan re-index embedding untuk semua dokumen di koleksi tersebut.
- **Sinkronisasi startup & file watcher**: saat startup dan saat perubahan file di `KNOWLEDGE_DIR` (memakai `fs.watch` / `watchfiles` dengan debounce, pola sama seperti scheduler Fase 5), engine membandingkan SHA-256 `content_hash` file `.md` terhadap `knowledge_docs`; hanya dokumen yang baru, berubah, atau dihapus yang diproses ulang.

#### Algoritma Hybrid Search (FTS5 + Cosine Similarity + RRF)

1. **Sanitasi query FTS5**: tokenisasi kata dari `query` (membuang operator/tanda baca khusus FTS5 seperti `"`, `*`, `NEAR`, `-`, `:`, tanda kurung agar query user bebas tidak memicu `fts5 syntax error`), gabungkan dengan spasi (implisit `AND`; jika hasil 0 baris atau query berupa pertanyaan panjang, fallback ke `OR` antar token unik non-kosong agar recall tetap baik).
2. **Kandidat FTS5 (BM25)**: ambil maksimal `K_cand = max(topK * 4, 20)` chunk dengan urutan peringkat `bm25(knowledge_chunks_fts)`.
3. **Jika koleksi tidak memiliki konfigurasi `embedding`**:
   - Kembalikan langsung `topK` teratas dari FTS5 (skor dinormalisasi ke rentang positif, mis. `1 / (1 + rank)` atau skor RRF satu jalur `1 / (60 + rank)`).
4. **Jika koleksi memiliki konfigurasi `embedding`**:
   - Hitung vektor embedding untuk `query` melalui endpoint `/embeddings` Provider (`openai`, `ollama`, atau `custom-url`), melewati proteksi SSRF (`safeFetch` / `SafeAsyncTransport`) dan batas waktu `LLM_TIMEOUT_MS`.
   - Hitung *cosine similarity* di memori terhadap seluruh chunk dalam koleksi yang memiliki `embedding_json`, lalu ambil `K_cand` kandidat teratas.
   - Gabungkan daftar peringkat FTS5 ($r_{\text{fts}}$) dan daftar peringkat vektor ($r_{\text{vec}}$) menggunakan **Reciprocal Rank Fusion (RRF)** dengan konstanta $k = 60$:
     $$\text{score}(c) = \frac{1}{k + r_{\text{fts}}(c)} + \frac{1}{k + r_{\text{vec}}(c)}$$
     (suku bernilai `0` jika chunk tidak muncul di salah satu daftar).
   - Urutkan menurun berdasarkan `score` dan ambil `topK` hasil teratas (default `5`, batas `1..20`).

#### Catatan Keamanan (*Indirect Prompt Injection*)

Ketika hasil **Knowledge** masuk ke **LLM Node** atau **Agent Node** yang memiliki **Tool** HTTP atau Sub-Workflow:
- **Knowledge** yang diisi dari dokumen eksternal berpotensi mengandung instruksi manipulatif (*indirect prompt injection*).
- Rekomendasi pola penggunaan di dokumentasi Editor: tempatkan instruksi utama sistem pada parameter `system` dan perlakukan isi `{{ json.knowledge.context }}` sebagai data referensi, serta sisipkan **Approval Node** sebelum **Node** aksi yang mengubah data eksternal bila sumber dokumen berasal dari pihak luar yang tidak tepercaya.

### 3.4 HTTP API Knowledge (`/knowledge/*`)

Semua endpoint di bawah berada di bawah proteksi admin yang sama dengan `/workflows/*` (`Host`, `Origin`, `Sec-Fetch-Site`, `ENGINE_API_KEY`, dan penolakan form content-type untuk mutasi).

| Method | Path | Fungsi | Status Error Utama |
|---|---|---|---|
| `GET` | `/knowledge` | Daftar seluruh koleksi (`[{ id, name, description?, docCount, chunkCount, hasEmbedding, embedding? }]`). | — |
| `PUT` | `/knowledge/:collectionId` | Buat atau perbarui metadata koleksi (`_meta.json`). Jika `embedding` berubah, melakukan re-index embedding koleksi. | `400` jika ID/schema/embedding tidak valid |
| `DELETE` | `/knowledge/:collectionId` | Hapus seluruh koleksi (folder di disk dan semua baris di `knowledge.db`). | `404` jika koleksi tidak ada |
| `GET` | `/knowledge/:collectionId/docs` | Daftar dokumen di koleksi (`[{ docId, chunkCount, updatedAt }]`). | `404` jika koleksi tidak ada |
| `GET` | `/knowledge/:collectionId/docs/:docId` | Baca isi mentah Markdown + metadata (`{ collectionId, docId, content, chunkCount, updatedAt }`). | `404` jika koleksi/dokumen tidak ada |
| `PUT` | `/knowledge/:collectionId/docs/:docId` | Simpan/perbarui file `<docId>.md` (`{ content: string }`), chunking, dan indeks ke `knowledge.db` (termasuk hitung embedding bila koleksi mengaktifkannya). | `400` jika ID/body tidak valid, `404` jika koleksi belum ada, `413` jika melebihi `MAX_BODY_BYTES` |
| `DELETE` | `/knowledge/:collectionId/docs/:docId` | Hapus file `<docId>.md` dan chunk-nya dari `knowledge.db`. | `404` jika tidak ada |
| `POST` | `/knowledge/:collectionId/search` | Uji pencarian (*Search Playground*) dengan body `{ query: string, topK?: number }`; membalas `{ context, chunks }`. | `400` jika query kosong / `topK` di luar `1..20`, `404` jika koleksi tidak ada |

> **Catatan keamanan secret**: `GET /knowledge` mengembalikan konfigurasi `embedding` termasuk nama key `credential`, **tanpa** nilai secret.

### 3.5 Schema & Runtime `Knowledge Node` (`knowledge`)

- `type`: `"knowledge"`
- **Output**: `["main"]`
- **Params**:
  - `operation`: `"search" | "upsert" | "delete"`, default `"search"`.
  - `collection`: `string` wajib non-kosong (mendukung **Expression**; setelah dievaluasi harus cocok `/^[\w-]+$/` dan koleksi harus ada — khusus `upsert`, jika koleksi belum ada, pilihannya menolak dengan pesan jelas agar konfigurasi koleksi/embedding eksplisit lewat `/knowledge` atau membuat koleksi default tanpa embedding). *Keputusan kontrak*: `upsert` mewajibkan koleksi sudah ada atau memiliki parameter terpisah; agar aman dari typo ID koleksi yang membuat koleksi baru secara tidak sengaja, **koleksi harus sudah ada** sebelum `search`/`upsert`/`delete`.
  - `field`: `string` non-kosong, default `"knowledge"`.
  - Parameter per operasi:
    - **`search`**:
      - `query`: `string` wajib (mendukung **Expression**).
      - `topK`: integer `1..20`, default `5`.
    - **`upsert`**:
      - `docId`: `string` wajib (mendukung **Expression**; setelah dievaluasi cocok `/^[\w-]+$/` dan `!== "_meta"`).
      - `content`: `string` wajib (mendukung **Expression**).
    - **`delete`**:
      - `docId`: `string` wajib (mendukung **Expression**; setelah dievaluasi cocok `/^[\w-]+$/` dan `!== "_meta"`).

**Validasi statis (`schema.ts` / `schema.py`)**:
- Jika `operation === "search"`, `params.query` wajib ada dan non-kosong.
- Jika `operation === "upsert"`, `params.docId` dan `params.content` wajib ada dan non-kosong.
- Jika `operation === "delete"`, `params.docId` wajib ada dan non-kosong.

**Perilaku runtime (sekali per Item masuk)**:
- **`search`**:
  - Evaluasi `collection` dan `query` lewat Expression. Jika `query` kosong setelah evaluasi, Node gagal.
  - Jalankan Hybrid Search (atau FTS5 jika tanpa embedding).
  - Susun `context` sebagai string Markdown gabungan dari chunk terpilih, misalnya tiap chunk diformat:
    ```markdown
    ### [<docId>] <heading>
    <content>
    ```
    dipisahkan dengan `\n\n---\n\n` (kosong `""` jika 0 chunk ditemukan).
  - Sisipkan ke salinan Item asli di `[params.field]`:
    ```json
    {
      "context": "...",
      "chunks": [
        { "docId": "sop-cuti", "heading": "Cuti Tahunan > Pengajuan", "content": "...", "score": 0.0328 }
      ]
    }
    ```
- **`upsert`**:
  - Evaluasi `collection`, `docId`, dan `content`.
  - Tulis `<docId>.md` secara atomik dan perbarui indeks (chunking + FTS5 + embedding jika dikonfigurasi).
  - Sisipkan ke salinan Item asli di `[params.field]`:
    `{ collection, docId, chunkCount, indexed: true }`.
- **`delete`**:
  - Evaluasi `collection` dan `docId`.
  - Hapus `<docId>.md` dan indeksnya (jika dokumen memang tidak ada, kembalikan `deleted: false` tanpa menggagalkan Node).
  - Sisipkan ke salinan Item asli di `[params.field]`:
    `{ collection, docId, deleted: true | false }`.

#### Contoh Alur Pipeline dengan Konverter PDF Eksternal

1. **Workflow Ingestion PDF → Markdown → Knowledge**:
   - `manualTrigger` (atau `webhookTrigger`) menerima `{ "docId": "panduan-2026", "fileUrl": "https://files.internal/panduan.pdf" }`
   - `httpRequest` (`POST https://converter.internal/pdf-to-markdown`, body `{ "url": "{{ json.fileUrl }}" }`, `field: "converted"`)
   - `knowledge` (`operation: "upsert"`, `collection: "sop"`, `docId: "{{ json.docId }}"`, `content: "{{ json.converted.body.markdown }}"`)
   - `result`
2. **Workflow Tanya-Jawab Deterministik (Static RAG)**:
   - `manualTrigger` (`{ "pertanyaan": "Berapa hari jatah cuti tahunan?" }`)
   - `knowledge` (`operation: "search"`, `collection: "sop"`, `query: "{{ json.pertanyaan }}"`, `topK: 5`, `field: "knowledge"`)
   - `llm` (`prompt: "Jawab berdasarkan referensi berikut.\n\nReferensi:\n{{ json.knowledge.context }}\n\nPertanyaan: {{ json.pertanyaan }}"`)
   - `result`
3. **Workflow Tanya-Jawab Agentic (Agentic RAG)**:
   - `manualTrigger` → `agent` (dikonfigurasi dengan Tool `kind: "knowledge"` ke koleksi `"sop"` dan opsional Tool `kind: "workflow"` ke sub-workflow lainnya) → `result`.

### 3.6 Tool `kind: "knowledge"` pada `Agent Node`

- Definisi pada `Agent.tools[]`:
  - `{ kind: "knowledge", name, description, collection, topK?: number }`
  - `collection`: `string` cocok `/^[\w-]+$/`.
  - `topK`: integer `1..20`, default `5`.
- `inputSchema` dikirim ke model LLM secara otomatis sebagai:
  `{ type: "object", properties: { query: { type: "string", description: "Kata kunci atau pertanyaan pencarian" } }, required: ["query"] }`
- Saat model memanggil Tool ini:
  - Engine menjalankan pencarian pada koleksi `collection` memakai `args.query` dan `topK` (Credential embedding dibaca dari konteks Workflow induk sesuai ADR 0004).
  - Mengembalikan `{ context, chunks }` ke model dan mencatatnya di `meta.toolCalls` pada catatan Node Agent.
  - Jika koleksi tidak ditemukan atau gagal memanggil provider embedding, error dikembalikan ke model (`{ error: "..." }`) sesuai kontrak Tool Agent.

### 3.7 Kebutuhan Editor (React & Svelte) untuk Fase 7B

- **`catalog.ts` (`editor/` & `editor-svelte/`)**:
  - Tambahkan `knowledge` ke kategori **Langkah** dengan label `"Knowledge"`, Output `["main"]`, dan default `{ operation: "search", collection: "", query: "", topK: 5, field: "knowledge" }`.
  - Tambahkan ikon Lucide yang diperlukan ke `editor-svelte/src/lib/icons.ts` dan perbarui test jumlah ikon.
- **Panel Parameter `knowledge` & `agent`**:
  - Panel Node `knowledge`: pilihan `operation` (`search` / `upsert` / `delete`), dropdown `collection` dari `GET /knowledge`, serta field kondisional (`query` + `topK` untuk `search`; `docId` + `content` untuk `upsert`; `docId` untuk `delete`) dan `field`.
  - Panel Node `agent`: pemilih jenis Tool (`HTTP`, `Workflow`, `Knowledge`) agar pengguna dapat menambah/mengubah ketiga jenis Tool secara intuitif.
- **Panel/Tab Manajemen Knowledge di Sidebar**:
  - Daftar **Koleksi** + tombol buat/edit/hapus koleksi (termasuk pengaturan opsional Embedding: `provider`, `model`, `baseUrl?`, `credential` dengan autocomplete dari `GET /workflows/:id/credentials` atau daftar key shared).
  - Daftar dokumen `.md` di dalam koleksi terpilih, editor teks/Markdown ringan untuk tambah/ubah/hapus dokumen secara manual, dan *Search Playground* (`POST /knowledge/:collectionId/search`) untuk menguji chunk yang ditemukan beserta skor RRF/FTS5-nya sebelum dipakai di Workflow.

---

## 4. Environment Variables Baru (`engine/.env`)

| Variabel | Default | Deskripsi |
|---|---|---|
| `SUBWORKFLOW_MAX_DEPTH` | `5` | Batas maksimal kedalaman pemanggilan Sub-Workflow bersarang (`executeWorkflow` dan Tool `kind: "workflow"`). |
| `KNOWLEDGE_DIR` | `../knowledge` | Direktori penyimpanan koleksi & dokumen Markdown (`<collectionId>/<docId>.md`). |
| `KNOWLEDGE_DB_PATH` | `engine/data/knowledge.db` | Lokasi file SQLite indeks Knowledge (FTS5 & vektor embedding). |
| `KNOWLEDGE_MAX_CHUNK_CHARS` | `1500` | Batas karakter maksimal per chunk saat memotong dokumen Markdown. |
| `KNOWLEDGE_CHUNK_OVERLAP_CHARS` | `150` | Jumlah karakter overlap antar potongan dalam section panjang yang dipecah. |

---

## 5. Kontrak Pengujian & Daftar Verifikasi

Seluruh test integrasi berjalan **HTTP-only** dan identik perilakunya antara `engine/test/` (`node:test`) dan `engine-py/tests/` (`pytest`).

### Skenario Wajib Fase 7A
1. `executeWorkflow` mode `batch`: Workflow induk mengirim beberapa Item ke Workflow anak (termasuk Trigger non-webhook seperti `manualTrigger`), hasil `result` anak diteruskan ke induk.
2. `executeWorkflow` mode `perItem` dengan dan tanpa `field`: verifikasi pengayaan Item asli (0, 1, >1 Item anak) serta flatten saat `field` kosong.
3. Isolasi Credential lintas Sub-Workflow: anak membaca `<childId>.env` dan tidak bisa mengakses secret di `<parentId>.env`.
4. Proteksi siklus (`A -> B -> A`) dan batas `SUBWORKFLOW_MAX_DEPTH`: menghasilkan `failed` dengan pesan jelas.
5. **Nested Approval (`waiting` → `approve` → auto-resume)**:
   - Child berhenti di `Approval Node` → induk ikut berstatus `waiting`, `childExecutions` & `waitingChildExecutionId` tercatat, webhook membalas `202`.
   - `POST /executions/:parentId/approve` membalas `409` dengan pesan menyebut child ID.
   - `POST /executions/:childId/approve` menyelesaikan child dan **otomatis** melanjutkan induk sampai `success` (termasuk uji coba *simulated restart* dengan membuat ulang `store`/`app` di atas DB yang sama sebelum approve).
   - Mode `perItem` yang kena Approval di Item pertama, lalu item kedua tetap lanjut setelah Item pertama di-approve.
6. **Agent Tool `kind: "workflow"`**: Agent memanggil Workflow anak sebagai Tool, menerima output, mencatat `childExecutionId` di `meta.toolCalls`, serta mengembalikan objek error ke model bila child `waiting` atau terkena siklus.

### Skenario Wajib Fase 7B
1. CRUD Koleksi & Dokumen via `/knowledge/*`: buat koleksi, `PUT` dokumen Markdown, `GET`, `DELETE`, validasi ID (`_meta` ditolak sebagai `docId`), batas `413`, dan proteksi admin (`ENGINE_API_KEY`, `Origin`, `Host`).
2. Chunking & Sinkronisasi Disk: file `.md` dengan heading bertingkat (`#`, `##`) dan blok kode fenced berisi `# komentar` di-chunk deterministik tanpa memecah blok kode sebagai heading; edit/hapus file di disk tersinkron ke SQLite.
3. Pencarian FTS5 murni (tanpa konfigurasi embedding) termasuk query berisi tanda baca khusus FTS5 (`"a:b (c)*"`).
4. **Hybrid Search (FTS5 + Mock Embedding Provider + RRF)**:
   - Mock server HTTP `/embeddings` lokal untuk koleksi dengan `embedding` (`custom-url`/`openai`).
   - Verifikasi dokumen yang hanya cocok secara semantik (kata berbeda, skor cosine tinggi) ikut terangkat oleh RRF bersama hasil FTS5.
   - Verifikasi re-index berjalan ketika konfigurasi `embedding` pada koleksi diubah.
5. `Knowledge Node` (`upsert`, `search`, `delete`): alur lengkap simulasi `httpRequest` (konverter PDF→MD mock) → `knowledge (upsert)` → `knowledge (search)` → `llm` memakai `{{ json.knowledge.context }}`.
6. **Agent Tool `kind: "knowledge"`**: Agent memanggil pencarian Knowledge lewat Tool dan memakai hasilnya untuk menjawab pertanyaan, tercatat di `meta.toolCalls`.
7. Verifikasi schema lintas bahasa: `cd engine && npm run gen:schema && npm run typecheck && npm test`, `cd engine-py && uv run python scripts/check_schema.py && uv run ruff check src tests scripts && uv run mypy src && uv run pytest -v`, serta `npm run typecheck && npm test && npm run build` di `editor/` dan `editor-svelte/`.
