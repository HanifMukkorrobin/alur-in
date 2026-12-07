# alur-in Engine (Python FastAPI)

Implementasi **Engine** `alur-in` berbasis **Python 3.12+/3.13 + FastAPI + Pydantic v2 + SQLite**, kompatibel penuh dengan kontrak HTTP API, `schema/workflow.schema.json`, `workflows/*.json`, `workflows/*.env`, dan seluruh skenario Fase 1–6 ([docs/SPEC-REENGINEERING.md](../docs/SPEC-REENGINEERING.md), [ADR 0006](../docs/adr/0006-reengineering-engine-python-fastapi.md)).

## Menjalankan Server

Butuh **Python >= 3.12** dan **[`uv`](https://docs.astral.sh/uv/)**.

```bash
cd engine-py
uv sync --dev
cp -n .env.example .env            # opsional: konfigurasi server engine
uv run alur-engine                 # listen di http://127.0.0.1:5050
```

## Struktur Modul (`src/alur_engine/`)

| File | Peran |
|---|---|
| `schema.py` | Validasi Pydantic v2 ketat (`extra="forbid"`, `strict=True`), validasi DAG/cron/JSON Schema, topological sort Kahn |
| `net.py` | Proteksi SSRF (IPv4/IPv6/DNS/redirect), `SafeAsyncTransport` (`httpx`), `SafeSdkAsyncTransport` (`httpx2`), batas payload |
| `code_runner.py` | Eksekutor subprocess terisolasi (`env={}`) memakai `quickjs-ng` dengan batas memori, CPU, dan stack |
| `nodes.py` | Expression `{{ json.* }}`, adapter Provider (`openai`, `anthropic`, `ollama`, `custom-url`), runner 10 jenis Node |
| `engine.py` | Eksekutor sekuensial `execute()`, `prepare_resume()`, `resume()`, notifikasi `NOTIFY_WEBHOOK_URL` |
| `scheduler.py` | Penjadwal `scheduleTrigger` async (`croniter` 5/6-bagian + `ZoneInfo`) dan watcher folder `watchfiles` |
| `store.py` | Persistensi `<id>.json` atomik, pembacaan live `workflows/*.env`, SQLite WAL + migrasi DB lama + retensi |
| `app.py` | HTTP API FastAPI + middleware proteksi endpoint admin (DNS rebinding, CSRF/Origin, `ENGINE_API_KEY`) |
| `main.py` | Entry point Uvicorn + FastAPI `lifespan` untuk start/shutdown rapi |

## Verifikasi & Pengujian

```bash
cd engine-py
uv run python scripts/check_schema.py     # Verifikasi paritas schema.py <-> schema/workflow.schema.json & fixture
uv run ruff check src tests scripts       # Lint & import order
uv run mypy src                           # Typecheck ketat (--strict)
uv run pytest -v                          # 44 integration test (43 aktif + 1 opt-in ALUR_IN_LLM_TEST=1)
```

Menjalankan test opt-in provider asli:

```bash
ALUR_IN_LLM_TEST=1 OPENAI_API_KEY=sk-... uv run pytest -v -k test_provider_asli
```
