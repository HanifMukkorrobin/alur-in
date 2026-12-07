# alur-in

Engine workflow riset (PoC) terinspirasi n8n dengan pemisahan kontrak total antara **Engine** dan **Visual Editor**. Repositori ini menyediakan dua implementasi yang saling kompatibel (*side-by-side*):

- **Stack Python FastAPI + Svelte 5 (Reengineering):** `engine-py/` (Python 3.12+/3.13 + FastAPI + Pydantic v2 + SQLite + `quickjs-ng`) dan `editor-svelte/` (Vite + Svelte 5 Runes + `@xyflow/svelte` v1 + Tailwind CSS v4).
- **Stack Orisinal Node + React:** `engine/` (Node.js >= 22.18 + TypeScript + Hono + Zod v4 + SQLite) dan `editor/` (React 19 + Vite 8 + `@xyflow/react` + Tailwind CSS v4).

Workflow direpresentasikan sebagai DAG bertipe ketat ([schema/workflow.schema.json](schema/workflow.schema.json)), mengalirkan **Item** JSON antar **Node** melalui **Output** bernama, mendukung **LLM Node** & **Agent Node** multi-Provider, jeda **Approval Node** yang tahan restart, proteksi SSRF & isolasi `Code Node`, serta pemisahan **Credential** Workflow tanpa restart engine.

## Menjalankan Proyek

### Opsi A — Stack Python FastAPI + Svelte 5 Runes (Direkomendasikan)

Butuh **Python >= 3.12**, **[`uv`](https://docs.astral.sh/uv/)**, dan **Node.js >= 22.18**.

```bash
# 1. Jalankan Engine Python FastAPI (default http://127.0.0.1:5050)
cd engine-py
uv sync --dev
cp -n .env.example .env                             # opsional: konfigurasi server engine
cp -n ../workflows/.env.example ../workflows/.env    # isi Credential Workflow (tanpa perlu restart engine)
uv run alur-engine

# 2. Jalankan Visual Editor Svelte 5 di terminal terpisah (http://localhost:5173)
cd editor-svelte
npm install
npm run dev
```

### Opsi B — Stack Node.js + React 19 (Orisinal)

Butuh **Node.js >= 22.18** (lihat `.nvmrc`).

```bash
# 1. Jalankan Engine Node (default http://127.0.0.1:5050)
cd engine && npm install
cp -n .env.example .env                              # opsional: konfigurasi server engine
cp -n ../workflows/.env.example ../workflows/.env    # isi Credential Workflow (tanpa perlu restart engine)
npm start

# 2. Jalankan Visual Editor React di terminal terpisah (http://localhost:5173)
cd editor && npm install
npm run dev
```

### Interoperabilitas Cross-Stack

Karena semua implementasi berbagi kontrak HTTP API (`/api/*`), `schema/workflow.schema.json`, dan direktori `workflows/`, Anda dapat memasangkan `editor-svelte/` dengan `engine/` (Node) atau `editor/` (React) dengan `engine-py/` (Python). Atur `ENGINE_URL=http://127.0.0.1:5050` bila menggunakan port atau alamat engine kustom.

## Pemisahan Environment (`engine/.env` & `engine-py/.env` vs `workflows/*.env`)

- **`engine/.env` / `engine-py/.env`**: Konfigurasi proses server (`PORT`, `HOST`, `ENGINE_API_KEY`, `WEBHOOK_TIMEOUT_MS`, `NOTIFY_WEBHOOK_URL`, dll.).
- **`workflows/.env`**: Credential bersama lintas Workflow (mis. `OPENAI_API_KEY`).
- **`workflows/<id>.env`**: Credential khusus milik satu Workflow `<id>` (meng-override `workflows/.env`).
- Perubahan pada `workflows/.env` maupun `workflows/<id>.env` dibaca langsung saat dibutuhkan **tanpa me-restart engine** dan terisolasi penuh dari `process.env` / `os.environ` milik engine ([ADR 0004](docs/adr/0004-pemisahan-env-workflow-dan-engine.md)).

## Verifikasi & Pengujian

```bash
# Engine Python FastAPI: paritas schema, lint, typecheck ketat, & integration test
cd engine-py
uv run python scripts/check_schema.py
uv run ruff check src tests scripts
uv run mypy src
uv run pytest -v

# Editor Svelte 5: typecheck runes, test kontrak/ikon, & build produksi
cd editor-svelte
npm run typecheck
npm test
npm run build

# Engine Node: typecheck, integration test, & regenerasi JSON Schema
cd engine
npm run typecheck
npm test
npm run gen:schema

# Editor React: typecheck, test kontrak/ikon, & build produksi
cd editor
npm run typecheck
npm test
npm run build
```

## Dokumentasi Utama

- Spesifikasi lengkap Fase 1–6: [docs/SPEC.md](docs/SPEC.md)
- Spesifikasi reengineering Python FastAPI & Svelte 5: [docs/SPEC-REENGINEERING.md](docs/SPEC-REENGINEERING.md)
- Kamus istilah wajib (Ubiquitous Language): [GLOSSARY.md](GLOSSARY.md)
- Keputusan arsitektur (ADR 0001–0007): [docs/adr/](docs/adr/)
- Panduan kontributor & agen: [AGENTS.md](AGENTS.md), [CLAUDE.md](CLAUDE.md), [PRODUCT.md](PRODUCT.md), [DESIGN.md](DESIGN.md)
- Dokumentasi lokal stack baru: [engine-py/README.md](engine-py/README.md), [editor-svelte/README.md](editor-svelte/README.md)
