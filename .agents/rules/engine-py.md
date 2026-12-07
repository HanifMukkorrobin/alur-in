---
trigger: glob
globs: "**/engine-py/**/*.py, **/engine-py/pyproject.toml, **/schema/workflow.schema.json"
---

# Aturan Engine Python FastAPI (`engine-py/`)

## Toolchain & Gaya Kode
- Kelola dependensi & virtual environment lewat **`uv`** (`Python >= 3.12`). Jangan mencampur `pip` sistem secara manual di dalam repo.
- Gunakan type annotation lengkap pada seluruh modul `src/alur_engine/` agar `mypy --strict` (`uv run mypy src`) selalu bersih.
- Gunakan `datetime.now(UTC)` (bukan `timezone.utc`) dan gaya sintaks modern Python 3.12+ (`X | Y`, `list[...]`, `dict[...]`) sesuai `ruff`.

## Schema & Validasi (`alur_engine/schema.py`)
- Pertahankan `StrictModel` dengan `ConfigDict(extra="forbid", strict=True, alias_generator=to_camel, populate_by_name=True)` untuk menolak property liar dan koersi tipe.
- Gunakan `dump_model()` untuk serialisasi Workflow agar default parameter dimaterialisasi saat `PUT /workflows/:id` tetapi field opsional tak diset tetap dihilangkan (kecuali diset eksplisit seperti `body: null` / `right: null`).
- Validasi cron memakai `croniter(..., second_at_beginning=(len(parts) == 6))` + `ZoneInfo` agar kompatibel dengan format 5 dan 6 bagian `croner`.
- Setiap perubahan pada `schema/workflow.schema.json` wajib disinkronkan ke `alur_engine/schema.py` & `nodes.py`, lalu diverifikasi lewat `uv run python scripts/check_schema.py`.

## Keamanan, Subprocess, & Runtime (`net.py`, `code_runner.py`, `nodes.py`, `store.py`, `app.py`)
- **Credential (ADR 0004)**: `store.get_credential()` membaca live dari `<workflows_dir>/<id>.env` lalu `<workflows_dir>/.env` via `dotenv_values`, **tanpa fallback ke `os.environ`**.
- **SSRF (`net.py`)**: Seluruh HTTP keluar wajib melewati `safe_request` (untuk `httpx`) atau `SafeSdkAsyncTransport` (untuk `httpx2` pada SDK `openai` & `anthropic`), termasuk validasi redirect manual maks 5 hop dan pelucutan header sensitif lintas origin.
- **`Code Node` (`code_runner.py`)**: Jalankan JS user di subprocess Python terpisah (`env={}`) memakai `quickjs-ng` dalam satu IIFE `ctx.eval(...)` dengan `set_memory_limit`, `set_time_limit`, `set_max_stack_size`, dan `proc.kill()` paksa pada timeout.
- **Atomisitas `/approve` & Webhook**: `prepare_resume()` menyimpan status `running` tanpa `await` di antara pengecekan dan penyimpanan (dibantu per-execution `asyncio.Lock`). Pada `/webhook/{workflow_id}`, timeout `WEBHOOK_TIMEOUT_MS` (`504`) tidak boleh meng-cancel task Execution di background.
- **Path Traversal Ter-encode**: Middleware di `app.py` wajib memeriksa `scope["raw_path"]` untuk menolak `%2F` (mis. `..%2Fluar`) pada segmen ID dengan status `400`.

## Verifikasi Wajib
Setelah mengedit file di `engine-py/`, selalu jalankan:
```bash
cd engine-py && uv run python scripts/check_schema.py && uv run ruff check src tests scripts && uv run mypy src && uv run pytest -v
```
