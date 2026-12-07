# Spec alur-in

Riset PoC: engine workflow terinspirasi n8n. Tujuannya membuktikan tiga hal: workflow bisa dijalankan, data mengalir antar node, dan AI bisa menjadi salah satu node.

Istilah mengikuti [GLOSSARY.md](../GLOSSARY.md). Keputusan arsitektur ada di [docs/adr/](adr/).

## Fase

| Fase | Isi | Selesai jika |
|------|-----|--------------|
| 1 | Engine headless (`engine/`) | Workflow JSON dengan 7 node (lihat [Katalog node](#katalog-node)) bisa dijalankan lewat API, termasuk rantai Trigger → HTTP Request → LLM → Code, dan Execution-nya tersimpan. |
| 2 | Visual editor (`editor/`) | Workflow bisa dibuat/diedit di canvas, dijalankan, dan Item masuk/keluar tiap node dari Execution terakhir bisa dilihat. |
| 3 | Konsep dari openbot | Result, Approval, form Prompt, Schedule, dan Agent jalan di engine dan editor (lihat [Fase 3](#fase-3-konsep-dari-openbot)). |
| 4 | Penyempurnaan integrasi | Pola perkaya Item, auth non-Bearer, retry, webhook ber-secret, dan durasi/token tercatat jalan di engine & editor, dengan test integrasi (lihat [Fase 4](#fase-4-penyempurnaan-integrasi)). |
| 5 | Operasional | Notifikasi failed/waiting, retensi Execution, validasi hasil json, dan sinkron Schedule dari file berjalan di engine, dengan test integrasi (lihat [Fase 5](#fase-5-operasional)). |
| 6 | Pemisahan Env Workflow & Keamanan | Credential Workflow dipisah ke `workflows/.env` + `workflows/<id>.env` tanpa restart engine, isolasi subprocess `Code Node`, proteksi SSRF & API admin, serta perbaikan edge case berjalan dengan test integrasi (lihat [Fase 6](#fase-6-pemisahan-environment-workflow--penguatan-keamanan)). |
| 7 | Sub-Workflow & Knowledge Markdown | **7A**: **Sub-Workflow Node** (`executeWorkflow`), nested pause/resume saat **Execution** anak `waiting`, dan **Tool** `workflow` pada **Agent Node** ([ADR 0008](adr/0008-sub-workflow-dan-nested-approval.md)). **7B**: **Knowledge** Markdown + Hybrid Search SQLite (FTS5 + Embedding RRF), **Knowledge Node** (`knowledge`), **Tool** `knowledge` pada **Agent Node**, API `/knowledge/*`, & panel Editor ([ADR 0009](adr/0009-knowledge-markdown-dan-hybrid-search-sqlite.md)). Lihat [SPEC-FASE-7.md](SPEC-FASE-7.md). |

Setiap fase baru dimulai setelah fase sebelumnya selesai.

## Di luar scope

Multi-user/auth, multi-tenant, queue mode, data binary (termasuk Asset, generate gambar, dan generate video), sistem plugin node, cycle di graph, eksekusi paralel antar cabang, opsi "continue on error", trigger event, Expression berisi JS, credential store terenkripsi, `typeVersion` node, tool Agent lewat MCP (menyusul setelah tool HTTP), node individual lain sebagai tool Agent ([ADR 0002](adr/0002-satu-input-per-node-kecuali-merge.md); memanggil Workflow utuh dan Knowledge sebagai Tool Agent masuk Fase 7, lihat [SPEC-FASE-7.md](SPEC-FASE-7.md)), mengedit Item saat approval, proteksi tumpang-tindih Schedule, dan AI yang menyusun workflow.

## Struktur repo

```text
/
├── engine/                     TypeScript + Hono + Zod, package.json sendiri
├── engine-py/                  Python 3.12+/3.13 + FastAPI + Pydantic v2 (side-by-side)
├── editor/                     React 19 + React Flow, package.json sendiri (fase 2)
├── editor-svelte/              Svelte 5 Runes + @xyflow/svelte + Tailwind CSS v4 (side-by-side)
├── schema/
│   └── workflow.schema.json    di-generate dari definisi Zod di engine
├── workflows/                  file workflow, <id>.json
├── GLOSSARY.md
└── docs/
```

Tidak ada tooling monorepo. Setiap package `engine/` (`engine-py/`) dan `editor/` (`editor-svelte/`) tidak berbagi kode. Editor hanya mengakses engine lewat HTTP API ([ADR 0001](adr/0001-engine-portable-ke-go.md)).

## Implementasi Alternatif (Python FastAPI & Svelte 5 Runes)

Mulai tahap reengineering, repositori menyediakan implementasi *side-by-side* yang mematuhi seluruh kontrak Fase 1–6 pada stack baru:
- **`engine-py/`**: Python 3.12+/3.13 + FastAPI + Pydantic v2 + SQLite WAL + `quickjs-ng` subprocess (`Code Node`) + SDK `openai`/`anthropic` di atas `SafeSdkAsyncTransport` + `croniter`/`watchfiles` ([ADR 0006](adr/0006-reengineering-engine-python-fastapi.md)).
- **`editor-svelte/`**: Vite + Svelte 5 (Runes mode) + `@xyflow/svelte` v1 + Tailwind CSS v4 + `Icon.svelte` nol-runtime ([ADR 0007](adr/0007-reengineering-editor-svelte5-runes.md)).

Spesifikasi teknis lengkap, pemetaan modul 1-ke-1, serta panduan interoperabilitas *cross-stack* didokumentasikan di [docs/SPEC-REENGINEERING.md](SPEC-REENGINEERING.md).

## Format workflow

Struktur workflow didefinisikan dengan Zod di `engine/`. `schema/workflow.schema.json` di-generate dari definisi itu memakai `z.toJSONSchema`. File schema ini adalah kontrak lintas bahasa.

```json
{
  "name": "Ringkas artikel",
  "nodes": [
    { "id": "mulai", "type": "manualTrigger", "params": {} },
    { "id": "ambil", "type": "httpRequest", "params": { "method": "GET", "url": "https://example.com/api/articles" } },
    {
      "id": "ringkas",
      "type": "llm",
      "params": {
        "provider": "openai",
        "model": "gpt-4o-mini",
        "credential": "OPENAI_API_KEY",
        "prompt": "Ringkas artikel ini dalam 2 kalimat: {{ json.content }}",
        "output": "text",
        "field": "llm"
      }
    },
    { "id": "rapikan", "type": "code", "params": { "code": "return items.map(i => ({ title: i.title, summary: i.llm }))" } }
  ],
  "connections": [
    { "from": "mulai", "output": "main", "to": "ambil" },
    { "from": "ambil", "output": "main", "to": "ringkas" },
    { "from": "ringkas", "output": "main", "to": "rapikan" }
  ]
}
```

- Id workflow diambil dari nama file (`workflows/<id>.json`). Id tidak ditulis di dalam file.
- `nodes[].id` harus unik dalam satu workflow.
- `connections[].output` merujuk nama Output node asal. Nilai default-nya `main`.
- `nodes[].position` (`{ x, y }`, opsional) adalah posisi node di canvas editor. Engine mengabaikannya.
- Workflow tidak boleh berisi secret mentah. Credential selalu ditulis sebagai nama env var.

### Validasi

Workflow ditolak saat disimpan atau dimuat jika:

1. tidak sesuai schema;
2. jumlah Trigger ≠ 1;
3. ada Connection ke/dari node yang tidak ada, atau ke Output yang tidak dimiliki node asal;
4. ada node selain Merge yang punya lebih dari satu Connection masuk ([ADR 0002](adr/0002-satu-input-per-node-kecuali-merge.md));
5. graph mengandung cycle;
6. ada Trigger yang punya Connection masuk;
7. ada lebih dari satu Result Node;
8. ekspresi cron Schedule Trigger tidak valid, nama Tool Agent duplikat, `provider` tidak dikenal, `openai`/`anthropic` tanpa `credential`, Connection duplikat identik (`from`, `output`, `to`), atau `llm`/`agent` ber-`output: json` tanpa `schema` yang valid (maupun `inputSchema` Tool tidak valid).

Setiap error validasi berbentuk `{ message, node?, connection? }`:
- `node` berisi id node yang bermasalah;
- `connection` berisi indeks di `connections[]`.

Editor memakai kedua field ini untuk menandai node atau Connection di canvas.

## Item dan Expression

- Item adalah objek JSON polos. Setiap node menerima `Item[]` dan menghasilkan `Item[]` per Output.
- Trigger menghasilkan Item awal:
  - Manual Trigger: body request `run`. Body berupa objek menjadi satu Item, array menjadi banyak Item, body kosong menjadi `[{}]`.
  - Webhook Trigger: satu Item `{ method, headers, query, body }`.
  - Schedule Trigger: satu Item `{ firedAt }`.
- Expression `{{ path.ke.field }}` di parameter string diisi dari **Item saat ini**. `json` merujuk ke Item itu.
  - Contoh: `{{ json.user.name }}`.
  - Segmen path boleh berisi huruf, angka, `_`, dan `-`, misalnya `{{ json.headers.x-signature }}`. Indeks array ditulis sebagai segmen angka: `{{ json.tags.0 }}`.
  - Teks `{{ ... }}` yang bukan Expression valid (misalnya `{{ $json.x }}`) dibiarkan apa adanya.
  - Jika seluruh parameter hanya berisi satu Expression (misalnya `"{{ json.score }}"`), hasilnya nilai mentah: angka tetap angka, objek tetap objek.
  - Jika Expression disisipkan di dalam teks, path yang tidak ada diisi string kosong dan nilai non-string di-`JSON.stringify`.
  - Expression juga diisi di dalam objek dan array parameter (misalnya `headers` dan `body`).
  - Expression tidak bisa mereferensikan output node lain. Untuk kebutuhan itu, pakai Merge atau Code.

## Katalog node

| Type | Output | Perilaku |
|------|--------|----------|
| `manualTrigger` | `main` | Menghasilkan Item dari body request `run`. |
| `webhookTrigger` | `main` | Aktif di `ALL /webhook/<workflow-id>`. Menghasilkan satu Item dari request. |
| `httpRequest` | `main` | Sekali per Item. Params: `method`, `url`, `headers?`, `body?` (semua mendukung Expression), `credential?` (dikirim sebagai `Authorization: Bearer <nilai>`). Hasil: satu Item `{ status, headers, body }` per Item masuk. Jika body respons berupa array JSON, tiap elemen langsung menjadi satu Item (elemen non-objek dibungkus jadi `{ value }`). Expression di `body` bertipe string disisipkan apa adanya (tidak di-escape JSON); pakai body objek agar nilainya aman. |
| `if` | `true`, `false` | Sekali per Item. Params: `left` (Expression), `operator` (`equals`, `notEquals`, `contains`, `gt`, `lt`, `exists`), `right?`. Item diteruskan apa adanya ke `true` atau `false`. |
| `merge` | `main` | Satu-satunya node yang boleh punya banyak input. Mode append: semua Item dari semua input digabung sesuai urutan Connection. |
| `code` | `main` | JS user dijalankan sekali untuk semua Item. Variabel `items` tersedia. Kode harus me-`return` array objek. Dijalankan di subprocess Node terisolasi (`--permission`, batas RAM `CODE_MAX_MEMORY_MB` default 64 MB, batas waktu `CODE_TIMEOUT_MS` default 1 detik, tanpa akses filesystem/env/jaringan; [ADR 0005](adr/0005-isolasi-code-node-dengan-subprocess-permission.md)). |
| `llm` | `main` | Sekali per Item. Params: `provider`, `baseUrl?` (wajib untuk `custom-url`), `model`, `credential?`, `prompt` (Expression), `system?`, `output` (`text` atau `json`), `schema?` (wajib jika `output: json`), `field` (default `llm`). Hasil ditambahkan ke Item asli di `field`. |
| `scheduleTrigger` | `main` | Lihat [Fase 3](#schedule-trigger-scheduletrigger). |
| `agent` | `main` | Lihat [Fase 3](#agent-node-agent). |
| `approval` | `approved`, `rejected` | Lihat [Fase 3](#approval-node-approval). |
| `result` | — | Lihat [Fase 3](#result-node-result). |

Catatan tambahan:
- Param tambahan `httpRequest` (`query`, `field`, `credentialHeader`, `retry`), `maxRetries` di `llm`/`agent`, `secret` di `webhookTrigger`, serta durasi/token di catatan Execution: lihat [Fase 4](#fase-4-penyempurnaan-integrasi).
- Respons `httpRequest` dengan status ≥ 400 dianggap error node.
- Batas waktu: `httpRequest` dan Tool Agent memakai `HTTP_TIMEOUT_MS` (default 30 detik, termasuk membaca body). `llm` dan `agent` memakai `LLM_TIMEOUT_MS` (default 120 detik); untuk `agent` batas ini berlaku untuk seluruh loop per Item. Jika terlewati, node gagal dengan pesan "... melewati batas waktu N ms" (Tool: dikembalikan ke model).
- `code` dijalankan di subprocess terisolasi dengan Node Permission Model ([ADR 0005](adr/0005-isolasi-code-node-dengan-subprocess-permission.md)).

### LLM Node

- Provider dipanggil lewat Vercel AI SDK (`ai`). Provider: `openai`, `anthropic`, `ollama`, `custom-url`. Menambah provider berarti menambah satu entri pemetaan nama → provider AI SDK.
- `output: text` memakai `generateText`. Hasilnya berupa string.
- `output: json` memakai `generateText` dengan `Output.object` dan `schema` (JSON Schema). Hasilnya objek yang sudah tervalidasi. Workflow dengan `output: json` tanpa `schema` ditolak saat validasi (berlaku juga untuk `agent`). `generateObject` tidak dipakai karena sudah deprecated di AI SDK v7.
- Provider `ollama` memakai endpoint OpenAI-compatible Ollama (`OLLAMA_BASE_URL`, default `http://localhost:11434/v1`). Provider `openai` juga membaca `OPENAI_BASE_URL` jika di-set.
- Provider `custom-url` memanggil endpoint OpenAI-compatible apa pun (mis. proxy 9router, LiteLLM, vLLM) lewat chat completions (`POST <baseUrl>/chat/completions`):
  - Param `baseUrl` wajib untuk provider ini dan harus URL valid, mis. `http://10.0.0.5:20128/v1`. Workflow `custom-url` tanpa `baseUrl` ditolak saat validasi. Provider lain mengabaikan `baseUrl`.
  - `credential` opsional. Jika diisi (mis. `NINEROUTER_API_KEY`), nilainya dikirim sebagai `Authorization: Bearer <nilai>`. Jika kosong, request dikirim tanpa header auth. API key tetap tidak ditulis di Workflow.
  - `model` diteruskan apa adanya, mis. `cc/claude-sonnet-4-6` atau nama combo 9router. Engine tidak memvalidasi nama model.
  - Request selalu mengirim `stream: false`: sebagian proxy membalas SSE jika `stream` tidak dikirim, yang membuat AI SDK gagal dengan "Invalid JSON response".
  - `output: json` mengirim `response_format: json_schema`; hasil divalidasi terhadap `schema` oleh engine untuk semua Provider (lihat [Fase 5](#validasi-hasil-output-json-llm-agent)). Sebagian proxy mengabaikan `response_format`, jadi sebutkan juga bentuk JSON di `system`. Berlaku juga untuk `agent`.
  - Provider `openai` tidak cocok untuk proxy semacam ini: AI SDK v4 memakai Responses API (`/v1/responses`) yang sering tidak disediakan proxy.
  - Khusus 9router: token saver (prompt yang disuntikkan dashboard) bisa mengubah output. Matikan untuk Workflow yang butuh output `json` stabil.
- Item diproses berurutan, satu panggilan per Item.

## Semantik Execution

1. Validasi workflow, lalu buat record Execution berstatus `running` beserta snapshot workflow.
2. Jalankan node dalam urutan topologis, satu per satu.
3. Node yang tidak menerima Item sama sekali ditandai `skipped` dan tidak dijalankan. Status ini otomatis menurun ke node di bawahnya.
   - Merge tetap jalan jika minimal satu input-nya punya Item.
4. Jika ada node yang gagal:
   - node itu ditandai `failed` dengan pesan error;
   - Execution berhenti dan ditandai `failed`;
   - node yang belum jalan tidak dicatat.
5. Jika sampai di Approval Node, Execution berhenti dengan status `waiting` sampai keputusan masuk ([ADR 0003](adr/0003-execution-bisa-jeda-di-approval.md)).
6. Jika semua node selesai, Execution ditandai `success`.
7. Execution yang masih `running` saat engine start (engine sempat mati di tengah jalan) ditandai `failed` dengan error "engine berhenti sebelum Execution selesai". Hanya `waiting` yang bisa dilanjutkan.

Status node: `running`, `success`, `failed`, `skipped`, `waiting`.
Status Execution: `running`, `waiting`, `success`, `failed`.

**Output Execution** = Item yang masuk ke Result Node, jika workflow punya Result. Jika tidak punya, output = Item dari node terakhir yang sukses dalam urutan topologis.

Catatan node bisa berisi `meta`: panggilan Tool milik Agent, atau pesan dan keputusan milik Approval.

## Penyimpanan

- **Workflow**: file `workflows/<id>.json`. Bisa di-commit dan di-diff.
- **Execution**: SQLite lewat `node:sqlite` (Node 22+). `status` dan `finished_at` juga disimpan sebagai kolom supaya daftar Execution tidak perlu membaca seluruh data. DB lama dimigrasi otomatis saat engine start. Isi tiap record:
  - id, workflow id, status, waktu mulai/selesai, snapshot workflow;
  - per node: status, Item masuk, Item keluar per Output, dan error.

## Credential

Mulai Fase 6, environment operasional **Engine** (`engine/.env`) dan environment **Credential Workflow** dipisahkan ([ADR 0004](adr/0004-pemisahan-env-workflow-dan-engine.md)):
- Parameter `credential` (dan `secret` pada `webhookTrigger`) berisi **nama key** yang dibaca langsung saat dibutuhkan dari `<WORKFLOWS_DIR>/<id>.env` (khusus satu Workflow) lalu fallback ke `<WORKFLOWS_DIR>/.env` (bersama lintas Workflow), **tanpa me-restart engine** dan **tanpa fallback ke `process.env` milik engine**.
- Nilai Credential tidak pernah dievaluasi lewat Expression `{{ ... }}` dan tidak pernah dikirim lewat HTTP API.
- Jika key tidak ditemukan, node gagal dengan error yang menyebut nama credential dan id workflow-nya.

## API engine

| Method | Path | Fungsi |
|--------|------|--------|
| `GET` | `/workflows` | Daftar workflow (id, name). |
| `GET` | `/workflows/:id` | Isi workflow. |
| `GET` | `/workflows/:id/credentials` | Daftar nama key Credential yang tersedia beserta cakupannya (`workflow` atau `shared`), tanpa nilai secret. |
| `PUT` | `/workflows/:id` | Simpan workflow. Mengembalikan `400` + daftar error jika tidak valid. |
| `DELETE` | `/workflows/:id` | Hapus file workflow. Riwayat Execution tetap disimpan. |
| `POST` | `/workflows/:id/run` | Jalankan workflow dengan body sebagai Item awal, apa pun jenis Trigger-nya (berguna untuk menguji workflow webhook). Default sinkron (`200` Execution lengkap); `?async=1` / `?async=true` mengembalikan `202` snapshot awal `running` dan mengirim progres via WebSocket `/ws`. |
| `ALL` | `/webhook/:workflowId` | Jalankan lewat Webhook Trigger. Menunggu selesai lalu membalas output Execution sebagai JSON (lihat aturan di bawah). |
| `GET` | `/executions?workflowId=&limit=` | Daftar Execution, terbaru dulu. `limit` bilangan bulat 1..1000 (default 100); nilai lain dibalas `400`. |
| `GET` | `/executions/:id` | Execution lengkap dengan data per node. |
| `DELETE` | `/executions/:id` | Hapus satu riwayat Execution (`success`, `failed`, `waiting` → `204`; tidak ditemukan → `404`; berstatus `running` → `409`). Menghapus child `waiting` tidak otomatis menghapus parent. |
| `DELETE` | `/executions?workflowId=` | Bersihkan semua riwayat selesai (`success` dan `failed`) milik `workflowId` (`200` `{ deleted }`; `workflowId` kosong/tidak valid → `400`). Execution `running` dan `waiting` dipertahankan. |
| `POST` | `/executions/:id/approve` | Keputusan Approval per Item: `{ approved, rejected }`. Membalas `400` jika keputusan tidak lengkap, `409` jika Execution tidak `waiting`. Mendukung `?async=1` / `?async=true` (`202` + progres via `/ws`). |
| `WS` | `/ws` | WebSocket live update Execution (dilindungi validasi `Host`, `Origin`, & `ENGINE_API_KEY`). Pesan client: `subscribe` / `unsubscribe` (`workflowId?`, `executionId?`), `ping`. Event server: `execution.started`, `execution.updated`, `execution.finished`, `node.started`, `node.finished`, `execution.deleted`, `executions.cleared`. |

Aturan respons webhook:
- Execution sukses dan menghasilkan 1 Item: dibalas objek Item itu.
- Execution sukses dengan lebih dari 1 Item: dibalas array.
- Execution gagal: dibalas `500` + error.
- Execution berhenti di Approval: dibalas `202` + `{ executionId, status: "waiting" }`.
- Lewat `WEBHOOK_TIMEOUT_MS` (default 30 detik): dibalas `504` berisi `{ error, executionId }`. Execution tetap berjalan dan tercatat; `executionId` bisa dibuka lewat `GET /executions/:id`.
- Workflow tidak ditemukan atau Trigger-nya bukan webhook: dibalas `404`. Workflow yang tidak valid dibalas `400` `{ error: "workflow tidak valid" }` tanpa daftar error (detail lewat `PUT`/`POST /run`).

## Pengujian

- Integration test `node:test` di `engine/` menjalankan file workflow JSON contoh dari ujung ke ujung. Test memeriksa status Execution dan Item per node.
- LLM diganti mock model dari AI SDK (`ai/test`). HTTP Request diarahkan ke server lokal yang dijalankan di dalam test.
- Tidak ada unit test per fungsi internal. Fixture workflow dan hasil yang diharapkan harus tetap bisa dipakai jika engine ditulis ulang di Go.
- Satu test opsional memakai provider asli. Test ini hanya berjalan jika `ALUR_IN_LLM_TEST=1` dan `OPENAI_API_KEY` di-set.

## Menjalankan engine

Butuh Node 22.18+ (lihat `.nvmrc`). TypeScript dijalankan langsung tanpa build step.

Engine default hanya listen di `127.0.0.1`. Endpoint admin dilindungi dari DNS rebinding dan CSRF lintas situs, serta dapat dikunci dengan `ENGINE_API_KEY` di `engine/.env` bila membuka `HOST=0.0.0.0` ke jaringan yang dipercaya.

Jika webhook perlu dijangkau dari luar, pasang reverse proxy yang hanya meneruskan `/webhook/*` ke engine. Jangan buka seluruh API.

```bash
cd engine && npm install
npm start              # http://127.0.0.1:5050 (PORT, HOST, WORKFLOWS_DIR, DB_PATH, HTTP_TIMEOUT_MS, LLM_TIMEOUT_MS, WEBHOOK_TIMEOUT_MS, NOTIFY_WEBHOOK_URL, EXECUTION_RETENTION_DAYS bisa di-set)
npm test
npm run typecheck
npm run gen:schema     # tulis ulang schema/workflow.schema.json setelah src/schema.ts berubah
```

## Fase 2: editor

- Dibangun dengan React + React Flow (xyflow) di `editor/`, dan hanya memakai API di atas.
- Canvas dipakai untuk menambah/menghapus node, menarik Connection dari Output bernama, dan mengedit params lewat panel.
- Error validasi dari `PUT /workflows/:id` ditampilkan di node atau Connection terkait.
- Tombol Run memanggil `/run`. Setelah selesai, setiap node menampilkan status dan Item masuk/keluar dari Execution itu.
- Ada halaman riwayat Execution per workflow.
- Hasil baru tampil setelah Execution selesai. Tidak ada progres live.
- Tombol Jalankan selalu menyimpan workflow dulu. Workflow yang tidak valid tidak dijalankan.
- Riwayat Execution ditampilkan di atas workflow yang sedang terbuka, dicocokkan lewat id node. Jika workflow sudah diubah sejak Execution itu, node baru tampil tanpa status. Salinan workflow lengkapnya tetap tersimpan di Execution.
- Editor menyimpan sendiri salinan kecil daftar jenis node beserta Output dan field-nya (`editor/src/catalog.ts`). File ini harus diperbarui setiap kali node di engine berubah (ADR 0001).

### Menjalankan editor

Jalankan engine lebih dulu, di port 5050. Dev server Vite meneruskan `/api/*` ke engine; alamat engine bisa diubah lewat `ENGINE_URL`.

```bash
cd editor && npm install
npm run dev            # http://localhost:5173
npm run typecheck
```

## Fase 3: konsep dari openbot

Fase ini menambahkan konsep dari openbot di atas engine yang sudah ada. HTTP Request, Code, If, dan Merge tetap dipertahankan. Semua yang ada di bagian ini sudah diimplementasikan. Bagian lain di spec merujuk ke sini untuk detail node fase 3.

### Result Node (`result`)

- Tidak punya Output. Paling banyak satu per workflow. Workflow dengan lebih dari satu Result ditolak saat validasi.
- Item yang masuk ke Result menjadi **output Execution** dan respons webhook. Item diteruskan apa adanya.
- Jika Result di-skip karena cabangnya tidak jalan, output Execution adalah `[]`.
- Workflow **tanpa** Result tetap memakai aturan lama: output = Item dari node terakhir yang sukses. Dengan begitu, workflow yang sudah ada tidak rusak.
- Jika dua cabang sama-sama perlu menjadi hasil, gabungkan dulu dengan Merge, lalu sambungkan ke Result.

### Approval Node (`approval`)

- Output: `approved`, `rejected`. Tidak ada parameter wajib. Parameter `message?` (mendukung Expression) ditampilkan ke approver.
- Saat Approval dijalankan, node berstatus `waiting` dan **seluruh** Execution berhenti dengan status `waiting` ([ADR 0003](adr/0003-execution-bisa-jeda-di-approval.md)). Node yang belum jalan tidak dicatat.
- Keputusan diambil **per Item**:
  - Endpoint: `POST /executions/:id/approve`, body `{ approved: number[], rejected: number[] }`, berisi indeks Item yang masuk ke Approval.
  - Setiap Item harus diputuskan tepat sekali. Jika tidak, endpoint membalas `400`.
  - Pesan `message` diisi Expression per Item saat node mulai menunggu, lalu disimpan di `meta.messages` supaya editor bisa menampilkannya tanpa logika Expression.
  - Item yang disetujui keluar lewat `approved`, yang ditolak lewat `rejected`, tanpa diubah.
- Setelah keputusan masuk:
  - node Approval berstatus `success`, dan Execution kembali `running`;
  - eksekusi lanjut dari node berikutnya dalam urutan topologis.
- State untuk melanjutkan dibangun ulang dari Item keluar per node yang tersimpan di SQLite. Execution `waiting` tetap bisa dilanjutkan setelah engine restart. Tidak ada batas waktu tunggu.
- Execution yang tidak berstatus `waiting` membalas `409` jika endpoint approve dipanggil.
- Respons `POST /executions/:id/approve` adalah Execution lengkap setelah dilanjutkan, sampai selesai atau sampai berhenti di Approval berikutnya.
- Webhook yang Execution-nya berhenti di Approval langsung membalas `202` + `{ executionId, status: "waiting" }`.
- Status node: `running`, `success`, `failed`, `skipped`, `waiting`. Status Execution: `running`, `waiting`, `success`, `failed`.

### Form Prompt di Manual Trigger

- `manualTrigger` mendapat parameter opsional `fields: [{ name, label, kind: "text" | "textarea" }]`.
- Jika `fields` ada, editor menampilkan form itu saat Run, menggantikan textarea JSON. Hasilnya satu Item `{ [name]: nilai }` yang hanya berisi field yang dideklarasikan.
- Engine tidak memvalidasi isi form. `/run` tetap menerima JSON bebas.

### Schedule Trigger (`scheduleTrigger`)

- Params: `cron` (ekspresi cron) dan `timezone?` (default: zona waktu server). Memakai library `croner`.
- Engine mendaftarkan semua workflow ber-schedule saat startup. Jadwal diperbarui saat workflow disimpan, dan dihapus saat workflow dihapus.
- Setiap jadwal menghasilkan satu Item `{ firedAt }` (ISO timestamp).
- Jadwal yang terlewat saat engine mati tidak dijalankan susulan.
- Jika Execution sebelumnya masih `running` atau `waiting`, jadwal berikutnya tetap membuat Execution baru.
- Ekspresi cron yang tidak valid ditolak saat validasi, dengan error di node terkait.

### Agent Node (`agent`)

- Params: sama dengan `llm` (`provider`, `model`, `credential?`, `prompt`, `system?`, `output`, `schema?`, `field`), ditambah `maxSteps` (default 10) dan `tools`.
- Bentuk tool: `{ name, description, inputSchema, method, url, credential? }`.
  - `inputSchema` adalah JSON Schema untuk argumen.
  - Argumen dari model dikirim sebagai JSON body (selain GET) atau query string (GET).
  - `credential` dikirim sebagai `Authorization: Bearer`.
- Respons tool dikembalikan ke model sebagai JSON atau teks. Status ≥ 400 juga dikembalikan ke model sebagai hasil error, tanpa menggagalkan node, supaya model bisa mencoba cara lain.
- Agent dijalankan sekali per Item. Jawaban akhir masuk ke `field`.
- Setiap panggilan tool (nama, argumen, status, respons) dicatat di `meta.toolCalls` pada catatan node Agent, termasuk saat node gagal.
- Credential Tool dicek sebelum model dipanggil. Error di dalam eksekusi Tool akan ditelan AI SDK dan dikirim ke model, sehingga credential yang hilang tidak akan pernah menggagalkan node kalau tidak dicek lebih dulu.
- Nama Tool harus unik dalam satu Agent dan cocok dengan `^[a-zA-Z0-9_-]{1,64}$`.
- Node gagal jika `maxSteps` habis sebelum model memberi jawaban akhir.

### Editor

- Palette dikelompokkan menjadi tiga kategori. Kategori hanya urusan UI dan tidak masuk format workflow. "Flow" tidak dipakai sebagai nama kategori karena bentrok dengan glossary.
  - **Input**: Manual, Webhook, Schedule.
  - **Langkah**: HTTP, Code, LLM, Agent.
  - **Kontrol**: If, Merge, Approval, Result.
- Execution `waiting` menampilkan Item yang menunggu di panel node Approval:
  - tiap Item punya pilihan Setujui/Tolak;
  - ada tombol "Setujui semua" dan "Tolak semua", lalu Kirim.
- Riwayat menandai Execution `waiting` dengan jelas.
- Panel node Agent menampilkan daftar panggilan tool per Item.
- Form Approval tampil di atas panel node, apa pun tab yang aktif. Inspektor Workflow menampilkan pemberitahuan berisi tombol "Putuskan" yang langsung fokus ke node yang menunggu.

## Fase 4: penyempurnaan integrasi

Fase ini menutup celah untuk pola integrasi nyata. Semua perubahan backward compatible: param baru opsional, dan default-nya sama dengan perilaku lama.

### HTTP Request (`httpRequest`): param baru

| Param | Perilaku |
|---|---|
| `query?: Record<string, unknown>` | Mendukung Expression. Ditambahkan ke URL lewat `URLSearchParams` (ter-encode). Nilai non-string di-`JSON.stringify`; `null`/`undefined` dilewati. |
| `field?: string` | Jika diisi: hasil `{ status, headers, body }` disisipkan ke Item asli di `[field]`; satu Item masuk → satu Item keluar; array JSON **tidak** dipecah. Jika kosong: perilaku lama. |
| `credentialHeader?: string` | Nama header untuk `credential`. Jika kosong: `Authorization: Bearer <nilai>` (lama). Jika diisi: nilai env dikirim **apa adanya** ke header itu (Basic: `credentialHeader: "authorization"`, env berisi `Basic xxx`). Berlaku juga untuk Tool Agent. |
| `retry?: { count: 1..5, delayMs?: 0..60000 (default 1000) }` | `count` = jumlah ulangan (total percobaan = `count + 1`). Ulangi per Item jika error jaringan, timeout, status `429` atau `>= 500`. Status `4xx` lain tidak diulang. Pesan error akhir menyebut jumlah percobaan. Batas waktu `HTTP_TIMEOUT_MS` berlaku per percobaan. Retry dengan method non-idempoten (mis. `POST`) bisa menggandakan efek di server tujuan. |

### LLM Node & Agent Node: param baru

- `maxRetries?: 0..5` (default 2 = perilaku AI SDK). Diteruskan ke `generateText({ maxRetries })`; backoff mengikuti AI SDK. `LLM_TIMEOUT_MS` tetap berlaku untuk seluruh percobaan per Item.
- `reasoning?: 'provider-default' | 'none' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max'`. Diteruskan ke `generateText({ reasoning })`; AI SDK memetakan per Provider (mis. `reasoning_effort` untuk `custom-url`/`ollama`). Kosong = tidak dikirim. `none` mematikan thinking model reasoning seperti qwen3. Provider yang tidak mendukung bisa mengabaikan atau menolak.

### Webhook Trigger: keamanan

- Param `secret?: string` = nama env var (Credential). Jika diisi, request wajib membawa header `x-alur-secret` bernilai sama (perbandingan `timingSafeEqual`). Selain itu dibalas `401` dan **tidak** ada Execution yang dibuat. Env var tidak ada → `500` dengan error yang menyebut nama credential.
- Header `authorization`, `cookie`, `proxy-authorization`, dan `x-alur-secret` dibuang dari Item webhook (tidak masuk workflow, tidak tersimpan di SQLite).
- Body `application/x-www-form-urlencoded` di-parse menjadi objek (`Object.fromEntries(new URLSearchParams(text))`).
- Jika webhook perlu dijangkau dari luar, lihat saran reverse proxy di [Menjalankan engine](#menjalankan-engine).

### Observability di catatan Execution

- `NodeRun.startedAt` (ISO) dan `NodeRun.durationMs` dicatat untuk node yang dijalankan runner (`success`/`failed`). Node `skipped` dan Approval `waiting` tidak punya durasi (Approval tetap punya `meta.decidedAt`).
- `llm`/`agent`: `meta.usage = { inputTokens, outputTokens }` = jumlah `totalUsage` semua Item (nilai yang tidak dilaporkan Provider dihitung `0`). Tetap tercatat walau node gagal di tengah.
- Editor menampilkan satu baris "durasi N ms · token in/out" di panel node bila datanya ada.

## Fase 5: operasional

Fase ini menutup celah operasional. Semua lewat env var dan default-nya sama dengan perilaku lama. Tidak ada param Node baru, jadi `schema/workflow.schema.json` dan editor tidak berubah.

### Notifikasi Execution (`NOTIFY_WEBHOOK_URL`)

- Jika di-set, engine mengirim `POST` JSON ke URL itu saat Execution berakhir `failed` atau berhenti `waiting` (termasuk `waiting` berikutnya setelah resume). Tidak dikirim untuk `success`. Berlaku untuk semua Trigger dan resume Approval.
- Body: `{ event: "failed" | "waiting", text, executionId, workflowId, workflowName, node, error?, startedAt, finishedAt? }`. `node` = id node yang gagal / Approval yang menunggu. `text` = ringkasan satu baris Bahasa Indonesia (whitespace/newline berurutan diganti satu spasi), agar Slack incoming webhook langsung bisa menampilkannya. `error` tetap utuh.
- Dikirim di latar belakang: tidak menahan respons `/run`, webhook, atau approve. Batas waktu kirim tetap `HTTP_TIMEOUT_MS`. Gagal kirim hanya di-log (`console.error`); status Execution tidak berubah.
- Execution `running` yang terputus saat engine start (ditandai `failed`) juga dikirim sebagai event `failed` tanpa field `node`; `text` = `Workflow "<nama>" gagal: <error>`.
- Notifikasi bisa hilang jika engine berhenti sebelum sempat terkirim.
- Peringatan: jangan arahkan `NOTIFY_WEBHOOK_URL` ke webhook alur-in yang bisa gagal, karena kegagalannya memicu notifikasi baru (loop).

### Retensi Execution (`EXECUTION_RETENTION_DAYS`)

- Bilangan bulat > 0. Kosong = simpan selamanya (perilaku lama).
- Execution `success`/`failed` dengan `finished_at` lebih tua dari N hari dihapus. `waiting` dan `running` tidak pernah dihapus.
- Dijalankan saat engine start lalu setiap 24 jam. Jumlah yang dihapus dicatat ke log.
- Nilai tidak valid (bukan bilangan bulat > 0, selain kosong): peringatan dicetak ke log dan retensi dimatikan.

### Validasi hasil `output: json` (`llm`, `agent`)

- Hasil divalidasi terhadap `schema` untuk semua Provider (memakai `z.fromJSONSchema` dari Zod). Tidak cocok: node gagal dengan pesan `hasil json tidak sesuai schema: <path>: <pesan>`. Schema yang tidak bisa dikonversi: node gagal dengan pesan yang menyebutnya.
- Perubahan perilaku yang disengaja: workflow lama yang selama ini lolos dengan hasil tidak sesuai schema sekarang gagal.

### Sinkron Schedule dari file

- Engine memantau folder workflow (`fs.watch`). File `<id>.json` yang dibuat, diubah, atau dihapus di luar API (edit manual, `git pull`) menyinkronkan jadwal workflow itu (debounce singkat). Perilaku `PUT`/`DELETE` tetap.

### Pola (tanpa fitur baru)

- **Sub-workflow**: `httpRequest` `POST` ke `http://127.0.0.1:<port>/webhook/<id>` workflow lain. Catatan: Execution terpisah, kena `WEBHOOK_TIMEOUT_MS`, balasan `202` jika berhenti di Approval, dan status `>= 400` menggagalkan node pemanggil.
- **Notifikasi approver**: pakai `NOTIFY_WEBHOOK_URL` (event `waiting`).

## Fase 6: pemisahan environment workflow & penguatan keamanan

Fase ini memisahkan pengelolaan Credential Workflow dari konfigurasi proses Engine tanpa perlu restart, menutup celah keamanan jaringan/eksekusi kode, serta memperbaiki edge case runtime dan Editor.

### Pemisahan Environment (`engine/.env` vs `workflows/.env` & `workflows/<id>.env`)

- **`engine/.env`** khusus memuat konfigurasi operasional proses engine (`PORT`, `HOST`, `ENGINE_API_KEY`, `ALLOWED_ORIGINS`, `BLOCK_PRIVATE_NETWORKS`, `ALLOWED_HOSTS`, `MAX_BODY_BYTES`, `MAX_RESPONSE_BYTES`, `CODE_TIMEOUT_MS`, `CODE_MAX_MEMORY_MB`, `HTTP_TIMEOUT_MS`, `LLM_TIMEOUT_MS`, `WEBHOOK_TIMEOUT_MS`, `NOTIFY_WEBHOOK_URL`, `EXECUTION_RETENTION_DAYS`, `OLLAMA_BASE_URL`, `OPENAI_BASE_URL`).
- **`workflows/.env`** menyimpan Credential bersama untuk seluruh Workflow; **`workflows/<id>.env`** menyimpan Credential khusus Workflow `<id>` (meng-override `workflows/.env`).
- Dibaca langsung dari disk memakai `util.parseEnv` bawaan Node setiap kali dibutuhkan, sehingga penambahan/perubahan Credential berlaku seketika **tanpa me-restart engine** dan tidak memutus Execution yang sedang berjalan ([ADR 0004](adr/0004-pemisahan-env-workflow-dan-engine.md)).
- Terisolasi ketat dari `process.env` milik engine. Provider `openai` dan `anthropic` wajib memiliki `params.credential`.
- `DELETE /workflows/:id` hanya menghapus `<id>.json` dan mempertahankan `<id>.env`.
- `GET /workflows/:id/credentials` mengembalikan `{ credentials: [{ name, scope: "workflow" | "shared" }] }` tanpa nilai secret; Editor menampilkannya sebagai saran autocomplete pada field Credential & Secret.

### Penguatan Keamanan

- **Proteksi SSRF (`httpRequest`, Tool `agent`, `custom-url`, `NOTIFY_WEBHOOK_URL`)**: wajib skema `http:`/`https:` tanpa `user:password`; selalu memblokir alamat cloud metadata/link-local (`169.254.0.0/16`, `fe80::/10`, `0.0.0.0/8`, `metadata.google.internal`) beserta hasil resolusi DNS-nya; memblokir panggilan ke port admin engine sendiri kecuali `/webhook/*` (agar Sub-workflow tetap jalan); memvalidasi ulang setiap hop redirect (maks 5) dan menghapus header autentikasi jika berpindah origin. Mode ketat `BLOCK_PRIVATE_NETWORKS=1` memblokir seluruh jaringan privat/loopback kecuali host di `ALLOWED_HOSTS`.
- **Isolasi Subprocess `Code Node` ([ADR 0005](adr/0005-isolasi-code-node-dengan-subprocess-permission.md))**: dijalankan di subprocess `node --permission` dengan `env: {}`, global jaringan dihapus, context V8 `Object.create(null)` tanpa `eval`/`Function` (`codeGeneration: { strings: false, wasm: false }`), batas RAM `CODE_MAX_MEMORY_MB` (default 64 MB), dan penghentian `SIGKILL` saat melewati `CODE_TIMEOUT_MS` (default 1000 ms).
- **Proteksi Endpoint Admin & Payload**: validasi `Host` loopback (anti-DNS rebinding), validasi `Origin` & `Sec-Fetch-Site` (`ALLOWED_ORIGINS`), penolakan form content-type pada mutasi API admin, autentikasi opsional `ENGINE_API_KEY` (perbandingan SHA-256 `timingSafeEqual`), serta pembatasan ukuran request `MAX_BODY_BYTES` (default 2 MB → `413`) dan respons HTTP keluar `MAX_RESPONSE_BYTES` (default 5 MB).

### Penyempurnaan Runtime, Validasi & Editor

- **Expression & `If Node`**: hanya `{{ json }}` / `{{ json.<path> }}` yang dievaluasi (teks `{{ lainnya }}` tetap utuh) dan `lookup` memakai `Object.hasOwn` (menolak properti prototype). Pada `If Node`, `gt`/`lt` mengembalikan `false` untuk `null`/`""`/non-angka, dan `equals`/`notEquals` membedakan `null`/`undefined` dari `""`.
- **Execution & Penyimpanan**: `resume()` langsung memperbarui `exec.output` dengan keluaran Approval; file Workflow ditulis secara atomik dan JSON korup dibalas `400`; SQLite memakai `WAL`, `busy_timeout`, index tambahan, dan ditutup rapi saat `SIGINT`/`SIGTERM`; `scheduler.sync()` bersifat idempoten terhadap jadwal yang tidak berubah.
- **Editor**: menyelaraskan default parameter pasca-`PUT`, menangani error jaringan tanpa unhandled rejection, menyertakan saran Credential, mengganti input angka (`maxRetries`, `maxSteps`) ke `number`, serta memangkas bundle produksi dengan subset 37 ikon Lucide dan font `latin`.
