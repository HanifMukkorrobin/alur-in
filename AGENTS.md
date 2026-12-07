# alur-in — Panduan Agent & Konteks Proyek

Proyek riset (PoC) **engine workflow terinspirasi n8n** untuk membuktikan tiga hal: **Workflow** DAG bisa dijalankan, **Item** JSON mengalir antar **Node** melalui **Output** bernama, dan **LLM Node** berjalan sebagai salah satu **Node** melalui **Provider** yang dapat diganti.

Status saat ini: **Fase 1 (`engine/`), Fase 2 (`editor/`), Fase 3 (Result, Approval, form Prompt, Schedule, Agent), Fase 4 (penyempurnaan integrasi), Fase 5 (operasional), Fase 6 (pemisahan environment Workflow tanpa restart, isolasi subprocess `Code Node`, proteksi SSRF/API admin, & perbaikan kualitas), serta Reengineering Side-by-Side ke Python FastAPI (`engine-py/`) dan Svelte 5 Runes (`editor-svelte/`) telah selesai** sebagai PoC fungsional. [docs/SPEC.md](docs/SPEC.md) dan [docs/SPEC-REENGINEERING.md](docs/SPEC-REENGINEERING.md) adalah sumber kebenaran; jika dokumen ini berbeda, ikuti SPEC.

---

## Peta Repositori

```text
/
├── engine/
│   ├── src/
│   │   ├── schema.ts          # Sumber tunggal schema Zod v4 + validasi graph + topological sort (Kahn)
│   │   ├── net.ts             # Proteksi SSRF, redirect aman, perbandingan secret konstan, & batas byte stream
│   │   ├── code-runner.ts     # Eksekutor subprocess terisolasi (`node --permission`) untuk Code Node
│   │   ├── nodes.ts           # Expression resolver {{ json.* }}, Provider, batas waktu, runner tiap Node
│   │   ├── engine.ts          # Eksekutor Workflow sekuensial, status Skipped/Waiting, resume Approval, output Execution
│   │   ├── scheduler.ts       # Penjadwal Schedule Trigger (croner), sync idempoten saat PUT/DELETE & `fs.watch`
│   │   ├── store.ts           # Persistensi Workflow JSON atomik, pembacaan live `workflows/*.env`, & Execution SQLite (WAL)
│   │   ├── app.ts             # HTTP API Hono (endpoints /workflows, /credentials, /webhook, /executions, /approve)
│   │   └── main.ts            # Entry point server (default 127.0.0.1:5050) + graceful shutdown
│   ├── scripts/gen-schema.ts  # Generator schema/workflow.schema.json dari engine/src/schema.ts
│   └── test/
│       ├── engine.test.ts     # Integration test HTTP-only (node:test + MockLanguageModelV4)
│       └── fixtures/*.json    # Fixture Workflow untuk test portable
├── engine-py/
│   ├── pyproject.toml         # Konfigurasi uv, FastAPI, Pydantic v2, ruff, mypy, pytest
│   ├── scripts/check_schema.py # Verifikasi paritas schema.py <-> workflow.schema.json & fixture
│   ├── src/alur_engine/
│   │   ├── schema.py          # Validasi Pydantic v2 ketat, validasi DAG/cron/JSON Schema, Kahn
│   │   ├── net.py             # Proteksi SSRF, SafeAsyncTransport/SafeSdkAsyncTransport, limit byte
│   │   ├── code_runner.py     # Eksekutor subprocess terisolasi (quickjs-ng, env={})
│   │   ├── nodes.py           # Expression {{ json.* }}, adapter OpenAI/Anthropic/Ollama/custom-url, runners
│   │   ├── engine.py          # execute(), prepare_resume(), resume(), notify(), flush_notifications()
│   │   ├── scheduler.py       # Scheduler async (croniter) + watcher watchfiles
│   │   ├── store.py           # Persistensi Workflow atomik, live *.env, & SQLite WAL
│   │   ├── app.py             # HTTP API FastAPI + middleware proteksi admin & webhook timeout
│   │   └── main.py            # Entry point Uvicorn + lifespan
│   └── tests/test_engine.py   # 44 integration test (porting penuh Fase 1-6 + paritas schema)
├── editor/
│   ├── src/
│   │   ├── App.tsx            # Canvas React Flow, toolbar, sidebar daftar Workflow & riwayat Execution
│   │   ├── Panel.tsx          # Panel kanan: input run, parameter Node (commit onBlur), inspeksi Item
│   │   ├── catalog.ts         # Salinan kecil definisi Node, Output, defaults, & fields untuk editor
│   │   ├── api.ts             # Client HTTP ke /api/*
│   │   ├── styles.css         # Tailwind CSS + token tema @theme & styling React Flow (light mode)
│   │   └── main.tsx           # Bootstrap React 19
│   └── vite.config.ts         # Proxy /api/* -> ENGINE_URL (default http://127.0.0.1:5050)
├── editor-svelte/
│   ├── svelte.config.js       # Mode Svelte 5 runes ketat (runes: true)
│   ├── vite.config.ts         # Proxy /api/* -> ENGINE_URL (default http://127.0.0.1:5050)
│   ├── src/
│   │   ├── App.svelte         # Pembungkus SvelteFlowProvider
│   │   ├── styles.css         # Tailwind CSS v4 + token @theme & styling .svelte-flow__*
│   │   └── lib/
│   │       ├── catalog.ts     # Salinan kontrak 11 Node (sinkron 4-titik dengan schema)
│   │       ├── api.ts         # Client HTTP ke /api/*
│   │       ├── icons.ts       # Subset 37 ikon Lucide (nol runtime Iconify)
│   │       ├── canvas-context.ts # Getter context reaktif untuk AlurNode.svelte
│   │       └── components/    # Komponen Svelte 5 runes (EditorShell, AlurNode, Sidebar, Panel, dll.)
│   └── test/editor.test.ts    # Test kontrak catalog & verifikasi subset 37 ikon Lucide
├── schema/
│   └── workflow.schema.json   # Kontrak JSON Schema lintas bahasa (Draft 2020-12)
├── workflows/                 # File Workflow tersimpan (<id>.json)
├── docs/
│   ├── SPEC.md                # Spesifikasi lengkap Fase 1–6 (sumber kebenaran)
│   ├── SPEC-REENGINEERING.md  # Spesifikasi reengineering Python FastAPI & Svelte 5
│   └── adr/
│       ├── 0001-engine-portable-ke-go.md
│       ├── 0002-satu-input-per-node-kecuali-merge.md
│       ├── 0003-execution-bisa-jeda-di-approval.md
│       ├── 0004-pemisahan-env-workflow-dan-engine.md
│       ├── 0005-isolasi-code-node-dengan-subprocess-permission.md
│       ├── 0006-reengineering-engine-python-fastapi.md
│       └── 0007-reengineering-editor-svelte5-runes.md
├── GLOSSARY.md                # Ubiquitous language proyek (wajib dipatuhi)
└── .agents/                   # Scoped rules & skills khusus proyek alur-in
```

---

## Invarian Arsitektur Wajib

1. **Pemisahan Total Engine ↔ Editor ([ADR 0001](docs/adr/0001-engine-portable-ke-go.md))**:
   - Tidak ada tooling monorepo; `engine/`, `engine-py/`, `editor/`, dan `editor-svelte/` memiliki konfigurasi dependensi terpisah dan **dilarang saling meng-import kode**.
   - Komunikasi editor (`editor/` maupun `editor-svelte/`) ke engine (`engine/` maupun `engine-py/`) **hanya** melalui HTTP API (lewat proxy `/api/*` di Vite).
   - Integration test di `engine/test/engine.test.ts` dan `engine-py/tests/test_engine.py` menguji lewat HTTP API dan fixture JSON bersama.

2. **Sinkronisasi Kontrak 4-Titik**:
   Setiap perubahan pada jenis **Node**, parameter, atau **Output** wajib memperbarui keempat titik ini secara berurutan:
   1. `engine/src/schema.ts` & `engine/src/nodes.ts`, lalu `cd engine && npm run gen:schema` untuk memperbarui `schema/workflow.schema.json`.
   2. `engine-py/src/alur_engine/schema.py` & `nodes.py`, lalu `cd engine-py && uv run python scripts/check_schema.py`.
   3. `editor/src/catalog.ts` (`cd editor && npm test`).
   4. `editor-svelte/src/lib/catalog.ts` (`cd editor-svelte && npm test`).

3. **Aturan Graph DAG ([ADR 0002](docs/adr/0002-satu-input-per-node-kecuali-merge.md))**:
   - Setiap **Workflow** wajib memiliki **tepat 1 Trigger** (`manualTrigger`, `webhookTrigger`, atau `scheduleTrigger`) dengan **0 Connection masuk**, dan paling banyak **1 Result Node**.
   - Setiap **Node** hanya boleh memiliki **maksimal 1 Connection masuk**, **kecuali `Merge Node` (`merge`)**.
   - Graph tidak boleh mengandung cycle; validasi memakai topological sort Kahn yang stabil mengikuti urutan `nodes[]`.
   - Error validasi memakai format `{ message, node?, connection? }` (`node` = id node, `connection` = indeks di `connections[]`).

4. **Batas Expression**:
   - **Expression** hanya mendukung path field `{{ json.path.ke.field }}` dari **Item** yang sedang diproses (bukan `$json`, bukan JavaScript, dan tidak bisa membaca Item milik Node lain). Segmen path boleh berisi huruf, angka, `_`, dan `-` (mis. `{{ json.headers.x-signature }}`).
   - Satu string yang seluruhnya berisi satu Expression (mis. `"{{ json.score }}"`) mengembalikan nilai mentah (angka tetap angka, objek tetap objek); jika disisipkan dalam teks, nilai `null`/`undefined` menjadi `""` dan non-string di-`JSON.stringify`.

5. **Di Luar Scope ([SPEC.md](docs/SPEC.md))**:
   Jangan menambahkan fitur di luar scope tanpa persetujuan eksplisit user. Daftar resmi ada di bagian "Di luar scope" SPEC: multi-user/auth, multi-tenant, queue mode, data binary, sistem plugin node, cycle di graph, eksekusi paralel antar cabang, opsi "continue on error", trigger event, Expression berisi JS, credential store terenkripsi, `typeVersion` node, tool Agent lewat MCP, node lain sebagai tool Agent, mengedit Item saat approval, proteksi tumpang-tindih Schedule, dan AI penyusun workflow. Schedule Trigger, Agent dengan Tool HTTP, dan live update Execution via WebSocket **sudah masuk scope**.

---

## Bahasa & Ubiquitous Language

Gunakan **Bahasa Indonesia** untuk dokumentasi, komentar kode, pesan error validasi/runtime, label UI editor, dan deskripsi test. Patuhi istilah dari [GLOSSARY.md](GLOSSARY.md):

| Istilah Wajib | Makna | Hindari |
|---|---|---|
| **Workflow** | DAG berisi Node yang dihubungkan Connection dari 1 Trigger | flow, pipeline, scenario, automation |
| **Node** | Satu langkah operasi dalam Workflow | step, block, action, task |
| **Output** | Jalur keluar bernama pada Node (`main`, `true`, `false`, `approved`, `rejected`) | port, handle, output index |
| **Connection** | Sambungan berarah dari Output satu Node ke Node lain | edge, link, wire |
| **Item** | Satu objek JSON yang mengalir lewat Connection | record, row, message, payload |
| **Expression** | Template `{{ json.path }}` tanpa kode JS | formula, script, binding |
| **Credential** | Nama env var yang menyimpan secret di luar Workflow | secret, key, token (untuk referensinya) |
| **Trigger** | Node awal yang memulai Execution | starter, entry point |
| **LLM Node** | Node pemanggil model bahasa lewat Provider | AI node, agent, chatbot node |
| **Agent Node** | Node yang membiarkan model memanggil Tool berulang kali | AI agent, bot, assistant |
| **Tool** | Kemampuan (endpoint HTTP) yang boleh dipanggil Agent Node | function, action, plugin |
| **Approval Node** | Node yang menghentikan Execution sampai Item diputuskan | review, gate, human step |
| **Result Node** | Node akhir penanda Item hasil Execution | output node, end node, response node |
| **Provider** | Layanan model bahasa (`openai`, `anthropic`, `ollama`, `custom-url`) | vendor, backend, model host |
| **Merge Node** | Satu-satunya Node yang boleh menerima >1 Connection masuk | join, combine |
| **Code Node** | Node berisi potongan JS user (`items` tersedia) | function node, script node |
| **Execution** | Satu kali jalannya Workflow beserta snapshot & catatan Item | run, job, instance |
| **Waiting** | Status Execution yang berhenti di Approval Node | paused, pending, suspended |
| **Skipped** | Status Node yang tidak dijalankan karena tidak menerima Item | ignored, inactive, disabled |

---

## Katalog Node & Semantik Runtime

| `type` | `Output` | Perilaku Singkat |
|---|---|---|
| `manualTrigger` | `main` | Meneruskan Item awal dari body `POST /workflows/:id/run` (objek → 1 Item, array → banyak Item, kosong → `[{}]`). |
| `webhookTrigger` | `main` | Aktif di `ALL /webhook/:workflowId`; menghasilkan 1 Item `{ method, headers, query, body }`. `secret?` (nama env var) → wajib header `x-alur-secret` sama (`timingSafeEqual`), selain itu `401` tanpa Execution. Header `authorization`, `cookie`, `proxy-authorization`, `x-alur-secret` dibuang dari Item; body form-urlencoded di-parse jadi objek. |
| `scheduleTrigger` | `main` | `cron` + `timezone?` (croner); menghasilkan 1 Item `{ firedAt }`. Cron tidak valid ditolak saat validasi. |
| `httpRequest` | `main` | Sekali per Item; mendukung Expression pada `url`, `headers`, `body`, `query?` (di-encode lewat `URLSearchParams`, `null`/`undefined` dilewati), plus `credential` (`Authorization: Bearer <nilai>`, atau nilai mentah ke `credentialHeader?`). Status `>= 400` gagal. Batas waktu `HTTP_TIMEOUT_MS` (default 30 detik) per percobaan; `retry?` `{ count: 1..5, delayMs? }` mengulang error jaringan/timeout/`429`/`>= 500`. Jika `field?` diisi, `{ status, headers, body }` disisipkan ke Item asli dan array tidak dipecah; jika tidak, respons array JSON dipecah menjadi banyak Item, selain itu `{ status, headers, body }`. |
| `if` | `true`, `false` | Sekali per Item; `left`, `operator` (`equals`, `notEquals`, `contains`, `gt`, `lt`, `exists`), `right?`. |
| `merge` | `main` | Menggabungkan semua Item dari semua Connection masuk sesuai urutan `connections[]`. |
| `code` | `main` | Menjalankan JS sekali untuk seluruh `items` di subprocess terisolasi (`node --permission`, batas RAM `CODE_MAX_MEMORY_MB` default 64 MB, timeout `CODE_TIMEOUT_MS` default 1000 ms, tanpa akses fs/env/network); wajib `return` array objek. |
| `llm` | `main` | Sekali per Item via Vercel AI SDK (`ai` v7); Param `baseUrl` wajib untuk provider `custom-url` (endpoint OpenAI-compatible, mis. proxy 9router). Mode `text` (`generateText`) atau `json` (`generateText` + `Output.object` + `schema`, `schema` wajib dan dicek saat validasi); hasil disisipkan ke `[field]` pada Item asli (default `llm`). Batas waktu `LLM_TIMEOUT_MS` (default 120 detik). `maxRetries?` (0..5) dan `reasoning?` diteruskan ke `generateText`; token dijumlah di `meta.usage` `{ inputTokens, outputTokens }`. |
| `agent` | `main` | Param `llm` + `maxSteps` (default 10) + `tools` (HTTP). Sekali per Item; panggilan Tool dicatat di `meta.toolCalls`; error Tool dikembalikan ke model. `LLM_TIMEOUT_MS` berlaku untuk seluruh loop per Item. `maxRetries?`, `reasoning?`, dan `meta.usage` sama seperti `llm`; Tool mendukung `credentialHeader?`. |
| `approval` | `approved`, `rejected` | Menghentikan seluruh Execution (`waiting`) sampai `POST /executions/:id/approve` memutuskan tiap Item ([ADR 0003](docs/adr/0003-execution-bisa-jeda-di-approval.md)). |
| `result` | — | Maks 1 per Workflow; Item masuknya menjadi output Execution & respons webhook. |

**Semantik Execution (`engine/src/engine.ts`)**:
- Record Execution berstatus `running` beserta snapshot Workflow disimpan ke SQLite sebelum eksekusi dimulai.
- Node berjalan satu per satu sesuai urutan topologis.
- Node non-trigger yang menerima 0 Item ditandai `skipped` (status menurun ke hilir kecuali `merge` yang mendapat Item dari cabang lain).
- Jika suatu Node melempar error, Node ditandai `failed`, Execution berhenti & ditandai `failed`, dan Node berikutnya tidak dicatat.
- Approval Node membuat Execution `waiting`; resume dibangun ulang dari catatan SQLite (tahan restart).
- Jika `NOTIFY_WEBHOOK_URL` di-set, engine mengirim `POST` JSON saat Execution `failed` atau `waiting` di latar belakang (tidak menahan respons; error kirim hanya di-log). Jika `EXECUTION_RETENTION_DAYS` di-set, Execution `success`/`failed` yang lebih tua dihapus saat start dan tiap 24 jam.
- Execution yang masih `running` saat engine start (engine sempat mati) ditandai `failed`.
- `exec.output` = Item masuk Result Node jika ada (`[]` jika Result di-skip); selain itu semua Item dari Node terakhir yang `success`.

**HTTP API Engine (`engine/src/app.ts`)**:
- `GET /workflows`, `GET /workflows/:id`, `GET /workflows/:id/credentials` (daftar nama key + scope `workflow`/`shared` tanpa nilai), `PUT /workflows/:id` (400 + `{ errors }` jika invalid), `DELETE /workflows/:id` (hapus `<id>.json`, sementara `<id>.env` & riwayat Execution tetap disimpan).
- `POST /workflows/:id/run` (memvalidasi ulang saat dimuat; bekerja untuk trigger apa pun; `?async=1` langsung membalas `202` dan memancarkan progres lewat `/ws`).
- `ALL /webhook/:workflowId` (wajib punya `webhookTrigger`, timeout respons `WEBHOOK_TIMEOUT_MS` (default 30 detik) → `504` berisi `{ error, executionId }` sementara Execution tetap berjalan; output 1 Item dibalas sebagai objek, >1 Item sebagai array).
- `GET /executions?workflowId=&limit=` (`limit` default 100, maks 1000; tidak valid → 400) dan `GET /executions/:id`.
- `DELETE /executions/:id` (hapus satu Execution `success`/`failed`/`waiting` → `204`, `running` → `409`, tidak ada → `404`) dan `DELETE /executions?workflowId=` (bersihkan `success` & `failed` → `200` `{ deleted }`).
- `POST /executions/:id/approve` body `{ approved: number[], rejected: number[] }` (400 jika keputusan tidak lengkap, 409 jika Execution bukan `waiting`; mendukung `?async=1`).
- `WS /ws` untuk live update Execution (`subscribe`/`unsubscribe` per `workflowId`/`executionId`, event `execution.*`, `node.*`, `execution.deleted`, `executions.cleared`) dengan proteksi `Host`, `Origin`, & `ENGINE_API_KEY`.
- Webhook yang kena Approval membalas `202` + `{ executionId, status: "waiting" }`.

---

## Konvensi Teknis & Pitfall Kritis

- **Runtime & TypeScript**: Butuh **Node >= 22.18** (`.nvmrc`: `26`, aktif `v26.13.0`). `engine/` mengeksekusi `.ts` langsung tanpa build step (`erasableSyntaxOnly: true`, `verbatimModuleSyntax: true`, `allowImportingTsExtensions: true`):
  - Import lokal wajib memakai ekstensi `.ts`.
  - Import tipe wajib memakai `import type`.
  - Dilarang memakai fitur TS non-erasable (`enum`, `namespace`, parameter properties constructor).
- **Zod v4 & Schema**: Gunakan `z.strictObject` dan `z.toJSONSchema(Workflow, { io: 'input' })`.
- **Vercel AI SDK v7**: Untuk output JSON terstruktur, gunakan `generateText` dengan `Output.object({ schema: jsonSchema(...) })` — **jangan** memakai `generateObject` (deprecated di v7).
- **Storage & ID**: Workflow `id` diambil dari nama file `workflows/<id>.json` (`/^[\w-]+$/`) dan **tidak ditulis** di dalam isi JSON. Execution disimpan sebagai JSON ter-serialisasi di SQLite lewat built-in `node:sqlite` (`DatabaseSync`), dengan kolom `status`/`finished_at` terpisah untuk daftar Execution (DB lama dimigrasi otomatis).
- **Credential & Pemisahan `.env` ([ADR 0004](docs/adr/0004-pemisahan-env-workflow-dan-engine.md))**: Hanya simpan nama key di parameter `credential` / `secret`. Nilai Credential Workflow disimpan di `workflows/<id>.env` (khusus satu Workflow) atau `workflows/.env` (bersama lintas Workflow), dibaca live tanpa restart engine, dan **terisolasi ketat dari `engine/.env` / `process.env`**. Jangan pernah menaruh secret mentah di file Workflow atau kode.
- **Keamanan `Code Node` & API ([ADR 0005](docs/adr/0005-isolasi-code-node-dengan-subprocess-permission.md))**: `Code Node` dijalankan di subprocess `node --permission` dengan `env: {}` dan batas memori. Endpoint admin dilindungi dari DNS rebinding & CSRF lintas situs; set `ENGINE_API_KEY` di `engine/.env` jika membuka `HOST=0.0.0.0`.
- **Gaya Kode Minimalis**: Pertahankan kesederhanaan PoC (file kecil, tanpa ORM, tanpa build tool tambahan di `engine/`, serta Tailwind CSS + Iconify tanpa component kit berat di `editor/`).

---

## Perintah Menjalankan & Verifikasi

```bash
# Engine Python FastAPI (Python >= 3.12 + uv)
cd engine-py && uv sync --dev
uv run alur-engine                          # Jalankan server FastAPI di http://127.0.0.1:5050
uv run python scripts/check_schema.py       # Verifikasi paritas schema.py <-> workflow.schema.json
uv run ruff check src tests scripts         # Lint
uv run mypy src                             # Static typecheck ketat
uv run pytest -v                            # Jalankan 44 integration test

# Editor Svelte 5 Runes (jalankan engine lebih dulu di port 5050)
cd editor-svelte && npm install
npm run dev                                 # Jalankan Vite dev server di http://localhost:5173
npm run typecheck                           # svelte-check (runes + TypeScript)
npm test                                    # Verifikasi kontrak catalog & subset 37 ikon
npm run build                               # Build produksi

# Engine Node (Node >= 22.18)
cd engine && npm install
npm start              # Jalankan HTTP server di http://127.0.0.1:5050 (membaca engine/.env jika ada)
npm run typecheck      # Typecheck TypeScript (tsc)
npm test               # Jalankan integration test (node --test --test-concurrency=1 test/)
npm run gen:schema     # Regenerasi schema/workflow.schema.json setelah ubah src/schema.ts

# Editor React (jalankan engine lebih dulu di port 5050)
cd editor && npm install
npm run dev            # Jalankan Vite dev server di http://localhost:5173
npm run typecheck      # Typecheck TypeScript (tsc)
npm test               # Jalankan test kontrak catalog & subset ikon (node:test)
npm run build          # Build produksi (vite build)
```

**Environment Variables**:
- **Engine (`engine/.env`)**: `PORT` (default `5050`), `HOST` (default `127.0.0.1`), `ENGINE_API_KEY` (opsional, kunci endpoint admin), `ALLOWED_ORIGINS` (opsional), `BLOCK_PRIVATE_NETWORKS` (`1` untuk blokir IP privat/loopback), `ALLOWED_HOSTS` (daftar host yang diizinkan saat `BLOCK_PRIVATE_NETWORKS=1`), `MAX_BODY_BYTES` (default `2097152`), `MAX_RESPONSE_BYTES` (default `5242880`), `HTTP_TIMEOUT_MS` (default `30000`, juga untuk Tool Agent), `LLM_TIMEOUT_MS` (default `120000`), `WEBHOOK_TIMEOUT_MS` (default `30000`), `CODE_TIMEOUT_MS` (default `1000`), `CODE_MAX_MEMORY_MB` (default `64`), `NOTIFY_WEBHOOK_URL` (opsional), `EXECUTION_RETENTION_DAYS` (opsional, bilangan bulat > 0), `WORKFLOWS_DIR` (default `../workflows`), `DB_PATH` (default `engine/data/executions.db`), `OPENAI_BASE_URL`, `OLLAMA_BASE_URL` (default `http://localhost:11434/v1`).
- **Workflow (`workflows/.env` & `workflows/<id>.env`)**: Seluruh Credential Workflow seperti `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, secret webhook, dan API key layanan pihak ketiga (berlaku langsung tanpa restart engine).
- Test opt-in LLM asli: `ALUR_IN_LLM_TEST=1` + `OPENAI_API_KEY`.
- Editor: `ENGINE_URL` (default `http://127.0.0.1:5050`), `ENGINE_API_KEY` (opsional, diteruskan otomatis oleh proxy Vite).

---

## Referensi & Customizations Proyek

- Spesifikasi lengkap: [docs/SPEC.md](docs/SPEC.md) dan [docs/SPEC-REENGINEERING.md](docs/SPEC-REENGINEERING.md)
- Kamus istilah: [GLOSSARY.md](GLOSSARY.md)
- ADR: [0001-engine-portable-ke-go.md](docs/adr/0001-engine-portable-ke-go.md), [0002-satu-input-per-node-kecuali-merge.md](docs/adr/0002-satu-input-per-node-kecuali-merge.md), [0003-execution-bisa-jeda-di-approval.md](docs/adr/0003-execution-bisa-jeda-di-approval.md), [0004-pemisahan-env-workflow-dan-engine.md](docs/adr/0004-pemisahan-env-workflow-dan-engine.md), [0005-isolasi-code-node-dengan-subprocess-permission.md](docs/adr/0005-isolasi-code-node-dengan-subprocess-permission.md), [0006-reengineering-engine-python-fastapi.md](docs/adr/0006-reengineering-engine-python-fastapi.md), [0007-reengineering-editor-svelte5-runes.md](docs/adr/0007-reengineering-editor-svelte5-runes.md)
- Scoped rules di `.agents/rules/`: `engine.md`, `engine-py.md`, `editor.md`, `editor-svelte.md`, `workflows-json.md`
- Project skills di `.agents/skills/`: `impeccable` (disalin dari `.claude/skills/impeccable`)
