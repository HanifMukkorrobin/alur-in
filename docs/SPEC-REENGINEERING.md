# Spec Reengineering `alur-in`: Python FastAPI (`engine-py/`) & Svelte 5 Runes (`editor-svelte/`)

Dokumen ini melengkapi [docs/SPEC.md](SPEC.md) sebagai spesifikasi teknis lengkap untuk implementasi *side-by-side* **`alur-in`** pada stack **Python 3.12+/3.13 + FastAPI + Pydantic v2 (`engine-py/`)** dan **Svelte 5 (Runes) + `@xyflow/svelte` + Tailwind CSS v4 (`editor-svelte/`)**.

> **Catatan Klarifikasi Stack Awal:** Stack orisinal proyek ini menggunakan **Node.js + TypeScript + Hono + Zod v4** pada `engine/` serta **React 19 + Vite 8 + `@xyflow/react` + Tailwind CSS v4** pada `editor/` (bukan Next.js). Implementasi lama tersebut tetap dipertahankan utuh, sementara stack baru membuktikan portabilitas kontrak HTTP API, JSON Schema lintas bahasa ([schema/workflow.schema.json](../schema/workflow.schema.json)), dan skema SQLite secara nyata ([ADR 0001](adr/0001-engine-portable-ke-go.md)).

Istilah wajib mengikuti [GLOSSARY.md](../GLOSSARY.md). Keputusan arsitektur khusus stack baru dicatat di [ADR 0006](adr/0006-reengineering-engine-python-fastapi.md) dan [ADR 0007](adr/0007-reengineering-editor-svelte5-runes.md).

---

## 1. Arsitektur Lintas-Stack & Kontrak 4-Titik

Seluruh komponen editor dan engine terpisah secara total tanpa berbagi kode. Komunikasi hanya melewati HTTP API (`/api/*` yang di-proxy oleh Vite ke `ENGINE_URL`), kontrak schema JSON (`schema/workflow.schema.json`), direktori Workflow (`workflows/*.json` dan `workflows/*.env`), serta SQLite (`executions.db`).

```mermaid
flowchart LR
  subgraph Editors["Visual Editors (HTTP /api/* proxy)"]
    E1["editor/ (React 19 + @xyflow/react)"]
    E2["editor-svelte/ (Svelte 5 Runes + @xyflow/svelte)"]
  end

  subgraph Engines["Workflow Engines (HTTP :5050)"]
    B1["engine/ (Node + Hono + Zod)"]
    B2["engine-py/ (Python + FastAPI + Pydantic v2)"]
  end

  subgraph Shared["Kontrak & State Bersama"]
    S1["schema/workflow.schema.json (Draft 2020-12)"]
    S2["workflows/<id>.json + workflows/.env & <id>.env"]
    S3["SQLite executions.db (WAL, skema identik)"]
  end

  E1 -- "HTTP API" --> B1
  E1 -. "Cross-stack" .-> B2
  E2 -- "HTTP API" --> B2
  E2 -. "Cross-stack" .-> B1

  B1 --- S1
  B2 --- S1
  B1 --- S2
  B2 --- S2
  B1 --- S3
  B2 --- S3
```

### Sinkronisasi Kontrak 4-Titik

Setiap perubahan pada jenis **Node**, parameter, atau **Output** wajib disinkronkan di empat titik berikut:

1. `engine/src/schema.ts` → jalankan `cd engine && npm run gen:schema` untuk memperbarui `schema/workflow.schema.json`.
2. `engine-py/src/alur_engine/schema.py` & `nodes.py` → verifikasi dengan `cd engine-py && uv run python scripts/check_schema.py`.
3. `editor/src/catalog.ts` → verifikasi dengan `cd editor && npm test`.
4. `editor-svelte/src/lib/catalog.ts` → verifikasi dengan `cd editor-svelte && npm test`.

---

## 2. Matriks Paritas Fase 1–6

| Kapabilitas (SPEC Fase 1–6) | `engine/` (Node) | `engine-py/` (Python FastAPI) | `editor-svelte/` (Svelte 5) |
|---|---|---|---|
| **11 Jenis Node & DAG Kahn** | Zod v4 `z.strictObject` | Pydantic v2 `StrictModel(extra="forbid", strict=True)` + `jsonschema` | `catalog.ts` tersinkron dengan `workflow.schema.json` |
| **Expression `{{ json.* }}`** | `resolve()` dengan `Object.hasOwn` | `resolve()` hanya traversal `dict`/`list` (anti attribute leak) | Hint Expression & monospace font di `ParamField.svelte` |
| **`httpRequest` (query/field/credentialHeader/retry)** | `safeFetch` + `URLSearchParams` | `safe_request` (`httpx` manual redirect) + `_append_query_params` | Seluruh 9 field parameter + `onblur` commit |
| **`If` & `Merge` & `Result`** | `toFiniteNumber`, `isEqualValue` | `_to_finite_number` (`bool` ditolak), `_is_equal_value`, `result` | Multi-handle Output (`true`/`false`), legend `Aktif`/`Skipped` |
| **`Code Node` Terisolasi (ADR 0005)** | Subprocess `node --permission` + `vm` | Subprocess `python` (`env={}`) + `quickjs-ng` berbatas RAM & waktu | Editor kode monospace (`kind: 'code'`, 9 baris) |
| **`LLM Node` & `Agent Node`** | Vercel AI SDK v7 (`ai`) | SDK resmi tipis (`openai`, `anthropic`) di atas `SafeSdkAsyncTransport` | Field `provider`, `baseUrl`, `reasoning`, `maxRetries`, `tools`, `ToolCalls.svelte` |
| **Validasi Hasil `output: json`** | `z.fromJSONSchema` | `jsonschema.validators.validator_for` + format pesan identik | `strictJson` live feedback di `ParamField.svelte` |
| **Approval Node (ADR 0003)** | `waiting` → `POST /approve` | `prepare_resume` tanpa `await` + `asyncio.Lock` (anti double-approve `409`) | `ApprovalForm.svelte` di atas panel Node + banner `waitingAt` |
| **Schedule Trigger & File Watch** | `croner` + `fs.watch` | `croniter(..., second_at_beginning=True)` + `ZoneInfo` + `watchfiles.awatch` | Field `cron` & `timezone` pada `scheduleTrigger` |
| **Credential `.env` Live (ADR 0004)** | `util.parseEnv` | `dotenv.dotenv_values` (nol fallback `os.environ`) | Autocomplete `<datalist>` dari `GET /workflows/:id/credentials` |
| **Proteksi SSRF & API Admin** | `net.ts` + Hono middleware | `net.py` (`SafeAsyncTransport` + `SafeSdkAsyncTransport`) + FastAPI middleware | Mengirim header `x-alur-client: 1` lewat proxy `/api/*` |
| **Observability, Notifikasi & Retensi** | `startedAt`, `durationMs`, `meta.usage`, `NOTIFY_WEBHOOK_URL`, `EXECUTION_RETENTION_DAYS` | Identik (`asyncio.Task` background + `flush_notifications()`, `prune_executions()`) | Tampilan `durasi N ms · token in/out` di tab Data Item |

---

## 3. Spesifikasi Detail `engine-py/`

### 3.1 Struktur Modul

```text
engine-py/
├── pyproject.toml                   # Konfigurasi uv, Hatchling, ruff, mypy --strict, & pytest-asyncio
├── .env.example                     # Template konfigurasi operasional engine (terpisah dari workflows/*.env)
├── README.md                        # Panduan pengembang engine Python
├── scripts/
│   └── check_schema.py              # Verifikasi paritas schema.py <-> schema/workflow.schema.json & fixture
├── src/alur_engine/
│   ├── __init__.py
│   ├── schema.py                    # Model Pydantic v2 ketat, validasi DAG/cron/JSON Schema, topological sort Kahn
│   ├── net.py                       # Proteksi SSRF (IPv4/IPv6/DNS), SafeAsyncTransport/SafeSdkAsyncTransport, limit byte
│   ├── code_runner.py               # Eksekutor subprocess QuickJS (`env={}`, batas RAM/CPU/stack, kill paksa)
│   ├── nodes.py                     # Expression {{ json.* }}, adapter Provider OpenAI/Anthropic/Ollama/custom-url, 10 runners
│   ├── engine.py                    # execute(), resume(), prepare_resume(), notify(), flush_notifications()
│   ├── scheduler.py                 # Scheduler async per Workflow (croniter 5/6-field) + watcher watchfiles
│   ├── store.py                     # Store SQLite WAL (migrasi DB lama), CRUD Workflow atomik, pembacaan live *.env
│   ├── app.py                       # HTTP API FastAPI + middleware anti-DNS-rebinding, CSRF/Origin, & ENGINE_API_KEY
│   └── main.py                      # Entry point Uvicorn + FastAPI lifespan (interrupted notify, watch, retention)
└── tests/
    └── test_engine.py               # 44 skenario test integrasi (porting penuh Fase 1-6 + paritas schema)
```

### 3.2 Detail Perilaku Kritis Python

1. **Serialisasi JSON & Materialisasi Default (`schema.py`)**:
   - Seluruh model memakai `StrictModel` dengan `extra="forbid"`, `strict=True`, `alias_generator=to_camel`.
   - `dump_model()` mematerialisasi seluruh default (`method="GET"`, `output="text"`, `field="llm"`, `maxSteps=10`, `tools=[]`, `connections[].output="main"`, `delayMs=1000`, `kind="text"`), sementara field opsional tanpa default (`None`) dihilangkan **kecuali** dikirim eksplisit oleh pemanggil (mis. `body: null` atau `right: null`).
   - Pada `Execution` dan `NodeRun`, key yang tidak berlaku (`finishedAt`, `error`, `output`, `meta`, `startedAt`, `durationMs`) dihilangkan dari payload JSON sehingga identik dengan serialisasi TypeScript/Node.

2. **Keamanan `httpx` & `httpx2` serta Provider LLM (`net.py`, `nodes.py`)**:
   - SDK `openai` dan `anthropic` versi modern menggunakan transport `httpx2` (`DefaultAsyncHttpxClient`). Oleh karena itu `net.py` menyediakan `SafeAsyncTransport` (untuk `httpx` pada `safe_request`) sekaligus `SafeSdkAsyncTransport` (untuk `httpx2` pada `AsyncOpenAI` & `AsyncAnthropic`).
   - Setiap panggilan HTTP keluar—termasuk `httpRequest`, Tool Agent, `custom-url`, `openai`, `anthropic`, `ollama`, dan `NOTIFY_WEBHOOK_URL`—wajib melewati `assert_safe_url`.
   - `OpenAICompatibleModel` memetakan parameter `reasoning` murni ke `reasoning_effort` (selaras dengan `@ai-sdk/openai-compatible`, tanpa key non-standar seperti `chat_template_kwargs`), dan pada mode `output: "json"` (baik OpenAI-compatible maupun Anthropic) engine membersihkan blok `<think>...</think>` serta markdown code fence sebelum `json.loads()`, lalu tetap menegakkan validasi `jsonschema` ketat.

3. **Isolasi `Code Node` Berbasis `quickjs-ng` (`code_runner.py`)**:
   - Subprocess Python dijalankan dengan `env={}` agar memori proses anak bersih dari secret host maupun `engine-py/.env`.
   - Di dalam subprocess, `quickjs.Context()` diatur batas memorinya (`set_memory_limit(CODE_MAX_MEMORY_MB * 1024 * 1024)`), batas waktu CPU (`set_time_limit(CODE_TIMEOUT_MS / 1000.0)`), dan batas stack (`set_max_stack_size(1024 * 1024)`).
   - Kode user dijalankan dalam satu ekspresi IIFE sinkron yang mengurai `items` dari JSON string dan mewajibkan nilai balik berupa `Array` JSON. Jika subprocess melewati `CODE_TIMEOUT_MS + 500 ms`, proses induk mengirim `SIGKILL` (`proc.kill()`).

4. **Penanganan Traversal Path Ter-encode & Atomisitas `/approve` (`app.py`, `engine.py`)**:
   - Middleware FastAPI memeriksa `scope["raw_path"]` sebelum routing untuk mendeteksi ID mengandung `%2F` (seperti `..%2Fluar`) dan membalas `400`, menyamai perilaku Hono.
   - Endpoint `POST /executions/{id}/approve` memakai per-execution `asyncio.Lock` dan memanggil `prepare_resume()` (yang memeriksa `waiting` dan menyimpan status `running` ke SQLite **tanpa `await` di antaranya**) agar panggilan paralel ganda selalu ditolak `409`.

5. **Cron 6-Bagian & File Watcher (`scheduler.py`)**:
   - `croniter` dipanggil dengan `second_at_beginning=len(parts) == 6` untuk menyamai semantik `croner` (Node) pada ekspresi cron 5 maupun 6 bagian.
   - `watchfiles.awatch(..., debounce=200)` memantau direktori `workflows/` dan memanggil `scheduler.sync(wf_id)` untuk file `.json` yang diubah/dibuat/dihapus di luar API.

---

## 4. Spesifikasi Detail `editor-svelte/`

### 4.1 Struktur & Arsitektur Svelte 5 Runes

```text
editor-svelte/
├── package.json                     # Svelte 5, @xyflow/svelte v1, Tailwind CSS v4, svelte-check
├── svelte.config.js                 # compilerOptions: { runes: true } (mode runes ketat)
├── tsconfig.json
├── vite.config.ts                   # Proxy /api/* -> ENGINE_URL + chunk splitting xyflow/svelte
├── index.html
├── README.md
├── src/
│   ├── main.ts                      # Fontsource Public Sans + JetBrains Mono, CSS xyflow, mount App
│   ├── App.svelte                   # Pembungkus <SvelteFlowProvider>
│   ├── styles.css                   # @theme Editorial Sanctuary + selector .svelte-flow__*
│   └── lib/
│       ├── catalog.ts               # Salinan kontrak 11 Node (sinkron 4-titik dengan workflow.schema.json)
│       ├── api.ts                   # Client HTTP ke /api/*
│       ├── icons.ts                 # Subset 37 ikon Lucide (SVG path tanpa runtime Iconify)
│       ├── canvas-context.ts        # Context reaktif getter-based untuk exec, errorNodes, workflowId
│       └── components/
│           ├── EditorShell.svelte   # Shell 3-kolom, toolbar, status strip, <SvelteFlow>, legend bar
│           ├── AlurNode.svelte      # Custom node kartu 11 jenis Node, Handle Output, status Execution
│           ├── Sidebar.svelte       # Daftar Workflow, form baru, katalog 3 kategori, Riwayat Execution
│           ├── GuideDialog.svelte   # Dialog <dialog> panduan pemakaian
│           ├── Panel.svelte         # Inspektor Workflow & Inspektor Node
│           ├── ParamField.svelte    # Field parameter (onblur commit, optional->undefined, datalist Credential)
│           ├── ApprovalForm.svelte  # Form keputusan Setujui/Tolak per Item & massal
│           ├── RunForm.svelte       # Form Prompt dinamis dari manualTrigger.params.fields
│           ├── ItemsViewer.svelte   # Penampil payload JSON Item + CopyButton
│           ├── ErrorList.svelte     # Daftar error validasi + tombol fokus Node
│           ├── ToolCalls.svelte     # Daftar panggilan Tool HTTP milik Agent Node
│           ├── StatusBadge.svelte   # Badge status Execution / Node
│           ├── CopyButton.svelte    # Tombol salin ke clipboard
│           └── Icon.svelte          # Renderer SVG inline nol-runtime dari LUCIDE_SUBSET
└── test/
    └── editor.test.ts               # Test kontrak catalog vs workflow.schema.json & verifikasi 37 ikon
```

### 4.2 Pola Svelte 5 Runes Utama

- **Nodes & Edges (`$state.raw`)**: `let nodes = $state.raw<FlowNode[]>([])` dan `let edges = $state.raw<Edge[]>([])` di-bind ke `<SvelteFlow bind:nodes bind:edges>`. Penambahan edge otomatis ditangani `@xyflow/svelte` melalui `onbeforeconnect` (yang menetapkan `id: e-${crypto.randomUUID()}`).
- **Dekorasi Edge Non-Destruktif (`$effect` + `untrack`)**: Status error (`has-error` + `animated`) serta status eksekusi (`edge-active`, `edge-skipped`) disinkronkan hanya ketika properti visual `class` atau `animated` berubah, sehingga `dirty` dan `workflowShape` tetap bersih.
- **Context Reaktif**: `setCanvasView` mengekspor getter (`get exec()`, `get errorNodes()`, `get workflowId()`) agar `AlurNode.svelte` langsung bereaksi terhadap perubahan overlay Execution dan error validasi.
- **Reset State Input (`{#key}`)**: `ParamField.svelte` memakai `{#key `${node.id}:${f.key}`}` dan `ApprovalForm.svelte` memakai `{#key `${exec.id}:${node.id}`}` agar draft input tidak pernah terbawa saat berpindah Node atau Execution.

---

## 5. Menjalankan & Menguji (Interoperabilitas Cross-Stack)

### Menjalankan Stack Baru (Python FastAPI + Svelte 5)

```bash
# Terminal 1 — Engine Python FastAPI (http://127.0.0.1:5050)
cd engine-py
uv sync --dev
cp -n .env.example .env            # opsional
uv run alur-engine

# Terminal 2 — Visual Editor Svelte 5 (http://localhost:5173)
cd editor-svelte
npm install
npm run dev
```

### Kombinasi Cross-Stack

Karena kedua pasangan memakai kontrak HTTP API & `workflows/` yang identik:
- **Svelte Editor + Node Engine**: jalankan `cd engine && npm start` lalu `cd editor-svelte && npm run dev`.
- **React Editor + Python Engine**: jalankan `cd engine-py && uv run alur-engine` lalu `cd editor && npm run dev`.
- **Custom Port**: arahkan `ENGINE_URL=http://127.0.0.1:<port> npm run dev` pada editor mana pun.
